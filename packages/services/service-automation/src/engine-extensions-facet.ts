// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38667] The Plugin Extension API: trigger bindings and activation, connectors and their providers, the resolvers a host attaches, and the node-type vocabulary: the bodies of
 * `resolveTriggerBinding`, `activateFlowTrigger`, `triggerRun`,
 * `deactivateFlowTrigger`, `getActiveTriggerBindings`,
 * `assertSameOriginOrFree`, `connectorInstance`, `resolveConnectorAction`,
 * `resolveConnectorActionInputSchema`, `resolveConnectorActionEffect`,
 * `organizationLocale`, `getConnectorOrigin`, `getConnectorDegradedReason`,
 * `getConnectorDegradedHold`, `registerConnectorProvider`,
 * `unregisterConnectorProvider`, `getRegisteredConnectorProviders`,
 * `getConnectorDescriptors`, `getRegisteredNodeTypes`, `getActionDescriptors`,
 * `getRegisteredTriggerTypes`, `knownNodeTypes`, `getUnknownNodeTypeAudit`,
 * `sealNodeTypeVocabulary`, `getSealedNodeTypeVocabulary`,
 * `warnUnknownNodeTypes`
 * moved out of `engine.ts` whole.
 *
 * A MOVE, not a redesign. {@link ExtensionsFacet} is a stateless facet of
 * `AutomationEngine`: each static method of it is the body of the
 * `AutomationEngine` method of the same name exactly as it stood, not
 * re-indented, not formatted, not edited, with a `this` parameter added when
 * the body reads the engine. The method stays on the class as a one-call stub
 * with its signature, so the published declaration, an instance spy and a
 * subclass override are what they were. A public method keeps its docblock on
 * the class, the contract; a private method's docblock moved here with its
 * body. The state stays on `AutomationEngine`.
 *
 * The bodies reach the engine through {@link ExtensionsHost}: exactly the
 * `AutomationEngine` members they read, private ones included. Every stub
 * hands its body, by a `.call`, the same host: `extensionsHost` in
 * `engine-facet-hosts.ts`, built once per engine by the class's static block.
 * Methods go as closures that call them on the engine at call time, so a spy
 * or a subclass override is still the one reached; fields go as getters, read
 * when the body reads them, and a field a body assigns also goes with a setter
 * that assigns it on the engine.
 *
 * The module imports `engine.ts` for types only, so the two modules form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import { type ActionDescriptor, FLOW_STRUCTURAL_NODE_TYPES } from '@objectstack/spec/automation';
import type { AutomationContext, AutomationResult } from '@objectstack/spec/contracts';
import { scheduledWorkDisabledReason } from '@objectstack/types';
import type {
    ConnectorActionEffect,
    ConnectorProviderFactory,
    ConnectorOrigin,
    ConnectorDescriptor,
} from '@objectstack/spec/integration';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';
import { assertSameOriginOrFree } from './plugin-extension-api.js';
import { registerConnectorProvider, unregisterConnectorProvider } from './flow-definitions.js';
import { isSlotKeySpelling, qualifiedFlowKey } from './flow-slots.js';
import type {
    FlowTriggerBinding,
    ConnectorActionHandler,
    RegisteredConnector,
    ConnectorHold,
} from './engine-extension-contracts.js';
import type { UnknownNodeTypeAuditEntry } from './engine-run-log.js';
import { isTimeTriggeredKind } from './engine-registration.js';
import type { AutomationEngine } from './engine.js';
import type { DispatchModule } from './engine-dispatch.js';

/**
 * The `AutomationEngine` members the bodies of {@link ExtensionsFacet} read — every one
 * of them, and no other. Each is typed AS the class member (an indexed access
 * on the class), so a change to a member's signature on the class is a change
 * here too. `readonly` members are the getters; the others are fields a body
 * assigns.
 */
