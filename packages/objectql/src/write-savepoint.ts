// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D2] One write and all its hooks in ONE savepoint of the transaction
 * that is already open, for a hook that asks with `requireTransaction: 'savepoint'`.
 *
 * A write that joins the caller's transaction is undone only when that
 * transaction is. A caller may catch the error of the write and commit all the
 * same, and what the write had stored before it failed is then stored for good.
 * For a hook that must not leave its work half done, the write and its hooks are
 * undone together: a throw rolls back to the savepoint, and the caller goes on in
 * its transaction as if the write had not been made.
 *
 * What differs from `runInSavepoint` (`open-transaction.ts`):
 *
 *  - **The handle** is the one the write really uses. A handle its context names
 *    comes before the ambient unit, as in `buildDriverOptions`, also one this
 *    engine did not open. A savepoint already open on that handle is nested
 *    under: the driver starts a second one of the same handle only when the first
 *    has ended.
 *  - **The context keeps the handle it named.** Inside, the engine reads it as
 *    absent (`isStoodInFor`), so every step of the write, and every write of its
 *    hooks, finds the savepoint as the ambient unit.
 *  - **Work left for the commit has a queue of its own** (`UnitCommitQueue`): an
 *    `async` after-hook, a record-change flow, a signal to a dispatcher. Released,
 *    it joins the queue of the transaction in the order it was left. Rolled back,
 *    it is dropped, so nothing is sent for a write that did not happen.
 *  - **A batch goes on as one.** Inside `deferSummaryRecompute` the roll-ups of the
 *    write are recomputed with the batch's. Rolled back, it takes no total of
 *    another write with it (`summary-batch-owed.ts`).
 *
 * Rows about the write are written at once, in the savepoint, as in any other
 * (`openUnitOfWrite` answers nothing in one).
 *
 * Where the handle has no nested form the write is refused before anything is
 * written ({@link WriteSavepoint.refuseWhereNoneCanBeOpened}).
 */

import { trioTransactionScopeOf } from './engine-execute-transactions.js';
import type { SummaryBatchScope } from './engine-summaries-and-expansion.js';
import type { ObjectQL } from './engine.js';
import { rolledBackRefusal } from './summary-errors.js';
import { markRolledBack } from './unit-rollback.js';
import { TransactionUnsupportedError } from './transaction-errors.js';
import {
  drainAwaitedRuns, moveToOuterQueue, newUnitCommitQueue, settleUnitCommitQueue, trioCommitQueueOf,
  type SavepointHandles, type UnitCommitQueue,
} from './unit-detach.js';

/** A unit entry, as the engine's ambient store and its `openedUnits` map hold it. */
interface UnitEntry extends SavepointHandles {
  transaction?: unknown;
  scope?: unknown;
  commitQueue?: UnitCommitQueue;
  savepoint?: boolean;
  separate?: boolean;
}

/** The engine's private members this module reads, as `open-transaction.ts` reaches them. */
interface SavepointEngine {
  txStore: { getStore(): UnitEntry | undefined; run<R>(entry: UnitEntry, body: () => R): R };
  openedUnits: { get(handle: object): UnitEntry | undefined; set(handle: object, entry: UnitEntry): unknown };
  isClosedUnitHandle(handle: unknown): boolean;
  summaryBatchStore: { getStore(): SummaryBatchScope | undefined };
  getDriver: ObjectQL['getDriver'];
  newTransactionScope: ObjectQL['newTransactionScope'];
}

type Nest = <R>(body: (nested: object) => Promise<R>) => Promise<R>;

const nestOf = (handle: unknown): Nest | undefined => {
  const nest = (handle as { transaction?: unknown } | null | undefined)?.transaction;
  return typeof nest === 'function' ? (body) => (handle as { transaction: Nest }).transaction(body) : undefined;
};

const asKey = (handle: unknown): object | undefined =>
  (handle !== null && (typeof handle === 'object' || typeof handle === 'function') ? handle : undefined);

/** The savepoint one write, or one list of updates, asks for. Made at the door of the write, opened around its engine body. */
export class WriteSavepoint {
  readonly #engine: SavepointEngine;
  readonly #object: string;
  readonly #named: unknown;

