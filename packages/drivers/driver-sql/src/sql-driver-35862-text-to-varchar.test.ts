// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #35862 half A (ruling A1′) — a keyed TEXT column already stored on MySQL
 * converges to its declared `varchar(n)` at the migration door.
 *
 * ## The shape
 *
 * A column created as TEXT before its field declared a usable `maxLength`
 * stays TEXT: the additive sync never rewrites a column's type. MySQL then
 * refuses every index that keys it (ER_BLOB_KEY_WITHOUT_LENGTH), and before
 * this change no drift entry described it, because the varchar branch of
 * `diffManagedTable` only reads `char` columns.
 *
 * ## The disposition this pins
 *
 * - The differ reports `narrow_varchar` over the TEXT column, MySQL only, at
 *   category `needs_confirm` — never `destructive`, which would refuse the
 *   artifact-pinned boot of a deployment that is already serving.
 * - The plan-side probe reads the rows: clean data is a `warning`; rows longer
 *   than n add an `applyLimit` naming them.
 * - The apply re-probes, then converts under strict SQL mode, restating NOT
 *   NULL and DEFAULT. On dirty data it refuses and the column stays TEXT.
 * - Postgres and SQLite report nothing: neither refuses to key a TEXT column.
 *
 * ## The layers
 *
 * - Everywhere: the pure differ, per dialect.
 * - Live MySQL: the real conversion, clean and dirty. Runs in the
 *   `Temporal Conformance (live PG + MySQL)` job.
 * - Live PostgreSQL and SQLite: the controls.
 *
 *   OS_TEST_MYSQL_URL=mysql://root:root@127.0.0.1:3306/conformance \
 *     pnpm --filter @objectstack/driver-sql exec vitest run sql-driver-35862-text-to-varchar
 */

