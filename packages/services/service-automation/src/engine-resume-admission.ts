// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40550] What decides whether a resume may proceed: the resume authority
 * gate and the linked-run chain it walks, the `supportsPause` refusal, a
 * screen's input contract, and the cross-replica claim to advance a parked
 * run. {@link ResumeAdmissionModule} OWNS the fields of that concern: whether this
 * engine has said its cross-replica advance guarantee is missing, and the called
 * runs it is advancing with their marks (./called-run-mark.ts).
 *
 * It was part of `SuspensionModule` (#38905 item 5), which still hosts it:
 * that module builds this one in its constructor, and answers the rest of the
 * engine by delegation. The bodies moved unedited. What they read of another
 * owner (the parked runs and their store, the flow map, the node descriptors,
 * run history and condition evaluation) is handed to the constructor as a
 * getter thunk (a field) or a forwarding arrow (a method), read at call time.
 * `getRun` and `evaluateCondition` are reached back through the engine, so an
 * instance spy on either is still the one called.
 *
 * `index.ts` re-exports nothing from this module.
 */

import { collectFlowGraphs, type ActionDescriptor, type FlowNodeParsed, type FlowParsed } from '@objectstack/spec/automation';
import type { AutomationResult, Logger, ResumeSignal, ScreenFieldSpec } from '@objectstack/spec/contracts';
import { RESUME_SUPPLIED_ADMISSION } from '@objectstack/spec/contracts';
import {
    validateScreenInputs,
    screenDeclaresInputContract,
    declaredScreenFieldNames,
    unaskedVariableNames,
    type ScreenFieldVisibility,
} from './screen-input-contract.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';
import { refuseGatedResume, refuseUndeclaredSuspension, type GatedResumeContinuation } from './run-resume.js';
import { conditionsDecideBranch } from './dag-traversal.js';
import { calledRunMarksOf, isCalledRun, type CalledRunMarks } from './called-run-mark.js';
import { ParentRunMarks, parentLinkOf } from './parent-run-mark.js';
import { placeAnswer } from './step-answers.js';
import { warnAdvanceClaimDegraded } from './dispatch-claims.js';
import type { NodeExecutionResult } from './engine-node-contract.js';
import {
    ENGINE_BUILT_SIGNAL,
    isCallersSignal,
    isEngineBuilt,
    type AdvanceClaim,
    type SuspendedRun,
    type SuspendedRunStore,
    type SuspensionClaimOutcome,
} from './engine-resume.js';
import type { AutomationEngine } from './engine.js';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { ExtensionsModule } from './engine-extensions.js';
import type { SuspendedRunsModule } from './engine-suspended-runs.js';

/**
 * What an UNDECLARED `resumeAuthority` resolves to (#5561 step two).
 *
 * The single source of truth for the fail-closed default — the registration
 * warning, the refusal message and {@link ResumeAdmissionModule.resolveResumeAuthority} all speak
 * about the same constant rather than three copies of a string literal.
 * `ActionDescriptorSchema.resumeAuthority` deliberately carries no Zod
 * `.default()` (that is what makes an omission observable at all), so this is
 * the default in every sense that matters at run time.
 */
const RESUME_AUTHORITY_WHEN_UNDECLARED = 'service' as const;

/** Depth bound for the subflow chain walk — a corrupt correlation cycle
 *  must not spin the gate. Far above any real nesting. */
const MAX_SUSPENSION_CHAIN_DEPTH = 32;

/**
 * Linked-run correlation prefixes the gate walks (#3853). Both park a
 * parent on a child run, so in both the pending work — and therefore the
 * authority that governs continuing it — belongs to the CHILD, even though
 * `resumeInternal` handles the two oppositely:
 *
 *  - `subflow:` — the signal is DELEGATED down to the child, so the child's
 *    node is literally where it lands.
 *  - `map:` — the signal is not delegated; the `map` node RE-RUNS, and since
 *    `$mapState.started` was advanced past the in-flight item before the
 *    suspend, continuing here would advance the map *past* the item whose
 *    child is still parked. Judging the parent's own `map` node (always
 *    `resumeAuthority: 'any'`) let a raw resume skip a pending approval in a
 *    batch-approval flow — the gate has to read the item, not the loop. And
 *    since #27877 the gate does not let that advance happen at all: a
 *    resume that reaches a `map:` link whose child is still suspended is
 *    refused with a code naming the child run id, whatever the item's
 *    authority — so no parent completes past an item that never ran, and no
 *    item suspension is left orphaned. The engine's own up-bubble from the
 *    completed child goes through `resumeInternal` and is not gated.
 */
const LINKED_RUN_PREFIXES = ['subflow:', 'map:'] as const;

/**
 * What a caller may supply to the step `run` is paused at: the inputs that step
 * asks for, a branch only where no condition decides it, and data for the step
 * itself only where the run holds nothing ({@link refuseTakenPlaces}). The
 * refusal, or `null` when the signal goes on. The record ids in what it sends
 * are {@link admitSuppliedValues}'s.
 *
 * Asked of the pause a resume takes, by the frame that loaded it, after the
 * step's field contract and before anything is consumed. A signal handed down
 * to a called run is therefore judged at that run's own step.
 *
 * Asked of a caller's signal alone ({@link isCallersSignal}).
 */
export function refuseUnaskedSupply(
    logger: Pick<Logger, 'warn'>,
    run: SuspendedRun,
    flow: FlowParsed,
    node: FlowNodeParsed,
    signal: ResumeSignal,
): AutomationResult | null {
    if (!isCallersSignal(signal)) return null;
    const unasked = screenDeclaresInputContract(run.screen) ? [] : unaskedVariableNames(run.screen, signal.variables);
    if (unasked.length > 0) {
        const names = unasked.map((name) => `'${name}'`).join(', ');
        const idVariable = run.screen?.kind === 'object-form' ? run.screen.idVariable : undefined;
        const asks = idVariable
            ? `asks for the saved record's id under '${idVariable}' and nothing else`
            : `asks for no input`;
        // The names are the caller's, so they ride the structured slot, never the log message.
        logger.warn(
            `[automation] refused resume of run '${run.runId}': its step '${node.id}' ${asks}, and the signal sets ` +
                `other variables. The names are in this record's meta.`,
            { unasked },
        );
        return {
            success: false,
            code: run.screen ? 'INVALID_SCREEN_INPUT' : 'INVALID_SIGNAL',
            error:
                `Step '${node.id}' ${asks}, so a resume may not set ${names}. Leave ${unasked.length > 1 ? 'them' : 'it'} ` +
                `out, or send data for the step as \`output\`, which is kept under the step's own id ` +
                `('${node.id}.NAME'). Nothing was applied`,
            ...(run.screen
                ? { fields: unasked.map((field) => ({ field, code: 'unknown_field' as const, message: `Step '${node.id}' does not ask for "${field}"` })) }
                : {}),
        };
    }
    if (signal.branchLabel && conditionsDecideBranch(flow, node)) {
        logger.warn(
            `[automation] refused resume of run '${run.runId}': it names a branch at step '${node.id}', whose out-edges ` +
                `carry conditions. The label is in this record's meta.`,
            { branchLabel: signal.branchLabel },
        );
        return {
            success: false,
            code: 'INVALID_SIGNAL',
            error:
                `Resume names branch '${signal.branchLabel}', and the conditions on the out-edges of step '${node.id}' ` +
                `decide its branch. Leave \`branchLabel\` out; data those conditions read goes in \`output\`, which is ` +
                `kept under the step's own id ('${node.id}.NAME'). Nothing was applied`,
        };
    }
    return refuseTakenPlaces(logger, run, flow, signal);
}

/** The most dot-separated parts one key of `output` may have, and all its keys together. */
const MAX_OUTPUT_KEY_PARTS = 100;
const MAX_OUTPUT_PARTS = 10_000;

/**
 * The refusal of an `output` whose keys have more parts than
 * {@link MAX_OUTPUT_KEY_PARTS} and {@link MAX_OUTPUT_PARTS} allow, or `null`.
 * The first question a caller's resume is asked, and it is asked of the signal
 * alone: the answer is the same whether or not the run is there, or is the
 * caller's to resume.
 */
export function refuseLongOutputKeys(logger: Pick<Logger, 'warn'>, runId: string, signal: ResumeSignal): AutomationResult | null {
    if (!isCallersSignal(signal)) return null;
    let all = 0;
    for (const key of Object.keys(signal.output ?? {})) {
        let parts = 1;
        for (let dot = key.indexOf('.'); dot !== -1 && parts <= MAX_OUTPUT_KEY_PARTS; dot = key.indexOf('.', dot + 1)) parts++;
        all += parts;
        if (parts <= MAX_OUTPUT_KEY_PARTS && all <= MAX_OUTPUT_PARTS) continue;
        const named = key.length > 100 ? `${key.slice(0, 100)}…` : key;
        // The key is the caller's, so it rides the structured slot, never the log message.
        logger.warn(
            `[automation] refused resume of run '${runId}': the keys of its \`output\` have too many dot-separated parts. ` +
                `The key the count stopped at is in this record's meta.`,
            { key: named },
        );
        const most = parts > MAX_OUTPUT_KEY_PARTS
            ? `A key of \`output\` may have at most ${MAX_OUTPUT_KEY_PARTS} dot-separated parts, and '${named}' has more`
            : `The keys of \`output\` may have at most ${MAX_OUTPUT_PARTS} dot-separated parts together, and with '${named}' they have more`;
        return { success: false, code: 'INVALID_SIGNAL', error: `${most}. Send the data as an object under a shorter name. Nothing was applied` };
    }
    return null;
}

/**
 * The refusal of an `output` that would land on, inside or above a name the
 * run holds or the place of another step, or run into a list, or `null`
 * (`./step-answers.ts` states the rule, and the one thing that may be sent
 * again). Judged against the variables of the pause and the steps of the flow
 * the run follows.
 */
function refuseTakenPlaces(logger: Pick<Logger, 'warn'>, run: SuspendedRun, flow: FlowParsed, signal: ResumeSignal): AutomationResult | null {
    const steps = collectFlowGraphs(flow).flatMap((graph) => graph.nodes.map((step) => step.id));
    const { taken, intoLists } = placeAnswer(new Map(Object.entries(run.variables)), run.nodeId, signal.output ?? {}, steps);
    if (taken.length === 0 && intoLists.length === 0) return null;
    // The keys are the caller's, so they ride the structured slot, never the log message.
    logger.warn(
        `[automation] refused resume of run '${run.runId}': its \`output\` for step '${run.nodeId}' names a place that ` +
            `is not free, or runs into a list. The keys are in this record's meta.`,
        { taken, intoLists },
    );
    const named = (keys: readonly string[]): string => keys.map((key) => `'${key}'`).join(', ');
    const them = taken.length > 1 ? 'them' : 'it';
    const reasons = [
        ...(taken.length > 0
            ? [`Step '${run.nodeId}' keeps \`output\` under its own id, and the run already holds a value, or another step ` +
                `keeps its own, at, above or inside the place of ${named(taken)} ('${run.nodeId}.${taken[0]}'). A resume may not ` +
                `write over ${them}: leave ${them} out, or send the data under another name.`]
            : []),
        ...(intoLists.length > 0
            ? [`Step '${run.nodeId}' takes a list in \`output\` whole, and ${named(intoLists)} runs into one ` +
                `that is kept under the step's id or sent beside it. Send the list as it should be.`]
            : []),
    ];
    return { success: false, code: 'INVALID_SIGNAL', error: `${reasons.join(' ')} Nothing was applied` };
}

/**
 * Ask the door that hands `signal` on whether its caller may answer the step
 * `run` is paused at with these values, or with none
 * ({@link RESUME_SUPPLIED_ADMISSION}).
 * It throws to refuse, and the error reaches the door as thrown: nothing has
 * been consumed yet.
 */
export async function admitSuppliedValues(run: SuspendedRun, flow: FlowParsed, signal: ResumeSignal): Promise<void> {
    const admit = signal[RESUME_SUPPLIED_ADMISSION];
    if (!admit || isEngineBuilt(signal)) return;
    await admit({
        runId: run.runId,
        flowName: run.flowName,
        flow,
        nodeId: run.nodeId,
        ...(run.screen ? { screen: run.screen } : {}),
        variables: signal.variables ?? {},
        output: signal.output ?? {},
    });
}

/** A called run being advanced, and its mark in the store. */
interface MarkedAdvance {
    readonly marks: CalledRunMarks | undefined;
    readonly markId: string | undefined;
}

/** The resume gate and the advance claim of one `AutomationEngine`. */
export class ResumeAdmissionModule {
    /**
     * [#14333] Whether this engine has already said that its cross-replica
     * advance guarantee is missing — the attached {@link SuspendedRunStore}
     * has no {@link SuspendedRunStore.claimSuspension}, or answered
     * `'unsupported'`. Once per instance: a silent fallback hides a
     * permanently weakened guarantee, and repeating it per resume is log spam.
     */
    private advanceClaimDegradationWarned = false;
    /** The called runs this process is advancing, each with its mark in the store when the store keeps marks. */
    private readonly advances = new Map<string, MarkedAdvance>();
    /**
     * The called runs a failure walk has failed, held until it has failed the runs above them. Apart from
     * `advances`: a resume of such a run finds no pause and still ends in
     * {@link ResumeAdmissionModule.releaseAdvance}, which must not end the walk's mark.
     */
    private readonly failedAdvances = new Map<string, MarkedAdvance>();
    /** The ones whose calling run resumed them and has yet to go on with their result. */
    private readonly handedAdvances = new Map<string, MarkedAdvance>();
    /** The ones whose next advance here goes on under the mark they kept: parked again in this process only, or claimed with no answer. */
    private readonly retainedAdvances = new Map<string, MarkedAdvance>();
    /** The runs no `subflow` node called that a resume here is advancing: marked only once a run they start parks. */
    private readonly resumedRunMarks: ParentRunMarks;

    /** @param collaborators the engine's holder of its logger, read at call time. */
    constructor(
        private readonly collaborators: EngineCollaborators,
        private readonly readFlows: () => AutomationEngine['flows'],
        private readonly readStore: SuspendedRunsModule['readStore'],
        private readonly readCacheOnlySuspensions: SuspendedRunsModule['readCacheOnlySuspensions'],
        private readonly loadSuspendedRun: SuspendedRunsModule['loadSuspendedRun'],
        private readonly loadSuspendedRunStrict: SuspendedRunsModule['loadSuspendedRunStrict'],
        private readonly getRun: AutomationEngine['getRun'],
        private readonly evaluateCondition: AutomationEngine['evaluateCondition'],
        private readonly resolveCanonicalDescriptor: ExtensionsModule['resolveCanonicalDescriptor'],
    ) {
        this.resumedRunMarks = new ParentRunMarks(collaborators.logger);
    }

    private get logger(): Logger { return this.collaborators.logger; }
    private get flows(): AutomationEngine['flows'] { return this.readFlows(); }
    private get store(): SuspendedRunStore | undefined { return this.readStore(); }
    private get cacheOnlySuspensions(): ReadonlySet<string> { return this.readCacheOnlySuspensions(); }

    /**
     * [#14333] Claim the right to advance this run past the node it is parked
     * at — the CROSS-REPLICA half of the resume idempotency guard.
     *
     * `SuspensionModule#resuming` is a per-PROCESS `Set`, which is a complete guard for
     * exactly one deployment shape: a single process. Put two replicas behind
     * a load balancer over one store and two decisions on one run arriving in
     * the same instant each pass their OWN `resuming` check, both read the
     * same fresh row through {@link SuspendedRunsModule.loadSuspendedRunStrict}, both consume it,
     * and both traverse forward — every downstream side effect runs twice.
     * Measured on the two-engines-over-one-shared-store harness at 25/25
     * raced runs before this claim existed.
     *
     * So the decision is taken where the shared state lives:
     * {@link SuspendedRunStore.claimSuspension} removes the row only if it is
     * still parked at the node this replica read, atomically, and the loser is
     * TOLD. `resuming` stays as the cheap first gate — it is not replaced, and
     * it still refuses a same-process duplicate without any store round-trip.
     *
     * Four cases never reach the store, and each is a deliberate `unguarded`:
     *  - **no store** — nothing is shared, so there is no second replica to
     *    race and `resuming` is already the whole guarantee. Not a
     *    degradation: there is no cross-replica guarantee to weaken.
     *  - **a run the store never accepted** ({@link SuspendedRunsModule.cacheOnlySuspensions},
     *    #13617) — the store holds no row for it, so a compare-and-set would
     *    answer `lost` for a run that is legitimately resumable in this
     *    process, converting {@link SuspendedRunsModule.persistSuspendedRun}'s documented
     *    degradation (a failed save costs cross-RESTART durability, not
     *    in-process resumability) into an unresumable run.
     *  - **a store without the member** — a third-party store predating it.
     *  - **a store answering `'unsupported'`** — one that cannot express the
     *    condition against its backing engine.
     *
     * The last two are announced once per engine rather than assumed silently,
     * which is the whole difference between a degradation and a lie.
     */
    async claimAdvance(run: SuspendedRun): Promise<AdvanceClaim> {
        const store = this.store;
        if (!store) return { kind: 'unguarded' };
        if (this.cacheOnlySuspensions.has(run.runId)) return { kind: 'unguarded' };
        if (typeof store.claimSuspension !== 'function') {
            this.warnAdvanceClaimDegraded('the attached suspended-run store has no claimSuspension()');
            return { kind: 'unguarded' };
        }
        let outcome: SuspensionClaimOutcome;
        try {
            outcome = await store.claimSuspension(run.runId, {
                nodeId: run.nodeId,
                ...(run.correlation !== undefined ? { correlation: run.correlation } : {}),
            });
        } catch (err) {
            // Handed to the CALLER, so not a degradation and deliberately NOT a
            // log site (AGENTS.md "Degradation log levels": a failure the
            // requester was told about does not look normal from the outside).
            // The envelope is the same STORE_UNAVAILABLE the strict load
            // answers, for the same reason — existence is UNKNOWN, not "gone
            // for good" (#4420).
            //
            // ⛔ What this branch may NOT claim is that the suspension was not
            // consumed. A throw can arrive AFTER a committed delete — a dropped
            // connection on the way back from a landed statement — so the one
            // thing known here is that THIS resume did not continue the run.
            // The result text says exactly that and no more; a retry is what
            // resolves the ambiguity, answering RUN_NOT_FOUND if the row is in
            // fact gone.
            return { kind: 'unavailable', message: (err as Error).message };
        }
        if (outcome === 'unsupported') {
            this.warnAdvanceClaimDegraded("the attached suspended-run store answered 'unsupported'");
            return { kind: 'unguarded' };
        }
        return outcome === 'claimed' ? { kind: 'claimed' } : { kind: 'lost' };
    }

    /**
     * {@link ResumeAdmissionModule.claimAdvance} for a caller that then moves
     * the run: a run a `subflow` node called is marked first, so the run that
     * waits for it never reads the taken pause as an ended run
     * (./called-run-mark.ts). The caller answers with
     * {@link ResumeAdmissionModule.releaseAdvance} once it is done with the run.
     *
     * A mark that cannot be written claims nothing. A claim that did not
     * answer keeps the mark, since its delete may have landed; the next try
     * goes on under it.
     */
    async claimMarkedAdvance(run: SuspendedRun): Promise<AdvanceClaim> {
        if (!isCalledRun(run)) {
            const claim = await this.claimAdvance(run);
            if (claim.kind === 'claimed' || claim.kind === 'unguarded') this.resumedRunMarks.begin(run);
            return claim;
        }
        return this.claimUnderMark(run, this.advances, this.retainedAdvances);
    }

    /**
     * {@link ResumeAdmissionModule.claimMarkedAdvance} for a run that a failure
     * below it ends: nothing of it goes on, so there is no next advance to keep
     * a mark for. The walk answers with
     * {@link ResumeAdmissionModule.releaseFailedAncestor}.
     */
    async claimFailedAncestor(run: SuspendedRun): Promise<AdvanceClaim> {
        return isCalledRun(run) ? this.claimUnderMark(run, this.failedAdvances, this.failedAdvances) : this.claimAdvance(run);
    }

    /** The walk that failed `runId` is done with the runs above it. A mark {@link ResumeAdmissionModule.keepAdvance} kept stays. */
    async releaseFailedAncestor(runId: string): Promise<void> {
        const advance = this.failedAdvances.get(runId);
        if (!advance) return;
        this.failedAdvances.delete(runId);
        await this.dropMark(runId, advance.marks, advance.markId);
    }

    /** Mark the called run `run`, then claim it. Its mark goes to `held`, or to `unanswered` when the claim did not answer. */
    private async claimUnderMark(run: SuspendedRun, held: Map<string, MarkedAdvance>, unanswered: Map<string, MarkedAdvance>): Promise<AdvanceClaim> {
        const marks = calledRunMarksOf(this.store);
        let markId: string | undefined;
        try {
            markId = this.retainedAdvances.get(run.runId)?.markId ?? (await marks?.take(run));
        } catch (err) {
            return { kind: 'unavailable', message: (err as Error).message };
        }
        const claim = await this.claimAdvance(run);
        this.retainedAdvances.delete(run.runId);
        if (claim.kind === 'lost') await this.dropMark(run.runId, marks, markId);
        else (claim.kind === 'unavailable' ? unanswered : held).set(run.runId, { marks, markId });
        return claim;
    }

    /**
     * The caller of {@link ResumeAdmissionModule.claimMarkedAdvance} is done
     * with `runId`: it is parked again, or it has ended.
     *
     * `handOver` keeps the mark for the calling run's own frame, which resumed
     * this one and has yet to go on with its result; that frame releases it
     * with {@link ResumeAdmissionModule.releaseHandedAdvance}.
     */
    async releaseAdvance(runId: string, handOver: boolean): Promise<void> {
        const resumed = this.resumedRunMarks.end(runId);
        const advance = this.advances.get(runId);
        if (!advance) return resumed;
        this.advances.delete(runId);
        if (handOver) this.handedAdvances.set(runId, advance);
        else await this.settleAdvance(runId, advance);
    }

    /**
     * `child` is about to store its pause. When this process has the run that
     * waits for it under way, that run is marked first, so a process that
     * answers `child` knows the pause it reports to is still to come
     * (./parent-run-mark.ts). A called run that a resume is advancing has its
     * mark already. Answers `undefined` when there is nothing to wait for.
     */
    markParentUnderWay(child: SuspendedRun): Promise<void> | undefined {
        const link = parentLinkOf(child);
        if (!link) return undefined;
        const holder = [this.collaborators.firstRunMarks, this.resumedRunMarks].find((held) => held.has(link.runId));
        const marks = holder && calledRunMarksOf(this.store);
        return marks && holder.mark(link, marks);
    }

    /**
     * Whether the store says `runId` is on its way to its next pause, in any
     * process: it is marked and its pause is not there. `undefined` when the
     * store could not be read; `false` for a store that keeps no marks, and for
     * a run this process holds in memory only.
     */
    async storedUnderWay(runId: string): Promise<boolean | undefined> {
        const marks = calledRunMarksOf(this.store);
        if (!marks || this.cacheOnlySuspensions.has(runId)) return false;
        return marks.read(runId).then((rows) => rows.advancing && !rows.parked, () => undefined);
    }

    /** The calling run's frame is done with the called run it resumed. */
    async releaseHandedAdvance(runId: string): Promise<void> {
        const advance = this.handedAdvances.get(runId);
        if (!advance) return;
        try {
            await this.settleAdvance(runId, advance);
        } finally {
            this.handedAdvances.delete(runId);
        }
    }

    /**
     * The result of the ended run `runId` did not reach the run that called
     * it: keep its mark, so the calling run is not taken past it without that
     * result. Answers `false` when this process holds no mark to keep.
     */
    keepAdvance(runId: string): boolean {
        const advance = this.advances.get(runId) ?? this.failedAdvances.get(runId);
        if (advance) {
            this.advances.delete(runId);
            this.failedAdvances.delete(runId);
            this.handedAdvances.set(runId, advance);
        }
        return this.handedAdvances.has(runId);
    }

    /**
     * No run waits for the called run `runId` any more (its calling run was
     * cancelled): remove every mark left for it, one by a process that stopped
     * included. Never throws: the cancellation has already happened.
     */
    async clearAdvance(runId: string): Promise<void> {
        this.handedAdvances.delete(runId);
        try {
            await calledRunMarksOf(this.store)?.clear(runId);
        } catch (err) {
            this.logger.warn(
                `[automation] the marks of run '${runId}' (sys_automation_run, correlation 'advancing:${runId}') could not be ` +
                    `removed after the run waiting for it was cancelled. They hold nothing back and can be deleted. The ` +
                    `store's failure is in this record's meta.`,
                describeThrownForLog(err),
            );
        }
    }

    /**
     * Whether the run `runId`, called by a `subflow` node and with no pause to
     * read, may still be going on:
     *
     * - `advancing`: a resume has it;
     * - `completed`: its history says it ended with a result, and the run that
     *   called it was not given that result;
     * - `ended`: it has ended without one, so the run that called it goes on. Said from the
     *   absence of both its pause and its mark, so it holds after the run's
     *   history row is deleted;
     * - `unknown`: the attached store keeps no marks and no history row says
     *   the run ended.
     *
     * Throws when the store cannot be read, or when this process still holds the
     * run in memory only: the read that found no pause then failed, and the
     * absence of a stored pause says nothing about such a run.
     */
    async calledRunStanding(runId: string): Promise<'advancing' | 'completed' | 'ended' | 'unknown'> {
        if ([this.advances, this.failedAdvances, this.handedAdvances].some((held) => held.has(runId))) return 'advancing';
        const store = this.store;
        if (!store) return (await this.getRun(runId))?.status === 'completed' ? 'completed' : 'ended';
        if (this.cacheOnlySuspensions.has(runId)) {
            throw new Error(`run '${runId}' is held in memory, and the store could not say whether it has ended`);
        }
        const marks = calledRunMarksOf(store);
        if (marks) {
            const rows = await marks.read(runId);
            // A pause seen now was not there a moment ago: the run parked again.
            if (rows.parked || rows.advancing) return 'advancing';
            // Read strictly: a history that cannot be read is no end without a result.
            const ended = await this.getRun(runId, { strict: true });
            return ended?.status === 'completed' ? 'completed' : 'ended';
        }
        const status = (await this.getRun(runId))?.status;
        if (status === 'running' || status === 'paused') return 'advancing';
        if (status === 'completed') return 'completed';
        return status === undefined ? 'unknown' : 'ended';
    }

    private async settleAdvance(runId: string, advance: MarkedAdvance): Promise<void> {
        // Parked again in this process only (its save failed): no stored row
        // says so, and the mark is what keeps other processes waiting for it.
        if (this.cacheOnlySuspensions.has(runId)) {
            this.retainedAdvances.set(runId, advance);
            return;
        }
        await this.dropMark(runId, advance.marks, advance.markId);
    }

    private async dropMark(runId: string, marks: CalledRunMarks | undefined, markId: string | undefined): Promise<void> {
        if (!marks || markId === undefined) return;
        try {
            await marks.drop(markId);
        } catch (err) {
            this.logger.warn(
                `[automation] the mark '${markId}' of run '${runId}' (sys_automation_run) could not be removed, so a run ` +
                    `waiting for it may be answered that it is still going on after it ended. Delete that row once the ` +
                    `store answers. The store's failure is in this record's meta.`,
                describeThrownForLog(err),
            );
        }
    }

    /**
     * The registry type of the node a run is paused at: what the suspension
     * recorded at pause time, falling back to the live flow definition for rows
     * persisted before `nodeType` existed. Recorded-first on purpose — a flow
     * republished mid-pause must not re-type the node out from under a run
     * (see {@link SuspendedRun.nodeType}).
     */
    resolveSuspendedNodeType(run: SuspendedRun): string | undefined {
        return run.nodeType ?? this.flows.get(run.flowName)?.nodes.find(n => n.id === run.nodeId)?.type;
    }

    /**
     * The authority a node type **declared**, following a deprecated ADR-0018
     * alias to its canonical type — `undefined` when nothing declared one.
     *
     * An alias's descriptor is synthesized by {@link AutomationEngine.registerNodeAlias} and does
     * NOT copy the canonical's capabilities, so reading it directly would hand
     * anyone who authors the old type name an ungated pause — the gate is
     * declared and not enforced, one rename away. Resolving live (rather than
     * snapshotting at alias-registration time) also keeps it correct whichever
     * order the two register in. No alias of a pausing type exists today; this
     * keeps it from becoming a hole the day one does.
     *
     * Split out from {@link ResumeAdmissionModule.resolveResumeAuthority} because since #5561 step two
     * the two facts differ: a type that declared `'service'` and a type that
     * declared nothing are both refused, but for opposite reasons, and the
     * refusal has to say which (one is working as designed, the other is a
     * missing one-line declaration). One walk, so the alias hop can never be
     * implemented twice and drift.
     */
    resolveDeclaredResumeAuthority(nodeType: string): ActionDescriptor['resumeAuthority'] {
        return this.resolveCanonicalDescriptor(nodeType)?.resumeAuthority;
    }

    /**
     * [#29333] {@link ResumeAdmissionModule.resolveSuspensionChain} for a caller that acts on
     * what the chain holds, read through the STRICT loader
     * ({@link SuspendedRunsModule.loadSuspendedRunStrict}, the read {@link AutomationEngine.cancelRun} itself takes).
     * Two do: one about to CANCEL the chain, and a resume that has loaded a
     * run waiting for a `map` item (`refuseTakenPause` in ./run-resume.ts).
     *
     * The degrading walk answers a link it cannot read as "nothing suspended
     * there" and stops. That is right for the resume gate at the public door,
     * whose question the resume asks again of the pause it has loaded, and
     * wrong for these two: a cancel would leave the runs below that link
     * parked with nothing at `error` saying so, and a map goes on only past an
     * item it could read. This walk stops at the same place but says WHY:
     * `unreadable` names the link whose read threw, with the cause, so a
     * cancel can still cancel what it read and record the rest, and a resume
     * is refused. A link that is simply not found ends the chain as it does in
     * the degrading walk.
     *
     * Same walk, same bounds: only the loader differs.
     */
    async resolveSuspensionChainForCancel(
        runId: string,
    ): Promise<{ chain: SuspendedRun[]; unreadable?: { runId: string; cause: unknown } }> {
        let unreadable: { runId: string; cause: unknown } | undefined;
        const chain = await this.walkSuspensionChain(runId, async (id) => {
            try {
                return await this.loadSuspendedRunStrict(id);
            } catch (cause) {
                unreadable = { runId: id, cause };
                return null;
            }
        });
        return unreadable ? { chain, unreadable } : { chain };
    }

    /**
     * Enforce a suspended `screen` node's declared field contract against the
     * submitted bag, returning a refusal or `null` to allow (#4477).
     *
     * The render half of `screen` always worked — the trigger response and
     * `GET …/runs/:runId/screen` carry `required` and `visibleWhen` intact, so
     * a renderer had everything it needed. There was no validation half:
     * `resume` accepted `{}` on a screen with an unconditional `required`
     * field, accepted a visible conditional field's value being absent, and
     * accepted keys the screen never declared — every one of them completing
     * the run. A client that skipped the dialog and posted here directly was
     * unconstrained by anything the flow author wrote.
     *
     * Scope, and the reasons for each edge:
     *
     *  - **Only `signal.variables`.** That is the screen's collected-values
     *    channel (the executor surfaces `fields`, the runner posts `inputs`).
     *    `signal.output` is the node-OUTPUT namespace, lands under
     *    `${nodeId}.${key}`, and belongs to the approval-style resume envelope
     *    — a different contract, not this one's to police.
     *  - **Only a screen that declares fields** — see
     *    {@link screenDeclaresInputContract}. What every other step takes is
     *    {@link refuseUnaskedSupply}'s question, asked right after this one.
     *  - **Never an engine-built signal.** The subflow output mapping and the
     *    `map` item handoff are the engine's own continuations; they carry
     *    author-named output variables, not a screen submission. This is the
     *    ONLY exemption, and it is spelled once: an absent signal is not a
     *    case here — `resume` normalises it to `{}` (commit 7307191db) — because a bare
     *    `if (!signal)` beside the flag was a second, unnamed spelling of the
     *    same exemption that let `resume(runId)` skip every `required` the
     *    author wrote.
     *
     * `visibleWhen` is evaluated against the SUBMITTED values first (layered
     * over the run's variables, so a predicate may reference a prior node),
     * because a hidden field's `required` must not fire — that is #3528's
     * dead-end reproduced server-side. An unevaluable predicate is reported and
     * treated as hidden: the client decides what the user saw, and a broken
     * predicate is not evidence a field was shown.
     *
     * For the same reason its `today()` is the day in the zone the screen was
     * served with (`ScreenSpec.timezone`), which the console judges the
     * predicate in, and not in the run's or in the setting as it stands now: a
     * day read here on another calendar would demand a field the user was not
     * shown. A screen that carries no zone (one served before the member
     * existed, or by a run with none) is judged on the UTC day, as the console
     * judges it. Each side reads its own clock, so the zone's midnight can
     * still fall between the render and the submit; the refusal then leaves
     * the run parked.
     */
    refuseInvalidScreenInput(
        run: SuspendedRun,
        runId: string,
        signal: ResumeSignal,
    ): AutomationResult | null {
        if ((signal as Record<symbol, unknown>)[ENGINE_BUILT_SIGNAL] === true) return null;
        if (!screenDeclaresInputContract(run.screen)) return null;
        const fields = run.screen!.fields;

        const bag = (signal.variables ?? {}) as Record<string, unknown>;
        // Submitted values win over the snapshot: the predicate is about what
        // the user is filling in NOW, and the run's variables only supply the
        // wider context a `visibleWhen` may legitimately reference.
        const scope = new Map<string, unknown>(Object.entries(run.variables));
        for (const [k, v] of Object.entries(bag)) scope.set(k, v);

        const asRendered = { ...run.context, timezone: run.screen!.timezone };
        const visibility = (field: ScreenFieldSpec): ScreenFieldVisibility => {
            try {
                return this.evaluateCondition(String(field.visibleWhen), scope, asRendered);
            } catch (err) {
                // #6499 — BOTH spliced pieces were uncontrolled: the author's
                // own `visibleWhen` source (metadata text of any shape) and
                // the evaluator's thrown message (`evaluateCondition` composes
                // a deliberately multi-line one). Both go to the structured
                // slot; see `forgetSuspendedRun`'s catch above for the full
                // mechanism (#6299).
                //
                // #4632 verdict: FUNCTIONAL — stays `warn`: one field's
                // `required` is not enforced for one submission, the resume
                // caller reads the outcome directly, and nothing
                // claimed-persisted is involved.
                this.logger.warn(
                    `[automation] run '${runId}': screen field '${field.name}' has a visibleWhen that could not be ` +
                        `evaluated — its \`required\` is not enforced for this submission. The predicate and the ` +
                        `evaluator's failure are in this record's meta.`,
                    { visibleWhen: String(field.visibleWhen), ...describeThrownForLog(err) },
                );
                return undefined;
            }
        };

        const issues = validateScreenInputs(fields, bag, visibility);
        if (!issues.length) return null;

        const declared = declaredScreenFieldNames(fields);
        const summary = issues.map((i) => i.message).join('; ');
        // #6654 — the issue messages embed USER-SUBMITTED keys
        // (`validateScreenInputs`' `Unknown screen field "…"`,
        // screen-input-contract.ts), which nothing constrains against
        // newlines, so the findings ride the structured slot, never the
        // message; see `forgetSuspendedRun`'s catch for the full mechanism
        // (#6299). The returned INVALID_SCREEN_INPUT envelope below is
        // caller-facing refusal text, not a log record — it keeps the summary
        // (the envelope class is ruled elsewhere). #4632: FUNCTIONAL — stays
        // `warn`.
        this.logger.warn(
            `[automation] refused resume of run '${runId}': screen '${run.nodeId}' input violates its declared ` +
                `field contract — ${issues.length} issue(s); the field-level findings are in this record's meta.`,
            { issues },
        );
        return {
            success: false,
            code: 'INVALID_SCREEN_INPUT',
            error:
                `Invalid screen input: ${summary} — declared fields: ` +
                `${declared.map((n) => `'${n}'`).join(', ') || '(none)'}`,
            // [#37526] The same findings, one entry per finding, so a runner can place
            // each at its field in its own language rather than show `error`,
            // which names the screen's declared fields for logs and API callers.
            fields: issues.map(({ field, code, message }) => ({ field, code, message })),
        };
    }

    /**
     * [#14333] Say ONCE, per engine instance, that resume idempotency is
     * in-process only.
     *
     * #4632 verdict: FUNCTIONAL — `warn`, not `error`. Nothing that claims to
     * be persisted fails to land here; what is smaller than advertised is a
     * GUARANTEE, and the next person to run two replicas finds out the way
     * this line says they will. Byte-for-byte the call {@link AutomationEngine.claim}'s
     * missing-ledger branch makes one screen up, and for the same reason: a
     * silent fallback hides a permanently weakened guarantee, while an
     * `error` here would train everyone to skim `error`.
     */
    private warnAdvanceClaimDegraded(cause: string): void {
        // The body lives in ./dispatch-claims.ts (#25222).
        const readAdvanceClaimDegradationWarned = () => this.advanceClaimDegradationWarned;
        const writeAdvanceClaimDegradationWarned = (v: ResumeAdmissionModule['advanceClaimDegradationWarned']) => { this.advanceClaimDegradationWarned = v; };
        const host: ThisParameterType<typeof warnAdvanceClaimDegraded> = {
            get advanceClaimDegradationWarned() { return readAdvanceClaimDegradationWarned(); },
            set advanceClaimDegradationWarned(v) { writeAdvanceClaimDegradationWarned(v); },
            logger: this.logger,
        };
        warnAdvanceClaimDegraded.call(host, cause);
    }

    /**
     * The resume gate (#3801): decide whether `signal` may continue the run
     * `runId` is parked on, returning a refusal result or `null` to allow.
     *
     * Keyed on the SUSPENDED NODE, not the caller or the route — an `approval`
     * pause continues only through `ApprovalService` (which records the
     * decision and enforces the slate), while a `screen` pause stays open to
     * the flow-runner that owns it. The service-side resume proves itself with
     * an in-process symbol the transport cannot mint from a JSON body.
     *
     * Resolves the EFFECTIVE suspension first: a run parked on a `subflow` or
     * `map` node is really waiting on a CHILD run, so the gate follows that
     * chain and judges the node the signal lands on (subflow) or would advance
     * past (map) — see {@link LINKED_RUN_PREFIXES}. A run it cannot resolve at
     * all (unknown run id, nothing suspended, no resolvable node type) is left to
     * `resumeInternal`, which reports the machine-state error — the gate speaks
     * to authorization, and to the one machine-state fact only its chain walk
     * can see.
     *
     * **That fact is a skip (#27877).** When the chain passes a `map` link
     * whose item child is still suspended, continuing the id the caller holds
     * would re-run the map and advance it PAST that item without running it —
     * the parent completes and the item's suspension is left behind, orphaned.
     * Authority is judged first, so a service-owned item keeps its 403; an item
     * open to this route is refused with a coded 409 naming the child run id to
     * resume instead, before any state is touched. A `subflow` link is not a
     * skip — the signal is delegated to the child — and is unchanged. A map
     * whose item row is gone answers by that item's run history (#27971):
     * `cancelled` hands `SuspensionModule#resume` a continuation that records the item's
     * marker; anything else is refused with the same code.
     *
     * **An UNDECLARED node type is refused, not deferred** (#5561 step two). It
     * used to be let through on the schema default's inherited `'any'`; a pause
     * whose type never stated who may continue it is now closed until its author
     * states it. The refusal says WHICH of the two reasons applies, because they
     * ask opposite things of the reader: a declared `'service'` node is working
     * exactly as designed and the caller must go through the owning service,
     * while an undeclared one is a missing one-line declaration on a descriptor
     * and the fix belongs to whoever registered it. Emitting the `'service'`
     * wording for both would tell an author their node declares something it
     * never declared — the failure mode this whole issue is about, restated as a
     * log line.
     */
    refuseGatedResume(runId: string, signal?: ResumeSignal): Promise<AutomationResult | GatedResumeContinuation | null> {
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof refuseGatedResume> = {
            resolveSuspensionChain: (...a) => this.resolveSuspensionChain(...a),
            resolveSuspendedNodeType: (...a) => this.resolveSuspendedNodeType(...a),
            resolveResumeAuthority: (...a) => this.resolveResumeAuthority(...a),
            resolveDeclaredResumeAuthority: (...a) => this.resolveDeclaredResumeAuthority(...a),
            getRun: (...a) => this.getRun(...a),
            logger: this.logger,
        };
        return refuseGatedResume.call(host, runId, signal);
    }

    /**
     * Refuse a suspension the node type never declared it could produce — the
     * runtime half of `supportsPause` (#6667, from #5703).
     *
     * Returns a guard refusal when the node type publishes a descriptor whose
     * (alias-resolved) `supportsPause` is not `true` and its executor just
     * returned `suspend: true`; `null` when there is nothing to refuse.
     *
     * ## Why refuse rather than pause-and-log
     *
     * Honouring the pause and logging `error` was the alternative, and it loses
     * on consequence. A type that leaves `supportsPause` false is, in the same
     * breath, a type `check:resume-authority-declared` does not gate and
     * {@link ExtensionsModule.warnIfResumeAuthorityUndeclared} does not warn about — both key on
     * `supportsPause: true` — so it almost certainly declares no
     * `resumeAuthority` either, and since #5561 step two an undeclared authority
     * resolves to `'service'`: the generic resume route REFUSES every pause it
     * creates. Honouring the suspension therefore writes a durable continuation
     * for a run that nothing can continue, and the `error` line is printed in the
     * process that paused — hours or a restart before anyone tries to resume and
     * gets a `PERMISSION_DENIED` that names `resumeAuthority`, not the
     * `supportsPause` that actually caused it. That is Prime Directive #10
     * exactly: advertising a capability (a resumable pause) the runtime does not
     * deliver, discovered by someone who cannot connect it back.
     *
     * Refusing fails the run at the moment of the mistake, in the process that
     * made it, with the failure handed to the run's own caller and NOTHING
     * durable written — and the message names the one-line fix. It is the same
     * direction #5561 chose for the neighbouring guess: the loud mistake is
     * discoverable by the person who made it; the silent one is not.
     *
     * No log line is emitted here, deliberately. This is AGENTS.md's third legal
     * answer under "Degradation log levels" — a failure handed to the CALLER is
     * not a degradation, and the run's own `failed` history row already carries
     * the message. A `logger.error` on top would fire once per execution of a
     * mis-declared node, which is what makes `error` unreadable.
     *
     * ## What it does NOT judge
     *
     *  - **The inverse.** `supportsPause: true` on a type that never suspends is
     *    not a mismatch: the declaration is a capability, not an obligation, and
     *    `wait` legitimately returns without suspending when its condition is
     *    already met.
     *  - **Silence.** A node type that publishes NO descriptor declares nothing —
     *    not even `false` — so there is no declaration for this gate to enforce,
     *    and `NodeExecutor.descriptor` is optional by contract. Its pauses are
     *    already fail-closed at the other end (#5561: an absent descriptor means
     *    an absent `resumeAuthority`, so the generic route refuses them and says
     *    so). Refusing here as well would delete that behaviour, which
     *    `resume-authority-gate.test.ts`'s `bare_pause` case pins on purpose.
     */
    refuseUndeclaredSuspension(nodeType: string): NodeExecutionResult | null {
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof refuseUndeclaredSuspension> = {
            resolveCanonicalDescriptor: (...a) => this.resolveCanonicalDescriptor(...a),
        };
        return refuseUndeclaredSuspension.call(host, nodeType);
    }

    /**
     * The `resumeAuthority` in force for a node type: what it declared, or
     * {@link RESUME_AUTHORITY_WHEN_UNDECLARED} when it declared nothing.
     *
     * **The fallback is the whole of #5561 step two.** With no schema default on
     * `resumeAuthority` (step one), an undeclared descriptor arrives with the key
     * absent and this is the ONE place that resolves it — so this single
     * expression is where "a pause nobody claimed" is either open to the world or
     * closed to everyone. It used to resolve `'any'`, inherited from the schema
     * default step one removed; it now resolves `'service'`, and a pause whose
     * node type never stated who may continue it is refused on the generic route
     * until its author says otherwise.
     *
     * That is the direction #3823 was decided in: ADR-0044 pointed a revise edge
     * at a generic `wait`, `wait` is legitimately `'any'`, and the pause standing
     * in a service-owned position inherited a fail-open value nobody chose. The
     * cost of guessing wrong is asymmetric — guessing `'any'` walks past a
     * decision nothing recorded, guessing `'service'` returns a refusal that names
     * the one-line fix — so the guess is made in the direction that is loud
     * instead of the direction that is silent.
     */
    resolveResumeAuthority(nodeType: string): NonNullable<ActionDescriptor['resumeAuthority']> {
        return this.resolveDeclaredResumeAuthority(nodeType) ?? RESUME_AUTHORITY_WHEN_UNDECLARED;
    }

    /**
     * Follow the linked-run chain from `runId` to the suspension whose node
     * actually governs a resume — see {@link LINKED_RUN_PREFIXES}. Returns every
     * suspension the walk loaded, the caller's own first: the LAST one, not the
     * id the caller holds, is what a resume really continues (or skips past),
     * and each `map:` link with a successor is an item still parked under it
     * (#27877). Empty when nothing is suspended under that id; stops at the
     * last resolvable link when a child row is gone (that run is where
     * `resumeInternal` will continue). The caller's own id is seen before the
     * walk starts, so a corrupt correlation cycle back to it ends the chain
     * there instead of listing the caller's run again as its own child.
     */
    private resolveSuspensionChain(runId: string): Promise<SuspendedRun[]> {
        return this.walkSuspensionChain(runId, (id) => this.loadSuspendedRun(id));
    }

    /** The one chain walk behind {@link ResumeAdmissionModule.resolveSuspensionChain} and
     *  {@link ResumeAdmissionModule.resolveSuspensionChainForCancel}; `load` answers `null` to stop. */
    private async walkSuspensionChain(
        runId: string,
        load: (runId: string) => Promise<SuspendedRun | null>,
    ): Promise<SuspendedRun[]> {
        const seen = new Set<string>([runId]);
        const chain: SuspendedRun[] = [];
        let run = await load(runId);
        for (let depth = 0; run && depth < MAX_SUSPENSION_CHAIN_DEPTH; depth++) {
            chain.push(run);
            const correlation = run.correlation;
            const prefix = typeof correlation === 'string'
                ? LINKED_RUN_PREFIXES.find(p => correlation.startsWith(p))
                : undefined;
            if (!prefix) return chain;
            const childRunId = correlation!.slice(prefix.length);
            if (!childRunId || seen.has(childRunId)) return chain;
            seen.add(childRunId);
            run = await load(childRunId);
        }
        // The depth bound stopped the walk on a run it loaded but never read.
        if (run) chain.push(run);
        return chain;
    }
}
