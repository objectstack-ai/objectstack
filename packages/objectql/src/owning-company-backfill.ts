// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117] The company of the records that were there before the platform
 * wrote one: `os migrate owning-companies`.
 *
 * Only an insert marks a record with its company (`owning-company-stamp.ts`), so
 * after an upgrade every older record has an empty `owning_company_id`. This run
 * fills it, once.
 *
 * ## Which company
 *
 * The one the record would get if it were created today, by the insert's own
 * code ({@link derive}): the first declared source document that has a company;
 * for a detail that declares none, its master; the company above the owner's
 * primary unit; else nothing, and the column stays empty. ⚠️ "The owner" is the
 * record's PRESENT owner, in the unit that person is in NOW: nobody wrote down
 * where they were when the record was made, so a person who has moved to another
 * company takes along the old records that only their owner decides. The report
 * says so ({@link OWNING_COMPANY_BACKFILL_NOTE}). Two of the insert's answers are
 * not there for an old record, because nothing stored tells them: the record the
 * automation that made it ran for, and the acting person, who stands in for a
 * missing owner. A source lookup to an object that is not registered in this run
 * is passed over, as on an insert, and the report names it
 * ({@link passedOverSourcesNote}): the next source or the owner decides, for good.
 *
 * ## In which order
 *
 * A document takes the company of its source, so the source is decided first.
 * The objects are walked in that order. Objects that name each other (HotCRM's
 * order can come from a contract, and a contract from an order), or that name
 * themselves, are decided together, record by record: a record waits while the
 * source it has to ask next is still open. What is left then are rings, records
 * that name each other. In each one the oldest record that has an answer without
 * the open ones takes that answer, and the rest follow from it.
 *
 * ## One organization after the other
 *
 * Each has its own units, and a unit of another one is never read
 * ({@link OrganizationReads}). Records without an organization are asked about
 * units that have none, as on an insert. An object that stores no organization
 * belongs to the only organization, where there is just one. An organization
 * with no company is left alone: none of its records is read.
 *
 * ## The write
 *
 * Dry run unless `apply`. Only records with an empty column are read, and each
 * write is conditional on the column still being empty, so a company that is
 * there is never replaced, valid or not, and a run that was stopped goes on where
 * it ended. Every company is decided from what is stored and from what this run
 * has decided, so the dry run counts what the apply writes (but for a record its
 * object's rules refuse, below), and a run in two halves ends like a run in one.
 *
 * It is an update by the system that carries this column and the record's own
 * `updated_at` (`preserveAudit`), so neither the time of the last change nor its
 * author moves; the hooks and flows of the app do not run (`skipAutomations`).
 * The write is conditional on that time too: where a person has edited the record
 * since it was read, it is read again and keeps the time of that edit. A time
 * goes back at the millisecond, the grain a read answers it in. A record
 * that stores no `updated_at` at all gets the time of the run, as on any update.
 * It is still an update: a record that the object's own rules refuse today is
 * listed as a failure and stays empty, as the sister runs do, and the stored computed fields of the
 * record are computed as on any write. A record made from one that could not be
 * written takes the company that one was given, not the next answer. A write
 * that is stored while a roll-up above it could not be recomputed counts as
 * written; the log names the roll-up.
 *
 * ## A number the company already has
 *
 * A field can be unique inside a company (ADR-0120, `unique: 'company'`). Where
 * a record of the company already holds an old record's value, or an earlier old
 * record takes it there, that one record is left without a company and listed
 * ({@link OwningCompanyBackfillReport.duplicates}), on a dry run too. It is no
 * failure: a person has to change one of the two numbers, or decide that both
 * are the same record. A record made from it takes the company it would have
 * had, as with a write that failed.
 *
 * No deployment flag is recorded: nothing depends on the run.
 */

import { CompanyDuplicates, withTransientRetry, type RetryOptions } from '@objectstack/core';
import type { EngineUpdateEachEntry, EngineUpdateEachResult } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SystemFieldName } from '@objectstack/spec/system';
import { isSummaryRecomputeRefusal, isUniqueViolationError, keysetWalk, type KeysetPageQuery, type SummaryRecomputeRefusal } from '@objectstack/types';

import {
  OrganizationReads,
  carriesOwningCompany,
  derive,
  holdsUnits,
  idOf,
  sourcesOf,
  type OwningCompanyHost,
} from './owning-company-stamp.js';
import { rowFailureSentence } from './record-currency-backfill.js';

type Row = Record<string, unknown>;

const COMPANY_FIELD = SystemFieldName.OWNING_COMPANY_ID;
const OWNER_FIELD = SystemFieldName.OWNER_ID;
const ORGANIZATION_FIELD = SystemFieldName.ORGANIZATION_ID;
const UPDATED_AT = SystemFieldName.UPDATED_AT;
const CREATED_AT = SystemFieldName.CREATED_AT;
/** Records read, decided and written at a time. */
const BATCH = 500;
const MAX_SAMPLE_IDS = 5;
const MAX_LISTED_FAILURES = 20;

