// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #37333 paths 2 and 3 — a MySQL column keeps its DEFAULT through the schema
 * sync's `MODIFY`, and a TEXT column's DEFAULT follows the declaration.
 *
 * ## Path 2: the `MODIFY` restated only part of the column
 *
 * MySQL changes a column's nullability or length only by `MODIFY`, which
 * restates the WHOLE column definition. `applyDriftOpInPlace` restated the
 * data type, a character length and the nullability, and nothing else.
 * Measured on MySQL 8.0 at 2a745661, through the publish
 * (`applyPublishedColumnChanges`) and the explicit apply door
 * (`applyMigrationEntries`):
 *
 * - `relax_not_null` / `tighten_not_null` dropped the column DEFAULT: TEXT
 *   `DEFAULT (_utf8mb4'd')` and `varchar(255) DEFAULT 'd'` both came out with
 *   none, so an omitting insert stored NULL (relaxed) or was refused
 *   (tightened);
 * - the same `MODIFY` rebuilt the type from `DATA_TYPE`, so a `decimal(18,2)`
 *   became `decimal` (10,0) and every stored cent was rounded away, and a
 *   `datetime(3)` became `datetime` (precision 0);
 * - `widen_varchar` / `narrow_varchar` restated the length only, so a
 *   NOT NULL column came out nullable and without its DEFAULT.
 *
 * The `MODIFY` now restates the column as `information_schema` reports it
 * (`COLUMN_TYPE`, the DEFAULT, `ON UPDATE`), changing only what the op asks.
 *
 * ## Path 3: a TEXT column's DEFAULT reported no drift
 *
 * MySQL takes a DEFAULT on TEXT only in the expression form, `DEFAULT ('d')`
 * (#37320), and reports it `_utf8mb4\'d\'`, which the differ reads as an
 * expression and never judges. So a changed or removed declared default
 * reported nothing and inserts kept storing the old value, and a TEXT column
 * an earlier release created with no DEFAULT reported nothing under a declared
 * one. The restating `ALTER COLUMN … SET DEFAULT` is refused on TEXT
 * (ER 1101), and so is `SET DEFAULT NULL`; `DROP DEFAULT` on a nullable TEXT
 * column leaves it with no default at all (an omitting insert is then refused,
 * ER 1364). The differ now reads that spelling as the literal it carries on
 * MySQL, and the apply arms restate the TEXT column by `MODIFY`.
 *
 * ## The layers
 *
 * - §1, no server: reading `information_schema`'s spelling of a DEFAULT.
 * - §2 and §3, live MySQL only: no other dialect restates a column by
 *   `MODIFY` or refuses a literal DEFAULT on TEXT.
 *
 *   OS_TEST_MYSQL_URL=mysql://root:root@127.0.0.1:3306/conformance \
 *     pnpm --filter @objectstack/driver-sql exec vitest run sql-driver-37333-mysql-modify-text-default
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SqlDriver } from './index.js';
import { isMariaDbServerVersion, mysqlTextColumnDefault, readMysqlColumnCatalog, restatedMysqlColumnSql, unescapeMysqlColumnDefault } from './mysql-column-restatement.js';
import { applyDriftOpInPlace } from './sql-driver-schema-sync.js';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

describe('#37333 §1 — reading MySQL information_schema DEFAULT spellings', () => {
  it.each([
    // [COLUMN_DEFAULT as information_schema holds it, the SQL text SHOW CREATE TABLE prints]
    [String.raw`_utf8mb4\'d\'`, `_utf8mb4'd'`],
    [String.raw`_latin1\'it\\\'s \\\\ x\'`, String.raw`_latin1'it\'s \\ x'`],
    ['CURRENT_TIMESTAMP(3)', 'CURRENT_TIMESTAMP(3)'],
  ])('%s unescapes to %s', (raw, sql) => {
    expect(unescapeMysqlColumnDefault(raw)).toBe(sql);
  });

  it.each([
    [String.raw`_utf8mb4\'d\'`, { kind: 'literal', text: 'd' }],
    [String.raw`_latin1\'it\\\'s \\\\ x\'`, { kind: 'literal', text: String.raw`it's \ x` }],
    [String.raw`_utf8mb4\'\'`, { kind: 'literal', text: '' }],
    // Any other spelling is left to the reading every column gets
    // (`physicalDefaultLiteral`): a bare number, no DEFAULT, the NOW()
    // expression (#37333 path 1), any other expression.
    ['42', undefined],
    [null, undefined],
    [String.raw`concat(replace(cast(utc_timestamp(3) as char charset utf8mb4),_utf8mb4\' \',_utf8mb4\'T\'),_utf8mb4\'Z\')`, undefined],
    [String.raw`concat(_utf8mb4\'a\',_utf8mb4\'b\')`, undefined],
  ])('a TEXT column DEFAULT %j reads %j', (raw, expected) => {
    expect(mysqlTextColumnDefault(raw)).toEqual(expected);
  });
});

