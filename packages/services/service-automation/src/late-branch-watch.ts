// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38876] What happens AFTER a fan-out answered `paused` and a branch still
 * running beside the pause then cannot carry its own: the run-time half of the
 * branch refusal (`branch-suspension-refusal.ts`), split out because it binds
 * to stored state rather than to the traversal.
 *
 * ## The watch
 *
 * The three places that store a pause (`execute`, a retry attempt, a resume
 * that parks again) arm {@link watchLateBranches} right after they stored it,
 * never awaited. It listens to the branches the pause left running and acts on
 * the FIRST of them that suspends too, or ends in a branch or region refusal —
 * not once every branch has settled, so a sibling that never settles holds
 * nothing back. It acts on the PAUSE it watched, never on whatever the run
 * holds by then:
 *
 *  1. it enters the run's in-process resume gate (`resuming`, the gate
 *     `resume` takes), waiting while a resume holds it, so no resume of the run
 *     in this process overlaps it — the whole guarantee where the store cannot
 *     claim (no store, a store without `claimSuspension`, `unsupported`, a
 *     cache-only pause). Until step 3 has claimed the pause, a resume that
 *     meets the gate waits for the watch instead of being refused
 *     ({@link ResumeGate});
 *  2. it reads the run, and a run that is no longer parked at the watched node
 *     with the watched correlation — a decision resumed it, whether it then
 *     finished or parked again elsewhere, or it ended otherwise — is left
 *     alone, its new pause and that pause's child untouched, and a resume that
 *     waited goes on;
 *  3. it claims that pause as a resume claims it, against the watched node and
 *     correlation, so a replica that moved the run first wins;
 *  4. it writes the `failed` record from the stored pause (its step log ends
 *     at the node it parked on), fails the run's ancestors as a failed child
 *     fails them, and cancels every child run the suspensions parked.
 *
 * The child run the late branch parked is cancelled in every outcome: no run
 * will resume through it. Every outcome of a late branch is said once at `error`, by what
 * happened — failed, left alone because it had moved on, or not failed because
 * the store could not be read or claimed (with the remedy).
 *
 * ## An ancestor whose pause is not stored yet
 *
 * A run that waits on this one as a `subflow` / `map` stores its own pause
 * only after this one answered it `paused`, and its store write can still be
 * in flight — or not started — when a short late branch settles. A read then
 * finds no parent, and a plain walk would stop there and leave the parent
 * parked for good on a child that failed. So each hop of the ancestor walk
 * first leaves a {@link PendingAncestorFailure} under the parent's id, THEN
 * reads it: a parent the read finds is failed by the walk; one it does not is
 * failed by its own store step, which reads the entry right after its pause is
 * durable (the same {@link watchLateBranches} call). Whichever side takes the
 * entry first acts; the other stands down. A parent whose save landed before
 * the entry was left is one the read finds.
 *
 * ## Process memory
 *
 * The watch, its feed and the pending ancestor failures live in this process.
 * An engine restarted between the store write and the late settle keeps the
 * old behaviour: the run stays parked and resumable, and the late branch's
 * work is lost without a word.
 */

import type { SuspendedRun } from './engine.js';
import type { RunModule } from './engine-run.js';
import type { SuspendedRunsModule } from './engine-suspended-runs.js';
import type { ResumeAdmissionModule } from './engine-resume-admission.js';
import type { ConsumedSuspensionModule } from './engine-consumed-suspension.js';
import type { SubflowBubbleModule } from './engine-subflow-bubble.js';
import { waitOfPausedRun } from './engine-resume.js';
import { nestedChildRunId } from './engine-run-log.js';
import { buildRunTrigger } from './engine-run-trigger.js';
import { isSuspendSignal, type FlowSuspendSignal } from './engine-signals.js';
import {
    drainLateBranches,
    isPauseRefusal,
    lateBranchesOf,
    lateConcurrentRefusalMessage,
    type CancelHost,
    type LateBranches,
} from './branch-suspension-refusal.js';
import { cancelParkedChild, noteSuspensionStored, type ParkedChildSuspension } from './parked-child-cancel.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';

