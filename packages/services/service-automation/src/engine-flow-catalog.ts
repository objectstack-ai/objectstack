// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38905 item 8] The flow catalogue of `AutomationEngine`: the flows it
 * holds by slot key and what each registration records beside them (the
 * shadowing receipts, the refused registrations, where each armed body came
 * from and what an at-rest arming loaded it past, the authoring-status
 * disable, the version history and each body's content identity, and the
 * reader a pinned body is recovered through), with the registration doors
 * that write them: judging, registering, withdrawing and refusing a flow,
 * canonicalizing a stored one, the registration-time checks, and the reads
 * of flows back.
 *
 * {@link FlowCatalogModule} owns that state: every write to it happens here.
 * The slot module moves a flow's records through
 * {@link FlowCatalogModule.rekeyFlow}, and a resume stamps a recovered body's
 * identity through {@link FlowCatalogModule.stampChecksum}. Every other
 * module reads the catalogue through the read-only views below. The engine
 * builds one module in its constructor and keeps it in a private field; each
 * public member of the engine over these bodies is a one-line delegation to
 * the method of the same name here, and the method's docblock on the engine
 * is its contract. A private member's docblock moved here with its body. The
 * bodies the flow definitions, the registration checks, the dry run and the
 * node text rendering keep (`./flow-definitions.ts`,
 * `./flow-registration-checks.ts`, `./dry-run.ts`, `./node-text-rendering.ts`)
 * are called with a host this module builds.
 *
 * The module reads what it does not own through the arguments the engine
 * hands its constructor, read at call time: the slot table and its
 * shared-slot warning record through getter thunks, and the slot, holder and
 * package readers, the trigger registries and node vocabulary
 * (`ExtensionsModule`), the timed executor call (`RunModule`), the
 * evaluation members (`FlowEvaluation`) and the enablement gate and subflow
 * guards (`EnablementModule`) through forwarding arrows. Its slot removal
 * goes through the slot module's `withdrawSlot`.
 *
 * The module imports `engine.ts` for types only. `index.ts` re-exports
 * nothing from this module.
 */

import { isDeepStrictEqual } from 'node:util';
import type { AtRestFinding, FlowNodeParsed, FlowParsed, ParsePosture } from '@objectstack/spec/automation';
import { APPROVER_ORGANIZATION_RULE_ID, describeAtRestFinding, FLOW_CONCURRENT_PAUSE_RULE_ID, FLOW_SEQUENTIAL_PAUSE_RULE_ID } from '@objectstack/spec/automation';
import type { ConversionTodoNotice } from '@objectstack/spec';
import type { ConversionNotice } from '@objectstack/spec';
import type { AutomationContext, FlowDryRunOptions, FlowDryRunResult, Logger } from '@objectstack/spec/contracts';
import type { FlowRegistration, FlowRegistrationRefusal } from '@objectstack/spec/api';
import { PackageScopedNameRefusedError } from '@objectstack/core';
import { flowContentChecksum } from './flow-identity.js';
import { noteFlowBodyOwner } from './flow-body-owner.js';
import { parseObjectFieldSchema } from './object-field-schema.js';
import {
    registrationChecks,
    registrationCheckRefusals,
    validateFlowExpressions,
    validateDecisionModes,
    validateApiTriggerSecret,
    collectUndeclaredConfigKeys,
    detectCycles,
    type ConfigSchemaNode,
    type RegistrationCheckRefusal,
    type UndeclaredConfigKey,
} from './flow-registration-checks.js';
import { warnStepRecordNames, warnWaitingStepNames } from './waiting-step-names.js';
import { dryRun as dryRunBody, type DryRunHost } from './dry-run.js';
import {
    canonicalizeStoredFlow,
    canonicalizeFlow,
    getTriggerBindingAudit,
    unregisterFlow,
    recordFlowRefusal,
    withdrawFlow,
    rollbackFlow,
    type FlowCanonicalizeOptions,
    type FlowRegistrationOptions,
    type StoredFlowCanonicalizeOptions,
} from './flow-definitions.js';
import { setNodeError, renderRefusalMessage } from './node-text-rendering.js';
import { flowRunKey, flowRunPackage, isSlotKeySpelling } from './flow-slots.js';
import { InputSchemaViolationError, isInputSchemaViolation } from './engine-signals.js';
import type { FlowContender, FlowHistorySource, FlowShadowingRecord } from './engine-registration.js';
import type { AutomationEngine } from './engine.js';
import type { ExtensionsModule } from './engine-extensions.js';
import type { RunModule } from './engine-run.js';
import type { FlowEvaluation } from './engine-evaluation.js';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { EnablementModule } from './engine-enablement.js';
import type { FlowSlotsModule } from './engine-flow-slots.js';

/** [#47696] What a check reads of the deployment for a flow whose package is not registered yet: see {@link FlowCatalogModule.judgePackagedFlow}. */
interface IncomingPackagedFlow {
    readonly objectSchemaResolver: EngineCollaborators['objectSchemaResolver'];
}

/** The flow catalogue of one `AutomationEngine`. */
export class FlowCatalogModule {

    /**
     * The flows this engine holds, by slot KEY — the bare name while one slot
     * holds the name, `PACKAGE/NAME` while two or more do ({@link flowSlots}).
     * Every other per-flow map below is keyed the same way.
     */
    private flows = new Map<string, FlowParsed>();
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

