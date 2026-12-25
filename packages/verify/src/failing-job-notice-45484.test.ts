// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45484] A job that fails at every run tells the administrators once.
 *
 * Real throughout: the job service, the engine and its database, the messaging
 * service with its unique `dedup_key`, the settings service, plugin-security's
 * delivery to the administrators. Only the clock is moved.
 *
 * The second server is a second `JobServicePlugin` started on the services of
 * the booted kernel: its own adapter and its own memory, over the same database.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { JobServicePlugin } from '@objectstack/service-job';
import { SCHEDULED_WORK_ENV } from '@objectstack/types';
import { bootStack, type VerifyStack } from './harness.js';
// The boot's dynamic loads, paid at collection rather than inside a clocked case.
import '@objectstack/service-automation';
import '@objectstack/service-datasource';

const BOOT_TIMEOUT = 120_000;
const MINUTE = 60_000;
const DAILY = { type: 'interval' as const, intervalMs: 24 * 60 * MINUTE };

interface Jobs {
  schedule(name: string, schedule: typeof DAILY, handler: () => Promise<unknown>, options?: Record<string, unknown>): Promise<void>;
  trigger(name: string): Promise<void>;
  destroy(): Promise<void>;
}

const app = {
  manifest: { id: 'com.example.failing-jobs', name: 'Failing Jobs', namespace: 'fjn', version: '1.0.0', type: 'app' },
  objects: [
    {
      name: 'fjn_note', label: 'Note', pluralLabel: 'Notes', sharingModel: 'public_read_write',
      fields: { name: { name: 'name', type: 'text', label: 'Name' } },
    },
  ],
};

const priorSwitch = process.env[SCHEDULED_WORK_ENV];
let stack: VerifyStack;
let token: string;
let jobs: Jobs;
let otherServer: Jobs;
let clock = Date.parse('2026-12-25T10:00:00Z');
const later = (minutes: number): void => { clock += minutes * MINUTE; vi.setSystemTime(clock); };

async function secondServer(): Promise<Jobs> {
  let ready: (() => Promise<void>) | undefined;
  let service: Jobs | undefined;
  const silent = { info() {}, warn() {}, error() {}, debug() {} };
  await new JobServicePlugin({ enableCron: false }).init({
    logger: silent,
    getService: (name: string) => {
      if (name === 'manifest') throw new Error('registered by the first server');
      return stack.kernel.getService(name);
    },
    registerService() {},
    replaceService: (_name: string, adapter: Jobs) => { service = adapter; },
    hook: (event: string, fn: () => Promise<void>) => { if (event === 'kernel:ready') ready = fn; },
  } as never);
  await ready!();
  return service!;
}

beforeAll(async () => {
  process.env[SCHEDULED_WORK_ENV] = 'true';
  stack = await bootStack(app);
  token = await stack.signIn();
  jobs = stack.kernel.getService('job') as Jobs;
  vi.useFakeTimers({ toFake: ['Date'], now: clock });
  otherServer = await secondServer();
}, BOOT_TIMEOUT);

afterAll(async () => {
  vi.useRealTimers();
  await otherServer?.destroy();
  await stack?.stop();
  if (priorSwitch === undefined) delete process.env[SCHEDULED_WORK_ENV];
  else process.env[SCHEDULED_WORK_ENV] = priorSwitch;
});

// Each case starts more than an hour after the notices of the one before.
beforeEach(() => { later(120); });

const boom = async (): Promise<never> => { throw new Error('boom'); };
const fail = (server: Jobs, name: string): Promise<void> => server.trigger(name).catch(() => undefined);
const notices = async (): Promise<Record<string, any>[]> =>
  (await stack.rows('sys_notification', { topic: 'job.failing' }))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
/** The names of the jobs each notice sent since `before` lists. */
const namedSince = async (before: number): Promise<string[][]> =>
  (await notices()).slice(before).map((n) => {
    const payload = typeof n.payload === 'string' ? JSON.parse(n.payload) : n.payload;
    return [...String(payload.body).split('\n\n')[0].matchAll(/^(\S+): failed/gm)].map((m) => m[1]).sort();
  });

