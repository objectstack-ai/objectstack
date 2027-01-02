// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48270] What a client reads when its delete is rolled back because a total it
 * moves lost its lock to another save: `409 LOCK_CONFLICT`, not the
 * `500 INTERNAL_ERROR` of a total that cannot be computed.
 *
 * Deleting a customer deletes its lines, and a line moves the total of its
 * order. A request over HTTP, through the record routes of `@objectstack/rest` and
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
const CUSTOMER = 'os48270h_customer';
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
  register(CUSTOMER, { title: { type: 'text' } });
  register(LINE, { amount: { type: 'number' }, customer: { type: 'master_detail', reference: CUSTOMER, deleteBehavior: 'cascade' }, order_id: { type: 'lookup', reference: ORDER } });
  await engine.syncSchemas();
  await driver.create(ORDER, { id: 'o1' });
  await driver.create(CUSTOMER, { id: 'c1' });
  await driver.create(LINE, { id: 'l1', amount: 1, customer: 'c1', order_id: 'o1' });
  await driver.update(ORDER, 'o1', { total: 1 } as never);
  for (const method of ['update', 'updateMany'] as const) {
    const write = (driver as any)[method].bind(driver);
    (driver as any)[method] = async (object: string, ...rest: unknown[]) => {
      if (object === ORDER && totalFails) throw totalFails;
      return write(object, ...rest);
    };
  }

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

const remove = async () => {
  const response = await fetch(`${base}/${CUSTOMER}/c1`, { method: 'DELETE' });
  return { status: response.status, body: await response.json() as Record<string, any> };
};
const stored = async () => [await engine.count(CUSTOMER), await engine.count(LINE), Number(((await engine.findOne(ORDER, { where: { id: 'o1' } } as never)) as { total: unknown }).total)];

describe('[#48270] a delete rolled back because a total lost its lock, over HTTP', () => {
  it('CONTROL a total that cannot be written for another reason answers 500 INTERNAL_ERROR', async () => {
    totalFails = new Error('the store refused the total');
    const refused = await remove();
    expect([refused.status, refused.body.code], JSON.stringify(refused.body)).toEqual([500, 'INTERNAL_ERROR']);
    expect(await stored()).toEqual([1, 1, 1]);
  });

  it('answers 409 LOCK_CONFLICT with nothing deleted, and is done when sent again', async () => {
    totalFails = Object.assign(new Error('lost'), { code: 'LOCK_CONFLICT', status: 409 });
    const refused = await remove();
    expect([refused.status, refused.body.code], JSON.stringify(refused.body)).toEqual([409, 'LOCK_CONFLICT']);
    expect(refused.body.error).toContain('Send it again.');
    expect(await stored()).toEqual([1, 1, 1]);
    totalFails = undefined;
    expect((await remove()).status).toBe(200);
    expect(await stored()).toEqual([0, 0, 0]);
  });
});
