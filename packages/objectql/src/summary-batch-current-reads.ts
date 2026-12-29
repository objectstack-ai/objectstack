// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44239] Keeping a deferred roll-up current for what reads it before the
 * scope ends (`deferSummaryRecompute(callback, { readsCurrent: true })`).
 *
 * The plain scope records every recompute and runs them once at the end, so
 * until then a parent holds its pre-batch value. The bulk update doors accept
 * that (rulings 6922040858 and 6928862195). The cross-object `POST /batch`
 * does not: it writes a parent and its children in one unit, and a hook, a
 * header written after its lines and the row the caller is answered with must
 * all read what they read when each line recomputed by itself. So in a
 * `readsCurrent` scope the engine asks {@link needsPendingRollUps} before each
 * operation's own work, at the one seam every operation passes
 * (`executeWithMiddleware`, after the middleware has composed the predicate),
 * and runs what is pending first when the operation could tell the difference:
 *
 * - it updates a row of an object that holds a pending roll-up: the row it
 *   answers with, and the `previous` its hooks read, carry the roll-up;
 * - it reads one: when it filters, sorts, groups or aggregates by one (a
 *   permission predicate included), and when it reads a row holding one,
 *   unless its projection names neither a pending roll-up nor a computed
 *   field. An `expand` reads the row it expands through the same seam;
 * - it reads the record shares while the pending recompute could move them
 *   ({@link recomputeMovesAccess}): a sharing rule whose criteria name the
 *   total grants and revokes from an update hook on the object that holds it,
 *   when the roll-up is written. A read a sharing scope narrows reads them
 *   too, through the `SharedRecordIds` leaf in its filter;
 * - it writes a row whose `after*` chain runs an app-declared hook. That hook
 *   runs when the row is stored and before the row's own recompute, so today
 *   it reads the total WITHOUT its own row. Recomputed inside the hook, the
 *   total would hold it, and a hook that adds its own amount would count it
 *   twice. Recomputed before the row is written, it is today's value;
 * - it writes a row whose formula reads one through a reference
 *   (`record.order.total`): the row the caller is answered with is computed
 *   after the row is stored and before its own recompute, so the same holds.
 *
 * A read is asked twice: at that seam, and again on the filter the driver is
 * handed ({@link SummaryBatchScope.beforeDriverRead}). A `beforeFind` hook
 * and the read scope of a master (`ReadableIds`, a `controlled_by_parent`
 * detail) are added to the filter after the seam.
 *
 * A child row written by a hook is not deferred at all: its recompute runs at
 * once, after what is pending ({@link insideHookBody}). The operation the hook
 * belongs to was asked before that write, so nothing would run it in time for
 * the rest of the operation: its other hooks, and the row it answers with.
 *
 * A raw `execute` runs what is pending first, whatever it reads: the engine
 * cannot tell.
 *
 * What is not asked: the whole-row reads a write makes for itself (the header
 * a `parent.` predicate is judged over). A rule that reads a roll-up already
 * keeps it out of the deferral (`summary-rule-reads.ts`), so those reads
 * cannot tell the difference. A flow that starts after a save runs once the
 * unit has committed, when nothing is pending.
 *
 * What the engine cannot see: a hook that reads through a driver it holds
 * itself, and an `after*` hook registered in code rather than declared in
 * metadata. When earlier rows are pending, its read of the total runs them
 * over the stored rows, so the total holds the hook's own row too (the plugins
 * listen to every object, so one counted here would undo the batch).
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { analyzeRelationshipTraversals } from '@objectstack/formula';
import { isFixedReadLeaf, SEARCH_COMPANION_FIELD } from '@objectstack/spec/data';
import type { SummaryDescriptor } from './summary-aggregate.js';
import { convertedFields } from './summary-computed-values.js';
import { hookMatchesObject, type HookAccessReads, type HookEntry, type OperationContext } from './engine-top-level.js';

/** The `after*` event a write verb dispatches. */
export const AFTER_EVENT_OF: Partial<Record<OperationContext['operation'], string>> = {
  insert: 'afterInsert',
  update: 'afterUpdate',
  delete: 'afterDelete',
  purge: 'afterDelete',
};

/** `true` while a write does its own work, `false` again inside a hook it dispatches: what tells the engine's read from everyone else's. */
const ENGINE_WORK = new AsyncLocalStorage<boolean>();

/** `true` inside a hook body a scope's operation dispatched, and in everything that body does, at any depth. */
const HOOK_BODY = new AsyncLocalStorage<boolean>();

/** The table the record shares are stored in; every sharing verdict that a grant decides reads it. */
const RECORD_SHARES = 'sys_record_share';

/** Open `readsCurrent` scopes in this process: with none, a hook dispatch pays nothing. */
let openScopes = 0;