    /**
     * Built once, by the `AutomationEngine` constructor. Every argument after
     * the collaborators holder is the engine's, handed over as a getter thunk
     * (a field) or a forwarding arrow (a method), read at call time: the slot
     * table and its shared-slot warning record; the slot, holder and package
     * readers; the trigger registries, binding and node vocabulary
     * (`ExtensionsModule`); the timed executor call (`RunModule`); the
     * evaluation members (`FlowEvaluation`); and the enablement gate and
     * subflow guards (`EnablementModule`). `evaluateCondition` is the
     * engine's own member, so an instance spy on it is the one reached.
     */
    constructor(
        private readonly collaborators: EngineCollaborators,
        private readonly readFlowSlots: () => ReturnType<FlowSlotsModule['readFlowSlots']>,
        private readonly bareFlowKey: FlowSlotsModule['bareFlowKey'],
        private readonly servedBareFlowKey: FlowSlotsModule['servedBareFlowKey'],
        private readonly loneSharedFlowKey: FlowSlotsModule['loneSharedFlowKey'],
        private readonly flowSlotName: FlowSlotsModule['flowSlotName'],
        private readonly placeFlowSlot: FlowSlotsModule['placeFlowSlot'],
        private readonly withdrawSlot: FlowSlotsModule['withdrawSlot'],
        private readonly forgetSharedSlot: (key: string) => void,
        private readonly isPackagedFlow: FlowSlotsModule['isPackagedFlow'],
        private readonly refuseUnpackagedDefaultActive: FlowSlotsModule['refuseUnpackagedDefaultActive'],
        private readonly activateFlowTrigger: ExtensionsModule['activateFlowTrigger'],
        private readonly deactivateFlowTrigger: ExtensionsModule['deactivateFlowTrigger'],
        private readonly keepFlowTrigger: ExtensionsModule['keepFlowTrigger'],
        private readonly deriveTriggerBinding: ExtensionsModule['deriveTriggerBinding'],
        private readonly resolveTriggerBinding: ExtensionsModule['resolveTriggerBinding'],
        private readonly getActionDescriptor: AutomationEngine['getActionDescriptor'],
        private readonly knownNodeTypes: ExtensionsModule['knownNodeTypes'],
        private readonly unknownNodeTypes: ExtensionsModule['unknownNodeTypes'],
        private readonly warnUnknownNodeTypes: ExtensionsModule['warnUnknownNodeTypes'],
        private readonly validateNodeConfigKeys: ExtensionsModule['validateNodeConfigKeys'],
        private readonly readNodeExecutors: ExtensionsModule['readNodeExecutors'],
        private readonly isNodeTypeVocabularySealed: ExtensionsModule['isNodeTypeVocabularySealed'],
        private readonly executeWithTimeout: RunModule['executeWithTimeout'],
        private readonly evaluateCondition: AutomationEngine['evaluateCondition'],
        private readonly evaluateValueEnvelope: FlowEvaluation['evaluateValueEnvelope'],
        private readonly valueEnvelopeRefusals: FlowEvaluation['valueEnvelopeRefusals'],
        private readonly getValueType: FlowEvaluation['getValueType'],
        private readonly renderFlowTextSlot: FlowEvaluation['renderFlowTextSlot'],
        private readonly resolveRunContext: FlowEvaluation['resolveRunContext'],
        private readonly seedRunVariables: FlowEvaluation['seedRunVariables'],
        private readonly isFlowEnabled: EnablementModule['isFlowEnabled'],
        private readonly forgetFlow: EnablementModule['forgetFlow'],
        private readonly packagedSubflowCallers: EnablementModule['packagedSubflowCallers'],
        private readonly refuseUnderReachingCallers: EnablementModule['refuseUnderReachingCallers'],
        private readonly rejudgeSubflowCallers: EnablementModule['rejudgeSubflowCallers'],
        private readonly describeUnboundReason: EnablementModule['describeUnboundReason'],
        /** [#41942] The slot module, read by {@link flowSlotPlacementRefusal}. */
        private readonly readSlots: () => FlowSlotsModule,
    ) {}

    // The fields the bodies read that this module does not own, each read
    // through its thunk or holder at the moment the body reads it.
    private get logger(): Logger { return this.collaborators.logger; }
    private get flowSlots(): ReturnType<FlowSlotsModule['readFlowSlots']> { return this.readFlowSlots(); }
    private get nodeExecutors(): ReturnType<ExtensionsModule['readNodeExecutors']> { return this.readNodeExecutors(); }
    private get nodeTypeVocabularySealed(): boolean { return this.isNodeTypeVocabularySealed(); }
    private get objectSchemaResolver(): EngineCollaborators['objectSchemaResolver'] { return this.collaborators.objectSchemaResolver; }
    private get userGrantsResolver(): EngineCollaborators['userGrantsResolver'] { return this.collaborators.userGrantsResolver; }

    // ── Read-only views, for the modules that read the catalogue ──────────

    /** The flows held, by slot key ({@link flows}). */
    readFlows(): ReadonlyMap<string, FlowParsed> { return this.flows; }
    /** Where each armed body came from ({@link flowArms}). */
    readFlowArms(): Pick<WeakMap<object, FlowContender>, 'get' | 'has'> { return this.flowArms; }
    /** The authoring-status disable, by slot key ({@link flowStatusDisabled}). */
    readFlowStatusDisabled(): ReadonlyMap<string, boolean> { return this.flowStatusDisabled; }
    /** The refused registrations, by bare name ({@link flowRefusals}). */
    readFlowRefusals(): ReadonlyMap<string, FlowRegistrationRefusal> { return this.flowRefusals; }
    /** The shadowing receipts, by slot key ({@link flowShadowing}). */
    readFlowShadowing(): ReadonlyMap<string, FlowShadowingRecord> { return this.flowShadowing; }
    /** The version history, by slot key ({@link flowVersionHistory}). */
    readFlowVersionHistory(): ReadonlyMap<string, ReadonlyArray<{ version: number; definition: FlowParsed; createdAt: string }>> { return this.flowVersionHistory; }
    /** The reader a pinned body is recovered through ({@link flowHistorySource}). */
    readFlowHistorySource(): FlowHistorySource | undefined { return this.flowHistorySource; }

