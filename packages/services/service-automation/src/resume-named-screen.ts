// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An answer that names the screen it is for (`ResumeSignal.screenNodeId`) is
 * taken only while the run shows that screen.
 *
 * A screen's pause carries no `correlation`, so nothing else tells the answer
 * to one form from the answer to the next: a copy that arrives after the run
 * moved on would fill a field of the same name, or, when it carries no values,
 * confirm a form with no fields.
 */

import type { AutomationResult, ResumeSignal } from '@objectstack/spec/contracts';
import type { SuspendedRun } from './engine-resume.js';

/** The words of each refusal given here, for the id of the run they are told about. */
const wordsOf = new WeakMap<AutomationResult, (runId: string) => string>();

/**
 * The refusal of an answer that names another screen than the one `run` shows,
 * or `null`: for one that names it, and for one that names none. `runId` is the
 * run the caller resumed: `run` itself, or a run that waits for it.
 *
 * Ask it of the pause the answer would be taken by. For a run that waits for a
 * run it called, that is the called run's pause, and the run's own only once the
 * called run has ended and left nothing. A pause that shows no screen is named
 * by nothing.
 */
export function refuseOtherScreen(runId: string, run: SuspendedRun, signal: ResumeSignal | undefined): AutomationResult | null {
    const named = signal?.screenNodeId;
    if (named === undefined || named === run.screen?.nodeId) return null;
    const at = run.screen ? `at screen '${run.screen.nodeId}'` : `at step '${run.nodeId}', which shows no screen`;
    return refusal(runId, (told) =>
        `Run '${told}' is not at screen '${String(named)}', which the answer is for: it is now ${at} — nothing was changed. ` +
        `An answer sent twice is taken once. Read the run again before resuming it`);
}

/**
 * `refused` as the caller of `runId` reads it, where the run it called gave the
 * refusal: with the id of the run the caller resumed. Any other answer is
 * copied as it is.
 */
export function namedForCaller(runId: string, refused: AutomationResult): AutomationResult {
    const words = wordsOf.get(refused);
    return words ? refusal(runId, words) : { ...refused };
}

function refusal(runId: string, words: (runId: string) => string): AutomationResult {
    const refused: AutomationResult = { success: false, code: 'RESUME_IN_PROGRESS', error: words(runId) };
    wordsOf.set(refused, words);
    return refused;
}
