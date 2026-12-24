// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether a run goes on from its pause, asked of the node types that judge it
 * ({@link NodeExecutor.judgeResume}).
 *
 * `resumeInternal` is the one place every door passes, so it asks here, once,
 * right before the pause is claimed: a refusal consumes nothing.
 *
 * Whom to ask is read from memory. A run carries on its context the steps of
 * the judging types that were passed for its record ({@link PassedStep}): its
 * own, read off its step log, those of the runs above it, which a child run's
 * context is copied from, and those of a run it called, which that run's ending
 * hands up. A step a `map` item passed on a record of its own stays with the
 * item. A run that holds none asks nobody and reads nothing.
 *
 * A run that a called run's ending resumes is in the same passage: what was
 * asked as the called run resumed is not asked again.
 */

import { FLOW_STRUCTURAL_NODE_TYPES } from '@objectstack/spec/automation';
import type { AutomationContext, AutomationResult, Logger, ResumeSignal } from '@objectstack/spec/contracts';
import type { NodeExecutor, PassedStep } from './engine-node-contract.js';
import type { SuspendedRun } from './engine-resume.js';
import { PASSED_STEPS_CONTEXT_KEY, recordOf, sameRecord } from './root-run.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';

/** The passed steps a called run's ending hands to the run that called it, on the signal the engine built. */
const HANDED_UP = Symbol('objectstack.automation.resume.passedSteps');

/** The answers of a resume whose run was ended as it was asked. */
const endedByJudge = new WeakSet<AutomationResult>();

const passedOn = (context: unknown): readonly PassedStep[] => {
    const held = (context as Record<string, unknown> | undefined)?.[PASSED_STEPS_CONTEXT_KEY];
    return Array.isArray(held) ? held as PassedStep[] : [];
};
const keyOf = (s: PassedStep): string => JSON.stringify([s.type, s.runId, s.object, s.recordId]);

/** `context` with `passed` on it; `context` itself where it holds them already. */
function withPassed<C extends AutomationContext | undefined>(context: C, passed: readonly PassedStep[]): C {
    return passedOn(context).length === passed.length ? context : { ...context, [PASSED_STEPS_CONTEXT_KEY]: passed } as C;
}

/**
 * Whether every step that `run` and the runs above it are known to have passed
 * is of one of the `registered` node types. Where one is not, a plugin still
 * to start may contribute the type, and judge the run.
 */
export function passedOnlyRegisteredTypes(run: SuspendedRun, registered: readonly string[]): boolean {
    const known = new Set([...FLOW_STRUCTURAL_NODE_TYPES, ...registered]);
    return [...run.steps.map((s) => s.nodeType), ...passedOn(run.context).map((s) => s.type)].every((type) => !type || known.has(type));
}

/** Hand the steps passed under `endingContext`, the context a called run ended on, up on `signal`. */
export function handUpPassedSteps(signal: ResumeSignal, endingContext: AutomationContext | undefined): void {
    const passed = passedOn(endingContext);
    if (passed.length > 0) Object.assign(signal, { [HANDED_UP]: passed });
}

/** Whether `answer` is that of a resume whose run a judge ended. */
export const wasEndedByJudge = (answer: AutomationResult): boolean => endedByJudge.has(answer);

/** `answer`, of a called run that a judge ended, as the answer of the run that called it. */
export function endedWithCalledRun(answer: AutomationResult, durationMs: number): AutomationResult {
    const own = { ...answer, durationMs };
    endedByJudge.add(own);
    return own;
}

/**
 * Ask the judging types about `run`, parked at a node of `nodeType`, whose
 * next segment would run on `context`. Answers the refusal the resume returns,
 * or the run and the context it goes on with. While plugins may still register
 * node types, a run that passed a step of an unknown one is refused: that type
 * may judge it.
 */
export async function askResumeJudges(
    this: { readonly nodeExecutors: ReadonlyMap<string, NodeExecutor>; readonly nodeTypeVocabularySealed: boolean; readonly logger: Logger },
    run: SuspendedRun,
    nodeType: string,
    context: AutomationContext,
    signal: ResumeSignal,
): Promise<{ refused: AutomationResult } | { run: SuspendedRun; context: AutomationContext }> {
    if (!this.nodeTypeVocabularySealed && !passedOnlyRegisteredTypes(run, [...this.nodeExecutors.keys()])) {
        return {
            refused: {
                success: false,
                code: 'STORE_UNAVAILABLE',
                error:
                    `Whether run '${run.runId}' goes on cannot be told yet: it passed a step of a node type that no plugin has ` +
                    `registered, and the engine still takes node types. It stays parked. Retry once every plugin has started ` +
                    `(a host that builds its own engine then calls sealNodeTypeVocabulary()).`,
            },
        };
    }
    const own = recordOf(context);
    const handedUp = ((signal as Record<symbol, unknown>)[HANDED_UP] as readonly PassedStep[] | undefined) ?? [];
    const steps = [...run.steps.map((s) => s.nodeType), nodeType]
        .filter((type) => this.nodeExecutors.get(type)?.judgeResume !== undefined)
        .map((type) => ({ type, runId: run.runId, ...own }));
    const mine = new Map([...passedOn(context), ...steps].map((s) => [keyOf(s), s]));
    if (mine.size === 0 && handedUp.length === 0) return { run, context };

    const asked = new Set(handedUp.map(keyOf));
    const toAsk = [...mine.values()].filter((s) => !asked.has(keyOf(s)));
    for (const type of new Set(toAsk.map((s) => s.type))) {
        let verdict: { ended: string } | undefined;
        try {
            verdict = await this.nodeExecutors.get(type)?.judgeResume?.({
                runId: run.runId, nodeId: run.nodeId, nodeType, context, passed: toAsk.filter((s) => s.type === type),
            });
        } catch (err) {
            this.logger.error(
                `[automation] whether run '${run.runId}' goes on from node '${run.nodeId}' could not be told: the '${type}' ` +
                    `node type could not read it. The pause was NOT consumed, so the run stays parked and this resume can be ` +
                    `retried verbatim; the caller was told the same via the STORE_UNAVAILABLE result. The failure is in this ` +
                    `record's meta.`,
                undefined,
                describeThrownForLog(err),
            );
            return {
                refused: {
                    success: false,
                    code: 'STORE_UNAVAILABLE',
                    error:
                        `Whether run '${run.runId}' goes on could not be read, so it stays parked. Retry once the store ` +
                        `is available: ${(err as Error)?.message ?? String(err)}`,
                },
            };
        }
        if (verdict) {
            const refused: AutomationResult = { success: false, code: 'RUN_NOT_FOUND', error: `Run '${run.runId}' was ended: ${verdict.ended}` };
            endedByJudge.add(refused);
            return { refused };
        }
    }
    const passed = [...new Map([...mine, ...handedUp.filter((s) => sameRecord(s, own)).map((s) => [keyOf(s), s] as const)]).values()];
    // On the run as well: a pause put back after this segment failed keeps them.
    return { run: { ...run, context: withPassed(run.context, passed) }, context: withPassed(context, passed) };
}
