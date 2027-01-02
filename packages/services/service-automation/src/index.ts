// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// Core engine
export { AutomationEngine, DEFAULT_MAX_EXECUTION_LOG_SIZE, MAX_PERSISTED_HISTORY_STEPS } from './engine.js';
export { DEFAULT_MAX_RECORD_CHANGE_CHAIN_DEPTH } from './record-change-chain.js';
export type {
    AutomationEngineOptions,
    RunSummaryLogLevel,
    NodeExecutor,
    NodeExecutionResult,
    // The teardown half of a pause (#5512): a plugin node that arms something on
    // entry needs these to name the callback that disarms it.
    SuspensionRelease,
    SuspensionReleaseReason,
    FlowTrigger,
    FlowTriggerBinding,
    ConnectorActionHandler,
    ConnectorActionContext,
    RegisteredConnector,
    SuspendedRun,
    SuspendedRunStore,
    // [#14333] The conditional-advance vocabulary. `claimSuspension` is the
    // cross-replica half of the resume idempotency guard, so a host supplying
    // its own store has to be able to NAME its parameter and its three-valued
    // answer — including the `'unsupported'` a store uses to say out loud that
    // it cannot express the condition.
    SuspensionParkedAt,
    SuspensionClaimOutcome,
    FlowDispatchStore,
    FlowDispatchClaim,
    FlowDispatchOutcome,
    // [ADR-0126 §7.2] The packaged-flow activation ledger port and its row —
    // the durable off-switch that REPLACES the retired process-local
    // `flowEnabled` map (the leak commit 02b41232d measured). Exported so a host can supply its own
    // backing store, and so the shape a consumer reads is the platform's.
    FlowActivationStore,
    FlowActivationRow,
    RunRecord,
    StepLogEntry,
    UnknownNodeTypeAuditEntry,
    // [#11997] The shadowing receipt: which body is armed for a bare flow name,
    // and which same-named definitions it displaced. Exported so a host building
    // an admin surface reads the platform's own answer rather than re-deriving
    // one it cannot derive — the shadowed definition is not in the flow map.
    FlowContender,
    FlowShadowingRecord,
    // [#13909] The operator exit verb's result vocabulary. The method
    // (`AutomationEngine.restoreConsumedSuspension`) was already
    // barrel-reachable, so consumers received these values at runtime; without
    // the type names they could not annotate a result, type a handler
    // parameter, or write an exhaustive switch over the refusal union — and
    // the refusals exist precisely to be branched on (the remedy differs for
    // each). `ConsumedSuspension` stays unexported on purpose: it appears in
    // no barrel-reachable signature.
    SuspensionRestoreResult,
    SuspensionRestoreRefusal,
    // [#13937] What a store records in place of a snapshot it could not
    // persist — the type of `RunRecord.consumedSuspensionDropped`, which a
    // host store implementing `recordTerminal` / `loadTerminal` writes and
    // reads; unnameable, the field would be writable only by structural luck.
    ConsumedSuspensionDropNotice,
    // [#15223] The type of `RunRecord.status`, exported for exactly the reason
    // above: `RunRecord` is barrel-reachable and a host store implementing
    // `recordTerminal` / `loadTerminal` has to name the field it round-trips.
    // It is also the set to switch over — a terminal run's four states exist
    // precisely to be told apart, which is the whole of what this card fixed.
    TerminalRunStatus,
    // [#15358] The read-only repairability verdict
    // (`AutomationEngine.inspectConsumedSuspension`), for the same reason as
    // `SuspensionRestoreResult` above: the method is barrel-reachable, so a
    // consumer needs the name to annotate a result or switch exhaustively over
    // `reason` — the three negatives exist precisely to be branched on.
    ConsumedSuspensionInspection,
    // [#20761] The reader `AutomationEngine.setPackagedFlowSource` takes — the
    // method is barrel-reachable, so a host building a custom composition
    // needs the name to hand it the loader's set.
    PackagedFlowSource,
    // [#34655] The reader `AutomationEngine.setPackagedFlowDefaultSource`
    // takes, for the same reason: the package's own `defaultActive`.
    PackagedFlowDefaultSource,
    // [ADR-0150 D3] The reader `AutomationEngine.setFlowNameResolver` takes —
    // barrel-reachable through that method, for a host composing its own
    // registry over the one package-scoped resolver.
    FlowNameResolver,
    // [#31699] What `AutomationEngine.resolveConnectorInstance` and
    // `resolveConnectorInstanceFor` answer: the instance a connector name
    // addresses, by package.
    ConnectorInstanceResolution,
    // [#28405] The reader `AutomationEngine.setFlowHistorySource` takes —
    // barrel-reachable through that method, for a host composing its own
    // metadata history.
    FlowHistorySource,
    // [#20790] The write-only flow credential channel's engine port, and what
    // `AutomationEngine.flowCredentialHoldings` answers — both
    // barrel-reachable through `setFlowCredentialSource` and that method.
    FlowCredentialSource,
    FlowCredentialHolding,
    // [#22450] What the reader `AutomationEngine.setI18nServiceSource` takes
    // answers — barrel-reachable through that method.
    RefusalI18nService,
    // [#22507] What `AutomationEngine.renderFlowTextSlot` takes — the slot a
    // builtin executor hands the engine's one translated-template pick.
    FlowTextSlotTranslation,
    // [#25235] What `AutomationEngine.recordMissedRun` takes and answers —
    // barrel-reachable through that method.
    MissedScheduledRun,
    MissedRunOutcome,
} from './engine.js';
// What the callback of `FlowTrigger.start` takes beside the context, and what it answers when the run it fired failed or paused.
export type { FlowTriggerDispatch, FlowTriggerRunFailure, FlowTriggerRunPause } from './engine-extension-contracts.js';
// What `AutomationEngine.takePausedRunFailures` answers, and what `FlowDispatchStore.settlePausedRun` takes.
export type { PausedDispatchFailure, PausedRunState } from './engine-dispatch-store.js';
// [#31699] Which instance a registration is: `AutomationEngine.registerConnector`'s `instance` argument.
export type { ConnectorInstanceOptions } from './plugin-extension-api.js';

