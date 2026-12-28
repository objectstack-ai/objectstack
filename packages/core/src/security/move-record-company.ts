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
 * and locks apply as they do to any edit. An update without the option loses the
 * column in the read-only strip, as it always has.
 *
 * `userActions.transfer`, the object's switch of the Change Owner action, is
 * not asked: it is off by default on a `controlled_by_parent` detail, whose
 * owner means nothing, while its company does.
 *
 * ⛔ The company is a fact about the record. Of the permissions only the record
 * scope `company` reads it, and of the sharing rules only one that shares within
 * the record's company (`sharedWith.withinRecordCompany`, plugin-sharing). So a
 * move changes who reaches the record for those who hold that scope and for the
 * people of such a rule: those in the former company lose the record, those in the
 * new one get it. It changes nothing for anybody else. Nothing here allows or
 * refuses by the company a record is in: the write path's own judges do.
 *
 * ## The target
 *
 * A company the engine offers for the object ({@link MoveCompanyEngine.owningCompanyTargets}):
 * one the caller can read, in the records' organization, never the top unit of
 * a group. {@link assertTargetCompany} is the one place that decides it. The
 * engine judges the value again on each write.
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
import { objectNotFoundError } from '../utils/object-not-found.js';
import { objectPackageDisabledError } from '../utils/object-package-disabled.js';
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
   * The companies this caller may put a record of `object` in, by name.
   * `organizationId` is the organization the records are in, where the caller's
   * context names none.
   */
  owningCompanyTargets(object: string, options: { organizationId?: string; context: unknown }): Promise<OwningCompanyTarget[]>;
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
}

/** What {@link previewMoveToCompany} answers. Every count is of what the caller can read. */
export interface MoveCompanyPreview {
  object: string;
  companies: OwningCompanyTarget[];
  /** The records by the company they are in now, in the order first met. */
  records: CompanyCount[];
  /** Ids the caller's read did not answer: not there, or not theirs to see. */
  unavailable: number;
  /** The detail objects that hold at least one row of the records. */
  details: MoveCompanyDetailPreview[];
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
): Promise<void> {
  const targets = await engine.owningCompanyTargets(object, { ...(organizationId !== undefined ? { organizationId } : {}), context });
  if (!targets.some((target) => target.id === companyId)) {
    throw invalid(`companyId "${companyId}" is no company of the organization that you can choose`, 'companyId');
  }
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
    private readonly describe: UserWorkFailureDescriber | undefined,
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
      const moved: string[] = [];
      for (const id of ids) {
        last = id;
        if (counted) this.budget -= 1;
        try {
          await writeCompany(this.engine, detail.object, id, this.companyId, this.context);
          outcome.updated += 1;
          moved.push(id);
        } catch (err) {
          outcome.failed += 1;
          outcome.failures.push(failureOf(id, err, detail.object, this.describe));
        }
      }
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
  const masters: ByFormerCompany = new Map();
  for (const id of ids) {
    const row = rows.get(id);
    const from = row ? companyOf(row) : null;
    if (from === companyId) {
      report.unchanged += 1;
      if (options.from !== undefined) addTo(masters, options.from, id);
      continue;
    }
    try {
      await writeCompany(engine, object, id, companyId, context);
      report.updated += 1;
      report.moved.push({ id, from });
      addTo(masters, from, id);
    } catch (err) {
      report.failed += 1;
      report.failures.push(failureOf(id, err, object, options.describeFailure));
    }
  }
  if (details.length > 0) {
    const move = new DetailMove(engine, companyId, context, cap, options.describeFailure);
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
 * What {@link moveRecordsToCompany} would do to `ids`, and the companies on
 * offer. Changes nothing. The records and every count are what the caller can
 * read; a detail the caller may not read at all is left out.
 */
export async function previewMoveToCompany(
  engine: MoveCompanyEngine, object: string, ids: readonly string[], context: unknown,
): Promise<MoveCompanyPreview> {
  assertIds(ids, USER_WORK_TRANSFER_ROW_CAP);
  const def = companyObjectDefinition(engine, object);
  const { rows, organizationId } = await readRecords(engine, object, def, ids, context);
  const companies = await engine.owningCompanyTargets(object, { ...(organizationId !== undefined ? { organizationId } : {}), context });
  const masters: ByFormerCompany = new Map();
  for (const id of ids) {
    const row = rows.get(id);
    if (row) addTo(masters, companyOf(row), id);
  }
  const details: MoveCompanyDetailPreview[] = [];
  for (const detail of rows.size > 0 ? companyDetailsOf(engine, object) : []) {
    const count = (where: AnyRec) => engine.count(detail.object, { where, context });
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
      details.push({
        ...detail, byCompany, none, other: Math.max(0, total - same - none),
        below: companyDetailsBelow(engine, detail.object),
      });
    } catch (err) {
      if (!isReadRefusal(err)) throw err;
    }
  }
  return {
    object, companies,
    records: [...masters].map(([companyId, group]) => ({ companyId, count: group.length })),
    unavailable: ids.length - rows.size,
    details,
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
