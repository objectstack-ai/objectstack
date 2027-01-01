// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A duplicated package pulls and calls through its OWN connector. The package
 * holds a connector, a mapping whose `connectorSource` names it, a job that
 * pulls the mapping, and a flow whose `connector_action` step names it. The
 * duplicate renames the connector; while the copied mapping and step kept the
 * original's name, which is outside the copy's dependencies, every run of the
 * copy was refused: `_sync-run` answered 409 `connector_name_refused`. Over the
 * served doors, against the real connector engine.
 *
 * A connector whose name has no package prefix keeps it in the copy, so two
 * packages hold the name: the second case, each package's flow still reaching
 * its own.
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConnectorRestPlugin } from '@objectstack/connector-rest';
import { defineStack } from '@objectstack/spec';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const HOST = 'com.dogfood.reach';
const [ORIGINAL, COPY] = ['com.dogfood.own', 'com.dogfood.owncopy'] as const;
const ORDER = 'reach_order';

let upstream: Server;
let baseUrl = '';
/** Every path the upstream was asked for, in order. */
const asked: string[] = [];
let stack: VerifyStack;
let token = '';

beforeAll(async () => {
  upstream = createServer((req, res) => {
    asked.push(String(req.url));
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ orders: [{ id: 'o1', name: 'one' }] }));
  });
  await new Promise<void>((done) => upstream.listen(0, '127.0.0.1', done));
  baseUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  stack = await bootStack(defineStack({
    manifest: { id: HOST, namespace: 'reach', version: '0.0.0', type: 'app', name: 'Reach' },
    objects: [{
      name: ORDER, label: 'Order', sharingModel: 'public_read_write', managedBy: 'synced',
      fields: { external_id: { type: 'text', label: 'External id' }, name: { type: 'text', label: 'Name' } },
    }],
  } as never) as never, { automation: true, extraPlugins: [new ConnectorRestPlugin()] } as never);
  token = await stack.signIn();
}, 240_000);
afterAll(async () => {
  await stack?.stop();
  upstream?.close();
}, 60_000);

