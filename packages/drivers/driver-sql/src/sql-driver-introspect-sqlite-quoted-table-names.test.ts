// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Introspection of SQLite tables and indexes whose names must be quoted.
 *
 * The five SQLite reads stripped a name to `[a-zA-Z0-9_]` before asking, so
 * `order items` was looked up as `orderitems`. No such table exists, and the
 * key, the unique columns, the foreign keys and the indexes all read as absent
 * with nothing raised. Where a table really is named `orderitems`, its answer
 * was given for `order items`. An index name went into its own `PRAGMA`
 * unquoted, so one index named `plain-idx` failed the read of the whole
 * database.
 *
 * The PostgreSQL counterpart is `sql-driver-introspect-pg-quoted-table-names.test.ts`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { SqlDriver } from '../src/index.js';
import type { IntrospectedSchema } from '../src/index.js';

/** The read helpers are `protected`; this is the narrowest way to reach them. */
class ProbeDriver extends SqlDriver {
  columnOrder(table: string) {
    return this.introspectColumnOrder(table);
  }
  indexes(table: string) {
    return this.introspectIndexes(table);
  }
}

const NAMES: ReadonlyArray<{ what: string; name: string }> = [
  { what: 'a space', name: 'order items' },
  { what: 'a dot', name: 'erp.lines' },
  { what: 'a double quote', name: 'odd"name' },
  { what: 'an apostrophe', name: "year's end" },
  { what: 'a bracket and a question mark', name: 'paid? (net)' },
  { what: 'letters outside ASCII', name: '订单' },
];

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;

describe('SQLite introspection of names that need quoting', () => {
  let driver: ProbeDriver;
  let schema: IntrospectedSchema;

  beforeAll(async () => {
    driver = new ProbeDriver({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
    } as never);
    // Not `execute()`, which reads the `?` in a name as a bind.
    const ddl = (sql: string) => driver.getKnex().raw(sql);
    await ddl('create table parents (id integer primary key)');
    for (const { name } of NAMES) {
      // The key is declared out of column order, so a key read as columns shows.
      await ddl(
        `create table ${q(name)} (region text, code integer, tag text unique, ` +
          `parent_id integer references parents (id), primary key (code, region))`,
      );
      await ddl(`create index ${q(`by ${name}`)} on ${q(name)} (parent_id)`);
    }
    // The name `order items` is left with once its space is dropped.
    await ddl('create table orderitems (twin_id integer primary key, twin_tag text unique)');
    // A plain table whose unique index is not plainly named.
    await ddl('create table plain (id integer primary key, sku text)');
    await ddl(`create unique index ${q('plain-idx "1"')} on plain (sku)`);
    schema = await driver.introspectSchema();
  });

  afterAll(async () => {
    await driver.getKnex().destroy();
  });

  it.each(NAMES)('reads the columns, keys and indexes of a table named with $what', async ({ name }) => {
    const table = schema.tables[name]!;
    expect(table.columns.map((c) => c.name)).toEqual(['region', 'code', 'tag', 'parent_id']);
    expect(table.primaryKeys).toEqual(['code', 'region']);
    expect(table.columns.filter((c) => c.primaryKey).map((c) => c.name)).toEqual(['region', 'code']);
    expect(table.columns.filter((c) => c.isUnique).map((c) => c.name)).toEqual(['tag']);
    expect(table.foreignKeys).toEqual([
      expect.objectContaining({ columnName: 'parent_id', referencedTable: 'parents', referencedColumn: 'id' }),
    ]);

    expect(await driver.columnOrder(name)).toEqual(['region', 'code', 'tag', 'parent_id']);
    const indexes = await driver.indexes(name);
    expect(indexes.map((i) => ({ columns: i.columns, unique: i.unique, primary: i.primary }))).toEqual(
      expect.arrayContaining([
        { columns: ['parent_id'], unique: false, primary: false },
        { columns: ['tag'], unique: true, primary: false },
        { columns: ['code', 'region'], unique: true, primary: true },
      ]),
    );
    expect(indexes).toHaveLength(3);
  });

  it('answers `orderitems` with its own keys, not with those of `order items`', async () => {
    const twin = schema.tables.orderitems!;
    expect(twin.primaryKeys).toEqual(['twin_id']);
    expect(twin.columns.filter((c) => c.isUnique).map((c) => c.name)).toEqual(['twin_tag']);
    expect((await driver.indexes('orderitems')).map((i) => i.columns)).toEqual([['twin_tag']]);
  });

  it('reads a unique index whose own name needs quoting', () => {
    expect(schema.tables.plain!.columns.filter((c) => c.isUnique).map((c) => c.name)).toEqual(['sku']);
  });

  it('still answers a name no table has with empty lists', async () => {
    expect(await driver.columnOrder('no such table')).toEqual([]);
    expect(await driver.indexes('no such table')).toEqual([]);
  });
});
