// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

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
interface UnitEntry { transaction?: unknown; scope?: unknown; savepoint?: boolean }

interface TransactionJoinableEngine {
  txStore?: { getStore(): UnitEntry | undefined; run?<R>(entry: UnitEntry, body: () => R): R };
  openedUnits?: { set(handle: object, entry: UnitEntry): unknown };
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
 *
 * `onFirstStatement` leaves the savepoint unopened until `write` sends its first
 * statement, and unsent when it sends none (`SqlDriver`). What it promises is the
 * same: every statement `write` runs is in the savepoint. A driver that does not
 * know the option opens the savepoint at once.
 */
export async function runInSavepoint<T>(engine: unknown, write: () => Promise<T>, options?: { onFirstStatement?: boolean }): Promise<T> {
  const e = engine as TransactionJoinableEngine | undefined;
  const unit = savepointUnit(engine);
  if (!unit) return write();
  const handle = unit.transaction as { transaction: (body: (nested: object) => Promise<T>, options?: object) => Promise<T> };
  return handle.transaction((nested) => {
    const entry: UnitEntry = { ...unit, transaction: nested, savepoint: true };
    e?.openedUnits?.set(nested, entry);
    // Emptied when the write settles, as the engine empties a unit's own entry,
    // so work it started and did not await keeps no hold on the savepoint.
    return e!.txStore!.run!(entry, write).finally(() => { entry.transaction = undefined; entry.scope = undefined; });
  }, options);
}