async function call(method: string, path: string, body?: unknown) {
  const res = await stack.api(path, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const answer = await res.json().catch(() => null) as Record<string, any> | null;
  return { status: res.status, answer, data: (answer?.data ?? answer) as Record<string, any> };
}
async function ok(method: string, path: string, body?: unknown) {
  const { status, answer, data } = await call(method, path, body);
  expect(status, `${method} ${path}: ${JSON.stringify(answer)}`).toBeLessThan(300);
  return data;
}
/** The stored definition of an item, as the metadata door serves it. */
async function item(type: string, name: string, pkg: string) {
  const served = await ok('GET', `/meta/${type}/${name}?package=${pkg}`);
  return (served.item ?? served) as Record<string, any>;
}
const connector = (name: string, url: string) => ({ name, label: 'Own API', type: 'api', provider: 'rest', providerConfig: { baseUrl: url } });

describe('a duplicated package that holds its own connector', () => {
  let names: Record<string, string>;

  beforeAll(async () => {
    await ok('POST', '/packages', { id: ORIGINAL, name: 'Own', namespace: 'own', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' } });
    // The mapping and the flow are saved first, so the copy writes them before the connector they name.
    await ok('PUT', `/meta/mapping/own_orders?package=${ORIGINAL}`, {
      name: 'own_orders', label: 'Orders', targetObject: ORDER, mode: 'upsert', upsertKey: ['external_id'],
      fieldMapping: [{ source: 'id', target: 'external_id' }, { source: 'name', target: 'name' }],
      connectorSource: { connector: 'own_api', action: 'request', input: { method: 'GET', path: '/orders' }, recordsPath: 'body.orders', paging: { style: 'none' } },
    });
    await ok('PUT', `/meta/flow/own_ping?package=${ORIGINAL}`, {
      name: 'own_ping', label: 'Ping', type: 'autolaunched', status: 'active', runAs: 'user',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'ping', type: 'connector_action', label: 'Ping', connectorConfig: { connectorId: 'own_api', actionId: 'request', input: { method: 'GET', path: '/ping' } } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'ping' }, { id: 'e2', source: 'ping', target: 'end' }],
    });
    await ok('PUT', `/meta/connector/own_api?package=${ORIGINAL}`, connector('own_api', `${baseUrl}/original`));
    await ok('PUT', `/meta/job/own_hourly?package=${ORIGINAL}`, {
      name: 'own_hourly', label: 'Sync orders', schedule: { type: 'cron', expression: '0 0 1 1 *' }, pull: { mapping: 'own_orders' },
    });
    const { copied, failed } = await ok('POST', `/packages/${ORIGINAL}/duplicate`, { targetPackageId: COPY });
    expect(failed ?? []).toEqual([]);
    names = Object.fromEntries((copied as Array<{ type: string; name: string }>).map(({ type, name }) => [type, name]));
    // The copy's connector answers under a path of its own, so a request says which connector carried it.
    await ok('PUT', `/meta/connector/${names.connector}?package=${COPY}`, connector(names.connector!, `${baseUrl}/copy`));
    const job = await item('job', names.job!, COPY);
    await ok('PUT', `/meta/job/${names.job}?package=${COPY}`, { name: names.job, label: 'Sync orders', schedule: job.schedule, pull: job.pull, enabled: true });
    asked.length = 0;
  }, 120_000);

  it('names the copy\'s connector in the copied mapping and the copied step, and leaves the original\'s', async () => {
    expect(names.connector).toBe('owncopy_api');
    expect((await item('mapping', names.mapping!, COPY)).connectorSource.connector).toBe('owncopy_api');
    expect((await item('flow', names.flow!, COPY)).nodes[1].connectorConfig.connectorId).toBe('owncopy_api');
    expect((await item('mapping', 'own_orders', ORIGINAL)).connectorSource.connector).toBe('own_api');
    expect((await item('flow', 'own_ping', ORIGINAL)).nodes[1].connectorConfig.connectorId).toBe('own_api');
  }, 60_000);

  it('accepts a run of the copy\'s pull, and the pull goes through the copy\'s connector', async () => {
    const run = await call('POST', '/automation/_sync-run', { package: COPY, job: names.job });
    expect(run.status, JSON.stringify(run.answer)).toBe(202);
    const ql = await stack.kernel.getServiceAsync('objectql') as { find(object: string, query: unknown): Promise<Array<Record<string, unknown>>> };
    await expect.poll(async () => (await ql.find('sys_sync_run', { where: { id: run.data.runId }, context: { isSystem: true } }))[0]?.status, { timeout: 20_000 })
      .toBe('completed');
    expect(asked).toEqual(['/copy/orders']);
  }, 60_000);

  it('runs the copy\'s step through the copy\'s connector', async () => {
    asked.length = 0;
    const run = await ok('POST', `/automation/${names.flow}/trigger`, {});
    expect(run, JSON.stringify(run)).toMatchObject({ success: true });
    expect(asked).toEqual(['/copy/ping']);
  }, 60_000);
});

describe('a duplicated package whose connector name carries no prefix', () => {
  const [SOURCE, TWIN] = ['com.dogfood.bare', 'com.dogfood.baretwin'] as const;
  const flow = (name: string, path: string) => ({
    name, label: 'Ping', type: 'autolaunched', status: 'active', runAs: 'user',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'ping', type: 'connector_action', label: 'Ping', connectorConfig: { connectorId: 'billing_api', actionId: 'request', input: { method: 'GET', path } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'ping' }, { id: 'e2', source: 'ping', target: 'end' }],
  });
  /** What the upstream is asked for when `name` runs. */
  async function askedBy(name: string) {
    asked.length = 0;
    expect(await ok('POST', `/automation/${name}/trigger`, {})).toMatchObject({ success: true });
    return [...asked];
  }

  it("runs each package's Studio-made flow through that package's own connector, after the duplicate and after a save in each", async () => {
    await ok('POST', '/packages', { id: SOURCE, name: 'Bare', namespace: 'bare', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' } });
    await ok('PUT', `/meta/connector/billing_api?package=${SOURCE}`, connector('billing_api', `${baseUrl}/source`));
    await ok('PUT', `/meta/flow/bare_ping?package=${SOURCE}`, flow('bare_ping', '/ping'));
    expect(await askedBy('bare_ping')).toEqual(['/source/ping']);

    const { copied, failed } = await ok('POST', `/packages/${SOURCE}/duplicate`, { targetPackageId: TWIN });
    expect(failed ?? []).toEqual([]);
    expect(copied).toEqual(expect.arrayContaining([{ type: 'connector', name: 'billing_api' }, { type: 'flow', name: 'baretwin_ping' }]));
    await ok('PUT', `/meta/connector/billing_api?package=${TWIN}`, connector('billing_api', `${baseUrl}/twin`));
    expect(await askedBy('bare_ping')).toEqual(['/source/ping']);
    expect(await askedBy('baretwin_ping')).toEqual(['/twin/ping']);

    await ok('PUT', `/meta/flow/bare_ping?package=${SOURCE}`, flow('bare_ping', '/again'));
    await ok('PUT', `/meta/flow/baretwin_ping?package=${TWIN}`, flow('baretwin_ping', '/again'));
    expect(await askedBy('bare_ping')).toEqual(['/source/again']);
    expect(await askedBy('baretwin_ping')).toEqual(['/twin/again']);
  }, 120_000);
});
