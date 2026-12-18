// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #37333 path 1 — a textual column (`varchar(n)` or TEXT) whose field declares
 * `defaultValue: 'NOW()'` gets a working column DEFAULT on MySQL.
 *
 * ## The defect
 *
 * `applyDeclaredColumnDefault` turns `NOW()` into `nowColumnDefault(type)`,
 * which is `CURRENT_TIMESTAMP` for a non-temporal type. MySQL takes that only
 * on DATETIME and TIMESTAMP. Measured on MySQL 8.0.46 at 28177a18:
 *
 * - a `string` field (a `varchar(n)` column): the whole `CREATE TABLE` was
 *   refused, "Invalid default value", so the object had no table at all;
 * - a `text` field: knex drops every DEFAULT on its `text` builder, so the
 *   column had none — an omitting insert stored NULL, and under
 *   `storage.notNull` it was refused ("Field … doesn't have a default value").
 *
 * SQLite stores the canonical instant (`sqliteNowColumnDefaultSql`, its
 * non-temporal arm). MySQL now stores the same text, through the expression
 * DEFAULT `MYSQL_NOW_TEXT_COLUMN_DEFAULT_SQL`.
 *
 * ## The layers
 *
 * - §1, no server: the MySQL DDL `createColumn` compiles, through knex's own
 *   compiler on a driver that never connects.
 * - §2, SQLite, live MySQL and live PostgreSQL: the stored value, fresh and on
 *   `ADD COLUMN` to a populated table.
 * - §3, no server: the PostgreSQL DDL.
 *
 * ## PostgreSQL
 *
 * `nowColumnDefault` answered `CURRENT_TIMESTAMP` for a non-temporal type on
 * PostgreSQL too, which a `text` / `varchar(n)` column takes by casting the
 * `timestamptz` to text in the SERVER's zone. Measured on PostgreSQL 16 with
 * an `Asia/Shanghai` server at 2a745661: an omitting insert stored
 * `'2026-12-17 06:42:53.747569+08'`, where SQLite and MySQL store the
 * canonical UTC instant. It now stores the same canonical instant, through
 * `PG_NOW_TEXT_COLUMN_DEFAULT_SQL`.
 *
 *   OS_TEST_MYSQL_URL=mysql://root:root@127.0.0.1:3306/conformance \
 *   OS_TEST_POSTGRES_URL=postgres://postgres:postgres@127.0.0.1:5432/conformance \
 *     pnpm --filter @objectstack/driver-sql exec vitest run sql-driver-37333-mysql-now-text-default
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SqlDriver } from './index.js';
import { MYSQL_NOW_TEXT_COLUMN_DEFAULT_SQL } from './sql-driver-column-creation.js';
import { PG_NOW_TEXT_COLUMN_DEFAULT_SQL } from './sql-driver-schema-sync.js';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

/** The canonical instant, as SQLite's `NOW()` default writes it in a non-temporal column. */
const CANONICAL_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

describe('#37333 §1 — the MySQL DDL of a NOW() default on a textual column', () => {
  const driver = new SqlDriver({ client: 'mysql2', connection: 'mysql://u:p@127.0.0.1:1/never_connected' } as any);

  /** The column definition `createColumn` compiles for one field, read out of `CREATE TABLE`. */
  const columnDdl = (field: Record<string, unknown>): string => {
    const sql: string = (driver as any).knex.schema
      .createTable('t', (t: any) => (driver as any).createColumn(t, 'c', field))
      .toString();
    return sql.slice(sql.indexOf('`c`'), sql.lastIndexOf(')'));
  };
  const nowDefault = `default ${MYSQL_NOW_TEXT_COLUMN_DEFAULT_SQL}`;

  it.each([
    ['text', { type: 'text', defaultValue: 'NOW()' }, '`c` text'],
    ['textarea under storage.notNull', { type: 'textarea', defaultValue: 'NOW()', storage: { notNull: true } }, '`c` text not null'],
    ['string', { type: 'string', defaultValue: 'NOW()' }, '`c` varchar(255)'],
    ['string, maxLength 50', { type: 'string', maxLength: 50, defaultValue: 'NOW()' }, '`c` varchar(50)'],
    ['email', { type: 'email', defaultValue: ' now() ' }, '`c` varchar(255)'],
  ])('%s: the canonical-instant expression', (_label, field, head) => {
    expect(columnDdl(field)).toBe(`${head} ${nowDefault}`);
  });

  it('never `CURRENT_TIMESTAMP` on a textual column', () => {
    expect(columnDdl({ type: 'text', defaultValue: 'NOW()' })).not.toMatch(/current_timestamp/i);
    expect(columnDdl({ type: 'string', defaultValue: 'NOW()' })).not.toMatch(/current_timestamp/i);
  });

  it.each([
    // A literal keeps #37320's expression form; a temporal column keeps its own NOW().
    ['a literal on text', { type: 'text', defaultValue: 'd' }, "`c` text default ('d')"],
    ['a literal on string', { type: 'string', defaultValue: 'd' }, "`c` varchar(255) default 'd'"],
    ['NOW() on datetime', { type: 'datetime', defaultValue: 'NOW()' }, '`c` datetime(3) default CURRENT_TIMESTAMP(3)'],
    ['no default on text', { type: 'text' }, '`c` text'],
  ])('%s: unchanged', (_label, field, ddl) => {
    expect(columnDdl(field)).toBe(ddl);
  });
});

