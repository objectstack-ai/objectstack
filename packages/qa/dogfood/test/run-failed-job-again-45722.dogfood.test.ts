// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// "Run Again" on a failed background job (#45722), on a real booted stack: the
// Setup button's two ways in (`/actions/sys_job_run/run_again` and
// `/actions/sys_job/run_again`) and the door behind them, `POST /jobs/run-again`,
// over ObjectQL on SQLite, the job service, the real triggers and the audit log.
//
//   1. a date-based flow sends only the record that failed, and a second press
//      sends nothing;
//   2. a scheduled flow that failed runs again, shows as such, and is refused
//      once its window is delivered;
//   3. a job that is no flow: pressed twice at once, or beside its own run, it
//      runs once;
//   4. an administrator may, a member and an anonymous caller may not.
//
// authz-row: jobs-run-again-session

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineStack } from '@objectstack/spec';
import type { IJobService } from '@objectstack/spec/contracts';
import { SCHEDULED_WORK_ENV } from '@objectstack/types';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const CONTRACT = 'runagain_contract';
const REMINDER = 'runagain_reminder';
const SYS = { isSystem: true } as const;
const cel = (source: string) => ({ dialect: 'cel', source });
// Every run here is started by the test: once a year is not while it runs.
const YEARLY = { type: 'cron', expression: '0 0 1 6 *', timezone: 'UTC' };

const flow = (name: string, start: Record<string, unknown>, fields: Record<string, unknown>) => ({
  name, label: name, type: 'schedule', status: 'active', runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: { ...start, schedule: YEARLY } },
    { id: 'remind', type: 'create_record', label: 'Remind', config: { objectName: REMINDER, fields } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'remind' }, { id: 'e2', source: 'remind', target: 'end' }],
});

const fixture = defineStack({
  manifest: { id: 'com.dogfood.runagain', namespace: 'runagain', version: '0.0.0', type: 'app', name: 'Run again fixture' },
  requires: ['automation', 'triggers', 'job', 'audit'],
  objects: [
    {
      name: CONTRACT, label: 'Contract', sharingModel: 'public_read_write',
      fields: {
        name: { type: 'text', label: 'Name', required: true },
        owner_name: { type: 'text', label: 'Owner' },
        ends_on: { type: 'date', label: 'Ends' },
      },
    },
    {
      // A unique name is what a delivery that happens twice would break on; the digest below is refused by it.
      name: REMINDER, label: 'Reminder', sharingModel: 'public_read_write',
      fields: { name: { type: 'text', label: 'Name', required: true, unique: true }, owner_name: { type: 'text', label: 'Owner', required: true } },
    },
  ],
  flows: [
    flow('runagain_by_date', { timeRelative: { object: CONTRACT, dateField: 'ends_on', withinDays: 0 } },
      { name: cel('record.name'), owner_name: cel('record.owner_name') }),
    flow('runagain_digest', {}, { name: 'Digest', owner_name: 'Everybody' }),
  ],
} as never);

let stack: VerifyStack;
let ql: any;
let jobs: IJobService;
let admin = '';
let member = '';
const switched = process.env[SCHEDULED_WORK_ENV];

beforeAll(async () => {
  process.env[SCHEDULED_WORK_ENV] = 'true';
  stack = await bootStack(fixture as never);
  ql = await stack.kernel.getServiceAsync('objectql');
  jobs = stack.kernel.getService('job') as IJobService;
  admin = await stack.signIn();
  member = await stack.signUp('runagain-member@verify.test');
}, 240_000);
afterAll(async () => {
  await stack?.stop();
  if (switched === undefined) delete process.env[SCHEDULED_WORK_ENV]; else process.env[SCHEDULED_WORK_ENV] = switched;
});
// Every run of a case is in one window, whatever the time of the test run.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${new Date().toISOString().slice(0, 10)}T12:00:00Z`) }); });
afterEach(() => { vi.useRealTimers(); });

