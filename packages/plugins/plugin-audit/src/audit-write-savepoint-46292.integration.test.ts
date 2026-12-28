// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D2] A write that is undone alone, in the savepoint a hook asked for,
 * leaves no audit and no activity row, also when the caller commits. The rows of
 * the caller's other writes are stored.
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';

import { AuditPlugin } from './audit-plugin.js';
import { singlePostureTenancy } from './__tests__/single-posture-tenancy.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const STOCK = 'aws_stock';
const PACKAGE = 'com.objectstack.audit.test.write-savepoint';
const context = { isSystem: true } as const;
const LEDGERS = ['sys_audit_log', 'sys_activity'];

describe('[ADR-0172] the audit rows of a write undone in its savepoint', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(singlePostureTenancy());
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();
    engine = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    engine.registry.registerObject({
      name: STOCK, label: 'Stock',
      fields: { name: { name: 'name', label: 'Name', type: 'text' as const }, qty: { name: 'qty', label: 'Quantity', type: 'number' as const } },
    } as any, PACKAGE);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    // Late, so that the audit writer has written the rows by the time it refuses.
    engine.registerHook('afterUpdate', (async (ctx: any) => { if (ctx.result?.qty === -1) throw new Error('refused'); }) as never,
      { object: STOCK, packageId: PACKAGE, priority: 100_000, requireTransaction: 'savepoint' } as never);
  }, 60_000);
  afterAll(async () => { await kernel?.shutdown?.(); });

  beforeEach(async () => {
    await engine.delete(STOCK, { where: { id: { $ne: '' } }, multi: true, context } as never);
    for (const id of ['s1', 's2', 's3']) await engine.insert(STOCK, { id, name: `Stock ${id}`, qty: 10 }, { context } as never);
    for (const ledger of LEDGERS) await engine.delete(ledger, { where: { id: { $ne: '' } }, multi: true, context } as never);
  });

  const recordsIn = async (ledger: string) =>
    ((await engine.find(ledger, { context } as never)) as Array<Record<string, unknown>>).map((row) => row.record_id).sort();

  const doors: Record<string, (tx: any) => Promise<unknown>> = {
    'one update': (tx) => engine.update(STOCK, { qty: -1 }, { where: { id: 's2' }, context: tx } as never),
    'a list of updates, the last refused': (tx) => engine.updateEach(STOCK, [
      { where: { id: 's2' }, data: { qty: 3 } }, { where: { id: 's3' }, data: { qty: -1 } },
    ] as never, { context: tx } as never),
  };
  it.each(Object.keys(doors))('%s', async (door) => {
    await engine.transaction(async (tx: any) => {
      await engine.update(STOCK, { qty: 1 }, { where: { id: 's1' }, context: tx } as never);
      await expect(doors[door]!(tx)).rejects.toThrow('refused');
      await engine.update(STOCK, { qty: 2 }, { where: { id: 's1' }, context: tx } as never);
    }, context as never);
    for (const ledger of LEDGERS) expect(await recordsIn(ledger), ledger).toEqual(['s1', 's1']);
    const stock = (await engine.find(STOCK, { context } as never)) as Array<Record<string, unknown>>;
    expect(Object.fromEntries(stock.map((row) => [row.id, row.qty]))).toEqual({ s1: 2, s2: 10, s3: 10 });
  });
});
