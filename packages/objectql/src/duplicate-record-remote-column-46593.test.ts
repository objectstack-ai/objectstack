// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A duplicate in a table that is not ours names the object's field, not the
 * remote column (objectstack#46593). A key `order_no` is the field `id`, and a
 * form shows the refusal beside a field it has.
 */
import { describe, expect, it } from 'vitest';
import { DuplicateRecordError, envelopeUniqueViolation } from './duplicate-record-error';

const ORDERS = {
  name: 'erp_orders',
  external: { remoteName: 'orders', columnMap: { order_no: 'id', PLANT: 'plant', LINE: 'line' } },
  fields: { id: { type: 'text', label: 'Order No' }, plant: { type: 'text', label: 'Plant' }, line: { type: 'text', label: 'Line' }, title: { type: 'text', label: 'Title' } },
  indexes: [{ fields: ['plant', 'line'], unique: 'global' }],
};
const sqlite = (columns: string) =>
  Object.assign(new Error(`insert into \`orders\` (\`order_no\`) values (?) - UNIQUE constraint failed: ${columns}`), { code: 'SQLITE_CONSTRAINT_UNIQUE' });
const postgres = (columns: string) =>
  Object.assign(new Error('duplicate key value violates unique constraint "orders_pkey"'), { code: '23505', detail: `Key (${columns})=(x) already exists.` });
const refusal = (error: unknown, schema: unknown = ORDERS) => envelopeUniqueViolation(error, 'erp_orders', schema) as DuplicateRecordError;

describe('a duplicate in an external table', () => {
  it.each([['SQLite', sqlite('orders.order_no')], ['PostgreSQL', postgres('order_no')]])('%s: the key is the field id, by its label', (_, error) => {
    expect(refusal(error)).toMatchObject({ field: 'id', fieldLabel: 'Order No', endUserMessage: expect.stringContaining('Order No') });
  });

  it('a column that keeps its name is its own field', () => {
    expect(refusal(sqlite('orders.title'))).toMatchObject({ field: 'title', fieldLabel: 'Title' });
  });

  it('a unique index of several columns is matched by their fields', () => {
    const several = refusal(sqlite('orders.PLANT, orders.LINE'));
    expect(several.field).toBeUndefined();
    expect(several.endUserMessage).toMatch(/Plant.*Line/);
  });

  it("an object of the platform's own is read as before", () => {
    expect(refusal(sqlite('orders.order_no'), { ...ORDERS, external: undefined }).field).toBe('order_no');
  });
});
