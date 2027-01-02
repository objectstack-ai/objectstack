// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#29986 codemod] The
 * "Class head: units, hooks, functions, body runners, hook dispatch" section of
 * `ObjectQL`: the bodies of `recordResidualOwner`, `residualOwnerSource`,
 * `constructLogger`, `construct`, `getStatus`, `registerHook`,
 * `unregisterHooksByPackage`, `registerFunction`, `resolveFunction`,
 * `resolveFunctionEntry`, `unregisterFunctionsByPackage`, `bindHooks`,
 * `setDefaultBodyRunner`, `getDefaultBodyRunner`, `setDefaultActionRunner`,
 * `getDefaultActionRunner`, `triggerHooks`, `hasHooksFor`,
 * `opensAfterAbortUnit`, `dispatchUnscopedMultiWriteHooks` moved out of
 * `engine.ts` whole (split by #30012 and #31151).
 *
 * A MOVE, not a redesign. {@link HooksAndFunctionsFacet} is a stateless facet of `ObjectQL`
 * (ruling 6624345766): each static method of it is the body of the `ObjectQL`
 * method of the same name exactly as it stood: not re-indented, not
 * formatted, not edited. The method stays on the class as a one-call stub with
 * its signature, so the published surface, an instance spy and a subclass
 * override are what they were. A public or protected method keeps its
 * docblock on the class, the contract; a private method's docblock moved here
 * with its body. The state stays on `ObjectQL`.
 *
 * The bodies reach the class through {@link HooksAndFunctionsHost}: exactly the
 * `ObjectQL` members they read, private ones included. Every stub hands its
 * body, by a `.call`, the same host: `hooksAndFunctionsHost` in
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

import type { HookContext } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { STORED_METADATA_TYPE_READ_GATE_OBJECTS, storedMetadataTypeReadGate } from './stored-metadata-type-read-gate.js';
import {
  createLogger,
  ENGINE_FUNCTION_TYPE,
  PackageScopedNameRefusedError,
  packageScopedHolderSource,
  resolvePackageScopedHolders,
  type PackageScopedHolderSource,
} from '@objectstack/core';
import { callerlessFunctionResolution } from './package-scoped-resolver.js';
import { runAsHookBody } from './summary-batch-current-reads.js';
import { hookStoppedRefusal } from './summary-errors.js';
import { putDownStoredWriteRefusal } from './stored-write-refusal.js';
import { startSummaryRefreshOnEnable } from './summary-enable-refresh.js';
import { HookTargetRebindError } from './hook-target-rebind-errors.js';
import { CoreServiceName } from '@objectstack/spec/system';
import type { InsertHookHost } from './batch-hooks.js';
import { bindHookNotice } from './hook-notice.js';
import { keepStoredHookRow } from './hook-stored-row.js';
import { bindHooksToEngine } from './hook-binder.js';
import type { BindHooksOptions } from './hook-binder.js';
import { isWithheldNow, lacksItsWriteUnit, needsWriteUnit } from './hook-package-switch.js';
import {
  DISPATCHABLE_HOOK_EVENTS, assertDispatchableHookEvent, assertHookScopeNotSelfCancelling,
  assertValidHookExcludeObjects, assertValidHookObject, assertValidUnscopedMultiWriteFlag, hookMatchesObject,
} from './engine-top-level.js';
import type { FunctionEntry, FunctionRegistrationOptions, HookEntry, HookHandler, HookRegistrationOptions } from './engine-top-level.js';
import {
  asksForUnit, assertValidRequireTransaction, assertValidTransactionFields, canOpenUnitFor, refuseUncoveredWrite, runHandlerInUnit, type OwnWriteUnit,
} from './hook-write-unit.js';
import { inSeparateTransaction } from './open-transaction.js';
import { WriteSavepoint } from './write-savepoint.js';
import { handlerOwnerPackageId } from './bare-name-one-holder.js';
import { installPackageDatasourcePlacement } from './package-datasource-placement.js';
import type { ObjectQL } from './engine.js';

/**
 * The `ObjectQL` members the bodies of {@link HooksAndFunctionsFacet} read — every one of
 * them, and no other. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too. `readonly` members are the getters; the others are fields a body
 * assigns.
 */
export interface HooksAndFunctionsHost {
  _defaultActionRunner: ObjectQL['_defaultActionRunner'];
  _defaultBodyRunner: ObjectQL['_defaultBodyRunner'];
  readonly _registry: ObjectQL['_registry'];
  /** The engine itself: a moved body reads `this.facade` where the method read a bare `this` (#30020). */
  readonly facade: ObjectQL;
  readonly functions: ObjectQL['functions'];
  readonly functionHolders: ObjectQL['functionHolders'];
  getDriver: ObjectQL['getDriver'];
  readonly hooks: ObjectQL['hooks'];
  isClosedUnitHandle: ObjectQL['isClosedUnitHandle'];
  readonly logger: ObjectQL['logger'];
  readonly manifests: ObjectQL['manifests'];
  registerMiddleware: ObjectQL['registerMiddleware'];
  readonly residualOwnerSources: ObjectQL['residualOwnerSources'];
  transactionCoversDriverFor: ObjectQL['transactionCoversDriverFor'];
  readonly txStore: ObjectQL['txStore'];
}

/** [#34412] The `before*` event of the same verb as an `after*` one — see `opensAfterAbortUnit`. */
const BEFORE_EVENT_OF = {
  afterInsert: 'beforeInsert',
  afterUpdate: 'beforeUpdate',
  afterDelete: 'beforeDelete',
} as const;

/** The bodies of the "Class head: units, hooks, functions, body runners, hook dispatch" section of `ObjectQL`: a stateless facet, called by the class's stubs. */

/**
 * [ADR-0150 D3/D4, #31700, #32907; epic seat ruling R2-C, 6812862622] The
 * bare function map's entry for `name` — the last registration of the name —
 * when ONE holder holds it. Two or more holders get no pick, in whatever
 * order they registered: two PACKAGES (two namespaces may each hold one since
 * #31700), or the PLATFORM (an owner-less registration) beside a package. The
 * read is refused as the rule refuses a caller with no package
 * (`resolvePackageScopedHolders`, `ambiguous-in-environment`), naming every
 * holder. A disabled package is counted and never answered
 * ({@link callerlessFunctionResolution}, #32933). A name one package holds,
 * and one only the platform holds, answer as before. A reader that knows its
 * package resolves through `functionHoldersOf` (the flow `script` node,
 * #32073).
 *
 * @throws {PackageScopedNameRefusedError} `409 RESOURCE_CONFLICT`, every holder named.
 */
function bareFunctionEntry(
  host: Pick<HooksAndFunctionsHost, '_registry' | 'functions' | 'functionHolders'>,
  name: string,
): Readonly<FunctionEntry> | undefined {
  const resolution = callerlessFunctionResolution(
    resolvePackageScopedHolders(
      { type: ENGINE_FUNCTION_TYPE, name, callerPackageId: null },
      HooksAndFunctionsFacet.functionHoldersOf.call(host, name),
      () => new Set<string>(),
    ),
    (packageId) => host._registry.isPackageDisabled(packageId),
  );
  if (resolution.status === 'refused') throw new PackageScopedNameRefusedError(resolution);
  // The one holder's answer is the bare map's entry, as it always was: the
  // holder set keeps the same entry object for it (`registerFunction`), and
  // `unregisterFunctionsByPackage` puts it back when the last registration
  // leaves (#32534).
  return resolution.status === 'resolved' ? host.functions.get(name) : undefined;
}

export class HooksAndFunctionsFacet {
  /** The body of `ObjectQL#recordResidualOwner`; the method's docblock there is its contract. */
  static recordResidualOwner(this: Pick<HooksAndFunctionsHost, 'residualOwnerSources'>, ownerId: string, source: 'code' | 'marketplace'): void {
    if (this.residualOwnerSources.get(ownerId) === 'marketplace') return;
    this.residualOwnerSources.set(ownerId, source);
  }

  /** The body of `ObjectQL#residualOwnerSource`; the method's docblock there is its contract. */
  static residualOwnerSource(this: Pick<HooksAndFunctionsHost, 'residualOwnerSources'>, ownerId: string): 'code' | 'marketplace' | undefined {
    return this.residualOwnerSources.get(ownerId);
  }

  /** R8 (#30020): the value `ObjectQL`'s constructor assigns to `logger`, a field only a constructor may assign. */
  static constructLogger(hostContext: Record<string, any> = {}): ObjectQL['logger'] {
    return hostContext.logger || createLogger({ level: 'info', format: 'pretty' });
  }

  /** The body of `ObjectQL`'s constructor; the constructor there keeps its signature and docblock. */
  static construct(this: Pick<HooksAndFunctionsHost, '_registry' | 'facade' | 'logger' | 'manifests' | 'registerMiddleware'>): void {
    // Use provided logger or create a new one
    // [#29986 codemod] R8: `this.logger` is assigned on the class (`constructLogger`).
    // [#30215] `registerApp` writes `manifests`; an uninstall withdraws the
    // package through the registry's own verb, on every door, so the entry goes
    // with the registry's record. Left behind, ADR-0070's `isWritablePackage`
    // (which reads this map first) kept an uninstalled package read-only until
    // a restart.
    this._registry.onPackageUninstalled((packageId) => { this.manifests.delete(packageId); });
    installPackageDatasourcePlacement(this.facade, this._registry);
    // [#30377] A roll-up a package adds by extension is withheld with it, so
    // the child writes made during a disable recompute nothing: an enable
    // recomputes it (`summary-enable-refresh.ts`), on every enable door.
    this._registry.onPackageEnabled((packageId) => startSummaryRefreshOnEnable(this.facade, this.logger, packageId));
    // Pick up production hardening switches from env so deployers can
    // enforce strict-body without code changes:
    //   OBJECTQL_STRICT_HOOKS=1 → unresolved hooks throw at bind time
    //   OBJECTQL_WARN_LEGACY_HANDLER=1 → log a deprecation per legacy bind
    if (process?.env?.OBJECTQL_STRICT_HOOKS === '1') {
      (this.facade as any)._strictHookBinding = true;
    }
    if (process?.env?.OBJECTQL_WARN_LEGACY_HANDLER === '1') {
      (this.facade as any)._warnLegacyHandler = true;
    }
    // [#27884] The stored-row read gate: a caller-context read of a
    // stored-metadata table serves a capability-gated type's documents only to
    // holders of that capability — the row the `/meta` type gate reads. In the
    // constructor, so no engine serves those tables without it. See
    // `stored-metadata-type-read-gate.ts`.
    for (const object of STORED_METADATA_TYPE_READ_GATE_OBJECTS) {
      this.registerMiddleware(storedMetadataTypeReadGate, { object });
    }
    this.logger.info('ObjectQL Engine Instance Created');
  }

  /** The body of `ObjectQL#getStatus`; the method's docblock there is its contract. */
  static getStatus(): {
    name: "data";
    status: string;
    version: string;
    features: string[];
  } {
      return {
          name: CoreServiceName.enum.data,
          status: 'running',
          version: '0.9.0',
          features: ['crud', 'query', 'aggregate', 'transactions', 'metadata']
      };
  }

  /** The body of `ObjectQL#registerHook`; the method's docblock there is its contract. */
  static registerHook(this: Pick<HooksAndFunctionsHost, 'hooks' | 'logger'>, event: string, handler: HookHandler, options?: HookRegistrationOptions): void {
    // Refuse a scope that is statically decidable as meaningless before
    // anything is registered or reported. Each face is checked on its own
    // first, so the combined check below can assume well-formed names.
    // [#5928] An exclusion face that subtracts nothing (`''`) or everything (`'*'`).
    assertValidHookExcludeObjects(options?.excludeObjects, event);
    // [commit 708431313] An allow face that names nothing (`''` → global, `[]`/`['']` → never fires).
    assertValidHookObject(options?.object, event);
    // [commit 708431313] Two well-formed faces that cancel out (`'account'` minus `'account'`).
    assertHookScopeNotSelfCancelling(options?.object, options?.excludeObjects, event);
    // [#9719/#9974] The unscoped-multi-write flag on an event whose dispatch never reads it.
    assertValidUnscopedMultiWriteFlag(options?.dispatchUnscopedMultiWrite, event);
    // [#44854] A transaction asked for on an event that has none to give.
    assertValidRequireTransaction(options?.requireTransaction, event);
    assertValidTransactionFields(options?.transactionFields, options?.requireTransaction, event);
    // [#17713] An event inside the engine's OWN lifecycle namespace that the
    // engine never dispatches — `beforeCount`, `beforeFindOne` and their four
    // siblings. #3195 warned and registered anyway; the handler then never ran,
    // which on a read filter is a guardrail the author believes they armed.
    // Refused at the door, with the per-seam repair named.
    assertDispatchableHookEvent(event);
    // [#3195] Guard against enum-vs-dispatch drift for every OTHER unknown
    // name: a hook on an event the engine never triggers would register
    // "successfully" and then silently never fire. Warn loudly rather than
    // swallow it. Still not a hard reject here — a custom driver/plugin may
    // dispatch its own events via `triggerHooks`, and outside the engine's own
    // vocabulary that is the likely reading (#17713 keeps it intact).
    if (!DISPATCHABLE_HOOK_EVENTS.has(event)) {
      this.logger.warn(
        `Hook registered for '${event}', which the engine never dispatches — it will never fire. ` +
          `Dispatchable events: ${[...DISPATCHABLE_HOOK_EVENTS].join(', ')}. ` +
          `(Read filtering → RLS/permissions; field masking → field metadata; delete guards → beforeDelete.)`,
        { event, object: options?.object, hookName: options?.hookName },
      );
    }
    // A new list each time, as in `unregisterHooksByPackage`: a dispatch that is
    // going through the old one keeps its places, so no hook runs twice in it.
    const entries = [...this.hooks.get(event) ?? []];
    entries.push({
      handler,
      object: options?.object,
      excludeObjects: options?.excludeObjects,
      priority: options?.priority ?? 100,
      packageId: options?.packageId,
      dispatchUnscopedMultiWrite: options?.dispatchUnscopedMultiWrite,
      accessReads: options?.accessReads,
      settledRollUps: options?.settledRollUps,
      requireTransaction: options?.requireTransaction,
      transactionFields: options?.transactionFields,
      meta: options?.meta,
      hookName: options?.hookName,
    });
    // Sort by priority (lower runs first)
    entries.sort((a, b) => a.priority - b.priority);
    this.hooks.set(event, entries);
    // The exclusion face is reported alongside the allow face: a registration's
    // scope is BOTH halves (#5928), and a log that printed only `object` would
    // describe a global hook for an entry that is global-minus-twenty-tables.
    this.logger.debug('Registered hook', { event, object: options?.object, excludeObjects: options?.excludeObjects, priority: options?.priority ?? 100, totalHandlers: entries.length });
  }

  /** The body of `ObjectQL#unregisterHooksByPackage`; the method's docblock there is its contract. */
  static unregisterHooksByPackage(this: Pick<HooksAndFunctionsHost, 'hooks' | 'logger'>, packageId: string): number {
    if (!packageId) return 0;
    let removed = 0;
    for (const [event, entries] of this.hooks.entries()) {
      const before = entries.length;
      const kept = entries.filter((e) => e.packageId !== packageId);
      if (kept.length !== before) {
        this.hooks.set(event, kept);
        removed += before - kept.length;
      }
    }
    if (removed > 0) {
      this.logger.debug('Unregistered hooks by package', { packageId, removed });
    }
    return removed;
  }

  /** The body of `ObjectQL#registerFunction`; the method's docblock there is its contract. */
  static registerFunction(this: Pick<HooksAndFunctionsHost, 'functions' | 'functionHolders' | 'logger'>, name: string, handler: HookHandler, packageIdOrOptions?: string | FunctionRegistrationOptions): void {
    if (!name || typeof handler !== 'function') return;
    const opts: FunctionRegistrationOptions =
      typeof packageIdOrOptions === 'string' ? { packageId: packageIdOrOptions } : (packageIdOrOptions ?? {});
    const { packageId, effect } = opts;
    const entry: FunctionEntry = { handler, packageId, ...(effect ? { effect } : {}) };
    this.functions.set(name, entry);
    // [ADR-0150 D4, #31716] The holder set beside the bare map: the entry
    // under its package (the owner `app:<id>` read as the id, as phase 1's
    // claims read it), or under `null` for an owner-less registration. A
    // second package's function of the same name is a second holder here,
    // never a replacement; the bare map above still keeps the last one.
    const holder = packageId ? handlerOwnerPackageId(packageId) : null;
    let holders = this.functionHolders.get(name);
    if (!holders) this.functionHolders.set(name, holders = new Map());
    holders.set(holder, entry);
    this.logger.debug('Registered function', { name, packageId, effect });
  }

  /** The body of `ObjectQL#resolveFunction`; the method's docblock there is its contract. */
  static resolveFunction(this: Pick<HooksAndFunctionsHost, '_registry' | 'functions' | 'functionHolders'>, name: string): HookHandler | undefined {
    return bareFunctionEntry(this, name)?.handler;
  }

  /** The body of `ObjectQL#resolveFunctionEntry`; the method's docblock there is its contract. */
  static resolveFunctionEntry(this: Pick<HooksAndFunctionsHost, '_registry' | 'functions' | 'functionHolders'>, name: string): Readonly<FunctionEntry> | undefined {
    return bareFunctionEntry(this, name);
  }

  /** The body of `ObjectQL#unregisterFunctionsByPackage`; the method's docblock there is its contract. */
  static unregisterFunctionsByPackage(this: Pick<HooksAndFunctionsHost, 'functions' | 'functionHolders' | 'logger'>, packageId: string): number {
    if (!packageId) return 0;
    let removed = 0;
    for (const [name, entry] of this.functions.entries()) {
      if (entry.packageId === packageId) {
        this.functions.delete(name);
        removed += 1;
      }
    }
    // [ADR-0150 D4, #31716] The same registrations leave the holder set,
    // including one the bare map had already replaced with another
    // package's. The count stays the bare map's.
    for (const [name, holders] of this.functionHolders) {
      for (const [holder, entry] of holders) if (entry.packageId === packageId) holders.delete(holder);
      if (holders.size === 0) this.functionHolders.delete(name);
      // [#32534] The bare entry left with the last registration while ONE
      // holder of the name remains: that holder's entry is the bare answer, as
      // a one-holder name's always is. Two or more remaining holders get no
      // pick (the bare read of two holders' name stays refused, naming them,
      // the platform's owner-less registration among them, #32907), and an
      // owner-less registration never leaves with a package.
      else if (holders.size === 1 && !this.functions.has(name)) this.functions.set(name, [...holders.values()][0]);
    }
    if (removed > 0) {
      this.logger.debug('Unregistered functions by package', { packageId, removed });
    }
    return removed;
  }

  /** The body of `ObjectQL#functionHoldersOf`; the method's docblock there is its contract. */
  static functionHoldersOf(this: Pick<HooksAndFunctionsHost, 'functionHolders'>, name: string): PackageScopedHolderSource<Readonly<FunctionEntry>> {
    // A snapshot: a registration after this call is not in it. An owner-less
    // registration is the platform's (code a plugin or the host registers),
    // never an item authored in the environment (epic seat ruling 6729484996).
    const holdings = [...(this.functionHolders.get(name) ?? [])];
    const platform = holdings.find(([packageId]) => packageId === null)?.[1];
    const packages = packageScopedHolderSource<Readonly<FunctionEntry>>(holdings.filter(([packageId]) => packageId !== null));
    return Object.freeze({
      packageHolders: packages.packageHolders,
      packageItem: packages.packageItem,
      environmentItem: () => undefined,
      platformItem: () => platform,
    });
  }

  /** The body of `ObjectQL#bindHooks`; the method's docblock there is its contract. */
  static bindHooks(this: Pick<HooksAndFunctionsHost, '_defaultBodyRunner' | 'facade' | 'logger'>, hooks: any[] | undefined, opts?: {
    packageId?: string;
    functions?: Record<string, HookHandler>;
    bodyRunner?: any;
    strict?: boolean;
    warnLegacyHandler?: boolean;
    metrics?: any;
    /** Wraps each in-process handler after its name resolves — see {@link BindHooksOptions.wrapHandler}. */
    wrapHandler?: BindHooksOptions['wrapHandler'];
  }): void {
    const merged = { ...(opts ?? {}), logger: this.logger } as any;
    if (!merged.bodyRunner && this._defaultBodyRunner) {
      merged.bodyRunner = this._defaultBodyRunner;
    }
    if (merged.strict === undefined && (this.facade as any)._strictHookBinding) {
      merged.strict = true;
    }
    if (merged.warnLegacyHandler === undefined && (this.facade as any)._warnLegacyHandler) {
      merged.warnLegacyHandler = true;
    }
    if (!merged.metrics && (this.facade as any)._hookMetricsRecorder) {
      merged.metrics = (this.facade as any)._hookMetricsRecorder;
    }
    bindHooksToEngine(this.facade, hooks, merged);
  }

  /** The body of `ObjectQL#setDefaultBodyRunner`; the method's docblock there is its contract. */
  static setDefaultBodyRunner(this: Pick<HooksAndFunctionsHost, '_defaultBodyRunner' | 'logger'>, runner: any): boolean {
    if (this._defaultBodyRunner) {
      this.logger.debug('Default body runner already installed — keeping the first');
      return false;
    }
    this._defaultBodyRunner = runner;
    return true;
  }

  /** The body of `ObjectQL#getDefaultBodyRunner`; the method's docblock there is its contract. */
  static getDefaultBodyRunner(this: Pick<HooksAndFunctionsHost, '_defaultBodyRunner'>): any {
    return this._defaultBodyRunner;
  }

  /** The body of `ObjectQL#setDefaultActionRunner`; the method's docblock there is its contract. */
  static setDefaultActionRunner(this: Pick<HooksAndFunctionsHost, '_defaultActionRunner' | 'logger'>, runner: (actionDef: any, binding?: { overrideOf?: string }) => ((ctx: any) => Promise<unknown>) | undefined): boolean {
    if (this._defaultActionRunner) {
      this.logger.debug('Default action runner already installed — keeping the first');
      return false;
    }
    this._defaultActionRunner = runner;
    return true;
  }

  /** The body of `ObjectQL#getDefaultActionRunner`; the method's docblock there is its contract. */
  static getDefaultActionRunner(this: Pick<HooksAndFunctionsHost, '_defaultActionRunner'>): ((actionDef: any, binding?: { overrideOf?: string }) => ((ctx: any) => Promise<unknown>) | undefined) | undefined {
    return this._defaultActionRunner;
  }

  /** The body of `ObjectQL#triggerHooks`; the method's docblock there is its contract. */
  static async triggerHooks(this: Pick<HooksAndFunctionsHost, 'facade' | 'getDriver' | 'hooks' | 'isClosedUnitHandle' | 'logger' | 'txStore'>, event: string, context: HookContext, only?: readonly HookEntry[]): Promise<void> {
    const entries = only ?? (this.hooks.get(event) || []);
    // [#28251] `ctx.notice` — the write's own `onNotice` listener, bound here
    // so every insert / update dispatch site carries it (see hook-notice.ts).
    // [#46004] With `only`, `dispatchInsertHooks` (`batch-hooks.ts`) has bound it.
    if (!only) bindHookNotice(event, context);

    if (entries.length === 0) {
      this.logger.debug('No hooks registered for event', { event });
      return;
    }

    this.logger.debug('Triggering hooks', { event, count: entries.length });

    // `session.skipAutomations` (set from ExecutionContext.skipAutomations —
    // import with "run automations & triggers" unchecked, import undo)
    // suppresses hooks bound FROM METADATA (`bindHooksToEngine` stamps
    // `entry.meta`). Hooks registered in code by plugins — audit, capability
    // gates, sharing projection — have no `meta` and always run: the opt-out
    // must never bypass security or audit (#2922).
    const skipAutomations =
      (context.session as { skipAutomations?: boolean } | undefined)?.skipAutomations === true;

    let rowKept = only !== undefined; // kept once, before the first of its stretches
    for (const entry of entries) {
      // Per-object matching — allow face minus exclusion face, the one shared
      // rule `hasHooksFor` also reads (#5928).
      if (!hookMatchesObject(entry, context.object)) {
        continue; // Skip non-matching hooks
      }
      if (skipAutomations && entry.meta) {
        this.logger.debug('Skipping metadata-bound hook (skipAutomations)', { event, hook: entry.hookName });
        continue;
      }
      if (lacksItsWriteUnit(this, entry, event, context)) {
        this.logger.debug('Skipping hook of a package enabled during this write', { event, hook: entry.hookName, packageId: entry.packageId });
        continue;
      }
      // [#44439] The row as stored, before any handler can change what it is
      // handed: `storedHookRow` answers it to a platform reader.
      if (!rowKept) keepStoredHookRow(event, context);
      rowKept = true;
      // [#29422] A stale-roll-up refusal a hook's own `ctx.api` write raised
      // describes THAT write, not this one: `hookStoppedRefusal`.
      try {
        await runHandlerInUnit(this, { event, object: context.object, name: entry.hookName, packageId: entry.packageId },
          () => runAsHookBody(() => entry.handler(context)));
      } catch (e) {
        if (putDownStoredWriteRefusal(e, event, context)) continue;
        throw hookStoppedRefusal(e, event, context.object, entry.hookName);
      }
    }
  }

  /** [#46004] What `batch-hooks.ts` dispatches the hooks of one insert through. */
  static insertHooks(this: Pick<HooksAndFunctionsHost, 'facade' | 'getDriver' | 'hooks' | 'isClosedUnitHandle' | 'logger' | 'txStore'>): InsertHookHost {
    return {
      hooksOn: (event) => this.hooks.get(event) ?? [],
      trigger: (event, context, only) => HooksAndFunctionsFacet.triggerHooks.call(this, event, context, only),
    };
  }

  /**
   * [#5038] Would `triggerHooks(event, ctx)` reach ANY handler for `object`?
   *
   * Applies the SAME per-object rule the dispatch loop applies — literally the
   * same function, {@link hookMatchesObject}, since #5928 — because this answer
   * gates a READ of the whole matched row set on the bulk write path. Getting
   * it looser than the dispatch loop only costs a wasted query; getting it
   * TIGHTER would silently drop hooks that were going to fire. Until #5928 the
   * two were separate hand-written copies of one semantic and this comment
   * asked the reader to keep them in step; sharing the function is what
   * actually keeps them in step, and the property test in
   * `hook-exclude-objects.test.ts` pins the direction that matters.
   *
   * `session.skipAutomations` is deliberately NOT consulted: it suppresses only
   * metadata-bound entries, and code-registered hooks (audit, sharing) still
   * run, so the row set is still needed. Over-reading in that case is a cost,
   * never a correctness loss — and it is the SAFE side of the asymmetry above,
   * which is why the pin asserts an implication rather than an equality.
   *
   * [#39769] A hook of a switched-off package is not counted: the dispatch
   * withholds it, and {@link isWithheldNow} is that same answer.
   */
  static hasHooksFor(this: Pick<HooksAndFunctionsHost, 'hooks'>, event: string, object: string): boolean {
    const entries = this.hooks.get(event);
    if (!entries || entries.length === 0) return false;
    return entries.some((entry) => hookMatchesObject(entry, object) && !isWithheldNow(entry));
  }

  /**
   * [#22782] Does this write need its own unit of work? Yes when its `after*`
   * dispatch can ABORT and no unit is open, so the abort rolls back what
   * `HookSchema.onError` says: the row and every `ctx.api` write the chain made. "Can abort"
   * is a metadata-bound hook (`meta` — the only entries with a declared
   * `onError`) on `event` for `object`, automations not skipped, that either
   * is blocking (not `async`) with `onError` `abort` (the default), or carries
   * a `condition` (#22856): a condition that cannot be evaluated aborts the
   * operation whatever `onError` says, and before an `async` hook detaches
   * (#4775, `HookConditionError`), so it is read by the wrapper's own
   * {@link declaredHookCondition}. Hook count and order are untouched (#7413);
   * only the boundary around them moves.
   *
   * No unit — the pre-#22782 path — when one is open (ambient or threaded: the
   * caller's unit decides; a threaded handle whose unit has closed is not open,
   * #22855 `isClosedUnitHandle`), when `object` is off the default driver
   * (`transaction()` covers that one alone and would refuse the write), or when
   * that driver has no transactions (ADR-0119 D1; asking would only warn).
   * `SummaryRecomputeError` means "the records WERE written": it is rethrown
   * after the commit, never through the rollback. Only the write's OWN refusal
   * arrives here: one a hook's `ctx.api` write raised was already converted
   * where it left the handler (#29422, `hookStoppedRefusal`), so it rolls back.
   *
   * [#34412] Yes too when a metadata-bound `before*` hook on the same verb
   * matches `object`: such a hook may write through `ctx.api` before the row is
   * stored, and a refusal later in the same write (a declared validation, a
   * later `before*` hook, a driver constraint) must roll that side write back
   * with it, as `HookSchema.onError` `abort` says. Every `before*` hook is
   * blocking (`async` is ignored there), so neither `async` nor `onError`
   * narrows it. Whether the hook really writes cannot be known before it runs,
   * so the answer is "it can". The same three exits apply: an open unit, an
   * object off the default driver, a driver with no transactions; on the last
   * two the side write stays written, as `hookStoppedRefusal` says.
   *
   * [#44854] A code-registered hook (no `meta`) opens none, the #22782 line,
   * unless it asks with `requireTransaction`: then every write of the verb to
   * its object runs in a unit, `skipAutomations` included, because that switch
   * leaves code hooks running. An open unit is joined; a write no unit can cover
   * is refused here (`hook-write-unit.ts`).
   *
   * [ADR-0172 D2] Asked with `'savepoint'`, an open unit is not simply joined:
   * the write runs in one savepoint of it, and is refused here where it takes
   * none (`write-savepoint.ts`). A hook that names fields asks for an update
   * whose `payloads` carry one. Inside an open unit it asks for every update
   * where a metadata `beforeUpdate` hook could add one (with none open, that
   * hook has the write in a unit already), and where the unit is not the
   * ambient one: a hook that leaves its work for after the commit cannot there.
   *
   * [#47013, #45495] A metadata hook of a switched-off package is not counted,
   * in any of these answers: the dispatch withholds it ({@link isWithheldNow}).
   * Its package switched on before the dispatch, the hook starts with the next
   * write where it would run in no unit here (`lacksItsWriteUnit`).
   */
  static opensAfterAbortUnit(this: Pick<HooksAndFunctionsHost, 'facade' | 'getDriver' | 'hooks' | 'isClosedUnitHandle' | 'transactionCoversDriverFor' | 'txStore'>, event: 'afterInsert' | 'afterUpdate' | 'afterDelete', object: string, context: ExecutionContext | undefined, payloads?: readonly unknown[]): OwnWriteUnit {
    const threaded = context?.transaction;
    const ambient = this.txStore.getStore()?.transaction;
    const open = threaded !== undefined && !this.isClosedUnitHandle(threaded) ? threaded : ambient;
    const automated = !(context as { skipAutomations?: unknown } | undefined)?.skipAutomations;
    const sideWriting = automated && (this.hooks.get(BEFORE_EVENT_OF[event]) ?? []).some((entry) =>
      entry.meta && hookMatchesObject(entry, object) && !isWithheldNow(entry));
    const required = asksForUnit(this, [BEFORE_EVENT_OF[event], event], object, payloads, open !== undefined && (sideWriting || open !== ambient || inSeparateTransaction(this)));
    if (required) refuseUncoveredWrite(this, object, open);
    if (required === 'savepoint') {
      const savepoint = new WriteSavepoint(this.facade, object, threaded);
      savepoint.refuseWhereNoneCanBeOpened();
      return savepoint;
    }
    if (open !== undefined) return false;
    if (required) return 'required';
    if (!automated) return false;
    const aborting = (this.hooks.get(event) ?? []).some((entry) =>
      hookMatchesObject(entry, object) && needsWriteUnit(entry, event) && !isWithheldNow(entry));
    if (!aborting && !sideWriting) return false;
    return canOpenUnitFor(this, object) && 'abort'; // the write itself reports an unroutable object
  }

  /** The body of `ObjectQL#canRequireTransaction`; the contract's docblock is `IObjectQLEngine`'s. */
  static canRequireTransaction(this: Pick<HooksAndFunctionsHost, 'facade' | 'getDriver'>, objectName: string): boolean {
    return canOpenUnitFor(this, objectName);
  }

  /**
   * [#9719, widened to `beforeUpdate` by #9974] The whole-operation
   * `beforeUpdate` / `beforeDelete` dispatch for an UNSCOPED predicate write —
   * `multi: true` with no caller predicate at all (`options.where` absent or
   * `null`) — delivered ONLY to registrations that declared
   * {@link HookEntry.dispatchUnscopedMultiWrite} on `event`.
   *
   * ## Why this dispatch exists
   *
   * The per-row contract (#5038 / #5574) made the operation's SHAPE invisible
   * to `before*` handlers on the predicate path: every per-row context arrives
   * with `input.id` bound, and a zero-match predicate dispatches nothing at
   * all ([D1]). A guard whose rule is about the shape — #4757's "refuse a
   * predicate-less multi-delete outright, regardless of what it matches" on
   * `sys_attachment`, and #4630's twin on `sys_comment` — therefore could not
   * fire through the wired engine: with rows matched its by-id branch shadowed
   * the check, and with none matched it never ran. Both limbs need a dispatch
   * that happens BEFORE the matched-row read, keyed on the operation's shape
   * alone.
   *
   * ## Why one helper, both verbs
   *
   * The update half was measured as a PARTIAL guard rather than a total
   * fail-open (#9974): an unscoped `multi: true` update was refused only when
   * it happened to sweep a row the caller lacked rights to — the per-row gate
   * catching the shape by accident — and resolved silently when the caller was
   * entitled to every row, zero-match included. A guard that fires by accident
   * reads as enforcement while enforcing nothing, which is why the ruling
   * closed it rather than narrowing the declaration. `event` is the ONLY thing
   * that differs between the two verbs here, so it is a parameter and not a
   * second copy of this method.
   *
   * ## What the handler receives
   *
   * The whole-operation context: `input.id` undefined, `input.options` the
   * caller's raw options — the contractual upper-bound read `hook.zod.ts`
   * blesses for `before*` handlers (`input.options.where` / `.multi`) — and
   * `session` built by the engine, so the handler's own bypass rules (system
   * context, no identity envelope) apply unchanged. It is a DERIVED context,
   * not the batch-level one (`hook.zod.ts`: no handler is dispatched on that),
   * carrying `dispatch: { mode: 'record', index: 0 }` — this call stands for
   * the caller's whole write, not for one row of it — with the batch `scope`
   * object kept identity-shared so a stash still reaches the after phase.
   *
   * ## Deliberately opt-in
   *
   * Undeclared registrations see NO new dispatch: generalizing an unscoped-
   * multi-write refusal to every guarded object is a product decision this
   * mechanism does not take (#9719 commissions the `sys_attachment`
   * restoration, #9974 the `sys_comment` update half — neither commissions an
   * engine-wide rule). The engine stays neutral; the policy — who is refused,
   * with which error — lives in the declaring handler.
   *
   * ## The id slot is not a lever here either
   *
   * The old batch dispatch's `input.id` was present-but-`undefined`, and
   * binding it rerouted the write onto the by-id branch. The ladder is now
   * resolved before any handler runs, so a handler binding `input.id` on this
   * context would retarget nothing — refused rather than ignored, the same
   * rule as D4 and #6752 (`HookTargetRebindError`, path `'unscoped-multi'`).
   */
  static async dispatchUnscopedMultiWriteHooks(this: Pick<HooksAndFunctionsHost, 'facade' | 'hooks' | 'logger' | 'txStore'>, event: 'beforeUpdate' | 'beforeDelete', object: string, batchCtx: HookContext): Promise<void> {
    const entries = this.hooks.get(event);
    if (!entries || entries.length === 0) return;
    const flagged = entries.filter(
      (entry) => entry.dispatchUnscopedMultiWrite && hookMatchesObject(entry, object),
    );
    if (flagged.length === 0) return;
    // Mirrors `triggerHooks`' opt-out rule: `skipAutomations` suppresses only
    // metadata-bound entries. No metadata binding can set the flag today, so
    // this is parity with the dispatch loop rather than a reachable branch —
    // kept so the two rules cannot drift if that ever changes.
    const skipAutomations =
      (batchCtx.session as { skipAutomations?: boolean } | undefined)?.skipAutomations === true;
    const wholeOpCtx = {
      ...batchCtx,
      dispatch: {
        mode: 'record',
        index: 0,
        scope: (batchCtx.dispatch as { scope: Record<string, unknown> }).scope,
      },
    } as unknown as HookContext;
    for (const entry of flagged) {
      if (skipAutomations && entry.meta) continue;
      // [#29422] As in `triggerHooks`.
      try {
        await runHandlerInUnit(this, { event, object, name: entry.hookName, packageId: entry.packageId },
          () => entry.handler(wholeOpCtx));
      } catch (e) {
        throw hookStoppedRefusal(e, event, object, entry.hookName);
      }
    }
    // `input` is identity-shared with the batch context, so the observation
    // covers everything the handlers touched.
    const observed = (wholeOpCtx.input as { id?: unknown }).id;
    if (observed !== undefined) {
      throw new HookTargetRebindError({
        object,
        event,
        path: 'unscoped-multi',
        expectedId: undefined,
        observedId: observed,
      });
    }
  }
}
