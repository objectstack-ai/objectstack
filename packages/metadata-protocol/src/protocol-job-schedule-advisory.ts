// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { MutationProjectionOutcome } from './protocol-mutation-events.js';
import type { RuntimeAuthoringIssue } from './runtime-authoring-gate.js';

/** The rule id of the advisory a batch publish answers for a job that was published and may not run. */
export const JOB_NOT_SCHEDULED = 'job-not-scheduled';
/** The rule id of the advisory a batch publish answers for what the schedule of a published job left to say. */
export const JOB_SCHEDULE_NOTICE = 'job-schedule-notice';

/**
 * [ADR-0153 D11] What a package-wide draft publish tells about one published
 * job's schedule. The single-item doors answer it as `projectionApplied`; the
 * batch answers one element per draft, whose `advisories` already carry the
 * other things a publish did not finish (`object-storage-sync-refused`), and
 * the console shows them. `undefined` for a job that is scheduled with nothing
 * to say, and for every other type, whose answers do not change.
 */
export function jobScheduleAdvisory(
    type: string,
    name: string,
    projection: MutationProjectionOutcome | undefined,
): RuntimeAuthoringIssue | undefined {
    if (type !== 'job' || projection === undefined) return undefined;
    const at = { where: `job "${name}"`, path: '' };
    if (!projection.success) {
        return {
            ...at,
            rule: JOB_NOT_SCHEDULED,
            severity: 'warning',
            message: projection.error ?? `job '${name}' was published and is NOT scheduled.`,
            hint: 'Correct the job and publish it again. Until then it is stored and does not run.',
        };
    }
    if (projection.notice === undefined) return undefined;
    return {
        ...at,
        rule: JOB_SCHEDULE_NOTICE,
        severity: 'info',
        message: projection.notice,
        hint: 'The job is published. Change it only if this is not what you meant.',
    };
}
