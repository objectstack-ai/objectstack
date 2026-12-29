// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The backfill of stored computed fields over rows that never went through a
 * write since the field was declared — `os migrate stored-expressions` — and
 * the boot advisory that names it.
 *
 * ## The hole this fills
 *
 * A stored computed field (a non-`formula` field declaring `expression`) is
 * computed by the engine on every insert and update, and on nothing else
 * (`computeStoredExpressions`, the write path). Declare one on an object that
 * already holds rows and schema sync adds the column, NULL on every row: no
 * write has computed it, and none will until each row is next written. Every
 * reader of the column — a filter, a sort, a roll-up, an analytics anchor
 * reading a NULL offset as 0 — answers from a value the declaration never
 * produced, with no error. A fresh database is right, an upgraded one is not;
 * this run removes that asymmetry, the way `os migrate summary-nulls` does for
 * roll-ups.
 *
 * ## The write's own computation, never a copy
 *
 * Each value comes from {@link StoredExpressionBackfillEngine.computeStoredExpressionsOver}:
 * the engine's plan and serving for a write (option labels, the one hop, the
 * `can()` map), over the row as stored. The apply writes through
 * `engine.update` with the computed values in the payload; the write computes
 * every stored field of the row again over the stored row, so a filled row
 * holds exactly what a fresh write of it would store.
 *
 * ## Which rows it writes
 *
 * By default, the rows holding a NULL the expression gives a value — the hole.
 * A NULL the expression itself answers (an empty reference, a null input) is
 * already the write's value and is left alone. With `changed`, also every row
 * whose stored value differs from the expression over it — the run to make
 * after an expression is CHANGED, which no boot can detect; the report counts
 * such rows on every run (`staleRows`), which is how an operator learns to ask
 * for it. ⚠️ An expression reading the clock (`now()`, `today()`) recomputes
 * to the current time, so under `changed` every row of it differs.
 *
 * Because the apply IS a write, it stores every stored field the write
 * computes for that row, so a stale value on a row this run fills is
 * rewritten with it (counted under `written`). A row on which a stored field
 * does not evaluate while it holds a value is listed and NOT written: the
 * write would replace that value with the fault's `null`.
 *
 * ## Writes
 *
 * Dry run unless `apply`; a dry run writes nothing. An apply writes under
 * `preserveAudit` with the row's stored `updated_at`, as the other `os migrate`
 * data runs that rewrite a computed column do: `updated_at` does not move.
 * Hooks, roll-ups over the column and the audit writers see each write as any
 * write. [#32527] A row another write changed after the run read it is not
 * written over: each write is conditional on the stamp the read saw
 * (`writeUnlessMovedSince`). [#32732] Such a row is judged again as it stands,
 * under the definition live now: one that holds the value is counted
 * (`concurrentRows`); one that does not — the other write ran on a node still
 * serving the old definition, or did not go through the engine — is written
 * under its new stamp, or listed as a failure when it moved again.
 * One row's failure does not stop the run; it is listed. Idempotent: a
 * second run finds nothing to fill. No `sys_migration` flag is recorded:
 * nothing gates on the run (the `summary-nulls` reasoning).
 *
 * ## At the change
 *
 * [#32527] A definition changed through the metadata doors — a save in
 * publish mode, a publish — is filled by the door itself: it captures the
 * object's stored computed fields before the change goes live
 * ({@link captureStoredExpressions}) and, once it is served, runs this walk
 * over the fields that compute something new, written. The command stays for
 * a definition changed in a repository and booted, which no door sees.
 *
 * ## The boot advisory
 *
 * {@link announceStoredExpressionHoles} reads the first page of each object
 * declaring a stored computed field and, when that sample holds a hole, warns
 * once naming the fields and this command. Bounded on purpose — one read of
 * at most {@link ADVISORY_SAMPLE_SIZE} rows per such object, and nothing for
 * an object declaring none — so it never scans a large table at boot; a
 * column added to an object with rows is NULL on every row, so the first page
 * finds it. It writes nothing: rewriting data at boot fires hooks and audit
 * rows nobody ordered, which is why the backfill is a command.
 */

import { keysetWalk, type KeysetPageQuery } from '@objectstack/types';
import { objectNotFoundError, withTransientRetry, type RetryOptions } from '@objectstack/core';

import { WRITE_PRECONDITION_OPTION, planStoredExpressions } from './engine-top-level.js';
import { CONCURRENT_UPDATE_CODE } from './concurrent-update-error.js';
import { isFederatedUnprovisionedInjectedColumn } from './federated-object.js';
import { storedCurrencySourceOf } from './stored-currency-rounding.js';

/** The engine surface the run needs: the declarations, a read, the stored-expression computation and the update. */
export interface StoredExpressionBackfillEngine {
  getObject(name: string): { fields?: Record<string, unknown> } | undefined;
  getConfigs?(): Record<string, unknown>;
  find(object: string, options: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
  update(object: string, data: Record<string, unknown>, options?: any): Promise<any>;
  computeStoredExpressionsOver(
    object: string,
    rows: ReadonlyArray<Record<string, unknown>>,
    context?: any,
    onFault?: (field: string, message: string) => void,
  ): Promise<Array<Record<string, unknown>>>;
}

export interface StoredExpressionBackfillLogger {
  info(msg: string, meta?: unknown): void;
  warn(msg: string, meta?: unknown): void;
}

export interface StoredExpressionBackfillOptions {
  /** Restrict to these objects (default: every object declaring a stored computed field). */
  objects?: string[];
  /** One stored computed field of the ONE object named in `objects` (default: every one it declares). */
  field?: string;
  /**
   * [#32527] Several stored computed fields of the ONE object named in
   * `objects`, walked in ONE pass — the fields a change made live. One walk,
   * because a row's write computes every stored field: a second walk would
   * find the first one's writes and count them under no field.
   */
  fields?: string[];
  /** Also rewrite rows whose stored (non-NULL) value differs from the expression — after an expression changed. */
  changed?: boolean;
  /** Write the computed values. Omit for a read-only dry run. */
  apply?: boolean;
  /** Safety bound on rows read per object. */
  maxRecordsPerObject?: number;
  /** How many faulted rows and failures the report lists (each); the counts are always whole. */
  maxListed?: number;
  /** Retry policy for one row's update; defaults to the transient defaults. */
  retry?: RetryOptions;
}

/** One stored computed field the run examined. */
export interface StoredExpressionBackfillFieldOutcome {
  object: string;
  field: string;
  /** Rows storing NULL where the expression gives a value — the hole. */
  nullRows: number;
  /** Rows storing a value that differs from the expression (rewritten only under `changed`, or on a filled row). */
  staleRows: number;
  /** Rows on which the expression does not evaluate (it computes `null` there, as on a write). */
  faultedRows: number;
  /** Values written (an apply run). */
  written: number;
  /**
   * [#32527] Rows another write changed or deleted between this run's read and
   * its write (an apply run) that, read again, hold what the expression
   * computes now: not written over. [#32732] A moved row that does not hold it
   * is written (`written`) or listed as a failure, never counted here.
   */
  concurrentRows: number;
  /** A few record ids with a hole, so an operator can go and look. */
  sampleRecordIds: string[];
}

/** A row on which a stored computed field does not evaluate. */
export interface StoredExpressionFault {
  object: string;
  field: string;
  recordId: string;
  error: string;
  /** True when the row holds a value there, so the row is not written (the write would store `null`). */
  blocksWrite: boolean;
}

/** A row whose write failed after retries; the run continues past it. */
export interface StoredExpressionBackfillFailure {
  object: string;
  recordId: string;
  error: string;
}

export interface StoredExpressionBackfillReport {
  /** Objects walked — those declaring a stored computed field in scope. */
  scannedObjects: string[];
  scannedRecords: number;
  /** Every field walked: per object in declaration order, but each after the walked fields it reads. */
  fields: StoredExpressionBackfillFieldOutcome[];
  nullRows: number;
  staleRows: number;
  faultedRows: number;
  /** Rows a write would change but which hold a value a faulting field would erase: listed, never written. */
  skippedRows: number;
  /** Rows written (an apply run). */
  writtenRows: number;
  /**
   * [#32527] Rows another write changed or deleted after this run read them, and which hold what the expression
   * computes now: left to that write (an apply run). [#32732] Judged on the row read again, never assumed.
   */
  concurrentRows: number;
  /** The scope: NULL holes only (false), or every stale value too (true). */
  changed: boolean;
  applied: boolean;
  /** A per-object cap or an unreadable object cut the walk short. */
  truncated: boolean;
  unreadableObjects: string[];
  faults: StoredExpressionFault[];
  faultsTruncated: boolean;
  failures: StoredExpressionBackfillFailure[];
}

const SCAN_PAGE_SIZE = 200;
const DEFAULT_MAX_LISTED = 50;
const MAX_SAMPLE_IDS = 5;
/** How many rows of each object the boot advisory reads. */
export const ADVISORY_SAMPLE_SIZE = 100;
/** Unscoped by design, the context every `os migrate` data run reads with: every organization's rows. */
const SYSTEM_CTX = { isSystem: true } as const;
/** The write keeps the row's own `updated_at`: the run changes only computed columns. */
const SYSTEM_PRESERVING_CTX = { isSystem: true, preserveAudit: true } as const;

type RefusalError = Error & { code: string; status: number; httpStatus: number; field?: string };

function invalidField(message: string, field?: string): RefusalError {
  const err = new Error(message) as RefusalError;
  err.code = 'INVALID_FIELD';
  err.status = 400;
  // …and `httpStatus`, the same number under ADR-0112 D5's spelling (the CLI `--json` envelope reads it).
  err.httpStatus = 400;
  if (field !== undefined) err.field = field;
  return err;
}

/** The stored computed fields `object` declares, by the write's own predicate. */
function storedExpressionFields(engine: Pick<StoredExpressionBackfillEngine, 'getObject'>, object: string): string[] {
  return planStoredExpressions(engine.getObject(object)).map((entry) => entry.name);
}

/**
 * The fields to walk per object, judged before any row is read: an unknown
 * object (`OBJECT_NOT_FOUND`), a named object declaring no stored computed
 * field, a `field` without exactly one object, and a `field` that is not one
 * of its stored computed fields (`INVALID_FIELD`) are refused as a whole.
 */
function resolveScope(engine: StoredExpressionBackfillEngine, options: StoredExpressionBackfillOptions): Map<string, string[]> {
  const scope = new Map<string, string[]>();
  const named = options.objects;
  if (options.fields !== undefined) return resolveFieldsScope(engine, options.fields, named);
  if (options.field !== undefined && named?.length !== 1) {
    throw invalidField(
      `[stored-expression-backfill] field '${options.field}' names a field of ONE object: give exactly one object with it. `
        + 'Refused before the walk read or wrote any row.',
      options.field,
    );
  }
  if (!named) {
    const all = typeof engine.getConfigs === 'function' ? Object.keys(engine.getConfigs()) : [];
    for (const object of all) {
      const fields = storedExpressionFields(engine, object);
      if (fields.length > 0) scope.set(object, fields);
    }
    return scope;
  }
  for (const object of named) {
    if (!engine.getObject(object)) throw objectNotFoundError(object);
    const fields = storedExpressionFields(engine, object);
    if (fields.length === 0) {
      throw invalidField(
        `[stored-expression-backfill] '${object}' declares no stored computed field: none of its fields other than `
          + '`formula` ones declares `expression`, so it stores no computed value to fill. '
          + 'Refused before the walk read or wrote any row.',
      );
    }
    if (options.field !== undefined && !fields.includes(options.field)) {
      throw invalidField(
        `[stored-expression-backfill] '${object}.${options.field}' is not a stored computed field. The ones '${object}' `
          + `declares: ${fields.map((f) => `'${f}'`).join(', ')}. Refused before the walk read or wrote any row.`,
        options.field,
      );
    }
    scope.set(object, options.field !== undefined ? [options.field] : fields);
  }
  return scope;
}

/**
 * [#32527] The scope of `fields`: the same judgement as `field`, for several —
 * exactly one object, which exists, and every name one of its stored computed
 * fields — refused as a whole before any row is read.
 */
function resolveFieldsScope(
  engine: StoredExpressionBackfillEngine,
  fields: string[],
  named: string[] | undefined,
): Map<string, string[]> {
  if (named?.length !== 1 || fields.length === 0) {
    throw invalidField(
      '[stored-expression-backfill] `fields` names one or more fields of ONE object: give exactly one object '
        + 'and at least one field with it. Refused before the walk read or wrote any row.',
    );
  }
  const object = named[0];
  if (!engine.getObject(object)) throw objectNotFoundError(object);
  const declared = storedExpressionFields(engine, object);
  const unknown = fields.filter((field) => !declared.includes(field));
  if (unknown.length > 0) {
    throw invalidField(
      `[stored-expression-backfill] ${unknown.map((f) => `'${object}.${f}'`).join(', ')} `
        + `${unknown.length === 1 ? 'is not a stored computed field' : 'are not stored computed fields'}. The ones `
        + `'${object}' declares: ${declared.length > 0 ? declared.map((f) => `'${f}'`).join(', ') : 'none'}. `
        + 'Refused before the walk read or wrote any row.',
      unknown[0],
    );
  }
  // Declaration order, each once: the report's order whatever the caller's.
  return new Map([[object, declared.filter((field) => fields.includes(field))]]);
}

const isBlank = (value: unknown): boolean => value === null || value === undefined;

/**
 * Does a stored value spell what the expression computes? A driver hands back
 * its own spelling of the value the write stored — a number as a decimal
 * string, a boolean as 0/1, a date as text — so a value is compared as the
 * type the computation produced, never by identity alone.
 */
export function sameStoredValue(stored: unknown, computed: unknown): boolean {
  if (isBlank(stored) || isBlank(computed)) return isBlank(stored) && isBlank(computed);
  if (Object.is(stored, computed)) return true;
  if (typeof computed === 'number' || typeof computed === 'bigint') {
    const s = typeof stored === 'string' && stored.trim() !== '' ? Number(stored) : stored;
    return typeof s === 'number' && Number(computed) === s;
  }
  if (typeof computed === 'boolean') {
    if (stored === 1 || stored === '1' || stored === 'true') return computed;
    if (stored === 0 || stored === '0' || stored === 'false') return !computed;
    return false;
  }
  if (computed instanceof Date) {
    const ms = stored instanceof Date ? stored.getTime() : Date.parse(String(stored));
    if (ms === computed.getTime()) return true;
    // A `date` column stores the calendar day alone.
    return typeof stored === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(stored) && computed.toISOString().slice(0, 10) === stored;
  }
  if (typeof computed === 'object' || typeof stored === 'object') {
    const s = typeof stored === 'string' ? safeParse(stored) : stored;
    return JSON.stringify(s) === JSON.stringify(computed);
  }
  return String(stored) === String(computed);
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Compute one page, and the faults of each row. One batched computation per
 * page; only when it reported a fault is each row whose value came back
 * `null` computed again on its own, which is what ties a fault to its row.
 */
async function computePage(
  engine: StoredExpressionBackfillEngine,
  object: string,
  page: ReadonlyArray<Record<string, unknown>>,
): Promise<{ values: Array<Record<string, unknown>>; faults: Array<Map<string, string>> }> {
  const faulted = new Set<string>();
  const values = await engine.computeStoredExpressionsOver(object, page, { ...SYSTEM_CTX }, (field) => {
    faulted.add(field);
  });
  const faults = page.map(() => new Map<string, string>());
  if (faulted.size === 0) return { values, faults };
  for (let i = 0; i < page.length; i++) {
    if (![...faulted].some((field) => values[i]?.[field] === null)) continue;
    await engine.computeStoredExpressionsOver(object, [page[i]], { ...SYSTEM_CTX }, (field, message) => {
      if (!faults[i].has(field)) faults[i].set(field, message);
    });
  }
  return { values, faults };
}

/**
 * What one row owes under the definition live NOW, judged over the row as
 * stored and the values the write computes there: the patch, whether it holds
 * a hole or a stale value, and whether a field that does not evaluate there
 * holds a value the write would erase. The walk and the re-check of a moved
 * row ({@link fillRowUnlessMovedSince}) judge a row by this one predicate.
 */
interface RowVerdict {
  patch: Record<string, unknown>;
  hole: boolean;
  stale: boolean;
  blocked: boolean;
  /** Per field in scope: what it holds against the expression. */
  fields: Map<string, { kind: 'fault'; error: string; blocksWrite: boolean } | { kind: 'hole' | 'stale' | 'same' }>;
}

function judgeRow(
  row: Record<string, unknown>,
  value: Record<string, unknown> | undefined,
  faults: ReadonlyMap<string, string>,
  fields: readonly string[],
): RowVerdict {
  const verdict: RowVerdict = { patch: {}, hole: false, stale: false, blocked: false, fields: new Map() };
  for (const field of fields) {
    const stored = row[field];
    const fault = faults.get(field);
    if (fault !== undefined) {
      const blocksWrite = !isBlank(stored);
      if (blocksWrite) verdict.blocked = true;
      verdict.fields.set(field, { kind: 'fault', error: fault, blocksWrite });
      continue;
    }
    const computed = value?.[field] ?? null;
    if (isBlank(stored)) {
      if (isBlank(computed)) {
        verdict.fields.set(field, { kind: 'same' });
        continue;
      }
      verdict.fields.set(field, { kind: 'hole' });
      verdict.hole = true;
      verdict.patch[field] = computed;
    } else if (!sameStoredValue(stored, computed)) {
      verdict.fields.set(field, { kind: 'stale' });
      verdict.stale = true;
      verdict.patch[field] = computed;
    } else {
      verdict.fields.set(field, { kind: 'same' });
    }
  }
  // The write computes EVERY stored field of the row, the ones this run was not asked about too.
  for (const [field] of faults) if (!fields.includes(field) && !isBlank(row[field])) verdict.blocked = true;
  return verdict;
}

/** Does the verdict owe a write in this run's scope: a hole always, a stale value under `changed`? */
const owesWrite = (verdict: RowVerdict, changed: boolean): boolean => verdict.hole || (changed && verdict.stale);

/**
 * [#32732] How one row's write landed:
 *  - `written`: the fill wrote the row; `fields` are the fields its patch
 *    named, and `computedElsewhere` the fields of the first patch another
 *    write had already stored before the fill re-wrote the row (none when the
 *    first write landed);
 *  - `moved`: another write changed or deleted the row after the run read it,
 *    and the row as it stands NOW owes nothing under the live definition —
 *    that write stored the value itself, or there is no row left to fill;
 *  - `left`: another write changed the row and it still owes a value the fill
 *    did not store — moved again before the re-judged patch landed, or
 *    holding a value a faulting field would erase; `reason` says which.
 */
type RowLanding =
  | { kind: 'written'; fields: string[]; computedElsewhere: string[] }
  | { kind: 'moved'; fields: string[] }
  | { kind: 'left'; reason: string };

/** Re-judges a row read again after another write moved it, under the definition live now. */
type RowRejudge = (row: Record<string, unknown>) => Promise<RowVerdict>;

/**
 * [#32527] One row's write, never over a write that landed after this run read
 * the row. The apply keeps the row's `updated_at` (`preserveAudit`), so a plain
 * write would put the stamp of the page read back over the stamp of a user's
 * edit made in between — routine once the fill runs at a live server's save
 * door, not only under the command's occupancy gate.
 *
 * So the write carries the read stamp as the engine's own precondition
 * (ADR-0142 D4: the driver's conditional update over `{ id, updated_at }`, the
 * claim gate's mechanism). It matching no row answers `CONCURRENT_UPDATE`;
 * the row is then read again, and:
 *  - it is gone: deleted after the read, nothing left to fill — `'moved'`;
 *  - it holds another stamp: another write moved it. [#32732] That write is
 *    NOT trusted to have computed the field under the definition live now: a
 *    peer node that has not applied the change yet, or a write that did not go
 *    through the engine, stores the old value or none. The row as it stands is
 *    judged again by the walk's own predicate (`rejudge`, the live
 *    definition): owing nothing, it is `'moved'` and nothing is written over
 *    it; owing a value, its new patch is written under the NEW stamp, with the
 *    same precondition, ONCE — a second move, or a faulting field holding a
 *    value there, answers `'left'` for the caller to report, never a loop;
 *  - it holds the SAME stamp (a driver that hands back a spelling of the
 *    stamp its own predicate does not equal — a timestamp read back at a
 *    coarser precision than stored): nothing moved it, and it is written as
 *    before this guard existed, unconditionally; `onStampUnmatched` is told,
 *    so the run can say once that the guard is off on that driver.
 * A row with no stamp (no `updated_at`, or a blank one) has none to regress,
 * and is written unconditionally. Runs inside the caller's retry: a
 * `CONCURRENT_UPDATE` is an answer, never retried.
 */
async function fillRowUnlessMovedSince(
  engine: StoredExpressionBackfillEngine,
  object: string,
  id: unknown,
  patch: Record<string, unknown>,
  stamp: unknown,
  rejudge: RowRejudge,
  changed: boolean,
  onStampUnmatched: () => void,
): Promise<RowLanding> {
  const first = await writeUnlessMovedSince(engine, object, id, patch, stamp, onStampUnmatched);
  if (first.kind === 'written') return { kind: 'written', fields: Object.keys(patch), computedElsewhere: [] };
  if (first.kind === 'gone') return { kind: 'moved', fields: Object.keys(patch) };
  const verdict = await rejudge(first.row);
  if (!owesWrite(verdict, changed)) return { kind: 'moved', fields: Object.keys(patch) };
  if (verdict.blocked) {
    return {
      kind: 'left',
      reason: 'another write changed the row while the fill ran and it still owes the value, but a stored computed '
        + 'field that does not evaluate there holds a value the write would replace with NULL, so it was not written',
    };
  }
  const nextStamp = isBlank(first.row.updated_at) ? undefined : first.row.updated_at;
  const second = await writeUnlessMovedSince(engine, object, id, verdict.patch, nextStamp, onStampUnmatched);
  if (second.kind === 'written') {
    return {
      kind: 'written',
      fields: Object.keys(verdict.patch),
      computedElsewhere: Object.keys(patch).filter((field) => !(field in verdict.patch)),
    };
  }
  if (second.kind === 'gone') return { kind: 'moved', fields: Object.keys(patch) };
  return {
    kind: 'left',
    reason: 'another write changed the row twice while the fill ran, and the value it stores is not what the '
      + 'expression computes now, so it was not written',
  };
}

/**
 * One conditional write of `patch` keeping `stamp`: `written`, or what the
 * re-read found when the precondition matched no row — `gone`, or `moved`
 * with the row as it stands. The same stamp read back is written unconditionally.
 */
async function writeUnlessMovedSince(
  engine: StoredExpressionBackfillEngine,
  object: string,
  id: unknown,
  patch: Record<string, unknown>,
  stamp: unknown,
  onStampUnmatched: () => void,
): Promise<{ kind: 'written' } | { kind: 'gone' } | { kind: 'moved'; row: Record<string, unknown> }> {
  const write = (expect: Record<string, unknown> | undefined) => engine.update(
    object,
    { id, ...patch, ...(stamp !== undefined ? { updated_at: stamp } : {}) },
    { context: { ...SYSTEM_PRESERVING_CTX }, ...(expect ? { [WRITE_PRECONDITION_OPTION]: expect } : {}) },
  );
  if (stamp === undefined) {
    await write(undefined);
    return { kind: 'written' };
  }
  try {
    await write({ updated_at: stamp });
    return { kind: 'written' };
  } catch (err) {
    if ((err as { code?: unknown })?.code !== CONCURRENT_UPDATE_CODE) throw err;
  }
  const [now] = await engine.find(object, { where: { id }, limit: 1, context: { ...SYSTEM_CTX } });
  if (!now) return { kind: 'gone' };
  if (!sameStoredValue(now.updated_at, stamp)) return { kind: 'moved', row: now };
  onStampUnmatched();
  await write(undefined);
  return { kind: 'written' };
}

/**
 * Fill the stored computed fields of stored rows — the NULL holes by default,
 * every stale value too under `options.changed`.
 *
 * Dry run unless `options.apply`. Refusals before the walk: an unknown object
 * (`OBJECT_NOT_FOUND`), and a named object or `field` declaring no stored
 * computed field (`INVALID_FIELD`).
 */
export async function backfillStoredExpressions(
  engine: StoredExpressionBackfillEngine,
  logger: StoredExpressionBackfillLogger,
  options: StoredExpressionBackfillOptions = {},
): Promise<StoredExpressionBackfillReport> {
  const apply = options.apply === true;
  const changed = options.changed === true;
  const maxListed = options.maxListed ?? DEFAULT_MAX_LISTED;
  const scope = resolveScope(engine, options);

  const report: StoredExpressionBackfillReport = {
    scannedObjects: [],
    scannedRecords: 0,
    fields: [],
    nullRows: 0,
    staleRows: 0,
    faultedRows: 0,
    skippedRows: 0,
    writtenRows: 0,
    concurrentRows: 0,
    changed,
    applied: apply,
    truncated: false,
    unreadableObjects: [],
    faults: [],
    faultsTruncated: false,
    failures: [],
  };

  for (const [object, fields] of scope) {
    report.scannedObjects.push(object);
    const outcomes = new Map<string, StoredExpressionBackfillFieldOutcome>();
    for (const field of fields) {
      const outcome = { object, field, nullRows: 0, staleRows: 0, faultedRows: 0, written: 0, concurrentRows: 0, sampleRecordIds: [] };
      outcomes.set(field, outcome);
      report.fields.push(outcome);
    }
    // The stamp the apply keeps; a federated object's injected columns are not provisioned, so its write sends none.
    const schema = engine.getObject(object);
    const hasUpdatedAt = 'updated_at' in (schema?.fields ?? {}) && !isFederatedUnprovisionedInjectedColumn(schema, 'updated_at');

    // [#32732] A row another write moved is judged again over the row as it stands, under the definition live now.
    const rejudge: RowRejudge = async (now) => {
      const { values, faults } = await computePage(engine, object, [now]);
      return judgeRow(now, values[0], faults[0], fields);
    };
    let stampUnmatchedSaid = false;
    const onStampUnmatched = (): void => {
      if (stampUnmatchedSaid) return;
      stampUnmatchedSaid = true;
      logger.warn(
        `[stored-expression-backfill] ${object}: the driver's conditional write did not match the updated_at it reads `
          + 'back on a row nothing else changed, so this run writes such rows unconditionally: on this driver a write '
          + 'landing between the fill\'s read and its write can have its updated_at put back to the one the fill read.',
      );
    };

    // Seek by `id`: this run's claim is about EVERY stored row, which an offset walk cannot promise.
    const walk = keysetWalk<Record<string, unknown>>(
      (q: KeysetPageQuery) => engine.find(object, { ...q, context: { ...SYSTEM_CTX } }),
      { pageSize: SCAN_PAGE_SIZE, max: options.maxRecordsPerObject ?? 100_000 },
    );

    try {
      for await (const page of walk.pages()) {
        const { values, faults } = await computePage(engine, object, page);
        for (let i = 0; i < page.length; i++) {
          const row = page[i];
          report.scannedRecords++;
          if (row.id == null || row.id === '') continue;
          const recordId = String(row.id);
          const verdict = judgeRow(row, values[i], faults[i], fields);
          for (const [field, held] of verdict.fields) {
            const outcome = outcomes.get(field)!;
            if (held.kind === 'fault') {
              outcome.faultedRows++;
              report.faultedRows++;
              if (report.faults.length < maxListed) report.faults.push({ object, field, recordId, error: held.error, blocksWrite: held.blocksWrite });
              else report.faultsTruncated = true;
            } else if (held.kind === 'hole') {
              outcome.nullRows++;
              report.nullRows++;
              if (outcome.sampleRecordIds.length < MAX_SAMPLE_IDS) outcome.sampleRecordIds.push(recordId);
            } else if (held.kind === 'stale') {
              outcome.staleRows++;
              report.staleRows++;
            }
          }
          if (!owesWrite(verdict, changed)) continue;
          if (verdict.blocked) {
            report.skippedRows++;
            continue;
          }
          if (!apply) continue;
          try {
            // [#32527] The stamp the page read: the write keeps it, and is made only while the row still holds it.
            const stamp = hasUpdatedAt && !isBlank(row.updated_at) ? row.updated_at : undefined;
            const landed = await withTransientRetry(
              () => fillRowUnlessMovedSince(engine, object, row.id, verdict.patch, stamp, rejudge, changed, onStampUnmatched),
              options.retry ?? {},
            );
            // Bumped AFTER the retry settles, never inside the retried closure.
            if (landed.kind === 'left') {
              logger.warn(`[stored-expression-backfill] ${object} record ${recordId}: ${landed.reason}`);
              report.failures.push({ object, recordId, error: `${landed.reason}; a re-run fills it` });
              continue;
            }
            if (landed.kind === 'moved') {
              report.concurrentRows++;
              for (const field of landed.fields) outcomes.get(field)!.concurrentRows++;
              continue;
            }
            report.writtenRows++;
            for (const field of landed.fields) outcomes.get(field)!.written++;
            for (const field of landed.computedElsewhere) outcomes.get(field)!.concurrentRows++;
          } catch (err) {
            // One row's failure must not abort the rest; a re-run revisits it, because it still holds the hole.
            const message = (err as Error)?.message ?? String(err);
            logger.warn(`[stored-expression-backfill] ${object} record ${recordId}: ${message}`);
            report.failures.push({ object, recordId, error: message });
          }
        }
      }
    } catch (err) {
      // An object this run cannot read is one whose rows it cannot vouch for: reported, and it truncates.
      logger.warn(
        `[stored-expression-backfill] cannot read ${object} (${(err as Error)?.message ?? err}) — `
          + 'reported as unreadable; this run does not cover it',
      );
      report.unreadableObjects.push(object);
      report.truncated = true;
      continue;
    }
    if (walk.truncated) report.truncated = true;
  }
  return report;
}

/** Did this run leave no hole it was asked to fill (and, under `changed`, no stale value)? */
export function storedExpressionBackfillComplete(report: StoredExpressionBackfillReport): boolean {
  const pending = report.nullRows + (report.changed ? report.staleRows : 0);
  return report.failures.length === 0
    && report.skippedRows === 0
    && !report.truncated
    && (report.applied || pending === 0);
}

/** Human-readable report body, shared by the CLI's dry-run and apply output. */
export function formatStoredExpressionBackfillReport(report: StoredExpressionBackfillReport): string[] {
  const lines: string[] = [];
  lines.push(
    `Scanned ${report.scannedRecords} row(s) across ${report.scannedObjects.length} object(s) for stored computed `
      + `fields ${report.changed ? 'whose stored value differs from their expression' : 'still stored as NULL'}.`,
  );
  const pending = report.fields.filter((f) => f.nullRows > 0 || (report.changed && f.staleRows > 0));
  if (pending.length === 0) {
    lines.push(report.changed
      ? '✓ Every stored computed value already equals its expression — nothing to recompute.'
      : '✓ No NULL a stored computed field\'s expression would fill — nothing to backfill.');
  } else {
    lines.push(report.applied
      ? `Wrote ${report.fields.reduce((n, f) => n + f.written, 0)} value(s) on ${report.writtenRows} row(s) in ${pending.length} field(s):`
      : `Would write ${report.nullRows + (report.changed ? report.staleRows : 0)} value(s) in ${pending.length} field(s):`);
    for (const f of pending) {
      const parts = [`${f.nullRows} NULL row(s)`];
      if (report.changed) parts.push(`${f.staleRows} stale row(s)`);
      if (report.applied) parts.push(`${f.written} written`);
      lines.push(`  • ${f.object}.${f.field} — ${parts.join(', ')}${f.sampleRecordIds.length > 0 ? `\n      e.g. ${f.sampleRecordIds.join(', ')}` : ''}`);
    }
  }
  const stale = report.fields.filter((f) => f.staleRows > 0);
  if (!report.changed && stale.length > 0) {
    lines.push(
      `· ${report.staleRows} stored value(s) differ from their expression — the expression changed after they were written `
        + `(${stale.map((f) => `${f.object}.${f.field} ${f.staleRows}`).join(', ')}). Not rewritten by this run, except on a row `
        + 'it fills; re-run with --changed to recompute them. An expression reading the clock always differs.',
    );
  }
  const faulted = report.fields.filter((f) => f.faultedRows > 0);
  if (faulted.length > 0) {
    lines.push(
      `· ${report.faultedRows} row(s) where an expression does not evaluate — it computes NULL there, as on any write `
        + `(${faulted.map((f) => `${f.object}.${f.field} ${f.faultedRows}`).join(', ')}):`,
    );
    for (const fault of report.faults.slice(0, MAX_SAMPLE_IDS)) {
      lines.push(`  • ${fault.object}.${fault.field} ${fault.recordId}${fault.blocksWrite ? ' (holds a value: row not written)' : ''}: ${fault.error.split('\n')[0]}`);
    }
    if (report.faultedRows > MAX_SAMPLE_IDS) lines.push(`  … and ${report.faultedRows - MAX_SAMPLE_IDS} more`);
  }
  if (report.concurrentRows > 0) {
    lines.push(
      `· ${report.concurrentRows} row(s) were changed or deleted by another write after this run read them, and read `
        + 'again hold what the expression computes, so they were not written over (their updated_at stays the newer one).',
    );
  }
  if (report.skippedRows > 0) {
    lines.push(
      `✗ ${report.skippedRows} row(s) listed and NOT written: a field that does not evaluate there holds a value the write `
        + 'would replace with NULL. Fix the expression or the row, then re-run.',
    );
  }
  if (report.failures.length > 0) {
    lines.push(`✗ ${report.failures.length} row(s) could not be written:`);
    for (const f of report.failures.slice(0, MAX_SAMPLE_IDS)) lines.push(`  • ${f.object} ${f.recordId}: ${f.error}`);
    if (report.failures.length > MAX_SAMPLE_IDS) lines.push(`  … and ${report.failures.length - MAX_SAMPLE_IDS} more`);
    lines.push('Re-running is safe: the backfill only revisits rows that still differ.');
  }
  if (report.unreadableObjects.length > 0) lines.push(`⚠ Unreadable object(s): ${report.unreadableObjects.join(', ')}`);
  if (report.truncated) lines.push('⚠ Walk incomplete — some rows were not examined; re-run with a higher --max-records.');
  // Claims no row or table, never that nothing was written: the command boots through the SQL driver's connect,
  // which can switch a SQLite file's journal mode (its header, no row). The command appends that note on SQLite.
  if (!report.applied && pending.length > 0) lines.push('Dry run — no row or table was written. Re-run with --apply to write.');
  return lines;
}

/**
 * [#32527] What a stored computed field computes, as one comparable string:
 * the keys its value depends on — the expression, the type it is stored as
 * and the scale, or [#46822] the currency, it is rounded to — in a key order that does not depend on
 * how the definition was spelled.
 */
function storedExpressionSignature(def: Record<string, unknown>): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      return Object.fromEntries(
        Object.keys(value as Record<string, unknown>).sort().map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
      );
    }
    return value;
  };
  return JSON.stringify(canonical({ type: def.type, expression: def.expression, scale: def.scale, currency: storedCurrencySourceOf(def, undefined) }) ?? null);
}

/** `object`'s stored computed fields, each with its {@link storedExpressionSignature}. */
function storedExpressionSignatures(schema: { fields?: Record<string, unknown> } | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const { name } of planStoredExpressions(schema)) {
    out.set(name, storedExpressionSignature((schema?.fields?.[name] ?? {}) as Record<string, unknown>));
  }
  return out;
}

/**
 * [#32527] The stored computed fields of `after` that compute something new
 * relative to `before`: each one `before` did not have as a stored computed
 * field (added, or turned from a `formula` or from a plain field into one),
 * and each one whose expression, stored type, scale or currency changed. In the order a
 * write computes them.
 */
function changedSince(before: ReadonlyMap<string, string>, after: { fields?: Record<string, unknown> } | undefined): string[] {
  return [...storedExpressionSignatures(after)].filter(([name, signature]) => before.get(name) !== signature).map(([name]) => name);
}

/**
 * [#32527] One object's stored computed fields, taken by a metadata door
 * before its change goes live, and the fill that change owes.
 */
export interface StoredExpressionCapture {
  readonly object: string;
  /** The stored computed fields the object serves NOW that compute something new relative to the capture; reads no row. */
  changedFields(): string[];
  /**
   * Fill what the change made live: every stored computed field the object
   * serves NOW that computes something new relative to the capture
   * ({@link StoredExpressionCapture.changedFields}), over EVERY stored row, written.
   * `undefined` when the change made no such field live — nothing was read.
   */
  fillChanged(): Promise<StoredExpressionBackfillReport | undefined>;
}

/**
 * [#32527] Ruling 6816429574, letter A: the save or publish that
 * adds a stored computed field, changes its expression, or turns a formula
 * into one fills the object's existing rows with the write's own computation,
 * and reports the count per field. Not opt-in: a row the change left NULL, or
 * holding what the old expression computed, never holds the value the field
 * declares.
 *
 * The door captures BEFORE the change goes live (before its registry
 * write-through) and calls {@link StoredExpressionCapture.fillChanged} after
 * the object is served and its storage synced. The fill IS
 * {@link backfillStoredExpressions} — the walk `os migrate stored-expressions
 * --changed --apply` runs, scoped to the changed fields — so it writes what
 * the command writes, the way the command writes it: unscoped (every
 * organization's rows, the value is the expression's and not the caller's),
 * under `preserveAudit`, every row's failure listed and the walk continued.
 * Unbounded: the change is live for every row, so the fill reads every row;
 * the answer waits for it.
 *
 * A boot never calls this: rewriting data at a boot fires hooks and audit
 * rows nobody ordered (the module header). The save or publish is the order.
 */
export function captureStoredExpressions(
  engine: StoredExpressionBackfillEngine,
  logger: StoredExpressionBackfillLogger,
  object: string,
): StoredExpressionCapture {
  const before = storedExpressionSignatures(engine.getObject(object));
  const changedFields = (): string[] => changedSince(before, engine.getObject(object));
  return {
    object,
    changedFields,
    async fillChanged() {
      const fields = changedFields();
      if (fields.length === 0) return undefined;
      return backfillStoredExpressions(engine, logger, {
        objects: [object],
        fields,
        changed: true,
        apply: true,
        maxRecordsPerObject: Number.POSITIVE_INFINITY,
      });
    },
  };
}

/** One object's holes in the advisory's sample. */
export interface StoredExpressionHoleSample {
  object: string;
  /** `field` → rows of the sample holding a NULL its expression fills. */
  fields: Record<string, number>;
  sampled: number;
}

/**
 * The boot advisory: read the first {@link ADVISORY_SAMPLE_SIZE} rows of each
 * object declaring a stored computed field and answer the samples holding a
 * hole. Reads only; an object whose sample cannot be read or computed is left
 * out (the command, which walks every row, is the authority).
 */
export async function sampleStoredExpressionHoles(
  engine: Pick<StoredExpressionBackfillEngine, 'getObject' | 'getConfigs' | 'find' | 'computeStoredExpressionsOver'>,
  onSkip?: (object: string, error: unknown) => void,
): Promise<StoredExpressionHoleSample[]> {
  const out: StoredExpressionHoleSample[] = [];
  const objects = typeof engine.getConfigs === 'function' ? Object.keys(engine.getConfigs()) : [];
  for (const object of objects) {
    const fields = storedExpressionFields(engine, object);
    if (fields.length === 0) continue;
    try {
      const rows = await engine.find(object, {
        orderBy: [{ field: 'id', order: 'asc' }],
        limit: ADVISORY_SAMPLE_SIZE,
        context: { ...SYSTEM_CTX },
      });
      if (rows.length === 0) continue;
      // A fault computes `null`, never a hole; it is the write's to report, not a boot's.
      const values = await engine.computeStoredExpressionsOver(object, rows, { ...SYSTEM_CTX }, () => {});
      const holes: Record<string, number> = {};
      rows.forEach((row, i) => {
        for (const field of fields) {
          if (isBlank(row[field]) && !isBlank(values[i]?.[field])) holes[field] = (holes[field] ?? 0) + 1;
        }
      });
      if (Object.keys(holes).length > 0) out.push({ object, fields: holes, sampled: rows.length });
    } catch (err) {
      onSkip?.(object, err);
    }
  }
  return out;
}

/**
 * Warn once when a stored computed field holds NULLs its expression fills,
 * naming each and `os migrate stored-expressions`. An advisory: it never fails
 * a boot and writes nothing.
 */
export async function announceStoredExpressionHoles(
  engine: Pick<StoredExpressionBackfillEngine, 'getObject' | 'getConfigs' | 'find' | 'computeStoredExpressionsOver'>,
  logger: StoredExpressionBackfillLogger & { debug?(msg: string, meta?: unknown): void },
): Promise<StoredExpressionHoleSample[]> {
  let samples: StoredExpressionHoleSample[] = [];
  try {
    samples = await sampleStoredExpressionHoles(engine, (object, err) => {
      logger.debug?.('[stored-expression] boot sample skipped', { object, error: (err as Error)?.message ?? String(err) });
    });
  } catch (err) {
    // An advisory must never be the reason a boot fails.
    logger.debug?.('[stored-expression] boot sample failed', { error: (err as Error)?.message ?? String(err) });
    return [];
  }
  if (samples.length === 0) return samples;
  const named = samples
    .flatMap((s) => Object.entries(s.fields).map(([field, n]) => `${s.object}.${field} (${n} of the first ${s.sampled} rows)`))
    .join(', ');
  logger.warn(
    `[stored-expression] stored computed field(s) hold NULL on rows no write has computed since the field was declared: ${named}. `
      + 'Every reader of these columns (filters, sorts, roll-ups, reports) reads NULL where the expression gives a value, until '
      + 'each row is next written. Run `os migrate stored-expressions` (dry run) to see every such row, then `--apply` to fill them.',
  );
  return samples;
}
