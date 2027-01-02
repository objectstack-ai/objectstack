// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SavepointHandles, UnitCommitQueue } from './unit-detach.js';
import { markRolledBack } from './unit-rollback.js';

/**
 * Where a write stands with respect to a transaction, for code that acts
 * BESIDE that write through the engine (the runtime's script-body doors) and
 * must know whether what it writes will commit or roll back with it.
 *
 *  - `'none'`: no transaction is open; a write through the engine stands alone.
 *  - `'joined'`: the engine's ambient transaction is open (ADR-0034), and a
 *    write through the engine joins it: it commits or rolls back with the
 *    write that is running.
 *  - `'separate'`: the running write carries a transaction handle the ambient
 *    store does not hold (a sandboxed body's `ctx.api.transaction`, threaded
 *    explicitly, ADR-0067). A write through the engine would take another
 *    connection, outside it.
 *
 * A handle of a unit the engine opened that has since closed counts as no
 * transaction. Read through the engine's own ambient store and unit ledger, so
 * the answer is the one the engine's write path acts on; those members are
 * private, and a real engine pins what is read off them
 * (`body-doors-transaction.integration.test.ts`, `@objectstack/runtime`).
 */
export type OpenTransactionKind = 'none' | 'joined' | 'separate';

interface TransactionReadableEngine {
  txStore?: { getStore(): { transaction?: unknown } | undefined };
  isClosedUnitHandle?: (handle: unknown) => boolean;
}

/**
 * Answer {@link OpenTransactionKind} for a write running on `engine` whose
 * execution context carries `threaded` as its transaction handle (or none).
 * An engine that exposes neither the ambient store nor the unit ledger (a
 * double) is read from `threaded` alone.
 */
export function openTransactionKind(engine: unknown, threaded?: unknown): OpenTransactionKind {
  const e = engine as TransactionReadableEngine | undefined;
  const closed = (handle: unknown): boolean => {
    try {
      return typeof e?.isClosedUnitHandle === 'function' && e.isClosedUnitHandle(handle) === true;
    } catch {
      return false;
    }
  };
  let ambient: unknown;
  try {
    ambient = e?.txStore?.getStore()?.transaction;
  } catch {
    ambient = undefined;
  }
  const ambientOpen = ambient != null && !closed(ambient);
  const threadedOpen = threaded != null && !closed(threaded);
  if (threadedOpen && (!ambientOpen || threaded !== ambient)) return 'separate';
  return ambientOpen || threadedOpen ? 'joined' : 'none';
}

/** A unit entry as the engine's ambient store and its unit ledger hold it. */
interface UnitEntry extends SavepointHandles {
  transaction?: unknown;
  scope?: unknown;
  commitQueue?: UnitCommitQueue;
  savepoint?: boolean;
  separate?: boolean;
}

/**
 * [ADR-0172 D2] Is the ambient unit the savepoint of a write that named a handle the
 * ambient store does not hold, or inside one? {@link openTransactionKind} answers
 * `'joined'` there, because the savepoint stands in for that handle. But nothing may
 * tell the engine when the transaction around it ends. So on an object where a hook
 * asks with `'savepoint'` every update there asks (`opensAfterAbortUnit`), whatever it
 * carries, and the hook settles its work in the write.
 */
export function inSeparateTransaction(engine: unknown): boolean {
  const unit = (engine as TransactionJoinableEngine | undefined)?.txStore?.getStore();
  return unit?.transaction !== undefined && unit.separate === true;
}

/**
 * [ADR-0172 D2] What work left now for the commit of the ambient unit shares its fate
 * with (`runAwaitedAfterOpenUnitsCommit`): the same object for every write whose work is
 * released or dropped together, so a caller may leave one piece of work for all of them
 * and key it here (weakly). The savepoints of `runInSavepoint` and of hook bodies answer
 * their transaction's, although each has a handle of its own; the savepoint of a write
 * that asks with `'savepoint'` keeps its work apart and answers its own.
 *
 * `undefined` when no unit is open, it has settled, or nobody tells the engine how it ends.
 */
