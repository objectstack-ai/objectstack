// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40550] How a nested run's ending reaches the runs above it: a finished or
 * refused child resuming the parent that awaits it, and a failed one failing
 * every suspended ancestor. {@link SubflowBubbleModule} OWNS the parents such a bubble
 * stranded, one map per engine, with every body that walks up a run's chain.
 *
 * It was part of `SuspensionModule` (#38905 item 5), which still hosts it:
 * that module builds this one in its constructor, and answers the rest of the
 * engine by delegation. The bodies moved unedited. What they read of another
 * owner (the parked runs, the consumed-suspension journal and the run log) is
 * handed to the constructor as a getter thunk (a field) or a forwarding arrow
 * (a method), read at call time. `resumeInternal` is reached back through the
 * engine, so a patched instance member is still the one called.
 *
 * `index.ts` re-exports nothing from this module.
 */

import type { FlowRunSummary } from '@objectstack/spec/automation';
import type { AutomationContext, Logger, ResumeSignal } from '@objectstack/spec/contracts';
import type { DroppedFieldsEvent } from '@objectstack/spec/data';
import { carryChildEndingDelegation, carryResumedChildEnding, withChildEndingContext } from './run-parent-delegation.js';
import { wasEndedByJudge } from './resume-judges.js';
import { carriedRefusalOfResult, type CarriedRefusal } from './inner-refusal.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';
import { failSuspendedRun, failAncestors, takeSubflowParentStrand } from './run-resume.js';
import { MAX_CONSUMED_SUSPENSIONS } from './engine-run-log.js';
import { calledRunResultSignal, itemResultSignal } from './handed-over-result.js';
import type { ChildRunRefusal } from './engine-signals.js';
import { childRunFailedSignal, takesChildRunFailure, totalsOfFailedRun, type ChildRunFailure } from './child-run-failure.js';
import { engineBuilt, type ConsumedSuspension, type SubflowParentStrand, type SuspendedRun } from './engine-resume.js';
import type { AutomationEngine } from './engine.js';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { ConsumedSuspensionModule } from './engine-consumed-suspension.js';
import type { RunModule } from './engine-run.js';
import type { SuspendedRunsModule } from './engine-suspended-runs.js';
import type { ResumeAdmissionModule } from './engine-resume-admission.js';
import type { SuspensionModule } from './engine-suspension.js';
import type { ResumeGate } from './late-branch-watch.js';

/** How long an ended run's result, or its failure, waits for its parent, under way in some process, to park. */
const PARENT_GATE_WAIT_MS = 10_000;

/** The first and the longest pause between two reads of a parent that another process has under way. */
const STORED_PARENT_POLL_MS = { first: 10, longest: 250 } as const;

/** Whether `free` settles before `deadline` (epoch ms). */
async function settlesBefore(free: Promise<void>, deadline: number): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), Math.max(0, deadline - Date.now()));
    });
    try {
        return await Promise.race([free.then(() => true as const), late]);
    } finally {
        clearTimeout(timer);
    }
}

/** What a failed run leaves beside its error, for the run above it that goes on. */
export interface FailedRunEnding {
    /** The context its last segment ran on; `undefined` when that is not known. */
    readonly context?: AutomationContext;
    /** The context it was stored with, which names whose run it is. */
    readonly stored?: AutomationContext;
    readonly summary?: FlowRunSummary;
    readonly refusal?: CarriedRefusal;
}

/** The up-bubble of one `AutomationEngine`: a nested run's ending, carried to its ancestors. */
export class SubflowBubbleModule {
    /**
     * [#15556] The subflow PARENT strand a child's completion bubbled into,
     * keyed by the CHILD run id — i.e. exactly the run id a caller resuming
     * the child already holds. {@link SubflowBubbleModule.bubbleToParent} writes an entry only on
     * its `'stranded'` exit (never on the tolerated `RESUME_IN_PROGRESS` /
     * `STORE_UNAVAILABLE` arms, which stay functional per #15556's ruling);
     * {@link SubflowBubbleModule.takeSubflowParentStrand} is the one reader, and it deletes on
     * read so an entry nobody asks for does not accumulate forever.
     *
     * Bounded by {@link MAX_CONSUMED_SUSPENSIONS} for the same reason that
     * bound exists one field up — a caller that never asks (a bare `resume()`
     * with no subflow-aware consumer) must not leak memory across restarts of
     * the same long-lived process.
     */
    private subflowParentStrands = new Map<string, SubflowParentStrand>();

