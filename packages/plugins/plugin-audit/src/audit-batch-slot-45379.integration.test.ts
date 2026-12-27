// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45379] The engine's slot for an audit batch: writes made one after another
 * by one operation of another package (an unmanaged import) share the inserts
 * of their audit rows, and leave the rows that single inserts leave.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';

import { AUDIT_BATCH_SLOT, MAX_BATCH_ENTRIES } from './audit-batch-scope.js';
import { installAuditWriters } from './audit-writers.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { SysActivity, SysAuditLog } from './objects/index.js';

const PKG = 'com.objectstack.audit.test.batch-slot';
const OBJECT = 'bs_item';
const on = { context: { isSystem: true } } as any;

const booted: ObjectKernel[] = [];
afterEach(async () => {
  while (booted.length) await booted.pop()!.shutdown();
});

async function boot() {
  const kernel = new ObjectKernel({ logger: { level: 'silent' } });
  await kernel.use(new ObjectQLPlugin());
  await kernel.bootstrap();
  booted.push(kernel);
  const engine = kernel.getService<ObjectQL>('objectql');
  const driver = new SqliteWasmDriver({ filename: ':memory:' });
  await driver.connect();
  engine.registerDriver(driver, true);
  const item = { name: OBJECT, label: 'Item', fields: { name: { name: 'name', label: 'Name', type: 'text' } } };
  for (const o of [item, SysAuditLog, SysActivity]) engine.registry.registerObject(o as any, PKG);
  await engine.syncSchemas();
  await installDefaultOrganization(engine as never);
  installAuditWriters(engine, PKG);
  let inserts = 0;
  (driver as any).knex.on('query', (q: { sql: string }) => { if (/^insert into .?sys_audit_log/i.test(q.sql)) inserts += 1; });
  const save = async (count: number) => {
    for (let i = 0; i < count; i++) await engine.insert(OBJECT, { id: `i${i}`, name: `Item ${i}` }, on);
  };
  const batch = (engine as any)[AUDIT_BATCH_SLOT] as (writes: () => Promise<void>) => Promise<void>;
  /** What the ledger says, without what is a new value on every insert: the keys and the times. */
  const ledger = async () => ((await engine.find('sys_audit_log', { orderBy: [{ field: 'created_at', order: 'asc' }, { field: 'id', order: 'asc' }], limit: 5000 }, on)) as any[])
    .map(({ id: _id, created_at: _created, updated_at: _updated, ...row }) => JSON.parse(JSON.stringify(row).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'a time')));
  return { engine, save, batch, ledger, inserts: () => inserts };
}

describe('the audit batch slot (#45379)', () => {
  it('writes the rows of twenty saves together, equal to those of twenty single inserts and in their order', async () => {
    const alone = await boot();
    await alone.save(20);
    expect(alone.inserts()).toBe(20);

    const together = await boot();
    const started = Date.now();
    await together.batch(() => together.save(20));
    // One insert at the end, and one more for each full second that passed.
    expect(together.inserts()).toBeLessThanOrEqual(1 + Math.floor((Date.now() - started) / 1000));
    const held = await together.ledger();
    expect(held.map((row) => row.record_id)).toEqual(Array.from({ length: 20 }, (_, i) => `i${i}`));
    // Single inserts of one millisecond are read back in any order.
    const byRecord = (rows: any[]) => [...rows].sort((a, b) => String(a.record_id).localeCompare(String(b.record_id)));
    expect(byRecord(held)).toEqual(byRecord(await alone.ledger()));
  });

  it('writes what it holds when the operation is refused, and passes the refusal on', async () => {
    const { save, batch, ledger } = await boot();
    await expect(batch(async () => { await save(3); throw new Error('refused'); })).rejects.toThrow('refused');
    expect(await ledger()).toHaveLength(3);
  });

  it('holds no more writes than an insert of several rows does', async () => {
    const { save, batch, inserts } = await boot();
    await batch(() => save(MAX_BATCH_ENTRIES + 1));
    expect(inserts()).toBeGreaterThanOrEqual(2);
  });
});