import { describe, it, expect, afterEach, afterAll } from 'vitest';
import { SqlDriver } from '../src/index.js';
import { convertMysqlTextColumnToVarchar } from './mysql-text-to-varchar.js';
import { buildIndexName, diffManagedTable, indexedKeyColumns, type ManagedDriftEntry } from './schema-drift.js';
import { DIALECT_CELLS, declareDialectCell, dialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

/** The emitter's own mirror, as `detectTableDrift` threads it. */
const mirror = new SqlDriver(dialectCell('sqlite').config());
const varcharColumnChars = (field: any, keyed?: { unique: boolean }): number | null =>
  (mirror as any).varcharColumnChars(field, keyed);

const TABLE = 'os35862_text';

const fields = { user_id: { type: 'text', maxLength: 255 }, note: { type: 'text', maxLength: 255 } };
const indexes = [{ fields: ['user_id', 'created_at'], unique: false }];

function diff(dialect: 'mysql' | 'postgres' | 'sqlite', type: string, maxLength?: number): ManagedDriftEntry[] {
  return diffManagedTable({
    table: TABLE,
    fields,
    columns: [
      { name: 'id', type: 'varchar', nullable: false, maxLength: 255 },
      { name: 'user_id', type, nullable: true, maxLength },
      { name: 'note', type, nullable: true, maxLength },
    ],
    dialect,
    keyedColumns: indexedKeyColumns({ table: TABLE, fields, tenantField: null, declaredIndexes: indexes }),
    varcharColumnChars,
  }).filter((d) => d.column === 'user_id' || d.column === 'note');
}

describe('the differ reports a keyed TEXT column on MySQL (#35862)', () => {
  afterAll(async () => {
    await mirror.disconnect().catch(() => {});
  });

  it('reports narrow_varchar over the KEYED TEXT column, at needs_confirm, with no varchar `from`', () => {
    const entries = diff('mysql', 'text', 65535);
    expect(entries).toHaveLength(1);
    const [d] = entries;
    expect(d!.column).toBe('user_id');
    expect(d!.category).toBe('needs_confirm');
    expect(d!.op).toEqual({ type: 'narrow_varchar', table: TABLE, column: 'user_id', to: 255 });
    expect(d!.expected).toBe('varchar(255)');
    expect(d!.actual).toBe('text');
    expect(d!.message).toContain('os migrate apply');
  });

  it('reads every member of the TEXT family', () => {
    for (const type of ['tinytext', 'mediumtext', 'longtext', 'TEXT']) {
      expect(diff('mysql', type).map((d) => d.column)).toEqual(['user_id']);
    }
  });

  it('CONTROL: the UNKEYED text field stays TEXT by design and is not reported', () => {
    expect(diff('mysql', 'text', 65535).some((d) => d.column === 'note')).toBe(false);
  });

  // The catalog shape of the upgraded-database cells (the widened connection,
  // grant and declared-unique keys): a bounded field created unkeyed as TEXT,
  // later keyed by a UNIQUE composite. MySQL builds that index through the
  // hash-shadow digest, so nothing is refused and nothing is drift.
  it('CONTROL: a TEXT column keyed only by a UNIQUE index is not reported', () => {
    const uFields = {
      organization_id: { type: 'text', required: true, maxLength: 255 },
      connector_name: { type: 'text', required: true, maxLength: 255 },
      connector_package: { type: 'text', maxLength: 255 },
    };
    const uIndexes = [{ fields: ['organization_id', 'connector_package', 'connector_name'], unique: 'global' as const }];
    const keyedColumns = indexedKeyColumns({ table: TABLE, fields: uFields, tenantField: null, declaredIndexes: uIndexes as any });
    expect(keyedColumns.get('connector_package')).toEqual({ unique: true });
    const entries = diffManagedTable({
      table: TABLE,
      fields: uFields,
      columns: [
        { name: 'id', type: 'varchar', nullable: false, maxLength: 255 },
        { name: 'organization_id', type: 'varchar', nullable: false, maxLength: 255 },
        { name: 'connector_name', type: 'varchar', nullable: false, maxLength: 255 },
        { name: 'connector_package', type: 'text', nullable: true, maxLength: 65535 },
      ],
      dialect: 'mysql',
      keyedColumns,
      varcharColumnChars,
    }).filter((d) => d.op.type === 'narrow_varchar');
    expect(entries).toEqual([]);
  });

  // A column keyed by both kinds is left as it was before this change: the
  // differ cannot tell which index a converted column would serve.
  it('BOUNDARY: a TEXT column keyed by a plain AND a unique index is not reported', () => {
    const both = [
      { fields: ['user_id', 'created_at'], unique: false },
      { fields: ['user_id'], unique: true },
    ];
    const keyedColumns = indexedKeyColumns({ table: TABLE, fields, tenantField: null, declaredIndexes: both as any });
    const entries = diffManagedTable({
      table: TABLE,
      fields,
      columns: [
        { name: 'id', type: 'varchar', nullable: false, maxLength: 255 },
        { name: 'user_id', type: 'text', nullable: true, maxLength: 65535 },
        { name: 'note', type: 'text', nullable: true, maxLength: 65535 },
      ],
      dialect: 'mysql',
      keyedColumns,
      varcharColumnChars,
    }).filter((d) => d.op.type === 'narrow_varchar');
    expect(entries).toEqual([]);
  });

  it('CONTROL: Postgres and SQLite report nothing for a TEXT column', () => {
    expect(diff('postgres', 'text')).toEqual([]);
    expect(diff('sqlite', 'text')).toEqual([]);
  });

  it('CONTROL: a varchar column of the declared width reports nothing', () => {
    expect(diff('mysql', 'varchar', 255)).toEqual([]);
  });
});

// ── Live: the conversion, on every dialect cell ─────────────────────────────

const INDEX = buildIndexName(TABLE, ['user_id', 'created_at'], false);
const before = () => ({ name: TABLE, fields: { user_id: { type: 'text' }, note: { type: 'text' } } });
const after = () => ({ name: TABLE, fields, indexes });

const userIdEntry = (drift: ManagedDriftEntry[]) =>
  drift.find((d) => d.table === TABLE && d.column === 'user_id' && d.op.type === 'narrow_varchar');

async function columnFacts(driver: SqlDriver, column: string) {
  const knex = (driver as any).knex;
  const rows: any[] = await knex
    .select('COLUMN_TYPE', 'IS_NULLABLE', 'COLUMN_DEFAULT')
    .from('information_schema.COLUMNS')
    .where({ TABLE_SCHEMA: knex.client.database(), TABLE_NAME: TABLE, COLUMN_NAME: column });
  return {
    type: String(rows[0]?.COLUMN_TYPE).toLowerCase(),
    nullable: String(rows[0]?.IS_NULLABLE) === 'YES',
    default: rows[0]?.COLUMN_DEFAULT ?? null,
  };
}

function declareConversionSuite(cell: DialectCell): void {
  describe(`TEXT → varchar(n) at the migration door — ${cell.label} (#35862)`, () => {
    let driver: SqlDriver;
    afterEach(async () => {
      await driver?.execute(`drop table if exists ${TABLE}`).catch(() => {});
      await driver?.disconnect().catch(() => {});
    });

    /** The release before the bound, then the release that adds it and the index. */
    async function upgrade(seed: (d: SqlDriver) => Promise<void>): Promise<void> {
      driver = new SqlDriver(cell.config());
      await driver.execute(`drop table if exists ${TABLE}`).catch(() => {});
      await driver.initObjects([before()]);
      if (cell.id === 'mysql') {
        // NOT NULL with an expression DEFAULT: the two clauses MODIFY drops
        // when it does not restate them.
        await driver.execute(`alter table ${TABLE} modify user_id text not null default ('anon')`);
      }
      await seed(driver);
      await driver.initObjects([after()]);
    }

    it('clean data: planned at warning, applied, NOT NULL and DEFAULT kept, and the index builds', async () => {
      await upgrade(async (d) => {
        await d.execute(`insert into ${TABLE} (id, user_id, note) values ('r1', 'u1', 'a'), ('r2', 'u2', 'b')`);
      });
      const drift = await driver.detectManagedDrift([after()]);
      const entry = userIdEntry(drift);
      if (cell.id !== 'mysql') {
        // CONTROL: the column is keyable here, so there is nothing to converge.
        expect(entry).toBeUndefined();
        return;
      }
      expect(entry).toBeDefined();
      expect(entry!.category).toBe('needs_confirm');
      expect(entry!.severity).toBe('warning');
      expect(entry!.applyLimit).toBeUndefined();
      // The artifact-pinned boot refuses `destructive` alone; nothing here is.
      expect(drift.filter((d) => d.table === TABLE && d.category === 'destructive')).toEqual([]);

      // The column entry and the index entry only: the NOT NULL set up above
      // also reports a `relax_not_null`, which is not this pin's subject.
      const { applied } = await driver.applyMigrationEntries(
        drift.filter((d) => d.table === TABLE && (d === entry || d.op.type === 'create_index')),
      );
      expect(applied).toContain(entry);
      const facts = await columnFacts(driver, 'user_id');
      expect(facts.type).toBe('varchar(255)');
      expect(facts.nullable).toBe(false);
      expect(String(facts.default)).toContain('anon');
      // The index entry ran after the column entry, in the same apply.
      expect((await (driver as any).getExistingIndexNames(TABLE)).has(INDEX)).toBe(true);
      // And the stored rows are intact.
      const rows: any[] = await (driver as any).knex(TABLE).select('id', 'user_id').orderBy('id');
      expect(rows.map((r) => r.user_id)).toEqual(['u1', 'u2']);
      // Converged: a second plan reports nothing for the column.
      expect(userIdEntry(await driver.detectManagedDrift([after()]))).toBeUndefined();
    }, 60_000);

    it('dirty data: planned with the rows named, refused at apply, and the column stays TEXT', async () => {
      await upgrade(async (d) => {
        await d.execute(`insert into ${TABLE} (id, user_id, note) values ('ok', 'u1', 'a'), ('long', '${'x'.repeat(300)}', 'b')`);
      });
      const drift = await driver.detectManagedDrift([after()]);
      const entry = userIdEntry(drift);
      if (cell.id !== 'mysql') {
        expect(entry).toBeUndefined();
        return;
      }
      expect(entry).toBeDefined();
      expect(entry!.category).toBe('needs_confirm');
      expect(entry!.applyLimit).toContain('1 row(s)');
      expect(entry!.applyLimit).toContain('id long (300 chars)');
      expect(entry!.message).toContain('BLOCKED');
      expect(drift.filter((d) => d.table === TABLE && d.category === 'destructive')).toEqual([]);

      const warned: string[] = [];
      (driver as any).logger = { ...(driver as any).logger, warn: (msg: string) => warned.push(msg) };
      const { applied, skipped } = await driver.applyMigrationEntries([entry!]);
      // Refused by the apply's own re-probe, naming the row, not by the server.
      expect(warned.filter((m) => m.includes('did not convert') && m.includes('id long (300 chars)'))).toHaveLength(1);
      expect(applied).toEqual([]);
      expect(skipped).toContain(entry);
      expect((await columnFacts(driver, 'user_id')).type).toBe('text');
      const rows: any[] = await (driver as any).knex(TABLE).select('user_id').where({ id: 'long' });
      expect(String(rows[0]?.user_id)).toHaveLength(300);
    }, 60_000);

    // The artifact-pinned boot (`runArtifactBootMigrationGate`, in the CLI)
    // refuses when any entry is `destructive`, and otherwise hands every other
    // entry to `applyMigrationEntries` with `allowDestructive: false`. This is
    // that policy, spelled over the driver, for both data shapes: the boot is
    // never refused, a clean column converts, and a dirty one is skipped.
    it('the artifact-pinned boot policy: ok for clean and dirty data alike', async () => {
      for (const shape of ['clean', 'dirty'] as const) {
        await upgrade(async (d) => {
          const userId = shape === 'clean' ? 'u2' : 'x'.repeat(300);
          await d.execute(`insert into ${TABLE} (id, user_id, note) values ('r1', 'u1', 'a'), ('r2', '${userId}', 'b')`);
        });
        const drift = (await driver.detectManagedDrift([after()])).filter((d) => d.table === TABLE);
        // `ok: false` is the gate's answer for a destructive entry and only that.
        expect(drift.filter((d) => d.category === 'destructive'), shape).toEqual([]);
        const entry = userIdEntry(drift);
        const { applied, skipped } = await driver.applyMigrationEntries(
          drift.filter((d) => d.category !== 'destructive'),
          { allowDestructive: false },
        );
        const type = cell.id === 'mysql' ? (await columnFacts(driver, 'user_id')).type : null;
        if (cell.id !== 'mysql') {
          expect(entry, shape).toBeUndefined();
        } else if (shape === 'clean') {
          expect(applied, shape).toContain(entry);
          expect(type, shape).toBe('varchar(255)');
          expect((await (driver as any).getExistingIndexNames(TABLE)).has(INDEX), shape).toBe(true);
        } else {
          expect(skipped, shape).toContain(entry);
          expect(type, shape).toBe('text');
        }
        await driver.execute(`drop table if exists ${TABLE}`).catch(() => {});
        await driver.disconnect().catch(() => {});
      }
    }, 120_000);
  });
}

/**
 * MariaDB reports a DEFAULT as the SQL that states it, MySQL as the value or
 * the escaped expression. No CI job runs MariaDB, so the catalog rows here are
 * the ones 10.11.14 and 8.0.46 answered, and the pin is the `MODIFY` sent.
 */
describe('the DEFAULT the conversion restates, per server', () => {
  const modifySent = async (version: string, catalogDefault: string | null, extra = ''): Promise<string> => {
    const sent: string[] = [];
    const trx = {
      raw: (sql: string, bindings: unknown[] = []) => {
        sent.push(sql);
        const answer = /COUNT\(\*\)/.test(sql)
          ? [{ n: 0 }]
          : /information_schema/.test(sql)
            ? [{ nl: 'YES', dv: catalogDefault, ex: extra, cs: 'utf8mb4', co: null, cm: '', sv: version }]
            : [{ lw: 50, sm: '' }];
        return Object.assign(Promise.resolve([answer, []]), { toQuery: () => `'${String(bindings[0])}'` });
      },
    };
    const knex = { transaction: (body: (t: unknown) => unknown) => body(trx) };
    expect(await convertMysqlTextColumnToVarchar({ knex: knex as never, logger: { warn: () => {} } }, 't', 'c', 255, 5)).toBe(true);
    return sent.find((sql) => sql.startsWith('ALTER TABLE'))!.replace('ALTER TABLE ?? MODIFY ?? varchar(255) CHARACTER SET utf8mb4 NULL', '').trim();
  };
  const MARIADB = '10.11.14-MariaDB-0ubuntu0.24.04.1';
  const MYSQL = '8.0.46-0ubuntu0.24.04.6';

  it("MariaDB: a column with no default gets none, never the text 'NULL'", async () => {
    expect(await modifySent(MARIADB, 'NULL')).toBe('');
  });

  it('MariaDB: a string and an expression are restated as they are reported', async () => {
    expect(await modifySent(MARIADB, "'anon'")).toBe("DEFAULT ('anon')");
    expect(await modifySent(MARIADB, "'NULL'")).toBe("DEFAULT ('NULL')");
    expect(await modifySent(MARIADB, "concat('a','b')")).toBe("DEFAULT (concat('a','b'))");
  });

  it('control: MySQL keeps its own two spellings', async () => {
    expect(await modifySent(MYSQL, null)).toBe('');
    expect(await modifySent(MYSQL, "_utf8mb4\\'anon\\'", 'DEFAULT_GENERATED')).toBe("DEFAULT (_utf8mb4'anon')");
  });
});

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, 'keyed TEXT to varchar convergence (#35862)', declareConversionSuite);
}
