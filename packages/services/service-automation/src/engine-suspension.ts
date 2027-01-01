// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38905 item 5] Suspensions and resume of `AutomationEngine`: the resume door
 * and the continuation of a parked run on the flow body it started on, the
 * late-branch watch, and the host of the four modules the rest of the cluster
 * was split into (#40550), each owning its state and the bodies that read it:
 *
 *  - {@link SuspendedRunsModule} (./engine-suspended-runs.ts): the parked
 *    runs, the durable store behind them, and their rekeying;
 *  - {@link ResumeAdmissionModule} (./engine-resume-admission.ts): the resume
 *    authority gate, a screen's input contract and the advance claim;
 *  - {@link ConsumedSuspensionModule} (./engine-consumed-suspension.ts): the
 *    consumed-suspension journal and its restore;
 *  - {@link SubflowBubbleModule} (./engine-subflow-bubble.ts): a nested run's
 *    ending, carried to the runs above it.
 *
 * {@link SuspensionModule} OWNS the in-process resume gate and the failed
 * descendants waiting for an ancestor's pause. The engine builds one in its
 * constructor and keeps it in a private field; each public member of the
 * engine over this cluster is a one-line delegation to the method of the same
 * name here, which is either a body or a one-line delegation to the module
 * that owns it. The module reads what it does not own through a getter thunk
 * or a forwarding arrow the engine hands its constructor, read at call time,
 * and hands each of the four what it reads the same way. The engine's logger
 * is read off the collaborators holder the engine hands it by reference
 * (#38905 item 6). Four engine members the bodies call, `resumeInternal`,
 * `getRun`, `cancelRun` and `evaluateCondition`, are reached back through
 * the engine, so an instance spy or a patched instance member of any of them
 * is still the one called, as it was from the engine and the facet this module
 * replaces.
 *
 * The suspension cluster moved in one step (#38905 item 5), which retired
 * `engine-resume-facet.ts` and its host. The bodies the facet held kept their
 * text; only their reads of state the facet reached through its host changed.
 *
 * The module imports `engine.ts` for types only. `index.ts` re-exports nothing
 * from this module.
 */

import type { FlowParsed, FlowRunSummary } from '@objectstack/spec/automation';
import { askResumeJudges } from './resume-judges.js';
import { readSuspendedRunFlows, type SuspendedRunFlowRead } from './suspended-run-flows.js';
import type { SuspendedRunDelegation } from './run-resume-delegation.js';
import type {
    AutomationContext,
    AutomationResult,
    Logger,
    ResumeSignal,
    ScreenSpec,
} from '@objectstack/spec/contracts';
import type { WriteReports } from './run-refused-writes.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';
import { resume, resumeInternal, resolveResumeTarget } from './run-resume.js';
import { ResumeGate, watchLateBranches } from './late-branch-watch.js';
import { readRecordRun, readRootRun, type RecordRun, type RootRun } from './root-run.js';
import { resumeInRecordChangeScope } from './record-change-chain.js';
import type { ChildRunRefusal, FlowSuspendSignal } from './engine-signals.js';
import type { NodeExecutionResult } from './engine-node-contract.js';
import type {
    SuspendedRun,
    ConsumedSuspension,
    ConsumedSuspensionInspection,
    SubflowParentStrand,
    SuspendedRunStore,
    SuspensionRestoreResult,
    AdvanceClaim,
} from './engine-resume.js';
import { SuspendedRunsModule } from './engine-suspended-runs.js';
import type { StoredRunHints } from './suspended-run-store.js';
import { ResumeAdmissionModule } from './engine-resume-admission.js';
import { ConsumedSuspensionModule } from './engine-consumed-suspension.js';
import { SubflowBubbleModule } from './engine-subflow-bubble.js';
import type { AutomationEngine } from './engine.js';
import type { FlowCatalogModule } from './engine-flow-catalog.js';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { FlowEvaluation } from './engine-evaluation.js';
import type { RunModule } from './engine-run.js';
import type { ExtensionsModule } from './engine-extensions.js';
import type { FlowSlotsModule } from './engine-flow-slots.js';

/** Suspensions and resume of one `AutomationEngine`. */
export class SuspensionModule {
    /**
     * Run ids currently mid-resume — an in-process idempotency guard so a
     * duplicate `resume(runId)` can't re-enter and double-run side effects.
     * [#38876] A `Set` that can also be waited on: the late-branch watch
     * (`late-branch-watch.ts`) takes this same gate, waiting its turn.
     */
    private resuming = new ResumeGate();
    /** The parked runs and the durable store behind them. */
    private readonly parked: SuspendedRunsModule;
    /** The resume authority gate and the advance claim. */
    private readonly admission: ResumeAdmissionModule;
    /** The consumed-suspension journal and its restore. */
    private readonly consumed: ConsumedSuspensionModule;
    /** The up-bubble of a nested run's ending. */
    private readonly bubble: SubflowBubbleModule;

    /**
     * @param store the store the engine was constructed with, wrapped slot-keyed as
     * {@link SuspendedRunsModule.setSuspendedRunStore} wraps one.
     * @param collaborators the engine's holder of its logger, read at call time.
     * The others are the engine members the bodies read and do not own, each a
     * getter thunk (a field) or a forwarding arrow (a method), read at call time.
     */
    constructor(
        store: SuspendedRunStore | undefined,
        private readonly collaborators: EngineCollaborators,
        private readonly readFlows: () => AutomationEngine['flows'],
        readFlowSlots: () => ReturnType<FlowSlotsModule['readFlowSlots']>,
        private readonly stampChecksum: FlowCatalogModule['stampChecksum'],
        private readonly readFlowVersionHistory: FlowCatalogModule['readFlowVersionHistory'],
        private readonly readFlowHistorySource: FlowCatalogModule['readFlowHistorySource'],
        private readonly engineResumeInternal: AutomationEngine['resumeInternal'],
        private readonly getRun: AutomationEngine['getRun'],
        private readonly cancelRun: AutomationEngine['cancelRun'],
        private readonly canonicalizeFlow: FlowCatalogModule['canonicalizeFlow'],
        private readonly flowChecksumOf: FlowCatalogModule['flowChecksumOf'],
        flowKeyNow: FlowSlotsModule['flowKeyNow'],
        evaluateCondition: AutomationEngine['evaluateCondition'],
        private readonly resolveDecisionSegmentContext: FlowEvaluation['resolveDecisionSegmentContext'],
        private readonly renderFlowTerminalMessage: FlowEvaluation['renderFlowTerminalMessage'],
        private readonly recordLog: RunModule['recordLog'],
        private readonly creditChildRun: RunModule['creditChildRun'],
        private readonly traverseNext: RunModule['traverseNext'],
        private readonly finishRefusedRun: RunModule['finishRefusedRun'],
        resolveCanonicalDescriptor: ExtensionsModule['resolveCanonicalDescriptor'],
        releaseSuspension: ExtensionsModule['releaseSuspension'],
        private readonly settleUnresumableSuspension: ExtensionsModule['settleUnresumableSuspension'],
        private readonly readExtensions: () => Pick<ExtensionsModule, 'executeNode' | 'readNodeExecutors' | 'isNodeTypeVocabularySealed'>,
    ) {
        this.parked = new SuspendedRunsModule(
            store,
            collaborators,
            readFlowSlots,
            flowKeyNow,
            releaseSuspension,
        );
        this.admission = new ResumeAdmissionModule(
            collaborators,
            readFlows,
            () => this.parked.readStore(),
            () => this.parked.readCacheOnlySuspensions(),
            (...a) => this.parked.loadSuspendedRun(...a),
            (...a) => this.parked.loadSuspendedRunStrict(...a),
            getRun,
            evaluateCondition,
            resolveCanonicalDescriptor,
        );
        this.consumed = new ConsumedSuspensionModule(
            collaborators,
            () => this.parked.readStore(),
            () => this.resuming,
            (...a) => this.parked.loadSuspendedRunStrict(...a),
            (...a) => this.parked.persistSuspendedRun(...a),
            (...a) => this.parked.parkSuspendedRunIfAbsent(...a),
            getRun,
            recordLog,
        );
        this.bubble = new SubflowBubbleModule(
            collaborators,
            engineResumeInternal,
            (...a) => this.parked.loadSuspendedRun(...a),
            (...a) => this.parked.loadSuspendedRunStrict(...a),
            (...a) => this.parked.forgetSuspendedRun(...a),
            (...a) => this.consumed.journalConsumedSuspension(...a),
            () => this.consumed.readConsumedSuspensions(),
            recordLog,
            () => this.resuming,
            (runId) => this.admission.keepAdvance(runId),
            (runId) => this.admission.storedUnderWay(runId),
            (run) => this.admission.claimFailedAncestor(run),
            (runId) => this.admission.releaseFailedAncestor(runId),
            (runId) => this.evictConsumedSuspension(runId),
            (...a) => this.resolveResumeTarget(...a),
        );
    }

    // The engine fields the bodies read, each read through its getter thunk at
    // the moment the body reads it, as the bodies read them on the engine.
    private get logger(): Logger { return this.collaborators.logger; }
    private get flows(): AutomationEngine['flows'] { return this.readFlows(); }
    private get flowVersionHistory(): ReturnType<FlowCatalogModule['readFlowVersionHistory']> { return this.readFlowVersionHistory(); }
    private get flowHistorySource(): ReturnType<FlowCatalogModule['readFlowHistorySource']> { return this.readFlowHistorySource(); }

    /**
     * The body of `AutomationEngine#suspendedRunFlow`: the flow body the run
     * parked under `runId` resumes on, as its resume resolves it
     * ({@link SuspensionModule.resolveResumeTarget}, so the two cannot
     * disagree). That is the body the run started on, whatever is registered
     * under the name since; the body registered now for a run that recorded no
     * identity, or whose own body can no longer be found anywhere. `undefined`
     * when no run is suspended under that id, or when it can never resume
     * ({@link SuspensionModule.unresumableSuspensionCause}).
     *
     * For readers that show a waiting run its own graph; it is the engine's
     * own object, not a copy, as `getFlow` answers. Read-only: it consumes and
     * settles nothing. THROWS when the store or the metadata history cannot be
     * read: an outage means "unknown", never "not waiting".
     */
    async suspendedRunFlow(runId: string): Promise<FlowParsed | undefined> {
        const run = await this.loadSuspendedRunStrict(runId);
        if (!run) return undefined;
        const target = await this.resolveResumeTarget(runId, run);
        return 'flow' in target ? target.flow : undefined;
    }

    /**
     * [#43126] {@link SuspensionModule.suspendedRunFlow} for many runs, for a
     * reader that shows a page of them: the runs in one store read, each stored
     * flow version read once. One entry per run that waits; no entry for an id
     * none waits under. An entry whose flow version could not be read carries
     * the `error` the single read throws for that run, and the other entries
     * stand. THROWS when the run store itself cannot be read.
     */
    suspendedRunFlows(runIds: readonly string[]): Promise<Map<string, SuspendedRunFlowRead>> {
        // The body lives in ./suspended-run-flows.ts (#43126).
        return readSuspendedRunFlows({
            loadSuspendedRunsStrict: (...a) => this.parked.loadSuspendedRunsStrict(...a),
            recoverStoredFlow: (...a) => this.recoverStoredFlow(...a),
            resolveResumeTarget: (...a) => this.resolveResumeTarget(...a),
        }, runIds);
    }

    /** The body of `AutomationEngine#unresumableSuspensionCause`; the method's docblock there is its contract. */
    async unresumableSuspensionCause(runId: string): Promise<string | undefined> {
        const run = await this.loadSuspendedRunStrict(runId);
        if (!run) return undefined;
        const target = await this.resolveResumeTarget(runId, run);
        return 'cause' in target ? target.cause : undefined;
    }

    /**
     * [#28405] The stored version of flow `name` whose identity is `checksum`,
     * read back through {@link FlowCatalogModule.readFlowHistorySource} and parsed the way
     * {@link AutomationEngine.registerFlow} parses (the shared canonicalization, no arming and
     * no registration checks: it executes one waiting run, it is not armed).
     * `undefined` when no source is attached, nothing is stored under that
     * identity, or the stored body no longer parses. REJECTS when the source
     * does — see {@link FlowHistorySource}.
     */
    async recoverStoredFlow(name: string, checksum: string): Promise<FlowParsed | undefined> {
        const source = this.flowHistorySource;
        if (!source) return undefined;
        const body = await source(name, checksum);
        if (body === null || body === undefined) return undefined;
        let parsed: FlowParsed;
        try {
            // [#39282] The version a run started on is a body at rest: loaded
            // past an at-rest-tolerated rule, so the run can still resume on it.
            parsed = this.canonicalizeFlow(name, body, { posture: 'at-rest' }).parsed;
        } catch (err) {
            this.logger.warn(
                `[automation] the stored version of flow '${name}' with checksum ${checksum} no longer parses, so a ` +
                    `run that started on it cannot resume on it.`,
                describeThrownForLog(err),
            );
            return undefined;
        }
        // The identity it was found by, so a run resumed on it and paused
        // again stays pinned to it.
        this.stampChecksum(parsed, checksum);
        return parsed;
    }

    /**
     * [#28405] A body this process registered under `name` whose identity is
     * `checksum` — a code-loaded version, which has no history row (ADR-0009
     * §2.4) — or `undefined`. Read from {@link FlowCatalogModule.readFlowVersionHistory}, so it is
     * lost on restart and on {@link AutomationEngine.withdrawFlow}.
     */
    heldFlowVersion(name: string, checksum: string): FlowParsed | undefined {
        const versions = this.flowVersionHistory.get(name) ?? [];
        for (let i = versions.length - 1; i >= 0; i--) {
            const definition = versions[i].definition;
            if (this.flowChecksumOf(definition) === checksum) return definition;
        }
        return undefined;
    }

    /**
     * [#38876] Judge the branches still running beside a pause this run has
     * just stored: when one of them later suspends too, or ends in a branch or
     * region refusal, the parked run cannot carry it and is failed where it
     * waited (claimed as a resume claims it, its ancestors failed, every
     * child run the suspensions parked cancelled). Armed by the three places
     * that store a pause, after they stored it, and never awaited, so it
     * neither delays the pause nor waits on a branch that never settles; it
     * never rejects: a fault in it is said at `error`.
     */
    watchLateBranches(runId: string, signal: FlowSuspendSignal): Promise<void> {
        // The body lives in ./late-branch-watch.ts.
        const host: ThisParameterType<typeof watchLateBranches> = {
            resuming: this.resuming,
            loadSuspendedRunStrict: (...a) => this.loadSuspendedRunStrict(...a),
            claimMarkedAdvance: (...a) => this.admission.claimMarkedAdvance(...a),
            releaseAdvance: (...a) => this.admission.releaseAdvance(...a),
            evictConsumedSuspension: (...a) => this.evictConsumedSuspension(...a),
            forgetSuspendedRun: (...a) => this.forgetSuspendedRun(...a),
            failAncestors: (...a) => this.bubble.failAncestors(...a),
            recordLog: (...a) => this.recordLog(...a),
            resolveSuspensionChainForCancel: (...a) => this.resolveSuspensionChainForCancel(...a),
            cancelRun: (...a) => this.cancelRun(...a),
            logger: this.logger,
        };
        return watchLateBranches.call(host, runId, signal);
    }

    /** `AutomationEngine#rootRunOf`; the method's docblock there is its contract. */
    rootRunOf(context: AutomationContext | undefined): RootRun | undefined {
        return readRootRun(context);
    }

    /** `AutomationEngine#recordRunOf`; the method's docblock there is its contract. */
    recordRunOf(context: AutomationContext | undefined): RecordRun | undefined {
        return readRecordRun(context);
    }

    /** `AutomationEngine#resume`; the method's docblock there is its contract. */
    resume(runId: string, signal?: ResumeSignal): Promise<AutomationResult> {
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof resume> = {
            refuseGatedResume: (...a) => this.admission.refuseGatedResume(...a),
            resumeInternal: (...a) => this.engineResumeInternal(...a),
            logger: this.logger,
        };
        return resume.call(host, runId, signal);
    }

    /**
     * [#26477, #28405] The one classification the resume and its pre-flight
     * share — the body the run resumes on and its parked node, or the cause it
     * can never continue. The body lives in ./run-resume.ts; its docblock is
     * the contract. `recoverStoredFlow` stands in for this module's own where a
     * caller resolves many runs and reads each version once.
     */
    private resolveResumeTarget(
        runId: string,
        run: Pick<SuspendedRun, 'flowName' | 'nodeId' | 'flowChecksum'>,
        recoverStoredFlow: SuspensionModule['recoverStoredFlow'] = (...a) => this.recoverStoredFlow(...a),
    ): ReturnType<typeof resolveResumeTarget> {
        const host: ThisParameterType<typeof resolveResumeTarget> = {
            flows: this.flows,
            flowChecksumOf: (...a) => this.flowChecksumOf(...a),
            recoverStoredFlow,
            heldFlowVersion: (...a) => this.heldFlowVersion(...a),
        };
        return resolveResumeTarget.call(host, runId, run);
    }

    /**
     * @param skipBubble - Set when the caller is the subflow DELEGATION path,
     *   which continues the parent itself after the child completes — the
     *   child's own up-bubble must stay off so the parent isn't resumed twice.
     * @param childSummary - #4354: totals of the child run whose completion
     *   triggered this resume (the up-bubble path), credited to the awaiting step.
     * @param childRefusal - [#18714] Set ONLY by {@link SubflowBubbleModule.bubbleToParent}'s
     *   refusal arm: the child this run is parked on finished `refused`, so
     *   this run must refuse too instead of continuing past its `subflow` /
     *   `map` node. Carried as a parameter rather than on the resume signal
     *   because it is engine-internal control flow, not data the parent's
     *   variable map should ever see — the reserved-name guard
     *   (`applyResumeSignal`) polices that map, and a refusal is not a variable.
     * @param childReports - #33019: the drop events and the refused records of the child run
     *   whose completion triggered this resume (the up-bubble path), folded
     *   onto the awaiting step beside `childSummary`. A parameter for the same
     *   reason: the parent's answer reads them from its steps, never from its
     *   variable map.
     */
    resumeInternal(
        runId: string,
        // Never `undefined` past the public door: `resume` normalises an
        // absent caller signal to `{}` (commit 7307191db), and the engine's own
        // continuations (subflow delegation / up-bubble, `map` re-entry)
        // always hand over a built signal. Typed so, the chokepoints below
        // cannot grow a falsy-signal branch again.
        signal: ResumeSignal,
        skipBubble: boolean,
        childSummary?: FlowRunSummary,
        childRefusal?: ChildRunRefusal,
        childReports?: WriteReports,
    ): Promise<AutomationResult> {
        // [#46524] What the door read of the run ends here: the pause this
        // resume takes is read as it is stored now, and judged again on that.
        this.endDoorReads();
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof resumeInternal> = {
            refuseGatedResume: (...a) => this.admission.refuseGatedResume(...a),
            resuming: this.resuming,
            advancingRuns: this.collaborators.advancingRuns,
            readRunOrganization: (...a) => this.parked.readRunOrganization(...a),
            loadSuspendedRunStrict: (...a) => this.loadSuspendedRunStrict(...a),
            logger: this.logger,
            resolveResumeTarget: (...a) => this.resolveResumeTarget(...a),
            flowChecksumOf: (...a) => this.flowChecksumOf(...a),
            settleUnresumableSuspension: (...a) => this.settleUnresumableSuspension(...a),
            creditChildRun: (...a) => this.creditChildRun(...a),
            loadSuspendedRun: (...a) => this.parked.loadSuspendedRun(...a),
            resumeInternal: (...a) => this.engineResumeInternal(...a),
            persistSuspendedRun: (...a) => this.persistSuspendedRun(...a),
            watchLateBranches: (...a) => this.watchLateBranches(...a),
            failSuspendedRun: (...a) => this.bubble.failSuspendedRun(...a),
            consumedSuspensions: this.consumed.readConsumedSuspensions(),
            buildSubflowResumeSignal: (...a) => this.bubble.buildSubflowResumeSignal(...a),
            refuseInvalidScreenInput: (...a) => this.admission.refuseInvalidScreenInput(...a),
            cloneVariablesAtPause: (...a) => this.consumed.cloneVariablesAtPause(...a),
            resolveDecisionSegmentContext: (...a) => this.resolveDecisionSegmentContext(...a),
            resolveSuspensionChainForCancel: (...a) => this.admission.resolveSuspensionChainForCancel(...a),
            getRun: (...a) => this.getRun(...a),
            readNodeExecutors: () => this.readExtensions().readNodeExecutors(),
            askResumeJudges: (...a) => askResumeJudges.call({
                nodeExecutors: this.readExtensions().readNodeExecutors(),
                nodeTypeVocabularySealed: this.readExtensions().isNodeTypeVocabularySealed(),
                loadSuspendedRun: (id) => this.parked.loadSuspendedRun(id),
                logger: this.logger,
            }, ...a),
            resolveSuspendedNodeType: (...a) => this.admission.resolveSuspendedNodeType(...a),
            resolveResumeAuthority: (...a) => this.admission.resolveResumeAuthority(...a),
            resolveDeclaredResumeAuthority: (...a) => this.admission.resolveDeclaredResumeAuthority(...a),
            calledRunStanding: (...a) => this.admission.calledRunStanding(...a),
            claimMarkedAdvance: (...a) => this.admission.claimMarkedAdvance(...a),
            releaseAdvance: (...a) => this.admission.releaseAdvance(...a),
            releaseHandedAdvance: (...a) => this.admission.releaseHandedAdvance(...a),
            keepUndelivered: (...a) => this.bubble.keepUndelivered(...a),
            evictConsumedSuspension: (...a) => this.evictConsumedSuspension(...a),
            forgetSuspendedRun: (...a) => this.forgetSuspendedRun(...a),
            executeNode: (...a) => this.readExtensions().executeNode(...a),
            traverseNext: (...a) => this.traverseNext(...a),
            recordLog: (...a) => this.recordLog(...a),
            bubbleToParent: (...a) => this.bubble.bubbleToParent(...a),
            finishRefusedRun: (...a) => this.finishRefusedRun(...a),
            journalConsumedSuspension: (...a) => this.consumed.journalConsumedSuspension(...a),
            failAncestors: (...a) => this.bubble.failAncestors(...a),
            renderFlowTerminalMessage: (...a) => this.renderFlowTerminalMessage(...a),
        };
        return resumeInRecordChangeScope(() => resumeInternal.call(host, runId, signal, skipBubble, childSummary, childRefusal, childReports));
    }

    // What the engine and its other modules call of the four, by its owner.

    /** `SuspendedRunsModule#readStore`; the method's docblock there is its contract. */
    readStore(): SuspendedRunStore | undefined {
        return this.parked.readStore();
    }

    /** `SuspendedRunsModule#setSuspendedRunStore`; the method's docblock there is its contract. */
    setSuspendedRunStore(store: SuspendedRunStore): void {
        return this.parked.setSuspendedRunStore(store);
    }

    /** `SuspendedRunsModule#rekeyFlow`; the method's docblock there is its contract. */
    rekeyFlow(from: string, to: string): void {
        return this.parked.rekeyFlow(from, to);
    }

    /**
     * `SuspendedRunsModule#persistSuspendedRun`; the method's docblock there is its contract.
     * The run that waits for this one is marked first while it is under way here.
     */
    persistSuspendedRun(run: SuspendedRun): Promise<void> {
        const marked = this.admission.markParentUnderWay(run);
        return marked ? marked.then(() => this.parked.persistSuspendedRun(run)) : this.parked.persistSuspendedRun(run);
    }

    /**
     * `SuspendedRunsModule#forgetSuspendedRun`; the method's docblock there is its contract.
     * A cancelled run waits for no called run any more, so the marks left for it go too.
     */
    async forgetSuspendedRun(...args: Parameters<SuspendedRunsModule['forgetSuspendedRun']>): Promise<void> {
        await this.parked.forgetSuspendedRun(...args);
        const [run, reason] = args;
        if (reason === 'cancelled' && run.correlation?.startsWith('subflow:')) {
            await this.admission.clearAdvance(run.correlation.slice('subflow:'.length));
        }
    }

    /** `SuspendedRunsModule#evictConsumedSuspension`; the method's docblock there is its contract. */
    evictConsumedSuspension(runId: string): void {
        return this.parked.evictConsumedSuspension(runId);
    }

    /** `SuspendedRunsModule#loadSuspendedRunStrict`; the method's docblock there is its contract. */
    loadSuspendedRunStrict(runId: string): Promise<SuspendedRun | null> {
        return this.parked.loadSuspendedRunStrict(runId);
    }

    /** `SuspendedRunsModule#hasSuspendedRun`; the method's docblock there is its contract. */
    hasSuspendedRun(runId: string): Promise<boolean> {
        return this.parked.hasSuspendedRun(runId);
    }

    /** `SuspendedRunsModule#suspendedRunDelegation`; the method's docblock there is its contract. */
    suspendedRunDelegation(runId: string): Promise<SuspendedRunDelegation | null> {
        return this.parked.suspendedRunDelegation(runId);
    }

    /** {@link StoredRunHints.endDoorReads}, before anything that acts on a paused run. */
    private endDoorReads(): void {
        (this.parked.readStore() as Partial<StoredRunHints> | undefined)?.endDoorReads?.();
    }

    /** `SuspendedRunsModule#suspendedRunOrganization`; the method's docblock there is its contract. */
    suspendedRunOrganization(runId: string): ReturnType<SuspendedRunsModule['suspendedRunOrganization']> {
        // [#46524] The first question a door asks about a paused run; the
        // others it asks before the resume are answered from the same read.
        (this.parked.readStore() as Partial<StoredRunHints> | undefined)?.beginDoorReads?.(runId);
        return this.parked.suspendedRunOrganization(runId);
    }

    /** `SuspendedRunsModule#getSuspendedScreen`; the method's docblock there is its contract. */
    getSuspendedScreen(runId: string, options?: { strict?: boolean }): Promise<ScreenSpec | null> {
        return this.parked.getSuspendedScreen(runId, options);
    }

    /** `SuspendedRunsModule#isSuspendedRunReadyToContinue`; the method's docblock there is its contract. */
    isSuspendedRunReadyToContinue(runId: string, screenNodeId?: string, screenVisitId?: string): Promise<boolean> {
        return this.parked.isSuspendedRunReadyToContinue(runId, screenNodeId, screenVisitId);
    }

    /** `SuspendedRunsModule#suspendedMapParentOf`; the method's docblock there is its contract. */
    suspendedMapParentOf(itemRunId: string): ReturnType<SuspendedRunsModule['suspendedMapParentOf']> {
        return this.parked.suspendedMapParentOf(itemRunId);
    }

    /** `SuspendedRunsModule#suspensionOf`; the method's docblock there is its contract. */
    suspensionOf(runId: string): ReturnType<SuspendedRunsModule['suspensionOf']> {
        return this.parked.suspensionOf(runId);
    }

    /** `SuspendedRunsModule#listSuspendedRuns`; the method's docblock there is its contract. */
    listSuspendedRuns(): Array<{ runId: string; flowName: string; nodeId: string; correlation?: string }> {
        return this.parked.listSuspendedRuns();
    }

    /** `SuspendedRunsModule#listSuspendedRunsDurable`; the method's docblock there is its contract. */
    listSuspendedRunsDurable(): Promise<Array<{ runId: string; flowName: string; nodeId: string; correlation?: string }>> {
        return this.parked.listSuspendedRunsDurable();
    }

    /** `SuspendedRunsModule#parkedRunsOf`; the method's docblock there is its contract. */
    parkedRunsOf(flowNames: ReadonlySet<string>): Promise<Map<string, string[]>> {
        return this.parked.parkedRunsOf(flowNames);
    }

    /** `ResumeAdmissionModule#claimMarkedAdvance`; the method's docblock there is its contract. */
    claimMarkedAdvance(run: SuspendedRun): Promise<AdvanceClaim> {
        return this.admission.claimMarkedAdvance(run);
    }

    /** `ResumeAdmissionModule#resolveSuspendedNodeType`; the method's docblock there is its contract. */
    resolveSuspendedNodeType(run: SuspendedRun): string | undefined {
        return this.admission.resolveSuspendedNodeType(run);
    }

    /** `ResumeAdmissionModule#resolveSuspensionChainForCancel`; the method's docblock there is its contract. */
    resolveSuspensionChainForCancel(runId: string): ReturnType<ResumeAdmissionModule['resolveSuspensionChainForCancel']> {
        return this.admission.resolveSuspensionChainForCancel(runId);
    }

    /** `ResumeAdmissionModule#refuseUndeclaredSuspension`; the method's docblock there is its contract. */
    refuseUndeclaredSuspension(nodeType: string): NodeExecutionResult | null {
        return this.admission.refuseUndeclaredSuspension(nodeType);
    }

    /** `ConsumedSuspensionModule#readConsumedSuspensions`; the method's docblock there is its contract. */
    readConsumedSuspensions(): Map<string, ConsumedSuspension> {
        return this.consumed.readConsumedSuspensions();
    }

    /** `ConsumedSuspensionModule#restoreConsumedSuspension`; the method's docblock there is its contract. */
    restoreConsumedSuspension(
        runId: string,
        options?: { requestedBy?: string; reason?: string },
    ): Promise<SuspensionRestoreResult> {
        // [#46524] What it puts back is decided on the rows as they are now.
        this.endDoorReads();
        return this.consumed.restoreConsumedSuspension(runId, options);
    }

    /** `ConsumedSuspensionModule#inspectConsumedSuspension`; the method's docblock there is its contract. */
    inspectConsumedSuspension(runId: string): Promise<ConsumedSuspensionInspection> {
        return this.consumed.inspectConsumedSuspension(runId);
    }

    /** `SubflowBubbleModule#takeSubflowParentStrand`; the method's docblock there is its contract. */
    takeSubflowParentStrand(childRunId: string): SubflowParentStrand | undefined {
        return this.bubble.takeSubflowParentStrand(childRunId);
    }
}
