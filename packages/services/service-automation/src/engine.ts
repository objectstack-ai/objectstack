// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { AtRestFinding, FlowParsed, FlowNodeParsed, ParsePosture } from '@objectstack/spec/automation';
import type {
    ExecutionStatus,
    ActionDescriptor,
    FlowRunSummary,
} from '@objectstack/spec/automation';
import type { AutomationContext, AutomationResult, ResumeSignal, IAutomationService, RunListResult, ScreenSpec, ConnectorSourcePullRequest, ConnectorSourcePullResult, ConnectorCredentialRef, ConnectorCredentialSetRequest, ConnectorCredentialClearRequest, ConnectorConnectionState, ConnectorConnectionRequest, ConnectorConnectionBegin, ConnectorConnectionCallbackRequest, FlowDryRunOptions, FlowDryRunResult, RecordUpdateStartsInput } from '@objectstack/spec/contracts';
import type { FlowRegistration, FlowRegistrationRefusal, RecordUpdateStart } from '@objectstack/spec/api';
import type { IPubSub, Logger } from '@objectstack/spec/contracts';
import { type ConversionNotice, type ConversionTodoNotice } from '@objectstack/spec';
// [ADR-0126 §7.3, #20761] "Does a code package ship this flow?" is NOT read
// off a definition here. The subflow guards, the arming gate and the
// activation door ask {@link AutomationEngine.packagedFlowOwner} — the loader's
// set, attached by the host — because a definition reaches `registerFlow`
// through authoring doors too, and its provenance stamps are the caller's.
import type { FlowRegionParsed } from '@objectstack/spec/automation';
import type {
    Connector,
    ConnectorActionEffect,
    ConnectorProviderFactory,
    ConnectorOrigin,
    ConnectorDescriptor,
} from '@objectstack/spec/integration';
import type { DroppedFieldsEvent } from '@objectstack/spec/data';
// #5660 — the degrade registration reports a FOREIGN failure (a third-party
// provider factory's text), so it renders it as structured `meta` rather than
// interpolating it into the log message. See ./thrown-cause-diagnostics.ts.
import { describeThrownForLog } from './thrown-cause-diagnostics.js';
// [#25222] The registration-time checks' bodies, and the declarations only
// they read. Each `AutomationEngine` method of the same name calls its body.
import {
    registrationChecks,
    registrationCheckRefusals,
    validateDecisionModes,
    validateApiTriggerSecret,
    collectUndeclaredConfigKeys,
    detectCycles,
    type ConfigSchemaNode,
    type RegistrationCheckRefusal,
    type UndeclaredConfigKey,
} from './flow-registration-checks.js';
// [#38905 item 6] Run variables, condition and value evaluation and the run
// context bodies are the evaluation module's (./engine-evaluation.ts), which
// calls their bodies itself. [#38905 item 4] Edge traversal, regions and run
// attempts are the run module's (./engine-run.ts); [#38905 item 5] the
// suspension bodies are the suspension module's.
// [#25222] The flow definitions' bodies: canonicalising, unregistering,
// withdrawing, refusing, toggling and rolling back a flow, hydrating the
// durable toggles, reporting a flow's runtime states and trigger bindings, and
// the function, connector and credential surfaces a flow reads. Each
// `AutomationEngine` method of the same name calls its body.
import {
    canonicalizeStoredFlow,
    canonicalizeFlow,
    recordFlowRefusal,
    getTriggerBindingAudit,
    rollbackFlow,
    withdrawFlow,
    toggleFlow,
    type FlowCanonicalizeOptions,
    type FlowRegistrationOptions,
    type FlowRuntimeStateRow,
    type StoredFlowCanonicalizeOptions,
} from './flow-definitions.js';
// [ADR-0150 D3/D4] The one package-scoped resolver's answer, read through the
// reader the host attaches (`setFlowNameResolver`).
import type { PackageScopedRefusal, PackageScopedResolution } from '@objectstack/objectql';
// [ADR-0150 D4, #31696] The engine holds flows by `(package, name)` slot.
import { FlowSlotTable, type FlowKeyMove, type FlowSlot } from './flow-slots.js';
import type { RecordRun, RootRun } from './root-run.js';
import type { ConnectorInstanceOptions } from './plugin-extension-api.js';
// [#25222] The DAG traversal's node-level helpers: a failed node's error
// variable, and rendering refusal messages and flow text slots. Each
// `AutomationEngine` method of the same name calls its body.
import {
    setNodeError,
    renderRefusalMessage,
} from './node-text-rendering.js';

// [#38667] The top-level declarations that moved whole to the `engine-*.ts` leaf
// modules: what this file still reads of them, and every name it exported
// before, re-exported by name so every importer of `./engine.js` reads what it read.
import type {
    NodeExecutor,
} from './engine-node-contract.js';
export {
    DEFAULT_BRANCH_LABEL,
    type NodeExecutor,
    type SuspensionReleaseReason,
    type SuspensionRelease,
    type NodeFailureClass,
    type NodeExecutionResult,
} from './engine-node-contract.js';
import type {
    FlowTrigger,
    ConnectorActionHandler,
    ConnectorHold,
    FlowFunctionRegistration,
    FlowFunctionResolver,
    FlowObjectSchemaResolver,
    FlowUserGrantsResolver,
    FlowTenantCurrencyResolver,
    FlowOrganizationLocaleResolver,
    FlowRecordExpander,
} from './engine-extension-contracts.js';
export {
    type FlowTriggerBinding,
    type FlowTrigger,
    type ConnectorActionContext,
    type ConnectorActionHandler,
    type RegisteredConnector,
    type ConnectorHold,
    type FlowFunctionContext,
    type FlowFunctionHandler,
    type FlowFunctionRegistration,
    type FlowFunctionResolver,
    type FlowObjectSchemaResolver,
    type FlowUserGrants,
    type FlowUserGrantsResolver,
    type FlowTenantCurrencyResolver,
    type FlowOrganizationLocaleResolver,
    type FlowRecordExpander,
} from './engine-extension-contracts.js';
import {
    type UnknownNodeTypeAuditEntry,
    type AutomationEngineOptions,
    type StepLogEntry,
    type ExecutionLogEntry,
} from './engine-run-log.js';
export {
    DEFAULT_MAX_EXECUTION_LOG_SIZE,
    MAX_PERSISTED_HISTORY_STEPS,
    MAX_STEP_CHILD_RUN_IDS,
    MAX_CONSUMED_SUSPENSIONS,
    MAX_RESTORE_CHAIN_HOPS,
    nestedChildRunId,
    chainEntryOf,
    type RunSummaryLogLevel,
    type UnknownNodeTypeAuditEntry,
    type AutomationEngineOptions,
    type StepLogEntry,
    compactStepLogForHistory,
    type ExecutionLogEntry,
} from './engine-run-log.js';
export {
    buildRunTrigger,
    missedRunId,
} from './engine-run-trigger.js';
import {
    type RefusalI18nService,
    type FlowTextSlotTranslation,
    type ChildRunRefusal,
    InputSchemaViolationError,
} from './engine-signals.js';
export {
    FlowSuspendSignal,
    isSuspendSignal,
    FlowRefusalSignal,
    isRefusalSignal,
    type RefusalI18nService,
    type FlowTextSlotTranslation,
    negotiatedServiceLocale,
    type ChildRunRefusal,
    isInputSchemaViolation,
} from './engine-signals.js';
import {
    type SuspendedRun,
    type RunRecord,
    type SubflowParentStrand,
    type SuspensionRestoreResult,
    type ConsumedSuspensionInspection,
    type SuspendedRunStore,
} from './engine-resume.js';
export {
    isRetryableResumeRefusal,
    engineBuilt,
    carriesSubflowChildOutput,
    reservedResumeSignalKeys,
    applyResumeSignal,
    type SuspendedRun,
    activeMsAtPause,
    waitOfPausedRun,
    TERMINAL_RUN_STATUSES,
    type TerminalRunStatus,
    isTerminalRunStatus,
    type RunRecord,
    type ConsumedSuspensionDropNotice,
    type ConsumedSuspension,
    type SubflowParentStrand,
    type SuspensionRestoreRefusal,
    type ChainRestoreEntry,
    type SuspensionRestoreResult,
    type ConsumedSuspensionInspection,
    type SuspensionParkedAt,
    type SuspensionClaimOutcome,
    type SuspendedRunStore,
} from './engine-resume.js';
import type {
    FlowDispatchOutcome,
    FlowDispatchClaim,
    MissedScheduledRun,
    MissedRunOutcome,
    FlowDispatchStore,
    FlowActivationStore,
} from './engine-dispatch-store.js';
export {
    type FlowDispatchOutcome,
    type FlowDispatchClaim,
    type MissedScheduledRun,
    type MissedRunOutcome,
    type FlowDispatchStore,
    type FlowActivationRow,
    type FlowActivationStore,
    IN_PROCESS_DISPATCH_CLAIM_TTL_MS,
} from './engine-dispatch-store.js';
import {
    type FlowContender,
    type PackagedFlowSource,
    type PackagedFlowDefaultSource,
    type FlowNameResolver,
    type ConnectorInstanceResolution,
    type ConnectorNameResolver,
    type FlowHistorySource,
    type FlowCredentialSource,
    type ConnectorCredentialDoor,
    type ConnectorConnectionDoor,
    type FlowCredentialHolding,
    type FlowShadowingRecord,
} from './engine-registration.js';

// [#38667] The facets the stubs below forward to, and the host each stub hands its body.
import { FlowSlotsFacet } from './engine-flow-slots-facet.js';
import { RegistrationFacet } from './engine-registration-facet.js';
// [#38905 item 1] The connector doors own their state; the engine delegates to them.
import { ConnectorDoorsModule } from './engine-connector-doors.js';
// [#38905 item 2] The dispatch claims own their state; the engine delegates to them.
import { DispatchModule } from './engine-dispatch.js';
// [#38905 item 3] The plugin extension registries own their state; the engine delegates to them.
import { ExtensionsModule } from './engine-extensions.js';
// [#38905 item 4] Running a flow and the run log own their state; the engine delegates to them.
import { RunModule } from './engine-run.js';
// [#38905 item 5] Suspensions and resume own their state; the engine delegates to them.
import { SuspensionModule } from './engine-suspension.js';
import { EngineCollaborators } from './engine-collaborators.js';
import { FlowEvaluation } from './engine-evaluation.js';
// [#38905 item 7] Enablement and the activation ledger own their state; the engine delegates to them.
import { EnablementModule } from './engine-enablement.js';
import {
    flowSlotsHost,
    registrationHost,
} from './engine-facet-hosts.js';
export {
    CONVERSIONS_NOT_REPLAYED_AT_REHYDRATION,
    FLOW_REGISTRATION_TODO_ID,
    flowRegistrationTodo,
    graftConditionEnvelopes,
    type FlowContender,
    type PackagedFlowSource,
    type PackagedFlowDefaultSource,
    type FlowNameResolver,
    type ConnectorInstanceResolution,
    type ConnectorNameResolver,
    type FlowHistorySource,
    type FlowCredentialSource,
    type ConnectorCredentialDoor,
    type ConnectorConnectionDoor,
    type FlowCredentialHolding,
    type FlowShadowingRecord,
} from './engine-registration.js';

// ─── Core Automation Engine ─────────────────────────────────────────



export class AutomationEngine implements IAutomationService {
    /**
     * ADR-0044: maximum times a single node may be (re-)entered at the top
     * level of one run before the engine aborts it as a runaway back-edge
     * loop. Generous on purpose — the product guard (`maxRevisions`) sits
     * orders of magnitude lower.
     */
    static readonly MAX_NODE_REENTRIES = 100;

    /**
     * The flows this engine holds, by slot KEY — the bare name while one slot
     * holds the name, `PACKAGE/NAME` while two or more do ({@link flowSlots}).
     * Every other per-flow map below is keyed the same way.
     */
    private flows = new Map<string, FlowParsed>();
    /**
     * [ADR-0150 D4, #31696] Which `(package, name)` slot each key of
     * {@link flows} files, and the key each slot is filed under — see
     * ./flow-slots.ts. Two packages' same-named flows are two slots, both
     * armed; a bare name two slots hold is refused at every bare entry point,
     * naming both, and never picks one.
     */
    // [#32183, R4-G] `heldByMany` reads every holder, a disabled package's
    // included: a disable keeps that package's slot armed, so it never folds
    // a shared name back to one bare entry (`main`'s answer). [#33893;
    // amendment 7] `coHeldByDisabled`: so is the key of a holder whose
    // co-holders are disabled, which the boot pull files alone and a disabled
    // co-holder's withdrawal leaves alone; it keeps its qualified key until the
    // registry no longer holds the name twice ({@link placeFlowSlot} folds it).
    private readonly flowSlots = new FlowSlotTable(
        (name) => this.durableFlowHolder(name)?.status === 'refused',
        (name) => this.durableFlowHolder(name)?.status === 'refused' && this.flowHolder(name)?.status !== 'refused',
    );
    /** [#31696] Slot keys whose trigger decline (`ExtensionsModule#activateFlowTrigger`) has been said. */
    private readonly sharedSlotTriggerWarned = new Set<string>();
    /**
     * [#31696] Where each key a slot change moved off went, for a run still
     * in flight under its start key ({@link flowKeyNow}). A key moved onto
     * drops its own entry, so the chain never loops.
     */
    private readonly movedFlowKeys = new Map<string, string>();
    /**
     * [#11997] Shadowing receipts, keyed by the flow's slot key.
     *
     * `flows` held one flow per BARE name when this receipt was written; it
     * holds one per `(package, name)` slot now (#31696), and what a receipt
     * records is still what precedence decided WITHIN one slot. When a packaged
     * flow and a runtime-authored flow claim one name, the loser leaves no
     * trace in `flows`: `listFlows`/`getFlowRuntimeStates` enumerate
     * `flows.keys()`, so the shadowed contender is invisible BY CONSTRUCTION,
     * and an admin cannot tell which of the two is armed.
     *
     * This side map is the receipt. It never affects dispatch — it records
     * what the ADR-0005 precedence decided, so {@link getShadowedFlows} and
     * {@link getFlowRuntimeStates} can show it.
     */
    private flowShadowing = new Map<string, FlowShadowingRecord>();
    /**
     * [#23316] Refused registrations, keyed by the bare flow name: what this
     * engine threw when a host's sync handed it a stored flow it would not
     * register, for a name it holds nothing under. The record behind
     * {@link getFlowRegistration}'s `refused`.
     *
     * Present only while the name is unheld: {@link registerFlow} succeeding
     * and {@link withdrawFlow} both delete the entry, so a name is never
     * `refused` and registered at once. The host writes it
     * ({@link recordFlowRefusal}) — the engine cannot tell a sync's refusal
     * from a write door's, which answers its caller instead and must leave no
     * record. Like {@link flowShadowing} it is a receipt: it never affects
     * dispatch.
     */
    private flowRefusals = new Map<string, FlowRegistrationRefusal>();
    /**
     * [#20761] The reader over the loader's set — see
     * {@link setPackagedFlowSource}. `undefined` until a host attaches one, and
     * with none attached NO flow is packaged: an engine no loader feeds holds
     * no flow a managed package loaded.
     */
    private packagedFlowSource?: PackagedFlowSource;
    /** [#34655] The reader over the loader's bodies' defaults — see {@link setPackagedFlowDefaultSource}. */
    private packagedFlowDefaultSource?: PackagedFlowDefaultSource;
    /**
     * [#34655, L2 N9] What {@link packagedFlowDefaultSource} answered for an
     * armed body, so {@link EnablementModule.isFlowEnabled} never reads the loader's set:
     * keyed by the body {@link registerFlow} armed, which is a new object on
     * every registration, so a registration asks again. A re-sync does not
     * always re-register (L2 S4: the `metadata:reloaded` re-sync keeps a body
     * the metadata-mutation sync armed from the same stored row, and keeps
     * the body it had when a re-registration throws), and the answer depends
     * on the loader's set, not on the body. So the map is replaced whenever
     * either reader is attached and at every re-sync
     * ({@link refreshPackagedFlowDefaults}), which also re-judges the flows
     * whose answer moved.
     */
    private packagedFlowDefaults = new WeakMap<FlowParsed, { readonly value: boolean | undefined }>();
    /**
     * [ADR-0150 D3] The reader that answers which item a bare flow name means
     * for a caller — see {@link setFlowNameResolver}. `undefined` until a host
     * attaches one; with none, the engine's own flow map is the only holder it
     * knows, as before.
     */
    private flowNameResolver?: FlowNameResolver;
    /**
     * [ADR-0150 D3, epic #31527 child E5] Where each armed body came from, keyed
     * by the parsed body {@link registerFlow} stores — so {@link armedFlowPackage}
     * reads the arm of exactly what `flows` holds under a name, and a withdrawn
     * or replaced body takes its arm with it. Written at EVERY registration:
     * the caller's classification when it hands one, else `runtime`.
     */
    private readonly flowArms = new WeakMap<object, FlowContender>();
    /**
     * [#39282] What an `at-rest` registration loaded each armed body past
     * (`AT_REST_TOLERATED_RULES`), keyed by the parsed body {@link registerFlow}
     * stores, as {@link flowArms} is — so a replaced or withdrawn body takes its
     * findings with it. {@link getFlowRegistration} serves them.
     */
    private readonly flowAtRestFindings = new WeakMap<object, readonly AtRestFinding[]>();
    /**
     * [ADR-0150 D3] The reader that answers which declared connector instance a
     * bare name means for a caller — see {@link setConnectorNameResolver}.
     */
    private connectorNameResolver?: ConnectorNameResolver;
    /**
     * [#38905 item 1] The flow credential channel, the connector sync executor,
     * the connector credential and connection doors and the hook-secret
     * resolver, owned by the module the doors below delegate to.
     */
    private readonly connectorDoors: ConnectorDoorsModule;
    /**
     * [#38905 item 2] The dispatch ledger and its in-process fallback, the
     * run each caller's context last started and the scheduled-work policy,
     * owned by the module the dispatch members below delegate to.
     */
    private readonly dispatch: DispatchModule;
    /**
     * [#38905 item 3] The node executors and their action descriptors, the
     * node-type vocabulary seal and the two once-per-engine records of what
     * was said about it; the triggers and the flow-to-trigger bindings; the
     * connector instances, the provider factories and the providers that ask
     * the credential handle; and the record of the disabled-package dispatches
     * said: owned by the module the extension members below delegate to.
     */
    private readonly extensions: ExtensionsModule;
    /**
     * [#38905 item 4] The run log (its ring of entries and their bound, the
     * per-run summary level and the body checksum beside each finished entry)
     * and the re-entrancy guard's running flow and record pairs: owned by the
     * module the run members below delegate to.
     */
    private readonly run: RunModule;
    /**
     * [#38905 item 5] The runs parked at a node and the durable store behind
     * them, the runs that store never accepted, the in-process resume and
     * restore guards, the failed descendants waiting for an ancestor's pause,
     * the consumed-suspension journal, the stranded subflow parents and the
     * once-per-engine advance-claim warning: owned by the module the
     * suspension and resume members below delegate to.
     */
    private readonly suspension: SuspensionModule;
    /**
     * [#38905 item 6] The engine's logger and the readers the host attaches
     * late through the setters below (functions, object schemas, user grants,
     * the record expander, the organization's currency and language, the
     * `i18n` service): one holder, built here and handed by reference to
     * every module that reads one.
     */
    private readonly collaborators: EngineCollaborators;
    /**
     * [#38905 item 6] Flow evaluation over {@link collaborators}: a run's
     * context and variables, conditions and value envelopes, text slots and
     * terminal messages, named functions, and the late-set readers' setters.
     * The evaluation members below delegate to it.
     */
    private readonly evaluation: FlowEvaluation;
    /**
     * [#38905 item 7] The activation ledger's projection and the durable store
     * behind it, the package-less binds in flight, the scheduled-work
     * policy's record of the flows it refused and the arming gate's five
     * decline records: owned by the module the enablement members below
     * delegate to.
     */
    private readonly enablement: EnablementModule;
    /** Flows the persisted deployment `status` currently marks disabled
     *  (`obsolete`/`invalid`), tracked so a status flip back to active/draft
     *  re-enables on the next (re)register even if the flow had been turned off. */
    private flowStatusDisabled = new Map<string, boolean>();
    private flowVersionHistory = new Map<string, Array<{ version: number; definition: FlowParsed; createdAt: string }>>();
    /**
     * [#28405] Each registered body's content identity — see
     * {@link SuspendedRun.flowChecksum}. Keyed by the parsed object the
     * engine executes, so the identity a run records is the one of the body
     * it is actually running, whichever way that body was reached: the armed
     * definition, a version this process still holds in
     * {@link flowVersionHistory}, or a pinned body read back on resume.
     */
    private readonly flowChecksums = new WeakMap<FlowParsed, string>();
    /** [#28405] Where a pinned body is read back by its identity — see {@link setFlowHistorySource}. */
    private flowHistorySource?: FlowHistorySource;
    /** The engine's logger, off {@link collaborators}. */
    private get logger(): Logger {
        return this.collaborators.logger;
    }

