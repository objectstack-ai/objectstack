// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38905 item 7] Enablement and the activation ledger of `AutomationEngine`:
 * whether a flow may run, the projection of the durable activation ledger
 * (`sys_metadata_activation`) and the store behind it, the toggle door and
 * boot hydration that are its only writers, the binding of a package-less
 * disable row to a name's first holder, the scheduled-work policy's record of
 * the flows it refused, and the subflow guards: the five halves of the arming
 * gate that decline a caller onto a disabled or suspending subflow, with the
 * record of each decline, and the refusals that keep a toggle or a removal
 * from stranding a caller.
 *
 * {@link EnablementModule} owns that state: every write to the activation
 * ledger and its durable store (toggle, hydrate, package-less bind) and to the
 * decline records happens here. The engine builds one module in its
 * constructor and keeps it in a private field; each public member of the
 * engine over these bodies is a one-line delegation to the method of the same
 * name here, and the method's docblock on the engine is its contract. A
 * private member's docblock moved here with its body. The bodies the subflow
 * guards and the flow definitions keep (`./subflow-guards.ts`,
 * `./flow-definitions.ts`) are called with a host this module builds.
 *
 * The module reads what it does not own through the arguments the engine
 * hands its constructor, read at call time: the flow catalogue's maps and the
 * slot table through getter thunks, and the slot, holder and package readers,
 * the arming gate (`ExtensionsModule`) and the parked-run read
 * (`SuspensionModule`) through forwarding arrows. The slot module moves a
 * flow's records here through {@link EnablementModule.rekeyFlow}; a withdrawal
 * drops them through {@link EnablementModule.forgetFlow}.
 *
 * The module imports `engine.ts` for types only. `index.ts` re-exports
 * nothing from this module.
 */

import type { FlowParsed } from '@objectstack/spec/automation';
import type { AutomationContext, FlowUnboundCause, IPubSub, Logger } from '@objectstack/spec/contracts';
import { MetadataActivationClusterSync } from '@objectstack/core';
import { describeUnboundReason, hydrateFlowActivations, refreshFlowActivations, toggleFlow } from './flow-definitions.js';
import { FlowSwitchOrder } from './flow-switch-order.js';
import {
    describeDisabledFlow,
    subflowTargets,
    packagedSubflowCallers,
    refuseUnderReachingCallers,
    disabledPackagedSubflows,
    ledgerDisabledChainReaches,
    refuseEnableOntoDisabledSubflow,
    describeDisabledSubflows,
    rejudgeSubflowCallers,
    refuseCustomerAuthoredToggle,
} from './subflow-guards.js';
import { describeSubflowNoticeTrap, subflowNoticeTrap } from './subflow-notice-guard.js';
import { isSlotKeySpelling, unfiledFlowKey } from './flow-slots.js';
import { describeRegionSuspendingCall, regionSuspendingCall } from './subflow-region-guard.js';
import { branchSuspendingCall, describeBranchSuspendingCall } from './subflow-branch-guard.js';
import { describeSubflowRetriedCallout, subflowRetriedCallout } from './subflow-retry-guard.js';
import { FlowActivationProjection } from './flow-activation-projection.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';
import type { FlowActivationStore } from './engine-dispatch-store.js';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { ExtensionsModule } from './engine-extensions.js';
import type { SuspensionModule } from './engine-suspension.js';
import type { AutomationEngine } from './engine.js';
import type { FlowCatalogModule } from './engine-flow-catalog.js';
import type { FlowSlotsModule } from './engine-flow-slots.js';

/** Enablement and the activation ledger of one `AutomationEngine`. */
export class EnablementModule {

    /**
     * [ADR-0126 §7.2] Flows the durable ACTIVATION LEDGER currently marks
     * inactive — the local projection of `sys_metadata_activation`, keyed by
     * flow name. Membership means "a row says `active: false`"; absence means
     * the packaged default, ACTIVE (§4).
     *
     * ## ⛔ This is NOT the retired `flowEnabled` map under a new name
     *
     * That distinction is the whole point of ADR-0126 §7.2, so it is spelled out
     * rather than left to a reader's charity. The retired map was the TRUTH:
     * `toggleFlow` wrote it and nothing else recorded the bit, so the
     * off-switch was a name-keyed, unscoped, process-local value that one
     * tenant could set and every other tenant read. Three things are different
     * here, and each is load-bearing:
     *
     *   1. **It is a projection, not a source.** The only writers are
     *      {@link hydrateFlowActivations} (boot, from the ledger),
     *      {@link refreshFlowActivations} (from the ledger again, when
     *      another replica may have written it) and
     *      {@link toggleFlow} (which writes the durable row FIRST and updates
     *      this only after that write succeeds). There is no path that changes
     *      this set without the ledger changing, so it cannot drift into being
     *      an independent off-switch.
     *   2. **The write door is gated.** Reaching `toggleFlow` from the wire
     *      goes through the automation domain's activation gate: in `group` /
     *      `isolated` postures the write requires the platform operator, so
     *      the tenant-org-admin caller commit 02b41232d measured is refused before any
     *      of this runs (ADR-0126 §5).
     *   3. **It survives a restart** — because the row does. The retired map's
     *      cold-boot amnesia was recorded as "mitigating but not exculpating";
     *      durability is what turns the flip into a recorded administrator
     *      CHOICE (§6 wall 3) instead of a process accident.
     *
     * ## Why a projection at all, rather than reading the ledger per execute()
     *
     * Because the ledger has to be consulted at BIND time, not only at run
     * time: §7.2 requires the install-level row to unbind the trigger, so the
     * engine must know a flow's activation state at boot — before any
     * `execute()` — to decide whether to arm its trigger at all. Given that
     * boot read is required anyway, `execute()` consults its result rather
     * than issuing a datasource read on every single flow run.
     */
    // [ADR-0150 D4] Keyed by `(package, name)`: a row switches off the flow of
    // the package it names, read against the package that ships the name
    // today — see {@link FlowActivationProjection}.
    private readonly flowLedgerDisabled = new FlowActivationProjection({
        holderOf: (name) => this.packagedFlowOwner(name),
        // A package still holds `name` when the resolver reaches that
        // package's OWN flow for it; no resolver, no answer: stale.
        stillHolds: (name, packageId) => {
            const resolution = this.flowNameResolver?.(name, packageId);
            return resolution?.status === 'resolved' && resolution.via === 'own';
        },
        reportStale: ({ name, rowPackageId, holderPackageId }) =>
            this.logger.warn(
                `[Automation] The flow "${name}" is switched off by an activation row of package "${rowPackageId}", `
                    + `which no longer holds that name; package "${holderPackageId}" ships it today. The row still `
                    + 'switches the flow off. To keep it off or turn it on, switch the flow again: that writes '
                    + `package "${holderPackageId}"'s own row.`,
                { flow: name, rowPackageId, holderPackageId },
            ),
        slotOf: (key) => {
            const slot = this.flowSlots.slot(key);
            return slot ? { ...slot, shared: this.flowSlots.isShared(slot.name) } : undefined;
        },
        // [#31696, ADR-0150 D4] One warning, never a pick: the row fails closed.
        reportPackagelessOverShared: ({ name }) => {
            const holders = this.flowSlots.slotsOf(name).map((slot) => slot.packageId ?? '');
            this.logger.warn(
                `[Automation] The flow "${name}" is switched off by an activation row that names no package, and `
                    + `${holders.length} packages hold a flow of that name (${holders.map((h) => `"${h}"`).join(', ')}). `
                    + 'Such a row switches off the one holder of its name, and nothing says which of them that is, so '
                    + 'it keeps every package\'s flow of that name off that has no row of its own. To turn one on, '
                    + 'switch that package\'s flow: that writes its own row.',
                { flow: name, holders },
            );
        },
        // [#34655, ADR-0126 §4] With no row deciding, the package's default:
        // a flow shipped `defaultActive: false` is off until an administrator
        // switches it on. Read off the package's own body for the version
        // installed now, so an upgrade that changes the default moves an
        // installation no one switched, and a `.custom` override does not
        // move it ({@link FlowSlotsModule.packagedFlowDefault}).
        shipsOff: (key) => this.packagedFlowDefault(key) === false,
    });
    /**
     * The durable ledger behind {@link flowLedgerDisabled}. `null` until a host
     * attaches one via {@link setFlowActivationStore} — an engine with no
     * ObjectQL has no durable plane to write to, and says so at the moment of
     * a flip rather than reporting a durability it does not have.
     */
    private flowActivationStore: FlowActivationStore | null = null;

