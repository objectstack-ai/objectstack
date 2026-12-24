// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44000] An import never changes which data an existing object reads.
 *
 * `importObject` saved under the object name without looking at what held it.
 * Importing `Sales.Customers` after `dbo.Customers` therefore answered
 * "created" twice and left one object, reading the second table. The same went
 * for one table name on two datasources, for two tables whose names derive to
 * one object name, and for a table over an object the platform stores itself,
 * whose records could then not be read.
 *
 * The listings have the shapes the SQL driver gives: `dbo.Customers` on SQL
 * Server, the bare name plus `ownSchema` on PostgreSQL and MySQL, the bare name
 * alone on SQLite.
 */

import { describe, expect, it } from 'vitest';
// The service source loads the driver on demand: pay that load at collection, not inside a clocked case.
import '@objectstack/driver-sql';
import type { IntrospectedSchema, IntrospectedTable } from '@objectstack/spec/contracts';
import { ExternalDatasourceService, type ObjectLike } from '../external-datasource-service.js';

const table = (name: string, ownSchema?: string): IntrospectedTable =>
  ({
    name,
    columns: [
      { name: 'id', type: 'integer', nullable: false, primaryKey: true },
      { name: 'email', type: 'varchar', nullable: true, primaryKey: false },
    ],
    ...(ownSchema ? { ownSchema } : {}),
  }) as IntrospectedTable;

const listing = (dialect: string, ...tables: IntrospectedTable[]): IntrospectedSchema => ({
  dialect,
  introspectedAt: '2026-12-23T00:00:00.000Z',
  tables: Object.fromEntries(tables.map((t) => [t.name, t])),
});

const MSSQL = listing('mssql', table('dbo.Customers'), table('Sales.Customers'), table('dbo.OrderLines'), table('dbo.order_lines'));
const PG = listing('postgres', table('customers', 'public'));
const MYSQL = listing('mysql', table('customers', 'Shop'));
const SQLITE = listing('sqlite', table('customers'));

/** The service over a store that keeps what it saves, as the metadata door does. */
function federation(listings: Record<string, IntrospectedSchema>, ...held: ObjectLike[]) {
  const store = new Map<string, ObjectLike>(held.map((o) => [o.name, o]));
  let prepared = 0;
  const service = new ExternalDatasourceService({
    introspect: async (datasource) => listings[datasource]!,
    getDatasource: async (name) => ({ name, schemaMode: 'external' }),
    getObject: async (name) => store.get(name),
    listObjects: async () => [...store.values()],
    persistObject: async (name, definition) => {
      store.set(name, definition as unknown as ObjectLike);
    },
    resolveImportLanding: async () => ({
      prepare: async () => {
        prepared += 1;
      },
    }),
  });
  return { service, store, prepared: () => prepared };
}

