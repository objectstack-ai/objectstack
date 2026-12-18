// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41904] A PostgreSQL text column built under a `NOW()` declaration before
 * the canonical text default (#37333) keeps `DEFAULT CURRENT_TIMESTAMP`, and
 * the differ now reports it and restates the DEFAULT (ruling 7837987172,
 * option B). Stored rows are never rewritten.
 *
 * # The defect
 *
 * Measured at f0f255de on PostgreSQL 16 (server zone `Asia/Shanghai`): a table
 * the pre-#37333 emitter built (`knex.fn.now()` on a `text` and a `varchar`
 * column) carried `CURRENT_TIMESTAMP` in the catalog, an insert that omitted
 * the field stored `'2026-12-18 20:49:51.633741+08'`, and
 * `detectManagedDrift` answered `[]` — the differ read the DEFAULT as an
 * expression it never acts on.
 *
 * # What is asserted
 *
 * §1 (no server): the recognition is exact. The two catalog spellings of the
 * old emission on a character column under a non-temporal `NOW()` field are
 * reported; a `timestamptz` column under a `datetime` field (CONTROL), any
 * other expression (the DBA CONTROL), a column whose field declares no
 * `NOW()`, the canonical default itself, and every other dialect are not.
 *
 * §2 (live PostgreSQL): the old table is reported `safe` `set_column_default`
 * for exactly its two text columns, the explicit apply door and the
 * `autoMigrate: 'safe'` boot restate it, a new omitting insert then stores the
 * canonical instant, the row stored before keeps its server-zone text, and
 * the drift is gone.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SqlDriver } from './index.js';
import { diffManagedTable, type FieldDef, type PhysicalColumn, type SqlDialectName } from './schema-drift.js';
import { declareDialectCell, dialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const CANONICAL = `to_char(timezone('utc'::text, now()), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'::text)`;
const CANONICAL_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function diff(field: FieldDef, column: Partial<PhysicalColumn>, dialect: SqlDialectName = 'postgres') {
  return diffManagedTable({
    table: 't',
    fields: { stamp: field },
    columns: [{ name: 'stamp', type: 'text', nullable: true, ...column }],
    dialect,
  });
}

describe('#41904 §1 — which PostgreSQL NOW() DEFAULT is the platform\'s pre-canonical one', () => {
  it.each([
    ['text', 'text', 'CURRENT_TIMESTAMP'],
    ['string', 'character varying', 'CURRENT_TIMESTAMP'],
    ['textarea', 'text', 'now()'],
    ['string', 'character varying', 'current_timestamp'],
  ])('a %s field over a %s column carrying %s is reported, safe set_column_default', (type, colType, dflt) => {
    const out = diff({ type, defaultValue: 'NOW()' }, { type: colType, defaultValue: dflt });
    expect(out.map((e) => [e.kind, e.op.type, e.category, e.actual])).toEqual([
      ['default_mismatch', 'set_column_default', 'safe', `DEFAULT ${dflt}`],
    ]);
    expect(out[0].message).toMatch(/NOT rewritten/);
  });

  it.each([
    // CONTROL: a temporal column stores the instant itself under CURRENT_TIMESTAMP.
    ['datetime over timestamptz', { type: 'datetime', defaultValue: 'NOW()' }, { type: 'timestamp with time zone', defaultValue: 'CURRENT_TIMESTAMP' }],
    // CONTROL: a DBA's expression, or a near spelling the platform never emitted.
    ['a sequence', { type: 'text', defaultValue: 'NOW()' }, { defaultValue: "nextval('seq'::regclass)" }],
    ['CURRENT_TIMESTAMP(3)', { type: 'text', defaultValue: 'NOW()' }, { defaultValue: 'CURRENT_TIMESTAMP(3)' }],
    ['LOCALTIMESTAMP', { type: 'text', defaultValue: 'NOW()' }, { defaultValue: 'LOCALTIMESTAMP' }],
    ['a cast spelling', { type: 'text', defaultValue: 'NOW()' }, { defaultValue: '(CURRENT_TIMESTAMP)::text' }],
    // The canonical default a fresh table gets.
    ['the canonical default', { type: 'text', defaultValue: 'NOW()' }, { defaultValue: CANONICAL }],
    // The field does not declare NOW(): whatever the column carries is not the platform's.
    ['no NOW() declaration', { type: 'text' }, { defaultValue: 'CURRENT_TIMESTAMP' }],
    // A multi-value field is a JSON column, never given a scalar DEFAULT.
    ['a multi-value field', { type: 'select', multiple: true, defaultValue: 'NOW()' }, { defaultValue: 'CURRENT_TIMESTAMP' }],
  ] as const)('not reported: %s', (_label, field, column) => {
    // Only this arm's kind is read: a multi-value field over a text column is
    // also a base-type finding, which is another arm's.
    expect(diff(field as FieldDef, column).filter((e) => e.kind === 'default_mismatch')).toEqual([]);
  });

  it.each(['sqlite', 'mysql'] as const)('another dialect (%s) is unchanged: nothing reported on this arm', (dialect) => {
    expect(diff({ type: 'text', defaultValue: 'NOW()' }, { defaultValue: 'CURRENT_TIMESTAMP' }, dialect)).toEqual([]);
  });
});

const TABLE = 'os41904_note';

const OBJ = {
  name: TABLE,
  fields: {
    title: { type: 'string' },
    stamp: { type: 'text', defaultValue: 'NOW()' },
    code: { type: 'string', defaultValue: 'NOW()' },
    // CONTROL: a temporal column under the same declaration.
    seen_at: { type: 'datetime', defaultValue: 'NOW()' },
  },
} as any;

const quietLogger = () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() });

