// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The run-id mint, the degraded advance claim and the suspension release of
 * {@link AutomationEngine}: how a run id is minted, how a degraded advance
 * claim is announced, and how a suspension is released.
 *
 * [#25222] Slices 7 and 8 of the `engine.ts` split, move-only. Each function
 * here is the body of the `AutomationEngine` method of the same name, moved
 * unedited. The class keeps that method (its name, docblock and position are
 * in the published `.d.ts`) and calls the body with a {@link
 * DispatchClaimsHost} literal holding exactly the members the body reads. An
 * async method's stub is no longer `async`: it returns the promise the moved
 * function makes.
 *
 * [#38905 item 2] The dispatch claims themselves (claiming, settling and
 * reading a dispatch, and pruning the expired in-process claims) moved into
 * `DispatchModule` (./engine-dispatch.ts), which owns their state. What stays
 * here belongs to other owners: `nextRunId` to the run log,
 * `warnAdvanceClaimDegraded` to the suspensions, `releaseSuspension` to the
 * extensions; each moves with its owner. [#38905 item 3] `releaseSuspension`
 * is now called by `ExtensionsModule` (./engine-extensions.ts), which owns the
 * executor registry it reads. [#38905 item 5] `warnAdvanceClaimDegraded` is
 * now called by `ResumeAdmissionModule` (./engine-resume-admission.ts,
 * #40550), which owns the warned-once flag it sets.
 */

import { describeThrownForLog } from './thrown-cause-diagnostics.js';
import type {
    AutomationEngine,
    SuspendedRun,
    SuspensionReleaseReason,
} from './engine.js';
import type { ResumeAdmissionModule } from './engine-resume-admission.js';
import type { ExtensionsModule } from './engine-extensions.js';
import type { EngineCollaborators } from './engine-collaborators.js';

/**
 * The members the moved bodies read, each typed as the member itself, so a
 * renamed or respelled member is a compile error: an engine member off
 * `AutomationEngine`, `nodeExecutors` off `ExtensionsModule`, which owns it
 * (#38905 item 3), and the warned-once flag and the paused node's type off
 * `ResumeAdmissionModule` (#40550). Each function takes the `Pick` of the members its own body
 * reads, and its caller passes exactly those. Methods go as late-bound
 * closures, so a spy or test double set on the instance is still the one
 * called. A field its owner assigns only at its declaration or in its
 * constructor goes by value. The warned-once
 * flag `advanceClaimDegradationWarned` goes through a get/set pair (#25508),
 * because `warnAdvanceClaimDegraded` sets it: the write lands on the
 * resume admission module, as it did through `this`.
 */
export interface DispatchClaimsHost {
    readonly logger: EngineCollaborators['logger'];
    advanceClaimDegradationWarned: ResumeAdmissionModule['advanceClaimDegradationWarned'];
    readonly resolveSuspendedNodeType: ResumeAdmissionModule['resolveSuspendedNodeType'];
    readonly nodeExecutors: ExtensionsModule['nodeExecutors'];
}

/** The body of `RunModule#nextRunId`, moved unedited; that method's docblock is its contract. */
export function nextRunId(): string {
    const g = globalThis as { crypto?: { randomUUID?: () => string } };
    const rand = g.crypto?.randomUUID
        ? g.crypto.randomUUID()
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    return `run_${rand}`;
}

/** The body of `ResumeAdmissionModule#warnAdvanceClaimDegraded`, moved unedited; that method's docblock is its contract. */
export function warnAdvanceClaimDegraded(this: Pick<DispatchClaimsHost, 'advanceClaimDegradationWarned' | 'logger'>, cause: string): void {
    if (this.advanceClaimDegradationWarned) return;
    this.advanceClaimDegradationWarned = true;
    this.logger.warn(
        `[automation] no cross-replica advance guarantee (${cause}) — resume idempotency is ` +
            `IN-PROCESS ONLY: two decisions on one run arriving at the same moment on two replicas ` +
            `can both advance it, running every downstream side effect twice. Attach a suspended-run ` +
            `store that implements claimSuspension() to close it.`,
    );
}

/** The body of {@link ExtensionsModule.releaseSuspension}, moved unedited; that method's docblock is its contract. */
export async function releaseSuspension(this: Pick<DispatchClaimsHost, 'resolveSuspendedNodeType' | 'nodeExecutors' | 'logger'>, run: SuspendedRun, reason: SuspensionReleaseReason): Promise<void> {
    const nodeType = this.resolveSuspendedNodeType(run);
    const executor = nodeType ? this.nodeExecutors.get(nodeType) : undefined;
    if (!executor?.onSuspensionReleased) return;
    try {
        await executor.onSuspensionReleased({
            runId: run.runId,
            flowName: run.flowName,
            nodeId: run.nodeId,
            correlation: run.correlation,
            reason,
        });
    } catch (err) {
        // #6499 — the thrown text is PLUGIN-SUPPLIED (the node executor's
        // own teardown), so it goes to the structured slot; see
        // `forgetSuspendedRun`'s catch above for the full mechanism
        // (#6299). The message keeps the correlation handle — that is the
        // thing an operator cleans up by hand.
        //
        // #4632 verdict: FUNCTIONAL — stays `warn`, per the docblock: the
        // run continued and nothing claimed-persisted failed to land; the
        // leftover is whatever the node armed on entry (a misleading
        // `sys_job` row, not a broken run). `warn(message, meta?)` — meta
        // is the SECOND argument; `warn` has no `Error` slot.
        this.logger.warn(
            `[automation] run '${run.runId}': '${nodeType}' node '${run.nodeId}' failed to release its suspension ` +
                `(reason: ${reason}, correlation: ${run.correlation ?? 'none'}) — the run continued; whatever the ` +
                `node armed on entry may still be scheduled. The executor's own failure is in this record's meta.`,
            describeThrownForLog(err),
        );
    }
}