    // ── The writes other modules ask for ───────────────────────────────────

    /**
     * Move the catalogue's records of slot key `from` to `to`: the held flow,
     * its shadowing receipt, its authoring-status disable and its version
     * history. The slot module calls it for every key a slot change moves
     * (`moveFlowRecords`), between disarming the old key and arming the new.
     */
    rekeyFlow(from: string, to: string): void {
        const maps: Array<Map<string, unknown>> = [
            this.flows,
            this.flowShadowing,
            this.flowStatusDisabled,
            this.flowVersionHistory,
        ];
        for (const map of maps) {
            const records: Map<string, unknown> = map;
            if (!records.has(from)) continue;
            records.set(to, records.get(from));
            records.delete(from);
        }
    }

    /**
     * [#28405] Record `checksum` as the content identity of `flow`, a body a
     * resume recovered through {@link flowHistorySource}, so a later read of
     * the run's body ({@link flowChecksumOf}) answers it.
     */
    stampChecksum(flow: FlowParsed, checksum: string): void {
        this.flowChecksums.set(flow, checksum);
    }

    /** `AutomationEngine#setFlowHistorySource`; the method's docblock there is its contract. */
    setFlowHistorySource(source: FlowHistorySource | undefined): void {
        // [#42773] The history stores a flow under its own name; a run asks by its slot key, which
        // names the package too once two packages hold the name.
        this.flowHistorySource = source && ((key, checksum) => source(this.flowSlotName(key), checksum));
    }

    /** The body of `AutomationEngine#canonicalizeStoredFlow`; the method's docblock there is its contract. */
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

    /** The body of `AutomationEngine#getTriggerBindingAudit`; the method's docblock there is its contract. */
    getTriggerBindingAudit(): Array<{ flowName: string; triggerType: string; reason: string }> {
        // The body lives in ./flow-definitions.ts (#25222).
        const host: ThisParameterType<typeof getTriggerBindingAudit> = {
            flows: this.flows,
            resolveTriggerBinding: (...a) => this.resolveTriggerBinding(...a),
            describeUnboundReason: (...a) => this.describeUnboundReason(...a),
        };
        return getTriggerBindingAudit.call(host);
    }

    // ── Registration ───────────────────────────────────────────────────────

    /**
     * Judge `definition` as {@link registerFlow} judges it under `name`, and
     * register nothing: canonicalize and parse it, then run every
     * registration check, throwing the first refusal. Returns the parsed
     * flow. Shared by {@link registerFlow} and {@link dryRun} ("a definition
     * registerFlow would refuse … throws what registerFlow throws for it"),
     * so the two cannot disagree about what registers.
     *
     * `incoming` is for a package's flow judged BEFORE its package registers
     * ({@link judgePackagedFlow}): what a check reads of the deployment, as the
     * install will leave it. Absent, the checks read the deployment as it is.
     */
    judgeFlowRegistration(name: string, definition: unknown, posture: ParsePosture, incoming?: IncomingPackagedFlow): { parsed: FlowParsed; findings: readonly AtRestFinding[] } {
        // One canonicalization policy, shared with the stored-row migration so
        // the two can never disagree about what "canonical" means (#4454).
        // Execution takes the parsed shape (schema defaults materialized).
        // [#39282] Under the caller's posture: `at-rest` arms a body already
        // published or stored past the rules of `AT_REST_TOLERATED_RULES`, with
        // its findings; `strict` refuses them, as every write door does.
        const { parsed, findings } = this.canonicalizeFlow(name, definition, { posture });

        // ADR-0018 §M1 — node types are validated against the live action
        // registry, but NOT here: the check moved to the moment the vocabulary
        // is closed (see the end of {@link registerFlow} and {@link
        // sealNodeTypeVocabulary}).

        // [#23317] Every registration check, in order, through the ONE list
        // the stored pass previews with ({@link registrationChecks}). The first
        // refusal is thrown, so a flow is refused exactly as before; a check
        // belongs in that list, never as a second call here, or the stored
        // pass would read a flow this method refuses as on protocol.
        for (const check of this.registrationChecks({ advisory: incoming === undefined, incoming })) {
            const refusal = check(name, parsed);
            if (refusal) throw new Error(refusal.message);
        }
        return { parsed, findings };
    }

    /** The body of `AutomationEngine#dryRun`; the method's docblock there is its contract. */
    dryRun(definition: unknown, options: FlowDryRunOptions): Promise<FlowDryRunResult> {
        const readUserGrantsResolver = () => this.userGrantsResolver;
        const host: DryRunHost = {
            logger: this.logger,
            nodeExecutors: this.nodeExecutors,
            userGrantsResolver: readUserGrantsResolver,
            judgeFlowRegistration: (...a) => this.judgeFlowRegistration(...a),
            resolveRunContext: (...a) => this.resolveRunContext(...a),
            seedRunVariables: (...a) => this.seedRunVariables(...a),
            evaluateCondition: (...a) => this.evaluateCondition(...a),
            evaluateValueEnvelope: (...a) => this.evaluateValueEnvelope(...a),
            validateNodeInputSchemas: (...a) => this.validateNodeInputSchemas(...a),
            isInputSchemaViolation,
            getActionDescriptor: (...a) => this.getActionDescriptor(...a),
            renderRefusalMessage: (...a) => this.renderRefusalMessage(...a),
            renderFlowTextSlot: (...a) => this.renderFlowTextSlot(...a),
            executeWithTimeout: (...a) => this.executeWithTimeout(...a),
            setNodeError: (...a) => this.setNodeError(...a),
        };
        // Called with no `options` object is a caller error the body reports
        // as the contract's first answer (a `TypeError` naming `userId`).
        return dryRunBody.call(host, definition, options ?? ({} as FlowDryRunOptions));
    }

