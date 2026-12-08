// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38667] Enablement: whether a flow is on, the subflow guards that decline a caller onto a disabled or suspending subflow, toggling, version history and rollback: the bodies of
 * `isFlowEnabled`, `describeDisabledFlow`, `subflowTargets`,
 * `resolvedFlowCallKey`, `declineOntoDisabledSubflows`,
 * `declineOntoSuspendingSubflowNotice`, `declineOntoRegionSuspendingCall`,
 * `declineOntoBranchSuspendingCall` (#38876, added here),
 * `declineOntoSubflowRetriedCallout`, `toggleFlow`, `toggleFlowSlot`,
 * `getFlowVersionHistory`, `rollbackFlow`
 * moved out of `engine.ts` whole.
 *
 * A MOVE, not a redesign. {@link EnablementFacet} is a stateless facet of
 * `AutomationEngine`: each static method of it is the body of the
 * `AutomationEngine` method of the same name exactly as it stood, not
 * re-indented, not formatted, not edited, with a `this` parameter added when
 * the body reads the engine. The method stays on the class as a one-call stub
 * with its signature, so the published declaration, an instance spy and a
 * subclass override are what they were. A public method keeps its docblock on
 * the class, the contract; a private method's docblock moved here with its
 * body. The state stays on `AutomationEngine`.
 *
 * The bodies reach the engine through {@link EnablementHost}: exactly the
 * `AutomationEngine` members they read, private ones included. Every stub
 * hands its body, by a `.call`, the same host: `enablementHost` in
 * `engine-facet-hosts.ts`, built once per engine by the class's static block.
 * Methods go as closures that call them on the engine at call time, so a spy
 * or a subclass override is still the one reached; fields go as getters, read
 * when the body reads them, and a field a body assigns also goes with a setter
 * that assigns it on the engine.
 *
 * The module imports `engine.ts` for types only, so the two modules form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import type { FlowParsed } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { rollbackFlow } from './flow-definitions.js';
import { describeDisabledFlow, subflowTargets } from './subflow-guards.js';
import { describeSubflowNoticeTrap, subflowNoticeTrap } from './subflow-notice-guard.js';
import { isSlotKeySpelling, unfiledFlowKey } from './flow-slots.js';
import { describeRegionSuspendingCall, regionSuspendingCall } from './subflow-region-guard.js';
import { branchSuspendingCall, describeBranchSuspendingCall } from './subflow-branch-guard.js';
import { describeSubflowRetriedCallout, subflowRetriedCallout } from './subflow-retry-guard.js';
import type { AutomationEngine } from './engine.js';

/**
 * The `AutomationEngine` members the bodies of {@link EnablementFacet} read — every one
 * of them, and no other. Each is typed AS the class member (an indexed access
 * on the class), so a change to a member's signature on the class is a change
 * here too. `readonly` members are the getters; the others are fields a body
 * assigns.
 */
export interface EnablementHost {
    readonly bareFlowKey: AutomationEngine['bareFlowKey'];
    readonly describeDisabledSubflows: AutomationEngine['describeDisabledSubflows'];
    readonly disabledPackagedSubflows: AutomationEngine['disabledPackagedSubflows'];
    readonly flowArms: AutomationEngine['flowArms'];
    readonly flowCallKey: AutomationEngine['flowCallKey'];
    readonly flowLedgerDisabled: AutomationEngine['flowLedgerDisabled'];
    readonly flowSlots: AutomationEngine['flowSlots'];
    readonly flowStatusDisabled: AutomationEngine['flowStatusDisabled'];
    readonly flowVersionHistory: AutomationEngine['flowVersionHistory'];
    readonly flows: AutomationEngine['flows'];
    readonly isPackagedFlow: AutomationEngine['isPackagedFlow'];
    readonly logger: AutomationEngine['logger'];
    readonly resolveFlowKey: AutomationEngine['resolveFlowKey'];
    readonly resolvedFlowCallKey: AutomationEngine['resolvedFlowCallKey'];
    readonly servedBareFlowKey: AutomationEngine['servedBareFlowKey'];
    readonly subflowBranchDeclinedFlows: AutomationEngine['subflowBranchDeclinedFlows'];
    readonly subflowDeclinedFlows: AutomationEngine['subflowDeclinedFlows'];
    readonly subflowNoticeDeclinedFlows: AutomationEngine['subflowNoticeDeclinedFlows'];
    readonly subflowRegionDeclinedFlows: AutomationEngine['subflowRegionDeclinedFlows'];
    readonly subflowRetryDeclinedFlows: AutomationEngine['subflowRetryDeclinedFlows'];
    readonly toggleFlowKey: AutomationEngine['toggleFlowKey'];
}

/** The bodies of the "Enablement" members of `AutomationEngine`: a stateless facet, called by the class's stubs. */
export class EnablementFacet {
    /**
     * Is this flow allowed to run — the composition of the two INDEPENDENT
     * disable dimensions.
     *
     * `flowStatusDisabled` is the authoring state (`obsolete` / `invalid`),
     * owned by the definition. `flowLedgerDisabled` is the installation's
     * activation choice (ADR-0126 §4), owned by `sys_metadata_activation`;
     * with no row deciding, it is the package's default, which a packaged
     * flow may declare off (`defaultActive: false`, #34655).
     * Either one disarms; neither can override the other, because they answer
     * different questions and an "override" would mean one silently undoing a
     * decision it does not own.
     */
    static isFlowEnabled(this: Pick<EnablementHost, 'flowLedgerDisabled' | 'flowStatusDisabled'>, name: string): boolean {
        return this.flowStatusDisabled.get(name) !== true && !this.flowLedgerDisabled.has(name);
    }

    /**
     * The `FLOW_DISABLED` refusal MESSAGE, which is where the ledger-vs-status
     * distinction rides (ADR-0126 §7.2 reuses the CODE deliberately, so the
     * message is the only channel left).
     *
     * [#27966] The ledger sentence is written for the caller, in the shape
     * the switched-off action refusal reads as (`describeTurnedOffPackagedItem`,
     * `@objectstack/types`), so it names no table and no ADR. Those, with the
     * code and the flow's name, go to the log line written here: both refusal
     * exits ask for this message exactly when they refuse, so this is the one
     * place every ledger refusal passes that holds the logger. It is `info`,
     * not `warn`: the refusal is handed to the caller, and nothing is degraded
     * (AGENTS.md "Degradation log levels").
     */
    static describeDisabledFlow(this: Pick<EnablementHost, 'flowLedgerDisabled' | 'logger'>, flowName: string): string {
        if (this.flowLedgerDisabled.offByDefault(flowName)) {
            // [#34655] No row: the package ships it off and no administrator
            // has switched it on here.
            this.logger.info(
                `FLOW_DISABLED: packaged flow '${flowName}' refused — its package ships it switched off ` +
                    '(defaultActive: false) and the activation ledger (sys_metadata_activation) holds no row ' +
                    'switching it on.',
                { flow: flowName, refusal: 'FLOW_DISABLED' },
            );
        } else if (this.flowLedgerDisabled.has(flowName)) {
            this.logger.info(
                `FLOW_DISABLED: packaged flow '${flowName}' refused — it is switched off in the activation ledger ` +
                    '(sys_metadata_activation, ADR-0126 §7.2).',
                { flow: flowName, refusal: 'FLOW_DISABLED' },
            );
        }
        // The body lives in ./subflow-guards.ts (#25222).
        const host: ThisParameterType<typeof describeDisabledFlow> = {
            flowLedgerDisabled: this.flowLedgerDisabled,
        };
        return describeDisabledFlow.call(host, flowName);
    }

    /**
     * [ADR-0126 §7.3] The flow names `flow` invokes as a subflow — the ONE
     * reading of "flow A calls flow B" that both directions of the subflow
     * guard share ({@link packagedSubflowCallers} on disable,
     * {@link disabledPackagedSubflows} on enable), so the two can never
     * disagree about which pairs exist.
     *
     * A DEFINITION SCAN — ⛔ deliberately not an index. ADR-0126 §9 records
     * that no reference index exists and that building one is not chartered
     * (#11665 §3.2); the flow map is small, the guard runs once per flip, and
     * an index would be a durable structure to keep correct forever for a
     * check that happens when an administrator clicks a switch.
     *
     * Two node types invoke another flow by name, and BOTH count: `subflow`
     * (config.flowName) and `map`, whose own descriptor calls its per-item
     * target "the per-item subflow" and reaches it through the same
     * `engine.execute`. Scanning only `subflow` would let a `map` caller break
     * exactly the way §7.3 exists to prevent.
     *
     * [#28846] At EVERY region depth: a `subflow` / `map` node inside a
     * `loop` body, a `parallel` branch or a `try_catch` slot calls its child
     * on each pass exactly as a top-level one does, so a guard that read only
     * the top-level `nodes` armed a caller onto a disabled child and let that
     * child be switched off under it. The regions are read through
     * `collectFlowGraphs`, the spec's one region walk, never a second walker.
     *
     * [#28897] That reading is `subflowCalls` (`subflow-region-guard.ts`),
     * which also keeps each call's node and the container holding it: the
     * arming gate's region half ({@link declineOntoRegionSuspendingCall})
     * reads the same calls, never a walk of its own.
     *
     * ⛔ The historical `flow` alias for `config.flowName` is NOT read here.
     * ADR-0087 D2's conversion `flow-node-subflow-flow-alias` canonicalizes it
     * at load, so only the canonical key reaches a registered definition;
     * re-reading the alias in this consumer would be a tolerant fallback
     * papering over a producer that is already correct.
     */
    static subflowTargets(this: Pick<EnablementHost, 'flowArms' | 'flowSlots' | 'resolvedFlowCallKey'>, flow: FlowParsed): string[] {
        // The body lives in ./subflow-guards.ts (#25222).
        const targets = subflowTargets(flow);
        // [ADR-0150 D3/D4, #31696] A name two slots hold is the slot the
        // calling flow's package resolves it to — what its run dispatches.
        if (!targets.some((target) => this.flowSlots.isShared(target) || isSlotKeySpelling(target))) return targets;
        const arm = this.flowArms.get(flow);
        const caller = arm?.source === 'package' ? (arm.holder ?? arm.packageId ?? null) : null;
        return targets.map((target) => (this.flowSlots.isShared(target) || isSlotKeySpelling(target) ? this.resolvedFlowCallKey(target, caller) : target));
    }

    /**
     * [ADR-0150 D3/D4, #31696] The key the bare `name` a `subflow` / `map`
     * node calls resolves to from `callerPackageId`; the name itself, which
     * no slot files, when it is refused — read as an absent child, the way a
     * run's node reads the refusal.
     */
    static resolvedFlowCallKey(this: Pick<EnablementHost, 'resolveFlowKey'>, name: string, callerPackageId: string | null): string {
        // [#33386] Over every holder: the guards record an arming verdict.
        const resolved = this.resolveFlowKey(name, callerPackageId, { durable: true });
        return 'key' in resolved ? resolved.key : unfiledFlowKey(name);
    }

    /**
     * [#20725, ADR-0126 §7.3] The arming gate's subflow half, asked by
     * `ExtensionsModule#activateFlowTrigger` of an ENABLED flow it is about to arm: is it
     * a packaged caller of a packaged subflow that is disabled? Then it is
     * declined — recorded on {@link subflowDeclinedFlows} for `/_status` and
     * the binding audit, and said once as a `warn` naming each subflow and the
     * step that re-arms it.
     *
     * "Disabled" is {@link disabledPackagedSubflows}, the SAME reading the
     * enable refusal takes — ⛔ no second reading of "A calls B": a `subflow`
     * or `map` target that is ledger-disabled OR status-disabled, the child
     * and the caller both packaged. Its cycle exemption never applies here,
     * because the flow being armed is enabled (see that method).
     *
     * #4632 verdict: FUNCTIONAL — `warn`. A flow is visibly smaller than
     * declared (its trigger is not armed), `/_status` reports it `bound: false`
     * with this reason, and nothing claimed-persisted is lost. Said once per
     * decline: a re-registration that declines the flow for the same subflows
     * (a hot reload, the kernel:ready re-bind) records it without repeating it.
     *
     * @returns `true` when the flow is declined and must not be armed.
     */
    static declineOntoDisabledSubflows(this: Pick<EnablementHost, 'describeDisabledSubflows' | 'disabledPackagedSubflows' | 'flows' | 'isPackagedFlow' | 'logger' | 'subflowDeclinedFlows'>, flowName: string, triggerType: string): boolean {
        const flow = this.flows.get(flowName);
        const disabled = flow && this.isPackagedFlow(flowName)
            ? this.disabledPackagedSubflows(flowName)
            : [];
        if (disabled.length === 0) {
            this.subflowDeclinedFlows.delete(flowName);
            return false;
        }
        const { reasons, remedy } = this.describeDisabledSubflows(disabled, 'the activation switch');
        const many = disabled.length !== 1;
        const reason =
            `not armed while the packaged subflow${many ? 's' : ''} it calls ${many ? 'are' : 'is'} disabled — ` +
            `${reasons.join(', ')}; ${remedy} and it is armed (ADR-0126 §7.3)`;
        const previous = this.subflowDeclinedFlows.get(flowName);
        this.subflowDeclinedFlows.set(flowName, reason);
        if (previous === reason) return true;
        this.logger.warn(
            `Flow '${flowName}' is registered but NOT armed on trigger '${triggerType}' — ${disabled.length} packaged ` +
                `subflow${many ? 's' : ''} it calls ${many ? 'are' : 'is'} disabled: ${reasons.join(', ')}. Armed, it ` +
                `would fail at its subflow node on a disabled child — the late, inexplicable failure ADR-0126 §7.3 ` +
                `refuses to cause. It is armed the moment ${many ? 'they are' : 'that subflow is'} enabled: ` +
                `${remedy}.`,
        );
        return true;
    }

    /**
     * [#28840] The arming gate's save-notice half, asked by
     * `ExtensionsModule#activateFlowTrigger` of an enabled flow it is about to arm: does a
     * `save_notice` of it run after a `subflow` / `map` node whose child flow
     * can suspend ({@link subflowNoticeTrap}: a pausing node reachable from the
     * child's start, or a child of the child that can suspend, transitively)?
     * Then it is declined: recorded on {@link subflowNoticeDeclinedFlows} for
     * `/_status` and the binding audit, and said once as a `warn` naming the
     * notice, the call node and where the child suspends.
     *
     * Any flow, packaged or authored here: the stranded decision is the same.
     * ⛔ A decline, never a refusal, for {@link declineOntoDisabledSubflows}'s
     * reason and one of its own: which flows suspend depends on what else is
     * registered, so `registerFlow` cannot refuse it without depending on load
     * order.
     *
     * #4632 verdict: FUNCTIONAL, `warn`, as the disabled-subflow decline: the
     * flow is visibly smaller than declared and `/_status` says why. Said once
     * per decline reason.
     *
     * @returns `true` when the flow is declined and must not be armed.
     */
    static declineOntoSuspendingSubflowNotice(this: Pick<EnablementHost, 'flowCallKey' | 'flows' | 'logger' | 'subflowNoticeDeclinedFlows'>, flowName: string, triggerType: string): boolean {
        const trap = subflowNoticeTrap(this.flows, flowName, this.flowCallKey);
        if (!trap) {
            this.subflowNoticeDeclinedFlows.delete(flowName);
            return false;
        }
        const why = describeSubflowNoticeTrap(trap);
        const reason =
            `not armed — ${why}, and it is armed; it is also armed once '${trap.child}' is republished without a ` +
            `node that suspends`;
        const previous = this.subflowNoticeDeclinedFlows.get(flowName);
        this.subflowNoticeDeclinedFlows.set(flowName, reason);
        if (previous === reason) return true;
        this.logger.warn(
            `Flow '${flowName}' is registered but NOT armed on trigger '${triggerType}' — ${why}. It is armed the ` +
                `moment the \`save_notice\` moves, or '${trap.child}' is republished without a node that suspends.`,
        );
        return true;
    }

    /**
     * [#28897] The arming gate's region half, asked by
     * `ExtensionsModule#activateFlowTrigger` of an enabled flow it is about to arm: does a
     * `subflow` / `map` node inside one of its region bodies (a `loop` body, a
     * `parallel` branch, a `try_catch` slot, at any depth) call a child flow
     * that can suspend ({@link regionSuspendingCall}, which reads the calls
     * through {@link subflowTargets}' reading and where the child suspends
     * through the save-notice half's)? A region body cannot carry a durable
     * pause, so that run would fail at the region boundary the first time the
     * child suspends (`region-suspension-refusal.ts`). Then it is declined:
     * recorded on {@link subflowRegionDeclinedFlows} for `/_status` and the
     * binding audit, and said once as a `warn` naming the region node, the call
     * node and where the child suspends.
     *
     * Any flow, packaged or authored here, as the save-notice half: the failed
     * run is the same. ⛔ A decline, never a refusal, for that half's reasons.
     *
     * #4632 verdict: FUNCTIONAL, `warn`, as the other halves. Said once per
     * decline reason.
     *
     * @returns `true` when the flow is declined and must not be armed.
     */
    static declineOntoRegionSuspendingCall(this: Pick<EnablementHost, 'flowCallKey' | 'flows' | 'logger' | 'subflowRegionDeclinedFlows'>, flowName: string, triggerType: string): boolean {
        const trap = regionSuspendingCall(this.flows, flowName, this.flowCallKey);
        if (!trap) {
            this.subflowRegionDeclinedFlows.delete(flowName);
            return false;
        }
        const why = describeRegionSuspendingCall(trap);
        const reason =
            `not armed — ${why}, and it is armed; it is also armed once '${trap.child}' is republished without a ` +
            `node that suspends`;
        const previous = this.subflowRegionDeclinedFlows.get(flowName);
        this.subflowRegionDeclinedFlows.set(flowName, reason);
        if (previous === reason) return true;
        this.logger.warn(
            `Flow '${flowName}' is registered but NOT armed on trigger '${triggerType}' — ${why}. It is armed the ` +
                `moment '${trap.callNode.id}' moves, or '${trap.child}' is republished without a node that suspends.`,
        );
        return true;
    }

    /**
     * [#38876] The arming gate's branch half, asked by
     * `ExtensionsModule#activateFlowTrigger` of an enabled flow it is about to arm: does a
     * top-level `subflow` / `map` node whose child flow can suspend sit on a
     * branch that loses work when it parks ({@link branchSuspendingCall}: the
     * spec's fan-out and sequential pause readings, `flow-concurrent-pause.ts`,
     * asked with that call counted as a pausing node)? A run parks at one place
     * and resumes from it, so such a run would be failed by the branch refusal
     * (`branch-suspension-refusal.ts`) the first time the child suspends, after
     * its requests opened. Then it is declined: recorded on
     * {@link subflowBranchDeclinedFlows} for `/_status` and the binding audit,
     * and said once as a `warn` naming the branching node, the call node and
     * where the child suspends.
     *
     * Any flow, packaged or authored here, as the region half; ⛔ a decline,
     * never a refusal, for that half's reasons (the child may register after
     * this flow). #4632 verdict: FUNCTIONAL, `warn`. Said once per decline
     * reason.
     *
     * @returns `true` when the flow is declined and must not be armed.
     */
    static declineOntoBranchSuspendingCall(this: Pick<EnablementHost, 'flowCallKey' | 'flows' | 'logger' | 'subflowBranchDeclinedFlows'>, flowName: string, triggerType: string): boolean {
        const trap = branchSuspendingCall(this.flows, flowName, this.flowCallKey);
        if (!trap) {
            this.subflowBranchDeclinedFlows.delete(flowName);
            return false;
        }
        const why = describeBranchSuspendingCall(trap);
        const reason =
            `not armed — ${why}, and it is armed; it is also armed once '${trap.child}' is republished without a ` +
            `node that suspends`;
        const previous = this.subflowBranchDeclinedFlows.get(flowName);
        this.subflowBranchDeclinedFlows.set(flowName, reason);
        if (previous === reason) return true;
        this.logger.warn(
            `Flow '${flowName}' is registered but NOT armed on trigger '${triggerType}' — ${why}. It is armed the ` +
                `moment the branches of '${trap.holder}' change, or '${trap.child}' is republished without a node ` +
                `that suspends.`,
        );
        return true;
    }

    /**
     * The arming gate's subflow-retry half, asked by
     * `ExtensionsModule#activateFlowTrigger` of an enabled flow it is about to arm: does
     * it run after a record change and reach, through a `subflow` / `map` node
     * (top-level or in a region body), an inline outbound call that something
     * on the call chain retries ({@link subflowRetriedCallout})? The save waits
     * for the run and the run waits for its child, so a failing call would
     * hold the user's save for the whole backoff ladder (ruling 6810500711,
     * letter D). Then it is declined: recorded on
     * {@link subflowRetryDeclinedFlows} for `/_status` and the binding audit,
     * and said once as a `warn` naming the call node, the retried call and
     * what retries it.
     *
     * ⛔ A decline, never a refusal, for the other halves' reasons: the child
     * may register after this flow, so `registerFlow` cannot refuse it without
     * depending on load order. The after-save judge refuses the same shape in
     * the flow's own graph at registration, where no other flow is read.
     *
     * #4632 verdict: FUNCTIONAL, `warn`, as the other halves: the flow is
     * visibly smaller than declared and `/_status` says why. Said once per
     * decline reason.
     *
     * @returns `true` when the flow is declined and must not be armed.
     */
    static declineOntoSubflowRetriedCallout(this: Pick<EnablementHost, 'flowCallKey' | 'flows' | 'logger' | 'subflowRetryDeclinedFlows'>, flowName: string, triggerType: string): boolean {
        const trap = subflowRetriedCallout(this.flows, flowName, this.flowCallKey);
        if (!trap) {
            this.subflowRetryDeclinedFlows.delete(flowName);
            return false;
        }
        const why = describeSubflowRetriedCallout(trap);
        const reason =
            `not armed — ${why} It is armed once '${trap.callout.flow}' is republished without that retried ` +
            `inline call`;
        const previous = this.subflowRetryDeclinedFlows.get(flowName);
        this.subflowRetryDeclinedFlows.set(flowName, reason);
        if (previous === reason) return true;
        this.logger.warn(
            `Flow '${flowName}' is registered but NOT armed on trigger '${triggerType}' — ${why} It is armed the ` +
                `moment '${trap.callout.flow}' is republished without that retried inline call.`,
        );
        return true;
    }

    /** The body of `AutomationEngine#toggleFlow`; the method's docblock there is its contract. */
    static toggleFlow(this: Pick<EnablementHost, 'servedBareFlowKey' | 'toggleFlowKey'>, name: string, enabled: boolean, caller?: Pick<AutomationContext, 'userId'>): Promise<void> {
        // [#31696] A name two packages hold is refused (409, naming both):
        // {@link toggleFlowSlot} switches one package's flow. [#33386] Over
        // the served holders: one served holder's flow is switched, none is
        // not found ({@link servedBareFlowKey}).
        let key: string | undefined;
        try {
            key = this.servedBareFlowKey(name);
        } catch (err) {
            return Promise.reject(err);
        }
        if (key === undefined) return Promise.reject(new Error(`Flow '${name}' not found`));
        return this.toggleFlowKey(key, enabled, caller);
    }

    /** The body of `AutomationEngine#toggleFlowSlot`; the method's docblock there is its contract. */
    static toggleFlowSlot(this: Pick<EnablementHost, 'flowSlots' | 'toggleFlowKey'>, packageId: string, name: string, enabled: boolean, caller?: Pick<AutomationContext, 'userId'>): Promise<void> {
        const key = this.flowSlots.keyOf(name, packageId);
        if (key === undefined) return Promise.reject(new Error(`Flow '${name}' of package '${packageId}' not found`));
        return this.toggleFlowKey(key, enabled, caller);
    }

    /** The body of `AutomationEngine#getFlowVersionHistory`; the method's docblock there is its contract. */
    static getFlowVersionHistory(this: Pick<EnablementHost, 'bareFlowKey' | 'flowVersionHistory'>, name: string): Array<{ version: number; definition: FlowParsed; createdAt: string }> {
        const key = this.bareFlowKey(name);
        return key === undefined ? [] : this.flowVersionHistory.get(key) ?? [];
    }

    /** The body of `AutomationEngine#rollbackFlow`; the method's docblock there is its contract. */
    static rollbackFlow(this: Pick<EnablementHost, 'bareFlowKey' | 'flowVersionHistory' | 'flows' | 'logger'>, name: string, version: number): void {
        // The body lives in ./flow-definitions.ts (#25222).
        const host: ThisParameterType<typeof rollbackFlow> = {
            flowVersionHistory: this.flowVersionHistory,
            flows: this.flows,
            logger: this.logger,
        };
        const key = this.bareFlowKey(name);
        if (key === undefined) throw new Error(`Flow '${name}' has no version history`);
        rollbackFlow.call(host, key, version);
    }
}
