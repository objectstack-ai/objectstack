// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42915] A remote table whose own name contains a dot.
 *
 * The service split every listed name at its first dot, so a table created as
 * `"erp.lines"` was listed as table `lines` of schema `erp`, and an import
 * saved an object bound to that other table: it failed on every read, or read
 * `erp`.`lines` where that exists. The SQL driver now marks such a table
 * (`ownName`). It is listed under its real name, and a draft or an import of it
 * is refused, because a binding cannot spell the name.
 *
 * `@objectstack/driver-sql` resolves to its BUILT output here, as in
 * `external-object-draft-real-introspection.test.ts`: rebuild it before reading
 * a verdict.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import type { IntrospectedSchema, IntrospectedTable } from '@objectstack/spec/contracts';
import { ExternalDatasourceService, type DatasourceLike } from '../external-datasource-service.js';

const DS = 'erp_db';

/** A table as the driver lists it; `ownName` only where the driver sets it. */
const table = (name: string, column: string, ownName?: string): IntrospectedTable =>
  ({
    name,
    columns: [
      { name: 'id', type: 'integer', nullable: false, primaryKey: true },
      { name: column, type: 'text', nullable: true, primaryKey: false },
    ],
    ...(ownName ? { ownName } : {}),
  }) as IntrospectedTable;

const schemaOf = (dialect: string, ...tables: IntrospectedTable[]): IntrospectedSchema => ({
  dialect,
  introspectedAt: '2026-12-22T00:00:00.000Z',
  tables: Object.fromEntries(tables.map((t) => [t.name, t])),
});

function serviceOver(schema: IntrospectedSchema, external?: DatasourceLike['external'], bound?: Record<string, unknown>) {
  const saved: Array<{ name: string; definition: Record<string, unknown> }> = [];
  const service = new ExternalDatasourceService({
    introspect: async () => schema,
    getDatasource: async (name) => ({ name, schemaMode: 'external', ...(external ? { external } : {}) }),
    getObject: async (name) => (bound ? ({ name, datasource: DS, ...bound } as never) : undefined),
    listObjects: async () => [],
    persistObject: async (name, definition) => {
      saved.push({ name, definition });
    },
  });
  return { service, saved };
}

const names = async (service: ExternalDatasourceService, opts?: { schema?: string }) =>
  (await service.listRemoteTables(DS, opts)).map((t) => [t.schema, t.name]);

/** SQL Server: every name is `schema.table`; one table's own name has a dot. */
const MSSQL = schemaOf(
  'mssql',
  table('dbo.Orders', 'total'),
  table('sales.order.lines', 'qty', 'order.lines'),
  table('sales.Customers', 'email'),
);

/** Bare names, as PostgreSQL, MySQL, SQLite and Oracle list them. */
const BARE = schemaOf('postgres', table('erp.lines', 'qty', 'erp.lines'), table('lines', 'note'));

describe('through a real SQLite introspection', () => {
  const opened: SqlDriver[] = [];
  afterEach(async () => {
    while (opened.length) await opened.pop()!.getKnex().destroy();
  });

  it('lists the table under its real name and refuses to import it', async () => {
    const driver = new SqlDriver({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
    } as never);
    opened.push(driver);
    await driver.getKnex().raw('create table "erp.lines" (id integer primary key, qty text)');
    await driver.getKnex().raw('create table orders (id integer primary key)');
    const { service, saved } = serviceOver(await driver.introspectSchema());

    expect(await names(service)).toEqual([
      [undefined, 'erp.lines'],
      [undefined, 'orders'],
    ]);
    await expect(service.importObject(DS, 'erp.lines')).rejects.toMatchObject({
      code: 'EXTERNAL_IMPORT_ERROR',
      status: 400,
      message:
        "Remote table 'erp.lines' on datasource 'erp_db' cannot be imported: a table name with a dot cannot be bound yet.",
      details: { reason: 'table_name_dotted', hint: expect.stringContaining('rename it') },
    });
    expect(saved).toEqual([]);

    await service.importObject(DS, 'orders');
    expect(saved.map((s) => s.definition.external)).toEqual([{ remoteName: 'orders' }]);
  });
});