    /**
     * The one line every write to {@link flowActivationStore} takes its turn in,
     * with the projection and trigger changes that follow it: two switches sent
     * together, or a switch and a {@link bindPackagelessActivation}, never
     * interleave, so the row and the running state end on the same one.
     */
    private readonly flowSwitchOrder = new FlowSwitchOrder();

    /**
     * [ADR-0126 §4] The link from {@link flowLedgerDisabled} to the other
     * replicas' projections: every write to {@link flowActivationStore} is
     * announced on it, and a peer's write runs {@link refreshFlowActivations}.
     * Idle until {@link attachFlowActivationPubSub}.
     */
    private readonly flowActivationCluster = new MetadataActivationClusterSync({
        metadataType: 'flow',
        refresh: (attached) => this.refreshFlowActivations(attached),
        logger: () => this.logger,
    });

    /** [#31696] The ledger binds {@link bindPackagelessActivation} has begun and not yet settled. */
    private readonly pendingFlowActivationBinds = new Set<Promise<void>>();

    /**
     * [#17396] Flows `ExtensionsModule#activateFlowTrigger` refused to arm because
     * package-authored scheduled work is switched off on this deployment.
     *
     * ## Why a record and not a re-read
     *
     * `getTriggerBindingAudit()` runs long after the bind — at
     * `kernel:bootstrapped` and in the CLI startup summary, its only two
     * callers — and the switch is an ENVIRONMENT value that can move in
     * between. Asking
     * the environment again at read time was the first spelling and it is
     * measurably wrong: a flow the engine never even offered to its trigger was
     * reported as `binding failed — see earlier warnings`, which is the one
     * thing ruled item 6 forbids this state from reading as, and it pointed at
     * warnings that do not exist. The record answers the question the audit
     * actually asks — *why is this flow not armed* — with what happened.
     *
     * ## Why this is not a recorded startup verdict (AGENTS.md)
     *
     * The repo's rule forbids recording a conclusion drawn from a registry that
     * is still filling, because a provider registering a moment later cannot
     * undo the record. None of that applies: the input is an environment
     * variable, not a registry, and the record is not terminal —
     * `ExtensionsModule#activateFlowTrigger` DELETES the entry the moment a flow gets past
     * the gate, and {@link AutomationEngine.unregisterFlow} drops it with the flow. A later
     * registration under a switched-on deployment clears it by the ordinary
     * path.
     *
     * ## Why it records the SENTENCE, not just the flow
     *
     * [#21110] The reason depends on the policy that refused: a host-injected
     * per-kernel policy may carry its own `hostDisabledReason`, and only the
     * deployment's answer names `OS_AUTOMATION_SCHEDULED_WORK_ENABLED`. So the
     * value is `scheduledWorkDisabledReason(policy)` of the reading that
     * REFUSED, kept for the same reason the key is: a resolver re-asked at read
     * time may answer something else by then.
     */
    private readonly policyDisabledFlows = new Map<string, string>();
    /**
     * [#20725, ADR-0126 §7.3] Packaged callers `ExtensionsModule#activateFlowTrigger`
     * declined to arm because a packaged subflow they call is disabled — each
     * with the reason `/_status` and the binding audit read, naming those
     * subflows.
     *
     * A record, for {@link policyDisabledFlows}'s reason: the audit and the
     * status door run long after the bind, and must say what HAPPENED rather
     * than "binding failed". And not a terminal verdict either:
     * `ExtensionsModule#activateFlowTrigger` deletes the entry the moment the flow gets
     * past the gate, {@link rejudgeSubflowCallers} re-asks the gate for every
     * entry whenever one of its subflows changes state, and
     * {@link AutomationEngine.unregisterFlow} drops it with the flow.
     */
    private readonly subflowDeclinedFlows = new Map<string, string>();
    /**
     * [#28840] Flows `ExtensionsModule#activateFlowTrigger` declined to arm because a
     * `save_notice` of theirs runs after a `subflow` / `map` node whose child
     * flow can suspend, each with the reason `/_status` and the binding audit
     * read. A record for {@link subflowDeclinedFlows}'s reasons: deleted the
     * moment the flow gets past the gate, re-asked by
     * {@link rejudgeSubflowCallers} whenever a flow its calls reach is
     * registered, and dropped with the flow by {@link AutomationEngine.withdrawFlow}.
     */
    private readonly subflowNoticeDeclinedFlows = new Map<string, string>();
    /**
     * [#28897] Flows `ExtensionsModule#activateFlowTrigger` declined to arm because a
     * `subflow` / `map` node inside one of their region bodies calls a child
     * flow that can suspend, each with the reason `/_status` and the binding
     * audit read. A record for {@link subflowNoticeDeclinedFlows}'s reasons,
     * kept the same way: deleted the moment the flow gets past the gate,
     * re-asked by {@link rejudgeSubflowCallers}, dropped by
     * {@link AutomationEngine.withdrawFlow}.
     */
    private readonly subflowRegionDeclinedFlows = new Map<string, string>();
    /**
     * [#38876] Flows `ExtensionsModule#activateFlowTrigger` declined to arm because a
     * top-level `subflow` / `map` node whose child can suspend sits on a branch
     * that loses work when it parks, each with the reason `/_status` and the
     * binding audit read; kept as {@link subflowRegionDeclinedFlows} is.
     */
    private readonly subflowBranchDeclinedFlows = new Map<string, string>();
    /**
     * Flows `ExtensionsModule#activateFlowTrigger` declined to arm because they run after
     * a record change and a `subflow` / `map` node of theirs reaches an inline
     * outbound call that is retried, each with the reason `/_status` and the
     * binding audit read. A record for {@link subflowRegionDeclinedFlows}'s
     * reasons, kept the same way: deleted the moment the flow gets past the
     * gate, re-asked by {@link rejudgeSubflowCallers}, dropped by
     * {@link AutomationEngine.withdrawFlow}.
     */
    private readonly subflowRetryDeclinedFlows = new Map<string, string>();

