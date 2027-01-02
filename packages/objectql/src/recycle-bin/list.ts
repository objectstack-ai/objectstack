// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#30237, ADR-0148 D5] The recycle bin's listing: the entries of one object,
 * newest first, for a caller that manages that object's bin.
 *
 * ## Who may list
 *
 * `manageRecycleBin` is the grant that lists every entry of an object
 * (`RECYCLE_BIN_GRANT_KEYS.manage`, ADR-0148 D5). The listing carries no
 * operation the security layer's object gate answers: `sys_recycle_bin`
 * serves no generic data method, and a read of the bin is not a read of the
 * object its rows came from. So the engine asks the grant itself, as the
 * restore asks whose entry it is (`restore.ts`,
 * {@link callerRecycleBinManagement}): the caller's effective permission on the
 * object, as the registered resolver answers it, folded by the spec's
 * `objectPermissionGrants` (read bounds it, `modifyAllRecords` implies it).
 *
 * The listing shows what the object's rows held, so it is for a caller who may
 * read the object: the effective permission is asked with the object's own
 * `requiredPermissions` applied. A caller without a capability the object
 * requires for a read is answered as one without the grant. An object whose
 * `requiredPermissions` name only `update` or `delete` is listed to its
 * managers.
 *
 * No resolver registered, a resolver that throws, or a map with no entry for
 * the object: refused `403 PERMISSION_DENIED`. Fail closed. The system lists
 * every entry ({@link assertCallerManagesRecycleBin}).
 *
 * ## What it answers
 *
 * Each entry as the bin holds it, the snapshot included, unmasked. The engine
 * asks about the listed object alone, and an entry of a master holds its
 * details' rows too: whether the caller may read the object of each row is the
 * direct caller's to ask, and field-level security on that object the direct
 * caller's to apply (the REST door does both, `recycle-bin-routes.ts`).
 *
 * ## The name of an entry whose name field is a formula (#48102)
 *
 * A snapshot holds stored columns, and a formula is not stored. So for an
 * object whose `nameField` is a formula the listing computes that one field
 * over the entry's own record and answers it in that row's `values`, under the
 * field's name ({@link withComputedNames}). It is computed when the bin is
 * listed: nothing is stored, and an entry older than this has its name too.
 *
 * It is the value a read of the record would serve this caller, because the
 * engine's own formula read computes it, under the caller's context: a related
 * record is read as the caller. Where that record is gone (deleted too) or the
 * caller may not read it, the formula has no value and the row carries no name
 * field, as before. As a key of `values` it is under the same field-level
 * security as the rest of the row, and a formula over a field the caller may
 * not read is itself a field the caller may not read.
 *
 * ## The tenant wall
 *
 * As at the removal side (`purge.ts`, {@link recycleBinWallDenies}): a caller
 * the wall denies sees no entry, and the read is scoped by the caller's
 * organization through the bin's driver options.
 *
 * ## The overview across objects (#39474)
 *
 * {@link listRecycleBinOverview} answers the entries of every object whose bin
 * the caller manages, newest first, with each object's count: the ruling on
 * #39409 item 1 (option A of analysis 7397866372), "only objects whose bin
 * the admin manages, unreadable objects omitted, field-level masking applied,
 * no purge-all". The object set is built from the grant before any bin read
 * ({@link callerManagedRecycleBinObjects}, one resolver call folded as the
 * per-object listing folds it, fail closed), so an object the caller may not
 * read is in neither the entries nor the counts, and no read names an object
 * outside it. It is a read only: restore, purge and empty stay per object.
 */

import { RECYCLE_BIN_GRANT_KEYS, RECYCLE_BIN_OBJECT, type RecycleBinSnapshot } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { objectPermissionGrants, type EffectiveObjectPermission } from '@objectstack/spec/security';
import { callerRecycleBinManagement, RECYCLE_BIN_MANAGEMENT_QUESTIONS, parseSnapshot, type RecycleBinRestoreHost } from './restore.js';
import { recycleBinCallRefusal, recycleBinPlatformObjectRefusal, recycleBinWallDenies } from './purge.js';
import { recycleBinTakesObject } from './capture.js';
import { titleFieldOf } from '../record-title.js';
import { SecurityResolversFacet, type FormulaFieldHost } from '../engine-security-resolvers.js';