/**
 * The engine's in-process resume gate: the set of run ids a resume is
 * advancing in this process (`has` / `add` / `delete`, as the `Set` it
 * replaces), plus a way to wait for one to be let go. The late-branch watch
 * waits its turn, since nobody retries it.
 *
 * The watch takes the gate before it has read whether the run is still at the
 * pause it watched, and it must never refuse a resume of a run it then leaves
 * alone: nobody retries that resume either (a child's bubble to its parent, a
 * decision the approval service has already recorded). So while the watch
 * holds the gate UNDECIDED, a resume waits ({@link whenDecided}) instead of
 * being refused; once the watch has claimed the pause it fails the run, and a
 * resume is answered `RESUME_IN_PROGRESS` as at any held gate. It waits only
 * for the watch's read and claim, never for a node's release hook, so a hook
 * that resumes the run cannot deadlock it.
 */
export class ResumeGate {
    private readonly held = new Set<string>();
    private readonly waiters = new Map<string, Array<() => void>>();
    /** Runs the watch holds without having decided yet whether it acts, each with the resumes waiting for that. */
    private readonly undecided = new Map<string, Array<() => void>>();

    has(runId: string): boolean {
        return this.held.has(runId);
    }

    add(runId: string): this {
        this.held.add(runId);
        return this;
    }

    delete(runId: string): boolean {
        const wasHeld = this.held.delete(runId);
        // The resumes the watch kept waiting go first: a watch let go undecided
        // left the run alone, so they find it free.
        this.decide(runId);
        const waiting = this.waiters.get(runId);
        if (waiting) {
            this.waiters.delete(runId);
            for (const wake of waiting) wake();
        }
        return wasHeld;
    }

    /** The watch takes the free gate before it knows whether it acts (see the class docblock). */
    holdUndecided(runId: string): void {
        this.held.add(runId);
        this.undecided.set(runId, []);
    }

    /** The watch has claimed the pause and fails the run: a resume that waited is now refused, as at any held gate. */
    decide(runId: string): void {
        const waiting = this.undecided.get(runId);
        if (waiting === undefined) return;
        this.undecided.delete(runId);
        for (const wake of waiting) wake();
    }

    /** The watch holds `runId` and has not decided yet whether it acts. */
    isUndecided(runId: string): boolean {
        return this.undecided.has(runId);
    }

    /** Resolves once the watch holding `runId` has decided (at once when none holds it undecided). */
    whenDecided(runId: string): Promise<void> {
        const waiting = this.undecided.get(runId);
        if (waiting === undefined) return Promise.resolve();
        return new Promise<void>((resolve) => waiting.push(resolve));
    }

    /** Resolves once `runId` is not held (at once when it is not). */
    whenFree(runId: string): Promise<void> {
        if (!this.held.has(runId)) return Promise.resolve();
        return new Promise<void>((resolve) => {
            const waiting = this.waiters.get(runId) ?? [];
            waiting.push(resolve);
            this.waiters.set(runId, waiting);
        });
    }
}

/** Take the gate for `runId` undecided, waiting while anything in this process holds it. */
async function enterResumeGate(gate: ResumeGate, runId: string): Promise<void> {
    while (gate.has(runId)) await gate.whenFree(runId);
    gate.holdUndecided(runId);
}

/** A failed descendant handed to an ancestor whose pause was not readable as stored when the walk reached it. */
export interface PendingAncestorFailure {
    /** The run this ancestor waits on (its pause's `subflow:` / `map:` correlation names it). */
    readonly childRunId: string;
    /** The failure, as the ancestor walk words it after `subflow descendant failed: `. */
    readonly error: string;
}

/** How many pending ancestor failures one engine keeps; the oldest goes first. */
const MAX_PENDING_ANCESTOR_FAILURES = 1000;

/** What {@link watchLateBranches} reads and writes. */
export interface LateBranchHost extends CancelHost {
    readonly resuming: ResumeGate;
    readonly pendingAncestorFailures: Map<string, PendingAncestorFailure>;
    readonly loadSuspendedRunStrict: SuspendedRunsModule['loadSuspendedRunStrict'];
    readonly loadSuspendedRun: SuspendedRunsModule['loadSuspendedRun'];
    readonly claimMarkedAdvance: ResumeAdmissionModule['claimMarkedAdvance'];
    readonly releaseAdvance: ResumeAdmissionModule['releaseAdvance'];
    readonly evictConsumedSuspension: SuspendedRunsModule['evictConsumedSuspension'];
    readonly forgetSuspendedRun: SuspendedRunsModule['forgetSuspendedRun'];
    readonly failSuspendedRun: SubflowBubbleModule['failSuspendedRun'];
    readonly consumedSuspensions: ConsumedSuspensionModule['consumedSuspensions'];
    readonly recordLog: RunModule['recordLog'];
}

