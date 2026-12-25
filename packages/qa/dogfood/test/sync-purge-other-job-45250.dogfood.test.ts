// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D4] Two pull jobs fill one object by one `upsertKey`, and the rows
 * of one mapping are purged, over the served doors. They are the other's rows
 * too, so its next run has to bring them back: every record the source still
 * sends, also the ones an incremental pull had read long before. The rule and
 * its races are pinned in `packages/services/service-automation/src/sync-purge.test.ts`,
 * the same two cases on PostgreSQL and MySQL in `pull-live-dialects.integration.test.ts`
 * beside it; here the pulls, the purge and the run record are the booted stack's.
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConnectorRestPlugin } from '@objectstack/connector-rest';
import { defineStack } from '@objectstack/spec';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const APP = 'com.dogfood.purgepair';
type Row = Record<string, unknown>;

/** What each upstream path was asked with, and the answer that waits, if one does. */
const asked: Record<string, Array<string | null>> = { '/changed': [], '/all': [], '/busy': [] };
let hold: ((answer: () => void) => void) | undefined;
const at = (day: number) => new Date(Date.UTC(2026, 0, day)).toISOString();
const order = (n: number) => ({ id: `o${n}`, name: `Order ${n}`, updated_at: at(n) });
const SOURCE = [1, 2, 3].map(order);

let upstream: Server;
let stack: VerifyStack;
let token = '';

const object = (name: string) => ({
  name, label: 'Order', sharingModel: 'public_read_write', managedBy: 'synced',
  fields: {
    external_id: { type: 'text', label: 'External id' }, name: { type: 'text', label: 'Name' }, changed_at: { type: 'datetime', label: 'Changed' },
  },
});
const mapping = (name: string, targetObject: string, path: string, read: Row) => ({
  name, label: 'Orders', targetObject, mode: 'upsert', upsertKey: ['external_id'],
  fieldMapping: [{ source: 'id', target: 'external_id' }, { source: 'name', target: 'name' }, { source: 'updated_at', target: 'changed_at' }],
  connectorSource: { connector: 'pair_api', action: 'request', input: { method: 'GET', path }, recordsPath: 'body.orders', ...read },
});
const FULL = { paging: { style: 'none' } };
const CHANGED = { watermark: { field: 'updated_at', param: 'since' }, deletePolicy: 'ignore' };
/** Per object: the mapping under test, and a second one over the same source. */
const PAIRS = [['pair_changed', '/changed', CHANGED], ['pair_all', '/all', FULL], ['pair_busy', '/busy', CHANGED]] as const;