/**
 * MariaDB spells `COLUMN_DEFAULT` otherwise than MySQL 8 (a quoted literal,
 * the text `NULL` for a nullable column with none, no `DEFAULT_GENERATED`),
 * from its documented catalog shape — not measured on a MariaDB server here.
 * Restated from that spelling, a widened nullable varchar with no default would
 * be given `DEFAULT 'NULL'`; so on MariaDB the restatement is declined with a
 * warning and the op keeps the form it had before #37333.
 */
describe('#37333 §1 — MariaDB: the catalog restatement is declined', () => {
  const mariadbRow = {
    dt: 'varchar', ct: 'varchar(40)', nl: 'YES', dv: 'NULL', ex: '',
    cs: 'utf8mb4', co: 'utf8mb4_general_ci', cm: '', sv: '10.11.6-MariaDB-1:10.11.6+maria~ubu2204',
  };
  const fakeKnex = (row: Record<string, unknown>) => {
    const ddl: string[] = [];
    const knex: any = {
      raw: vi.fn(async (sql: string, bindings?: unknown[]) => {
        if (/information_schema\.COLUMNS/.test(sql)) return [[row], []];
        ddl.push(`${sql} ${JSON.stringify(bindings ?? [])}`);
        return [[], []];
      }),
    };
    knex.raw.mockName('raw');
    // `restatedMysqlColumnSql` inlines literals through `knex.raw('?', [v]).toQuery()`.
    const lit = (v: string) => ({ toQuery: () => `'${v.replace(/'/g, "''")}'` });
    return { knex, ddl, lit };
  };

  it.each([
    ['10.11.6-MariaDB-1:10.11.6+maria~ubu2204', true],
    ['11.8.2-MariaDB', true],
    ['8.0.46', false],
    ['8.4.3-commercial', false],
    [undefined, false],
  ])('VERSION() %j names MariaDB: %s', (version, expected) => {
    expect(isMariaDbServerVersion(version)).toBe(expected);
  });

  it('the catalog read marks the server; restated as MySQL 8, the column would take DEFAULT \'NULL\' (why it is declined)', async () => {
    const { knex, lit } = fakeKnex(mariadbRow);
    const cat = await readMysqlColumnCatalog(knex, 't', 'c');
    expect(cat?.mariadb).toBe(true);
    const sql = restatedMysqlColumnSql({ raw: (_: string, [v]: [string]) => lit(v) } as any, cat!, { columnType: 'varchar(80)' });
    expect(sql).toContain("DEFAULT 'NULL'");
  });

  it.each([
    [{ type: 'widen_varchar', to: 80 }, 'ALTER TABLE ?? MODIFY ?? varchar(80) ["t","c"]'],
    [{ type: 'relax_not_null' }, 'ALTER TABLE ?? MODIFY ?? varchar(40) NULL ["t","c"]'],
    [{ type: 'tighten_not_null' }, 'ALTER TABLE ?? MODIFY ?? varchar(40) NOT NULL ["t","c"]'],
  ])('%j on MariaDB: the pre-#37333 MODIFY, no catalog DEFAULT, and a warning', async (op, expected) => {
    const { knex, ddl } = fakeKnex(mariadbRow);
    const logger = quietLogger();
    const host: any = { isMysql: true, isPostgres: false, dialectName: 'mysql', knex, logger, managedObjectFields: new Map() };
    await expect(applyDriftOpInPlace.call(host, { ...op, table: 't', column: 'c' } as any)).resolves.toBe(true);
    expect(ddl).toEqual([expected]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringMatching(/MariaDB server/));
  });

  it('control: the same row on MySQL 8 is restated whole', async () => {
    const { knex, ddl } = fakeKnex({ ...mariadbRow, dv: null, sv: '8.0.46' });
    knex.raw.mockImplementation(async (sql: string, bindings?: unknown[]) => {
      if (sql === '?') return { toQuery: () => `'${String(bindings?.[0])}'` };
      if (/information_schema\.COLUMNS/.test(sql)) return [[{ ...mariadbRow, dv: null, sv: '8.0.46' }], []];
      ddl.push(sql);
      return [[], []];
    });
    const host: any = { isMysql: true, isPostgres: false, dialectName: 'mysql', knex, logger: quietLogger(), managedObjectFields: new Map() };
    await applyDriftOpInPlace.call(host, { type: 'widen_varchar', to: 80, table: 't', column: 'c' } as any);
    expect(ddl).toEqual(['ALTER TABLE ?? MODIFY ?? varchar(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NULL']);
  });
});

