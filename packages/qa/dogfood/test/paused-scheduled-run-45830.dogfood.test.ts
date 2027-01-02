// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A cron flow and a date-based flow whose run waits and then fails, on a real
// booted stack: ObjectQL on SQLite, the automation engine, both time triggers
// and the job service that Setup's "Job Runs" page reads.
//
// While the run waits, its claim in `sys_flow_dispatch` says so and nothing
// starts a second run. Once it has failed, the next job run names it, and a
// plain replay within the window runs it again.

import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { defineStack } from '@objectstack/spec';
import type { IAutomationService, IJobService } from '@objectstack/spec/contracts';
import { SCHEDULED_WORK_ENV } from '@objectstack/types';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const CONTRACT = 'pausedrun_contract';
const REMINDER = 'pausedrun_reminder';
const SYS = { isSystem: true } as const;
const cel = (source: string) => ({ dialect: 'cel', source });

/** Waits for a signal, then writes one reminder. A contract with no owner makes a reminder that is refused. */
const waitThenRemind = (from: string) => [
  { id: 'pause', type: 'wait', label: 'Wait', waitEventConfig: { eventType: 'signal', signalName: 'go' } },
  {
    id: 'remind', type: 'create_record', label: 'Remind',
    config: { objectName: REMINDER, fields: { name: cel(`${from}.name`), owner_name: cel(`${from}.owner_name`) } },
  },
  { id: 'end', type: 'end', label: 'End' },
];
const path = (...ids: string[]) => ids.slice(1).map((target, i) => ({ id: `e${i}`, source: ids[i], target }));
// No cadence comes round while the test runs; every job run is started by it.
const cron = { type: 'cron', expression: '30 1 1 * *', timezone: 'UTC' };

const fixture = defineStack({
  manifest: { id: 'com.dogfood.pausedrun', namespace: 'pausedrun', version: '0.0.0', type: 'app', name: 'Paused scheduled run fixture' },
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
  flows: [
    {
      name: 'pausedrun_cron', label: 'Cron', type: 'schedule', status: 'active', runAs: 'system',
      nodes: [
        { id: 'start', type: 'start', label: 'Start', config: { schedule: cron } },
        { id: 'read', type: 'get_record', label: 'Read', config: { objectName: CONTRACT, filter: { team: 'cron' }, outputVariable: 'contract' } },
        ...waitThenRemind('contract'),
      ],
      edges: path('start', 'read', 'pause', 'remind', 'end'),
    },
    {
      name: 'pausedrun_sweep', label: 'Sweep', type: 'schedule', status: 'active', runAs: 'system',
      nodes: [
        {
          id: 'start', type: 'start', label: 'Start',
          config: { timeRelative: { object: CONTRACT, dateField: 'ends_on', withinDays: 0, filter: { team: 'sweep' } }, schedule: cron },
        },
        ...waitThenRemind('record'),
      ],
      edges: path('start', 'pause', 'remind', 'end'),
    },
  ],
} as never);