/**
 * The body of `SuspensionModule#watchLateBranches`, armed by every place that
 * stores a pause right after it stored it (see the module docblock).
 *
 * Two things are judged here, both against the pause `signal` just stored:
 * a failed descendant left for this run by an ancestor walk that could not
 * read its pause yet, and the branches the pause left running.
 *
 * #4632 verdict: a caller answered `paused` whose run is now `failed` holds a
 * stale answer: said once at `error`, naming the run and the refusal. Never
 * rejects: the three store sites do not await it, so a fault inside is said at
 * `error` here.
 */
export function watchLateBranches(this: LateBranchHost, runId: string, signal: FlowSuspendSignal): Promise<void> {
    // [#39465] Stored: from here on the engine's consumption choke point
    // releases this pause, never the drop a refusal makes of it.
    noteSuspensionStored(signal);
    const fault = (err: unknown): void => {
        // #4632 verdict: DURABILITY, `error`: a run that had to be failed may
        // still read paused, and a late child may still be parked.
        this.logger.error(
            `[automation] the late-branch watch of run '${runId}' (parked at node '${signal.nodeId}') failed, so a ` +
                `run that had to be failed may still read paused and a child run a late branch parked may still be ` +
                `parked. Cancel them with cancelRun(runId). The failure is in this record's meta.`,
            undefined,
            describeThrownForLog(err),
        );
    };
    try {
        return judgeLateBranches(this, runId, signal).catch(fault);
    } catch (err) {
        fault(err);
        return Promise.resolve();
    }
}

function judgeLateBranches(host: LateBranchHost, runId: string, signal: FlowSuspendSignal): Promise<void> {
    const work: Array<Promise<void>> = [];
    const descendant = takePendingAncestorFailure(host, runId, signal);
    if (descendant !== undefined) work.push(failForDescendant(host, runId, signal, descendant));
    const entries = lateBranchesOf(signal);
    if (entries.length > 0) work.push(watchEntries(host, runId, signal, entries));
    return Promise.all(work).then(() => undefined);
}

/**
 * Act on the first late suspension or pause refusal any of `entries` delivers;
 * cancel the child of every suspension after it. Resolves once that first one
 * has been acted on — never, when none arrives.
 */
function watchEntries(host: LateBranchHost, runId: string, signal: FlowSuspendSignal, entries: readonly LateBranches[]): Promise<void> {
    return new Promise<void>((resolve, reject) => {
        let acted: string | undefined;
        for (const entry of entries) {
            entry.feed((err) => {
                if (acted !== undefined) {
                    // Another branch parked after the watch had acted: nothing
                    // will resume it, whatever became of the run.
                    if (isSuspendSignal(err)) {
                        const reason = lateChildReason(acted);
                        void cancelParkedChild(host, err, `on a branch of node '${entry.forkNodeId}'`, reason)
                            .then(() => drainLateBranches(host, err, reason));
                    }
                    return;
                }
                // A sibling that FAILS with anything else is dropped, as it
                // always was: `Promise.all`'s arrival-order outcome.
                if (!isSuspendSignal(err) && !isPauseRefusal(err)) return;
                const message = isSuspendSignal(err) ? lateConcurrentRefusalMessage(entry, signal, err) : (err as Error).message;
                acted = message;
                actOnLate(host, runId, signal, entry, err, message).then(resolve, reject);
            });
        }
    });
}

const failedRunReason = (message: string): string =>
    `the run that started it failed at a branch that could not carry the pause: ${message}`;
const lateChildReason = (message: string): string =>
    `the run that started it had already parked on another branch and cannot carry this pause beside it: ${message}`;

async function actOnLate(
    host: LateBranchHost,
    runId: string,
    signal: FlowSuspendSignal,
    entry: LateBranches,
    late: unknown,
    message: string,
): Promise<void> {
    const outcome = await failParkedRun(host, runId, signal, message, message);
    if (outcome === 'failed') {
        await cancelParkedChild(host, signal, `on a branch of the run '${runId}'`, failedRunReason(message));
    }
    const lateSignal = isSuspendSignal(late) ? late : undefined;
    if (lateSignal !== undefined) {
        const reason = outcome === 'failed' ? failedRunReason(message) : lateChildReason(message);
        await cancelParkedChild(host, lateSignal, `on a branch of node '${entry.forkNodeId}'`, reason);
        drainLateBranches(host, lateSignal, reason);
    }
    const cancelled = lateSignal !== undefined && nestedChildRunId(lateSignal.correlation) !== undefined
        ? `; the child run that branch parked was cancelled`
        : '';
    if (outcome === 'failed') {
        host.logger.error(
            `[automation] run '${runId}' was answered 'paused' at node '${signal.nodeId}', and a branch still running beside ` +
                `it then could not carry its own pause, so the run is now FAILED${cancelled}: ${message}`,
        );
    } else if (outcome === 'moved-on') {
        host.logger.error(
            `[automation] run '${runId}' parked at node '${signal.nodeId}', and a branch still running beside it then could ` +
                `not carry its own pause, but the run had already left that pause (resumed past it, or ended), so it was ` +
                `left as it is and that branch's work was not carried${cancelled}: ${message}`,
        );
    }
    // 'not-failed': `failParkedRun` already said why at `error`, with the remedy.
}