    /**
     * The arm and the parse posture {@link registerFlow} reads `definition`
     * under — one reading, shared with {@link judgeFlowWrite}, so the judge
     * and the registration cannot disagree about either.
     */
    private registrationReading(
        definition: unknown,
        armedFrom: FlowContender | undefined,
        options: FlowRegistrationOptions,
    ): { arm: FlowContender; posture: ParsePosture } {
        const arm: FlowContender = armedFrom
            ?? (definition !== null && typeof definition === 'object' ? this.flowArms.get(definition) : undefined)
            ?? { source: 'runtime' };
        // [#39282] `strict` unless the caller says `at-rest` — or unless the
        // definition IS a parsed body this engine armed at rest (a door putting
        // back the definition it held, as the arm above is kept): that body is
        // put back as it was armed, never refused for what it was armed past.
        const heldAtRest = definition !== null && typeof definition === 'object' && this.flowAtRestFindings.has(definition);
        return { arm, posture: options.posture ?? (heldAtRest ? 'at-rest' : 'strict') };
    }

    /**
     * [#41942] The body of `AutomationEngine#judgeFlowWrite`, and its contract:
     * judge a write door's `definition` under `name` exactly as {@link registerFlow}
     * would — same arm, same parse posture, every registration check, then the
     * slot refusal — and REGISTER NOTHING: no version history row, no held body,
     * no trigger armed or re-armed, no subflow caller re-judged, no
     * unknown-node-type WARN. Returns the parsed flow; throws the first refusal
     * `registerFlow` would throw for it.
     *
     * For a door that must hear the engine's verdict before a save it cannot
     * undo, and hand the definition over only once that save succeeded: the
     * `/automation` update and clone doors judge, save, then register (ruling
     * 7853930438), so a definition the metadata store's publish gate refuses
     * was never live. Engine-local, not on the service contract — a door asks
     * for it as it asks for `getHeldFlow`.
     */
    judgeFlowWrite(name: string, definition: unknown): FlowParsed {
        const { arm, posture } = this.registrationReading(definition, undefined, {});
        // The two refusals {@link registerFlow} raises before it changes
        // anything, in its order: the definition's own, then the slot's.
        const { parsed } = this.judgeFlowRegistration(name, definition, posture);
        const slotRefusal = this.flowSlotPlacementRefusal(name, arm);
        if (slotRefusal) throw slotRefusal;
        return parsed;
    }

    /**
     * [#47696] The body of `AutomationEngine#judgePackagedFlow`, and its
     * contract: would {@link registerFlow} take `definition` under `name` once
     * the package that ships it is installed? Returns the parsed flow, or throws
     * what the registration would throw. REGISTERS NOTHING, also when it throws:
     * no held body, no history row, no trigger, no recorded refusal. A body in
     * a retired spelling logs its conversion notice, as at its registration;
     * the advisory findings are left to the registration.
     *
     * For the install door, which must hear the verdict before it writes. It is
     * {@link judgeFlowRegistration}, the registration's own judge, read as the
     * plugin arms a package's flow and ⛔ never as a write door's body
     * ({@link judgeFlowWrite}), which differs in three answers:
     *
     *  - the posture is `at-rest`: a body arms past `AT_REST_TOLERATED_RULES`;
     *  - the flow is a package's, so it may declare `defaultActive`, although
     *    the loader's set does not hold it yet; and it is placed in its
     *    package's own slot, where no name is refused;
     *  - a value envelope is typed with the object the install will leave.
     *    `objectFields` answers the `fields` of an object the install changes,
     *    `null` for one it takes away, and `undefined` for one it leaves as it
     *    is, which is then read from the deployment.
     *
     * A node type without an executor, a connector without credentials and a
     * subflow that is not there yet refuse no registration, so none is refused
     * here. `engine-judge-packaged-flow.test.ts` pins the parity.
     */
    judgePackagedFlow(name: string, definition: unknown, objectFields?: (objectName: string) => unknown): FlowParsed {
        const live = this.objectSchemaResolver;
        // Without a resolver the registration types nothing, so neither does this.
        const objectSchemaResolver: EngineCollaborators['objectSchemaResolver'] = live && ((objectName) => {
            const fields = objectFields?.(objectName);
            return fields === undefined ? live(objectName) : parseObjectFieldSchema(fields);
        });
        return this.judgeFlowRegistration(name, definition, 'at-rest', { objectSchemaResolver }).parsed;
    }

    /**
     * [#41942] What `FlowSlotsModule.placeFlowSlot` throws for `(name, arm)`,
     * read without placing anything — the mirror of that method's refusal
     * half, so {@link judgeFlowWrite} refuses every body `registerFlow` would
     * refuse at placement: E1, a name the resolver refuses for a caller with
     * no package (when the arm names no slot); and a body no package holds
     * over a name two slots hold (`PackageScopedNameRefusedError`, 409). The
     * placement's other steps refuse nothing. ⛔ Change the two together:
     * `engine-judge-flow-write.test.ts` pins their parity.
     */
    private flowSlotPlacementRefusal(name: string, arm: FlowContender): Error | undefined {
        const slots = this.readSlots();
        if (arm.holder === undefined) {
            const refusal = slots.flowNameRefusal(name, null);
            if (refusal) return new Error(refusal.message);
        }
        if (slots.flowArmHolder(name, arm) === undefined && slots.readFlowSlots().keysOf(name).length > 1) {
            return new PackageScopedNameRefusedError(slots.sharedFlowNameRefusal(name, null));
        }
        return undefined;
    }

