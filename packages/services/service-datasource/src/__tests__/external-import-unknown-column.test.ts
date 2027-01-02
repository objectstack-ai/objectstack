// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42847] `includeColumns` that names a column the remote table does not have.
 *
 * Before: the unknown name was ignored, so an import saved an object without
 * that column, or with no fields when every name was unknown.
 *
 * Now: the draft and the import refuse it `400` with the reason
 * `column_not_found`, name the columns, and save nothing. [#45994] A `rename` of
 * such a column is refused the same way.
 *
 * `@objectstack/driver-sql` resolves to its BUILT output here, as in
 * `external-dotted-table-name.test.ts`.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import '@objectstack/driver-sqlite-wasm'; // its first load is paid here, not inside a clocked case
import { ExternalDatasourceService } from '../external-datasource-service.js';

const DS = 'erp_db';
const opened: SqlDriver[] = [];
afterEach(async () => {
  while (opened.length) await opened.pop()!.getKnex().destroy();
});

/** A real SQLite table `orders (id, OrderNo, amount)` behind the real service. */
async function boot() {
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  } as never);
  opened.push(driver);
  await driver.getKnex().raw('create table orders (id integer primary key, OrderNo text, amount real)');
  const saved: Array<Record<string, unknown>> = [];
  const service = new ExternalDatasourceService({
    introspect: () => driver.introspectSchema(),
    getDatasource: async (name) => ({ name, schemaMode: 'external' }),
    getObject: async () => undefined,
    listObjects: async () => [],
    persistObject: async (_name, definition) => {
      saved.push(definition);
    },
  });
  return { service, saved };
}

describe('[#42847] includeColumns names a column the remote table does not have', () => {
  it.each([
    { what: 'every name is unknown', includeColumns: ['nope'], columns: ['nope'], said: "has no column 'nope'." },
    { what: 'one name is unknown', includeColumns: ['id', 'nope'], columns: ['nope'], said: "has no column 'nope'." },
    { what: 'two are, one of them sent twice', includeColumns: ['b', 'id', 'a', 'b'], columns: ['b', 'a'], said: "has no columns 'b', 'a'." },
    { what: 'the case differs', includeColumns: ['orderno'], columns: ['orderno'], said: "has no column 'orderno'." },
    { what: 'it is the field name, not the column name', includeColumns: ['order_no'], columns: ['order_no'], said: "has no column 'order_no'." },
  ])('refuses the draft and the import when $what', async ({ includeColumns, columns, said }) => {
    const { service, saved } = await boot();
    const refusal = {
      status: 400,
      message: `Remote table 'orders' on datasource 'erp_db' ${said}`,
      details: { reason: 'column_not_found', columns, hint: expect.stringContaining("Every column named in 'includeColumns' must be") },
    };
    await expect(service.generateObjectDraft(DS, 'orders', { includeColumns })).rejects.toMatchObject({
      code: 'EXTERNAL_DATASOURCE_ERROR',
      ...refusal,
    });
    await expect(service.importObject(DS, 'orders', { includeColumns })).rejects.toMatchObject({
      code: 'EXTERNAL_IMPORT_ERROR',
      ...refusal,
    });
    expect(saved).toEqual([]);
  });

  it.each([
    { what: 'one name is unknown', rename: { id: 'id', nope: 'x' }, columns: ['nope'], said: "has no column 'nope'." },
    { what: 'the case differs', rename: { orderno: 'number' }, columns: ['orderno'], said: "has no column 'orderno'." },
    { what: 'it is written the other way round', rename: { number: 'OrderNo' }, columns: ['number'], said: "has no column 'number'." },
  ] as Array<{ what: string; rename: Record<string, string>; columns: string[]; said: string }>)('[#45994] refuses a rename when $what', async ({ rename, columns, said }) => {
    const { service, saved } = await boot();
    const refusal = {
      status: 400,
      message: `Remote table 'orders' on datasource 'erp_db' ${said}`,
      details: { reason: 'column_not_found', columns, hint: expect.stringContaining("Every column named in 'rename' must be") },
    };
    await expect(service.generateObjectDraft(DS, 'orders', { rename })).rejects.toMatchObject({ code: 'EXTERNAL_DATASOURCE_ERROR', ...refusal });
    await expect(service.importObject(DS, 'orders', { rename })).rejects.toMatchObject({ code: 'EXTERNAL_IMPORT_ERROR', ...refusal });
    expect(saved).toEqual([]);
  });

  it.each([
    { what: 'a rename of a known column', opts: { rename: { OrderNo: 'number' } }, fields: ['id', 'number', 'amount'] },
    { what: 'a rename of a column that is left out', opts: { rename: { OrderNo: 'number' }, excludeColumns: ['OrderNo'] }, fields: ['id', 'amount'] },
    { what: 'known names', opts: { includeColumns: ['id', 'OrderNo'] }, fields: ['id', 'order_no'] },
    { what: 'a known name that is also excluded', opts: { includeColumns: ['id', 'amount'], excludeColumns: ['amount'] }, fields: ['id'] },
    { what: 'an unknown name to exclude', opts: { excludeColumns: ['nope'] }, fields: ['id', 'order_no', 'amount'] },
    { what: 'no list', opts: {}, fields: ['id', 'order_no', 'amount'] },
  ])('control: $what', async ({ opts, fields }) => {
    const { service, saved } = await boot();
    const draft = await service.generateObjectDraft(DS, 'orders', opts);
    expect(Object.keys(draft.definition.fields as object)).toEqual(fields);
    await service.importObject(DS, 'orders', opts);
    expect(saved.map((definition) => Object.keys(definition.fields as object))).toEqual([fields]);
  });
});
