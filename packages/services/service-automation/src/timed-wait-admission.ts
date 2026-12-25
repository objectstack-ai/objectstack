// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A timed wait ends when its time comes.
 *
 * A run parked at a `wait` step of the timer kind goes on by the timer's own
 * wake ({@link timerWake}). Before the time, a caller's resume is refused and
 * the run stays parked; an operator may still continue it, which is the way on
 * where no job service is there to wake it. Once the time has come, whoever may
 * resume the run may continue it: a wake that did not arrive strands nobody.
 */

import type { FlowNodeParsed } from '@objectstack/spec/automation';
import type { AutomationResult, Logger, ResumeSignal } from '@objectstack/spec/contracts';
import { RESUME_OPERATOR_ADMISSION } from '@objectstack/spec/contracts';
import type { SuspendedRun } from './engine-resume.js';

/**
 * The one-shot wake-up job's name for a timer `wait` pause and, by
 * construction, the `correlation` that pause suspends with. One declaration, so
 * the sites that must agree on it cannot drift: the arming path, the cold-boot
 * re-arm, the teardown when the run leaves the node (`builtin/wait-node.ts`,
 * #5512), and {@link isTimerPause}.
 */
export function waitTimerJobName(runId: string, nodeId: string): string {
    return `flow-wait:${runId}:${nodeId}`;
}

/** The correlation of a timer pause no job was armed for: no job service, or a failed `schedule`. */
export function unarmedWaitCorrelation(nodeId: string): string {
    return `timer:${nodeId}`;
}

/**
 * Marks the signal a wait's own timer wakes its run with. Module-private and
 * symbol-keyed, as `ENGINE_BUILT_SIGNAL` (`./engine-resume.ts`) is and for its
 * reason: no transport and no other package can mint one. Its own marker,
 * because that one says "the engine wrote these values", and is taken only by a
 * pause that waits for a called run.
 */
const TIMER_WAKE = Symbol('objectstack.automation.resume.timerWake');

/** The signal of the timer of the pause suspended with `correlation`: it takes that pause and no later one. */
export function timerWake(correlation: string | undefined): ResumeSignal {
    return Object.assign({ correlation: correlation ?? '' }, { [TIMER_WAKE]: true });
}

function isTimerPause(run: SuspendedRun, node: FlowNodeParsed): boolean {
    if (run.correlation === waitTimerJobName(run.runId, run.nodeId)) return true;
    // Beside the definition, because a signal wait's correlation is its author's own text.
    return run.correlation === unarmedWaitCorrelation(run.nodeId)
        && (node.waitEventConfig as { eventType?: unknown } | undefined)?.eventType === 'timer';
}

/**
 * The refusal of a resume that would end the timed wait `run` is parked at
 * before its time, or `null`. Asked of the pause a resume takes, before it is
 * consumed, so a run that waits inside a called run is judged at its own step.
 */
export async function refuseEarlyWaitEnd(
    logger: Pick<Logger, 'warn'>,
    run: SuspendedRun,
    node: FlowNodeParsed,
    signal: ResumeSignal,
): Promise<AutomationResult | null> {
    if ((signal as Record<symbol, unknown>)[TIMER_WAKE] === true || !isTimerPause(run, node)) return null;
    const waitUntil = run.variables[`${run.nodeId}.waitUntil`];
    const endsAt = typeof waitUntil === 'string' ? Date.parse(waitUntil) : Number.NaN;
    if (endsAt <= Date.now()) return null;
    if (await signal[RESUME_OPERATOR_ADMISSION]?.()) return null;

    const until = Number.isNaN(endsAt) ? 'until its time has passed' : `until ${new Date(endsAt).toISOString()}`;
    logger.warn(`[automation] refused resume of run '${run.runId}': step '${run.nodeId}' is a timed wait and waits ${until}`);
    return {
        success: false,
        code: 'PERMISSION_DENIED',
        error:
            `Run '${run.runId}' waits at step '${run.nodeId}' ${until}, and a timed wait ends when its time comes. ` +
            `Before that only an operator may continue it (through the resume route: a caller with read access to ` +
            `'sys_automation_run'). Nothing was changed`,
    };
}