function measure(cell: DialectCell): void {
  describe(`#41904 §2 — a pre-canonical NOW() text DEFAULT is reported and restated (${cell.label})`, () => {
    const open: SqlDriver[] = [];

    const boot = async (opts: Record<string, any> = {}): Promise<SqlDriver> => {
      const driver = new SqlDriver({ ...cell.config(), ...opts } as any);
      (driver as any).logger = quietLogger();
      open.push(driver);
      return driver;
    };

    /** The table as the emitter before #37333 built it: `knex.fn.now()` on every non-date/time column. */
    const buildOldTable = async (): Promise<void> => {
      const first = await boot();
      const knex = (first as any).knex;
      await knex.schema.dropTableIfExists(TABLE);
      const current = (first as any).nowColumnDefault.bind(first);
      (first as any).nowColumnDefault = (type: string) => (type === 'date' || type === 'time' ? current(type) : knex.fn.now());
      await first.initObjects([OBJ]);
      // An insert that omits the fields, as raw SQL does: the column DEFAULT answers.
      await knex(TABLE).insert({ id: 'old', title: 'old' });
      await first.disconnect();
      open.splice(open.indexOf(first), 1);
    };

    const defaults = async (driver: SqlDriver): Promise<Record<string, string | null>> => {
      const res = await (driver as any).knex.raw(
        'select column_name, column_default from information_schema.columns where table_schema = current_schema() and table_name = ?',
        [TABLE],
      );
      return Object.fromEntries(res.rows.map((r: any) => [r.column_name, r.column_default]));
    };

    const insertUnset = async (driver: SqlDriver, id: string) => {
      const knex = (driver as any).knex;
      await knex(TABLE).insert({ id, title: id });
      return knex(TABLE).where('id', id).first();
    };

    afterEach(async () => {
      const last = open[open.length - 1];
      if (last) await (last as any).knex.schema.dropTableIfExists(TABLE);
      for (const d of open.splice(0)) await d.disconnect();
    });

    it('reported safe for the two text columns; the apply door restates them; the old row keeps its text', async () => {
      await buildOldTable();
      const driver = await boot();
      await driver.initObjects([OBJ]);

      const before = await defaults(driver);
      expect([before.stamp, before.code, before.seen_at]).toEqual(['CURRENT_TIMESTAMP', 'CURRENT_TIMESTAMP', 'CURRENT_TIMESTAMP']);
      const old = await (driver as any).knex(TABLE).where('id', 'old').first();
      expect(old.stamp).not.toMatch(CANONICAL_INSTANT);

      const drift = await driver.detectManagedDrift([OBJ]);
      expect(drift.map((d) => [d.column, d.op.type, d.category, d.kind]).sort()).toEqual([
        ['code', 'set_column_default', 'safe', 'default_mismatch'],
        ['stamp', 'set_column_default', 'safe', 'default_mismatch'],
      ]);

      const { applied, skipped } = await driver.applyMigrationEntries(drift, { allowDestructive: false });
      expect(skipped).toEqual([]);
      expect(applied).toHaveLength(2);

      const after = await defaults(driver);
      expect([after.stamp, after.code]).toEqual([CANONICAL, CANONICAL]);
      expect(after.seen_at).toBe('CURRENT_TIMESTAMP');

      const fresh = await insertUnset(driver, 'new');
      expect(fresh.stamp).toMatch(CANONICAL_INSTANT);
      expect(fresh.code).toMatch(CANONICAL_INSTANT);
      // The row stored before is not rewritten.
      expect(await (driver as any).knex(TABLE).where('id', 'old').first()).toEqual(old);
      expect(await driver.detectManagedDrift([OBJ])).toEqual([]);
    });

    it('a boot with `autoMigrate: \'safe\'` restates it unattended', async () => {
      await buildOldTable();
      const driver = await boot({ autoMigrate: 'safe', schemaMode: 'managed' });
      await driver.initObjects([OBJ]);
      expect(await driver.detectManagedDrift([OBJ])).toEqual([]);
      expect((await insertUnset(driver, 'new')).stamp).toMatch(CANONICAL_INSTANT);
    });

    it('CONTROL: another expression on the text column is left alone', async () => {
      await buildOldTable();
      const driver = await boot();
      await driver.initObjects([OBJ]);
      await (driver as any).knex.raw('ALTER TABLE ?? ALTER COLUMN ?? SET DEFAULT LOCALTIMESTAMP', [TABLE, 'stamp']);
      const drift = await driver.detectManagedDrift([OBJ]);
      expect(drift.map((d) => d.column)).toEqual(['code']);
    });
  });
}

declareDialectCell(dialectCell('pg'), 'pre-canonical PostgreSQL NOW() text DEFAULT (#41904)', measure);
