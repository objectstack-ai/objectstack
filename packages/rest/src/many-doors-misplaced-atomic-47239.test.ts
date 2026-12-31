// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47239, ADR-0119 D4] `updateMany` and `deleteMany` read `atomic` in `options`
 * only. Written beside `records` or `ids`, or on a row, their body parse
 * stripped it without a word: a bad second row left the first one updated or
 * deleted for a caller who had asked for all or nothing.
 *
 * Real engine (`ObjectQL`), real protocol, real `RestServer` routes, SQLite:
 * "nothing changed" is read from the table. The `/batch` half is
 * `batch-misplaced-atomic-47144.test.ts`.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const title = { name: 'title', type: 'text' as const, required: true };
const NOTE = { name: 'ma_note', label: 'Note', fields: { title } };
/** An object with a real field of that name. */
const REACTOR = { name: 'ma_reactor', label: 'Reactor', fields: { title, atomic: { name: 'atomic', type: 'boolean' as const } } };

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
  while (liveEngines.length) {
    try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

type Body = Record<string, any>;
type Door = 'updateMany' | 'deleteMany';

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
  const protocol = new ObjectStackProtocolImplementation(engine as any);
  const rest = new RestServer(
    server as any, protocol as any, { api: { requireAuth: false } } as any,
    undefined, undefined, undefined, undefined,
    (async () => engine) as any,
  );
  (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
  rest.registerRoutes();
  const post = async (door: Door, body: unknown, object = NOTE.name) => {
    const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === `/api/v1/data/:object/${door}`);
    expect(route, door).toBeDefined();
    const res: any = {
      write: () => true, end: noop, header: () => res,
      status: (code: number) => { res._status = code; return res; },
      json: (json: any) => { res._json = json; return res; },
    };
    await route!.handler({ method: 'POST', params: { object }, query: {}, headers: {}, body } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
  const stored = async (object = NOTE.name) => (await engine.find(object, {})) as Array<Record<string, any>>;
  const { id } = (await engine.insert(NOTE.name, { title: 'KEPT' })) as { id: string };
  return { engine, protocol, post, stored, id };
}

/** A row the door can write, then one that names no record. */
const goodThenBad = (door: Door, id: string): Body => (door === 'updateMany'
  ? { records: [{ id, data: { title: 'CHANGED' } }, { id: 'missing', data: { title: 'CHANGED' } }] }
  : { ids: [id, 'missing'] });
const beside = (door: Door): string => `atomic beside \`${door === 'updateMany' ? 'records' : 'ids'}\``;

const DOORS: Door[] = ['updateMany', 'deleteMany'];
const TOP: Array<[label: string, remedy: 'move' | 'delete', extra: Body]> = [
  ['alone', 'move', { atomic: true }],
  ['with other options sent', 'move', { atomic: true, options: { continueOnError: true } }],
  ['not a boolean', 'move', { atomic: 'true' }],
  ['beside a well-placed one', 'delete', { atomic: true, options: { atomic: true } }],
  ['beside an options.atomic that says no', 'delete', { atomic: true, options: { atomic: false } }],
  ['false, against an atomic run', 'delete', { atomic: false, options: { atomic: true } }],
];

function expectRefused(answer: { status: number; body: any }, place: string, remedy: string): void {
  expect(answer.status).toBe(400);
  expect(answer.body).toMatchObject({ code: 'INVALID_REQUEST', object: NOTE.name });
  expect(answer.body.error).toContain(`${place} is not read there`);
  // Which repair is named is the caller's way out, so it is pinned; its wording is not.
  expect(answer.body.error).toMatch(new RegExp(`: ${remedy} it\\b`));
  // These doors have no `operation`: the refusal must not send the caller to one.
  expect(answer.body.error).not.toContain('operation');
}

describe.each(DOORS)('[#47239] POST /data/:object/%s refuses an atomic it would not read', (door) => {
  it.each(TOP)('beside the list, %s: 400, naming the place and the repair, and nothing changes', async (_label, remedy, extra) => {
    const { post, stored, id } = await boot();
    const before = await stored();
    expectRefused(await post(door, { ...goodThenBad(door, id), ...extra }), beside(door), remedy);
    expect(await stored()).toEqual(before);
  });

  it('moved to options as the sentence says, it rolls the good row back', async () => {
    const { post, stored, id } = await boot();
    const before = await stored();
    const answer = await post(door, { ...goodThenBad(door, id), options: { atomic: true } });
    expect(answer.status).toBe(207);
    expect(answer.body).toMatchObject({ succeeded: 0, failed: 2 });
    expect(answer.body.results[0].errors[0].code).toBe('ROLLED_BACK');
    expect(await stored()).toEqual(before);
  });

  it('false names the run the door makes, so it is answered as before', async () => {
    for (const options of [undefined, {}, { atomic: false }]) {
      const { post, id } = await boot();
      const answer = await post(door, { ...goodThenBad(door, id), atomic: false, ...(options ? { options } : {}) });
      expect(answer.status).toBe(207);
      expect(answer.body).toMatchObject({ succeeded: 1, failed: 1 });
    }
  });

  it('any other undeclared key is still dropped, beside a refused atomic too', async () => {
    const { post, protocol, id } = await boot();
    const seen: Body[] = [];
    const method = `${door}Data` as const;
    const real = protocol[method].bind(protocol) as (request: any) => Promise<any>;
    (protocol as any)[method] = (request: Body) => { seen.push(request); return real(request); };
    const forged = { ...goodThenBad(door, id), context: { isSystem: true }, options: { where: { id }, multi: true } };
    await post(door, { ...forged, atomic: true });
    await post(door, forged);
    expect(seen).toHaveLength(2);
    for (const request of seen) {
      expect(request.context).toEqual({ userId: 'test-user' });
      expect(request.options).not.toHaveProperty('where');
      expect(request.options).not.toHaveProperty('multi');
    }
  });

  it('a caller in process is refused the same way', async () => {
    const { protocol, stored, id } = await boot();
    const before = await stored();
    const request: any = { object: NOTE.name, ...goodThenBad(door, id), atomic: true };
    await expect(protocol[`${door}Data`](request)).rejects.toMatchObject({ code: 'INVALID_REQUEST', status: 400 });
    expect(await stored()).toEqual(before);
  });
});

describe('[#47239] an atomic on an updateMany row', () => {
  it.each([
    ['move', undefined],
    ['delete', { atomic: true }],
  ] as const)('is refused by its index (%s it), and nothing changes', async (remedy, options) => {
    const { post, stored, id } = await boot();
    const before = await stored();
    const { records } = goodThenBad('updateMany', id);
    const answer = await post('updateMany', { records: [records[0], { ...records[1], atomic: options ? false : true }], ...(options ? { options } : {}) });
    expectRefused(answer, 'records[1].atomic', remedy);
    expect(await stored()).toEqual(before);
  });

  it('is data where the door reads it, on an object that declares the field', async () => {
    const { engine, post, stored } = await boot();
    const { id } = (await engine.insert(REACTOR.name, { title: 'R' })) as { id: string };
    expect((await post('updateMany', { records: [{ id, data: { atomic: true } }] }, REACTOR.name)).status).toBe(200);
    expect((await stored(REACTOR.name))[0]).toMatchObject({ title: 'R', atomic: true });
    // Beside `data` it is dropped, as every other field is there: not a request for a transaction.
    expect((await post('updateMany', { records: [{ id, atomic: false, data: { title: 'S' } }], options: { atomic: true } }, REACTOR.name)).status).toBe(200);
    expect((await stored(REACTOR.name))[0]).toMatchObject({ title: 'S', atomic: true });
    // The request's own `atomic` is no field of any row, whatever the object declares.
    expect((await post('updateMany', { atomic: true, records: [{ id, data: { title: 'T' } }] }, REACTOR.name)).status).toBe(400);
  });
});