    /**
     * The body held under `key` when registering `parsed` over it would repeat
     * the registration it has, else `undefined`. Everything a registration
     * records or arms from is one of these three:
     *
     *  - the definition as handed over, by its content checksum: what a run
     *    records as its version. Taken as text when the held body was
     *    registered, so a definition edited in place since still reads as
     *    changed. It leaves out the derived provenance stamps, so:
     *  - the parsed body, which carries those stamps, the schema defaults and
     *    what the conversions made of the definition;
     *  - the arm: where the body came from, and the slot it was given. A
     *    package's own body and a stored row can read the same, and the switch
     *    that governs them differs.
     *
     * Not compared, because each is asked again without a registration: the
     * node vocabulary and the object schemas (the caller judged `definition`
     * against them just now), what the arming gate reads
     * ({@link ExtensionsModule.keepFlowTrigger}), and the default a package
     * declares for a flow a stored override replaces
     * (`AutomationEngine#refreshPackagedFlowDefaults`, run by every re-sync).
     *
     * Neither compared nor asked again: what a trigger left armed read in its
     * own `start()`. For the schedule and time-relative triggers that is the
     * scheduled-work policy's `requiresActingOrganization` and `runOwnership`;
     * the arming gate reads only its `enabled`. Both follow the tenancy
     * posture, which a deployment sets before it starts, and the triggers read
     * them through a policy source of their own, so the engine's reading would
     * be no proof of theirs. A host resolver that does move them on a running
     * kernel reaches a kept flow the next time that flow is armed.
     *
     * The flows that call this one are not re-judged for it: nothing their gate
     * reads of it moved, and a re-sync asks each one's own gate in its turn.
     */
    private heldUnchanged(key: string, checksum: string | undefined, parsed: FlowParsed, arm: FlowContender): FlowParsed | undefined {
        const held = this.flows.get(key);
        if (held === undefined || checksum === undefined || this.flowChecksums.get(held) !== checksum) return undefined;
        const heldArm = this.flowArms.get(held);
        if (heldArm?.source !== arm.source || heldArm.packageId !== arm.packageId || heldArm.holder !== arm.holder) return undefined;
        return isDeepStrictEqual(parsed, held) ? held : undefined;
    }

    /** [#23316] The flow under `key` is held, so `name` is no longer refused — see {@link flowRefusals}. */
    private endFlowRefusal(name: string, key: string): void {
        if (this.loneSharedFlowKey(name) === undefined) this.flowRefusals.delete(name);
        this.flowRefusals.delete(key);
    }

