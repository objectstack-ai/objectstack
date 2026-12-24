// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0153 D7, #44188] `POST /automation/_sync-run` under the `isolated`
// posture, on a REAL booted stack with two organizations, each administered by
// its own owner:
//
//   1. an owner starts its own organization's job, and the rows land in that
//      organization alone;
//   2. another organization's job is refused, and nothing else is said of it;
//   3. a job that declares no organization is started by nobody.
//
// The refusals are pinned one by one in
// `packages/runtime/src/domains/automation-sync-run.test.ts`; here the session,
// the capability and the tenancy wall are the real ones.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { ConnectorRestPlugin } from '@objectstack/connector-rest';
import { defineStack } from '@objectstack/spec';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const HOST = 'com.dogfood.syncwall';
const BASE = 'com.dogfood.syncwallbase';
const SYS = { isSystem: true };

let upstream: Server;
let stack: VerifyStack | undefined;
let operator = '';
const owner: Record<'a' | 'b', { token: string; org: string }> = { a: { token: '', org: '' }, b: { token: '', org: '' } };
const posture = process.env.OS_TENANCY_POSTURE;

const mapping = (name: string) => ({
  name, label: 'Orders', targetObject: 'syncwall_order',
  fieldMapping: [{ source: 'id', target: 'external_id' }],
  mode: 'upsert', upsertKey: ['external_id'],
  connectorSource: { connector: 'syncwall_api', action: 'request', input: { method: 'GET', path: '/orders' }, recordsPath: 'body.orders' },
});
const job = (name: string, more: Record<string, unknown> = {}) => ({
  name, label: name, schedule: { type: 'cron', expression: '0 * * * *' }, pull: { mapping: 'syncwall_pull' }, ...more,
});
async function call(method: string, path: string, body: unknown, as: string): Promise<{ status: number; body: any }> {
  const res = await stack!.apiAs(as, method, path, body);
  return { status: res.status, body: await res.json().catch(() => null) };
}
const start = (name: string, as: string, packageId = BASE) => call('POST', '/automation/_sync-run', { package: packageId, job: name }, as);
const find = async (object: string, where: Record<string, unknown> = {}): Promise<any[]> =>
  (await stack!.kernel.getServiceAsync('objectql') as any).find(object, { where, context: SYS });

beforeAll(async () => {
  upstream = createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ orders: [{ id: 'o-1' }, { id: 'o-2' }] }));
  });
  await new Promise<void>((done) => upstream.listen(0, '127.0.0.1', done));
  process.env.OS_TENANCY_POSTURE = 'isolated';
  stack = await bootStack(defineStack({
    manifest: { id: HOST, namespace: 'syncwall', version: '0.0.0', type: 'app', name: 'Sync wall fixture' },
    objects: [{
      name: 'syncwall_order', label: 'Order', sharingModel: 'public_read_write', managedBy: 'synced',
      fields: { external_id: { type: 'text', label: 'External id' } },
    }],
    connectors: [{ name: 'syncwall_api', label: 'Orders API', type: 'api', provider: 'rest', providerConfig: { baseUrl: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}` } }],
    mappings: [mapping('syncwall_pull')],
    jobs: [job('syncwall_undeclared')],
  } as never) as never, { automation: true, multiTenant: 'posture-only', extraPlugins: [new ConnectorRestPlugin()] } as never);
  operator = await stack.signIn();
  for (const key of ['a', 'b'] as const) {
    const token = await stack.signUp(`owner-${key}@syncwall.test`);
    const org = await call('POST', '/auth/organization/create', { name: key, slug: `syncwall-${key}` }, token);
    expect(org.status, JSON.stringify(org.body)).toBe(200);
    await call('POST', '/auth/organization/set-active', { organizationSlug: `syncwall-${key}` }, token);
    owner[key] = { token, org: org.body.id };
  }
  const base = await call('POST', '/packages', { id: BASE, name: 'syncwall', namespace: 'syncwall', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' } }, operator);
  expect(base.status, JSON.stringify(base.body)).toBe(201);
  for (const item of [job('syncwall_a', { organization: owner.a.org }), job('syncwall_b', { organization: owner.b.org }), job('syncwall_b_off', { organization: owner.b.org, enabled: false })]) {
    const saved = await call('PUT', `/meta/job/${item.name}?package=${BASE}`, item, operator);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  }
}, 180_000);
afterAll(async () => {
  await stack?.stop();
  upstream.close();
  if (posture === undefined) delete process.env.OS_TENANCY_POSTURE; else process.env.OS_TENANCY_POSTURE = posture;
});

it('another organization\'s job is refused as that, whatever its state', async () => {
  for (const name of ['syncwall_b', 'syncwall_b_off']) {
    const refused = await start(name, owner.a.token);
    expect([refused.status, refused.body.error.details]).toEqual([403, { reason: 'job_organization_other' }]);
    expect(JSON.stringify(refused.body)).not.toContain(owner.b.org);
  }
  expect(await find('sys_sync_run')).toEqual([]);
});

it('a job that declares no organization is started by nobody', async () => {
  const refused = await start('syncwall_undeclared', owner.a.token, HOST);
  expect([refused.status, refused.body.error.details]).toEqual([422, { reason: 'job_organization_missing' }]);
  expect(await find('sys_sync_run')).toEqual([]);
});

it('one\'s own starts, and writes into its own organization only', async () => {
  const started = await start('syncwall_a', owner.a.token);
  expect(started.status, JSON.stringify(started.body)).toBe(202);
  const { runId } = started.body.data;
  await expect.poll(async () => (await find('sys_sync_run', { id: runId }))[0]?.status, { timeout: 10_000 }).toBe('completed');
  const [run] = await find('sys_sync_run', { id: runId });
  expect(run).toMatchObject({ organization_id: owner.a.org, created_count: 2, trigger: 'manual' });
  const rows = await find('syncwall_order');
  expect(rows.map((r) => [r.external_id, r.organization_id]).sort()).toEqual([['o-1', owner.a.org], ['o-2', owner.a.org]]);
  const seen = async (as: string) => (await call('GET', '/data/syncwall_order', undefined, as)).body.records?.length ?? 0;
  expect([await seen(owner.a.token), await seen(owner.b.token)]).toEqual([2, 0]);
});
