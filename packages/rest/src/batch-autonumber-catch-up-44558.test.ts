// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44558] A document with its lines saves although its number counter is
 * behind the stored numbers, on the real route, engine, protocol and SQL
 * driver.
 *
 * An import that keeps its numbers leaves the counter behind. `POST /batch`
 * saves in a transaction, where nothing repaired it, so every try answered 409
 * and named a number nobody typed. So did a single insert on an object with an
 * after hook that can abort, because that save runs in a transaction too. The
 * driver's half, on every dialect, is driver-sql's
 * `sql-driver-44558-autonumber-in-transaction.test.ts`.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const INVOICE = {
  name: 'c_invoice',
  label: 'Invoice',
  fields: { title: { type: 'text' }, code: { type: 'autonumber', format: 'INV-{0000}', unique: true } },
};
const LINE = {
  name: 'c_line',
  label: 'Line',
  fields: { invoice: { type: 'master_detail', reference: 'c_invoice', deleteBehavior: 'cascade' }, amount: { type: 'number' } },
};
const SYSTEM = { context: { isSystem: true } };

const open: any[] = [];
afterEach(async () => {
  while (open.length) await open.pop().disconnect();
});

/** The counter at 1, the numbers 2 to 6 stored by a path that does not move it. */
async function rig() {
  const engine = new ObjectQL() as any;
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any) as any;
  open.push(driver);
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of [INVOICE, LINE]) engine.registry.registerObject(object);
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  await engine.insert('c_invoice', { title: 'first' }, SYSTEM);
  await driver.knex('c_invoice').insert([2, 3, 4, 5, 6].map((n) => ({
    id: `i${n}`, organization_id: DEFAULT_ORGANIZATION_ID, title: 'imported', code: `INV-000${n}`,
  })));

  const noop = () => {};
  const http = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const rest = new RestServer(
    http as any, new ObjectStackProtocolImplementation(engine) as any, { api: { requireAuth: false } } as any,
    undefined, undefined, undefined, undefined, (async () => engine) as any,
  );
  (rest as any).resolveExecCtx = async () => ({ userId: 'u1' });
  rest.registerRoutes();
  const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/batch')!;
  const batch = async (operations: unknown[]) => {
    const answer: { status: number; body: any } = { status: 200, body: undefined };
    const res: any = {
      write: () => true, end: noop, header: () => res,
      status: (status: number) => { answer.status = status; return res; },
      json: (body: unknown) => { answer.body = body; return res; },
    };
    await route.handler({ method: 'POST', params: {}, query: {}, headers: {}, body: { operations } } as any, res);
    return answer;
  };
  return { engine, batch };
}

describe('[#44558] a number counter behind the stored numbers', () => {
  it('POST /batch saves a document with its lines at the first try, and again', async () => {
    const { engine, batch } = await rig();
    const document = [
      { object: 'c_invoice', action: 'create', data: { title: 'with lines' } },
      { object: 'c_line', action: 'create', data: { invoice: { $ref: 0 }, amount: 1 } },
      { object: 'c_line', action: 'create', data: { invoice: { $ref: 0 }, amount: 2 } },
    ];
    expect((await batch(document)).status).toBe(200);
    expect((await batch(document)).status).toBe(200);
    const saved = await engine.find('c_invoice', { where: { title: 'with lines' }, orderBy: [{ field: 'code', order: 'asc' }] }, SYSTEM);
    expect(saved.map((r: any) => r.code)).toEqual(['INV-0007', 'INV-0008']);
    expect(await engine.count('c_line', {}, SYSTEM)).toBe(4);
  });

  it('a single insert saves on an object whose after hook can abort', async () => {
    const { engine } = await rig();
    engine.registerHook('afterInsert', async () => {}, { object: 'c_invoice', meta: { name: 'can_abort' } });
    expect((await engine.insert('c_invoice', { title: 'hooked' }, SYSTEM)).code).toBe('INV-0007');
  });

  it('engine.transaction saves one row and then several', async () => {
    const { engine } = await rig();
    const codes = await engine.transaction(async (context: any) => {
      const as = { context: { ...SYSTEM.context, ...context } };
      const one = await engine.insert('c_invoice', { title: 'a' }, as);
      const more = await engine.insert('c_invoice', [{ title: 'b' }, { title: 'c' }], as);
      return [one, ...more].map((r: any) => r.code);
    });
    expect(codes).toEqual(['INV-0007', 'INV-0008', 'INV-0009']);
  });
});