/** Count one `readsCurrent` scope as open until the returned function is called. */
export function countReadsCurrentScope(): () => void {
  openScopes += 1;
  return () => { openScopes -= 1; };
}

/** Run a write's own work, marked as the engine's. */
export function runAsEngineWork<T>(work: () => Promise<T>): Promise<T> {
  return ENGINE_WORK.run(true, work);
}

/** Run one hook handler, marked as not the engine's own work while a `readsCurrent` scope is open anywhere. */
export async function runAsHookBody(handler: () => unknown): Promise<void> {
  await (openScopes === 0 ? handler() : HOOK_BODY.run(true, () => ENGINE_WORK.run(false, handler)));
}

/** Run a `readsCurrent` scope's callback: a scope opened from inside a hook is not itself a hook's write. */
export function runOutsideHookBody<T>(callback: () => Promise<T>): Promise<T> {
  return HOOK_BODY.run(false, callback);
}

/** [#46908] Run the work of one hook as a scope of its own: what it writes is recorded, and what it reads is not the engine's own read. */
export function runAsHookScope<T>(callback: () => Promise<T>): Promise<T> {
  return HOOK_BODY.run(false, () => ENGINE_WORK.run(false, callback));
}

/** Does a write its own work here, outside any hook? */
export function inEngineWork(): boolean {
  return ENGINE_WORK.getStore() === true;
}

/** Is this write made by a hook of an operation in the open `readsCurrent` scope? */
export function insideHookBody(): boolean {
  return HOOK_BODY.getStore() === true;
}

/** What {@link needsPendingRollUps} reads of the engine. */
export interface RollUpReads {
  /** What the hook says its effect on access depends on ({@link HookEntry.accessReads}); `undefined` for anything, or when it does not say. */
  accessReadsOf(entry: HookEntry): Promise<HookAccessReads>;
  descriptorsOf(childObject: string): readonly SummaryDescriptor[];
  fieldsOf(object: string): Record<string, { type?: unknown; expression?: unknown } | null | undefined> | undefined;
  hooksOn(event: string): readonly HookEntry[];
}

/**
 * The roll-ups the recorded writes will move, by the object that holds them,
 * up every chain of summaries: a line's write moves its invoice's total, and
 * the invoice's write moves its account's.
 */
export function pendingRollUps(childObjects: Iterable<string>, reads: Pick<RollUpReads, 'descriptorsOf'>): Map<string, Set<string>> {
  const pending = new Map<string, Set<string>>();
  const queue = [...childObjects];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const child = queue.shift()!;
    if (seen.has(child)) continue;
    seen.add(child);
    for (const { parentObject, summaryField } of reads.descriptorsOf(child)) {
      const fields = pending.get(parentObject) ?? new Set<string>();
      fields.add(summaryField);
      pending.set(parentObject, fields);
      queue.push(parentObject);
    }
  }
  return pending;
}

/**
 * Does `node` (a filter, a sort, a grouping) name one of `names`: as a key, a
 * string, or a segment of a dotted path? By name alone, whichever object it is
 * on, so a relation filter (`order.total`) counts. A comparand that happens to
 * spell a field name counts too, which costs a recompute and changes no value.
 */
export function namesOneOf(node: unknown, names: ReadonlySet<string>): boolean {
  if (typeof node === 'string') return names.has(node) || (node.includes('.') && node.split('.').some((part) => names.has(part)));
  if (Array.isArray(node)) return node.some((item) => namesOneOf(item, names));
  if (!node || typeof node !== 'object' || node instanceof Date) return false;
  return Object.entries(node).some(([key, value]) => namesOneOf(key, names) || namesOneOf(value, names));
}

/** Does `node` hold a leaf the driver answers from the record shares (`SharedRecordIds`), in the read scope of a master too? */
function readsRecordShares(node: unknown): boolean {
  if (isFixedReadLeaf(node)) return true;
  if (Array.isArray(node)) return node.some(readsRecordShares);
  if (!node || typeof node !== 'object' || node instanceof Date) return false;
  return Object.values(node).some(readsRecordShares);
}

/** Does a computed field of `fields` read one of `names` through a reference (`record.order.total`)? */
function computesFrom(fields: ReturnType<RollUpReads['fieldsOf']>, names: ReadonlySet<string>): boolean {
  return Object.values(fields ?? {}).some((def) => {
    const expression = def?.expression;
    const source = typeof expression === 'string' ? expression : (expression as { source?: unknown } | null | undefined)?.source;
    if (typeof source !== 'string') return false;
    const hops = analyzeRelationshipTraversals(source, 'record')?.traversals.values() ?? [];
    return [...hops].some((related) => [...related].some((field) => names.has(field)));
  });
}

/** Is `entry` registered for `object` by name, not for every object? */
function hooksItsOwn(entry: HookEntry, object: string): boolean {
  return Array.isArray(entry.object) ? entry.object.includes(object) : entry.object === object;
}

