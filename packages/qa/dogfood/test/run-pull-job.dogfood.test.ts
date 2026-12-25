// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0153 D7, #44188] A person starts one pull job over HTTP, on a REAL booted
// stack whose deployment runs no scheduled work: `POST /automation/_sync-run` →
// the job → the connector's HTTP call → the rows a client reads.
//
//   1. a packaged job and one saved through the metadata API both start, are
//      answered before the source has answered, and end on their run record;
//   2. the answer and `GET /automation/_status` say nothing runs on a schedule;
//   3. a second start while the first goes on is refused and names its run;
//   4. a job that is switched off, and a job nobody serves, are refused;
//   5. nobody without a session, and no member without `setup.write`, starts one;
//   6. a pull the source fails after the answer ends `failed` on its record;
//   7. a purge of a mapping's rows names the job saved through the metadata API
//      that pulls it, and no longer once that job is saved switched off.

import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ConnectorRestPlugin } from '@objectstack/connector-rest';
import { defineStack } from '@objectstack/spec';
import { SCHEDULED_WORK_ENV } from '@objectstack/types';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const HOST = 'com.dogfood.syncnow';
const BASE = 'com.dogfood.syncnowbase';

/** The upstream: it answers when the test says so. */
let upstream: Server;
let origin = '';
const waiting: ServerResponse[] = [];
const answer = (status: number, ids: string[] = []) => {
  const res = waiting.shift()!;
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ orders: ids.map((id) => ({ id })) }));
};

const mapping = (name: string) => ({
  name, label: 'Orders', targetObject: 'syncnow_order',
  fieldMapping: [{ source: 'id', target: 'external_id' }],
  mode: 'upsert', upsertKey: ['external_id'],
  connectorSource: { connector: 'syncnow_api', action: 'request', input: { method: 'GET', path: '/orders' }, recordsPath: 'body.orders' },
});
const job = (name: string, pulls: string, more: Record<string, unknown> = {}) => ({
  name, label: 'Orders', schedule: { type: 'cron', expression: '0 * * * *' }, pull: { mapping: pulls }, ...more,
});

let stack: VerifyStack | undefined;
let token = '';
const switched = process.env[SCHEDULED_WORK_ENV];

async function call(method: string, path: string, body?: unknown, as = token): Promise<{ status: number; body: any }> {
  const res = await stack!.apiAs(as, method, path, body);
  return { status: res.status, body: await res.json().catch(() => null) };
}
const start = (packageId: string, name: string, as = token) => call('POST', '/automation/_sync-run', { package: packageId, job: name }, as);
const find = async (object: string, where: Record<string, unknown> = {}): Promise<any[]> =>
  (await stack!.kernel.getServiceAsync('objectql') as any).find(object, { where, context: { isSystem: true } });
async function until<T>(what: string, read: () => Promise<T | undefined> | T | undefined): Promise<T> {
  for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
    const seen = await read();
    if (seen) return seen;
  }
  throw new Error(`timed out waiting for ${what}`);
}
const asked = () => until('the source to be asked', () => waiting.length > 0);
const ended = (runId: string) => until(`run ${runId} to end`, async () => (await find('sys_sync_run', { id: runId })).find((r) => r.status !== 'running'));

