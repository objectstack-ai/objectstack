// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43730] Every HTTP door refuses the write that would make a record its own
 * ancestor through a `tree` field, and an import's dry run says so before the
 * real run does. Over real SQLite, through the route handlers. The rule itself
 * is pinned in `packages/objectql/src/tree-parent-cycle.test.ts`.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';

const AREA = {
  name: 'area', label: 'Area', systemFields: false,
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    name: { name: 'name', type: 'text' as const, label: 'Name' },
    parent: { name: 'parent', type: 'tree' as const, label: 'Parent', reference: 'area' },
  },
};

const live: ObjectQL[] = [];
afterEach(async () => { while (live.length) await live.pop()?.destroy(); });

/** a on top, b under a, c under b, and x on top. The caller reads every record but `hidden`. */
async function boot(hidden: readonly string[] = []) {
  const engine = new ObjectQL();
  live.push(engine);
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  await engine.init();
  engine.registry.registerObject(AREA as any);
  await engine.syncSchemas();
  for (const [id, parent] of [['a', null], ['b', 'a'], ['c', 'b'], ['x', null]]) {
    await engine.insert('area', { id, name: String(id).toUpperCase(), parent }, { context: { isSystem: true } } as any);
  }
  engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
    if (hidden.length > 0 && ctx.object === 'area' && ['find', 'findOne'].includes(ctx.operation) && !ctx.context?.isSystem) {
      const scope = { id: { $nin: [...hidden] } };
      ctx.ast = { ...(ctx.ast ?? {}), where: ctx.ast?.where ? { $and: [ctx.ast.where, scope] } : scope };
    }
    await next();
  });
  const server: any = new Proxy({}, { get: () => () => {} });
  const rest: any = new RestServer(server, new ObjectStackProtocolImplementation(engine) as any, { api: { requireAuth: false } } as any);
  rest.resolveExecCtx = async () => ({ userId: 'u1' });
  rest.registerRoutes();
  const call = async (method: string, path: string, body: unknown, id?: string) => {
    const route = rest.getRoutes().find((r: any) => r.method === method && r.path === `/api/v1/data/:object${path}`);
    const res: any = { statusCode: 200, body: undefined, write: () => true, end() {}, header: () => res,
      status(code: number) { res.statusCode = code; return res; }, json(b: unknown) { res.body = b; return res; } };
    await route.handler({ params: { object: 'area', ...(id ? { id } : {}) }, body, query: {}, headers: {} }, res);
    return res as { statusCode: number; body: any };
  };
  const parents = async () => Object.fromEntries((await engine.find('area', { context: { isSystem: true, positions: [], permissions: [] } })).map((r: any) => [r.id, r.parent ?? null]));
  return { call, parents };
}

const BEFORE = { a: null, b: 'a', c: 'b', x: null };
const importBody = (rows: unknown[], dryRun: boolean) => ({ format: 'json', writeMode: 'update', matchFields: ['name'], dryRun, rows });

describe('a parent loop through a tree field', () => {
  it('is refused by PATCH with 400 on the field', async () => {
    const { call, parents } = await boot();
    const res = await call('PATCH', '/:id', { parent: 'c' }, 'a');
    expect(res.statusCode).toBe(400);
    expect(JSON.stringify(res.body)).toContain('VALIDATION_FAILED');
    expect(JSON.stringify(res.body)).toContain('"field":"parent","code":"invalid_value"');
    expect(await parents()).toEqual(BEFORE);
  });

  it('is refused by updateMany and batch', async () => {
    const { call, parents } = await boot();
    const many = await call('POST', '/updateMany', { records: [{ id: 'a', data: { parent: 'c' } }] });
    const batch = await call('POST', '/batch', { operation: 'update', records: [{ id: 'a', data: { parent: 'c' } }] });
    for (const res of [many, batch]) expect(JSON.stringify(res.body)).toContain("Parent cannot be set to 'c'");
    expect(await parents()).toEqual(BEFORE);
  });

  it('is refused by an import, and its dry run says the same', async () => {
    const { call, parents } = await boot();
    const rows = [{ name: 'A', parent: 'c' }, { name: 'X', parent: 'c' }];
    const dry = await call('POST', '/import', importBody(rows, true));
    expect(await parents()).toEqual(BEFORE);
    const real = await call('POST', '/import', importBody(rows, false));
    for (const res of [dry, real]) {
      expect(res.body.results.map((r: any) => r.ok)).toEqual([false, true]);
      expect(res.body.results[0]).toMatchObject({ field: 'parent', error: expect.stringContaining("Parent cannot be set to 'c'") });
    }
    expect(await parents()).toEqual({ ...BEFORE, x: 'c' });
  });
});

describe('a tree parent the caller cannot read', () => {
  const doors: Array<[string, (call: Awaited<ReturnType<typeof boot>>['call'], parent: string) => Promise<{ statusCode: number; body: any }>]> = [
    ['POST', (call, parent) => call('POST', '', { name: 'New', parent })],
    ['PATCH', (call, parent) => call('PATCH', '/:id', { parent }, 'a')],
    ['updateMany', (call, parent) => call('POST', '/updateMany', { records: [{ id: 'a', data: { parent } }] })],
    ['batch', (call, parent) => call('POST', '/batch', { operation: 'update', records: [{ id: 'a', data: { parent } }] })],
    ['an import that updates', (call, parent) => call('POST', '/import', importBody([{ name: 'A', parent }], false))],
    ['its dry run', (call, parent) => call('POST', '/import', importBody([{ name: 'A', parent }], true))],
    ['an import that creates', (call, parent) => call('POST', '/import', { format: 'json', writeMode: 'insert', rows: [{ name: 'New', parent }] })],
  ];
  const answered = (res: { statusCode: number; body: any }, parent: string) =>
    [res.statusCode, JSON.stringify(res.body).replaceAll(`'${parent}'`, "'ID'").replaceAll(`\\"${parent}\\"`, '\\"ID\\"').replaceAll(`"${parent}"`, '"ID"')];

  it.each(doors)('%s answers as for a parent that exists nowhere, and stores nothing', async (_door, send) => {
    const { call, parents } = await boot(['c']);
    const missing = await send(call, 'zz');
    expect(JSON.stringify(missing.body)).toContain('no area record that you have permission to read has id');
    expect(answered(await send(call, 'c'), 'c')).toEqual(answered(missing, 'zz'));
    expect(await parents()).toEqual(BEFORE);
  });

  it.each(doors.filter(([door]) => !door.startsWith('its')))('control: %s stores a parent the caller can read', async (_door, send) => {
    const { call, parents } = await boot(['c']);
    await send(call, 'x');
    expect(Object.values(await parents()).filter((parent) => parent === 'x').length).toBe(1);
  });
});
