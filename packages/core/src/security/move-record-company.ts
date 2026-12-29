// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44086, ADR-0117] Move records to another company of the organization: the
 * one way a person changes `owning_company_id` after a record is created.
 *
 * ## Whose writes (the permission)
 *
 * The CALLER's. Each record moves by one ordinary by-id `update` under the
 * caller's context, carrying {@link MOVE_OWNING_COMPANY}. That option asks; it
 * allows nothing. The write path's ownership step (plugin-security, step 3.5 of
 * the authz middleware) requires the transfer grant for it, by the same function
 * it asks for a change of `owner_id`, and record access, validation rules, hooks
 * and locks apply as they do to any edit. A default visibility that lets own
 * company change a record opens no move to a colleague (`own-company-default.ts`).
 * An update without the option loses the column in the read-only strip, as it
 * always has.
 *
 * `userActions.transfer`, the object's switch of the Change Owner action, is
 * not asked: it is off by default on a `controlled_by_parent` detail, whose
 * owner means nothing, while its company does.
 *
 * ⛔ The company is a fact about the record. The record scope `company`, a default
 * visibility that says "own company", a sharing rule that shares within the
 * record's company (`sharedWith.withinRecordCompany`, plugin-sharing), and a row
 * rule or a sharing rule whose condition names the column decide access by it, so a
 * move can change who reaches the record: the people of such a rule in the former
 * company lose it, those in the new one get it. An approval addressed to a position
 * goes by it as well (plugin-approvals). Nothing here allows or refuses by the
 * company a record is in: the write path's own judges do.
 *
 * ## The target
 *
 * A company the engine offers for the object ({@link MoveCompanyEngine.owningCompanyTargets}):
 * one the caller can read and reaches, in the records' organization, never the top
 * unit of a group. {@link assertTargetCompany} refuses any other before the first
 * write. The write path judges the value again on each record.
 *
 * ## The details
 *
 * Moving a record changes that record. Its details, the objects whose one
 * `master_detail` field points at it ({@link companyDetailsOf}), keep their
 * company unless the request names their object. Then those rows move that carry
 * the company their master had, and with each of them, by the same rule, what
 * is under it. A row of another company stays: somebody put it there. Every one
 * is its own by-id update with its own verdict.
 *
 * One call starts at most {@link USER_WORK_TRANSFER_ROW_CAP} details, in the
 * order of their ids. It finishes what is under the ones it moved, and counts the
 * ones it did not start (`remaining`). By then their master is in the new
 * company, so a call that goes on says which company the details are still in
 * (`from`). It starts from the lowest id again, the refused ones included.
 *
 * ## A number the company already has
 *
 * A field can be unique inside a company (ADR-0120, `unique: 'company'`). A
 * record whose value a record of the target company already holds is refused by
 * the database, that record alone, and reported like any other refusal
 * (`UNIQUE_VIOLATION`). A preview that names the target says beforehand which
 * ones these are ({@link MoveCompanyPreview.duplicates}).
 */

import {
  canServeApiOperation,
  type EnableLike,
  referenceTargetOf,
  resolveInjectedColumnProvenance,
  resolveInjectedSystemColumns,
} from '@objectstack/spec/data';
import { SystemFieldName } from '@objectstack/spec/system';
import { isSummaryRecomputeRefusal } from '@objectstack/types';
import { writeScopeObjectOf, type NameableCompanies } from '../nameable-companies.js';
import { objectNotFoundError } from '../utils/object-not-found.js';
import { objectPackageDisabledError } from '../utils/object-package-disabled.js';
import { operationUserMessage } from '../utils/operation-user-message.js';
import { CompanyDuplicates } from './company-duplicates.js';
import {
  failureOf,
  USER_WORK_TRANSFER_ROW_CAP,
  UserWorkTransferRefusal,
  type UserWorkEngine,
  type UserWorkFailureDescriber,
  type UserWorkTransferFailure,
} from './user-assigned-work.js';

/**
 * The write option of a move, on a by-id `update` whose data carries
 * `owning_company_id`. A symbol, so no request body and no sandboxed script can
 * carry it; `Symbol.for`, because the writer, the authorization step and the
 * engine may hold different copies of this package.
 */
