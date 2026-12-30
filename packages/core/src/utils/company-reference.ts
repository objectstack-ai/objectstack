// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47053, ADR-0117 D2, ADR-0120 D1] An import whose reference cell names a
 * record by a number that is unique inside a company only (`unique: 'company'`).
 *
 * Such a number names one record per company, so it is looked for in the company
 * of the ROW, after every wider name missed (`resolveRef` in `import-runner.ts`).
 * One that is itself such a name (the title or the display field) keeps its place
 * among them, and what it finds is looked for in that company too ([#47083]):
 * one record the caller reads by it is not yet the one the row means.
 * They miss in the row's own turn, where they are asked as in an import without
 * such numbers. Rows are read before their turn as well, to ask for the companies
 * of many at once, but no row is given what that found once the import has
 * written: an earlier row may have given the name to another record, or taken it
 * away ({@link NumberLookup}).
 *
 * Which company that is, the first line that applies:
 *
 *  1. **A row that updates a stored record**: the company that record is in. An
 *     update never moves a record, so a company the row names does not count. A
 *     key that holds the cell itself cannot find the record before the cell is
 *     read, and one that is unique inside a company finds it in the company of
 *     the next line anyway: both take the next line.
 *  2. **A new record**: the company its create would give it, asked of the
 *     insert's own derivation as the match key does (`companiesOfRows`), ⛔ never
 *     a second reading of the rule here. In short: the company the row names,
 *     else that of its source document or its master, else its owner's, else that
 *     of the person who imports.
 *  3. **A line of a document in the same file**: the company it names, else its
 *     document's ({@link CompanyReferences.settleLines}).
 *
 * ## A cell never decides the company it is looked up in
 *
 * The company is asked for with every such cell of the row left out, so two of
 * them are looked up in one company, which neither chose. Where the cell WOULD
 * decide (it names the source document, and nothing before it does), the answer
 * without it is only a guess at what the file means. The guess stands while the
 * number names one record the caller reads. Where it also names one that would
 * put the row into another company, the cell is refused.
 *
 * ## What is not certain is refused
 *
 * A company that cannot be told, a number this company does not hold, and the
 * case above: the cell fails as `reference_not_found` and nothing of the row is
 * written. An organization with fewer than two companies has nothing to tell
 * apart, so there the number names the one record that holds it, whatever its mark.
 *
 * ## ⛔ Nothing is said of a record the caller cannot read
 *
 * Every lookup is the caller's own read, and only what it answered chooses the
 * sentence. With no record in it the cell answers the plain "no record matches",
 * whether another company holds the number or not. The company of a row is the
 * platform's answer and is handed to no caller.
 */

import { SystemFieldName, renderValidationMessage } from '@objectstack/spec/system';
import { isMultiValueField } from '@objectstack/spec/data';
import { resolveNameableCompanies } from '../nameable-companies.js';
import { companiesAsFarAsKnown } from './company-match-key.js';
import { coerceRow, isBlank, type CoerceContext, type RefMatch, type RefResolver } from './import-coerce.js';
import type { ExportFieldMeta } from './import-field-meta.js';
import type { RunImportOptions } from './import-runner.js';
import { keySetOf, type MatchVerdict } from './match-key.js';

const COMPANY_FIELD = SystemFieldName.OWNING_COMPANY_ID;
const ORGANIZATION_FIELD = SystemFieldName.ORGANIZATION_ID;
/** The most records one number is read for. A read that fills it tells nothing for certain. */
const MAX_HOLDERS = 500;
/** How many rows one question for their companies names. */
const ASK_AT_ONCE = 200;
/** Stands for a cell that is not read yet, where it is only asked whether the cell is filled. */
const NOT_READ_YET = 'a cell that is not read yet';

type Row = Record<string, any>;
type CoercedRow = Awaited<ReturnType<typeof coerceRow>>;
type Scope = Readonly<Record<string, unknown>> | undefined;

/** A record the caller reads by the number. What the read did not say is `undefined`. */
interface Holder {
  id: string;
  company: string | null | undefined;
  organization: string | null | undefined;
}

/** The company the numbers of one row are looked up in, and what the lookup met. */
export interface RowCompany {
  /** `null` for none, `undefined` where it cannot be told. */
  readonly company: string | null | undefined;
  /** `false` while the cells are read to learn the company: a number is then noted and not resolved. */
  readonly settled: boolean;
  /** Is the row read before its turn? What that finds is for its company alone: it holds until the import writes. */
  readonly ahead: boolean;
  /** The cells for which that company is a guess the caller's own records speak against. */
  readonly unsure: ReadonlySet<string>;
  /** Per cell whose number has holders: one list for each field and value it was asked by. */
  readonly cells: Map<string, Array<readonly Holder[]>>;
  /** The cells no record was certain for, with the value. */
  readonly refused: Map<string, string>;
  /** What each lookup of the row met, for its second reading: that one asks the same names nothing again. */
  readonly met: Map<string, Asked>;
  /** The cells asked within a scope. One of them asked without it is only to say whether the scope is why it missed. */
  readonly scoped: Set<string>;
}

const rowCompany = (company: string | null | undefined, settled: boolean, unsure: ReadonlySet<string> = new Set(), ahead = false): RowCompany =>
  ({ company, settled, ahead, unsure, cells: new Map(), refused: new Map(), met: new Map(), scoped: new Set() });

const valueOf = (record: Row, field: string): string | null | undefined => {
  if (!Object.prototype.hasOwnProperty.call(record, field)) return undefined;
  const value = record[field];
  return value === null || value === undefined || value === '' ? null : String(value);
};

/** The company a stored record is in, as the caller reads it: `null` for none, `undefined` where the read does not say. */
export const companyOfRecord = (record: Row): string | null | undefined => valueOf(record, COMPANY_FIELD);

/**
 * The holders in `company`, by the first field that has any there. A holder of
 * an unknown company, whichever field found it, may be one of them or of
 * another company: then none is certain.
 */
function heldIn(lists: ReadonlyArray<readonly Holder[]>, company: string | null | undefined): readonly Holder[] | undefined {
  if (company === undefined || lists.flat().some((h) => h.company === undefined)) return undefined;
  return lists.map((list) => list.filter((h) => h.company === company)).find((own) => own.length > 0);
}

/** One lookup by everything that is wider than a company. */
type WiderLookup<Answer> = (object: string, display: string, meta: ExportFieldMeta, scope: Scope) => Answer;

/** A value a row that is held back may have in one of these fields. */
export interface HeldValue { readonly fields: readonly string[]; readonly value: string }

/** How the lookups of one import reach the store. */
export interface NumberLookupHost {
  /** Read `object` under `context`. */
  find: (object: string, query: Row, context: any) => Promise<Row[]>;
  /** The caller's own context. */
  context: any;
  /** The lookup as an import without such numbers has it: an answer is kept, and a miss writes what is held back. */
  resolveRef: RefResolver;
  /** The same for a row that is read before its turn: the answer goes to `early`, and nothing is written. */
  resolveAhead: WiderLookup<Promise<RefMatch>>;
  /** What the wider names answer without a read: kept, or in `early`. */
  kept: (...lookup: [...Parameters<WiderLookup<void>>, ahead: boolean]) => RefMatch | undefined;
  /** What was found before its turn. ⛔ It answers no row once the import has written: {@link NumberLookup.noteWrite}. */
  early: Map<string, RefMatch>;
  /** May a wider name find a record now? `false` only where none does. */
  mayBeWider: WiderLookup<Promise<boolean>>;
  /** The fields of a lookup target that are unique inside a company; none for one that is not served. */
  companyFieldsOf: (object: string) => Promise<readonly string[]>;
  /** Writes what is held back of that object ({@link NumberLookup.noteWrite}), with `holding` only where a row of it has that value. `true`: it wrote. */
  onMiss?: (object: string, holding?: HeldValue) => Promise<boolean>;
}

interface Asked {
  readonly plain: RefMatch;
  readonly lists: ReadonlyArray<readonly Holder[]>;
  /** After how many writes the holders were asked for. */
  readonly at: number;
  /** After how many writes the wider names were last known to find nothing. */
  missed: number;
  /** Did a row ask in its own turn? Then a number that was found is kept, as a name is. */
  inTurn: boolean;
  /** Was a row refused with it? Then the next one asks again after a write, before its company is settled. */
  refused: boolean;
}

/**
 * The lookups of one import by a number that is unique inside a company. In its
 * own turn a row gets by a wider name what an import without such numbers gives
 * it, answer for answer: the names are asked before and after held back rows are
 * written (only after, where one of those rows has the value as a number), and what one found is kept for the same rows. Only
 * where they find nothing does a number count. A value is asked once for all rows,
 * whatever company each is of.
 *
 * What a row is read as BEFORE its turn, to learn its company, answers no row
 * after a write ({@link noteWrite}): each write may be the one that gives a record
 * the name or the number, or takes it away, also one of another object (a hook).
 * Between two writes nothing is asked twice, and after one a single read says
 * that still no wider name finds a record.
 */
export class NumberLookup {
  private readonly asked = new Map<string, Asked>();
  private readonly alone = new Map<string, Promise<boolean>>();
  /** Every value that was asked, by its object: after how many writes a written record last had it. */
  private readonly values = new Map<string, number>();
  private writes = 0;

  constructor(private readonly host: NumberLookupHost) {}

  /**
   * The import writes these records of `object`: what was read ahead of a row's turn holds no longer,
   * and a value one of them has is asked again, whether a row was answered with it before or not. So a
   * later row meets the same holders, written alone or in a batch.
   */
  noteWrite(object: string, records: readonly Row[]): void {
    this.writes++;
    this.host.early.clear();
    for (const record of records) for (const value of Object.values(record)) {
      if (typeof value !== 'string' && typeof value !== 'number') continue;
      const key = JSON.stringify([object, String(value)]);
      if (this.values.has(key)) this.values.set(key, this.writes);
    }
  }

  async holdsNumbers(object: string): Promise<boolean> { return (await this.host.companyFieldsOf(object)).length > 0; }

  /** The resolver for the cells of one row. */
  resolverFor(row: RowCompany): RefResolver {
    return async (object, display, meta, scope) => {
      const wider = async () => asMatch(await (row.ahead ? this.host.resolveAhead(object, display, meta, scope)
        : scope ? this.host.resolveRef(object, display, meta, scope) : this.host.resolveRef(object, display, meta)));
      const fields = await this.host.companyFieldsOf(object);
      if (fields.length === 0) return wider();
      const key = JSON.stringify([object, display, meta.displayField, Object.entries(scope ?? {}).sort(([a], [b]) => a.localeCompare(b))]);
      const probe = !scope && row.scoped.has(meta.name);
      if (scope) row.scoped.add(meta.name);
      const askNow = async ({ plain, missed }: Pick<Asked, 'plain' | 'missed'>): Promise<Asked> => {
        const found = { plain, missed, at: this.writes, inTurn: false, refused: false, lists: await this.holders(object, display, fieldsToAsk(fields, plain), scope) };
        this.asked.set(key, found);
        return found;
      };
      const note = async (found: Asked): Promise<RefMatch> => {
        let answer = await this.answerIn(row, meta.name, found);
        // What a company was not found to hold it may hold by now.
        if (!answer && found.at !== this.writes) answer = await this.answerIn(row, meta.name, found = await askNow(found));
        if (!row.ahead) found.inTurn = true;
        row.met.set(key, found);
        if (found.lists.length > 0) {
          row.cells.set(meta.name, [...row.cells.get(meta.name) ?? [], ...found.lists]);
          if (row.settled && !answer && !probe) { row.refused.set(meta.name, display); found.refused = true; }
        }
        // A name of the target that is such a number found holders, and none for certain: that is a miss.
        return answer ?? (isNumber(fields, found.plain) ? {} : found.plain);
      };
      const met = row.met.get(key);
      if (met) return note(met);
      // A row that is held back may be the holder in the row's company, or raise the doubt: it is written first.
      if (!row.ahead && !row.settled) await this.host.onMiss?.(object, { fields, value: display });
      const valueKey = JSON.stringify([object, display]);
      if (!this.values.has(valueKey)) this.values.set(valueKey, 0);
      let found = this.asked.get(key);
      const miss = async (): Promise<boolean> => {
        if (found!.missed !== this.writes && found!.lists.length > 0 && !await this.host.mayBeWider(object, display, meta, scope)) found!.missed = this.writes;
        return found!.missed === this.writes;
      };
      const kept = this.host.kept(object, display, meta, scope, row.ahead);
      // The names answer as they did: two records stay two, and a miss is one before and after held back rows are written.
      const asBefore = found !== undefined && (kept ? !!kept.ambiguous && !!found.plain.ambiguous
        : await miss() && (row.ahead || !await this.host.onMiss?.(object) || await miss()));
      if (!asBefore) {
        this.asked.delete(key);
        const plain = await wider();
        if (plain.id !== undefined) return plain;
        found = await askNow({ plain, missed: this.writes });
      } else if ((!found!.inTurn || found!.refused || found!.at < this.values.get(valueKey)!) && found!.at !== this.writes) {
        found = await askNow(found!);
      }
      return note(found!);
    };
  }

  /** What the holders of a number say for a row; `undefined` where none is certain. While its company is not settled, any holder is enough to wait. */
  private async answerIn(row: RowCompany, field: string, { plain, lists }: Asked): Promise<RefMatch | undefined> {
    if (lists.length === 0) return undefined;
    if (!row.settled) return plain;
    const held = heldIn(lists, row.company);
    if (held) return row.unsure.has(field) ? undefined : held.length === 1 ? { id: held[0]!.id } : { ambiguous: true };
    // The one record of all fields, not of the first: a second one is another record the number may mean.
    const [only, ...more] = lists.flat();
    return more.every((h) => h.id === only!.id) && await this.nothingToTellApart(only!) ? { id: only!.id } : undefined;
  }

  /** The records the caller reads by each of `fields`, a list for each field that has any. */
  private async holders(object: string, display: string, fields: readonly string[], scope: Scope): Promise<Array<readonly Holder[]>> {
    const lists: Array<readonly Holder[]> = [];
    for (const field of fields) {
      if (scope && Object.prototype.hasOwnProperty.call(scope, field)) continue;
      let rows: Row[];
      try {
        rows = await this.host.find(object, { where: { [field]: display, ...(scope ?? {}) }, limit: MAX_HOLDERS }, this.host.context);
      } catch { continue; /* a field or a scope this caller cannot ask by names nothing, as for a wider name */ }
      const held = rows.filter((r) => r?.id != null).map((r) => ({
        id: String(r.id),
        company: rows.length < MAX_HOLDERS ? companyOfRecord(r) : undefined,
        organization: valueOf(r, ORGANIZATION_FIELD),
      }));
      if (held.length > 0) lists.push(held);
    }
    return lists;
  }

  /** Does the organization of this record keep fewer than two companies? A read that fails, or an unknown organization, is a "no". */
  private nothingToTellApart({ organization }: Holder): Promise<boolean> {
    const own = this.host.context?.tenantId;
    const named = typeof own === 'string' && own !== '' ? own : undefined;
    if (named !== undefined && typeof organization === 'string' && organization !== named) return Promise.resolve(false);
    const organizationId = named ?? organization;
    if (organizationId === undefined) return Promise.resolve(false);
    const key = JSON.stringify(organizationId);
    let answer = this.alone.get(key);
    if (!answer) {
      // The one rule of who has companies to tell apart, asked for somebody with no reach of their own.
      answer = resolveNameableCompanies(
        { find: (object, { context, ...query }) => this.host.find(object, query, context) },
        { userId: undefined, organizationId, depth: { scope: 'own' } },
      ).then(({ every }) => every, () => false);
      this.alone.set(key, answer);
    }
    return answer;
  }
}

/** Is the name that found records unique inside a company only? */
const isNumber = (fields: readonly string[], { ambiguous, matchedField }: RefMatch): boolean =>
  ambiguous === true && matchedField !== undefined && fields.includes(matchedField);

/** A wider name that found records may itself be such a number: it goes first. Two records of any other name stay two. */
function fieldsToAsk(fields: readonly string[], plain: RefMatch): readonly string[] {
  if (!plain.ambiguous) return fields;
  return isNumber(fields, plain) ? [plain.matchedField!, ...fields.filter((f) => f !== plain.matchedField)] : [];
}

const asMatch = (answer: Awaited<ReturnType<RefResolver>>): RefMatch =>
  (typeof answer === 'string' ? (answer ? { id: answer } : {}) : answer ?? {});

const giverKey = (field: string, { company }: Holder): string => JSON.stringify([field, company]);

/** One row between its first reading, which tells the company, and its second, which resolves the numbers in it. */
export interface OpenRow {
  readonly cells: Readonly<Row>;
  readonly source: Readonly<Row>;
  readonly read: CoercedRow;
  /** The cells whose number has holders. Without one the first reading is the row. */
  readonly waiting: ReadonlyMap<string, ReadonlyArray<readonly Holder[]>>;
  /** {@link RowCompany.met} */
  readonly met: RowCompany['met'];
  company?: RowCompany;
}

/** The rows of one object in an import, read with their numbers. The module header is the rule. */
export class CompanyReferences {
  /** Per cell and company: `false` where no record can get that company through that cell. */
  private readonly gives = new Map<string, boolean>();

  constructor(
    private readonly opts: Pick<RunImportOptions, 'p' | 'objectName' | 'environmentId'>,
    private readonly cells: CoerceContext,
    private readonly numbers: NumberLookup,
    private readonly metaMap: Map<string, ExportFieldMeta>,
    /** The context the import writes with. */
    private readonly writeContext: any,
  ) {}

  /** Does any of these rows fill a cell whose target has such a number? */
  async isAskedBy(rows: ReadonlyArray<Readonly<Row>>): Promise<boolean> {
    for (const [field, { reference }] of this.metaMap) {
      if (reference === undefined || !rows.some((row) => Object.prototype.hasOwnProperty.call(row, field) && !isBlank(row[field], this.cells.nullValues))) continue;
      if (await this.numbers.holdsNumbers(reference)) return true;
    }
    return false;
  }

  /** The cells of a row whose company is settled. */
  contextOf(company: RowCompany): CoerceContext {
    return { ...this.cells, resolveRef: this.numbers.resolverFor(company) };
  }

  /** The first reading of a row: every cell but the numbers. `ahead`: before its turn, only to learn its company. */
  async open(cells: Readonly<Row>, source: Readonly<Row> = cells, { ahead = false } = {}): Promise<OpenRow> {
    const first = rowCompany(undefined, false, undefined, ahead);
    const read = await coerceRow(cells, this.metaMap, this.contextOf(first), source);
    return { cells, source, read, waiting: first.cells, met: first.met };
  }

  /** Did two first readings of one row find the same records? Then what the earlier one said of the row still holds. */
  areAlike(one: OpenRow, other: OpenRow): boolean {
    const said = ({ read, waiting }: OpenRow) =>
      JSON.stringify([[...this.metaMap].map(([f, { reference }]) => (reference === undefined ? null : read.data[f] ?? null)), [...waiting]]);
    return said(one) === said(other);
  }

  /** The second reading, in the row's company. `ahead`: before its turn, only to compare its key. */
  async close(row: OpenRow, { ahead = false } = {}): Promise<CoercedRow> {
    if (row.waiting.size === 0) return row.read;
    const { company, unsure } = row.company ?? rowCompany(undefined, true);
    return this.readIn({ ...rowCompany(company, true, unsure, ahead), met: row.met }, row.cells, row.source);
  }

  /** `cells` read in a company that is settled. A number that found no record for certain says that each company may have it. */
  async readIn(company: RowCompany, cells: Readonly<Row>, source: Readonly<Row> = cells): Promise<CoercedRow> {
    const settled: RowCompany = { ...company, settled: true, cells: new Map(), refused: new Map(), met: new Map(company.met), scoped: new Set() };
    const read = await coerceRow(cells, this.metaMap, this.contextOf(settled), source);
    for (const error of read.errors) {
      const value = error.code === 'reference_not_found' ? settled.refused.get(error.field) : undefined; // adr0112-ok: D6 field-level code, not the error catalog
      if (value === undefined) continue;
      error.perCompany = true;
      error.message = renderValidationMessage(
        { messageKey: 'import_reference_per_company', label: this.metaMap.get(error.field)?.label?.trim() || error.field, field: error.field, params: { value } },
        { locale: this.cells.locale, translate: this.cells.translate },
      );
    }
    return read;
  }

  /** A row whose company is told by the record it updates. */
  settleAs(row: OpenRow, company: string | null | undefined): void { row.company = rowCompany(company, true); }

  /**
   * Settle rows that would each create a record. `more` is what the row gets
   * beside its cells. Many rows are asked for in one call.
   */
  async settle(rows: readonly OpenRow[], more: Readonly<Row> = {}): Promise<void> {
    // A reference that failed may be the one that says the company: then nothing does.
    const tells = (row: OpenRow) => !row.read.errors.some((e) =>
      !row.waiting.has(e.field) && (e.field === COMPANY_FIELD || this.metaMap.get(e.field)?.reference !== undefined));
    const asked = rows.filter((row) => row.waiting.size > 0 && tells(row));
    const companies = await this.ask(asked.map((row) => ({ ...row.read.data, ...more })));
    for (const row of rows) row.company = rowCompany(undefined, true);
    // Would the number, taken for another record the caller reads by any of the fields, put the row into another company?
    const doubts: Array<{ at: number; field: string; others: readonly Holder[] }> = [];
    asked.forEach((row, at) => {
      for (const [field, lists] of row.waiting) {
        if (isMultiValueField(this.metaMap.get(field) as Parameters<typeof isMultiValueField>[0])) continue; // no source is one
        if (!heldIn(lists, companies[at])) continue; // refused already
        const others = lists.flat().filter((h) => h.company !== null && h.company !== companies[at]);
        if (others.length > 0) doubts.push({ at, field, others });
      }
    });
    await this.learnGivers(doubts);
    // One of them answers for all: a cell that decides takes the company of any.
    const probes = doubts.flatMap(({ at, field, others }) => {
      const other = others.find((h) => this.gives.get(giverKey(field, h)) !== false);
      return other ? [{ at, field, data: { ...asked[at]!.read.data, ...more, [field]: other.id } }] : [];
    });
    const elsewhere = await this.ask(probes.map(({ data }) => data));
    const unsure = asked.map(() => new Set<string>());
    probes.forEach(({ at, field }, n) => { if (elsewhere[n] !== companies[at]) unsure[at]!.add(field); });
    asked.forEach((row, at) => { row.company = rowCompany(companies[at], true, unsure[at]); });
  }

  /**
   * Can a new record get this company through this cell? Asked once in an import
   * for each cell and company, of a record that has nothing but the cell, so a
   * file with many rows and companies does not ask for each pair of them. A cell
   * that is no source, and a mark that is no company any more, give none.
   */
  private async learnGivers(doubts: ReadonlyArray<{ field: string; others: readonly Holder[] }>): Promise<void> {
    const open = new Map<string, { data: Row; company: Holder['company'] }>();
    for (const { field, others } of doubts) for (const other of others) {
      const key = giverKey(field, other);
      if (!this.gives.has(key)) open.set(key, { data: { [field]: other.id }, company: other.company });
    }
    const answers = await this.ask([...open.values()].map(({ data }) => data));
    [...open].forEach(([key, { company }], n) => { this.gives.set(key, answers[n] === undefined || answers[n] === company); });
  }

  /**
   * Settle the lines of one document. Of a stored one the insert's derivation
   * answers. One that is still to be created is in no table yet, so its company
   * (`document.company`) stands for its lines, as it will when they are written:
   * a line that names a company is of that one, and the line of an object that
   * declares sources of its own never asks its document, so it is settled only
   * where both answers are the same.
   */
  async settleLines(rows: readonly OpenRow[], document: { field: string; id?: string; company: () => Promise<string | null | undefined> }): Promise<void> {
    const waiting = rows.filter((row) => row.waiting.size > 0);
    if (waiting.length === 0) return;
    if (document.id !== undefined) return this.settle(waiting, { [document.field]: document.id });
    const names = (row: OpenRow) => !isBlank(row.read.data[COMPANY_FIELD]);
    const [ownSources, company] = [await this.declaresSources(), await document.company()];
    await this.settle(waiting.filter((row) => ownSources || company === null || names(row)));
    for (const row of waiting) {
      if (names(row)) continue;
      if (ownSources ? row.company?.company !== company : company !== null) this.settleAs(row, ownSources ? undefined : company);
    }
  }

  /**
   * The stored record a row updates, where its key finds it without the numbers
   * ({@link CompanyReferences} line 1): what the lookup answered, or `undefined`
   * where it was not asked.
   */
  async matchBeforeNumbers<Found extends { match: MatchVerdict }>(
    row: OpenRow,
    key: { sets: readonly string[][]; blankKeyFields: readonly string[]; isCompanyKey: () => Promise<(keySet: readonly string[]) => boolean> },
    find: (data: Row) => Promise<Found>,
  ): Promise<Found | undefined> {
    if (row.read.errors.some((e) => !row.waiting.has(e.field))) return undefined;
    const data = { ...row.read.data, ...Object.fromEntries([...row.waiting.keys()].map((f) => [f, NOT_READ_YET])) };
    const keySet = keySetOf(key.sets, data, key.blankKeyFields);
    if (!keySet || keySet.some((f) => row.waiting.has(f)) || (await key.isCompanyKey())(keySet)) return undefined;
    const found = await find(data);
    if (typeof found.match === 'object') this.settleAs(row, companyOfRecord(found.match));
    return found;
  }

  private async ask(records: Row[]): Promise<Array<string | null | undefined>> {
    const answers: Array<string | null | undefined> = [];
    for (let at = 0; at < records.length; at += ASK_AT_ONCE) {
      answers.push(...await companiesAsFarAsKnown(this.opts, records.slice(at, at + ASK_AT_ONCE), this.writeContext));
    }
    return answers;
  }

  /** Does the object say itself which of its lookups give a record its company? One that cannot be read may. */
  private async declaresSources(): Promise<boolean> {
    try {
      const found = (await this.opts.p.getMetaItem?.({ type: 'object', name: this.opts.objectName })) as { item?: { owningCompany?: { inheritFrom?: unknown } } } | undefined;
      return !found?.item || Array.isArray(found.item.owningCompany?.inheritFrom);
    } catch {
      return true;
    }
  }
}