    /** @param collaborators the engine's holder of its logger and of the runs in their first run, read at call time. */
    constructor(
        private readonly collaborators: EngineCollaborators,
        private readonly engineResumeInternal: AutomationEngine['resumeInternal'],
        private readonly loadSuspendedRun: SuspendedRunsModule['loadSuspendedRun'],
        private readonly loadSuspendedRunStrict: SuspendedRunsModule['loadSuspendedRunStrict'],
        private readonly forgetSuspendedRun: SuspendedRunsModule['forgetSuspendedRun'],
        private readonly journalConsumedSuspension: ConsumedSuspensionModule['journalConsumedSuspension'],
        private readonly readConsumedSuspensions: ConsumedSuspensionModule['readConsumedSuspensions'],
        private readonly recordLog: RunModule['recordLog'],
        private readonly readResuming: () => SuspensionModule['resuming'],
        private readonly keepAdvance: ResumeAdmissionModule['keepAdvance'],
        private readonly storedUnderWay: ResumeAdmissionModule['storedUnderWay'],
        private readonly claimFailedAncestor: ResumeAdmissionModule['claimFailedAncestor'],
        private readonly releaseFailedAncestor: ResumeAdmissionModule['releaseFailedAncestor'],
        private readonly evictConsumedSuspension: SuspendedRunsModule['evictConsumedSuspension'],
        private readonly resolveResumeTarget: SuspensionModule['resolveResumeTarget'],
    ) {}

    private get logger(): Logger { return this.collaborators.logger; }
    private get consumedSuspensions(): Map<string, ConsumedSuspension> { return this.readConsumedSuspensions(); }

    /**
     * Build the resume signal that maps a completed subflow child's output
     * into its parent — mirroring the synchronous path exactly: the engine's
     * standard `signal.output` merge lands it under `${subflowNodeId}.output`,
     * and `signal.variables` writes the bare `config.outputVariable` when the
     * child's context carries one (`$parentOutputVariable`).
     */
    buildSubflowResumeSignal(childContext: AutomationContext | undefined, childOutput: unknown): ResumeSignal {
        // Engine-built: the variable is the author's `config.outputVariable`, so the
        // reserved-name check would be a false positive on an oddly-named one.
        return calledRunResultSignal(childOutput, (childContext as Record<string, unknown> | undefined)?.$parentOutputVariable);
    }

    /**
     * The called run `runId` has ended and `parentRunId`, which called it, did
     * not take its result. When the parent still waits for it, or cannot be
     * read, the mark of the called run stays, so no later resume takes the
     * parent past it without that result: an operator ends the parent. Answers
     * what a log line about it adds, `''` when no mark stayed. Never throws.
     */
    async keepUndelivered(runId: string, parentRunId: string): Promise<string> {
        const waits = await this.loadSuspendedRunStrict(parentRunId).then(
            (parent) => parent?.correlation === `subflow:${runId}`,
            () => true,
        );
        if (!waits || !this.keepAdvance(runId)) return '';
        return ` The result was not handed over and nothing hands it over later, so the parent goes on waiting for run ` +
            `'${runId}': end it with cancelRun('${parentRunId}') and start it again.`;
    }

    /**
     * The gate that holds `parentRunId` while this process is taking it to its
     * next pause: its first run, or a resume of it. A nested run stores its
     * pause before the run that waits for it does, so it can be answered, and
     * end, in between. `undefined` when neither is under way here.
     */
    private parentUnderWay(parentRunId: string): ResumeGate | undefined {
        return [this.collaborators.firstRuns, this.readResuming()].find((gate) => gate.has(parentRunId));
    }

