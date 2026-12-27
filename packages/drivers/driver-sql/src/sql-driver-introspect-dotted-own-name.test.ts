// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42915] The `ownName` mark on an introspected table whose own name contains
 * a dot.
 *
 * `introspectSchema` lists bare names, except on SQL Server, which lists
 * `schema.table`. A reader that splits every name at its first dot therefore
 * took a table created as `"erp.lines"` for table `lines` of schema `erp`. The
 * mark is set for such a table and for no other, so nothing else about the
 * answer changes.
 *
 * SQLite and PostgreSQL are read for real (PostgreSQL when
 * `OS_TEST_POSTGRES_URL` provisions it, in
 * `sql-driver-introspect-pg-quoted-table-names.test.ts`). SQL Server and Oracle
 * are read from a canned catalog, because no CI job provisions either.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SqlDriver } from '../src/index.js';
import type { IntrospectedSchema } from '../src/index.js';

const opened: SqlDriver[] = [];

afterEach(async () => {
  while (opened.length) await opened.pop()!.getKnex().destroy();
});

function open(config: Record<string, unknown>): SqlDriver {
  const driver = new SqlDriver(config as never);
  opened.push(driver);
  return driver;
}

/** Each listed table with its mark; a table with no `ownName` KEY reads as `'unmarked'`. */
const marks = (schema: IntrospectedSchema) =>
  Object.fromEntries(
    Object.entries(schema.tables).map(([key, t]) => [key, 'ownName' in t ? t.ownName : 'unmarked']),
  );

describe('the mark on a table whose own name contains a dot', () => {
  it('SQLite: marks the dotted name and no other', async () => {
    const driver = open({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
    });
    for (const name of ['erp.lines', 'lines', 'order items']) {
      await driver.getKnex().raw(`create table "${name}" (id integer primary key)`);
    }

    expect(marks(await driver.introspectSchema())).toEqual({
      'erp.lines': 'erp.lines',
      lines: 'unmarked',
      'order items': 'unmarked',
    });
  });

  it('SQL Server: the dot between schema and table is not part of the own name', async () => {
    const driver = open({ client: 'mssql', connection: { server: 'nowhere.invalid', database: 'd' } });
    vi.spyOn(driver.getKnex(), 'raw').mockImplementation((async (sql: string) =>
      /FROM sys\.tables t\s+JOIN sys\.schemas/.test(sql)
        ? [
            { table_schema: 'dbo', table_name: 'Orders' },
            { table_schema: 'sales', table_name: 'order.lines' },
          ]
        : []) as never);

    expect(marks(await driver.introspectSchema())).toEqual({
      'dbo.Orders': 'unmarked',
      'sales.order.lines': 'order.lines',
    });
  });

  it('Oracle: marks the dotted name and no other', async () => {
    const driver = open({ client: 'oracledb', connection: { connectString: 'nowhere.invalid/x' } });
    vi.spyOn(driver.getKnex(), 'raw').mockImplementation((async (sql: string) =>
      /FROM ALL_TABLES/.test(sql) ? [{ TABLE_NAME: 'ERP.LINES', OWNER: 'APP' }, { TABLE_NAME: 'LINES', OWNER: 'APP' }] : []) as never);

    const schema = await driver.introspectSchema();
    expect(marks(schema)).toEqual({ 'ERP.LINES': 'ERP.LINES', LINES: 'unmarked' });
    // [#43039] The owner, which the bare name leaves out.
    expect(schema.tables.LINES.ownSchema).toBe('APP');
  });
});
