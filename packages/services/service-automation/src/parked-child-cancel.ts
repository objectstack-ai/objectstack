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
 */

import type { DagTraversalHost } from './dag-traversal.js';
import { nestedChildRunId } from './engine-run-log.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';

/** The suspension a refused node raised, and where the refusal met it, for the log line. */
export interface ParkedChildSuspension {
    /** The node that suspended (a `subflow` / `map` node when a child is parked). */
    readonly nodeId: string;
    /** The suspend signal's correlation; only `subflow:` / `map:` name a child run. */
    readonly correlation?: string;
}

/**
 * Cancel the child run `suspension` parked, and every run that child is parked
 * on, deepest first. A no-op when the suspension parked no child run.
 *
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
