// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#29986 codemod] The "Transactions" section of `ObjectQL`: the bodies of
 * `transaction`, `runOpenedUnit`, `isClosedUnitHandle`, `newTransactionScope`,
 * `datasourceNameOf` moved out of `engine.ts` whole (split
 * by #30012).
 *
 * A MOVE, not a redesign. {@link TransactionsSectionFacet} is a stateless facet of `ObjectQL`
 * (ruling 6624345766): each static method of it is the body of the `ObjectQL`
 * method of the same name exactly as it stood: not re-indented, not
 * formatted, not edited. The method stays on the class as a one-call stub with
 * its signature, so the published surface, an instance spy and a subclass
 * override are what they were. A public or protected method keeps its
 * docblock on the class, the contract; a private method's docblock moved here
 * with its body. The state stays on `ObjectQL`.
 *
 * The bodies reach the class through {@link TransactionsSectionHost}: exactly
 * the `ObjectQL` members they read, private ones included. Every stub hands its
 * body, by a `.call`, the same host: `transactionsSectionHost` in
 * `engine-facet-hosts.ts`, built once per engine by the class's static block.
 * Methods go as closures that call them on the engine at call time, so a
 * subclass override or an instance spy is still the one reached; fields and
 * accessors go as GETTERS, read when the body reads them, as they were on the
 * class, and a field a body assigns goes with a SETTER that assigns it on the
 * engine.
 *
 * The module imports `engine.ts` for types only, so the two modules form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import { driverSupportsTransactions } from '@objectstack/spec/data';
import { redactPropagatedDriverFault } from '@objectstack/types';
import { isForOneSave, receiptOfSave, type EngineTransactionInfo, type EngineTransactionOptions, type IDataDriver } from '@objectstack/core';
import { rollbackFailedRefusal, rolledBackRefusal } from './summary-errors.js';
import { TransactionUnsupportedError } from './transaction-errors.js';
import { beginUnit } from './begin-unit.js';
import { warmContextTimezone } from './context-timezone.js';
import { markOpened, markRolledBack } from './unit-rollback.js';
import { beginShortUnit, endedEarly, opensShortUnit } from './short-unit.js';
import { drainAwaitedRuns, drainBeforeCommit, isDetachedUnitHandle, isStoodInFor, newUnitCommitQueue, settleUnitCommitQueue, type UnitCommitQueue } from './unit-detach.js';
import { isClosedTrioHandle, trioTransactionScopeOf } from './engine-execute-transactions.js';
import type { TransactionScope } from './engine-top-level.js';
import type { ObjectQL } from './engine.js';
import { unitDatasourceOf } from './unit-datasource.js';

/**
 * The `ObjectQL` members the bodies of {@link TransactionsSectionFacet} read — every one of
 * them, and no other. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too. `readonly` members are the getters; the others are fields a body
 * assigns.
 */
export interface TransactionsSectionHost {
  datasourceNameOf: ObjectQL['datasourceNameOf'];
  readonly drivers: ObjectQL['drivers'];
  /** The engine itself: a moved body reads `this.facade` where the method read a bare `this` (#30020). */
  readonly facade: ObjectQL;
  newTransactionScope: ObjectQL['newTransactionScope'];
  readonly openedUnits: ObjectQL['openedUnits'];
  runOpenedUnit: ObjectQL['runOpenedUnit'];
  readonly txStore: ObjectQL['txStore'];
  warnTransactionUnsupported: ObjectQL['warnTransactionUnsupported'];
}

/** The bodies of the "Transactions" section of `ObjectQL`: a stateless facet, called by the class's stubs. */
export class TransactionsSectionFacet {
  /**
   * The body of `ObjectQL#transaction`; the method's docblock there is its contract.
   * [#44542] Called for one save (`saveUnitOf`, `@objectstack/core`), a driver that has
   * only short transactions opens one.
   */
  static async transaction<T>(this: Pick<TransactionsSectionHost, 'facade' | 'runOpenedUnit' | 'txStore' | 'warnTransactionUnsupported'>, callback: (trxCtx: any, info: EngineTransactionInfo) => Promise<T>, baseContext?: any, opts?: EngineTransactionOptions): Promise<T> {
    // ADR-0067 D2 — JOIN an already-open ambient transaction instead of
    // opening a nested driver transaction. A nested begin would acquire a
    // second connection (a deadlock on single-connection pools like the
    // SQLite knex pool) and would NOT be covered by the outer rollback —
    // exactly the half-landing this join prevents: an outer batch
    // transaction (e.g. `publishPackageDrafts`) must own the one-and-only
    // commit/rollback for every write made through nested helpers (the
    // sys-metadata repository's `withTxn`, hook-driven writes, …).
    const ambient = this.txStore.getStore();
    if (ambient?.transaction) {
      // JOINED, not owned: some outer caller decides commit vs rollback (#5696).
      return callback(
        { ...(baseContext ?? {}), transaction: ambient.transaction },
        { owned: false },
      );
    }
    // [#47276] The datasource the deployment keeps its records in, one answer
    // for every opener: `unitDatasourceOf`.
    const { driver, datasource: opensOn } = unitDatasourceOf(this.facade, opts?.require === true || isForOneSave(opts), receiptOfSave(opts) !== undefined);
    const drv = driver as any;
    // [#18063] The gate is the DECLARATION, not bare method presence. A
    // subclass inherits `beginTransaction` from a base whose transport has
    // transactions while its own has none — it cannot opt out of a door it did
    // not open, so presence alone routed it down the transactional path and the
    // handle it produced covered nothing. `driverSupportsTransactions` is the
    // one definition (`@objectstack/spec`), shared with the ScopedContext trio
    // below so the engine's transaction entrances cannot drift apart.
    const shortUnit = isForOneSave(opts) && opensShortUnit(drv);
    if (!shortUnit && !driverSupportsTransactions(drv)) {
      const datasource = opensOn ?? drv?.name;
      if (opts?.require === true) {
        // Fail CLOSED (#5696 point 1): the caller declared it cannot tolerate
        // running without a rollback, so refuse BEFORE the callback writes
        // anything rather than degrade behind a warning it may never read.
        // Generalizes `batchData`'s atomic gate (ADR-0119 D4).
        throw new TransactionUnsupportedError(datasource ?? '<no default datasource>');
      }
      // Declared degrade (ADR-0119 D1) — behaviour unchanged, but no longer
      // mute: the caller asked for atomicity and is not getting it (#4619).
      this.warnTransactionUnsupported(datasource, drv?.supports?.transactionsUnsupported === true);
      // `owned: false` — honest: there is no transaction here to own, and no
      // rollback the callback may promise on the strength of it.
      return callback(baseContext, { owned: false });
    }
    // [#46215] Read before the lock is held, not under it.
    if (shortUnit) await warmContextTimezone(this.facade, baseContext);
    const trx = shortUnit ? await beginShortUnit(drv, receiptOfSave(opts)) : await beginUnit(drv);
    const trxCtx = { ...(baseContext ?? {}), transaction: trx };
    // [#33760] The `async` after-hooks dispatched in this unit wait here for its outcome.
    const commitQueue = newUnitCommitQueue();
    let result: T;
    try {
      // Run the callback inside the ambient transaction store so internal
      // queries during writes reuse this transaction's connection (ADR-0034),
      // CLOSED once the callback settles, before the commit (#22782, #22855).
      result = await this.runOpenedUnit(trx, driver!, () => callback(trxCtx, { owned: true }), commitQueue);
      if (drv.commit) await drv.commit(trx);
      else if (drv.commitTransaction) await drv.commitTransaction(trx);
    } catch (err) {
      markRolledBack(trx); // [#48296] A commit that failed comes here too.
      let rollbackFailed = false;
      try {
        if (drv.rollback) await drv.rollback(trx);
        else if (drv.rollbackTransaction) await drv.rollbackTransaction(trx);
      } catch {
        // swallow rollback failures so the original error surfaces
        rollbackFailed = true;
      }
      // [#42430] Reported once the driver's rollback has returned or thrown,
      // so work told of the end finds the unit over at the store.
      settleUnitCommitQueue(commitQueue, false);
      // [#21274] A boundary outside the middleware seam: a commit failure, or
      // a callback that reached the driver through the transaction handle.
      // An error that already crossed an engine boundary inside the callback
      // comes back as the same reference. A stale-roll-up refusal ("stored")
      // is no longer true once this rollback has run: `rolledBackRefusal`.
      // [#29421] Nor is "rolled back" once the rollback threw:
      // `rollbackFailedRefusal`.
      const cause = endedEarly(trx) ?? err;
      throw redactPropagatedDriverFault(rollbackFailed ? rollbackFailedRefusal(cause) : rolledBackRefusal(cause));
    }
    // Outside the `try`: the unit has committed, and nothing a waiting run
    // does may reach the rollback path. Each run is released, never awaited,
    // but for the ones the unit's owner owes a wait (#42804): those run now,
    // one by one, with the unit's connection released.
    settleUnitCommitQueue(commitQueue, true);
    await drainAwaitedRuns(commitQueue);
    return result;
  }

  /**
   * [#22782, #22855] Run `body`, the callback of a unit just opened on `owner`
   * with handle `trx`. This is the ONE place both transaction surfaces
   * ({@link transaction} and `ScopedContext.transaction`) publish a unit and
   * close it again.
   *
   * Published: the entry goes into {@link txStore} (ADR-0034) for the body's
   * lifetime, carrying its owner (#4619). Internal queries during writes reuse
   * this connection, and a nested `transaction()` on either surface joins it.
   *
   * Closed once `body` settles, BEFORE the caller commits or rolls back. Work
   * the body started and did not await (an `async: true` hook) holds the
   * handle two ways: ambiently, through this entry, and explicitly, threaded
   * into the callback's context and from there into the hook's `ctx.api`. That
   * work used to run on the finished handle and lose its write ("Transaction
   * query already complete"). Emptying the entry ends the ambient way;
   * {@link openedUnits} ends the explicit one, because
   * {@link buildDriverOptions} treats a closed unit's handle as absent. The
   * work then runs unenrolled, on its own connection, as outside any unit:
   * `opensAfterAbortUnit` reads the handle the same way, so such a write opens
   * the door's own unit when its hooks call for one.
   *
   * A primitive handle cannot key {@link openedUnits}, so it keeps only the
   * ambient half.
   *
   * [#33760] `commitQueue`, when the caller passes one, rides the entry and
   * OUTLIVES the close: an `async: true` hook dispatched in the unit waits on
   * it (`runOutsideOpenUnitsOnCommit`, `unit-detach.ts`) until the caller —
   * the one that commits or rolls back — settles it. The close above does
   * not touch it, so work dispatched between the callback's settling and the
   * commit still waits for the commit.
   *
   * [#44245] What was left for just before the commit (`openUnitOfWrite`) runs
   * here once `body` has answered, with the unit still published, so its writes
   * ride the unit like the body's. Its throw is the body's; a body that threw
   * leaves it unrun.
   *
   * [#48296] Only a unit that COMMITS leaves such work to go on by itself. Of one
   * that rolls back, a write still under way is refused (`unit-rollback.ts`).
   */
  static runOpenedUnit<T>(this: Pick<TransactionsSectionHost, 'newTransactionScope' | 'openedUnits' | 'txStore'>, trx: unknown, owner: IDataDriver, body: () => Promise<T>, commitQueue?: UnitCommitQueue): Promise<T> {
    const entry: { transaction: unknown; scope?: TransactionScope; commitQueue?: UnitCommitQueue } =
      { transaction: trx, scope: this.newTransactionScope(owner), ...(commitQueue ? { commitQueue } : {}) };
    if (trx !== null && (typeof trx === 'object' || typeof trx === 'function')) this.openedUnits.set(trx, entry);
    markOpened(trx);
    const whole = async (): Promise<T> => { const result = await body(); await drainBeforeCommit(commitQueue); return result; };
    // [#48296] A body that threw is rolled back. That is known here, where the entry is
    // emptied: a write still under way must not find the unit closed and not know why.
    return this.txStore.run(entry, whole)
      .catch((error: unknown) => { markRolledBack(trx); throw error; })
      .finally(() => { entry.transaction = undefined; entry.scope = undefined; });
  }

  /**
   * [#22855] Is `handle` a unit {@link runOpenedUnit} published whose callback
   * has since settled? [#33651] Or one the current run was detached from — an
   * `async: true` hook's run, which starts outside every unit open at its
   * dispatch (`unit-detach.ts`), primitive handles included. [#35149] Or one
   * `ScopedContext`'s discrete trio opened and has since committed or rolled
   * back (`isClosedTrioHandle`), so the two kinds of handle close alike.
   * [ADR-0172 D2] Or the one a write named, inside the savepoint that write
   * runs in (`isStoodInFor`): its transaction is open, and the ambient
   * savepoint is to be used in its place.
   */
  static isClosedUnitHandle(this: Pick<TransactionsSectionHost, 'openedUnits' | 'txStore'>, handle: unknown): boolean {
    if (isDetachedUnitHandle(handle) || isStoodInFor(this.txStore, handle)) return true;
    if (handle === null || (typeof handle !== 'object' && typeof handle !== 'function')) return false;
    const entry = this.openedUnits.get(handle);
    return entry !== undefined ? entry.transaction === undefined : isClosedTrioHandle(handle);
  }

  /**
   * [#47276] The driver whose unit `handle` is, while that unit is open. A handle
   * no unit of this engine carries has no owner here.
   */
  static openUnitOwner(this: Pick<TransactionsSectionHost, 'openedUnits' | 'txStore'>, handle: unknown): IDataDriver | undefined {
    if (handle === undefined || handle === null || isDetachedUnitHandle(handle)) return undefined;
    const ambient = this.txStore.getStore();
    if (ambient?.transaction === handle) return ambient.scope?.driver;
    const opened = typeof handle === 'object' || typeof handle === 'function' ? this.openedUnits.get(handle) : undefined;
    return (opened as { scope?: TransactionScope } | undefined)?.scope?.driver ?? trioTransactionScopeOf(handle)?.driver;
  }

  /**
   * Build the observability record for a transaction this engine just opened
   * (#4619). See {@link TransactionScope} — records only, routes nothing.
   */
  static newTransactionScope(this: Pick<TransactionsSectionHost, 'datasourceNameOf'>, owner: IDataDriver): TransactionScope {
    return {
      driver: owner,
      datasource: this.datasourceNameOf(owner),
      reportedOutOfScope: new Set<string>(),
    };
  }

  /**
   * Which datasource name is `driver` registered under?
   *
   * `registerDriver` keys {@link drivers} by `driver.name`, so the two normally
   * agree — but the map is the routing authority (`getDriver` resolves through
   * it), so the map is what is searched, and `driver.name` is only the fallback
   * for a driver that was never registered. Runs at most once per transaction
   * (and once per out-of-scope report), never on the hot path.
   */
  static datasourceNameOf(this: Pick<TransactionsSectionHost, 'drivers'>, driver: IDataDriver): string {
    for (const [name, registered] of this.drivers) {
      if (registered === driver) return name;
    }
    return driver?.name ?? 'unknown';
  }
}
