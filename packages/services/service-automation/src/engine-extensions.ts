// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38905 item 3] The plugin extension registries of `AutomationEngine`, and
 * the state behind them: the node-type registry (the registered node
 * executors and their published action descriptors, whether the host has
 * sealed the node-type vocabulary, and the two once-per-engine records of what
 * was already said about it), the trigger registry and the flow-to-trigger
 * bindings, the connector instances, the connector provider factories and which
 * of them ask the credential handle, and the record of which disabled
 * package's slots have had their skipped dispatch said. The bodies that read
 * that state live here too: executor, alias, trigger, connector and provider
 * registration; trigger binding, arming and the run a trigger fires; the
 * vocabulary audit and its seal, the alias-resolved descriptor walk, the
 * registration check of node config keys and node execution; the connector
 * lookups, which instance a run's bare connector name means included; the
 * runtime-state rows and the record-update preview, which read the bindings;
 * the release notice a suspension's executor gets and the settle of a
 * suspension nothing can resume.
 *
 * {@link ExtensionsModule} OWNS that state. The engine builds one in its
 * constructor and keeps it in a private field; each public member of the engine
 * over this state is a one-line delegation to the method of the same name here,
 * and the method's docblock on the engine is its contract. A private member's
 * docblock moved here with its body. The module reads what it does not own
 * through a getter thunk or a forwarding arrow the engine hands its constructor,
 * read at call time: its flow map, refusal and shadowing records; its slot
 * table, the slot readers and the connector-name resolution for a caller's package; the
 * enablement module's gate, its five subflow declines, its unbound-reason
 * sentence, its subflow-call reader and its record of the flows the
 * scheduled-work policy refused (#38905 item 7), each through a forwarding
 * arrow; the engine's record of the shared-slot declines said, through a
 * getter thunk; the dispatch
 * module's scheduled-work policy; the connector doors' hook-secret resolver;
 * and the run, resume and registration members that node execution, a
 * trigger-fired run, a suspension's release and its settle call. The engine's
 * logger and its organization-locale resolver are read off the collaborators
 * holder the engine hands it by reference, and the run-variable seed is the
 * evaluation module's (#38905 item 6).
 *
 * The extensions cluster moved in two halves: the node-type registry first
 * (#38905 item 3a), then the trigger bindings and the connector registries
 * (item 3b), which retired `engine-extensions-facet.ts` and its host.
 *
 * The module imports `engine.ts` for types only. `index.ts` re-exports nothing
 * from this module.
 */

import { FLOW_STRUCTURAL_NODE_TYPES, type ActionDescriptor, type FlowNodeParsed, type FlowParsed } from '@objectstack/spec/automation';
import type { AutomationContext, AutomationResult, ConnectorSourceTrialInput, Logger, RecordUpdateStartsInput } from '@objectstack/spec/contracts';
import type { ConnectorSourceTrialReport, RecordUpdateStart } from '@objectstack/spec/api';
import type {
    Connector,
    ConnectorActionEffect,
    ConnectorDescriptor,
    ConnectorOrigin,
    ConnectorProviderFactory,
} from '@objectstack/spec/integration';
import { scheduledWorkDisabledReason } from '@objectstack/types';
import type { AutomationEngine } from './engine.js';
import type { FlowCatalogModule } from './engine-flow-catalog.js';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { FlowEvaluation } from './engine-evaluation.js';
import type { SuspensionModule } from './engine-suspension.js';
import type { NodeExecutor, SuspensionReleaseReason } from './engine-node-contract.js';
import type { SuspendedRun } from './engine-resume.js';
import type { StepLogEntry, UnknownNodeTypeAuditEntry } from './engine-run-log.js';
import type {
    ConnectorActionHandler,
    ConnectorHold,
    FlowTrigger,
    FlowTriggerBinding,
    FlowTriggerDispatch,
    FlowTriggerRunFailure,
    FlowTriggerRunPause,
    RegisteredConnector,
} from './engine-extension-contracts.js';
import type { ConnectorDoorsModule } from './engine-connector-doors.js';
import type { DispatchModule } from './engine-dispatch.js';
import type { RunModule } from './engine-run.js';
import type { EnablementModule } from './engine-enablement.js';
import {
    registerNodeExecutor,
    warnIfResumeAuthorityUndeclared,
    registerNodeAlias,
    unregisterNodeExecutor,
    registerTrigger,
    unregisterTrigger,
    deriveTriggerBinding,
    registerConnector,
    registerDegradedConnector,
    unregisterConnector,
    assertSameOriginOrFree,
    type ConnectorInstanceOptions,
} from './plugin-extension-api.js';
import { releaseSuspension } from './dispatch-claims.js';
import { unknownNodeTypes } from './node-text-rendering.js';
import { settleUnresumableSuspension } from './run-resume.js';
import { validateNodeConfigKeys, type RegistrationCheckRefusal } from './flow-registration-checks.js';
import { executeNode } from './dag-traversal.js';
import {
    getFlowRuntimeStates,
    registerConnectorProvider,
    unregisterConnectorProvider,
    type FlowRuntimeStateRow,
} from './flow-definitions.js';
import { listRecordUpdateStarts, type RecordUpdateStartsHost } from './record-update-starts.js';
import { ConnectorInstances } from './connector-instances.js';
import { isSlotKeySpelling, qualifiedFlowKey } from './flow-slots.js';
import { isTimeTriggeredKind, type ConnectorInstanceResolution } from './engine-registration.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';
import type { FlowSlotsModule } from './engine-flow-slots.js';
import { recordChangeWriteRefusal, startRecordChangeRun } from './record-change-chain.js';

/** Depth bound for the alias → canonical hop in {@link ExtensionsModule.resolveCanonicalDescriptor}. */
const MAX_ALIAS_HOPS = 4;

/**
 * What the automation plugin knows of the declared instances it materialized
 * and the engine does not: which provider made one, and the test read of one
 * as a sync source (`./connector-source-trial.ts`).
 */
export interface DeclaredConnectorSources {
    providerOf(connector: string, packageId: string | null): string | undefined;
    trial(request: ConnectorSourceTrialInput): Promise<ConnectorSourceTrialReport>;
}

/** The plugin extension registries of one `AutomationEngine`, and the state they read. */
export class ExtensionsModule {
    /** The registered node executors, by node type (ADR-0018). */
    private readonly nodeExecutors = new Map<string, NodeExecutor>();
    /** The published action descriptors, by node type (ADR-0018). */
    private readonly actionDescriptors = new Map<string, ActionDescriptor>();
    /**
     * Whether the node-type vocabulary can still grow implicitly (#4771).
     * `false` for the whole boot — ADR-0018 lets plugins contribute node types
     * from their own `init()`/`start()`, so an unknown type seen while flows
     * are being pulled means "not registered YET", not "will fail". The host
     * flips it via {@link ExtensionsModule.sealNodeTypeVocabulary} once every plugin has
     * started; only then is an unknown type a finding worth warning about.
     */
    private nodeTypeVocabularySealed = false;
    /**
     * Whether this engine has already told its host that
     * {@link ExtensionsModule.sealNodeTypeVocabulary} was never called (#4792). Per **instance**,
     * not per process: an embedded host that builds several engines (one per
     * tenant/environment is the common shape) forgot the call on each of them,
     * and a module-level flag would report only whichever engine ran first.
     */
    private nodeTypeSealOmissionWarned = false;
    /**
     * Node types already named by {@link ExtensionsModule.warnIfResumeAuthorityUndeclared}
     * (#5561). Per **instance** and per **type**, for the same reason
     * {@link ExtensionsModule.nodeTypeSealOmissionWarned} is per instance: a hot-reload or a
     * multi-tenant host re-registers the same executor repeatedly, and one
     * omission must read as one finding rather than as a log that grows with
     * uptime.
     */
    private readonly resumeAuthorityOmissionWarned = new Set<string>();
    /** The registered triggers, by trigger type (called by plugins: {@link ExtensionsModule.registerTrigger}). */
    private readonly triggers = new Map<string, FlowTrigger>();
    /**
     * Flows currently wired to a trigger, keyed by flow name → the trigger
     * `type` that owns the binding. Used to avoid double-binding and to know
     * which trigger to `stop()` when a flow is unregistered/disabled.
     */
    private readonly boundFlowTriggers = new Map<string, string>();
    /**
     * [ADR-0150 D3, #33748] The slots (`PACKAGE/NAME`) whose trigger fired
     * while their package was disabled, and whose skipped dispatch has been
     * said ({@link ExtensionsModule.triggerRun}). A slot leaves the set when it dispatches
     * again, so the next disable is said again.
     */
    private readonly disabledHolderDispatchSaid = new Set<string>();
    /**
     * Registered connector instances (ADR-0018 §Addendum), by package and name
     * ([#31699] ADR-0150 D4: a plugin's connector, or an instance the
     * environment authored, is of no package).
     */
    private readonly connectors = new ConnectorInstances();
    /** Connector provider factories keyed by provider name (ADR-0097 §2 — `openapi`/`mcp`/`rest`/…). */
    private readonly connectorProviders = new Map<string, ConnectorProviderFactory>();
    /** ADR-0143 D4 — provider keys registered with `credentialHandle: true`. */
    private readonly credentialHandleProviders = new Set<string>();

    /**
     * @param collaborators the engine's holder of its logger and organization-locale resolver, read by {@link ExtensionsModule.organizationLocale} and every log line.
     * @param flows the engine's registered flows, read by the unknown-node-type audit, trigger binding, the runtime-state rows and the record-update preview.
     * @param isFlowEnabled the enablement module's gate, read by the same audit, the arming gate, the runtime-state rows and the preview.
     * @param collectUndeclaredConfigKeys the flow-catalog module's config-key walk, read by {@link ExtensionsModule.validateNodeConfigKeys}.
     * @param resolveSuspendedNodeType the suspension module's reader of a suspension's node type, read by {@link ExtensionsModule.releaseSuspension}.
     * @param claimMarkedAdvance the suspension module's run-store claim under a mark, called by {@link ExtensionsModule.settleUnresumableSuspension}; the resume that settles the run releases the mark.
     * @param evictConsumedSuspension the suspension module's cache eviction, called by the same settle.
     * @param forgetSuspendedRun the suspension module's suspension removal, called by the same settle.
     * @param recordLog the run module's run log writer, called by the same settle.
     * @param renderRefusalMessage the flow-catalog module's refusal renderer, called by {@link ExtensionsModule.executeNode}.
     * @param executeWithTimeout the run module's timed executor call, called by node execution.
     * @param setNodeError the flow-catalog module's node error writer, called by node execution.
     * @param refuseUndeclaredSuspension the suspension module's `supportsPause` gate, called by node execution.
     * @param traverseNext the run module's out-edge traversal, called by node execution.
     * @param hookSecretResolver the connector doors' hook-secret resolver, read by {@link ExtensionsModule.deriveTriggerBinding}.
     * @param flowRefusals the flow-catalog module's refused-registration records, read by the arming gate ({@link ExtensionsModule.activateFlowTrigger}).
     * @param flowShadowing the flow-catalog module's shadowing receipts, read by {@link ExtensionsModule.getFlowRuntimeStates}.
     * @param flowSlots the slot module's slot table, read by {@link ExtensionsModule.triggerRun}.
     * @param warnSharedSlotOnce records a shared-slot decline as said (`true` the first time), asked by the arming gate.
     * @param policyDisabledReason the enablement module's record of the flows the scheduled-work policy refused: the reason recorded for one flow, read by the arming gate.
     * @param recordPolicyDisabled records a flow the policy refused, with its reason (the arming gate).
     * @param clearPolicyDisabled drops a flow's policy refusal once it gets past the gate.
     * @param declineOntoDisabledSubflows the subflow half of the arming gate.
     * @param declineOntoSuspendingSubflowNotice the save-notice half of the arming gate.
     * @param declineOntoRegionSuspendingCall the region half of the arming gate.
     * @param declineOntoBranchSuspendingCall the branch half of the arming gate.
     * @param declineOntoSubflowRetriedCallout the subflow-retry half of the arming gate.
     * @param execute the engine's run entry, called by a trigger-fired run of an unshared slot.
     * @param executeKey the run module's run entry by slot key, called by a trigger-fired run of a shared slot.
     * @param flowKeyNow the slot module's reader of where a moved slot key went, read by a trigger-fired run.
     * @param flowSlotName the slot module's reader of a slot key's flow name.
     * @param flowSlotPackage the slot module's reader of a slot key's package, read by the runtime-state rows.
     * @param isDisabledHolderSlot the slot module's disabled-package test, read by a trigger-fired run.
     * @param loneSharedFlowKey the slot module's reader of a shared name's one served slot, read by the arming gate.
     * @param settleFlowName the slot module's fold of a lone qualified slot, called by a trigger-fired run.
     * @param readScheduledWorkPolicy the dispatch module's scheduled-work policy, read by the arming gate.
     * @param describeUnboundReason the enablement module's unbound-reason sentence, read by the runtime-state rows.
     * @param seedRunVariables the evaluation module's run-variable seed, read by the record-update preview.
     * @param evaluateCondition the engine's condition evaluator, read by the preview.
     * @param subflowTargets the enablement module's subflow-call reader, read by the preview.
     * @param resolveConnectorInstanceFor the engine's connector-name resolution for a caller package, called by {@link ExtensionsModule.resolveConnectorInstance}.
     * @param flowCallerPackage the engine's reader of the package that ships a run's flow, read by the same resolution.
     */
    constructor(
        private readonly collaborators: EngineCollaborators,
        private readonly flows: () => ReadonlyMap<string, FlowParsed>,
        private readonly isFlowEnabled: EnablementModule['isFlowEnabled'],
        private readonly collectUndeclaredConfigKeys: FlowCatalogModule['collectUndeclaredConfigKeys'],
        private readonly resolveSuspendedNodeType: SuspensionModule['resolveSuspendedNodeType'],
        private readonly claimMarkedAdvance: SuspensionModule['claimMarkedAdvance'],
        private readonly evictConsumedSuspension: SuspensionModule['evictConsumedSuspension'],
        private readonly forgetSuspendedRun: SuspensionModule['forgetSuspendedRun'],
        private readonly recordLog: RunModule['recordLog'],
        private readonly renderRefusalMessage: FlowCatalogModule['renderRefusalMessage'],
        private readonly executeWithTimeout: RunModule['executeWithTimeout'],
        private readonly setNodeError: FlowCatalogModule['setNodeError'],
        private readonly refuseUndeclaredSuspension: SuspensionModule['refuseUndeclaredSuspension'],
        private readonly traverseNext: RunModule['traverseNext'],
        private readonly hookSecretResolver: ConnectorDoorsModule['hookSecretResolver'],
        private readonly flowRefusals: () => ReadonlyMap<string, unknown>,
        private readonly flowShadowing: FlowCatalogModule['readFlowShadowing'],
        private readonly flowSlots: () => ReturnType<FlowSlotsModule['readFlowSlots']>,
        private readonly warnSharedSlotOnce: FlowSlotsModule['warnSharedSlotOnce'],
        private readonly policyDisabledReason: EnablementModule['policyDisabledReason'],
        private readonly recordPolicyDisabled: EnablementModule['notePolicyDisabled'],
        private readonly clearPolicyDisabled: EnablementModule['clearPolicyDisabled'],
        private readonly declineOntoDisabledSubflows: EnablementModule['declineOntoDisabledSubflows'],
        private readonly declineOntoSuspendingSubflowNotice: EnablementModule['declineOntoSuspendingSubflowNotice'],
        private readonly declineOntoRegionSuspendingCall: EnablementModule['declineOntoRegionSuspendingCall'],
        private readonly declineOntoBranchSuspendingCall: EnablementModule['declineOntoBranchSuspendingCall'],
        private readonly declineOntoSubflowRetriedCallout: EnablementModule['declineOntoSubflowRetriedCallout'],
        private readonly execute: AutomationEngine['execute'],
        private readonly executeKey: RunModule['executeKey'],
        private readonly dispatching: DispatchModule['paused']['dispatching'],
        private readonly flowKeyNow: FlowSlotsModule['flowKeyNow'],
        private readonly flowSlotName: FlowSlotsModule['flowSlotName'],
        private readonly flowSlotPackage: FlowSlotsModule['flowSlotPackage'],
        private readonly isDisabledHolderSlot: FlowSlotsModule['isDisabledHolderSlot'],
        private readonly loneSharedFlowKey: FlowSlotsModule['loneSharedFlowKey'],
        private readonly settleFlowName: FlowSlotsModule['settleFlowName'],
        private readonly readScheduledWorkPolicy: DispatchModule['readScheduledWorkPolicy'],
        private readonly describeUnboundReason: EnablementModule['describeUnboundReason'],
        private readonly seedRunVariables: FlowEvaluation['seedRunVariables'],
        private readonly evaluateCondition: AutomationEngine['evaluateCondition'],
        private readonly subflowTargets: EnablementModule['subflowTargets'],
        private readonly resolveConnectorInstanceFor: FlowSlotsModule['resolveConnectorInstanceFor'],
        private readonly flowCallerPackage: FlowSlotsModule['flowCallerPackage'],
    ) {}

    /** The engine's logger, off the collaborators holder. */
    private logger(): Logger {
        return this.collaborators.logger;
    }

    /** The registered node executors, read-only: what the engine's dry run resolves a node's executor from. */
    readNodeExecutors(): ReadonlyMap<string, NodeExecutor> {
        return this.nodeExecutors;
    }

    /** Whether the host has sealed the node-type vocabulary ({@link ExtensionsModule.sealNodeTypeVocabulary}). */
    isNodeTypeVocabularySealed(): boolean {
        return this.nodeTypeVocabularySealed;
    }

    /** The registered triggers, read-only: what the engine's unbound-reason sentence reads. */
    readTriggers(): ReadonlyMap<string, FlowTrigger> {
        return this.triggers;
    }

    /** The flow-to-trigger bindings, read-only: what the engine's unbound-reason sentence and subflow re-judge read. */
    readBoundFlowTriggers(): ReadonlyMap<string, string> {
        return this.boundFlowTriggers;
    }

    /** The registered connector instances: what the engine's connector-name resolution reads. */
    readConnectors(): ConnectorInstances {
        return this.connectors;
    }

    /** `AutomationEngine#registerNodeExecutor`; the method's docblock there is its contract. */
    registerNodeExecutor(executor: NodeExecutor): void {
        // The body lives in ./plugin-extension-api.ts (#25222).
        const host: ThisParameterType<typeof registerNodeExecutor> = {
            nodeExecutors: this.nodeExecutors,
            logger: this.logger(),
            actionDescriptors: this.actionDescriptors,
            warnIfResumeAuthorityUndeclared: (...a) => this.warnIfResumeAuthorityUndeclared(...a),
        };
        registerNodeExecutor.call(host, executor);
    }

    /**
     * Name a pausing node type that never declared WHO may resume the pauses it
     * creates (#5561, the tracking item ADR-0044's amendment deferred).
     *
     * `resumeAuthority` carries no schema default precisely so this warning can
     * exist: with `.default('any')` an omission parsed into a descriptor
     * byte-identical to an author's explicit `'any'`, so the fact was gone
     * before the engine ever saw the object. Absent now means absent, and a
     * pausing type that leaves it absent is judged by nobody's decision —
     * #3823 is what that costs (a revise pause standing in a service-owned
     * position inherited `wait`'s legitimate `'any'`, and a raw resume walked
     * past an unrecorded decision).
     *
     * **Since #5561 step two this warning precedes a refusal, not a silence.**
     * An omission used to resolve `'any'`, so the line was pure advice about a
     * run-time behaviour that was already happening; it now resolves
     * `'service'` (`RESUME_AUTHORITY_WHEN_UNDECLARED` in ./engine-resume-admission.ts), so every pause the
     * named type creates will be refused on the generic resume route. The line
     * says so, and says the one-line fix, because registration is the earliest
     * moment the author can hear it — the alternative is hearing it from a user
     * whose run will not continue.
     *
     * **What it asserts, and why that is safe here.** Only the static fact that
     * THIS descriptor omits the key — a property of the object being registered,
     * fixed at authoring time, which no later registration can contradict. It
     * reads no registry and draws no conclusion from anything being absent from
     * one, so it is not the shape AGENTS.md "Startup registry reads" forbids and
     * needs no seal flag (contrast {@link ExtensionsModule.warnIfNodeTypeVocabularyNeverSealed},
     * which reports a missing CALL for the same reason).
     *
     * **Scope, stated up front:** the trigger is `supportsPause`, so a descriptor
     * that leaves it false is not asked this question at all. That used to be a
     * blind spot — the executor could suspend anyway and nothing said a word
     * (#5703) — and it is now closed at the other end instead of here:
     * `SuspensionModule#refuseUndeclaredSuspension` refuses the suspension itself at the
     * engine boundary (#6667), so the mismatch fails the run that produced it
     * rather than parking a continuation this gate never got to warn about.
     * A type that suspends therefore reaches this warning by the only route
     * left — declaring `supportsPause: true`, which is when the question about
     * `resumeAuthority` is worth asking.
     */
    private warnIfResumeAuthorityUndeclared(descriptor: ActionDescriptor): void {
        // The body lives in ./plugin-extension-api.ts (#25222).
        const host: ThisParameterType<typeof warnIfResumeAuthorityUndeclared> = {
            resumeAuthorityOmissionWarned: this.resumeAuthorityOmissionWarned,
            logger: this.logger(),
        };
        warnIfResumeAuthorityUndeclared.call(host, descriptor);
    }

    /** `AutomationEngine#registerNodeAlias`; the method's docblock there is its contract. */
    registerNodeAlias(
        alias: string,
        canonicalType: string,
        meta?: { name?: string; category?: ActionDescriptor['category']; paradigms?: ActionDescriptor['paradigms']; needsOutbox?: boolean },
    ): void {
        // The body lives in ./plugin-extension-api.ts (#25222).
        const host: ThisParameterType<typeof registerNodeAlias> = {
            registerNodeExecutor: (...a) => this.registerNodeExecutor(...a),
            logger: this.logger(),
            nodeExecutors: this.nodeExecutors,
        };
        registerNodeAlias.call(host, alias, canonicalType, meta);
    }

    /** `AutomationEngine#unregisterNodeExecutor`; the method's docblock there is its contract. */
    unregisterNodeExecutor(type: string): void {
        // The body lives in ./plugin-extension-api.ts (#25222).
        const host: ThisParameterType<typeof unregisterNodeExecutor> = {
            nodeExecutors: this.nodeExecutors,
            actionDescriptors: this.actionDescriptors,
            logger: this.logger(),
        };
        unregisterNodeExecutor.call(host, type);
    }

    /** `AutomationEngine#getRegisteredNodeTypes`; the method's docblock there is its contract. */
    getRegisteredNodeTypes(): string[] {
        return [...this.nodeExecutors.keys()];
    }

    /** `AutomationEngine#getActionDescriptors`; the method's docblock there is its contract. */
    getActionDescriptors(): ActionDescriptor[] {
        return [...this.actionDescriptors.values()];
    }

    /** `AutomationEngine#getActionDescriptor`; the method's docblock there is its contract. */
    getActionDescriptor(type: string): ActionDescriptor | undefined {
        return this.actionDescriptors.get(type);
    }

    /**
     * The node-type vocabulary this engine can validate against (ADR-0018).
     * A type is known if it is structural (start/end), has a registered
     * executor, or has a published action descriptor.
     */
    knownNodeTypes(): Set<string> {
        return new Set<string>([
            ...FLOW_STRUCTURAL_NODE_TYPES,
            ...this.nodeExecutors.keys(),
            ...this.actionDescriptors.keys(),
        ]);
    }

    /**
     * The node types one flow references that the CURRENT vocabulary does not
     * cover. Pure — it reports, it never logs; the callers below decide whether
     * the answer is authoritative yet.
     *
     * Covers nodes inside ADR-0031 regions (#4389). A node in a `loop` body is
     * as executable as one beside it, so leaving regions out meant the warning
     * that exists to predict NO_EXECUTOR went quiet on exactly the nodes whose
     * failure is hardest to place at run time.
     */
    unknownNodeTypes(flow: FlowParsed, known: Set<string>): string[] {
        // The body lives in ./node-text-rendering.ts (#25222).
        return unknownNodeTypes(flow, known);
    }

    /** `AutomationEngine#getUnknownNodeTypeAudit`; the method's docblock there is its contract. */
    getUnknownNodeTypeAudit(): UnknownNodeTypeAuditEntry[] {
        const known = this.knownNodeTypes();
        const audit: UnknownNodeTypeAuditEntry[] = [];
        for (const [flowName, flow] of this.flows()) {
            if (!this.isFlowEnabled(flowName)) continue;
            const unknownTypes = this.unknownNodeTypes(flow, known);
            if (unknownTypes.length > 0) {
                audit.push({ flowName, unknownTypes, knownTypes: [...known] });
            }
        }
        return audit;
    }

    /** `AutomationEngine#sealNodeTypeVocabulary`; the method's docblock there is its contract. */
    sealNodeTypeVocabulary(): UnknownNodeTypeAuditEntry[] {
        const alreadySealed = this.nodeTypeVocabularySealed;
        this.nodeTypeVocabularySealed = true;
        const audit = this.getUnknownNodeTypeAudit();
        if (!alreadySealed) {
            for (const entry of audit) this.warnUnknownNodeTypes(entry);
        }
        return audit;
    }

    /** `AutomationEngine#getSealedNodeTypeVocabulary`; the method's docblock there is its contract. */
    getSealedNodeTypeVocabulary(): string[] | undefined {
        return this.nodeTypeVocabularySealed ? [...this.knownNodeTypes()].sort() : undefined;
    }

    /**
     * Report — once per engine — that a flow ran on an engine whose node-type
     * vocabulary was never sealed, so the ADR-0018 §M1 check never ran (#4792).
     *
     * #4771 made {@link ExtensionsModule.sealNodeTypeVocabulary} the *only* moment node types are
     * validated. `AutomationServicePlugin` calls it at `kernel:bootstrapped`, so
     * every plugin-hosted deployment is covered — but a host that constructs
     * `new AutomationEngine()` itself has no plugin doing it, and before #4771
     * those hosts *did* get a verdict at `registerFlow` (an accurate one, since
     * an embedded host controls its own ordering and typically registers
     * executors first). For them the fix traded an unreliable warning for no
     * warning at all, discoverable only by reading a changeset. "Documented" is
     * not "enforced" (ADR-0049, #4632), so the omission has to say its own name.
     *
     * **Why the first `execute()` is the right moment.** It is the earliest point
     * that is both safe and certain to be reached: the engine cannot know when a
     * host has finished wiring, but a host that is *running flows* has finished —
     * this very run resolves its executors from the same registry, and would fail
     * `NO_EXECUTOR` otherwise. On the plugin path the seal already happened at
     * `kernel:bootstrapped`, strictly before any `execute()`, so that path can
     * never reach this line (pinned by test, so the warning cannot become noise).
     *
     * **Why it names the missing CALL and not the audit findings.** Running the
     * unknown-type audit here and warning about what it finds would be the exact
     * shape AGENTS.md "Startup registry reads" forbids: an unsealed engine is one
     * whose host has *not* declared the vocabulary closed, so "no executor for
     * `approval`" is still "not registered YET" — a verdict this process can
     * contradict a line later, recorded in a log nobody can retract. That is
     * #4771 rebuilt inside the embedded path. The missing call, by contrast, is a
     * fact about the host that no later registration can change. A host that
     * wants the findings without sealing has {@link ExtensionsModule.getUnknownNodeTypeAudit},
     * which is read-only by design.
     *
     * **Why it does not seal here.** Sealing would silently move the authority
     * over "the vocabulary is closed" from the host to the first execution, and
     * it would not be harmless: after the seal `registerFlow` validates inline,
     * so an embedded host that registers a plugin's executors *after* running a
     * flow — legal, ADR-0018 keeps the vocabulary open — would start getting the
     * false "will fail at execution time" assertions #4771 exists to delete. The
     * engine states the omission; the host still decides when the world is
     * closed.
     *
     * Keep this text clear of {@link ExtensionsModule.warnUnknownNodeTypes}'s "no registered
     * executor or descriptor" phrase: tests and log filters use that substring
     * to count *per-flow* findings, and a line that merely talks about them must
     * not be counted as one.
     */
    warnIfNodeTypeVocabularyNeverSealed(): void {
        if (this.nodeTypeVocabularySealed || this.nodeTypeSealOmissionWarned) return;
        this.nodeTypeSealOmissionWarned = true;
        this.logger().warn(
            `[automation] flow executed on an engine whose node-type vocabulary was never sealed — ` +
            `sealNodeTypeVocabulary() has not been called, so the ADR-0018 node-type check never ran and this ` +
            `engine has never reported a flow whose node types nothing has registered; such nodes now fail ` +
            `mid-run with NO_EXECUTOR instead of being named at startup. ` +
            `A host that constructs AutomationEngine directly must call engine.sealNodeTypeVocabulary() once every ` +
            `plugin has contributed its executors (AutomationServicePlugin does this at 'kernel:bootstrapped'); ` +
            `engine.getUnknownNodeTypeAudit() returns the same finding without closing the vocabulary. ` +
            `Reported once per engine instance.`,
        );
    }

    /** One warning per flow, shared by the boot audit and the post-seal path. */
    warnUnknownNodeTypes(entry: UnknownNodeTypeAuditEntry): void {
        // #6654 — the unknown type names are FLOW-AUTHOR metadata and the
        // registered vocabulary is plugin-supplied (neither is
        // schema-constrained against newlines), so both lists ride the
        // structured slot, never the message; see `forgetSuspendedRun`'s
        // catch for the full mechanism (#6299). The "no registered executor
        // or descriptor" phrase is load-bearing — tests and log filters count
        // per-flow findings by it. #4632: FUNCTIONAL — stays `warn`.
        this.logger().warn(
            `Flow '${entry.flowName}' references node type(s) with no registered executor or descriptor — ` +
                `the unknown type names and the registered vocabulary are in this record's meta. Every plugin ` +
                `has started, so nothing will register them now — these nodes fail at execution time with ` +
                `NO_EXECUTOR. Install/enable the plugin that contributes them.`,
            { unknownTypes: entry.unknownTypes, knownTypes: entry.knownTypes },
        );
    }

    /**
     * The descriptor whose CAPABILITY declarations govern a node type: the one
     * registered under that type, or — when that one is a deprecated ADR-0018
     * alias — the canonical descriptor it forwards to.
     *
     * The alias hop is the whole reason this is a function rather than a map
     * lookup, and the reasoning is {@link ExtensionsModule.registerNodeAlias}'s: an alias's
     * descriptor is SYNTHESIZED, so it carries the schema defaults for every
     * capability (`supportsPause: false`, `resumeAuthority` absent) rather than
     * the canonical's real values. Reading it directly would make each capability
     * gate answer "no" for the old type name — one rename away from either a hole
     * (#5561's, if the gate fails open) or a false refusal (#6667's, if it fails
     * closed). Resolving live rather than snapshotting at alias-registration time
     * also keeps the answer right whichever order the two register in. No alias
     * of a pausing type exists today; this keeps it from becoming a defect the
     * day one does.
     *
     * Extracted at #6667 so the two capability gates that need the hop —
     * `ResumeAdmissionModule#resolveDeclaredResumeAuthority` (who may resume) and
     * `SuspensionModule#refuseUndeclaredSuspension` (may this type pause at all) — share
     * ONE walk. Two copies of a four-line loop is exactly how one of them
     * acquires a bound the other lacks.
     */
    resolveCanonicalDescriptor(nodeType: string): ActionDescriptor | undefined {
        let descriptor = this.actionDescriptors.get(nodeType);
        for (let hop = 0; descriptor?.aliasOf && hop < MAX_ALIAS_HOPS; hop++) {
            const canonical = this.actionDescriptors.get(descriptor.aliasOf);
            if (!canonical || canonical === descriptor) break;
            descriptor = canonical;
        }
        return descriptor;
    }

    /**
     * REJECT node `config` keys the node type's descriptor does not declare
     * (#4277 — the error half of the #4045 unknown-key ladder; #4059 shipped
     * the warn half).
     *
     * `FlowNodeSchema.config` is `z.record(z.unknown())`, so before #4059 a
     * misspelled or invented config key was accepted in total silence:
     * `visibleIf` instead of `visibleWhen` registered cleanly and then did
     * nothing, which is exactly the failure shape that made #3528 take three
     * passes to diagnose. The key is never read, so there is no runtime error
     * to trace back — the only symptom is a feature that quietly does not
     * happen.
     *
     * **Why an error is safe now.** An undeclared key falls into three
     * populations, and when #4059 landed this seam could not tell them apart:
     * an author typo (reject), a key the executor genuinely reads that its
     * hand-written `configSchema` never declared (`notify.source` was exactly
     * this — rejecting those breaks working apps), and dead config nobody
     * reads. The #4045 reconciliation closed the second population — every
     * read-but-undeclared key across the schema-carrying builtins was either
     * declared on its descriptor or graduated into the ADR-0087 conversion
     * layer, with ledger tests ratcheting both directions — and the #4059
     * warning measured what remains in live metadata. What survives to this
     * check today is typos and dead config, and both are metadata bugs the
     * platform's contract-first rule says to reject at the producer, loudly
     * (Prime Directive #12; ADR-0032 no-silent-failure).
     *
     * The rejection carries its prescription (the `UNKNOWN_KEY_GUIDANCE`
     * pattern from `object.zod.ts`): every violation names its exact path, the
     * declared key set, a did-you-mean when edit distance allows, and — for
     * keys with documented history — a per-key tombstone from
     * `FLOW_NODE_UNKNOWN_KEY_GUIDANCE`.
     *
     * **[#21982] One judge per node type.** For every builtin the spec judges
     * (`builtinNodeConfigKeysJudged` (`@objectstack/spec`) — every builtin with an executor
     * contract, `try_catch` included since its `retry` closed, #22343), the
     * spec's key arm is the judge, at every door: `FlowSchema.parse` above
     * already refused such a key, anchored at `nodes.N.config.<key>` in the
     * contract's own words, before this walk runs. So this walk stands aside
     * for those types and keeps the rest: every PLUGIN node type, whose
     * contract the spec does not declare and whose descriptor `configSchema`
     * is the only declaration there is. No builtin reaches it any more — the
     * builtins it does not skip publish no `configSchema` (`decision`, `wait`,
     * `connector_action`) or are exempt (`assignment`). The per-key tombstones below
     * (`FLOW_NODE_UNKNOWN_KEY_GUIDANCE`) live on in the contracts' own
     * unknown-key prescriptions for the types the spec now judges.
     *
     * Deliberate exemptions, unchanged from the warn era:
     *  - **`assignment` is exempt wholesale**: with no `assignments` wrapper
     *    its top-level config keys ARE the author's variable names
     *    (logic-nodes.ts normalizes three shapes), so no fixed key set can
     *    describe it — pinned as un-reconcilable by the form↔Zod ledger.
     *  - Schemaless types (`decision`, `script`, `wait`, `subflow`,
     *    `connector_action`) publish no `configSchema` ⇒ nothing is declared,
     *    so nothing can be undeclared. `wait` / `connector_action` keep their
     *    contracts on FlowNode SIBLING blocks (`waitEventConfig` /
     *    `connectorConfig`), which this walk never touches.
     *  - keyValue maps (`additionalProperties: true`, no fixed `properties`)
     *    stop the walk: their keys are author data, not config keys.
     *
     * Hard-fail matches `FlowCatalogModule#validateFlowExpressions` — a flow whose
     * metadata is wrong never registers, and every `registerFlow` call site
     * already try/catches per flow, so a bad flow is skipped loudly at boot
     * rather than crashing the kernel. [#23317] The refusal is returned, not
     * thrown: `registerFlow` throws it (`FlowCatalogModule#registrationChecks`).
     */
    validateNodeConfigKeys(flowName: string, flow: FlowParsed): RegistrationCheckRefusal | undefined {
        // The body lives in ./flow-registration-checks.ts (#25222).
        const host: ThisParameterType<typeof validateNodeConfigKeys> = {
            actionDescriptors: this.actionDescriptors,
            collectUndeclaredConfigKeys: this.collectUndeclaredConfigKeys,
        };
        return validateNodeConfigKeys.call(host, flowName, flow);
    }

    /**
     * Execute a node with timeout support, fault edge handling, and step logging.
     */
    executeNode(
        node: FlowNodeParsed,
        flow: FlowParsed,
        variables: Map<string, unknown>,
        context: AutomationContext,
        steps: StepLogEntry[],
    ): Promise<void> {
        // The body lives in ./dag-traversal.ts (#25222).
        const host: ThisParameterType<typeof executeNode> = {
            renderRefusalMessage: this.renderRefusalMessage,
            nodeExecutors: this.nodeExecutors,
            executeWithTimeout: this.executeWithTimeout,
            setNodeError: this.setNodeError,
            executeNode: (...a) => this.executeNode(...a),
            refuseUndeclaredSuspension: this.refuseUndeclaredSuspension,
            traverseNext: this.traverseNext,
            typeSupportsPause: (type) => this.resolveCanonicalDescriptor(type)?.supportsPause === true,
            inOpenTransaction: () => this.collaborators.openTransactionProbe?.() === true,
        };
        return executeNode.call(host, node, flow, variables, context, steps);
    }

    /**
     * Tell the executor of the node a run was paused at that the pause is over,
     * so it can disarm whatever it armed on entry (#5512).
     *
     * Runs AFTER the suspension is gone from cache and store: the run has
     * definitively left the node, so a slow or broken job service can neither
     * delay the continuation nor resurrect the pause. Failures are logged and
     * swallowed for the same reason — a wake-up that outlives its run is a
     * misleading `sys_job` row, not a broken run, and the log names the handle
     * an operator needs to clean it up by hand.
     *
     * Routed by the node's own registry type (recorded on the suspension,
     * falling back to the live flow for rows persisted before `nodeType`
     * existed) rather than broadcast to every listener — the executor that
     * created the pause is the one that owns tearing it down, and nothing else
     * has to pattern-match correlation strings it does not own.
     */
    releaseSuspension(run: SuspendedRun, reason: SuspensionReleaseReason): Promise<void> {
        // The body lives in ./dispatch-claims.ts (#25222).
        const host: ThisParameterType<typeof releaseSuspension> = {
            resolveSuspendedNodeType: this.resolveSuspendedNodeType,
            nodeExecutors: this.nodeExecutors,
            logger: this.logger(),
        };
        return releaseSuspension.call(host, run, reason);
    }

    /**
     * [#23963] Answer a resume refused as GONE FOR GOOD, and settle the run it
     * names in the same act.
     *
     * `AutomationEngine#resumeInternal` reaches this from its two never-dispatched exits:
     * the run's flow is no longer registered, or the node it parked on was
     * edited away. Both are the terminal `RUN_NOT_FOUND` class (#8684). The
     * answer is unchanged, and the run now moves to the state the answer
     * describes: the parked row is consumed and a `failed` history row records
     * `cause`, the same text the caller is answered. `failed` and not
     * `cancelled`, for `SubflowBubbleModule#failSuspendedRun`'s reason: nobody decided to end
     * this run (ADR-0044's `cancelled`, which a restore refuses as a deliberate
     * act). It can never continue, and `error` is the column that says why.
     * Retention's `onlyWhen` scope already holds `failed`, so the row ages out
     * like any other history row and nothing there changes.
     *
     * Three guards, each against a different way the verdict could be wrong:
     *
     *  - **The boot is still filling the flow registry.** Before the host
     *    seals the boot, an absent flow means "not registered YET": the plugin
     *    re-arms overdue wait timers in its `start()`, and those resume runs
     *    before its `kernel:ready` handler binds the inline app flows they
     *    belong to. Recording the verdict there would kill a run whose flow
     *    arrives a moment later (AGENTS.md "Startup registry reads"). The host
     *    declares the boot complete with {@link ExtensionsModule.sealNodeTypeVocabulary}, which
     *    `AutomationServicePlugin` calls at `kernel:bootstrapped`, strictly
     *    after every flow bind of the boot. Before the seal this answers the
     *    refusal and records nothing, which is exactly what shipped before.
     *    After it, a flow can leave only by an explicit withdrawal. An
     *    embedded host that never seals keeps the pre-#23963 behaviour.
     *  - **Another consumer got there first.** The row is consumed through
     *    `SuspensionModule#claimMarkedAdvance`, the compare-and-set the resume path takes: the
     *    store removes the row only while it is still parked where this
     *    replica read it. `lost` means a concurrent resume or cancel already
     *    consumed it and wrote its own outcome, so nothing is written here.
     *    The answer stays the refusal this replica reached.
     *  - **The store cannot say whether the row was consumed.** A claim that
     *    throws answers `STORE_UNAVAILABLE`, as the resume path's claim does.
     *    That tells the caller the row may still read `paused`, and a retry
     *    settles it. Answering `RUN_NOT_FOUND` there would tell the caller the
     *    matter is closed while the row it describes stayed parked.
     *
     * The history write is guarded the way the completion paths guard theirs
     * (#16274): the run is already consumed when it runs, so a throw out of
     * it must not turn the refusal into a rejected promise.
     */
    settleUnresumableSuspension(run: SuspendedRun, cause: string): Promise<AutomationResult> {
        // The body lives in ./run-resume.ts (#25222). The body reads the seal
        // once, before its first `await`, so the value passed is the one it read.
        const host: ThisParameterType<typeof settleUnresumableSuspension> = {
            nodeTypeVocabularySealed: this.nodeTypeVocabularySealed,
            claimMarkedAdvance: this.claimMarkedAdvance,
            evictConsumedSuspension: this.evictConsumedSuspension,
            forgetSuspendedRun: this.forgetSuspendedRun,
            recordLog: this.recordLog,
            logger: this.logger(),
        };
        return settleUnresumableSuspension.call(host, run, cause);
    }

    /** `AutomationEngine#registerTrigger`; the method's docblock there is its contract. */
    registerTrigger(trigger: FlowTrigger): void {
        // The body lives in ./plugin-extension-api.ts (#25222).
        const host: ThisParameterType<typeof registerTrigger> = {
            triggers: this.triggers,
            logger: this.logger(),
            flows: this.flows(),
            boundFlowTriggers: this.boundFlowTriggers,
            resolveTriggerBinding: (...a) => this.resolveTriggerBinding(...a),
            activateFlowTrigger: (...a) => this.activateFlowTrigger(...a),
        };
        registerTrigger.call(host, trigger);
    }

    /** `AutomationEngine#unregisterTrigger`; the method's docblock there is its contract. */
    unregisterTrigger(type: string): void {
        // The body lives in ./plugin-extension-api.ts (#25222).
        const host: ThisParameterType<typeof unregisterTrigger> = {
            boundFlowTriggers: this.boundFlowTriggers,
            triggers: this.triggers,
            logger: this.logger(),
        };
        unregisterTrigger.call(host, type);
    }

    /**
     * Derive a flow's trigger binding from its `start` node, or `undefined` if
     * the flow has no auto-trigger (manual / screen). The convention —
     * established by the showcase flows — is that the start node carries the
     * trigger details in its `config`: `{ objectName, triggerType, condition }`
     * for record-change, or a `schedule` descriptor for time-based flows.
     *
     * [#14328] WHICH KIND a flow asks for is not decided here: it is
     * `resolveFlowTriggerKind`'s answer, the one `@objectstack/spec`
     * export that `defineStack`'s trigger-capability refusal and
     * `@objectstack/lint`'s `validate-flow-trigger-readiness` already read.
     * This method keeps only the per-kind BINDING construction — which start-node
     * fields each trigger needs. Before #14328 the chain was hand-kept here in
     * parallel with the spec one, and nothing pinned them together: a branch
     * added on one side left `defineStack` accepting a stack the runtime leaves
     * inert, or refusing one it would arm. Now `getTriggerBindingAudit` and the
     * boot banner name the kind authoring named, by construction.
     */
    resolveTriggerBinding(
        flowName: string,
    ): { triggerType: string; binding: FlowTriggerBinding } | undefined {
        const flow = this.flows().get(flowName);
        if (!flow) return undefined;
        return this.deriveTriggerBinding(flowName, flow);
    }

    /**
     * {@link ExtensionsModule.resolveTriggerBinding}'s body, over a flow that need not be
     * registered yet — so `FlowCatalogModule#validateApiTriggerSecret` judges, at
     * registration, the very binding {@link ExtensionsModule.activateFlowTrigger} would hand the
     * trigger, rather than a second reading of the start node.
     */
    deriveTriggerBinding(
        flowName: string,
        flow: FlowParsed,
    ): { triggerType: string; binding: FlowTriggerBinding } | undefined {
        // The body lives in ./plugin-extension-api.ts (#25222).
        const host: ThisParameterType<typeof deriveTriggerBinding> = {
            hookSecretResolver: this.hookSecretResolver,
        };
        return deriveTriggerBinding.call(host, flowName, flow);
    }

    /**
     * Bind a flow to its matching registered trigger (idempotent). No-op when
     * the flow may not run (`EnablementModule#isFlowEnabled`), when it has no trigger
     * binding, or when no trigger is registered for its type yet —
     * {@link ExtensionsModule.registerTrigger} re-attempts activation when one arrives.
     */
    activateFlowTrigger(flowName: string): void {
        if (this.boundFlowTriggers.has(flowName)) return;
        const resolved = this.admitToTrigger(flowName);
        if (resolved) this.startFlowTrigger(flowName, resolved);
    }

    /**
     * Keep a flow armed whose registration did not change: the automation
     * plugin's `metadata:reloaded` re-sync read the body the engine already
     * holds (`FlowRegistrationOptions.keepUnchanged`). Stopping and starting
     * its trigger again would end where it began, and for a scheduled flow
     * that is a cancelled and rescheduled job: its `sys_job` row written twice,
     * its interval restarted, and the row reading `active: false` in between.
     *
     * Left alone only when BOTH still hold, and re-armed as a registration
     * re-arms it otherwise:
     *
     *  - its trigger says it still has the flow armed
     *    ({@link FlowTrigger.isArmed}). The engine's own record is not that
     *    answer: `start()` returns before a job service has accepted the job,
     *    and a flow whose job was refused is retried here. A trigger that does
     *    not offer the question, or throws at it, is re-armed every time.
     *  - the arming gate still admits it ({@link ExtensionsModule.admitToTrigger}),
     *    asked again because what it reads moves without the body moving: the
     *    activation switch, a second holder of the name, the scheduled-work
     *    policy, the flows its subflow nodes call.
     */
    keepFlowTrigger(flowName: string): void {
        const boundType = this.boundFlowTriggers.get(flowName);
        const armed = boundType !== undefined && this.triggerSaysArmed(boundType, flowName);
        if (armed && this.admitToTrigger(flowName)?.triggerType === boundType) return;
        this.deactivateFlowTrigger(flowName);
        this.activateFlowTrigger(flowName);
    }

    /**
     * {@link FlowTrigger.isArmed}'s answer, `false` when the trigger does not
     * offer the question or throws at it. The throw is plugin code's and is
     * said here: let through, it would leave `registerFlow` and read as a
     * refusal of a flow that is registered and well.
     */
    private triggerSaysArmed(triggerType: string, flowName: string): boolean {
        try {
            return this.triggers.get(triggerType)?.isArmed?.(flowName) === true;
        } catch (err) {
            this.logger().warn(
                `Trigger '${triggerType}' isArmed('${flowName}') failed, so the flow is taken as not armed: its ` +
                    `trigger is stopped and started again. The trigger's own failure is in this record's meta.`,
                describeThrownForLog(err),
            );
            return false;
        }
    }

    /**
     * The arming gate: the binding `flowName` may be armed with now, or
     * `undefined` when it may not be (or has no trigger), each refusal said and
     * recorded where it is made. Every path that arms a flow asks it.
     */
    private admitToTrigger(flowName: string): { triggerType: string; binding: FlowTriggerBinding } | undefined {
        // [ADR-0126 §7.2] THE enablement gate for arming — here, at the one
        // point every arming path crosses, and not in its callers. A flow
        // either disable dimension switches off (the activation ledger, or an
        // `obsolete` / `invalid` status) is never handed to a trigger, whichever
        // path asks: `AutomationEngine#registerFlow` (boot pull, publish, hot reload),
        // {@link ExtensionsModule.registerTrigger}, the enable half of `AutomationEngine#toggleFlow`, and
        // any path added later.
        //
        // Why it cannot live in the callers: `registerTrigger` runs when a
        // trigger plugin registers at `kernel:ready`, AFTER `start()` pulled
        // the flows and `AutomationEngine#hydrateFlowActivations` unbound the switched-off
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
        if (!this.isFlowEnabled(flowName)) return undefined;
        const resolved = this.resolveTriggerBinding(flowName);
        if (!resolved) return undefined;
        // [ADR-0150 D4, #31696] A trigger binds a slot by its key and fires
        // that slot ({@link ExtensionsModule.triggerRun}). The one slot of a name the registry
        // holds under two packages (the other's body refused, M1) still holds
        // the bare key, which would read as the name's one holder: it is not
        // armed, behind this warning, and runs when called by its package.
        // [#33893] Both served (`FlowSlotsModule#loneSharedFlowKey`): beside a disabled
        // co-holder the slot is the name's one served holder, filed under its
        // qualified key, and is armed; the warning names no refused body.
        // Filed under its qualified key, it is declined only once another
        // package's body of the name was refused (recorded): a co-holder the
        // re-sync has not registered yet is no refusal.
        const slotName = this.flowSlotName(flowName);
        if (this.loneSharedFlowKey(slotName) === flowName && (flowName === slotName || this.flowRefusals().has(slotName))) {
            if (this.warnSharedSlotOnce(flowName)) {
                this.logger().warn(
                    `Flow '${flowName}' is registered but NOT armed on trigger '${resolved.triggerType}' — another `
                        + `package holds a flow named '${this.flowSlotName(flowName)}' whose body was refused, so this `
                        + 'flow holds the bare name it cannot be addressed by. It runs when called by its package.',
                    { flow: this.flowSlotName(flowName), slot: flowName, triggerType: resolved.triggerType },
                );
            }
            return undefined;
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
        // REFUSAL, on `EnablementModule#policyDisabledFlows`, and that is the difference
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
            if (this.policyDisabledReason(flowName) !== reason) {
                this.recordPolicyDisabled(flowName, reason);
                // Said once per flow while it stays refused for the same
                // reason, at `info`, for the reason the trigger's own refusal
                // records: the deployment declared it, so nothing is wrong and
                // nothing looks normal-but-broken. The structured channel is the audit below,
                // which the `kernel:bootstrapped` hook and the CLI startup
                // summary read.
                this.logger().info(
                    `Flow '${flowName}' is not armed on trigger '${resolved.triggerType}' — ${reason}`,
                );
            }
            // [#25235] A refusal on purpose disarms what a previous kernel left
            // armed — see `FlowTrigger.release`. On every pass, not once:
            // the trigger may register after the flow, and a cancel by name of
            // an already-disarmed job changes nothing.
            const refusing = this.triggers.get(resolved.triggerType);
            if (refusing && typeof refusing.release === 'function') {
                try {
                    refusing.release(flowName);
                } catch (err) {
                    this.logger().warn(
                        `Flow '${flowName}' is not armed on trigger '${resolved.triggerType}', and disarming what ` +
                            `an earlier start left armed for it failed. The failure is in this record's meta.`,
                        describeThrownForLog(err),
                    );
                }
            }
            return undefined;
        }
        // Past the gate the refusal no longer describes this flow: either it
        // binds below, or it fails/waits for its trigger with a reason of its
        // own. Cleared BEFORE the trigger lookup so a flow whose trigger has
        // not arrived yet is reported as waiting for a trigger, not as
        // policy-disabled — with the switch on, the missing trigger really is
        // the reason.
        this.clearPolicyDisabled(flowName);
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
        // stays unarmed, `/_status` says why (`EnablementModule#describeUnboundReason`),
        // and it is armed the moment its subflow is enabled
        // (`EnablementModule#rejudgeSubflowCallers`). Ahead of the trigger lookup for the
        // policy gate's reason: with the child off, registering the missing
        // trigger would change nothing, so "no trigger registered" would name
        // a remedy that cannot work.
        if (this.declineOntoDisabledSubflows(flowName, resolved.triggerType)) return undefined;
        // [#28840] The save-notice half, a decline for the same reasons: a
        // `save_notice` after a `subflow` / `map` node whose child can suspend
        // is refused by name when the suspended run resumes, after the write
        // answered, and a decision that resumes it is stranded. The flow parse
        // cannot see the child (#28806), which may register after this flow,
        // so the gate asks here and `EnablementModule#rejudgeSubflowCallers` asks again
        // when the child arrives or changes.
        if (this.declineOntoSuspendingSubflowNotice(flowName, resolved.triggerType)) return undefined;
        // [#28897] The region half, a decline for the same reasons: a region
        // body cannot carry a durable pause, so a region-nested `subflow` /
        // `map` whose child suspends fails the run at the region boundary
        // (`region-suspension-refusal.ts`), the first time that child
        // suspends. That refusal stays as the second door; this is the first.
        // Last of the halves, and `EnablementModule#describeUnboundReason` reads the
        // records in the same order, so a record an earlier half's decline
        // left unasked is never the one reported.
        if (this.declineOntoRegionSuspendingCall(flowName, resolved.triggerType)) return undefined;
        // [#38876] The branch half, a decline for the same reasons: a
        // top-level `subflow` / `map` whose child suspends, on a fan-out beside
        // another pausing branch or on a branch taken before later edges, loses
        // work when it parks; the run-time door (`branch-suspension-refusal.ts`)
        // fails such a run after its requests opened. The spec's pause readings,
        // asked with the child in hand. After the region half, and
        // `EnablementModule#describeUnboundReason` reads its record after the region's.
        if (this.declineOntoBranchSuspendingCall(flowName, resolved.triggerType)) return undefined;
        // The subflow-retry half, a decline for the same reasons: an
        // after-record-change run waits for its `subflow` / `map` children, so
        // an inline outbound call a child retries holds the save through the
        // backoff ladder (ruling 6810500711, letter D). The after-save judge
        // refuses that shape in the flow's own graph at registration; it cannot
        // see the child, which may register after this flow. Last, and
        // `EnablementModule#describeUnboundReason` reads its record last.
        if (this.declineOntoSubflowRetriedCallout(flowName, resolved.triggerType)) return undefined;
        return resolved;
    }

    /** Hand an admitted flow to its trigger, if one is registered for its type. */
    private startFlowTrigger(flowName: string, resolved: { triggerType: string; binding: FlowTriggerBinding }): void {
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
            // The failure this line reports is also RETURNED to the trigger
            // (`FlowTriggerRunFailure`), never thrown at it: the time triggers
            // record it on their job run and window claim, and a trigger that
            // ignores the answer behaves as it always did. Logged here and
            // nowhere else, so a trigger does not say it a second time.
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
            const run = this.triggerRun(flowName, resolved.triggerType);
            const binding = resolved.triggerType === 'record_change'
                ? { ...resolved.binding, refuseWrite: this.writeRefusal(flowName, resolved.binding.object) }
                : resolved.binding;
            trigger.start(binding, (ctx: AutomationContext, dispatch?: FlowTriggerDispatch) => {
                const followed = this.dispatching(ctx, dispatch?.claimKeys ?? []);
                return run(ctx).then((result): FlowTriggerRunFailure | FlowTriggerRunPause | undefined => {
                    if (result === undefined) return undefined;
                    if (followed && result.status === 'paused' && result.runId) return { outcome: 'waiting', runId: result.runId };
                    if (result.success) return undefined;
                    if (result.code === 'FLOW_DISABLED') {
                        this.logger().info(
                            `Trigger '${resolved.triggerType}' fired flow '${flowName}', which is disabled — the ` +
                                `run was refused before it started, nothing ran, and no run-history row records ` +
                                `it. The refusal is in this record's meta.`,
                            { error: result.error },
                        );
                        return undefined;
                    }
                    const error = result.error ?? 'unknown error';
                    this.logger().error(
                        `Trigger-fired run of flow '${flowName}' failed (trigger '${resolved.triggerType}') — ` +
                            `no caller holds this result and nothing retries the run; ` +
                            (result.status === 'failed'
                                ? `the terminal failure is recorded in the flow's run history, and the run's ` +
                                  `failure envelope is in this record's meta.`
                                : `it was refused before it dispatched, and the refusal envelope is in this ` +
                                  `record's meta.`),
                        undefined,
                        { error },
                    );
                    return { outcome: 'failed', error };
                });
            });
            this.boundFlowTriggers.set(flowName, resolved.triggerType);
            this.logger().info(`Flow '${flowName}' bound to trigger '${resolved.triggerType}'`);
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
            this.logger().warn(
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
     * slot of an unshared name runs through `AutomationEngine#execute`, as before.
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
    private triggerRun(armedKey: string, triggerType: string): (ctx: AutomationContext) => Promise<AutomationResult | undefined> {
        const slot = this.flowSlots().slot(armedKey);
        // A record-change run is the next link of the chain the triggering
        // write belongs to. `executeKey` refuses one past the limit.
        const start = (run: () => Promise<AutomationResult>): Promise<AutomationResult> =>
            triggerType === 'record_change'
                ? startRecordChangeRun(slot?.name ?? armedKey, run)
                : run();
        return async (ctx) => {
            let key = slot ? this.flowSlots().keyOf(slot.name, slot.packageId) : armedKey;
            if (key === undefined && !isSlotKeySpelling(armedKey)) return start(() => this.execute(armedKey, ctx));
            if (key === undefined || (key !== armedKey && !this.boundFlowTriggers.has(armedKey))) {
                this.logger().debug(`Trigger fired flow '${armedKey}' after it moved or left and was released: not run.`);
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
                        this.logger().info(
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
            if (!slot || !this.flowSlots().isShared(slot.name)) {
                const at = key;
                return start(() => this.execute(at, ctx));
            }
            // A trigger seeds `params.flowName` with the key it was armed
            // under; the run reads its flow's name there, never a slot key.
            const params = ctx.params as Record<string, unknown> | undefined;
            const named = params?.flowName === armedKey && armedKey !== slot.name ? { ...ctx, params: { ...params, flowName: slot.name } } : ctx;
            const at = key;
            return start(() => this.executeKey(at, named, Date.now()));
        };
    }

    /**
     * What the trigger armed under `armedKey` asks ahead of a write
     * ({@link FlowTriggerBinding.refuseWrite}). A slot {@link triggerRun} would
     * not dispatch, because its package is disabled, refuses no write.
     */
    private writeRefusal(armedKey: string, object: string | undefined): () => string | undefined {
        const slot = this.flowSlots().slot(armedKey);
        return () => slot && slot.packageId !== null && this.isDisabledHolderSlot(slot.name, slot.packageId)
            ? undefined
            : recordChangeWriteRefusal(slot?.name ?? armedKey, object, this.collaborators.maxRecordChangeChainDepth);
    }

    /**
     * Unbind a flow from its trigger, if bound. A flow the scheduled-work
     * policy refused has no binding here, but its trigger only left it out on
     * this server ({@link FlowTrigger.release}). So each time trigger the flow
     * no longer asks for is told as well: every one when the flow is withdrawn
     * or leaves this key (`switchedOff`) or is disabled, and all but its own
     * when it is published with another trigger, or with none.
     */
    deactivateFlowTrigger(flowName: string, switchedOff = false): void {
        const boundType = this.boundFlowTriggers.get(flowName);
        if (boundType) this.stopTrigger(boundType, flowName);
        else if (this.policyDisabledReason(flowName) !== undefined) {
            const asksFor = switchedOff || !this.isFlowEnabled(flowName)
                ? undefined
                : this.resolveTriggerBinding(flowName)?.triggerType;
            for (const type of this.triggers.keys()) {
                if (isTimeTriggeredKind(type) && type !== asksFor) this.stopTrigger(type, flowName);
            }
        }
        this.boundFlowTriggers.delete(flowName);
    }

    private stopTrigger(boundType: string, flowName: string): void {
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
            this.logger().warn(
                `Trigger '${boundType}' stop('${flowName}') failed while unbinding the flow — the binding is ` +
                    `dropped anyway; whatever the trigger armed for it may keep firing until the process ` +
                    `restarts. The trigger's own failure is in this record's meta.`,
                describeThrownForLog(err),
            );
        }
    }

    /** `AutomationEngine#getActiveTriggerBindings`; the method's docblock there is its contract. */
    getActiveTriggerBindings(): Array<{ flowName: string; triggerType: string }> {
        return [...this.boundFlowTriggers].map(([flowName, triggerType]) => ({ flowName, triggerType }));
    }

    /** `AutomationEngine#getRegisteredTriggerTypes`; the method's docblock there is its contract. */
    getRegisteredTriggerTypes(): string[] {
        return [...this.triggers.keys()];
    }

    /** `AutomationEngine#getFlowRuntimeStates`; the method's docblock there is its contract. */
    getFlowRuntimeStates(): FlowRuntimeStateRow[] {
        // The body lives in ./flow-definitions.ts (#25222).
        const host: ThisParameterType<typeof getFlowRuntimeStates> = {
            flows: this.flows(),
            resolveTriggerBinding: (...a) => this.resolveTriggerBinding(...a),
            flowShadowing: this.flowShadowing(),
            describeUnboundReason: this.describeUnboundReason,
            isFlowEnabled: this.isFlowEnabled,
            boundFlowTriggers: this.boundFlowTriggers,
            flowSlotName: this.flowSlotName,
            flowSlotPackage: this.flowSlotPackage,
        };
        return getFlowRuntimeStates.call(host);
    }

    /** `AutomationEngine#listRecordUpdateStarts`; the method's docblock there is its contract. */
    listRecordUpdateStarts(input: RecordUpdateStartsInput): RecordUpdateStart[] {
        const host: RecordUpdateStartsHost = {
            flows: this.flows(),
            boundFlowTriggers: this.boundFlowTriggers,
            isFlowEnabled: this.isFlowEnabled,
            resolveTriggerBinding: (...a) => this.resolveTriggerBinding(...a),
            seedRunVariables: this.seedRunVariables,
            evaluateCondition: this.evaluateCondition,
            flowSlotName: this.flowSlotName,
            subflowTargets: this.subflowTargets,
        };
        return listRecordUpdateStarts.call(host, input);
    }

    /** `AutomationEngine#registerConnector`; the method's docblock there is its contract. */
    registerConnector(
        def: Connector,
        handlers: Record<string, ConnectorActionHandler>,
        origin: ConnectorOrigin,
        instance?: ConnectorInstanceOptions,
    ): void {
        // The body lives in ./plugin-extension-api.ts (#25222).
        const host: ThisParameterType<typeof registerConnector> = {
            assertSameOriginOrFree: (...a) => this.assertSameOriginOrFree(...a),
            connectors: this.connectors,
            logger: this.logger(),
        };
        registerConnector.call(host, def, handlers, origin, instance);
    }

    /** `AutomationEngine#registerDegradedConnector`; the method's docblock there is its contract. */
    registerDegradedConnector(
        def: Connector,
        reason: string,
        origin: ConnectorOrigin,
        cause?: unknown,
        hold?: ConnectorHold,
        instance?: ConnectorInstanceOptions,
    ): void {
        // The body lives in ./plugin-extension-api.ts (#25222).
        const host: ThisParameterType<typeof registerDegradedConnector> = {
            assertSameOriginOrFree: (...a) => this.assertSameOriginOrFree(...a),
            connectors: this.connectors,
            logger: this.logger(),
        };
        registerDegradedConnector.call(host, def, reason, origin, cause, hold, instance);
    }

    /** Enforce the ADR-0097 §4 two-sources-of-truth rule; warn on same-origin replace. */
    private assertSameOriginOrFree(name: string, origin: ConnectorOrigin, packageId?: string | null, soleOfName?: boolean): void {
        // The body lives in ./plugin-extension-api.ts (#25222).
        const host: ThisParameterType<typeof assertSameOriginOrFree> = {
            connectors: this.connectors,
            logger: this.logger(),
        };
        assertSameOriginOrFree.call(host, name, origin, packageId ?? null, soleOfName ?? false);
    }

    /** `AutomationEngine#unregisterConnector`; the method's docblock there is its contract. */
    unregisterConnector(name: string, packageId?: string | null): void {
        // The body lives in ./plugin-extension-api.ts (#25222).
        const host: ThisParameterType<typeof unregisterConnector> = {
            connectors: this.connectors,
            logger: this.logger(),
        };
        unregisterConnector.call(host, name, packageId);
    }

    /**
     * [#31699] The registered instance `packageId` addresses: exactly that
     * package's instance of `name` (`null`: the one of no package), or, with
     * `packageId` absent, the one instance of the name, `undefined` when there
     * are two (never one of them, ADR-0150 red line 2).
     */
    private connectorInstance(name: string, packageId?: string | null): RegisteredConnector | undefined {
        return packageId === undefined ? this.connectors.sole(name)?.registered : this.connectors.get(name, packageId);
    }

    /** `AutomationEngine#resolveConnectorAction`; the method's docblock there is its contract. */
    resolveConnectorAction(connectorId: string, actionId: string, packageId?: string | null): ConnectorActionHandler | undefined {
        return this.connectorInstance(connectorId, packageId)?.handlers[actionId];
    }

    /** `AutomationEngine#resolveConnectorActionInputSchema`; the method's docblock there is its contract. */
    resolveConnectorActionInputSchema(connectorId: string, actionId: string, packageId?: string | null): unknown {
        return this.connectorInstance(connectorId, packageId)?.def.actions?.find((a) => a.key === actionId)?.inputSchema;
    }

    /** `AutomationEngine#resolveConnectorActionEffect`; the method's docblock there is its contract. */
    resolveConnectorActionEffect(connectorId: string, actionId: string, packageId?: string | null): ConnectorActionEffect | undefined {
        return this.connectorInstance(connectorId, packageId)?.def.actions?.find((a) => a.key === actionId)?.effect;
    }

    /** `AutomationEngine#organizationLocale`; the method's docblock there is its contract. */
    async organizationLocale(context: AutomationContext): Promise<string | undefined> {
        const resolver = this.collaborators.organizationLocaleResolver;
        if (!resolver) return undefined;
        const locale = await resolver(context?.tenantId);
        return typeof locale === 'string' && locale.trim() !== '' ? locale.trim() : undefined;
    }

    /** `AutomationEngine#getRegisteredConnectors`; the method's docblock there is its contract. */
    getRegisteredConnectors(): string[] {
        return this.connectors.names();
    }

    /** `AutomationEngine#resolveConnectorInstance`; the method's docblock there is its contract. */
    resolveConnectorInstance(connectorId: string, context: AutomationContext | undefined): ConnectorInstanceResolution {
        return this.resolveConnectorInstanceFor(connectorId, this.flowCallerPackage(context));
    }

    /** `AutomationEngine#getConnectorOrigin`; the method's docblock there is its contract. */
    getConnectorOrigin(name: string, packageId?: string | null): ConnectorOrigin | undefined {
        return this.connectorInstance(name, packageId)?.origin;
    }

    /** `AutomationEngine#getConnectorDegradedReason`; the method's docblock there is its contract. */
    getConnectorDegradedReason(name: string, packageId?: string | null): string | undefined {
        const reg = this.connectorInstance(name, packageId);
        return reg?.state === 'degraded' ? (reg.degradedReason ?? 'upstream unavailable') : undefined;
    }

    /** `AutomationEngine#getConnectorDegradedHold`; the method's docblock there is its contract. */
    getConnectorDegradedHold(name: string, packageId?: string | null): ConnectorHold | undefined {
        const reg = this.connectorInstance(name, packageId);
        return reg?.state === 'degraded' ? reg.degradedHold : undefined;
    }

    /** `AutomationEngine#registerConnectorProvider`; the method's docblock there is its contract. */
    registerConnectorProvider(
        providerKey: string,
        factory: ConnectorProviderFactory,
        options?: { readonly credentialHandle?: boolean },
    ): void {
        // The body lives in ./flow-definitions.ts (#25222).
        const host: ThisParameterType<typeof registerConnectorProvider> = {
            connectorProviders: this.connectorProviders,
            logger: this.logger(),
        };
        registerConnectorProvider.call(host, providerKey, factory);
        if (options?.credentialHandle === true) this.credentialHandleProviders.add(providerKey);
        else this.credentialHandleProviders.delete(providerKey);
    }

    /** `AutomationEngine#providerAppliesCredentialHandle`; the method's docblock there is its contract. */
    providerAppliesCredentialHandle(providerKey: string): boolean {
        return this.credentialHandleProviders.has(providerKey);
    }

    /** `AutomationEngine#unregisterConnectorProvider`; the method's docblock there is its contract. */
    unregisterConnectorProvider(providerKey: string): void {
        // The body lives in ./flow-definitions.ts (#25222).
        const host: ThisParameterType<typeof unregisterConnectorProvider> = {
            connectorProviders: this.connectorProviders,
            logger: this.logger(),
        };
        unregisterConnectorProvider.call(host, providerKey);
        this.credentialHandleProviders.delete(providerKey);
    }

    /** `AutomationEngine#getConnectorProvider`; the method's docblock there is its contract. */
    getConnectorProvider(providerKey: string): ConnectorProviderFactory | undefined {
        return this.connectorProviders.get(providerKey);
    }

    /** `AutomationEngine#getRegisteredConnectorProviders`; the method's docblock there is its contract. */
    getRegisteredConnectorProviders(): string[] {
        return [...this.connectorProviders.keys()];
    }

    /** See `AutomationEngine#setDeclaredConnectorSources`. */
    private declaredConnectorSources?: DeclaredConnectorSources;

    /** `AutomationEngine#setDeclaredConnectorSources`; the method's docblock there is its contract. */
    setDeclaredConnectorSources(sources: DeclaredConnectorSources | undefined): void {
        this.declaredConnectorSources = sources;
    }

    /** `AutomationEngine#trialConnectorSource`; the method's docblock there is its contract. */
    async trialConnectorSource(request: ConnectorSourceTrialInput): Promise<ConnectorSourceTrialReport> {
        if (!this.declaredConnectorSources) {
            throw Object.assign(
                new Error(
                    `[Automation] trialConnectorSource('${request.connector}'): this automation engine has no connector sync `
                    + 'executor attached — it is attached by AutomationServicePlugin at init(). Nothing was read.',
                ),
                { code: 'SERVICE_UNAVAILABLE', status: 503 },
            );
        }
        return this.declaredConnectorSources.trial(request);
    }

    /** The descriptor's `provider`, for an instance the plugin materialized. */
    private declaredProvider(name: string, packageId: string | null, origin: ConnectorOrigin): { provider?: string } {
        const provider = origin === 'declarative' ? this.declaredConnectorSources?.providerOf(name, packageId) : undefined;
        return provider === undefined ? {} : { provider };
    }

    /** `AutomationEngine#getConnectorDescriptors`; the method's docblock there is its contract. */
    getConnectorDescriptors(): ConnectorDescriptor[] {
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
            // Read here and not kept on the registration: the plugin tracks it.
            ...(state === 'ready' ? this.declaredProvider(def.name, packageId, origin) : {}),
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
}