const TABLE = 'os37333_now_text';
const quietLogger = () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() });

function measure(cell: DialectCell): void {
  describe(`#37333 §2 — a NOW() default on a textual column stores the canonical instant (${cell.label})`, () => {
    const open: SqlDriver[] = [];

    const boot = async (obj: any): Promise<SqlDriver> => {
      const driver = new SqlDriver(cell.config() as any);
      (driver as any).logger = quietLogger();
      open.push(driver);
      await (driver as any).knex.schema.dropTableIfExists(TABLE);
      await driver.initObjects([obj]);
      return driver;
    };

    /** A row inserted with every column but `title` omitted, read back. */
    const insertOmitting = async (driver: SqlDriver, id: string) => {
      await (driver as any).knex(TABLE).insert({ id, title: id });
      return (driver as any).knex(TABLE).where('id', id).first();
    };

    afterEach(async () => {
      const last = open[open.length - 1];
      if (last) await (last as any).knex.schema.dropTableIfExists(TABLE);
      for (const d of open.splice(0)) await d.disconnect();
    });

    it('on CREATE TABLE: text, textarea under storage.notNull, string and a bounded string', async () => {
      const obj = {
        name: TABLE,
        fields: {
          title: { type: 'string' },
          t_text: { type: 'text', defaultValue: 'NOW()' },
          t_required: { type: 'textarea', defaultValue: 'NOW()', storage: { notNull: true } },
          t_string: { type: 'string', defaultValue: 'NOW()' },
          t_bounded: { type: 'string', maxLength: 50, defaultValue: 'NOW()' },
        },
      };
      const driver = await boot(obj);
      const row = await insertOmitting(driver, 'r1');
      for (const column of ['t_text', 't_required', 't_string', 't_bounded']) {
        expect(row[column], column).toMatch(CANONICAL_INSTANT);
        expect(Math.abs(Date.parse(row[column]) - Date.now()), `${column} is the current instant`).toBeLessThan(60_000);
      }
      expect(await driver.detectManagedDrift([obj as any])).toEqual([]);
    }, 60_000);

    // MySQL and PostgreSQL: SQLite refuses a non-constant DEFAULT on this ADD COLUMN and
    // takes its own road (#37413: backfill, then `set_column_default` drift).
    if (cell.id !== 'sqlite') it('on ADD COLUMN to a populated table, under storage.notNull: the existing rows take the instant', async () => {
      const before = { name: TABLE, fields: { title: { type: 'string' } } };
      const driver = await boot(before);
      await insertOmitting(driver, 'old');
      const after = {
        name: TABLE,
        fields: { title: { type: 'string' }, stamp: { type: 'text', defaultValue: 'NOW()', storage: { notNull: true } } },
      };
      await driver.initObjects([after as any]);
      const old = await (driver as any).knex(TABLE).where('id', 'old').first();
      expect(old.stamp).toMatch(CANONICAL_INSTANT);
      expect((await insertOmitting(driver, 'new')).stamp).toMatch(CANONICAL_INSTANT);
    }, 60_000);
  });
}

describe('#37333 §3 — the PostgreSQL DDL of a NOW() default on a textual column', () => {
  const driver = new SqlDriver({ client: 'pg', connection: 'postgres://u:p@127.0.0.1:1/never_connected' } as any);
  const columnDdl = (field: Record<string, unknown>): string => {
    const sql: string = (driver as any).knex.schema
      .createTable('t', (t: any) => (driver as any).createColumn(t, 'c', field))
      .toString();
    return sql.slice(sql.indexOf('"c"'), sql.lastIndexOf(')'));
  };

  it.each([
    ['text', { type: 'text', defaultValue: 'NOW()' }, '"c" text'],
    ['string, maxLength 50', { type: 'string', maxLength: 50, defaultValue: 'NOW()' }, '"c" varchar(50)'],
  ])('%s: the canonical-instant expression, never the server-zone cast', (_label, field, head) => {
    expect(columnDdl(field)).toBe(`${head} default ${PG_NOW_TEXT_COLUMN_DEFAULT_SQL}`);
  });

  it.each([
    ['NOW() on datetime', { type: 'datetime', defaultValue: 'NOW()' }, '"c" timestamptz default CURRENT_TIMESTAMP'],
    ['NOW() on date', { type: 'date', defaultValue: 'NOW()' }, `"c" date default (timezone('utc', now())::date)`],
    ['a literal on text', { type: 'text', defaultValue: 'd' }, `"c" text default 'd'`],
  ])('%s: unchanged', (_label, field, ddl) => {
    expect(columnDdl(field)).toBe(ddl);
  });
});

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, 'NOW() on a textual column (#37333)', measure);
}