    constructor(logger: Logger, store?: SuspendedRunStore, options?: AutomationEngineOptions) {
        this.collaborators = new EngineCollaborators(logger);
        this.evaluation = new FlowEvaluation(
            this.collaborators,
            (...a) => this.flowCallerPackage(...a),
            (...a) => this.flowSlotName(...a),
        );
        this.enablement = new EnablementModule(
            this.collaborators,
            () => this.flows,
            () => this.flowSlots,
            () => this.flowArms,
            () => this.flowStatusDisabled,
            () => this.flowNameResolver,
            (...a) => this.packagedFlowOwner(...a),
            (...a) => this.packagedFlowDefault(...a),
            (...a) => this.isPackagedFlow(...a),
            (...a) => this.armedFlowPackage(...a),
            (...a) => this.resolveFlowKey(...a),
            (...a) => this.servedBareFlowKey(...a),
            (...a) => this.flowSlotName(...a),
            (...a) => this.flowSlotKeysOf(...a),
            (...a) => this.isSharedFlowKey(...a),
            (...a) => this.extensions.activateFlowTrigger(...a),
            (...a) => this.extensions.deactivateFlowTrigger(...a),
            () => this.extensions.readBoundFlowTriggers(),
            () => this.extensions.readTriggers(),
            (...a) => this.suspension.parkedRunsOf(...a),
        );
        this.suspension = new SuspensionModule(
            store,
            this.collaborators,
            () => this.flows,
            () => this.flowSlots,
            () => this.flowChecksums,
            () => this.flowVersionHistory,
            () => this.flowHistorySource,
            (...a) => this.resumeInternal(...a),
            (...a) => this.getRun(...a),
            (...a) => this.cancelRun(...a),
            (...a) => this.canonicalizeFlow(...a),
            (...a) => this.flowChecksumOf(...a),
            (...a) => this.flowKeyNow(...a),
            (...a) => this.evaluateCondition(...a),
            (...a) => this.evaluation.resolveDecisionSegmentContext(...a),
            (...a) => this.evaluation.renderFlowTerminalMessage(...a),
            (...a) => this.run.recordLog(...a),
            (...a) => this.run.creditChildRun(...a),
            (...a) => this.run.traverseNext(...a),
            (...a) => this.run.finishRefusedRun(...a),
            (...a) => this.extensions.resolveCanonicalDescriptor(...a),
            (...a) => this.extensions.releaseSuspension(...a),
            (...a) => this.extensions.settleUnresumableSuspension(...a),
            (...a) => this.extensions.executeNode(...a),
        );
        this.run = new RunModule(
            options,
            this.collaborators,
            () => this.flows,
            () => this.suspension.readStore(),
            () => this.suspension.readConsumedSuspensions(),
            (...a) => this.cancelRun(...a),
            (...a) => this.listRunsPage(...a),
            (...a) => this.resolveFlowKey(...a),
            (...a) => this.flowCallerPackage(...a),
            (...a) => this.flowSlotPackage(...a),
            (...a) => this.flowKeyNow(...a),
            (...a) => this.enablement.isFlowEnabled(...a),
            (...a) => this.enablement.describeDisabledFlow(...a),
            (...a) => this.flowChecksumOf(...a),
            (...a) => this.validateNodeInputSchemas(...a),
            (...a) => this.evaluation.resolveRunContext(...a),
            (...a) => this.evaluation.seedRunVariables(...a),
            (...a) => this.evaluateCondition(...a),
            (...a) => this.evaluation.renderFlowTerminalMessage(...a),
            (...a) => this.suspension.persistSuspendedRun(...a),
            (...a) => this.suspension.watchLateBranches(...a),
            (...a) => this.suspension.resolveSuspensionChainForCancel(...a),
            (...a) => this.suspension.loadSuspendedRunStrict(...a),
            (...a) => this.suspension.forgetSuspendedRun(...a),
            (...a) => this.dispatch.noteRunStarted(...a),
            (...a) => this.extensions.executeNode(...a),
            (...a) => this.extensions.warnIfNodeTypeVocabularyNeverSealed(...a),
        );
        this.connectorDoors = new ConnectorDoorsModule(
            options,
            () => this.flowSlots,
            () => this.flows,
            (name, callerPackageId) => this.sharedFlowNameRefusal(name, callerPackageId),
        );
        this.dispatch = new DispatchModule(
            options,
            this.collaborators,
            () => this.flows,
            () => this.suspension.readStore(),
            () => this.run.readMaxLogSize(),
            (...a) => this.run.recordLog(...a),
        );
        this.extensions = new ExtensionsModule(
            this.collaborators,
            () => this.flows,
            (...a) => this.enablement.isFlowEnabled(...a),
            (...a) => this.collectUndeclaredConfigKeys(...a),
            (...a) => this.suspension.resolveSuspendedNodeType(...a),
            (...a) => this.suspension.claimAdvance(...a),
            (...a) => this.suspension.evictConsumedSuspension(...a),
            (...a) => this.suspension.forgetSuspendedRun(...a),
            (...a) => this.run.recordLog(...a),
            (...a) => this.renderRefusalMessage(...a),
            (...a) => this.run.executeWithTimeout(...a),
            (...a) => this.setNodeError(...a),
            (...a) => this.suspension.refuseUndeclaredSuspension(...a),
            (...a) => this.run.traverseNext(...a),
            (...a) => this.connectorDoors.hookSecretResolver(...a),
            () => this.flowRefusals,
            () => this.flowShadowing,
            () => this.flowSlots,
            () => this.sharedSlotTriggerWarned,
            (...a) => this.enablement.policyDisabledReason(...a),
            (...a) => this.enablement.notePolicyDisabled(...a),
            (...a) => this.enablement.clearPolicyDisabled(...a),
            (...a) => this.enablement.declineOntoDisabledSubflows(...a),
            (...a) => this.enablement.declineOntoSuspendingSubflowNotice(...a),
            (...a) => this.enablement.declineOntoRegionSuspendingCall(...a),
            (...a) => this.enablement.declineOntoBranchSuspendingCall(...a),
            (...a) => this.enablement.declineOntoSubflowRetriedCallout(...a),
            (...a) => this.execute(...a),
            (...a) => this.run.executeKey(...a),
            (...a) => this.flowKeyNow(...a),
            (...a) => this.flowSlotName(...a),
            (...a) => this.flowSlotPackage(...a),
            (...a) => this.isDisabledHolderSlot(...a),
            (...a) => this.loneSharedFlowKey(...a),
            (...a) => this.settleFlowName(...a),
            (...a) => this.dispatch.readScheduledWorkPolicy(...a),
            (...a) => this.enablement.describeUnboundReason(...a),
            (...a) => this.evaluation.seedRunVariables(...a),
            (...a) => this.evaluateCondition(...a),
            (...a) => this.enablement.subflowTargets(...a),
            (...a) => this.resolveConnectorInstanceFor(...a),
            (...a) => this.flowCallerPackage(...a),
        );
    }

    /**
     * Attach (or replace) the durable {@link SuspendedRunStore}. Used by the
     * service plugin to upgrade the engine to DB-backed persistence once the
     * ObjectQL engine is available (the engine is constructed earlier, during
     * `init`, before services are wired).
     */
    setSuspendedRunStore(store: SuspendedRunStore): void {
        return this.suspension.setSuspendedRunStore(store);
    }

    /**
     * Attach (or replace) the persisted {@link FlowDispatchStore} (#10220).
     * Used by the service plugin once the ObjectQL engine is available and
     * `sys_flow_dispatch` is registered.
     */
    setFlowDispatchStore(store: FlowDispatchStore): void {
        return this.dispatch.setFlowDispatchStore(store);
    }

    /**
     * Claim a trigger dispatch key (#10220): `true` = the caller owns this
     * dispatch and should launch the flow; `false` = it was already dispatched
     * (this sweep, an earlier sweep, or a previous process lifetime).
     *
     * Exposed on the automation service surface so triggers — which resolve
     * `automation` structurally and never learn the table name — can dedup
     * their dispatches against the persisted `sys_flow_dispatch` ledger.
     *
     * Degradation contract (both halves deliberate):
     *  - No persisted ledger attached → in-process dedup, with a ONE-TIME
     *    warning that the guarantee is weakened (a rebuild can re-dispatch).
     *  - Persisted ledger ERRORS → availability over strict-once: the failure
     *    is logged and the claim falls back to the in-process check for that
     *    key, which returns `false` only when THIS process already dispatched
     *    it — so a store outage never blocks a dispatch, and never double-fires
     *    within one process lifetime either.
     */
    claim(key: string): Promise<boolean> {
        return this.dispatch.claim(key);
    }

    /**
     * Record what a claimed dispatch turned into (#14501) — the second half of
     * {@link claim}, and the half `IJobService.replay()` reads to decide
     * whether a window was DELIVERED or merely attempted.
     *
     * Best-effort by construction, in both directions. A settle that throws is
     * logged and swallowed: the dispatch already happened, and turning a
     * delivered flow into a thrown one to report a bookkeeping failure is
     * strictly worse than leaving the row unsettled — an unsettled row reads
     * as "not delivered", so the only cost is that a later replay is allowed
     * through instead of refused. A ledger without `settle()` is the same
     * cost, said once by {@link readDispatch}.
     *
     * ⚠️ Not every call writes. `succeeded` is ABSORBING: a claim that already
     * recorded success stays `succeeded` even if a later forced replay throws,
     * because rewriting it would silently reopen the unforced re-delivery door
     * the #14501 ruling closed. The store enforces that (`isSettleAllowed`) and
     * refuses by not writing, never by throwing — a refusal is the invariant
     * working, not a failure to report.
     */
    settleDispatch(key: string, outcome: FlowDispatchOutcome): Promise<void> {
        return this.dispatch.settleDispatch(key, outcome);
    }

    /**
     * Read one dispatch claim (#14501): `null` when the key was never claimed.
     *
     * A ledger that cannot answer — none attached, one predating #14501, or a
     * read that throws — reports the key as UNCLAIMED rather than guessing.
     * That is the availability-over-strict-once direction this ledger already
     * takes everywhere else: the caller re-runs, it never refuses on a reading
     * it could not make.
     */
    readDispatch(key: string): Promise<FlowDispatchClaim | null> {
        return this.dispatch.readDispatch(key);
    }

    /**
     * [#25235] How many missed due times one detection may record for one
     * flow, or `null` when it may record none.
     *
     * `null` without a persisted dispatch ledger: "no claim for this window"
     * is then not evidence that nothing ran, so the detection is skipped
     * rather than inferred (the trigger says so, naming the flow).
     *
     * Otherwise the run history's own per-flow cap
     * ({@link SuspendedRunStore.maxTerminalRunsPerFlow}): the store keeps only
     * that many newest terminal rows per flow and deletes the rest in the same
     * write, so recording more would be writing rows it removes at once. A
     * store that declares no cap (or `0`, cap disabled) leaves the engine's
     * own run buffer (`maxLogSize`) as the history bound, and that is read
     * instead — never a number of this method's own.
     */
    missedRunLimit(): number | null {
        return this.dispatch.missedRunLimit();
    }

    /**
     * Record one scheduled due time that passed while the kernel was not
     * ticking as a `missed` entry in the flow's run history — and run nothing
     * for it. Record only, no replay: the ruling this implements is
     * objectstack-ai/cloud#3149 item 5, filed here as #25235.
     *
     * The schedule trigger decides WHICH due times passed in the silence (it
     * owns the schedule and the window math); this method decides whether one
     * of them was really missed, against the dispatch ledger: a window whose
     * key is claimed was dispatched — a fire that landed, or one that died in
     * flight, which the replay door owns — and is not recorded.
     *
     * ⛔ It records nothing it cannot verify. With no persisted ledger, or a
     * ledger read that throws, "unclaimed" would be a guess, and a `missed`
     * entry for a window that actually ran is a false statement in the one
     * place an operator goes to learn what ran. The trigger reports the
     * `unverifiable` count instead.
     *
     * The entry's id is derived from the flow and the due time, so two
     * replicas finding the same silence write one history row (the store's
     * terminal write is an upsert by id). On the entry `startedAt` is the due
     * time and `completedAt` the detection instant — `ExecutionStatus`
     * documents that reading of the two for `missed`; no step ran, so `steps`
     * is empty.
     */
    recordMissedRun(missed: MissedScheduledRun): Promise<MissedRunOutcome> {
        return this.dispatch.recordMissedRun(missed);
    }

    /**
     * [ADR-0162 Execution item 8] The id of the run the last {@link execute}
     * call handed this very `context` object started, whatever it ended in;
     * `undefined` where no run started (the flow was missing, disabled, had no
     * start node, its start condition skipped it, or the re-entry guard did):
     * a run is noted once it is past those gates, where it leaves a history
     * row, or where it fails before its first node and is recorded as failed.
     * Under `errorHandling.strategy: 'retry'` it is the last attempt that
     * started a run. Read by the `subflow` and `map` nodes, which pass each
     * child a context of its own.
     */
    runStartedFor(context: AutomationContext): string | undefined {
        return this.dispatch.runStartedFor(context);
    }

    // ── Plugin Extension API ──────────────────────────────

    /**
     * Register a node executor (called by plugins).
     *
     * [#23543 F5-http] Refuses a type — the executor's or its descriptor's —
     * that is one of the retired callout names reserved inside the open node
     * namespace ({@link FLOW_RESERVED_NODE_TYPES}). No node could ever reach
     * such an executor: the flow parse refuses an authored node typed with the
     * name, and flow rehydration rewrites a stored one to `http` before it
     * parses. Refused loudly here, at the plugin's own registration call, so
     * the author hears it at boot instead of shipping a node type that is dead
     * on arrival. Nothing is registered on a refusal.
     */
    registerNodeExecutor(executor: NodeExecutor): void {
        return this.extensions.registerNodeExecutor(executor);
    }

    /**
     * Register a **deprecated alias** of a canonical node type (ADR-0018 M3).
     *
     * The alias is a real registered executor, so old saved flows whose nodes
     * use the alias type keep validating and running with no migration. At
     * execute time it delegates to the canonical executor (resolved live, so the
     * canonical may be registered before or after the alias), logging a one-time
     * deprecation warning. Its published descriptor is flagged `deprecated` +
     * `aliasOf` so the designer palette can hide or mark it while the canonical
     * type is the one offered for new authoring.
     *
     * ADR-0018 M3 first collapsed the outbound verbs onto `http` / `notify`
     * this way: `http_request` / `http_call` / `webhook` were aliases of `http`
     * until 11.0 removed them. Since 18 those three names are reserved
     * (#23543 F5-http), so {@link registerNodeExecutor} refuses an alias under
     * one of them too.
     */
    registerNodeAlias(
        alias: string,
        canonicalType: string,
        meta?: { name?: string; category?: ActionDescriptor['category']; paradigms?: ActionDescriptor['paradigms']; needsOutbox?: boolean },
    ): void {
        return this.extensions.registerNodeAlias(alias, canonicalType, meta);
    }

    /** Unregister a node executor (hot-unplug) */
    unregisterNodeExecutor(type: string): void {
        return this.extensions.unregisterNodeExecutor(type);
    }

    /** Register a trigger (called by plugins) */
    registerTrigger(trigger: FlowTrigger): void {
        return this.extensions.registerTrigger(trigger);
    }

    /** Unregister a trigger (hot-unplug) */
    unregisterTrigger(type: string): void {
        return this.extensions.unregisterTrigger(type);
    }

    /** Active flow→trigger bindings (observability / tests). */
    getActiveTriggerBindings(): Array<{ flowName: string; triggerType: string }> {
        return this.extensions.getActiveTriggerBindings();
    }

    /**
     * Register a connector (called by integration plugins, ADR-0018 §Addendum;
     * and by the automation service for materialized declarative instances,
     * ADR-0097 §2). Validates the definition against {@link ConnectorSchema} and
     * asserts every declared action has a handler, so a half-wired connector
     * fails loudly at registration rather than silently at dispatch.
     *
     * Re-registering the **same** name from the **same** origin replaces (mirrors
     * {@link registerNodeExecutor} — supports hot-reload). Re-registering across
     * origins — a plugin name colliding with a declarative provider-bound
     * instance, or vice versa — is a **hard error** (the two-sources-of-truth
     * hazard, ADR-0097 §4): there is no silent precedence, because silent
     * precedence is how the declared def and the plugin def drift apart.
     *
     * @param origin how the connector reached the engine (defaults to `plugin`;
     *   the automation service passes `declarative` for materialized instances).
     */
    registerConnector(
        def: Connector,
        handlers: Record<string, ConnectorActionHandler>,
        origin: ConnectorOrigin = 'plugin',
        instance?: ConnectorInstanceOptions,
    ): void {
        return this.extensions.registerConnector(def, handlers, origin, instance);
    }

    /**
     * Register a connector in the **degraded** state (#3017): its provider
     * factory could not reach the upstream it materializes from (an MCP server,
     * a remote spec), so there are no actions and no handlers yet. Registering
     * the husk — instead of leaving the name absent — keeps the instance honest:
     * `GET /connectors` shows it with `state: 'degraded'` + the reason, and a
     * `connector_action` dispatching to it fails with a pointed error rather
     * than "unknown connector". The materializer retries and replaces this
     * registration via {@link registerConnector} once the upstream is back.
     * Same cross-origin collision rule as {@link registerConnector} (ADR-0097 §4).
     *
     * #5660 — this record's message used to end in `— ${reason}`, and `reason`
     * is not ours: the only caller passes `ConnectorUpstreamUnavailableError`'s
     * message, constructed by a third-party provider factory (ADR-0097 invites
     * people to write them; the spec defines the error class and says nothing
     * about its text), so an upstream SDK's multi-line failure landed inside the
     * message verbatim. `ObjectLogger.write()` emits one `<ts> <LEVEL> …` head
     * per call, so a message carrying newlines becomes several physical lines
     * and only the first is a record. This is the seam of that family (#5048,
     * #5575, #5636) that fires **first and on the default branch** — every
     * successful husk registration, i.e. every first degrade — and it fires at
     * cold boot inside `serve`'s boot-quiet window, which wraps
     * `process.stdout.write` (where `warn` goes) and whose `BootLogCapture`
     * *drops* any physical line `classifyBootLogLine` finds no level head on.
     * So the continuation lines were not merely hard to parse, they were gone.
     *
     * The message is now self-sufficient and newline-free by construction
     * (`name` is `^[a-z_][a-z0-9_]*$` per {@link ConnectorSchema}, `origin` is
     * an enum), and the facts travel in the logger's `meta`:
     *
     *   - `degradedReason` — always present: the text this registration STORED
     *     on the husk. Named for the field it mirrors, and deliberately not
     *     `reason`/`cause`/`key`-flavoured: `ObjectLogger` redacts recursively
     *     by substring over `password`/`token`/`secret`/`key` (#5573), and this
     *     name matches none of them, so the operator's one fact survives.
     *   - the thrown value's own rendering (`error` or `issues`, via
     *     {@link describeThrownForLog}) — present only when the caller supplied
     *     `cause`. It is a fact about the FAILURE, where `degradedReason` is a
     *     fact about the REGISTRATION; today's single caller derives one from
     *     the other, so the two coincide, but the record's shape does not
     *     depend on that and a caller that summarizes is not silently lossy.
     *     Note `describeThrownForLog` renders the thrown value's own `.message`
     *     only — `ConnectorUpstreamUnavailableError.cause` (the underlying
     *     connect error) is carried here but not yet rendered; widening that
     *     rendering is a change to the shared helper, not to this seam.
     *
     * `reason` itself — and therefore `degradedReason` on the descriptor, what
     * `GET /connectors` shows and what a `connector_action` refusal quotes — is
     * unchanged, verbatim, newlines included. It is read by a human through
     * JSON, not by a line splitter (#5636 made the same call at the caller).
     *
     * @param reason operator-facing text stored as the husk's `degradedReason`.
     *   Kept verbatim; never interpolated into a log message.
     * @param origin how the connector reached the engine (ADR-0097 §4).
     * @param cause the thrown value behind the degrade, for the log record's
     *   structured `meta`. Optional — a caller with no thrown value in hand
     *   still gets `degradedReason` in the record.
     * @param hold [#28016] set when the platform will NOT retry the instance:
     *   what re-attempts it instead, stored as `degradedHold` and named by a
     *   `connector_action` refusal. Omitted, the instance is on the backoff.
     */
    registerDegradedConnector(
        def: Connector,
        reason: string,
        origin: ConnectorOrigin = 'declarative',
        cause?: unknown,
        hold?: ConnectorHold,
        instance?: ConnectorInstanceOptions,
    ): void {
        return this.extensions.registerDegradedConnector(def, reason, origin, cause, hold, instance);
    }

    /**
     * Unregister a connector (hot-unplug): [#31699] the instance of
     * `packageId`, or every instance of `name` when `packageId` is absent.
     */
    unregisterConnector(name: string, packageId?: string | null): void {
        return this.extensions.unregisterConnector(name, packageId);
    }

    /**
     * Resolve the handler for a connector action, used by the baseline
     * `connector_action` node. Returns `undefined` when the connector or action
     * is not registered, so the node can fail the step with a clear error.
     * [#31699] `packageId` addresses the instance (`ExtensionsModule#connectorInstance`).
     */
    resolveConnectorAction(connectorId: string, actionId: string, packageId?: string | null): ConnectorActionHandler | undefined {
        return this.extensions.resolveConnectorAction(connectorId, actionId, packageId);
    }

    /**
     * [#31699] The declared `inputSchema` of an action of the instance
     * `packageId` addresses (`ExtensionsModule#connectorInstance`), read from its stored
     * def as {@link getConnectorDescriptors} projects it; `undefined` when it
     * declares none or is not registered.
     */
    resolveConnectorActionInputSchema(connectorId: string, actionId: string, packageId?: string | null): unknown {
        return this.extensions.resolveConnectorActionInputSchema(connectorId, actionId, packageId);
    }

    /**
     * Resolve what a connector action does upstream (#4395), so the
     * `connector_action` node can COUNT its step instead of reporting it as
     * uncountable. `undefined` means the connector declared nothing — the
     * honest third answer, and still the default.
     *
     * Read from the registered connector's stored `def` rather than from
     * {@link getConnectorDescriptors}: the def is what `registerConnector`
     * validated through `ConnectorSchema`, and the descriptor list is a
     * projection of it built for HTTP discovery. Both the plugin path and the
     * ADR-0097 declarative materialization path store their def here, so one
     * lookup covers both origins.
     */
    resolveConnectorActionEffect(connectorId: string, actionId: string, packageId?: string | null): ConnectorActionEffect | undefined {
        return this.extensions.resolveConnectorActionEffect(connectorId, actionId, packageId);
    }

    /**
     * Wire the engine to the host's named-function registry (#1870). The
     * automation plugin calls this in `start()` with a resolver backed by
     * ObjectQL's function holders (populated from `bundle.functions` /
     * `defineStack({ functions })`) and resolved by package
     * (`resolvePackageScopedFunction`, ADR-0150 D3), so a `script` node can
     * invoke an authored function by name. Passing `null` detaches the bridge.
     */
    setFunctionResolver(resolver: FlowFunctionResolver | null): void {
        return this.evaluation.setFunctionResolver(resolver);
    }

    /**
     * Wire the engine to the host's object registry (#1928) so `registerFlow`
     * runs the same schema-aware condition checks as `objectstack build` —
     * unknown-field refs, likely bare-field typos, and text/boolean fields
     * misused in arithmetic. Everything it adds on a condition is advisory
     * (logged, never thrown); on a flow value envelope it adds one refusal,
     * the date-text family (#34451, {@link FlowEvaluation.valueEnvelopeRefusals}), where the
     * run's `record` is the typed object's row (a record-triggered flow or a
     * sweep of that object, rebinding neither `record` nor `previous`). Passing
     * `null` detaches the bridge (registration reverts to syntax + bare-ref
     * validation only).
     */
    setObjectSchemaResolver(resolver: FlowObjectSchemaResolver | null): void {
        return this.evaluation.setObjectSchemaResolver(resolver);
    }

    /**
     * Wire the engine to the host's authorization resolver (#3356) so a
     * `runAs:'user'` run resolves the TRIGGERING user's real positions +
     * permission sets at run setup — the record-change hook session carries
     * only a `userId`, so without this the run's data ops fell back to a bare
     * member/everyone principal even when the triggering user was fully
     * authorized. The automation plugin bridges it to `@objectstack/core`'s
     * `resolveUserAuthzGrants`. Passing `null` detaches the bridge (run identity
     * reverts to whatever the trigger supplied).
     */
    setUserGrantsResolver(resolver: FlowUserGrantsResolver | null): void {
        return this.evaluation.setUserGrantsResolver(resolver);
    }