export const MOVE_OWNING_COMPANY: unique symbol = Symbol.for('objectstack.engine.moveOwningCompany');

/** Does this write ask to move a record to another company? */
export function asksToMoveOwningCompany(options: unknown): boolean {
  return (options as Record<symbol, unknown> | null | undefined)?.[MOVE_OWNING_COMPANY] === true;
}

const COMPANY_FIELD = SystemFieldName.OWNING_COMPANY_ID;
/** How many details are read, moved and followed down at a time. */
const DETAIL_CHUNK = 100;

type AnyRec = Record<string, unknown>;
/** A company's id, or `null` for a record that has none. */
export type RecordCompany = string | null;

/** One company a record may be moved to, or created in. */
export interface OwningCompanyTarget {
  id: string;
  name: string;
}

/** The slice of the data engine this module reads and writes through: its public methods. */
export interface MoveCompanyEngine extends Pick<UserWorkEngine, 'getConfigs' | 'count' | 'find' | 'update' | 'registry'> {
  /** The registered object definition, `undefined` when no object has the name. */
  getSchema(object: string): unknown;
  /**
   * The companies this caller may put a record of `object` in, by name: those
   * they can read and may name (`nameable-companies.ts`). `organizationId` is the organization the records are in, where the caller's
   * context names none.
   */
  owningCompanyTargets(object: string, options: { organizationId?: string; context: unknown }): Promise<OwningCompanyTarget[]>;
  /**
   * Which companies this caller may name for a record of `object`, and take one
   * out of. Of an engine without it a preview says nothing of the company a
   * record is in ({@link MoveCompanyPreview.unreached}); the move judges it anyway.
   */
  nameableOwningCompanies?(object: string, options: { organizationId?: string; context: unknown }): Promise<NameableCompanies>;
}

/** One detail object of a record, linked by its one `master_detail` field. */
export interface CompanyDetail {
  object: string;
  label: string;
  /** The detail's reference field to its master. */
  field: string;
}

/** What happened to the rows of one detail object. */
export interface MoveCompanyDetailOutcome {
  object: string;
  field: string;
  updated: number;
  failed: number;
  failures: UserWorkTransferFailure[];
  /** Rows of the master's former company that this call did not start. */
  remaining: number;
  /** The caller's read of these rows was refused or failed: they did not move. */
  readFailure?: { code: string; message: string };
}

/** What {@link moveRecordsToCompany} answers. */
export interface MoveCompanyReport {
  object: string;
  field: string;
  companyId: string;
  updated: number;
  /** Records that were in the company already, and were not written. */
  unchanged: number;
  failed: number;
  /** Every record that did not move, none left out. */
  failures: UserWorkTransferFailure[];
  /** Every record that moved, and the company it was in. */
  moved: Array<{ id: string; from: RecordCompany }>;
  /** One outcome per detail object named, and per object under those that had a row to move; absent when none was named. */
  details?: MoveCompanyDetailOutcome[];
}

/** So many records of one company. */
export interface CompanyCount {
  companyId: RecordCompany;
  count: number;
}

/** What a move of the previewed records would find in one detail object. */
export interface MoveCompanyDetailPreview extends CompanyDetail {
  /** Rows in the same company as their master, per company the previewed records are in. These are what the move offers to take along. */
  byCompany: CompanyCount[];
  /** Rows without a company, under a master that has one. They stay as they are. */
  none: number;
  /** Rows of another company than their master's. They stay as they are. */
  other: number;
  /** The objects under this one, whose rows go along by the same rule. */
  below: Array<{ object: string; label: string }>;
  /** Of the rows of `byCompany`, how many stay, as {@link MoveCompanyPreview.unreached} says it. Absent for none. */
  unreached?: { count: number; message: string };
  /**
   * Of the rows that go along, and of those under them, the ones the target
   * company cannot take: it holds a record with the same value of a field that
   * is unique inside a company. Present where the preview names a target the
   * caller may move these rows to.
   */
  duplicates?: Array<{ object: string; id: string }>;
  /** Rows that go along and were not compared, because one call compares only so many. Present with `duplicates`. */
  notCompared?: number;
}

