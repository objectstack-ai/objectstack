// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46292] A write in a savepoint of its own (`requireTransaction: 'savepoint'`)
 * is still one of its batch: a parent's roll-up is recomputed once for all of
 * them, and a write that is undone takes no total of another write with it. On
 * the real protocol, engine and driver, at the doors that save many records in
 * one transaction.
 */

import { describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const SYSTEM = { isSystem: true };
const LINES = 25;

/** An order with lines and a task. An update of a line or a task that carries `unit` asks for a savepoint, if `strict`. */
async function boot(strict: boolean) {
  const engine = new ObjectQL() as any;
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
  engine.registerDriver(driver, true);
  await engine.init();
  const register = (name: string, fields: Record<string, unknown>) =>
    engine.registry.registerObject({ name, label: name, fields: { name: { type: 'text' }, ...fields } });
  register('s_order', { total: { type: 'summary', summaryOperations: { object: 's_line', field: 'amount', function: 'sum', relationshipField: 'parent' } } });
  register('s_line', { amount: { type: 'number' }, unit: { type: 'text' }, parent: { type: 'lookup', reference: 's_order' } });
  register('s_task', { unit: { type: 'text' } });
  register('s_note', {});
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  await engine.insert('s_order', { id: 'o', name: 'o' }, { context: SYSTEM });
  await engine.insert('s_task', { id: 't', name: 't' }, { context: SYSTEM });
  await engine.insert('s_line', Array.from({ length: LINES }, (_, i) => ({ id: `l${i}`, name: `l${i}`, amount: 1, parent: 'o' })), { context: SYSTEM });

  const seen = { refused: 0, total: undefined as number | undefined, orders: 0 };
  const asks = strict ? { requireTransaction: 'savepoint', transactionFields: ['unit'] } : {};
  engine.registerHook('afterUpdate', async () => { seen.orders += 1; }, { object: 's_order' });
  engine.registerHook('afterUpdate', async () => {}, { object: 's_line', ...asks });
  engine.registerHook('afterUpdate', async (ctx: any) => {
    seen.total = Number((await ctx.api.object('s_order').findOne({ where: { id: 'o' } })).total);
    throw new Error('refused by the hook');
  }, { object: 's_task', ...asks });
  // An app's hook: a new note moves a task, and the note is kept when that is refused.
  engine.registerHook('afterInsert', async (ctx: any) => {
    await ctx.api.object('s_task').update({ id: 't', unit: 'south' }).catch(() => { seen.refused += 1; });
  }, { object: 's_note' });

  const protocol = new ObjectStackProtocolImplementation(engine) as any;
  const noop = () => {};
  const http = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const rest = new RestServer(http as any, protocol, { api: { requireAuth: false } } as any,
    undefined, undefined, undefined, undefined, (async () => engine) as any);
  (rest as any).resolveExecCtx = async () => ({ userId: 'u1' });
  rest.registerRoutes();
  const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/batch')!;
  const post = async (operations: unknown[]) => {
    let status = 200;
    const res: any = { write: () => true, end: noop, header: () => res, status: (code: number) => { status = code; return res; }, json: () => res };
    await route.handler({ method: 'POST', params: {}, query: {}, headers: {}, body: { operations } } as any, res);
    return status;
  };
  const stored = async (object: string, id: string) => (await driver.find(object, { where: { id } } as never))[0] as Record<string, unknown>;
  return { protocol, post, stored, seen };
}

describe.each([true, false])('the roll-ups of a batch (updates in a savepoint: %s) (#46292)', (strict) => {
  it('POST /batch: a refused update in a hook takes no total of an earlier line with it', async () => {
    const { post, stored, seen } = await boot(strict);
    expect(await post([
      { object: 's_line', action: 'update', id: 'l0', data: { amount: 5 } },
      { object: 's_note', action: 'create', data: { name: 'n' } },
    ])).toBe(200);
    expect(seen).toMatchObject({ refused: 1, total: LINES + 4 });
    expect(Number((await stored('s_order', 'o')).total)).toBe(LINES + 4);
    expect((await stored('s_task', 't')).unit ?? null).toBe(strict ? null : 'south');
  });

  it('an atomic batch of lines of one order updates the order once', async () => {
    const { protocol, stored, seen } = await boot(strict);
    const records = Array.from({ length: LINES }, (_, i) => ({ id: `l${i}`, data: { amount: 2, unit: 'south' } }));
    const answer = await protocol.batchData({ object: 's_line', request: { operation: 'update', records, options: { atomic: true } }, context: SYSTEM });
    expect(answer.succeeded).toBe(LINES);
    expect(seen.orders).toBe(1);
    expect(Number((await stored('s_order', 'o')).total)).toBe(2 * LINES);
  });
});
