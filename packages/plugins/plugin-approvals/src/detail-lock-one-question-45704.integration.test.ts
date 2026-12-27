// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #45704: the detail-row lock asks once for the lines of one master in one save,
 * not once for each line, and refuses every write it refused before.
 *
 * Real ObjectQL engine over driver-sql (better-sqlite3 `:memory:`): how often
 * the hook runs, and on which transaction, is the engine's to say. The clock is
 * the test's own, so that an answer is as old as the case needs it to be.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { bindDetailRowLockHook } from './lifecycle-hooks.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const USER = { userId: 'u1', positions: [], permissions: [] } as any;
const REQUEST = 'sys_approval_request';

const text = (name: string) => ({ name, type: 'text' as const });
const id = { ...text('id'), primaryKey: true };
const status = { name: 'status', type: 'select' as const, options: ['open', 'done'].map((value) => ({ label: value, value })) };
const order = { name: 'sales_order', label: 'Order', fields: { id, status } };
/** Declares closed states, so the hold between two steps is asked for as well. */
const invoice = { name: 'invoice', label: 'Invoice', fields: { id, status }, closedStates: { status: ['done'] } };
const lineOf = (master: string) => ({
  name: `${master}_line`, label: 'Line',
  fields: { id, note: text('note'), master: { name: 'master', type: 'master_detail' as const, reference: master } },
});

describe('the lines of one master are asked about once in a save (#45704)', () => {
  let engine: ObjectQL;
  let driver: SqlDriver;
  let clock: number;

  beforeEach(async () => {
    engine = new ObjectQL();
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    engine.registerDriver(driver, true);
    await engine.init();
    for (const def of [order, invoice, lineOf('sales_order'), lineOf('invoice'), SysApprovalRequest]) {
      engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    }
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    for (const object of ['sales_order', 'invoice']) {
      for (const master of ['M1', 'M2']) await engine.insert(object, { id: master, status: 'open' }, { context: SYSTEM } as any);
    }
    bindDetailRowLockHook(engine as any);
    clock = 1_000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  const lines = (count: number, master = 'M1', prefix = 'L') =>
    Array.from({ length: count }, (_, i) => ({ id: `${prefix}${i}`, note: 'new', master }));
  const insert = (object: string, data: unknown, context: any = USER) => engine.insert(object, data as any, { context } as any);
  const change = (object: string, data: any, context: any = USER) => engine.update(object, data, { context } as any);
  const inTransaction = (body: (context: any) => Promise<unknown>, context: any = USER) =>
    engine.transaction((trx: any) => body(trx), context);
  const request = (master: string, extra: Record<string, unknown> = {}) => ({
    process_name: 'flow:review', object_name: 'sales_order', record_id: master, status: 'pending',
    flow_run_id: 'run_open', node_config_json: '{"lockRecord":true}', ...extra,
  });
  const refusalOf = async (write: Promise<unknown>) => write.then(() => undefined, (error: any) => error.code);
  /** The reads of the requests that `body` sends. */
  const readsOf = async (body: () => Promise<unknown>): Promise<number> => {
    const find = vi.spyOn(engine, 'find');
    await body();
    const reads = find.mock.calls.filter(([object]) => object === REQUEST).length;
    find.mockRestore();
    return reads;
  };

  it.each([['sales_order', 1], ['invoice', 2]])('300 lines of one %s: %i read(s) for a save, whatever its shape', async (master, reads) => {
    const object = `${master}_line`;
    expect(await readsOf(() => insert(object, lines(300))), 'insert, one call').toBe(reads);
    expect(await readsOf(() => engine.update(object, { note: 'changed' }, { where: { note: 'new' }, multi: true, context: USER } as any)), 'update by a filter').toBe(reads);
    expect(await readsOf(() => engine.delete(object, { where: { note: 'changed' }, multi: true, context: USER } as any)), 'delete by a filter').toBe(reads);
    expect(await readsOf(() => inTransaction(async (context) => {
      for (const line of lines(50)) await insert(object, line, context);
      for (const line of lines(50)) await change(object, { id: line.id, note: 'changed' }, context);
      for (const line of lines(50)) await engine.delete(object, { where: { id: line.id }, context } as any);
    })), 'one by one, in one transaction').toBe(reads);
  });

  it('an answer is not kept for the next call or the next transaction', async () => {
    expect(await readsOf(async () => {
      await insert('sales_order_line', lines(3, 'M1', 'a'));
      await insert('sales_order_line', lines(3, 'M1', 'b'));
      await inTransaction((context) => insert('sales_order_line', lines(3, 'M1', 'c'), context));
      await inTransaction((context) => insert('sales_order_line', lines(3, 'M1', 'd'), context));
    })).toBe(4);
  });

  it('an approval opened inside the transaction is met by the next line, and so is its end', async () => {
    const seen: unknown[] = [];
    await inTransaction(async (context) => {
      await insert('sales_order_line', { id: 'a', master: 'M1' }, context);
      const opened: any = await insert(REQUEST, request('M1'), { ...context, isSystem: true });
      seen.push(await refusalOf(insert('sales_order_line', { id: 'b', master: 'M1' }, context)));
      await change(REQUEST, { id: opened.id, status: 'approved' }, { ...context, isSystem: true });
      seen.push(await refusalOf(insert('sales_order_line', { id: 'c', master: 'M1' }, context)));
    });
    expect(seen).toEqual(['RECORD_LOCKED', undefined]);
  });

  it('an approval another server opens while the save runs is met by the first line written 250 ms later', async () => {
    // Written past this engine, so no hook of it hears of the request.
    const opened: any = await insert(REQUEST, request('M1', { status: 'recalled' }), SYSTEM);
    const met: string[] = [];
    engine.registerHook('beforeInsert', async (ctx: any) => {
      met.push(ctx.input.data.id);
      if (ctx.input.data.id === 'L1') await driver.update(REQUEST, opened.id, { status: 'pending' });
      clock += 50;
    }, { object: 'sales_order_line', priority: 900 });
    expect(await refusalOf(insert('sales_order_line', lines(300)))).toBe('RECORD_LOCKED');
    expect(met).toEqual(['L0', 'L1', 'L2', 'L3', 'L4']);
    expect(await engine.count('sales_order_line', { context: SYSTEM })).toBe(0);
  });

  it('a line that moves to another master is asked about under both', async () => {
    await insert('sales_order_line', lines(2));
    await insert(REQUEST, request('M2'), SYSTEM);
    await inTransaction(async (context) => {
      await change('sales_order_line', { id: 'L0', note: 'stays' }, context);
      expect(await refusalOf(change('sales_order_line', { id: 'L1', master: 'M2' }, context))).toBe('RECORD_LOCKED');
    });
  });

  it('the run that opened the approval asks once for its lines, and its answer does not serve another writer', async () => {
    await insert(REQUEST, request('M1'), SYSTEM);
    const run = { ...USER, flowRunId: 'run_open' };
    expect(await readsOf(() => insert('sales_order_line', lines(300, 'M1', 'r'), run))).toBe(1);
    await inTransaction(async (context) => {
      await insert('sales_order_line', { id: 'a', master: 'M1' }, { ...context, flowRunId: 'run_open' });
      expect(await refusalOf(insert('sales_order_line', { id: 'b', master: 'M1' }, context))).toBe('RECORD_LOCKED');
    });
  });
});
