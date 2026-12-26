// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a caller sent with a resume and the run did not take, told on the
 * answer (`AutomationResult.unusedAnswer`).
 *
 * A run that waits for a run or an item that has ended goes on with the result
 * it holds, or without one. The caller's values are set aside then, and the
 * resume still succeeds. The frame that sets them aside can be several calls
 * below the one the caller addressed, so the caller's signal carries a note that
 * every signal built from it shares, and the public door reads the note once.
 */

import type { AutomationResult, ResumeSignal } from '@objectstack/spec/contracts';

const NOTE = Symbol('objectstack.automation.resume.setAside');

interface Note {
    setAside: boolean;
}

type NotedSignal = ResumeSignal & { [NOTE]?: Note };

/** `signal` with a note of its own. */
export function noted(signal: ResumeSignal): ResumeSignal {
    return { ...signal, [NOTE]: { setAside: false } } as NotedSignal;
}

/** Records that the run took nothing of what the caller of `signal` sent. A signal no caller sent has no note. */
export function setAside(signal: ResumeSignal): void {
    const note = (signal as NotedSignal)[NOTE];
    if (note) note.setAside = true;
}

/** `result` as the caller of `signal` reads it: with the names of what they sent, where the run took none of it. */
export function withUnusedAnswer(result: AutomationResult, signal: ResumeSignal): AutomationResult {
    if (!result.success || !(signal as NotedSignal)[NOTE]?.setAside) return result;
    const variables = Object.keys(signal.variables ?? {});
    const output = Object.keys(signal.output ?? {});
    if (variables.length === 0 && output.length === 0 && !signal.branchLabel) return result;
    return {
        ...result,
        unusedAnswer: {
            ...(variables.length ? { variables } : {}),
            ...(output.length ? { output } : {}),
            ...(signal.branchLabel ? { branchLabel: signal.branchLabel } : {}),
        },
    };
}