describe.each([
  { kind: 'a cron flow', flow: 'pausedrun_cron', job: 'flow-schedule:pausedrun_cron', team: 'cron', nextWindowDays: 32 },
  { kind: 'a date-based flow', flow: 'pausedrun_sweep', job: 'flow-time-relative:pausedrun_sweep', team: 'sweep', nextWindowDays: 1 },
])('$kind whose run waits and then fails', ({ flow, job, team, nextWindowDays }) => {
  let stack: VerifyStack;
  let ql: any;
  let jobs: IJobService;
  let automation: IAutomationService;
  let priorSwitch: string | undefined;

  beforeAll(async () => {
    priorSwitch = process.env[SCHEDULED_WORK_ENV];
    process.env[SCHEDULED_WORK_ENV] = 'true';
    stack = await bootStack(fixture as never);
    ql = await stack.kernel.getServiceAsync('objectql');
    jobs = stack.kernel.getService('job') as IJobService;
    automation = stack.kernel.getService('automation') as IAutomationService;
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
    if (priorSwitch === undefined) delete process.env[SCHEDULED_WORK_ENV];
    else process.env[SCHEDULED_WORK_ENV] = priorSwitch;
  });

  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-07T12:00:00Z') }); });
  afterEach(() => { vi.useRealTimers(); });

  /** The job's own record of one run of it. */
  const during = async (run: () => Promise<unknown>) => {
    const rows = () => ql.find('sys_job_run', { where: { job_name: job }, limit: 100, context: SYS });
    const known = new Set((await rows()).map((r: any) => r.id));
    await run();
    const [row] = (await rows()).filter((r: any) => !known.has(r.id));
    return { trigger: row.trigger, status: row.status, error: row.error ?? null };
  };
  const waiting = async (): Promise<string[]> =>
    (await ql.find('sys_automation_run', { where: { flow_name: flow, status: 'paused' }, limit: 100, context: SYS })).map((r: any) => String(r.id));
  /** What each claim of the flow says, the two keys of one window counted once. */
  const claims = async (): Promise<string[]> => {
    const rows = await ql.find('sys_flow_dispatch', { where: {}, limit: 100, context: SYS });
    return [...new Set<string>(rows.filter((r: any) => String(r.id).includes(flow)).map((r: any) => String(r.outcome)))];
  };
  const reminders = async () => (await ql.find(REMINDER, { where: {}, limit: 100, context: SYS })).map((r: any) => String(r.name));
  const contract = async (owner: string | null, endsOn: string) =>
    String((await ql.insert(CONTRACT, { name: `${team} contract`, team, owner_name: owner, ends_on: endsOn }, { context: SYS })).id);

  it('says that it waits, starts no second run, names the failure, and runs it again on a replay', async () => {
    const broken = await contract(null, '2026-09-07');

    expect(await during(() => jobs.trigger(job))).toMatchObject({ status: 'success', error: null });
    const [first, ...none] = await waiting();
    expect(none).toEqual([]);
    expect(await claims()).toEqual(['waiting']);

    // A later sweep skips it without a word; a replay, forced or not, says that it waits.
    expect(await during(() => jobs.trigger(job))).toMatchObject({ status: 'success', error: null });
    for (const force of [false, true]) {
      const replay = await during(() => jobs.replay!(job, undefined, { force }));
      expect(replay).toMatchObject({ trigger: 'replay', status: 'degraded', error: expect.stringContaining('waiting') });
    }
    expect(await waiting()).toEqual([first]);
    expect(await claims()).toEqual(['waiting']);

    // Somebody lets it go on, and it fails.
    expect(await automation.resume!(first)).toMatchObject({ success: false });
    await vi.waitFor(async () => expect(await claims()).toEqual(['failed']));

    const named = await during(() => jobs.trigger(job));
    expect(named).toMatchObject({ status: 'degraded', error: expect.stringContaining('failed') });
    expect(await waiting()).toEqual([]);

    // The owner is named and the job is replayed: it runs again, waits again, and is delivered.
    await ql.update(CONTRACT, { id: broken, owner_name: 'Bea' }, { context: SYS });
    expect(await during(() => jobs.replay!(job))).toMatchObject({ trigger: 'replay', status: 'success', error: null });
    const [second] = await waiting();
    expect(second).not.toBe(first);
    expect(await claims()).toEqual(['waiting']);
    expect(await automation.resume!(second)).toMatchObject({ success: true });
    await vi.waitFor(async () => expect(await claims()).toEqual(['succeeded']));
    expect(await reminders()).toEqual([`${team} contract`]);
    expect(await during(() => jobs.trigger(job))).toMatchObject({ status: 'success', error: null });
  }, 60_000);

  it('names a failure that came after its window had passed, once', async () => {
    await ql.delete(CONTRACT, { where: { team }, multi: true, context: SYS });
    vi.setSystemTime(new Date('2026-11-07T12:00:00Z'));
    const broken = await contract(null, '2026-11-07');
    await during(() => jobs.trigger(job));
    const [run] = await waiting();
    vi.setSystemTime(Date.now() + nextWindowDays * 86_400_000);
    await ql.update(CONTRACT, { id: broken, team: 'done' }, { context: SYS });
    expect(await automation.resume!(run)).toMatchObject({ success: false });
    await vi.waitFor(async () => expect(await claims()).toContain('failed'));

    const named = await during(() => jobs.trigger(job));
    expect(named).toMatchObject({ status: 'degraded', error: expect.stringContaining(run) });
    expect((await during(() => jobs.trigger(job))).error ?? '').not.toContain(run);
  }, 60_000);
});