describe('the listing and the catalog', () => {
  it('SQL Server: gives the real schema and the real name', async () => {
    const { service } = serviceOver(MSSQL);
    const expected = [
      ['dbo', 'Orders'],
      ['sales', 'order.lines'],
      ['sales', 'Customers'],
    ];
    expect(await names(service)).toEqual(expected);
    expect((await service.refreshCatalog(DS)).tables.map((t) => [t.remoteSchema, t.remoteName])).toEqual(expected);
    expect(await names(service, { schema: 'sales' })).toEqual(expected.slice(1));
  });

  it('bare names: names no schema for the table, in the listing and in the catalog', async () => {
    const { service } = serviceOver(BARE);
    const expected = [
      [undefined, 'erp.lines'],
      [undefined, 'lines'],
    ];
    expect(await names(service)).toEqual(expected);
    expect((await service.refreshCatalog(DS)).tables.map((t) => [t.remoteSchema, t.remoteName])).toEqual(expected);
  });

  it('a schema filter does not take the part before the dot for a schema', async () => {
    const only = schemaOf('postgres', table('erp.lines', 'qty', 'erp.lines'));
    await expect(serviceOver(only).service.listRemoteTables(DS, { schema: 'erp' })).rejects.toMatchObject({
      details: { reason: 'schema_filter_unattributed' },
    });
    await expect(
      serviceOver(only, { allowedSchemas: ['erp'] }).service.listRemoteTables(DS),
    ).rejects.toMatchObject({ details: { reason: 'schema_filter_unattributed' } });
  });
});

describe('the draft and import doors', () => {
  it.each([
    { what: 'its own name', remoteName: 'order.lines', opts: {} },
    { what: 'its own name and its schema', remoteName: 'order.lines', opts: { remoteSchema: 'sales' } },
    { what: 'its qualified name', remoteName: 'sales.order.lines', opts: {} },
  ])('SQL Server: refuses the table named by $what', async ({ remoteName, opts }) => {
    const { service, saved } = serviceOver(MSSQL);
    const refusal = {
      status: 400,
      message:
        "Remote table 'order.lines' in schema 'sales' on datasource 'erp_db' cannot be imported: " +
        'a table name with a dot cannot be bound yet.',
      details: { reason: 'table_name_dotted' },
    };
    await expect(service.generateObjectDraft(DS, remoteName, opts)).rejects.toMatchObject({
      code: 'EXTERNAL_DATASOURCE_ERROR',
      ...refusal,
    });
    await expect(service.importObject(DS, remoteName, opts)).rejects.toMatchObject({
      code: 'EXTERNAL_IMPORT_ERROR',
      ...refusal,
    });
    expect(saved).toEqual([]);
  });

  it('never drafts the dotted table for a caller that names another one', async () => {
    // Listed first, and `lines` is what is left of it after its first dot.
    const { service } = serviceOver(BARE);
    const draft = await service.generateObjectDraft(DS, 'lines');
    expect(draft.definition.external).toEqual({ remoteName: 'lines' });
    expect(Object.keys(draft.definition.fields as object)).toEqual(['id', 'note']);

    const alone = serviceOver(schemaOf('postgres', table('erp.lines', 'qty', 'erp.lines'))).service;
    await expect(alone.generateObjectDraft(DS, 'lines')).rejects.toThrow(
      "Remote table 'lines' not found on datasource 'erp_db'.",
    );
  });

  it('a schema named by the caller tells the dotted table from `schema.table`', async () => {
    const { service } = serviceOver(
      schemaOf('mssql', table('sales.order.lines', 'qty', 'order.lines'), table('order.lines', 'note')),
    );
    const draft = await service.generateObjectDraft(DS, 'order.lines', { remoteSchema: 'order' });
    expect(draft.definition.external).toEqual({ remoteSchema: 'order', remoteName: 'lines' });
    expect(Object.keys(draft.definition.fields as object)).toEqual(['id', 'note']);
    // Without it the name fits both, so the import is refused rather than guessed.
    await expect(service.generateObjectDraft(DS, 'order.lines')).rejects.toMatchObject({
      details: { reason: 'table_name_dotted' },
    });
  });

  it('leaves a qualified name from a producer that marks nothing as it was', async () => {
    const { service } = serviceOver(schemaOf('postgres', table('mart.fact_orders', 'total')));
    expect(await names(service)).toEqual([['mart', 'fact_orders']]);
    const draft = await service.generateObjectDraft(DS, 'mart.fact_orders');
    expect(draft.definition.external).toEqual({ remoteSchema: 'mart', remoteName: 'fact_orders' });
  });
});

describe('validating a bound object', () => {
  const bound = (remoteName: string, field: string) => ({
    external: { remoteName },
    fields: { [field]: { type: 'text' } },
  });

  it('compares an object with the table it reads, not with the dotted one', async () => {
    // `lines` has `note`; the dotted table, listed first, has `qty` instead.
    const result = await serviceOver(BARE, undefined, bound('lines', 'note')).service.validateObject('erp_line');
    expect(result).toMatchObject({ ok: true, diffs: [] });
  });
});
