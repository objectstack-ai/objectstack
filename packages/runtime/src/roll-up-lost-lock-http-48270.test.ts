// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48270] What a client reads when its save is rolled back because a total of
 * the save lost its lock to another one: `409 LOCK_CONFLICT`, not the
 * `500 INTERNAL_ERROR` of a total that cannot be computed.
 *
 * A request over HTTP, through the record routes of `@objectstack/rest` and
 * `ObjectQL`, to a real `SqlDriver` on SQLite. SQLite has one connection and no
 * lock to lose, so the driver's write of the total is made to fail as the
 * PostgreSQL and MySQL ones do. The real conflict is in
 * `hook-write-unit-real-driver-lock-order-48270.integration.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQL } from '@objectstack/objectql';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { RestServer } from '@objectstack/rest';

const ORDER = 'os48270h_order';
const LINE = 'os48270h_line';
const PACKAGE = 'com.objectstack.test.os48270h';
const QUIET = { debug() {}, info() {}, warn() {}, error() {} };

let engine: ObjectQL;
let server: HonoHttpServer;
let base: string;
/** What the driver's next writes of an order's total answer. */
let totalFails: Error | undefined;

beforeAll(async () => {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine = new ObjectQL({ logger: QUIET } as never);
  engine.registerDriver(driver as never, true);
  await engine.init();
  (engine as any).summaryRetryOptions = { sleep: async () => {}, backoffBaseMs: 0 };
  const register = (name: string, fields: Record<string, unknown>) => engine.registry.registerObject({ name, label: name, tenancy: { enabled: false }, fields } as never, PACKAGE);
  register(ORDER, { total: { type: 'summary', summaryOperations: { object: LINE, field: 'amount', function: 'sum', relationshipField: 'order_id' } } });
  register(LINE, { amount: { type: 'number' }, order_id: { type: 'lookup', reference: ORDER } });
  await engine.syncSchemas();
  // A hook that can refuse the write: the line and its totals are one transaction.
  engine.registerHook('afterUpdate', (async () => {}) as never, { object: LINE, packageId: PACKAGE, meta: { name: 'os48270h', object: LINE, events: ['afterUpdate'], onError: 'abort' } } as never);
  await driver.create(ORDER, { id: 'o1' });
  await driver.create(LINE, { id: 'l1', amount: 1, order_id: 'o1' });
  const update = driver.update.bind(driver);
  driver.update = (async (object: string, ...rest: [any, any, any]) => {
    if (object === ORDER && totalFails) throw totalFails;
    return update(object, ...rest);
  }) as never;

  server = new HonoHttpServer(0);
  const rest = new RestServer(server as never, new ObjectStackProtocolImplementation(engine as never) as never, { api: { requireAuth: false } } as never);
  (rest as any).resolveExecCtx = async () => ({ userId: 'u1', positions: [], permissions: [], posture: 'MEMBER' });
  rest.registerRoutes();
  await server.listen(0);
  base = `http://127.0.0.1:${server.getPort()}/api/v1/data`;
}, 60_000);

afterAll(async () => {
  await server?.close();
  await engine?.destroy();
});

const patch = async (amount: number) => {
  const response = await fetch(`${base}/${LINE}/l1`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ amount }) });
  return { status: response.status, body: await response.json() as Record<string, any> };
};
const stored = async () => Number(((await engine.findOne(LINE, { where: { id: 'l1' } } as never)) as { amount: unknown }).amount);

describe('[#48270] a save rolled back because a total lost its lock, over HTTP', () => {
  it('answers 409 LOCK_CONFLICT, stores nothing, and is stored when sent again', async () => {
    totalFails = Object.assign(new Error('lost'), { code: 'LOCK_CONFLICT', status: 409 });
    const refused = await patch(5);
    expect([refused.status, refused.body.code], JSON.stringify(refused.body)).toEqual([409, 'LOCK_CONFLICT']);
    expect(refused.body.error).toContain('Send it again.');
    expect(await stored()).toBe(1);
    totalFails = undefined;
    expect((await patch(5)).status).toBe(200);
    expect(await stored()).toBe(5);
  });

  it('CONTROL a total that cannot be written for another reason stays 500 INTERNAL_ERROR', async () => {
    totalFails = new Error('the store refused the total');
    const refused = await patch(9);
    totalFails = undefined;
    expect([refused.status, refused.body.code], JSON.stringify(refused.body)).toEqual([500, 'INTERNAL_ERROR']);
    expect(await stored()).toBe(5);
  });
});