    /**
     * Wire the engine to the host's localization read so run setup seeds
     * {@link AutomationContext.currency} — the organization's default currency,
     * the code a text slot's `{{ amount | currency }}` hole with no argument
     * formats in. The automation plugin bridges it to `@objectstack/core`'s
     * `resolveLocalizationContext`. Passing `null` detaches it: a run then
     * carries only a currency its trigger supplied, and such a hole refuses
     * without one.
     */
    setTenantCurrencyResolver(resolver: FlowTenantCurrencyResolver | null): void {
        return this.evaluation.setTenantCurrencyResolver(resolver);
    }

    /**
     * Wire the engine to the host's reader of the organization's language, the
     * language a `create_record` / `update_record` node writes a field value
     * marked as text in ({@link organizationLocale}). The automation plugin
     * bridges it to `@objectstack/core`'s `resolveOrganizationLocale`. Passing
     * `null` detaches it: marked text is then written as authored.
     */
    setOrganizationLocaleResolver(resolver: FlowOrganizationLocaleResolver | null): void {
        return this.evaluation.setOrganizationLocaleResolver(resolver);
    }

    /**
     * The language of the run's organization (`context.tenantId`), read when a
     * record node writes a field value marked as text — ruling 6913660232 on
     * objectstack#34062: that text is picked in the ORGANIZATION's language,
     * never the run's (`AutomationContext.locale`, the language of whoever
     * started it), because the record keeps it for everyone in the
     * organization. Read where it is used, never at run setup, so a run that
     * writes no marked text pays no read. `undefined` when unwired or when no
     * rung answers; rejects when the read failed ({@link FlowOrganizationLocaleResolver}).
     */
    organizationLocale(context: AutomationContext): Promise<string | undefined> {
        return this.extensions.organizationLocale(context);
    }

    /**
     * Wire the record lookup-expander (#3475). The automation plugin bridges it
     * to a `findOne(..., { expand, context })` on the same data engine the CRUD
     * nodes use, scoped by the run's identity. Passing `null` detaches it (lookup
     * traversal in templates then stays unresolved).
     */
    setRecordExpander(expander: FlowRecordExpander | null): void {
        return this.evaluation.setRecordExpander(expander);
    }

    /**
     * Resolve a named function for a `script` node, normalized to
     * {@link FlowFunctionRegistration} so the caller reads the handler and its
     * declared effect the same way whichever shape the host's resolver returned.
     * Returns `undefined` when no resolver is wired or the name is unregistered
     * — the node then fails the step with a clear error rather than silently
     * no-op'ing.
     *
     * [ADR-0150 D3/D4] The function is resolved for the package of the flow
     * whose run makes the call: `context`'s flow, read through the same caller
     * reader `subflow`, `map` and `connector_action` names use
     * ({@link flowCallerPackage}: the package whose OWN body is armed under
     * that flow name, else no package). With no `context` the caller has no
     * package. Where the name means no single function for that caller (two
     * holders, a holder outside the caller's declared closure, the platform's
     * function beside a package's), this THROWS the resolver's refusal
     * (`PackageScopedNameRefusedError`: `409 RESOURCE_CONFLICT`, every
     * candidate named) — never one of the candidates.
     */
    resolveFunction(name: string, context?: AutomationContext): FlowFunctionRegistration | undefined {
        return this.evaluation.resolveFunction(name, context);
    }

    /** Get all registered connector names. */
    getRegisteredConnectors(): string[] {
        return this.extensions.getRegisteredConnectors();
    }

    /**
     * The origin a connector was registered under, or `undefined` if
     * unregistered. [#31699] `packageId` addresses the instance
     * (`ExtensionsModule#connectorInstance`).
     */
    getConnectorOrigin(name: string, packageId?: string | null): ConnectorOrigin | undefined {
        return this.extensions.getConnectorOrigin(name, packageId);
    }

    /**
     * The degraded-state reason for a connector, or `undefined` when the
     * connector is `ready` (or not registered at all). Lets the
     * `connector_action` node distinguish "degraded, retrying" from "no such
     * connector/action" in its failure message (#3017).
     */
    getConnectorDegradedReason(name: string, packageId?: string | null): string | undefined {
        return this.extensions.getConnectorDegradedReason(name, packageId);
    }

    /**
     * [#28016] What re-attempts a held degraded connector, or `undefined` when
     * it is not held — `ready`, unregistered, or degraded on the #3017 backoff.
     * Lets the `connector_action` node say "retries automatically" only when
     * that is true.
     */
    getConnectorDegradedHold(name: string, packageId?: string | null): ConnectorHold | undefined {
        return this.extensions.getConnectorDegradedHold(name, packageId);
    }

    /**
     * Register a connector **provider factory** (ADR-0097 §2). A connector
     * plugin (e.g. `@objectstack/connector-openapi`) calls this at `init()` under
     * its provider key (`openapi`); the automation service then invokes the
     * factory at boot for every declarative `connectors:` entry naming that
     * provider, turning stack metadata into a live connector. Re-registering a
     * key replaces (mirrors {@link registerNodeExecutor}).
     *
     * ADR-0143 D4 — `options.credentialHandle: true` says the factory reads
     * `ConnectorProviderContext.credentialHandle` and asks it on every
     * upstream request. Only such a provider is handed a grant-bearing
     * (`oauth2`) instance; any other keeps that instance degraded, naming the
     * provider, so nothing is called upstream without its credential.
     * Re-registering a key without it withdraws it.
     */
    registerConnectorProvider(
        providerKey: string,
        factory: ConnectorProviderFactory,
        options?: { readonly credentialHandle?: boolean },
    ): void {
        return this.extensions.registerConnectorProvider(providerKey, factory, options);
    }

    /** ADR-0143 D4 — whether the provider under `providerKey` was registered as asking the credential handle. */
    providerAppliesCredentialHandle(providerKey: string): boolean {
        return this.extensions.providerAppliesCredentialHandle(providerKey);
    }

    /** Unregister a connector provider factory (hot-unplug). */
    unregisterConnectorProvider(providerKey: string): void {
        return this.extensions.unregisterConnectorProvider(providerKey);
    }

    /** Resolve a provider factory by key, or `undefined` when none is installed. */
    getConnectorProvider(providerKey: string): ConnectorProviderFactory | undefined {
        return this.extensions.getConnectorProvider(providerKey);
    }

    /** All registered connector-provider keys (observability / boot diagnostics). */
    getRegisteredConnectorProviders(): string[] {
        return this.extensions.getRegisteredConnectorProviders();
    }

    /**
     * Get a designer-facing descriptor for every registered connector — its
     * identity plus the actions it exposes (input/output JSON Schema). Backs
     * `GET /api/v1/automation/connectors` so the designer can fill the
     * `connector_action` node's connector / action / input pickers (ADR-0022).
     * Handlers are omitted — they are runtime code, not metadata.
     */
    getConnectorDescriptors(): ConnectorDescriptor[] {
        return this.extensions.getConnectorDescriptors();
    }

    /** Get all registered node types */
    getRegisteredNodeTypes(): string[] {
        return this.extensions.getRegisteredNodeTypes();
    }

    /**
     * Get all published action descriptors (ADR-0018). Backs both flow
     * validation and the designer palette (`GET /api/v1/automation/actions`).
     * Only executors that published a descriptor appear here.
     */
    getActionDescriptors(): ActionDescriptor[] {
        return this.extensions.getActionDescriptors();
    }

    /** Get the action descriptor for a single node type, if published. */
    getActionDescriptor(type: string): ActionDescriptor | undefined {
        return this.extensions.getActionDescriptor(type);
    }

    /** Get all registered trigger types */
    getRegisteredTriggerTypes(): string[] {
        return this.extensions.getRegisteredTriggerTypes();
    }

    // ── IAutomationService Contract Implementation ────────

    /**
     * Canonicalize a flow definition the way the load seam does — the ONE
     * policy, exposed so a caller that is not registering the flow can still
     * ask "what is this flow's canonical shape?" (#4454).
     *
     * Two consumers, two shapes, one pass — because they share every expensive
     * step and must never drift apart:
     *
     * - `parsed` is for **execution**: `FlowSchema.parse` output with the
     *   region pass applied, i.e. schema defaults materialized. This is what
     *   {@link registerFlow} runs and stores in `this.flows`.
     * - `storable` is for **persistence** (`os migrate meta --stored`, #4327):
     *   the conversion output plus the `condition` envelopes the schema lowers,
     *   and *deliberately nothing else*. Schema defaults (`version`, `runAs`,
     *   per-edge `type` / `isDefault`) are excluded on purpose — writing values
     *   the author never wrote would freeze every migrated row on today's
     *   defaults while untouched rows follow tomorrow's, i.e. two populations
     *   with different behaviour. That is exactly the drift a canonicalization
     *   pass exists to remove, so the pass must not become a source of it.
     *
     * Throws whatever the parse throws. `FlowSchema` is **strict** (#4001), so
     * a flow carrying an unrecognized key is a hard error here rather than a
     * silent drop; a caller migrating stored rows reports that row as failed
     * instead of persisting a guess.
     *
     * `todos` (#23269) are the sites the chain leaves as stored because no
     * lossless rewrite exists — above all a value slot carrying a `{…}`
     * template token, a CRUD filter operand among them, which
     * {@link registerFlow} goes on to refuse. The parse accepts such a flow, so
     * without them the stored pass would read a flow the boot refuses as on
     * protocol.
     *
     * [#23317] `todos` also carries every site {@link registerFlow} refuses
     * once the parse has accepted the flow: the same registration checks, run
     * here without registering ({@link registrationCheckRefusals}), each site
     * listed under {@link FLOW_REGISTRATION_TODO_ID}. A text slot's template
     * hole, a decision's `mode`, a malformed predicate, a plugin node's
     * undeclared config key and an `api` flow with no secret are among them.
     * A site a conversion TODO already names is not listed twice. What the
     * parse itself refuses is not a TODO: this method throws it, and the
     * stored pass reports that row `failed` with the parse's words.
     *
     * None of it changes `parsed` or `storable`, and nothing here throws for
     * it. The checks run on the first read of `todos`, so a caller that reads
     * none (the save door, a package duplication, the sync's comparison of a
     * held flow) does no more work than before. `registerFlow` reads none
     * either: it runs the same checks itself and throws the first refusal.
     *
     * [#23775, ADR-0087 addendum 2026-07-31] `options.includeRetired` — whether
     * the chain replays the entries retired from the authoring funnel
     * (`retiredFromLoadPath`). Omitted, it is `true`: a body at rest has no
     * author to teach, so every caller that hands this method a stored row, a
     * copied row or a built artifact passes nothing. `false` is the AUTHORING
     * posture `normalizeStackInput` takes: the metadata save door passes it for
     * a flow with no stored row at the save's address, so a retired spelling is
     * left in place and meets the parse refusal, with its prescription, instead
     * of being lifted. {@link registerFlow}, the rehydration seam, never passes
     * it. The default-flip ids stay excluded either way.
     */
    canonicalizeStoredFlow(name: string, definition: unknown, options: StoredFlowCanonicalizeOptions = {}): {
        parsed: FlowParsed;
        storable: unknown;
        notices: ConversionNotice[];
        todos: ConversionTodoNotice[];
        findings: readonly AtRestFinding[];
    } {
        // The body lives in ./flow-definitions.ts (#25222).
        const host: ThisParameterType<typeof canonicalizeStoredFlow> = {
            canonicalizeFlow: (...a) => this.canonicalizeFlow(...a),
            registrationCheckRefusals: (...a) => this.registrationCheckRefusals(...a),
        };
        return canonicalizeStoredFlow.call(host, name, definition, options);
    }

    /**
     * {@link canonicalizeStoredFlow}'s pass without the registration checks:
     * convert, parse, and refuse what the parse, the cycle check and the
     * region validator refuse. {@link registerFlow} calls this and then runs
     * the checks itself, so registration judges a flow once. `includeRetired`
     * is {@link canonicalizeStoredFlow}'s, and only that method passes it.
     * [#39282] `posture` is REQUIRED (`FlowCanonicalizeOptions`): `at-rest` for
     * a body already published or stored, `strict` for one being written.
     */
    private canonicalizeFlow(name: string, definition: unknown, options: FlowCanonicalizeOptions): {
        parsed: FlowParsed;
        storable: unknown;
        notices: ConversionNotice[];
        todos: ConversionTodoNotice[];
        findings: readonly AtRestFinding[];
    } {
        // The body lives in ./flow-definitions.ts (#25222).
        const host: ThisParameterType<typeof canonicalizeFlow> = {
            logger: this.logger,
            detectCycles: (...a) => this.detectCycles(...a),
        };
        return canonicalizeFlow.call(host, name, definition, options);
    }

    /**
     * [ADR-0150 D4, #31696] The package whose item a registration is — the
     * slot it is held in — or `undefined` for a body no package holds (an
     * environment-authored row, a write door's body), which lands in the
     * name's one slot ({@link placeFlowSlot}).
     */
    private flowArmHolder(name: string, arm: FlowContender): string | undefined {
        return FlowSlotsFacet.flowArmHolder.call(flowSlotsHost.of(this), name, arm);
    }

    /** The loader's set's one owner of the bare name, asked by name alone. */
    private loaderOwnerOf(name: string): string | undefined {
        return FlowSlotsFacet.loaderOwnerOf.call(flowSlotsHost.of(this), name);
    }

    /**
     * [ADR-0150 D4, #31696] The key `name`'s registration is filed under,
     * creating the slot when it is new. A package's body goes in its own slot
     * (taking over a package-less one: D4, that flow is its customization); a
     * second package's slot moves the incumbent's records to its qualified
     * key ({@link moveFlowRecords}). A body no package holds goes in the
     * name's one slot, and throws, with nothing changed, over two (nothing
     * picks whose customization it is), or where the resolver refuses the
     * bare name for a caller with no package (E1).
     */
    private placeFlowSlot(name: string, arm: FlowContender): string {
        return FlowSlotsFacet.placeFlowSlot.call(flowSlotsHost.of(this), name, arm);
    }

    /**
     * [#31696, ADR-0150 D4, epic red line 1] Have this boot's flow holders
     * converged ({@link sealFlowHolders})? Before, packages arrive in boot
     * order (code packages at the pull, installed ones at `kernel:ready`), so
     * a second holder never binds a package-less disable row to the first:
     * the row reads as one first read under two holders.
     */
    private flowHoldersSealed = false;

    /**
     * [#31696, ADR-0150 D4] Every package of the boot has registered:
     * `AutomationServicePlugin` calls it at `kernel:bootstrapped`, as the
     * registry seals its bare-name holders. Only a later second holder binds
     * a package-less disable row ({@link EnablementModule.bindPackagelessActivation}); an engine
     * never sealed binds none. Idempotent.
     */
    sealFlowHolders(): void {
        this.flowHoldersSealed = true;
    }

    /**
     * [#31696, ADR-0150 D4] Settles once every activation-row bind begun so
     * far ({@link EnablementModule.bindPackagelessActivation}) has landed or failed; until
     * then, the flows it is for stay off.
     */
    flowActivationBinds(): Promise<void> {
        return this.enablement.flowActivationBinds();
    }

    /**
     * [#31696] Move every per-flow record from the keys a slot change moved
     * off to the keys it moved onto. Each moved flow's trigger is released
     * under the old key first and armed under the new one after, through the
     * one arming gate.
     */
    private moveFlowRecords(moved: readonly FlowKeyMove[]): void {
        return FlowSlotsFacet.moveFlowRecords.call(flowSlotsHost.of(this), moved);
    }

    /**
     * [#31696] The key a run started under `key` is filed under now: `key`
     * while a slot holds it, else where the slot changes moved it.
     */
    private flowKeyNow(key: string): string {
        return FlowSlotsFacet.flowKeyNow.call(flowSlotsHost.of(this), key);
    }

    /**
     * [#31696, ADR-0150 D3] The refusal a bare `name` two slots hold gets
     * from a caller of package `callerPackageId` that reaches neither: every
     * holder named, nothing picked — the package-scoped rule's own sentence.
     */
    private sharedFlowNameRefusal(name: string, callerPackageId: string | null): PackageScopedRefusal {
        return FlowSlotsFacet.sharedFlowNameRefusal.call(flowSlotsHost.of(this), name, callerPackageId);
    }

    /**
     * [ADR-0150 D3, #31696] The key the bare flow name `name` means for a
     * caller of package `callerPackageId` (`null`: a caller with no package),
     * the refusal, or `absent`. A name one slot holds is its own key, refused
     * only by the resolver, as before slots. A name two slots hold resolves
     * through the resolver to the holder it reaches; the caller's own slot,
     * when no resolver is attached; else it is refused, naming every holder.
     *
     * [ADR-0150 D3, #33386; seat ruling 6884403301] A name two slots hold is
     * resolved over the SERVED holders (a disabled package holds no name):
     * one served holder is that holder's slot, two or more are refused naming
     * the served holders only, and none is `absent` (no flow). A caller whose
     * own holding is the disabled one is `absent`, never a closure holder's
     * (`servedCaller`, amendment 4). The slots themselves stay keyed over every
     * holder ({@link flowSlots}, amendment 7): a disable re-points no slot, it
     * only moves which slot a bare name reaches. `durable` asks over every
     * holder instead, as `main` did: the subflow guards' recorded arming
     * verdicts ({@link EnablementModule.flowCallKey}), which a reversible disable re-judges
     * nowhere.
     */
    private resolveFlowKey(
        name: string,
        callerPackageId: string | null,
        options?: { readonly durable?: boolean },
    ): { key: string } | { refusal: PackageScopedRefusal } | { absent: true } {
        return FlowSlotsFacet.resolveFlowKey.call(flowSlotsHost.of(this), name, callerPackageId, options);
    }

    /**
     * [ADR-0150 D3, #31696] {@link resolveFlowKey} for a caller with no
     * package, the refusal thrown (409, every holder named). `undefined` for a
     * slot-key spelling (`PACKAGE/NAME`): no flow is named so, so the door
     * answers as for a flow it does not hold ({@link getFlowSlot} takes one).
     * The removal and history entries read it: a shared name stays refused
     * there over every holder, served or not.
     */
    private bareFlowKey(name: string): string | undefined {
        return FlowSlotsFacet.bareFlowKey.call(flowSlotsHost.of(this), name);
    }

    /**
     * [ADR-0150 D3, #33386] The key the bare entries that READ or RUN a flow
     * ({@link execute}'s caller-less twin, {@link getFlow}, {@link toggleFlow})
     * serve for `name`, judged over the served holders ({@link resolveFlowKey}):
     * a name two slots hold is its one served holder's slot, refused naming
     * the served holders when two or more serve it, and `undefined` (no flow)
     * when none does. Seat ruling 6884403301, amendment 9: these entries move
     * with the doors. [#33905] A name one package holds whose package is
     * disabled is no flow here either ({@link isDisabledSoleHolder}): the
     * entries answer as for a flow this engine does not hold, which is the
     * namespaced address's answer.
     */
    private servedBareFlowKey(name: string): string | undefined {
        return FlowSlotsFacet.servedBareFlowKey.call(flowSlotsHost.of(this), name);
    }

    /**
     * [ADR-0150 D3, #33748; seat ruling 6884403301, amendment 3] Is the slot
     * `(packageId, name)` held by a package that is disabled now? Asked of
     * the one resolver ({@link flowNameResolver}), with that package as the
     * caller: its own holding answers on the served read, and the run's read
     * (`servedCaller`) answers `not-found` for it only while the package is
     * disabled (amendment 4's caller-first rule). Both readings are needed:
     * `not-found` alone would also cover a slot whose package the registry
     * does not hold at all, which this question does not judge. No resolver
     * attached: nothing is disabled here.
     */
    private isDisabledHolderSlot(name: string, packageId: string): boolean {
        return FlowSlotsFacet.isDisabledHolderSlot.call(flowSlotsHost.of(this), name, packageId);
    }

    /**
     * [ADR-0150 D3, #33905; #28117 ruling A] Is the one slot of the unshared
     * name `name` held by a package that is disabled now
     * ({@link isDisabledHolderSlot})? A package-less slot, or none, is not:
     * a flow registered straight into the engine, or the environment's own,
     * is no package's to disable. Only the entries that read or run a flow
     * ask it; the durable reads (slot and run keys, {@link flowDispatchHolder},
     * credentials, history) stay judged over every holder (amendment 7).
     */
    private isDisabledSoleHolder(name: string): boolean {
        return FlowSlotsFacet.isDisabledSoleHolder.call(flowSlotsHost.of(this), name);
    }

    /** [#31696] The package of the slot `key` files, or `undefined` (a package-less slot, or none). */
    private flowSlotPackage(key: string): string | undefined {
        return FlowSlotsFacet.flowSlotPackage.call(flowSlotsHost.of(this), key);
    }

    /** [#31696] The flow name a slot key files: the key itself for a key no slot files. */
    private flowSlotName(key: string): string {
        return FlowSlotsFacet.flowSlotName.call(flowSlotsHost.of(this), key);
    }

    /** [#31696] Every key a slot of the bare `name` is filed under; the name itself when none is. */
    private flowSlotKeysOf(name: string): string[] {
        return FlowSlotsFacet.flowSlotKeysOf.call(flowSlotsHost.of(this), name);
    }

    /**
     * [M1] The key of `name`'s one slot while the registry holds `name` under
     * two packages SERVED, so another served package's body of it is not held
     * here (refused), else `undefined`. [#33893] A co-holder that is only
     * disabled is no M1: the slot is the name's one served holder, keeps its
     * qualified key (amendment 7) and is armed, and no body was refused.
     */
    private loneSharedFlowKey(name: string): string | undefined {
        return FlowSlotsFacet.loneSharedFlowKey.call(flowSlotsHost.of(this), name);
    }

    /**
     * [#33893] Fold `name`'s lone slot back to the bare name if it is still
     * under its qualified key while the registry no longer holds the name
     * twice ({@link FlowSlotTable.settle}), moving its records and trigger.
     * True when it moved.
     */
    private settleFlowName(name: string): boolean {
        return FlowSlotsFacet.settleFlowName.call(flowSlotsHost.of(this), name);
    }

    /** [#31696] Is `key` the key of a slot whose name another slot holds too? */
    private isSharedFlowKey(key: string): boolean {
        return FlowSlotsFacet.isSharedFlowKey.call(flowSlotsHost.of(this), key);
    }