export function openCommitGroup(engine: unknown): object | undefined {
  const queue = (engine as TransactionJoinableEngine | undefined)?.txStore?.getStore()?.commitQueue;
  return queue?.pending ? queue : undefined;
}

interface TransactionJoinableEngine {
  txStore?: { getStore(): UnitEntry | undefined; run?<R>(entry: UnitEntry, body: () => R): R };
  openedUnits?: { set(handle: object, entry: UnitEntry): unknown };
}

/**
 * What the driver puts on a handle that can have a savepoint opened by its first
 * statement: `SAVEPOINT_ON_FIRST_STATEMENT` in `@objectstack/driver-sql`, by its
 * registered name, because the engine imports no driver. A seam between the two
 * packages, not a published member of either.
 */
const SAVEPOINT_ON_FIRST_STATEMENT: unique symbol = Symbol.for('objectstack.driver.savepointOnFirstStatement');

interface LateSavepoint {
  readonly handle: object;
  run<R>(body: () => R): R;
  end(failed: { readonly error: unknown } | undefined): Promise<unknown> | undefined;
}

/** The open unit whose handle can nest and which the engine can publish a nested one for, or `undefined`. */
function savepointUnit(engine: unknown): UnitEntry | undefined {
  if (openTransactionKind(engine) !== 'joined') return undefined;
  const store = (engine as TransactionJoinableEngine | undefined)?.txStore;
  if (typeof store?.run !== 'function') return undefined;
  const unit = store.getStore();
  const handle = unit?.transaction as { transaction?: unknown } | undefined;
  return typeof handle?.transaction === 'function' ? unit : undefined;
}

/**
 * Would {@link runInSavepoint} run a write in a savepoint now? `false` with no
 * ambient transaction open and for a handle with no nested form, where it runs
 * the write as it is and says nothing about it.
 *
 * For a caller that must know which of the two it gets: what it may write after
 * a refused statement depends on it.
 */
export function canRunInSavepoint(engine: unknown): boolean {
  return savepointUnit(engine) !== undefined;
}

/**
 * Run `write` in a savepoint of the engine's ambient transaction, so that a
 * statement the database refuses there leaves the transaction usable: a throw
 * rolls back to the savepoint and reaches the caller, who may go on in the
 * transaction. PostgreSQL ends a transaction on a refused statement otherwise.
 *
 * The savepoint is the open handle's own nested transaction, the form
 * `SqlDriver` opens for itself, and it is published as the ambient one while
 * `write` runs. So what the write sets off and waits for, its blocking hooks
 * included, runs in it and belongs to the same driver, and a savepoint opened
 * inside nests under it. An `async` after-hook does not run in it: it waits for
 * the commit of the transaction around it.
 *
 * What a rollback to the savepoint undoes, and what it does not:
 *
 *  - Every statement `write` ran, and no other: the driver holds back what
 *    other code runs in the transaction until the savepoint ends (`SqlDriver`,
 *    `sql-driver-savepoint-turns.ts`). A `write` that itself waits for such a
 *    statement goes on after a pause. If it then fails, a write let in that way
 *    is undone with it, and the transaction is refused at its commit.
 *  - Not the work queued for the commit (`runAfterOpenUnitsCommit`, an `async`
 *    after-hook). The queue is the outer transaction's, so work queued in
 *    `write` before it threw still runs when that transaction commits.
 *    `openUnitOfWrite` answers nothing in here, so rows about a write are
 *    written at once and undone with it (#44245).
 *
 * `write` must not name a transaction handle of its own: knex starts a second
 * savepoint of one handle only when the first has ended.
 *
 * With no ambient transaction open, or a handle with no nested form (the memory
 * driver, MongoDB), `write` runs as it is: {@link canRunInSavepoint} is the
 * test.
 */