/** What {@link previewMoveToCompany} answers. Every count is of what the caller can read. */
export interface MoveCompanyPreview {
  object: string;
  companies: OwningCompanyTarget[];
  /** The records by the company they are in now, in the order first met. */
  records: CompanyCount[];
  /** Ids the caller's read did not answer: not there, or not theirs to see. */
  unavailable: number;
  /**
   * The records that stay because the caller does not reach the company they are
   * in, and the sentence the move refuses them with, which names no company.
   * Absent for none.
   */
  unreached?: { ids: string[]; message: string };
  /** The detail objects that hold at least one row of the records. */
  details: MoveCompanyDetailPreview[];
  /**
   * Ids of the records the target company cannot take: it holds a record with
   * the same value of a field that is unique inside a company, or an earlier one
   * of `ids` takes the value there. Present where the preview names a target the
   * caller may move the records to.
   */
  duplicates?: string[];
}

function asRecord(value: unknown): AnyRec | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as AnyRec) : undefined;
}

function invalid(message: string, field?: string): UserWorkTransferRefusal {
  return new UserWorkTransferRefusal(400, 'VALIDATION_ERROR', message, field ? { field, code: 'reference_not_found' } : undefined);
}

/** The id a reference column holds, or `null` for an empty one. */
function companyOf(row: AnyRec): RecordCompany {
  const value = row[COMPANY_FIELD];
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' && value !== '' ? value : null;
}

function labelOf(def: AnyRec, name: string): string {
  return typeof def.label === 'string' && def.label.length > 0 ? def.label : name;
}

/** The field definitions of an object by name, from either registered `fields` shape. */
function fieldEntries(def: AnyRec): Array<[string, AnyRec]> {
  const named: Array<[unknown, unknown]> = Array.isArray(def.fields)
    ? def.fields.map((field) => [asRecord(field)?.name, field])
    : Object.entries(asRecord(def.fields) ?? {});
  return named.flatMap(([name, field]) => {
    const entry = asRecord(field);
    return typeof name === 'string' && entry ? [[name, entry] as [string, AnyRec]] : [];
  });
}

/** Does this object carry the platform's company column, with storage behind it? */
export function carriesCompanyColumn(def: unknown): boolean {
  return resolveInjectedSystemColumns(def).owningCompany
    && resolveInjectedColumnProvenance(def, COMPANY_FIELD) === 'injected-provisioned';
}

/** The definition of an object whose records have a company; throws otherwise, before anything is read. */
export function companyObjectDefinition(engine: Pick<MoveCompanyEngine, 'getSchema' | 'registry'>, object: string): AnyRec {
  const def = asRecord(engine.getSchema(object));
  if (!def) throw objectNotFoundError(object);
  if (engine.registry?.isObjectPackageDisabled?.(object) === true) throw objectPackageDisabledError(object);
  if (!carriesCompanyColumn(def)) throw invalid(`Records of '${object}' do not belong to a company, so none can be chosen for them`);
  return def;
}

/**
 * The detail objects of `parent` whose rows can move along with it: those with
 * exactly one `master_detail` field (one with two has no single master, as
 * ADR-0117 reads it for a new record), pointing at `parent`, that carry the
 * column and whose declared API exposure lets the caller update them. Objects of
 * a disabled package are left out. In registration order.
 */
export function companyDetailsOf(engine: Pick<MoveCompanyEngine, 'getConfigs' | 'registry'>, parent: string): CompanyDetail[] {
  const out: CompanyDetail[] = [];
  for (const candidate of Object.values(engine.getConfigs() ?? {})) {
    const def = asRecord(candidate);
    const object = typeof def?.name === 'string' ? def.name : undefined;
    if (!def || !object || object === parent) continue;
    if (engine.registry?.isObjectPackageDisabled?.(object) === true) continue;
    const masters = fieldEntries(def).filter(([, field]) => field.type === 'master_detail');
    if (masters.length !== 1 || targetOf(masters[0]![1]) !== parent) continue;
    if (!carriesCompanyColumn(def)) continue;
    if (!canServeApiOperation(asRecord(def.enable) as EnableLike | undefined, 'update')) continue;
    out.push({ object, label: labelOf(def, object), field: masters[0]![0] });
  }
  return out;
}

/** The object a reference field points at, or `undefined` (an unreadable declaration included). */
function targetOf(field: AnyRec): string | undefined {
  try {
    return referenceTargetOf(field);
  } catch {
    return undefined;
  }
}