    /**
     * Wait until `parentRunId` is not under way, here or in another process;
     * `false` when it still is at `deadline` (epoch ms). On `true` it is not
     * under way here, and nothing was awaited since that was read.
     */
    private async parentParked(parentRunId: string, deadline: number): Promise<boolean> {
        do {
            for (let gate = this.parentUnderWay(parentRunId); gate; gate = this.parentUnderWay(parentRunId)) {
                if (!(await settlesBefore(gate.whenFree(parentRunId), deadline))) return false;
            }
            if (!(await this.parentParkedElsewhere(parentRunId, deadline))) return false;
        } while (this.parentUnderWay(parentRunId));
        return true;
    }

    /**
     * The same wait for a parent that another process has under way, which only
     * its stored mark says (./parent-run-mark.ts). Nothing wakes this process
     * when the pause lands, so the store is read again until it does. A store
     * that cannot be read at first is left to the caller's own read of the
     * parent, which says so; once a mark was seen, a failed read is read again.
     */
    private async parentParkedElsewhere(parentRunId: string, deadline: number): Promise<boolean> {
        let underWay = await this.storedUnderWay(parentRunId);
        if (!underWay) return true;
        for (let pause: number = STORED_PARENT_POLL_MS.first; underWay !== false; pause = Math.min(pause * 2, STORED_PARENT_POLL_MS.longest)) {
            const left = deadline - Date.now();
            if (left <= 0) return false;
            await new Promise<void>((resolve) => { setTimeout(resolve, Math.min(pause, left)); });
            underWay = await this.storedUnderWay(parentRunId);
        }
        return true;
    }

    /**
     * The parked run `parentRunId`, which waits for the failed run
     * `childRunId`, read once it is not under way in any process. `null` when it is not
     * parked, or did not store its pause by `deadline` (epoch ms). Never throws.
     *
     * A parent that did not park in time goes on waiting. A resume of it is
     * refused, now and later: it waits for a failed `map` item, or for a called
     * run whose mark is kept here, whether that run's own resume failed or this
     * walk failed it. The log line says to cancel, not to resume.
     *
     * A run resumed through its parent never asks: that parent's own frame
     * fails it, under the gate this would wait for.
     */
    private async loadParkedAncestor(parentRunId: string, childRunId: string | undefined, deadline: number): Promise<SuspendedRun | null> {
        if (await this.parentParked(parentRunId, deadline)) return this.loadSuspendedRun(parentRunId);
        if (childRunId !== undefined) this.keepAdvance(childRunId);
        this.logger.error(
            `[automation] ${childRunId === undefined ? 'a nested run' : `run '${childRunId}'`} failed, but its parent run '${parentRunId}' did ` +
                `not store its pause within ${PARENT_GATE_WAIT_MS} ms, so the failure was not handed to it and the parent stays ` +
                `parked, waiting for a run that has ended; nothing hands it over later. Do not resume the parent, which does not take it ` +
                `past the failed run: end it with cancelRun('${parentRunId}') and start it again. If no such run is parked, the ` +
                `process that had it under way has stopped: only start it again.`,
        );
        return null;
    }

    /**
     * Whether the run `parentRunId` waits for `run` at a `map` node, and not at
     * a `subflow` node. A context that carries the links of both (a child's
     * starts as a copy of its caller's) does not say which is its own; the
     * parent's pause does. Throws when that pause cannot be read.
     */
    private async isMapItem(run: SuspendedRun, parentRunId: string): Promise<boolean> {
        const ctx = run.context as Record<string, unknown> | undefined;
        if (!ctx?.$parentMapNode) return false;
        if (!ctx.$parentNodeId) return true;
        return (await this.loadSuspendedRunStrict(parentRunId))?.correlation?.startsWith('map:') ?? false;
    }

