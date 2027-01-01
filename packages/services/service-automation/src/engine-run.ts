// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38905 item 4] Running a flow, and the run log of `AutomationEngine`: the
 * in-memory ring of run entries and its bound, the level of the one-line
 * summary each finished run logs, the re-entrancy guard's set of flow and
 * record pairs still running, and the body checksum beside each finished
 * ring entry. The bodies that read that state live here too: executing a flow
 * (`execute`, `executeKey`, a run that fails before its first node, retries,
 * one attempt without retry), following a node's out-edges and running a
 * region, racing a node against its timeout, finishing a refused run,
 * recording a run's log entry, reading runs and one run back (ring, then
 * store), the body checksum of a run and of a flow, cancelling a suspended
 * run, crediting a child run to its parent's step, and minting a run id.
 *
 * {@link RunModule} OWNS that state. The engine builds one in its constructor
 * and keeps it in a private field; each public member of the engine over this
 * state is a one-line delegation to the method of the same name here, and the
 * method's docblock on the engine is its contract. A private member's docblock
 * moved here with its body. The module reads what it does not own through a
 * getter thunk or a forwarding arrow the engine hands its constructor, read at
 * call time: its flow map and the slot readers (`resolveFlowCallOfRun`,
 * `flowSlotPackage`, `flowKeyNow`); its enablement
 * gate and the disabled flow's message; the body checksum and the node input
 * check of a flow; the evaluation module's run context, variables and
 * terminal messages (#38905 item 6); the engine's condition evaluation; the suspension module's run
 * store, consumed-suspension journal and the members a pause, a cancel and a
 * late branch call (#38905 item 5); the dispatch module's run-started note;
 * and the extensions module's node execution, descriptors and vocabulary warning. The
 * engine's logger and its user-grants resolver are read off the collaborators
 * holder the engine hands it by reference (#38905 item 6). Three public engine
 * members the bodies call, `cancelRun`, `listRunsPage` and
 * `evaluateCondition`, are reached back through the engine, so an instance
 * spy or a subclass override of any of them is still the one called, as it
 * was from the facet this module replaces.
 *
 * The run cluster moved in one step (#38905 item 4), which retired
 * `engine-run-facet.ts` and its host. The bodies the facet held kept their
 * text; only their reads of state the facet reached through its host changed.
 *
 * The module imports `engine.ts` for types only. `index.ts` re-exports nothing
 * from this module.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

import type { ServedOrganizations } from '@objectstack/core';
import type { ExecutionStatus, FlowNodeParsed, FlowParsed, FlowRegionParsed, FlowRunSummary } from '@objectstack/spec/automation';
import type { AutomationContext, AutomationResult, IAutomationService, Logger, RunListResult } from '@objectstack/spec/contracts';
import { getRunFlowChecksum, runRecordFlowChecksum, stampRunFlowChecksum } from './run-flow-checksum.js';
import { readRunOrganization, storedRunOrganization, type RunReadScope } from './run-organization-scope.js';
import { HeldValueCycleError } from './scope-key-segments.js';
import { carriedRefusalOfResult, readCarriedRefusal, type CarriedRefusal } from './inner-refusal.js';
import { summarizeRun } from './run-summary.js';
import { withWriteReports, type WriteReports } from './run-refused-writes.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';
import {
    runRegion,
    startConditionHolds,
    traverseNext,
    executeWithTimeout,
    executeWithoutRetry,
} from './dag-traversal.js';
import { activeDryRunExecuteNode } from './dry-run.js';
import {
    recordLog,
    listRuns,
    listRunsPage,
    getRun,
    runRecordToLogEntry,
    suspendedRunToLogEntry,
    finishRefusedRun,
} from './run-history.js';
import { cancelRun, creditChildRun } from './run-resume.js';
import { nextRunId } from './dispatch-claims.js';
import type { StoredRunHints } from './suspended-run-store.js';
import { isSlotKeySpelling, stampFlowRunSlot } from './flow-slots.js';
import { stampRootRun } from './root-run.js';
import { recordChangeChainRefusal, stampRecordChangeChain } from './record-change-chain.js';
import {
    DEFAULT_MAX_EXECUTION_LOG_SIZE,
    MAX_PERSISTED_HISTORY_STEPS,
    type AutomationEngineOptions,
    type RunSummaryLogLevel,
    type StepLogEntry,
    compactStepLogForHistory,
    type ExecutionLogEntry,
} from './engine-run-log.js';
import { buildRunTrigger } from './engine-run-trigger.js';
import { childFlowStartRefusal, runnableChild, type ChildFlowStartAdmissionHost } from './child-flow-start-admission.js';
import { handedOnRecordIds, type HandedOnRecordIds, type HandedOnStep } from './handed-on-record-ids.js';
import { mapItemRecords, type MapItemRecords } from './map-item-records.js';
import { isSuspendSignal, isRefusalSignal, InputSchemaViolationError } from './engine-signals.js';
import { type SuspendedRun, type RunRecord, activeMsAtPause, isTerminalRunStatus } from './engine-resume.js';
import type { NodeExecutionResult } from './engine-node-contract.js';
import type { AutomationEngine } from './engine.js';
import type { FlowCatalogModule } from './engine-flow-catalog.js';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { RunUnderWay } from './parent-run-mark.js';
import type { FlowEvaluation } from './engine-evaluation.js';
import type { SuspensionModule } from './engine-suspension.js';
import type { ResumeGate } from './late-branch-watch.js';
import type { SuspendedRunsModule } from './engine-suspended-runs.js';
import type { ConsumedSuspensionModule } from './engine-consumed-suspension.js';
import type { DispatchModule } from './engine-dispatch.js';
import type { ExtensionsModule } from './engine-extensions.js';
import type { EnablementModule } from './engine-enablement.js';
import type { FlowSlotsModule } from './engine-flow-slots.js';

/** What a `subflow` or `map` step asks about the records it hands on. */
export interface CalledFlowRecords {
    /** About the ids in the inputs of the flow it calls: `./handed-on-record-ids.ts`. */
    inputs: HandedOnRecordIds;
    /** The rows of a `map` step's items, where the step names their object: `./map-item-records.ts`. */
    items?: MapItemRecords;
}

/**
 * [#46621] One run in the calls the current one descends from, for the
 * re-entrancy guard. `key` is set while the run is going past its start
 * condition, and taken away when it ends or pauses: work it left behind (a
 * timer, a hook nobody awaits) still carries the frame, and is no loop of a run
 * that is over. `outer` is the nearest run around it that was going when it was
 * called.
 */
interface RecordFlowFrame {
    /** Stands for the engine. Not the engine itself, which work that outlives it would keep. */
    readonly owner: symbol;
    key?: string;
    readonly outer?: RecordFlowFrame;
}

/**
 * The run the current calls are made in, and through it the runs that one
 * descends from. One for the process, as a storage of each engine would stay
 * with the process after its engine is gone; `owner` keeps the engines apart.
 */
const recordFlowFrames = new AsyncLocalStorage<RecordFlowFrame>();

/** The nearest of `frame` and the runs around it that is still going. */
function runningFrame(frame: RecordFlowFrame | undefined): RecordFlowFrame | undefined {
    let at = frame;
    while (at && at.key === undefined) at = at.outer;
    return at;
}

/** Does a run going for `key` in `frame`'s engine stand at `frame` or around it? */
function descendsFrom(frame: RecordFlowFrame, key: string): boolean {
    for (let at: RecordFlowFrame | undefined = frame; at; at = at.outer) {
        if (at.key === key && at.owner === frame.owner) return true;
    }
    return false;
}

/** Running a flow, and the run log of one `AutomationEngine`. */
export class RunModule {
    /**
     * The in-memory run log: one entry per run event, newest last, at most
     * {@link RunModule.maxLogSize} of them, the oldest evicted first. Read before the
     * store by {@link RunModule.getRun}, {@link RunModule.listRunsPage} and
     * {@link RunModule.getRunFlowChecksum}.
     */
    private readonly executionLogs: ExecutionLogEntry[] = [];
    /** The bound of {@link RunModule.executionLogs}; see {@link AutomationEngineOptions.maxLogSize}. */
    private readonly maxLogSize: number;
    /** Level for the per-run summary line (#4354). See {@link RunSummaryLogLevel}. */
    private readonly runSummaryLog: RunSummaryLogLevel;
    /**
     * Re-entrancy guard for record-triggered flows (complements the intra-run
     * {@link AutomationEngine.MAX_NODE_REENTRIES} back-edge guard, which cannot see a self-trigger
     * loop because each re-fire is a NEW run with a new id).
     *
     * A `record-after-update` flow whose action writes back to its OWN trigger
     * record re-fires itself (update → afterUpdate → dispatch → execute → update
     * → …). Normally the flow's start `condition` suppresses the second fire, but
     * a broken guard makes it INFINITE — e.g. HotCRM's `case_escalation` guards on
     * `record.is_escalated != true`, but a `boolean` field persists as integer `1`
     * on SQLite/libsql and CEL `1 != true` is `true`, so it never trips. During
     * first-boot seed (which awaits automation to settle) that infinite cascade
     * wedges the whole per-env kernel build → the env is unopenable (2026-07-06).
     *
     * Keyed by `flowName::recordId`: the SAME flow re-entering for the SAME record
     * while an execution is still on the stack is broken. Different flows or
     * different records are unaffected, so legitimate cross-record fan-out and
     * distinct-flow chains still run.
     *
     * [#46621] "On the stack" is read off the calls the new run descends from
     * ({@link RecordFlowFrame}), never off the whole process: a run that another
     * request, or a run for a sibling record, has going for this record at the
     * same time is no loop, and the write that starts this one is owed its run.
     *
     * What a run cannot see is a loop whose calls leave the process and come
     * back (a flow that calls this server over HTTP): such a run descends from
     * nothing here. This counts the runs going for each key, however they
     * started, and one more than the record-change chain limit allows is
     * skipped too. From then on the key is `full` until none of its runs is
     * going: a loop whose run writes twice would otherwise start a new branch
     * in every place an ended run leaves, and grow in place of ending.
     */
    private readonly activeRecordFlows = new Map<string, { going: number; full: boolean }>();
    /** This engine in a {@link RecordFlowFrame}. */
    private readonly frameOwner = Symbol('RunModule');
    /**
     * The body checksum each in-memory run entry's record carried — see
     * {@link RunModule.getRunFlowChecksum}. Beside the entry, never on it: the entry is
     * served verbatim by the run-detail route.
     */
    private readonly entryFlowChecksums = new WeakMap<ExecutionLogEntry, string>();
    /**
     * [ADR-0093 D8.1] The organization of each in-memory run entry, as the
     * run's row is stamped ({@link readRunOrganization}): whose members a
     * bounded read serves the entry to. Beside the entry for the reason above;
     * an entry without one here is served to no bounded read.
     */
    private readonly entryOrganizations = new WeakMap<ExecutionLogEntry, string | null>();
    /** The entries whose ended run's own row names no organization, so the row is not asked again. */
    private readonly unownedEntries = new WeakSet<ExecutionLogEntry>();

    /** [#38708] The runs this process is advancing: the engine's one map, on its collaborators ({@link EngineCollaborators.advancingRuns}). */
    private readonly advancingRuns: EngineCollaborators['advancingRuns'];
    /** The runs this process has in their first run: the engine's one gate, on its collaborators ({@link EngineCollaborators.firstRuns}). */
    private readonly firstRuns: ResumeGate;

    /**
     * @param options the engine's construction options; `maxLogSize` and `runSummaryLog` are read.
     * @param collaborators the engine's holder of its logger and user-grants resolver, read at call time.
     * The others are the engine members the bodies read and do not own, each a
     * getter thunk (a field) or a forwarding arrow (a method), read at call time.
     */
    constructor(
        options: Pick<AutomationEngineOptions, 'maxLogSize' | 'runSummaryLog'> | undefined,
        private readonly collaborators: EngineCollaborators,
        private readonly readFlows: () => AutomationEngine['flows'],
        private readonly readStore: () => SuspendedRunsModule['store'],
        private readonly readConsumedSuspensions: () => ConsumedSuspensionModule['consumedSuspensions'],
        private readonly engineCancelRun: AutomationEngine['cancelRun'],
        private readonly engineListRunsPage: AutomationEngine['listRunsPage'],
        private readonly resolveFlowCallOfRun: FlowSlotsModule['resolveFlowCallOfRun'],
        private readonly flowSlotPackage: FlowSlotsModule['flowSlotPackage'],
        private readonly flowKeyNow: FlowSlotsModule['flowKeyNow'],
        private readonly isFlowEnabled: EnablementModule['isFlowEnabled'],
        private readonly describeDisabledFlow: EnablementModule['describeDisabledFlow'],
        private readonly flowChecksumOf: FlowCatalogModule['flowChecksumOf'],
        private readonly validateNodeInputSchemas: FlowCatalogModule['validateNodeInputSchemas'],
        private readonly resolveRunContext: FlowEvaluation['resolveRunContext'],
        private readonly seedRunVariables: FlowEvaluation['seedRunVariables'],
        private readonly evaluateCondition: AutomationEngine['evaluateCondition'],
        private readonly renderFlowTerminalMessage: FlowEvaluation['renderFlowTerminalMessage'],
        private readonly storeSuspendedRun: SuspensionModule['persistSuspendedRun'],
        private readonly watchLateBranches: SuspensionModule['watchLateBranches'],
        private readonly resolveSuspensionChainForCancel: SuspensionModule['resolveSuspensionChainForCancel'],
        private readonly loadSuspendedRunStrict: SuspensionModule['loadSuspendedRunStrict'],
        private readonly forgetSuspendedRun: SuspensionModule['forgetSuspendedRun'],
        private readonly dispatch: () => Pick<DispatchModule, 'noteRunStarted' | 'paused'>,
        private readonly executeNode: ExtensionsModule['executeNode'],
        private readonly readExtensions: () => Pick<ExtensionsModule, 'warnIfNodeTypeVocabularyNeverSealed' | 'resolveCanonicalDescriptor' | 'readNodeExecutors'>,
    ) {
        this.advancingRuns = collaborators.advancingRuns;
        this.firstRuns = collaborators.firstRuns;
        this.maxLogSize = options?.maxLogSize ?? DEFAULT_MAX_EXECUTION_LOG_SIZE;
        this.runSummaryLog = options?.runSummaryLog ?? 'info';
    }

    // The engine fields the bodies read, each read through its getter thunk at
    // the moment the body reads it, as the bodies read them on the engine.
    private get logger(): Logger { return this.collaborators.logger; }
    private get flows(): AutomationEngine['flows'] { return this.readFlows(); }
    private get store(): SuspendedRunsModule['store'] { return this.readStore(); }
    private get consumedSuspensions(): ConsumedSuspensionModule['consumedSuspensions'] { return this.readConsumedSuspensions(); }

    /** Store a run's pause, after the claims a time trigger made for the run say that it waits. */
    private async persistSuspendedRun(run: SuspendedRun): Promise<void> {
        await this.storeSuspendedRun(await this.dispatch().paused.parking(run));
    }

    /** The bound of the in-memory run log: what the dispatch module reads as the missed-run bound when the store declares none. */
    readMaxLogSize(): number {
        return this.maxLogSize;
    }

    /** `AutomationEngine#childFlowStartRefusal`: `./child-flow-start-admission.ts`, whose header is its contract. */
    childFlowStartRefusal(flowName: string, context: AutomationContext | undefined): ReturnType<typeof childFlowStartRefusal> {
        const readFlows = this.readFlows;
        const collaborators = this.collaborators;
        const host: ChildFlowStartAdmissionHost = {
            resolveFlowCallOfRun: this.resolveFlowCallOfRun,
            get flows() { return readFlows(); },
            get userGrantsResolver() { return collaborators.userGrantsResolver; },
        };
        return childFlowStartRefusal.call(host, flowName, context);
    }

    /** `AutomationEngine#calledFlowRecords`: the headers of `./handed-on-record-ids.ts` and `./map-item-records.ts` are its contract. */
    calledFlowRecords(step: HandedOnStep & { itemObject?: string }, context: AutomationContext | undefined): CalledFlowRecords {
        const { flows, resolveFlowCallOfRun, collaborators } = this;
        const called = { flows, resolveFlowCallOfRun, steps: this.readExtensions() };
        const { label, itemObject: object } = step;
        const inputs = handedOnRecordIds(collaborators, called, step, context);
        if (object === undefined) return { inputs };
        return { inputs, items: mapItemRecords(collaborators, { label, object, config: step.config }, runnableChild(called, step.flowName, context)?.runAs, context) };
    }

    /** `AutomationEngine#getFlowBodyChecksum`; the method's docblock there is its contract. */
    getFlowBodyChecksum(flow: unknown): string | undefined {
        return flow !== null && typeof flow === 'object' ? this.flowChecksumOf(flow as FlowParsed) : undefined;
    }

    /** `AutomationEngine#execute`; the method's docblock there is its contract. */
    async execute(flowName: string, context?: AutomationContext): Promise<AutomationResult> {
        const startTime = Date.now();
        // [ADR-0150 D3] The bare name resolves for the caller's package first:
        // a run of package P's flow reaches P's own flow, else the one holder
        // in P's declared dependency closure; anything else is refused with
        // every candidate named, and nothing runs. Never dispatched, so no
        // `status`, for the reason the disabled exit below states.
        // [#31696] A name two packages hold resolves to the slot the caller
        // reaches, the same way; a caller that reaches neither is refused.
        // [#31696] A slot key is no flow's name: not found, as for any name
        // this engine holds no flow of.
        if (isSlotKeySpelling(flowName)) return { success: false, error: `Flow '${flowName}' not found` };
        const resolved = this.resolveFlowCallOfRun(flowName, context);
        if ('refusal' in resolved) return { success: false, error: resolved.refusal.message };
        // [#33386] No served holder reaches the name: as for a flow this engine does not hold.
        // [#33905] Nor does a disabled package's flow of a name it holds alone.
        if ('absent' in resolved) return { success: false, error: `Flow '${flowName}' not found` };
        return this.executeKey(resolved.key, context, startTime);
    }

    /**
     * The answer {@link RunModule.executeKey} gives a run that fails before its
     * first node: a value it was handed contains itself
     * ({@link HeldValueCycleError}), so the run cannot take its own copy, or the
     * run is past the record-change chain limit ({@link recordChangeChainRefusal}). The
     * failed-run shape of `execute()`'s failure exit — `status: 'failed'`
     * (the run was dispatched and failed), `error`, `durationMs`, `summary`,
     * `flowLabel` — with one `failed` history row, and no `errorMessage`
     * (there are no run variables to render the author's text over). Never
     * retried: either fails the same way on every attempt.
     */
    private failRunBeforeFirstNode(run: {
        runId: string; flowName: string; flow: FlowParsed; startedAt: string; startTime: number;
        context: AutomationContext | undefined; error: string;
    }): AutomationResult {
        const { runId, flowName, flow, startedAt, context, error } = run;
        const durationMs = Date.now() - run.startTime;
        const steps: StepLogEntry[] = [];
        let logged: ExecutionLogEntry | undefined;
        try {
            logged = this.recordLog({
                id: runId,
                flowName,
                flowVersion: flow.version,
                status: 'failed',
                startedAt,
                completedAt: new Date().toISOString(),
                durationMs,
                waitMs: 0,
                trigger: buildRunTrigger(context),
                steps,
                error,
            }, context);
        } catch (bookkeeping) {
            // DURABILITY, so `error`, as at `execute()`'s failure exit: the
            // caller is told the run failed, and the history row is lost.
            this.logger.error(
                `[Automation] run '${runId}' of flow '${flowName}' FAILED before its first node and its run-history ` +
                    `bookkeeping threw, so its terminal 'failed' row never landed — nothing retries the write, and ` +
                    `this run is invisible to the Runs surfaces. The caller was answered status 'failed' carrying ` +
                    `the run's error, so nothing needs re-driving on account of this line. Fix the history failure ` +
                    `in this record's meta.`,
                undefined,
                describeThrownForLog(bookkeeping),
            );
        }
        return {
            success: false,
            error,
            durationMs,
            status: 'failed',
            flowLabel: flow.label,
            summary: logged?.summary ?? summarizeRun(steps),
        };
    }

    /**
     * [#31696] {@link RunModule.execute} for the flow filed under the slot key
     * `flowName`, already resolved. Every record of the run is keyed by it.
     */
    executeKey(flowName: string, context: AutomationContext | undefined, startTime: number): Promise<AutomationResult> {
        const frame: RecordFlowFrame = { owner: this.frameOwner, outer: runningFrame(recordFlowFrames.getStore()) };
        return recordFlowFrames.run(frame, () => this.executeInFrame(flowName, context, startTime, frame));
    }

    /** The body of {@link RunModule.executeKey}, run inside `frame`. */
    private async executeInFrame(
        flowName: string, context: AutomationContext | undefined, startTime: number, frame: RecordFlowFrame,
    ): Promise<AutomationResult> {
        const flow = this.flows.get(flowName);
        // [#31696] Read with the flow, before any await: the slot's key can
        // move while the run is in flight, its package cannot.
        const runPackage = this.flowSlotPackage(flowName);

        if (!flow) {
            return { success: false, error: `Flow '${flowName}' not found` };
        }

        // Check if flow is disabled.
        //
        // [ADR-0126 §7.2] THE consult point for the activation ledger. This is
        // the one seam every entry path crosses (#11665 §2.3) — record-change,
        // schedule, time-relative, api and subflow all arrive here — which is
        // why the ADR puts the runtime refusal beside this guard instead of
        // teaching each trigger its own check.
        if (!this.isFlowEnabled(flowName)) {
            // [#9415] NEVER DISPATCHED, and the producer says which kind — the
            // remaining half of #9378's classification. `status` stays ABSENT
            // here on purpose (see the `status: 'failed'` exit below): its
            // absence is what proves the transport's 400 arm reads a verdict
            // instead of guessing, so a later edit that stamps `'failed'` on
            // this exit "for consistency" must fail a test. What the exit
            // gained is a `code`, which is the classification's own channel.
            //
            // [ADR-0126 §7.2] The ledger refusal REUSES `FLOW_DISABLED` — ⛔ no
            // new ADR-0112 ledger entry — so the distinction has to ride the
            // MESSAGE. It is a real distinction to an operator: a status
            // disable is an authoring state fixed in Studio, a ledger disable
            // is an installation choice fixed by re-enabling the packaged
            // flow, and the two have different remedies.
            return {
                success: false,
                code: 'FLOW_DISABLED',
                error: this.describeDisabledFlow(flowName),
            };
        }

        // The one place a record-change run past the chain limit is refused:
        // ahead of the start condition, so a condition that throws cannot
        // carry the chain on, and ahead of every retry attempt.
        const chainRefusal = recordChangeChainRefusal(this.collaborators.maxRecordChangeChainDepth);
        if (chainRefusal) {
            if (!chainRefusal.recorded) return { success: false, error: chainRefusal.error, flowLabel: flow.label };
            const runId = this.nextRunId();
            this.noteMintedRun(context, runId);
            const refusedContext: AutomationContext = { ...(context ?? {}) };
            stampRunFlowChecksum(refusedContext, runId, this.flowChecksumOf(flow));
            return this.failRunBeforeFirstNode({
                runId, flowName, flow, startedAt: new Date(startTime).toISOString(), startTime,
                context: refusedContext, error: chainRefusal.error,
            });
        }

        // #4792 — a real run is about to start, so if the vocabulary was never
        // sealed the ADR-0018 §M1 node-type check never ran on this engine at
        // all. Say so once. Placed after the two guards above so the trigger is
        // an execution and not a typo'd flow name (which is already loud) or a
        // flow that cannot run. See the helper for why here and not earlier.
        this.readExtensions().warnIfNodeTypeVocabularyNeverSealed();

        // Re-entrancy loop guard KEY (see `activeRecordFlows`). Only the key is
        // computed here; the CHECK itself lives downstream of the start-condition
        // gate inside the `try` below, and that placement is load-bearing — see
        // the guard block there (#8689).
        const guardRecordId = (context?.record as { id?: unknown } | undefined)?.id;
        const reentryKey = guardRecordId != null ? `${flowName}::${String(guardRecordId)}` : undefined;
        // Set ONLY by the run that actually added `reentryKey` to the active set.
        // The `finally` releases the key on this flag, never on `reentryKey`
        // alone: a re-entrant dispatch now returns from INSIDE the try (the guard
        // block below), and an unconditional delete there would release the key
        // belonging to the OUTER run still on the stack — disarming the breaker
        // for every later re-entry in that same cascade, which is precisely the
        // runaway it exists to stop.
        let reentryHeld = false;

        // Initialize the run's variable environment. Every binding a run is
        // entitled to — the flow's declared variables, the trigger record and
        // its flattened fields, `previous`, and the engine-owned `$runId` /
        // `$flowName` / `$flowLabel` — is seeded by `seedRunVariables`, the one
        // chokepoint `executeWithoutRetry` shares (#9704). See that helper for
        // why the seeding is not written out here any more.
        //
        // The run id is minted BEFORE the seeding because `$runId` is part of
        // that environment. Order-safe: `nextRunId()` is a stateless random id
        // (no counter to advance), and nothing between the old call site and
        // this one reads or mints one.
        const runId = this.nextRunId();
        const startedAt = new Date().toISOString();
        const steps: StepLogEntry[] = [];

        // ADR-0049 / #1888 — establish the run's effective execution identity
        // from flow.runAs (a COPY, never mutating the caller's context, so the
        // elevation is scoped to this run and the caller's identity is restored
        // when execute() returns). Surfaces the user-less fail-open (see helper)
        // and resolves the triggering user's real grants for `runAs:'user'` (#3356).
        // Also stamps `flowRunId` so this run's data writes are attributable to it
        // (#3456).
        let runContext: AutomationContext;
        let variables: Map<string, unknown>;
        try {
            runContext = await this.resolveRunContext(flow, context, runId);
            // Seeded AFTER the context resolves, from the resolved context: its
            // record is the run's own copy, carrying the lookups the start node
            // declares (`expand`, grafted while the context resolves).
            variables = this.seedRunVariables(flow, flowName, runContext, runId);
        } catch (err) {
            // A value the run is handed that contains itself (the record,
            // `previous`) has no copy for the run to take: the run fails
            // before its first node, answered in the failed-run shape below
            // and recorded as such, never a throw out of `execute()`. Any
            // other throw is unchanged.
            if (!(err instanceof HeldValueCycleError)) throw err;
            // [ADR-0162 Execution item 8] A run that fails before its first
            // node is recorded as a failed run: it started.
            this.noteMintedRun(context, runId);
            // [#40462] Its terminal row records the body it would have run,
            // as every other terminal exit of this leg does: the caller's
            // context, shallow-copied and stamped (the caller's object is
            // not written), as `terminalContext` is below.
            const failedContext: AutomationContext = { ...(context ?? {}) };
            stampRunFlowChecksum(failedContext, runId, this.flowChecksumOf(flow));
            return this.failRunBeforeFirstNode({
                runId, flowName, flow, startedAt, startTime, context: failedContext, error: err.message,
            });
        }
        stampFlowRunSlot(runContext, flowName, runPackage);
        // [ADR-0162 item 7] The run's root run: itself, or its parent's.
        stampRootRun(runContext, { runId, flowName, startedAt });
        stampRecordChangeChain(runContext);
        // The body this run runs, by content: its own, never its parent's.
        const flowChecksum = this.flowChecksumOf(flow);
        stampRunFlowChecksum(runContext, runId, flowChecksum);
        // [#40462] The context this leg's TERMINAL records are written with:
        // the caller's, carrying the stamp just written on the run's own copy.
        // The stamp is what the record's `flowChecksum` (and so
        // `getRunFlowChecksum`) is read from, and the caller's context never
        // carries it, so a run that ended without pausing recorded no body.
        // The resume writes from the persisted run context, which does. Only
        // the stamp is carried: the record's other context-derived columns
        // (organization fallback, trigger record) keep their caller-context
        // reading, and the caller's object is not written.
        const terminalContext: AutomationContext = { ...(context ?? {}) };
        stampRunFlowChecksum(terminalContext, runId, flowChecksum);

        try {
            // Find the start node
            const startNode = flow.nodes.find(n => n.type === 'start');
            if (!startNode) {
                // [#9415] Inside the `try`, but still a NEVER-DISPATCHED exit:
                // nothing has executed at this point — the run id and the run
                // context exist, no node does. Since #32273 registration
                // refuses a flow with no `start` node, so no door can arm one
                // and this is a defensive exit that none reaches: a trigger of
                // such a stored flow finds no flow and answers `404`. The exit
                // and its `422` mapping stay as a declared defensive path. No
                // `status`, for the reason the disabled exit above states.
                return { success: false, code: 'FLOW_NO_START_NODE', error: 'Flow has no start node' };
            }

            // Trigger-condition gate. The start node's `condition` is the predicate
            // that decides whether the trigger event should launch this flow (e.g.
            // `status == "done" && previous.status != "done"`). The engine — not the
            // trigger — owns evaluating it, so every trigger type (record-change,
            // schedule, …) and a manual `execute()` share one gate. Plain-string
            // conditions are routed through CEL so bare field references resolve.
            //
            // The evaluator is shared with `executeWithoutRetry`, which re-runs
            // this gate on every retry attempt: a condition that throws here
            // is a fault the catch below hands to the error strategy, and
            // under `strategy: 'retry'` each later attempt evaluates it again
            // rather than running the nodes ungated (see `startConditionHolds`).
            if (!startConditionHolds.call({ evaluateCondition: this.evaluateCondition }, startNode, variables, runContext)) {
                this.logger.debug(`Flow '${flowName}' skipped: start condition not met`);
                // `flowLabel` rides even here, unlike `successMessage` /
                // `summary`: it names the flow, it claims no work done, and
                // this answer reaches a runner as a 200 like any other.
                return { success: true, output: { skipped: true, reason: 'condition_not_met' }, flowLabel: flow.label };
            }

            // Re-entrancy loop guard (see `activeRecordFlows`). Breaks the SAME
            // flow re-firing for the SAME record while a prior execution is still
            // active — a self-trigger cascade whose start condition is genuinely
            // true on every pass (the 2026-07-06 incident: a `boolean` persists as
            // integer 1 on SQLite/libsql and CEL `1 != true` is true, so
            // `is_escalated != true` never tripped) would otherwise loop forever
            // and wedge the caller, fatally mid seed.
            //
            // #8689 — this check sits AFTER the start-condition gate above, and
            // the order is the contract, not a detail. The declared behaviour is
            // "a record-change flow fires only when its start condition is true",
            // and that has to hold on the re-entrant dispatch a flow's OWN write
            // causes — it cannot if the breaker returns first, because then the
            // gate is never reached on that dispatch at all. Measured before the
            // reorder, on the real kernel (a `record-after-update` flow guarded on
            // `record.status != "escalated"` whose data node writes
            // `status = "escalated"`): TWO dispatches for the record, exactly ONE
            // start-condition evaluation, and one breaker WARN. So the author's
            // guard was never what stopped the loop — the breaker was, and its own
            // message said so. The re-entrant dispatch already carries the
            // POST-write row, so evaluating first suppresses it with
            // `condition_not_met` and the breaker returns to being a backstop.
            //
            // The breaker is UNCHANGED in strength (deliberately — a stronger
            // breaker is not the repair): a condition that really is true on
            // re-entry still lands here, at the same depth, with the same WARN and
            // the same skip envelope. What changed is that reaching it now MEANS
            // something — the condition was evaluated and returned true — which is
            // why the message can state that as fact.
            const looped = reentryKey !== undefined && descendsFrom(frame, reentryKey);
            const active = reentryKey === undefined ? undefined : this.activeRecordFlows.get(reentryKey);
            if (looped) {
                // #6654 — the record id is CALLER data (nothing schema-constrains
                // it against newlines), so it rides the logger's structured slot,
                // never the message; see `forgetSuspendedRun`'s catch for the full
                // mechanism (#6299). #4632: FUNCTIONAL — stays `warn` (the run is
                // deliberately skipped and the caller reads the skip envelope).
                this.logger.warn(
                    `[automation] flow '${flowName}' re-entered for the same record while still running — breaking ` +
                        `self-trigger loop; the triggering record's id is in this record's meta. Its start condition ` +
                        `WAS evaluated on this re-fire and returned true, so the guard as authored does not exclude ` +
                        `the flow's own write-back; if it guards on a boolean field (e.g. \`is_escalated != true\`), ` +
                        `note booleans persist as 0/1 on SQLite/libsql and CEL \`1 != true\` is true.`,
                    { recordId: String(guardRecordId) },
                );
                return { success: true, output: { skipped: true, reason: 'reentrancy_loop_guard' }, flowLabel: flow.label };
            }
            if (active && (active.full || active.going >= this.collaborators.maxRecordChangeChainDepth)) {
                active.full = true;
                // [#46621] No run it descends from is in this process, so either a
                // loop leaves the process and comes back, or that many writes of
                // one record are under way at once. The first would never end.
                this.logger.warn(
                    `[automation] flow '${flowName}' had ${this.collaborators.maxRecordChangeChainDepth} runs going for the same record, ` +
                        `and no more are started until all of them have ended — this run is skipped; the triggering record's id is in this record's ` +
                        `meta. If a step of the flow calls this server over HTTP and that call writes the record again, ` +
                        `give the flow a start condition that is false once its work is done.`,
                    { recordId: String(guardRecordId) },
                );
                return { success: true, output: { skipped: true, reason: 'reentrancy_loop_guard' }, flowLabel: flow.label };
            }
            if (reentryKey) {
                if (active) active.going++;
                else this.activeRecordFlows.set(reentryKey, { going: 1, full: false });
                frame.key = reentryKey;
                reentryHeld = true;
            }
            // [ADR-0162 Execution item 8] Past both gates the run is dispatched
            // and leaves a history row whatever it ends in. Neither skip above
            // records one, so neither names a run here ({@link DispatchModule.runStartedFor}).
            this.noteMintedRun(context, runId);
            // Until the `finally` below: its first pause is stored by then, or it has ended.
            this.beginFirstRun({ runId, flowName, flowVersion: flow.version, startedAt, startTime, context: runContext });

            // Validate node input schemas before execution. [#9889] The same
            // call sits in `executeWithoutRetry` — every retry attempt must be
            // refused by the same guard that refused attempt 1; see the guard's
            // own doc for the chokepoint contract.
            this.validateNodeInputSchemas(flow, variables);

            // DAG traversal execution
            await this.executeNode(startNode, flow, variables, runContext, steps);

            // Collect output variables
            const output: Record<string, unknown> = {};
            if (flow.variables) {
                for (const v of flow.variables) {
                    if (v.isOutput) {
                        output[v.name] = variables.get(v.name);
                    }
                }
            }

            const durationMs = Date.now() - startTime;

            // [#16274] THE RUN IS OVER AND IT SUCCEEDED. Everything from here
            // to the return is BOOKKEEPING ABOUT that fact, and the `catch`
            // below this `try` exists for NODE failures — so a throw out of the
            // history write was handled as though a node had thrown: the arm
            // recorded a `failed` row carrying the history driver's own text as
            // the run's error and answered `status: 'failed'` for a run whose
            // every node succeeded. This is the guard PR #16273 landed on
            // `AutomationEngine#resumeInternal`'s completion path, now on the two
            // INITIAL-execution paths that card deliberately scoped out — this
            // one and {@link RunModule.executeWithoutRetry}'s.
            //
            // ⚠️ MEASURED, and sharper than the report assumed: under
            // `errorHandling.strategy: 'retry'` that false `failed` is handed
            // to {@link RunModule.retryExecution} by the strategy branch in the catch
            // below, whose loop reads `result.success` — so it RE-EXECUTES a
            // flow that already finished. `1 + maxRetries` runs of every node,
            // unattended, inside this one call, with the side effects repeated
            // each time and one `failed` history row per attempt. That is the
            // DOUBLE RUN #15944 was graded sharp for, reached here with no
            // operator action at all, where #15944's needed an operator to
            // restore and resume.
            //
            // Two statements inside `recordLog` reach that catch on the
            // terminal path, and neither is hypothetical:
            //
            //  1. the run-summary line `this.logger.info(line, meta)` — on by
            //     default (`runSummaryLog: 'info'`) and calling a
            //     HOST-INJECTED `Logger`, so it needs no store at all;
            //  2. `store.recordTerminal(record)` throwing SYNCHRONOUSLY — the
            //     `void write.catch(...)` beneath that call only ever sees a
            //     returned promise's rejection (both shipped stores are
            //     `async` and cannot; `SuspendedRunStore` is an exported
            //     interface with an optional `recordTerminal`, so a host store
            //     is unconstrained, and one returning a non-thenable makes
            //     `write.catch` itself a synchronous `TypeError`). On THAT
            //     variant the unguarded code did not even answer `failed`: the
            //     catch arm's own `recordLog({ status: 'failed' })` threw again
            //     out of the same store and escaped `execute()` entirely,
            //     rejecting a promise `AutomationResult` is declared for.
            //
            // The guard restores the invariant `recordLog`'s own doc states —
            // "a history write must NEVER block or break the run that produced
            // it" — which that call was relied upon to keep and did not.
            //
            // ⛔ NOT a widening of anything: no exit gains a status it did not
            // have, the node-failure arm below is untouched (a genuine node
            // throw still lands there, still records `failed`, still retries),
            // and the failure is REPORTED rather than swallowed — see the
            // catch.
            let logged: ExecutionLogEntry | undefined;
            try {
                logged = this.recordLog({
                    id: runId,
                    flowName,
                    flowVersion: flow.version,
                    status: 'completed',
                    startedAt,
                    completedAt: new Date().toISOString(),
                    durationMs,
                    // [#32284] The initial execution never paused: a measured 0.
                    waitMs: 0,
                    trigger: buildRunTrigger(context),
                    steps,
                    output,
                }, terminalContext);
            } catch (bookkeeping) {
                // #4632 verdict: DURABILITY, so `error` — the caller is told
                // the truthful thing (the run completed), which is exactly
                // what makes the rest invisible from the outside: the terminal
                // history row never landed, nothing retries it, and no
                // envelope carries a word about it. Consequence and fix in the
                // first line, per AGENTS.md. Said ONCE per run, not once per
                // failed write.
                //
                // ⚠️ The level is the precedent's (#16273, #15555) and is NOT
                // a raise under the published-sink ruling (commit e238c79f0): that ruling forbids raising a site to
                // `error` where doing so means GROWING `error?` onto a
                // published sink that lacks it, and this sink — `Logger` from
                // `@objectstack/spec/contracts` — declares `error(message,
                // error?, meta?)` as a REQUIRED member (only `fatal?`,
                // `child?` and `withTrace?` are optional). Nothing is widened,
                // which is also why the two precedents on this same sink could
                // land `error`.
                //
                // THIRD argument per `error(message, error?, meta?)`; the
                // `Error` slot stays empty on purpose (#5575), and the thrown
                // text goes to the structured slot rather than into the
                // message (#6499).
                this.logger.error(
                    `[Automation] run '${runId}' of flow '${flowName}' COMPLETED successfully but its ` +
                        `run-history bookkeeping threw, so its terminal history row never landed — nothing ` +
                        `retries it, the caller is told the run succeeded, and after the next restart this ` +
                        `run is invisible to the Runs surfaces while the approvals sweeps read it as ` +
                        `never-finished. The run itself is COMPLETE and must NOT be re-run or retried. Fix ` +
                        `the history failure in this record's meta.`,
                    undefined,
                    describeThrownForLog(bookkeeping),
                );
            }
            // [#16274] Recomputed when the guard above had to abandon
            // `recordLog`: the same pure function of the same steps that
            // `recordLog`'s own first statement runs, so the two spellings
            // cannot disagree. Same shape as `resumeInternal`'s (#15944).
            const summary = logged?.summary ?? summarizeRun(steps);

            return {
                success: true,
                output,
                durationMs,
                // [#9414] The flow author's own completion text, on the exit
                // every TRIGGERED run leaves through. `AutomationResult`
                // declares this pair as a general terminal-result feature —
                // "`successMessage` is set on terminal success, `errorMessage`
                // on failure" — but `resumeInternal` was the only producer, so
                // the author's words reached a caller only when the run
                // happened to pause and be resumed. A flow dispatched straight
                // through `POST /api/v1/automation/:name/trigger` (or the
                // legacy `trigger/:name` the SDK calls) carried nothing. Same
                // declaration, two behaviours decided by ROUTE rather than by
                // authoring — the shape ADR-0049's enforce-or-remove exists to
                // stop, and this is the restoration half of it, not a new key.
                //
                // ⚠️ TERMINAL exits only, which is the whole boundary. The
                // paused return below carries neither (the run has not
                // finished; `resumeInternal` stamps the message when it later
                // ends). Neither do the SKIP exits above — `condition_not_met`
                // and `reentrancy_loop_guard` return `success: true` for a run
                // that executed no node, so stamping "Opportunity created!" on
                // one would be a toast about work nobody did. They carry no
                // `summary` for exactly the same reason.
                //
                // [#28054] Rendered, not copied: a `{{ }}` template over the
                // variables the run finished with, in the run's locale.
                successMessage: this.renderFlowTerminalMessage(
                    flowName, 'successMessage', flow.successMessage, variables, runContext,
                ),
                // The authored flow name for the runner header and the
                // completion toast — on EVERY evaluation's result, paused and
                // terminal alike (see `AutomationResult.flowLabel`).
                flowLabel: flow.label,
                // #4354 — hand the counts back synchronously so a caller
                // (a `subflow` roll-up, a runtime test asserting the sweep wrote
                // something) never has to re-read the run to learn what it did.
                summary,
                // #32861 — the values and the records a write step did not store, so the door
                // that started the run can tell its caller. Omitted when none.
                ...withWriteReports(steps),
            };
        } catch (err: unknown) {
            // [#15788] The run REFUSED — an `end` node declaring
            // `outcome: 'refused'`, or (#18110 / #18555) a node whose own child
            // run refused. Tested FIRST, beside the
            // pause and for the same reason: this is NOT a failure either, and
            // a signal recognised only by the arm below would be recorded as
            // one. The shape is `finishRefusedRun`'s — one method, all three
            // producers.
            if (isRefusalSignal(err)) {
                return this.finishRefusedRun({
                    runId, flowName, flowVersion: flow.version,
                    startedAt, durationMs: Date.now() - startTime, waitMs: 0,
                    steps, flow, variables,
                    refusalMessage: err.message, context: terminalContext,
                });
            }
            // A node asked to suspend the run (ADR-0019 durable pause). Snapshot
            // the live state, record a `paused` log, and return the run id so the
            // caller can later `resume()` it. This is NOT a failure.
            if (isSuspendSignal(err)) {
                const durationMs = Date.now() - startTime;
                // [#32284] The run's first pause: nothing waited yet, so all
                // of `durationMs` was execution — the clock the resume reads.
                const waitMs = 0;
                // #7639 — ONE snapshot expression feeding BOTH consumers: the
                // continuation the run will resume from, and the `paused` log
                // entry run-detail serves. Same object, so what an operator
                // reads can never disagree with what the run holds. See
                // {@link ExecutionLogEntry.variables} for why the log carries it.
                const variablesSnapshot = Object.fromEntries(variables);
                await this.persistSuspendedRun({
                    runId,
                    flowName,
                    flowVersion: flow.version,
                    flowChecksum: this.flowChecksumOf(flow),
                    nodeId: err.nodeId,
                    nodeType: err.nodeType,
                    variables: variablesSnapshot,
                    steps,
                    context: runContext,
                    startedAt,
                    startTime,
                    activeMs: activeMsAtPause(durationMs, waitMs),
                    correlation: err.correlation,
                    screen: err.screen,
                });
                this.recordLog({
                    id: runId,
                    flowName,
                    flowVersion: flow.version,
                    status: 'paused',
                    startedAt,
                    durationMs,
                    waitMs,
                    trigger: buildRunTrigger(context),
                    steps,
                    variables: variablesSnapshot,
                }, context);
                // [#38876] Stored first; a branch still running beside the
                // pause is judged as it settles, never waited on here.
                void this.watchLateBranches(runId, err);
                return {
                    success: true,
                    status: 'paused',
                    runId,
                    durationMs,
                    screen: err.screen,
                    flowLabel: flow.label,
                };
            }

            const errorMessage = err instanceof Error ? err.message : String(err);

            // Record failed execution log
            const durationMs = Date.now() - startTime;
            // [#17562] THE RUN IS OVER AND IT FAILED, and this `catch` IS the
            // handler for that failure — there is no outer one. So a throw out
            // of THIS history write escaped `execute()` entirely and left it a
            // REJECTED PROMISE, where its declared return type is an
            // `AutomationResult`. The FAILURE-arm half of the guard #16274
            // landed on the completion arm of this same method, and the same
            // shape #15555 landed on `AutomationEngine#resumeInternal`'s failure arm.
            //
            // ⚠️ What is lost is the SHAPE, not the verdict — which is why this
            // is a narrower defect than #16274's and still a contract
            // violation. The run genuinely failed, so nothing misleads an
            // operator: no false `failed`, no double run. But the caller that
            // branches on `{ success: false, status: 'failed' }` gets an
            // exception instead, so the transport's `status` arm (#9378) is
            // bypassed and `errorMessage` (#9414) and `summary` (#4354) never
            // arrive — a REST route or SDK caller sees a 500-class throw for a
            // run that had a perfectly good failure envelope waiting, and the
            // NODE's own error text is replaced by the history driver's.
            //
            // The two statements inside `recordLog` that reach here are the
            // ones stated at the completion site above: the default-on
            // run-summary line `this.logger.info(line, meta)` calling a
            // HOST-INJECTED `Logger`, and `store.recordTerminal(record)`
            // throwing SYNCHRONOUSLY — which the `void write.catch(...)`
            // beneath that call cannot see, because it only ever observes a
            // RETURNED promise's rejection.
            //
            // The guard restores the invariant `recordLog`'s own doc states —
            // "a history write must NEVER block or break the run that produced
            // it" — which this call was relied upon to keep and did not.
            //
            // ⛔ NOT a widening of this arm's meaning: the suspend arm above,
            // the `InputSchemaViolationError` refusal below and the
            // `strategy: 'retry'` branch are all untouched, a genuine node
            // failure still records `failed` with the node's own text, and the
            // retry budget is unchanged — pinned by two controls.
            let logged: ExecutionLogEntry | undefined;
            try {
                logged = this.recordLog({
                id: runId,
                flowName,
                flowVersion: flow.version,
                status: 'failed',
                startedAt,
                completedAt: new Date().toISOString(),
                durationMs,
                waitMs: 0,
                trigger: buildRunTrigger(context),
                steps,
                error: errorMessage,
            }, terminalContext);
            } catch (bookkeeping) {
                // #4632 verdict: DURABILITY, so `error` — the caller is told a
                // truthful thing (the run failed, with the node's own text),
                // which is exactly what makes the rest invisible from the
                // outside: the terminal history row never landed, nothing
                // retries it, and no envelope carries a word about it.
                // Consequence and fix in the first line, per AGENTS.md. Said
                // ONCE per abandoned write.
                //
                // ⚠️ NOT the rule's third answer ("a failure handed to the
                // CALLER is not a degradation at all"): what is handed to the
                // caller is the NODE's failure. The bookkeeping failure is
                // handed to nobody, and it is a durability loss — which is why
                // `recordLog` is in `DURABILITY_CRITICAL_CALLEES`.
                //
                // ⚠️ The level is the precedent's (#15555, #16273, #16274) and
                // is NOT a raise under the published-sink ruling (commit e238c79f0): that ruling forbids raising a
                // site to `error` where doing so means GROWING `error?` onto a
                // published sink that lacks it, and this sink — `Logger` from
                // `@objectstack/spec/contracts` — declares `error(message,
                // error?, meta?)` as a REQUIRED member. Nothing is widened and
                // no sink type changes in this diff.
                //
                // THIRD argument per `error(message, error?, meta?)`; the
                // `Error` slot stays empty on purpose (#5575), and the thrown
                // text goes to the structured slot rather than into the message
                // (#6499).
                this.logger.error(
                    `[Automation] run '${runId}' of flow '${flowName}' FAILED and its run-history ` +
                        `bookkeeping threw, so its terminal 'failed' row never landed — nothing retries the ` +
                        `write, and after the next restart this run is invisible to the Runs surfaces while ` +
                        `the approvals sweeps read it as never-finished. The run's OWN failure IS reported: ` +
                        `the caller was answered status 'failed' carrying the node's error, so nothing ` +
                        `needs re-driving on account of this line. Fix the history failure in this record's ` +
                        `meta.`,
                    undefined,
                    describeThrownForLog(bookkeeping),
                );
            }

            // [#10025] NEVER DISPATCHED, ruled NON-RETRYABLE (maintainer,
            // 2026-08-20, Option B taken whole). The guard's verdict is a pure
            // function of the flow definition — `validateNodeInputSchemas`
            // deliberately ignores its variables parameter — so attempt 2
            // cannot answer differently than attempt 1, and handing this throw
            // to `retryExecution` below would burn the whole retry budget
            // (backoff delays included) re-deriving a certainty into
            // 1 + maxRetries identical failed rows. Short-circuiting HERE,
            // before the strategy branch, is the ruling's whole content:
            // `strategy: 'retry'` changes nothing about this exit, and the ONE
            // failed row recorded above is the run history's entire account of
            // the refusal.
            //
            // The envelope matches its never-dispatched siblings
            // (`FLOW_DISABLED`, `FLOW_NO_START_NODE` — #9378/#9415): a `code`
            // and NO `status`, whose absence is the discriminator the
            // transport's 422 arm reads (see the `status: 'failed'` exit
            // below). No `errorMessage` / `summary` either — those are a RUN's
            // artefacts, and no node executed.
            //
            // The #9889 parity floor underneath is UNTOUCHED: the guard is
            // still called identically by both attempt paths, so if any route
            // ever reaches `executeWithoutRetry` without crossing this catch,
            // the refusal still fires — just without this classification.
            // This arm decides what `execute()` does with the verdict; it
            // never weakens who renders it.
            if (err instanceof InputSchemaViolationError) {
                return {
                    success: false,
                    code: 'FLOW_INPUT_SCHEMA_INVALID',
                    error: errorMessage,
                };
            }

            // Error handling strategy.
            //
            // [#9510] ⚠️ This handoff can now return a NON-TERMINAL result: a
            // retry attempt that reaches a pausing node comes back as
            // `{ success: true, status: 'paused', runId }` — the same shape the
            // suspend arm above returns — and `execute()` forwards it
            // unchanged, so its contract is ONE answer per situation rather
            // than one per attempt number. Deliberate, not incidental: a caller
            // branching on `status` sees no difference between a pause on
            // attempt 1 and a pause on attempt 3, which is what
            // `AutomationResult` already promises.
            //
            // ⚠️ The `runId` that comes back is then the PAUSED ATTEMPT's, not
            // this failed first attempt's. They are different runs with
            // different log rows, and the paused one is the key
            // `persistSuspendedRun` stored the continuation under — so it is
            // the only id `resume()` can be called with.
            if (flow.errorHandling?.strategy === 'retry') {
                return this.retryExecution(
                    flowName, context, startTime, flow.errorHandling, flow.errorMessage, flow.label,
                );
            }
            return {
                success: false,
                error: errorMessage,
                durationMs,
                // [#9378] RAN AND FAILED, said by the producer that knows —
                // the same lifecycle verdict this exit just wrote to the run
                // log two statements up, now also on the result.
                //
                // Load-bearing, not decoration: `execute()` has four OTHER
                // `success: false` exits that never dispatched anything (flow
                // not found, flow disabled, no start node, and the
                // input-schema refusal in the arm above), and a transport
                // cannot tell them from this one without either a message
                // regex or sniffing `summary` / `durationMs` — the
                // tolerant-consumer shape PD #12 forbids, and the one #8684
                // deliberately did not reproduce on the resume route. Those
                // four exits carry NO `status`, this one carries `'failed'`,
                // so "the run dispatched and was rejected" is a fact the route
                // reads rather than infers.
                //
                // [#9415] Three of those four now also carry a `code`
                // (`FLOW_DISABLED`, `FLOW_NO_START_NODE`, and #10025's
                // `FLOW_INPUT_SCHEMA_INVALID`) so the transport can
                // answer them 409/422 instead of 200. That did NOT retire the
                // rule above — it sharpened it. The `status` absence is still
                // the discriminator this arm is read by, and it is the reason
                // the never-dispatched exits must never acquire `status`: a
                // tidy-up that stamped `'failed'` on all of them would put
                // every refusal back on this 400 arm, silently.
                //
                // `status` and not a `code`, and that division SURVIVED the
                // union widening: #9415 added `'FLOW_DISABLED'` /
                // `'FLOW_NO_START_NODE'` for the two never-dispatched exits,
                // and this exit still classifies with `status` alone. The two
                // fields answer different questions — `code` says WHY a
                // dispatch was refused, `status` says how a run that started
                // ended — and a run that reached here has no refusal to name.
                // `status?: 'completed' | 'paused' | 'failed'` is declared,
                // documented as the run's lifecycle verdict, and already the
                // value recorded in the log.
                status: 'failed',
                // [#9414] The author's failure text, BESIDE the raw `error`
                // rather than instead of it. The transport folds `error` into
                // the ADR-0112 message and carries this one in
                // `error.details.errorMessage` — the single place the console
                // reads it from (objectui `flowResponse.ts`, PR #4899). The
                // envelope has no `data`, so a producer that leaves this absent
                // does not degrade to a plainer toast: the consumer falls back
                // to the raw node error text, which is what every non-screen
                // flow showed until now.
                //
                // [#28054] Rendered over the variables at the failure point
                // (`$error` included), in the run's locale.
                errorMessage: this.renderFlowTerminalMessage(
                    flowName, 'errorMessage', flow.errorMessage, variables, runContext,
                ),
                flowLabel: flow.label,
                // A failed run's counts matter MORE, not less: they say how far
                // it got before dying — how many rows it had already written.
                // [#17562] Recomputed when the guard above had to abandon
                // `recordLog`: the same pure function of the same steps that
                // `recordLog`'s own first statement runs, so the two spellings
                // cannot disagree. Same shape as #15555's.
                summary: logged?.summary ?? summarizeRun(steps),
                // [#24914, ruling B′] The refusal the failing node's data call met,
                // beside the unchanged `error`: `userMessage` / `innerRefusal`, read
                // off the brand the node's throw carries (`inner-refusal.ts`) — `{}`
                // for a throw that met none, so nothing is invented.
                ...readCarriedRefusal(err),
            };
        } finally {
            const firstRunEnded = this.endFirstRun(runId);
            // Release the re-entrancy guard for this (flow, record). Runs before
            // the returned promise settles, so an error-retry re-run (whose inner
            // execute happens after its own await) is not falsely blocked.
            //
            // Gated on `reentryHeld`, NOT on `reentryKey` (#8689): since the guard
            // check moved below the start-condition gate, a run can now leave this
            // try WITHOUT owning the key — the re-entrant dispatch that tripped the
            // breaker, and a condition-not-met skip. Deleting then would release
            // the OUTER run's key and disarm the breaker mid-cascade.
            if (reentryHeld && reentryKey) {
                frame.key = undefined;
                const active = this.activeRecordFlows.get(reentryKey);
                if (active && --active.going === 0) this.activeRecordFlows.delete(reentryKey);
            }
            await firstRunEnded;
        }
    }

    /** `run` starts: until {@link RunModule.endFirstRun}, what a run it started ends with waits for it, here and in other processes. */
    private beginFirstRun(run: RunUnderWay): void {
        this.firstRuns.add(run.runId);
        this.collaborators.firstRunMarks.begin(run);
    }

    /** The first run of `runId` has stored its pause, or ended. Lets go of it at once; resolves when its mark is gone too. */
    private endFirstRun(runId: string): Promise<void> {
        this.firstRuns.delete(runId);
        return this.collaborators.firstRunMarks.end(runId);
    }

    /** `AutomationEngine#runRegion`; the method's docblock there is its contract. */
    runRegion(
        region: FlowRegionParsed,
        variables: Map<string, unknown>,
        context: AutomationContext,
        grouping?: { parentNodeId: string; iteration?: number; branch?: number; regionKind?: string; retryAttempt?: number },
        partialSteps?: StepLogEntry[],
    ): Promise<StepLogEntry[]> {
        // The body lives in ./dag-traversal.ts (#25222).
        // [#33661] Inside a dry run the body runs the dry run's nodes, so a
        // container's region writes nothing and sends nothing either.
        const dryExecuteNode = activeDryRunExecuteNode();
        const host: ThisParameterType<typeof runRegion> = {
            executeNode: dryExecuteNode ?? ((...a) => this.executeNode(...a)),
            resolveSuspensionChainForCancel: this.resolveSuspensionChainForCancel,
            cancelRun: this.engineCancelRun,
            logger: this.logger,
        };
        return runRegion.call(host, region, variables, context, grouping, partialSteps);
    }

    /**
     * Retry execution with exponential backoff, jitter, and recursive protection.
     * Uses an iterative loop with an internal retry flag to prevent recursive call stacking.
     *
     * ⚠️ [#9510] NOT a terminal-only method. Three results leave it: an attempt
     * that succeeded, the exhausted-budget failure at the bottom, and — since
     * the ADR-0019 suspend arm was restored to `executeWithoutRetry` — an
     * attempt that PAUSED, returned unchanged from inside the loop. The paused
     * one is non-terminal: the run is durably suspended and finishes later
     * through `resume()`, not here. Its readers are told so explicitly (the
     * loop below, `execute()`'s handoff, and the flow-dispatch status table in
     * `@objectstack/runtime`) rather than discovering it by falling through a
     * `success` check — a non-terminal result reaching a reader that assumes
     * terminal is how this defect becomes a different one.
     *
     * Reads the PARSED `errorHandling` block straight — no `??` fallbacks
     * (#4247). It used to declare every knob optional and re-state a default
     * for each, and one of those copies disagreed with the schema
     * (`maxRetries ?? 3` against `.default(0)`), which made the retry count a
     * function of how the flow reached the engine rather than of what its
     * author wrote. `this.flows` only ever holds `FlowSchema.parse` output —
     * `registerFlow` parses, and the version-history rollback re-seats a
     * previously parsed snapshot — so every field below is present, and typing
     * the parameter as the parsed shape is what keeps a second set of defaults
     * from growing back here: a knob the spec stops defaulting becomes a
     * compile error, not a silent engine-side guess.
     *
     * `flowErrorMessage` is the author's terminal failure text
     * (`flow.errorMessage`), passed for the same reason `errorHandling` is
     * passed rather than re-read: `execute()` already holds the parsed flow,
     * and the exhausted exit below must report the definition THIS dispatch
     * started under — not whatever a hot-reload re-registered under the same
     * name while the loop slept between attempts (#9414). `flowLabel` is
     * passed for the same reason.
     *
     * [#28054] `flowErrorMessage` is a `{{ }}` template, rendered over the
     * variables at the failure point — and those are the LAST attempt's, which
     * only that attempt holds. So each attempt is handed this template and
     * renders it at its own failure exit, and the exhausted exit reports the
     * last attempt's rendering: still the definition this dispatch started
     * under, filled from the run that failed last. An attempt that never
     * dispatched (its flow vanished or was disabled between attempts) bound no
     * variable, so the template renders over none.
     */
    private async retryExecution(
        flowName: string,
        context: AutomationContext | undefined,
        startTime: number,
        errorHandling: NonNullable<FlowParsed['errorHandling']>,
        flowErrorMessage: string | undefined,
        flowLabel: string,
    ): Promise<AutomationResult> {
        // `maxRetries >= 1` is guaranteed under `strategy: 'retry'` — the schema
        // refuses the zero-attempt spelling of "retry" (#4247), so reaching this
        // method always means at least one re-run.
        // `backoffMs` (was `retryDelayMs`) since spec 17.0.0 — `errorHandling`
        // now carries the converged `RetryPolicySchema` contract, so this reads
        // the same key the `try_catch` executor and `runWithPolicy` read
        // (#4661, #4964). Destructured, not `??`-defaulted: the parsed block is
        // the only source of these numbers (#4247).
        const {
            maxRetries,
            backoffMs: baseDelay,
            backoffMultiplier: multiplier,
            maxRetryDelayMs: maxDelay,
            jitter: useJitter,
        } = errorHandling;

        let lastError = 'Max retries exceeded';
        // [#24914, ruling B′] The refusal the LAST attempt met, kept paired
        // with `lastError` so the exhausted exit never reports one attempt's
        // text beside another attempt's refusal.
        let lastCarried: CarriedRefusal = {};
        // [#28054] The last attempt's rendering of `flowErrorMessage`, paired
        // with `lastError` the same way.
        let lastErrorMessage: string | undefined;
        for (let i = 0; i < maxRetries; i++) {
            // Calculate delay with exponential backoff
            let delay = Math.min(baseDelay * Math.pow(multiplier, i), maxDelay);
            if (useJitter) {
                delay = delay * (0.5 + Math.random() * 0.5);
            }
            await new Promise(r => setTimeout(r, delay));

            // Execute directly without recursion into retryExecution again
            const result = await this.executeWithoutRetry(flowName, context, { errorMessage: flowErrorMessage });
            // [#9510] THE THIRD STATE, read deliberately and BEFORE `success`.
            // Since the ADR-0019 suspend arm was restored to
            // `executeWithoutRetry`, an attempt can end NON-TERMINAL: the run
            // asked to pause, its continuation is persisted under
            // `result.runId`, and it is waiting for a `resume()` that may
            // arrive days later. Returning it is the only correct answer —
            // re-running the flow would start the paused work a SECOND time
            // while the first continuation is still live and resumable, which
            // is what the pre-repair loop did on every remaining attempt.
            //
            // ⛔ Not left to the `result.success` line below, even though a
            // paused result is `success: true` and would fall through it today.
            // That line means "this attempt SUCCEEDED, stop retrying" — a
            // different sentence about a different outcome — and a
            // non-terminal result recognised only by a branch that names
            // something else is one edit away from being misread again. The
            // reason this returns is the PAUSE, so the pause is what it tests.
            //
            // ⛔ And it weakens no retry accounting: nothing above is skipped,
            // reset or shortened, `maxRetries` still bounds the loop, and a
            // genuinely failing attempt still consumes one. The loop stops here
            // only because this attempt did not fail.
            if (result.status === 'paused') return result;
            if (result.success) return result;
            lastError = result.error ?? 'Unknown error';
            lastCarried = carriedRefusalOfResult(result);
            lastErrorMessage = result.status === 'failed'
                ? result.errorMessage
                : this.renderFlowTerminalMessage(flowName, 'errorMessage', flowErrorMessage, new Map(), context ?? {});
        }
        // [#9378] Same "ran and was rejected" class as `execute()`'s own failure
        // exit — every attempt above dispatched the flow — so it carries the
        // same lifecycle verdict, and a transport answers it the same way.
        // Without it, a flow whose author chose `errorHandling.strategy:
        // 'retry'` would be the ONE failure shape that still rode HTTP 200.
        //
        // [#9414] `errorMessage` for the same structural reason: this is a
        // DIFFERENT terminal exit from `execute()`'s own failure return — a
        // flow under `strategy: 'retry'` is handed off above and never reaches
        // that one — so a repair that stopped at `execute()` would leave the
        // author's message missing for precisely the runs most likely to need
        // it, the ones that failed over and over.
        return {
            success: false,
            error: lastError,
            durationMs: Date.now() - startTime,
            status: 'failed',
            errorMessage: lastErrorMessage,
            flowLabel,
            ...lastCarried,
        };
    }

    /**
     * Append a run to the in-memory ring buffer, fold its {@link FlowRunSummary},
     * log the one-line-per-run summary (#4354) and mirror a terminal run to
     * durable history.
     *
     * @returns the same entry, now carrying `summary` — so a caller returning an
     *   {@link AutomationResult} hands the counts straight back without a second
     *   fold or a `getRun` round-trip.
     */
    // [#10101] `context` is the run's {@link AutomationContext}, passed by
    // every call site (the same value each already hands `buildRunTrigger`) so
    // a TERMINAL record can carry the two organization-attribution inputs the
    // durable store resolves from: the triggering record snapshot (the
    // SUBJECT — primary, per the cloud#1395 Option A ruling) and the acting
    // tenant (the ruled fallback). Threaded as a parameter rather than read
    // off the entry because `ExecutionLogEntry` deliberately keeps the
    // published `trigger` block's shape (`ExecutionLogSchema`).
    // [#13909] `consumedSuspension` is the suspension a resume consumed before
    // the downstream node threw, passed ONLY by that one call site and copied
    // straight onto the {@link RunRecord} below. It is deliberately a parameter
    // rather than a field of {@link ExecutionLogEntry}: that interface is
    // served verbatim by `GET /automation/:name/runs/:runId`, so carrying a
    // whole variable map and run context on it would publish a paused run's
    // internals for every failed run — a disclosure change with no card behind
    // it, and the exact widening #7639 refused when it added `variables` to the
    // `paused` sites only.
    recordLog(
        entry: ExecutionLogEntry,
        context?: AutomationContext,
        consumedSuspension?: SuspendedRun,
    ): ExecutionLogEntry {
        // [#31696] A run whose key moved in flight is recorded where it moved.
        const filed = this.flowKeyNow(entry.flowName);
        if (filed !== entry.flowName) entry = { ...entry, flowName: filed };
        // First, as the history write below can throw: the claims a time trigger made for the run.
        this.dispatch().paused.noteRunLogged(entry, context);
        // The body lives in ./run-history.ts (#25222).
        const readStore = () => this.store;
        const host: ThisParameterType<typeof recordLog> = {
            executionLogs: this.executionLogs,
            maxLogSize: this.maxLogSize,
            runSummaryLog: this.runSummaryLog,
            logger: this.logger,
            get store() { return readStore(); },
            compactStepsForHistory: (...a) => this.compactStepsForHistory(...a),
            consumedSuspensions: this.consumedSuspensions,
        };
        const logged = recordLog.call(host, entry, context, consumedSuspension);
        // [#38708] The run parked again or ended: its ring entry answers
        // `getRun` from here, not the advancing mark its resume set.
        // [#40798] Its shared entry, if any, is withdrawn with it.
        this.advancingRuns.release(logged.id);
        // The body a finished run ran, beside its ring entry (see {@link RunModule.getRunFlowChecksum}).
        const checksum = runRecordFlowChecksum(context, logged.id, consumedSuspension);
        if (checksum !== undefined && isTerminalRunStatus(logged.status)) this.entryFlowChecksums.set(logged, checksum);
        // …and the run's organization, off the context its row is stamped from.
        const organization = readRunOrganization(this.store, { context: context ?? {} });
        if (organization !== undefined) this.entryOrganizations.set(logged, organization);
        return logged;
    }

    /**
     * Compact a run's step log for durable history. Delegates to the region-aware
     * {@link compactStepLogForHistory} (#3234): under {@link MAX_PERSISTED_HISTORY_STEPS}
     * the log is kept whole (stacks stripped); over budget it keeps the run's
     * structural backbone (top-level + container steps + every failure) plus the
     * most recent body steps, so a long loop's container survives and the Runs
     * surface can still nest what it retains.
     */
    private compactStepsForHistory(steps: StepLogEntry[]): StepLogEntry[] {
        return compactStepLogForHistory(steps, MAX_PERSISTED_HISTORY_STEPS);
    }

    /**
     * Generate a process-unique run id. Includes a random component so ids do
     * not collide with runs persisted by a previous process lifetime (a plain
     * incrementing counter would reissue `run_1` after a restart, clashing with
     * a still-suspended durable run).
     */
    private nextRunId(): string {
        // The body lives in ./dispatch-claims.ts (#25222).
        return nextRunId();
    }

    /** Note the run started for `context`, and tell the store that nothing is stored of it yet ({@link StoredRunHints.noteMinted}). */
    private noteMintedRun(context: AutomationContext | undefined, runId: string): void {
        this.dispatch().noteRunStarted(context, runId);
        (this.store as Partial<StoredRunHints> | undefined)?.noteMinted?.(runId);
    }

    /** `AutomationEngine#getRunFlowChecksum`; the method's docblock there is its contract. */
    getRunFlowChecksum(runId: string): Promise<string | undefined> {
        // The body lives in ./run-flow-checksum.ts.
        const readStore = () => this.store;
        const host: ThisParameterType<typeof getRunFlowChecksum> = {
            executionLogs: this.executionLogs,
            entryFlowChecksums: this.entryFlowChecksums,
            get store() { return readStore(); },
        };
        return getRunFlowChecksum.call(host, runId);
    }

    /** `AutomationEngine#listRuns`; the method's docblock there is its contract. */
    listRuns(
        flowName: string,
        options?: { limit?: number; status?: ExecutionStatus },
    ): Promise<ExecutionLogEntry[]> {
        // The body lives in ./run-history.ts (#25222).
        const host: ThisParameterType<typeof listRuns> = {
            listRunsPage: this.engineListRunsPage,
        };
        return listRuns.call(host, flowName, options);
    }

    /** `AutomationEngine#listRunsPage`; the method's docblock there is its contract. */
    listRunsPage(
        flowName: string,
        options?: { limit?: number; status?: ExecutionStatus } & RunReadScope,
    ): Promise<RunListResult> {
        // The body lives in ./run-history.ts (#25222).
        const readStore = () => this.store;
        const host: ThisParameterType<typeof listRunsPage> = {
            executionLogs: this.executionLogs,
            get store() { return readStore(); },
            suspendedRunToLogEntry: (...a) => this.suspendedRunToLogEntry(...a),
            logger: this.logger,
            runRecordToLogEntry: (...a) => this.runRecordToLogEntry(...a),
            organizationOfRun: (...a) => this.organizationOfRun(...a),
            organizationOfEntry: (...a) => this.organizationOfEntry(...a),
        };
        return listRunsPage.call(host, flowName, options);
    }

    /** The body of `IAutomationService.runReadsWithin`, whose docblock is its contract; the rule is ./run-organization-scope.ts. */
    runReadsWithin(organizations: ServedOrganizations): ReturnType<NonNullable<IAutomationService['runReadsWithin']>> {
        const within = { organizations: [...organizations] };
        return {
            listRunsPage: (flowName, options) => this.listRunsPage(flowName, { ...options, ...within }),
            getRun: (runId) => this.getRun(runId, within),
        };
    }

    /** The organization a stored or advancing run is of, `undefined` where it cannot be told. */
    organizationOfRun(run: SuspendedRun): string | null | undefined {
        return readRunOrganization(this.store, run);
    }

    /**
     * The organization a ring entry's run is of, `undefined` where it was not
     * recorded. A run whose context names none is asked of its stored row,
     * which may have been filed under one ({@link storedRunOrganization}).
     */
    async organizationOfEntry(entry: ExecutionLogEntry): Promise<string | null | undefined> {
        const recorded = this.entryOrganizations.get(entry);
        if (recorded !== null || !this.store || this.unownedEntries.has(entry)) return recorded;
        const { organization, settled } = await storedRunOrganization(this.store, entry.id);
        if (typeof organization === 'string') this.entryOrganizations.set(entry, organization);
        else if (settled) this.unownedEntries.add(entry);
        return organization;
    }

    /** Rehydrate a durable {@link RunRecord} into an {@link ExecutionLogEntry}
     *  for the Runs surfaces. Steps carry the bounded persisted step log (rows
     *  written before step persistence have none). */
    private runRecordToLogEntry(r: RunRecord): ExecutionLogEntry {
        // The body lives in ./run-history.ts (#25222).
        return runRecordToLogEntry(r);
    }

    /**
     * Rehydrate a durably-stored {@link SuspendedRun} into the `paused`
     * {@link ExecutionLogEntry} the Runs surfaces expect (#8050) — the
     * suspension-row twin of {@link RunModule.runRecordToLogEntry}.
     *
     * Deliberately reconstructs the SAME entry the two `status: 'paused'`
     * `recordLog` sites write, from the same inputs, so that whether a paused
     * run is read before or after a restart is invisible to the caller:
     *
     *  - `trigger` goes through {@link buildRunTrigger} on the persisted
     *    `context_json`, not through the flattened `trigger_*` columns. Those
     *    columns exist for FILTERING (#7533) and drop `type` to `null` where
     *    the log entry says `'manual'`; the context is what the ring entry was
     *    built from, so reusing the chokepoint reproduces it exactly rather
     *    than approximating it.
     *  - `variables` is carried because #7639 made it part of what a PAUSED run
     *    discloses on run-detail, and the row has held the same snapshot all
     *    along (`variables_json` is written from the very object handed to the
     *    log entry). Dropping it here would have re-opened #7639 for exactly
     *    the runs an operator most needs it for — the ones that outlived the
     *    process.
     *
     * `durationMs` / `completedAt` are absent because a suspension row records
     * no pause instant — only `started_at` / `start_time`. Absent reads as "not
     * recorded", which is what the schema's `optional()` means; inventing an
     * age-since-start here would publish a number that grows every time the row
     * is read and is not the "time spent executing" the ring entry reports.
     */
    private suspendedRunToLogEntry(run: SuspendedRun): ExecutionLogEntry {
        // The body lives in ./run-history.ts (#25222).
        return suspendedRunToLogEntry(run);
    }

    /** `AutomationEngine#getRun`; the method's docblock there is its contract. */
    getRun(runId: string, options?: { strict?: boolean } & RunReadScope): Promise<ExecutionLogEntry | null> {
        // The body lives in ./run-history.ts (#25222).
        const readStore = () => this.store;
        const host: ThisParameterType<typeof getRun> = {
            executionLogs: this.executionLogs,
            get store() { return readStore(); },
            runRecordToLogEntry: (...a) => this.runRecordToLogEntry(...a),
            logger: this.logger,
            suspendedRunToLogEntry: (...a) => this.suspendedRunToLogEntry(...a),
            advancingRuns: this.advancingRuns,
            organizationOfRun: (...a) => this.organizationOfRun(...a),
            organizationOfEntry: (...a) => this.organizationOfEntry(...a),
        };
        return getRun.call(host, runId, options);
    }

    /**
     * [#31696] File every run the ring holds under the slot key `from` under
     * `to` instead, finished runs included: what a slot change that moved the
     * key does to the run log (`FlowSlotsModule.moveFlowRecords`). A run still in
     * flight, or a consumed pause put back later, is filed where it lands
     * (`FlowSlotsModule#flowKeyNow`). A moved entry is a new object, so the
     * body checksum beside the old one ({@link RunModule.entryFlowChecksums})
     * moves to it: a finished run answers the body it ran wherever its entry
     * is filed. So does its organization ({@link RunModule.entryOrganizations}).
     */
    rekeyFlow(from: string, to: string): void {
        for (let i = 0; i < this.executionLogs.length; i++) {
            const entry = this.executionLogs[i];
            if (entry.flowName !== from) continue;
            const moved = { ...entry, flowName: to };
            const checksum = this.entryFlowChecksums.get(entry);
            if (checksum !== undefined) this.entryFlowChecksums.set(moved, checksum);
            const organization = this.entryOrganizations.get(entry);
            if (organization !== undefined) this.entryOrganizations.set(moved, organization);
            this.executionLogs[i] = moved;
        }
    }

    /**
     * Credit a completed child run's totals to the parent step waiting on it
     * (#4354).
     *
     * A `subflow` / `map` child that PAUSED cannot report through
     * `NodeExecutionResult.metrics` the way a synchronous one does: the parent's
     * step for that node was written at suspend time, before the child had done
     * anything. Without this, a sweep whose writes all happen inside a paused
     * child would report `acted: 0` — a healthy run indistinguishable from a
     * dead one, which is the exact confusion this feature exists to remove.
     *
     * The credit lands on the LAST step for the node, which is the entry that
     * suspended awaiting this child — so a `map` re-entering once per item
     * credits each item to its own step and nothing is counted twice.
     *
     * Both call sites are COMPLETION paths — the up-bubble is raised only from
     * a child that completed, and the down-delegation path returns on
     * `!childRes.success` before reaching here — which is what lets #15617's
     * `failures` ride this seam under exactly its declared rule: the contained
     * failures of a child that COMPLETED, never a failed child's own `failed`.
     *
     * #33019 — the same seam carries the child's `droppedFields` and
     * `refusedWrites` (its own answer's), folded onto that awaiting step
     * (`foldWriteReports`), so the parent's terminal answer — folded from its
     * steps — reports what a paused child or a `map` item did not store
     * wherever this method credits its totals. A failed child answers none.
     */
    creditChildRun(
        steps: StepLogEntry[],
        nodeId: string,
        child: FlowRunSummary | undefined,
        childReports?: WriteReports,
    ): void {
        // The body lives in ./run-resume.ts (#25222).
        creditChildRun(steps, nodeId, child, childReports);
    }

    /** `AutomationEngine#cancelRun`; the method's docblock there is its contract. */
    cancelRun(runId: string, reason?: string): Promise<boolean> {
        // [#46524] What a door of this request read of the run is not what decides here.
        (this.store as Partial<StoredRunHints> | undefined)?.endDoorReads?.();
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof cancelRun> = {
            loadSuspendedRunStrict: this.loadSuspendedRunStrict,
            logger: this.logger,
            forgetSuspendedRun: this.forgetSuspendedRun,
            recordLog: (...a) => this.recordLog(...a),
        };
        return cancelRun.call(host, runId, reason);
    }

    /**
     * [#15788] Finish a REFUSED run — record the terminal row and build the
     * caller's result (#14945 ruling 2′, lane 2). Reached from either producer
     * of `FlowRefusalSignal`: an `end` node declaring
     * `outcome: 'refused'`, or a node returning
     * {@link NodeExecutionResult.refuse} (#18110 / #18555).
     *
     * **ONE method, three producers.** `execute()`, `resumeInternal` and
     * `executeWithoutRetry` each own a terminal exit, and this file's own
     * history is what makes a shared chokepoint non-negotiable here: the
     * author's `successMessage` (#9414) and the durable pause (#9510) were each
     * implemented at one exit and missing from the others, so the run's
     * user-visible outcome became a function of WHICH ROUTE it took — a
     * triggered run, a resumed screen flow and a run that succeeded on retry
     * are the same situation reached three ways. Same rule as
     * `seedRunVariables` (#9704) and `validateNodeInputSchemas` (#9889): one
     * method holds the shape, every path calls it.
     *
     * The envelope, member by member, is the ruling:
     *
     *  - `success: true` — the evaluation SUCCEEDED and said no. ⛔ Not
     *    `false`: a caller branching on `success` must not route a refusal into
     *    its error path, and the transport's `status: 'failed'` arm (#9378)
     *    must not claim it.
     *  - `status: 'refused'` — terminal, and DISTINCT from `failed`. Nothing
     *    threw, so there is no `error` and no `errorMessage`.
     *  - `refusalMessage` — the authored, already-rendered per-record text.
     *  - ⛔ no `successMessage`. The flow's completion toast is for a
     *    COMPLETION; stamping it here would toast "Account created!" over a
     *    refusal to create one. This is also the half the ruling protects from
     *    the other side — the paused-run `silent` contract is untouched
     *    because this arm never runs for a pause.
     *  - ⛔ no `runId`. That member's contract is "set when `status` is
     *    `'paused'`, so callers can resume it", and a refused run is never
     *    resumed — handing one back would advertise a verb that answers
     *    `RUN_NOT_FOUND`.
     *  - `flowLabel` — the refused run's own flow, as on every evaluation's
     *    result: the refusal notice is still shown under the flow's name.
     *
     * The `recordLog` call is guarded exactly as the completion sites are
     * (#16274 / #15555): a history write must never break the run that
     * produced it, and `summary` is recomputed from the same pure function when
     * the write had to be abandoned.
     */
    finishRefusedRun(args: {
        runId: string;
        flowName: string;
        flowVersion?: number;
        startedAt: string;
        durationMs: number;
        /** [#32284] The run's `waitMs` — `undefined` only where it is not recorded. */
        waitMs: number | undefined;
        steps: StepLogEntry[];
        /** Read for its `isOutput` variable declarations — see `output` below. */
        flow: FlowParsed;
        variables: Map<string, unknown>;
        refusalMessage?: string;
        context?: AutomationContext;
    }): AutomationResult {
        // The body lives in ./run-history.ts (#25222).
        const host: ThisParameterType<typeof finishRefusedRun> = {
            recordLog: (...a) => this.recordLog(...a),
            logger: this.logger,
        };
        return finishRefusedRun.call(host, args);
    }

    /**
     * Traverse a node's out-edges and execute its successors. Split out of
     * {@link ExtensionsModule.executeNode} so `AutomationEngine#resume` can re-enter traversal from a
     * suspended node without re-running the node body.
     *
     * Three declared mechanisms select a branch here, and #4414 found two of
     * them doing nothing. They now compose as ONE model, applied in this order:
     *
     *  1. **`branchLabel`** (from a `decision`/`approval` executor or a resume
     *     signal) narrows the edge set to out-edges carrying that `label`.
     *     `DEFAULT_BRANCH_LABEL` is the engine's own sentinel for "the
     *     node's declared conditions all failed" and is additionally claimed by
     *     the BPMN default edge. A label NO edge claims is a metadata error —
     *     traversal still falls back to the full edge set (a run mid-flight must
     *     not die on it) but it is now **logged**, not silent: the decision had
     *     computed a branch and nothing routed it, which is how app-crm's
     *     convert-lead guard ran its abort screen AND its wizard.
     *  2. **`edge.condition`** — evaluated per edge; a closed gate records a
     *     `skipped` step (#4354). On a `decision` node the conditioned
     *     out-edges are EXCLUSIVE (#15429): evaluated in declaration order,
     *     the first one that holds is the branch and its later siblings are
     *     passed over unevaluated, recording the same `skipped` step. A
     *     decision declaring `config.mode: 'inclusive'` takes every one that
     *     holds instead.
     *  3. **`edge.isDefault`** — BPMN default flow. Traversed **only** when no
     *     conditional sibling in the selected set matched. Before #4414 this key
     *     had zero readers: it parsed, it was documented as "the default path
     *     when no other conditions match", and it routed nothing — an author who
     *     reached for it got an ordinary unconditional edge that ran on every
     *     pass, in parallel with the branch that *did* match.
     *
     * A default edge is therefore NOT part of the unconditional parallel fan-out
     * — that distinction is the whole point of the marker. An edge that carries
     * both a `condition` and `isDefault` is self-contradictory (BPMN forbids it);
     * the `condition` wins here, and the flow linter flags the shape at authoring
     * time (`flow-default-edge-with-condition`) so it is caught before it runs —
     * Prime Directive #12.
     *
     * @param branchLabel - When set, restrict traversal to out-edges whose
     *   `label` matches — this is how an Approval node's `approve`/`reject`
     *   decision selects its downstream branch.
     */
    traverseNext(
        node: FlowNodeParsed,
        flow: FlowParsed,
        variables: Map<string, unknown>,
        context: AutomationContext,
        steps: StepLogEntry[],
        branchLabel?: string,
    ): Promise<void> {
        // The body lives in ./dag-traversal.ts (#25222).
        const host: ThisParameterType<typeof traverseNext> = {
            logger: this.logger,
            evaluateCondition: this.evaluateCondition,
            executeNode: this.executeNode,
            resolveSuspensionChainForCancel: this.resolveSuspensionChainForCancel,
            cancelRun: this.engineCancelRun,
        };
        return traverseNext.call(host, node, flow, variables, context, steps, branchLabel);
    }

    /**
     * Race a node's execution against its `timeoutMs` guard, and reclaim the
     * guard the moment the race settles (#4952).
     *
     * The guard used to be armed and then abandoned: when the node won the
     * race, its `setTimeout` stayed ref'd in the event loop for the full
     * `timeoutMs`. Same leak as the kernel's startup guards (#4813, PR #4874)
     * and the health checks (#4875, PR #4950), with the widest blast radius of
     * the three — this is the per-node hot path, so the orphan count grows with
     * flow size × trigger frequency, and a one-shot process (`os` CLI running a
     * flow) idles for the longest `timeoutMs` it happened to arm after its work
     * is done.
     *
     * Clearing on settle rather than `unref()`-ing at arm time is deliberate.
     * An unref'd guard also stops pinning the loop, but it stops being a guard
     * as well: if the node never settles and nothing else keeps the loop alive,
     * Node exits before the timer can fire and the timeout is never reported.
     * The guard has to stay ref'd exactly as long as the race is undecided,
     * which is what `clearTimeout` in a `finally` expresses.
     *
     * No `T | PromiseLike<T>` widening here (unlike the kernel and
     * health-monitor helpers, whose hooks may be synchronous):
     * `NodeExecutor.execute` is declared `Promise`-returning.
     *
     * [#46621] In a bulk write the run may have to stand in line before the
     * node goes on. That time is not charged to the node (`withTimeLimit`,
     * `@objectstack/core`).
     */
    executeWithTimeout(
        execute: () => Promise<NodeExecutionResult>,
        timeoutMs: number,
        nodeId: string,
    ): Promise<NodeExecutionResult> {
        // The body lives in ./dag-traversal.ts (#25222).
        return executeWithTimeout(execute, timeoutMs, nodeId);
    }

    /**
     * Execute a flow without triggering retry logic (used by retryExecution to prevent recursion).
     *
     * [#9510] It exits the way `execute()` exits, and that parity is the
     * contract rather than a coincidence: a run that suspends here is a durable
     * ADR-0019 pause — continuation persisted, `paused` log row — not a failed
     * attempt, because it is the SAME event happening on a later attempt. Two
     * answers for one user-visible situation is what this method's missing
     * suspend arm produced.
     *
     * [#28054] `dispatched` carries the `errorMessage` template of the
     * definition the retried dispatch started under; the failure exit renders
     * it over this attempt's variables in place of the re-read flow's own (see
     * {@link RunModule.retryExecution}).
     */
    private executeWithoutRetry(
        flowName: string,
        context?: AutomationContext,
        dispatched?: { errorMessage: string | undefined },
    ): Promise<AutomationResult> {
        // The body lives in ./dag-traversal.ts (#25222).
        // Each attempt is a run of its own, marked as `executeKey` marks attempt 1.
        let started: string | undefined;
        const host: ThisParameterType<typeof executeWithoutRetry> = {
            flows: this.flows,
            isFlowEnabled: this.isFlowEnabled,
            describeDisabledFlow: this.describeDisabledFlow,
            nextRunId: (...a) => this.nextRunId(...a),
            noteRunStarted: (startedFor, runId) => {
                this.noteMintedRun(startedFor, runId);
                started = runId;
                const now = Date.now();
                this.beginFirstRun({
                    runId, flowName, flowVersion: this.flows.get(flowName)?.version,
                    startedAt: new Date(now).toISOString(), startTime: now, context: startedFor ?? {},
                });
            },
            seedRunVariables: this.seedRunVariables,
            resolveRunContext: this.resolveRunContext,
            evaluateCondition: this.evaluateCondition,
            validateNodeInputSchemas: this.validateNodeInputSchemas,
            executeNode: this.executeNode,
            recordLog: (...a) => this.recordLog(...a),
            logger: this.logger,
            finishRefusedRun: (...a) => this.finishRefusedRun(...a),
            persistSuspendedRun: (run) => this.persistSuspendedRun(run),
            watchLateBranches: this.watchLateBranches,
            flowChecksumOf: this.flowChecksumOf,
            renderFlowTerminalMessage: this.renderFlowTerminalMessage,
            flowSlotPackage: this.flowSlotPackage,
        };
        return executeWithoutRetry.call(host, flowName, context, dispatched).finally(async () => {
            if (started !== undefined) await this.endFirstRun(started);
        });
    }
}