/** What {@link listRecycleBin} reads off the engine. */
export type RecycleBinListHost = Pick<
  RecycleBinRestoreHost,
  '_registry' | 'logger' | 'effectiveObjectPermissionsResolver' | 'getDriver' | 'buildDriverOptions' | 'engineLayer0Verdict'
>;

/**
 * [ADR-0148 D1, #30237] The recycle-bin half of `ObjectQL.delete`'s options:
 * `onRecycleBinEntry` is told the id of the entry a by-id delete wrote, once
 * the driver reports the row removed, so the data door can answer
 * `DeleteDataResponse.recycleBinEntryId`, the entry a caller offers to undo.
 * Not called when the delete wrote no entry (a platform object, a delete by
 * predicate or with `multi: true`, `permanent: true`, a composition with no
 * bin) or the driver removed nothing.
 *
 * A function, so it lives beside `EngineDeleteOptions` rather than on it, as
 * update's `WriteObservabilityOptions` do: a callback has no JSON Schema, the
 * spec's options type stays the serialisable bag, and the hook face
 * (`HookDeleteOptions`) does not inherit it.
 */
export interface RecycleBinDeleteObservability {
  onRecycleBinEntry?: (entryId: string) => void;
}

/** The most entries one page of {@link listRecycleBin} answers. */
export const RECYCLE_BIN_LIST_MAX_LIMIT = 200;

/** The page size {@link listRecycleBin} answers when the caller names none. */
export const RECYCLE_BIN_LIST_DEFAULT_LIMIT = 50;

/** The options `ObjectQL.listRecycleBin` takes. */
export interface RecycleBinListOptions {
  /** The caller; it scopes the entries to its organization and must manage the object's bin. */
  context?: ExecutionContext;
  /** How many entries to answer, 1 to {@link RECYCLE_BIN_LIST_MAX_LIMIT}; default {@link RECYCLE_BIN_LIST_DEFAULT_LIMIT}. */
  limit?: number;
  /** How many entries to skip, newest first; default 0. */
  offset?: number;
}

/** One entry as `ObjectQL.listRecycleBin` answers it. */
export interface RecycleBinListedEntry {
  readonly id: string;
  readonly object: string;
  readonly recordId: string;
  readonly recordCount: number;
  /** The rows the delete removed, the entry's own with its formula name computed, and the references it cleared; `undefined` when the stored snapshot does not parse. */
  readonly snapshot: RecycleBinSnapshot | undefined;
  readonly deletedBy: string | undefined;
  readonly deletedAt: string | undefined;
  readonly retentionDays: number | undefined;
  readonly purgeAfter: string | undefined;
}

/** What `ObjectQL.listRecycleBin` answers. */
export interface RecycleBinListResult {
  readonly object: string;
  readonly entries: readonly RecycleBinListedEntry[];
  /** Whether at least one more entry follows this page. */
  readonly hasMore: boolean;
}

/**
 * The refusal of a listing to a caller that does not manage the object's
 * recycle bin: `403 PERMISSION_DENIED`, the code the object gate answers.
 */
function notManagerRefusal(object: string, unanswered: boolean): Error {
  const err: any = new Error(
    'Listing the recycle bin of this object needs the recycle-bin manager permission on it.',
  );
  err.code = 'PERMISSION_DENIED';
  err.status = 403;
  err.httpStatus = 403;
  err.developerMessage =
    `Listing the recycle-bin entries of '${object}' needs '${RECYCLE_BIN_GRANT_KEYS.manage}' on '${object}' (ADR-0148 D5). ` +
    (unanswered
      ? 'No effective-permission resolver answered for this caller, so the listing failed closed.'
      : `The caller's effective permission on '${object}' does not grant it.`);
  err.object = object;
  return err;
}

/**
 * [#30237, ADR-0148 D5] Whether `context` may list the recycle bin of
 * `object`: the system may; any other caller only when its effective
 * permissions, the object's `requiredPermissions` applied, grant
 * `manageRecycleBin` on the object. Throws `403 PERMISSION_DENIED` otherwise,
 * and when no resolver answers. Fail closed.
 */
export async function assertCallerManagesRecycleBin(
  this: Pick<RecycleBinListHost, 'effectiveObjectPermissionsResolver' | 'logger'>,
  object: string,
  context: ExecutionContext | undefined,
): Promise<void> {
  if (context?.isSystem === true) return;
  const answer = await callerRecycleBinManagement.call(this, 'listing', object, context);
  if (answer !== 'manages') throw notManagerRefusal(object, answer === 'unanswered');
}