/** What the dry run and the result both say about the answer. */
export const OWNING_COMPANY_BACKFILL_NOTE =
  'Old records are filled from today\'s owners: a record with no source document takes the company its owner belongs to now. '
  + 'If a person changed company since, their old records go to the new one.';

/** What the dry run says before its counts: it does not try the rules of the objects. */
export const OWNING_COMPANY_BACKFILL_DRY_RUN_NOTE =
  'A record that breaks a validation rule of its object today is counted here, but --apply can still be refused on it. '
  + 'It then names the record with the reason, leaves it empty and writes the others.';

/** What both runs add where a record holds a value in a source lookup whose object is not registered: the lookups, as `object.field (target)`. */
function passedOverSourcesNote(lookups: Iterable<string>): string {
  return `Not asked for a company, because the object is not loaded here: ${[...lookups].sort().join(', ')}. `
    + 'A record with a value there can take the company of its next source document or of its owner, and --apply writes that for good.';
}

/** The engine surface the run needs. */
export interface OwningCompanyBackfillEngine {
  getObject(name: string): unknown;
  getConfigs(): Record<string, unknown>;
  find(object: string, options: any): Promise<Row[]>;
  updateEach(object: string, entries: readonly EngineUpdateEachEntry[], options?: any): Promise<EngineUpdateEachResult>;
}

export interface OwningCompanyBackfillLogger {
  info(msg: string, meta?: unknown): void;
  warn(msg: string, meta?: unknown): void;
}

export interface OwningCompanyBackfillOptions {
  /** Write the companies. Omit for a read-only dry run. */
  apply?: boolean;
  /**
   * Whether the database has no company column on this object yet: a dry run
   * before the schema was brought up to date. Its records read as empty.
   */
  columnAbsent?: (object: string) => boolean;
  /** Retry policy for one read or write; defaults to the transient defaults. */
  retry?: RetryOptions;
  /**
   * The objects whose records the caller writes, one by one, in this run's own
   * order: after the records each is made from. `write` is called on a dry run
   * too, to say what would become of the record, and stores nothing then. It
   * answers `written` for a record it wrote or would write, `left` for one it
   * leaves as it is and reports itself, and `changedMeanwhile` for one another
   * write filled or deleted since it was read. What it throws counts as it does
   * for a write of this run's own: a `CONCURRENT_UPDATE` as changed meanwhile, a
   * value the company already holds as a duplicate, a roll-up that could not be
   * recomputed as written, with a warning, the rest as failures. `os
   * migrate owning-companies` hands over the sealed objects (`lifecycle.seal`),
   * whose write needs a signed amendment first (ADR-0154 D7).
   */
  handOver?: {
    holds(object: string): boolean;
    write(record: { object: string; recordId: string; companyId: string; organizationId: string | null }): Promise<'written' | 'left' | 'changedMeanwhile'>;
    /** Whether what `write` threw ends the run, instead of failing the one record. */
    ends?(error: unknown): boolean;
  };
}

/** How many records of one object get one company. */
export interface OwningCompanyBackfillShare {
  companyId: string;
  companyName: string | null;
  records: number;
}

/** What the run did with one object's empty records in one organization. */
export interface OwningCompanyBackfillObject {
  object: string;
  /** Records with no company when the run read them. */
  empty: number;
  /** Of these, the ones with an answer the company can take; per company in `companies`. */
  decided: number;
  companies: OwningCompanyBackfillShare[];
  /** Of these, the ones without: they stay empty. */
  undecided: number;
  /** A few of the undecided, so an operator can go and look. */
  sampleUndecidedIds: string[];
  /** Of these, the ones with an answer whose company already holds their value of a field that is unique inside a company: they stay empty. */
  duplicates: number;
  /** Records written (0 on a dry run). */
  written: number;
  /** Decided records that another write filled, or deleted, before this run's own: left as they are. */
  changedMeanwhile: number;
  /** Decided records whose write failed. */
  failed: number;
}

export interface OwningCompanyBackfillOrganization {
  /** `null`: the records that belong to no organization. */
  organizationId: string | null;
  /** The units of kind Company it has. With none, `objects` is empty: nothing was read. */
  companies: number;
  /** The objects with an empty record, in the order they were filled. */
  objects: OwningCompanyBackfillObject[];
}

export interface OwningCompanyBackfillFailure {
  object: string;
  recordId: string;
  error: string;
}

/** A record that stays empty, because the company it belongs to already holds its value of a field that is unique inside a company. */
export interface OwningCompanyBackfillDuplicate {
  object: string;
  recordId: string;
  /** The company it would have got. */
  companyId: string;
  companyName: string | null;
}