    /**
     * [ADR-0150 D4, #31696] The slots this engine holds for the bare flow
     * name `name`: one per package whose flow of that name it holds, or one
     * package-less slot. Engine-local (not on the service contract).
     */
    getFlowSlots(name: string): FlowSlot[] {
        return this.flowSlots.slotsOf(name);
    }

    /**
     * [ADR-0150 D4, #31696] The key the slot `(packageId, name)` is filed
     * under — the bare name while it is the name's one slot — or `undefined`
     * when the engine holds no such slot. Engine-local.
     */
    flowSlotKey(packageId: string | null, name: string): string | undefined {
        return this.flowSlots.keyOf(name, packageId);
    }

    /**
     * [ADR-0150 D4, #31696] Run package `packageId`'s flow `name` (`null`:
     * the package-less flow of that name) — the qualified entry a door that
     * names the package dispatches through, where the bare {@link execute}
     * refuses a name two packages hold. Engine-local.
     */
    executeSlot(packageId: string | null, name: string, context?: AutomationContext): Promise<AutomationResult> {
        return FlowSlotsFacet.executeSlot.call(flowSlotsHost.of(this), packageId, name, context);
    }

    /**
     * @param armedFrom [ADR-0150 D3, epic #31527 child E5] Where `definition`
     *   comes from: the automation plugin's arming steps hand the precedence
     *   winner's classification (`resolveFlowPrecedence`) — `package` for the
     *   loader's own body, `override` for the shipping package's declared
     *   `.custom` override, `runtime` for an environment-authored row. Absent,
     *   the body is the caller's own — a write door's request body — and arms
     *   as `runtime`, unless it IS the parsed body this engine armed (a door
     *   putting back the definition it held), which keeps the arm it had.
     *   {@link armedFlowPackage} reads it.
     */
    /**
     * Judge `definition` as {@link registerFlow} judges it under `name`, and
     * register nothing: canonicalize and parse it, then run every
     * registration check, throwing the first refusal. Returns the parsed
     * flow. Shared by {@link registerFlow} and {@link dryRun} ("a definition
     * registerFlow would refuse … throws what registerFlow throws for it"),
     * so the two cannot disagree about what registers.
     */
    private judgeFlowRegistration(name: string, definition: unknown, posture: ParsePosture): { parsed: FlowParsed; findings: readonly AtRestFinding[] } {
        return RegistrationFacet.judgeFlowRegistration.call(registrationHost.of(this), name, definition, posture);
    }

    /**
     * Dry-run a flow definition that need not be published: once, unarmed, as
     * a named user, against a supplied start, without changing live data —
     * `IAutomationService.dryRun` (`@objectstack/spec/contracts`), whose
     * docblock is this method's contract, implemented in `./dry-run.ts`.
     */
    dryRun(definition: unknown, options: FlowDryRunOptions): Promise<FlowDryRunResult> {
        return RegistrationFacet.dryRun.call(registrationHost.of(this), definition, options);
    }

    /** A `subflow` / `map` step's child start admission; contract: `./child-flow-start-admission.ts`. */
    childFlowStartRefusal(flowName: string, context: AutomationContext | undefined): ReturnType<RunModule['childFlowStartRefusal']> { return this.run.childFlowStartRefusal(flowName, context); }

    /**
     * @param options [#39282] `posture`, `strict` when omitted: the definition
     *   is refused for every rule, as at a write door. The automation plugin's
     *   arming steps pass `at-rest` for a body already published or stored, which
     *   arms past the rules of `AT_REST_TOLERATED_RULES` with findings, warned
     *   once and served on {@link getFlowRegistration}.
     */
    registerFlow(name: string, definition: unknown, armedFrom?: FlowContender, options?: FlowRegistrationOptions): FlowParsed {
        return RegistrationFacet.registerFlow.call(registrationHost.of(this), name, definition, armedFrom, options);
    }

    /**
     * Unregister a flow — the `IAutomationService` removal door, which the
     * `DELETE /automation/:name` route calls.
     *
     * [#20725, ADR-0126 §7.3] REFUSED, synchronously and before anything
     * moves, while a packaged caller can still reach this packaged subflow —
     * the disable direction's refusal family (`DELETE_RESTRICTED` / 409, the
     * callers named, a step that completes), because a removed subflow breaks
     * its callers at their subflow node exactly as a disabled one does. Which
     * callers guard, and why a switched-off one is judged by the subflow's
     * own switch here, is {@link EnablementModule.refuseUnderReachingCallers}'s `'remove'` act.
     * Only a PACKAGED subflow is guarded, for the enable direction's reason: a
     * subflow the customer authored does not hold a packaged caller's
     * removal hostage, and is theirs to remove.
     *
     * An artifact reload that no longer ships a flow does not come through
     * here: see {@link withdrawFlow}.
     *
     * @throws `DELETE_RESTRICTED` / 409 as above; nothing is removed.
     */
    unregisterFlow(name: string): void {
        return RegistrationFacet.unregisterFlow.call(registrationHost.of(this), name);
    }

    /**
     * Unregister a flow its own artifact no longer ships — the removal half of
     * a `metadata:reloaded` re-sync (a package upgrade or uninstall, a Studio
     * package publish, a dev reload), which is the one other caller of the
     * engine's removal.
     *
     * [#20725] ⛔ NOT guarded by ADR-0126 §7.3, and deliberately: §7.3 guards
     * an installation's or an operator's act against a vendor flow, and what
     * this removes is the vendor's own decision. A gate here could not hold
     * anything either — the next cold boot does not register a flow the
     * artifact no longer ships, whatever this method did — so refusing would
     * only delay the same state by one restart, and would make an uninstall
     * depend on the order its flows are listed in (a caller and its subflow
     * leave together, and whichever is asked first would refuse the other).
     * A package that drops a subflow its own caller still calls is a defect of
     * that package, reported at the caller's subflow node.
     */
    withdrawFlow(name: string): void {
        return RegistrationFacet.withdrawFlow.call(registrationHost.of(this), name);
    }

    /**
     * [ADR-0150 D4, #31696] {@link withdrawFlow} for one slot: package
     * `packageId`'s flow `name` (`null`: the package-less flow of that name).
     * A no-op for a slot the engine does not hold. Engine-local.
     */
    withdrawFlowSlot(packageId: string | null, name: string): void {
        return RegistrationFacet.withdrawFlowSlot.call(registrationHost.of(this), packageId, name);
    }

    private withdrawFlowKey(name: string): void {
        return RegistrationFacet.withdrawFlowKey.call(registrationHost.of(this), name);
    }

    /**
     * [#23316] Record that a host's sync handed this engine a stored flow and
     * the engine refused it, leaving nothing registered under `name` — the
     * fact {@link getFlowRegistration} answers as `refused`.
     *
     * The record keeps what the engine threw, verbatim: the error's own string
     * `code` when it set one (absent otherwise — never invented) and its
     * `message`. A later {@link registerFlow} success or a
     * {@link withdrawFlow} of the name deletes it.
     *
     * Ignored while the engine holds a registration under `name`: a refused
     * re-registration leaves the old one in place (`registerFlow` throws
     * before it changes anything), and that flow is registered, not refused.
     */
    recordFlowRefusal(name: string, error: unknown): void {
        return RegistrationFacet.recordFlowRefusal.call(registrationHost.of(this), name, error);
    }

    /**
     * [#23316] This engine's verdict on one flow name, for the metadata read
     * that serves it beside the stored flow — see
     * `IAutomationService.getFlowRegistration`. Total over this engine's state:
     * `registered` while {@link flows} holds the name, `refused` with the
     * recorded reason while {@link flowRefusals} does, `unregistered`
     * otherwise. A read: it records nothing.
     */
    getFlowRegistration(name: string): FlowRegistration {
        return RegistrationFacet.getFlowRegistration.call(registrationHost.of(this), name);
    }

    /**
     * Runtime enable/bound state for every registered flow — the truth behind the
     * Studio's status badges. The persisted `status` is metadata; whether a flow
     * is actually **enabled** (allowed to run) and **bound** (wired to its trigger,
     * so it fires) is engine state. `enabled: false` ⇒ status is obsolete/invalid
     * or a runtime toggle turned it off; `bound: false` on an enabled flow ⇒ it has
     * no trigger (e.g. a manually-invoked/screen flow) or its trigger type has no
     * registered trigger. `triggerType`/`object` expose the flow's declared
     * binding so hosts (CLI startup summary, kernel:bootstrapped audit) can say
     * WHY an unbound flow is unbound; `status` is the persisted deployment status.
     *
     * [#18235, ruling G item 6] `reason` carries that WHY on the row itself, for
     * the one host that cannot ask a second question: Studio's only status door
     * is `GET /automation/_status`, which passes these rows through verbatim and
     * has no access to {@link getTriggerBindingAudit}. Same sentence, same
     * eligibility, one computation — see {@link EnablementModule.describeUnboundReason}.
     *
     * [ADR-0150 D4] One row per slot, under the flow's own name, carrying the
     * slot's `packageId` (absent for a slot no package holds): a name two
     * packages hold reads as two rows of that name, told apart by it, so the
     * toggle door reads back the slot it switched.
     */
    getFlowRuntimeStates(): FlowRuntimeStateRow[] {
        return this.extensions.getFlowRuntimeStates();
    }

    /**
     * [#35928] Which flows a proposed update of one record would start — the
     * preview the stage-change confirms show. The contract is
     * `IAutomationService.listRecordUpdateStarts`; the body lives in
     * ./record-update-starts.ts, over this engine's own arming state and its
     * one start-condition gate.
     */
    listRecordUpdateStarts(input: RecordUpdateStartsInput): RecordUpdateStart[] {
        return this.extensions.listRecordUpdateStarts(input);
    }

    /**
     * Silent-miss audit (2026-07-17 third-party eval): every ENABLED flow that
     * declares an auto-launch trigger but is not bound to one, with the reason.
     * Empty when every triggered flow is wired. Hosts surface this after
     * bootstrap — the automation plugin warns per entry at kernel:bootstrapped,
     * and the CLI prints it in the startup summary (the boot-quiet stdout
     * window swallows plain warn/info logs, so the summary is the reliable
     * channel in `os dev` / `os start`).
     */
    getTriggerBindingAudit(): Array<{ flowName: string; triggerType: string; reason: string }> {
        // The body lives in ./flow-definitions.ts (#25222).
        const host: ThisParameterType<typeof getTriggerBindingAudit> = {
            flows: this.flows,
            resolveTriggerBinding: (...a) => this.extensions.resolveTriggerBinding(...a),
            describeUnboundReason: (...a) => this.enablement.describeUnboundReason(...a),
        };
        return getTriggerBindingAudit.call(host);
    }

    /**
     * [#11997] Record what the ADR-0005 overlay precedence decided for one bare
     * name. Called by the boot pull when a name had more than one contender.
     *
     * Purely a receipt: it does not arm, disarm, or reorder anything. The pull
     * has already registered the winner through the normal
     * {@link registerFlow} path by the time this is called.
     */
    recordFlowShadowing(record: FlowShadowingRecord): void {
        return RegistrationFacet.recordFlowShadowing.call(registrationHost.of(this), record);
    }

    /**
     * [#11997] Admin-visible receipt: every bare flow name that had more than
     * one contender at boot, which body is armed, and which were shadowed.
     *
     * Empty when no name collided — the normal case. Without this the shadowed
     * flow is unobservable: {@link listFlows} and {@link getFlowRuntimeStates}
     * both enumerate a map that holds one entry per name by construction, so a
     * packaged flow displaced by a same-named runtime overlay simply is not
     * there to be listed.
     */
    getShadowedFlows(): FlowShadowingRecord[] {
        return RegistrationFacet.getShadowedFlows.call(registrationHost.of(this));
    }

    /**
     * Every flow this engine holds, by name. [#31696] One entry per slot, so
     * two packages' flows of one name list that name twice.
     */
    listFlows(): Promise<string[]> {
        return RegistrationFacet.listFlows.call(registrationHost.of(this));
    }

    /**
     * [#31696] Refused (409, naming both) for a name two packages serve: see
     * {@link getFlowSlot}. [#33386] Judged over the served holders
     * ({@link servedBareFlowKey}): one served holder's flow, `null` when none.
     * [#33905] `null` too for a name one package holds whose package is
     * disabled.
     */
    getFlow(name: string): Promise<FlowParsed | null> {
        return RegistrationFacet.getFlow.call(registrationHost.of(this), name);
    }

    /**
     * [ADR-0150 D4, #31696] The flow the run `context` executes (its own
     * slot's body, where {@link getFlow} refuses a shared name), or `null`.
     * Engine-local.
     */
    getRunFlow(context: AutomationContext | undefined): FlowParsed | null {
        return RegistrationFacet.getRunFlow.call(registrationHost.of(this), context);
    }

    /**
     * [ADR-0162 Execution item 7] The root run of the run `context` belongs
     * to: the run its tree was started on, at any depth, as the engine
     * stamped it (`root-run.ts`). `undefined` where the run carries none: a
     * run parked before root runs were stamped whose chain of parents the
     * resume could not read whole, a child of such a run, or a context that is
     * no run's. A node
     * executor reads it here, as it reads {@link flowKeyOfRun}. Engine-local.
     */
    rootRunOf(context: AutomationContext | undefined): RootRun | undefined {
        return this.suspension.rootRunOf(context);
    }

    /**
     * [ADR-0162 Execution item 7] The record run of the run `context` belongs
     * to: the highest run, from that run up, over which the record does not
     * change (the root run, or a `map` item run whose item is a record), as
     * the engine stamped it (`root-run.ts`). `undefined` exactly where
     * {@link rootRunOf} is. Engine-local.
     */
    recordRunOf(context: AutomationContext | undefined): RecordRun | undefined {
        return this.suspension.recordRunOf(context);
    }

    /**
     * [ADR-0150 D4, #31696] The key the run `context`'s flow is filed under
     * NOW: its start key, or where that moved in flight, the key its
     * package's slot moved to. `undefined` for no run. Engine-local.
     */
    flowKeyOfRun(context: AutomationContext | undefined): string | undefined {
        return RegistrationFacet.flowKeyOfRun.call(registrationHost.of(this), context);
    }

    /**
     * [ADR-0150 D4, #31696] The flow package `packageId` holds under `name`
     * (`null`: the package-less flow of that name), or `null`. Engine-local.
     */
    getFlowSlot(packageId: string | null, name: string): FlowParsed | null {
        return RegistrationFacet.getFlowSlot.call(registrationHost.of(this), packageId, name);
    }

    /**
     * [ADR-0150 D3, #34145; seat ruling 6884403301, amendment 7] {@link getFlow}'s
     * question judged over every holder ({@link bareFlowKey}): the flow the
     * engine holds under the bare `name`, a disabled sole holder's included,
     * `null` for a name it does not hold or a slot-key spelling, and a name two
     * packages hold refused (409, every holder named), served or not, whether
     * the engine holds one slot of it or both. For a door that asks a durable
     * question of a name (is it taken, what did the engine hold before this
     * write, which credential does it keep), whose answer must not move with a
     * package's enable state. Engine-local. Not a pure read: like
     * {@link getFlow}, it first settles the name ({@link settleFlowName}), so a
     * lone qualified slot of a name one package holds again is re-keyed to the
     * bare name.
     */
    getHeldFlow(name: string): FlowParsed | null {
        return RegistrationFacet.getHeldFlow.call(registrationHost.of(this), name);
    }

    /**
     * Attach the durable activation ledger (ADR-0126 §4). Hosts call this at
     * start(), after ObjectQL is available; see the automation plugin.
     */
    setFlowActivationStore(store: FlowActivationStore): void {
        return this.enablement.setFlowActivationStore(store);
    }

    /**
     * [#20761, ADR-0126 §7.2 / §7.3] Attach the reader over THE LOADER'S SET —
     * the one server-held fact of which flows are packaged. Hosts call this at
     * start(); the automation plugin hands over a reader that asks the metadata
     * protocol's `packagedArtifactOwner` at question time, which answers from
     * the entries the artifact loader registered — the same set the protocol's
     * locked-base verdict reads.
     *
     * For a flow, "packaged" means exactly "loaded by the loader from a managed
     * package". Every classification this engine makes — the §7.3 subflow
     * guards in both directions, the arming gate, the activation door, and the
     * package the activation row is attributed to — reads {@link
     * packagedFlowOwner}, and so this reader. ⛔ Never the stamps a definition
     * carries: a definition reaches {@link registerFlow} through authoring doors
     * too, and its `_packageId` / `_provenance` are the caller's bytes. They are
     * kept on the definition for display only.
     */
    setPackagedFlowSource(source: PackagedFlowSource | undefined): void {
        return FlowSlotsFacet.setPackagedFlowSource.call(flowSlotsHost.of(this), source);
    }

    /**
     * [#34655, ADR-0126 §4] Attach the reader over the bodies THE LOADER'S
     * SET holds: the `defaultActive` package `packageId`'s own flow `name`
     * declares. Hosts call this at start(), beside {@link setPackagedFlowSource};
     * the automation plugin asks the metadata protocol at question time
     * (`packagedFlowDefaultReader`). It is how the package's default is read
     * while a declared `.custom` override is armed in the base's place
     * ({@link packagedFlowDefault}).
     */
    setPackagedFlowDefaultSource(source: PackagedFlowDefaultSource | undefined): void {
        return FlowSlotsFacet.setPackagedFlowDefaultSource.call(flowSlotsHost.of(this), source);
    }

    /**
     * [#28405] Attach the reader a resume recovers a pinned body through when
     * neither the armed definition nor anything this process registered has
     * the run's identity — after a restart, typically. With none attached,
     * only what this process registered can be recovered.
     */
    setFlowHistorySource(source: FlowHistorySource | undefined): void {
        this.flowHistorySource = source;
    }

    /**
     * [#28405] The content identity of a body this engine executes, or
     * `undefined` for one whose source could not be hashed. See
     * {@link SuspendedRun.flowChecksum}.
     */
    private flowChecksumOf(flow: FlowParsed): string | undefined {
        return this.flowChecksums.get(flow);
    }

    /**
     * [#20761] The package that ships the flow `name`, per the loader's set
     * ({@link setPackagedFlowSource}); `undefined` for a flow authored in this
     * deployment — and for every flow while no reader is attached.
     */
    packagedFlowOwner(name: string): string | undefined {
        return FlowSlotsFacet.packagedFlowOwner.call(flowSlotsHost.of(this), name);
    }

    /**
     * [ADR-0150 D5, #31696] Which slot's hook the inbound hook address
     * reaches, asked by both faces of the door before the signature is read.
     * `flowName` is the name the path carried; `address` is the qualified
     * hook's qualifier (`_env`, or a namespace) with that namespace's
     * installed packages.
     *
     *  - `undefined`: the name is no slot key and no two packages hold it.
     *    The door judges it as before (the bare hook serves the name; the
     *    qualified one asks `admitInboundHookAddress`), byte for byte.
     *  - `served`: the hook of the slot filed under `key` — the qualified
     *    hook of a name two packages hold whose qualifier names one slot's
     *    package (`_env`: the slot no package holds).
     *  - `unadmitted`: no slot answers the address — the qualifier names no
     *    holder, or the name is spelled as a slot key (a slot is reached by
     *    its qualified address, never by its key) — the door's one refusal.
     *  - `refused`: the bare hook of a name two packages hold: every holder,
     *    nothing picked. The door logs the holders and answers its one
     *    refusal: D5's `409` does not apply to this anonymous door.
     *
     * [#33906; seat ruling 6884403301, amendments 2, 3 and 8] A slot whose
     * package is disabled now ({@link isDisabledHolderSlot}) answers no
     * address: the qualified address of a disabled co-holder's slot, and
     * every address of a disabled sole holder's flow, the bare one included,
     * are `unadmitted` — the door's one refusal, answered once the body is
     * read in full, the same bytes the address gets once the disable's
     * re-sync has withdrawn the slot. Nothing is enqueued, so no post is
     * accepted whose run `ExtensionsModule#triggerRun` would then skip. The slot is
     * judged after the address has picked it, and no other holder is served
     * in its place. The cause goes to the server log only, here, once per
     * refused post. The question is asked at post time, so the address
     * answers again the moment its package is enabled, with no re-arm.
     */
    inboundHookSlot(
        flowName: string,
        address?: { readonly qualifier: string; readonly namespaceOwners: readonly string[] },
    ):
        | undefined
        | { readonly status: 'served'; readonly key: string }
        | { readonly status: 'unadmitted' }
        | { readonly status: 'refused'; readonly candidates: PackageScopedRefusal['candidates'] } {
        return FlowSlotsFacet.inboundHookSlot.call(flowSlotsHost.of(this), flowName, address);
    }

    /**
     * [#33906] {@link inboundHookSlot}'s answer for the slot `key` of package
     * `packageId`'s flow `name` while that package is disabled: `unadmitted`,
     * its cause logged here at `info` (the sender is told, with the door's one
     * refusal, so nothing that claims to be persisted is lost).
     */
    private disabledHolderHookRefused(name: string, packageId: string, key: string): { readonly status: 'unadmitted' } {
        return FlowSlotsFacet.disabledHolderHookRefused.call(flowSlotsHost.of(this), name, packageId, key);
    }

    /**
     * [ADR-0150 D4, #31696] Does package `packageId`'s loader set hold a flow
     * `name` of its own? `packageId` when it does — the per-package question
     * precedence asks of a name two packages may hold.
     */
    packagedFlowSlotOwner(name: string, packageId: string): string | undefined {
        return FlowSlotsFacet.packagedFlowSlotOwner.call(flowSlotsHost.of(this), name, packageId);
    }

    /** [#20761] Is `name` a packaged flow — {@link packagedFlowOwner}, as a verdict. */
    private isPackagedFlow(name: string): boolean {
        return FlowSlotsFacet.isPackagedFlow.call(flowSlotsHost.of(this), name);
    }

    /**
     * [#34655, ADR-0126 §4] Refuse a body that declares `defaultActive` for a
     * flow no package ships. The key is the default of the packaged-flow
     * switch (the activation ledger), and a flow authored in this deployment
     * has no such switch: its switch is its own `status`, so the key could
     * only be a declaration the engine does not honour.
     *
     * A flow is packaged when any package's loader set holds its name
     * ({@link isShippedFlowName}: the loader's own answer, a name two
     * packages hold included); every other flow is the environment's. Judged by NAME, never by the arm a
     * registration names, because it is one of the {@link registrationChecks}
     * (#23317): {@link registerFlow} throws it, {@link dryRun} refuses a draft
     * for it, and the stored pass ({@link canonicalizeStoredFlow}) lists a
     * stored row it would refuse, all three asking the same question. A
     * package's declared `.custom` override is served at the base's name, so
     * it passes; the default it carries is not read ({@link packagedFlowDefault}).
     *
     * Registration refuses it as it refuses every check: `registerFlow` throws
     * an `Error`, which the automation write doors (`registerAndSaveFlow` in
     * `@objectstack/runtime`) answer `VALIDATION_FAILED` / 400 with nothing
     * stored. The metadata door (`PUT /api/v1/meta/flow/:name`) parses
     * without registering, so it stores such a row; the engine then refuses
     * to arm it, and the stored pass names it.
     */
    private refuseUnpackagedDefaultActive(flowName: string, flow: FlowParsed): RegistrationCheckRefusal | undefined {
        return FlowSlotsFacet.refuseUnpackagedDefaultActive.call(flowSlotsHost.of(this), flowName, flow);
    }