/**
 * A whole number in `[min, max]`, or the refusal naming `param`. `object` is
 * the per-object listing's object; `undefined` for the overview.
 */
function pageNumber(value: unknown, fallback: number, min: number, max: number, param: string, object: string | undefined): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    const call = object === undefined
      ? `ObjectQL.listRecycleBinOverview({ ${param} })`
      : `ObjectQL.listRecycleBin('${object}', { ${param} })`;
    throw recycleBinCallRefusal(
      `The recycle-bin listing's '${param}' must be a whole number from ${min} to ${max}.`,
      `${call} takes a whole number from ${min} to ${max}; got ${JSON.stringify(value)}.`,
      object,
      param,
    );
  }
  return value;
}

function textOrUndefined(value: unknown): string | undefined {
  if (value instanceof Date) return value.toISOString();
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** One stored bin row as the listings answer it. */
function listedEntry(row: Record<string, unknown>, object: string): RecycleBinListedEntry {
  return {
    id: String(row.id),
    object,
    recordId: row.record_id == null ? '' : String(row.record_id),
    recordCount: numberOrUndefined(row.record_count) ?? 0,
    snapshot: parseSnapshot(row.snapshot),
    deletedBy: textOrUndefined(row.deleted_by),
    deletedAt: textOrUndefined(row.deleted_at),
    retentionDays: numberOrUndefined(row.retention_days),
    purgeAfter: textOrUndefined(row.purge_after),
  };
}

/**
 * [#48102] `entries` with the name of each entry's own record added to its
 * row's `values`, where the object's name field is a formula. One computation
 * per object over the whole page, so a related record the names read costs one
 * read per object, not one per entry. A name that cannot be computed is left
 * out, and never fails the listing.
 */
async function withComputedNames(
  this: Pick<RecycleBinListHost, '_registry' | 'logger'>,
  entries: readonly RecycleBinListedEntry[],
  context: ExecutionContext | undefined,
  formulas: FormulaFieldHost,
): Promise<RecycleBinListedEntry[]> {
  const named = [...entries];
  const byObject = new Map<string, Array<{ index: number; row: number; record: Record<string, unknown> }>>();
  entries.forEach((entry, index) => {
    const row = entry.snapshot?.rows.findIndex((r) => r.object === entry.object && r.id === entry.recordId) ?? -1;
    if (row < 0) return;
    const own = { index, row, record: { ...entry.snapshot!.rows[row]!.values, id: entry.recordId } };
    const seen = byObject.get(entry.object);
    if (seen) seen.push(own);
    else byObject.set(entry.object, [own]);
  });
  for (const [object, owns] of byObject) {
    const field = titleFieldOf(this._registry.getObject(object));
    if (!field) continue;
    let names: unknown[] | undefined;
    try {
      names = await SecurityResolversFacet.serveFormulaFieldOver.call(formulas, object, owns.map(({ record }) => record), field, context);
    } catch (error) {
      this.logger.warn('[recycle-bin] the name field could not be computed, so the entries are listed without it', { object, field, error });
      continue;
    }
    if (!names) continue;
    owns.forEach(({ index, row }, i) => {
      const name = names[i];
      if (name === null || name === undefined) return;
      const entry = named[index]!;
      const rows = entry.snapshot!.rows.map((r, at) => (at === row ? { ...r, values: { ...r.values, [field]: name } } : r));
      named[index] = { ...entry, snapshot: { ...entry.snapshot!, rows } };
    });
  }
  return named;
}

/**
 * The body of `ObjectQL.listRecycleBin`: one page of the entries of `object`
 * that the caller's organization holds, newest first. An empty page when the
 * composition registers no bin, or the tenant wall denies the caller. A
 * platform object (`sys_`, `cloud_`, `ai_`) is refused `400`: the bin never
 * takes one. `object` may name an object that is no longer registered (its
 * package was uninstalled): its entries are still listed, as `empty` still
 * removes them. `formulas` computes the names of the entries
 * ({@link withComputedNames}).
 */
export async function listRecycleBin(
  this: RecycleBinListHost,
  object: string,
  options: RecycleBinListOptions | undefined,
  formulas: FormulaFieldHost,
): Promise<RecycleBinListResult> {
  if (typeof object !== 'string' || object === '') {
    throw recycleBinCallRefusal(
      'Listing the recycle bin names the object whose entries are listed.',
      `ObjectQL.listRecycleBin(object) takes the object name as a non-empty string; got ${JSON.stringify(object)}.`,
      undefined,
      'object',
    );
  }
  if (!recycleBinTakesObject(object)) throw recycleBinPlatformObjectRefusal(object, 'object', 'there is nothing to list');
  const limit = pageNumber(options?.limit, RECYCLE_BIN_LIST_DEFAULT_LIMIT, 1, RECYCLE_BIN_LIST_MAX_LIMIT, 'limit', object);
  const offset = pageNumber(options?.offset, 0, 0, Number.MAX_SAFE_INTEGER, 'offset', object);
  const context = options?.context;
  await assertCallerManagesRecycleBin.call(this, object, context);
  if (!this._registry.getObject(RECYCLE_BIN_OBJECT)) return { object, entries: [], hasMore: false };
  if (recycleBinWallDenies.call(this, context)) return { object, entries: [], hasMore: false };
  const rows = ((await this.getDriver(RECYCLE_BIN_OBJECT).find(
    RECYCLE_BIN_OBJECT,
    {
      object: RECYCLE_BIN_OBJECT,
      where: { object_name: object },
      orderBy: [{ field: 'deleted_at', order: 'desc' }, { field: 'id', order: 'desc' }],
      limit: limit + 1,
      ...(offset > 0 ? { offset } : {}),
    },
    this.buildDriverOptions(RECYCLE_BIN_OBJECT, context),
  )) ?? []) as Array<Record<string, unknown>>;
  const entries: RecycleBinListedEntry[] = [];
  for (const row of rows.slice(0, limit)) {
    if (row?.id == null || row.object_name !== object) continue;
    entries.push(listedEntry(row, object));
  }
  return { object, entries: await withComputedNames.call(this, entries, context, formulas), hasMore: rows.length > limit };
}

// ─────────────────────────────────────────────────────────────────────────────
// The overview: the entries of every object whose bin the caller manages.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * What {@link listRecycleBinOverview} reads off the engine: the listing's
 * host, with a registry that can also enumerate the objects (the system's
 * set).
 */
export type RecycleBinOverviewHost = Omit<RecycleBinListHost, '_registry'> & {
  readonly _registry: { getObject(name: string): unknown; getAllObjects(): ReadonlyArray<{ name?: unknown }> };
};

/** The options `ObjectQL.listRecycleBinOverview` takes. */
export interface RecycleBinOverviewOptions {
  /** The caller; its effective permissions decide the object set, and it scopes the entries to its organization. */
  context?: ExecutionContext;
  /** How many entries to answer, 1 to {@link RECYCLE_BIN_LIST_MAX_LIMIT}; default {@link RECYCLE_BIN_LIST_DEFAULT_LIMIT}. */
  limit?: number;
  /** How many entries to skip, newest first; default 0. */
  offset?: number;
  /**
   * Narrows the ENTRIES (never the counts) to one object. An object outside
   * the caller's set answers no entries, as an unknown one does: the filter
   * is never a way to learn what the set leaves out.
   */
  object?: string;
  /**
   * Narrows the object set further, never widens it: an object it answers
   * `false` for (or throws on) is left out of the entries and the counts
   * alike. The REST door passes the objects' API-exposure gate here, so the
   * overview serves no object the per-object door would not. Asked only about
   * an object that has entries: one with none is in no answer either way, and
   * an empty bin asks nothing.
   */
  admit?: (object: string) => boolean | Promise<boolean>;
}

/** How many entries the bin holds for one object of the overview's set. */
export interface RecycleBinObjectCount {
  readonly object: string;
  readonly count: number;
}

/** What `ObjectQL.listRecycleBinOverview` answers. */
export interface RecycleBinOverviewResult {
  /**
   * Per object of the set, how many entries the caller's organization holds,
   * by object name; an object of the set with no entry is absent. Over the
   * whole set, whatever `object` narrowed the entries to.
   */
  readonly counts: readonly RecycleBinObjectCount[];
  /** One page of the set's entries (or the `object` filter's), newest first. */
  readonly entries: readonly RecycleBinListedEntry[];
  /** Whether at least one more entry follows this page. */
  readonly hasMore: boolean;
}

/** A machine name the bin can hold entries of: snake_case, outside the platform namespaces. */
const OBJECT_NAME = /^[a-z_][a-z0-9_]*$/;

/** The overview's refusal when no effective-permission resolver answers: fail closed. */
function overviewUnansweredRefusal(): Error {
  const err: any = new Error(
    'Listing the recycle bin across objects needs the recycle-bin manager permission, and it could not be read.',
  );
  err.code = 'PERMISSION_DENIED';
  err.status = 403;
  err.httpStatus = 403;
  err.developerMessage =
    `The recycle-bin overview lists the objects whose '${RECYCLE_BIN_GRANT_KEYS.manage}' the caller holds (ADR-0148 D5). ` +
    'No effective-permission resolver answered for this caller, so the overview failed closed.';
  return err;
}

/**
 * [#39474, ADR-0148 D5] The objects whose recycle bin `context` manages, by
 * name, sorted: the object set of the overview. Built from the grant FIRST,
 * never by filtering entries after a read.
 *
 * - The system manages every bin: every registered object the bin takes.
 * - Any other caller: each entry of its effective-permission map (one
 *   resolver call, the map the per-object listing folds, each object's
 *   `requiredPermissions` applied) that names an object the bin takes and
 *   grants `manageRecycleBin` by the spec's fold (`read` bounds it, so an
 *   object the caller cannot read, by grant or by capability, is never in the
 *   set). A key that is not an object name (a `'*'` wildcard) is not an
 *   object: the per-object listing reads the object's own key only, and so
 *   does this.
 * - No resolver registered, or one that throws: `403 PERMISSION_DENIED`, as
 *   the per-object listing answers. Fail closed, never everything.
 */
export async function callerManagedRecycleBinObjects(
  this: Pick<RecycleBinOverviewHost, '_registry' | 'effectiveObjectPermissionsResolver' | 'logger'>,
  context: ExecutionContext | undefined,
): Promise<string[]> {
  if (context?.isSystem === true) {
    const names = new Set<string>();
    for (const o of this._registry.getAllObjects()) {
      if (typeof o?.name === 'string' && OBJECT_NAME.test(o.name) && recycleBinTakesObject(o.name)) names.add(o.name);
    }
    return [...names].sort();
  }
  const resolver = this.effectiveObjectPermissionsResolver;
  if (!resolver) throw overviewUnansweredRefusal();
  let permissions: unknown;
  try {
    permissions = await resolver(context, RECYCLE_BIN_MANAGEMENT_QUESTIONS.listing.permissions);
  } catch (error) {
    this.logger.warn('[recycle-bin] the effective-permission resolution failed, so the overview is refused (failed closed)', { error });
    throw overviewUnansweredRefusal();
  }
  if (permissions === null || typeof permissions !== 'object') return [];
  const names: string[] = [];
  for (const [name, permission] of Object.entries(permissions as Record<string, unknown>)) {
    if (!OBJECT_NAME.test(name) || !recycleBinTakesObject(name)) continue;
    if (permission === null || typeof permission !== 'object') continue;
    if (objectPermissionGrants(permission as EffectiveObjectPermission, RECYCLE_BIN_GRANT_KEYS.manage)) names.push(name);
  }
  return names.sort();
}

/** `admit` over `names`, in order; an object it throws on is left out. */
async function admitted(names: readonly string[], admit: RecycleBinOverviewOptions['admit']): Promise<string[]> {
  if (!admit) return [...names];
  const kept: string[] = [];
  for (const name of names) {
    let ok = false;
    try {
      ok = (await admit(name)) === true;
    } catch {
      ok = false;
    }
    if (ok) kept.push(name);
  }
  return kept;
}

/**
 * The entry counts of `objects` in the bin, one store read: a `GROUP BY
 * object_name` the driver runs (`aggregate`), scoped by the same driver
 * options as the entries. A driver with no `aggregate` is asked one `count`
 * per object. Only objects of `objects` are ever counted: the read names them.
 */
async function countEntries(
  driver: any,
  objects: readonly string[],
  driverOptions: unknown,
): Promise<RecycleBinObjectCount[]> {
  const counts = new Map<string, number>();
  if (typeof driver.aggregate === 'function') {
    const rows = ((await driver.aggregate(
      RECYCLE_BIN_OBJECT,
      {
        object: RECYCLE_BIN_OBJECT,
        where: { object_name: { $in: [...objects] } },
        groupBy: ['object_name'],
        aggregations: [{ function: 'count', alias: 'entry_count' }],
      },
      driverOptions,
    )) ?? []) as Array<Record<string, unknown>>;
    for (const row of rows) {
      const name = row?.object_name;
      const n = Number(row?.entry_count);
      if (typeof name === 'string' && objects.includes(name) && Number.isFinite(n) && n > 0) counts.set(name, n);
    }
  } else {
    for (const name of objects) {
      const n = Number(await driver.count(RECYCLE_BIN_OBJECT, { object: RECYCLE_BIN_OBJECT, where: { object_name: name } }, driverOptions));
      if (Number.isFinite(n) && n > 0) counts.set(name, n);
    }
  }
  return [...counts.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([object, count]) => ({ object, count }));
}

/**
 * [#39474, ADR-0148 D4/D5] The body of `ObjectQL.listRecycleBinOverview`: one
 * page of the entries of every object whose bin the caller manages, newest
 * first, with each object's entry count, in the caller's organization.
 *
 * The object set comes first ({@link callerManagedRecycleBinObjects}); both
 * reads name only objects of it (`object_name IN …`), under the bin's driver
 * options for the caller's organization. So nothing of an object whose bin the
 * caller does not manage is read, let alone answered. An empty set reads
 * nothing.
 *
 * The counts are read over the whole set, and only the objects that have
 * entries are then put to `admit`: one call per object, a metadata read at the
 * REST door, so asking it first made an empty bin cost the number of objects
 * in the environment. An object it refuses has its count dropped here, and the
 * entries are never read for it. A bin with nothing to answer reads no entries.
 *
 * Each entry as the bin holds it, unmasked, as the per-object listing
 * answers it: field-level security is the caller's to apply, by each row's
 * own object (the REST door does). Acts stay per object: restore, purge and
 * empty keep their own verbs, and there is no cross-object empty.
 *
 * An empty answer when the composition registers no bin or the tenant wall
 * denies the caller.
 */
export async function listRecycleBinOverview(
  this: RecycleBinOverviewHost,
  options: RecycleBinOverviewOptions | undefined,
  formulas: FormulaFieldHost,
): Promise<RecycleBinOverviewResult> {
  const filter = options?.object;
  if (filter !== undefined && (typeof filter !== 'string' || filter === '')) {
    throw recycleBinCallRefusal(
      'The recycle-bin overview\'s object filter names an object.',
      `ObjectQL.listRecycleBinOverview({ object }) takes the object name as a non-empty string; got ${JSON.stringify(filter)}.`,
      undefined,
      'object',
    );
  }
  const limit = pageNumber(options?.limit, RECYCLE_BIN_LIST_DEFAULT_LIMIT, 1, RECYCLE_BIN_LIST_MAX_LIMIT, 'limit', undefined);
  const offset = pageNumber(options?.offset, 0, 0, Number.MAX_SAFE_INTEGER, 'offset', undefined);
  const context = options?.context;
  const managed = await callerManagedRecycleBinObjects.call(this, context);
  const empty: RecycleBinOverviewResult = { counts: [], entries: [], hasMore: false };
  if (!this._registry.getObject(RECYCLE_BIN_OBJECT)) return empty;
  if (recycleBinWallDenies.call(this, context)) return empty;
  if (managed.length === 0) return empty;
  const driver = this.getDriver(RECYCLE_BIN_OBJECT);
  const driverOptions = this.buildDriverOptions(RECYCLE_BIN_OBJECT, context);
  const counted = await countEntries(driver, managed, driverOptions);
  const set = await admitted(counted.map(({ object }) => object), options?.admit);
  const counts = counted.filter(({ object }) => set.includes(object));
  const listed = filter === undefined ? set : set.filter((name) => name === filter);
  if (listed.length === 0) return { counts, entries: [], hasMore: false };
  const rows = ((await driver.find(
    RECYCLE_BIN_OBJECT,
    {
      object: RECYCLE_BIN_OBJECT,
      where: { object_name: { $in: listed } },
      orderBy: [{ field: 'deleted_at', order: 'desc' }, { field: 'id', order: 'desc' }],
      limit: limit + 1,
      ...(offset > 0 ? { offset } : {}),
    },
    driverOptions,
  )) ?? []) as Array<Record<string, unknown>>;
  const entries: RecycleBinListedEntry[] = [];
  for (const row of rows.slice(0, limit)) {
    const object = row?.object_name;
    if (row?.id == null || typeof object !== 'string' || !listed.includes(object)) continue;
    entries.push(listedEntry(row, object));
  }
  return { counts, entries: await withComputedNames.call(this, entries, context, formulas), hasMore: rows.length > limit };
}