export interface ExtensionsHost {
    readonly actionDescriptors: AutomationEngine['actionDescriptors'];
    readonly boundFlowTriggers: AutomationEngine['boundFlowTriggers'];
    readonly connectorInstance: AutomationEngine['connectorInstance'];
    readonly connectorProviders: AutomationEngine['connectorProviders'];
    readonly connectors: AutomationEngine['connectors'];
    readonly credentialHandleProviders: AutomationEngine['credentialHandleProviders'];
    readonly declineOntoBranchSuspendingCall: AutomationEngine['declineOntoBranchSuspendingCall'];
    readonly declineOntoDisabledSubflows: AutomationEngine['declineOntoDisabledSubflows'];
    readonly declineOntoRegionSuspendingCall: AutomationEngine['declineOntoRegionSuspendingCall'];
    readonly declineOntoSubflowRetriedCallout: AutomationEngine['declineOntoSubflowRetriedCallout'];
    readonly declineOntoSuspendingSubflowNotice: AutomationEngine['declineOntoSuspendingSubflowNotice'];
    readonly deriveTriggerBinding: AutomationEngine['deriveTriggerBinding'];
    readonly disabledHolderDispatchSaid: AutomationEngine['disabledHolderDispatchSaid'];
    readonly execute: AutomationEngine['execute'];
    readonly executeKey: AutomationEngine['executeKey'];
    readonly flowKeyNow: AutomationEngine['flowKeyNow'];
    readonly flowRefusals: AutomationEngine['flowRefusals'];
    readonly flowSlotName: AutomationEngine['flowSlotName'];
    readonly flowSlots: AutomationEngine['flowSlots'];
    readonly flows: AutomationEngine['flows'];
    readonly getUnknownNodeTypeAudit: AutomationEngine['getUnknownNodeTypeAudit'];
    readonly isDisabledHolderSlot: AutomationEngine['isDisabledHolderSlot'];
    readonly isFlowEnabled: AutomationEngine['isFlowEnabled'];
    readonly knownNodeTypes: AutomationEngine['knownNodeTypes'];
    readonly logger: AutomationEngine['logger'];
    readonly loneSharedFlowKey: AutomationEngine['loneSharedFlowKey'];
    readonly nodeExecutors: AutomationEngine['nodeExecutors'];
    nodeTypeVocabularySealed: AutomationEngine['nodeTypeVocabularySealed'];
    readonly organizationLocaleResolver: AutomationEngine['organizationLocaleResolver'];
    readonly policyDisabledFlows: AutomationEngine['policyDisabledFlows'];
    readonly readScheduledWorkPolicy: DispatchModule['readScheduledWorkPolicy'];
    readonly resolveTriggerBinding: AutomationEngine['resolveTriggerBinding'];
    readonly settleFlowName: AutomationEngine['settleFlowName'];
    readonly sharedSlotTriggerWarned: AutomationEngine['sharedSlotTriggerWarned'];
    readonly triggerRun: AutomationEngine['triggerRun'];
    readonly triggers: AutomationEngine['triggers'];
    readonly unknownNodeTypes: AutomationEngine['unknownNodeTypes'];
    readonly warnUnknownNodeTypes: AutomationEngine['warnUnknownNodeTypes'];
}

/** The bodies of the "The Plugin Extension API" members of `AutomationEngine`: a stateless facet, called by the class's stubs. */
export class ExtensionsFacet {
    /**
     * Derive a flow's trigger binding from its `start` node, or `undefined` if
     * the flow has no auto-trigger (manual / screen). The convention —
     * established by the showcase flows — is that the start node carries the
     * trigger details in its `config`: `{ objectName, triggerType, condition }`
     * for record-change, or a `schedule` descriptor for time-based flows.
     *
     * [#14328] WHICH KIND a flow asks for is not decided here: it is
     * {@link resolveFlowTriggerKind}'s answer, the one `@objectstack/spec`
     * export that `defineStack`'s trigger-capability refusal and
     * `@objectstack/lint`'s `validate-flow-trigger-readiness` already read.
     * This method keeps only the per-kind BINDING construction — which start-node
     * fields each trigger needs. Before #14328 the chain was hand-kept here in
     * parallel with the spec one, and nothing pinned them together: a branch
     * added on one side left `defineStack` accepting a stack the runtime leaves
     * inert, or refusing one it would arm. Now `getTriggerBindingAudit` and the
     * boot banner name the kind authoring named, by construction.
     */
    static resolveTriggerBinding(
        this: Pick<ExtensionsHost, 'deriveTriggerBinding' | 'flows'>,
        flowName: string,
    ): { triggerType: string; binding: FlowTriggerBinding } | undefined {
        const flow = this.flows.get(flowName);
        if (!flow) return undefined;
        return this.deriveTriggerBinding(flowName, flow);
    }