    /**
     * Up-bubble for the subflow chain: when a TERMINAL run carries
     * `$parentRunId`, resume that parent with this run's output. Recursion via
     * the parent's own terminal exit bubbles multi-level chains. Best-effort —
     * a failed parent continuation is logged, never thrown back at the
     * caller who resumed the child.
     *
     * [#18714] "Terminal" is two outcomes, not one. The completion path was the
     * only caller until this card, so a child that resumed to a REFUSAL left
     * its parent parked at the awaiting node forever — visible in
     * `listSuspendedRuns()`, resumable by nobody, because the child it waits on
     * no longer exists. The refusal arm calls this with `refusal` set; every
     * other thing this method does is identical on both outcomes.
     *
     * [#15556] Best-effort at the ENGINE layer only, since this call never
     * throws either way: on the `'stranded'` exit — the one #15556's ruling
     * names — it also records a {@link SubflowParentStrand} under the CHILD's
     * own run id in {@link SubflowBubbleModule.subflowParentStrands}, so the caller who resumed
     * that child (`resumeInternal` returns before this method's caller sees
     * anything beyond `success: true`) can retrieve it via
     * {@link SubflowBubbleModule.takeSubflowParentStrand} and tell its OWN caller the truth. The
     * two tolerated arms below (`RESUME_IN_PROGRESS` / `STORE_UNAVAILABLE`)
     * record nothing — #15556's ruling is scoped to the strand, and those two
     * stay the functional degradation the old verdict already had right.
     */
    async bubbleToParent(
        run: SuspendedRun,
        output: Record<string, unknown>,
        /** #4354 — this child's totals, credited to the parent's awaiting step. */
        summary?: FlowRunSummary,
        /**
         * [#18714] Set when this child finished `refused` rather than
         * `completed`. Everything about the bubble is unchanged — the same
         * mapped signal, the same best-effort contract, the same per-outcome
         * #4632 grading below — except that the parent ends on the child's
         * refusal instead of continuing past its awaiting node. Carried to
         * `SuspensionModule#resumeInternal` as its own argument, ⛔ never folded into
         * `sig`: the signal is the parent's variable map, and a refusal is
         * control flow, not a variable.
         */
        refusal?: ChildRunRefusal,
        /**
         * #33019 — this child's drop events (the ones its own terminal answer
         * carries), credited to the parent's awaiting step beside `summary`.
         */
        droppedFields?: readonly DroppedFieldsEvent[],
        /**
         * [ADR-0090 D10] The context this child's ending segment ran on: a
         * child ended through a delegation wakes its parent bounded as that
         * delegation (`./run-parent-delegation.ts`).
         */
        endingContext?: AutomationContext,
    ): Promise<void> {
        const ctx = run.context as Record<string, unknown> | undefined;
        const parentRunId = ctx?.$parentRunId;
        if (typeof parentRunId !== 'string' || !parentRunId) return;
        try {
            // The parent waits for this run, so it is not taken past it without
            // this result: the result waits while the parent is still on its
            // way to the pause that waits for it, and when that pause does not
            // come in time the parent goes on waiting for this run.
            const deadline = Date.now() + PARENT_GATE_WAIT_MS;
            let mapItem: boolean;
            // Asked again after each wait and each read: another resume may
            // have entered first. Nothing is awaited after the last check, so
            // the resume below finds the parent free.
            do {
                if (!(await this.parentParked(parentRunId, deadline))) {
                    this.keepAdvance(run.runId);
                    const item = !!ctx?.$parentMapNode && !ctx.$parentNodeId;
                    this.logger.error(
                        `[automation] ${item ? 'map item' : 'subflow'} run '${run.runId}' completed, but its parent run '${parentRunId}' did ` +
                            `not store its pause within ${PARENT_GATE_WAIT_MS} ms, so the result was not handed to it and the parent stays ` +
                            `parked, waiting for this run; nothing hands it over later${item ? ', and the items after this one do not start' : ''}. ` +
                            `End the parent with cancelRun('${parentRunId}') and start it again. If no such run is parked, the process ` +
                            `that had it under way has stopped: only start it again.`,
                    );
                    return;
                }
                mapItem = await this.isMapItem(run, parentRunId);
            } while (this.parentUnderWay(parentRunId));
            // A `map` child (ADR-0037 A2): hand the unit's output to the map
            // node + flag the completion, so on re-entry it records this item
            // and starts the next. A plain subflow child uses the 1:1 mapping.
            const mapNode = mapItem ? ctx?.$parentMapNode : undefined;
            const sig = typeof mapNode === 'string' && mapNode
                // Engine-built: these ARE the reserved handoff keys, and this is
                // the one writer allowed to set them (#3853 follow-up).
                ? engineBuilt(itemResultSignal(output, mapNode), run.runId)
                : engineBuilt(this.buildSubflowResumeSignal(run.context, output), run.runId);
            carryChildEndingDelegation(sig, endingContext ?? run.context);
            const parentRes = await this.engineResumeInternal(parentRunId, sig, false, summary, refusal, droppedFields);
            // The parent was ended as it was asked, by the one that says why.
            if (wasEndedByJudge(parentRes)) return;
            if (!parentRes.success) {
                // #6499 — `parentRes.error` is the envelope field that carries
                // a failing node's / driver's text VERBATIM (#5912 left it
                // that way on purpose), so foreign newlines reach this message
                // second-hand; it goes to the structured slot. See
                // `forgetSuspendedRun`'s catch above for the full mechanism
                // (#6299).
                //
                // [#15556] The #4632 verdict is taken PER OUTCOME here, graded
                // by the engine's own discriminator and never by this seam's
                // guess at what went wrong upstream.
                //
                // The old verdict was FUNCTIONAL for the whole arm, on this
                // enumeration: "the parent either failed terminally (recorded
                // in run history) or stays visibly parked and resumable". A
                // reproduction of the composition the enumeration never
                // covered — a parent parked at a `subflow` node whose child
                // hosts an approval, resumed by the approvals decision door —
                // measured a THIRD outcome: `resumeInternal` answers
                // `{ success: false, status: 'stranded' }` (and no `code`),
                // because the parent consumed its suspension and then threw
                // downstream. That exit journals a repair snapshot and records
                // the parent `failed`, so the parent is neither parked nor
                // merely failed: nothing in the engine will ever move it again
                // and only {@link ConsumedSuspensionModule.restoreConsumedSuspension} can re-arm it.
                //
                // That is AGENTS.md's DURABILITY class verbatim — persisted
                // state and runtime state disagree and nothing looks broken
                // from the outside: the approval row is durably terminal, the
                // child's own resume genuinely succeeded, and the decision
                // door therefore answered its caller success. ⛔ And the rule's
                // third legal answer (a failure handed to the CALLER is not a
                // degradation) does NOT apply: measured, no caller is told.
                //
                // ⛔ Deliberately NOT the whole arm. `RESUME_IN_PROGRESS` (a
                // replica is already advancing the parent) and
                // `STORE_UNAVAILABLE` (the parent's suspension was not
                // consumed, so it stays parked) are exactly the functional cases
                // the old verdict was right about, and escalating those is how
                // `error` becomes unreadable. `status === 'stranded'` is the
                // ONE exit that journalled a snapshot, so it is the one an
                // operator can and must act on.
                //
                // #15556 family ruling (#16472, maintainer 2026-09-07, decision
                // batch #76, option A): the LOG half stays exactly as it was
                // (below, unchanged) — the door's status code does not move —
                // and the strand is ALSO recorded here, under the CHILD's own
                // run id, so `takeSubflowParentStrand` can hand it to whichever
                // caller resumed that child. Not a widening of what this
                // method tells ITS OWN caller (still `void`, still never
                // thrown) — a sibling side-channel, read only by a caller that
                // asks for it by name.
                if (parentRes.status === 'stranded') {
                    this.subflowParentStrands.set(run.runId, {
                        runId: parentRunId,
                        repairable: true,
                        error: parentRes.error ?? 'unknown error',
                        // [#34638] The refusal the parent met, off its own
                        // result (`{}` when it met none) — so the caller that
                        // takes this strand tells WHY, not only THAT.
                        ...carriedRefusalOfResult(parentRes),
                    });
                    while (this.subflowParentStrands.size > MAX_CONSUMED_SUSPENSIONS) {
                        const oldest = this.subflowParentStrands.keys().next().value;
                        if (oldest === undefined) break;
                        this.subflowParentStrands.delete(oldest);
                    }
                    // THIRD argument per the `Logger` contract
                    // (`error(message, error?, meta?)`); the `Error` slot stays
                    // empty on purpose (#5575). The message owes the two things
                    // AGENTS.md's durability rule asks of an `error`: the
                    // CONSEQUENCE, concretely, and the FIX.
                    this.logger.error(
                        `[automation] subflow run '${run.runId}' completed, but its parent run ` +
                            `'${parentRunId}' is STRANDED — the parent consumed its suspension and then failed ` +
                            `downstream, so no resume, timer or restart will move it again, while this child's ` +
                            `resumer (an approvals decision door, a wait timer) was told the resume SUCCEEDED and ` +
                            `nothing else reports the parent. Repair it with ` +
                            `restoreConsumedSuspension('${parentRunId}') and resume it with nothing: the result is kept with it. The ` +
                            `parent's failure envelope is in this record's meta.`,
                        undefined,
                        { error: parentRes.error ?? 'unknown error', parentRunId, status: parentRes.status },
                    );
                } else {
                    const waits = await this.keepUndelivered(run.runId, parentRunId);
                    // #4632 verdict: FUNCTIONAL — stays `warn`, unchanged: on
                    // every other exit nothing claimed-persisted fails to land
                    // — the parent either failed terminally (recorded in run
                    // history) or stays visibly parked, and the line says how
                    // it is ended — and the child's own completion, which is
                    // what its resumer was told, is genuine.
                    this.logger.warn(
                        `[automation] subflow run '${run.runId}' completed but resuming parent '${parentRunId}' ` +
                            `failed — the parent's failure envelope is in this record's meta.${waits}`,
                        { error: parentRes.error ?? 'unknown error' },
                    );
                }
            }
        } catch (err) {
            // #6499 — thrown text to the structured slot; see
            // `forgetSuspendedRun`'s catch above for the full mechanism
            // (#6299). #4632 verdict: FUNCTIONAL — stays `warn`, the same
            // consequence envelope as the branch above: the parent's
            // suspension was either consumed with a recorded outcome or
            // survives parked, as above; nothing reads as success that
            // is not.
            const waits = await this.keepUndelivered(run.runId, parentRunId);
            this.logger.warn(
                `[automation] subflow run '${run.runId}' completed but resuming parent '${parentRunId}' ` +
                    `threw — the thrown failure is in this record's meta.${waits}`,
                describeThrownForLog(err),
            );
        }
    }

