// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43693] A row of the per-object bulk doors (`POST /data/:object/batch` and
 * `/updateMany`) may carry `expectedVersion`, the single-record door's
 * optimistic lock. Before, both doors dropped the key and wrote the row, so a
 * caller holding a stale version replaced another user's edit, or deleted the
 * record, and was answered 200.
 *
 * Real engine (`ObjectQL`), real protocol, real `RestServer` routes, SQLite:
 * "nothing landed" is read from the table. The races and the live MySQL and
 * PostgreSQL cells are in `@objectstack/runtime`'s
 * `data-bulk-expected-version-atomic.integration.test.ts`.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const TASK = {
  name: 'bv_task', label: 'Task',
  fields: {
    ref: { name: 'ref', type: 'text' as const, unique: true },
    title: { name: 'title', type: 'text' as const },
  },
};

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
  while (liveEngines.length) {
    try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

/** The driver stamps `updated_at` to the millisecond: let the clock move. */
const tick = () => new Promise((r) => setTimeout(r, 5));

async function boot() {
  const engine = new ObjectQL();
  liveEngines.push(engine);
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  await engine.init();
  engine.registry.registerObject(TASK as any);
  await engine.syncSchemas();
  await installDefaultOrganization(engine as any);

  const noop = () => {};
  const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const rest = new RestServer(
    server as any, new ObjectStackProtocolImplementation(engine as any) as any, { api: { requireAuth: false } } as any,
    undefined, undefined, undefined, undefined,
    (async () => engine) as any,
  );
  (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
  rest.registerRoutes();
  const post = async (door: 'batch' | 'updateMany', body: unknown) => {
    const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === `/api/v1/data/:object/${door}`);
    expect(route, `POST /api/v1/data/:object/${door}`).toBeDefined();
    const res: any = {
      write: () => true, end: noop, header: () => res,
      status: (code: number) => { res._status = code; return res; },
      json: (json: any) => { res._json = json; return res; },
    };
    await route!.handler({ method: 'POST', params: { object: TASK.name }, query: {}, headers: {}, body } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
  const read = async (id: string) => (await engine.findOne(TASK.name, { where: { id } })) as any;
  const save = async (id: string, title: string) => { await tick(); await engine.update(TASK.name, { id, title }); };

  // Three records, as both users first read them.
  const version: Record<string, string> = {};
  for (const id of ['t1', 't2', 't3']) {
    await engine.insert(TASK.name, { id, ref: `ref-${id}`, title: 'first' });
    version[id] = (await read(id)).updated_at;
  }
  await tick();
  return { engine, post, read, save, version };
}

/** The doors that update a row by its id, each as a request over `records`. */
const UPDATE_DOORS: Array<[label: string, send: (ctx: Awaited<ReturnType<typeof boot>>, records: any[], options?: any) => ReturnType<Awaited<ReturnType<typeof boot>>['post']>]> = [
  ['/batch update', (ctx, records, options) => ctx.post('batch', { operation: 'update', records, ...(options ? { options } : {}) })],
  ['/batch upsert by id', (ctx, records, options) => ctx.post('batch', { operation: 'upsert', records, ...(options ? { options } : {}) })],
  ['/updateMany', (ctx, records, options) => ctx.post('updateMany', { records, ...(options ? { options } : {}) })],
];

describe.each(UPDATE_DOORS)('[#43693] %s judges each row\'s expectedVersion', (_label, send) => {
  it('a stale row is 409 CONCURRENT_UPDATE naming the version it met, and keeps the other user\'s edit', async () => {
    const ctx = await boot();
    await ctx.save('t1', 'from A');
    const current = (await ctx.read('t1')).updated_at;

    const answer = await send(ctx, [{ id: 't1', data: { title: 'from B' }, expectedVersion: ctx.version.t1 }]);

    expect(answer.status).toBe(207);
    expect(answer.body).toMatchObject({ success: false, total: 1, succeeded: 0, failed: 1 });
    expect(answer.body.results[0]).toMatchObject({
      id: 't1', index: 0, success: false,
      errors: [{ code: 'CONCURRENT_UPDATE', httpStatus: 409, details: { currentVersion: current } }],
    });
    expect((await ctx.read('t1')).title).toBe('from A');

    // The version the row named is the one that writes it.
    await tick();
    const again = await send(ctx, [{ id: 't1', data: { title: 'from B' }, expectedVersion: answer.body.results[0].errors[0].details.currentVersion }]);
    expect(again.status).toBe(200);
    expect((await ctx.read('t1')).title).toBe('from B');
  });

  it('a current version, and a row without one, write as before', async () => {
    const ctx = await boot();
    await ctx.save('t2', 'from A');
    const answer = await send(ctx, [
      { id: 't1', data: { title: 'versioned' }, expectedVersion: ctx.version.t1 },
      { id: 't2', data: { title: 'unguarded' } },
    ]);
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ success: true, succeeded: 2, failed: 0 });
    expect((await ctx.read('t1')).title).toBe('versioned');
    expect((await ctx.read('t2')).title).toBe('unguarded');
  });

  it('the other rows follow the options, as for any failed row', async () => {
    const rows = (ctx: Awaited<ReturnType<typeof boot>>) => ['t1', 't2', 't3'].map((id) => ({ id, data: { title: 'from B' }, expectedVersion: ctx.version[id] }));
    const titles = async (ctx: Awaited<ReturnType<typeof boot>>) => Promise.all(['t1', 't2', 't3'].map(async (id) => (await ctx.read(id)).title));
    const codes = (body: any) => body.results.map((r: any) => r.errors?.[0]?.code ?? 'ok');

    const stops = await boot();
    await stops.save('t2', 'from A');
    expect(codes((await send(stops, rows(stops))).body)).toEqual(['ok', 'CONCURRENT_UPDATE', 'NOT_ATTEMPTED']);
    expect(await titles(stops)).toEqual(['from B', 'from A', 'first']);

    const goesOn = await boot();
    await goesOn.save('t2', 'from A');
    expect(codes((await send(goesOn, rows(goesOn), { continueOnError: true })).body)).toEqual(['ok', 'CONCURRENT_UPDATE', 'ok']);
    expect(await titles(goesOn)).toEqual(['from B', 'from A', 'from B']);

    const atomic = await boot();
    await atomic.save('t2', 'from A');
    expect(codes((await send(atomic, rows(atomic), { atomic: true })).body)).toEqual(['ROLLED_BACK', 'CONCURRENT_UPDATE', 'NOT_ATTEMPTED']);
    expect(await titles(atomic)).toEqual(['first', 'from A', 'first']);
  });

  it('two rows on one record with one version: the first writes, the second conflicts with it', async () => {
    const ctx = await boot();
    const answer = await send(ctx, ['one', 'two'].map((title) => ({ id: 't1', data: { title }, expectedVersion: ctx.version.t1 })), { continueOnError: true });
    expect(answer.body.results.map((r: any) => r.errors?.[0]?.code ?? 'ok')).toEqual(['ok', 'CONCURRENT_UPDATE']);
    expect((await ctx.read('t1')).title).toBe('one');
  });

  it.each([['empty', ''], ['blank', '  '], ['null', null], ['a number', 7]])('a token that is %s is refused 400 before any row runs', async (_shape, token) => {
    const ctx = await boot();
    const answer = await send(ctx, [
      { id: 't1', data: { title: 'from B' } },
      { id: 't2', data: { title: 'from B' }, expectedVersion: token },
    ]);
    expect(answer.status).toBe(400);
    expect(answer.body.code ?? answer.body.error?.code).toBe('VALIDATION_FAILED');
    expect((await ctx.read('t1')).title).toBe('first');
    expect((await ctx.read('t2')).title).toBe('first');
  });
});

describe('[#43693] /batch: the other operations', () => {
  it.each([[undefined], [{ atomic: true }]])('delete with a stale version keeps the record, a current one removes it (options %o)', async (options) => {
    const ctx = await boot();
    await ctx.save('t1', 'from A');
    const stale = await ctx.post('batch', { operation: 'delete', records: [{ id: 't1', expectedVersion: ctx.version.t1 }], options });
    expect(stale.status).toBe(207);
    expect(stale.body.results[0].errors[0]).toMatchObject({ code: 'CONCURRENT_UPDATE', httpStatus: 409 });
    expect((await ctx.read('t1')).title).toBe('from A');

    const current = await ctx.post('batch', { operation: 'delete', records: [{ id: 't2', expectedVersion: ctx.version.t2 }], options });
    expect(current.status).toBe(200);
    expect(await ctx.read('t2')).toBeNull();
  });

  it('an upsert matched by matchFields is judged against the record it matched', async () => {
    const ctx = await boot();
    await ctx.save('t1', 'from A');
    const send = (id: string) => ctx.post('batch', { operation: 'upsert', matchFields: ['ref'], records: [{ data: { ref: `ref-${id}`, title: 'from B' }, expectedVersion: ctx.version[id] }] });
    expect((await send('t1')).body.results[0].errors[0].code).toBe('CONCURRENT_UPDATE');
    expect((await ctx.read('t1')).title).toBe('from A');
    expect((await send('t2')).status).toBe(200);
    expect((await ctx.read('t2')).title).toBe('from B');
  });

  it('an upsert that matches no record creates it, with nothing to compare', async () => {
    const ctx = await boot();
    const byId = await ctx.post('batch', { operation: 'upsert', records: [{ id: 't9', data: { ref: 'ref-t9', title: 'new' }, expectedVersion: ctx.version.t1 }] });
    expect(byId.status).toBe(200);
    expect((await ctx.read('t9')).title).toBe('new');
    const byKey = await ctx.post('batch', { operation: 'upsert', matchFields: ['ref'], records: [{ data: { ref: 'ref-t10', title: 'new' }, expectedVersion: ctx.version.t1 }] });
    expect(byKey.status).toBe(200);
    expect((await ctx.read(byKey.body.results[0].id)).title).toBe('new');
  });

  it.each([['a version', '2001-01-01T00:00:00.000Z'], ['an empty one', '']])('a create carrying %s ignores it, as before', async (_shape, token) => {
    const ctx = await boot();
    const answer = await ctx.post('batch', { operation: 'create', records: [{ data: { ref: 'c1', title: 'new' }, expectedVersion: token }] });
    expect(answer.status).toBe(200);
    expect((await ctx.read(answer.body.results[0].id)).title).toBe('new');
  });

  it('a create carrying a value that is not a string is refused 400 by the schema, and creates nothing', async () => {
    const ctx = await boot();
    const answer = await ctx.post('batch', { operation: 'create', records: [{ data: { ref: 'c1', title: 'new' }, expectedVersion: null }] });
    expect(answer.status).toBe(400);
    expect(answer.body.code).toBe('VALIDATION_FAILED');
    expect(await ctx.engine.findOne(TASK.name, { where: { ref: 'c1' } })).toBeNull();
  });
});