    /**
     * Bind a flow to its matching registered trigger (idempotent). No-op when
     * the flow may not run ({@link isFlowEnabled}), when it has no trigger
     * binding, or when no trigger is registered for its type yet —
     * {@link registerTrigger} re-attempts activation when one arrives.
     */
    static activateFlowTrigger(this: Pick<ExtensionsHost, 'boundFlowTriggers' | 'declineOntoBranchSuspendingCall' | 'declineOntoDisabledSubflows' | 'declineOntoRegionSuspendingCall' | 'declineOntoSubflowRetriedCallout' | 'declineOntoSuspendingSubflowNotice' | 'flowRefusals' | 'flowSlotName' | 'isFlowEnabled' | 'logger' | 'loneSharedFlowKey' | 'policyDisabledFlows' | 'readScheduledWorkPolicy' | 'resolveTriggerBinding' | 'sharedSlotTriggerWarned' | 'triggerRun' | 'triggers'>, flowName: string): void {
        if (this.boundFlowTriggers.has(flowName)) return;
        // [ADR-0126 §7.2] THE enablement gate for arming — here, at the one
        // point every arming path crosses, and not in its callers. A flow
        // either disable dimension switches off (the activation ledger, or an
        // `obsolete` / `invalid` status) is never handed to a trigger, whichever
        // path asks: {@link registerFlow} (boot pull, publish, hot reload),
        // {@link registerTrigger}, the enable half of {@link toggleFlow}, and
        // any path added later.
        //
        // Why it cannot live in the callers: `registerTrigger` runs when a
        // trigger plugin registers at `kernel:ready`, AFTER `start()` pulled
        // the flows and {@link hydrateFlowActivations} unbound the switched-off
        // ones. While only `registerFlow` asked, that later registration
        // re-armed every one of them on every cold boot — `/_status` reported a
        // disabled flow `bound: true`, and each matching event fired a run
        // `execute()` then refused.
        //
        // Silent on purpose: an unarmed disabled flow is the state the switch
        // exists to produce, the host's hydration line already named it, and
        // `getFlowRuntimeStates()` reports it `enabled: false`. Ahead of the
        // scheduled-work policy gate below for the same reason — a flow that
        // may not run has no policy refusal to record.
        if (!this.isFlowEnabled(flowName)) return;
        const resolved = this.resolveTriggerBinding(flowName);
        if (!resolved) return;
        // [ADR-0150 D4, #31696] A trigger binds a slot by its key and fires
        // that slot ({@link triggerRun}). The one slot of a name the registry
        // holds under two packages (the other's body refused, M1) still holds
        // the bare key, which would read as the name's one holder: it is not
        // armed, behind this warning, and runs when called by its package.
        // [#33893] Both served ({@link loneSharedFlowKey}): beside a disabled
        // co-holder the slot is the name's one served holder, filed under its
        // qualified key, and is armed; the warning names no refused body.
        // Filed under its qualified key, it is declined only once another
        // package's body of the name was refused (recorded): a co-holder the
        // re-sync has not registered yet is no refusal.
        const slotName = this.flowSlotName(flowName);
        if (this.loneSharedFlowKey(slotName) === flowName && (flowName === slotName || this.flowRefusals.has(slotName))) {
            if (!this.sharedSlotTriggerWarned.has(flowName)) {
                this.sharedSlotTriggerWarned.add(flowName);
                this.logger.warn(
                    `Flow '${flowName}' is registered but NOT armed on trigger '${resolved.triggerType}' — another `
                        + `package holds a flow named '${this.flowSlotName(flowName)}' whose body was refused, so this `
                        + 'flow holds the bare name it cannot be addressed by. It runs when called by its package.',
                    { flow: this.flowSlotName(flowName), slot: flowName, triggerType: resolved.triggerType },
                );
            }
            return;
        }
        // [#17396] The deployment gate, read HERE rather than only inside the
        // trigger. The trigger has its own copy of this gate and throws, which
        // is what protects a host that binds without this engine — but a
        // refusal that arrives as a THROW can only be reported through this
        // method's catch, and that catch says "Failed to bind", which is the
        // one thing ruled item 6 forbids this state from reading as. Asking the
        // policy before `start()` keeps the two apart at the source: nothing is
        // called, nothing throws, nothing is logged as a failure.
        //
        // ⚠️ AHEAD of the trigger lookup, deliberately. With the switch off,
        // registering the missing trigger would change nothing, so reporting
        // "no 'schedule' trigger is registered — add requires: ['triggers']"
        // hands the operator a remedy that cannot work. The switch outranks it
        // because it is the fact that decides the outcome.
        //
        // ⛔ The POLICY is not cached — the resolver reads `process.env` live,
        // so a host that rebinds after changing the environment (the CLI's
        // `--fresh` harness, a test flipping the switch between kernels in one
        // process) sees the value current at the bind. [#19834] A per-kernel
        // `scheduledWorkPolicy` option replaces that read for this engine only;
        // a resolver given there is likewise called at each bind. What IS recorded is the
        // REFUSAL, on {@link policyDisabledFlows}, and that is the difference
        // between the two: see its own docblock for why the audit must read
        // what happened rather than re-derive it from an environment that may
        // have moved since.
        //
        // The policy is read only for a time-triggered kind, as before: a
        // record-change or api flow never asks it.
        const policy = isTimeTriggeredKind(resolved.triggerType) ? this.readScheduledWorkPolicy() : undefined;
        if (policy !== undefined && !policy.enabled) {
            // [#21110] The sentence comes from the SAME reading that refused —
            // the host's own reason when its per-kernel policy carries one, else
            // the deployment sentence — and the bind log, the audit and the
            // `/_status` row all read this one recorded value.
            const reason = scheduledWorkDisabledReason(policy);
            if (this.policyDisabledFlows.get(flowName) !== reason) {
                this.policyDisabledFlows.set(flowName, reason);
                // Said once per flow while it stays refused for the same
                // reason, at `info`, for the reason the trigger's own refusal
                // records: this is the DEFAULT state of every deployment and the
                // deployment declared it, so nothing is wrong and nothing looks
                // normal-but-broken. The structured channel is the audit below,
                // which the `kernel:bootstrapped` hook and the CLI startup
                // summary read.
                this.logger.info(
                    `Flow '${flowName}' is not armed on trigger '${resolved.triggerType}' — ${reason}`,
                );
            }
            // [#25235] A refusal on purpose disarms what a previous kernel left
            // armed — see {@link FlowTrigger.release}. On every pass, not once:
            // the trigger may register after the flow, and a cancel by name of
            // an already-disarmed job changes nothing.
            const refusing = this.triggers.get(resolved.triggerType);
            if (refusing && typeof refusing.release === 'function') {
                try {
                    refusing.release(flowName);
                } catch (err) {
                    this.logger.warn(
                        `Flow '${flowName}' is not armed on trigger '${resolved.triggerType}', and disarming what ` +
                            `an earlier start left armed for it failed. The failure is in this record's meta.`,
                        describeThrownForLog(err),
                    );
                }
            }
            return;
        }
        // Past the gate the refusal no longer describes this flow: either it
        // binds below, or it fails/waits for its trigger with a reason of its
        // own. Cleared BEFORE the trigger lookup so a flow whose trigger has
        // not arrived yet is reported as waiting for a trigger, not as
        // policy-disabled — with the switch on, the missing trigger really is
        // the reason.
        this.policyDisabledFlows.delete(flowName);
        // [#20725, ADR-0126 §7.3] The subflow half of the same gate: a PACKAGED
        // flow is not armed while a packaged subflow it calls is disabled —
        // armed, it would fail at its subflow node on the child's refusal, the
        // late, inexplicable failure §7.3 exists to prevent. Here rather than
        // in the callers for this gate's own reason: every arming path —
        // create, republish, upgrade, hot reload, the kernel:ready trigger
        // registration, the enable toggle — crosses this line, so none of them
        // can arm onto a disabled child and none can forget to ask.
        //
        // ⛔ A DECLINE, never a refusal: `registerFlow` still registers, so a
        // boot or an upgrade never fails on an installation's choice. The flow
        // stays unarmed, `/_status` says why ({@link describeUnboundReason}),
        // and it is armed the moment its subflow is enabled
        // ({@link rejudgeSubflowCallers}). Ahead of the trigger lookup for the
        // policy gate's reason: with the child off, registering the missing
        // trigger would change nothing, so "no trigger registered" would name
        // a remedy that cannot work.
        if (this.declineOntoDisabledSubflows(flowName, resolved.triggerType)) return;
        // [#28840] The save-notice half, a decline for the same reasons: a
        // `save_notice` after a `subflow` / `map` node whose child can suspend
        // is refused by name when the suspended run resumes, after the write
        // answered, and a decision that resumes it is stranded. The flow parse
        // cannot see the child (#28806), which may register after this flow,
        // so the gate asks here and {@link rejudgeSubflowCallers} asks again
        // when the child arrives or changes.
        if (this.declineOntoSuspendingSubflowNotice(flowName, resolved.triggerType)) return;
        // [#28897] The region half, a decline for the same reasons: a region
        // body cannot carry a durable pause, so a region-nested `subflow` /
        // `map` whose child suspends fails the run at the region boundary
        // (`region-suspension-refusal.ts`), the first time that child
        // suspends. That refusal stays as the second door; this is the first.
        // Last of the halves, and {@link describeUnboundReason} reads the
        // records in the same order, so a record an earlier half's decline
        // left unasked is never the one reported.
        if (this.declineOntoRegionSuspendingCall(flowName, resolved.triggerType)) return;
        // [#38876] The branch half, a decline for the same reasons: a
        // top-level `subflow` / `map` whose child suspends, on a fan-out beside
        // another pausing branch or on a branch taken before later edges, loses
        // work when it parks; the run-time door (`branch-suspension-refusal.ts`)
        // fails such a run after its requests opened. The spec's pause readings,
        // asked with the child in hand. After the region half, and
        // {@link describeUnboundReason} reads its record after the region's.
        if (this.declineOntoBranchSuspendingCall(flowName, resolved.triggerType)) return;
        // The subflow-retry half, a decline for the same reasons: an
        // after-record-change run waits for its `subflow` / `map` children, so
        // an inline outbound call a child retries holds the save through the
        // backoff ladder (ruling 6810500711, letter D). The after-save judge
        // refuses that shape in the flow's own graph at registration; it cannot
        // see the child, which may register after this flow. Last, and
        // {@link describeUnboundReason} reads its record last.
        if (this.declineOntoSubflowRetriedCallout(flowName, resolved.triggerType)) return;
        const trigger = this.triggers.get(resolved.triggerType);
        if (!trigger) return;
        try {
            // A trigger-fired run's result must not vanish (2026-07-17 eval:
            // a failing record-change flow produced zero output — the failure
            // lived only in the run-history row). Condition-skipped runs stay
            // quiet (execute() already debug-logs them — they are high-frequency).
            //
            // #6587 — `result.error` is the envelope field that carries a
            // failing node's / driver's text VERBATIM (#5912 left it that way
            // on purpose), so foreign newlines reach this message second-hand;
            // it goes to the structured slot — the identical class as
            // `bubbleToParent`'s envelope branch, on the fired-run path. See
            // `forgetSuspendedRun`'s catch for the full mechanism (#6299).
            //
            // #4632 verdict: stays `error`, on its own reasoning rather than
            // inertia. This is the fire-and-forget path: NO caller holds this
            // result envelope, so after the failure the system looks normal
            // from the outside — the triggering event was handled and nothing
            // retries the run — while the flow's declared effects never
            // landed; the only other trace is the passive run-history row.
            // That stderr also survives the CLI's boot-quiet stdout window is
            // stream mechanics, not the verdict.
            //
            // [ADR-0126 §7.2] The line states only what happened. Two kinds of
            // `execute()` answer are not a failed run:
            //   - `FLOW_DISABLED`: the flow was switched off after the trigger
            //     took the event — an event in flight at the switch-off, or a
            //     trigger whose `stop()` failed. The refusal IS the switch
            //     working, so it is said at `info`, never as an `error` that
            //     reads as a production failure. The enablement gate above
            //     keeps a disabled flow from being armed at all, so this is the
            //     residue, not the steady state.
            //   - every other never-dispatched exit (a `code` or a missing
            //     flow, and no `status`): no node ran, so the line claims no
            //     run-history row. Only a run that dispatched and failed
            //     carries `status: 'failed'` — the verdict that exit also wrote
            //     to the run history.
            const run = this.triggerRun(flowName);
            trigger.start(resolved.binding, (ctx: AutomationContext) =>
                run(ctx).then((result) => {
                    if (result === undefined) return;
                    if (result.success) return;
                    if (result.code === 'FLOW_DISABLED') {
                        this.logger.info(
                            `Trigger '${resolved.triggerType}' fired flow '${flowName}', which is disabled — the ` +
                                `run was refused before it started, nothing ran, and no run-history row records ` +
                                `it. The refusal is in this record's meta.`,
                            { error: result.error },
                        );
                        return;
                    }
                    this.logger.error(
                        `Trigger-fired run of flow '${flowName}' failed (trigger '${resolved.triggerType}') — ` +
                            `no caller holds this result and nothing retries the run; ` +
                            (result.status === 'failed'
                                ? `the terminal failure is recorded in the flow's run history, and the run's ` +
                                  `failure envelope is in this record's meta.`
                                : `it was refused before it dispatched, and the refusal envelope is in this ` +
                                  `record's meta.`),
                        undefined,
                        { error: result.error ?? 'unknown error' },
                    );
                }),
            );
            this.boundFlowTriggers.set(flowName, resolved.triggerType);
            this.logger.info(`Flow '${flowName}' bound to trigger '${resolved.triggerType}'`);
        } catch (err) {
            // #6499 — plugin-supplied thrown text (`FlowTrigger.start`) to the
            // structured slot; see `forgetSuspendedRun`'s catch above for the
            // full mechanism (#6299).
            //
            // #4632 verdict: FUNCTIONAL — stays `warn`: "a trigger is not
            // armed" is the rule's own canonical `warn` example. The flow is
            // visibly smaller than declared (its runs never appear), and the
            // kernel:bootstrapped binding audit re-reports every unbound
            // triggered flow.
            this.logger.warn(
                `Failed to bind flow '${flowName}' to trigger '${resolved.triggerType}' — the flow stays ` +
                    `registered but will NOT fire on this trigger until the flow or the trigger is ` +
                    `re-registered. The trigger's own failure is in this record's meta.`,
                describeThrownForLog(err),
            );
        }
    }

