// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0153, #44187] A builder tests a connector as a sync source over HTTP, on
// a REAL booted stack: `POST /automation/_source-trial` → the connector's HTTP
// calls → the report a sync is built from.
//
//   1. the connector list says which declared instances a sync can read;
//   2. the test sends three GETs and writes nothing: no run, no record;
//   3. a mapping saved from what the report says reads every page;
//   4. a source that refuses its caller is a report, not an error;
//   5. a source that counts its pages from 0 shows no way to every page;
//   6. nobody without a session, and no member, tests a source.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ConnectorRestPlugin } from '@objectstack/connector-rest';
import { defineStack } from '@objectstack/spec';
import { ConnectorSourceTrialReportSchema, type ConnectorSourceTrialReportParsed } from '@objectstack/spec/api';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const HOST = 'com.dogfood.trial';
const BASE = 'com.dogfood.trialbase';
const PAGE = 3;
/** Seven customers, so a sync that reads one page is told from one that reads all. */
const CUSTOMERS = Array.from({ length: 7 }, (_, i) => ({
  id: `c${i + 1}`, name: `Customer ${i + 1}`, updated_at: `2026-01-0${i + 1}T08:00:00Z`, address: { city: 'Oslo' },
}));

/** The upstream: `/customers` pages by `page`, `/from-zero` counts its pages from 0, `/private` refuses its caller. */
let upstream: Server;
let origin = '';
const asked: string[] = [];

let stack: VerifyStack | undefined;
let token = '';

async function call(method: string, path: string, body?: unknown, as = token): Promise<{ status: number; body: any }> {
  const res = await stack!.apiAs(as, method, path, body);
  return { status: res.status, body: await res.json().catch(() => null) };
}
const SOURCE = { package: BASE, connector: 'trial_api', action: 'request', path: '/customers' };
const trial = async (more: Record<string, unknown> = {}): Promise<ConnectorSourceTrialReportParsed> => {
  const answered = await call('POST', '/automation/_source-trial', { ...SOURCE, ...more });
  expect(answered.status, JSON.stringify(answered.body)).toBe(200);
  return ConnectorSourceTrialReportSchema.parse(answered.body.data);
};
const find = async (object: string, where: Record<string, unknown> = {}): Promise<any[]> =>
  (await stack!.kernel.getServiceAsync('objectql') as any).find(object, { where, context: { isSystem: true } });

