// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41905] A field that gains a literal `defaultValue` over a column an earlier
 * boot created with no DEFAULT is reported `safe` `set_column_default` on every
 * SQL dialect, and the safe apply sets it.
 *
 * # The defect
 *
 * The differ's absent-DEFAULT arm under a declared literal fired only for a
 * MySQL TEXT column (#37333). On SQLite, PostgreSQL and a MySQL `varchar` the
 * same column reported nothing, so an insert that omits the field stored NULL
 * on the existing database where a new one stores the declared value.
 *
 * # What is asserted
 *
 * §1 (no database): a column with no DEFAULT under a declared literal is
 * reported on each dialect; a multi-value field, a runtime token, an object
 * default and a field declaring no default are not (CONTROLS).
 *
 * §2 (each dialect cell) — the census the card asks for first: a table
 * `createColumn` builds fresh from fields of every scalar family, each
 * declaring a literal, carries a DEFAULT on every column, so the widened arm
 * reports nothing against it.
 *
 * §3 (each dialect cell): the same fields over a table built with no defaults
 * are reported, one each; the explicit apply door and an
 * `autoMigrate: 'safe'` boot set them; an omitting insert then stores the
 * declared values, the row stored before keeps its NULLs, and the drift is gone.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqlDriver } from './index.js';
import { diffManagedTable, type FieldDef, type SqlDialectName } from './schema-drift.js';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

function diff(field: FieldDef, dialect: SqlDialectName, colType = 'varchar(255)') {
  return diffManagedTable({
    table: 't',
    fields: { status: field },
    columns: [{ name: 'status', type: colType, nullable: true, defaultValue: null }],
    dialect,
  });
}

describe('#41905 §1 — a literal default gained over a column with no DEFAULT', () => {
  it.each([
    ['sqlite', 'varchar(255)', { type: 'string', defaultValue: 'open' }],
    ['postgres', 'character varying', { type: 'string', defaultValue: 'open' }],
    ['mysql', 'varchar', { type: 'string', defaultValue: 'open' }],
    ['postgres', 'integer', { type: 'integer', defaultValue: 5 }],
    ['sqlite', 'boolean', { type: 'boolean', defaultValue: false }],
  ] as const)('%s %s is reported safe set_column_default', (dialect, colType, field) => {
    expect(diff(field as FieldDef, dialect, colType).map((e) => [e.kind, e.op.type, e.category, e.actual])).toEqual([
      ['default_mismatch', 'set_column_default', 'safe', '(no column default)'],
    ]);
  });

  it.each([
    ['no declared default', { type: 'string' }],
    ['a NOW() token on postgres', { type: 'string', defaultValue: 'NOW()' }],
    ['a current-user token', { type: 'string', defaultValue: 'current_user' }],
    ['an object default', { type: 'string', defaultValue: { a: 1 } }],
    ['a multi-value field over its json column', { type: 'select', multiple: true, defaultValue: 'a' }, 'json'],
  ] as const)('CONTROL: %s is not reported', (_, field, colType?: string) => {
    expect(diff(field as unknown as FieldDef, 'postgres', colType)).toEqual([]);
  });
});

const TABLE = 'os41905_gained';

/** One field per scalar column family `createColumn` builds, each declaring a literal. */
const DECLARED: Record<string, { type: string; defaultValue: string | number | boolean }> = {
  s_string: { type: 'string', defaultValue: 'open' },
  s_email: { type: 'email', defaultValue: 'a@b.co' },
  s_select: { type: 'select', defaultValue: 'new' },
  t_text: { type: 'text', defaultValue: 'note' },
  t_textarea: { type: 'textarea', defaultValue: 'long' },
  n_integer: { type: 'integer', defaultValue: 7 },
  n_number: { type: 'number', defaultValue: 2.5 },
  n_currency: { type: 'currency', defaultValue: 10 },
  b_boolean: { type: 'boolean', defaultValue: true },
  b_toggle: { type: 'toggle', defaultValue: 'false' },
};
const EXPECT_STORED: Record<string, unknown> = {
  s_string: 'open', s_email: 'a@b.co', s_select: 'new', t_text: 'note', t_textarea: 'long',
  n_integer: 7, n_number: 2.5, n_currency: 10, b_boolean: true, b_toggle: false,
};

const withDefaults = { name: TABLE, fields: { title: { type: 'string' }, ...DECLARED } } as any;
const withoutDefaults = {
  name: TABLE,
  fields: {
    title: { type: 'string' },
    ...Object.fromEntries(Object.entries(DECLARED).map(([k, f]) => [k, { type: f.type }])),
  },
} as any;

