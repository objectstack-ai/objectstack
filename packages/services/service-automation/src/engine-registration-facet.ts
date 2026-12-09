// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38667] Flow registration: judging, registering, withdrawing and refusing a flow, shadowing, reading flows back, and the registration-time checks: the bodies of
 * `judgeFlowRegistration`, `dryRun`, `registerFlow`, `unregisterFlow`,
 * `withdrawFlow`, `withdrawFlowSlot`, `withdrawFlowKey`, `recordFlowRefusal`,
 * `getFlowRegistration`, `recordFlowShadowing`, `getShadowedFlows`,
 * `listFlows`, `getFlow`, `getRunFlow`, `flowKeyOfRun`, `getFlowSlot`,
 * `getHeldFlow`, `registrationChecks`, `validateFlowExpressions`,
 * `getValueType`, `validateNodeInputSchemas`
 * moved out of `engine.ts` whole, and `getFlowVersionHistory` and
 * `rollbackFlow`, which read only the version history this facet's
 * registrations write, moved here from the retired enablement facet
 * (#38905 item 7).
 *
 * A MOVE, not a redesign. {@link RegistrationFacet} is a stateless facet of
 * `AutomationEngine`: each static method of it is the body of the
 * `AutomationEngine` method of the same name exactly as it stood, not
 * re-indented, not formatted, not edited, with a `this` parameter added when
 * the body reads the engine. The method stays on the class as a one-call stub
 * with its signature, so the published declaration, an instance spy and a
 * subclass override are what they were. A public method keeps its docblock on
 * the class, the contract; a private method's docblock moved here with its
 * body. The state stays on `AutomationEngine`.
 *
 * The bodies reach the engine through {@link RegistrationHost}: exactly the
 * `AutomationEngine` members they read, private ones included. Every stub
 * hands its body, by a `.call`, the same host: `registrationHost` in
 * `engine-facet-hosts.ts`, built once per engine by the class's static block.
 * Methods go as closures that call them on the engine at call time, so a spy
 * or a subclass override is still the one reached; fields go as getters, read
 * when the body reads them, and a field a body assigns also goes with a setter
 * that assigns it on the engine.
 *
 * The module imports `engine.ts` for types only, so the two modules form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import type { AtRestFinding, FlowParsed, ParsePosture } from '@objectstack/spec/automation';
import { describeAtRestFinding } from '@objectstack/spec/automation';
import type { AutomationContext, FlowDryRunOptions, FlowDryRunResult } from '@objectstack/spec/contracts';
import type { FlowRegistration } from '@objectstack/spec/api';
import { flowContentChecksum } from './flow-identity.js';
import {
    registrationChecks,
    validateFlowExpressions,
    type RegistrationCheckRefusal,
} from './flow-registration-checks.js';
import { dryRun as dryRunBody, type DryRunHost } from './dry-run.js';
import { unregisterFlow, recordFlowRefusal, withdrawFlow, rollbackFlow } from './flow-definitions.js';
import { flowRunKey, flowRunPackage, isSlotKeySpelling } from './flow-slots.js';
import { InputSchemaViolationError, isInputSchemaViolation } from './engine-signals.js';
import type { FlowContender, FlowShadowingRecord } from './engine-registration.js';
import type { FlowRegistrationOptions } from './flow-definitions.js';
import type { AutomationEngine } from './engine.js';
import type { ExtensionsModule } from './engine-extensions.js';
import type { RunModule } from './engine-run.js';
import type { FlowEvaluation } from './engine-evaluation.js';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { EnablementModule } from './engine-enablement.js';

/**
 * The `AutomationEngine` members the bodies of {@link RegistrationFacet} read — every one
 * of them, and no other. Each is typed AS the member it reads (an indexed
 * access on its class), so a change to a member's signature is a change here
 * too: an engine member is typed off `AutomationEngine`, and a member the
 * extension registries own (#38905 item 3) is typed off `ExtensionsModule`:
 * the registry's executors and its seal flag as what its two read accessors
 * answer, and trigger arming, disarming and binding as its methods. The timed
 * executor call is typed off `RunModule` (#38905 item 4); the evaluation
 * members (the run context and variables, the value type, the envelope
 * refusals and evaluation, the text slot) off `FlowEvaluation`, and the
 * object-schema and user-grants resolvers off the engine's collaborators
 * holder (#38905 item 6). `evaluateCondition` stays typed off the engine,
 * whose member the host reaches. The enablement members (the gate, the
 * subflow-caller scan and refusal, the re-judging of callers and dropping a
 * withdrawn flow's records) are typed off `EnablementModule` (#38905 item 7).
 * `readonly` members are the getters; the others are fields a body assigns.
 */
export interface RegistrationHost {
    readonly activateFlowTrigger: ExtensionsModule['activateFlowTrigger'];
    readonly bareFlowKey: AutomationEngine['bareFlowKey'];
    readonly canonicalizeFlow: AutomationEngine['canonicalizeFlow'];
    readonly deactivateFlowTrigger: ExtensionsModule['deactivateFlowTrigger'];
    readonly deriveTriggerBinding: ExtensionsModule['deriveTriggerBinding'];
    readonly evaluateCondition: AutomationEngine['evaluateCondition'];
    readonly evaluateValueEnvelope: FlowEvaluation['evaluateValueEnvelope'];
    readonly forgetFlow: EnablementModule['forgetFlow'];
    readonly executeWithTimeout: RunModule['executeWithTimeout'];
    readonly flowArms: AutomationEngine['flowArms'];
    readonly flowAtRestFindings: AutomationEngine['flowAtRestFindings'];
    readonly flowChecksums: AutomationEngine['flowChecksums'];
    readonly flowKeyOfRun: AutomationEngine['flowKeyOfRun'];
    readonly flowRefusals: AutomationEngine['flowRefusals'];
    readonly flowShadowing: AutomationEngine['flowShadowing'];
    readonly flowSlotName: AutomationEngine['flowSlotName'];
    readonly flowSlots: AutomationEngine['flowSlots'];
    readonly flowStatusDisabled: AutomationEngine['flowStatusDisabled'];
    readonly flowVersionHistory: AutomationEngine['flowVersionHistory'];
    readonly flows: AutomationEngine['flows'];
    readonly getActionDescriptor: AutomationEngine['getActionDescriptor'];
    readonly getValueType: FlowEvaluation['getValueType'];
    readonly isFlowEnabled: EnablementModule['isFlowEnabled'];
    readonly isPackagedFlow: AutomationEngine['isPackagedFlow'];
    readonly judgeFlowRegistration: AutomationEngine['judgeFlowRegistration'];
    readonly knownNodeTypes: ExtensionsModule['knownNodeTypes'];
    readonly logger: AutomationEngine['logger'];
    readonly loneSharedFlowKey: AutomationEngine['loneSharedFlowKey'];
    readonly moveFlowRecords: AutomationEngine['moveFlowRecords'];
    readonly nodeExecutors: ReturnType<ExtensionsModule['readNodeExecutors']>;
    readonly nodeTypeVocabularySealed: ReturnType<ExtensionsModule['isNodeTypeVocabularySealed']>;
    readonly objectSchemaResolver: EngineCollaborators['objectSchemaResolver'];
    readonly packagedSubflowCallers: EnablementModule['packagedSubflowCallers'];
    readonly placeFlowSlot: AutomationEngine['placeFlowSlot'];
    readonly refuseUnderReachingCallers: EnablementModule['refuseUnderReachingCallers'];
    readonly refuseUnpackagedDefaultActive: AutomationEngine['refuseUnpackagedDefaultActive'];
    readonly registrationChecks: AutomationEngine['registrationChecks'];
    readonly rejudgeSubflowCallers: EnablementModule['rejudgeSubflowCallers'];
    readonly renderFlowTextSlot: FlowEvaluation['renderFlowTextSlot'];
    readonly renderRefusalMessage: AutomationEngine['renderRefusalMessage'];
    readonly resolveRunContext: FlowEvaluation['resolveRunContext'];
    readonly seedRunVariables: FlowEvaluation['seedRunVariables'];
    readonly servedBareFlowKey: AutomationEngine['servedBareFlowKey'];
    readonly setNodeError: AutomationEngine['setNodeError'];
    readonly sharedSlotTriggerWarned: AutomationEngine['sharedSlotTriggerWarned'];
    readonly unknownNodeTypes: ExtensionsModule['unknownNodeTypes'];
    readonly userGrantsResolver: EngineCollaborators['userGrantsResolver'];
    readonly validateApiTriggerSecret: AutomationEngine['validateApiTriggerSecret'];
    readonly validateDecisionModes: AutomationEngine['validateDecisionModes'];
    readonly validateFlowExpressions: AutomationEngine['validateFlowExpressions'];
    readonly validateNodeConfigKeys: ExtensionsModule['validateNodeConfigKeys'];
    readonly validateNodeInputSchemas: AutomationEngine['validateNodeInputSchemas'];
    readonly valueEnvelopeRefusals: FlowEvaluation['valueEnvelopeRefusals'];
    readonly warnUnknownNodeTypes: ExtensionsModule['warnUnknownNodeTypes'];
    readonly withdrawFlowKey: AutomationEngine['withdrawFlowKey'];
}

/** The bodies of the "Flow registration" members of `AutomationEngine`: a stateless facet, called by the class's stubs. */
export class RegistrationFacet {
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
    static judgeFlowRegistration(this: Pick<RegistrationHost, 'canonicalizeFlow' | 'registrationChecks'>, name: string, definition: unknown, posture: ParsePosture): { parsed: FlowParsed; findings: readonly AtRestFinding[] } {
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
        for (const check of this.registrationChecks({ advisory: true })) {
            const refusal = check(name, parsed);
            if (refusal) throw new Error(refusal.message);
        }
        return { parsed, findings };
    }

    /** The body of `AutomationEngine#dryRun`; the method's docblock there is its contract. */
    static dryRun(this: Pick<RegistrationHost, 'evaluateCondition' | 'evaluateValueEnvelope' | 'executeWithTimeout' | 'getActionDescriptor' | 'judgeFlowRegistration' | 'logger' | 'nodeExecutors' | 'renderFlowTextSlot' | 'renderRefusalMessage' | 'resolveRunContext' | 'seedRunVariables' | 'setNodeError' | 'userGrantsResolver' | 'validateNodeInputSchemas'>, definition: unknown, options: FlowDryRunOptions): Promise<FlowDryRunResult> {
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

    /** The body of `AutomationEngine#registerFlow`; the method's docblock there is its contract. */
    static registerFlow(this: Pick<RegistrationHost, 'activateFlowTrigger' | 'deactivateFlowTrigger' | 'flowArms' | 'flowAtRestFindings' | 'flowChecksums' | 'flowRefusals' | 'flowStatusDisabled' | 'flowVersionHistory' | 'flows' | 'isFlowEnabled' | 'judgeFlowRegistration' | 'knownNodeTypes' | 'logger' | 'loneSharedFlowKey' | 'nodeTypeVocabularySealed' | 'placeFlowSlot' | 'rejudgeSubflowCallers' | 'unknownNodeTypes' | 'warnUnknownNodeTypes'>, name: string, definition: unknown, armedFrom?: FlowContender, options: FlowRegistrationOptions = {}): FlowParsed {
        const arm: FlowContender = armedFrom
            ?? (definition !== null && typeof definition === 'object' ? this.flowArms.get(definition) : undefined)
            ?? { source: 'runtime' };
        // [#39282] `strict` unless the caller says `at-rest` — or unless the
        // definition IS a parsed body this engine armed at rest (a door putting
        // back the definition it held, as the arm above is kept): that body is
        // put back as it was armed, never refused for what it was armed past.
        const heldAtRest = definition !== null && typeof definition === 'object' && this.flowAtRestFindings.has(definition);
        const { parsed, findings } = this.judgeFlowRegistration(
            name, definition, options.posture ?? (heldAtRest ? 'at-rest' : 'strict'),
        );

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
        const checksum = flowContentChecksum(definition);
        if (checksum !== undefined) this.flowChecksums.set(parsed, checksum);
        this.flowArms.set(parsed, arm);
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
        this.flows.set(key, parsed);
        // [#23316] Held now, so no longer refused — see {@link flowRefusals}.
        if (this.loneSharedFlowKey(name) === undefined) this.flowRefusals.delete(name);
        this.flowRefusals.delete(key);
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
    static unregisterFlow(this: Pick<RegistrationHost, 'bareFlowKey' | 'flows' | 'isPackagedFlow' | 'packagedSubflowCallers' | 'refuseUnderReachingCallers' | 'withdrawFlowKey'>, name: string): void {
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
    static withdrawFlow(this: Pick<RegistrationHost, 'bareFlowKey' | 'withdrawFlowKey'>, name: string): void {
        // [#31696] A bare name two slots hold is refused; one slot is
        // withdrawn by {@link withdrawFlowSlot}.
        const key = this.bareFlowKey(name);
        if (key !== undefined) this.withdrawFlowKey(key);
    }

    /** The body of `AutomationEngine#withdrawFlowSlot`; the method's docblock there is its contract. */
    static withdrawFlowSlot(this: Pick<RegistrationHost, 'flowSlots' | 'withdrawFlowKey'>, packageId: string | null, name: string): void {
        const key = this.flowSlots.keyOf(name, packageId);
        if (key !== undefined) this.withdrawFlowKey(key);
    }

    static withdrawFlowKey(this: Pick<RegistrationHost, 'deactivateFlowTrigger' | 'flowRefusals' | 'flowSlots' | 'flowStatusDisabled' | 'flowVersionHistory' | 'flows' | 'forgetFlow' | 'logger' | 'moveFlowRecords' | 'sharedSlotTriggerWarned'>, name: string): void {
        this.sharedSlotTriggerWarned.delete(name);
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
        // its binding (amendment 7).
        this.moveFlowRecords(this.flowSlots.remove(name));
    }

    /** The body of `AutomationEngine#recordFlowRefusal`; the method's docblock there is its contract. */
    static recordFlowRefusal(this: Pick<RegistrationHost, 'activateFlowTrigger' | 'deactivateFlowTrigger' | 'flowRefusals' | 'flows' | 'loneSharedFlowKey'>, name: string, error: unknown): void {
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
    static getFlowRegistration(this: Pick<RegistrationHost, 'flowAtRestFindings' | 'flowRefusals' | 'flowSlots' | 'flows' | 'loneSharedFlowKey'>, name: string): FlowRegistration {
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
                .map((finding) => ({
                    ruleId: finding.ruleId,
                    path: finding.path.map(String).join('.'),
                    message: describeAtRestFinding(finding),
                }));
            return atRestFindings.length > 0 ? { state: 'registered', atRestFindings } : { state: 'registered' };
        }
        return refusal ? { state: 'refused', reason: { ...refusal } } : { state: 'unregistered' };
    }

    /** The body of `AutomationEngine#recordFlowShadowing`; the method's docblock there is its contract. */
    static recordFlowShadowing(this: Pick<RegistrationHost, 'flowShadowing' | 'flowSlots'>, record: FlowShadowingRecord): void {
        if (!record.shadowed.length) return;
        // [#31696] Filed under the armed contender's slot.
        const holder = record.armed.holder ?? (record.armed.source === 'package' ? record.armed.packageId : undefined);
        const keys = this.flowSlots.keysOf(record.name);
        const key = (holder !== undefined ? this.flowSlots.keyOf(record.name, holder) : undefined)
            ?? (keys.length === 1 ? keys[0] : record.name);
        this.flowShadowing.set(key, record);
    }

    /** The body of `AutomationEngine#getShadowedFlows`; the method's docblock there is its contract. */
    static getShadowedFlows(this: Pick<RegistrationHost, 'flowShadowing'>): FlowShadowingRecord[] {
        return [...this.flowShadowing.values()];
    }

    /** The body of `AutomationEngine#listFlows`; the method's docblock there is its contract. */
    static async listFlows(this: Pick<RegistrationHost, 'flowSlotName' | 'flows'>): Promise<string[]> {
        return [...this.flows.keys()].map((key) => this.flowSlotName(key));
    }

    /** The body of `AutomationEngine#getFlow`; the method's docblock there is its contract. */
    static async getFlow(this: Pick<RegistrationHost, 'flows' | 'servedBareFlowKey'>, name: string): Promise<FlowParsed | null> {
        const key = this.servedBareFlowKey(name);
        return key === undefined ? null : this.flows.get(key) ?? null;
    }

    /** The body of `AutomationEngine#getRunFlow`; the method's docblock there is its contract. */
    static getRunFlow(this: Pick<RegistrationHost, 'flowKeyOfRun' | 'flows'>, context: AutomationContext | undefined): FlowParsed | null {
        const key = this.flowKeyOfRun(context);
        return key === undefined ? null : this.flows.get(key) ?? null;
    }

    /** The body of `AutomationEngine#flowKeyOfRun`; the method's docblock there is its contract. */
    static flowKeyOfRun(this: Pick<RegistrationHost, 'flowSlots' | 'flows'>, context: AutomationContext | undefined): string | undefined {
        const key = flowRunKey(context);
        if (key === undefined || this.flows.has(key)) return key;
        const name = (context as { flowName?: unknown } | undefined)?.flowName;
        if (typeof name !== 'string') return key;
        return this.flowSlots.keyOf(name, flowRunPackage(context) ?? null) ?? key;
    }

    /** The body of `AutomationEngine#getFlowSlot`; the method's docblock there is its contract. */
    static getFlowSlot(this: Pick<RegistrationHost, 'flowSlots' | 'flows'>, packageId: string | null, name: string): FlowParsed | null {
        const key = this.flowSlots.keyOf(name, packageId);
        return key === undefined ? null : this.flows.get(key) ?? null;
    }

    /** The body of `AutomationEngine#getHeldFlow`; the method's docblock there is its contract. */
    static getHeldFlow(this: Pick<RegistrationHost, 'bareFlowKey' | 'flows'>, name: string): FlowParsed | null {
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
     */
    static registrationChecks(
        this: Pick<RegistrationHost, 'refuseUnpackagedDefaultActive' | 'validateApiTriggerSecret' | 'validateDecisionModes' | 'validateFlowExpressions' | 'validateNodeConfigKeys'>,
        { advisory }: { advisory: boolean },
    ): ReadonlyArray<(flowName: string, flow: FlowParsed) => RegistrationCheckRefusal | undefined> {
        // The body lives in ./flow-registration-checks.ts (#25222).
        const host: ThisParameterType<typeof registrationChecks> = {
            validateNodeConfigKeys: (...a) => this.validateNodeConfigKeys(...a),
            validateDecisionModes: (...a) => this.validateDecisionModes(...a),
            validateFlowExpressions: (...a) => this.validateFlowExpressions(...a),
            validateApiTriggerSecret: (...a) => this.validateApiTriggerSecret(...a),
            refuseUnpackagedDefaultActive: (...a) => this.refuseUnpackagedDefaultActive(...a),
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
    static validateFlowExpressions(
        this: Pick<RegistrationHost, 'deriveTriggerBinding' | 'logger' | 'objectSchemaResolver' | 'valueEnvelopeRefusals'>,
        flowName: string,
        flow: FlowParsed,
        { advisory }: { advisory: boolean },
    ): RegistrationCheckRefusal | undefined {
        // The body lives in ./flow-registration-checks.ts (#25222).
        const host: ThisParameterType<typeof validateFlowExpressions> = {
            logger: this.logger,
            objectSchemaResolver: this.objectSchemaResolver,
            valueEnvelopeRefusals: (...a) => this.valueEnvelopeRefusals(...a),
            deriveTriggerBinding: (...a) => this.deriveTriggerBinding(...a),
        };
        return validateFlowExpressions.call(host, flowName, flow, { advisory });
    }

    /**
     * Get the runtime type name of a value for schema validation.
     */
    static getValueType(value: unknown): string {
        if (Array.isArray(value)) return 'array';
        if (typeof value === 'object' && value !== null) return 'object';
        return typeof value;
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
    static validateNodeInputSchemas(this: Pick<RegistrationHost, 'getValueType'>, flow: FlowParsed, _variables: Map<string, unknown>): void {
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
    static getFlowVersionHistory(this: Pick<RegistrationHost, 'bareFlowKey' | 'flowVersionHistory'>, name: string): Array<{ version: number; definition: FlowParsed; createdAt: string }> {
        const key = this.bareFlowKey(name);
        return key === undefined ? [] : this.flowVersionHistory.get(key) ?? [];
    }

    /** The body of `AutomationEngine#rollbackFlow`; the method's docblock there is its contract. */
    static rollbackFlow(this: Pick<RegistrationHost, 'bareFlowKey' | 'flowVersionHistory' | 'flows' | 'logger'>, name: string, version: number): void {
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