    /**
     * Hand the failure of a nested run to `parent`, parked at the step that
     * waits for it: the step fails in that run, which goes on from there by its
     * `fault` edge or its strategy (./child-run-failure.ts). `false`, with
     * nothing done, when the step takes no failure, or when what it says cannot
     * be read: the walk then fails the parent. Never throws.
     *
     * `true` also when the parent did not go on, for one of the reasons a
     * finished run's result is not taken ({@link SubflowBubbleModule.bubbleToParent}):
     * it then goes on waiting, and the log says how it is ended.
     */
    async handFailureUp(parent: SuspendedRun, failure: ChildRunFailure, left: FailedRunEnding | undefined, deadline: number): Promise<boolean> {
        const parentRunId = parent.runId;
        try {
            let waiting = parent;
            // Read again after each wait, as `bubbleToParent` does: nothing is
            // awaited after the last check, so the resume finds the parent free.
            for (;;) {
                const target = await this.resolveResumeTarget(parentRunId, waiting).catch(() => undefined);
                if (!target || 'cause' in target || !takesChildRunFailure(target.flow, target.node)) return false;
                if (!this.parentUnderWay(parentRunId)) break;
                const parked = await this.loadParkedAncestor(parentRunId, failure.runId, deadline);
                if (!parked || parked.correlation !== parent.correlation) return true;
                waiting = parked;
            }
            const sig = childRunFailedSignal(waiting.nodeId, failure);
            // Bounded as the segment that failed was; closed when none is known.
            carryResumedChildEnding(sig, left?.context ? withChildEndingContext({ success: false }, left.context) : { success: false }, left?.stored);
            const res = await this.engineResumeInternal(parentRunId, sig, false, totalsOfFailedRun(left?.summary));
            if (res.success || wasEndedByJudge(res)) return true;
            if (res.status === 'stranded') {
                // #4632 verdict: DURABILITY, `error`, as in `bubbleToParent`:
                // whoever resumed the nested run was told of its own failure only.
                this.logger.error(
                    `[automation] run '${failure.runId}' failed, its parent run '${parentRunId}' went on past that and is now ` +
                        `STRANDED: it consumed its suspension and then failed downstream, so no resume, timer or restart will ` +
                        `move it again. Repair it with restoreConsumedSuspension('${parentRunId}'), which puts the failed run back ` +
                        `too where that can be done; where it cannot, resume the parent with nothing: the failure is kept with it. The parent's failure envelope is in this record's meta.`,
                    undefined,
                    { error: res.error ?? 'unknown error', parentRunId, status: res.status },
                );
                return true;
            }
            const waits = await this.keepUndelivered(failure.runId, parentRunId);
            // #4632 verdict: FUNCTIONAL, `warn`, as in `bubbleToParent`.
            this.logger.warn(
                `[automation] run '${failure.runId}' failed, and handing that to its parent '${parentRunId}' did not ` +
                    `succeed. The parent's answer is in this record's meta.${waits}`,
                { error: res.error ?? 'unknown error' },
            );
        } catch (err) {
            const waits = await this.keepUndelivered(failure.runId, parentRunId);
            this.logger.warn(
                `[automation] run '${failure.runId}' failed, and handing that to its parent '${parentRunId}' threw. The ` +
                    `thrown failure is in this record's meta.${waits}`,
                describeThrownForLog(err),
            );
        }
        return true;
    }

