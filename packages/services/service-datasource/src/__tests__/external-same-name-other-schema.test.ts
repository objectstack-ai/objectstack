// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43039] Two remote tables with one name, in two schemas.
 *
 * The service took the first listed table whose name matched, whatever its
 * schema. On SQL Server a draft of `Sales.Customers` was therefore the columns
 * and the binding of `dbo.Customers`; with the schema as an option, the binding
 * was right and the columns were not. On PostgreSQL a name of a schema that is
 * off the search path answered with the table on it. Validation compared a
 * correctly bound object with the other table.
 *
 * The listings below have the shape the SQL driver gives (`dbo.Customers` on
 * SQL Server; the bare name plus `ownSchema` on PostgreSQL). The last block
 * reads a real PostgreSQL when `OS_TEST_POSTGRES_URL` provisions one.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import type { IntrospectedSchema, IntrospectedTable } from '@objectstack/spec/contracts';
import { ExternalDatasourceService } from '../external-datasource-service.js';

const DS = 'crm_db';

const table = (name: string, column: string, ownSchema?: string): IntrospectedTable =>
  ({
    name,
    columns: [
      { name: 'id', type: 'integer', nullable: false, primaryKey: true },
      { name: column, type: 'varchar', nullable: true, primaryKey: false },
    ],
    ...(ownSchema ? { ownSchema } : {}),
  }) as IntrospectedTable;

const schemaOf = (dialect: string, ...tables: IntrospectedTable[]): IntrospectedSchema => ({
  dialect,
  introspectedAt: '2026-12-22T00:00:00.000Z',
  tables: Object.fromEntries(tables.map((t) => [t.name, t])),
});

const MSSQL = schemaOf(
  'mssql',
  table('dbo.Customers', 'legacy_code'),
  table('Sales.Customers', 'email'),
  table('Sales.Orders', 'total'),
);

/** A PostgreSQL listing: the search path is `public`, so `Sales` is not listed. */
const PG = schemaOf('postgres', table('customers', 'legacy_code', 'public'));

function serviceOver(schema: IntrospectedSchema, bound?: Record<string, unknown>) {
  const saved: string[] = [];
  const service = new ExternalDatasourceService({
    introspect: async () => schema,
    getDatasource: async (name) => ({ name, schemaMode: 'external' }),
    getObject: async (name) => (bound ? ({ name, datasource: DS, ...bound } as never) : undefined),
    listObjects: async () => [],
    persistObject: async (name) => {
      saved.push(name);
    },
  });
  return { service, saved };
}

async function drafted(schema: IntrospectedSchema, remoteName: string, remoteSchema?: string) {
  const { definition } = await serviceOver(schema).service.generateObjectDraft(DS, remoteName, { remoteSchema });
  return { external: definition.external, fields: Object.keys(definition.fields as object) };
}

describe('a draft that states a schema', () => {
  it.each([
    { what: 'in the name', name: 'Sales.Customers', option: undefined },
    { what: 'as an option', name: 'Customers', option: 'Sales' },
    { what: 'in both', name: 'Sales.Customers', option: 'Sales' },
  ])('takes the columns and the binding of that schema: $what', async ({ name, option }) => {
    expect(await drafted(MSSQL, name, option)).toEqual({
      external: { remoteSchema: 'Sales', remoteName: 'Customers' },
      fields: ['id', 'email'],
    });
  });

  it.each([
    { what: 'a schema without the table', name: 'Archive.Customers', option: undefined },
    { what: 'the same as an option', name: 'Customers', option: 'Archive' },
    { what: 'two different schemas', name: 'dbo.Customers', option: 'Sales' },
  ])('is not found for $what', async ({ name, option }) => {
    await expect(drafted(MSSQL, name, option)).rejects.toThrow(/^Remote table '.*' not found/);
  });

  it('PostgreSQL: is judged by the schema the driver read the table from', async () => {
    const own = { external: { remoteName: 'customers' }, fields: ['id', 'legacy_code'] };
    expect(await drafted(PG, 'public.customers')).toEqual(own);
    expect(await drafted(PG, 'customers', 'public')).toEqual({
      ...own,
      external: { remoteSchema: 'public', remoteName: 'customers' },
    });
    await expect(drafted(PG, 'Sales.customers')).rejects.toThrow("Remote table 'Sales.customers' not found");
    await expect(drafted(PG, 'customers', 'Sales')).rejects.toThrow(
      "Remote table 'customers' not found in schema 'Sales' on datasource 'crm_db'.",
    );
  });

  it('matches a schema whatever its case on SQL Server, and exactly on PostgreSQL', async () => {
    expect((await drafted(MSSQL, 'sales.Customers')).fields).toEqual(['id', 'email']);
    await expect(drafted(PG, 'PUBLIC.customers')).rejects.toThrow('not found');
    // The exact spelling wins where two schemas differ by case only.
    const both = schemaOf('mssql', table('SALES.T', 'upper'), table('sales.T', 'lower'));
    expect((await drafted(both, 'sales.T')).fields).toEqual(['id', 'lower']);
  });

  it('is matched by name when the driver states no schema at all', async () => {
    const silent = schemaOf('sqlite', table('customers', 'email'));
    expect((await drafted(silent, 'main.customers')).fields).toEqual(['id', 'email']);
  });
});

