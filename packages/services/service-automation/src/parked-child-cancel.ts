// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Cancel the child run a `subflow` / `map` node parked, when the run that
 * started it fails instead of parking on it.
 *
 * A `subflow` / `map` node suspends by parking the CHILD run it started and
 * linking it through its correlation (`subflow:<childRunId>` /
 * `map:<childRunId>`). When the calling run is failed at that point rather
 * than parked, nothing will ever resume through that link: measured (#28897),
 * the child stayed parked in the durable store, and a later resume ran the rest
 * of the child for a caller that had already failed, then failed to resume
 * that caller. So the child run is cancelled, with every run it is itself
 * parked on, deepest first, through the engine's own `cancelRun`.
 *
 * Two refusals fail a run at that point, and both call this one copy:
 *
 *  - `runRegion`'s region refusal (`region-suspension-refusal.ts`): the call
 *    sits inside a region body, which cannot carry a pause at all;
 *  - the branch refusal (`branch-suspension-refusal.ts`): the call sits on a
 *    branch whose pause would drop another branch of the same traversal.
 *
 * ⛔ The caller throws its refusal exactly as it would have: a failed
 * cancellation is logged here, never put in the refusal's place.
 *
 * ## The suspension itself is released too (#39465)
 *
 * Every place a refusal drops a suspension the run will never store calls
 * {@link cancelParkedChild} with it, so this is also where that suspension's
 * node is told its pause is over: `NodeExecutor.onSuspensionReleased`,
 * reason `failed`, through the engine's own `releaseSuspension`, as for a
 * stored pause the run gives up. A stored pause is released by the engine's
 * one consumption choke point (`forgetSuspendedRun`) and never here: the
 * suspension is told apart by {@link noteRaisedSuspension}, noted where its
 * node raised it, and {@link noteSuspensionStored}, said by the late-branch
 * watch every place that stores a pause arms. Measured before: an approval
 * beside a `subflow` whose child parks on a timer, its suspension arriving
 * after the run had stored the `subflow` one, left its request `pending` when
 * the run failed, its decision answering `RESUME_TARGET_LOST` until the
 * dead-run sweep.
 *
 * The note lives in process memory beside the signal, as the late branches
 * do (`branch-suspension-refusal.ts`); a suspension raised before it existed
 * is dropped unreleased, as it always was.
 */

import type { DagTraversalHost } from './dag-traversal.js';
import { releaseSuspension } from './dispatch-claims.js';
import type { SuspendedRun } from './engine.js';
import { nestedChildRunId } from './engine-run-log.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';

/** The suspension a refused node raised, and where the refusal met it, for the log line. */
export interface ParkedChildSuspension {
    /** The node that suspended (a `subflow` / `map` node when a child is parked). */
    readonly nodeId: string;
    /** The suspend signal's correlation; only `subflow:` / `map:` name a child run. */
    readonly correlation?: string;
    /** Registry type of the node that suspended: the executor its release goes to. */
    readonly nodeType?: string;
}

/** The run a suspension was raised in, noted where its node raised it: what releasing it unstored takes. */
export interface RaisedSuspension {
    readonly runId: string;
    readonly flowName: string;
    readonly nodeExecutors: DagTraversalHost['nodeExecutors'];
}

/** Suspensions raised and neither stored nor released yet, keyed by the signal that carries them. */
const UNSTORED_SUSPENSIONS = new WeakMap<ParkedChildSuspension, RaisedSuspension>();

/** The node raising `suspension` notes the run it was raised in (`executeNode`). */
export function noteRaisedSuspension(suspension: ParkedChildSuspension, raised: RaisedSuspension): void {
    UNSTORED_SUSPENSIONS.set(suspension, raised);
}

/** The run stored `suspension` as its pause: the engine's consumption choke point releases it from now on. */
export function noteSuspensionStored(suspension: ParkedChildSuspension): void {
    UNSTORED_SUSPENSIONS.delete(suspension);
}

/**
 * Tell the node that raised `suspension` its pause is over, reason `failed`,
 * once: a no-op for a suspension the run stored, already released, or never
 * noted. A throw from the executor is logged by `releaseSuspension`, never
 * passed to the caller.
 */
async function releaseUnstoredSuspension(
    host: Pick<DagTraversalHost, 'logger'>,
    suspension: ParkedChildSuspension,
): Promise<void> {
    const raised = UNSTORED_SUSPENSIONS.get(suspension);
    if (raised === undefined) return;
    UNSTORED_SUSPENSIONS.delete(suspension);
    // `releaseSuspension` reads the run's id, flow, node and correlation, and
    // routes by the type `resolveSuspendedNodeType` answers: the signal's own.
    const run = {
        runId: raised.runId,
        flowName: raised.flowName,
        nodeId: suspension.nodeId,
        ...(suspension.correlation !== undefined ? { correlation: suspension.correlation } : {}),
    } satisfies Pick<SuspendedRun, 'runId' | 'flowName' | 'nodeId' | 'correlation'>;
    await releaseSuspension.call(
        { resolveSuspendedNodeType: () => suspension.nodeType, nodeExecutors: raised.nodeExecutors, logger: host.logger },
        run as SuspendedRun,
        'failed',
    );
}

/**
 * Release `suspension` when the run never stored it (see the module
 * docblock), then cancel the child run it parked, and every run that child is
 * parked on, deepest first. The cancel is a no-op when the suspension parked
 * no child run.
 *
 * @param suspension - the suspend signal itself: the note its release reads
 *   is keyed by it, so a copy of its fields is cancelled and not released.
 * @param where - completes "node 'X' suspended …" in the log line, e.g.
 *   `inside region 'box'`.
 * @param reason - the reason each cancelled run's terminal record carries.
 */
export async function cancelParkedChild(
    host: Pick<DagTraversalHost, 'resolveSuspensionChainForCancel' | 'cancelRun' | 'logger'>,
    suspension: ParkedChildSuspension,
    where: string,
    reason: string,
): Promise<void> {
    await releaseUnstoredSuspension(host, suspension);
    const childRunId = nestedChildRunId(suspension.correlation);
    if (childRunId === undefined) return;
    try {
        // [#29333] The chain is read through the STRICT loader, the read
        // `cancelRun` itself takes. The degrading one answered an unreadable
        // link as "nothing suspended", so the walk stopped there and every run
        // below that link stayed parked with only a `warn` said (#29166
        // covered the case where the unreadable link is the child itself).
        const { chain, unreadable } = await host.resolveSuspensionChainForCancel(childRunId);
        if (unreadable) {
            // The deepest link the walk knows of. Its id is known (the link
            // above names it, or it is the child), so it is cancelled anyway,
            // deepest first: `cancelRun` reads it again and owns the `error`
            // record for THAT run when the store still cannot be read, and it
            // is a no-op when the run is in fact gone.
            await host.cancelRun(unreadable.runId, reason);
            // What `cancelRun` cannot say: the walk never read this link, so a
            // run it is itself parked on was never reached and may still be
            // parked. #4632 verdict: DURABILITY, `error`.
            host.logger.error(
                `[automation] node '${suspension.nodeId}' suspended ${where}, and ` +
                    `the suspended run '${unreadable.runId}' in the chain of the child run '${childRunId}' could not be ` +
                    `read while cancelling that chain, so any run '${unreadable.runId}' is itself parked on ` +
                    `was not reached and may still be parked. Once the suspended-run store answers, cancel ` +
                    `each with cancelRun(runId). The read failure is in this record's meta.`,
                undefined,
                describeThrownForLog(unreadable.cause),
            );
        }
        for (const run of [...chain].reverse()) await host.cancelRun(run.runId, reason);
    } catch (cancelErr) {
        // #4632 verdict: DURABILITY, `error`, as `cancelRun`'s own store
        // failure: the child may still be parked.
        host.logger.error(
            `[automation] node '${suspension.nodeId}' suspended ${where}, and ` +
                `cancelling the child run '${childRunId}' it parked failed, so that run may still be ` +
                `parked. Cancel it with cancelRun('${childRunId}'). The failure is in this record's meta.`,
            undefined,
            describeThrownForLog(cancelErr),
        );
    }
}
