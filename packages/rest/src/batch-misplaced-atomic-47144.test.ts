// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47144, ADR-0119 D4] `options.atomic` asks a per-object batch for all or
 * nothing. Written beside `operation` and `records`, where the cross-object
 * `POST /batch` takes it, or on a row, it was dropped without a word: a bad
 * second row left the first one written.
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

const title = { name: 'title', type: 'text' as const, required: true };
const NOTE = { name: 'ba_note', label: 'Note', fields: { title } };
/** An object with a real field of that name: on its rows `atomic` can be data. */
const REACTOR = { name: 'ba_reactor', label: 'Reactor', fields: { title, atomic: { name: 'atomic', type: 'boolean' as const } } };

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
  while (liveEngines.length) {
    try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

type Body = Record<string, any>;

async function boot() {
  const engine = new ObjectQL();
  liveEngines.push(engine);
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  await engine.init();
  for (const object of [NOTE, REACTOR]) engine.registry.registerObject(object as any);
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
  const batch = async (body: unknown, object = NOTE.name) => {
    const res: any = {
      write: () => true, end: noop, header: () => res,
      status: (code: number) => { res._status = code; return res; },
      json: (json: any) => { res._json = json; return res; },
    };
    await route!.handler({ method: 'POST', params: { object }, query: {}, headers: {}, body } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
  const stored = async (object = NOTE.name) => (await engine.find(object, {})) as Array<Record<string, any>>;
  const kept = (await engine.insert(NOTE.name, { title: 'KEPT' })) as { id: string };
  return { batch, stored, keptId: kept.id };
}

/** A good row, then one the engine refuses. */
const GOOD_THEN_BAD = [{ data: { title: 'A' } }, { data: {} }];
const TOP = 'atomic beside `operation` and `records`';

const MISPLACED: Array<[label: string, place: string, remedy: 'move' | 'delete', body: Body | ((keptId: string) => Body)]> = [
  ['beside operation and records', TOP, 'move', { operation: 'create', atomic: true, records: GOOD_THEN_BAD }],
  ['beside them, with other options sent', TOP, 'move',
    { operation: 'create', atomic: true, records: GOOD_THEN_BAD, options: { returnRecords: true } }],
  ['beside them, not a boolean', TOP, 'move', { operation: 'create', atomic: 'true', records: GOOD_THEN_BAD }],
  ['beside them on an update', TOP, 'move',
    (id) => ({ operation: 'update', atomic: true, records: [{ id, data: { title: 'B' } }, { id: 'missing', data: { title: 'B' } }] })],
  ['beside them on a delete', TOP, 'move', (id) => ({ operation: 'delete', atomic: true, records: [{ id }, { id: 'missing' }] })],
  ['beside a well-placed one', TOP, 'delete', { operation: 'create', atomic: true, records: GOOD_THEN_BAD, options: { atomic: true } }],
  ['beside an options.atomic that says no', TOP, 'delete',
    { operation: 'create', atomic: true, records: GOOD_THEN_BAD, options: { atomic: false } }],
  ['false, against an atomic run', TOP, 'delete',
    { operation: 'create', atomic: false, records: GOOD_THEN_BAD, options: { atomic: true } }],
  ['on a row, beside its data', 'records[1].atomic', 'move',
    { operation: 'create', records: [{ data: { title: 'A' } }, { atomic: true, data: {} }] }],
  ['on a row of a delete, which has no data', 'records[0].atomic', 'move',
    (id) => ({ operation: 'delete', records: [{ id, atomic: true }, { id: 'missing' }] })],
];

describe('[#47144] POST /data/:object/batch refuses an atomic it would not read', () => {
  it.each(MISPLACED)('%s: 400, naming the place and the repair, and nothing is written', async (_label, place, remedy, sentBody) => {
    const { batch, stored, keptId } = await boot();
    const before = await stored();
    expect(before).toHaveLength(1);

    const answer = await batch(typeof sentBody === 'function' ? sentBody(keptId) : sentBody);
    expect(answer.status).toBe(400);
    expect(answer.body).toMatchObject({ code: 'INVALID_REQUEST', object: NOTE.name });
    expect(answer.body.error).toContain(`${place} is not read there`);
    // Which repair is named is the caller's way out, so it is pinned; its wording is not.
    expect(answer.body.error).toMatch(new RegExp(`: ${remedy} it\\b`));
    expect(answer.body.error).toMatch(/\boptions\b/);
    expect(await stored()).toEqual(before);
  });

  it('moved to options as the sentence says, it rolls the good row back', async () => {
    const { batch, stored } = await boot();
    const before = await stored();
    const answer = await batch({ operation: 'create', records: GOOD_THEN_BAD, options: { atomic: true } });
    expect(answer.status).toBe(207);
    expect(answer.body).toMatchObject({ succeeded: 0, failed: 2 });
    expect(answer.body.results[0].errors[0].code).toBe('ROLLED_BACK');
    expect(await stored()).toEqual(before);
  });

  it('false beside operation and records names the run the door makes, so it is answered as before', async () => {
    const { batch, stored } = await boot();
    for (const options of [undefined, { atomic: false }]) {
      const answer = await batch({ operation: 'create', atomic: false, records: GOOD_THEN_BAD, ...(options ? { options } : {}) });
      expect(answer.status).toBe(207);
      expect(answer.body).toMatchObject({ succeeded: 1, failed: 1 });
    }
    expect(await stored()).toHaveLength(3);
  });

  it('a field of that name is data: written from a row that is the record, and from data', async () => {
    const { batch, stored } = await boot();
    for (const [operation, record] of [
      ['create', { title: 'A', atomic: true }],
      ['upsert', { title: 'B', atomic: true }],
      ['create', { data: { title: 'C', atomic: true } }],
    ] as const) {
      expect((await batch({ operation, records: [record] }, REACTOR.name)).status).toBe(200);
    }
    expect((await stored(REACTOR.name)).map((r) => [r.title, r.atomic]).sort()).toEqual([['A', true], ['B', true], ['C', true]]);
    // Beside `data` it is dropped, as every other field is there: not a request for a transaction.
    expect((await batch({ operation: 'create', records: [{ atomic: true, data: { title: 'D' } }] }, REACTOR.name)).status).toBe(200);
    // The request's own `atomic` is no field of any row, whatever the object declares.
    expect((await batch({ operation: 'create', atomic: true, records: [{ data: { title: 'E' } }] }, REACTOR.name)).status).toBe(400);
  });

  it('on a row that is the record of an object without the field, the engine still names it', async () => {
    const { batch, stored } = await boot();
    const answer = await batch({ operation: 'create', records: [{ title: 'A', atomic: true }] });
    expect(answer.status).toBe(207);
    expect(answer.body.results[0].errors[0].code).toBe('INVALID_FIELD');
    expect(await stored()).toHaveLength(1);
  });
});
