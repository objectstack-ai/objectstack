// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46215: in a short transaction the detail-row lock does not ask whether an
 * approval holds a master that the same transaction has just created, as long
 * as that transaction may not have written an approval request.
 *
 * Whether it may have is the transaction's own answer (`mayHaveWritten`, here
 * given by the test; `@objectstack/driver-turso` pins the real one, and
 * dogfood's `save-round-trips-remote-turso` the two together).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { APPROVALS_HOOK_PACKAGE, bindDetailRowLockHook } from './lifecycle-hooks.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const USER = { userId: 'u1', positions: [], permissions: [] } as any;
const REQUEST = 'sys_approval_request';
const text = (name: string) => ({ name, type: 'text' as const });
const id = { ...text('id'), primaryKey: true };

describe('a master created in the same short transaction (#46215)', () => {
  let engine: ObjectQL;

  beforeEach(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await engine.init();
    for (const def of [
      { name: 'sales_order', label: 'Order', fields: { id, note: text('note') } },
      { name: 'sales_order_line', label: 'Line', fields: { id, note: text('note'), master: { name: 'master', type: 'master_detail' as const, reference: 'sales_order' } } },
      SysApprovalRequest,
    ]) engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    await engine.insert('sales_order', { id: 'OLD' }, { context: SYSTEM } as any);
    // Bound twice, as when the flows change: the records are still noted once.
    bindDetailRowLockHook(engine as any);
    engine.unregisterHooksByPackage(APPROVALS_HOOK_PACKAGE);
    bindDetailRowLockHook(engine as any);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  /** What the transaction says of its writes; `undefined` for one that cannot say. */
  type Told = ((table: string) => boolean) | undefined;
  /** Create a master (unless `master` names one) and a line under it, and count the questions about the line. */
  async function lineUnder(told: Told, given: Record<string, unknown> | string = {}): Promise<{ reads: number; asked: string[] }> {
    const asked: string[] = [];
    let reads = 0;
    await engine.transaction(async (context: any) => {
      if (told) context.transaction.mayHaveWritten = (table: string) => { asked.push(table); return told(table); };
      const master = typeof given === 'string' ? given : (await engine.insert('sales_order', { note: 'new', ...given }, { context } as any) as any).id;
      const find = vi.spyOn(engine, 'find');
      await engine.insert('sales_order_line', { note: 'a', master }, { context } as any);
      reads = find.mock.calls.filter(([object]) => object === REQUEST).length;
      find.mockRestore();
    }, USER);
    return { reads, asked };
  }

  it('is not asked about when the transaction has written no request', async () => {
    expect(await lineUnder(() => false)).toEqual({ reads: 0, asked: [REQUEST] });
  });

  it('is asked about when the transaction may have written one, and when it cannot say', async () => {
    expect((await lineUnder((table) => table === REQUEST)).reads).toBe(1);
    expect((await lineUnder(undefined)).reads).toBe(1);
  });

  it('is asked about when the caller named its id, and so is a master that was there before', async () => {
    expect((await lineUnder(() => false, { id: 'NAMED' })).reads).toBe(1);
    expect((await lineUnder(() => false, 'OLD')).reads).toBe(1);
  });

  it('is asked about in the next transaction', async () => {
    let master = '';
    await engine.transaction(async (context: any) => {
      context.transaction.mayHaveWritten = () => false;
      master = (await engine.insert('sales_order', { note: 'new' }, { context } as any) as any).id;
    }, USER);
    expect((await lineUnder(() => false, master)).reads).toBe(1);
  });

  it('refuses the line once a hook has opened a request on the new master', async () => {
    let written = false;
    engine.registerHook('afterInsert', async (ctx: any) => {
      written = true;
      await engine.insert(REQUEST, {
        process_name: 'flow:review', object_name: 'sales_order', record_id: ctx.result.id, status: 'pending',
        flow_run_id: 'run_open', node_config_json: '{"lockRecord":true}',
      }, { context: { ...SYSTEM, transaction: ctx.transaction } } as any);
    }, { object: 'sales_order' });
    await expect(lineUnder(() => written)).rejects.toMatchObject({ code: 'RECORD_LOCKED' });
  });
});