    /** The body of `AutomationEngine#registerFlow`; the method's docblock there is its contract. */
    registerFlow(name: string, definition: unknown, armedFrom?: FlowContender, options: FlowRegistrationOptions = {}): FlowParsed {
        const { arm, posture } = this.registrationReading(definition, armedFrom, options);
        const { parsed, findings } = this.judgeFlowRegistration(name, definition, posture);

        // ADR-0018 §M1 — node types are validated against the live action
        // registry, but NOT here: the check moved to the moment the vocabulary
        // is closed (see the end of this method and {@link
        // sealNodeTypeVocabulary}). The protocol no longer gates `type` with a
        // closed enum; membership is checked at that seam instead, and stays
        // soft-fail — a flow authored against a currently-absent plugin must
        // still register, and executeNode() throws NO_EXECUTOR at run time.

        // [#23317] Every registration check, in order, through the ONE list
        // the stored pass previews with ({@link registrationChecks}). The first
        // refusal is thrown, so a flow is refused exactly as before; a check
        // belongs in that list, never as a second call here, or the stored
        // pass would read a flow this method refuses as on protocol.
        // [ADR-0150 D4, #31696] The slot the body is held in: its package's,
        // so two packages' flows of one name are both armed (the line #31677
        // Q1 drew, "arming neither", moves here). Every record below is filed
        // under the slot's key.
        const key = this.placeFlowSlot(name, arm);
        const checksum = flowContentChecksum(definition);

        const unchanged = options.keepUnchanged ? this.heldUnchanged(key, checksum, parsed, arm) : undefined;
        if (unchanged) {
            this.endFlowRefusal(name, key);
            this.keepFlowTrigger(key);
            return unchanged;
        }

        // Version history management
        const history = this.flowVersionHistory.get(key) ?? [];
        history.push({
            version: parsed.version,
            definition: parsed,
            createdAt: new Date().toISOString(),
        });
        this.flowVersionHistory.set(key, history);

        // [#28405] The identity of the body as handed over — the stored body,
        // for a flow the protocol serves — so it is the checksum the metadata
        // history keys this version by. See {@link SuspendedRun.flowChecksum}.
        if (checksum !== undefined) this.flowChecksums.set(parsed, checksum);
        this.flowSlots.noteBody(key, checksum);
        this.flowArms.set(parsed, arm);
        noteFlowBodyOwner(parsed, name, arm, this.readSlots);
        // [#39282] What an at-rest arming loaded the body past, keyed by the
        // parsed body as its arm is, so a replaced or withdrawn body takes its
        // findings with it; {@link getFlowRegistration} serves them. Said once
        // per arming at `warn`: the flow runs, and the sentence names the rule,
        // the node and the edge to rewrite before its next save refuses it.
        if (findings.length > 0) {
            this.flowAtRestFindings.set(parsed, findings);
            for (const finding of findings) {
                this.logger.warn(`[automation] [flow_at_rest_finding] flow '${key}': ${describeAtRestFinding(finding)}`, {
                    flow: key,
                    ruleId: finding.ruleId,
                    path: finding.path.map(String).join('.'),
                });
            }
        }
        warnStepRecordNames(this.logger, key, parsed);
        warnWaitingStepNames(this.logger, (type) => this.getActionDescriptor(type), key, parsed);
        this.flows.set(key, parsed);
        this.endFlowRefusal(name, key);
        // Enable/disable from the persisted deployment `status`. `obsolete`/`invalid`
        // flows are DISABLED (unbound + guarded in execute); `draft`/`active` — and
        // any legacy flow with no explicit status — stay enabled, so existing flows
        // are unaffected (zero regression). This is how the Studio's on/off switch
        // persists: it flips `status` active↔obsolete, applied on the next publish
        // rebind.
        //
        // [ADR-0126 §7.2] Recording the STATUS dimension is now all this does.
        // It used to also fold that dimension into the `flowEnabled` map and
        // then work to preserve the OTHER dimension living in the same map —
        // hence the old `wasStatusDisabled || !flowEnabled.has(name)` arm,
        // whose job was to re-enable on a status flip without clobbering a
        // runtime toggle. With the activation ledger holding the toggle
        // dimension separately ({@link EnablementModule.flowLedgerDisabled}) the two no longer
        // share a slot, so there is nothing to reconcile: a status flip moves
        // the status bit, a ledger flip moves the ledger bit, and
        // {@link EnablementModule.isFlowEnabled} composes them. That the reconciliation
        // DISAPPEARS rather than moving is the sign the two were always
        // distinct facts crammed into one map.
        const flowStatus = (parsed as { status?: string }).status;
        this.flowStatusDisabled.set(key, flowStatus === 'obsolete' || flowStatus === 'invalid');
        this.logger.info(`Flow registered: ${key} (version ${parsed.version})`);

        // ADR-0018 §M1 node-type check, inline — but ONLY once the vocabulary
        // is closed (#4771). During boot the registry is still filling up
        // (plugins contribute executors from their own init()/start(), which
        // runs after the flow pull), so a verdict here would judge a world that
        // has not finished forming — that is what warned about every showcase
        // `approval` flow 0.8s before the `approval` executor existed. The
        // authoritative boot pass runs in sealNodeTypeVocabulary(); after it,
        // every later registration (Studio publish, dev reload, a runtime
        // registerFlow) IS against a complete vocabulary, so it warns at once.
        // Placed after the enable/disable resolution above so it can honor the
        // same "a flow that cannot run cannot fail" rule as the audit.
        if (this.nodeTypeVocabularySealed && this.isFlowEnabled(key)) {
            const known = this.knownNodeTypes();
            const unknownTypes = this.unknownNodeTypes(parsed, known);
            if (unknownTypes.length > 0) {
                this.warnUnknownNodeTypes({ flowName: key, unknownTypes, knownTypes: [...known] });
            }
        }

        // Re-bind in case the definition changed its trigger, then (re)activate.
        // [ADR-0126 §7.2] A disabled flow — ledger or status — is NOT re-armed
        // here, which is what makes the unbind survive a republish and a
        // restart: the boot pull re-registers every flow, so a hydrated ledger
        // row has to be able to keep a trigger unbound through exactly this
        // path. The refusal is `activateFlowTrigger`'s own enablement gate,
        // the one every arming path shares — ⛔ not re-asked here, where a
        // caller-side check once stood alone and `registerTrigger` had none.
        this.deactivateFlowTrigger(key);
        this.activateFlowTrigger(key);
        // [#20725, ADR-0126 §7.3] And the flows that call THIS one: a subflow
        // republished `obsolete` disarms its packaged callers, republished
        // `active` re-arms the ones the gate declined — both through the gate.
        this.rejudgeSubflowCallers(key);

        // #12206 (Option A) — hand the caller the canonicalized flow this
        // registration stored: the same object `this.flows` now holds and
        // {@link getFlow} answers. The `/automation` write doors relay it, so
        // a write answers the shape the subsequent read serves.
        return parsed;
    }

    /** The body of `AutomationEngine#unregisterFlow`; the method's docblock there is its contract. */
    unregisterFlow(name: string): void {
        // The body lives in ./flow-definitions.ts (#25222).
        const host: ThisParameterType<typeof unregisterFlow> = {
            flows: this.flows,
            isPackagedFlow: (...a) => this.isPackagedFlow(...a),
            packagedSubflowCallers: (...a) => this.packagedSubflowCallers(...a),
            refuseUnderReachingCallers: (...a) => this.refuseUnderReachingCallers(...a),
            withdrawFlow: (...a) => this.withdrawFlowKey(...a),
        };
        const key = this.bareFlowKey(name);
        if (key !== undefined) unregisterFlow.call(host, key);
    }

    /** The body of `AutomationEngine#withdrawFlow`; the method's docblock there is its contract. */
    withdrawFlow(name: string): void {
        // [#31696] A bare name two slots hold is refused; one slot is
        // withdrawn by {@link withdrawFlowSlot}.
        const key = this.bareFlowKey(name);
        if (key !== undefined) this.withdrawFlowKey(key);
    }

    /** The body of `AutomationEngine#withdrawFlowSlot`; the method's docblock there is its contract. */
    withdrawFlowSlot(packageId: string | null, name: string): void {
        const key = this.flowSlots.keyOf(name, packageId);
        if (key !== undefined) this.withdrawFlowKey(key);
    }

    private withdrawFlowKey(name: string): void {
        this.forgetSharedSlot(name);
        // The body lives in ./flow-definitions.ts (#25222).
        const host: ThisParameterType<typeof withdrawFlow> = {
            deactivateFlowTrigger: (...a) => this.deactivateFlowTrigger(...a),
            flows: this.flows,
            flowStatusDisabled: this.flowStatusDisabled,
            flowVersionHistory: this.flowVersionHistory,
            forgetFlow: (...a) => this.forgetFlow(...a),
            flowRefusals: this.flowRefusals,
            logger: this.logger,
        };
        withdrawFlow.call(host, name);
        // [#31696] The slot goes with its flow; a name left with one slot
        // files it under the bare name again. [#33893] Not while the registry
        // still holds the name under a disabled package (the re-sync of a
        // disable withdraws its slot): the served holder keeps its key and
        // its binding (amendment 7). The slot table is the slot module's,
        // so it removes the slot and moves the records itself (#38905 item 8).
        this.withdrawSlot(name);
    }