export interface OwningCompanyBackfillReport {
  /** False on a dry run: nothing was written. */
  applied: boolean;
  /** {@link OWNING_COMPANY_BACKFILL_NOTE}, on a dry run {@link OWNING_COMPANY_BACKFILL_DRY_RUN_NOTE}, and {@link passedOverSourcesNote} where there is one to name. */
  notes: string[];
  organizations: OwningCompanyBackfillOrganization[];
  empty: number;
  decided: number;
  undecided: number;
  written: number;
  changedMeanwhile: number;
  /** Every record left empty for a number its company already has, none left out. */
  duplicates: OwningCompanyBackfillDuplicate[];
  failures: OwningCompanyBackfillFailure[];
}

/** The insert's own source lookups of `object`, each with its target under the name the registry holds it by. */
function sourceLookupsOf(engine: Pick<OwningCompanyBackfillEngine, 'getObject'>, object: string): Array<{ field: string; target: string }> {
  return sourcesOf(engine.getObject(object))
    .map(({ field, target }) => ({ field, target: (engine.getObject(target) as { name?: string } | undefined)?.name ?? target }));
}

/** The objects to walk, sources before what is made from them. Objects that name each other, or themselves, are one group. */
export function owningCompanyFillOrder(engine: Pick<OwningCompanyBackfillEngine, 'getObject' | 'getConfigs'>): Array<{ objects: string[]; linked: boolean }> {
  const names = Object.keys(engine.getConfigs()).filter((name) => carriesOwningCompany(engine.getObject(name))).sort();
  const known = new Set(names);
  const targets = new Map(names.map((name) => [name, sourceLookupsOf(engine, name).map(({ target }) => target).filter((target) => known.has(target))]));
  // Tarjan's strongly connected components: a group is closed after every group it reaches.
  const groups: Array<{ objects: string[]; linked: boolean }> = [];
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const visit = (name: string): void => {
    index.set(name, index.size);
    low.set(name, index.get(name)!);
    stack.push(name);
    for (const target of targets.get(name)!) {
      if (!index.has(target)) visit(target);
      if (stack.includes(target)) low.set(name, Math.min(low.get(name)!, low.get(target)!));
    }
    if (low.get(name) !== index.get(name)) return;
    const objects = stack.splice(stack.indexOf(name)).sort();
    groups.push({ objects, linked: objects.length > 1 || targets.get(name)!.includes(name) });
  };
  for (const name of names) if (!index.has(name)) visit(name);
  return groups;
}

/** Fill the empty company of every record that has an answer. Dry run unless `options.apply`. */
export async function backfillOwningCompanies(
  engine: OwningCompanyBackfillEngine,
  logger: OwningCompanyBackfillLogger,
  options: OwningCompanyBackfillOptions = {},
): Promise<OwningCompanyBackfillReport> {
  return backfillOwningCompaniesInBatchesOf(BATCH, engine, logger, options);
}

/**
 * {@link backfillOwningCompanies} with a batch of the caller's size, so that a
 * test crosses the border between two batches with a few records. Not exported
 * by the package.
 */
export async function backfillOwningCompaniesInBatchesOf(
  batch: number,
  engine: OwningCompanyBackfillEngine,
  logger: OwningCompanyBackfillLogger,
  options: OwningCompanyBackfillOptions,
): Promise<OwningCompanyBackfillReport> {
  const report: OwningCompanyBackfillReport = {
    applied: options.apply === true,
    notes: [OWNING_COMPANY_BACKFILL_NOTE, ...(options.apply === true ? [] : [OWNING_COMPANY_BACKFILL_DRY_RUN_NOTE])],
    organizations: [], empty: 0, decided: 0, undecided: 0, written: 0, changedMeanwhile: 0, duplicates: [], failures: [],
  };
  if (!holdsUnits(engine)) return report;
  const order = owningCompanyFillOrder(engine);
  const passedOver = new Set<string>();
  const organizations = await organizationIds(engine, options.retry, batch);
  for (const organizationId of [...organizations, null]) {
    const only = organizations.length === 1 ? organizations[0]! : null;
    const pass = new OrganizationPass(engine, logger, options, report, passedOver, organizationId, organizationId === only, batch);
    const entry = await pass.run(order);
    // Units with no organization are the exception: said only where there are any.
    if (organizationId !== null || entry.companies > 0) report.organizations.push(entry);
  }
  if (passedOver.size > 0) report.notes.push(passedOverSourcesNote(passedOver));
  return report;
}

async function organizationIds(engine: OwningCompanyBackfillEngine, retry: RetryOptions | undefined, batch: number): Promise<string[]> {
  if (!engine.getObject('sys_organization')) return [];
  const walk = keysetWalk<Row>((query: KeysetPageQuery) => withTransientRetry(
    () => engine.find('sys_organization', { ...query, fields: ['id'], context: { isSystem: true } }), retry ?? {},
  ), { pageSize: batch });
  const ids: string[] = [];
  for await (const page of walk.pages()) ids.push(...page.map((row) => String(row.id)));
  return ids;
}

/** A record and the company it was given. */
interface Decided {
  readonly row: Row;
  readonly company: string;
  /** The database does not match its stored time with the one it answered, so the write asks for the empty column alone. */
  readonly untimed?: boolean;
}