    /**
     * @param collaborators the engine's holder of its logger, read at call time.
     * The others are the engine members the bodies read and do not own, each a
     * getter thunk (a field) or a forwarding arrow (a method), read at call
     * time: the flow catalogue's maps, the slot table and the name resolver;
     * the slot, holder and package readers; the arming gate and the trigger
     * registries (`ExtensionsModule`); and the parked-run read
     * (`SuspensionModule`).
     */
    constructor(
        private readonly collaborators: EngineCollaborators,
        private readonly readFlows: () => AutomationEngine['flows'],
        private readonly readFlowSlots: () => ReturnType<FlowSlotsModule['readFlowSlots']>,
        private readonly readFlowArms: FlowCatalogModule['readFlowArms'],
        private readonly readFlowStatusDisabled: FlowCatalogModule['readFlowStatusDisabled'],
        private readonly readFlowNameResolver: () => ReturnType<FlowSlotsModule['readFlowNameResolver']>,
        private readonly packagedFlowOwner: FlowSlotsModule['packagedFlowOwner'],
        private readonly packagedFlowDefault: FlowSlotsModule['packagedFlowDefault'],
        private readonly isPackagedFlow: FlowSlotsModule['isPackagedFlow'],
        private readonly armedFlowPackage: FlowSlotsModule['armedFlowPackage'],
        private readonly resolveFlowKey: FlowSlotsModule['resolveFlowKey'],
        private readonly resolveFlowCall: FlowSlotsModule['resolveFlowCall'],
        private readonly servedBareFlowKey: FlowSlotsModule['servedBareFlowKey'],
        private readonly flowSlotName: FlowSlotsModule['flowSlotName'],
        private readonly flowSlotKeysOf: FlowSlotsModule['flowSlotKeysOf'],
        private readonly isSharedFlowKey: FlowSlotsModule['isSharedFlowKey'],
        private readonly activateFlowTrigger: ExtensionsModule['activateFlowTrigger'],
        private readonly deactivateFlowTrigger: ExtensionsModule['deactivateFlowTrigger'],
        private readonly readBoundFlowTriggers: ExtensionsModule['readBoundFlowTriggers'],
        private readonly readTriggers: ExtensionsModule['readTriggers'],
        private readonly parkedRunsOf: SuspensionModule['parkedRunsOf'],
    ) {}

    // The engine fields the bodies read, each read through its getter thunk at
    // the moment the body reads it, as the bodies read them on the engine.
    private get logger(): Logger { return this.collaborators.logger; }
    private get flows(): AutomationEngine['flows'] { return this.readFlows(); }
    private get flowSlots(): ReturnType<FlowSlotsModule['readFlowSlots']> { return this.readFlowSlots(); }
    private get flowArms(): ReturnType<FlowCatalogModule['readFlowArms']> { return this.readFlowArms(); }
    private get flowStatusDisabled(): ReturnType<FlowCatalogModule['readFlowStatusDisabled']> { return this.readFlowStatusDisabled(); }
    private get flowNameResolver(): ReturnType<FlowSlotsModule['readFlowNameResolver']> { return this.readFlowNameResolver(); }

    /** `AutomationEngine#setFlowActivationStore`; the method's docblock there is its contract. */
    setFlowActivationStore(store: FlowActivationStore): void {
        this.flowActivationStore = store;
    }

    /** `AutomationEngine#hydrateFlowActivations`; the method's docblock there is its contract. */
    hydrateFlowActivations(): Promise<string[]> {
        // The body lives in ./flow-definitions.ts (#25222).
        const readFlowActivationStore = () => this.flowActivationStore;
        const host: ThisParameterType<typeof hydrateFlowActivations> = {
            get flowActivationStore() { return readFlowActivationStore(); },
            flowLedgerDisabled: this.flowLedgerDisabled,
            flows: this.flows,
            activateFlowTrigger: (...a) => this.activateFlowTrigger(...a),
            deactivateFlowTrigger: (...a) => this.deactivateFlowTrigger(...a),
            rejudgeSubflowCallers: (...a) => this.rejudgeSubflowCallers(...a),
            flowSlotKeysOf: (...a) => this.flowSlotKeysOf(...a),
        };
        return hydrateFlowActivations.call(host);
    }

    /**
     * [ADR-0126 §4] `AutomationEngine#attachFlowActivationPubSub`: attach a
     * cluster pub/sub transport to the packaged-flow switch. A switch thrown
     * here then tells the other replicas, and a peer's switch makes this
     * engine read the shared ledger again and arm or unbind the flows whose
     * row moved. Called by `MetadataClusterBridgePlugin` in
     * `@objectstack/service-cluster` at `kernel:ready` (lane 7 of
     * `content/docs/kernel/cluster.mdx` §6.2), which finds the engine's member
     * by name, so neither package depends on the other.
     *
     * While attached the ledger is also read on a timer, because the bus
     * delivers at most once: see {@link MetadataActivationClusterSync}.
     *
     * @returns a disposer that detaches the transport.
     */
    attachFlowActivationPubSub(pubsub: IPubSub, nodeId: string): () => void {
        return this.flowActivationCluster.attach(pubsub, nodeId);
    }