/** Refuse a list of ids one call does not take: empty, longer than `cap`, or with a repeated one. */
function assertIds(ids: readonly string[], cap: number): void {
  if (ids.length === 0) throw invalid('ids must list at least one record id');
  if (ids.length > cap) {
    throw invalid(`ids lists ${ids.length} records; one call takes at most ${cap}. Send the rest in further calls`);
  }
  const repeated = ids.find((id, index) => ids.indexOf(id) !== index);
  if (repeated !== undefined) throw invalid(`ids lists "${repeated}" more than once; name each record once`);
}

/** The records as the caller reads them now, by id, and the one organization they are in (none where they differ). */
async function readRecords(engine: MoveCompanyEngine, object: string, def: AnyRec, ids: readonly string[], context: unknown) {
  const ofOrganizations = fieldEntries(def).some(([name]) => name === SystemFieldName.ORGANIZATION_ID);
  const found = await engine.find(object, {
    where: { id: idsIn(ids) },
    fields: ['id', COMPANY_FIELD, ...(ofOrganizations ? [SystemFieldName.ORGANIZATION_ID] : [])],
    limit: ids.length,
    context,
  });
  const rows = new Map<string, AnyRec>((Array.isArray(found) ? found : []).map((row) => [String(row.id), row]));
  const organizations = new Set([...rows.values()].map((row) => row[SystemFieldName.ORGANIZATION_ID] ?? undefined));
  const [only] = organizations.size === 1 ? organizations : [undefined];
  return { rows, organizationId: only === undefined ? undefined : String(only) };
}

/** Bare equality for one id, `$in` for several. */
function idsIn(ids: readonly string[]): unknown {
  return ids.length === 1 ? ids[0] : { $in: [...ids] };
}

/**
 * May this caller put records of `object` in `companyId`? The one check of a
 * move's target, asked once before any write. Everything a target has to be
 * belongs here.
 */
async function assertTargetCompany(
  engine: MoveCompanyEngine, object: string, companyId: string, organizationId: string | undefined, context: unknown,
): Promise<OwningCompanyTarget[]> {
  const options = { ...(organizationId !== undefined ? { organizationId } : {}), context };
  const targets = await engine.owningCompanyTargets(object, options);
  if (!targets.some((target) => target.id === companyId)) {
    const nameable = await engine.nameableOwningCompanies?.(object, options);
    throw invalid(`companyId "${companyId}" is no company of the organization that you can choose`
      + (!nameable || nameable.every ? '' : ` for '${object}': you can choose a company you belong to, or one your write scope on the object covers`), 'companyId');
  }
  return targets;
}

/** The companies of `marks` whose records of `object` the caller cannot move: out of that company, or into `companyId` where one is named. */
async function marksThatStay(
  engine: MoveCompanyEngine, object: string, marks: readonly RecordCompany[], companyId: string | undefined, options: { organizationId?: string; context: unknown },
): Promise<Set<RecordCompany>> {
  const leaving = marks.filter((mark) => mark !== companyId);
  const nameable = leaving.length === 0 ? undefined : await engine.nameableOwningCompanies?.(object, options);
  if (!nameable || nameable.every) return new Set();
  const stuck = companyId !== undefined && !nameable.names(companyId);
  const left = await Promise.all(leaving.map(async (mark) => !stuck && nameable.mayLeave(mark)));
  return new Set(leaving.filter((_, at) => !left[at]));
}

/**
 * One record's move: a by-id update as the caller that says what it asks for.
 * Resolves once the write landed, which it also did where a roll-up over the
 * record could not be computed after it (`ERR_SUMMARY_RECOMPUTE`).
 */
async function writeCompany(engine: MoveCompanyEngine, object: string, id: string, companyId: string, context: unknown): Promise<void> {
  // Strict, so that a write the engine would strip is refused, never reported as a move.
  const options = { where: { id }, context, strictReadonlyWrites: true, [MOVE_OWNING_COMPANY]: true };
  try {
    await engine.update(object, { [COMPANY_FIELD]: companyId }, options);
  } catch (err) {
    if (!isSummaryRecomputeRefusal(err)) throw err;
  }
}

/**
 * Puts these rows of an object in the target company, in this order, and
 * answers the ones that did not go, each with the reason. The move writes; the
 * preview only judges.
 */