/** One record of a linked group that is still open. */
interface OpenRecord {
  readonly object: string;
  readonly row: Row;
}

/** The run over the records of one organization. */
class OrganizationPass {
  private readonly context: ExecutionContext;
  private readonly host: OwningCompanyHost;
  private readonly entry: OwningCompanyBackfillOrganization;
  private readonly names = new Map<string, string | null>();
  private readonly tallies = new Map<string, OwningCompanyBackfillObject & { byCompany: Map<string, number> }>();
  /**
   * The companies this run has decided and the database does not hold, by object
   * and id: all of them on a dry run, the failed and refused writes on an apply. Kept for the objects others are made from.
   */
  private readonly unstored = new Map<string, Map<string, string>>();
  private readonly sources = new Set<string>();
  /** The judge of each object's `unique: 'company'` values. */
  private readonly judges = new Map<string, CompanyDuplicates>();
  /** On a dry run, the handed-over records of such an object that keep their number. */
  private readonly kept = new Map<string, Decided[]>();

  constructor(
    private readonly engine: OwningCompanyBackfillEngine,
    private readonly logger: OwningCompanyBackfillLogger,
    private readonly options: OwningCompanyBackfillOptions,
    private readonly report: OwningCompanyBackfillReport,
    /** The source lookups a record has a value in whose object is not registered. */
    private readonly passedOver: Set<string>,
    private readonly organizationId: string | null,
    /** Whether the objects that store no organization are this pass's. */
    private readonly ownsUnscoped: boolean,
    private readonly batch: number,
  ) {
    this.context = {
      isSystem: true, positions: [], permissions: [], ...(organizationId !== null ? { tenantId: organizationId } : {}),
    } as unknown as ExecutionContext;
    this.entry = { organizationId, companies: 0, objects: [] };
    this.host = {
      getObject: (name) => engine.getObject(name),
      find: async (object, query) => {
        const rows = await this.find(object, this.withoutAbsentColumn(object, query));
        const known = this.unstored.get((engine.getObject(object) as { name?: string } | undefined)?.name ?? object);
        return known ? rows.map((row) => ({ ...row, [COMPANY_FIELD]: row[COMPANY_FIELD] ?? known.get(String(row.id)) })) : rows;
      },
    };
  }

  async run(order: ReadonlyArray<{ objects: string[]; linked: boolean }>): Promise<OwningCompanyBackfillOrganization> {
    const companies = await this.find('sys_business_unit', {
      where: { kind: 'company', [ORGANIZATION_FIELD]: this.organizationId }, fields: ['id', 'name'], context: this.context,
    });
    this.entry.companies = companies.length;
    if (companies.length === 0) return this.entry;
    for (const row of companies) this.names.set(String(row.id), typeof row.name === 'string' ? row.name : null);
    for (const { objects } of order) {
      for (const object of objects) for (const { target } of sourceLookupsOf(this.engine, object)) this.sources.add(target);
    }
    for (const { objects, linked } of order) {
      if (linked) await this.fillLinked(objects);
      else await this.fill(objects[0]!);
      for (const object of objects) this.close(object);
    }
    return this.entry;
  }

  private find(object: string, query: Row): Promise<Row[]> {
    return withTransientRetry(() => this.engine.find(object, query), this.options.retry ?? {});
  }

  /** A read of a source's company, where the column may not be there yet. */
  private withoutAbsentColumn(object: string, query: Row): Row {
    const { fields } = query as { fields: string[] };
    return fields.includes(COMPANY_FIELD) && this.options.columnAbsent?.(object)
      ? { ...query, fields: fields.filter((field) => field !== COMPANY_FIELD) }
      : query;
  }

  private fieldsOf(object: string): Row {
    return (this.engine.getObject(object) as { fields?: Row }).fields ?? {};
  }

  /** The records of `object` with no company, page after page. */
  private emptyRecords(object: string): AsyncGenerator<Row[]> {
    const fields = this.fieldsOf(object);
    const scoped = ORGANIZATION_FIELD in fields;
    const columns = new Set(['id', OWNER_FIELD, ...sourceLookupsOf(this.engine, object).map(({ field }) => field)]);
    for (const stamp of [CREATED_AT, UPDATED_AT]) if (stamp in fields) columns.add(stamp);
    for (const column of this.judgeOf(object).columns) columns.add(column);
    const where = { ...(this.options.columnAbsent?.(object) ? {} : { [COMPANY_FIELD]: null }), ...(scoped ? { [ORGANIZATION_FIELD]: this.organizationId } : {}) };
    return keysetWalk<Row>(
      (query: KeysetPageQuery) => (scoped || this.ownsUnscoped
        ? this.find(object, { ...query, fields: [...columns], context: this.context })
        : Promise.resolve([])),
      { where, pageSize: this.batch },
    ).pages();
  }