const call = async (path: string, body: unknown, as = admin): Promise<{ status: number; body: any }> => {
  const res = await stack.apiAs(as, 'POST', path, body);
  return { status: res.status, body: await res.json().catch(() => null) };
};
const door = (body: unknown, as = admin) => call('/jobs/run-again', body, as);
const find = (object: string, where: Record<string, unknown> = {}): Promise<any[]> => ql.find(object, { where, limit: 1000, context: SYS });
const reminders = async () => (await find(REMINDER)).map((r) => String(r.name)).sort();
const jobRow = async (name: string) => (await find('sys_job', { name }))[0];
const newestRun = async (job: string) => (await ql.find('sys_job_run', {
  where: { job_name: job }, orderBy: [{ field: 'started_at', order: 'desc' }], limit: 1, context: SYS,
}))[0];
async function ended(runId: string): Promise<any> {
  for (let i = 0; i < 400; i++) {
    const [run] = await find('sys_job_run', { id: runId });
    if (run && run.status !== 'running') {
      // The job's own row is written after its run's.
      const job = await jobRow(run.job_name);
      if (job.last_status === run.status) return run;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`run ${runId} did not end`);
}
/** A minute later, so that the next run is newer than the last. */
const later = () => vi.setSystemTime(Date.now() + 60_000);

describe('a failed background job is run again from Setup', () => {
  it('a date-based flow: only the record that failed is sent, and once', async () => {
    const JOB = 'flow-time-relative:runagain_by_date';
    const due = async (name: string, owner: string | null) => String((await ql.insert(
      CONTRACT, { name, owner_name: owner, ends_on: new Date().toISOString().slice(0, 10) }, { context: SYS })).id);
    await due('Aster', 'Ann');
    const broken = await due('Birch', null);
    await jobs.trigger(JOB);
    expect(await reminders()).toEqual(['Aster']);
    const failed = await newestRun(JOB);
    expect(failed.status).toBe('failed');

    await ql.update(CONTRACT, { id: broken, owner_name: 'Bea' }, { context: SYS });
    later();
    // As the console presses it: on the run's page, through the action door.
    const pressed = await call('/actions/sys_job_run/run_again', { recordId: failed.id });
    expect(pressed.status, JSON.stringify(pressed.body)).toBeLessThan(300);
    const runId = (pressed.body.data?.data ?? pressed.body.data).runId;
    expect(await ended(runId)).toMatchObject({ job_name: JOB, trigger: 'replay', status: 'success' });
    expect(await reminders()).toEqual(['Aster', 'Birch']);

    // The old failed run still has its button: the refusal names the newest one.
    const older = await door({ run: failed.id });
    expect(older.status).toBe(409);
    expect(older.body.error.details).toMatchObject({ reason: 'newer_run', newestRun: { id: runId } });
    expect(older.body.error.userMessage).toContain('has a newer run, started ');
    expect((await door({ job: JOB })).body.error.details.reason).toBe('last_run_succeeded');
    expect(await reminders()).toEqual(['Aster', 'Birch']);

    // Who pressed: the button's row, and the door's with the run it started.
    const rows = (await find('sys_audit_log', { action: 'action_invocation' })).filter((r) => JSON.stringify(r).includes(runId));
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBeTruthy();
    expect(JSON.parse(rows[0].metadata)).toMatchObject({ action_name: 'run_again', job_name: JOB, job_run_id: runId });
  }, 60_000);

  it('a scheduled flow: runs again and shows as such, and a delivered window is refused in words', async () => {
    const JOB = 'flow-schedule:runagain_digest';
    const [taken] = [await ql.insert(REMINDER, { name: 'Digest', owner_name: 'Somebody' }, { context: SYS })];
    await jobs.trigger(JOB);
    expect((await jobRow(JOB)).last_status).toBe('failed');
    await ql.delete(REMINDER, { where: { id: taken.id }, context: SYS });

    later();
    const { id } = await jobRow(JOB);
    const pressed = await call('/actions/sys_job/run_again', { recordId: id, params: { job: JOB } });
    expect(pressed.status, JSON.stringify(pressed.body)).toBeLessThan(300);
    const { runId } = pressed.body.data?.data ?? pressed.body.data;
    expect(await ended(runId)).toMatchObject({ trigger: 'replay', status: 'success' });
    expect((await find(REMINDER, { name: 'Digest' }))).toHaveLength(1);

    // The window is delivered. A later failure on the job's record does not open it again.
    await ql.update('sys_job', { id, last_status: 'failed' }, { context: SYS });
    const refused = await door({ job: JOB });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatchObject({ code: 'RESOURCE_CONFLICT', details: { reason: 'already_delivered' } });
    expect(refused.body.error.userMessage).toContain('has already done its work for this period');
    expect((await find('sys_job_run', { job_name: JOB }))).toHaveLength(2);
  }, 60_000);

  it('a job that is no flow: two presses at once, and a press beside its run, start one run', async () => {
    const JOB = 'runagain_plain';
    let began = 0;
    const ends: Array<(ok: boolean) => void> = [];
    await jobs.schedule(JOB, { type: 'interval', intervalMs: 9e6 }, () => {
      began += 1;
      return new Promise<void>((resolve, reject) => { ends.push((ok) => (ok ? resolve() : reject(new Error('down')))); });
    });
    const first = jobs.trigger(JOB);
    await vi.waitFor(() => expect(ends).toHaveLength(1));
    ends.shift()!(false);
    await first;

    later();
    const answers = await Promise.all([door({ job: JOB }), door({ job: JOB })]);
    expect(answers.map((a) => a.status).sort()).toEqual([202, 409]);
    expect(answers.find((a) => a.status === 409)!.body.error.details.reason).toBe('running');
    // Answered while the run goes on.
    const { runId } = answers.find((a) => a.status === 202)!.body.data;
    expect((await find('sys_job_run', { id: runId }))[0].status).toBe('running');
    expect((await door({ job: JOB })).body.error.details.reason).toBe('running');
    expect(began).toBe(2);
    ends.shift()!(true);
    expect((await ended(runId)).status).toBe('success');

    await jobs.cancel(JOB);
    expect((await door({ job: JOB })).body.error.details.reason).toBe('inactive');
  }, 60_000);

  it('a member and an anonymous caller are refused at both doors, whatever they name', async () => {
    for (const body of [{ job: 'flow-schedule:runagain_digest' }, { job: 'nobody' }, {}]) {
      expect(await door(body, member)).toMatchObject({ status: 403, body: { error: { code: 'PERMISSION_DENIED' } } });
    }
    expect((await call('/actions/sys_job/run_again', { recordId: 'x' }, member)).status).toBe(403);
    const anonymous = await stack.api('/jobs/run-again', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"job":"nobody"}' });
    expect(anonymous.status).toBe(401);
    expect((await door({ job: 'nobody' })).status).toBe(404);
  });
});