/** A failed descendant left for `runId`, when its pause waits on exactly that descendant. Taken either way. */
function takePendingAncestorFailure(host: LateBranchHost, runId: string, signal: FlowSuspendSignal): PendingAncestorFailure | undefined {
    const pending = host.pendingAncestorFailures.get(runId);
    if (pending === undefined) return undefined;
    host.pendingAncestorFailures.delete(runId);
    return nestedChildRunId(signal.correlation) === pending.childRunId ? pending : undefined;
}

async function failForDescendant(host: LateBranchHost, runId: string, signal: FlowSuspendSignal, pending: PendingAncestorFailure): Promise<void> {
    const error = `subflow descendant failed: ${pending.error}`;
    const outcome = await failParkedRun(host, runId, signal, error, pending.error);
    if (outcome !== 'failed') return;
    host.logger.error(
        `[automation] run '${runId}' was answered 'paused' at node '${signal.nodeId}', waiting on the child run ` +
            `'${pending.childRunId}', which had already been failed because a branch beside its own pause could not carry ` +
            `its own, so the run is now FAILED: ${error}`,
    );
}

type ParkedRunOutcome = 'failed' | 'moved-on' | 'not-failed';

/** The run is still parked where `watched` parked it: same node, same correlation. */
const isAtPause = (run: SuspendedRun, watched: ParkedChildSuspension): boolean =>
    run.nodeId === watched.nodeId && (run.correlation ?? undefined) === (watched.correlation ?? undefined);

/**
 * Fail `runId` where it waited at `watched`, inside its resume gate: `failed`;
 * `moved-on` when it no longer waits there (no row, another pause, a claim
 * another replica won); `not-failed` when the store could not be read or
 * claimed, or failing it threw — said here at `error`.
 */
async function failParkedRun(
    host: LateBranchHost,
    runId: string,
    watched: ParkedChildSuspension,
    error: string,
    ancestorError: string,
): Promise<ParkedRunOutcome> {
    await enterResumeGate(host.resuming, runId);
    let failedRun: SuspendedRun;
    try {
        let run: SuspendedRun | null;
        try {
            run = await host.loadSuspendedRunStrict(runId);
        } catch (err) {
            // #4632 verdict: DURABILITY, `error`: the run may still read paused
            // over a branch it can never carry.
            host.logger.error(
                `[automation] run '${runId}' had to be failed because a branch beside its pause could not carry its own, ` +
                    `but the suspended-run store could not be read, so the run may still read paused. Once the store ` +
                    `answers, cancel it with cancelRun('${runId}'). The read failure is in this record's meta.`,
                undefined,
                describeThrownForLog(err),
            );
            return 'not-failed';
        }
        if (!run || !isAtPause(run, watched)) return 'moved-on';
        const claim = await host.claimMarkedAdvance(run);
        if (claim.kind === 'lost') {
            // [#15832] The store answered: no row is parked where this read
            // one, so the snapshot this process holds is stale. The gate is
            // held, so no resume in this process moved it.
            host.evictConsumedSuspension(runId);
            return 'moved-on';
        }
        if (claim.kind === 'unavailable') {
            host.logger.error(
                `[automation] run '${runId}' had to be failed because a branch beside its pause could not carry its own, ` +
                    `but the suspended-run store did not answer the claim, so whether the pause was consumed is unknown ` +
                    `and the run may still read paused. Once the store answers, cancel it with cancelRun('${runId}'): ` +
                    `${claim.message}`,
            );
            return 'not-failed';
        }
        // The pause is the watch's now: a resume that waited on the read and
        // the claim is refused from here on, as at any held gate. Before the
        // release hook `forgetSuspendedRun` fires, so a hook that resumes the
        // run is answered, never kept waiting on the watch that awaits it.
        host.resuming.decide(runId);
        await host.forgetSuspendedRun(run, 'failed', claim.kind === 'claimed');
        recordFailedWhereItWaited(host, run, error);
        failedRun = run;
    } catch (err) {
        host.logger.error(
            `[automation] run '${runId}' had to be failed because a branch beside its pause could not carry its own, ` +
                `but failing it threw, so the run may still read paused. Cancel it with cancelRun('${runId}'). The ` +
                `failure is in this record's meta.`,
            undefined,
            describeThrownForLog(err),
        );
        await host.releaseAdvance(runId, false);
        return 'not-failed';
    } finally {
        host.resuming.delete(runId);
    }
    try {
        await failAncestorsAfterLateFailure(host, failedRun, ancestorError);
    } catch (err) {
        // The run itself is failed: its caller still cancels the child runs
        // the suspensions parked and says so, whatever an ancestor's write did.
        // #4632 verdict: DURABILITY, `error`: an ancestor may still read paused.
        host.logger.error(
            `[automation] run '${runId}' was failed because a branch beside its pause could not carry its own, but ` +
                `failing a run that waits on it as a subflow threw, so that run may still read paused or have no ` +
                `history row that says why. Cancel it with cancelRun(runId). The failure is in this record's meta.`,
            undefined,
            describeThrownForLog(err),
        );
    } finally {
        // Until here the runs that wait for this one still wait for it.
        await host.releaseAdvance(runId, false);
    }
    return 'failed';
}