const quietLogger = () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() });

/** A stored value as the field reads it: booleans and numbers come back as 1 / '7' / '2.50' on some dialects. */
function normalise(name: string, v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (name.startsWith('b_')) return v === true || v === 1 || v === '1' || v === 't';
  if (name.startsWith('n_')) return Number(v);
  return v;
}

function measure(cell: DialectCell): void {
  describe(`#41905 §2/§3 — a literal default gained over a no-DEFAULT column (${cell.label})`, () => {
    const open: SqlDriver[] = [];
    // SQLite's cell is in-memory; two boots over one database need a file.
    let dir: string | undefined;
    beforeEach(() => { dir = cell.id === 'sqlite' ? mkdtempSync(join(tmpdir(), 'os41905-')) : undefined; });

    const boot = async (opts: Record<string, any> = {}): Promise<SqlDriver> => {
      const base = dir ? { ...cell.config(), connection: { filename: join(dir, 'db.sqlite') } } : cell.config();
      const driver = new SqlDriver({ ...base, ...opts } as any);
      (driver as any).logger = quietLogger();
      open.push(driver);
      return driver;
    };

    const stored = async (driver: SqlDriver, id: string): Promise<Record<string, unknown>> => {
      const row = await (driver as any).knex(TABLE).where('id', id).first();
      return Object.fromEntries(Object.keys(DECLARED).map((k) => [k, normalise(k, row[k])]));
    };

    /** The table as an earlier declaration built it: no field carried a default. Holds one row. */
    const buildOldTable = async (): Promise<void> => {
      const first = await boot();
      await (first as any).knex.schema.dropTableIfExists(TABLE);
      await first.initObjects([withoutDefaults]);
      await (first as any).knex(TABLE).insert({ id: 'old', title: 'old' });
      await first.disconnect();
      open.splice(open.indexOf(first), 1);
    };

    afterEach(async () => {
      const last = open[open.length - 1];
      if (last) await (last as any).knex.schema.dropTableIfExists(TABLE);
      for (const d of open.splice(0)) await d.disconnect();
      if (dir) rmSync(dir, { recursive: true, force: true });
    });

    it('§2 census: a table created under the literal defaults carries every one, so nothing is reported', async () => {
      const driver = await boot();
      await (driver as any).knex.schema.dropTableIfExists(TABLE);
      await driver.initObjects([withDefaults]);
      expect(await driver.detectManagedDrift([withDefaults])).toEqual([]);
      await (driver as any).knex(TABLE).insert({ id: 'fresh', title: 'fresh' });
      expect(await stored(driver, 'fresh')).toEqual(EXPECT_STORED);
    });

    it('§3 each gained literal is reported safe; the apply door sets it; the old row keeps its NULLs', async () => {
      await buildOldTable();
      const driver = await boot();
      await driver.initObjects([withDefaults]);

      const drift = await driver.detectManagedDrift([withDefaults]);
      expect(drift.map((d) => [d.column, d.op.type, d.category, d.actual]).sort()).toEqual(
        Object.keys(DECLARED).sort().map((k) => [k, 'set_column_default', 'safe', '(no column default)']),
      );

      const { applied, skipped } = await driver.applyMigrationEntries(drift, { allowDestructive: false });
      expect(skipped).toEqual([]);
      expect(applied.length).toBeGreaterThan(0);

      await (driver as any).knex(TABLE).insert({ id: 'new', title: 'new' });
      expect(await stored(driver, 'new')).toEqual(EXPECT_STORED);
      expect(Object.values(await stored(driver, 'old'))).toEqual(Object.keys(DECLARED).map(() => null));
      expect(await driver.detectManagedDrift([withDefaults])).toEqual([]);
    });

    it('§3 a boot with `autoMigrate: \'safe\'` sets them unattended', async () => {
      await buildOldTable();
      const driver = await boot({ autoMigrate: 'safe', schemaMode: 'managed' });
      await driver.initObjects([withDefaults]);
      expect(await driver.detectManagedDrift([withDefaults])).toEqual([]);
      await (driver as any).knex(TABLE).insert({ id: 'new', title: 'new' });
      expect(await stored(driver, 'new')).toEqual(EXPECT_STORED);
    });
  });
}

for (const cell of DIALECT_CELLS) declareDialectCell(cell, 'literal default gained over a no-DEFAULT column (#41905)', measure);