/** `fields`, roll-ups of an object declaring `declared`, with what is calculated from one: a computed field may be calculated from a roll-up of its own row, so each one counts. */
export function withComputed(fields: ReadonlySet<string>, declared: ReturnType<RollUpReads['fieldsOf']>): Set<string> {
  const names = new Set(fields);
  for (const [field, def] of Object.entries(declared ?? {})) if (def?.expression !== undefined) names.add(field);
  // [#44307] …and so do a home amount and its rate, converted from one.
  for (const [amount, filled] of convertedFields(declared)) if (names.has(amount)) for (const field of filled) names.add(field);
  return names;
}

/**
 * [#44353] Is `entry` one of the hooks on `holder` whose effect on access is
 * asked for? A hook in code, by name; one on every object is not (the module
 * header says why).
 *
 * An app's own hook (`meta`) is not asked for either: when it moves, from the
 * total, a field a sharing rule reads, the grant follows when the batch ends,
 * and the lines still to come in that one batch are saved. The maintainer
 * ruled that on #44353 (record 8033600154); a rule that reads the total itself
 * is still judged after every line.
 */
function countsForAccess(entry: HookEntry, holder: string): boolean {
  return !entry.meta && hooksItsOwn(entry, holder);
}

/** What the write of a recompute stamps, beside the roll-ups and what is calculated from them. The search companion follows a display field that is. */
const STAMPED = ['updated_at', 'updated_by', SEARCH_COMPANION_FIELD] as const;

/**
 * [#44353] Could the recompute of `holder`, whose write moves `moved`, change
 * who may reach a record? An `afterUpdate` hook grants and revokes, by the
 * filters and fields it names, or by anything when it does not say. A
 * `beforeUpdate` hook can set a field such a filter reads, so one that does not
 * say counts too, once there is a filter to move.
 */
async function recomputeMovesAccess(holder: string, moved: ReadonlySet<string>, reads: RollUpReads): Promise<boolean> {
  const answersOf = (event: string) => Promise.all(reads.hooksOn(event).filter((entry) => countsForAccess(entry, holder)).map((entry) => reads.accessReadsOf(entry)));
  const decides = (answer: HookAccessReads) => answer === undefined || namesOneOf(answer, moved);
  const grants = await answersOf('afterUpdate');
  if (grants.some(decides)) return true;
  return grants.some((answer) => answer!.length > 0) && (await answersOf('beforeUpdate')).some(decides);
}

/** Does a computed field of `object` read a roll-up over `object` through a reference (`record.order.total`)? */
export function computesFromOwnRollUp(object: string, reads: Pick<RollUpReads, 'descriptorsOf' | 'fieldsOf'>): boolean {
  const names = new Set<string>();
  for (const [holder, fields] of pendingRollUps([object], reads)) for (const field of withComputed(fields, reads.fieldsOf(holder))) names.add(field);
  return names.size > 0 && computesFrom(reads.fieldsOf(object), names);
}

/**
 * Must the recomputes recorded for `childObjects` run before `op` does its own
 * work? See the module header. With `decidesOnly`, only when a roll-up decides
 * what `op` reaches (its filter, a permission, a grant), not when the row it
 * reads or writes merely holds one.
 */
export async function needsPendingRollUps(op: Pick<OperationContext, 'object' | 'operation' | 'ast'>, childObjects: Iterable<string>, reads: RollUpReads, decidesOnly = false): Promise<boolean> {
  const afterEvent = AFTER_EVENT_OF[op.operation];
  if (!decidesOnly && afterEvent && reads.hooksOn(afterEvent).some((entry) => entry.meta && hookMatchesObject(entry, op.object))) return true;

  const pending = pendingRollUps(childObjects, reads);
  const { fields: projection, object: _object, ...predicate } = (op.ast ?? {}) as unknown as Record<string, unknown>;
  if (op.object === RECORD_SHARES || readsRecordShares(predicate)) {
    for (const [holder, fields] of pending) {
      if (await recomputeMovesAccess(holder, new Set([...withComputed(fields, reads.fieldsOf(holder)), ...STAMPED]), reads)) return true;
    }
    if (op.object === RECORD_SHARES) return false;
  }
  const held = pending.get(op.object);
  if (!decidesOnly && op.operation === 'update' && held) return true;

  const names = new Set<string>();
  for (const [object, fields] of pending) for (const field of withComputed(fields, reads.fieldsOf(object))) names.add(field);
  if (namesOneOf(predicate, names)) return true;
  if (decidesOnly) return false;
  if (afterEvent && computesFrom(reads.fieldsOf(op.object), names)) return true;
  if (!held || afterEvent || op.operation === 'count' || ENGINE_WORK.getStore() === true) return false;
  return !Array.isArray(projection) || projection.length === 0 || namesOneOf(projection, names);
}
