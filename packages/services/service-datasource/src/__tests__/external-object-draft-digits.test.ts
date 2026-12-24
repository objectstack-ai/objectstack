// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a draft says about its columns as DATA, for a caller that builds on it
 * (the Studio sync wizard, objectstack#32064): the primary key, and the digits
 * of a number.
 */

import '@objectstack/driver-sql'; // its first load is paid here, not inside a clocked case
import { describe, expect, it } from 'vitest';
import type { IntrospectedColumn, IntrospectedSchema } from '@objectstack/spec/contracts';
import { ObjectSchema } from '@objectstack/spec/data';
import { ExternalDatasourceService } from '../external-datasource-service.js';

const column = (name: string, type: string, more: Partial<IntrospectedColumn> = {}): IntrospectedColumn =>
  ({ name, type, nullable: true, primaryKey: false, ...more });

const draftOf = (columns: IntrospectedColumn[], opts = {}, dialect: string | undefined = 'postgres') =>
  new ExternalDatasourceService({
    introspect: async () => ({ dialect, tables: { orders: { name: 'orders', indexes: [], columns } } }) as unknown as IntrospectedSchema,
    getDatasource: async (name: string) => ({ name, schemaMode: 'external' }) as never,
    listObjects: async () => [],
  } as never).generateObjectDraft('shop', 'orders', opts);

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

describe('the draft keeps the digits a column declares', () => {
  it('reads them beside the type or inside it, and says nothing where there are none', async () => {
    const draft = await draftOf([
      column('beside', 'numeric', { numericPrecision: 12, numericScale: 2 }),
      column('inside', 'decimal(10, 4)'),
      column('undeclared', 'numeric'),
      column('tens', 'numeric', { numericPrecision: 5, numericScale: -1 }),
      column('whole', 'bigint'),
      column('float', 'double precision'),
      column('title', 'varchar(40)'),
    ]);
    const digits = Object.fromEntries(
      Object.entries(draft.definition.fields as Record<string, Record<string, unknown>>)
        .map(([name, f]) => [name, [f.precision, f.scale]]),
    );
    expect(digits).toEqual({
      beside: [12, 2],
      inside: [10, 4],
      undeclared: [undefined, undefined],
      // A field declares no negative scale.
      tens: [undefined, undefined],
      whole: [undefined, 0],
      float: [undefined, undefined],
      title: [undefined, undefined],
    });
    expect(ObjectSchema.safeParse(draft.definition).success).toBe(true);
    expect(draft.source).toContain('precision: 12, scale: 2 }');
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

  it('and nothing on SQLite, whose integers all hold 64 bits', async () => {
    expect(await draftOf(columns, {}, 'sqlite')).not.toHaveProperty('lowest');
  });
});