export async function runInSavepoint<T>(engine: unknown, write: () => Promise<T>): Promise<T> {
  const e = engine as TransactionJoinableEngine | undefined;
  const unit = savepointUnit(engine);
  if (!unit) return write();
  const handle = unit.transaction as { transaction: (body: (nested: object) => Promise<T>) => Promise<T> };
  return handle.transaction((nested) => {
    const entry: UnitEntry = { ...unit, transaction: nested, savepoint: true, within: [handle, ...unit.within ?? []] };
    e?.openedUnits?.set(nested, entry);
    // Emptied when the write settles, as the engine empties a unit's own entry,
    // so work it started and did not await keeps no hold on the savepoint.
    return e!.txStore!.run!(entry, write).catch((error: unknown) => { markRolledBack(nested); throw error; }).finally(() => { entry.transaction = undefined; entry.scope = undefined; entry.within = undefined; });
  });
}

/**
 * A savepoint of the ambient transaction that its first statement opens, and the
 * unit entry its body runs with. `end` must always be called: the next savepoint
 * waits for this one.
 */
class SavepointOnceWriting implements UnitEntry {
  readonly savepoint: boolean;
  scope: unknown;
  within: readonly unknown[];
  readonly #engine: TransactionJoinableEngine;
  readonly #late: LateSavepoint;
  #handle: object | undefined;
  #over = false;

  constructor(engine: TransactionJoinableEngine, unit: UnitEntry, late: LateSavepoint) {
    this.#engine = engine;
    this.#late = late;
    // What else the engine keeps on the unit (its commit queue, its marks) holds in here too.
    for (const key in unit) if (key !== 'transaction') (this as Record<string, unknown>)[key] = (unit as Record<string, unknown>)[key];
    this.savepoint = true;
    this.within = [unit.transaction, ...unit.within ?? []];
  }

  /** Made for whoever reads it first: a body that sends nothing needs none. */
  get transaction(): unknown {
    if (this.#over) return undefined;
    if (this.#handle === undefined) {
      this.#handle = this.#late.handle;
      this.#engine.openedUnits?.set(this.#handle, this);
    }
    return this.#handle;
  }

  /** Run the body, with the savepoint as the ambient unit. */
  run<R>(body: () => R): R {
    return this.#late.run(() => this.#engine.txStore!.run!(this, body));
  }

  /**
   * The body is over, with `failed.error` when it threw. Answers how the
   * savepoint ends, or `undefined` when nothing was sent and none was opened.
   */
  end(failed: { readonly error: unknown } | undefined): Promise<unknown> | undefined {
    // Emptied as `runInSavepoint` empties its own entry.
    this.#over = true;
    if (failed) markRolledBack(this.#handle); // [#48296]
    this.scope = undefined;
    this.within = [];
    return this.#late.end(failed);
  }
}

/**
 * {@link runInSavepoint} for a body that may send nothing: the savepoint is
 * opened by the first statement of the body, and not at all when it sends none
 * (`SqlDriver`, #46095). What it promises is the same, for every statement of
 * the body is in the savepoint.
 *
 * The caller runs the body and ends the savepoint itself, because a hook body
 * that sends nothing must cost next to nothing: the answer comes at once, unless
 * another savepoint has to end first. `undefined` where {@link runInSavepoint}
 * must be used: no transaction is open, or its driver has no such form.
 */
export function savepointOnceWriting(engine: unknown): SavepointOnceWriting | Promise<SavepointOnceWriting | undefined> | undefined {
  const unit = savepointUnit(engine);
  if (!unit) return undefined;
  const late = (unit.transaction as { [SAVEPOINT_ON_FIRST_STATEMENT]?: () => LateSavepoint | Promise<void> | undefined })[SAVEPOINT_ON_FIRST_STATEMENT]?.();
  if (!late) return undefined;
  if (late instanceof Promise) return late.then(() => savepointOnceWriting(engine));
  return new SavepointOnceWriting(engine as TransactionJoinableEngine, unit, late);
}
