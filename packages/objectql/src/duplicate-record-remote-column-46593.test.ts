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

describe("[#47219] a duplicate in a `unique: 'company'` key, which the store names by its index", () => {
  const ORG = { organization_id: { type: 'text' }, owning_company_id: { type: 'text' } };
  const BILL = {
    name: 'bill',
    fields: { ...ORG, no: { type: 'text', label: 'Number', unique: 'company' }, year: { type: 'text', label: 'Year' } },
    indexes: [
      { fields: ['year', 'no'], unique: 'company' }, { name: 'one_per_company', fields: ['owning_company_id'], unique: 'company' },
      { name: 'once', fields: ['year'], unique: 'organization' },
    ],
  };
  const named = (index: string, schema: unknown = BILL, object = 'bill') =>
    envelopeUniqueViolation(Object.assign(new Error(`UNIQUE constraint failed: index '${index}'`), { code: 'SQLITE_CONSTRAINT_UNIQUE' }), object, schema) as DuplicateRecordError;

  it('names the one field, by its label', () => {
    expect(named('uniq_bill_organization_id_owning_company_id_no')).toMatchObject({ field: 'no', fieldLabel: 'Number', endUserMessage: 'A record with this Number already exists' });
  });

  it('names the fields of a key of two in the sentence, and none on `field`', () => {
    const two = named('uniq_bill_organization_id_owning_company_id_year_no');
    expect(two.field).toBeUndefined();
    expect(two.endUserMessage).toMatch(/Year.*Number/);
  });

  it('names the company only where the key lists nothing else', () => {
    expect(named('one_per_company').field).toBe('owning_company_id');
  });

  it.each<[string, DuplicateRecordError]>([
    ['an index that is not declared', named('uniq_bill_no')],
    ['a declared index of another scope', named('once')],
    ['an index of another object', named('uniq_bill_organization_id_owning_company_id_no', { ...BILL, name: 'note' }, 'note')],
    ['an external table', named('uniq_bill_organization_id_owning_company_id_no', { ...BILL, external: { remoteName: 'bills' } })],
  ])('%s names nothing', (_, error) => {
    expect(error).toMatchObject({ field: undefined, endUserMessage: 'A record with this value already exists' });
  });
});