    /**
     * `AutomationEngine#resyncFlowActivationPubSub`: the cluster connection
     * came back after an outage, so the ledger is read again. A no-op until a
     * transport is attached.
     */
    resyncFlowActivationPubSub(): Promise<void> {
        return this.flowActivationCluster.resync();
    }

    /**
     * Read the ledger again and follow it ({@link flowActivationCluster}). In
     * turn with this engine's own switches, so rows read before one of them
     * are never applied after it.
     */
    private refreshFlowActivations(attached: () => boolean): Promise<void> {
        // The body lives in ./flow-definitions.ts (#25222).
        return this.flowSwitchOrder.run(() => refreshFlowActivations.call({
            flowActivationStore: this.flowActivationStore,
            flowLedgerDisabled: this.flowLedgerDisabled,
            flows: this.flows,
            activateFlowTrigger: (...a) => this.activateFlowTrigger(...a),
            deactivateFlowTrigger: (...a) => this.deactivateFlowTrigger(...a),
            rejudgeSubflowCallers: (...a) => this.rejudgeSubflowCallers(...a),
            logger: this.logger,
        }, attached));
    }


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
    isFlowEnabled(name: string): boolean {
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
    describeDisabledFlow(flowName: string): string {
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
    subflowTargets(flow: FlowParsed): string[] {
        // The body lives in ./subflow-guards.ts (#25222).
        const targets = subflowTargets(flow);
        // [ADR-0150 D3/D4, #31696] A name two slots hold is the slot the
        // calling flow's package resolves it to — what its run dispatches.
        if (!targets.some((target) => this.flowSlots.isShared(target) || isSlotKeySpelling(target))) return targets;
        const arm = this.flowArms.get(flow);
        const caller = arm?.source === 'package' ? (arm.holder ?? arm.packageId ?? null) : null;
        const callerKey = caller === null ? [...this.flows].find(([, body]) => body === flow)?.[0] : undefined;
        return targets.map((target) => (this.flowSlots.isShared(target) || isSlotKeySpelling(target) ? this.resolvedFlowCallKey(target, caller, callerKey) : target));
    }

    /**
     * [ADR-0150 D3/D4, #31696] The key the bare `name` a `subflow` / `map`
     * node calls resolves to from `callerPackageId`; the name itself, which
     * no slot files, when it is refused — read as an absent child, the way a
     * run's node reads the refusal. `callerKey` is the calling flow's slot
     * key, for a caller no package ships: its run's call is resolved from the
     * package that stores it ({@link FlowSlotsModule.resolveFlowCall}).
     */
    resolvedFlowCallKey(name: string, callerPackageId: string | null, callerKey?: string): string {
        // [#33386] Over every holder: the guards record an arming verdict.
        const resolved = callerPackageId === null && callerKey !== undefined
            ? this.resolveFlowCall(name, callerKey, { durable: true })
            : this.resolveFlowKey(name, callerPackageId, { durable: true });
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
    declineOntoDisabledSubflows(flowName: string, triggerType: string): boolean {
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
    declineOntoSuspendingSubflowNotice(flowName: string, triggerType: string): boolean {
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
    declineOntoRegionSuspendingCall(flowName: string, triggerType: string): boolean {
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
    declineOntoBranchSuspendingCall(flowName: string, triggerType: string): boolean {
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
    declineOntoSubflowRetriedCallout(flowName: string, triggerType: string): boolean {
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

    /** `AutomationEngine#toggleFlow`; the method's docblock there is its contract. */
    toggleFlow(name: string, enabled: boolean, caller?: Pick<AutomationContext, 'userId'>): Promise<void> {
        // In turn ({@link flowSwitchOrder}), and the name is resolved at that
        // turn: the slot it means can move while the switch waits.
        return this.flowSwitchOrder.run(async () => {
            // [#31696] A name two packages hold is refused (409, naming both):
            // {@link toggleFlowSlot} switches one package's flow. [#33386] Over
            // the served holders: one served holder's flow is switched, none is
            // not found ({@link servedBareFlowKey}).
            const key = this.servedBareFlowKey(name);
            if (key === undefined) throw new Error(`Flow '${name}' not found`);
            await this.toggleFlowKey(key, enabled, caller);
        });
    }

    /** `AutomationEngine#toggleFlowSlot`; the method's docblock there is its contract. */
    toggleFlowSlot(packageId: string, name: string, enabled: boolean, caller?: Pick<AutomationContext, 'userId'>): Promise<void> {
        // In turn, and resolved at that turn, as {@link toggleFlow}.
        return this.flowSwitchOrder.run(async () => {
            const key = this.flowSlots.keyOf(name, packageId);
            if (key === undefined) throw new Error(`Flow '${name}' of package '${packageId}' not found`);
            await this.toggleFlowKey(key, enabled, caller);
        });
    }

    /** One switch, by slot key. Only ever run as a turn of {@link flowSwitchOrder}. */
    private toggleFlowKey(name: string, enabled: boolean, caller?: Pick<AutomationContext, 'userId'>): Promise<void> {
        // The body lives in ./flow-definitions.ts (#25222).
        const readFlowActivationStore = () => this.flowActivationStore;
        const host: ThisParameterType<typeof toggleFlow> = {
            flows: this.flows,
            refuseCustomerAuthoredToggle: (...a) => this.refuseCustomerAuthoredToggle(...a),
            flowStatusDisabled: this.flowStatusDisabled,
            packagedFlowOwner: (...a) => this.packagedFlowOwner(...a),
            refuseEnableOntoDisabledSubflow: (...a) => this.refuseEnableOntoDisabledSubflow(...a),
            packagedSubflowCallers: (...a) => this.packagedSubflowCallers(...a),
            isFlowEnabled: (...a) => this.isFlowEnabled(...a),
            parkedRunsOf: (...a) => this.parkedRunsOf(...a),
            refuseUnderReachingCallers: (...a) => this.refuseUnderReachingCallers(...a),
            get flowActivationStore() { return readFlowActivationStore(); },
            logger: this.logger,
            flowLedgerDisabled: this.flowLedgerDisabled,
            activateFlowTrigger: (...a) => this.activateFlowTrigger(...a),
            deactivateFlowTrigger: (...a) => this.deactivateFlowTrigger(...a),
            rejudgeSubflowCallers: (...a) => this.rejudgeSubflowCallers(...a),
            flowSlotName: (...a) => this.flowSlotName(...a),
            isSharedFlowKey: (...a) => this.isSharedFlowKey(...a),
            announceFlowSwitch: () => this.flowActivationCluster.announce(),
        };
        return toggleFlow.call(host, name, enabled, caller);
    }

    /**
     * [ADR-0150 D3/D4, #31696] The key a call by the bare `name` in the flow
     * filed under `caller` dispatches to — the subflow guards' reading of a
     * call, the one a run makes ({@link FlowSlotsModule.resolveFlowCall}). An arrow, so the
     * guards can hold it.
     */
    readonly flowCallKey = (caller: string, name: string): string => {
        if (isSlotKeySpelling(name)) return unfiledFlowKey(name);
        if (!this.flowSlots.isShared(name)) return name;
        return this.resolvedFlowCallKey(name, this.armedFlowPackage(caller) ?? null, caller);
    };

    /**
     * [ADR-0126 §7.3] Packaged flows that invoke `name` as a subflow — the
     * callers the DISABLE direction of the guard judges.
     *
     * Only PACKAGED callers are reported: §7.3's rationale is that a VENDOR
     * flow would break mid-run at its subflow node. A caller the customer
     * authored is theirs to fix, and refusing on it would make the packaged
     * artifact hostage to a tenant's own flow.
     *
     * Every packaged caller is reported, whatever its own activation state.
     * Which of them still GUARD — can still reach the subflow node — is
     * {@link refuseUnderReachingCallers}'s question, not this scan's.
     */
    packagedSubflowCallers(name: string): string[] {
        // The body lives in ./subflow-guards.ts (#25222).
        const host: ThisParameterType<typeof packagedSubflowCallers> = {
            flows: this.flows,
            isPackagedFlow: (...a) => this.isPackagedFlow(...a),
            subflowTargets: (...a) => this.subflowTargets(...a),
        };
        return packagedSubflowCallers.call(host, name);
    }

    /**
     * [ADR-0126 §7.3, the disable direction] Refuse switching `name` off while
     * a packaged flow can still REACH it as a subflow, naming each such caller
     * and the step that lets the disable complete.
     *
     * Reachability, not the caller's switch — triage's answer A on #20678,
     * the reading of §7.3's own rationale. Switching a caller off stops its
     * NEW runs only: a run it had already parked — at a `wait`, an `approval`,
     * a `screen`, or at a `map` node between two items — resumes through
     * {@link AutomationEngine.resume}, which does not consult activation, and walks on into its
     * subflow node. So a packaged caller guards when:
     *  - it is ENABLED ({@link isFlowEnabled}) — the step is to disable it; or
     *  - it is disabled, by the ledger or by its definition's `status` alike,
     *    and holds a parked run (`SuspensionModule#parkedRunsOf`) — the step is to cancel
     *    each named run through the operator cancel door (ADR-0044) or to let
     *    it finish.
     * A disabled caller with no parked run cannot reach the node, and does not
     * guard.
     *
     * `parked` is `SuspensionModule#parkedRunsOf` over the switched-off `callers`, read by
     * {@link toggleFlow} only when there is one to judge — so a flow whose
     * callers are all armed never touches the run stores, and awaits nothing
     * it did not await before.
     *
     * ## [#20725] The removal door, through the same family
     *
     * `act: 'remove'` is {@link AutomationEngine.unregisterFlow} — the `DELETE /automation/:name`
     * door, synchronous by the `IAutomationService.unregisterFlow` contract, so
     * it cannot await `SuspensionModule#parkedRunsOf` and passes no `parked`. It decides
     * the same reachability without that read:
     *  - an ENABLED caller reaches `name` — the step is to disable it first,
     *    exactly as on the disable door;
     *  - a switched-off caller reaches `name` only through a parked run, and a
     *    run that resumes into a DISABLED `name` already fails on its refusal —
     *    so once `name` is switched off, removing it breaks nothing that was
     *    not already broken, and a switched-off caller does not guard;
     *  - while `name` is still ENABLED, whether a switched-off caller holds a
     *    parked run is the one question this door cannot read. It does not
     *    guess and it does not read a second way: the step it names is the
     *    disable door, which reads that answer completely (both run stores,
     *    every run of the named callers) and names each run to cancel — and
     *    once that door has switched `name` off, the removal completes.
     * ⛔ No second reading of "who reaches this subflow": the callers are
     * {@link packagedSubflowCallers}, "armed" is {@link isFlowEnabled}, and the
     * parked-run question is left to the one door that asks it.
     *
     * ADR-0112 envelope unchanged: `DELETE_RESTRICTED` / 409, and
     * `subflowCallers` lists exactly the callers that guard.
     */
    refuseUnderReachingCallers(
        name: string,
        act: 'disable' | 'remove',
        callers: string[],
        parked: ReadonlyMap<string, string[]>,
    ): void {
        // The body lives in ./subflow-guards.ts (#25222).
        const host: ThisParameterType<typeof refuseUnderReachingCallers> = {
            isFlowEnabled: (...a) => this.isFlowEnabled(...a),
        };
        refuseUnderReachingCallers.call(host, name, act, callers, parked);
    }

    /**
     * [ADR-0126 §7.3, the enable direction] The packaged subflows a packaged
     * flow `name` calls that may not run now ({@link isFlowEnabled}), each
     * with the disable dimension(s) holding it off — the enable direction of
     * the guard refuses on these, because a caller re-armed onto a disabled
     * child fails at its subflow node on the child's `FLOW_DISABLED`: the same
     * late, inexplicable failure the disable direction refuses to cause.
     *
     * Both dimensions are reported, not just the verdict, because the remedy
     * differs and a refusal must prescribe one the caller can complete: the
     * activation switch moves only the LEDGER bit, so "enable the subflow
     * first" re-arms a ledger-disabled child and does nothing for one whose
     * definition's `status` disables it.
     *
     * ⛔ A child in a CYCLE of switched-off flows with `name` is not reported.
     * Enabling that child goes through this same guard, which would refuse it
     * on the chain leading back to `name` — so every order is refused and no
     * sequence the refusal could name completes. Only a chain of LEDGER-
     * disabled flows closes that loop: a status-disabled link is re-armed by
     * publishing its definition, a door this guard does not sit on, and an
     * enabled link does not refuse at all.
     *
     * ⛔ And the exemption answers the LEDGER bit only, so it is asked only of
     * a child whose status does not disable it too. A child disabled BOTH ways
     * inside such a cycle is still reported: no enable order re-arms a status,
     * so the cycle is no reason to leave its publish remedy unnamed — and
     * skipping it would arm the caller onto a child that stays disabled.
     *
     * ⛔ [#20725] And only while `name` ITSELF is ledger-disabled — the one
     * state in which the loop closes. The arming gate
     * ({@link declineOntoDisabledSubflows}) asks this same question of a flow
     * it is about to arm, which is ENABLED: enabling its child then refuses
     * nothing on the chain back to it, so no order is blocked, and exempting
     * the child would arm the caller onto it. In the enable direction `name`
     * is always ledger-disabled here ({@link refuseEnableOntoDisabledSubflow}
     * returns before asking otherwise), so what that door answers is unchanged.
     */
    disabledPackagedSubflows(name: string): Array<{ name: string; ledger: boolean; status?: string }> {
        // The body lives in ./subflow-guards.ts (#25222).
        const host: ThisParameterType<typeof disabledPackagedSubflows> = {
            flows: this.flows,
            flowLedgerDisabled: this.flowLedgerDisabled,
            subflowTargets: (...a) => this.subflowTargets(...a),
            isPackagedFlow: (...a) => this.isPackagedFlow(...a),
            isFlowEnabled: (...a) => this.isFlowEnabled(...a),
            flowStatusDisabled: this.flowStatusDisabled,
            ledgerDisabledChainReaches: (...a) => this.ledgerDisabledChainReaches(...a),
        };
        return disabledPackagedSubflows.call(host, name);
    }

    /**
     * Whether `to` is reachable from `from` along packaged subflow calls
     * whose every intermediate flow is ledger-disabled — the loop
     * {@link disabledPackagedSubflows} must not guard on.
     */
    ledgerDisabledChainReaches(from: string, to: string): boolean {
        // The body lives in ./subflow-guards.ts (#25222).
        const host: ThisParameterType<typeof ledgerDisabledChainReaches> = {
            flows: this.flows,
            subflowTargets: (...a) => this.subflowTargets(...a),
            flowLedgerDisabled: this.flowLedgerDisabled,
            isPackagedFlow: (...a) => this.isPackagedFlow(...a),
        };
        return ledgerDisabledChainReaches.call(host, from, to);
    }

    /**
     * [ADR-0126 §7.3, the enable direction] Refuse re-arming a packaged caller
     * onto a packaged subflow that may not run, naming each child and the
     * remedy its real state admits.
     *
     * Only a RE-enable is judged: a flow the ledger holds off. Enabling a flow
     * that is already armed re-arms nothing, and refusing it would report a
     * running flow as one that "cannot be enabled". Only a PACKAGED caller is
     * judged, for the disable direction's reason: a flow the customer
     * authored is theirs to arm.
     *
     * ADR-0112 envelope: code AND status. `RESOURCE_CONFLICT` (409) is the
     * standard catalog's generic "the request conflicts with the resource's
     * current state" member — ⛔ no new ledger entry is minted. Not the
     * disable direction's `DELETE_RESTRICTED`: its `DELETE_` prefix rests on
     * disabling a shipped flow being equivalent to deleting it, and enabling
     * is the opposite act.
     */
    refuseEnableOntoDisabledSubflow(name: string): void {
        // The body lives in ./subflow-guards.ts (#25222).
        const host: ThisParameterType<typeof refuseEnableOntoDisabledSubflow> = {
            flowLedgerDisabled: this.flowLedgerDisabled,
            isPackagedFlow: (...a) => this.isPackagedFlow(...a),
            disabledPackagedSubflows: (...a) => this.disabledPackagedSubflows(...a),
            describeDisabledSubflows: (...a) => this.describeDisabledSubflows(...a),
        };
        refuseEnableOntoDisabledSubflow.call(host, name);
    }

    /**
     * [ADR-0126 §7.3] Each disabled subflow with the dimension(s) holding it
     * off, and the remedy its REAL state admits — ONE wording for the enable
     * refusal ({@link refuseEnableOntoDisabledSubflow}) and the arming gate's
     * warning and `/_status` reason ({@link declineOntoDisabledSubflows}), so
     * no two of them can name different steps for the same child.
     *
     * `switchPhrase` names the activation switch as the reader meets it: "this
     * switch" to the administrator who just used it, "the activation switch"
     * everywhere else.
     */
    describeDisabledSubflows(
        disabled: Array<{ name: string; ledger: boolean; status?: string }>,
        switchPhrase: 'this switch' | 'the activation switch',
    ): { reasons: string[]; remedy: string } {
        // The body lives in ./subflow-guards.ts (#25222).
        return describeDisabledSubflows(disabled, switchPhrase);
    }

    /**
     * [#20725, ADR-0126 §7.3] `subflow` just changed state — (re)registered,
     * switched on or off, or read off the ledger at boot — so ask the arming
     * gate again for each packaged flow that calls it, where the answer can
     * have moved:
     *  - a caller the gate DECLINED is re-offered to it, so a caller that
     *    "registers and stays unarmed" is armed the moment its subflow is
     *    enabled, through the one gate, rather than staying enabled-but-unbound
     *    until a restart;
     *  - an ARMED caller whose subflows the gate would now decline on is
     *    unbound and offered again, so a subflow republished `obsolete`, or
     *    switched off by the ledger at boot after a trigger armed its caller,
     *    does not leave that caller armed onto it.
     * Every other caller is left exactly as it is: an armed caller whose
     * subflows are all enabled is not stopped and restarted, and a caller
     * unbound for a reason of its own is not re-offered here.
     *
     * [#28840] And the save-notice half of the gate, for every flow whose
     * calls reach `subflow`, directly or through other flows, packaged or
     * not: whether a child can suspend is read through its own calls, so a
     * change two calls away moves the answer. A caller that half declined is
     * re-offered, and an armed caller it would now decline is unbound and
     * offered again, both through the one gate.
     *
     * [#28897] The region half reads the same children through the same
     * calls, so the same callers are re-asked for it, the same way; so does
     * the branch half (#38876).
     */
    rejudgeSubflowCallers(subflow: string): void {
        // The body lives in ./subflow-guards.ts (#25222).
        const host: ThisParameterType<typeof rejudgeSubflowCallers> = {
            boundFlowTriggers: this.readBoundFlowTriggers(),
            subflowDeclinedFlows: this.subflowDeclinedFlows,
            subflowNoticeDeclinedFlows: this.subflowNoticeDeclinedFlows,
            subflowRegionDeclinedFlows: this.subflowRegionDeclinedFlows,
            subflowBranchDeclinedFlows: this.subflowBranchDeclinedFlows,
            subflowRetryDeclinedFlows: this.subflowRetryDeclinedFlows,
            flows: this.flows,
            subflowTargets: (...a) => this.subflowTargets(...a),
            packagedSubflowCallers: (...a) => this.packagedSubflowCallers(...a),
            disabledPackagedSubflows: (...a) => this.disabledPackagedSubflows(...a),
            deactivateFlowTrigger: (...a) => this.deactivateFlowTrigger(...a),
            activateFlowTrigger: (...a) => this.activateFlowTrigger(...a),
            flowCallKey: this.flowCallKey,
        };
        rejudgeSubflowCallers.call(host, subflow);
    }

    /**
     * [#20726, ADR-0126 §7.2] Refuse the toggle door for a flow no package
     * ships — loudly, naming that flow's own switch, and before anything is
     * written or changed.
     *
     * ## Why the door switches packaged flows only
     *
     * The door records an installation's CHOICE about a packaged artifact in
     * `sys_metadata_activation`, whose rows each name "the package that ships
     * the base artifact" (§4), and §7.2 makes that row "the sanctioned
     * off-switch for packaged flows". A flow authored in this deployment has
     * no such package, and it already has an off-switch of its own: its
     * definition's `status` (`obsolete` / `invalid` disarm it, see
     * {@link AutomationEngine.registerFlow}; {@link isFlowEnabled} composes the two). Writing
     * it into the ledger anyway would give it a SECOND off-switch under a
     * package key its declaration excludes — with an empty id the durable
     * store refused the write with a validation error naming a field the
     * caller never sent, and with a sentinel id it would record a package
     * that ships nothing.
     *
     * ⛔ The door does not rewrite the definition's `status` itself either:
     * that would make it a second write door into definitions. It names the
     * flow's update door instead — `PUT /automation/:name`, which drives
     * {@link AutomationEngine.registerFlow} with the complete definition.
     *
     * "No package ships it" is {@link AutomationEngine.packagedFlowOwner} answering nothing —
     * the one reading the §7.3 guards already ask, ⛔ never a second one.
     * [#20761] That is the loader's set, never the definition's own stamps: a
     * runtime row carrying the `sys_metadata` sentinel, a tenant-authored row
     * bound to an app package, and a definition an authoring door registered
     * with a package's stamps on it are all refused exactly as a flow with no
     * package envelope at all is — the server's fact decides, not what the
     * body says.
     *
     * ADR-0112 envelope: code AND status. `RESOURCE_CONFLICT` (409) is the
     * standard catalog's "the request conflicts with the resource's current
     * state" member — the flow exists and the request is well-formed, but the
     * target's provenance does not admit the act — and it is the code this
     * same door already answers for its other state conflict (the §7.3
     * enable guard), so the door speaks one dialect. ⛔ No new ledger entry is
     * minted. Not a 400: nothing about the request is malformed. Not a 403:
     * no caller could be authorized into it. Not `DELETE_RESTRICTED`: that
     * member means dependencies.
     *
     * ## A customer flow a ledger row ALREADY holds off
     *
     * The ledger is keyed by name, and a row can already stand under a
     * customer flow's name: this door used to accept a customer flow whose
     * package id was non-empty (the sentinel and app-bound shapes above) and
     * wrote one, and a customer overlay can shadow a packaged flow the ledger
     * switched off. A status does not clear such a row ({@link isFlowEnabled}
     * composes the two, neither overrides the other), so for that flow the
     * refusal must not stop at "publish it `active`" — a step that completes
     * nothing. It names the one that does, and the one the `FLOW_DISABLED`
     * refusal already names for a ledger-held flow: a clone under a new name
     * (ADR-0126 §7.1), which no row holds. Still nothing is written: which
     * rows this door should clear is not this refusal's to decide.
     */
    refuseCustomerAuthoredToggle(name: string, enabled: boolean): void {
        // The body lives in ./subflow-guards.ts (#25222).
        const host: ThisParameterType<typeof refuseCustomerAuthoredToggle> = {
            isPackagedFlow: (...a) => this.isPackagedFlow(...a),
            flowLedgerDisabled: this.flowLedgerDisabled,
        };
        refuseCustomerAuthoredToggle.call(host, name, enabled);
    }

    /**
     * [#17396 ruled item 6, #18235] The ONE place that decides why a registered
     * flow is not armed — both the status door ({@link AutomationEngine.getFlowRuntimeStates})
     * and the boot-time audit ({@link AutomationEngine.getTriggerBindingAudit}) read it, so the
     * sentence an operator sees in Studio and the one the CLI prints cannot
     * drift apart. `undefined` means this flow has no unbound reason to report:
     * it is bound, it is disabled, or it declares no trigger at all.
     *
     * [#23842] Each branch answers its sentence AND its closed
     * `FlowUnboundCause` together, so the status door can let a consumer
     * classify a row without parsing the sentence — one value per branch,
     * stamped where the branch is decided, never inferred from the text.
     *
     * The POLICY branch outranks both binding branches, and deliberately so.
     * When package-authored scheduled work is off, neither of the other two
     * reasons is true in any useful sense: the trigger was never called, so
     * nothing "failed", and registering the missing trigger would change
     * nothing, so "add requires: ['triggers']" is a remedy that does not work.
     * ⛔ Never reported as "binding failed" — a binding failure is a defect with
     * an engineering remedy, while this is a deployment policy with an operator
     * remedy, and the two send the reader to different places.
     *
     * ⛔ Read from the RECORD, never re-derived from the environment here.
     * Re-deriving was the first spelling and it was measured wrong: both
     * callers run long after the bind, so an environment that moved in
     * between — an operator setting the switch, a test restoring it — makes
     * this report *binding failed* for a flow whose trigger was never called.
     * The record says what HAPPENED; `activateFlowTrigger` clears it the moment
     * the flow gets past the gate. [#21110] And it holds the SENTENCE, not just
     * the fact: `scheduledWorkDisabledReason` of the policy reading that
     * refused, so a host-injected OFF reports the host's reason here and the
     * deployment switch's sentence is reported only where that switch decided.
     *
     * @param resolved the caller's already-resolved binding, so neither door
     *   pays for a second `ExtensionsModule#resolveTriggerBinding` on the same row.
     */
    describeUnboundReason(
        name: string,
        resolved: { triggerType: string } | undefined,
    ): { reason: string; cause: FlowUnboundCause } | undefined {
        // The body lives in ./flow-definitions.ts (#25222).
        const host: ThisParameterType<typeof describeUnboundReason> = {
            isFlowEnabled: (...a) => this.isFlowEnabled(...a),
            boundFlowTriggers: this.readBoundFlowTriggers(),
            policyDisabledFlows: this.policyDisabledFlows,
            subflowDeclinedFlows: this.subflowDeclinedFlows,
            subflowNoticeDeclinedFlows: this.subflowNoticeDeclinedFlows,
            subflowRegionDeclinedFlows: this.subflowRegionDeclinedFlows,
            subflowBranchDeclinedFlows: this.subflowBranchDeclinedFlows,
            subflowRetryDeclinedFlows: this.subflowRetryDeclinedFlows,
            triggers: this.readTriggers(),
        };
        return describeUnboundReason.call(host, name, resolved);
    }

    /**
     * [#31696, ADR-0150 D4, epic red line 1] After the boot's holders have
     * converged ({@link AutomationEngine.sealFlowHolders}), a name's one holder is getting a
     * second: an activation row naming no package was that holder's switch
     * (D8), so it is bound to it, in the ledger first and in the projection
     * once that write lands. Until then the row keeps every holder off
     * ({@link FlowActivationProjection}); a failed write leaves it so (past a
     * restart too), said once. A row read over two holders is never bound.
     * The write takes its turn behind any switch already under way; when that
     * switch wrote the holder's own row, that row is its switch and nothing is
     * bound over it.
     * {@link flowActivationBinds} settles once the write has.
     */
    bindPackagelessActivation(name: string, holder: string): void {
        if (!this.flowLedgerDisabled.canBindPackageless(name, holder)) return;
        const store = this.flowActivationStore;
        // The other holders were held off while the row named no package.
        const armHeldOff = () => {
            for (const key of this.flowSlots.keysOf(name)) {
                if (!this.flows.has(key) || this.flowLedgerDisabled.has(key)) continue;
                this.activateFlowTrigger(key);
                this.rejudgeSubflowCallers(key);
            }
        };
        const bound = () => {
            this.flowLedgerDisabled.bindPackageless(name, holder);
            this.logger.info(
                `[Automation] The flow "${name}" is switched off by an activation row that names no package, and a second `
                    + `package now holds a flow of that name: the row is now the switch of package "${holder}", which held `
                    + 'the name alone.',
                { flow: name, packageId: holder },
            );
            armHeldOff();
        };
        if (!store) {
            bound();
            return;
        }
        this.flowLedgerDisabled.beginBindPackageless(name);
        const write = this.flowSwitchOrder
            .run(async () => {
                // Off the placement's own call stack, whether or not a switch is under way.
                await Promise.resolve();
                if (this.flowLedgerDisabled.hasOwnRow(name, holder)) {
                    this.flowLedgerDisabled.endBindPackageless(name);
                    armHeldOff();
                    return;
                }
                try {
                    await store.setActive({ name, packageId: holder, active: false }, { adoptPackageless: true });
                } catch (err) {
                    this.flowLedgerDisabled.failBindPackageless(name);
                    this.logger.warn(
                        `[Automation] The flow "${name}" is switched off by an activation row that names no package, and a `
                            + `second package now holds a flow of that name. Writing that row as package "${holder}"'s own `
                            + 'row failed, so the row still names no package and keeps every package\'s flow of that name '
                            + 'off. To turn one on, switch that package\'s flow: that writes its own row.',
                        { flow: name, packageId: holder, ...describeThrownForLog(err) },
                    );
                    return;
                }
                this.flowActivationCluster.announce();
                bound();
            })
            .finally(() => this.pendingFlowActivationBinds.delete(write));
        this.pendingFlowActivationBinds.add(write);
    }

    /** `AutomationEngine#flowActivationBinds`; the method's docblock there is its contract. */
    async flowActivationBinds(): Promise<void> {
        while (this.pendingFlowActivationBinds.size > 0) {
            await Promise.allSettled([...this.pendingFlowActivationBinds]);
        }
    }

    /**
     * [#31696, ADR-0150 D4] Before the boot's holders have converged
     * ({@link AutomationEngine.sealFlowHolders}), a name's one holder is getting
     * a second: a package-less disable row read now is read as one first read
     * under two holders, so it is never bound to either (the slot table's
     * placement asks this; {@link bindPackagelessActivation} binds one after
     * the seal).
     */
    refusePackagelessBind(name: string, holder: string): void {
        this.flowLedgerDisabled.refusePackagelessBind(name, holder);
    }

    /**
     * [#17396] The reason the scheduled-work policy refused to arm `name`, as
     * {@link policyDisabledFlows} recorded it, or `undefined`. The arming gate
     * (`ExtensionsModule#activateFlowTrigger`) reads it before it records again.
     */
    policyDisabledReason(name: string): string | undefined {
        return this.policyDisabledFlows.get(name);
    }

    /** [#17396] Record that the scheduled-work policy refused to arm `name`, with the sentence of the reading that refused. */
    notePolicyDisabled(name: string, reason: string): void {
        this.policyDisabledFlows.set(name, reason);
    }

    /** [#17396] `name` got past the policy gate: drop its refusal. */
    clearPolicyDisabled(name: string): void {
        this.policyDisabledFlows.delete(name);
    }

    /**
     * A flow is withdrawn: drop the records this module keeps of it, the
     * policy refusal and each decline of the arming gate.
     *
     * [#17396] Dropped with the flow, unlike {@link flowLedgerDisabled}: that
     * one mirrors a DURABLE row and must survive, while these record an
     * in-process bind attempt that no longer has a subject.
     */
    forgetFlow(name: string): void {
        this.policyDisabledFlows.delete(name);
        this.subflowDeclinedFlows.delete(name);
        this.subflowNoticeDeclinedFlows.delete(name);
        this.subflowRegionDeclinedFlows.delete(name);
        this.subflowBranchDeclinedFlows.delete(name);
        this.subflowRetryDeclinedFlows.delete(name);
    }

    /**
     * [#31696] A slot change moved the flow filed under `from` to `to`: move
     * the policy refusal and each decline record with it. The activation
     * projection does not move: it reads a key's slot through the slot table
     * at question time.
     */
    rekeyFlow(from: string, to: string): void {
        const maps: Array<Map<string, string>> = [
            this.policyDisabledFlows,
            this.subflowDeclinedFlows,
            this.subflowNoticeDeclinedFlows,
            this.subflowRegionDeclinedFlows,
            this.subflowBranchDeclinedFlows,
            this.subflowRetryDeclinedFlows,
        ];
        for (const map of maps) {
            const records: Map<string, unknown> = map;
            if (!records.has(from)) continue;
            records.set(to, records.get(from));
            records.delete(from);
        }
    }
}