type PlaceRows = (object: string, ids: readonly string[]) => Promise<Map<string, unknown>>;

/** The move's {@link PlaceRows}: one by-id write per row, as the caller. */
function writingTo(engine: MoveCompanyEngine, companyId: string, context: unknown): PlaceRows {
  return async (object, ids) => {
    const refused = new Map<string, unknown>();
    for (const id of ids) {
      try {
        await writeCompany(engine, object, id, companyId, context);
      } catch (err) {
        refused.set(id, err);
      }
    }
    return refused;
  };
}

/** Masters by the company they were in before the move. */
type ByFormerCompany = Map<RecordCompany, string[]>;

function addTo(groups: ByFormerCompany, company: RecordCompany, id: string): void {
  const group = groups.get(company);
  if (group) group.push(id);
  else groups.set(company, [id]);
}

/** Moves the details of moved records, and keeps the outcome of each object they are in. */
class DetailMove {
  readonly outcomes: MoveCompanyDetailOutcome[] = [];

  constructor(
    private readonly engine: MoveCompanyEngine,
    private readonly companyId: string,
    private readonly context: unknown,
    private budget: number,
    private readonly place: PlaceRows,
    private readonly describe?: UserWorkFailureDescriber,
    /** Asked about a read that failed, before it is reported as the outcome's `readFailure`; may throw to end the walk. */
    private readonly unread?: (err: unknown) => void,
  ) {}

  /** Move the rows of each of `details` that point at one of `masters` and carry the company it had. */
  async run(details: readonly CompanyDetail[], masters: ByFormerCompany): Promise<void> {
    for (const detail of details) {
      const outcome = this.outcomeOf(detail);
      for (const [from, ids] of masters) {
        if (from === this.companyId) continue;
        try {
          await this.moveRows(detail, outcome, { [detail.field]: idsIn(ids), [COMPANY_FIELD]: from }, from, true);
        } catch (err) {
          this.unread?.(err);
          const { code, message } = failureOf(ids[0], err, detail.object, this.describe);
          outcome.readFailure ??= { code, message };
        }
      }
    }
  }

  private outcomeOf(detail: CompanyDetail): MoveCompanyDetailOutcome {
    let outcome = this.outcomes.find((o) => o.object === detail.object);
    if (!outcome) {
      outcome = { object: detail.object, field: detail.field, updated: 0, failed: 0, failures: [], remaining: 0 };
      this.outcomes.push(outcome);
    }
    return outcome;
  }

  /**
   * Work through the rows `where` matches, a chunk at a time, each chunk with
   * what is under it. The next chunk starts after the last id of this one: a
   * moved row stops matching and a refused one does not, so an offset would skip
   * rows. `counted`: this level stops at the call's budget; a level under a moved
   * row is always finished.
   */
  private async moveRows(detail: CompanyDetail, outcome: MoveCompanyDetailOutcome, where: AnyRec, from: RecordCompany, counted: boolean): Promise<void> {
    let last: string | undefined;
    for (;;) {
      const next = last === undefined ? where : { ...where, id: { $gt: last } };
      const limit = counted ? Math.min(DETAIL_CHUNK, this.budget) : DETAIL_CHUNK;
      if (limit <= 0) {
        outcome.remaining += await this.engine.count(detail.object, { where: next, context: this.context });
        return;
      }
      const found = await this.engine.find(detail.object, {
        where: next, fields: ['id'], orderBy: [{ field: 'id', order: 'asc' }], limit, context: this.context,
      });
      const ids = (Array.isArray(found) ? found : []).map((row) => String(row.id));
      if (ids.length === 0) return;
      last = ids[ids.length - 1];
      if (counted) this.budget -= ids.length;
      const refused = await this.place(detail.object, ids);
      const moved = ids.filter((id) => !refused.has(id));
      outcome.updated += moved.length;
      outcome.failed += refused.size;
      for (const [id, err] of refused) outcome.failures.push(failureOf(id, err, detail.object, this.describe));
      if (moved.length > 0) await this.moveBelow(detail, moved, from);
    }
  }