const quietLogger = () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() });

/** One column as `information_schema` reports it. */
async function column(driver: SqlDriver, table: string, name: string) {
  const [rows] = await (driver as any).knex.raw(
    'SELECT COLUMN_TYPE AS type, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS dflt, EXTRA AS extra FROM information_schema.COLUMNS '
      + 'WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
    [table, name],
  );
  const r = rows[0];
  return { type: String(r.type), nullable: r.nullable === 'YES', dflt: r.dflt ?? null, extra: String(r.extra ?? '') };
}

function measure(cell: DialectCell): void {
  const open: SqlDriver[] = [];
  const tables: string[] = [];

  const boot = async (obj: any, opts: Record<string, any> = {}): Promise<SqlDriver> => {
    const driver = new SqlDriver({ ...cell.config(), ...opts } as any);
    (driver as any).logger = quietLogger();
    open.push(driver);
    await driver.initObjects([obj]);
    return driver;
  };

  /** Create `first`'s table from nothing, then boot `next` over it. */
  const upgrade = async (first: any, next: any, opts: Record<string, any> = {}): Promise<SqlDriver> => {
    tables.push(first.name);
    const d = new SqlDriver(cell.config() as any);
    (d as any).logger = quietLogger();
    await (d as any).knex.schema.dropTableIfExists(first.name);
    await d.initObjects([first]);
    await d.disconnect();
    return boot(next, opts);
  };

  const insertUnset = async (driver: SqlDriver, table: string, id: string) => {
    await (driver as any).knex(table).insert({ id, title: id });
    return (driver as any).knex(table).where('id', id).first();
  };

  afterEach(async () => {
    const last = open[open.length - 1];
    if (last) for (const t of tables.splice(0)) await (last as any).knex.schema.dropTableIfExists(t);
    for (const d of open.splice(0)) await d.disconnect();
  });

  describe(`#37333 §2 — the schema sync's MODIFY keeps the rest of the column (${cell.label})`, () => {
    const T = 'os37333_modify';
    const fields = (notNull: boolean, maxLength = 50) => ({
      title: { type: 'string' },
      t_text: { type: 'text', defaultValue: 'd', storage: { notNull } },
      t_string: { type: 'string', defaultValue: 'd', storage: { notNull } },
      t_bounded: { type: 'string', maxLength, defaultValue: 'd', storage: { notNull } },
      t_money: { type: 'currency', defaultValue: 1.25, storage: { notNull } },
      t_at: { type: 'datetime', defaultValue: 'NOW()', storage: { notNull } },
    });
    const COLUMNS = ['t_text', 't_string', 't_bounded', 't_money', 't_at'];

    it('relax_not_null (the publish): every column keeps its DEFAULT and its type', async () => {
      const first = { name: T, fields: fields(true) };
      const next = { name: T, fields: fields(false) };
      const driver = await upgrade(first, next);
      const before = Object.fromEntries(await Promise.all(COLUMNS.map(async (c) => [c, await column(driver, T, c)])));

      const { applied, skipped } = await driver.applyPublishedColumnChanges(next as any);
      expect(skipped).toEqual([]);
      expect(applied.map((d) => [d.column, d.op.type]).sort()).toEqual(COLUMNS.map((c) => [c, 'relax_not_null']).sort());

      for (const c of COLUMNS) {
        const after = await column(driver, T, c);
        expect(after, c).toEqual({ ...before[c], nullable: true });
      }
      const row = await insertUnset(driver, T, 'r1');
      expect(row.t_text).toBe('d');
      expect(row.t_string).toBe('d');
      expect(row.t_bounded).toBe('d');
      expect(Number(row.t_money)).toBe(1.25);
      expect(row.t_at).not.toBeNull();
      expect(await driver.detectManagedDrift([next as any])).toEqual([]);
    }, 60_000);

    it('tighten_not_null (the destructive apply door): every column keeps its DEFAULT and its type', async () => {
      const first = { name: T, fields: fields(false) };
      const next = { name: T, fields: fields(true) };
      const driver = await upgrade(first, next);
      const before = Object.fromEntries(await Promise.all(COLUMNS.map(async (c) => [c, await column(driver, T, c)])));

      const drift = await driver.detectManagedDrift([next as any]);
      expect(drift.map((d) => [d.column, d.op.type]).sort()).toEqual(COLUMNS.map((c) => [c, 'tighten_not_null']).sort());
      const { applied, skipped } = await driver.applyMigrationEntries(drift, { allowDestructive: true });
      expect(skipped).toEqual([]);
      expect(applied).toHaveLength(COLUMNS.length);

      for (const c of COLUMNS) {
        const after = await column(driver, T, c);
        expect(after, c).toEqual({ ...before[c], nullable: false });
      }
      const row = await insertUnset(driver, T, 'r1');
      expect(row.t_text).toBe('d');
      expect(row.t_bounded).toBe('d');
      expect(Number(row.t_money)).toBe(1.25);
      expect(await driver.detectManagedDrift([next as any])).toEqual([]);
    }, 60_000);

    it('a stored decimal and datetime(3) survive the relax unrounded', async () => {
      const first = { name: T, fields: fields(true) };
      const next = { name: T, fields: fields(false) };
      const driver = await upgrade(first, next);
      await (driver as any).knex(T).insert({
        id: 'kept', title: 'kept', t_text: 'x', t_string: 'x', t_bounded: 'x', t_money: 12.34, t_at: '2026-01-02 03:04:05.678',
      });
      await driver.applyPublishedColumnChanges(next as any);
      const row = await (driver as any).knex(T).where('id', 'kept').first();
      expect(Number(row.t_money)).toBe(12.34);
      expect(new Date(row.t_at).getUTCMilliseconds()).toBe(678);
    }, 60_000);

    it('relax_not_null on a varchar whose literal DEFAULT holds a quote and a backslash: the DEFAULT round-trips unchanged', async () => {
      const value = String.raw`it's \ x`;
      const quoted = (notNull: boolean) => ({ name: T, fields: { title: { type: 'string' }, t_q: { type: 'string', defaultValue: value, storage: { notNull } } } });
      const next = quoted(false);
      const driver = await upgrade(quoted(true), next);
      const before = await column(driver, T, 't_q');
      expect(before.dflt).toBe(value);

      const { applied, skipped } = await driver.applyPublishedColumnChanges(next as any);
      expect(skipped).toEqual([]);
      expect(applied.map((d) => [d.column, d.op.type])).toEqual([['t_q', 'relax_not_null']]);
      expect(await column(driver, T, 't_q')).toEqual({ ...before, nullable: true });
      expect((await insertUnset(driver, T, 'r1')).t_q).toBe(value);
      expect(await driver.detectManagedDrift([next as any])).toEqual([]);
    }, 60_000);

    it('widen_varchar on a NOT NULL column: the length changes, the NOT NULL and the DEFAULT stay', async () => {
      const first = { name: T, fields: fields(true, 50) };
      const next = { name: T, fields: fields(true, 100) };
      const driver = await upgrade(first, next, { autoMigrate: 'safe', schemaMode: 'managed' });
      expect(await column(driver, T, 't_bounded')).toEqual({ type: 'varchar(100)', nullable: false, dflt: 'd', extra: '' });
      expect((await insertUnset(driver, T, 'r1')).t_bounded).toBe('d');
      expect(await driver.detectManagedDrift([next as any])).toEqual([]);
    }, 60_000);
  });

  describe(`#37333 §3 — a TEXT column's DEFAULT follows the declaration (${cell.label})`, () => {
    const T = 'os37333_text_default';
    const decl = (t: Record<string, unknown>) => ({ name: T, fields: { title: { type: 'string' }, body: { type: 'text', ...t } } });

    it('a changed literal: reported `safe`, and the boot that reconciles restates it', async () => {
      const next = decl({ defaultValue: 'new' });
      const unreconciled = await upgrade(decl({ defaultValue: 'old' }), next);
      const drift = await unreconciled.detectManagedDrift([next as any]);
      expect(drift.map((d) => [d.column, d.op.type, d.category, d.kind])).toEqual([['body', 'set_column_default', 'safe', 'default_mismatch']]);
      expect((await insertUnset(unreconciled, T, 'stale')).body).toBe('old');

      const driver = await boot(next, { autoMigrate: 'safe', schemaMode: 'managed' });
      expect((await insertUnset(driver, T, 'r1')).body).toBe('new');
      expect(await driver.detectManagedDrift([next as any])).toEqual([]);
      expect((await (driver as any).knex(T).where('id', 'stale').first()).body).toBe('old');
    }, 60_000);

    it('a removed default on a nullable column: dropped, and an omitting insert stores NULL (never refused)', async () => {
      const next = decl({});
      const driver = await upgrade(decl({ defaultValue: 'old' }), next);
      const drift = await driver.detectManagedDrift([next as any]);
      expect(drift.map((d) => [d.column, d.op.type, d.category])).toEqual([['body', 'drop_column_default', 'safe']]);
      const { applied, skipped } = await driver.applyMigrationEntries(drift, { allowDestructive: false });
      expect([applied.length, skipped]).toEqual([1, []]);
      expect((await insertUnset(driver, T, 'r1')).body).toBeNull();
      expect(await driver.detectManagedDrift([next as any])).toEqual([]);
    }, 60_000);

    it('a removed default on a NOT NULL column relaxed in words: the publish drops it with the relax', async () => {
      const next = decl({ storage: { notNull: false } });
      const driver = await upgrade(decl({ defaultValue: 'old', storage: { notNull: true } }), next);
      const { applied, skipped } = await driver.applyPublishedColumnChanges(next as any);
      expect(skipped).toEqual([]);
      expect(applied.map((d) => d.op.type).sort()).toEqual(['drop_column_default', 'relax_not_null']);
      expect((await insertUnset(driver, T, 'r1')).body).toBeNull();
      expect(await driver.detectManagedDrift([next as any])).toEqual([]);
    }, 60_000);

    it('a column with no DEFAULT under a declared literal: reported, and applied with a quote and a backslash intact', async () => {
      const value = String.raw`it's \ x`;
      const next = decl({ defaultValue: value });
      const driver = await upgrade(decl({}), next);
      const drift = await driver.detectManagedDrift([next as any]);
      expect(drift.map((d) => [d.column, d.op.type, d.category])).toEqual([['body', 'set_column_default', 'safe']]);
      const { applied, skipped } = await driver.applyMigrationEntries(drift, { allowDestructive: false });
      expect([applied.length, skipped]).toEqual([1, []]);
      expect((await insertUnset(driver, T, 'r1')).body).toBe(value);
      expect(await driver.detectManagedDrift([next as any])).toEqual([]);
    }, 60_000);

    it('controls: a kept literal and a NOW() default report nothing', async () => {
      const kept = decl({ defaultValue: String.raw`it's \ x` });
      expect(await (await upgrade(kept, kept)).detectManagedDrift([kept as any])).toEqual([]);
      const now = decl({ defaultValue: 'NOW()' });
      expect(await (await upgrade(now, now)).detectManagedDrift([now as any])).toEqual([]);
    }, 60_000);
  });
}

for (const cell of DIALECT_CELLS) {
  if (cell.id !== 'mysql') continue;
  declareDialectCell(cell, 'MySQL MODIFY and TEXT DEFAULT drift (#37333)', measure);
}
