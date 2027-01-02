// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33651] The run of an `async: true` after-hook, detached from every unit of
 * work open when it was dispatched.
 *
 * The engine dispatches `after*` hooks inside the write's unit when there is
 * one (`HookSchema`'s events docblock): a caller's `transaction()`, an atomic
 * batch or cascade, or the unit the write door opens for a blocking `after*`
 * hook that can abort (#22782). A blocking hook's `ctx.api` writes join that
 * unit, which is what makes its abort roll them back. An `async` hook is not
 * awaited, so its writes have no unit to join: the unit commits or rolls back
 * on its own schedule, whatever the hook is doing.
 *
 * #22855 closed the half of this that starts AFTER the unit settles: a closed
 * unit's handle is treated as absent (`runOpenedUnit`, `isClosedUnitHandle`).
 * The half that starts BEFORE stayed open: an `async` hook starts at dispatch,
 * while the unit is still open, so its first writes read the unit ambiently
 * (and through the handle threaded into its `ctx.api`) and enrolled in it.
 * The unit then committed under them, and they failed with "Transaction query
 * already complete". The door's own unit made that the common case: adding a
 * blocking `afterUpdate` beside an `async` one was enough.
 *
 * So the detached run starts outside every such unit, in two halves, the two
 * ways a handle reaches the hook's writes:
 *
 *  - AMBIENT: the run leaves the engine's ambient store (ADR-0034) with
 *    `AsyncLocalStorage#exit`, so no write in it finds an open unit to join;
 *  - EXPLICIT: the handles that were open at dispatch — the ambient one and
 *    the one the hook's `ctx.api` carries — are recorded for the run, and the
 *    engine's `isClosedUnitHandle` answers `true` for them, so every reader of
 *    a threaded handle (`buildDriverOptions`, `opensAfterAbortUnit`, the
 *    secret-row release, `openTransactionKind`) treats them as absent.
 *
 * The hook's writes then run on their own connection, as they would outside
 * any unit; a unit the hook opens itself (`ctx.api.transaction(fn)`) is a new
 * handle and is its own. On a single-connection pool such a write waits for
 * the dispatching unit to release the connection, which nothing awaits, so it
 * cannot deadlock the dispatching write.
 *
 * [#33760] And the detached run waits for the unit to SETTLE: it starts once
 * the outermost unit open at dispatch commits, and never when that unit rolls
 * back. Started at dispatch, the hook ran while the triggering write was not
 * committed yet: on a database with more than one connection its `ctx.api`
 * reads did not see that write, and a rollback did not stop it (measured on
 * Postgres and on SQLite through knex). The unit's owner — `ObjectQL`'s
 * `transaction()` or `ScopedContext`'s, through the one `runOpenedUnit` both
 * run their callback in — gives the unit a {@link UnitCommitQueue} and settles
 * it after its commit or rollback ({@link settleUnitCommitQueue}). A nested
 * `transaction()` joins the outer unit (ADR-0067 D2) and opens no queue, so
 * its return is no commit: the outer unit's outcome decides. The
 * `beginTransaction` / `commitTransaction` / `rollbackTransaction` trio — the
 * sandbox runner's `ctx.api.transaction(fn)` — opens one per handle it owns
 * ({@link openTrioCommitQueue}). Outside any unit, or where no unit opened
 * (a driver without transactions), the run starts at dispatch, as before.
 *
 * Only a WRITE event's run waits ({@link waitsForUnitCommit}). A rollback
 * undoes the write that fired `afterInsert` / `afterUpdate` / `afterDelete`,
 * so a run that announces it must not outlive it. It does not undo a read:
 * the rows `afterFind` saw were already returned to the caller, so an `async`
 * `afterFind` run starts at dispatch, outside the units, as under #33651,
 * whatever the unit it was read in does next.
 *
 * A commit releases every run its unit queued, in dispatch order, and they
 * start one a turn of the event loop ({@link startInTurn}): a bulk write with a
 * per-row `async` hook holds one context copy per row until that row's run
 * starts, bounded by the per-row hook budget (`resolveBulkPerRowHookBudget`).
 */

import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks';
import { runWithoutLockWaitLimit, type TurnRun } from '@objectstack/core';
import { isClosedTrioHandle, trioTransactionScopeOf } from './engine-execute-transactions.js';
import { outsideEveryRide } from './unit-rollback.js';
import { drainRuns, leaveForLastRow, turnRunOf, type RunDispatch } from './unit-row-runs.js';
export type { RunDispatch } from './unit-row-runs.js';

/** The unit handles the current run was detached from, accumulated across nested detached runs. */
const detachedHandles = new AsyncLocalStorage<ReadonlySet<unknown>>();

/**
 * What the entry of a savepoint says about the handles around it. Emptied with
 * the entry when the savepoint ends.
 */
export interface SavepointHandles {
  /** The handles the savepoint is nested in, the nearest first. */
  within?: readonly unknown[];
  /** Those of them it stands in for ({@link isStoodInFor}). */
  standsFor?: readonly unknown[];
}

/** The engine's ambient store. Its entry names only what every unit has. */
type SavepointStore = { getStore(): object | undefined } | undefined;

const handlesOf = (txStore: SavepointStore): SavepointHandles | undefined => txStore?.getStore();

/** The handles around the savepoint that is the ambient unit, or none. */
export function handlesAround(txStore: SavepointStore): readonly unknown[] {
  return handlesOf(txStore)?.within ?? [];
}

/**
 * [ADR-0172 D2] Does the ambient unit stand in for the transaction of `handle`?
 * True inside the savepoint of a write (`write-savepoint.ts`) for the handle the
 * write named: its context still carries that handle, and all the write sets off
 * belongs in the savepoint. So the engine reads the handle as absent there, and
 * the ambient savepoint is found instead.
 */
export function isStoodInFor(txStore: SavepointStore, handle: unknown): boolean {
  return handle != null && handlesOf(txStore)?.standsFor?.includes(handle) === true;
}

/** Was the current run detached from the unit whose handle is `handle`? */
export function isDetachedUnitHandle(handle: unknown): boolean {
  return handle != null && detachedHandles.getStore()?.has(handle) === true;
}

/**
 * Run `body` outside every unit open now: out of `txStore`'s ambient entry,
 * with that entry's handle and `threaded` (the handle an api carries
 * explicitly) recorded as detached. `txStore` absent (an engine double) leaves
 * only the explicit half.
 *
 * [#37705] Also the body of the public `ObjectQL.runOutsideOpenUnits(body)`
 * (no threaded handle), for work its caller starts and does not await. A
 * unit's ambient entry reaches every engine call made in its async context,
 * so such work enrolls in the unit whether the unit's body awaits it or not,
 * and outlives the body: the unit commits under it, and its next statement on
 * the enrolled handle fails with "Transaction query already complete". A read
 * enrolls as surely as a write: its handle is taken when the call starts and
 * used when the statement runs, which on a single-connection pool is after the
 * commit. The engine cannot tell awaited work from work that is not, so the
 * caller that starts it says so there (the run-history terminal write is the
 * first). Its calls run on their own connection, as outside any unit; a unit
 * it opens itself is its own; a rollback of the unit open at the call does not
 * undo them. ⛔ Never route work there that must commit or roll back with the
 * caller's unit: that work belongs inside it, awaited.
 */
export function runOutsideOpenUnits<T>(
  txStore: Pick<AsyncLocalStorage<{ transaction?: unknown } | undefined>, 'getStore' | 'exit'> | undefined,
  threaded: unknown,
  body: () => T,
): T {
  const handles = new Set(detachedHandles.getStore());
  const ambient = txStore?.getStore()?.transaction;
  if (ambient != null) handles.add(ambient);
  for (const around of handlesAround(txStore)) handles.add(around);
  if (threaded != null) handles.add(threaded);
  // Nobody waits for this work, so the time limit of whoever started it is not its own.
  // [#48296] Nor is it part of the write it was started in, whatever becomes of that write's unit.
  const run = () => outsideEveryRide(() => runWithoutLockWaitLimit(() => detachedHandles.run(handles, body)));
  return typeof txStore?.exit === 'function' ? txStore.exit(run) : run();
}

/**
 * The events whose `async` run waits for the commit of the unit it was
 * dispatched in, and is dropped when that unit rolls back: the `after*`
 * events of a write. Any other event (`afterFind`) starts at dispatch.
 */
const UNIT_SETTLED_EVENTS: ReadonlySet<string> = new Set(['afterInsert', 'afterUpdate', 'afterDelete', 'afterRestore']);

/** Does an `async` run dispatched for `event` wait for its unit's commit? */
export function waitsForUnitCommit(event: unknown): boolean {
  return typeof event === 'string' && UNIT_SETTLED_EVENTS.has(event);
}

/** What a detached run answers when the unit it waited for rolled back: the body never ran. */
export const UNIT_ROLLED_BACK: unique symbol = Symbol('objectstack.objectql.unitRolledBack');

/**
 * [#33760] The runs waiting for one unit to commit. `pending` is the list
 * while the unit is open, and `undefined` once {@link settleUnitCommitQueue}
 * has settled it, so a run asked for after that starts at once.
 */
export interface UnitCommitQueue {
  /** `commit(false)`: the savepoint the run waited for was released, in a transaction whose end this engine is never told. */
  pending: Array<{ commit(endKnown?: boolean): void; drop(): void }> | undefined;
  /**
   * [#42804] The runs the unit's OWNER awaits once it has committed
   * ({@link runAwaitedAfterOpenUnitsCommit}), in dispatch order. Kept beside
   * `pending`, whose runs nobody awaits; dropped with it on a rollback.
   */
  awaited?: TurnRun[];
  /**
   * [#44245] The work that runs inside the unit just before it commits
   * ({@link OpenUnit.beforeCommit}), in the order it was left. `undefined`
   * once {@link drainBeforeCommit} has emptied it, or the unit has settled:
   * the unit takes no more, and {@link openUnitOfWrite} no longer answers it.
   */
  beforeCommit?: Array<() => Promise<void>>;
  /** The one {@link OpenUnit} this unit answers with, made when first asked for. */
  open?: OpenUnit;
}

/** A queue for a unit about to open: its owner settles it after the commit or rollback. */
export function newUnitCommitQueue(): UnitCommitQueue {
  return { pending: [], beforeCommit: [] };
}

/**
 * Settle `queue` once its unit's outcome is known: release every waiting run
 * when the unit `committed`, drop every one when it rolled back. Emptied
 * first, so a run that dispatches another starts that one at once. `endKnown`
 * is `false` for a savepoint of a transaction this engine did not open.
 */
export function settleUnitCommitQueue(queue: UnitCommitQueue | undefined, committed: boolean, endKnown = true): void {
  const pending = queue?.pending;
  if (!queue || !pending) return;
  queue.pending = undefined;
  queue.beforeCommit = undefined;
  if (!committed) queue.awaited = undefined;
  for (const run of pending) {
    // Each run is fire-and-forget and handles its own outcome; one that
    // throws synchronously must not cost the next its start.
    try { if (committed) run.commit(endKnown); else run.drop(); } catch { /* the run's own outcome */ }
  }
}

/**
 * [ADR-0172 D2] The savepoint of `queue` was released into the unit of `outer`:
 * what waited for it now waits for that unit, behind what already does. Answers
 * `false`, and moves nothing, where that unit has settled or is unknown.
 */
export function moveToOuterQueue(queue: UnitCommitQueue, outer: UnitCommitQueue | undefined): boolean {
  if (!outer?.pending) return false;
  outer.pending.push(...queue.pending ?? []);
  if (queue.awaited) (outer.awaited ??= []).push(...queue.awaited);
  queue.pending = undefined;
  queue.awaited = undefined;
  return true;
}

/**
 * [#42804] Run what `queue`'s unit left for its owner to await
 * ({@link runAwaitedAfterOpenUnitsCommit}), begun in dispatch order: the runs
 * of one object and event take turns ({@link drainRuns}), and any other waits
 * for the ones before it. The owner awaits this after {@link settleUnitCommitQueue} and before
 * it returns, with the unit's connection already released; after a rollback
 * there is nothing left to run. A run handles its own failures: the unit has
 * committed, so one that throws neither fails the owner's write nor costs the
 * next run its turn.
 */
export async function drainAwaitedRuns(queue: UnitCommitQueue | undefined): Promise<void> {
  const awaited = queue?.awaited;
  if (!queue || !awaited) return;
  queue.awaited = undefined;
  await drainRuns(awaited);
}

/**
 * [#44245] Run what was left for just before `queue`'s unit commits
 * ({@link OpenUnit.beforeCommit}), one after another, until none is left: work
 * that leaves more work is followed by it. The owner awaits this inside the
 * unit, once its callback has settled and before the driver commits. A throw
 * is the unit's failure, and the owner rolls back; nothing here runs for a unit
 * that is rolling back.
 */
export async function drainBeforeCommit(queue: UnitCommitQueue | undefined): Promise<void> {
  if (!queue) return;
  for (let run = queue.beforeCommit?.shift(); run; run = queue.beforeCommit?.shift()) await run();
  queue.beforeCommit = undefined;
}

/**
 * The queues of the units the `beginTransaction` trio opened, by handle. The
 * trio never publishes its unit (no closure spans begin to commit), so its
 * queue cannot ride a store entry; its own `commitTransaction` /
 * `rollbackTransaction` settle it ({@link settleTrioCommitQueue}). Weak, so a
 * handle nobody commits or rolls back takes its waiting runs with it, exactly
 * as it takes its uncommitted writes.
 */
const trioQueues = new WeakMap<object, UnitCommitQueue>();

/** The trio opened a unit on `handle`: runs dispatched in it wait for its commit. */
export function openTrioCommitQueue(handle: unknown): void {
  if (handle !== null && (typeof handle === 'object' || typeof handle === 'function')) trioQueues.set(handle, newUnitCommitQueue());
}

/** The queue of the unit the trio opened on `handle`, while it is open; `undefined` for any other handle. */
export function trioCommitQueueOf(handle: unknown): UnitCommitQueue | undefined {
  if (handle === null || (typeof handle !== 'object' && typeof handle !== 'function')) return undefined;
  return trioQueues.get(handle);
}

/**
 * The trio committed (`committed`) or rolled back the unit on `handle`.
 * Answers the settled queue, for {@link drainAwaitedRuns}.
 */
export function settleTrioCommitQueue(handle: unknown, committed: boolean): UnitCommitQueue | undefined {
  if (handle === null || (typeof handle !== 'object' && typeof handle !== 'function')) return undefined;
  const queue = trioQueues.get(handle);
  trioQueues.delete(handle);
  settleUnitCommitQueue(queue, committed);
  return queue;
}

/** The detached runs a commit released whose turn to start has not come yet. */
const startsInLine: Array<() => void> = [];
let lineMoving = false;

/**
 * Taken once, at load: a test that fakes timers later cannot hold the line, and
 * a runtime that has no `setImmediate` still moves it.
 */
const inNextTurn: (step: () => void) => void = typeof setImmediate === 'function' ? setImmediate : setTimeout;

/**
 * Start `start` now when no released run started in this turn of the event
 * loop, else in a later one, one a turn, in the order they were released. One
 * line for the whole process, whatever engine a run belongs to.
 *
 * A unit's commit releases every run that waited for it at once: a quote saved
 * with ten lines released twenty. A hook body in the sandbox computes from its
 * start to its first database call without a pause, so twenty starts in a row
 * held the event loop for 0.4 s (one core, #45923), and the answer of the save,
 * which needs nothing of these runs, waited for them with every other request
 * of the process. Between two turns the event loop serves what has arrived.
 *
 * Only the STARTS are spaced. A run that waits for a database or a service
 * holds nobody's place. A later run can start after its write has answered.
 */
function startInTurn(start: () => void): void {
  if (lineMoving) {
    startsInLine.push(start);
    return;
  }
  lineMoving = true;
  inNextTurn(moveLine);
  start();
}

function moveLine(): void {
  const next = startsInLine.shift();
  if (!next) {
    lineMoving = false;
    return;
  }
  inNextTurn(moveLine);
  try { next(); } catch { /* the run's own outcome, as in `settleUnitCommitQueue` */ }
}

/** A unit entry as the engine's ambient store and its `openedUnits` map hold it. */
interface QueuedUnitEntry extends SavepointHandles { transaction?: unknown; commitQueue?: UnitCommitQueue; scope?: { driver?: unknown }; savepoint?: boolean }

/**
 * The queue of the unit a run dispatched now is inside, while that unit has
 * not settled: the ambient entry's, else the one of the unit whose handle the
 * api carries (published, or the trio's). A handle the current run was detached from is no unit to wait
 * for: the run is already past that unit's commit.
 */
function unsettledUnitQueue(
  txStore: Pick<AsyncLocalStorage<QueuedUnitEntry | undefined>, 'getStore'> | undefined,
  openedUnits: Pick<WeakMap<object, QueuedUnitEntry>, 'get'> | undefined,
  threaded: unknown,
): UnitCommitQueue | undefined {
  const ambient = txStore?.getStore();
  if (ambient?.commitQueue?.pending) return ambient.commitQueue;
  if (threaded === null || (typeof threaded !== 'object' && typeof threaded !== 'function')) return undefined;
  if (isDetachedUnitHandle(threaded)) return undefined;
  const queue = openedUnits?.get(threaded)?.commitQueue ?? trioQueues.get(threaded);
  return queue?.pending ? queue : undefined;
}

/**
 * [#33760] Run `body` outside every unit open now ({@link runOutsideOpenUnits}),
 * once the unit it was dispatched in commits: queued on that unit's
 * {@link UnitCommitQueue}, in the async context of the dispatch, and answering
 * {@link UNIT_ROLLED_BACK} without running when the unit rolls back. With no
 * unsettled unit to wait for, `body` starts now. The runs a commit releases
 * start one a turn of the event loop ({@link startInTurn}).
 */
export function runOutsideOpenUnitsOnCommit<T>(
  txStore: Pick<AsyncLocalStorage<QueuedUnitEntry | undefined>, 'getStore' | 'exit'> | undefined,
  openedUnits: Pick<WeakMap<object, QueuedUnitEntry>, 'get'> | undefined,
  threaded: unknown,
  body: () => Promise<T>,
): Promise<T | typeof UNIT_ROLLED_BACK> {
  const queue = unsettledUnitQueue(txStore, openedUnits, threaded);
  if (!queue) return runOutsideOpenUnits(txStore, threaded, body);
  return new Promise<T | typeof UNIT_ROLLED_BACK>((resolve, reject) => {
    // Bound to the dispatch's async context, so the run sees the stores it
    // was dispatched under (identity, cascade), not the committing owner's.
    const start = AsyncResource.bind(() => {
      try {
        runOutsideOpenUnits(txStore, threaded, body).then(resolve, reject);
      } catch (err) {
        reject(err);
      }
    });
    queue.pending!.push({ commit: () => startInTurn(start), drop: () => resolve(UNIT_ROLLED_BACK) });
  });
}

/**
 * [#37705] Run `body` once the unit of work open at the call commits, outside
 * every unit ({@link runOutsideOpenUnits}), in the async context of the call;
 * never when that unit rolls back; at once, outside the units, when no
 * unsettled unit is open. The body of the public
 * `ObjectQL.runAfterOpenUnitsCommit(body)`, for a signal about a row the
 * caller's unit just wrote: a dispatcher's wake after an outbox or queue
 * insert. A wake started inside the unit runs its read outside it (a tick must
 * not take the unit's handle), and on a pooled driver that read cannot see the
 * row until the unit commits, so the wake is sent at the commit instead. The
 * unit is the ambient one, which includes a `beginTransaction` trio unit while
 * an engine call carrying its handle runs (that call publishes the handle with
 * the trio's queue); a call made outside one, holding the trio handle only
 * explicitly, does not hold the body back. Errors: with no unit open, a throw
 * from `body` reaches the caller; at the commit, a synchronous throw is
 * swallowed with no log (`settleUnitCommitQueue`) and an `async` body's
 * rejection is unhandled, so `body` handles its own failures. ⛔ Never route
 * work there that must commit or roll back with the caller's unit: `body` runs
 * after the commit, outside every unit, and nothing it does is atomic with the
 * write it follows.
 */
export function runAfterOpenUnitsCommit(
  txStore: Pick<AsyncLocalStorage<QueuedUnitEntry | undefined>, 'getStore' | 'exit'> | undefined,
  body: () => void,
): void {
  const queue = unsettledUnitQueue(txStore, undefined, undefined);
  if (!queue) {
    runOutsideOpenUnits(txStore, undefined, body);
    return;
  }
  queue.pending!.push({
    commit: AsyncResource.bind(() => runOutsideOpenUnits(txStore, undefined, body)),
    drop: () => undefined,
  });
}

/**
 * [#42804] Run `body` once the unit of work open at the call commits, outside
 * every unit, and have that unit's OWNER await it before it returns: the
 * caller who opened the unit still answers only when `body` has run, while
 * the unit's connection is back in the pool for everyone else. The body of
 * the public `ObjectQL.runAwaitedAfterOpenUnitsCommit(body)`, for work the
 * write must wait for and that must not hold the write's transaction open: a
 * record-change flow, which may call a slow outside service, and which
 * ADR-0077 keeps out of the triggering write's transaction. Inside the unit,
 * such work held the only connection of a SQLite pool for as long as it ran,
 * and a statement of it that failed on PostgreSQL aborted the write.
 *
 * With a unit to wait for, the returned promise resolves at once, `body` is
 * queued in dispatch order ({@link drainAwaitedRuns}), and a rollback drops
 * it. With none, `body` runs WHERE IT IS and is awaited here. That covers a
 * unit whose end this engine is never told of (a handle opened on the driver
 * directly): run outside it, `body` would wait for the connection that unit
 * holds, and the unit's owner for `body`. It also covers the handle of a unit
 * this engine did open, passed explicitly from another async context: `body`
 * then runs inside that unit, even one that later rolls back.
 *
 * [#46621] `dispatch` is the hook context `body` is about, for a body that may
 * take turns with the like bodies of other records: while it waits for an
 * outside service (`waitOutside`, `@objectstack/core`), the next one goes on.
 * With no unit open, such a body of a bulk write runs after the handlers of the
 * write's last row, and the write awaits it there. A body without `dispatch`
 * runs alone, where this says it does.
 *
 * `body` handles
 * its own failures: at the commit a throw is swallowed with no log. ⛔ Never
 * route work there that must commit or roll back with the caller's unit.
 */
export function runAwaitedAfterOpenUnitsCommit(
  txStore: Pick<AsyncLocalStorage<QueuedUnitEntry | undefined>, 'getStore' | 'exit'> | undefined,
  body: () => Promise<void>,
  dispatch?: RunDispatch,
): Promise<void> {
  const queue = unsettledUnitQueue(txStore, undefined, undefined);
  if (!queue) return leaveForLastRow(dispatch, body) ? Promise.resolve() : body();
  // Bound to the dispatch's async context, as the runs nobody awaits are.
  const run = AsyncResource.bind((inTurn: Parameters<TurnRun['run']>[0]) => runOutsideOpenUnits(txStore, undefined, () => inTurn(body)));
  (queue.awaited ??= []).push(turnRunOf(dispatch, run));
  return Promise.resolve();
}

/**
 * How the unit of work a write ran in ended, as {@link runWhenOpenUnitSettles}
 * reports it: `committed` (or no unit was open, so the write is final),
 * `rolled-back`, or `unknown` — the write named a transaction handle this
 * engine never opened, so it is never told when that unit ends. On a
 * commit that threw, `rolled-back` means the commit was not confirmed: the
 * unit is over, but its writes may still have landed, so a consumer reads
 * the store again and never takes it as proof they are absent.
 */
export type UnitSettlement = 'committed' | 'rolled-back' | 'unknown';

/**
 * [#42430] Call `settled` once the unit of work a write just ran in has
 * ended, whichever way it ended, outside every unit, in the async context of
 * the call: at its commit, at its rollback (or failed commit), or at once
 * when no unsettled unit is open. The unit is the one the write's own
 * `threaded` handle names while it is open (an engine-opened unit or a
 * `beginTransaction` trio unit) — the unit the write rode, even from another
 * async context or beside another ambient unit — else the ambient one. A handle no
 * record of this engine knows answers `unknown` at once. For a cache that
 * must hold what an open unit wrote until the unit is over, either way —
 * {@link runAfterOpenUnitsCommit} never reports a rollback. A trio unit
 * whose `commitTransaction` throws is reported `rolled-back`. Only an object
 * handle can name a unit; a primitive one follows the ambient unit. `settled`
 * must not throw: at the settle, a throw is swallowed (`settleUnitCommitQueue`).
 */
export function runWhenOpenUnitSettles(
  txStore: Pick<AsyncLocalStorage<QueuedUnitEntry | undefined>, 'getStore' | 'exit'> | undefined,
  openedUnits: Pick<WeakMap<object, QueuedUnitEntry>, 'get'> | undefined,
  threaded: unknown,
  settled: (outcome: UnitSettlement) => void,
): void {
  // Inside the savepoint of the write that named it, the savepoint is what ends.
  if (isStoodInFor(txStore, threaded)) threaded = undefined;
  // The write's own handle first: a write that names an open unit rides that
  // unit (explicit wins in the driver options), even when another unit is
  // ambient. Else the ambient unit, as `unsettledUnitQueue` finds it.
  // A named engine unit whose callback has settled is closed: the driver
  // options treat its handle as absent, so the write rides the ambient unit.
  const namedEntry = threaded !== null && (typeof threaded === 'object' || typeof threaded === 'function') && !isDetachedUnitHandle(threaded)
    ? openedUnits?.get(threaded)
    : undefined;
  const named = namedEntry !== undefined
    ? (namedEntry.transaction !== undefined ? namedEntry.commitQueue : undefined)
    : (threaded !== null && (typeof threaded === 'object' || typeof threaded === 'function') && !isDetachedUnitHandle(threaded) ? trioQueues.get(threaded) : undefined);
  // A handle no record of this engine knows: the write rode a unit this
  // engine is never told the end of, whatever unit is ambient.
  const foreign = threaded !== null && (typeof threaded === 'object' || typeof threaded === 'function')
    && !isDetachedUnitHandle(threaded)
    && txStore?.getStore()?.transaction !== threaded
    && openedUnits?.get(threaded) === undefined
    && !trioQueues.has(threaded)
    && !isClosedTrioHandle(threaded);
  const queue = foreign ? undefined : named?.pending ? named : unsettledUnitQueue(txStore, openedUnits, threaded);
  if (!queue) {
    runOutsideOpenUnits(txStore, undefined, () => settled(foreign ? 'unknown' : 'committed'));
    return;
  }
  queue.pending!.push({
    commit: AsyncResource.bind((endKnown = true) => runOutsideOpenUnits(txStore, undefined, () => settled(endKnown ? 'committed' : 'unknown'))),
    drop: AsyncResource.bind(() => runOutsideOpenUnits(txStore, undefined, () => settled('rolled-back'))),
  });
}

/** [#44245] A unit of work that has yet to commit, as {@link openUnitOfWrite} answers it. */
export interface OpenUnit {
  /**
   * Run `run` inside this unit, after everything else in it and before the
   * driver commits, in the order it was left. A rollback drops it. A throw
   * fails the unit, so work whose failure must not cost the save handles it.
   *
   * `run` starts in the async context of the unit's owner, with the unit
   * ambient: an engine call it makes without a transaction handle rides the
   * unit. Call this in the same turn as {@link openUnitOfWrite}: a unit that
   * has begun to commit takes no more work, and `beforeCommit` then throws.
   */
  beforeCommit(run: () => Promise<void>): void;
}

/**
 * [#44245] The unit of work a write to `object` made with `transaction` rides —
 * the handle a hook context names, or none for the ambient unit — while that
 * unit can still take work for just before its commit. One unit always answers the same
 * object, so a caller may key what it holds for the unit on it (weakly: a unit
 * that rolls back never says so here). For rows about a write that must commit
 * with it and may be written together, as the audit writer's.
 *
 * `undefined` means "write now, where you are":
 *
 *  - no unit is open, or it has begun to commit or is over;
 *  - `object` is on another datasource than the unit's. Only a system ledger may
 *    be written there from inside a unit, and it runs outside the unit, on its
 *    own connection (ADR-0119 D1-R3);
 *  - the write is in a savepoint (`runInSavepoint`). A rollback to it undoes
 *    this part of the unit alone, so what is written about the part must be
 *    written in the part, to be undone with it;
 *  - `transaction` is a handle this engine never opened: it is never told when
 *    that unit commits.
 */
export function openUnitOfWrite(engine: unknown, object: string, transaction?: unknown): OpenUnit | undefined {
  // Private members, reached as `openTransactionKind` reaches them.
  const e = engine as {
    txStore?: Pick<AsyncLocalStorage<QueuedUnitEntry | undefined>, 'getStore'>;
    openedUnits?: Pick<WeakMap<object, QueuedUnitEntry>, 'get'>;
    getDriverForObject?: (object: string) => unknown;
  } | undefined;
  const ambient = e?.txStore?.getStore();
  if (ambient?.savepoint) return undefined;
  let queue = ambient?.transaction != null ? ambient.commitQueue : undefined;
  let owner = ambient?.scope?.driver;
  if (transaction != null && transaction !== ambient?.transaction && !isDetachedUnitHandle(transaction)) {
    const named = typeof transaction === 'object' || typeof transaction === 'function' ? e?.openedUnits?.get(transaction) : undefined;
    // A closed unit's handle counts as none (`isClosedUnitHandle`): its write rides the ambient unit.
    if (named ? named.transaction !== undefined : !isClosedTrioHandle(transaction)) {
      if (named?.savepoint) return undefined;
      queue = named ? named.commitQueue : trioCommitQueueOf(transaction);
      owner = (named ? named.scope : trioTransactionScopeOf(transaction))?.driver;
    }
  }
  if (!queue?.beforeCommit || e?.getDriverForObject?.(object) !== owner) return undefined;
  const unit = queue;
  return (unit.open ??= {
    beforeCommit(run) {
      if (!unit.beforeCommit) throw new Error('This unit of work has begun to commit and takes no more work.');
      unit.beforeCommit.push(run);
    },
  });
}

/**
 * The key of `ScopedContext#[DETACHED_HOOK_RUN]`, which runs a body outside
 * the units open for that api, at once or once the unit it was dispatched in
 * commits ({@link runOutsideOpenUnitsOnCommit}). A symbol, and ⛔
 * not re-exported from the package entry, for the reason `SEED_USER_GRANTS`
 * gives (`hook-run-as.ts`): it is no nameable member of the class's published
 * face.
 */
export const DETACHED_HOOK_RUN: unique symbol = Symbol('objectstack.objectql.detachedHookRun');

interface DetachableHookApi {
  [DETACHED_HOOK_RUN]<T>(body: () => Promise<T>, waitForCommit: boolean): Promise<T | typeof UNIT_ROLLED_BACK>;
}

/**
 * Run an `async` hook's `body` detached from the units open for `api`, the
 * hook's `ctx.api`. With `waitForCommit` ({@link waitsForUnitCommit}), once the
 * unit it was dispatched in commits, answering {@link UNIT_ROLLED_BACK} when
 * that unit rolls back instead; without it, at once. An api that cannot
 * detach (a hook context assembled by hand) runs `body` as is.
 */
export function runDetachedHook<T>(api: unknown, body: () => Promise<T>, waitForCommit: boolean): Promise<T | typeof UNIT_ROLLED_BACK> {
  const detachable = api as Partial<DetachableHookApi> | undefined;
  if (!detachable || typeof detachable[DETACHED_HOOK_RUN] !== 'function') return body();
  return detachable[DETACHED_HOOK_RUN](body, waitForCommit);
}