    /** The body of `AutomationEngine#recordFlowRefusal`; the method's docblock there is its contract. */
    recordFlowRefusal(name: string, error: unknown): void {
        // The body lives in ./flow-definitions.ts (#25222).
        // [M1] Recorded beside a lone slot of a name the registry holds twice
        // (another package's body), and that slot leaves its trigger.
        const lone = this.loneSharedFlowKey(name);
        const host: ThisParameterType<typeof recordFlowRefusal> = {
            flows: lone === undefined ? this.flows : new Map(),
            flowRefusals: this.flowRefusals,
        };
        recordFlowRefusal.call(host, name, error);
        if (lone !== undefined) this.deactivateFlowTrigger(lone);
        // [#33893] A lone slot under its qualified key was armed while the
        // co-holder was not yet registered; asked again, it takes the decline
        // and says it.
        if (lone !== undefined && lone !== name) this.activateFlowTrigger(lone);
    }

    /** The body of `AutomationEngine#getFlowRegistration`; the method's docblock there is its contract. */
    getFlowRegistration(name: string): FlowRegistration {
        // [#31696] Registered while any slot holds the name. A slot key is
        // no flow's name.
        if (isSlotKeySpelling(name)) return { state: 'unregistered' };
        const refusal = this.flowRefusals.get(name);
        const lone = refusal !== undefined && this.loneSharedFlowKey(name) !== undefined;
        if (!lone && (this.flows.has(name) || this.flowSlots.keysOf(name).length > 0)) {
            // [#39282] …with what an at-rest arming loaded each held body past.
            const atRestFindings = [...new Set([name, ...this.flowSlots.keysOf(name)])]
                .flatMap((key) => {
                    const held = this.flows.get(key);
                    return held ? this.flowAtRestFindings.get(held) ?? [] : [];
                })
                // A flow's parse raises only the flow rules of the set.
                .flatMap(({ ruleId, ...finding }) =>
                    ruleId === FLOW_SEQUENTIAL_PAUSE_RULE_ID || ruleId === FLOW_CONCURRENT_PAUSE_RULE_ID
                    || ruleId === APPROVER_ORGANIZATION_RULE_ID
                        ? [{
                            ruleId,
                            path: finding.path.map(String).join('.'),
                            message: describeAtRestFinding({ ruleId, ...finding }),
                        }]
                        : []);
            return atRestFindings.length > 0 ? { state: 'registered', atRestFindings } : { state: 'registered' };
        }
        return refusal ? { state: 'refused', reason: { ...refusal } } : { state: 'unregistered' };
    }

    /** The body of `AutomationEngine#recordFlowShadowing`; the method's docblock there is its contract. */
    recordFlowShadowing(record: FlowShadowingRecord): void {
        if (!record.shadowed.length) return;
        // [#31696] Filed under the armed contender's slot.
        const holder = record.armed.holder ?? (record.armed.source === 'package' ? record.armed.packageId : undefined);
        const keys = this.flowSlots.keysOf(record.name);
        const key = (holder !== undefined ? this.flowSlots.keyOf(record.name, holder) : undefined)
            ?? (keys.length === 1 ? keys[0] : record.name);
        this.flowShadowing.set(key, record);
    }

    /** The body of `AutomationEngine#getShadowedFlows`; the method's docblock there is its contract. */
    getShadowedFlows(): FlowShadowingRecord[] {
        return [...this.flowShadowing.values()];
    }

    /** The body of `AutomationEngine#listFlows`; the method's docblock there is its contract. */
    async listFlows(): Promise<string[]> {
        return [...this.flows.keys()].map((key) => this.flowSlotName(key));
    }

    /** The body of `AutomationEngine#getFlow`; the method's docblock there is its contract. */
    async getFlow(name: string): Promise<FlowParsed | null> {
        const key = this.servedBareFlowKey(name);
        return key === undefined ? null : this.flows.get(key) ?? null;
    }

    /** The body of `AutomationEngine#getRunFlow`; the method's docblock there is its contract. */
    getRunFlow(context: AutomationContext | undefined): FlowParsed | null {
        const key = this.flowKeyOfRun(context);
        return key === undefined ? null : this.flows.get(key) ?? null;
    }

    /** The body of `AutomationEngine#flowKeyOfRun`; the method's docblock there is its contract. */
    flowKeyOfRun(context: AutomationContext | undefined): string | undefined {
        const key = flowRunKey(context);
        if (key === undefined || this.flows.has(key)) return key;
        const name = (context as { flowName?: unknown } | undefined)?.flowName;
        if (typeof name !== 'string') return key;
        return this.flowSlots.keyOf(name, flowRunPackage(context) ?? null) ?? key;
    }

    /** The body of `AutomationEngine#getFlowSlot`; the method's docblock there is its contract. */
    getFlowSlot(packageId: string | null, name: string): FlowParsed | null {
        const key = this.flowSlots.keyOf(name, packageId);
        return key === undefined ? null : this.flows.get(key) ?? null;
    }

