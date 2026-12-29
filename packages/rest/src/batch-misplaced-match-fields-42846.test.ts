// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42846, row D4 of #42727] `matchFields` names, on the batch request itself,
 * the fields an upsert finds its record by. Written inside `options`, or on a
 * row, it was dropped without a word: the upsert matched by `id`, found none,
 * and created the record, so the same request sent twice made two.
 *
 * Real engine (`ObjectQL`), real protocol, real `RestServer` route, SQLite:
 * "nothing was written" is read from the table.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const INVOICE = {
  name: 'mm_invoice', label: 'Invoice',
  fields: {
    erp_ref: { name: 'erp_ref', type: 'text' as const, unique: true },
    // Not unique, so a second create is not stopped by the database.
    title: { name: 'title', type: 'text' as const },
  },
};

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
  while (liveEngines.length) {
    try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

async function boot() {
  const engine = new ObjectQL();
  liveEngines.push(engine);
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  await engine.init();
  engine.registry.registerObject(INVOICE as any);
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
  const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/batch');
  expect(route, 'POST /api/v1/data/:object/batch').toBeDefined();
  const batch = async (body: unknown) => {
    const res: any = {
      write: () => true, end: noop, header: () => res,
      status: (code: number) => { res._status = code; return res; },
      json: (json: any) => { res._json = json; return res; },
    };
    await route!.handler({ method: 'POST', params: { object: INVOICE.name }, query: {}, headers: {}, body } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
  const stored = async () => (await engine.find(INVOICE.name, {})) as Array<Record<string, any>>;
  return { batch, stored };
}

const MISPLACED: Array<[label: string, place: string, body: Record<string, unknown>]> = [
  ['inside options', 'options.matchFields',
    { operation: 'upsert', records: [{ data: { title: 'A' } }], options: { matchFields: ['title'] } }],
  ['inside options of an atomic batch', 'options.matchFields',
    { operation: 'upsert', records: [{ data: { title: 'A' } }], options: { atomic: true, matchFields: [['title']] } }],
  ['on a row, the first one that carries it', 'records[1].matchFields',
    { operation: 'upsert', records: [{ data: { title: 'A' } }, { matchFields: ['title'], data: { title: 'B' } }] }],
  ['inside options beside a well-placed one', 'options.matchFields',
    { operation: 'upsert', matchFields: ['erp_ref'], records: [{ data: { erp_ref: 'E-1' } }], options: { matchFields: ['title'] } }],
  ['inside options of another operation', 'options.matchFields',
    { operation: 'create', records: [{ data: { title: 'A' } }], options: { matchFields: ['title'] } }],
];

describe('[#42846] POST /data/:object/batch refuses a matchFields it would not read', () => {
  it.each(MISPLACED)('%s: 400, naming the place, and nothing is written', async (_label, place, body) => {
    const { batch, stored } = await boot();
    for (let sent = 0; sent < 2; sent++) {
      const answer = await batch(body);
      expect(answer.status).toBe(400);
      expect(answer.body).toMatchObject({ code: 'INVALID_REQUEST', object: INVOICE.name });
      expect(answer.body.error).toContain(place);
    }
    expect(await stored()).toEqual([]);
  });

  it('on the request itself it is read as before: the same request twice is one record', async () => {
    const { batch, stored } = await boot();
    const send = (title: string) => batch({ operation: 'upsert', matchFields: ['erp_ref'], records: [{ data: { erp_ref: 'E-1', title } }], options: { returnRecords: true } });
    expect((await send('first')).status).toBe(200);
    expect((await send('second')).status).toBe(200);
    expect(await stored()).toEqual([expect.objectContaining({ erp_ref: 'E-1', title: 'second' })]);
  });

  it('without the key a batch is as before, and another undeclared key is still dropped', async () => {
    const { batch, stored } = await boot();
    const answer = await batch({ operation: 'upsert', records: [{ data: { title: 'A' }, note: 1 }], options: { note: 1 }, note: 1 });
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ total: 1, succeeded: 1, failed: 0 });
    expect(await stored()).toHaveLength(1);
  });
});