  private async moveBelow(detail: CompanyDetail, masters: readonly string[], from: RecordCompany): Promise<void> {
    for (const below of companyDetailsOf(this.engine, detail.object)) {
      const where = { [below.field]: idsIn(masters), [COMPANY_FIELD]: from };
      const known = this.outcomes.some((o) => o.object === below.object);
      const outcome = this.outcomeOf(below);
      try {
        await this.moveRows(below, outcome, where, from, false);
      } catch (err) {
        this.unread?.(err);
        const { code, message } = failureOf(masters[0], err, below.object, this.describe);
        outcome.readFailure ??= { code, message };
      }
      if (!known && outcome.updated + outcome.failed === 0 && !outcome.readFailure) this.outcomes.splice(this.outcomes.indexOf(outcome), 1);
    }
  }
}

/** The details a request names, each one of {@link companyDetailsOf}'s; throws on any other name. */
function namedDetails(engine: MoveCompanyEngine, object: string, names: readonly string[]): CompanyDetail[] {
  const offered = companyDetailsOf(engine, object);
  return [...new Set(names)].map((name) => {
    const detail = offered.find((d) => d.object === name);
    if (!detail) throw invalid(`'${name}' is no detail of '${object}' whose records can move along to another company`);
    return detail;
  });
}

/**
 * Move up to {@link USER_WORK_TRANSFER_ROW_CAP} records to `companyId`, as the
 * caller, one by-id update each, and report every one that did not move. See the
 * module header for the permission, the target and the details.
 *
 * Refuses the whole call before any write: a list {@link assertIds} does not
 * take, a target that is not on offer, an object whose records have no company,
 * or a name in `details` that is no detail (`400 VALIDATION_ERROR`); an unknown
 * object or one of a disabled package (`404`).
 */
export async function moveRecordsToCompany(
  engine: MoveCompanyEngine,
  object: string,
  ids: readonly string[],
  companyId: string,
  context: unknown,
  options: {
    /** The detail objects whose rows of the same company go along. */
    details?: readonly string[];
    /**
     * Go on with a move that left details behind: the company they are still in.
     * Records already in `companyId` then take those details along too.
     */
    from?: RecordCompany;
    describeFailure?: UserWorkFailureDescriber;
    rowCap?: number;
  } = {},
): Promise<MoveCompanyReport> {
  const cap = options.rowCap ?? USER_WORK_TRANSFER_ROW_CAP;
  assertIds(ids, USER_WORK_TRANSFER_ROW_CAP);
  const def = companyObjectDefinition(engine, object);
  const details = namedDetails(engine, object, options.details ?? []);
  const { rows, organizationId } = await readRecords(engine, object, def, ids, context);
  await assertTargetCompany(engine, object, companyId, organizationId, context);

  const report: MoveCompanyReport = {
    object, field: COMPANY_FIELD, companyId, updated: 0, unchanged: 0, failed: 0, failures: [], moved: [],
  };
  const place = writingTo(engine, companyId, context);
  const masters: ByFormerCompany = new Map();
  for (const id of ids) {
    const row = rows.get(id);
    const from = row ? companyOf(row) : null;
    if (from === companyId) {
      report.unchanged += 1;
      if (options.from !== undefined) addTo(masters, options.from, id);
      continue;
    }
    const refused = await place(object, [id]);
    if (refused.has(id)) {
      report.failed += 1;
      report.failures.push(failureOf(id, refused.get(id), object, options.describeFailure));
    } else {
      report.updated += 1;
      report.moved.push({ id, from });
      addTo(masters, from, id);
    }
  }
  if (details.length > 0) {
    const move = new DetailMove(engine, companyId, context, cap, place, options.describeFailure);
    await move.run(details, masters);
    report.details = move.outcomes;
  }
  return report;
}

/** Was the caller refused the read itself? */
export function isReadRefusal(err: unknown): boolean {
  const e = err as { code?: unknown; status?: unknown; statusCode?: unknown } | null;
  return e?.code === 'PERMISSION_DENIED' || e?.status === 403 || e?.statusCode === 403;
}

/**
 * Which rows the target company cannot take, because a record of it already
 * holds their value of a field that is unique inside a company
 * ({@link CompanyDuplicates}). The rows are the ones the caller reads. Their
 * values, and whether the company holds them, are read by the system: the answer
 * is the one the database gives to the write, whatever of it the caller sees.
 */