  /** The company of each row, by the insert's own code; `undefined` where it has none. */
  private async companiesOf(object: string, rows: ReadonlyArray<Row>): Promise<Array<string | undefined>> {
    const copies = rows.map((row) => ({ ...row }));
    await derive(this.host, new OrganizationReads(this.host, this.organizationId, undefined), this.engine.getObject(object), copies, undefined);
    return copies.map((row) => idOf(row[COMPANY_FIELD]));
  }

  /** An object made only from objects that are done. */
  private async fill(object: string): Promise<void> {
    for await (const rows of this.emptyRecords(object)) {
      await this.settle(object, rows, await this.companiesOf(object, rows));
    }
  }

  /** Objects that are made from each other. See "In which order" above. */
  private async fillLinked(objects: readonly string[]): Promise<void> {
    const keyOf = (object: string, id: unknown): string => `${object}\n${String(id)}`;
    const open = new Map<string, OpenRecord>();
    for (const object of objects) {
      for await (const rows of this.emptyRecords(object)) {
        for (const row of rows) open.set(keyOf(object, row.id), { object, row });
      }
    }
    /** What each waiting record waits for, and who waits for it. */
    const waitsFor = new Map<string, string>();
    const waiting = new Map<string, OpenRecord[]>();
    const openSource = (row: Row, field: string, target: string): string | undefined => {
      const id = idOf(row[field]);
      const key = id === undefined ? undefined : keyOf(target, id);
      return key !== undefined && open.has(key) ? key : undefined;
    };
    /** Close these records with these answers. Answers whoever waited for one of them. */
    const close = async (object: string, records: readonly OpenRecord[], companies: ReadonlyArray<string | undefined>): Promise<OpenRecord[]> => {
      await this.settle(object, records.map(({ row }) => row), companies);
      return records.flatMap(({ row }) => {
        const key = keyOf(object, row.id);
        open.delete(key);
        const next = waiting.get(key) ?? [];
        waiting.delete(key);
        return next;
      }).filter((record) => open.has(keyOf(record.object, record.row.id)));
    };

    let ready = [...open.values()];
    while (open.size > 0) {
      const next: OpenRecord[] = [];
      for (const [object, records] of batches(ready, this.batch)) {
        const sources = sourceLookupsOf(this.engine, object);
        // Ask only the lines before the first open source: a record waits for it only if they have no answer.
        const blocked = records.map(({ row }) => {
          const at = sources.findIndex(({ field, target }) => openSource(row, field, target) !== undefined);
          return at < 0 ? undefined : { at, key: openSource(row, sources[at]!.field, sources[at]!.target)! };
        });
        const answers = await this.companiesOf(object, records.map(({ row }, i) => (
          blocked[i] ? without(row, [...sources.slice(blocked[i]!.at).map(({ field }) => field), OWNER_FIELD]) : row
        )));
        const waits = (i: number): boolean => answers[i] === undefined && blocked[i] !== undefined;
        records.forEach((record, i) => {
          if (!waits(i)) return;
          const { key } = blocked[i]!;
          waitsFor.set(keyOf(object, record.row.id), key);
          const others = waiting.get(key);
          if (others) others.push(record); else waiting.set(key, [record]);
        });
        next.push(...await close(object, records.filter((_, i) => !waits(i)), answers.filter((_, i) => !waits(i))));
      }
      ready = next;
      if (ready.length > 0 || open.size === 0) continue;

      // Only rings, and records waiting for one, are left. What does each say without its open sources?
      const alone = new Map<string, string>();
      for (const [object, records] of batches([...open.values()], this.batch)) {
        const sources = sourceLookupsOf(this.engine, object);
        const answers = await this.companiesOf(object, records.map(({ row }) => without(row, sources
          .filter(({ field, target }) => openSource(row, field, target) !== undefined).map(({ field }) => field))));
        records.forEach(({ row }, i) => { if (answers[i] !== undefined) alone.set(keyOf(object, row.id), answers[i]!); });
      }
      const oldest = (keys: Iterable<string>): string[] => [...keys].filter((key) => alone.has(key))
        .sort((a, b) => madeAt(open.get(a)!.row) - madeAt(open.get(b)!.row) || (a < b ? -1 : 1)).slice(0, 1);
      let first = ringsOf(open.keys(), waitsFor).flatMap(oldest);
      if (first.length === 0) first = oldest(open.keys());
      if (first.length === 0) {
        for (const [object, records] of batches([...open.values()], this.batch)) await close(object, records, records.map(() => undefined));
        return;
      }
      for (const [object, records] of batches(first.map((key) => open.get(key)!), this.batch)) {
        ready.push(...await close(object, records, records.map(({ row }) => alone.get(keyOf(object, row.id)))));
      }
    }
  }

  private tallyOf(object: string): OwningCompanyBackfillObject & { byCompany: Map<string, number> } {
    let tally = this.tallies.get(object);
    if (!tally) {
      tally = {
        object, empty: 0, decided: 0, companies: [], undecided: 0, sampleUndecidedIds: [], duplicates: 0,
        written: 0, changedMeanwhile: 0, failed: 0, byCompany: new Map(),
      };
      this.tallies.set(object, tally);
    }
    return tally;
  }