    /**
     * [ADR-0150 D4, #31696] The run a trigger armed under `armedKey` fires:
     * the slot it armed, at whatever key the slot holds now, never the bare
     * name re-resolved. A slot whose key moved and whose old binding was
     * released (an event the trigger took before the release landed) fires
     * nothing (`undefined`): the binding under its new key fires it once. A
     * slot of an unshared name runs through {@link execute}, as before.
     *
     * [ADR-0150 D3, #33748; seat ruling 6884403301, amendment 3] A slot whose
     * package is disabled is not dispatched: no flow, no run, never another
     * slot's. Asked when the trigger fires, not when it was armed: a runtime
     * disable leaves the slot armed (a disable is reversible and moves no key,
     * amendment 7), so the slot dispatches again the moment its package is
     * enabled, with no re-arm. [#33905] The same for the slot of a name one
     * package holds (ADR-0150 D3: a disabled package holds no name), which the
     * re-sync of the disable withdraws on the normal path; a package-less slot
     * is no package's, and runs as before.
     */
    static triggerRun(this: Pick<ExtensionsHost, 'boundFlowTriggers' | 'disabledHolderDispatchSaid' | 'execute' | 'executeKey' | 'flowKeyNow' | 'flowSlots' | 'isDisabledHolderSlot' | 'logger' | 'settleFlowName'>, armedKey: string): (ctx: AutomationContext) => Promise<AutomationResult | undefined> {
        const slot = this.flowSlots.slot(armedKey);
        return async (ctx) => {
            let key = slot ? this.flowSlots.keyOf(slot.name, slot.packageId) : armedKey;
            if (key === undefined && !isSlotKeySpelling(armedKey)) return this.execute(armedKey, ctx);
            if (key === undefined || (key !== armedKey && !this.boundFlowTriggers.has(armedKey))) {
                this.logger.debug(`Trigger fired flow '${armedKey}' after it moved or left and was released: not run.`);
                return undefined;
            }
            // [#33893] A lone slot left under its qualified key (its disabled
            // co-holder since uninstalled) folds back here, and this run goes
            // to where it lands.
            if (slot && this.settleFlowName(slot.name)) key = this.flowKeyNow(key);
            if (slot && slot.packageId !== null) {
                const said = qualifiedFlowKey(slot.packageId, slot.name);
                if (this.isDisabledHolderSlot(slot.name, slot.packageId)) {
                    // Said once per slot while its package stays disabled, at
                    // `info`: the skip IS the package switch working, and
                    // nothing that claims to be persisted is lost.
                    if (!this.disabledHolderDispatchSaid.has(said)) {
                        this.disabledHolderDispatchSaid.add(said);
                        this.logger.info(
                            `Trigger fired flow '${slot.name}' of package '${slot.packageId}', which is disabled — `
                                + 'the flow was not run, no other package\'s flow of the name was run in its place, '
                                + 'and no run-history row records it. It runs on its trigger again once the package '
                                + 'is enabled.',
                            { flow: slot.name, package: slot.packageId, slot: key },
                        );
                    }
                    return undefined;
                }
                this.disabledHolderDispatchSaid.delete(said);
            }
            if (!slot || !this.flowSlots.isShared(slot.name)) return this.execute(key, ctx);
            // A trigger seeds `params.flowName` with the key it was armed
            // under; the run reads its flow's name there, never a slot key.
            const params = ctx.params as Record<string, unknown> | undefined;
            const named = params?.flowName === armedKey && armedKey !== slot.name ? { ...ctx, params: { ...params, flowName: slot.name } } : ctx;
            return this.executeKey(key, named, Date.now());
        };
    }