    /**
     * [#34655, L2 S3] Does ANY package's loader set hold a flow `name`? The
     * question {@link refuseUnpackagedDefaultActive} asks — not "is there ONE
     * owner": {@link packagedFlowOwner} answers none for a bare name two
     * packages hold (ADR-0150 D4), and a package's body re-registered under
     * such a name (a re-sync, a hot upgrade, a third holder arriving) is
     * still a package's. Every answer is the loader's own, asked per package
     * ({@link packagedFlowSlotOwner}) of each package that may hold it: the
     * packages whose slots hold the name now, and the package the body names
     * itself as (`_packageId`). The stamp is only which package to ASK; a
     * stamp naming a package that ships no such flow answers no.
     */
    private isShippedFlowName(name: string, flow: FlowParsed): boolean {
        return FlowSlotsFacet.isShippedFlowName.call(flowSlotsHost.of(this), name, flow);
    }

    /**
     * [#34655, ADR-0126 §4, seat ruling on S2] The `defaultActive` the
     * PACKAGE declares for the flow held under `key`, or `undefined` for none
     * (and for a flow no package ships). Read off the package's own body:
     * the armed body when the loader's body is what is armed, else the body
     * the loader's set holds for the slot's package
     * ({@link setPackagedFlowDefaultSource}). So a declared `.custom` override
     * does not change the default, in either direction: an override that
     * omits the key does not arm a flow its package ships off, and one that
     * writes `false` does not switch off a flow its package ships on. The
     * administrator's switch (the activation ledger) decides either way.
     * With no reader attached, only an armed loader's body answers.
     *
     * [L2 N9] The reader's answer is asked once per armed body
     * ({@link packagedFlowDefaults}), not on every {@link EnablementModule.isFlowEnabled},
     * and asked again after each change to the loader's set
     * ({@link refreshPackagedFlowDefaults}).
     */
    private packagedFlowDefault(key: string): boolean | undefined {
        return FlowSlotsFacet.packagedFlowDefault.call(flowSlotsHost.of(this), key);
    }

    /**
     * [#34655, L2 S4] The loader's set may have changed (a package installed,
     * upgraded or removed): forget every default {@link packagedFlowDefault}
     * cached, and send each held flow whose armed body is NOT the loader's
     * own (a declared `.custom` override, a `runtime` body under a held name)
     * back through the arming gate when its enablement moved. Returns the
     * keys it moved.
     *
     * The cache is keyed by the armed body, and a re-sync does not always
     * re-register: the automation plugin's `metadata:reloaded` re-sync keeps
     * the body the metadata-mutation sync armed from the same stored row, and
     * keeps the body it had when a re-registration throws. An override's
     * stored body does not change when its base is upgraded, so without this
     * the default read from the previous version's body would stay until the
     * next registration of that flow or a restart: a flow the new version
     * ships off would keep running, and one it ships on would stay off. The
     * plugin calls this at every re-sync; a body {@link rollbackFlow} puts
     * back is asked again too, since the map it was cached in is gone.
     *
     * A loader-armed flow reads its own body's declaration and is never
     * cached, so it is not re-judged here: its re-registration is what moves
     * it. An activation ledger row decides before any default is read, so a
     * flow an administrator switched does not move.
     */
    refreshPackagedFlowDefaults(): string[] {
        return FlowSlotsFacet.refreshPackagedFlowDefaults.call(flowSlotsHost.of(this));
    }

    /**
     * [ADR-0150 D3] Attach the reader over the one package-scoped resolver
     * ({@link FlowNameResolver}). The automation plugin calls this at `init()`
     * with a reader that asks the ObjectQL registry at question time, never at
     * boot, for {@link setPackagedFlowSource}'s reason.
     *
     * Two seams read it, and only these two:
     *
     *  - {@link registerFlow} asks it for a caller with no package before it
     *    arms a name, so a name two packages hold is refused, naming both,
     *    instead of arming one of them — a deployment sealed at its cold boot
     *    with a clash that predates phase 1 included (#31677 Q1, ruled A).
     *    [#31696] An arm that names its package's slot (precedence's
     *    per-package winner) is not asked: each package's flow is held in its
     *    own slot, and nothing picks between two holders.
     *  - {@link execute} asks it for the caller's package: the package that
     *    ships the flow whose run names the child (a `subflow` or `map` node's
     *    `flowName`, carried on the run's context as `flowName`), or no
     *    package for a door, a trigger or any caller outside a run. A refusal
     *    is the answer, naming every candidate; nothing is executed.
     *
     * A name the registry holds nothing under (a flow registered straight into
     * the engine) has one holder, the engine's own flow map, and resolves to
     * it as before.
     */
    setFlowNameResolver(resolver: FlowNameResolver | undefined): void {
        this.flowNameResolver = resolver;
    }

    /**
     * [ADR-0150 D3] The resolver's refusal of the bare flow name `name` for a
     * caller of package `callerPackageId` (`null`: no package), or `undefined`
     * when the name resolves, names nothing in the registry, or no resolver is
     * attached. Read-only; records nothing.
     */
    private flowNameRefusal(name: string, callerPackageId: string | null): PackageScopedRefusal | undefined {
        return FlowSlotsFacet.flowNameRefusal.call(flowSlotsHost.of(this), name, callerPackageId);
    }

    /**
     * [ADR-0150 D3, epic #31527 child E5] Attach the reader that answers which
     * declared connector instance a bare `connectorConfig.connectorId` means for
     * the flow that names it ({@link connectorNameRefusal}). The automation
     * plugin calls this at `init()`; with none attached, `connector_action`
     * dispatches by name as before.
     */
    setConnectorNameResolver(resolver: ConnectorNameResolver | undefined): void {
        this.connectorNameResolver = resolver;
    }

    /**
     * [ADR-0150 D3, epic #31527 child E5] Why a `connector_action` in a run of
     * `context`'s flow may not dispatch to the connector instance named
     * `connectorId`, or `undefined` when it may.
     *
     * The name is resolved for the package that ships the calling flow
     * ({@link flowCallerPackage}: a packaged flow names it from its package; an
     * environment-authored flow, or a call outside a run, names it with no
     * package). A refusal — two holders in the caller's closure, holders only
     * outside it, an environment-only instance included (ADR-0150 D3 (a)), or,
     * for a caller with no package, two package holders of different
     * namespaces (ADR-0150 D9) — is answered with the resolver's own message,
     * naming every candidate ({@link resolveConnectorInstanceFor}). A name the
     * registry holds nothing under (a connector a plugin registers in code), or
     * a host with no resolver, dispatches by name
     * as before. Read-only.
     */
    connectorNameRefusal(connectorId: string, context: AutomationContext | undefined): PackageScopedRefusal | undefined {
        return FlowSlotsFacet.connectorNameRefusal.call(flowSlotsHost.of(this), connectorId, context);
    }

    /**
     * [ADR-0150 D3/D4, #31699] Which registered instance the bare name
     * `connectorId` means for the run of `context`'s flow
     * ({@link resolveConnectorInstanceFor} for {@link flowCallerPackage}).
     */
    resolveConnectorInstance(connectorId: string, context: AutomationContext | undefined): ConnectorInstanceResolution {
        return this.extensions.resolveConnectorInstance(connectorId, context);
    }

    /**
     * [ADR-0150 D3/D4/D9, #31699] Which registered instance the bare name
     * `connectorId` means for a caller of package `callerPackageId` (`null`:
     * no package), over the served holders (a disabled package holds no name,
     * #32183):
     *
     * - the resolver's `refused` is said with its own message, every
     *   candidate named ({@link connectorNameRefusal});
     * - `resolved` addresses exactly the holder's instance (`null`: the
     *   environment's). When none is registered under that holder (a catalog
     *   entry, whose runtime a plugin registers in code; or one the reconcile
     *   has not reached), the instance a plugin registered in code under the
     *   name answers, as it did before (ADR-0097 §4: a plugin connector and a
     *   declarative instance never share a name); otherwise `none`. ⛔ Never
     *   another package's declarative instance, nor the environment's: two
     *   packages may each hold the name now (ADR-0150 D9), and the one other
     *   instance is not the caller's (red line 2; the narrowing removed 3b's
     *   fallback to the one instance of the name);
     * - a name only disabled packages hold (served: `not-found`; every
     *   holder: held) is answered as a resolved holder with no instance: a
     *   disabled package's instance is not served to a caller outside it,
     *   even before the reconcile drops it (#31699 notes 6816295828 and
     *   6820178514). A caller of the disabled package itself is answered its
     *   own instance, as before: the resolver keeps a caller's own holding in
     *   its served set;
     * - a name the registry holds nothing under (a connector a plugin
     *   registers in code), or a host with no resolver: the one instance of
     *   the name, as a dispatch by name answered before; two are `none`,
     *   never one of them.
     *
     * Read-only.
     */
    resolveConnectorInstanceFor(connectorId: string, callerPackageId: string | null): ConnectorInstanceResolution {
        return FlowSlotsFacet.resolveConnectorInstanceFor.call(flowSlotsHost.of(this), connectorId, callerPackageId);
    }

    /**
     * [#31699] The instance a plugin registered in code under `connectorId`
     * (package `null`, origin `plugin`), or `none`: what a name answers when
     * the holder it resolves to has no instance of its own.
     */
    private codeRegisteredInstance(connectorId: string): ConnectorInstanceResolution {
        return FlowSlotsFacet.codeRegisteredInstance.call(flowSlotsHost.of(this), connectorId);
    }

    /**
     * [ADR-0150 D3] The package a call of {@link execute} comes from: the
     * package that ships the flow whose run made the call — `context.flowName`,
     * which the engine stamps on every run's context
     * (`resolveRunContext`), so a `subflow` or `map` child carries its parent's
     * name — or `null` for a caller outside a run, and for a run whose armed
     * body is not the package's own ({@link armedFlowPackage}): an
     * environment-authored flow, or an environment override of a packaged
     * flow, resolves as a caller with no package (ADR-0150 D3).
     *
     * Public for the nodes that hand a name on to be resolved later, outside
     * the run: the `notify` node records it beside its email template
     * reference, so the delivery resolves the template from the flow's package
     * (#31699). Read-only.
     */
    flowCallerPackage(context: AutomationContext | undefined): string | null {
        return FlowSlotsFacet.flowCallerPackage.call(flowSlotsHost.of(this), context);
    }

    /**
     * [ADR-0150 D3, epic #31527 child E5] The package whose OWN body is armed
     * under the flow name `name`: the loader's package
     * ({@link packagedFlowOwner}) when the registration the engine holds was
     * armed from the loader's body (`package`, {@link registerFlow}'s
     * `armedFrom`), else `undefined` — for the shipping package's declared
     * `.custom` override, for an environment-authored (`runtime`) body, and
     * for a name the engine does not hold.
     *
     * This is the package a reference written in the armed body resolves
     * from. ADR-0150 D3: "A reference written in an environment-authored
     * overlay (ADR-0005) is the environment's reference. It resolves as a
     * caller with no package … It never resolves from the package the overlay
     * customizes." So the loader's set alone (which answers by bare name, for
     * whichever body is armed) is never this answer, and neither is a stamp
     * on the body: the boot hydration and the protocol's served override
     * both carry the base's `_packageId`. Read-only.
     */
    armedFlowPackage(name: string): string | undefined {
        return FlowSlotsFacet.armedFlowPackage.call(flowSlotsHost.of(this), name);
    }

    /**
     * [ADR-0150 D4, D8 rows R7–R10] WHICH flow the bare name `name` is: the
     * one D3 rule ({@link FlowNameResolver}) asked for a caller with no
     * package, over the whole registry. `undefined` when no resolver is
     * attached. Read-only; records nothing.
     *
     * This is the flow's identity, not a caller: a stored row that names a
     * flow (an approval request, a paused run, a credential, a dispatch key)
     * belongs to the item `(package, name)`, and an environment override of
     * P's flow is the overlay of P's item, not a second one (D4), so it
     * answers P. {@link armedFlowPackage} answers the other question, the
     * package a reference written in the armed body resolves from, and is
     * never this answer.
     */
    flowHolder(name: string): PackageScopedResolution | undefined {
        return FlowSlotsFacet.flowHolder.call(flowSlotsHost.of(this), name);
    }

    /**
     * [#32183, ADR-0150 D8 rows R7–R10] {@link flowHolder}'s question asked
     * over every holder, a disabled package's included: the read of a durable
     * judgment, a package column a backfill writes once and never moves. A
     * disable is reversible, so it moves no binding: a flow only a disabled
     * package holds still binds to it, and a name an enabled and a disabled
     * package both hold stays ambiguous. {@link flowHolder} and the execute
     * doors keep judging the served holders. Read-only; records nothing.
     */
    durableFlowHolder(name: string): PackageScopedResolution | undefined {
        return FlowSlotsFacet.durableFlowHolder.call(flowSlotsHost.of(this), name);
    }

    /**
     * [ADR-0150 D8 row R9] The package of {@link flowHolder}'s answer when
     * one package holds `name`, else `null`: an environment-authored flow, a
     * flow registered straight into the engine, a name two packages hold and a
     * name nothing holds all answer `null`. The credential channel's row stamp
     * reads it (served, #32183); the dispatch key's coordinates read every
     * holder ({@link flowDispatchHolder}). ⛔ No first-registered fallback: a
     * refusal is `null`.
     */
    flowHolderPackage(name: string): string | null {
        return FlowSlotsFacet.flowHolderPackage.call(flowSlotsHost.of(this), name);
    }

    /**
     * [ADR-0150 D8 row R10] The dispatch key's coordinates for `name`, read by
     * the schedule and time-relative triggers:
     *
     *  - one package holds it: `{ packageId: P, claimBare: true }`. The key is
     *    scoped to P, and the window's bare-shape key is claimed first, so a
     *    node of an older release (which claims only the bare key) and this
     *    one share one arbiter during a rolling upgrade;
     *  - two or more packages hold it: `{ packageId: <the armed body's
     *    package> | null, claimBare: false }` — the collision guard. The bare
     *    key would be one row for every holder, the cross-package collision
     *    the package segment removes, so it is neither claimed nor read.
     *    [#31696] Asked by a bare name two slots hold, it answers
     *    `{ packageId: null, claimBare: false }` (no body is armed under the
     *    bare name);
     *  - [#31696] asked by a slot key (`PACKAGE/NAME`, the binding a trigger
     *    holds for one package's flow of a name two packages hold):
     *    `{ packageId: <the slot's package> | null, claimBare: false, name }`,
     *    the slot's own key, spelled with the flow's `name`. It is the key the
     *    same slot claimed while it held the name alone, so a window the
     *    re-arm straddles is claimed once;
     *  - anything else (the environment's own flow, a flow registered straight
     *    into the engine, no holder, no resolver): `{ packageId: null,
     *    claimBare: true }` — the bare key, as before.
     */
    flowDispatchHolder(name: string): { packageId: string | null; claimBare: boolean; name?: string } {
        return FlowSlotsFacet.flowDispatchHolder.call(flowSlotsHost.of(this), name);
    }

    /**
     * [#20790] Attach the write-only flow credential channel. The automation
     * plugin calls this at `init()`, before any flow is registered. With none
     * attached (a bare engine) every credential is the literal its definition
     * carries, as before.
     */
    setFlowCredentialSource(source: FlowCredentialSource | undefined): void {
        return this.connectorDoors.setFlowCredentialSource(source);
    }

    /**
     * [#22450] Attach a reader of the `i18n` service, through which a refusing
     * `end` node picks its translated message
     * (`flows.<flow>.refusals.<node_id>.message`) in the run's locale. The
     * automation plugin calls this at `init()` with a reader that asks the
     * kernel at QUESTION time, the bridge objectql takes for its validation
     * messages made lazy: the `i18n` provider may register after this plugin
     * starts, and a reading taken at boot would record its absence for good.
     * With none attached (a bare engine), or one that answers nothing, every
     * refusal renders its authored message.
     */
    setI18nServiceSource(source: (() => RefusalI18nService | undefined) | undefined): void {
        return this.evaluation.setI18nServiceSource(source);
    }

    /**
     * [#20281 stage ③] Attach the connector sync executor this engine serves as
     * {@link pullConnectorSource}. The automation plugin calls this at
     * `init()`, before it registers the engine as the `automation` service:
     * the executor resolves connectors against the instances the PLUGIN
     * materialized, which the engine does not hold, so the plugin hands the
     * engine the call rather than the map.
     */
    setConnectorPullSource(
        source: ((request: ConnectorSourcePullRequest) => Promise<ConnectorSourcePullResult>) | undefined,
    ): void {
        return this.connectorDoors.setConnectorPullSource(source);
    }

    /**
     * [#20281 stage ③] `IAutomationService.pullConnectorSource` — pull one
     * `mapping`'s `connectorSource` and write the records through the import
     * runner, under `request.context`. The door a job's `pull` run form binds
     * through. Rejects, naming the gap, on an engine no plugin attached an
     * executor to: there is nothing that could pull, and answering as if a
     * pull ran would be the silent no-op the contract's rejection rule exists
     * to rule out.
     */
    pullConnectorSource(request: ConnectorSourcePullRequest): Promise<ConnectorSourcePullResult> {
        return this.connectorDoors.pullConnectorSource(request);
    }

    /**
     * [#27237] Attach the connector credential door — the automation plugin's,
     * because the declared instances it lists and the reconcile a write runs
     * are the plugin's, while the registered service is this engine.
     */
    setConnectorCredentialDoor(door: ConnectorCredentialDoor | undefined): void {
        return this.connectorDoors.setConnectorCredentialDoor(door);
    }

    /**
     * [#27428] Attach a cluster pub/sub transport to the connector credential
     * door: a write through it publishes the reference on
     * `connector-credential.mutated`, and a peer's write reconciles the
     * instances held here. Called by `MetadataClusterBridgePlugin` in
     * `@objectstack/service-cluster` at `kernel:ready` — lane 4 of
     * `content/docs/kernel/cluster.mdx` §6.2, duck-typed there so neither
     * package depends on the other. Only `IPubSub` crosses this seam.
     *
     * @returns a disposer that detaches the transport.
     */
    attachConnectorCredentialPubSub(pubsub: IPubSub, nodeId: string): () => void {
        return this.connectorDoors.attachConnectorCredentialPubSub(pubsub, nodeId);
    }

    /**
     * The `cluster.resync` answer for lane 4: the cluster driver's connection
     * came back after an outage, during which any `connector-credential.mutated`
     * a peer published was lost (the bus is at-most-once). Called by
     * `MetadataClusterBridgePlugin` on the driver's local `cluster.resync`
     * event. Runs the reconcile a received signal runs — it re-reads the shared
     * credential rows, so every instance naming a reference that changed during
     * the outage re-materializes. A no-op until a transport is attached.
     */
    resyncConnectorCredentialPubSub(): Promise<void> {
        return this.connectorDoors.resyncConnectorCredentialPubSub();
    }

    /** [#27237] `IAutomationService.listConnectorCredentialRefs` — references and states, never a value. */
    listConnectorCredentialRefs(): Promise<ConnectorCredentialRef[]> {
        return this.connectorDoors.listConnectorCredentialRefs();
    }

    /** [#27237] `IAutomationService.setConnectorCredential` — store one value, re-materialize its instances. */
    setConnectorCredential(request: ConnectorCredentialSetRequest): Promise<ConnectorCredentialRef> {
        return this.connectorDoors.setConnectorCredential(request);
    }

    /** [#27237] `IAutomationService.clearConnectorCredential` — remove one value, degrade its instances. */
    clearConnectorCredential(request: ConnectorCredentialClearRequest): Promise<ConnectorCredentialRef> {
        return this.connectorDoors.clearConnectorCredential(request);
    }

    /** ADR-0143 D5 — attach (or detach) the connector connection door; the automation plugin does it at `init()`. */
    setConnectorConnectionDoor(door: ConnectorConnectionDoor | undefined): void {
        return this.connectorDoors.setConnectorConnectionDoor(door);
    }

    /** ADR-0143 D3 — `IAutomationService.getConnectorConnection`: a status, never a token. */
    getConnectorConnection(request: ConnectorConnectionRequest): Promise<ConnectorConnectionState> {
        return this.connectorDoors.getConnectorConnection(request);
    }

    /** ADR-0143 D5 — `IAutomationService.beginConnectorConnection`: the authorization URL to send the browser to. */
    beginConnectorConnection(request: ConnectorConnectionRequest): Promise<ConnectorConnectionBegin> {
        return this.connectorDoors.beginConnectorConnection(request);
    }

    /** ADR-0143 D5 — `IAutomationService.completeConnectorConnection`: the redirect's code exchanged and stored. */
    completeConnectorConnection(request: ConnectorConnectionCallbackRequest): Promise<ConnectorConnectionState> {
        return this.connectorDoors.completeConnectorConnection(request);
    }

    /** ADR-0143 D5 — `IAutomationService.revokeConnectorConnection`: the organization's connection removed. */
    revokeConnectorConnection(request: ConnectorConnectionRequest): Promise<ConnectorConnectionState> {
        return this.connectorDoors.revokeConnectorConnection(request);
    }

    /** [#20790] Does the credential channel hold the LIVE credential at this position? */
    holdsFlowCredential(flowName: string, nodeId: string, key: string): boolean {
        return this.connectorDoors.holdsFlowCredential(flowName, nodeId, key);
    }

    /**
     * [#20790] The credential the channel holds at this position, read now.
     * `undefined` when it holds none; throws when it holds one that does not
     * come back (see {@link FlowCredentialSource.resolve}).
     */
    resolveFlowCredential(flowName: string, nodeId: string, key: string): Promise<string | undefined> {
        return this.connectorDoors.resolveFlowCredential(flowName, nodeId, key);
    }

    /**
     * [#20790] Every credential the registered flow `name` holds, by class —
     * a literal in its definition, or one the channel holds for one of its
     * credential positions. `[]` for an unknown name. The clone door's input:
     * a flow that holds any credential is never cloned in one step, because a
     * copy would share it.
     */
    flowCredentialHoldings(name: string): FlowCredentialHolding[] {
        return this.connectorDoors.flowCredentialHoldings(name);
    }