  /** Count these records, and on an apply write the ones that have an answer. */
  private async settle(object: string, rows: ReadonlyArray<Row>, companies: ReadonlyArray<string | undefined>): Promise<void> {
    const tally = this.tallyOf(object);
    for (const { field, target } of sourceLookupsOf(this.engine, object)) {
      if (!this.engine.getObject(target) && rows.some((row) => idOf(row[field]) !== undefined)) this.passedOver.add(`${object}.${field} (${target})`);
    }
    const answered: Decided[] = [];
    rows.forEach((row, i) => {
      const company = companies[i];
      tally.empty += 1;
      if (company !== undefined) {
        answered.push({ row, company });
        return;
      }
      tally.undecided += 1;
      if (tally.sampleUndecidedIds.length < MAX_SAMPLE_IDS) tally.sampleUndecidedIds.push(String(row.id));
    });
    const judge = this.judgeOf(object);
    const handOver = this.options.handOver?.holds(object) === true ? this.options.handOver : undefined;
    let open = answered;
    while (open.length > 0) {
      const refused = await judge.refusedOf(open.map(({ row, company }) => ({ row, companyId: company })));
      const decided = open.filter((_, i) => !refused.has(i));
      const held = open.filter((_, i) => refused.has(i));
      for (const { company } of decided) {
        tally.decided += 1;
        tally.byCompany.set(company, (tally.byCompany.get(company) ?? 0) + 1);
      }
      let missed = tally.failed;
      if (handOver) {
        const kept: Decided[] = [];
        for (const one of decided) if (await this.writeElsewhere(handOver, object, one, tally)) kept.push(one);
        missed = decided.length - kept.length;
        if (this.report.applied) judge.forget();
        else await this.keepOnly(object, judge, kept, missed > 0);
      } else if (this.report.applied) {
        if (decided.length > 0) await this.write(object, decided, tally);
        judge.forget();
        missed = tally.failed - missed;
      } else {
        for (const { row, company } of decided) this.remember(object, row, company);
        missed = 0;
      }
      // Where a write failed, the number it was to take may be free for the next record.
      if (missed === 0) {
        for (const one of held) this.leave(object, one, tally);
        return;
      }
      open = held;
    }
  }

  /** Have the caller write one record, or on a dry run decide it. Answers whether the record keeps the company. */
  private async writeElsewhere(
    handOver: NonNullable<OwningCompanyBackfillOptions['handOver']>, object: string, one: Decided,
    tally: OwningCompanyBackfillObject & { byCompany: Map<string, number> },
  ): Promise<boolean> {
    const { row, company } = one;
    try {
      const became = await handOver.write({ object, recordId: String(row.id), companyId: company, organizationId: this.organizationId });
      if (became === 'changedMeanwhile') tally.changedMeanwhile += 1;
      else if (became === 'left' || !this.report.applied) this.remember(object, row, company);
      else tally.written += 1;
      return became !== 'left';
    } catch (error) {
      if (handOver.ends?.(error)) throw error;
      if (isSummaryRecomputeRefusal(error)) {
        this.logger.warn(`[owning-company-backfill] ${object}: ${staleRollUps(error)}`);
        tally.written += 1;
        return true;
      }
      if ((error as { code?: unknown } | null)?.code === 'CONCURRENT_UPDATE') {
        tally.changedMeanwhile += 1;
        return true;
      }
      this.fail(object, one, tally, error);
      return false;
    }
  }

  /** On a dry run nothing is stored, so the judge is told again which records keep their number once one of them does not. */
  private async keepOnly(object: string, judge: CompanyDuplicates, kept: readonly Decided[], missed: boolean): Promise<void> {
    if (!judge.judges) return;
    const all = [...(this.kept.get(object) ?? []), ...kept];
    this.kept.set(object, all);
    if (!missed) return;
    judge.forget();
    await judge.refusedOf(all.map(({ row, company }) => ({ row, companyId: company })));
  }