    /** `AutomationEngine#takeSubflowParentStrand`; the method's docblock there is its contract. */
    takeSubflowParentStrand(childRunId: string): SubflowParentStrand | undefined {
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof takeSubflowParentStrand> = {
            subflowParentStrands: this.subflowParentStrands,
        };
        return takeSubflowParentStrand.call(host, childRunId);
    }

    /**
     * Terminally fail a suspended run: consume its continuation and record a
     * `failed` log so it stops surfacing as resumable. Used when a subflow
     * descendant fails — the ancestor awaiting it can never be resumed.
     *
     * [#15222] **And journal the pause it consumes, when the descendant whose
     * failure got us here is itself repairable.** This consumption is exactly
     * as terminal as the one `resumeInternal`'s catch arm makes — the paused
     * row is deleted, `resume` then answers `RUN_NOT_FOUND` and `cancelRun` is
     * a no-op — so leaving no snapshot left the operator exit reaching the
     * stranded leaf and NOTHING above it: restoring the leaf completed it into
     * an ancestor that never continues. The journal is written from the same
     * one producer ({@link ConsumedSuspensionModule.journalConsumedSuspension}) and carried into the
     * durable terminal row by the same third argument to
     * `RunModule#recordLog` as the strand's own, so a chain is repairable from any
     * replica and across a restart, not only from this process's memory.
     *
     * @param repairableDescendant - The descendant run whose failure consumed
     *   this pause, and ONLY when a consumed-suspension snapshot is held for
     *   it. `undefined` journals nothing, which is the honest answer for a
     *   cascade nothing can re-arm from below: re-arming an ancestor whose
     *   descendant is beyond repair promises a chain repair that cannot be
     *   completed, and an operator acting on that promise resumes the ancestor
     *   past a nested node whose child never ran.
     * @param durableRecordAlreadyConsumed - `forgetSuspendedRun`'s own: the
     *   caller has claimed this pause, so its stored row is gone.
     *
     * ⛔ The snapshot is taken BEFORE `forgetSuspendedRun`, from a `run` no
     * traversal has touched: this seam is reached with no node run since the
     * pause (the ancestor never resumed at all, or — on the delegation path —
     * its own resume took the pause only to fail it), so `run.steps` is
     * the pause's own step log and `run.variables` the pause's own scope. That
     * is why there is no {@link ConsumedSuspensionModule.cloneVariablesAtPause} here: the #15660
     * aliasing hazard is a FAILED ATTEMPT writing through a shared scope
     * object, and no attempt has run against this run.
     */
    failSuspendedRun(
        run: SuspendedRun,
        error: string,
        repairableDescendant?: string,
        durableRecordAlreadyConsumed?: boolean,
    ): Promise<void> {
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof failSuspendedRun> = {
            journalConsumedSuspension: (...a) => this.journalConsumedSuspension(...a),
            forgetSuspendedRun: (...a) => this.forgetSuspendedRun(...a),
            recordLog: (...a) => this.recordLog(...a),
        };
        return failSuspendedRun.call(host, run, error, repairableDescendant, durableRecordAlreadyConsumed);
    }