    /**
     * [ADR-0126 §7.2] Load the ledger into {@link EnablementModule.flowLedgerDisabled}.
     *
     * Called once at boot, AFTER the flow pull, because the projection decides
     * whether a flow's trigger is armed and re-arming happens per
     * {@link registerFlow}. Returns the names it disarmed so the host can say
     * so in its bootstrap audit.
     *
     * [#34655] A row switching a flow ON is offered to the arming gate
     * (`ExtensionsModule#activateFlowTrigger`, idempotent, still declined by a disarming
     * `status`), so a flow its package ships off that an administrator
     * switched on is armed after a restart on a host whose trigger was
     * registered before the pull. The return value names only what it
     * disarmed.
     *
     * An empty ledger — the stock-boot case — disarms nothing and rebinds
     * nothing, which is §4's "an empty ledger changes nothing anywhere" for
     * every flow that declares no default; a flow shipped
     * `defaultActive: false` stays unarmed, its package's default.
     */
    hydrateFlowActivations(): Promise<string[]> {
        return this.enablement.hydrateFlowActivations();
    }

    /**
     * [ADR-0126 §7.2] Flip a PACKAGED flow's activation — THE sanctioned
     * off-switch for packaged flows. A flow no package ships is refused
     * ({@link EnablementModule.refuseCustomerAuthoredToggle}); its switch is its `status`.
     *
     * ## What changed, and why the durable write is inside this method
     *
     * This used to set a process-local map and nothing else, which is the
     * mechanism commit 02b41232d measured leaking across tenants. It now writes the
     * `sys_metadata_activation` row FIRST and updates the in-process
     * projection only after that write returns. Putting the durable write here
     * — rather than in the HTTP route that calls it — is deliberate: this is
     * the service contract's off-switch (`IAutomationService.toggleFlow`), so
     * a caller that reaches it any other way must get the same durable
     * semantics. A route-side write would leave every non-HTTP caller on the
     * retired in-process-only behaviour.
     *
     * ## Where the AUTHORITY gate is, and why it is not here
     *
     * ADR-0126 §5 gates the write on posture and the platform-operator
     * capability. That gate lives at the automation domain's toggle route,
     * because it needs the caller's grants, and the contract's `caller`
     * carries none: it is attribution only. In-process callers are trusted
     * here exactly as they are at every other service method; the wire is the
     * untrusted surface, and the wire goes through the gate.
     *
     * ## Who the row names (#26474)
     *
     * `caller.userId`, when there is one: the ledger write runs as that user,
     * elevated, so the engine stamps `created_by` / `updated_by` and the audit
     * plugin records the same id. Only the id crosses; an absent `caller` is an
     * unattributed write under the store's own system context.
     *
     * @throws when the flow is unknown, when no package ships it
     *   (`RESOURCE_CONFLICT` / 409, before anything is written or changed),
     *   when `enabled` is true and the flow's own definition's `status`
     *   disables it (`RESOURCE_CONFLICT` / 409, before anything is written or
     *   changed: this switch moves only the ledger bit, so the write would
     *   leave the flow off while the caller read it as on; the refusal names
     *   publishing the definition `active` — switching such a flow OFF still
     *   records the choice), when §7.3's subflow guard refuses in either direction, when the
     *   durable suspended-run store cannot be listed while the disable guard
     *   judges a switched-off caller, or when the durable write fails — a
     *   reported flip that did not persist is the failure mode this whole leg
     *   exists to remove.
     */
    toggleFlow(name: string, enabled: boolean, caller?: Pick<AutomationContext, 'userId'>): Promise<void> {
        return this.enablement.toggleFlow(name, enabled, caller);
    }

    /**
     * [ADR-0150 D4, #31696] Switch package `packageId`'s flow `name` on or off
     * — {@link toggleFlow} for one slot of a name two packages hold. The
     * ledger row names that package. Engine-local.
     */
    toggleFlowSlot(packageId: string, name: string, enabled: boolean, caller?: Pick<AutomationContext, 'userId'>): Promise<void> {
        return this.enablement.toggleFlowSlot(packageId, name, enabled, caller);
    }

    /** Get flow version history */
    getFlowVersionHistory(name: string): Array<{ version: number; definition: FlowParsed; createdAt: string }> {
        return RegistrationFacet.getFlowVersionHistory.call(registrationHost.of(this), name);
    }

    /**
     * The content checksum of the flow body the FINISHED run `runId` ran
     * ({@link RunRecord.flowChecksum}): durable, so it answers after a
     * restart, on another replica, and after the flow is registered again.
     * Read as {@link getRun} reads a finished run (ring, then terminal row).
     * `undefined` for a run not finished, one that recorded none, or one not
     * found; throws when the store throws. The body lives in
     * `./run-flow-checksum.ts`.
     */
    getRunFlowChecksum(runId: string): Promise<string | undefined> {
        return this.run.getRunFlowChecksum(runId);
    }

    /**
     * The content checksum of `flow`, a body this engine holds (the object
     * {@link getFlow}, {@link getRunFlow} or {@link getFlowSlot} answered):
     * the identity a run of it records ({@link getRunFlowChecksum}), equal for
     * two registrations of the same content, a restart's included.
     * `undefined` for an object this engine did not register, or a body that
     * could not be hashed.
     */
    getFlowBodyChecksum(flow: unknown): string | undefined {
        return this.run.getFlowBodyChecksum(flow);
    }

    /** Rollback flow to a specific version */
    rollbackFlow(name: string, version: number): void {
        return RegistrationFacet.rollbackFlow.call(registrationHost.of(this), name, version);
    }

    listRuns(
        flowName: string,
        options?: { limit?: number; status?: ExecutionStatus },
    ): Promise<ExecutionLogEntry[]> {
        return this.run.listRuns(flowName, options);
    }

    /**
     * [#19543] The run listing AND whether it was truncated — the member the
     * REST door builds `hasMore` from.
     *
     * ## What "truncated" means at this seam, and why `runs.length === limit` is not it
     *
     * Three sources merge below and only ONE of them was ever capped: the
     * durable HISTORY arm, because `RunStore.listHistory(flowName, limit)`
     * takes the window as an argument. The durable PAUSED arm (`store.list()`)
     * and the in-memory ring are read in full and contribute everything they
     * hold for the flow. So before this change the merged set could be short
     * for two indistinguishable reasons — the flow really has that many runs,
     * or the store had more and was asked for exactly `limit`.
     *
     * `runs.length === limit` cannot separate them, which is why it is ⛔ not
     * the signal: a flow with EXACTLY `limit` runs and a flow with ten
     * thousand produce byte-identical windows, and reporting `hasMore: true`
     * for the first is as wrong as `false` for the second.
     *
     * The signal is an OVER-READ of exactly one row. The history arm is asked
     * for `limit + 1`; the merged, filtered, sorted set is then compared to
     * `limit`. If it overflows, a run matched that this window does not carry
     * and `hasMore` is true; if it does not, the window IS the answer. The
     * extra row is dropped by the same `.slice(0, limit)` that was always
     * here, so the wire shape does not change — only the fact reported beside
     * it. ⛔ `RunStore.listHistory`'s signature is deliberately NOT redesigned:
     * over-reading is expressible in the `limit` it already takes, so the
     * truncation signal costs the store contract nothing.
     *
     * ## What `hasMore` does NOT mean
     *
     * ⛔ Not "the retention cap evicted older runs". A run the deployment's
     * per-flow retention has discarded does not exist any more; it is not
     * "more" and no `limit` will bring it back. This answers only about rows
     * the sources still hold.
     *
     * ⛔ Not "there is a next page". This door mints no cursor (the request
     * half is a retired key). The caller's remedy is a WIDER `limit`, up to
     * the 100 the wire declares.
     *
     * ⚠️ One honest residual, pre-existing and unchanged: under `?status=`,
     * the history arm's window is still the newest `limit + 1` rows of ANY
     * status, because `listHistory` has no status slot and the filter is
     * applied to what comes back. So a status-filtered `hasMore: false` means
     * "no further match within the scanned window", not "no further match
     * exists". Pushing the filter down is a store-contract change and is ⛔ not
     * this card's; the same paragraph below the merge already records it for
     * the listing itself.
     */
    listRunsPage(
        flowName: string,
        options?: { limit?: number; status?: ExecutionStatus },
    ): Promise<RunListResult> {
        return this.run.listRunsPage(flowName, options);
    }

    /**
     * One run's log entry: a terminal in-memory entry, else its terminal
     * history row unless the store holds a live pause, else a non-terminal
     * in-memory entry, else its suspension row; `null` where none answers. A store that fails
     * is logged and read as `null` too, unless `options.strict` is set
     * ([ADR-0162 Execution item 8]): then the store's failure is thrown, so a
     * caller that decides on a missing run can tell a run with no row from a
     * store that did not answer.
     */
    getRun(runId: string, options?: { strict?: boolean }): Promise<ExecutionLogEntry | null> {
        return this.run.getRun(runId, options);
    }

    execute(flowName: string, context?: AutomationContext): Promise<AutomationResult> {
        return this.run.execute(flowName, context);
    }

    /**
     * Resume a run suspended at a node (ADR-0019 durable pause). Restores the
     * snapshotted variables, merges `signal.output` under the suspended node's
     * id, and continues traversal from that node's out-edges — optionally
     * restricted to the edge labelled `signal.branchLabel` (e.g. the approval
     * decision). The continuation may itself suspend again, in which case this
     * returns `{ status: 'paused', runId }` afresh.
     *
     * **Subflow chains (nested pause, linked-runs model).** A run paused at a
     * `subflow` node (correlation `subflow:<childRunId>`) DELEGATES the signal
     * down to the suspended child; a run that completes and carries
     * `$parentRunId` in its context BUBBLES its output up by auto-resuming the
     * parent. Both directions compose recursively, so arbitrarily nested
     * subflow pauses resolve from either end (UI holds the parent run id;
     * approval/wait infrastructure holds the child's).
     *
     * **Authorization (#3801).** This is the public door — the generic REST
     * resume route and the SDK land here — so it is gated on WHAT THE RUN IS
     * PARKED ON before any state is touched: a suspension whose node declares
     * `resumeAuthority: 'service'` — or declares no `resumeAuthority` at all,
     * fail-closed since #5561 — is refused unless the signal carries
     * {@link RESUME_AUTHORITY_SERVICE}. The engine's own continuations
     * (subflow delegation / up-bubble, `map` re-entry, wait-timer wake) go
     * through {@link resumeInternal} and are not re-gated — they continue work
     * some already-authorized call started.
     *
     * **A map whose item is still parked is refused, not advanced (#27877).**
     * Resuming a run parked on a `map` node by ITS OWN id re-runs the map,
     * which advances past the in-flight item — so a run whose item child is
     * still suspended answers a coded refusal naming that child's run id, and
     * nothing moves. Resuming the child is the door; the map continues when it
     * completes. See `SuspensionModule#refuseGatedResume`.
     *
     * **A cancelled item is recorded, never skipped (#27971).** When the item's
     * run was cancelled (`cancelRun`, which leaves the parent parked), resuming
     * the map's run advances it and the item keeps its slot in the results as
     * `{ $status: 'cancelled', $itemRunId }`, outside `count`. An item whose
     * suspension is gone WITHOUT a `cancelled` history row is refused with the
     * same code: the map has nothing true to record for it.
     */
    resume(runId: string, signal?: ResumeSignal): Promise<AutomationResult> {
        return this.suspension.resume(runId, signal);
    }

    /**
     * The continuation of a parked run, past the public door's gate: the
     * body is `SuspensionModule#resumeInternal`, whose docblock is its
     * contract. It stays a member of the engine because the suspension
     * module's own continuations (the subflow delegation and up-bubble, the
     * resume door) reach it back through the engine, so a patched instance
     * member is still the one called.
     */
    private resumeInternal(
        runId: string,
        signal: ResumeSignal,
        skipBubble: boolean,
        childSummary?: FlowRunSummary,
        childRefusal?: ChildRunRefusal,
        childDroppedFields?: readonly DroppedFieldsEvent[],
    ): Promise<AutomationResult> {
        return this.suspension.resumeInternal(runId, signal, skipBubble, childSummary, childRefusal, childDroppedFields);
    }

    /**
     * Whether a suspension exists for `runId`, in the hot cache or the durable
     * store. Read-only — never consumes the suspension.
     *
     * For callers that must know a run is resumable BEFORE they write anything
     * of their own: approvals pre-flights this so a decision is never recorded
     * against a run that can no longer advance (#4420).
     *
     * THROWS when the durable store cannot be read — an outage means "unknown",
     * and a caller must not act on it as if the run were gone. That is the one
     * axis {@link getRun} still differs on: since #8050 it, too, sees a run
     * suspended by a previous process, but as an OBSERVABILITY read it degrades
     * a store failure to `null` with a warning rather than throwing. Use this
     * one before writing anything of your own; use `getRun` to display.
     */
    hasSuspendedRun(runId: string): Promise<boolean> {
        return this.suspension.hasSuspendedRun(runId);
    }
    /** [ADR-0090 D10] The delegation a paused run carries, for the resume doors: see ./run-resume-delegation.ts. */ suspendedRunDelegation(runId: string) { return this.suspension.suspendedRunDelegation(runId); }

    /**
     * [#26477] Why the suspension behind `runId` can never be resumed — its
     * flow is no longer registered, or the node it parked on was edited away
     * — as the exact cause a resume would answer `RUN_NOT_FOUND` with; or
     * `undefined` when no suspension exists for `runId` (that is
     * {@link hasSuspendedRun}'s answer to give) or its flow and node are
     * still there.
     *
     * The second half of the pre-flight approvals asks before it records a
     * decision. A suspension outlives the flow it belongs to — a
     * `DELETE /automation/:name`, an uninstall or an overlay removal drops the
     * flow and leaves the parked row — so {@link hasSuspendedRun} still
     * answers `true`, the decision used to be recorded, and only the resume
     * after it found the run could not continue. The classification is
     * `SuspensionModule#resolveResumeTarget`, the one the resume's own never-dispatched
     * exits use, so the two cannot disagree.
     *
     * Read-only: it settles nothing and records nothing; settling a
     * gone-for-good run is the resume's job
     * ({@link ExtensionsModule.settleUnresumableSuspension}). That is also why it may answer
     * before the host seals the boot: a flow that is "not registered yet"
     * cannot be resumed at that moment either, and a caller that refuses on
     * it writes nothing a later registration would have to undo (AGENTS.md
     * "Startup registry reads": a read-only probe is legal).
     *
     * THROWS when the durable store cannot be read, as {@link hasSuspendedRun}
     * does: an outage means "unknown", never "can continue".
     */
    unresumableSuspensionCause(runId: string): Promise<string | undefined> {
        return this.suspension.unresumableSuspensionCause(runId);
    }

    /**
     * [#28230] The run parked at a `map` node on `itemRunId`, read through the
     * item's own linkage: the `$parentRunId` / `$parentMapNode` the `map` node
     * launched it with, then the parent's suspension by that id. Two keyed
     * reads, never a listing — {@link listSuspendedRunsDurable} reads one
     * capped page of a DB-backed store, so past 1000 parked runs a parent
     * another process parked may not be on it.
     *
     * Answers the parent only while it is parked on `map:<itemRunId>` at the
     * node the item names, and `undefined` otherwise: no suspension under
     * `itemRunId`, an item no `map` launched, a parent that is gone or has
     * moved on. Read it BEFORE {@link cancelRun}, which removes the item's
     * suspension and with it the linkage.
     *
     * Read-only. THROWS when the store cannot be read, as
     * {@link hasSuspendedRun} does: an outage means "unknown", never "no
     * parent".
     */
    suspendedMapParentOf(
        itemRunId: string,
    ): Promise<{ runId: string; flowName: string; nodeId: string; correlation?: string } | undefined> {
        return this.suspension.suspendedMapParentOf(itemRunId);
    }

    /**
     * [#28271] Where `runId` is parked — its flow, node, correlation, the parent a nested run wakes, its
     * person (delegator, else user), run as a delegation its agent client, and the administrator its context names as impersonating its user — or `undefined` when not suspended. One keyed read through the strict,
     * store-authoritative loader {@link hasSuspendedRun} uses, never a listing:
     * {@link listSuspendedRunsDurable} reads one capped page of a DB-backed
     * store, so past 1000 parked runs a run another process parked may not be
     * on it.
     *
     * Read-only. THROWS when the store cannot be read, as
     * {@link hasSuspendedRun} does: an outage means "unknown", never "not
     * parked".
     */
    suspensionOf(
        runId: string,
    ): Promise<{ runId: string; flowName: string; nodeId: string; correlation?: string; parentRunId?: string; person?: string; clientId?: string; impersonatedBy?: string } | undefined> {
        return this.suspension.suspensionOf(runId);
    }

    /**
     * [#15556] Read — and clear — the {@link SubflowParentStrand}
     * `SuspensionModule#bubbleToParent` recorded for `childRunId`'s most recent
     * completion, if any. `undefined` on every other outcome: no parent, a
     * parent that resumed cleanly, or a parent bubble that hit the tolerated
     * `RESUME_IN_PROGRESS` / `STORE_UNAVAILABLE` arms (#15556's ruling leaves
     * those functional, not reported here).
     *
     * Delete-on-read on purpose: this is a hand-off to the ONE caller that
     * resumed `childRunId` and is about to answer its OWN caller, not a
     * durable record — the durable half is the parent's own consumed-
     * suspension journal and terminal history row, both already readable via
     * {@link inspectConsumedSuspension} / {@link getRun} against the
     * PARENT's run id, which this method is what hands a caller in the first
     * place (nothing else names it).
     *
     * ⚠️ Never populated for `childRunId`'s OWN failure — only for a PARENT
     * this child's completion bubbled into. A child that itself stranded is
     * reported on `childRunId`'s own {@link AutomationResult}, unchanged.
     */
    takeSubflowParentStrand(childRunId: string): SubflowParentStrand | undefined {
        return this.suspension.takeSubflowParentStrand(childRunId);
    }

    /**
     * Cancel a suspended run (ADR-0044): consume its continuation and record a
     * terminal `cancelled` log so it stops surfacing as resumable. The
     * engine-level primitive behind "the submitter abandoned the revision
     * window" — recalling there leaves the run paused at a wait node with no
     * reject edge to resume down, so the run must end, not continue. Returns
     * `false` when no suspended run exists under the id (already terminal /
     * unknown), which callers treat as idempotent success.
     *
     * ⚠️ An UNREADABLE durable store also lands on that `false` — the two are
     * indistinguishable to the caller, so the run may still be parked and
     * resumable. That path is reported at `error` (#4632/#6299) precisely
     * because nothing above it can tell the difference; see the catch below.
     *
     * [#14332] WHERE THE RUN IS READ FROM: `SuspensionModule#loadSuspendedRunStrict` —
     * the same store-authoritative read `resumeInternal` takes, and the STRICT
     * loader by deliberate choice rather than the degrading
     * `SuspensionModule#loadSuspendedRun`. NOT FOUND (the store answered and holds no row
     * for this id) reads as "already terminal / unknown" and returns `false`,
     * exactly as before; a store that cannot be READ throws out of the loader
     * into the catch below, which keeps this site's own #4632 DURABILITY record
     * at `error`. The degrading loader would have answered `null` under its own
     * best-effort `warn` and silently downgraded that verdict — the posture is
     * preserved here by picking the loader that preserves it.
     *
     * ⚠️ The consequence of a store-authoritative read, stated rather than left
     * to be discovered: while a store is configured this process's map is no
     * longer an answer, so a store outage reaches the `error` record above even
     * for a run THIS replica is holding — where the old cache-first read
     * cancelled from the local snapshot instead. That snapshot is the defect:
     * the row delete is by id and is therefore right either way, but
     * `SuspensionModule#forgetSuspendedRun` notifies the executor of the node recorded on
     * the SNAPSHOT, so a stale replica tore down the pause of a node the run had
     * already left and left the live one's armed.
     */
    cancelRun(runId: string, reason?: string): Promise<boolean> {
        return this.run.cancelRun(runId, reason);
    }

    /**
     * **The operator exit from a run a resume left terminally unresumable**
     * (#13909, deliverable 2). Puts back the suspension that resume consumed,
     * so the run is resumable again.
     *
     * ## The state this is an exit from
     *
     * `resumeInternal` consumes the suspension **before** running downstream
     * nodes, so a node that merely throws throws with the pause already gone
     * and the catch arm records the run `failed`. That state is terminal:
     * {@link resume} answers `RUN_NOT_FOUND` (there is no suspension left),
     * {@link cancelRun} is a no-op on it, and nothing else moves it either. A
     * deployment could enter that state and never leave it. This verb is the
     * leaving.
     *
     * ⚠️ It is a REPAIR, not a prevention — and that is the ruled shape.
     * #13937 (maintainer 2026-09-01, shape 4) keeps the consumption order for
     * exactly-once across a crash and makes THIS verb the way out: the state
     * it exits from is `AutomationResult.status: 'stranded'`, stamped by the
     * resume that consumed the pause and then failed downstream. This method
     * changes no resume semantics for any pausing node type — the ordering,
     * `SuspensionModule#forgetSuspendedRun` and `traverseNext` are all exactly as they
     * were.
     *
     * ## Deliberate — never automatic
     *
     * Nothing calls this on its own. There is no retry, no sweeper, no
     * self-healing arm anywhere in the engine: an operator (or an admin door
     * standing in for one) asks for this run, by id, on purpose. A machine that
     * re-armed strandings by itself would re-run the node that threw, forever,
     * with nobody deciding it should.
     *
     * ## Verbatim — the pause goes back as it was, and nothing else
     *
     * The restored suspension is the one that was consumed, exactly: the
     * pause's own variables, its step log as of the pause, its node, its
     * correlation, its screen. Two consequences an operator must know, and both
     * are in the trace this writes:
     *
     *  - ⚠️ **The resume signal is NOT replayed.** The approval decision or
     *    screen submission that accompanied the failed resume is not folded
     *    back in; the continuation must be re-issued. Replaying it would mean
     *    re-deciding on the operator's behalf, and the branch a signal routes
     *    down (`signal.branchLabel`) is not part of a suspension at all — a
     *    resume with the signal dropped would silently take a different edge.
     *  - ⚠️ **The failed attempt is NOT undone.** Whatever the downstream nodes
     *    did before one of them threw stands; this re-arms a pause, it does not
     *    roll a transaction back. That is why re-deciding is the right default
     *    and why this is an operator's call rather than the engine's.
     *
     * Restoring the pause exactly as it stood is also the shape that composes
     * with a later resume-ordering change (#13937 point 3 reopens shape 2 only
     * with a durable claim/lease): it is precisely the state such a change
     * would leave behind, so nothing here would need to move.
     *
     * ## Idempotence — carried by the paused row, not by a flag
     *
     * A suspension is keyed by run id, so a restore cannot produce two
     * resumable pauses however many operators ask: the second call finds one
     * live and answers `RUN_SUSPENDED`. That holds across processes and across
     * a restart, because the paused row is durable. `SuspensionModule#restoring` adds the
     * in-process half — two callers racing in one process get one
     * `restored: true` and one `RESTORE_IN_PROGRESS`, rather than two calls
     * both claiming the restore.
     *
     * [#13937] The third half, across replicas and across TIME: this
     * process's journal and the durable terminal row are read as two
     * witnesses of one strand (see the read itself, below). A hot copy left
     * behind on the replica that stranded the run cannot re-arm it after
     * another replica restored and finished it, or restranded it at a later
     * pause; a snapshot the store could not persist is still restorable from
     * the copy the stranding process holds; and a row the store was never
     * handed says nothing about that copy.
     *
     * And it cannot produce two traversals, by construction: **this verb does
     * not resume.** It re-arms the pause and stops. The continuation is an
     * ordinary {@link resume} afterwards, through the same authority gate, the
     * same screen validation and the same `resuming` guard as any other.
     *
     * ## The trace
     *
     * A restore is recorded at `warn` with the run, flow, node, when the
     * suspension was consumed, who asked and why. #4632's vocabulary grades
     * this FUNCTIONAL — nothing claimed-persisted failed to land — but the
     * level is `warn` rather than `info` on purpose: this moves a run the
     * platform had already recorded as terminally failed, and an exit that
     * leaves no mark is the same silence that let this whole class go
     * unnoticed. Operator-supplied text (`requestedBy` / `reason`) and the
     * original thrown message ride the STRUCTURED slot, never the message —
     * none of the three is controlled by us and a newline in any of them would
     * split one record into several physical lines of which only the first is
     * greppable (the #6299 family).
     *
     * @param options.requestedBy - Who asked. Logged; `not recorded` when
     *   absent, which is itself something an operator can find.
     * @param options.reason - Why. Logged the same way.
     * @returns Never throws: every outcome — including an unreadable store — is
     *   a {@link SuspensionRestoreResult} naming what was observed.
     */
    restoreConsumedSuspension(
        runId: string,
        options?: { requestedBy?: string; reason?: string },
    ): Promise<SuspensionRestoreResult> {
        return this.suspension.restoreConsumedSuspension(runId, options);
    }