  /** A write that did not go through: a number its company holds after all, or a failure. */
  private fail(object: string, one: Decided, tally: OwningCompanyBackfillObject & { byCompany: Map<string, number> }, error: unknown): void {
    const { row, company } = one;
    if (this.judgeOf(object).judges && isUniqueViolationError(error)) {
      // Another writer took the number since it was asked, or the database reads the two as one.
      tally.decided -= 1;
      const share = tally.byCompany.get(company)! - 1;
      if (share > 0) tally.byCompany.set(company, share); else tally.byCompany.delete(company);
      this.leave(object, one, tally);
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    this.logger.warn(`[owning-company-backfill] ${object} record ${String(row.id)}: ${message}`);
    tally.failed += 1;
    this.report.failures.push({ object, recordId: String(row.id), error: rowFailureSentence(error, object, message) });
    this.remember(object, row, company);
  }

  private judgeOf(object: string): CompanyDuplicates {
    let judge = this.judges.get(object);
    if (!judge) {
      judge = new CompanyDuplicates(object, this.engine.getObject(object), (name, query) => this.find(name, query), !this.options.columnAbsent?.(object));
      this.judges.set(object, judge);
    }
    return judge;
  }

  /** Leave this record empty and list it: its company already holds its number. */
  private leave(object: string, { row, company }: Decided, tally: OwningCompanyBackfillObject): void {
    tally.duplicates += 1;
    this.report.duplicates.push({ object, recordId: String(row.id), companyId: company, companyName: this.names.get(company) ?? null });
    this.remember(object, row, company);
  }

  private remember(object: string, row: Row, company: string): void {
    if (!this.sources.has(object)) return;
    let known = this.unstored.get(object);
    if (!known) { known = new Map(); this.unstored.set(object, known); }
    known.set(String(row.id), company);
  }

  /**
   * Write one batch, in one transaction where the database has them. A batch that
   * fails is written record by record. A record that was edited since it was read
   * is read and written again, so that the time of that edit stays.
   */
  private async write(object: string, decided: ReadonlyArray<Decided>, tally: OwningCompanyBackfillObject & { byCompany: Map<string, number> }): Promise<void> {
    const entries = decided.map(({ row, company, untimed }) => {
      const time = row[UPDATED_AT] != null ? { [UPDATED_AT]: row[UPDATED_AT] } : {};
      return {
        where: { id: row.id as string, [COMPANY_FIELD]: null, ...(untimed ? {} : time) },
        data: { [COMPANY_FIELD]: company, ...time },
      };
    });
    let result: EngineUpdateEachResult;
    try {
      result = await withTransientRetry(() => this.engine.updateEach(object, entries, {
        context: { ...this.context, preserveAudit: true, skipAutomations: true },
      }), this.options.retry ?? {});
    } catch (error) {
      if (isSummaryRecomputeRefusal(error)) {
        // The records are stored; a roll-up above them is not recomputed.
        this.logger.warn(`[owning-company-backfill] ${object}: ${staleRollUps(error)}`);
        result = error.written as EngineUpdateEachResult;
      } else if (decided.length > 1) {
        for (const one of decided) await this.write(object, [one], tally);
        return;
      } else {
        this.fail(object, decided[0]!, tally, error);
        return;
      }
    }
    tally.written += result.changed;
    if (result.unchanged.length === 0) return;

    // The record is gone, its column is no longer empty, or it was edited.
    const left = result.unchanged.map((i) => decided[i]!);
    const timed = UPDATED_AT in this.fieldsOf(object);
    const stored = new Map((await this.find(object, {
      where: { id: { $in: left.map(({ row }) => row.id) } },
      fields: ['id', COMPANY_FIELD, ...(timed ? [UPDATED_AT] : [])],
      context: this.context,
    })).map((row) => [String(row.id), row]));
    const again: Decided[] = [];
    for (const { row, company, untimed } of left) {
      const now = stored.get(String(row.id));
      const mark = idOf(now?.[COMPANY_FIELD]);
      // A write that was repeated finds its own company there.
      if (mark === company) tally.written += 1;
      else if (!now || mark !== undefined || untimed || row[UPDATED_AT] == null) tally.changedMeanwhile += 1;
      else {
        again.push({
          row: { ...row, [UPDATED_AT]: now[UPDATED_AT] },
          company,
          untimed: sameTime(now[UPDATED_AT], row[UPDATED_AT]),
        });
      }
    }
    if (again.length > 0) await this.write(object, again, tally);
  }

  /** Put the finished object in the report. */
  private close(object: string): void {
    const found = this.tallies.get(object);
    if (!found) return;
    const { byCompany, ...tally } = found;
    tally.companies = [...byCompany].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))
      .map(([companyId, records]) => ({ companyId, companyName: this.names.get(companyId) ?? null, records }));
    this.entry.objects.push(tally);
    for (const count of ['empty', 'decided', 'undecided', 'written', 'changedMeanwhile'] as const) this.report[count] += tally[count];
  }
}

function without(row: Row, fields: readonly string[]): Row {
  return { ...row, ...Object.fromEntries(fields.map((field) => [field, null])) };
}

/** The records object by object, at most `batch` at a time. */
function* batches(records: readonly OpenRecord[], batch: number): Generator<[string, OpenRecord[]]> {
  const byObject = new Map<string, OpenRecord[]>();
  for (const record of records) {
    const list = byObject.get(record.object);
    if (list) list.push(record); else byObject.set(record.object, [record]);
  }
  for (const [object, list] of byObject) {
    for (let i = 0; i < list.length; i += batch) yield [object, list.slice(i, i + batch)];
  }
}