// [#11997] ADR-0005 overlay precedence for same-named flow definitions. The boot
// pull applies this; exported so a host that assembles its own flow list (or a
// test) collapses contenders the same deterministic way instead of inventing a
// second precedence.
export { resolveFlowPrecedence, describeFlowContender, renderFlowContender } from './flow-precedence.js';
export type { FlowNameRefusalReader } from './flow-precedence.js';
export type { FlowPrecedenceWinner } from './flow-precedence.js';

// [#31696, ADR-0150 D4] The engine holds flows by `(package, name)`: the slot
// `AutomationEngine.getFlowSlots` answers, and the key a slot of a name two
// packages hold is filed under (`PACKAGE/NAME`).
export { qualifiedFlowKey } from './flow-slots.js';
export type { FlowSlot } from './flow-slots.js';
// [#43126] What `AutomationEngine.suspendedRunFlows` answers per waiting run.
export type { SuspendedRunFlowRead } from './suspended-run-flows.js';
// [ADR-0162 Execution item 7] The root run and the record run every run of a
// tree is handed (`AutomationEngine.rootRunOf` / `recordRunOf`), for a node
// executor that records them.
export type { RecordRun, RootRun } from './root-run.js';

// Per-run summary (#4354): the fold that turns a run's step log into
// "selected N, acted M, skipped K by <gate>". Exported so a host building its
// own observability surface (or a test asserting a sweep actually wrote
// something) reuses the platform's definition instead of re-deriving one.
export { summarizeRun, formatRunSummaryLine } from './run-summary.js';