    /**
     * [#15358] **Read-only**: would {@link restoreConsumedSuspension} have a
     * consumed suspension to put back for `runId`? Answers from the SAME two
     * witnesses that verb reads — this process's hot journal and the durable
     * terminal row, reconciled by `SuspensionModule#resolveConsumedSuspensionWitnesses`
     * — and re-arms nothing and writes nothing. The one incidental mutation is
     * the strict suspension read's own: `SuspensionModule#loadSuspendedRunStrict` may
     * evict a phantom `suspendedRuns` entry the store has already answered
     * "no row" for (#15832; `evictConsumedSuspension` touches `suspendedRuns`
     * only, never the consumed-suspension journal) — identical to
     * {@link hasSuspendedRun} today. A stale hot copy the row supersedes is
     * REPORTED by the shared read and left in place; only the restore verb
     * drops it.
     *
     * ## Why a dedicated member, and not a field on the run
     *
     * The discriminator lives on the durable {@link RunRecord}
     * (`consumedSuspension` / `consumedSuspensionDropped`) and in this
     * process's journal; {@link getRun} answers an {@link ExecutionLogEntry},
     * which carries neither ON PURPOSE — `recordLog` keeps the snapshot off
     * that interface because `GET /automation/:name/runs/:runId` serves it
     * verbatim. So a consumer reading `getRun` sees `status: 'failed'` and
     * cannot tell the #13909 strand (repairable by the restore verb) from a
     * cascade-failed ancestor (`failAncestors` → `failSuspendedRun`, which
     * consumes the ancestor's pause and journals nothing — repairable by
     * nothing; #15222's shape). Ruled on #15358 (B′, 2026-09-07): the answer is
     * published as a dedicated read-only engine member, never on the wire.
     * plugin-approvals' stranded-request inspection is the first consumer.
     *
     * ⛔ Not a single `loadTerminal` read. A snapshot-less row is "the run
     * moved on" only when this process holds no hot copy whose write never
     * landed, and a drop notice is repairable from the hot copy on the very
     * replica that stranded the run — both measured wrong under a
     * single-witness reading (#13937's contract review). Sharing the read
     * with the restore verb is what keeps that from regressing in one of the
     * two alone.
     *
     * ## What it does NOT judge
     *
     * Whether re-arming would be SAFE at this instant — the `restoring` /
     * `resuming` guards — is the restore verb's own pre-flight. A verdict
     * here is about what survives, not about the moment.
     *
     * @throws when a store read fails — the suspended-run store or the run
     *   history. An unreadable store is UNKNOWN, and a read-only verdict that
     *   turned an outage into `NO_CONSUMED_SUSPENSION` would send an operator
     *   (or a sweep) to give up on a run that is repairable. Same posture as
     *   {@link hasSuspendedRun}; the restore verb answers `STORE_UNAVAILABLE`
     *   for the same observation.
     */
    inspectConsumedSuspension(runId: string): Promise<ConsumedSuspensionInspection> {
        return this.suspension.inspectConsumedSuspension(runId);
    }

    /**
     * List the runs currently suspended awaiting {@link resume} (ADR-0019).
     * Backs operability surfaces such as a "pending approvals" view.
     *
     * Synchronous — reads the in-memory cache only, so after a process restart
     * runs that suspended in a prior lifetime are not listed here even though
     * they remain durably stored and resumable by id. Use
     * {@link listSuspendedRunsDurable} to include those.
     */
    listSuspendedRuns(): Array<{ runId: string; flowName: string; nodeId: string; correlation?: string }> {
        return this.suspension.listSuspendedRuns();
    }

    /**
     * Like {@link listSuspendedRuns} but includes runs held only in the durable
     * {@link SuspendedRunStore} (e.g. suspended before a restart). Falls back to
     * the in-memory list when no store is configured.
     *
     * [#14332] The DURABLE row wins an id collision — the store is the shared
     * answer to "where is this run parked" and this process's map is only its
     * own memory of it. A run present in the map but absent from the durable
     * listing is still included, because a capped or failed enumeration is not
     * the per-id "no row" the strict loader rests on; see the merge below.
     */
    async listSuspendedRunsDurable(): Promise<Array<{ runId: string; flowName: string; nodeId: string; correlation?: string }>> {
        return this.suspension.listSuspendedRunsDurable();
    }

    /**
     * The screen a paused run is currently waiting on (screen-flow runtime), or
     * `null` if the run isn't suspended / didn't pause at a screen node. Lets a
     * UI flow-runner re-fetch the form after a refresh.
     *
     * Durable (#4515): the hot cache is the fast path, and a miss falls through
     * to the {@link SuspendedRunStore} via the same `SuspensionModule#loadSuspendedRun`
     * that {@link resume} rehydrates from — one loader, two callers. Without
     * that fallback a screen run that survived a restart could be *resumed* but
     * not *rendered*, which is precisely when a refresh-safe re-fetch matters.
     *
     * Best-effort by design: a store outage reads as "no such run" (`null`),
     * matching the 404 this backs. A caller that must distinguish "gone" from
     * "unknown" before writing anything wants {@link hasSuspendedRun}, which
     * throws instead.
     */
    getSuspendedScreen(runId: string): Promise<ScreenSpec | null> {
        return this.suspension.getSuspendedScreen(runId);
    }

    // ── DAG Traversal Core ──────────────────────────────────

    /**
     * Unknown-node-type audit over every ENABLED registered flow, against the
     * live registry (ADR-0018 §M1). Empty when every node type is covered.
     *
     * Disabled flows (`status: 'obsolete'`/`'invalid'`, or toggled off) are
     * skipped for the same reason the whole check moved: the finding asserts a
     * *run-time* failure, and a flow that cannot run cannot fail. Mirrors
     * {@link getTriggerBindingAudit}, which skips them too.
     *
     * Read this only where the vocabulary is complete — see
     * {@link sealNodeTypeVocabulary} for why "complete" is a moment in the boot
     * sequence and not a property of the engine.
     */
    getUnknownNodeTypeAudit(): UnknownNodeTypeAuditEntry[] {
        return this.extensions.getUnknownNodeTypeAudit();
    }

    /**
     * Declare the node-type vocabulary CLOSED and run the authoritative
     * unknown-type audit, warning once per offending flow (#4771).
     *
     * Why this is a separate act, rather than a check inside `registerFlow`:
     * ADR-0018 makes the node vocabulary **open and runtime-extensible** — a
     * plugin contributes types via `registerNodeExecutor()` during its own
     * `init()`/`start()`. Flows, meanwhile, are registered from the boot pull
     * long before the last plugin has started. Validating at registration
     * therefore judged a world that had not finished forming: every ADR-0019
     * `approval` flow in the showcase was warned about as "will fail at
     * execution time" ~0.8s before `ApprovalsServicePlugin` registered the
     * `approval` executor. Eight false alarms per cold boot, phrased as an
     * assertion — and a deployment that genuinely lacks the plugin produced
     * the identical eight, so the signal could not tell the two apart.
     *
     * The host calls this once the vocabulary can no longer grow implicitly
     * (`AutomationServicePlugin` does it at `kernel:bootstrapped`, strictly
     * after every plugin's `start()` and every `kernel:ready` handler). From
     * then on `registerFlow` validates inline again — a flow published into a
     * running server (Studio publish, dev reload) IS being registered against
     * a complete vocabulary, and its unknown types deserve an immediate warn.
     *
     * Idempotent: only the first call warns (a second one would re-report
     * findings whose flows have not changed), and every call returns the
     * current audit so a host can surface it its own way — the CLI startup
     * summary reads engine state rather than scraping log lines.
     */
    sealNodeTypeVocabulary(): UnknownNodeTypeAuditEntry[] {
        return this.extensions.sealNodeTypeVocabulary();
    }

    /**
     * The CLOSED node-type vocabulary — every type this engine can run — or
     * `undefined` while {@link sealNodeTypeVocabulary} has not been called.
     *
     * Read by the metadata publish gate, which refuses a flow naming a type no
     * executor serves (`flow-node-type-no-executor`, `@objectstack/lint`).
     * `undefined` before the seal is the whole point: until the host declares
     * the vocabulary closed, "not registered" is still "not registered YET"
     * (AGENTS.md "Startup registry reads"), so the gate judges nothing rather
     * than record a refusal the boot can contradict. Read-only; it never seals.
     */
    getSealedNodeTypeVocabulary(): string[] | undefined {
        return this.extensions.getSealedNodeTypeVocabulary();
    }

    /**
     * [#23317] What {@link registerFlow} judges a canonical flow by after the
     * parse — every registration check, in the order it runs them. The ONE
     * list: `registerFlow` throws the first refusal, and
     * {@link registrationCheckRefusals} collects them all for the stored pass,
     * so a check added here is refused at registration and previewed by
     * `os migrate meta --stored` alike.
     *
     * `advisory` turns on the schema-aware expression pass, which logs and
     * never refuses: registration runs it, the stored pass does not, so the
     * doors that canonicalize without registering log nothing new.
     */
    private registrationChecks(
        options: { advisory: boolean },
    ): ReadonlyArray<(flowName: string, flow: FlowParsed) => RegistrationCheckRefusal | undefined> {
        return RegistrationFacet.registrationChecks.call(registrationHost.of(this), options);
    }

    /**
     * [#23317] Every refusal {@link registerFlow} would raise for a flow that
     * has passed the parse, without registering it — what the stored pass
     * lists through {@link canonicalizeStoredFlow}.
     *
     * Never throws. A check that throws instead of refusing still names a flow
     * `registerFlow` does not register (it throws the same error there), so it
     * is listed as one refusal at the flow itself: the doors that canonicalize
     * without registering must not start throwing for a check they never ran.
     */
    private registrationCheckRefusals(flowName: string, flow: FlowParsed): RegistrationCheckRefusal[] {
        // The body lives in ./flow-registration-checks.ts (#25222).
        const host: ThisParameterType<typeof registrationCheckRefusals> = {
            registrationChecks: (...a) => this.registrationChecks(...a),
        };
        return registrationCheckRefusals.call(host, flowName, flow);
    }

    /**
     * [#15429] The registration-time reader of a `decision` node's `mode`.
     *
     * `decision` publishes no descriptor `configSchema` (its Target column is
     * derived from the out-edges), so {@link ExtensionsModule.validateNodeConfigKeys}'
     * schemaless exemption skips it and, until this pass, nothing at run time
     * parsed its config at all — `mode` was export-only, enforced by `tsc`, the
     * published JSON Schema and the objectui reconciliation, and a stored
     * `mode: 'bogus'` registered clean and ran as whatever the traversal made
     * of it. Now every decision's config goes through the spec's
     * `DecisionConfigSchema` here and the flow is refused on any issue rooted
     * at `mode`: a value outside `'exclusive' | 'inclusive'`, or a legal `mode`
     * beside a non-empty `conditions` list (a list is first-match on its own,
     * so a `mode` beside it would be accepted and never read — ruling A on
     * #20168). The refusal is the schema's own sentence, shared with
     * `os validate`'s `flow-decision-mode-invalid`, so build time and
     * registration cannot disagree about the key.
     *
     * Judged on `mode` alone, deliberately. The same parse also refuses an
     * undeclared key on a decision (the shape is `strictObject`), but that
     * strictness binds at authoring by a standing decision (the module header
     * of `schemaless-node-config.zod.ts`): a flow carrying an inert extra key
     * registered and ran before this pass, and refusing it at boot would be a
     * second behaviour change riding a ruling that ordered one. `os validate`
     * keeps reporting that shape through its own advisory rule.
     *
     * Hard-fail, like {@link ExtensionsModule.validateNodeConfigKeys}: a flow whose gateway
     * declares a mode the engine does not have is wrong metadata, and the
     * caller's per-flow try/catch skips it loudly at boot rather than arming a
     * gateway that would run as something the author did not write. [#23317]
     * The refusal is returned, not thrown: `registerFlow` throws it.
     */
    private validateDecisionModes(flowName: string, flow: FlowParsed): RegistrationCheckRefusal | undefined {
        // The body lives in ./flow-registration-checks.ts (#25222).
        return validateDecisionModes(flowName, flow);
    }

    /**
     * ADR-0041 — the registration-time half of `trigger-api`'s acceptance
     * criteria: "a per-flow secret; HMAC signature verification". A flow whose
     * binding resolves to the `api` trigger (the kind {@link
     * deriveTriggerBinding} answers — `type: 'api'` or a start-node
     * `triggerType: 'api'`) and whose start node carries no non-blank
     * `config.secret` is refused, whatever its `status`: such a flow can never
     * be armed, and an author who wrote it should hear so at publish time,
     * not from a boot audit.
     *
     * It reads the BINDING's `config` — the same object `trigger-api`'s
     * `start()` reads the secret from — so the two refusals judge one input
     * and cannot disagree about which flows need a secret. The rule is kept in
     * both places deliberately: `@objectstack/trigger-api` does not depend on
     * this package (nor this package on it), and the trigger's own refusal is
     * what protects a host that binds without this engine.
     *
     * Hard-fail, like {@link ExtensionsModule.validateNodeConfigKeys}: every `registerFlow` call
     * site already try/catches per flow, so a refused flow is skipped loudly
     * at boot, and the `/automation` write doors answer the throw as `400
     * VALIDATION_FAILED`. [#23317] The refusal is returned, not thrown:
     * `registerFlow` throws it.
     */
    private validateApiTriggerSecret(flowName: string, flow: FlowParsed): RegistrationCheckRefusal | undefined {
        // The body lives in ./flow-registration-checks.ts (#25222).
        const host: ThisParameterType<typeof validateApiTriggerSecret> = {
            deriveTriggerBinding: (...a) => this.extensions.deriveTriggerBinding(...a),
        };
        return validateApiTriggerSecret.call(host, flowName, flow);
    }

    /**
     * Walk `value` against `schema` in lockstep, collecting keys the schema does
     * not declare into `violations`.
     *
     * Descends **only where the schema declares structure** — an object with fixed
     * `properties`, or an array whose `items` do. It deliberately stops at a
     * keyValue map (`additionalProperties: true` with no `properties`): those keys
     * are author *data* (`filter: { status: 'stale' }`), not config keys, and
     * flagging them would make the check useless noise.
     *
     * Descending matters rather than being thoroughness for its own sake: the
     * #3528 typo class lives *inside* the `screen` field repeater, not at the top
     * level. `visibleWhen` is a property of `fields[].items`, so a top-level-only
     * comparison would miss `visibleIf` — the exact mistake this check exists to
     * catch — while still reporting the rarer top-level ones. A test pins it.
     */
    private collectUndeclaredConfigKeys(
        node: FlowNodeParsed,
        schema: ConfigSchemaNode,
        value: unknown,
        path: string,
        violations: UndeclaredConfigKey[],
    ): void {
        // The body lives in ./flow-registration-checks.ts (#25222).
        const host: ThisParameterType<typeof collectUndeclaredConfigKeys> = {
            collectUndeclaredConfigKeys: (...a) => this.collectUndeclaredConfigKeys(...a),
        };
        collectUndeclaredConfigKeys.call(host, node, schema, value, path, violations);
    }

    /**
     * ADR-0032 §Decision 1a — parse-validate every predicate in the flow at
     * registration. Predicates are bare CEL; this catches the #1491 class
     * (`{record.x}` template braces in a condition → CEL parse error) and any
     * other malformed predicate LOUDLY, with the offending location + source +
     * a corrective hint, instead of letting it fail silently at run time.
     *
     * Two families of surface are checked:
     *
     *  1. The *structural* predicates every flow has — start/node
     *     `config.condition` and `edge.condition`. Always bare CEL.
     *  2. Every **descriptor-declared** bare-CEL slot named by
     *     `FLOW_NODE_EXPRESSION_PATHS` (#4027) — the ledger records the dialect
     *     each declared slot takes, and the `predicate` ones are checked here.
     *
     * (2) exists because assuming "node string fields are templates" is what let
     * #3528 ship: `screen.fields[].visibleWhen` is declared *bare CEL*, this pass
     * never traversed it, and an app authored it in the `{var}` template dialect
     * its sibling config keys use. Nothing complained at any layer. The ledger is
     * the declared list of such slots and is reconciled against the live
     * descriptors by a test, so a newly declared expression key cannot go
     * unvalidated again.
     *
     * Recording the dialect is what makes (2) safe rather than a regression:
     * `{…}` is the #1491 brace-trap in a bare-CEL slot, and a `value` slot's
     * expression is an envelope rather than a string. Until #19939 a third
     * role recorded the single-brace `{var}` slots (`loop` / `map`
     * `collection`), skipped because no validator implements that dialect; both
     * are value slots now, and the role is gone.
     *
     * #1928 — when an object-schema resolver is wired ({@link setObjectSchemaResolver}),
     * a second, schema-aware pass surfaces the checks `objectstack build` runs
     * (unknown-field refs, likely bare-field typos, text/boolean fields misused
     * in arithmetic) as ADVISORY warnings (logged, never thrown). Flow conditions
     * bind the record's fields flat, so the schema pass uses `flattened` scope.
     * The object they are typed against is the one the run binds: a
     * time-relative flow's swept object, read off `ExtensionsModule#deriveTriggerBinding`
     * (#30396).
     * The fatal set is unchanged by it but for one verdict: a flow VALUE
     * envelope is typed with the same object where the run's `record` is that
     * object's row — a record-triggered flow, or a time-relative sweep of the
     * typed object, that rebinds neither `record` nor `previous` — and the date-text
     * family it fails (#34451, {@link FlowEvaluation.valueEnvelopeRefusals}) is thrown — in
     * both modes, so the stored pass previews it. Any other flow's envelopes
     * are judged untyped, as before. `advisory: false` skips the advisory pass: the stored pass
     * previews refusals ({@link registrationCheckRefusals}), and an advisory
     * finding is none.
     *
     * [#23317] The refusal is returned, not thrown: `registerFlow` throws it.
     * Each failure is recorded with its site, so the stored pass lists it
     * where the author wrote it.
     */
    private validateFlowExpressions(
        flowName: string,
        flow: FlowParsed,
        options: { advisory: boolean },
    ): RegistrationCheckRefusal | undefined {
        return RegistrationFacet.validateFlowExpressions.call(registrationHost.of(this), flowName, flow, options);
    }

    /**
     * Detect cycles in the flow graph (DAG validation).
     * Uses DFS with coloring (white/gray/black) to detect back edges.
     * Throws an error with cycle details if a cycle is found.
     *
     * ADR-0044: edges explicitly typed `back` (declared back-edges — e.g. a
     * revise/rework loop re-entering an approval node) are excluded from the
     * analysis: the graph **minus `back` edges** must be a DAG. An unmarked
     * cycle is still rejected — authors opt in edge by edge. At run time a
     * `back` edge traverses like any default edge; the re-entry runaway guard
     * lives in {@link ExtensionsModule.executeNode}.
     */
    private detectCycles(flow: FlowParsed): void {
        // The body lives in ./flow-registration-checks.ts (#25222).
        detectCycles(flow);
    }

    /**
     * Validate node input schemas before execution.
     * Checks that node config matches declared inputSchema if present.
     *
     * [#9889] The ONE definition-level input-schema chokepoint, called by BOTH
     * attempt paths — `execute()` (attempt 1) and `executeWithoutRetry` (every
     * retry attempt) — the same chokepoint discipline `seedRunVariables`
     * carries for the variable environment (#9704). Its verdict is a pure
     * function of the flow definition (`_variables` is deliberately unused),
     * so a refusal on attempt 1 must hold on every attempt: when only
     * `execute()` called it, `errorHandling.strategy: 'retry'` ran the very
     * nodes attempt 1 refused to run. ⛔ A repair to the validation rules
     * belongs HERE, in the shared method — re-inlining either caller's copy
     * re-opens the execute/executeWithoutRetry drift this file has now paid
     * for six times (#9378, #9415, #9414, #9510, #9704, #9889).
     *
     * [#10025] Throws {@link InputSchemaViolationError}, not a bare `Error`:
     * because the verdict cannot change between attempts, the maintainer ruled
     * the refusal NON-RETRYABLE (2026-08-20, Option B taken whole), and
     * `execute()`'s catch needs a typed throw to classify it as the
     * never-dispatched `FLOW_INPUT_SCHEMA_INVALID` exit without sniffing
     * message prose. The chokepoint contract above is unchanged — both attempt
     * paths still call this method identically; what changed is what
     * `execute()` does with the throw.
     */
    private validateNodeInputSchemas(flow: FlowParsed, _variables: Map<string, unknown>): void {
        return RegistrationFacet.validateNodeInputSchemas.call(registrationHost.of(this), flow, _variables);
    }