/** The rings among records that each wait for one other. */
function ringsOf(keys: Iterable<string>, waitsFor: ReadonlyMap<string, string>): string[][] {
  const seen = new Set<string>();
  const rings: string[][] = [];
  for (const start of keys) {
    const path: string[] = [];
    let key: string | undefined = start;
    while (key !== undefined && !seen.has(key)) {
      seen.add(key);
      path.push(key);
      key = waitsFor.get(key);
    }
    const from = key === undefined ? -1 : path.indexOf(key);
    if (from >= 0) rings.push(path.slice(from));
  }
  return rings;
}

/** The instant a stored time names, if it names one. */
function timeOf(value: unknown): number | undefined {
  const at = value instanceof Date ? value.getTime() : Date.parse(String(value));
  return Number.isNaN(at) ? undefined : at;
}

function sameTime(a: unknown, b: unknown): boolean {
  return (timeOf(a) ?? String(a)) === (timeOf(b) ?? String(b));
}

/** When a record was made; a record that does not say comes last. */
function madeAt(row: Row): number {
  return timeOf(row[CREATED_AT]) ?? Number.MAX_SAFE_INTEGER;
}

/** Which roll-ups a stored batch has left stale. */
function staleRollUps({ message, failures = [] }: SummaryRecomputeRefusal): string {
  const named = failures.map(({ parentObject, parentId, field }) => `${parentObject}.${field} of ${parentId}`);
  return named.length > 0 ? `the companies are written, but these roll-ups could not be recomputed and may be stale: ${named.join(', ')}` : message;
}

/** Human-readable report body, shared by the dry run and the apply. */
export function formatOwningCompanyBackfillReport(report: OwningCompanyBackfillReport): string[] {
  const { applied } = report;
  const lines: string[] = [];
  if (!report.organizations.some(({ companies }) => companies > 0)) {
    return ['No organization has a business unit of kind Company, so no record belongs to a company: nothing to fill.'];
  }
  if (report.empty > 0) lines.push(...report.notes.map((note) => `⚠ ${note}`), '');
  for (const { organizationId, companies, objects } of report.organizations) {
    const name = organizationId === null ? 'Records without an organization' : `Organization ${organizationId}`;
    if (companies === 0) {
      lines.push(`${name}: no business unit of kind Company, nothing to fill.`);
      continue;
    }
    lines.push(`${name}: ${companies} compan${companies === 1 ? 'y' : 'ies'}`);
    for (const tally of objects) {
      lines.push(`  ${tally.object}: ${tally.empty} record(s) without a company`);
      for (const { companyId, companyName, records } of tally.companies) {
        lines.push(`    ${applied ? 'to' : 'would go to'} ${companyName ?? companyId} (${companyId}): ${records}`);
      }
      if (tally.undecided > 0) {
        lines.push(`    cannot be decided, ${applied ? 'left' : 'would stay'} empty: ${tally.undecided} (e.g. ${tally.sampleUndecidedIds.join(', ')})`);
      }
      if (tally.duplicates > 0) lines.push(`    number already used in their company, ${applied ? 'left' : 'would stay'} empty: ${tally.duplicates}`);
      if (tally.changedMeanwhile > 0) lines.push(`    filled or deleted by someone else during the run, left as they are: ${tally.changedMeanwhile}`);
      if (tally.failed > 0) lines.push(`    could not be written: ${tally.failed}`);
    }
  }
  if (report.empty === 0) lines.push('✓ Every record that can carry a company has one — nothing to fill.');
  else {
    lines.push('', applied
      ? `Wrote the company of ${report.written} record(s); ${report.undecided} cannot be decided and stay empty.`
      : `Would write the company of ${report.decided} record(s); ${report.undecided} cannot be decided and would stay empty.`);
  }
  if (report.duplicates.length > 0) {
    lines.push(`⚠ ${report.duplicates.length} record(s) ${applied ? 'stay' : 'would stay'} without a company: it already has a record with the same value of a field that is unique inside a company.`);
    for (const { object, recordId, companyId, companyName } of report.duplicates.slice(0, MAX_LISTED_FAILURES)) {
      lines.push(`  • ${object} ${recordId}: ${companyName ?? companyId} (${companyId})`);
    }
    if (report.duplicates.length > MAX_LISTED_FAILURES) lines.push(`  … and ${report.duplicates.length - MAX_LISTED_FAILURES} more; --json lists all of them.`);
    lines.push('Change the value on one of the two records, then run it again.');
  }
  if (report.failures.length > 0) {
    lines.push(`✗ ${report.failures.length} record(s) ${applied ? 'could' : 'would'} not be written:`);
    for (const { object, recordId, error } of report.failures.slice(0, MAX_LISTED_FAILURES)) lines.push(`  • ${object} ${recordId}: ${error}`);
    if (report.failures.length > MAX_LISTED_FAILURES) lines.push(`  … and ${report.failures.length - MAX_LISTED_FAILURES} more`);
    lines.push('Run it again once they can be: it reads only records that still have no company.');
  }
  if (!applied && report.empty > 0) lines.push('Dry run: no record or table was written. Re-run with --apply to fill.');
  return lines;
}