// Connector provider contract (ADR-0097) and the registry vocabulary that goes
// with it — re-exported from @objectstack/spec so hosts/tests can reach them via
// this package too. Connector plugins should import them directly from
// `@objectstack/spec/integration` (no coupling to this engine).
//
// [#4127] The descriptor types moved to the spec: `ConnectorDescriptor` is the
// return type of `IAutomationService.getConnectorDescriptors`, so declaring it
// here left the contract unable to name its own method. Same names, same
// shapes — this re-export keeps `@objectstack/service-automation` importers
// working unchanged.
export type {
    ConnectorProviderFactory,
    ConnectorProviderContext,
    ConnectorMaterialization,
    ConnectorMaterializationHandler,
    ConnectorOrigin,
    ConnectorState,
    ConnectorDescriptor,
    ConnectorActionDescriptor,
} from '@objectstack/spec/integration';

// Durable suspended-run persistence (ADR-0019). The in-memory store is the
// default; the ObjectQL-backed store persists pauses across process restarts.
export {
    InMemorySuspendedRunStore,
    ObjectStoreSuspendedRunStore,
    DEFAULT_MAX_TERMINAL_RUNS_PER_FLOW,
} from './suspended-run-store.js';
export type { SuspendedRunStoreEngine, ObjectStoreSuspendedRunStoreOptions } from './suspended-run-store.js';
// The only-if-absent park, for the reason `SuspensionClaimOutcome` is exported
// above. A consumed-suspension restore calls `parkIfAbsent` on ANY store that
// has it, a host's own included, and that is what keeps two processes from
// both restoring one run; so a host supplying its own store has to be able to
// NAME the capability it implements and its two-valued answer. Both stores
// above implement it; a store without it re-arms through `save` as before.
export type { ParksSuspensionIfAbsent, SuspensionParkOutcome } from './suspension-park-if-absent.js';

// The sys_automation_run object backing the durable store — registered by
// AutomationServicePlugin and exported for hosts wiring a custom store.
export { SysAutomationRun } from './sys-automation-run.object.js';

// [ADR-0153 D7] A pull's run record and read position — registered by
// AutomationServicePlugin beside sys_automation_run; the ledger is the one
// writer (`ConnectorPullDeps.runs`).
export { SysSyncRun } from './sys-sync-run.object.js';
export {
    ObjectStoreSyncRunLedger,
    SYNC_RUN_OBJECT,
    SYNC_RUN_INTERRUPTED,
    closeInterruptedSyncRuns,
} from './sync-run-ledger.js';
export type {
    SyncRunCounts,
    SyncRunDescription,
    SyncRunEnd,
    SyncRunLedger,
    SyncRunLedgerEngine,
    SyncRunOrigin,
    SyncRunPosition,
    SyncRunScope,
    SyncRunStatus,
} from './sync-run-ledger.js';

// Trigger dispatch idempotency (#10220). The persisted claim ledger behind
// `AutomationEngine.claim(key)` — the in-memory store is for tests / explicit
// memory-only hosts; the ObjectQL-backed store makes dedup survive rebuilds.
export { InMemoryFlowDispatchStore, ObjectStoreFlowDispatchStore } from './flow-dispatch-store.js';
export type { FlowDispatchStoreEngine } from './flow-dispatch-store.js';
export { SysFlowDispatch } from './sys-flow-dispatch.object.js';
// [ADR-0150 D8 row R10] The dispatch-key grammar the boot re-key reads, which
// the triggers (`@objectstack/trigger-schedule`) write; their tests hold the
// two spellings equal.
export { bareDispatchKeyFlow, scopedDispatchKey } from './flow-dispatch-key-package-backfill.js';

// [#27238] The Setup → Integrations entry of the connector credential door,
// registered by AutomationServicePlugin at `kernel:ready` and exported for the
// composition-root census of platform-app navigation (`check:app-nav-i18n`).
export {
    CONNECTOR_CREDENTIALS_UI_BUNDLE,
    CONNECTOR_CREDENTIALS_COMPONENT_REF,
    CONNECTOR_CREDENTIALS_NAV_CAPABILITY,
} from './connector-credentials-ui.js';

