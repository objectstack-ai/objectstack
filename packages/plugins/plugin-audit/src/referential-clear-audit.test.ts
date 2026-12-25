// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ruling record 8033782226] A delete empties the `set_null` links that point
 * at the record, without asking the person for a right on the record that holds
 * the link. The ledger row of that record names the person, holds the link as
 * it was, and says that a delete emptied it: `metadata.event`. A real engine and
 * the real `installAuditWriters`.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { installAuditWriters } from './audit-writers.js';
import { singlePostureDefaultOrganization } from './__tests__/single-posture-tenancy.js';

const fields = (types: Record<string, string | Record<string, unknown>>) => Object.fromEntries(
  Object.entries({ id: { type: 'text', primaryKey: true }, ...types })
    .map(([name, type]) => [name, { name, label: name, ...(typeof type === 'string' ? { type } : type) }]),
);
const object = (name: string, types: Record<string, string | Record<string, unknown>>) =>
  ({ name, label: name, tenancy: { enabled: false }, enable: { activities: false }, fields: fields(types) });

const OBJECTS = [
  object('sys_audit_log', {
    action: 'text', user_id: 'text', object_name: 'text', record_id: 'text', old_value: 'textarea',
    new_value: 'textarea', tenant_id: 'text', actor: 'text', metadata: 'textarea',
  }),
  object('sales_line', { name: 'text' }),
  object('purchase_line', { note: 'text', sales_line: { type: 'lookup', reference: 'sales_line' } }),
  object('purchase_note', { note: 'text' }),
];

let engine: ObjectQL;
afterEach(() => engine.destroy());

const PERSON = { context: { userId: 'usr_sales' } } as never;
const update = async (record: string) => {
  const rows = await engine.find('sys_audit_log', { where: { record_id: record, action: 'update' }, context: { isSystem: true } } as never) as any[];
  expect(rows).toHaveLength(1);
  return rows[0];
};

describe('the ledger row of a link a delete emptied', () => {
  it('says that a delete did it; an edit by hand and a write a hook makes meanwhile do not', async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqliteWasmDriver({ filename: ':memory:' }) as never, true);
    await engine.init();
    for (const o of OBJECTS) engine.registry.registerObject(o as never, 'test');
    await engine.syncSchemas();
    installAuditWriters(engine as never, 'test.audit', { getDefaultOrganizationId: singlePostureDefaultOrganization });
    for (const id of ['s1', 's2']) await engine.insert('sales_line', { id, name: id }, PERSON);
    for (const [id, sales_line] of [['p1', 's1'], ['p2', 's2']]) await engine.insert('purchase_line', { id, note: 'kept', sales_line }, PERSON);
    await engine.insert('purchase_note', { id: 'n1', note: 'as it was' }, PERSON);
    engine.registerHook('beforeUpdate', async (ctx: any) => {
      if (ctx.referentialFieldClear) await ctx.api.object('purchase_note').update({ id: 'n1', note: 'line gone' });
    }, { object: 'purchase_line' });

    await engine.delete('sales_line', { where: { id: 's1' }, context: { userId: 'usr_sales' } } as never);
    await engine.update('purchase_line', { id: 'p2', sales_line: null }, PERSON);

    const cleared = await update('p1');
    expect(cleared.user_id).toBe('usr_sales');
    expect(JSON.parse(cleared.old_value)).toMatchObject({ sales_line: 's1' });
    // Neither the deleted record nor its object: `metadata` is served without
    // the reader's field rules.
    expect(JSON.parse(cleared.metadata)).toEqual({ event: 'record.reference_cleared' });
    expect((await update('p2')).metadata ?? null).toBe(null);
    expect((await update('n1')).metadata ?? null).toBe(null);
  });
});