    /** Unbind a flow from its trigger, if bound. */
    static deactivateFlowTrigger(this: Pick<ExtensionsHost, 'boundFlowTriggers' | 'logger' | 'triggers'>, flowName: string): void {
        const boundType = this.boundFlowTriggers.get(flowName);
        if (!boundType) return;
        try {
            this.triggers.get(boundType)?.stop(flowName);
        } catch (err) {
            // #6499 — plugin-supplied thrown text (`FlowTrigger.stop`) to the
            // structured slot; see `forgetSuspendedRun`'s catch above for the
            // full mechanism (#6299).
            //
            // #4632 verdict: FUNCTIONAL — stays `warn`, same consequence shape
            // as `unregisterTrigger`'s stop above: the binding is dropped
            // either way, and a subscription the trigger failed to tear down
            // fires into execute()'s own disabled/unregistered-flow guards,
            // visibly.
            this.logger.warn(
                `Trigger '${boundType}' stop('${flowName}') failed while unbinding the flow — the binding is ` +
                    `dropped anyway; whatever the trigger armed for it may keep firing until the process ` +
                    `restarts. The trigger's own failure is in this record's meta.`,
                describeThrownForLog(err),
            );
        }
        this.boundFlowTriggers.delete(flowName);
    }

    /** The body of `AutomationEngine#getActiveTriggerBindings`; the method's docblock there is its contract. */
    static getActiveTriggerBindings(this: Pick<ExtensionsHost, 'boundFlowTriggers'>): Array<{ flowName: string; triggerType: string }> {
        return [...this.boundFlowTriggers].map(([flowName, triggerType]) => ({ flowName, triggerType }));
    }

