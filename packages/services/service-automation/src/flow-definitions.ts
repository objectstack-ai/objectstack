// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The flow definitions of {@link AutomationEngine}: how a stored or authored
 * flow is canonicalised, unregistered, withdrawn, refused, toggled and rolled
 * back; how the durable toggles are hydrated; how a flow's runtime states and
 * trigger bindings are reported; and the function and connector-provider
 * surfaces a flow reads. The credential surfaces live in
 * `engine-connector-doors.ts`, with the state they read (#38905 item 1).
 *
 * [#25222] Slices 7 and 8 of the `engine.ts` split, move-only. Each function
 * here is the body of the `AutomationEngine` method of the same name, moved
 * unedited. The class keeps that method (its name, docblock and position are
 * in the published `.d.ts`) and calls the body with a {@link
 * FlowDefinitionsHost} literal holding exactly the members the body reads. An
 * async method's stub is no longer `async`: it returns the promise the moved
 * function makes.
 */

import type { ConnectorProviderFactory } from '@objectstack/spec/integration';
import type { AutomationContext, FlowRuntimeState, FlowUnboundCause } from '@objectstack/spec/contracts';
import type { MetadataActivationWriteOptions } from '@objectstack/core';
import type { ConversionNotice, ConversionTodoNotice } from '@objectstack/spec';
import { applyConversionsToFlow } from '@objectstack/spec';
import type { AtRestFinding, FlowParsed, ParsePosture } from '@objectstack/spec/automation';
import { FlowSchema, parseWithPosture, validateControlFlow } from '@objectstack/spec/automation';
// The values below (`CONVERSIONS_NOT_REPLAYED_AT_REHYDRATION`,
// `flowRegistrationTodo` and `graftConditionEnvelopes`) are read only inside
// the function bodies, at call time, never while a module is evaluating, so the
// import cycle with ./engine.js is safe under ESM live bindings; the tsup
// bundle is one file and has no cycle.
import {
    CONVERSIONS_NOT_REPLAYED_AT_REHYDRATION,
    flowRegistrationTodo,
    graftConditionEnvelopes,
    type AutomationEngine,
    type FlowContender,
    type FlowFunctionRegistration,
} from './engine.js';
import type { FlowCatalogModule } from './engine-flow-catalog.js';
import type { SuspensionModule } from './engine-suspension.js';
import type { ExtensionsModule } from './engine-extensions.js';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { EnablementModule } from './engine-enablement.js';
import type { FlowSlotsModule } from './engine-flow-slots.js';

/**
 * The members the moved bodies read, each typed off the class that owns it by
 * an indexed access, so a renamed or respelled member is a compile error; a
 * member still on the engine is typed off `AutomationEngine`. A member the
 * extension registries own (#38905 item 3) is typed off `ExtensionsModule`: the provider factories, trigger binding, arming and disarming, and
 * the triggers and bindings as what its two read accessors answer; that module
 * calls {@link getFlowRuntimeStates} and the two provider bodies with its own
 * state, and hands the first the engine's flow map as the read-only view it
 * holds. The parked-run read the toggle takes is typed off `SuspensionModule`
 * (#38905 item 5), which owns the parked runs. The function resolver is typed
 * off the engine's collaborators holder, and `FlowEvaluation` calls
 * {@link resolveFunction} (#38905 item 6). The enablement members (the
 * activation ledger, its projection and store, the policy and decline records,
 * the gate, the toggle refusals and the re-judging of callers) are typed off
 * `EnablementModule`, which calls {@link hydrateFlowActivations},
 * {@link toggleFlow} and {@link describeUnboundReason} with its own state; a
 * withdrawal drops that module's records of the flow through its
 * `forgetFlow` (#38905 item 7). Each function takes the `Pick` of the members
 * its own body reads, and the class passes exactly those. Methods
 * go as late-bound closures, so a spy or test double set on the instance is
 * still the one called. A field the class assigns only at its declaration or
 * in its constructor goes by value, so the value passed is the field,
 * including where an async body reads it after an `await`. Two fields go
 * through a getter, because a method reassigns each: `functionResolver`
 * (`setFunctionResolver`) and `flowActivationStore`
 * (`setFlowActivationStore`). Each read in the body reads its owner's current
 * value, as it did through `this`.
 */
export interface FlowDefinitionsHost {
    readonly functionResolver: EngineCollaborators['functionResolver'];
    readonly connectorProviders: ExtensionsModule['connectorProviders'];
    readonly logger: EngineCollaborators['logger'];
    readonly canonicalizeFlow: FlowCatalogModule['canonicalizeFlow'];
    readonly registrationCheckRefusals: FlowCatalogModule['registrationCheckRefusals'];
    readonly detectCycles: FlowCatalogModule['detectCycles'];
    readonly flows: AutomationEngine['flows'];
    readonly isPackagedFlow: FlowSlotsModule['isPackagedFlow'];
    readonly packagedSubflowCallers: EnablementModule['packagedSubflowCallers'];
    readonly refuseUnderReachingCallers: EnablementModule['refuseUnderReachingCallers'];
    readonly withdrawFlow: AutomationEngine['withdrawFlow'];
    readonly forgetFlow: EnablementModule['forgetFlow'];
    readonly flowRefusals: FlowCatalogModule['flowRefusals'];
    readonly resolveTriggerBinding: ExtensionsModule['resolveTriggerBinding'];
    readonly flowShadowing: ReturnType<FlowCatalogModule['readFlowShadowing']>;
    readonly describeUnboundReason: EnablementModule['describeUnboundReason'];
    readonly isFlowEnabled: EnablementModule['isFlowEnabled'];
    readonly boundFlowTriggers: ReturnType<ExtensionsModule['readBoundFlowTriggers']>;
    readonly policyDisabledFlows: EnablementModule['policyDisabledFlows'];
    readonly subflowDeclinedFlows: EnablementModule['subflowDeclinedFlows'];
    readonly subflowNoticeDeclinedFlows: EnablementModule['subflowNoticeDeclinedFlows'];
    readonly subflowRegionDeclinedFlows: EnablementModule['subflowRegionDeclinedFlows'];
    readonly subflowBranchDeclinedFlows: EnablementModule['subflowBranchDeclinedFlows'];
    readonly subflowRetryDeclinedFlows: EnablementModule['subflowRetryDeclinedFlows'];
    readonly triggers: ReturnType<ExtensionsModule['readTriggers']>;
    readonly flowVersionHistory: FlowCatalogModule['flowVersionHistory'];
    readonly deactivateFlowTrigger: ExtensionsModule['deactivateFlowTrigger'];
    readonly flowStatusDisabled: ReturnType<FlowCatalogModule['readFlowStatusDisabled']>;
    readonly flowActivationStore: EnablementModule['flowActivationStore'];
    readonly flowLedgerDisabled: EnablementModule['flowLedgerDisabled'];
    readonly rejudgeSubflowCallers: EnablementModule['rejudgeSubflowCallers'];
    readonly refuseCustomerAuthoredToggle: EnablementModule['refuseCustomerAuthoredToggle'];
    readonly packagedFlowOwner: FlowSlotsModule['packagedFlowOwner'];
    readonly refuseEnableOntoDisabledSubflow: EnablementModule['refuseEnableOntoDisabledSubflow'];
    readonly parkedRunsOf: SuspensionModule['parkedRunsOf'];
    readonly activateFlowTrigger: ExtensionsModule['activateFlowTrigger'];
    readonly flowSlotName: FlowSlotsModule['flowSlotName'];
    readonly flowSlotPackage: FlowSlotsModule['flowSlotPackage'];
    readonly flowSlotKeysOf: FlowSlotsModule['flowSlotKeysOf'];
    readonly isSharedFlowKey: FlowSlotsModule['isSharedFlowKey'];
    /** The ledger was just written: tell the other replicas ({@link EnablementModule.flowActivationCluster}). */
    readonly announceFlowSwitch: () => void;
}

/**
 * [#38905 item 8] The host of the two bodies that WRITE the flow catalogue's
 * maps ({@link withdrawFlow}, {@link rollbackFlow}): the members they read,
 * typed as the catalogue's own maps where {@link FlowDefinitionsHost} serves
 * its read-only views. Only `FlowCatalogModule` builds it.
 */
export interface FlowCatalogWriteHost {
    readonly deactivateFlowTrigger: ExtensionsModule['deactivateFlowTrigger'];
    readonly flows: FlowCatalogModule['flows'];
    readonly flowStatusDisabled: FlowCatalogModule['flowStatusDisabled'];
    readonly flowVersionHistory: FlowCatalogModule['flowVersionHistory'];
    readonly forgetFlow: EnablementModule['forgetFlow'];
    readonly flowRefusals: FlowCatalogModule['flowRefusals'];
    readonly logger: EngineCollaborators['logger'];
}

/** The body of {@link AutomationEngine.resolveFunction}, moved unedited; that method's docblock is its contract. */
export function resolveFunction(this: Pick<FlowDefinitionsHost, 'functionResolver'>, name: string, callerPackageId: string | null): FlowFunctionRegistration | undefined {
    const resolved = this.functionResolver?.(name, callerPackageId);
    if (!resolved) return undefined;
    if (typeof resolved === 'function') return { handler: resolved };
    return typeof resolved.handler === 'function' ? resolved : undefined;
}

/** The body of {@link AutomationEngine.registerConnectorProvider}, moved unedited; that method's docblock is its contract. */
export function registerConnectorProvider(this: Pick<FlowDefinitionsHost, 'connectorProviders' | 'logger'>, providerKey: string, factory: ConnectorProviderFactory): void {
    if (this.connectorProviders.has(providerKey)) {
        this.logger.warn(`Connector provider '${providerKey}' replaced`);
    }
    this.connectorProviders.set(providerKey, factory);
    this.logger.info(`Connector provider registered: ${providerKey}`);
}

/**
 * [#39282] {@link canonicalizeFlow}'s options. `posture` is REQUIRED: every
 * caller states whether it reads a body already at rest (`at-rest`, loaded past
 * the rules of `AT_REST_TOLERATED_RULES` with findings) or one being written or
 * tried (`strict`). `includeRetired` is {@link canonicalizeStoredFlow}'s.
 */
export interface FlowCanonicalizeOptions {
    readonly posture: ParsePosture;
    readonly includeRetired?: boolean;
}

/**
 * [#39282] `AutomationEngine.registerFlow`'s options. `posture` is `strict`
 * when omitted: the public door's callers are write doors and tests handing a
 * body being authored. The automation plugin's arming steps — a package's flow,
 * a stored row, a held body put back — pass `at-rest`.
 */
export interface FlowRegistrationOptions {
    readonly posture?: ParsePosture;
    /**
     * Keep the registration the engine holds when this one would repeat it:
     * same content checksum of the definition as handed over, same parsed body,
     * same origin (source, package and slot). No version history entry is
     * added. The definition is judged first, exactly as without the option, so
     * a refusal throws the same. For a host that re-reads every flow because
     * SOMETHING changed (the automation plugin's `metadata:reloaded` re-sync).
     *
     * What becomes of the flow's trigger depends on the trigger:
     *
     *  - It is left armed only when it answers `FlowTrigger.isArmed` with
     *    `true` and the flow may still be armed. The schedule and time-relative
     *    triggers answer the question.
     *  - Any other trigger is stopped, and started again if the flow may still
     *    be armed, as without the option: one without `isArmed` (the
     *    record-change and API triggers), and one whose `isArmed` answers
     *    `false` or throws.
     *
     * A trigger left armed keeps what its `start()` read. For the schedule and
     * time-relative triggers that includes the scheduled-work policy's
     * `requiresActingOrganization` and `runOwnership`: a host whose policy
     * resolver changes either on a running kernel reaches an unchanged flow
     * the next time that flow is armed, not at the next reload.
     */
    readonly keepUnchanged?: boolean;
}

/**
 * {@link canonicalizeStoredFlow}'s options: `includeRetired` as before, and a
 * `posture` that is `strict` when omitted — the contract face's callers are
 * write doors, whose bodies are new writes (see the method's docblock).
 */
export interface StoredFlowCanonicalizeOptions {
    readonly includeRetired?: boolean;
    readonly posture?: ParsePosture;
}

/** The body of {@link AutomationEngine.canonicalizeStoredFlow}, moved unedited; that method's docblock is its contract. */
export function canonicalizeStoredFlow(this: Pick<FlowDefinitionsHost, 'canonicalizeFlow' | 'registrationCheckRefusals'>, name: string, definition: unknown, options: StoredFlowCanonicalizeOptions = {}): {
    parsed: FlowParsed;
    storable: unknown;
    notices: ConversionNotice[];
    todos: ConversionTodoNotice[];
    findings: readonly AtRestFinding[];
} {
    // [#39282] `strict` unless the caller says otherwise: the contract face's
    // callers are write doors (the metadata save door, a package duplication,
    // an unmanaged import), whose bodies are new writes. The engine's own
    // "already held?" comparison of a stored body passes `at-rest`.
    const { parsed, storable, notices, todos: chainTodos, findings } = this.canonicalizeFlow(name, definition, {
        posture: options.posture ?? 'strict',
        ...(options.includeRetired !== undefined ? { includeRetired: options.includeRetired } : {}),
    });
    // The registration checks run when `todos` is first READ, once: the
    // stored pass reads it, and the doors that only want `parsed` or
    // `storable` (the save door, a package duplication, the sync's
    // "already held?" comparison) pay nothing for a listing they discard.
    const listRegistrationRefusals = (): ConversionTodoNotice[] => {
        const todos = [...chainTodos];
        // One listing per site: a site a conversion TODO names (the value-slot
        // refusal the spec lists under its D3 entry) keeps that TODO, which
        // names the retirement; the registration check's line for it is the
        // same refusal and is not repeated.
        const listed = new Set(chainTodos.map((todo) => todo.path));
        for (const refusal of this.registrationCheckRefusals(name, parsed)) {
            for (const site of refusal.sites) {
                if (listed.has(site.path)) continue;
                todos.push(flowRegistrationTodo(name, site));
            }
        }
        return todos;
    };
    let listedTodos: ConversionTodoNotice[] | undefined;
    return {
        parsed,
        storable,
        notices,
        findings,
        get todos(): ConversionTodoNotice[] {
            listedTodos ??= listRegistrationRefusals();
            return listedTodos;
        },
    };
}

/** The body of {@link FlowCatalogModule.canonicalizeFlow}, moved unedited; that method's docblock is its contract. */
export function canonicalizeFlow(this: Pick<FlowDefinitionsHost, 'logger' | 'detectCycles'>, name: string, definition: unknown, options: FlowCanonicalizeOptions): {
    parsed: FlowParsed;
    storable: unknown;
    notices: ConversionNotice[];
    todos: ConversionTodoNotice[];
    findings: readonly AtRestFinding[];
} {
    // ADR-0087 D2 — the runtime load seam. A stored flow authored against an
    // old shape (a `webhook`/`http_request` callout node, a `delete_record`
    // with `config.filters`) is canonicalized on rehydration, BEFORE parse +
    // execution, so the executor only ever sees the canonical shape and a
    // dropped-alias upgrade never silently changes behavior (e.g. an empty
    // `filter` deleting a whole table). No live executor registry is handed
    // to the pass: the one open-namespace rename, the callout rename,
    // reserves its old names instead (#23543 F5-http), and
    // `registerNodeExecutor` refuses an executor under one, so (#24001) the
    // conversion-conflict channel it used to feed is gone.
    //
    // `includeRetired` (#3903): this seam rehydrates DATA AT REST — flows
    // stored in `sys_metadata` outlive any load window, and a row written
    // under protocol N has no author for a tombstone to teach. When a flow
    // conversion graduates to `retiredFromLoadPath` (retiring at N+1), the
    // stored flows that still carry the old shape must keep canonicalizing
    // here or the retirement would silently change their behavior — the
    // exact hazard this seam exists to prevent. Authored sources keep
    // window semantics at their own seam (`normalizeStackInput` applies
    // live-window entries only; the schema tombstones the retired shape).
    // [#23775] The one caller that closes the window is the metadata save
    // door, for a flow with no stored row (an authored body, not one at
    // rest), through `canonicalizeStoredFlow`'s option; the rehydration
    // passes none and replays the full chain, as it always has.
    //
    // `excludeConversionIds`: the retired window is opened for a CLASS of
    // caller, and one kind of entry inside it is not a rescue but a
    // reinterpretation — a DEFAULT FLIP, whose old shape still parses and
    // now means something else. This seam cannot say a body predates such
    // a flip, so it refuses those entries by id, each with its reason on
    // `CONVERSIONS_NOT_REPLAYED_AT_REHYDRATION`.
    const notices: ConversionNotice[] = [];
    const todos: ConversionTodoNotice[] = [];
    const converted = applyConversionsToFlow(definition, {
        includeRetired: options.includeRetired ?? true,
        excludeConversionIds: CONVERSIONS_NOT_REPLAYED_AT_REHYDRATION,
        onNotice: (n) => {
            notices.push(n);
            this.logger.warn(`[flow '${name}'] ${n.code}: ${n.message}`);
        },
        // Collected, not logged: a site listed here is one `registerFlow`
        // refuses below with its own located message.
        onTodo: (t) => {
            todos.push(t);
        },
    });
    // #4347 / #4415 — one call, canonical at every depth. `FlowNodeSchema`
    // parses its own ADR-0031 regions (`FlowNodeSchema.transform` →
    // `parseFlowNodeRegions`), so what comes back here is already normalized
    // inside `loop.config.body`, `parallel.config.branches[]` and
    // `try_catch.config.try`/`.catch` — recursively. Until #4415 that needed
    // a second, separately-remembered call to `normalizeControlFlowRegions`
    // right here, and every consumer that took a `FlowParsed` without making
    // it held a half-parsed flow that looked finished.
    //
    // [#39282] Under the caller's REQUIRED posture: `at-rest` for a body already
    // published or stored (the arming of a package's or a stored row's flow, a
    // resumed run's recorded version), which is loaded past the rules of
    // `AT_REST_TOLERATED_RULES` with one finding per hit; `strict` for a body
    // being written or tried (a write door, `dryRun`), refused as `FlowSchema.parse`
    // refuses it. Either way a refusal throws the parse's own `ZodError`.
    const verdict = parseWithPosture(FlowSchema, converted, options.posture);
    if (!verdict.success) throw verdict.error;
    const parsed = verdict.data;

    // DAG cycle detection
    this.detectCycles(parsed);

    // ADR-0031 — validate structured control-flow constructs (loop bodies,
    // parallel branches, try/catch regions) are well-formed (single-entry/
    // single-exit, acyclic). Reject the malformed before it can run.
    validateControlFlow(parsed);

    return {
        parsed,
        storable: graftConditionEnvelopes(converted, parsed),
        notices,
        todos,
        findings: verdict.findings,
    };
}

/** The body of {@link AutomationEngine.unregisterFlow}, moved unedited; that method's docblock is its contract. */
export function unregisterFlow(this: Pick<FlowDefinitionsHost, 'flows' | 'isPackagedFlow' | 'packagedSubflowCallers' | 'refuseUnderReachingCallers' | 'withdrawFlow'>, name: string): void {
    const flow = this.flows.get(name);
    if (flow && this.isPackagedFlow(name)) {
        const callers = this.packagedSubflowCallers(name);
        if (callers.length > 0) this.refuseUnderReachingCallers(name, 'remove', callers, new Map());
    }
    this.withdrawFlow(name);
}

/** The body of {@link AutomationEngine.recordFlowRefusal}, moved unedited; that method's docblock is its contract. */
export function recordFlowRefusal(this: Pick<FlowDefinitionsHost, 'flows' | 'flowRefusals'>, name: string, error: unknown): void {
    if (this.flows.has(name)) return;
    const thrown = (error ?? {}) as { code?: unknown; message?: unknown };
    this.flowRefusals.set(name, {
        ...(typeof thrown.code === 'string' ? { code: thrown.code } : {}),
        message: typeof thrown.message === 'string' ? thrown.message : String(error),
    });
}

/**
 * One row of {@link AutomationEngine.getFlowRuntimeStates}: the contract's
 * `FlowRuntimeState`, plus the shadowing receipt the engine attaches (#11997).
 */
export type FlowRuntimeStateRow = FlowRuntimeState & {
    armedFrom?: FlowContender;
    shadowed?: FlowContender[];
};

function packageOf(packageId: string | undefined): { packageId?: string } {
    return packageId === undefined ? {} : { packageId };
}

/** The body of {@link AutomationEngine.getFlowRuntimeStates}; that method's docblock is its contract. */
export function getFlowRuntimeStates(this: Pick<FlowDefinitionsHost, 'resolveTriggerBinding' | 'flowShadowing' | 'describeUnboundReason' | 'isFlowEnabled' | 'boundFlowTriggers' | 'flowSlotName' | 'flowSlotPackage'> & { readonly flows: ReadonlyMap<string, FlowParsed> }): FlowRuntimeStateRow[] {
    return [...this.flows.keys()].map((name) => {
        const resolved = this.resolveTriggerBinding(name);
        // [#11997] Attach the shadowing receipt to the row an admin already
        // reads. This map holds ONE entry per bare name, so without these
        // two fields a displaced contender leaves no trace on this surface.
        const shadowing = this.flowShadowing.get(name);
        const unbound = this.describeUnboundReason(name, resolved);
        return {
            // [#31696] One row per slot, under the flow's own name: two
            // packages' flows of one name are two rows of that name.
            name: this.flowSlotName(name),
            // [ADR-0150 D4] The slot's package, so a reader that means one
            // package's flow of a name two packages hold picks its row by
            // `(packageId, name)`. Absent, not `undefined`-valued, on a slot
            // no package holds, as `reason` is below.
            ...packageOf(this.flowSlotPackage(name)),
            enabled: this.isFlowEnabled(name),
            bound: this.boundFlowTriggers.has(name),
            status: (this.flows.get(name) as { status?: string } | undefined)?.status,
            triggerType: resolved?.triggerType,
            object: resolved?.binding.object,
            // Absent, not `undefined`-valued: a row that is bound, disabled
            // or trigger-less has no reason to carry, and `reason: null` on
            // the wire would read as "we looked and found nothing".
            // [#23842] `unboundCause` rides the SAME spread, so the pair is
            // present together or absent together by construction.
            ...(unbound === undefined
                ? {}
                : { reason: unbound.reason, unboundCause: unbound.cause }),
            ...(shadowing
                ? { armedFrom: shadowing.armed, shadowed: shadowing.shadowed }
                : {}),
        };
    });
}

/** The body of {@link EnablementModule.describeUnboundReason}; that method's docblock is its contract. */
export function describeUnboundReason(
    this: Pick<FlowDefinitionsHost, 'isFlowEnabled' | 'boundFlowTriggers' | 'policyDisabledFlows' | 'subflowDeclinedFlows' | 'subflowNoticeDeclinedFlows' | 'subflowRegionDeclinedFlows' | 'subflowBranchDeclinedFlows' | 'subflowRetryDeclinedFlows' | 'triggers'>,
    name: string,
    resolved: { triggerType: string } | undefined,
): { reason: string; cause: FlowUnboundCause } | undefined {
    if (!resolved) return undefined; // manual / screen flow — nothing to bind
    if (!this.isFlowEnabled(name)) return undefined;
    if (this.boundFlowTriggers.has(name)) return undefined;
    const policyReason = this.policyDisabledFlows.get(name);
    if (policyReason !== undefined) return { reason: policyReason, cause: 'deployment_policy' };
    // [#20725, ADR-0126 §7.3] The arming gate declined it onto a disabled
    // packaged subflow — read from the record, for the policy line's
    // reason, and ahead of the trigger branches for the gate's: with the
    // child off, the trigger would not arm it either.
    const declined = this.subflowDeclinedFlows.get(name);
    if (declined !== undefined) return { reason: declined, cause: 'disabled_subflow' };
    // [#28840] The gate's save-notice half declined it: a `save_notice` runs
    // after a `subflow` / `map` node whose child can suspend. Its own cause,
    // for its own owner and remedy (the author moves the notice, or the child
    // stops suspending).
    const noticeDeclined = this.subflowNoticeDeclinedFlows.get(name);
    if (noticeDeclined !== undefined) return { reason: noticeDeclined, cause: 'notice_after_suspending_subflow' };
    // [#28897] The gate's region half declined it: a `subflow` / `map` node
    // inside a region body calls a child that can suspend, and the region
    // cannot carry the pause. Its own cause, for its own remedy (the author
    // moves the call onto the top-level graph, or the child stops suspending).
    // Read last, the gate's own order.
    const regionDeclined = this.subflowRegionDeclinedFlows.get(name);
    if (regionDeclined !== undefined) return { reason: regionDeclined, cause: 'suspending_subflow_in_region' };
    // [#38876] The gate's branch half declined it: a top-level `subflow` /
    // `map` whose child can suspend sits on a fan-out or earlier branch that
    // loses work when it parks. Its own cause, for its own remedy (the author
    // chains the branches, or the child stops suspending). The gate's order.
    const branchDeclined = this.subflowBranchDeclinedFlows.get(name);
    if (branchDeclined !== undefined) return { reason: branchDeclined, cause: 'suspending_subflow_on_branch' };
    // The gate's subflow-retry half declined it: it runs after a record change
    // and a `subflow` / `map` child of it retries an inline outbound call, so
    // the save would wait through the backoff ladder. Its own cause, for its
    // own remedy (the child drops the retry or makes the call durable).
    const retryDeclined = this.subflowRetryDeclinedFlows.get(name);
    if (retryDeclined !== undefined) return { reason: retryDeclined, cause: 'retried_callout_in_subflow' };
    return this.triggers.has(resolved.triggerType)
        ? {
            reason: `trigger '${resolved.triggerType}' is registered but binding failed — see earlier warnings`,
            cause: 'binding_failure',
        }
        : {
            reason: `no '${resolved.triggerType}' trigger is registered — add requires: ['triggers'] (record_change/schedule/time_relative/api ship in @objectstack/trigger-*)`,
            cause: 'missing_trigger',
        };
}

/** The body of {@link AutomationEngine.getTriggerBindingAudit}, moved unedited; that method's docblock is its contract. */
export function getTriggerBindingAudit(this: Pick<FlowDefinitionsHost, 'flows' | 'resolveTriggerBinding' | 'describeUnboundReason'>): Array<{ flowName: string; triggerType: string; reason: string }> {
    const audit: Array<{ flowName: string; triggerType: string; reason: string }> = [];
    for (const name of this.flows.keys()) {
        const resolved = this.resolveTriggerBinding(name);
        // [#18235] The eligibility rules (enabled, unbound, declares a
        // trigger) and the three-branch vocabulary both live in
        // `describeUnboundReason` now, so this audit and the status door
        // report the SAME sentence for the same flow by construction.
        const unbound = this.describeUnboundReason(name, resolved);
        if (unbound === undefined || !resolved) continue;
        audit.push({ flowName: name, triggerType: resolved.triggerType, reason: unbound.reason });
    }
    return audit;
}

/** The body of {@link AutomationEngine.rollbackFlow}, moved unedited; that method's docblock is its contract. */
export function rollbackFlow(this: Pick<FlowCatalogWriteHost, 'flowVersionHistory' | 'flows' | 'logger'>, name: string, version: number): void {
    const history = this.flowVersionHistory.get(name);
    if (!history) {
        throw new Error(`Flow '${name}' has no version history`);
    }
    const entry = history.find(h => h.version === version);
    if (!entry) {
        throw new Error(`Version ${version} not found for flow '${name}'`);
    }
    this.flows.set(name, entry.definition);
    this.logger.info(`Flow '${name}' rolled back to version ${version}`);
}

/** The body of {@link AutomationEngine.unregisterConnectorProvider}, moved unedited; that method's docblock is its contract. */
export function unregisterConnectorProvider(this: Pick<FlowDefinitionsHost, 'connectorProviders' | 'logger'>, providerKey: string): void {
    this.connectorProviders.delete(providerKey);
    this.logger.info(`Connector provider unregistered: ${providerKey}`);
}

/** The body of {@link AutomationEngine.withdrawFlow}; that method's docblock is its contract. */
export function withdrawFlow(this: Pick<FlowCatalogWriteHost, 'deactivateFlowTrigger' | 'flows' | 'flowStatusDisabled' | 'flowVersionHistory' | 'forgetFlow' | 'flowRefusals' | 'logger'>, name: string): void {
    this.deactivateFlowTrigger(name, true);
    this.flows.delete(name);
    // [ADR-0126 §7.2] `flowLedgerDisabled` is deliberately NOT cleared. It
    // mirrors a durable row, and unregistering a flow does not delete that
    // row — so dropping the projection here would silently re-arm a
    // disabled packaged flow the moment it was re-registered (a hot
    // reload, a Studio publish, the next boot pull), which is the one
    // thing the durable switch exists to prevent. The projection is a Set
    // of names; a genuinely deleted flow leaves one harmless string.
    this.flowStatusDisabled.delete(name);
    this.flowVersionHistory.delete(name);
    // [#17396] The policy refusal and the arming gate's declines are
    // dropped with the flow, unlike `flowLedgerDisabled` above; they are the
    // enablement module's records (#38905 item 7).
    this.forgetFlow(name);
    // [#23316] A withdrawal ends a refusal as it ends a registration: the
    // record's subject is gone. A host that withdraws BECAUSE it refused
    // records the refusal after this — see {@link recordFlowRefusal}.
    this.flowRefusals.delete(name);
    this.logger.info(`Flow unregistered: ${name}`);
}

/** The body of {@link AutomationEngine.hydrateFlowActivations}, moved unedited; that method's docblock is its contract. */
export async function hydrateFlowActivations(this: Pick<FlowDefinitionsHost, 'flowActivationStore' | 'flowLedgerDisabled' | 'flows' | 'activateFlowTrigger' | 'deactivateFlowTrigger' | 'rejudgeSubflowCallers' | 'flowSlotKeysOf'>): Promise<string[]> {
    if (!this.flowActivationStore) return [];
    const rows = await this.flowActivationStore.list();
    const disabled: string[] = [];
    // [ADR-0150 D4] The row's own package goes into the projection with the
    // name, so it switches off that package's flow of the name and no other
    // (`FlowActivationProjection.has`). [#31696] Every row is in before any
    // flow is judged, so a package's own row is read with the row naming no
    // package beside it, whichever the ledger lists first.
    for (const row of rows) {
        if (row.active) this.flowLedgerDisabled.delete(row.name, row.packageId);
        else this.flowLedgerDisabled.add(row.name, row.packageId);
    }
    for (const row of rows) {
        if (row.active) continue;
        // Only a flow this engine actually holds can be unbound; a row for
        // a flow this deployment does not ship is kept in the projection
        // (it costs one string, and the flow may be registered later by a
        // hot reload) but has nothing to disarm now — nor has a row of
        // another package than the one that ships the name now.
        // [#31696] Each slot of the name is asked for itself: a row of one
        // package switches off that package's flow of the name only.
        for (const key of this.flowSlotKeysOf(row.name)) {
            if (this.flows.has(key) && this.flowLedgerDisabled.has(key) && !disabled.includes(key)) {
                this.deactivateFlowTrigger(key, true);
                disabled.push(key);
            }
        }
    }
    // [#20725, ADR-0126 §7.3] The callers of what the ledger just switched
    // off go back to the arming gate. On a stock boot none is armed yet
    // (the trigger plugins register at kernel:ready, and the gate judges
    // them then), so this changes nothing there; a host whose trigger was
    // registered before the pull would otherwise keep a caller armed onto
    // a subflow this read has just switched off.
    // [#34655, ADR-0126 §4 amendment] A row switching a flow ON matters when
    // its package ships it off (`defaultActive: false`): the pull registered
    // it unarmed, and only this read says an administrator turned it on. A
    // host whose trigger was registered before the pull would otherwise keep
    // it unarmed for the life of the process. Through the arming gate, which
    // is idempotent and still declines a flow its status disarms.
    const switchedOn: string[] = [];
    for (const row of rows) {
        if (!row.active) continue;
        for (const key of this.flowSlotKeysOf(row.name)) {
            if (!this.flows.has(key) || this.flowLedgerDisabled.has(key) || switchedOn.includes(key)) continue;
            this.activateFlowTrigger(key);
            switchedOn.push(key);
        }
    }
    for (const name of disabled) this.rejudgeSubflowCallers(name);
    for (const name of switchedOn) this.rejudgeSubflowCallers(name);
    return disabled;
}

/**
 * [ADR-0126 §7.2] Read the ledger again after another replica may have written
 * it, and make the running flows agree with it: a flow it now switches off is
 * unbound, one it now switches on goes to the arming gate, and the callers of
 * each go back to that gate, as a switch thrown here does (`toggleFlow`). A
 * flow whose answer did not move is not touched, so a read that finds nothing
 * new stops and starts no trigger.
 *
 * The §7.3 guards are not asked: the replica that took the switch asked them,
 * and this one follows the stored row. `attached` is asked once the rows are
 * read: a replica that is shutting down arms nothing.
 */
export async function refreshFlowActivations(this: Pick<FlowDefinitionsHost, 'flowActivationStore' | 'flowLedgerDisabled' | 'flows' | 'activateFlowTrigger' | 'deactivateFlowTrigger' | 'rejudgeSubflowCallers' | 'logger'>, attached: () => boolean): Promise<void> {
    if (!this.flowActivationStore) return;
    const rows = await this.flowActivationStore.list();
    if (!attached()) return;
    const keys = [...this.flows.keys()];
    const wasOff = new Set(keys.filter((key) => this.flowLedgerDisabled.has(key)));
    this.flowLedgerDisabled.replace(rows);
    const off = keys.filter((key) => !wasOff.has(key) && this.flowLedgerDisabled.has(key));
    const on = keys.filter((key) => wasOff.has(key) && !this.flowLedgerDisabled.has(key));
    for (const key of off) this.deactivateFlowTrigger(key, true);
    for (const key of on) this.activateFlowTrigger(key);
    for (const key of [...off, ...on]) this.rejudgeSubflowCallers(key);
    if (off.length > 0 || on.length > 0) {
        this.logger.info('[Automation] packaged flows were switched on or off on another replica; this one now agrees.', {
            ...(off.length > 0 ? { switchedOff: off } : {}),
            ...(on.length > 0 ? { switchedOn: on } : {}),
        });
    }
}

/**
 * [#26474] The ledger write's options for one toggle's `caller`: the caller's
 * id under an elevated system context, or nothing at all.
 *
 * Only `userId` is read, so a caller object that carries positions,
 * permissions or a tenant contributes none of them: the contract's `caller` is
 * attribution only, and the door has already judged the caller's authority.
 * No id means no options, so the store writes under its own system context and
 * the row names nobody, which is true of it.
 *
 * [ruling 6271152775] The context names the person and carries no
 * `positions` / `permissions`. `isSystem` alone authorizes the write; the
 * arrays matter only to a consumer that reads as the named person (a
 * `runAs:'user'` hook the write fires, a rule message's reader), and such a
 * consumer keeps carried arrays verbatim, even empty ones (the member
 * baseline), and resolves the person's own grants only when none are carried.
 * An activation row belongs to no organization and the caller names none, so
 * the context carries no `tenantId`: such a consumer resolves the person's
 * organization-less envelope: each of the person's memberships still lends
 * its role name as a position, but no position or permission-set grant stored
 * for an organization applies (what a role confers stays inside its own
 * organization), the person is alone as peer, and platform standing applies
 * where the person holds it.
 */
function flowActivationWriteOptions(caller: Pick<AutomationContext, 'userId'> | undefined): MetadataActivationWriteOptions | undefined {
    const userId = caller?.userId;
    if (typeof userId !== 'string' || userId === '') return undefined;
    return { context: { isSystem: true, userId } };
}

/** The body of {@link AutomationEngine.toggleFlow}; that method's docblock is its contract. */
export async function toggleFlow(this: Pick<FlowDefinitionsHost, 'flows' | 'refuseCustomerAuthoredToggle' | 'flowStatusDisabled' | 'packagedFlowOwner' | 'refuseEnableOntoDisabledSubflow' | 'packagedSubflowCallers' | 'isFlowEnabled' | 'parkedRunsOf' | 'refuseUnderReachingCallers' | 'flowActivationStore' | 'logger' | 'flowLedgerDisabled' | 'activateFlowTrigger' | 'deactivateFlowTrigger' | 'rejudgeSubflowCallers' | 'flowSlotName' | 'isSharedFlowKey' | 'announceFlowSwitch'>, name: string, enabled: boolean, caller?: Pick<AutomationContext, 'userId'>): Promise<void> {
    const flow = this.flows.get(name);
    if (!flow) {
        throw new Error(`Flow '${name}' not found`);
    }

    // [#20726, ADR-0126 §7.2] FIRST, ahead of both §7.3 guards: a flow no
    // package ships is not this door's to switch in either direction, so
    // neither guard's question arises, the disable guard's run-store read
    // is never awaited for it, and the refusal lands before the ledger
    // write and before any in-process change — with a ledger attached or
    // in the degraded mode without one. Nothing half-flips.
    this.refuseCustomerAuthoredToggle(name, enabled);
    // [ADR-0126 §7.2] Second, and still before anything is written: switching
    // ON a packaged flow whose definition's `status` disarms it. The switch
    // moves only the LEDGER bit and a status is the author's
    // ({@link EnablementModule.isFlowEnabled} composes the two, neither
    // overrides the other), so the write would land and leave the flow exactly
    // as off as it was, while the caller was told it is on. Refused instead,
    // naming the one step that arms it. The verdict is `flowStatusDisabled`,
    // the dimension `registerFlow` records, never a second reading of the
    // status values. Switching such a flow OFF is not refused: it records the
    // installation's choice, which still holds when a later definition ships
    // the flow active.
    if (enabled && this.flowStatusDisabled.get(name) === true) {
        const status = String((flow as { status?: unknown }).status);
        throw Object.assign(
            new Error(
                `Flow '${this.flowSlotName(name)}' cannot be enabled through this switch: its definition's status ` +
                    `is '${status}', which keeps it off. This switch never changes a definition's status; ` +
                    `publish the flow with status 'active' (for a package that is read-only here, that takes a ` +
                    `package version that ships it active). Nothing was changed.`,
            ),
            { code: 'RESOURCE_CONFLICT', status: 409 },
        );
    }
    // Past the provenance refusal the loader's set names a package, and the ledger row
    // is attributed to exactly that one — read with the verdict, so the
    // run-store await below cannot separate the two.
    const packageOwner = this.packagedFlowOwner(name) as string;
    // [#31696] `name` is the flow's slot key; the ledger row names the flow.
    const flowName = this.flowSlotName(name);

    // [ADR-0126 §7.3] The subflow guard runs in BOTH directions, because
    // a subflow pair breaks from either end. Disabling a child breaks the
    // callers that still reach it — armed, or holding a parked run;
    // re-arming a caller whose child is off breaks the caller itself, at
    // its subflow node, on the child's refusal. Arming a flow never breaks
    // the flows that call IT, so enabling a child is not guarded by its
    // callers.
    if (enabled) {
        this.refuseEnableOntoDisabledSubflow(name);
    } else {
        // A switched-off caller guards only while it holds a parked run,
        // so only then are the run stores read — and only that read is
        // awaited: every other disable flips exactly as it did before,
        // synchronously up to its durable write. A store that cannot be
        // listed throws out of `parkedRunsOf` and nothing is written.
        const callers = this.packagedSubflowCallers(name);
        const switchedOff = callers.filter((c) => !this.isFlowEnabled(c));
        const parked = switchedOff.length > 0
            ? await this.parkedRunsOf(new Set(switchedOff))
            : new Map<string, string[]>();
        this.refuseUnderReachingCallers(name, 'disable', callers, parked);
    }

    // The durable row FIRST. A store that throws aborts the flip with
    // nothing changed in process, so the engine never reports an
    // activation state the ledger does not carry.
    // [ADR-0150 D4, #31696] The row is addressed by `(package, name)`. While
    // the package is the name's one holder, a row naming no package is its
    // switch, and this write takes that row over; under two holders it is
    // neither's, and stays as it is.
    const shared = this.isSharedFlowKey(name);
    if (this.flowActivationStore) {
        await this.flowActivationStore.setActive({
            name: flowName,
            // [#20761] The package the LOADER's set names, never the
            // definition's stamps — so no row is attributed to a package
            // from an authoring door. Read once, up top, with the verdict.
            packageId: packageOwner,
            active: enabled,
        }, { ...flowActivationWriteOptions(caller), ...(shared ? {} : { adoptPackageless: true }) });
        this.announceFlowSwitch();
    } else {
        // Degrading to in-process is a legitimate mode for a host with no
        // ObjectQL — degrading to it while REPORTING durability is not
        // (the posture this package already takes for suspended runs).
        // Note the leak commit 02b41232d measured is closed by the route's authority gate,
        // not by durability, so this degraded mode is not that leak.
        this.logger.warn(
            `[Automation] flow '${name}' ${enabled ? 'enabled' : 'disabled'} IN PROCESS ONLY — no activation ledger is ` +
            `attached (sys_metadata_activation), so this flip will NOT survive a restart.`,
        );
    }

    // [ADR-0150 D4] Under the same `(package, name)` the durable row names. A
    // row that named no package bound to this one holder, and the write above
    // is now that holder's row, so it goes too.
    // [#31696] Not under a name two packages hold: there the row naming no
    // package is neither holder's row.
    if (!shared) this.flowLedgerDisabled.delete(flowName);
    if (enabled) this.flowLedgerDisabled.delete(flowName, packageOwner);
    else this.flowLedgerDisabled.add(flowName, packageOwner);

    this.logger.info(`Flow '${name}' ${enabled ? 'enabled' : 'disabled'}`);
    // A disabled flow should stop receiving trigger events; a re-enabled one
    // should resume. execute() also guards disabled flows, but unbinding
    // avoids firing the trigger (and its event-source subscription) at all.
    // Re-enabling moves only the LEDGER bit. A flow whose `status` disables
    // it never reaches here enabled (refused above); `activateFlowTrigger`'s
    // enablement gate still declines any flow that may not run.
    if (enabled) {
        this.activateFlowTrigger(name);
    } else {
        this.deactivateFlowTrigger(name, true);
    }
    // [#20725, ADR-0126 §7.3] Enabling a subflow arms the packaged callers
    // the gate declined onto it — through the gate, which still declines
    // one held back by ANOTHER disabled subflow. (Disabling it re-judges
    // nothing that the guard above let through: an armed caller refuses
    // the disable.)
    this.rejudgeSubflowCallers(name);
}