    /**
     * #3863 — publish a failed node's message under `<nodeId>.error` alongside
     * the run-wide `$error`.
     *
     * `$error` names only the most recent failure, so a flow with more than one
     * `fault` edge converging on a shared handler cannot tell which node it is
     * handling. Keying by node id makes `{cleanup.error}` addressable from any
     * downstream template, which is what a handler needs to branch or report.
     * Merges into an existing entry so a node's earlier `output` survives.
     */
    private setNodeError(variables: Map<string, unknown>, nodeId: string, message: string): void {
        // The body lives in ./node-text-rendering.ts (#25222).
        setNodeError(variables, nodeId, message);
    }

    /**
     * [#22450] A refusing `end` node's message, rendered in the run's language.
     *
     * The run stores the refusal already rendered
     * (`sys_automation_run.refusal_message`, `AutomationResult.refusalMessage`),
     * so the translation has to be picked HERE, as a template, before its
     * `{{ }}` holes are filled — {@link renderFlowTextSlot}, at
     * `flowRefusalMessageKey` (`@objectstack/spec/system`). This is the
     * validation-message precedent (objectql's `authoredRuleMessage`) on the
     * automation side.
     */
    private renderRefusalMessage(
        flowName: string,
        nodeId: string,
        authored: string | undefined,
        variables: Map<string, unknown>,
        context: AutomationContext,
    ): string | undefined {
        // The body lives in ./node-text-rendering.ts (#25222).
        const host: ThisParameterType<typeof renderRefusalMessage> = {
            renderFlowTextSlot: (...a) => this.evaluation.renderFlowTextSlot(...a),
        };
        return renderRefusalMessage.call(host, flowName, nodeId, authored, variables, context);
    }

    /**
     * [#22450, #22507] Render one user-read flow TEXT slot in the run's
     * language: pick the translated TEMPLATE at `slot.key`, then fill its
     * `{{ }}` holes through `renderTextSlot`, the one text renderer — or render
     * the authored template when no translation is picked.
     *
     * The rule it implements is stated once, in the maintainer's ruling on
     * #22507: a user-read flow string the server renders per run is translated
     * where it is rendered, in the run's locale, before its holes are filled,
     * and a client overlay never touches a server-rendered slot. Its callers
     * are the refusing `end` node ({@link renderRefusalMessage}) and the
     * `screen` executor (its heading and body text, at `flowScreenCopyKey`).
     * One pick for all of them:
     *
     *  - the address is the caller's key in the `flows` translation face
     *    (`@objectstack/spec/system` spells each one);
     *  - the channel is the existing `i18n` service, reached through
     *    {@link setI18nServiceSource} — no second i18n path;
     *  - the locale is `AutomationContext.locale`, the door's already-resolved
     *    `ExecutionContext.locale`, negotiated against the locales the service
     *    holds by `resolveBundleLocale`, the one bundle-locale rule.
     *
     * The authored template renders whenever no translation is picked: no
     * locale on the run (a record-change or schedule trigger, code calling
     * `execute` directly), no service, no entry (`t()` echoes the key on a
     * miss; an empty skeleton slot reads as none), or a service that throws. A
     * resumed leg renders in the locale the run was STARTED in — the context is
     * persisted with the suspended run and a resume carries none of its own.
     *
     * A translation is a text slot like the template it translates: the
     * single-brace `{token}` is refused at every door that reads the bundle
     * (`TranslationDataSchema`, the one text-slot judge) for the keys that
     * judge covers. If one still fails to compile here, it is a translator's
     * defect, not the run's: the run must not fail on it, so the authored
     * template renders and the line below names the key and the reason. A
     * failure of the AUTHORED template still throws, exactly as before.
     */
    renderFlowTextSlot(
        slot: FlowTextSlotTranslation,
        variables: Map<string, unknown>,
        context: AutomationContext,
    ): string | undefined {
        return this.evaluation.renderFlowTextSlot(slot, variables, context);
    }

    /**
     * Execute a structured control-flow **region** (ADR-0031) — the nested
     * body of a `loop` container (or, later, a `parallel` branch / `try_catch`
     * region). The region is a self-contained single-entry/single-exit
     * sub-graph carried in the container's `config`; it runs in the **enclosing
     * variable scope** (the caller's `variables` map), so the iterator variable
     * and any body mutations are visible to the surrounding flow — a region is
     * NOT a separate `subflow` invocation.
     *
     * The region executes against a synthetic flow view of its own
     * nodes/edges, so the main DAG traversal (`traverseNext`) is never aware of
     * scope markers — keeping the shared traversal untouched.
     *
     * #1479: the executed body steps are **returned** (tagged with `grouping`)
     * so the calling container node can fold them into the parent run log via
     * `NodeExecutionResult.childSteps`. Tagging only ever fills fields left
     * undefined, so when regions nest each step keeps its **innermost**
     * container's IDENTITY — `parentNodeId` / `regionKind` / `retryAttempt`.
     *
     * #15230: the INDEX fields are the exception, and the reason this card
     * exists. `iteration` and `branch` are carried THROUGH nesting: an
     * enclosing region fills the index the inner region left undefined instead
     * of being discarded because the step already had a `parentNodeId`. Before
     * this, `loop { parallel }` recorded the branch index and nothing else, so
     * a per-row failure inside a branch was attributable to a branch and never
     * to the row.
     *
     * #7546: a region that FAILS still throws — the `try_catch` retry/throw
     * semantics are untouched — but its partial steps are no longer discarded.
     * They are tagged exactly like a successful region's and handed to the
     * caller through the `partialSteps` sink before the throw propagates, so a
     * container that recovers from the failure can still fold them into the run
     * log. Until this, a caught failure left NO trace at all: the container's
     * own step read `success`, nothing carried `regionKind: 'try'`, nothing
     * carried `status: 'failure'`, and an operator could not tell what failed,
     * how many attempts ran, or which node threw — the only evidence a failure
     * had happened was the catch region's side effects. The steps always
     * existed (a failing node pushes its own `failure` step into the region's
     * array before it throws); they were simply dropped on the floor when the
     * region unwound.
     *
     * A sink rather than a return value because the failure path's contract is
     * still "throw": handing the steps back through the exception would either
     * change what callers catch or require a bespoke error type, and both are
     * larger seams than an out-parameter the two callers that want it opt into.
     * Callers that do not pass a sink (`loop`, `parallel`) are unaffected.
     *
     * [#18881] Durable pause (`suspend`) inside a region is not supported —
     * #3267 ruled that limit 禁, and this boundary is where the run meets it.
     * The conversion is a NAMED refusal
     * ({@link FlowRegionSuspensionRefusalError}) carrying the region node, the
     * suspending node and the sub-flow, ⛔ not the plain `Error` it used to
     * raise: an enclosing `try_catch` read that one as an ordinary region
     * failure, ran its catch handler, and the run reported success over a sweep
     * that had processed nothing. The container executors test for the named
     * type and re-throw, so no region can contain it.
     *
     * [#28897] When the suspending node is a `subflow` / `map`, the child run
     * it parked (and any run that child is parked on) is cancelled before the
     * refusal is thrown, so no run is left parked under a caller that failed.
     * The arming gate declines such a caller first
     * ({@link EnablementModule.declineOntoRegionSuspendingCall}); this is the second door.
     */
    runRegion(
        region: FlowRegionParsed,
        variables: Map<string, unknown>,
        context: AutomationContext,
        grouping?: { parentNodeId: string; iteration?: number; branch?: number; regionKind?: string; retryAttempt?: number },
        partialSteps?: StepLogEntry[],
    ): Promise<StepLogEntry[]> {
        return this.run.runRegion(region, variables, context, grouping, partialSteps);
    }

    /**
     * Evaluate a `value`-role CEL envelope to the value a variable takes
     * (#15137 — the executor half of the 2026-09-02 ruling on #14149).
     *
     * Before this, the built-in `assignment` executor handed an envelope to
     * `interpolate()`, which recursed into it as a plain object and wrote it
     * into the variable VERBATIM — `notify` then rendered `{"dialect":"cel",
     * "source":"…"}` as JSON into a message body. The whole declared CEL stdlib
     * (`joinNonEmpty`, …) was unreachable from metadata because CEL was only
     * ever asked for a boolean.
     *
     * A `null` / `undefined` envelope is refused here too, attributed like every
     * other malformed shape, and by the same shared call (#16439) — it used to
     * be the one argument that reached `envelope.source` unjudged and threw a
     * bare `TypeError` carrying neither `where` nor the rule.
     *
     * Refusals are thrown, never swallowed to a value: ADR-0032 §1c's rule for
     * predicates holds at least as hard here, since a value that failed to
     * compute has no truthy/falsy default to hide behind — a silent `undefined`
     * in a variable surfaces three nodes later as an empty notification. The
     * message carries the source, per §1d.
     *
     * Only slots the ledger declares reach this: `assignment`'s canonical
     * `assignments` map; since #19938 (#11182 ruling D) the `create_record` /
     * `update_record` `fields` map (top-level field values only); and since
     * #19939 the maps a node hands to a callee (`subflow` and `map` `input`,
     * `script` `inputs`), a `screen`'s `defaults`, field `defaultValue` and
     * `recordId`, the list a `loop` (with a `body`) and a `map` iterate,
     * their `collection`, and a `notify` node's `recipients` (the value, or
     * each entry of a list), `templateData` map and `sourceId` — every one but
     * `assignments`
     * through `builtin/value-slot-map.ts`, the one per-slot resolver
     * (`resolveValueSlotMap`, `resolveValueSlot`, `resolveCollectionSlot`).
     * So does a `connector_action`'s `connectorConfig.input` map (#27327),
     * evaluated through the same resolver — the one entry the ledger roots in
     * a sibling block rather than `config` (#27968), so registration judges an
     * envelope there like every other.
     * The two legacy
     * `assignment` shapes the executor still normalizes (the
     * `assignments: [{ variable, value }]` array and the bare
     * `{ <variable>: <value> }` config) are deliberately NOT declared, so an
     * envelope-shaped object there stays the literal object it always was.
     *
     * `context` is the run's: it decides what `current_user` is in the scope
     * ({@link FlowEvaluation.celScope}) — the run's user, or `null` when the run has none or
     * no context is passed. Every executor passes the one it was handed.
     */
    evaluateValueEnvelope(
        envelope: { dialect?: string; source?: string; ast?: unknown },
        variables: Map<string, unknown>,
        where: string,
        context?: AutomationContext,
    ): unknown {
        return this.evaluation.evaluateValueEnvelope(envelope, variables, where, context);
    }

    /**
     * Evaluate a flow condition to a boolean.
     *
     * ## A condition is CEL
     *
     * Every condition is **CEL**, wherever it is authored: bare text, an
     * envelope with `dialect: 'cel'`, or an envelope naming no dialect.
     *
     * The dialect used to be decided by the envelope, and that was #4336's bug:
     * only an `{ dialect, source }` envelope reached the CEL engine, so a
     * condition authored as a plain string — the shape `ExpressionInput`
     * accepts by design, and the shape every node `config` still holds, since
     * `FlowNodeSchema.config` is an open `z.record` no transform can reach —
     * fell through to the single-brace `{var}` template path and was compared
     * **as text**:
     *
     *     'existingTask == null'  →  'existingTask' === 'null'   →  always FALSE
     *     'record.rating >= 4'    →  'record.rating' >= '4'      →  always TRUE
     *
     * #4336 then read the source instead, and kept the template path for a
     * string carrying a `{var}` hole. That path is deleted with the
     * single-brace resolver (#19939, ADR-0032 Sequencing 6): no registered flow
     * reached it — `registerFlow` refuses a braced predicate and a `template` or
     * `flow` envelope at every condition slot (ADR-0032 §1a) — so it answered
     * only a direct call. A braced string is now the #1491 brace-trap, refused
     * as the CEL fault below with the source attached; a `template` or `flow`
     * envelope is refused before any evaluation, never re-read as CEL under a
     * dialect its author did not write. Per ADR-0032 §1c a predicate that
     * cannot be evaluated is a **fault**, never a quiet branch decision.
     *
     * ## The shape gate, shared with registration (#16038)
     *
     * The FIRST statement, above everything else, is `structuralConditionRefusal`
     * — the same call `registerFlow` makes on the same slots, not a second
     * hand-written envelope that would drift from it. #15662 closed the reject
     * set at the producer; this closes it at the evaluator, so the two are one
     * set by construction rather than by agreement. It matters because
     * `evaluateCondition` is a public method on an exported class: a plugin
     * reaches it directly regardless of what `registerFlow` admits, and a flow
     * stored before that gate landed replays through here.
     *
     * It sits ABOVE the dialect check, not at the `exprStr` derivation, because
     * the unguarded read has three arms and the derivation is only two of them:
     * a non-string `source` threw a bare `TypeError: exprStr.trim is not a
     * function` naming nothing; a value that is neither text nor envelope read
     * as an EMPTY condition and answered `false` — on the same key a start
     * node's trigger gate is read from; and a malformed envelope carrying a
     * non-predicate dialect (`{ dialect: 'cron', source: 1 }`) answered `false`
     * one statement earlier still, never reaching the derivation at all.
     *
     * What it does NOT refuse is what the constructor admits, and those are
     * controls, not oversights: every string (a malformed one still earns the
     * #1491 brace trap or the §1c CEL fault below), absent/`null`, and an
     * envelope carrying a string `source`. The `ast`-only envelope used to be
     * admitted too, and fell through to a silent `false` here — that population
     * was #15430/#15807's, not #16038's, and #15807 closed it: the edge schema
     * refuses it at authoring, and `structuralConditionRefusal` refuses it on
     * both structural slots, so it is refused here as well, through the same
     * shared constructor rather than a second rule.
     *
     * `context` is the run's: it decides what `current_user` is in a CEL
     * predicate's scope ({@link FlowEvaluation.celScope}) — the run's user, or `null` when
     * the run has none or no context is passed. Every engine site and the
     * `decision` executor pass the run's.
     */
    evaluateCondition(
        expression: string | { dialect?: string; source?: string; ast?: unknown },
        variables: Map<string, unknown>,
        context?: AutomationContext,
    ): boolean {
        return this.evaluation.evaluateCondition(expression, variables, context);
    }

    static {
        flowSlotsHost.install((engine) => ({
            activateFlowTrigger: (...a) => engine.extensions.activateFlowTrigger(...a),
            armedFlowPackage: (...a) => engine.armedFlowPackage(...a),
            bindPackagelessActivation: (...a) => engine.enablement.bindPackagelessActivation(...a),
            codeRegisteredInstance: (...a) => engine.codeRegisteredInstance(...a),
            get connectorNameResolver() { return engine.connectorNameResolver; },
            get connectors() { return engine.extensions.readConnectors(); },
            deactivateFlowTrigger: (...a) => engine.extensions.deactivateFlowTrigger(...a),
            disabledHolderHookRefused: (...a) => engine.disabledHolderHookRefused(...a),
            durableFlowHolder: (...a) => engine.durableFlowHolder(...a),
            executeKey: (...a) => engine.run.executeKey(...a),
            flowArmHolder: (...a) => engine.flowArmHolder(...a),
            get flowArms() { return engine.flowArms; },
            flowCallerPackage: (...a) => engine.flowCallerPackage(...a),
            flowHolder: (...a) => engine.flowHolder(...a),
            get flowHoldersSealed() { return engine.flowHoldersSealed; },
            flowKeyNow: (...a) => engine.flowKeyNow(...a),
            flowKeyOfRun: (...a) => engine.flowKeyOfRun(...a),
            flowNameRefusal: (...a) => engine.flowNameRefusal(...a),
            get flowNameResolver() { return engine.flowNameResolver; },
            get flowShadowing() { return engine.flowShadowing; },
            flowSlotPackage: (...a) => engine.flowSlotPackage(...a),
            get flowSlots() { return engine.flowSlots; },
            get flowStatusDisabled() { return engine.flowStatusDisabled; },
            get flowVersionHistory() { return engine.flowVersionHistory; },
            get flows() { return engine.flows; },
            isDisabledHolderSlot: (...a) => engine.isDisabledHolderSlot(...a),
            isDisabledSoleHolder: (...a) => engine.isDisabledSoleHolder(...a),
            isFlowEnabled: (...a) => engine.enablement.isFlowEnabled(...a),
            isPackagedFlow: (...a) => engine.isPackagedFlow(...a),
            isShippedFlowName: (...a) => engine.isShippedFlowName(...a),
            loaderOwnerOf: (...a) => engine.loaderOwnerOf(...a),
            get logger() { return engine.logger; },
            moveFlowRecords: (...a) => engine.moveFlowRecords(...a),
            get movedFlowKeys() { return engine.movedFlowKeys; },
            get packagedFlowDefaultSource() { return engine.packagedFlowDefaultSource; },
            set packagedFlowDefaultSource(v) { engine.packagedFlowDefaultSource = v; },
            get packagedFlowDefaults() { return engine.packagedFlowDefaults; },
            set packagedFlowDefaults(v) { engine.packagedFlowDefaults = v; },
            packagedFlowOwner: (...a) => engine.packagedFlowOwner(...a),
            packagedFlowSlotOwner: (...a) => engine.packagedFlowSlotOwner(...a),
            get packagedFlowSource() { return engine.packagedFlowSource; },
            set packagedFlowSource(v) { engine.packagedFlowSource = v; },
            refusePackagelessBind: (...a) => engine.enablement.refusePackagelessBind(...a),
            rejudgeSubflowCallers: (...a) => engine.enablement.rejudgeSubflowCallers(...a),
            rekeyEnablement: (...a) => engine.enablement.rekeyFlow(...a),
            rekeyFlow: (...a) => engine.run.rekeyFlow(...a),
            rekeySuspensions: (...a) => engine.suspension.rekeyFlow(...a),
            resolveConnectorInstanceFor: (...a) => engine.resolveConnectorInstanceFor(...a),
            resolveFlowKey: (...a) => engine.resolveFlowKey(...a),
            settleFlowName: (...a) => engine.settleFlowName(...a),
            sharedFlowNameRefusal: (...a) => engine.sharedFlowNameRefusal(...a),
            get sharedSlotTriggerWarned() { return engine.sharedSlotTriggerWarned; },
        }));
        registrationHost.install((engine) => ({
            activateFlowTrigger: (...a) => engine.extensions.activateFlowTrigger(...a),
            bareFlowKey: (...a) => engine.bareFlowKey(...a),
            canonicalizeFlow: (...a) => engine.canonicalizeFlow(...a),
            deactivateFlowTrigger: (...a) => engine.extensions.deactivateFlowTrigger(...a),
            deriveTriggerBinding: (...a) => engine.extensions.deriveTriggerBinding(...a),
            evaluateCondition: (...a) => engine.evaluateCondition(...a),
            evaluateValueEnvelope: (...a) => engine.evaluation.evaluateValueEnvelope(...a),
            forgetFlow: (...a) => engine.enablement.forgetFlow(...a),
            executeWithTimeout: (...a) => engine.run.executeWithTimeout(...a),
            get flowArms() { return engine.flowArms; },
            get flowAtRestFindings() { return engine.flowAtRestFindings; },
            get flowChecksums() { return engine.flowChecksums; },
            flowKeyOfRun: (...a) => engine.flowKeyOfRun(...a),
            get flowRefusals() { return engine.flowRefusals; },
            get flowShadowing() { return engine.flowShadowing; },
            flowSlotName: (...a) => engine.flowSlotName(...a),
            get flowSlots() { return engine.flowSlots; },
            get flowStatusDisabled() { return engine.flowStatusDisabled; },
            get flowVersionHistory() { return engine.flowVersionHistory; },
            get flows() { return engine.flows; },
            getActionDescriptor: (...a) => engine.getActionDescriptor(...a),
            getValueType: (...a) => engine.evaluation.getValueType(...a),
            isFlowEnabled: (...a) => engine.enablement.isFlowEnabled(...a),
            isPackagedFlow: (...a) => engine.isPackagedFlow(...a),
            judgeFlowRegistration: (...a) => engine.judgeFlowRegistration(...a),
            knownNodeTypes: (...a) => engine.extensions.knownNodeTypes(...a),
            get logger() { return engine.logger; },
            loneSharedFlowKey: (...a) => engine.loneSharedFlowKey(...a),
            moveFlowRecords: (...a) => engine.moveFlowRecords(...a),
            get nodeExecutors() { return engine.extensions.readNodeExecutors(); },
            get nodeTypeVocabularySealed() { return engine.extensions.isNodeTypeVocabularySealed(); },
            get objectSchemaResolver() { return engine.collaborators.objectSchemaResolver; },
            packagedSubflowCallers: (...a) => engine.enablement.packagedSubflowCallers(...a),
            placeFlowSlot: (...a) => engine.placeFlowSlot(...a),
            refuseUnderReachingCallers: (...a) => engine.enablement.refuseUnderReachingCallers(...a),
            refuseUnpackagedDefaultActive: (...a) => engine.refuseUnpackagedDefaultActive(...a),
            registrationChecks: (...a) => engine.registrationChecks(...a),
            rejudgeSubflowCallers: (...a) => engine.enablement.rejudgeSubflowCallers(...a),
            renderFlowTextSlot: (...a) => engine.evaluation.renderFlowTextSlot(...a),
            renderRefusalMessage: (...a) => engine.renderRefusalMessage(...a),
            resolveRunContext: (...a) => engine.evaluation.resolveRunContext(...a),
            seedRunVariables: (...a) => engine.evaluation.seedRunVariables(...a),
            servedBareFlowKey: (...a) => engine.servedBareFlowKey(...a),
            setNodeError: (...a) => engine.setNodeError(...a),
            get sharedSlotTriggerWarned() { return engine.sharedSlotTriggerWarned; },
            unknownNodeTypes: (...a) => engine.extensions.unknownNodeTypes(...a),
            get userGrantsResolver() { return engine.collaborators.userGrantsResolver; },
            validateApiTriggerSecret: (...a) => engine.validateApiTriggerSecret(...a),
            validateDecisionModes: (...a) => engine.validateDecisionModes(...a),
            validateFlowExpressions: (...a) => engine.validateFlowExpressions(...a),
            validateNodeConfigKeys: (...a) => engine.extensions.validateNodeConfigKeys(...a),
            validateNodeInputSchemas: (...a) => engine.validateNodeInputSchemas(...a),
            valueEnvelopeRefusals: (...a) => engine.evaluation.valueEnvelopeRefusals(...a),
            warnUnknownNodeTypes: (...a) => engine.extensions.warnUnknownNodeTypes(...a),
            withdrawFlowKey: (...a) => engine.withdrawFlowKey(...a),
        }));
    }
}