class DuplicateForecast {
  private readonly judges = new Map<string, CompanyDuplicates>();

  constructor(
    private readonly engine: MoveCompanyEngine,
    private readonly companyId: string,
    private readonly context: unknown,
    private readonly mayMove: (object: string) => boolean,
    private readonly rowCap: number,
  ) {}

  /** The rows of `ids` the company cannot take; `undefined` where the caller may not move this object's records. */
  async duplicatesOf(object: string, ids: readonly string[]): Promise<Set<string> | undefined> {
    if (!this.mayMove(object)) return undefined;
    const judge = this.judgeOf(object);
    if (!judge.judges || ids.length === 0) return new Set();
    const found = await this.engine.find(object, {
      where: { id: idsIn(ids) }, fields: [...judge.columns], limit: ids.length,
      context: { isSystem: true, positions: [], permissions: [] },
    });
    const rows = new Map((Array.isArray(found) ? found : []).map((row: AnyRec) => [String(row.id), row]));
    const placed = ids.flatMap((id) => (rows.has(id) ? [{ id, row: rows.get(id)!, companyId: this.companyId }] : []));
    return new Set([...await judge.refusedOf(placed)].map((at) => placed[at]!.id));
  }

  /**
   * The same for the rows of `detail` that go along with `masters`, and for what
   * is under them. Rows the caller is refused to read are not compared; any other
   * failure is thrown, so that it never reads as "no duplicate".
   */
  async ofDetail(detail: CompanyDetail, below: ReadonlyArray<{ object: string }>, masters: ByFormerCompany): Promise<Pick<MoveCompanyDetailPreview, 'duplicates' | 'notCompared'>> {
    if (!this.mayMove(detail.object)) return {};
    if (![detail, ...below].some(({ object }) => this.judgeOf(object).judges)) return { duplicates: [], notCompared: 0 };
    const duplicates: Array<{ object: string; id: string }> = [];
    let comparing = false;
    const walk = new DetailMove(this.engine, this.companyId, this.context, this.rowCap, async (object, ids) => {
      comparing = true;
      const refused = await this.duplicatesOf(object, ids);
      comparing = false;
      for (const id of refused ?? []) duplicates.push({ object, id });
      // Rows the caller may not move stay for another reason, and what is under them stays too.
      return new Map([...refused ?? ids].map((id) => [id, undefined]));
    }, undefined, (err) => {
      if (comparing || !isReadRefusal(err)) throw err;
    });
    await walk.run([detail], masters);
    return { duplicates, notCompared: walk.outcomes[0]?.remaining ?? 0 };
  }

  private judgeOf(object: string): CompanyDuplicates {
    let judge = this.judges.get(object);
    if (!judge) {
      judge = new CompanyDuplicates(object, this.engine.getSchema(object), (name, query) => this.engine.find(name, query));
      this.judges.set(object, judge);
    }
    return judge;
  }
}

/**
 * What {@link moveRecordsToCompany} would do to `ids`, and the companies on
 * offer. Changes nothing. The records and every count are what the caller can
 * read; a detail the caller may not read at all is left out.
 *
 * With `companyId`, the answer also names the records that company cannot take
 * ({@link MoveCompanyPreview.duplicates}). It is judged as the move judges it,
 * and refused with the same `400` where it is not on offer.
 *
 * What stays because of the company it is in is told per company, so it costs no
 * read per record. A detail judged by the scopes of another object than the
 * record is asked about on its own.
 */