beforeAll(async () => {
  upstream = createServer((req, res) => {
    const url = new URL(String(req.url), 'http://x');
    const since = url.searchParams.get('since');
    asked[url.pathname]!.push(since);
    const body = JSON.stringify({ orders: SOURCE.filter((row) => !since || row.updated_at >= new Date(since).toISOString()) });
    const answer = () => { res.setHeader('content-type', 'application/json'); res.end(body); };
    if (hold) { hold(answer); hold = undefined; } else answer();
  });
  await new Promise<void>((done) => upstream.listen(0, '127.0.0.1', done));
  stack = await bootStack(defineStack({
    manifest: { id: APP, namespace: 'pair', version: '0.0.0', type: 'app', name: 'Purge of a pair' },
    objects: [
      ...PAIRS.map(([name]) => object(name)),
      {
        name: 'pair_note', label: 'Note', sharingModel: 'public_read_write',
        fields: { title: { type: 'text', label: 'Title' }, order: { type: 'lookup', reference: 'pair_all', label: 'Order' } },
      },
    ],
    connectors: [{
      name: 'pair_api', label: 'Orders API', type: 'api', provider: 'rest',
      providerConfig: { baseUrl: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}` },
    }],
    mappings: PAIRS.flatMap(([name, path, read]) => [mapping(`${name}_first`, name, path, read), mapping(`${name}_second`, name, path, read)]),
    jobs: PAIRS.flatMap(([name]) => ['first', 'second'].map((which) => ({
      name: `${name}_${which}`, label: 'Sync orders', schedule: { type: 'cron', expression: '0 0 1 1 *' }, pull: { mapping: `${name}_${which}` },
    }))),
  } as never) as never, { automation: true, extraPlugins: [new ConnectorRestPlugin()] } as never);
  token = await stack.signIn();
}, 240_000);
afterAll(async () => {
  await stack?.stop();
  upstream?.close();
}, 60_000);

async function ok(method: string, path: string, body?: unknown): Promise<Row> {
  const res = await stack.apiAs(token, method, path, body as never);
  const answer = await res.json().catch(() => null) as Row | null;
  expect(res.status, `${method} ${path}: ${JSON.stringify(answer)}`).toBeLessThan(300);
  return (answer?.data ?? answer) as Row;
}
const rows = async (name: string, where: Row = {}): Promise<Row[]> => {
  const ql = await stack.kernel.getServiceAsync('objectql') as { find(object: string, query: unknown): Promise<Row[]> };
  return ql.find(name, { where, context: { isSystem: true } });
};
/** Wait for a pull or a purge to end. */
async function ended(id: unknown): Promise<Row> {
  for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 25))) {
    const [run] = await rows('sys_sync_run', { id });
    if (run && run.status !== 'running') {
      expect(run).toMatchObject({ status: 'completed' });
      return run;
    }
  }
  throw new Error(`run ${String(id)} did not end`);
}
const start = async (job: string) => (await ok('POST', '/automation/_sync-run', { package: APP, job })).runId;
const run = async (job: string) => ended(await start(job));
const purge = async (name: string, which: string) =>
  ended((await ok('POST', '/automation/_sync-purge', { object: name, mapping: `${name}_${which}`, package: APP })).runId);
const keys = async (name: string) => (await rows(name)).map((row) => row.external_id).sort();
const ALL = SOURCE.map(({ id }) => id);

describe('the rows of one sync are purged, and another sync fills the same object', () => {
  it('incremental: its next run brings every record back, and the one after reads only what changed', async () => {
    await run('pair_changed_first');
    await run('pair_changed_second');
    expect(await keys('pair_changed')).toEqual(ALL);
    expect(await purge('pair_changed', 'second')).toMatchObject({ purged_count: 3 });
    expect(await keys('pair_changed')).toEqual([]);

    asked['/changed'] = [];
    expect(await run('pair_changed_first')).toMatchObject({ created_count: 3 });
    expect(await keys('pair_changed')).toEqual(ALL);
    await run('pair_changed_first');
    expect(asked['/changed']).toEqual([null, at(3)]);
  }, 60_000);

  it('full: its next run brings every record back under a new id, and a link the purge emptied stays empty', async () => {
    await run('pair_all_first');
    await run('pair_all_second');
    const [order] = await rows('pair_all', { external_id: 'o1' });
    await ok('POST', '/data/pair_note', { title: 'call back', order: order!.id });
    await purge('pair_all', 'second');
    // Emptied by the delete, before any pull could bring the record back.
    expect(await rows('pair_note')).toMatchObject([{ title: 'call back', order: null }]);

    expect(await run('pair_all_first')).toMatchObject({ created_count: 3 });
    expect(await keys('pair_all')).toEqual(ALL);
    expect((await rows('pair_all', { external_id: 'o1' }))[0]!.id).not.toBe(order!.id);
    expect(await rows('pair_note')).toMatchObject([{ order: null }]);
  }, 60_000);

  it('incremental, reading while the purge runs: it does not go on from the position it reached', async () => {
    await run('pair_busy_first');
    await run('pair_busy_second');
    let answer!: () => void;
    SOURCE.push(order(4));
    const reached = new Promise<void>((resolve) => { hold = (go) => { answer = go; resolve(); }; });
    const reading = await start('pair_busy_first');
    await reached;
    await purge('pair_busy', 'second');
    answer();
    // It had asked for what changed since o3, so the first two are not in its answer.
    expect(await ended(reading)).toMatchObject({ created_count: 2, holds_position: false });
    expect(await keys('pair_busy')).toEqual(['o3', 'o4']);

    asked['/busy'] = [];
    await run('pair_busy_first');
    expect(asked['/busy']).toEqual([null]);
    expect(await keys('pair_busy')).toEqual([...ALL, 'o4']);
  }, 60_000);
});