// [#20790] The write-only flow credential channel: where a flow's inbound hook
// secret and http signing secrets live once they are out of its definition —
// the object, the channel the plugin registers on the metadata save door, and
// the one-time move of credentials stored before it.
export { SysFlowCredential } from './sys-flow-credential.object.js';
export {
    FlowCredentialChannel,
    FlowCredentialChannelRefusal,
    FlowCredentialUnresolvableError,
    FLOW_CREDENTIAL_OBJECT,
    FLOW_CREDENTIAL_VALUE_FIELD,
} from './flow-credential-channel.js';
export type { FlowCredentialEngine, FlowCredentialState } from './flow-credential-channel.js';
export {
    migrateFlowCredentialsIntoChannel,
    FLOW_CREDENTIAL_MIGRATION_ID,
} from './flow-credential-migration.js';
export type { FlowCredentialMigrationResult } from './flow-credential-migration.js';

// [ADR-0126 §4/§7.2] Packaged-flow enable/disable. The durable ledger behind
// `AutomationEngine.toggleFlow` — the in-memory store is for tests and hosts
// with no ObjectQL; the ObjectQL-backed store writes `sys_metadata_activation`
// so a disabled packaged flow stays disabled across a restart.
export { InMemoryFlowActivationStore, ObjectStoreFlowActivationStore } from './flow-activation-store.js';
export type { FlowActivationStoreEngine } from './flow-activation-store.js';

// Kernel plugin — seeds all built-in nodes; this is the only plugin needed for
// a fully-functional automation capability.
export { AutomationServicePlugin, createPackageFileLoader } from './plugin.js';
export type { AutomationServicePluginOptions } from './plugin.js';

// [#20919] The connector sync executor — pull a `mapping`'s `connectorSource`
// and write the records through the import runner. A `job` whose `pull` names
// the mapping drives it, through the `automation` service's contract method
// (`IAutomationService.pullConnectorSource`, which the engine serves from
// `AutomationServicePlugin.pullConnectorSource`).
export { pullConnectorSource, ConnectorPullError, CONNECTOR_PULL_PROVIDERS } from './connector-pull.js';
export type {
    ConnectorPullDeps,
    ConnectorPullOptions,
    ConnectorPullProtocol,
    ConnectorPullRefusalReason,
    ConnectorPullRegistry,
    ConnectorPullResult,
} from './connector-pull.js';

// Run identity (ADR-0049 / #1888). Maps a flow run's effective `runAs` to the
// ObjectQL `context` its data nodes pass — `system` → elevated/RLS-bypassing,
// `user` → the triggering user. A run that resolves NO principal is refused
// outright (#3760). Exported for hosts building custom data nodes: call
// `resolveRunDataContext` and let the error propagate, so a custom node inherits
// the same posture as the built-ins instead of re-opening the fail-open.
export {
    resolveRunDataContext,
    stampSystemInsertOwner,
    UnscopedRunDataAccessError,
} from './runtime-identity.js';
export type { RunDataContext, RunIdentityContext } from './runtime-identity.js';

// The vendor app-credential token exchange (ADR-0143 D2.2, open tier): one
// stateless call that trades an app id and secret for a vendor token. Exported
// for hosts that keep their own token cache in front of it; the per-dispatch
// handle that the connector runtime uses stays internal.
export { APP_CREDENTIAL_EXCHANGES, requestAppCredentialToken } from './oauth2-grant/app-credential.js';
export type {
    AppCredentialExchange,
    AppCredentialToken,
    AppCredentialTokenRequest,
} from './oauth2-grant/app-credential.js';

// Built-in node executors (ADR-0018). These are seeded by AutomationServicePlugin
// and exported for advanced hosts that build a custom engine. They are functions,
// not plugins — the platform's foundational nodes are built in, not installed.
export {
    installBuiltinNodes,
    registerLogicNodes,
    registerCrudNodes,
    registerScreenNodes,
    registerHttpNodes,
    registerConnectorNodes,
} from './builtin/index.js';