  /** `named` is the handle the context of the write carries, if any. */
  constructor(engine: ObjectQL, object: string, named: unknown) {
    this.#engine = engine as unknown as SavepointEngine;
    this.#object = object;
    this.#named = named;
  }

  /**
   * The open handle to nest under, or `undefined` with no transaction open. Asked
   * again when the write runs: a middleware may have opened one since the door.
   */
  get #open(): unknown {
    const ambient = this.#engine.txStore.getStore();
    const named = this.#named !== undefined && !this.#engine.isClosedUnitHandle(this.#named) ? this.#named : undefined;
    if (named === undefined || ambient?.within?.includes(named)) return ambient?.transaction;
    return named;
  }

  /** Throw where a transaction is open and its handle takes no savepoint. */
  refuseWhereNoneCanBeOpened(): void {
    const open = this.#open;
    if (open === undefined || nestOf(open)) return;
    const datasource = this.#engine.getDriver(this.#object).name;
    throw new TransactionUnsupportedError(
      datasource,
      `The write to '${this.#object}' was refused before anything was written: a hook on it asks for a savepoint `
        + "(`requireTransaction: 'savepoint'`), and the open transaction on the datasource "
        + `'${datasource}' cannot open one. Make the write outside that transaction, or store the object on a `
        + 'datasource whose driver has nested transactions.',
    );
  }

  /** How to run the write in its savepoint, or `undefined` with no transaction open: then the write opens its own. */
  around(): (<T>(write: () => Promise<T>) => Promise<T>) | undefined {
    const open = this.#open;
    if (open === undefined) return undefined;
    this.refuseWhereNoneCanBeOpened();
    return (write) => this.#run(open, write);
  }

  async #run<T>(open: unknown, write: () => Promise<T>): Promise<T> {
    const { txStore, openedUnits } = this.#engine;
    const batch = this.#engine.summaryBatchStore.getStore();
    let rollUps: ReturnType<SummaryBatchScope['inSavepoint']> | undefined;
    const outer = this.#entryOf(open);
    // Handed on to every savepoint and write inside (`inSeparateTransaction`).
    const separate = outer.separate === true || txStore.getStore()?.transaction !== open;
    const within = [open, ...outer.within ?? []];
    // No work is left for just before the commit in here: `openUnitOfWrite` answers nothing in a savepoint.
    const queue: UnitCommitQueue = { ...newUnitCommitQueue(), beforeCommit: undefined };
    let result: T;
    try {
      result = await nestOf(open)!((nested) => {
        const entry: UnitEntry = { ...outer, transaction: nested, savepoint: true, commitQueue: queue, within, standsFor: within, separate };
        openedUnits.set(nested, entry);
        if (batch && !batch.closed) rollUps = batch.inSavepoint(open, nested);
        // Emptied when the write settles, as every unit's entry is.
        return txStore.run(entry, write).catch((error: unknown) => { markRolledBack(nested); throw error; }).finally(() => {
          entry.transaction = entry.scope = entry.within = entry.standsFor = undefined;
        });
      });
    } catch (error) {
      rollUps?.undone();
      settleUnitCommitQueue(queue, false);
      throw rolledBackRefusal(error);
    }
    await rollUps?.released();
    if (!moveToOuterQueue(queue, outer.commitQueue)) {
      // Nobody tells this engine when that transaction ends, so what was left runs now, as it does there without a savepoint.
      settleUnitCommitQueue(queue, true, false);
      await drainAwaitedRuns(queue);
    }
    return result;
  }

  /** What the engine knows of the unit of `open`. Of a transaction it did not open, the driver the write goes to. */
  #entryOf(open: unknown): UnitEntry {
    const ambient = this.#engine.txStore.getStore();
    if (ambient && ambient.transaction === open) return ambient;
    const key = asKey(open);
    const opened = key && this.#engine.openedUnits.get(key);
    if (opened) return opened;
    return {
      scope: trioTransactionScopeOf(open) ?? this.#engine.newTransactionScope(this.#engine.getDriver(this.#object)),
      commitQueue: trioCommitQueueOf(open),
    };
  }
}