beforeAll(async () => {
  upstream = createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    const url = new URL(req.url!, 'http://upstream');
    res.setHeader('content-type', 'application/json');
    if (url.pathname === '/private') { res.statusCode = 401; res.end('{}'); return; }
    if (url.pathname === '/from-zero') {
      const at = Number(url.searchParams.get('page') ?? 0) * PAGE;
      res.end(JSON.stringify(CUSTOMERS.slice(at, at + PAGE)));
      return;
    }
    const from = (Number(url.searchParams.get('page') ?? 1) - 1) * PAGE;
    res.end(JSON.stringify({ customers: CUSTOMERS.slice(from, from + PAGE), has_more: from + PAGE < CUSTOMERS.length }));
  });
  await new Promise<void>((done) => upstream.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  stack = await bootStack(defineStack({
    manifest: { id: HOST, namespace: 'trial', version: '0.0.0', type: 'app', name: 'Source test fixture' },
    objects: [{
      name: 'trial_customer', label: 'Customer', sharingModel: 'public_read_write', managedBy: 'synced',
      fields: { external_id: { type: 'text', label: 'External id' }, name: { type: 'text', label: 'Name' } },
    }],
    connectors: [{ name: 'trial_api', label: 'Customers API', type: 'api', provider: 'rest', providerConfig: { baseUrl: origin } }],
  } as never) as never, { automation: true, extraPlugins: [new ConnectorRestPlugin()] } as never);
  token = await stack.signIn();
  const base = await call('POST', '/packages', { id: BASE, name: 'trialbase', namespace: 'trial', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' } });
  expect(base.status, JSON.stringify(base.body)).toBe(201);
});
afterAll(async () => {
  await stack?.stop();
  upstream.close();
});
beforeEach(() => { asked.length = 0; });

describe('POST /automation/_source-trial', () => {
  it('the connector list names the provider a source picker goes by', async () => {
    const listed = await call('GET', '/automation/connectors');
    expect(listed.body.data.connectors.find((c: any) => c.name === 'trial_api')).toMatchObject({ provider: 'rest', origin: 'declarative', state: 'ready' });
  });

  it('reads two pages and the start a pull asks for, says what it found, and writes nothing', async () => {
    const report = await trial();
    expect(asked).toEqual(['GET /customers', 'GET /customers?page=2', 'GET /customers?page=1']);
    expect(report).toMatchObject({
      outcome: 'records', sourceStatus: 200, calls: 3, recordsPath: 'body.customers', records: PAGE,
      keys: expect.arrayContaining(['id']),
      changeTimes: [{ field: 'updated_at', testFrom: '2026-01-02T08:00:00.000Z' }],
      paging: { state: 'proven', style: 'page', param: 'page', nextPath: 'body.has_more' },
    });
    expect(report.keys[0]).toBe('id');
    expect(report.fields).toContainEqual(expect.objectContaining({ name: 'city', parent: 'address', problem: 'nested' }));
    expect(report.sample[0]).toMatchObject({ id: 'c1', name: 'Customer 1' });
    expect(await find('sys_sync_run')).toHaveLength(0);
    expect(await find('trial_customer')).toHaveLength(0);
  });

  it('a mapping saved from the report reads every page', async () => {
    const { recordsPath, paging, keys } = await trial();
    const mapping = {
      name: 'trial_customer_pull', label: 'Customers', targetObject: 'trial_customer', mode: 'upsert', upsertKey: ['external_id'],
      fieldMapping: [{ source: keys[0], target: 'external_id' }, { source: 'name', target: 'name' }],
      connectorSource: {
        connector: SOURCE.connector, action: SOURCE.action, input: { method: 'GET', path: SOURCE.path }, recordsPath,
        paging: { style: paging.style, param: paging.param, nextPath: paging.nextPath },
      },
    };
    const job = { name: 'trial_customer_job', label: 'Customers', schedule: { type: 'cron', expression: '0 * * * *' }, pull: { mapping: mapping.name } };
    for (const [type, item] of [['mapping', mapping], ['job', job]] as const) {
      const saved = await call('PUT', `/meta/${type}/${item.name}?package=${BASE}`, item);
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    }
    const started = await call('POST', '/automation/_sync-run', { package: BASE, job: job.name });
    expect(started.status, JSON.stringify(started.body)).toBe(202);
    let run: any;
    for (const end = Date.now() + 10_000; Date.now() < end && (!run || run.status === 'running'); await new Promise((r) => setTimeout(r, 25))) {
      [run] = await find('sys_sync_run', { id: started.body.data.runId });
    }
    expect(run).toMatchObject({ status: 'completed', created_count: CUSTOMERS.length });
  });

  it('a source that counts its pages from 0 is not proven, whether the page is guessed or named in the request', async () => {
    const paging = { style: 'page', param: 'page' };
    expect((await trial({ path: '/from-zero' })).paging).toEqual({ state: 'zero_based', ...paging });
    expect((await trial({ path: '/from-zero', paging })).paging).toEqual({ state: 'zero_based', ...paging });
  });

  it('a source that refuses its caller is a report; a connector nobody declared is an error', async () => {
    expect(await trial({ path: '/private' })).toMatchObject({ outcome: 'unauthorized', sourceStatus: 401, calls: 1, records: 0 });
    asked.length = 0;
    const unknown = await call('POST', '/automation/_source-trial', { ...SOURCE, connector: 'nobody' });
    expect(unknown.status, JSON.stringify(unknown.body)).toBeGreaterThanOrEqual(400);
    expect(unknown.body.error.details.reason).toEqual(expect.any(String));
    expect(asked).toEqual([]);
  });

  it('is nobody\'s without a session, and no member\'s', async () => {
    const anonymous = await stack!.api('/automation/_source-trial', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(SOURCE) });
    expect(anonymous.status).toBe(401);
    const member = await stack!.signUp('member@trial.test');
    expect((await call('POST', '/automation/_source-trial', SOURCE, member)).status).toBe(403);
    expect(asked).toEqual([]);
  });
});