    /** Enforce the ADR-0097 §4 two-sources-of-truth rule; warn on same-origin replace. */
    static assertSameOriginOrFree(this: Pick<ExtensionsHost, 'connectors' | 'logger'>, name: string, origin: ConnectorOrigin, packageId?: string | null, soleOfName?: boolean): void {
        // The body lives in ./plugin-extension-api.ts (#25222).
        const host: ThisParameterType<typeof assertSameOriginOrFree> = {
            connectors: this.connectors,
            logger: this.logger,
        };
        assertSameOriginOrFree.call(host, name, origin, packageId ?? null, soleOfName ?? false);
    }

    /**
     * [#31699] The registered instance `packageId` addresses: exactly that
     * package's instance of `name` (`null`: the one of no package), or, with
     * `packageId` absent, the one instance of the name, `undefined` when there
     * are two (never one of them, ADR-0150 red line 2).
     */
    static connectorInstance(this: Pick<ExtensionsHost, 'connectors'>, name: string, packageId?: string | null): RegisteredConnector | undefined {
        return packageId === undefined ? this.connectors.sole(name)?.registered : this.connectors.get(name, packageId);
    }

    /** The body of `AutomationEngine#resolveConnectorAction`; the method's docblock there is its contract. */
    static resolveConnectorAction(this: Pick<ExtensionsHost, 'connectorInstance'>, connectorId: string, actionId: string, packageId?: string | null): ConnectorActionHandler | undefined {
        return this.connectorInstance(connectorId, packageId)?.handlers[actionId];
    }