describe('a bare name', () => {
  it('that fits two schemas is refused with the names to choose from', async () => {
    const { service, saved } = serviceOver(MSSQL);
    const refusal = {
      status: 400,
      message: "Remote table 'Customers' on datasource 'crm_db' is in more than one schema: 'dbo.Customers', 'Sales.Customers'.",
      details: { reason: 'table_name_ambiguous', hint: "Name the table with its schema, for example 'dbo.Customers'." },
    };
    await expect(service.generateObjectDraft(DS, 'Customers')).rejects.toMatchObject({
      code: 'EXTERNAL_DATASOURCE_ERROR',
      ...refusal,
    });
    await expect(service.importObject(DS, 'Customers')).rejects.toMatchObject({
      code: 'EXTERNAL_IMPORT_ERROR',
      ...refusal,
    });
    expect(saved).toEqual([]);
  });

  it('that fits one schema keeps working', async () => {
    expect(await drafted(MSSQL, 'Orders')).toEqual({
      external: { remoteSchema: 'Sales', remoteName: 'Orders' },
      fields: ['id', 'total'],
    });
  });
});

describe('validating a bound object', () => {
  const validate = async (schema: IntrospectedSchema, external: Record<string, unknown>, field: string) => {
    const { service } = serviceOver(schema, { external, fields: { [field]: { type: 'text' } } });
    const { ok, diffs } = await service.validateObject('customer');
    return { ok, kinds: diffs.map((d) => d.kind) };
  };
  const passes = { ok: true, kinds: [] };

  it.each([
    { external: { remoteSchema: 'Sales', remoteName: 'Customers' } },
    { external: { remoteSchema: 'sales', remoteName: 'Customers' } },
    { external: { remoteName: 'Sales.Customers' } },
  ])('compares it with the table of its own schema: $external', async ({ external }) => {
    expect(await validate(MSSQL, external, 'email')).toEqual(passes);
    expect(await validate(MSSQL, external, 'legacy_code')).toEqual({ ok: false, kinds: ['missing_column'] });
  });

  // `reporting.Orders` is a view over `Sales.Orders`: the object reads it, and
  // the driver lists tables only, so the listing does not hold it.
  it.each([
    { external: { remoteSchema: 'reporting', remoteName: 'Orders' } },
    { external: { remoteName: 'reporting.Orders' } },
  ])('keeps passing for a view that has the name of a table in another schema: $external', async ({ external }) => {
    expect(await validate(MSSQL, external, 'total')).toEqual(passes);
  });

  it('reports a name that no schema lists as missing', async () => {
    const external = { remoteSchema: 'Sales', remoteName: 'Invoices' };
    expect(await validate(MSSQL, external, 'total')).toEqual({ ok: false, kinds: ['missing_table'] });
  });

  it('keeps passing where the listing cannot judge the schema', async () => {
    // Off the PostgreSQL search path; in another SQL Server database; bare.
    expect(await validate(PG, { remoteSchema: 'Sales', remoteName: 'customers' }, 'legacy_code')).toEqual(passes);
    expect(await validate(MSSQL, { remoteSchema: 'other_db', remoteName: 'dbo.Customers' }, 'legacy_code')).toEqual(passes);
    expect(await validate(MSSQL, { remoteName: 'Customers' }, 'legacy_code')).toEqual(passes);
  });
});

const PG_URL = process.env.OS_TEST_POSTGRES_URL;

describe.skipIf(!PG_URL)('on a real PostgreSQL', () => {
  const SCHEMAS = ['os43039_a', 'os43039_b'] as const;
  let driver: SqlDriver;

  beforeAll(async () => {
    driver = new SqlDriver({ client: 'pg', connection: PG_URL, searchPath: [SCHEMAS[0]] } as never);
    for (const [i, schema] of SCHEMAS.entries()) {
      await driver.getKnex().raw(`drop schema if exists ${schema} cascade`);
      await driver.getKnex().raw(`create schema ${schema}`);
      await driver.getKnex().raw(`create table ${schema}.customers (id integer primary key, only_in_${i} text)`);
    }
  });

  afterAll(async () => {
    for (const schema of SCHEMAS) await driver.getKnex().raw(`drop schema if exists ${schema} cascade`);
    await driver.getKnex().destroy();
  });

  it('drafts the listed table, and never answers for the one off the search path', async () => {
    const schema = await driver.introspectSchema();
    expect((await drafted(schema, `${SCHEMAS[0]}.customers`)).fields).toEqual(['id', 'only_in_0']);
    await expect(drafted(schema, `${SCHEMAS[1]}.customers`)).rejects.toThrow('not found');
    await expect(drafted(schema, 'customers', SCHEMAS[1])).rejects.toThrow('not found');
  });
});