/** The `failed` record of a run failed where it waited, its write guarded as `settleUnresumableSuspension` guards it. */
function recordFailedWhereItWaited(host: LateBranchHost, run: SuspendedRun, error: string): void {
    try {
        // [#32284] Failed where it waited: everything since its pause is wait.
        const durationMs = Date.now() - run.startTime;
        host.recordLog({
            id: run.runId,
            flowName: run.flowName,
            flowVersion: run.flowVersion,
            status: 'failed',
            startedAt: run.startedAt,
            completedAt: new Date().toISOString(),
            durationMs,
            waitMs: waitOfPausedRun(run, durationMs),
            trigger: buildRunTrigger(run.context),
            steps: run.steps,
            error,
        }, run.context);
    } catch (bookkeeping) {
        // #4632 verdict: DURABILITY, `error`, as in `settleUnresumableSuspension`:
        // the pause is consumed, so the run no longer reads as paused, but the
        // `failed` row that says why never landed and nothing retries it.
        host.logger.error(
            `[automation] run '${run.runId}' of flow '${run.flowName}' was failed because a branch beside its pause ` +
                `could not carry its own, and its suspension was consumed, but recording its terminal 'failed' history ` +
                `threw, so no history row says why: the run no longer reads as paused, and nothing retries the write. ` +
                `Fix the history failure in this record's meta.`,
            undefined,
            describeThrownForLog(bookkeeping),
        );
    }
}

/**
 * Fail the ancestors of a run the watch failed, as `failAncestors` does — the
 * degrading read, the same error at every hop — with the hand-over of the
 * module docblock for an ancestor whose pause the read cannot find yet.
 */
async function failAncestorsAfterLateFailure(host: LateBranchHost, run: SuspendedRun, error: string): Promise<void> {
    let below = run.runId;
    let context = run.context as Record<string, unknown> | undefined;
    for (let hops = 0; hops < 32; hops++) {
        const parentId = context?.$parentRunId;
        if (typeof parentId !== 'string' || !parentId) return;
        const pending: PendingAncestorFailure = { childRunId: below, error };
        host.pendingAncestorFailures.set(parentId, pending);
        while (host.pendingAncestorFailures.size > MAX_PENDING_ANCESTOR_FAILURES) {
            const oldest = host.pendingAncestorFailures.keys().next().value;
            if (oldest === undefined) break;
            host.pendingAncestorFailures.delete(oldest);
        }
        const parent = await host.loadSuspendedRun(parentId);
        // Its own store step took the hand-over while this read was out: it
        // fails itself and walks on from there.
        if (host.pendingAncestorFailures.get(parentId) !== pending) return;
        // Not stored yet: left for its store step.
        if (!parent) return;
        host.pendingAncestorFailures.delete(parentId);
        await host.failSuspendedRun(
            parent,
            `subflow descendant failed: ${error}`,
            // [#15222] As `failAncestors`: only a descendant this process holds
            // a snapshot for makes the ancestor's own snapshot restorable.
            hops > 0 && host.consumedSuspensions.has(below) ? below : undefined,
        );
        below = parent.runId;
        context = parent.context as Record<string, unknown> | undefined;
    }
}
