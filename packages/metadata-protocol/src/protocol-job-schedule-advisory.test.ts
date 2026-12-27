// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { RuntimeAuthoringIssueSchema } from '@objectstack/spec/api';
import { JOB_NOT_SCHEDULED, JOB_SCHEDULE_NOTICE, jobScheduleAdvisory } from './protocol-job-schedule-advisory.js';

/** [ADR-0153 D11] What a batch publish says about one published job's schedule. */
describe('jobScheduleAdvisory', () => {
    it('a job that may not run is a warning carrying the reason', () => {
        const advisory = jobScheduleAdvisory('job', 'nightly', { success: false, error: "job 'nightly' is stored and NOT scheduled: no cron here" });
        expect(advisory).toMatchObject({ rule: JOB_NOT_SCHEDULED, severity: 'warning', message: expect.stringContaining('no cron here') });
        expect(RuntimeAuthoringIssueSchema.parse(advisory)).toEqual(advisory);
    });

    it('a notice is an info finding', () => {
        const advisory = jobScheduleAdvisory('job', 'nightly', { success: true, notice: 'scheduled work is switched off' });
        expect(advisory).toMatchObject({ rule: JOB_SCHEDULE_NOTICE, severity: 'info', message: 'scheduled work is switched off' });
        expect(RuntimeAuthoringIssueSchema.parse(advisory)).toEqual(advisory);
    });

    it('a scheduled job, a host with no projector and every other type add nothing', () => {
        expect(jobScheduleAdvisory('job', 'nightly', { success: true })).toBeUndefined();
        expect(jobScheduleAdvisory('job', 'nightly', undefined)).toBeUndefined();
        expect(jobScheduleAdvisory('permission', 'sales', { success: false, error: 'x' })).toBeUndefined();
    });
});