    /** The body of `AutomationEngine#resolveConnectorActionInputSchema`; the method's docblock there is its contract. */
    static resolveConnectorActionInputSchema(this: Pick<ExtensionsHost, 'connectorInstance'>, connectorId: string, actionId: string, packageId?: string | null): unknown {
        return this.connectorInstance(connectorId, packageId)?.def.actions?.find((a) => a.key === actionId)?.inputSchema;
    }

    /** The body of `AutomationEngine#resolveConnectorActionEffect`; the method's docblock there is its contract. */
    static resolveConnectorActionEffect(this: Pick<ExtensionsHost, 'connectorInstance'>, connectorId: string, actionId: string, packageId?: string | null): ConnectorActionEffect | undefined {
        return this.connectorInstance(connectorId, packageId)?.def.actions?.find((a) => a.key === actionId)?.effect;
    }

    /** The body of `AutomationEngine#organizationLocale`; the method's docblock there is its contract. */
    static async organizationLocale(this: Pick<ExtensionsHost, 'organizationLocaleResolver'>, context: AutomationContext): Promise<string | undefined> {
        const resolver = this.organizationLocaleResolver;
        if (!resolver) return undefined;
        const locale = await resolver(context?.tenantId);
        return typeof locale === 'string' && locale.trim() !== '' ? locale.trim() : undefined;
    }

    /** The body of `AutomationEngine#getConnectorOrigin`; the method's docblock there is its contract. */
    static getConnectorOrigin(this: Pick<ExtensionsHost, 'connectorInstance'>, name: string, packageId?: string | null): ConnectorOrigin | undefined {
        return this.connectorInstance(name, packageId)?.origin;
    }

    /** The body of `AutomationEngine#getConnectorDegradedReason`; the method's docblock there is its contract. */
    static getConnectorDegradedReason(this: Pick<ExtensionsHost, 'connectorInstance'>, name: string, packageId?: string | null): string | undefined {
        const reg = this.connectorInstance(name, packageId);
        return reg?.state === 'degraded' ? (reg.degradedReason ?? 'upstream unavailable') : undefined;
    }

    /** The body of `AutomationEngine#getConnectorDegradedHold`; the method's docblock there is its contract. */
    static getConnectorDegradedHold(this: Pick<ExtensionsHost, 'connectorInstance'>, name: string, packageId?: string | null): ConnectorHold | undefined {
        const reg = this.connectorInstance(name, packageId);
        return reg?.state === 'degraded' ? reg.degradedHold : undefined;
    }

    /** The body of `AutomationEngine#registerConnectorProvider`; the method's docblock there is its contract. */
    static registerConnectorProvider(
        this: Pick<ExtensionsHost, 'connectorProviders' | 'credentialHandleProviders' | 'logger'>,
        providerKey: string,
        factory: ConnectorProviderFactory,
        options?: { readonly credentialHandle?: boolean },
    ): void {
        // The body lives in ./flow-definitions.ts (#25222).
        const host: ThisParameterType<typeof registerConnectorProvider> = {
            connectorProviders: this.connectorProviders,
            logger: this.logger,
        };
        registerConnectorProvider.call(host, providerKey, factory);
        if (options?.credentialHandle === true) this.credentialHandleProviders.add(providerKey);
        else this.credentialHandleProviders.delete(providerKey);
    }

    /** The body of `AutomationEngine#unregisterConnectorProvider`; the method's docblock there is its contract. */
    static unregisterConnectorProvider(this: Pick<ExtensionsHost, 'connectorProviders' | 'credentialHandleProviders' | 'logger'>, providerKey: string): void {
        // The body lives in ./flow-definitions.ts (#25222).
        const host: ThisParameterType<typeof unregisterConnectorProvider> = {
            connectorProviders: this.connectorProviders,
            logger: this.logger,
        };
        unregisterConnectorProvider.call(host, providerKey);
        this.credentialHandleProviders.delete(providerKey);
    }

    /** The body of `AutomationEngine#getRegisteredConnectorProviders`; the method's docblock there is its contract. */
    static getRegisteredConnectorProviders(this: Pick<ExtensionsHost, 'connectorProviders'>): string[] {
        return [...this.connectorProviders.keys()];
    }

