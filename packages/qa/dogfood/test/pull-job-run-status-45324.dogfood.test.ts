// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D7] A pull job's run history says how its pull ended, on a REAL
 * booted stack: the job service runs the job, the pull reads a local HTTP
 * source, and the two records it leaves are compared, `sys_job_run` (the job's)
 * and `sys_sync_run` (the pull's). They must agree: a pull that may have left
 * records at the source, or whose rows were refused, is `degraded` in both, with
 * one reason, and the job run names the sync run.
 *
 * The rule itself is pinned beside each half: `connector-page-read.test.ts` and
 * `refused-rows.integration.test.ts` (service-automation), and
 * `app-artifact-handlers.job-pull-run.test.ts` (runtime), where the run is a
 * scheduled fire.
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConnectorRestPlugin } from '@objectstack/connector-rest';
import { defineStack } from '@objectstack/spec';
import type { IJobService } from '@objectstack/spec/contracts';
import { SCHEDULED_WORK_ENV } from '@objectstack/types';
import { bootStack, type VerifyStack } from '@objectstack/verify';

type Row = Record<string, unknown>;

const priorSwitch = process.env[SCHEDULED_WORK_ENV];
let upstream: Server;
let stack: VerifyStack;

const mapping = (name: string, path: string, source: Row) => ({
  name, label: 'Orders', targetObject: 'pullruns_order', mode: 'upsert', upsertKey: ['external_id'],
  fieldMapping: [{ source: 'id', target: 'external_id' }, { source: 'name', target: 'name' }],
  connectorSource: { connector: 'pullruns_api', action: 'request', input: { method: 'GET', path }, recordsPath: 'body.orders', ...source },
});
const cursor = (nextPath: string) => ({ paging: { style: 'cursor', param: 'after', nextPath } });
/** Each job's name, which is its mapping's too. */
const CASES = {
  pullruns_whole: mapping('pullruns_whole', '/orders', cursor('body.next')),
  pullruns_unmarked: mapping('pullruns_unmarked', '/orders', cursor('body.nxt')),
  pullruns_unmarked_ignore: mapping('pullruns_unmarked_ignore', '/orders', { ...cursor('body.nxt'), deletePolicy: 'ignore' }),
  pullruns_refused: mapping('pullruns_refused', '/unnamed', cursor('body.next')),
};

beforeAll(async () => {
  process.env[SCHEDULED_WORK_ENV] = 'true';
  upstream = createServer((req, res) => {
    const url = new URL(String(req.url), 'http://x');
    const second = url.searchParams.has('after');
    const orders = url.pathname === '/unnamed' ? [{ id: 'u1', name: 'Named' }, { id: 'u2', name: null }]
      : second ? [{ id: 'o3', name: 'Order 3' }] : [{ id: 'o1', name: 'Order 1' }, { id: 'o2', name: 'Order 2' }];
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ orders, next: second || url.pathname === '/unnamed' ? null : 'p2' }));
  });
  await new Promise<void>((done) => upstream.listen(0, '127.0.0.1', done));
  stack = await bootStack(defineStack({
    manifest: { id: 'com.dogfood.pullruns', namespace: 'pullruns', version: '0.0.0', type: 'app', name: 'Pull run history' },
    objects: [{
      name: 'pullruns_order', label: 'Order', sharingModel: 'public_read_write', managedBy: 'synced',
      fields: { external_id: { type: 'text', label: 'External id' }, name: { type: 'text', label: 'Name', required: true } },
    }],
    connectors: [{
      name: 'pullruns_api', label: 'Orders API', type: 'api', provider: 'rest',
      providerConfig: { baseUrl: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}` },
    }],
    mappings: Object.values(CASES),
    jobs: Object.keys(CASES).map((name) => ({
      name, label: 'Sync orders', schedule: { type: 'cron', expression: '0 0 1 1 *' }, pull: { mapping: name },
    })),
  } as never) as never, { automation: true, extraPlugins: [new ConnectorRestPlugin()] } as never);
}, 240_000);
afterAll(async () => {
  await stack?.stop();
  upstream?.close();
  if (priorSwitch === undefined) delete process.env[SCHEDULED_WORK_ENV]; else process.env[SCHEDULED_WORK_ENV] = priorSwitch;
}, 60_000);

/** Run one job through the job service, and read the two records it leaves. */
async function run(name: keyof typeof CASES): Promise<{ job: Row; sync: Row }> {
  await (stack.kernel.getService('job') as IJobService).trigger(name);
  const ql = await stack.kernel.getServiceAsync('objectql') as { find(object: string, query: unknown): Promise<Row[]> };
  const context = { isSystem: true };
  const sync = await ql.find('sys_sync_run', { where: { mapping: name }, context });
  expect(sync).toHaveLength(1);
  const job = await ql.find('sys_job_run', { where: { id: sync[0]!.job_run_id }, context });
  expect(job).toHaveLength(1);
  return { job: job[0]!, sync: sync[0]! };
}

describe('a pull job\'s run says how its pull ended', () => {
  it('a pull that read everything: success, and completed', async () => {
    const { job, sync } = await run('pullruns_whole');
    expect(sync).toMatchObject({ status: 'completed', read_count: 3, degraded_reason: null });
    expect(job.status).toBe('success');
  }, 60_000);

  it.each([
    ['a missing next-page marker', 'pullruns_unmarked', 'paging.nextPath "body.nxt"'],
    ['a missing next-page marker, with deletes ignored', 'pullruns_unmarked_ignore', 'paging.nextPath "body.nxt"'],
    ['refused rows', 'pullruns_refused', '1 of 2 pulled record(s) were refused'],
  ] as const)('%s: degraded in both, with one reason, and the job run names the sync run', async (_what, name, says) => {
    const { job, sync } = await run(name);
    expect(sync).toMatchObject({ status: 'degraded', read_count: 2, degraded_reason: expect.stringContaining(says) });
    expect(job).toMatchObject({ status: 'degraded', error: `mapping '${name}' (sys_sync_run ${String(sync.id)}): ${String(sync.degraded_reason)}` });
  }, 60_000);
});