describe('an import whose object name reads another table', () => {
  it('is refused for a same-named table of another schema, and leaves the object as it was', async () => {
    const { service, store, prepared } = federation({ erp: MSSQL });
    await service.importObject('erp', 'Customers', { remoteSchema: 'dbo' });
    const before = structuredClone(store.get('customers'));

    await expect(service.importObject('erp', 'Customers', { remoteSchema: 'Sales' })).rejects.toMatchObject({
      code: 'EXTERNAL_IMPORT_ERROR',
      status: 400,
      message:
        "Object 'customers' already exists and reads remote table 'dbo.Customers' on datasource 'erp'. " +
        "Import 'Sales.Customers' under another object name (`name`).",
      details: {
        reason: 'object_name_taken',
        object: 'customers',
        boundTo: { datasource: 'erp', table: 'dbo.Customers' },
        hint: expect.stringContaining('PUT /api/v1/meta/object/customers'),
      },
    });
    expect(store.get('customers')).toEqual(before);
    // The refusal comes before the landing package is made, too.
    expect(prepared()).toBe(1);
  });

  it('imports under another `name`, the way out the refusal gives', async () => {
    const { service, store } = federation({ erp: MSSQL });
    await service.importObject('erp', 'dbo.Customers');
    await service.importObject('erp', 'Sales.Customers', { name: 'sales_customers' });
    expect(store.get('customers')?.external).toMatchObject({ remoteSchema: 'dbo' });
    expect(store.get('sales_customers')?.external).toMatchObject({ remoteSchema: 'Sales' });
  });

  it('is refused when the taken name is the one the caller gave', async () => {
    const { service } = federation({ erp: MSSQL });
    await service.importObject('erp', 'dbo.Customers', { name: 'cust' });
    await expect(service.importObject('erp', 'Sales.Customers', { name: 'cust' })).rejects.toMatchObject({
      code: 'EXTERNAL_IMPORT_ERROR',
      status: 400,
      details: { reason: 'object_name_taken', object: 'cust' },
    });
  });

  it('is refused for the same table name on another datasource', async () => {
    const { service, store } = federation({ erp: SQLITE, shop: SQLITE });
    await service.importObject('erp', 'customers');
    await expect(service.importObject('shop', 'customers')).rejects.toMatchObject({
      code: 'EXTERNAL_IMPORT_ERROR',
      status: 400,
      details: { reason: 'object_name_taken', boundTo: { datasource: 'erp', table: 'customers' } },
    });
    expect(store.get('customers')?.datasource).toBe('erp');
  });

  it('is refused for another table whose name derives to the same object name', async () => {
    const { service } = federation({ erp: MSSQL });
    await service.importObject('erp', 'OrderLines');
    await expect(service.importObject('erp', 'order_lines')).rejects.toMatchObject({
      code: 'EXTERNAL_IMPORT_ERROR',
      status: 400,
      details: { reason: 'object_name_taken', boundTo: { datasource: 'erp', table: 'dbo.OrderLines' } },
    });
  });

  it.each([
    { what: 'no datasource', held: { name: 'customers' } },
    { what: 'the default datasource', held: { name: 'customers', datasource: 'default' } },
  ])('is refused over an object the platform stores itself: $what', async ({ held }) => {
    const { service, store } = federation({ erp: SQLITE }, held);
    const refusal = await service.importObject('erp', 'customers').catch((e: unknown) => e);
    expect(refusal).toMatchObject({
      code: 'EXTERNAL_IMPORT_ERROR',
      status: 400,
      message:
        "Object 'customers' already exists and is not an external object. " +
        "Import 'customers' under another object name (`name`).",
      details: { reason: 'object_name_taken', object: 'customers' },
    });
    expect((refusal as { details: object }).details).not.toHaveProperty('boundTo');
    expect(store.get('customers')).toBe(held);
  });

  it.each([
    { what: 'its table is not listed any more', external: { remoteSchema: 'Archive', remoteName: 'Customers' }, reads: 'Archive.Customers' },
    { what: 'a database and another schema', external: { remoteSchema: 'OldErp', remoteName: 'Sales.Customers' }, reads: 'OldErp.Sales.Customers' },
    { what: 'no schema, and another table name', external: { remoteName: 'Orders' }, reads: 'Orders' },
  ])('is refused where the object reads a table that is not the imported one: $what', async ({ external, reads }) => {
    const { service } = federation({ erp: MSSQL }, { name: 'customers', datasource: 'erp', external });
    const refusal = await service.importObject('erp', 'dbo.Customers').catch((e: unknown) => e);
    expect(refusal).toMatchObject({
      code: 'EXTERNAL_IMPORT_ERROR',
      status: 400,
      message:
        `Object 'customers' already exists and reads remote table '${reads}' on datasource 'erp'. ` +
        "Import 'dbo.Customers' under another object name (`name`).",
      details: { reason: 'object_name_taken' },
    });
    expect((refusal as { details: object }).details).not.toHaveProperty('tableUnresolved');
  });

  it.each([
    { what: 'it names no schema and two have the table', external: { remoteName: 'Customers' }, binding: 'Customers' },
    { what: 'it names a database as well', external: { remoteSchema: 'OldErp', remoteName: 'dbo.Customers' }, binding: 'OldErp.dbo.Customers' },
  ])('says so where the object may read the imported table: $what', async ({ external, binding }) => {
    const { service, store } = federation({ erp: MSSQL }, { name: 'customers', datasource: 'erp', external });
    await expect(service.importObject('erp', 'dbo.Customers')).rejects.toMatchObject({
      code: 'EXTERNAL_IMPORT_ERROR',
      status: 400,
      message:
        `Object 'customers' already exists and its binding '${binding}' on datasource 'erp' does not tell which ` +
        "listed table it reads. If it reads 'dbo.Customers', state that in its `external` binding first; " +
        'if not, import under another object name (`name`).',
      details: {
        reason: 'object_name_taken',
        object: 'customers',
        boundTo: { datasource: 'erp', table: binding },
        tableUnresolved: true,
        hint:
          "Save the object's definition once with PUT /api/v1/meta/object/customers and " +
          'external: {"remoteSchema":"dbo","remoteName":"Customers"}. The same import is then accepted.',
      },
    });

    // The way out the hint gives.
    store.set('customers', { ...store.get('customers')!, external: { remoteSchema: 'dbo', remoteName: 'Customers' } });
    await expect(service.importObject('erp', 'dbo.Customers')).resolves.toMatchObject({ name: 'customers' });
  });
});

describe('importing the same table again', () => {
  it.each([
    { what: 'SQL Server, schema stated twice', schema: MSSQL, first: 'dbo', second: 'dbo', remote: 'Customers' },
    { what: 'SQL Server, schema in another case', schema: MSSQL, first: 'dbo', second: 'DBO', remote: 'Customers' },
    { what: 'PostgreSQL, schema omitted then stated', schema: PG, first: undefined, second: 'public', remote: 'customers' },
    { what: 'PostgreSQL, schema stated then omitted', schema: PG, first: 'public', second: undefined, remote: 'customers' },
    { what: 'MySQL, schema in another case', schema: MYSQL, first: 'Shop', second: 'shop', remote: 'customers' },
    { what: 'SQLite, no schema at all', schema: SQLITE, first: undefined, second: undefined, remote: 'customers' },
  ])('still replaces the object: $what', async ({ schema, first, second, remote }) => {
    const { service, store } = federation({ erp: schema });
    await service.importObject('erp', remote, { remoteSchema: first, excludeColumns: ['email'] });
    await service.importObject('erp', remote, { remoteSchema: second });
    expect(Object.keys(store.get('customers')!.fields!)).toEqual(['id', 'email']);
  });

  it('keeps working for an object bound with its schema in `remoteName`', async () => {
    const held = { name: 'customers', datasource: 'erp', external: { remoteName: 'dbo.Customers' } };
    const { service } = federation({ erp: MSSQL }, held);
    await expect(service.importObject('erp', 'dbo.Customers')).resolves.toMatchObject({ name: 'customers' });
  });

  it('keeps working under the `name` the first import was given', async () => {
    const { service } = federation({ erp: MSSQL });
    await service.importObject('erp', 'dbo.Customers', { name: 'cust' });
    await expect(service.importObject('erp', 'dbo.Customers', { name: 'cust' })).resolves.toMatchObject({ name: 'cust' });
  });
});