describe('a job that fails at every run', () => {
  it('gives one notice after the third run and none from the fourth to the tenth; after a success and three failures, a new one', async () => {
    const before = (await notices()).length;
    let broken = true;
    await jobs.schedule('always', DAILY, async () => { if (broken) throw new Error('boom'); });
    const after: number[] = [];
    for (let run = 1; run <= 10; run++) {
      await fail(jobs, 'always');
      after.push((await notices()).length - before);
      later(30);
    }
    expect(after).toEqual([0, 0, 1, 1, 1, 1, 1, 1, 1, 1]);

    broken = false;
    await jobs.trigger('always');
    expect((await notices()).length - before).toBe(1);
    broken = true;
    for (let run = 1; run <= 3; run++) await fail(jobs, 'always');
    expect(await namedSince(before)).toEqual([['always'], ['always']]);
  });

  it('reaches the administrator in their inbox, with the link to the runs of that job', async () => {
    await jobs.schedule('inbox_case', DAILY, boom);
    for (let run = 1; run <= 3; run++) await fail(jobs, 'inbox_case');
    const answer = await stack.apiAs(token, 'GET', '/notifications');
    const { data } = (await answer.json()) as { data: { notifications: Record<string, any>[] } };
    const mine = data.notifications.find((n) => String(n.title).includes('inbox_case'));
    expect(mine).toMatchObject({
      title: 'The job inbox_case keeps failing',
      actionUrl: '/apps/setup/sys_job_run/view/recent?filter[job_name]=inbox_case',
    });
    expect(String(mine!.body)).toMatch(/^inbox_case: failed 3 times in a row since \d{4}-\d\d-\d\d \d\d:\d\d \(UTC\)/);
  });

  it('a run stopped by its time limit counts as failed', async () => {
    const before = (await notices()).length;
    await jobs.schedule('stuck', DAILY, () => new Promise(() => {}), { timeoutMs: 5 });
    for (let run = 1; run <= 3; run++) await fail(jobs, 'stuck');
    expect(await namedSince(before)).toEqual([['stuck']]);
  });
});

describe('at most one notice an hour, and no job is lost', () => {
  it('two servers, two jobs and one moment: one notice, and the other job is named after the hour', async () => {
    const before = (await notices()).length;
    await jobs.schedule('left', DAILY, boom);
    await otherServer.schedule('right', DAILY, boom);
    for (let run = 1; run <= 2; run++) await Promise.all([fail(jobs, 'left'), fail(otherServer, 'right')]);
    await Promise.all([fail(jobs, 'left'), fail(otherServer, 'right')]);
    expect((await notices()).length - before).toBe(1);

    for (let hour = 1; hour <= 3; hour++) {
      later(61);
      await Promise.all([fail(jobs, 'left'), fail(otherServer, 'right')]);
    }
    const named = (await namedSince(before)).flat();
    expect(named.sort()).toEqual(['left', 'right']);
  });

  it('two servers that run the same job send one', async () => {
    const before = (await notices()).length;
    for (const server of [jobs, otherServer]) await server.schedule('shared', DAILY, boom);
    for (const server of [jobs, otherServer, jobs]) await fail(server, 'shared');
    await Promise.all([fail(jobs, 'shared'), fail(otherServer, 'shared')]);
    expect(await namedSince(before)).toEqual([['shared']]);
  });

  it('thirty jobs that fail at once: one notice now, and one with all the others after the hour', async () => {
    const before = (await notices()).length;
    const names = Array.from({ length: 30 }, (_, i) => `many_${10 + i}`);
    const [first, ...others] = names;
    for (const name of names) await jobs.schedule(name, DAILY, boom);
    for (let run = 1; run <= 3; run++) await fail(jobs, first);
    for (let run = 1; run <= 5; run++) await Promise.all(names.map((name) => fail(jobs, name)));
    expect(await namedSince(before)).toEqual([[first]]);
    later(61);
    for (let run = 1; run <= 2; run++) await Promise.all(names.map((name) => fail(jobs, name)));
    expect(await namedSince(before)).toEqual([[first], others]);
    // 213 job runs on a real server took 5.9 s on a busy CI runner (#45738).
  }, 60_000);
});

describe('Setup', () => {
  const settings = '/api/settings/failing_jobs';
  const save = (values: Record<string, unknown>) => stack.raw(settings, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(values),
  });

  it('the page switches the notice off; switched on, a job that still fails is told', async () => {
    const before = (await notices()).length;
    expect((await save({ notify: false })).status).toBe(200);
    await jobs.schedule('muted', DAILY, boom);
    for (let run = 1; run <= 4; run++) await fail(jobs, 'muted');
    expect(await namedSince(before)).toEqual([]);
    expect((await save({ notify: true })).status).toBe(200);
    await fail(jobs, 'muted');
    expect(await namedSince(before)).toEqual([['muted']]);
  });

  it('the page changes the number of failures', async () => {
    const before = (await notices()).length;
    expect((await save({ after_failures: 5 })).status).toBe(200);
    await jobs.schedule('patient', DAILY, boom);
    const after: number[] = [];
    for (let run = 1; run <= 5; run++) {
      await fail(jobs, 'patient');
      after.push((await notices()).length - before);
    }
    expect(after).toEqual([0, 0, 0, 0, 1]);
    expect((await save({ after_failures: 3 })).status).toBe(200);
  });
});
