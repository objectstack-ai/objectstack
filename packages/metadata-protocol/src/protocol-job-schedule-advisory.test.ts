// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { RuntimeAuthoringIssueSchema } from '@objectstack/spec/api';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { JOB_NOT_SCHEDULED, JOB_SCHEDULE_NOTICE, jobScheduleAdvisory } from './protocol-job-schedule-advisory.js';
import { JOB_NOT_SCHEDULED_USER_TEXT } from './protocol-job-schedule-advisory.user-text.js';

const BODY = { name: 'nightly', label: 'Nightly orders' };

/** [ADR-0153 D11] What a write says about one job's schedule. */
describe('jobScheduleAdvisory', () => {
    it('a job that may not run is a warning carrying the reason', () => {
        const advisory = jobScheduleAdvisory('job', 'nightly', { success: false, error: "job 'nightly' is stored and NOT scheduled: no cron here" }, BODY, ['en']);
        expect(advisory).toMatchObject({ rule: JOB_NOT_SCHEDULED, severity: 'warning', message: expect.stringContaining('no cron here') });
        expect(RuntimeAuthoringIssueSchema.parse(advisory)).toEqual(advisory);
    });

    it('a notice is an info finding', () => {
        const advisory = jobScheduleAdvisory('job', 'nightly', { success: true, notice: 'scheduled work is switched off' }, BODY, ['en']);
        expect(advisory).toMatchObject({ rule: JOB_SCHEDULE_NOTICE, severity: 'info', message: 'scheduled work is switched off' });
        expect(RuntimeAuthoringIssueSchema.parse(advisory)).toEqual(advisory);
    });

    it('a scheduled job, a host with no projector and every other type add nothing', () => {
        expect(jobScheduleAdvisory('job', 'nightly', { success: true }, BODY, [])).toBeUndefined();
        expect(jobScheduleAdvisory('job', 'nightly', undefined, BODY, [])).toBeUndefined();
        expect(jobScheduleAdvisory('permission', 'sales', { success: false, error: 'x' }, BODY, [])).toBeUndefined();
    });

    it('tells the reader in their own language, by the job\'s label, and by its name where it has none', () => {
        const said = (body: unknown, locales: string[]) => jobScheduleAdvisory('job', 'nightly', { success: false, error: 'x' }, body, locales)?.userMessage;
        expect(said(BODY, ['en'])).toBe('"Nightly orders" is saved, but it does not run. Check its schedule and its organization, then save it again.');
        expect(said(BODY, ['zh-CN', 'en'])).toContain('“Nightly orders”已保存，但不会运行');
        expect(said({ name: 'nightly', label: ' ' }, [])).toContain('"nightly" is saved');
        for (const locale of PLATFORM_LOCALE_TAGS) expect(JOB_NOT_SCHEDULED_USER_TEXT[locale]!({ job: 'JOB' }), locale).toContain('JOB');
    });
});