    /** The body of `AutomationEngine#getConnectorDescriptors`; the method's docblock there is its contract. */
    static getConnectorDescriptors(this: Pick<ExtensionsHost, 'connectors'>): ConnectorDescriptor[] {
        return this.connectors.entries().map(({ packageId, registered: { def, origin, state, degradedReason } }) => ({
            name: def.name,
            // [ADR-0150 D9, #31699] two packages' instances of one name are two
            // descriptors: the package tells them apart.
            ...(packageId === null ? {} : { packageId }),
            label: def.label,
            type: def.type,
            description: def.description,
            icon: def.icon,
            origin,
            state,
            degradedReason,
            actions: (def.actions ?? []).map((a) => ({
                key: a.key,
                label: a.label,
                description: a.description,
                inputSchema: a.inputSchema,
                outputSchema: a.outputSchema,
                // #4395 — the declared upstream effect travels to the designer
                // too, not only to the executor: `GET /connectors` is where a
                // flow author picks the action, and "this one writes" is a fact
                // about the pick.
                effect: a.effect,
            })),
        }));
    }

    /** The body of `AutomationEngine#getRegisteredNodeTypes`; the method's docblock there is its contract. */
    static getRegisteredNodeTypes(this: Pick<ExtensionsHost, 'nodeExecutors'>): string[] {
        return [...this.nodeExecutors.keys()];
    }

    /** The body of `AutomationEngine#getActionDescriptors`; the method's docblock there is its contract. */
    static getActionDescriptors(this: Pick<ExtensionsHost, 'actionDescriptors'>): ActionDescriptor[] {
        return [...this.actionDescriptors.values()];
    }

    /** The body of `AutomationEngine#getRegisteredTriggerTypes`; the method's docblock there is its contract. */
    static getRegisteredTriggerTypes(this: Pick<ExtensionsHost, 'triggers'>): string[] {
        return [...this.triggers.keys()];
    }

    /**
     * The node-type vocabulary this engine can validate against (ADR-0018).
     * A type is known if it is structural (start/end), has a registered
     * executor, or has a published action descriptor.
     */
    static knownNodeTypes(this: Pick<ExtensionsHost, 'actionDescriptors' | 'nodeExecutors'>): Set<string> {
        return new Set<string>([
            ...FLOW_STRUCTURAL_NODE_TYPES,
            ...this.nodeExecutors.keys(),
            ...this.actionDescriptors.keys(),
        ]);
    }

    /** The body of `AutomationEngine#getUnknownNodeTypeAudit`; the method's docblock there is its contract. */
    static getUnknownNodeTypeAudit(this: Pick<ExtensionsHost, 'flows' | 'isFlowEnabled' | 'knownNodeTypes' | 'unknownNodeTypes'>): UnknownNodeTypeAuditEntry[] {
        const known = this.knownNodeTypes();
        const audit: UnknownNodeTypeAuditEntry[] = [];
        for (const [flowName, flow] of this.flows) {
            if (!this.isFlowEnabled(flowName)) continue;
            const unknownTypes = this.unknownNodeTypes(flow, known);
            if (unknownTypes.length > 0) {
                audit.push({ flowName, unknownTypes, knownTypes: [...known] });
            }
        }
        return audit;
    }

    /** The body of `AutomationEngine#sealNodeTypeVocabulary`; the method's docblock there is its contract. */
    static sealNodeTypeVocabulary(this: Pick<ExtensionsHost, 'getUnknownNodeTypeAudit' | 'nodeTypeVocabularySealed' | 'warnUnknownNodeTypes'>): UnknownNodeTypeAuditEntry[] {
        const alreadySealed = this.nodeTypeVocabularySealed;
        this.nodeTypeVocabularySealed = true;
        const audit = this.getUnknownNodeTypeAudit();
        if (!alreadySealed) {
            for (const entry of audit) this.warnUnknownNodeTypes(entry);
        }
        return audit;
    }

    /** The body of `AutomationEngine#getSealedNodeTypeVocabulary`; the method's docblock there is its contract. */
    static getSealedNodeTypeVocabulary(this: Pick<ExtensionsHost, 'knownNodeTypes' | 'nodeTypeVocabularySealed'>): string[] | undefined {
        return this.nodeTypeVocabularySealed ? [...this.knownNodeTypes()].sort() : undefined;
    }

    /** One warning per flow, shared by the boot audit and the post-seal path. */
    static warnUnknownNodeTypes(this: Pick<ExtensionsHost, 'logger'>, entry: UnknownNodeTypeAuditEntry): void {
        // #6654 — the unknown type names are FLOW-AUTHOR metadata and the
        // registered vocabulary is plugin-supplied (neither is
        // schema-constrained against newlines), so both lists ride the
        // structured slot, never the message; see `forgetSuspendedRun`'s
        // catch for the full mechanism (#6299). The "no registered executor
        // or descriptor" phrase is load-bearing — tests and log filters count
        // per-flow findings by it. #4632: FUNCTIONAL — stays `warn`.
        this.logger.warn(
            `Flow '${entry.flowName}' references node type(s) with no registered executor or descriptor — ` +
                `the unknown type names and the registered vocabulary are in this record's meta. Every plugin ` +
                `has started, so nothing will register them now — these nodes fail at execution time with ` +
                `NO_EXECUTOR. Install/enable the plugin that contributes them.`,
            { unknownTypes: entry.unknownTypes, knownTypes: entry.knownTypes },
        );
    }
}