export async function previewMoveToCompany(
  engine: MoveCompanyEngine,
  object: string,
  ids: readonly string[],
  context: unknown,
  options: {
    /** The company the records would go to. */
    companyId?: string;
    /** Whether the caller holds the transfer grant on an object. Without it no duplicate is named: they could not try. */
    mayMove?: (object: string) => boolean;
    rowCap?: number;
  } = {},
): Promise<MoveCompanyPreview> {
  assertIds(ids, USER_WORK_TRANSFER_ROW_CAP);
  const def = companyObjectDefinition(engine, object);
  const { rows, organizationId } = await readRecords(engine, object, def, ids, context);
  const { companyId } = options;
  const inOrganization = { ...(organizationId !== undefined ? { organizationId } : {}), context };
  const companies = companyId === undefined
    ? await engine.owningCompanyTargets(object, inOrganization)
    : await assertTargetCompany(engine, object, companyId, organizationId, context);
  const masters: ByFormerCompany = new Map();
  for (const id of ids) {
    const row = rows.get(id);
    if (row) addTo(masters, companyOf(row), id);
  }
  // A company on offer is one the caller may also take a record out of.
  const staysIn = await marksThatStay(
    engine, object, [...masters.keys()].filter((mark) => mark !== null && !companies.some(({ id }) => id === mark)), companyId, inOrganization);
  const message = operationUserMessage('record_company_unreached', context as object | undefined);
  const unreached = [...staysIn].flatMap((mark) => masters.get(mark)!);
  const forecast = companyId === undefined ? undefined : new DuplicateForecast(
    engine, companyId, context, options.mayMove ?? (() => true), options.rowCap ?? USER_WORK_TRANSFER_ROW_CAP,
  );
  const duplicates = await forecast?.duplicatesOf(object, ids.filter((id) => {
    const from = rows.has(id) ? companyOf(rows.get(id)!) : companyId;
    return from !== companyId && !staysIn.has(from!);
  }));
  // What is under a record that stays is not asked to go.
  const going: ByFormerCompany = new Map([...masters].map(([from, group]) => [from, group.filter((id) => !duplicates?.has(id))] as const)
    .filter(([from, group]) => group.length > 0 && !staysIn.has(from)));
  const details: MoveCompanyDetailPreview[] = [];
  for (const detail of rows.size > 0 ? companyDetailsOf(engine, object) : []) {
    const count = (where: AnyRec) => engine.count(detail.object, { where, context });
    let counted: MoveCompanyDetailPreview;
    let detailStaysIn = staysIn;
    try {
      const total = await count({ [detail.field]: idsIn([...rows.keys()]) });
      if (total === 0) continue;
      const byCompany: CompanyCount[] = [];
      let none = 0;
      for (const [companyId, group] of masters) {
        const under = { [detail.field]: idsIn(group) };
        byCompany.push({ companyId, count: await count({ ...under, [COMPANY_FIELD]: companyId }) });
        if (companyId !== null) none += await count({ ...under, [COMPANY_FIELD]: null });
      }
      const same = byCompany.reduce((sum, entry) => sum + entry.count, 0);
      if (writeScopeObjectOf(engine, detail.object) !== writeScopeObjectOf(engine, object)) {
        const marks = byCompany.filter((entry) => entry.count > 0 && !staysIn.has(entry.companyId)).map((entry) => entry.companyId);
        detailStaysIn = new Set([...staysIn, ...await marksThatStay(engine, detail.object, marks, companyId, inOrganization)]);
      }
      const stay = byCompany.reduce((sum, entry) => (detailStaysIn.has(entry.companyId) ? sum + entry.count : sum), 0);
      counted = {
        ...detail, byCompany, none, other: Math.max(0, total - same - none), below: companyDetailsBelow(engine, detail.object),
        ...(stay > 0 ? { unreached: { count: stay, message } } : {}),
      };
    } catch (err) {
      if (!isReadRefusal(err)) throw err;
      continue;
    }
    details.push({ ...counted, ...(forecast && duplicates ? await forecast.ofDetail(
      detail, counted.below, new Map([...going].filter(([from]) => !detailStaysIn.has(from)))) : {}) });
  }
  return {
    object, companies,
    records: [...masters].map(([companyId, group]) => ({ companyId, count: group.length })),
    unavailable: ids.length - rows.size,
    ...(unreached.length > 0 ? { unreached: { ids: unreached, message } } : {}),
    details,
    ...(duplicates ? { duplicates: [...duplicates] } : {}),
  };
}

/** Every detail object under `object`, at any depth, each once. */
function companyDetailsBelow(engine: MoveCompanyEngine, object: string): Array<{ object: string; label: string }> {
  const out = new Map<string, { object: string; label: string }>();
  const walk = (parent: string): void => {
    for (const detail of companyDetailsOf(engine, parent)) {
      if (detail.object === object || out.has(detail.object)) continue;
      out.set(detail.object, { object: detail.object, label: detail.label });
      walk(detail.object);
    }
  };
  walk(object);
  return [...out.values()];
}