    /**
     * Walk a failed run's `$parentRunId` chain and fail each suspended
     * ancestor (see {@link SubflowBubbleModule.failSuspendedRun}). Bounded so a corrupt context
     * can't loop forever.
     *
     * An ancestor still on its way to the pause that waits for the run below it
     * is waited for ({@link SubflowBubbleModule.loadParkedAncestor}), with one
     * deadline for the whole walk.
     *
     * Each ancestor is claimed under a mark before it is failed, and marked
     * until the walk is over, so the run that waits for it reads it as going
     * on, never as ended without a result: a resume of that run is refused, in
     * any process, until the walk has failed it too. An ancestor that somebody
     * else consumed first is left as that ending recorded it, and ends the walk.
     *
     * [#15222] Each hop carries the run BELOW it, so every ancestor's pause is
     * journalled for as long as the thing under it is repairable — the leaf on
     * the first hop, the ancestor this walk just journalled on every hop after
     * it. The chain therefore stays restorable to its full depth by induction,
     * and stops being journalled at the exact hop where re-arming would stop
     * being honest (an evicted journal, a store that dropped the snapshot).
     *
     * The walk ends at the first ancestor whose waiting step takes a failure
     * ({@link SubflowBubbleModule.handFailureUp}): that run goes on with it, and
     * what becomes of it reaches the runs above it as any run's end does.
     *
     * @param strandedRunId - The run that stranded and started this cascade.
     *   Omitted by a caller that has no repairable run below the walk.
     * @param ending - What the failed run leaves beside its error.
     */
    failAncestors(
        context: AutomationContext | undefined,
        error: string,
        strandedRunId?: string,
        ending?: FailedRunEnding,
    ): Promise<void> {
        // The body lives in ./run-resume.ts (#25222).
        const deadline = Date.now() + PARENT_GATE_WAIT_MS;
        const host: ThisParameterType<typeof failAncestors> = {
            loadParkedAncestor: (parentRunId, childRunId) => this.loadParkedAncestor(parentRunId, childRunId, deadline),
            claimFailedAncestor: (...a) => this.claimFailedAncestor(...a),
            releaseFailedAncestor: (...a) => this.releaseFailedAncestor(...a),
            keepUndelivered: (...a) => this.keepUndelivered(...a),
            evictConsumedSuspension: (...a) => this.evictConsumedSuspension(...a),
            failSuspendedRun: (...a) => this.failSuspendedRun(...a),
            handFailureUp: (parent, failure, left) => this.handFailureUp(parent, failure, left, deadline),
            consumedSuspensions: this.consumedSuspensions,
        };
        return failAncestors.call(host, context, error, strandedRunId, ending);
    }
}
