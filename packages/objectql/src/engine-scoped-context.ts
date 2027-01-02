// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#30052 codemod] The "Scoped execution context: repositories, elevation,
 * transactions" section: the bodies of `ScopedContext`'s methods `object`,
 * `sudo`, `withRunAs`, `[SEED_USER_GRANTS]`, `transaction`,
 * `releaseJoinedHandle`, `txDriver`, `beginTransaction`, `commitTransaction`,
 * `rollbackTransaction`, `serveFormulaField` moved out of `engine.ts` whole (split
 * by #30264 and #31665, the codemod's second pass).
 * The bodies of `derive` and `[APP_AUTHORED_HOOK_API]` moved by hand
 * (#30975): each writes the private `appAuthored` of the instance it builds,
 * which the codemod refuses to move (`foreign-private`), so each writes it
 * through that instance's own host setter.
 * The body of `[DETACHED_HOOK_RUN]` (#33651) was written here, in the same
 * stub-and-facet shape, and so was the body of `[PLATFORM_SYSTEM_API]`.
 *
 * A MOVE, not a redesign. {@link ScopedContextFacet} is a stateless facet of
 * `ScopedContext`: each static method of it is the body of the `ScopedContext`
 * method of the same name exactly as it stood: not re-indented, not formatted,
 * not edited. The method stays on the class as a one-call stub with its
 * signature, so the published surface, an instance spy and a subclass override
 * are what they were. A public method keeps its docblock on the class, the
 * contract; a private method's docblock moved here with its body. The state
 * stays on `ScopedContext`.
 *
 * The bodies reach the instance through {@link ScopedContextHost}: exactly the
 * `ScopedContext` members they read, private ones included. Every stub hands
 * its body, by a `.call`, the same host: `scopedContextHost` in
 * `engine-scoped-hosts.ts`, built once per instance by the class's static
 * block. Methods go as closures that call them on the instance at call time;
 * fields and accessors go as GETTERS, read when the body reads them, and a
 * field a body assigns goes with a SETTER that assigns it on the instance.
 *
 * Values declared in `engine.ts` are imported from it (lever (a) of
 * ruling 6591753301); every use is inside a function body, so the import
 * cycle is never read at evaluation time. `index.ts` re-exports nothing from
 * this module.
 */

import { driverSupportsTransactions } from '@objectstack/spec/data';
import type { IScopedContext } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { appAuthoredSystemContext, appAutomationElevationOf, appAutomationOwnerOf, resolveUserAuthzGrants, withAppAutomationOwner, withoutAppAutomationElevation, withTriggeringRecord } from '@objectstack/core';
import type { AppAutomationOwner, EngineTransactionInfo, EngineTransactionOptions, TriggeringRecord } from '@objectstack/core';
import { rolledBackRefusal } from './summary-errors.js';
import { TransactionUnsupportedError } from './transaction-errors.js';
import { beginUnit } from './begin-unit.js';
import { warmContextTimezone } from './context-timezone.js';
import { markRolledBack } from './unit-rollback.js';
import { beginShortUnit, endedEarly, opensShortUnit } from './short-unit.js';
import { closeTrioTransactionScope, recordTrioTransactionScope, trioTransactionScopeOf } from './engine-execute-transactions.js';
import { redactPropagatedDriverFault } from '@objectstack/types';
import { UnscopedHookApi } from './hook-run-as.js';
import { drainAwaitedRuns, drainBeforeCommit, newUnitCommitQueue, openTrioCommitQueue, runOutsideOpenUnits, runOutsideOpenUnitsOnCommit, settleTrioCommitQueue, settleUnitCommitQueue, trioCommitQueueOf, type UNIT_ROLLED_BACK, type UnitCommitQueue } from './unit-detach.js';
import { refuseAppAuthoredPermanentDelete } from './recycle-bin/app-authored-delete.js';
import type { HookRunAs, HookRunAsRef } from './hook-run-as.js';
import { scopedContextHost } from './engine-scoped-hosts.js';
import { withoutApprovalRestoreMark } from './engine-execution-plumbing.js';
import { ObjectRepository, ScopedContext } from './engine.js';
import type { ObjectQL } from './engine.js';
import { unitDatasourceOf } from './unit-datasource.js';
import { isDispatchedActionApi, markDispatchedActionApi } from './engine-object-repository.js';

/**
 * The `ScopedContext` members the bodies of {@link ScopedContextFacet} read —
 * every one of them, and no other. Each is typed AS the class member (an
 * indexed access on the class), so a change to a member's signature on the
 * class is a change here too. `readonly` members are the getters; the others
 * are fields a body assigns.
 */
export interface ScopedContextHost {
  appAuthored: ScopedContext['appAuthored'];
  derive: ScopedContext['derive'];
  readonly engine: ScopedContext['engine'];
  readonly executionContext: ScopedContext['executionContext'];
  /** The instance itself: a moved body reads `this.facade` where the method read a bare `this` (#30020). */
  readonly facade: ScopedContext;
  readonly joinedHandles: ScopedContext['joinedHandles'];
  releaseJoinedHandle: ScopedContext['releaseJoinedHandle'];
  txDriver: ScopedContext['txDriver'];
}

/** The bodies of `ScopedContext`'s methods: a stateless facet, called by the class's stubs. */
export class ScopedContextFacet {
  /**
   * A child over `executionContext` that keeps this api's provenance: the
   * app-authored flag, and the dispatched action's origin flag
   * (`engine-object-repository.ts`, `markDispatchedActionApi`).
   *
   * The child's private `appAuthored` is written through the child's own host
   * (`scopedContextHost.of(child)`), the port its class's static block fills:
   * a module function cannot write another instance's private field directly.
   */
  static derive(this: Pick<ScopedContextHost, 'appAuthored' | 'engine' | 'facade'>, executionContext: ExecutionContext): ScopedContext {
    const child = new ScopedContext(executionContext, this.engine);
    scopedContextHost.of(child).appAuthored = this.appAuthored;
    return isDispatchedActionApi(this.facade) ? markDispatchedActionApi(child) : child;
  }

  /**
   * The body of `ScopedContext#[APP_AUTHORED_HOOK_API]`; the method's docblock
   * there is its contract. The new api's private `appAuthored` is written
   * through its own host, as in {@link ScopedContextFacet.derive}.
   *
   * An inherited system context with no `flowRunId` and no mark gets the
   * `'hook'` mark: the hook runs with that elevation, so its writes to the four
   * identity-assignment objects are refused as a `runAs: 'system'` hook's are.
   * A run's context (`flowRunId`) is already judged as the run's; a marked one
   * keeps its mark; a user's context is not elevated and needs none.
   *
   * The owner is replaced on every one of them: the triggering write's is the
   * writer's, and what this hook writes is `owner`'s. So is the record it runs
   * for (`triggering-record.ts`, `@objectstack/core`), where `firedBy` names one.
   */
  static appAuthoredHookApi(this: Pick<ScopedContextHost, 'engine' | 'executionContext'>, owner?: AppAutomationOwner, firedBy?: TriggeringRecord): ScopedContext {
    const ctx = withTriggeringRecord(withAppAutomationOwner(this.executionContext, owner), firedBy);
    const inheritsElevation = ctx.isSystem && !ctx.flowRunId && !appAutomationElevationOf(ctx);
    const api = new ScopedContext(inheritsElevation ? appAuthoredSystemContext('hook', ctx, owner) : ctx, this.engine);
    scopedContextHost.of(api).appAuthored = true;
    return api;
  }

  /** The body of `ScopedContext#[BODY_OWNER_API]`; its contract is `body-owner-api.ts`'s module header. */
  static bodyOwnerApi(this: Pick<ScopedContextHost, 'derive' | 'executionContext'>, owner: AppAutomationOwner | undefined): ScopedContext {
    return this.derive(withAppAutomationOwner(this.executionContext, owner));
  }

  /** The body of `ScopedContext#object`; the method's docblock there is its contract. */
  static object(this: Pick<ScopedContextHost, 'appAuthored' | 'engine' | 'executionContext'>, name: string): ObjectRepository {
    // [ADR-0019 amendment R4 ▲5, #40399] The approval's own-write mark is
    // spent on the update the approvals plugin names it on: no repository an
    // api builds writes with it (`withoutApprovalRestoreMark`).
    const repo = new ObjectRepository(name, withoutApprovalRestoreMark(this.executionContext), this.engine as any);
    // [ADR-0148 D3, ruling A recorded in 6691358077] An app-authored hook's
    // api (and every api derived from it) refuses a permanent delete: the same
    // refusal a sandboxed body's api applies, here for the hook's in-process
    // `handler`, whatever its `runAs`.
    return this.appAuthored ? refuseAppAuthoredPermanentDelete(name, repo, 'hook handler') : repo;
  }

  /** The body of `ScopedContext#sudo`; the method's docblock there is its contract. */
  static sudo(this: Pick<ScopedContextHost, 'appAuthored' | 'derive' | 'executionContext'>): ScopedContext {
    const elevated = { ...this.executionContext, isSystem: true };
    return this.derive(
      this.appAuthored && !appAutomationElevationOf(elevated)
        ? appAuthoredSystemContext('hook', elevated, appAutomationOwnerOf(elevated))
        : elevated,
    );
  }

  /**
   * The body of `ScopedContext#[PLATFORM_SYSTEM_API]`; its contract, and
   * where its guard stops, is `platform-system-api.ts`'s module header.
   * An app-authored hook's api, and the api `ObjectRepository.execute` hands
   * the action it dispatches (`isDispatchedActionApi`), are never the
   * platform's: there it is that api's own {@link ScopedContextFacet.sudo},
   * provenance kept.
   */
  static platformSystemApi(this: Pick<ScopedContextHost, 'appAuthored' | 'derive' | 'executionContext' | 'facade'>): ScopedContext {
    if (this.appAuthored || isDispatchedActionApi(this.facade)) return ScopedContextFacet.sudo.call(this);
    const { flowRunId: _run, flowRootRunId: _root, ...context } = withoutAppAutomationElevation({ ...this.executionContext, isSystem: true });
    return this.derive(context as ExecutionContext);
  }

  /** The body of `ScopedContext#withRunAs`; the method's docblock there is its contract. */
  static withRunAs(this: Pick<ScopedContextHost, 'derive' | 'executionContext'>, runAs: Exclude<HookRunAs, 'inherit'>, ref: HookRunAsRef): IScopedContext {
    if (runAs === 'system') {
      return this.derive(appAuthoredSystemContext('hook', this.executionContext, appAutomationOwnerOf(this.executionContext)));
    }
    if (!this.executionContext.userId) return new UnscopedHookApi(ref);
    return this.derive({ ...this.executionContext, isSystem: false });
  }

  /** The body of `ScopedContext#[SEED_USER_GRANTS]`; the method's docblock there is its contract. */
  static async seedUserGrants(this: Pick<ScopedContextHost, 'derive' | 'engine' | 'executionContext' | 'facade'>, opts?: { membershipUnread?: true }): Promise<ScopedContext> {
    const ctx = this.executionContext;
    if (!ctx.userId) return this.facade;
    // [ruling 6271152775] Carried grants are kept verbatim, even empty ones
    // (the member baseline): a carried set may be a ceiling (an OAuth-delegated
    // agent's scope, ADR-0090 D10) that resolving would re-broaden. A producer
    // that names a person for attribution carries no arrays, and only then are
    // the person's own grants resolved. The rule-message reader
    // (`engine-rule-message-rendering.ts`, `readerContext`) reads the same way.
    const needsGrants = !Array.isArray(ctx.permissions);
    const needsPeers = !Array.isArray(ctx.org_user_ids);
    // [ADR-0093 D8.1, as amended] The membership set the organization wall
    // reads, by the peer list's rule: carried, it is kept; absent, it is the
    // resolver's — and, when the resolver could not be read, an empty one: a
    // membership the hook could not read is not a current one.
    const needsMembership = !Array.isArray(ctx.accessible_org_ids);
    if (opts?.membershipUnread) {
      return needsMembership ? this.derive({ ...ctx, accessible_org_ids: [] }) : this.facade;
    }
    const needsEmail = !ctx.email;
    if (!needsGrants && !needsPeers && !needsMembership && !needsEmail) return this.facade;
    const grants = await resolveUserAuthzGrants(
      this.engine,
      ctx.userId,
      ctx.tenantId ? { tenantId: ctx.tenantId } : {},
    );
    return this.derive({
      ...ctx,
      ...(needsGrants ? { positions: grants.positions, permissions: grants.permissions } : {}),
      // [ADR-0150 D3] Which package's set each of those names is, carried with
      // them and only with them.
      ...(needsGrants && grants.permissionSetAddresses ? { permissionSetAddresses: grants.permissionSetAddresses } : {}),
      // [ADR-0151 D3] An AI service account is the agent principal of its own
      // calls, holding no system permission.
      ...(needsGrants && grants.principalKind ? { principalKind: grants.principalKind, systemPermissions: [] } : {}),
      ...(needsPeers ? { org_user_ids: grants.org_user_ids } : {}),
      ...(needsMembership ? { accessible_org_ids: grants.accessible_org_ids } : {}),
      ...(needsEmail && grants.email ? { email: grants.email } : {}),
    });
  }

  /** The body of `ScopedContext#[DETACHED_HOOK_RUN]`; the method's docblock there is its contract. */
  static detachedHookRun<T>(this: Pick<ScopedContextHost, 'engine' | 'executionContext'>, body: () => Promise<T>, waitForCommit: boolean): Promise<T | typeof UNIT_ROLLED_BACK> {
    // The engine's ambient store and its published units, reached the `as any`
    // way `transaction` below reaches them.
    const engine = this.engine as any;
    const threaded = this.executionContext?.transaction;
    return waitForCommit
      ? runOutsideOpenUnitsOnCommit(engine?.txStore, engine?.openedUnits, threaded, body)
      : runOutsideOpenUnits(engine?.txStore, threaded, body);
  }

  /** The body of `ScopedContext#transaction`; the method's docblock there is its contract. */
  static async transaction(this: Pick<ScopedContextHost, 'derive' | 'engine' | 'executionContext' | 'facade'>, callback: (trxCtx: ScopedContext, info: EngineTransactionInfo) => Promise<any>, opts?: EngineTransactionOptions): Promise<any> {
    const engine = this.engine as any;
    // The engine's ambient transaction store (ADR-0034), reached the `as any`
    // way this whole class reaches engine internals, for the D2 join below. A
    // transaction this call opens is published by the engine's own helper.
    const txStore = engine?.txStore as
      | { getStore(): { transaction: unknown } | undefined }
      | undefined;

    // ADR-0067 D2 — JOIN an already-open ambient transaction instead of opening
    // a nested driver one (#6168). Same first move, same reasons and the same
    // shape as `ObjectQL.transaction`: a nested begin would take a second
    // connection AND would not be covered by the outer rollback, so the outer
    // caller would stop owning the one-and-only commit/rollback.
    //
    // BEFORE the driver/`require` handling on purpose, mirroring the engine:
    // when there is an ambient transaction there IS a transaction, so
    // `require: true` is satisfied by joining it and the degrade is not
    // reachable.
    const ambient = txStore?.getStore();
    if (ambient?.transaction) {
      // The handle is threaded EXPLICITLY into the child context, not left to
      // the ambient store, for the same reason the engine surface threads it:
      // `buildDriverOptions` prefers the explicit handle, and it survives async
      // boundaries the store does not. It is identity-equal to the store's
      // handle, so `transactionCoversDriverFor` still attributes it to the
      // OUTER owner and the #5351 same-origin gate judges it unchanged.
      const joinedCtx = this.derive({ ...this.executionContext, transaction: ambient.transaction });
      // JOINED, not owned: the outer caller decides commit vs rollback (#5696).
      return callback(joinedCtx, { owned: false });
    }

    // [#47276] The engine surface's own answer to where a unit opens.
    const { driver, datasource: opensOn } = unitDatasourceOf(engine, true) as { driver: any; datasource?: string };

    // [#18063] Declaration, not bare method presence — see the engine surface's
    // gate; one predicate serves both so they cannot answer differently.
    // [#44542] A driver that has only short ones opens one here (ADR-0119 D4).
    const shortUnit = opensShortUnit(driver);
    if (!shortUnit && !driverSupportsTransactions(driver)) {
      const datasource = opensOn ?? driver?.name;
      if (opts?.require === true) {
        // Same fail-closed refusal as the engine surface (#5696 point 1).
        throw new TransactionUnsupportedError(datasource ?? '<no default datasource>');
      }
      // No transaction support — execute directly. Declared (ADR-0119 D1), but
      // said out loud since #4619: the caller asked for atomicity and the
      // callback is about to run without any.
      engine.warnTransactionUnsupported?.(datasource, driver?.supports?.transactionsUnsupported === true);
      return callback(this.facade, { owned: false });
    }

    // [#46215] Read before the lock is held, not under it.
    if (shortUnit) await warmContextTimezone(engine, this.executionContext);
    const trx = shortUnit ? await beginShortUnit(driver) : await beginUnit(driver);
    const trxCtx = this.derive({ ...this.executionContext, transaction: trx });
    // Publish this transaction into the engine's ambient store so internal
    // queries during writes reuse its connection (ADR-0034) — and so a nested
    // `transaction()` on either surface can JOIN it. The store entry also
    // carries WHICH driver owns the transaction (#4619) so the write path can
    // report a write routed off it. [#22855] Through the engine's ONE unit
    // helper, `runOpenedUnit`, the one `ObjectQL.transaction` runs its callback
    // in, reached the same `as any` way as `txStore` itself. It closes the unit
    // when the callback settles, so work the callback started and did not await
    // (an `async: true` hook) no longer keeps the finished handle, neither the
    // ambient one nor the `trxCtx` one threaded above.
    // [#33760] With the engine's `ObjectQL.transaction` twin, the queue the
    // `async` after-hooks dispatched in this unit wait on for its outcome.
    const commitQueue = newUnitCommitQueue();
    const runIn = <R>(fn: () => Promise<R>): Promise<R> =>
      typeof engine.runOpenedUnit === 'function' ? engine.runOpenedUnit(trx, driver, fn, commitQueue) : fn();

    let result: any;
    try {
      // Reached only with no ambient transaction to join, so this call really
      // did open one and the callback owns the outcome (#5696 / #6168).
      result = await runIn(() => callback(trxCtx, { owned: true }));
      if (driver.commit) await driver.commit(trx);
      else if (driver.commitTransaction) await driver.commitTransaction(trx);
    } catch (error) {
      markRolledBack(trx); // [#48296]
      // [#42430] Reported once the driver's rollback has returned or thrown.
      try {
        if (driver.rollback) await driver.rollback(trx);
        else if (driver.rollbackTransaction) await driver.rollbackTransaction(trx);
      } finally {
        settleUnitCommitQueue(commitQueue, false);
      }
      // [#21274] The engine surface's twin (`ObjectQL.transaction`), the
      // stale-roll-up conversion included.
      throw redactPropagatedDriverFault(rolledBackRefusal(endedEarly(trx) ?? error));
    }
    // Committed: release the waiting runs, outside the `try`, never awaited,
    // then run the ones this owner awaits (#42804), as the engine surface does.
    settleUnitCommitQueue(commitQueue, true);
    await drainAwaitedRuns(commitQueue);
    return result;
  }

  /**
   * Was `handle` JOINED by this context rather than opened by it? Consumes the
   * record, so the trio's terminal call is also what forgets the handle.
   *
   * Two independent signals, because the trio's callers are exactly the ones
   * that cannot keep a closure on the stack and may not close on the same
   * object they opened on:
   *
   *   1. this context's own {@link joinedHandles} record, and
   *   2. identity with the CURRENT ambient handle — a handle the engine is
   *      holding open right now is, by construction, not one the trio opened
   *      (the trio never publishes into `txStore`, so a trio-owned handle is
   *      never the ambient one).
   *
   * Both point the same way and both fail SAFE: the ambiguous answer is
   * "abstain", never "commit a transaction we do not own".
   */
  static releaseJoinedHandle(this: Pick<ScopedContextHost, 'engine' | 'joinedHandles'>, handle: unknown): boolean {
    if (this.joinedHandles.delete(handle)) return true;
    if (handle == null) return false;
    const ambient = (this.engine as any)?.txStore?.getStore?.() as
      | { transaction?: unknown }
      | undefined;
    return ambient?.transaction === handle;
  }

  /**
   * Resolve the driver a unit opens on ({@link unitDatasourceOf}), if it exposes
   * transaction primitives.
   * Shared by {@link transaction} and the discrete begin/commit/rollback trio.
   */
  static txDriver(this: Pick<ScopedContextHost, 'engine'>): any | undefined {
    const { driver } = unitDatasourceOf(this.engine as any, true);
    // [#18063] Declaration, not bare method presence — the trio's `begin`
    // returns `null` and `commit`/`rollback` abstain for a transport that
    // declared it cannot honour a handle, which is the same graceful degrade a
    // driver with no `beginTransaction` already gets.
    return driverSupportsTransactions(driver) ? driver : undefined;
  }

  /** The body of `ScopedContext#beginTransaction`; the method's docblock there is its contract. */
  static async beginTransaction(this: Pick<ScopedContextHost, 'derive' | 'engine' | 'executionContext' | 'joinedHandles' | 'txDriver'>): Promise<{ ctx: ScopedContext; handle: unknown; owned: boolean } | null> {
    // ADR-0067 D2 — JOIN before the driver lookup, the same first move and the
    // same position as both callback faces (#6168 / #6406). An ambient
    // transaction IS a transaction, so there is nothing to look a driver up for.
    const ambient = (this.engine as any)?.txStore?.getStore?.() as
      | { transaction?: unknown }
      | undefined;
    if (ambient?.transaction) {
      // Threaded explicitly into the child context, identity-equal to the
      // store's handle — so `buildDriverOptions` binds every op on it to the
      // outer connection and `transactionCoversDriverFor` still attributes the
      // handle to the OUTER owner (#5351 unchanged).
      const ctx = this.derive({ ...this.executionContext, transaction: ambient.transaction });
      this.joinedHandles.add(ambient.transaction);
      return { ctx, handle: ambient.transaction, owned: false };
    }
    const engine = this.engine as any;
    let driver = this.txDriver();
    let trx: unknown;
    if (driver) {
      trx = await beginUnit(driver);
    } else {
      // [#44542] `ctx.api.transaction` of a sandboxed body, on a driver that has
      // only short transactions (ADR-0119 D4).
      driver = unitDatasourceOf(engine, true).driver;
      if (!opensShortUnit(driver)) return null;
      await warmContextTimezone(engine, this.executionContext);
      trx = await beginShortUnit(driver);
    }
    // [#33760] The `async` after-hooks dispatched in this unit wait for the
    // trio's own commit, or are dropped by its rollback (`unit-detach.ts`).
    openTrioCommitQueue(trx);
    // [#35028] The trio never publishes into `txStore`, so record here which
    // driver owns the handle — the same scope `runOpenedUnit` publishes — for
    // the same-origin gate to read when the handle comes back explicitly. A
    // ledger row routed to another datasource then runs outside this
    // transaction on its own connection, and a business write routed there is
    // refused, exactly as inside `transaction(cb)`. Reached the same `as any`
    // way as `runOpenedUnit`.
    if (typeof engine?.newTransactionScope === 'function') {
      recordTrioTransactionScope(trx, engine.newTransactionScope(driver));
    }
    const ctx = this.derive({ ...this.executionContext, transaction: trx });
    return { ctx, handle: trx, owned: true };
  }

  /** The body of `ScopedContext#commitTransaction`; the method's docblock there is its contract. */
  static async commitTransaction(this: Pick<ScopedContextHost, 'engine' | 'releaseJoinedHandle' | 'txDriver'>, handle: unknown): Promise<void> {
    if (this.releaseJoinedHandle(handle)) return;
    // [#35028] Closed either way: a handle whose commit threw is no open unit.
    // [#42430] And settled either way: a commit that threw is reported as a
    // rollback, so work waiting on this unit is never left waiting.
    let committed = false;
    let settled: UnitCommitQueue | undefined;
    try {
      const driver = trioDriverOf(handle, this.txDriver());
      try {
        // [#44245] What was left for just before the commit runs in the unit.
        await runBeforeTrioCommit(this.engine, handle);
      } catch (error) {
        // The unit cannot commit without it. The sandbox runner forgets the
        // handle when it asks for the commit, so nobody else would end it.
        try {
          if (driver?.rollback) await driver.rollback(handle);
          else if (driver?.rollbackTransaction) await driver.rollbackTransaction(handle);
        } catch { /* the work's own error is the one to answer */ }
        throw error;
      }
      if (driver?.commit) { await driver.commit(handle); committed = true; }
      else if (driver?.commitTransaction) { await driver.commitTransaction(handle); committed = true; }
    } finally {
      if (!committed) markRolledBack(handle); // [#48296]
      closeTrioTransactionScope(handle);
      settled = settleTrioCommitQueue(handle, committed);
    }
    // [#42804] The runs this unit's owner awaits; none are left after a rollback.
    await drainAwaitedRuns(settled);
  }

  /** The body of `ScopedContext#rollbackTransaction`; the method's docblock there is its contract. */
  static async rollbackTransaction(this: Pick<ScopedContextHost, 'releaseJoinedHandle' | 'txDriver'>, handle: unknown): Promise<void> {
    if (this.releaseJoinedHandle(handle)) return;
    markRolledBack(handle); // [#48296] Before the driver is asked, so nothing goes on meanwhile.
    // [#35028] Closed either way, as on the commit face. [#42430] Settled
    // after the driver's rollback, so work told of the end finds it over.
    try {
      const driver = trioDriverOf(handle, this.txDriver());
      if (driver?.rollback) await driver.rollback(handle);
      else if (driver?.rollbackTransaction) await driver.rollbackTransaction(handle);
    } finally {
      closeTrioTransactionScope(handle);
      settleTrioCommitQueue(handle, false);
    }
    // [#44544] A body rolls back because it caught an error. This is the true one.
    const early = endedEarly(handle);
    if (early) throw early;
  }

  /** The body of `ScopedContext#serveFormulaField`; the method's docblock there is its contract. */
  static async serveFormulaField(this: Pick<ScopedContextHost, 'engine' | 'executionContext'>, objectName: string, record: Record<string, unknown>, field: string): Promise<unknown> {
    return (this.engine as unknown as ObjectQL).serveFormulaField(objectName, record, field, this.executionContext);
  }
}

/**
 * [#44542] The driver that ends the unit on `handle`: the one that opened it, as
 * the trio recorded it, else the one a unit opens on. A driver with only short
 * transactions is never the second. ⛔ With neither, the call throws: returning
 * would report a commit, or a rollback, that did not happen.
 */
function trioDriverOf(handle: unknown, unitDriver: any): any {
  const driver = (trioTransactionScopeOf(handle)?.driver as any) ?? unitDriver;
  if (!driver && handle !== null && handle !== undefined) {
    throw new Error('No driver can end this transaction handle, so nothing was committed or rolled back.');
  }
  return driver;
}

/**
 * [#44245] Run what was left for just before the commit of the unit the trio
 * opened on `handle` (`openUnitOfWrite`), with that unit ambient. The trio
 * publishes its unit per operation only (`publishTrioHandleFor`), so nothing
 * publishes it here otherwise, and an engine call of that work that names no
 * handle would wait for the connection the open unit holds.
 */
async function runBeforeTrioCommit(engine: unknown, handle: unknown): Promise<void> {
  const commitQueue = trioCommitQueueOf(handle);
  if (!commitQueue?.beforeCommit?.length) return;
  const txStore = (engine as { txStore?: { run<R>(entry: object, body: () => R): R } } | undefined)?.txStore;
  const entry: { transaction: unknown; scope: unknown; commitQueue: UnitCommitQueue } =
    { transaction: handle, scope: trioTransactionScopeOf(handle), commitQueue };
  const drain = () => drainBeforeCommit(commitQueue);
  await (txStore ? txStore.run(entry, drain).finally(() => { entry.transaction = undefined; entry.scope = undefined; }) : drain());
}
