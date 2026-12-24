// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The mark of a called run that is going on.
 *
 * A run parked at a `subflow` node waits for the run it called, and goes on
 * only when that run has ended. The called run's own row says it is parked;
 * while a resume is advancing it, that row is taken (the claim of
 * `ResumeAdmissionModule#claimAdvance` deletes it), and until the run parks
 * again or ends the store holds no other row for it. This module keeps the
 * missing fact in the same store: before the claim, the resume writes a mark
 * row for the called run, and removes it once the run is parked again, or has
 * ended and the run that called it went on with its result or waits for it no
 * more. A result that did not reach a run still waiting for it leaves the mark.
 *
 * So, for a run the store ever held, one read tells three cases apart:
 *
 * - its pause is there: it is parked;
 * - its mark is there: it is going on, or the process that took it is gone;
 * - neither: it has ended, whether or not its history row is still kept.
 *   Retention deletes terminal rows only, never a mark.
 *
 * The ObjectQL store keeps a mark as a `sys_automation_run` row of its own id,
 * `status: 'running'` and `correlation: 'advancing:<runId>'`. An own id,
 * because a reader that loads a run by its raw id must never be handed a run
 * that is going on as one that is parked; one id per attempt, because a resume
 * that lost the claim removes its own mark and never the winner's.
 *
 * A resume marks only a run called by a `subflow` node ({@link isCalledRun}):
 * an item of a `map` node answers by its own rule, and no run waits for any
 * other. The one other writer is ./parent-run-mark.ts, which marks a run on its
 * way to its pause once a run it started parks before it, called or not. That
 * mark says the same, and is removed when the run has parked or ended.
 *
 * A store has marks when it registers them here ({@link bindCalledRunMarks}),
 * so the {@link SuspendedRunStore} contract is unchanged; `index.ts` re-exports
 * nothing from this module.
 */

import type { SuspendedRun, SuspendedRunStore } from './engine-resume.js';

/** What a store holds under one run id, read in one statement. */
export interface CalledRunRows {
    /** The run's pause is stored. */
    readonly parked: boolean;
    /** A resume took the run and has not finished with it. */
    readonly advancing: boolean;
}

/** The marks one store keeps. */
export interface CalledRunMarks {
    /** Write a mark for `run` and answer its id. Throws when the store cannot write it. */
    take(run: SuspendedRun): Promise<string>;
    /** Remove the mark `take` answered. */
    drop(markId: string): Promise<void>;
    /** Remove every mark of `runId`, whoever wrote it. */
    clear(runId: string): Promise<void>;
    /** The pause and the marks under `runId`, from ONE read, so no change between two reads is missed. */
    read(runId: string): Promise<CalledRunRows>;
}

const byStore = new WeakMap<object, CalledRunMarks>();

/** Register the marks `store` keeps. */
export function bindCalledRunMarks(store: SuspendedRunStore, marks: CalledRunMarks): void {
    byStore.set(store, marks);
}

/** The marks `store` keeps, or `undefined` for a store that keeps none. */
export function calledRunMarksOf(store: SuspendedRunStore | undefined): CalledRunMarks | undefined {
    return store && byStore.get(store);
}

/**
 * Whether a `subflow` node of another run called `run` and waits for it.
 *
 * A child's context starts as a copy of its caller's, so a run called from
 * inside a `map` item carries the item's `$parentMapNode` beside the
 * `$parentNodeId` its own `subflow` node wrote: `$parentMapNode` alone is what
 * names an item. An item stored with both is marked too, which nothing reads.
 */
export function isCalledRun(run: Pick<SuspendedRun, 'context'>): boolean {
    const context = run.context as Record<string, unknown> | undefined;
    if (typeof context?.$parentRunId !== 'string' || context.$parentRunId === '') return false;
    return !!context.$parentNodeId || !context.$parentMapNode;
}
