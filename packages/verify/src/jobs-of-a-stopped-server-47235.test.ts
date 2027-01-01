// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47235] Servers that share a database share the rows of the platform's jobs
 * (`sys_job`). One of them stops in the ordinary way: every job stays active
 * there, and the server that still runs them can run each again.
 *
 * Two real kernels over one SQLite file, each with the engine, the job service
 * and every plugin that schedules a platform job. The jobs are not listed by
 * the product code under test but by the rows, so a further plugin that
 * switches its job off at a stop shows here once it is composed.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { DefaultDatasourcePlugin } from '@objectstack/runtime';
import { JobServicePlugin, type DbJobAdapter } from '@objectstack/service-job';
import { KnowledgeServicePlugin } from '@objectstack/service-knowledge';
import { MailboxServicePlugin } from '@objectstack/service-mailbox';

const SYSTEM = { context: { isSystem: true } } as const;
/** What the four plugins schedule, by the name on the row. */
const JOBS = [
  'approvals-sla-escalation',
  'knowledge:reconcile',
  'mailbox:imap-sync',
  'sharing_passed_dates_recompute',
  'sharing_unit_row_upkeep',
];

const directory = mkdtempSync(join(tmpdir(), 'os-two-servers-'));
const running = new Set<ObjectKernel>();

async function server({ jobs = true } = {}): Promise<ObjectKernel> {
  const kernel = new ObjectKernel({ logger: { level: 'silent' } });
  running.add(kernel);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite', config: { filename: join(directory, 'shared.db') } }));
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new JobServicePlugin());
  if (jobs) {
    await kernel.use(new ApprovalsServicePlugin());
    await kernel.use(new SharingServicePlugin());
    await kernel.use(new KnowledgeServicePlugin());
    await kernel.use(new MailboxServicePlugin({ imap: { accountFor: () => null } }));
  }
  await kernel.bootstrap();
  // Two of them are scheduled beside the boot, not within it.
  if (jobs) await vi.waitFor(async () => expect((await jobsOf(kernel).listJobs()).sort()).toEqual(JOBS), { timeout: 20_000 });
  return kernel;
}
const jobsOf = (kernel: ObjectKernel) => kernel.getService<DbJobAdapter>('job');
const engineOf = (kernel: ObjectKernel) => kernel.getService<any>('objectql');
const rows = async (kernel: ObjectKernel): Promise<Record<string, any>[]> =>
  (await engineOf(kernel).find('sys_job', { ...SYSTEM })).sort((a: any, b: any) => a.name.localeCompare(b.name));

let stays: ObjectKernel;
let stops: ObjectKernel;

beforeAll(async () => {
  stays = await server();
  stops = await server();
}, 120_000);
afterAll(async () => {
  for (const kernel of running) await kernel.shutdown().catch(() => undefined);
  rmSync(directory, { recursive: true, force: true });
});

describe('one of two servers on a database stops', () => {
  it('writes nothing to the row of a job, and the other server runs each again', async () => {
    const before = await rows(stays);
    expect(before.map((row) => [row.name, Boolean(row.active)])).toEqual(JOBS.map((name) => [name, true]));

    const service = jobsOf(stops);
    await stops.shutdown();
    running.delete(stops);
    expect(await service.listJobs()).toEqual([]);
    expect(await rows(stays)).toEqual(before);

    for (const { id, name } of before) {
      await engineOf(stays).update('sys_job', { id, last_status: 'failed' }, { ...SYSTEM });
      expect(await jobsOf(stays).runAgain({ job: name }), name).toMatchObject({ started: true, job: name });
    }
    await vi.waitFor(async () => expect((await rows(stays)).map((row) => row.run_count)).toEqual(JOBS.map(() => 1)), { timeout: 20_000 });
  }, 60_000);

  it('the last one that stops leaves them active too, so the next start can read how long nothing ran', async () => {
    const lastWritten = (await rows(stays)).map((row) => new Date(row.updated_at).toISOString());
    await stays.shutdown();
    running.delete(stays);

    const next = jobsOf(await server({ jobs: false }));
    const left = await Promise.all(JOBS.map((name) => next.readArming(name)));
    expect(left.map((job) => [job?.active, job?.lastAliveAt])).toEqual(lastWritten.map((at) => [true, at]));
  }, 60_000);
});
