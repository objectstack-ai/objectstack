// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { MutationProjectionOutcome } from './protocol-mutation-events.js';
import type { RuntimeAuthoringIssue } from './runtime-authoring-gate.js';
import { jobNotScheduledUserMessage, jobScheduleUserTextLocale } from './protocol-job-schedule-advisory.user-text.js';
import { resolveI18nLabel, type I18nLabel } from '@objectstack/spec/ui';

/** The rule id of the advisory a write answers for a job that was stored and may not run. */
export const JOB_NOT_SCHEDULED = 'job-not-scheduled';
/** The rule id of the advisory a batch publish answers for what the schedule of a published job left to say. */
export const JOB_SCHEDULE_NOTICE = 'job-schedule-notice';

/**
 * [#48223] The warning for a job that was stored and whose schedule failed:
 * `job-not-scheduled`, `undefined` for everything else. The doors that write
 * one job, a save to active and a publish, put it on `advisories`, which the
 * console shows; they answer the whole outcome as `projectionApplied` beside
 * it, a `notice` included, and that one stays there alone: it has no sentence
 * for a reader yet.
 *
 * `body` is the job as it was written, read for its label; `locales` is the
 * ladder of the write request (`userTextLocales`).
 */
export function jobNotScheduledAdvisory(
    type: string,
    name: string,
    projection: MutationProjectionOutcome | undefined,
    body: unknown,
    locales: readonly (string | null | undefined)[],
): RuntimeAuthoringIssue | undefined {
    if (type !== 'job' || projection === undefined || projection.success) return undefined;
    const label = resolveI18nLabel((body as { label?: I18nLabel } | undefined)?.label, jobScheduleUserTextLocale(locales));
    return {
        where: `job "${name}"`,
        path: '',
        rule: JOB_NOT_SCHEDULED,
        severity: 'warning',
        message: projection.error ?? `job '${name}' was published and is NOT scheduled.`,
        hint: 'Correct the job and publish it again. Until then it is stored and does not run.',
        userMessage: jobNotScheduledUserMessage({ job: label?.trim() ? label : name }, locales),
    };
}

/**
 * [ADR-0153 D11] What a package-wide draft publish tells about one published
 * job's schedule: the batch answers one element per draft, with no
 * `projectionApplied`, so its `advisories` carry the failure and the notice
 * both. `undefined` for a job that is scheduled with nothing to say, and for
 * every other type, whose answers do not change.
 */
export function jobScheduleAdvisory(
    type: string,
    name: string,
    projection: MutationProjectionOutcome | undefined,
    body: unknown,
    locales: readonly (string | null | undefined)[],
): RuntimeAuthoringIssue | undefined {
    if (type === 'job' && projection?.success && projection.notice !== undefined) {
        return {
            where: `job "${name}"`,
            path: '',
            rule: JOB_SCHEDULE_NOTICE,
            severity: 'info',
            message: projection.notice,
            hint: 'The job is published. Change it only if this is not what you meant.',
        };
    }
    return jobNotScheduledAdvisory(type, name, projection, body, locales);
}
