// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46292] The engine's calls of one batch find one `currentBatch()`, so a limit
 * on what a call may do can be one for the batch. On the real protocol, engine
 * and driver, at each door that saves its records one after another. The test
 * reads the batch where its reader will: in a hook of the write.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { currentBatch } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const NOTE = { name: 'c_note', label: 'Note', fields: { name: { type: 'text' }, mark: { type: 'text' } } };
const SYSTEM = { isSystem: true };

let protocol: any;
let route: any;
let seen: Array<[event: string, name: string, batch: object | undefined]>;

beforeEach(async () => {
  const engine = new ObjectQL() as any;
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any), true);
  await engine.init();
  engine.registry.registerObject(NOTE);
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  for (const id of ['n1', 'n2']) await engine.insert('c_note', { id, name: id }, { context: SYSTEM });
  // A save of two like records in one statement would be one call already.
  engine.rowsSavedTogether = undefined;
  seen = [];
  for (const event of ['afterInsert', 'afterUpdate']) {
    engine.registerHook(event, async (ctx: any) => { seen.push([event, String(ctx.result?.name), currentBatch()]); }, { object: 'c_note' });
  }

  protocol = new ObjectStackProtocolImplementation(engine);
  const noop = () => {};
  const http = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const rest = new RestServer(http as any, protocol, { api: { requireAuth: false } } as any,
    undefined, undefined, undefined, undefined, (async () => engine) as any);
  (rest as any).resolveExecCtx = async () => ({ userId: 'u1' });
  rest.registerRoutes();
  route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/batch')!;
});

const crossObject = async (operations: unknown[]) => {
  const answer = { status: 200, body: undefined as any };
  const res: any = {
    write: () => true, end: () => {}, header: () => res,
    status: (code: number) => { answer.status = code; return res; },
    json: (body: unknown) => { answer.body = body; return res; },
  };
  await route.handler({ method: 'POST', params: {}, query: {}, headers: {}, body: { operations } } as any, res);
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
};
const batch = (operation: string, atomic: boolean, records: unknown[]) =>
  protocol.batchData({ object: 'c_note', request: { operation, records, options: { atomic } }, context: SYSTEM });

const DOORS: Array<[string, () => Promise<unknown>, string[]]> = [
  ...[true, false].flatMap((atomic): Array<[string, () => Promise<unknown>, string[]]> => [
    [`creates, atomic ${atomic}`, () => batch('create', atomic, [{ data: { name: 'a' } }, { data: { name: 'b' } }]), ['afterInsert a', 'afterInsert b']],
    [`updates, atomic ${atomic}`, () => batch('update', atomic, [{ id: 'n1', data: { mark: 'x' } }, { id: 'n2', data: { mark: 'x' } }]), ['afterUpdate n1', 'afterUpdate n2']],
    [`an upsert of both kinds, atomic ${atomic}`, () => batch('upsert', atomic, [{ data: { name: 'a' } }, { id: 'n2', data: { mark: 'x' } }]), ['afterInsert a', 'afterUpdate n2']],
    [`updateMany, atomic ${atomic}`, () => protocol.updateManyData({
      object: 'c_note', records: [{ id: 'n1', data: { mark: 'x' } }, { id: 'n2', data: { mark: 'x' } }], options: { atomic }, context: SYSTEM,
    }), ['afterUpdate n1', 'afterUpdate n2']],
  ]),
  ['the batch across objects', () => crossObject([
    { object: 'c_note', action: 'create', data: { name: 'a' } },
    { object: 'c_note', action: 'update', id: 'n2', data: { mark: 'x' } },
  ]), ['afterInsert a', 'afterUpdate n2']],
];

describe('the calls of one batch find one batch (#46292)', () => {
  it.each(DOORS)('%s', async (_door, save, writes) => {
    await save();
    expect(seen.map(([event, name]) => `${event} ${name}`)).toEqual(writes);
    expect(seen[0]![2]).toBeTypeOf('object');
    expect(seen[1]![2]).toBe(seen[0]![2]);

    const first = seen[0]![2];
    seen = [];
    await batch('update', false, [{ id: 'n1', data: { mark: 'y' } }]);
    expect(seen[0]![2]).toBeTypeOf('object');
    expect(seen[0]![2]).not.toBe(first);
  });

  it('a save of one record is no batch', async () => {
    await protocol.createData({ object: 'c_note', data: { name: 'a' }, context: SYSTEM });
    expect(seen).toEqual([['afterInsert', 'a', undefined]]);
  });
});
