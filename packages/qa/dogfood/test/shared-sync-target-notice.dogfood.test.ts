// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D3] Two pull jobs that fill one object by one key, over the served
 * doors: nothing refuses the pair, and each door that makes, breaks or purges
 * it says so in the caller's language. Which change says what is judged in
 * `packages/metadata-protocol/src/protocol-shared-sync-notice.test.ts`; here
 * the doors run against the real registry, so what is proven is that each one
 * reads the state before and after its own write.
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConnectorRestPlugin } from '@objectstack/connector-rest';
import { defineStack } from '@objectstack/spec';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const HOST = 'com.dogfood.shared';
const [ORIGINAL, COPY, HAND] = ['com.dogfood.sync', 'com.dogfood.synccopy', 'com.dogfood.hand'] as const;
const [ORDER, INVOICE] = ['shared_order', 'shared_invoice'] as const;

let upstream: Server;
let stack: VerifyStack;
let token = '';

beforeAll(async () => {
  upstream = createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ orders: [{ id: 'o1', name: 'one' }, { id: 'o2', name: 'two' }] }));
  });
  await new Promise<void>((done) => upstream.listen(0, '127.0.0.1', done));
  stack = await bootStack(defineStack({
    manifest: { id: HOST, namespace: 'shared', version: '0.0.0', type: 'app', name: 'Shared sync' },
    objects: [[ORDER, 'Order'], [INVOICE, 'Invoice']].map(([name, label]) => ({
      name, label, sharingModel: 'public_read_write', managedBy: 'synced',
      fields: { external_id: { type: 'text', label: 'External id' }, name: { type: 'text', label: 'Name' } },
    })),
    connectors: [{
      name: 'shared_api', label: 'Orders API', type: 'api', provider: 'rest',
      providerConfig: { baseUrl: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}` },
    }],
  } as never) as never, { automation: true, extraPlugins: [new ConnectorRestPlugin()] } as never);
  token = await stack.signIn();
}, 240_000);
afterAll(async () => {
  await stack?.stop();
  upstream?.close();
}, 60_000);

interface Finding { rule: string; severity: string; message: string; userMessage?: string }

async function ok(method: string, path: string, body?: unknown, locale = 'en') {
  const res = await stack.api(path, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'accept-language': locale },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const answer = await res.json().catch(() => null) as Record<string, unknown> | null;
  expect(res.status, `${method} ${path}: ${JSON.stringify(answer)}`).toBeLessThan(300);
  return (answer?.data ?? answer) as Record<string, unknown>;
}
const said = (answer: Record<string, unknown>) => ((answer.advisories ?? []) as Finding[]).filter(({ rule }) => rule.startsWith('sync-records-'));

const mapping = (name: string, path = '/orders') => ({
  name, label: 'Orders', targetObject: ORDER, mode: 'upsert', upsertKey: ['external_id'],
  fieldMapping: [{ source: 'id', target: 'external_id' }, { source: 'name', target: 'name' }],
  connectorSource: { connector: 'shared_api', action: 'request', input: { method: 'GET', path }, recordsPath: 'body.orders', paging: { style: 'none' } },
});
const job = (name: string, pulls: string, more: Record<string, unknown> = {}) => ({
  name, label: 'Sync orders', schedule: { type: 'cron', expression: '0 0 1 1 *' }, pull: { mapping: pulls }, ...more,
});
const module = (id: string, name: string) => ({
  id, name, namespace: id.split('.').pop(), version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' },
});
async function pulled(pkg: string, name: string) {
  const { runId } = await ok('POST', '/automation/_sync-run', { package: pkg, job: name });
  await ended(String(runId));
}
/** Wait for a pull or a purge to end. */
async function ended(id: string) {
  const ql = await stack.kernel.getServiceAsync('objectql') as { find(object: string, query: unknown): Promise<Array<{ status: string }>> };
  for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 25))) {
    const [run] = await ql.find('sys_sync_run', { where: { id }, context: { isSystem: true } });
    if (run && run.status !== 'running') return expect(run.status).toBe('completed');
  }
  throw new Error(`run ${id} did not end`);
}

describe('two pull jobs that fill one object by one key', () => {
  it('a duplicate names the object its switched-off job would share, and says nothing at its own save', async () => {
    await ok('POST', '/packages', module(ORIGINAL, 'Orders sync'));
    await ok('PUT', `/meta/mapping/sync_orders?package=${ORIGINAL}`, mapping('sync_orders'));
    expect(said(await ok('PUT', `/meta/job/sync_hourly?package=${ORIGINAL}`, job('sync_hourly', 'sync_orders')))).toEqual([]);
    const { notes } = await ok('POST', `/packages/${ORIGINAL}/duplicate`, { targetPackageId: COPY, targetName: 'Orders sync copy' });
    expect(notes).toContainEqual(expect.objectContaining({ code: 'job_switched_off', sharedObject: { name: ORDER, label: 'Order' } }));
  }, 60_000);

  it('switching the copy on is saved, and says which job writes the same records', async () => {
    const names = (await jobAndMappingOf(COPY));
    const on = await ok('PUT', `/meta/job/${names.job}?package=${COPY}`, job(names.job, names.mapping));
    expect(said(on)).toEqual([expect.objectContaining({ rule: 'sync-records-shared', severity: 'info' })]);
    expect(said(on)[0]!.userMessage).toContain('"Sync orders" and "Sync orders" (Orders sync) now write the same records in "Order".');
    // The same save again changes nothing, so it says nothing.
    expect(said(await ok('PUT', `/meta/job/${names.job}?package=${COPY}`, job(names.job, names.mapping, { schedule: { type: 'cron', expression: '0 0 2 1 *' } })))).toEqual([]);
  }, 60_000);

  it('a purge of one names the other, and what brings its records back', async () => {
    const names = await jobAndMappingOf(COPY);
    await pulled(ORIGINAL, 'sync_hourly');
    await pulled(COPY, names.job);
    const purge = await ok('POST', '/automation/_sync-purge', { object: ORDER, mapping: names.mapping, package: COPY });
    expect(purge).toMatchObject({ rows: 2, sharedWith: [{ name: 'sync_hourly', packageId: ORIGINAL, mapping: 'sync_orders', mappingPackage: ORIGINAL }] });
    expect(purge.message).toContain('The next pull of every mapping into the object reads from the start.');
    expect(purge.message).toContain(`${ORIGINAL}/sync_hourly`);
    await ended(String(purge.runId));
  }, 60_000);

  it('switching the copy off, and on again by a draft and its publish, says so in the caller\'s language', async () => {
    const names = await jobAndMappingOf(COPY);
    const off = said(await ok('PUT', `/meta/job/${names.job}?package=${COPY}`, job(names.job, names.mapping, { enabled: false }), 'zh-CN'));
    expect(off.map(({ rule }) => rule)).toEqual(['sync-records-left-shared']);
    expect(off[0]!.userMessage).toContain('“Sync orders”不再写入“Order”。仍在写入的任务：“Sync orders”（Orders sync）。');
    expect(said(await ok('PUT', `/meta/job/${names.job}?package=${COPY}&mode=draft`, job(names.job, names.mapping)))).toEqual([]);
    const published = said(await ok('POST', `/meta/job/${names.job}/publish?package=${COPY}`, {}, 'zh-CN'));
    expect(published.map(({ rule }) => rule)).toEqual(['sync-records-shared']);
    expect(published[0]!.userMessage).toContain('现在会写入“Order”中的同一批记录');
  }, 60_000);

  it('names no job its reader could not read: a member with no grant at all is served both, whole', async () => {
    // The notices and the purge answer name a job without asking who reads them,
    // because a job is served to everyone signed in. A read gate on jobs turns
    // this red: the name must then go only to a caller that gate admits.
    const member = await stack.signUp('shared-sync-member@dogfood.test');
    const names = await jobAndMappingOf(COPY);
    for (const [pkg, name] of [[ORIGINAL, 'sync_hourly'], [COPY, names.job]] as const) {
      const read = async (bearer: string) => {
        const res = await stack.api(`/meta/job/${name}?package=${pkg}`, { headers: { authorization: `Bearer ${bearer}` } });
        return { status: res.status, body: await res.json() };
      };
      const served = await read(member);
      expect(served.status).toBe(200);
      expect(JSON.stringify(served.body)).toContain('"label":"Sync orders"');
      expect(served.body).toEqual((await read(token)).body);
    }
  }, 60_000);

  it('uninstalling the copy says that the original still writes its records', async () => {
    const answer = await ok('DELETE', `/packages/${COPY}`);
    expect(said(answer)).toEqual([expect.objectContaining({ rule: 'sync-records-left-shared' })]);
    expect(answer.persisted).not.toHaveProperty('advisories');
  }, 60_000);

  it('a pair written by hand is told the same, once for a whole package, and an overwrite where the sources differ', async () => {
    await ok('POST', '/packages', module(HAND, 'By hand'));
    for (const [name, path] of [['hand_one', '/orders'], ['hand_two', '/other']] as const) {
      await ok('PUT', `/meta/mapping/${name}?package=${HAND}&mode=draft`, mapping(name, path));
      await ok('PUT', `/meta/job/${name}_job?package=${HAND}&mode=draft`, job(`${name}_job`, name, { label: name }));
    }
    const { published } = await ok('POST', `/packages/${HAND}/publish-drafts`, {}) as { published: Array<{ type: string; name: string; advisories?: Finding[] }> };
    const told = published.flatMap((item) => said(item as never).map(({ rule, userMessage }) => ({ type: item.type, name: item.name, rule, userMessage })));
    expect(told.map(({ type, name, rule }) => [type, name, rule]).sort()).toEqual([
      ['job', 'hand_one_job', 'sync-records-overwritten'],
      ['job', 'hand_one_job', 'sync-records-shared'],
      ['job', 'hand_two_job', 'sync-records-overwritten'],
    ]);
  }, 60_000);

  it('a copied connector is the original\'s source, until it is pointed elsewhere', async () => {
    const [OWN, OWN_COPY] = ['com.dogfood.own', 'com.dogfood.owncopy'] as const;
    const connector = (name: string, baseUrl: string) => ({ name, label: 'Own API', type: 'api', provider: 'rest', providerConfig: { baseUrl } });
    await ok('POST', '/packages', module(OWN, 'Own connector'));
    await ok('PUT', `/meta/connector/own_api?package=${OWN}`, connector('own_api', 'http://127.0.0.1:9'));
    const invoices = (name: string, through: string) => {
      const pulls = mapping(name);
      return { ...pulls, targetObject: INVOICE, connectorSource: { ...pulls.connectorSource, connector: through } };
    };
    await ok('PUT', `/meta/mapping/own_invoices?package=${OWN}`, invoices('own_invoices', 'own_api'));
    await ok('PUT', `/meta/job/own_hourly?package=${OWN}`, job('own_hourly', 'own_invoices'));
    const { copied } = await ok('POST', `/packages/${OWN}/duplicate`, { targetPackageId: OWN_COPY }) as { copied: Array<{ type: string; name: string }> };
    const copiedConnector = copied.find(({ type }) => type === 'connector')!.name;
    const names = await jobAndMappingOf(OWN_COPY);
    // The copy's pull goes through the copy's own connector.
    await ok('PUT', `/meta/mapping/${names.mapping}?package=${OWN_COPY}`, invoices(names.mapping, copiedConnector));
    const switchTo = async (enabled: boolean) =>
      said(await ok('PUT', `/meta/job/${names.job}?package=${OWN_COPY}`, job(names.job, names.mapping, { enabled }))).map(({ rule }) => rule);
    expect(await switchTo(true)).toEqual(['sync-records-shared']);
    expect(await switchTo(false)).toEqual(['sync-records-left-shared']);
    await ok('PUT', `/meta/connector/${copiedConnector}?package=${OWN_COPY}`, connector(copiedConnector, 'http://127.0.0.1:10'));
    expect(await switchTo(true)).toEqual(['sync-records-overwritten']);
  }, 60_000);
});

/** The names the copy gave the job and its mapping. */
async function jobAndMappingOf(pkg: string): Promise<{ job: string; mapping: string }> {
  const ql = await stack.kernel.getServiceAsync('objectql') as { registry: { listItems(type: string, pkg: string): Array<{ name: string; pull?: { mapping: string } }> } };
  const [copied] = ql.registry.listItems('job', pkg);
  return { job: copied!.name, mapping: copied!.pull!.mapping };
}
