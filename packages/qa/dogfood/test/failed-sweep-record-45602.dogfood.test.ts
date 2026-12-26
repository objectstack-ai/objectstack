// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A daily sweep of a date-based flow in which one record's run fails, on a real
// booted stack: ObjectQL on SQLite, the automation engine, the time-relative
// trigger and the job service that Setup's "Job Runs" page reads.
//
// The later sweeps of the day leave the failed record alone and say so, a
// replay of the job runs that record and no other, and the record stays named
// after the flow's run history has dropped the failed run.

import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { defineStack } from '@objectstack/spec';
import type { IJobService } from '@objectstack/spec/contracts';
import { SCHEDULED_WORK_ENV } from '@objectstack/types';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const CONTRACT = 'sweepfail_contract';
const REMINDER = 'sweepfail_reminder';
const SYS = { isSystem: true } as const;
const cel = (source: string) => ({ dialect: 'cel', source });

/** One reminder per contract that ends today. A contract with no owner makes a reminder that is refused. */
const reminderFlow = (name: string, team: string) => ({
  name, label: name, type: 'schedule', status: 'active', runAs: 'system',
  nodes: [
    {
      id: 'start', type: 'start', label: 'Daily sweep',
      config: {
        timeRelative: { object: CONTRACT, dateField: 'ends_on', withinDays: 0, filter: { team } },
        // Every sweep here is started by the test: this cadence never comes round while it runs.
        schedule: { type: 'cron', expression: '0 0 29 2 *' },
      },
    },
    {
      id: 'remind', type: 'create_record', label: 'Remind',
      config: { objectName: REMINDER, fields: { name: cel('record.name'), owner_name: cel('record.owner_name') } },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'remind' }, { id: 'e2', source: 'remind', target: 'end' }],
});

const fixture = defineStack({
  manifest: { id: 'com.dogfood.sweepfail', namespace: 'sweepfail', version: '0.0.0', type: 'app', name: 'Failed sweep record fixture' },
  requires: ['automation', 'triggers', 'job'],
  objects: [
    {
      name: CONTRACT, label: 'Contract', sharingModel: 'public_read_write',
      fields: {
        name: { type: 'text', label: 'Name', required: true },
        team: { type: 'text', label: 'Team' },
        owner_name: { type: 'text', label: 'Owner' },
        ends_on: { type: 'date', label: 'Ends' },
      },
    },
    {
      name: REMINDER, label: 'Reminder', sharingModel: 'public_read_write',
      fields: { name: { type: 'text', label: 'Name', required: true }, owner_name: { type: 'text', label: 'Owner', required: true } },
    },
  ],
  flows: [reminderFlow('sweepfail_small', 'small'), reminderFlow('sweepfail_large', 'large')],
} as never);

describe('a date-based flow whose run failed for one record of the day', () => {
  let stack: VerifyStack;
  let ql: any;
  let jobs: IJobService;
  let priorSwitch: string | undefined;

  beforeAll(async () => {
    priorSwitch = process.env[SCHEDULED_WORK_ENV];
    process.env[SCHEDULED_WORK_ENV] = 'true';
    stack = await bootStack(fixture as never);
    ql = await stack.kernel.getServiceAsync('objectql');
    jobs = stack.kernel.getService('job') as IJobService;
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
    if (priorSwitch === undefined) delete process.env[SCHEDULED_WORK_ENV];
    else process.env[SCHEDULED_WORK_ENV] = priorSwitch;
  });

  // Every sweep of a case is one organization day, whatever the time of the test run.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${new Date().toISOString().slice(0, 10)}T12:00:00Z`) }); });
  afterEach(() => { vi.useRealTimers(); });

  const dueToday = async (team: string, name: string, owner: string | null): Promise<string> => String((await ql.insert(
    CONTRACT, { name, team, owner_name: owner, ends_on: new Date().toISOString().slice(0, 10) }, { context: SYS },
  )).id);

  /** The names of the reminders one run of the job sent, and the job's own record of that run. */
  const during = async (flow: string, run: () => Promise<unknown>) => {
    const names = async () => (await ql.find(REMINDER, { where: {}, limit: 1000, context: SYS })).map((r: any) => String(r.name));
    const before = new Set(await names());
    const known = new Set((await ql.find('sys_job_run', { where: { job_name: flow }, limit: 100, context: SYS })).map((r: any) => r.id));
    await run();
    const rows = (await ql.find('sys_job_run', { where: { job_name: flow }, limit: 100, context: SYS })).filter((r: any) => !known.has(r.id));
    expect(rows).toHaveLength(1);
    const job = await ql.findOne('sys_job', { where: { name: flow }, context: SYS });
    return {
      sent: (await names()).filter((name: string) => !before.has(name)).sort(),
      run: { trigger: rows[0].trigger, status: rows[0].status, error: rows[0].error ?? null },
      failuresInARow: job.failures_in_a_row,
    };
  };

  it('is left alone by the later sweeps, which say so, and run again by a replay, alone', async () => {
    const JOB = 'flow-time-relative:sweepfail_small';
    await dueToday('small', 'Aster', 'Ann');
    const broken = await dueToday('small', 'Birch', null);
    await dueToday('small', 'Cedar', 'Cem');

    const first = await during(JOB, () => jobs.trigger(JOB));
    expect(first).toMatchObject({ sent: ['Aster', 'Cedar'], run: { status: 'failed' }, failuresInARow: 1 });

    const later = await during(JOB, () => jobs.trigger(JOB));
    expect(later).toMatchObject({ sent: [], run: { status: 'degraded' }, failuresInARow: 1 });
    expect(later.run.error).toContain(`1 record failed earlier today and was not tried again: '${broken}'`);

    // Somebody names the owner, and a developer replays the job.
    await ql.update(CONTRACT, { id: broken, owner_name: 'Bea' }, { context: SYS });
    expect(await during(JOB, () => jobs.replay!(JOB)))
      .toEqual({ sent: ['Birch'], run: { trigger: 'replay', status: 'success', error: null }, failuresInARow: 0 });

    // Nothing is left to do: a second replay, and the next sweep, send nothing.
    expect(await during(JOB, () => jobs.replay!(JOB))).toMatchObject({ sent: [], run: { trigger: 'replay', status: 'degraded' } });
    expect(await during(JOB, () => jobs.trigger(JOB))).toMatchObject({ sent: [], run: { status: 'success' } });
  }, 60_000);

  it('is still named, and still run by a replay, after the run history has dropped its run', async () => {
    const JOB = 'flow-time-relative:sweepfail_large';
    const broken = await dueToday('large', 'Dogwood', null);
    expect(await during(JOB, () => jobs.trigger(JOB))).toMatchObject({ sent: [], run: { status: 'failed' } });
    vi.setSystemTime(Date.now() + 60_000);
    for (let i = 0; i < 130; i++) await dueToday('large', `Elm ${i}`, 'Eve');
    expect((await during(JOB, () => jobs.trigger(JOB))).sent).toHaveLength(130);

    const history = await ql.find('sys_automation_run', { where: { flow_name: 'sweepfail_large' }, limit: 500, context: SYS });
    expect(history.length).toBeLessThan(131);
    expect(history.filter((r: any) => r.status === 'failed')).toEqual([]);

    const later = await during(JOB, () => jobs.trigger(JOB));
    expect(later.run).toMatchObject({ status: 'degraded', error: expect.stringContaining(`'${broken}'`) });

    await ql.update(CONTRACT, { id: broken, owner_name: 'Dee' }, { context: SYS });
    expect((await during(JOB, () => jobs.replay!(JOB))).sent).toEqual(['Dogwood']);
  }, 120_000);
});
