// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The mark of a run that a nested run waits to report to.
 *
 * A `map` item, or a called flow, stores its pause before the run that waits
 * for it stores its own. In between, the item can be answered and end, and its
 * result, or its failure, has to wait for a pause that is not stored yet. The
 * process that has the waiting run under way knows that from its own memory
 * (`SubflowBubbleModule#parentUnderWay`); another process does not. So, before
 * a nested run stores its pause, the process that has its parent under way
 * writes a mark for that parent, and removes it once the parent has parked or
 * ended. The row is the one ./called-run-mark.ts describes, and one read of it
 * tells a parent on its way to its pause from one that has parked or ended.
 *
 * Because the mark is written before the nested run's pause, every process that
 * can answer the nested run can read the mark. A run without a nested run that
 * pauses writes none.
 *
 * {@link ParentRunMarks} holds the runs under way of one kind: the first runs
 * of an engine ({@link EngineCollaborators.firstRunMarks}), or its resumes
 * (`ResumeAdmissionModule`). Two holders, because a resume that is refused ends
 * in the same place as one that ran, and must not end the mark of a first run.
 *
 * A process that stops in between leaves its mark. The parent is lost then, and
 * a result for it waits until its deadline and is said to be undelivered.
 *
 * `index.ts` re-exports nothing from this module.
 */

import type { Logger } from '@objectstack/spec/contracts';
import type { CalledRunMarks } from './called-run-mark.js';
import type { SuspendedRun } from './engine-resume.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';

/** What a mark says of the run it marks. */
export type RunUnderWay = Pick<SuspendedRun, 'runId' | 'flowName' | 'flowVersion' | 'startedAt' | 'startTime' | 'context'>;

/** The run a nested run waits to report to, and the node of it that started the nested run. */
export interface ParentLink {
    readonly runId: string;
    readonly nodeId: string;
    readonly nodeType: 'map' | 'subflow';
}

/** The link in a nested run's context; `undefined` for a run no other run waits for. */
export function parentLinkOf(run: Pick<SuspendedRun, 'context'>): ParentLink | undefined {
    const context = run.context as Record<string, unknown> | undefined;
    const runId = context?.$parentRunId;
    if (typeof runId !== 'string' || runId === '') return undefined;
    // A `map` node takes a `$parentNodeId` its item would inherit off the
    // item's context, so where both are present the `subflow` node's is the
    // run's own (`isCalledRun`).
    return context?.$parentNodeId
        ? { runId, nodeId: String(context.$parentNodeId), nodeType: 'subflow' }
        : { runId, nodeId: String(context?.$parentMapNode ?? ''), nodeType: 'map' };
}

interface Written {
    readonly marks: CalledRunMarks;
    readonly markId: string;
}

interface Held {
    readonly run: RunUnderWay;
    /** Set once a nested run asked for the mark; one mark serves every nested run of this stretch. */
    mark?: Promise<Written | undefined>;
}

/** The runs one process has under way, each with its mark once a nested run needed one. */
export class ParentRunMarks {
    private readonly held = new Map<string, Held>();

    constructor(private readonly logger: Logger) {}

    has(runId: string): boolean {
        return this.held.has(runId);
    }

    /** `run` is under way here, until {@link end}. Writes nothing. */
    begin(run: RunUnderWay): void {
        this.held.set(run.runId, { run });
    }

    /**
     * A nested run started by `link` is about to store its pause: its parent's
     * mark is stored when this resolves. Never throws. A mark that cannot be
     * written leaves the nested run's result to this process alone, as in a
     * store that keeps no marks, and is said.
     */
    async mark(link: ParentLink, marks: CalledRunMarks): Promise<void> {
        const held = this.held.get(link.runId);
        if (held) await (held.mark ??= this.write(held.run, link, marks));
    }

    /**
     * `runId` has parked or ended: remove its mark. The run is let go of before
     * anything is awaited, so its next stretch here starts with none. Never throws.
     */
    async end(runId: string): Promise<void> {
        const held = this.held.get(runId);
        this.held.delete(runId);
        const written = await held?.mark;
        if (!written) return;
        try {
            await written.marks.drop(written.markId);
        } catch (err) {
            // #4632 verdict: FUNCTIONAL, `warn`: beside a stored pause the mark
            // says nothing, so it holds back no result while the run is parked.
            this.logger.warn(
                `[automation] the mark '${written.markId}' of run '${runId}' (sys_automation_run) could not be removed ` +
                    `after the run parked or ended, so a run waiting for it may be answered that it is still going on ` +
                    `after it ended. Delete that row once the store answers. The store's failure is in this record's meta.`,
                describeThrownForLog(err),
            );
        }
    }

    private async write(run: RunUnderWay, link: ParentLink, marks: CalledRunMarks): Promise<Written | undefined> {
        try {
            const markId = await marks.take({ ...run, nodeId: link.nodeId, nodeType: link.nodeType, variables: {}, steps: [] });
            return { marks, markId };
        } catch (err) {
            // #4632 verdict: FUNCTIONAL, `warn`: the pauses are stored by their
            // own writes, and nothing is lost unless another process answers
            // the nested run before its parent has parked.
            this.logger.warn(
                `[automation] run '${run.runId}' could not be marked as under way (sys_automation_run) before a run it ` +
                    `started parked. If another process answers that run before '${run.runId}' has parked, its result does ` +
                    `not reach '${run.runId}'. The store's failure is in this record's meta.`,
                describeThrownForLog(err),
            );
            return undefined;
        }
    }
}
