// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A text field that declares more than MySQL's `TEXT` holds (65,535 bytes) is a
 * `LONGTEXT` column there, new or already existing. Before, every text column
 * was `TEXT`, and a value over 64 KB that SQLite and Postgres store was refused:
 * the activity row of such a record and a metadata item of that size.
 *
 * - §1, no server: what the differ reports, per type and per dialect.
 * - §2, live MySQL only: no other dialect sizes its TEXT.
 *
 *   OS_TEST_MYSQL_URL=mysql://root:root@127.0.0.1:3306/conformance \
 *     pnpm --filter @objectstack/driver-sql exec vitest run sql-driver-46619-mysql-long-text
 */

import { afterEach, describe, expect, it } from 'vitest';
import { SqlDriver } from './index.js';
import { diffManagedTable } from './schema-drift.js';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const LONG = 1_073_741_823;
const quietLogger = () => ({ info: () => {}, warn: () => {}, error: () => {}, debug: () => {} });

describe('§1 — the differ on a text column too short for its declared length', () => {
  const ops = (maxLength: number | undefined, type: string, dialect: 'mysql' | 'postgres' | 'sqlite' = 'mysql', keyed = false) => diffManagedTable({
    table: 't',
    fields: { body: { type: 'textarea', ...(maxLength ? { maxLength } : {}) } } as never,
    columns: [{ name: 'body', type, nullable: true }],
    dialect,
    varcharColumnChars: (field: any, key?: unknown) => (key && field.maxLength <= 768 ? field.maxLength : null),
    ...(keyed ? { keyedColumns: new Map([['body', { unique: true }]]) } : {}),
  } as never).map((d) => [d.op.type, d.category]);
  const WIDEN = [['widen_text_to_longtext', 'safe']];

  it.each([
    [16_384, 'text', WIDEN], [LONG, 'text', WIDEN], [LONG, 'tinytext', WIDEN], [LONG, 'mediumtext', WIDEN],
    [16_383, 'text', []], [undefined, 'text', []], [LONG, 'longtext', []], [100_000, 'mediumtext', []],
  ])('maxLength %s over %s', (maxLength, type, expected) => {
    expect(ops(maxLength, type)).toEqual(expected);
  });

  it('is the same for a column an index keys, and says nothing on Postgres and SQLite', () => {
    expect(ops(LONG, 'text', 'mysql', true)).toEqual(WIDEN);
    expect(ops(LONG, 'text', 'postgres')).toEqual([]);
    expect(ops(LONG, 'text', 'sqlite')).toEqual([]);
  });
});

function measure(cell: DialectCell): void {
  describe(`§2 — the column on the server (${cell.label})`, () => {
    const T = 'os46619_long_text';
    const object = (maxLength?: number) => ({
      name: T,
      fields: {
        title: { type: 'string' },
        body: { type: 'textarea', ...(maxLength ? { maxLength } : {}), storage: { notNull: true }, defaultValue: 'd' },
        note: { type: 'textarea', ...(maxLength ? { maxLength } : {}) },
        plain: { type: 'textarea' },
      },
    });
    // Four bytes a character: 280,000 bytes.
    const value = '😀'.repeat(70_000);
    const open: SqlDriver[] = [];
    const boot = async (obj: any, opts: Record<string, any> = {}): Promise<SqlDriver> => {
      const driver = new SqlDriver({ ...cell.config(), ...opts } as any);
      (driver as any).logger = quietLogger();
      open.push(driver);
      await driver.initObjects([obj]);
      return driver;
    };
    const fresh = async () => {
      const driver = new SqlDriver(cell.config() as any);
      await (driver as any).knex.schema.dropTableIfExists(T);
      await driver.disconnect();
    };
    const columns = async (driver: SqlDriver) => {
      const [rows] = await (driver as any).knex.raw(
        'SELECT COLUMN_NAME AS n, DATA_TYPE AS t, IS_NULLABLE AS nl, COLLATION_NAME AS co, COLUMN_DEFAULT AS dv FROM information_schema.COLUMNS '
          + "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME IN ('body', 'note', 'plain') ORDER BY COLUMN_NAME", [T]);
      return rows.map((r: any) => ({ ...r }));
    };

    afterEach(async () => {
      for (const d of open.splice(0)) await d.disconnect();
      await fresh();
    });

    it('a new table: LONGTEXT for the declared length, TEXT without one, and the long value is stored whole', async () => {
      await fresh();
      const driver = await boot(object(LONG));
      expect((await columns(driver)).map((c: any) => [c.n, c.t])).toEqual([['body', 'longtext'], ['note', 'longtext'], ['plain', 'text']]);
      await driver.create(T, { id: 'r1', title: 'r1', body: value, note: value });
      const row: any = await driver.findOne(T, { where: { id: 'r1' } } as any);
      expect([row.body === value, row.note === value]).toEqual([true, true]);
      expect(await driver.detectManagedDrift([object(LONG) as any])).toEqual([]);
    }, 60_000);

    it.each([
      ['os migrate apply', {}],
      ['a development boot', { autoMigrate: 'safe', schemaMode: 'managed' }],
    ])('an existing table: %s widens it and keeps the rows, NOT NULL, DEFAULT and collation', async (_door, opts) => {
      await fresh();
      const old = await boot(object());
      const kept = '😀'.repeat(16_383);
      await old.create(T, { id: 'kept', title: 'kept', body: kept, note: null });
      await expect(old.create(T, { id: 'long', title: 'long', body: value })).rejects.toThrow(/longer than its database column can store/);
      const before = await columns(old);

      const driver = await boot(object(LONG), opts);
      if (Object.keys(opts).length === 0) {
        const drift = await driver.detectManagedDrift([object(LONG) as any]);
        expect(drift.map((d) => [d.column, d.op.type, d.category])).toEqual([['body', 'widen_text_to_longtext', 'safe'], ['note', 'widen_text_to_longtext', 'safe']]);
        const { applied, skipped } = await driver.applyMigrationEntries(drift, { allowDestructive: false });
        expect([applied.length, skipped]).toEqual([2, []]);
      }
      expect(await columns(driver)).toEqual(before.map((c: any) => (c.n === 'plain' ? c : { ...c, t: 'longtext' })));
      const row: any = await driver.findOne(T, { where: { id: 'kept' } } as any);
      expect([row.body === kept, row.note]).toEqual([true, null]);
      await driver.create(T, { id: 'long', title: 'long', body: value });
      expect(await driver.detectManagedDrift([object(LONG) as any])).toEqual([]);
    }, 60_000);
  });
}

for (const cell of DIALECT_CELLS) {
  if (cell.id !== 'mysql') continue;
  declareDialectCell(cell, 'a text column longer than MySQL TEXT', measure);
}