beforeAll(async () => {
  upstream = createServer((_req, res) => { waiting.push(res); });
  await new Promise<void>((done) => upstream.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  delete process.env[SCHEDULED_WORK_ENV];
  stack = await bootStack(defineStack({
    manifest: { id: HOST, namespace: 'syncnow', version: '0.0.0', type: 'app', name: 'Sync now fixture' },
    objects: [{
      name: 'syncnow_order', label: 'Order', sharingModel: 'public_read_write', managedBy: 'synced',
      fields: { external_id: { type: 'text', label: 'External id' } },
    }],
    connectors: [{ name: 'syncnow_api', label: 'Orders API', type: 'api', provider: 'rest', providerConfig: { baseUrl: origin } }],
    mappings: [mapping('syncnow_packaged_pull')],
    jobs: [job('syncnow_packaged', 'syncnow_packaged_pull'), job('syncnow_off', 'syncnow_packaged_pull', { enabled: false })],
  } as never) as never, { automation: true, extraPlugins: [new ConnectorRestPlugin()] } as never);
  token = await stack.signIn();
  const base = await call('POST', '/packages', { id: BASE, name: 'syncnow', namespace: 'syncnow', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' } });
  expect(base.status, JSON.stringify(base.body)).toBe(201);
  for (const [type, item] of [['mapping', mapping('syncnow_stored_pull')], ['job', job('syncnow_stored', 'syncnow_stored_pull')]] as const) {
    const saved = await call('PUT', `/meta/${type}/${item.name}?package=${BASE}`, item);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  }
});
afterAll(async () => {
  for (const res of waiting.splice(0)) res.destroy();
  await stack?.stop();
  upstream.close();
  if (switched === undefined) delete process.env[SCHEDULED_WORK_ENV]; else process.env[SCHEDULED_WORK_ENV] = switched;
});
beforeEach(() => { expect(waiting).toHaveLength(0); });

describe('POST /automation/_sync-run', () => {
  it.each([['a packaged job', HOST, 'syncnow_packaged'], ['a job made in the running system', BASE, 'syncnow_stored']])(
    'starts %s where nothing is scheduled, and answers before the source does',
    async (_what, packageId, name) => {
      const started = await start(packageId, name);
      expect(started.status, JSON.stringify(started.body)).toBe(202);
      const { runId, scheduled } = started.body.data;
      expect(scheduled).toBe(false);
      await asked();
      const [open] = await find('sys_sync_run', { id: runId });
      expect(open).toMatchObject({ status: 'running', trigger: 'manual' });
      expect(open.requested_by).toBeTruthy();

      const again = await start(packageId, name);
      expect([again.status, again.body.error.details]).toEqual([409, { reason: 'pull_running', runId }]);

      answer(200, [`${name}-1`, `${name}-2`]);
      expect(await ended(runId)).toMatchObject({ status: 'completed', created_count: 2 });
      expect(await find('syncnow_order', { external_id: `${name}-2` })).toHaveLength(1);
    },
  );

  it('a source that fails after the answer ends the run, not the server', async () => {
    const { runId } = (await start(HOST, 'syncnow_packaged')).body.data;
    await asked();
    // Not a 5xx: the connector asks again after one.
    answer(403);
    expect(await ended(runId)).toMatchObject({ status: 'failed' });
    expect((await call('GET', '/automation/_status')).body.data.scheduledWork).toMatchObject({ enabled: false, reason: expect.any(String) });
  });

  it('a purge names the saved job that fills the rows again, until that job is switched off', async () => {
    const purge = async () => {
      const answered = await call('POST', '/automation/_sync-purge', { object: 'syncnow_order', mapping: 'syncnow_stored_pull', package: BASE });
      expect(answered.status, JSON.stringify(answered.body)).toBe(202);
      await ended(answered.body.data.runId);
      return answered.body.data.jobs;
    };
    const save = async (more: Record<string, unknown>) => {
      const saved = await call('PUT', `/meta/job/syncnow_stored?package=${BASE}`, job('syncnow_stored', 'syncnow_stored_pull', more));
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    };
    expect(await purge()).toEqual([{ name: 'syncnow_stored', packageId: BASE }]);
    await save({ enabled: false });
    expect(await purge()).toEqual([]);
    await save({});
  });

  it('refuses a job that is switched off, one nobody serves, and everybody without the permission', async () => {
    const off = await start(HOST, 'syncnow_off');
    expect([off.status, off.body.error.details]).toEqual([409, { reason: 'job_disabled' }]);
    expect((await start(BASE, 'syncnow_packaged')).status).toBe(404);
    const anonymous = await stack!.api('/automation/_sync-run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ package: HOST, job: 'syncnow_packaged' }) });
    expect(anonymous.status).toBe(401);
    const member = await stack!.signUp('member@syncnow.test');
    expect((await start(HOST, 'syncnow_packaged', member)).status).toBe(403);
    expect(await find('sys_sync_run', { status: 'running' })).toHaveLength(0);
  });
});