    /** The body of `AutomationEngine#getHeldFlow`; the method's docblock there is its contract. */
    getHeldFlow(name: string): FlowParsed | null {
        const key = this.bareFlowKey(name);
        return key === undefined ? null : this.flows.get(key) ?? null;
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
     *
     * `incoming` ({@link judgePackagedFlow}): the same list over a package's flow
     * that is not registered yet, with the objects as its install leaves them.
     */
    registrationChecks(
        { advisory, incoming }: { advisory: boolean; incoming?: IncomingPackagedFlow },
    ): ReadonlyArray<(flowName: string, flow: FlowParsed) => RegistrationCheckRefusal | undefined> {
        // The body lives in ./flow-registration-checks.ts (#25222).
        const host: ThisParameterType<typeof registrationChecks> = {
            validateNodeConfigKeys: (...a) => this.validateNodeConfigKeys(...a),
            validateDecisionModes: (...a) => this.validateDecisionModes(...a),
            validateFlowExpressions: (name, flow, options) => this.validateFlowExpressions(name, flow, incoming ? { ...options, incoming } : options),
            validateApiTriggerSecret: (...a) => this.validateApiTriggerSecret(...a),
            // A flow its package is about to ship is packaged, though no loader's set holds it yet.
            refuseUnpackagedDefaultActive: (...a) => (incoming ? undefined : this.refuseUnpackagedDefaultActive(...a)),
        };
        return registrationChecks.call(host, { advisory });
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
     * family it fails (#34451, {@link valueEnvelopeRefusals}) is thrown — in
     * both modes, so the stored pass previews it. Any other flow's envelopes
     * are judged untyped, as before. `advisory: false` skips the advisory pass: the stored pass
     * previews refusals ({@link registrationCheckRefusals}), and an advisory
     * finding is none.
     *
     * [#23317] The refusal is returned, not thrown: `registerFlow` throws it.
     * Each failure is recorded with its site, so the stored pass lists it
     * where the author wrote it.
     */
    validateFlowExpressions(
        flowName: string,
        flow: FlowParsed,
        { advisory, incoming }: { advisory: boolean; incoming?: IncomingPackagedFlow },
    ): RegistrationCheckRefusal | undefined {
        // The body lives in ./flow-registration-checks.ts (#25222).
        const host: ThisParameterType<typeof validateFlowExpressions> = {
            logger: this.logger,
            objectSchemaResolver: incoming ? incoming.objectSchemaResolver : this.objectSchemaResolver,
            valueEnvelopeRefusals: (...a) => this.valueEnvelopeRefusals(...a),
            deriveTriggerBinding: (...a) => this.deriveTriggerBinding(...a),
        };
        return validateFlowExpressions.call(host, flowName, flow, { advisory });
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
    validateNodeInputSchemas(flow: FlowParsed, _variables: Map<string, unknown>): void {
        for (const node of flow.nodes) {
            if (node.inputSchema && node.config) {
                for (const [paramName, paramDef] of Object.entries(node.inputSchema)) {
                    if (paramDef.required && !(paramName in (node.config as Record<string, unknown>))) {
                        throw new InputSchemaViolationError(
                            `Node '${node.id}' missing required input parameter '${paramName}'`,
                        );
                    }
                    const value = (node.config as Record<string, unknown>)[paramName];
                    if (value !== undefined) {
                        const actualType = this.getValueType(value);
                        if (actualType !== paramDef.type) {
                            throw new InputSchemaViolationError(
                                `Node '${node.id}' parameter '${paramName}' expected type '${paramDef.type}' but got '${actualType}'`,
                            );
                        }
                    }
                }
            }
        }
    }

    /** The body of `AutomationEngine#getFlowVersionHistory`; the method's docblock there is its contract. */
    getFlowVersionHistory(name: string): Array<{ version: number; definition: FlowParsed; createdAt: string }> {
        const key = this.bareFlowKey(name);
        return key === undefined ? [] : this.flowVersionHistory.get(key) ?? [];
    }

    /** The body of `AutomationEngine#rollbackFlow`; the method's docblock there is its contract. */
    rollbackFlow(name: string, version: number): void {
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

    /**
     * {@link canonicalizeStoredFlow}'s pass without the registration checks:
     * convert, parse, and refuse what the parse, the cycle check and the
     * region validator refuse. {@link registerFlow} calls this and then runs
     * the checks itself, so registration judges a flow once. `includeRetired`
     * is {@link canonicalizeStoredFlow}'s, and only that method passes it.
     * [#39282] `posture` is REQUIRED (`FlowCanonicalizeOptions`): `at-rest` for
     * a body already published or stored, `strict` for one being written.
     */
    canonicalizeFlow(name: string, definition: unknown, options: FlowCanonicalizeOptions): {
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
     * [#28405] The content identity of a body this engine executes, or
     * `undefined` for one whose source could not be hashed. See
     * {@link SuspendedRun.flowChecksum}.
     */
    flowChecksumOf(flow: FlowParsed): string | undefined {
        return this.flowChecksums.get(flow);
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
    registrationCheckRefusals(flowName: string, flow: FlowParsed): RegistrationCheckRefusal[] {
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
    validateDecisionModes(flowName: string, flow: FlowParsed): RegistrationCheckRefusal | undefined {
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
    validateApiTriggerSecret(flowName: string, flow: FlowParsed): RegistrationCheckRefusal | undefined {
        // The body lives in ./flow-registration-checks.ts (#25222).
        const host: ThisParameterType<typeof validateApiTriggerSecret> = {
            deriveTriggerBinding: (...a) => this.deriveTriggerBinding(...a),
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
    collectUndeclaredConfigKeys(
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
    detectCycles(flow: FlowParsed): void {
        // The body lives in ./flow-registration-checks.ts (#25222).
        detectCycles(flow);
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
    setNodeError(variables: Map<string, unknown>, nodeId: string, message: string): void {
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
    renderRefusalMessage(
        flowName: string,
        nodeId: string,
        authored: string | undefined,
        variables: Map<string, unknown>,
        context: AutomationContext,
    ): string | undefined {
        // The body lives in ./node-text-rendering.ts (#25222).
        const host: ThisParameterType<typeof renderRefusalMessage> = {
            logger: this.logger,
            renderFlowTextSlot: (...a) => this.renderFlowTextSlot(...a),
        };
        return renderRefusalMessage.call(host, flowName, nodeId, authored, variables, context);
    }
}
