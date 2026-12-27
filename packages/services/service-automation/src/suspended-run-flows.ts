// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43126] The flow bodies a page of waiting runs resumes on, for a reader
 * that asks about many runs at once: the runs in one store read, and each
 * stored flow version once, however many of the runs started on it.
 *
 * Each run is classified by the function its resume uses
 * (`resolveResumeTarget`, ./run-resume.ts), so the answer for one run is the
 * answer `AutomationEngine#suspendedRunFlow` gives for it alone.
 *
 * The module imports types only.
 */

import type { FlowParsed } from '@objectstack/spec/automation';
import type { SuspendedRun } from './engine-resume.js';
import type { SuspensionModule } from './engine-suspension.js';
import type { resolveResumeTarget } from './run-resume.js';

/** What `AutomationEngine#suspendedRunFlows` answers for one waiting run. */
export type SuspendedRunFlowRead =
    | {
          /** The key of the flow the run is filed under, as `suspensionOf` answers it. */
          readonly flowName: string;
          /** The body the run resumes on; `undefined` when the run can never resume. */
          readonly flow: FlowParsed | undefined;
      }
    | {
          readonly flowName: string;
          /** Why the run's own flow version could not be read: unknown, never "not stored". */
          readonly error: unknown;
      };

/** What {@link readSuspendedRunFlows} reads through, handed in by {@link SuspensionModule}. */
export interface SuspendedRunFlowsHost {
    /** The runs parked under these ids, in one read; throws when the store cannot be read. */
    loadSuspendedRunsStrict(runIds: readonly string[]): Promise<ReadonlyMap<string, SuspendedRun>>;
    recoverStoredFlow: SuspensionModule['recoverStoredFlow'];
    resolveResumeTarget(
        runId: string,
        run: SuspendedRun,
        recoverStoredFlow: SuspensionModule['recoverStoredFlow'],
    ): ReturnType<typeof resolveResumeTarget>;
}

/** The body of `SuspensionModule#suspendedRunFlows`; the method's docblock there is its contract. */
export async function readSuspendedRunFlows(
    host: SuspendedRunFlowsHost,
    runIds: readonly string[],
): Promise<Map<string, SuspendedRunFlowRead>> {
    const reads = new Map<string, SuspendedRunFlowRead>();
    if (runIds.length === 0) return reads;
    const versions = new Map<string, Promise<FlowParsed | undefined>>();
    const recoverOnce: SuspensionModule['recoverStoredFlow'] = (name, checksum) => {
        const version = JSON.stringify([name, checksum]);
        let read = versions.get(version);
        if (!read) versions.set(version, (read = host.recoverStoredFlow(name, checksum)));
        return read;
    };
    for (const [runId, run] of await host.loadSuspendedRunsStrict(runIds)) {
        try {
            const target = await host.resolveResumeTarget(runId, run, recoverOnce);
            reads.set(runId, { flowName: run.flowName, flow: 'flow' in target ? target.flow : undefined });
        } catch (error) {
            // One version that cannot be read says nothing about the other runs'.
            reads.set(runId, { flowName: run.flowName, error });
        }
    }
    return reads;
}
