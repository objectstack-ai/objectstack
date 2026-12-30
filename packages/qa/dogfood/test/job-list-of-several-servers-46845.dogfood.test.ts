// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Servers that share a database share the list of background jobs (`sys_job`).
// One with scheduled work switched off leaves the jobs that another one runs
// active there, and they can be run again. The first server is a real booted
// stack; the others are the job service, the automation engine and the schedule
// trigger over the same ObjectQL.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AutomationEngine } from '@objectstack/service-automation';
import { DbJobAdapter } from '@objectstack/service-job';
import { defineStack } from '@objectstack/spec';
import type { IJobService } from '@objectstack/spec/contracts';
import { ScheduleTrigger } from '@objectstack/trigger-schedule';
import { SCHEDULED_WORK_ENV, type ScheduledWorkPolicy } from '@objectstack/types';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const FLOW = 'joblist_digest';
const JOB = `flow-schedule:${FLOW}`;
const SYS = { isSystem: true } as const;

/** Its one step is refused (no `owner_name`), so every run fails. */
const digest = {
  name: FLOW, label: 'Digest', type: 'schedule', status: 'active', runAs: 'system',
  nodes: [
    // Every run here is started by the test: once a year is not while it runs.
    { id: 'start', type: 'start', label: 'Start', config: { schedule: { type: 'cron', expression: '0 0 1 6 *', timezone: 'UTC' } } },
    { id: 'write', type: 'create_record', label: 'Write', config: { objectName: 'joblist_note', fields: { name: 'Digest' } } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'write' }, { id: 'e2', source: 'write', target: 'end' }],
};
const fixture = defineStack({
  manifest: { id: 'com.dogfood.joblist', namespace: 'joblist', version: '0.0.0', type: 'app', name: 'Job list fixture' },
  requires: ['automation', 'triggers', 'job'],
  objects: [{
    name: 'joblist_note', label: 'Note', sharingModel: 'public_read_write',
    fields: { name: { type: 'text', label: 'Name', required: true }, owner_name: { type: 'text', label: 'Owner', required: true } },
  }],
  flows: [digest],
} as never);

let stack: VerifyStack;
let ql: any;
let admin = '';
const started: DbJobAdapter[] = [];
const switched = process.env[SCHEDULED_WORK_ENV];

beforeAll(async () => {
  process.env[SCHEDULED_WORK_ENV] = 'true';
  stack = await bootStack(fixture as never);
  ql = await stack.kernel.getServiceAsync('objectql');
  admin = await stack.signIn();
}, 240_000);
afterAll(async () => {
  for (const adapter of started) await adapter.destroy();
  await stack?.stop();
  if (switched === undefined) delete process.env[SCHEDULED_WORK_ENV]; else process.env[SCHEDULED_WORK_ENV] = switched;
});

const job = async () => (await ql.find('sys_job', { where: { name: JOB }, limit: 1, context: SYS }))[0];
const until = async (what: string, met: (row: any) => boolean) => {
  for (let i = 0; i < 200; i++) {
    if (met(await job())) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`${what}: ${JSON.stringify(await job())}`);
};

/** Another server starts on the same database. */
async function anotherServer(enabled: boolean): Promise<DbJobAdapter> {
  const policy: ScheduledWorkPolicy = { enabled, posture: 'single', requiresActingOrganization: false, runOwnership: 'unscoped' };
  const logger: any = { info() {}, debug() {}, warn() {}, error() {} };
  logger.child = () => logger;
  const adapter = new DbJobAdapter({ engine: ql });
  started.push(adapter);
  const engine = new AutomationEngine(logger, undefined, { scheduledWorkPolicy: policy });
  engine.registerTrigger(new ScheduleTrigger(() => adapter, logger, () => engine, undefined, { scheduledWorkPolicy: policy }));
  engine.registerFlow(FLOW, digest as never);
  return adapter;
}

describe('the list of background jobs, shared by several servers', () => {
  it('a server with scheduled work off starts second: the job stays active and can be run again', async () => {
    await (stack.kernel.getService('job') as IJobService).trigger(JOB);
    expect(await job()).toMatchObject({ last_status: 'failed' });

    const off = await anotherServer(false);
    await until('the server with the switch off wrote its mark', (row) => row.held_off_since != null);
    expect(Boolean((await job()).active)).toBe(true);
    expect(await off.listJobs()).toEqual([]);

    const pressed = await stack.apiAs(admin, 'POST', '/jobs/run-again', { job: JOB });
    expect(pressed.status, await pressed.clone().text()).toBe(202);
    await until('the run emptied the mark', (row) => row.held_off_since == null);
  }, 60_000);

  it('it starts first: a server that runs the job takes the mark away', async () => {
    await anotherServer(false);
    await until('marked', (row) => row.held_off_since != null);
    const on = await anotherServer(true);
    await until('taken up', (row) => row.held_off_since == null);
    expect(Boolean((await job()).active)).toBe(true);
    expect(await on.listJobs()).toEqual([JOB]);
  }, 60_000);
});
