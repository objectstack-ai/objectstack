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
  const protocol = new ObjectStackProtocolImplementation(engine as any) as any;
  /** The same request from a caller in process, who has had no request schema. */
  const inProcess = async (body: unknown) => protocol.batchData({ object: INVOICE.name, request: body, context: { userId: 'test-user' } })
    .then(() => ({ status: 200 }), (e: any) => ({ status: e.status, code: e.code, error: e.message }));
  const batch = async (body: unknown, object: string = INVOICE.name) => {
    const res: any = {
      write: () => true, end: noop, header: () => res,
      status: (code: number) => { res._status = code; return res; },
      json: (json: any) => { res._json = json; return res; },
    };
    await route!.handler({ method: 'POST', params: { object }, query: {}, headers: {}, body } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
  const stored = async () => (await engine.find(INVOICE.name, {})) as Array<Record<string, any>>;
  return { batch, inProcess, stored };
}

type Body = Record<string, any>;

/** An answer of the route as an in-process caller would read it: status, code, sentence. */
const said = ({ status, body }: { status: number; body: any }) => ({ status, code: body.code, error: body.error });

/** The two repairs the sentence can name, each done to the body as the sentence says it. */
const without = (body: Body): Body => {
  const { matchFields: _option, ...options } = body.options ?? {};
  return {
    ...body, options,
    records: body.records.map(({ matchFields: _row, ...row }: Body) => row),
  };
};
const REPAIR = {
  move: (body: Body): Body => ({
    ...without(body),
    matchFields: body.options?.matchFields ?? body.records.find((row: Body) => row.matchFields)?.matchFields,
  }),
  delete: without,
};

const MISPLACED: Array<[label: string, place: string, remedy: keyof typeof REPAIR, body: Body | ((stored: string) => Body)]> = [
  ['inside options', 'options.matchFields', 'move',
    { operation: 'upsert', records: [{ data: { erp_ref: 'E-1' } }], options: { matchFields: ['erp_ref'] } }],
  ['inside options of an atomic batch', 'options.matchFields', 'move',
    { operation: 'upsert', records: [{ data: { erp_ref: 'E-1' } }], options: { atomic: true, matchFields: [['erp_ref']] } }],
  ['on a row, the first one that carries it', 'records[1].matchFields', 'move',
    { operation: 'upsert', records: [{ data: { erp_ref: 'E-1' } }, { matchFields: ['erp_ref'], data: { erp_ref: 'E-2' } }] }],
  ['inside options beside a well-placed one', 'options.matchFields', 'delete',
    { operation: 'upsert', matchFields: ['erp_ref'], records: [{ data: { erp_ref: 'E-1' } }], options: { matchFields: ['title'] } }],
  ['on a row beside a well-placed one', 'records[0].matchFields', 'delete',
    { operation: 'upsert', matchFields: ['erp_ref'], records: [{ matchFields: ['title'], data: { erp_ref: 'E-1' } }] }],
  ['inside options of a create', 'options.matchFields', 'delete',
    { operation: 'create', records: [{ data: { title: 'A' } }], options: { matchFields: ['erp_ref'] } }],
  ['inside options of an update', 'options.matchFields', 'delete',
    (id) => ({ operation: 'update', records: [{ id, data: { title: 'B' } }], options: { matchFields: ['erp_ref'] } })],
  ['inside options of a delete', 'options.matchFields', 'delete',
    (id) => ({ operation: 'delete', records: [{ id }], options: { matchFields: ['erp_ref'] } })],
];

describe('[#42846] POST /data/:object/batch refuses a matchFields it would not read', () => {
  it.each(MISPLACED)('%s: 400, naming the place, nothing is written, and the remedy it names is accepted', async (_label, place, remedy, sentBody) => {
    const { batch, inProcess, stored } = await boot();
    expect((await batch({ operation: 'create', records: [{ data: { erp_ref: 'KEPT' } }] })).status).toBe(200);
    const before = await stored();
    expect(before).toHaveLength(1);
    const body = typeof sentBody === 'function' ? sentBody(before[0]!.id) : sentBody;

    for (let sent = 0; sent < 2; sent++) {
      const answer = await batch(body);
      expect(answer.status).toBe(400);
      expect(answer.body).toMatchObject({ code: 'INVALID_REQUEST', object: INVOICE.name });
      expect(answer.body.error).toContain(place);
      // Which repair is named is the caller's way out, so it is pinned; its wording is not.
      expect(answer.body.error).toMatch(new RegExp(`: ${remedy} it\\b`));
      // [#47192] The request schema refuses it over HTTP, the protocol in process: one answer.
      expect(said(answer)).toEqual(await inProcess(body));
    }
    expect(await stored()).toEqual(before);

    const repaired = await batch(REPAIR[remedy](body));
    expect(repaired.status).toBe(200);
    expect(repaired.body).toMatchObject({ succeeded: body.records.length, failed: 0 });
  });

  // [#47192] A second fault does not change who answers, unless it is a fault of
  // the request's shape, which a caller in process is not asked about.
  it.each<[string, Body]>([
    ['the key on the request of a create', { operation: 'create', matchFields: ['erp_ref'], records: [{ data: {} }] }],
    ['a row with an id beside the key', { operation: 'upsert', matchFields: ['erp_ref'], records: [{ id: 'x', data: {} }] }],
    ['a stray atomic', { operation: 'upsert', atomic: true, records: [{ data: {} }] }],
    ['an empty key on the request', { operation: 'upsert', matchFields: [], records: [{ data: {} }] }],
    ['an empty expectedVersion', { operation: 'upsert', records: [{ data: {}, expectedVersion: '' }] }],
    ['more rows than a batch may have', { operation: 'upsert', records: Array.from({ length: 1001 }, () => ({ data: {} })) }],
  ])('with %s as well: the same answer over HTTP and in process', async (_label, body) => {
    const { batch, inProcess } = await boot();
    const sent = { ...body, options: { matchFields: ['erp_ref'] } };
    const answer = await batch(sent);
    expect(said(answer)).toMatchObject({ status: 400, code: 'INVALID_REQUEST', error: expect.stringContaining('options.matchFields') });
    expect(said(answer)).toEqual(await inProcess(sent));
  });

  it('on an object that is not registered the schema answers first, as it does for every refusal of its own', async () => {
    const { batch } = await boot();
    const sent = { operation: 'upsert', records: [{ data: {} }] };
    expect(await batch(sent, 'mm_absent')).toMatchObject({ status: 404, body: { code: 'OBJECT_NOT_FOUND' } });
    expect(await batch({ ...sent, options: { matchFields: ['erp_ref'] } }, 'mm_absent')).toMatchObject({ status: 400, body: { code: 'INVALID_REQUEST' } });
  });

  it('a body of the wrong shape stays VALIDATION_FAILED, naming the shape', async () => {
    const { batch } = await boot();
    const answer = await batch({ operation: 'updat', records: [], options: { matchFields: ['erp_ref'] } });
    expect(answer).toMatchObject({ status: 400, body: { code: 'VALIDATION_FAILED', fields: [{ field: 'operation' }] } });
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
