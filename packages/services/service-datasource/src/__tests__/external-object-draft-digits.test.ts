// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a draft says about its columns as DATA, for a caller that builds on it
 * (the Studio sync wizard, objectstack#32064): the primary key, the digits of a
 * number and how low an integer goes. The digits stay out of the drafted object:
 * a field that declares them refuses a longer value. An import stores them
 * (`external-import-digits-45055.test.ts`).
 */

import '@objectstack/driver-sql'; // its first load is paid here, not inside a clocked case
import { describe, expect, it } from 'vitest';
import type { IntrospectedColumn, IntrospectedSchema } from '@objectstack/spec/contracts';
import { ObjectSchema } from '@objectstack/spec/data';
import { ExternalDatasourceService } from '../external-datasource-service.js';

const column = (name: string, type: string, more: Partial<IntrospectedColumn> = {}): IntrospectedColumn =>
  ({ name, type, nullable: true, primaryKey: false, ...more });

const serviceOver = (columns: IntrospectedColumn[], dialect: string | undefined, more = {}) =>
  new ExternalDatasourceService({
    introspect: async () => ({ dialect, tables: { orders: { name: 'orders', indexes: [], columns } } }) as unknown as IntrospectedSchema,
    getDatasource: async (name: string) => ({ name, schemaMode: 'external' }) as never,
    listObjects: async () => [],
    ...more,
  } as never);
const draftOf = (columns: IntrospectedColumn[], opts = {}, dialect: string | undefined = 'postgres') =>
  serviceOver(columns, dialect).generateObjectDraft('shop', 'orders', opts);

describe('the draft names the primary key as data', () => {
  it('by field name, also where the column is renamed', async () => {
    const columns = [column('OrderId', 'bigint', { primaryKey: true }), column('note', 'text')];
    expect((await draftOf(columns)).primaryKey).toEqual(['order_id']);
    expect((await draftOf(columns, { rename: { OrderId: 'remote_id' } })).primaryKey).toEqual(['remote_id']);
  });

  it('every reported column of a composite key, and none for a table without one', async () => {
    const pair = [column('a', 'text', { primaryKey: true }), column('b', 'text', { primaryKey: true })];
    expect((await draftOf(pair)).primaryKey).toEqual(['a', 'b']);
    expect((await draftOf([column('a', 'text')])).primaryKey).toEqual([]);
  });
});

describe('the draft says the digits a column declares, beside the object', () => {
  const amount = [column('amount', 'numeric', { numericPrecision: 12, numericScale: 2 }), column('qty', 'integer')];

  it('reads them beside the type or inside it, and says nothing where there are none', async () => {
    const draft = await draftOf([
      column('beside', 'numeric', { numericPrecision: 12, numericScale: 2 }),
      column('inside', 'decimal(10, 4)'),
      column('undeclared', 'numeric'),
      column('tens', 'numeric', { numericPrecision: 5, numericScale: -1 }),
      column('fine', 'numeric', { numericPrecision: 200, numericScale: 100 }),
      column('finer', 'numeric', { numericPrecision: 200, numericScale: 101 }),
      column('whole', 'bigint'),
      column('float', 'double precision'),
      column('title', 'varchar(40)'),
    ]);
    // A field declares no negative scale, and none above 100.
    expect(draft.digits).toEqual({
      beside: { precision: 12, scale: 2 }, inside: { precision: 10, scale: 4 }, fine: { precision: 200, scale: 100 }, whole: { scale: 0 },
    });
  });

  it('in a form a field can declare', async () => {
    const draft = await draftOf([column('fine', 'numeric', { numericPrecision: 200, numericScale: 100 })]);
    const parsed = (scale: number) => ObjectSchema.safeParse({ ...draft.definition, fields: { fine: { type: 'number', precision: 200, scale } } }).success;
    expect([parsed(draft.digits!.fine!.scale), parsed(101)]).toEqual([true, false]);
  });

  it('and leaves them out of the definition and of its source, while an import stores them', async () => {
    const draft = await draftOf(amount);
    expect(draft.definition.fields).toEqual({ amount: { type: 'number', label: 'Amount' }, qty: { type: 'number', label: 'Qty' } });
    expect(draft.source).not.toMatch(/precision|scale/);
    const saved: Array<Record<string, unknown>> = [];
    await serviceOver(amount, 'postgres', { getObject: async () => undefined, persistObject: async (_: string, definition: Record<string, unknown>) => { saved.push(definition); } })
      .importObject('shop', 'orders', { writable: true });
    expect(saved.map((o) => o.fields)).toEqual([
      { amount: { type: 'number', label: 'Amount', precision: 12, scale: 2 }, qty: { type: 'number', label: 'Qty', scale: 0 } },
    ]);
  });

  it('and none at all where no column declares any', async () => {
    expect(await draftOf([column('title', 'text')])).not.toHaveProperty('digits');
  });
});

describe('the draft says how low a narrow integer column goes', () => {
  const columns = [
    column('RegionNo', 'smallint'), column('id', 'integer'), column('big', 'bigint'), column('price', 'numeric', { numericPrecision: 12, numericScale: 2 }),
    column('span', 'interval'),
  ];

  it('by field name, on a dialect whose integers have a size', async () => {
    expect((await draftOf(columns)).lowest).toEqual({ region_no: -32768, id: -2147483648 });
    expect(await draftOf([column('big', 'bigint')])).not.toHaveProperty('lowest');
  });

  it.each(['sqlite', 'snowflake', 'bigquery', 'oracle', 'unknown'])('and nothing on %s, whose integers may hold more', async (dialect) => {
    expect(await draftOf(columns, {}, dialect)).not.toHaveProperty('lowest');
  });
});
