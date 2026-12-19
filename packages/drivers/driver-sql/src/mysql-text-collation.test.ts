// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41874] Which collation a table created on the MySQL family names, the DDL
 * that names it, and what that does to the answers.
 *
 * The first three blocks are compile-only and pure. The last runs on every
 * cell of the driver axis (`DIALECT_CELLS`): the row sets of `$eq` / `$in` /
 * `$ne` on text, a unique field over values that differ only by case or
 * accent, and a grouped count over them, which SQLite and PostgreSQL already
 * answer exactly and the MySQL cell now answers the same. The MySQL cell also
 * reads the catalog (the collation each created table carries, the driver's
 * sequences table included) and runs the control: on a database whose
 * character set is not utf8mb4 a table is created as before and the driver
 * says so once.
 *
 * The MySQL cell is the MySQL family: CI provisions MySQL 8.0; pointing
 * `OS_TEST_MYSQL_URL` at a MariaDB server runs the same pins there, with
 * MariaDB's collation name.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import knexFactory from 'knex';
import type { Knex } from 'knex';
import type { DriverOptions, FilterCondition } from '@objectstack/spec/data';
import type { DriverQuery } from '@objectstack/spec/contracts';
import { SqlDriver } from './sql-driver.js';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';
import {
  MARIADB_EXACT_TEXT_COLLATION,
  MYSQL_EXACT_TEXT_COLLATION,
  applyExactTextCollation,
  exactTextCollationFor,
  resolveExactTextCollation,
} from './mysql-text-collation.js';

describe('exactTextCollationFor', () => {
  it.each([
    ['8.0.46-0ubuntu0.24.04.6', MYSQL_EXACT_TEXT_COLLATION],
    ['8.0.17', MYSQL_EXACT_TEXT_COLLATION],
    ['8.4.3', MYSQL_EXACT_TEXT_COLLATION],
    ['9.1.0', MYSQL_EXACT_TEXT_COLLATION],
    ['10.11.14-MariaDB-0ubuntu0.24.04.1', MARIADB_EXACT_TEXT_COLLATION],
    ['11.4.2-MariaDB', MARIADB_EXACT_TEXT_COLLATION],
  ])('a utf8mb4 database on %s takes %s', (version, collation) => {
    expect(exactTextCollationFor(version, 'utf8mb4')).toEqual({ collation });
  });

  it.each([
    ['8.0.16'],
    ['5.7.44-log'],
    ['8.0.11-TiDB-v7.5.0'],
    [''],
    [undefined],
  ])('a server answering %s keeps the default', (version) => {
    const verdict = exactTextCollationFor(version, 'utf8mb4');
    expect(verdict.collation).toBeNull();
    expect('reason' in verdict && verdict.reason).toMatch(/has no utf8mb4_0900_bin/);
  });

  it.each([['latin1'], ['utf8mb3'], ['utf8'], [null]])('a %s database keeps the default on either family', (charset) => {
    for (const version of ['8.0.46', '10.11.14-MariaDB']) {
      const verdict = exactTextCollationFor(version, charset);
      expect(verdict.collation).toBeNull();
      expect('reason' in verdict && verdict.reason).toMatch(/not utf8mb4/);
    }
  });

  it('reads the character set case-insensitively', () => {
    expect(exactTextCollationFor('8.0.46', 'UTF8MB4')).toEqual({ collation: MYSQL_EXACT_TEXT_COLLATION });
  });
});

describe('applyExactTextCollation', () => {
  const knex = knexFactory({ client: 'mysql2', connection: {} });
  const create = (collation: string | null) =>
    knex.schema.createTable('t', (t) => {
      applyExactTextCollation(t, collation);
      t.string('id').primary();
      t.text('body');
    }).toString();

  it('names the collation as the table default', () => {
    expect(create(MYSQL_EXACT_TEXT_COLLATION)).toMatch(/\) collate utf8mb4_0900_bin$/);
  });

  it('leaves the statement as it was on null', () => {
    const sql = create(null);
    expect(sql).not.toMatch(/collate/i);
    expect(sql).toBe('create table `t` (`id` varchar(255), `body` text, primary key (`id`))');
  });
});

describe('resolveExactTextCollation', () => {
  const fakeKnex = (sv: string, cs: string) =>
    ({ raw: vi.fn(async () => [[{ sv, cs }], []]) }) as unknown as Knex;

  it('answers the collation and says nothing when it applies', async () => {
    const warn = vi.fn();
    expect(await resolveExactTextCollation(fakeKnex('8.0.46', 'utf8mb4'), { warn })).toBe(MYSQL_EXACT_TEXT_COLLATION);
    expect(warn).not.toHaveBeenCalled();
  });

  it('answers null and says so once per knex instance', async () => {
    const warn = vi.fn();
    const knex = fakeKnex('8.0.46', 'latin1');
    expect(await resolveExactTextCollation(knex, { warn })).toBeNull();
    expect(await resolveExactTextCollation(knex, { warn })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatch(/keep its default collation, because the database's character set is latin1/);
    await resolveExactTextCollation(fakeKnex('5.7.44', 'utf8mb4'), { warn });
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

// ── The answers, on every cell of the driver axis ───────────────────────────

/** Issue-prefixed: the live cells give each FILE a database, not each suite. */
const EXACT = 'os41874_text_exact';
const UNIQ = 'os41874_text_unique';
const LATIN1 = 'os41874_text_latin1';

/** Diagnostics-only; it never changes which rows a read touches. */
const BYPASS: DriverOptions = { bypassTenantAudit: true };

/**
 * Six names, four of them a variant of `Northwind` by case, accent or a
 * trailing space, so an equality that folds any of those is caught by name.
 */
const ROWS = [
  { id: 'r1', name: 'Northwind', status: 'active' },
  { id: 'r2', name: 'northwind', status: 'ACTIVE' },
  { id: 'r3', name: 'NORTHWIND', status: 'Active' },
  { id: 'r4', name: 'N\u00f6rthwind', status: 'active' },
  { id: 'r5', name: 'Northwind ', status: 'active' },
  { id: 'r6', name: 'Contoso', status: 'inactive' },
] as const;

/** The same variants for the unique field, written by the test that pins it. */
const CODES = ['ACME', 'acme', 'Acme', 'Acm\u00e9', 'ACME '] as const;

const exactObject = (name: string) => ({
  name,
  fields: {
    name: { type: 'text', maxLength: 100 },
    status: { type: 'text', maxLength: 40 },
    notes: { type: 'textarea' },
  },
});

/** A separate table, so a folding unique index reds its own pin and no fixture. */
const uniqueObject = (name: string) => ({
  name,
  fields: { code: { type: 'text', maxLength: 64, unique: true } },
});

/** Each dialect's own code for a duplicate key, which `create` passes through. */
const DUPLICATE_KEY_CODE: Record<DialectCell['id'], string> = {
  sqlite: 'SQLITE_CONSTRAINT_UNIQUE',
  pg: '23505',
  mysql: 'ER_DUP_ENTRY',
};

type Raw = { raw: (sql: string, bindings?: unknown[]) => Promise<unknown> };
const rowsOf = (res: any): any[] => (Array.isArray(res?.[0]) ? res[0] : (res?.rows ?? res ?? []));

/** Every text column of `table` with its collation and character set, from the catalog. */
async function textColumns(knex: Raw, table: string): Promise<Array<{ column: string; collation: string; charset: string }>> {
  const rows = rowsOf(await knex.raw(
    `SELECT COLUMN_NAME AS c, COLLATION_NAME AS k, CHARACTER_SET_NAME AS s FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLLATION_NAME IS NOT NULL ORDER BY COLUMN_NAME`,
    [table],
  ));
  return rows.map((r) => ({ column: String(r.c), collation: String(r.k), charset: String(r.s) }));
}

async function tableCollation(knex: Raw, table: string): Promise<string> {
  const rows = rowsOf(await knex.raw(
    'SELECT TABLE_COLLATION AS k FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
    [table],
  ));
  return String(rows[0]?.k);
}

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, 'exact text comparison (#41874)', declareExactTextSweep);
}

function declareExactTextSweep(cell: DialectCell): void {
  describe(`[#41874] exact text equality, uniqueness and grouping (${cell.label})`, () => {
    let driver: SqlDriver;
    let knex: Knex;

    beforeAll(async () => {
      driver = new SqlDriver(cell.config());
      knex = driver.getKnex();
      await knex.schema.dropTableIfExists(EXACT);
      await knex.schema.dropTableIfExists(UNIQ);
      await driver.initObjects([exactObject(EXACT), uniqueObject(UNIQ)]);
      for (const row of ROWS) await driver.create(EXACT, { ...row }, BYPASS);
    });

    afterAll(async () => {
      await knex?.schema.dropTableIfExists(EXACT).catch(() => {});
      await knex?.schema.dropTableIfExists(UNIQ).catch(() => {});
      await driver?.disconnect?.();
    });

    const ids = async (where: FilterCondition): Promise<string[]> =>
      (await driver.find(EXACT, { where }, BYPASS)).map((r) => String(r.id)).sort();

    it('stored every variant with its case, accent and trailing space intact', async () => {
      const rows = await driver.find(EXACT, {}, BYPASS);
      expect(new Map(rows.map((r) => [String(r.id), String(r.name)]))).toEqual(
        new Map(ROWS.map((r) => [r.id, r.name])),
      );
    });

    it('$eq on text matches only the identical value', async () => {
      expect(await ids({ name: { $eq: 'northwind' } })).toEqual(['r2']);
      expect(await ids({ name: { $eq: 'Northwind' } })).toEqual(['r1']);
      expect(await ids({ status: { $eq: 'ACTIVE' } })).toEqual(['r2']);
      // Implicit equality, the shape `?status=ACTIVE` lowers to.
      expect(await ids({ status: 'ACTIVE' })).toEqual(['r2']);
    });

    it('$in on text matches only identical values', async () => {
      expect(await ids({ name: { $in: ['northwind', 'contoso'] } })).toEqual(['r2']);
      expect(await ids({ name: { $in: ['Northwind', 'Contoso'] } })).toEqual(['r1', 'r6']);
    });

    it('$ne on text keeps every row that is not identical', async () => {
      expect(await ids({ name: { $ne: 'Northwind' } })).toEqual(['r2', 'r3', 'r4', 'r5', 'r6']);
    });

    it('a unique field accepts values that differ only by case, accent or a trailing space', async () => {
      const refused: string[] = [];
      for (const [i, code] of CODES.entries()) {
        await driver.create(UNIQ, { id: `u${i}`, code }, BYPASS).catch(() => refused.push(code));
      }
      expect(refused, 'no variant may be refused as a duplicate').toEqual([]);
      const rows = await driver.find(UNIQ, {}, BYPASS);
      expect(rows.map((r) => String(r.code)).sort()).toEqual([...CODES].sort());
    });

    it('the unique field still refuses an identical value (the index exists)', async () => {
      await driver.create(UNIQ, { id: 'dup1', code: 'CONTOSO' }, BYPASS);
      const err = await driver
        .create(UNIQ, { id: 'dup2', code: 'CONTOSO' }, BYPASS)
        .then(() => null, (e: unknown) => e as Error & { code?: string; status?: number });
      expect(err, 'an identical value must be refused by the unique index').toBeInstanceOf(Error);
      // `create` hands the backend's refusal up unchanged (the engine seam
      // envelopes it), so the code is the dialect's own duplicate-key code.
      expect(err!.code).toBe(DUPLICATE_KEY_CODE[cell.id]);
    });

    it('a grouped count separates values that differ only by case, accent or a trailing space', async () => {
      const query: DriverQuery = { groupBy: ['name'], aggregations: [{ function: 'count', alias: 'n' }] };
      const groups = await driver.aggregate(EXACT, query);
      const byName = new Map(groups.map((g) => [String(g.name), Number(g.n)]));
      expect(byName).toEqual(new Map(ROWS.map((r) => [r.name, 1])));
    });

    it('CONTROL: $contains stays case-exact and a non-text predicate is untouched', async () => {
      expect(await ids({ name: { $contains: 'WIND' } })).toEqual(['r3']);
      expect(await ids({ id: { $in: ['r1', 'r6'] } })).toEqual(['r1', 'r6']);
    });

    if (cell.id === 'mysql') declareMysqlCatalogPins(() => driver, () => knex);
  });
}

/**
 * The MySQL family only: the catalog says which collation the created tables
 * carry, and a database that is not utf8mb4 keeps today's DDL.
 */
function declareMysqlCatalogPins(getDriver: () => SqlDriver, getKnex: () => Knex): void {
  let expected: string;

  beforeAll(async () => {
    const row = rowsOf(await getKnex().raw('SELECT VERSION() AS sv'))[0];
    const verdict = exactTextCollationFor(row?.sv, 'utf8mb4');
    expect(verdict.collation, `the provisioned server (${String(row?.sv)}) must have an exact collation`).not.toBeNull();
    expected = verdict.collation!;
  });

  it('the created table and every text column carry the exact collation of the server family', async () => {
    for (const table of [EXACT, UNIQ]) {
      expect(await tableCollation(getKnex(), table), table).toBe(expected);
    }
    const columns = [...await textColumns(getKnex(), EXACT), ...await textColumns(getKnex(), UNIQ)];
    expect(columns.map((c) => c.column)).toEqual(expect.arrayContaining(['code', 'id', 'name', 'notes', 'status']));
    for (const c of columns) expect(c, c.column).toEqual({ column: c.column, collation: expected, charset: 'utf8mb4' });
  });

  it('a column a later sync adds inherits the exact collation', async () => {
    const driver = getDriver();
    await driver.initObjects([{ ...exactObject(EXACT), fields: { ...exactObject(EXACT).fields, added: { type: 'text', maxLength: 50 } } }]);
    const added = (await textColumns(getKnex(), EXACT)).find((c) => c.column === 'added');
    expect(added).toEqual({ column: 'added', collation: expected, charset: 'utf8mb4' });
  });

  it("the driver's sequences table is created with the exact collation", async () => {
    const knex = getKnex();
    await knex.schema.dropTableIfExists('_objectstack_sequences');
    const driver = getDriver() as unknown as { sequencesTableReady: boolean; sequencesTableEnsurePromise: unknown; ensureSequencesTable(): Promise<void> };
    driver.sequencesTableReady = false;
    driver.sequencesTableEnsurePromise = null;
    await driver.ensureSequencesTable();
    expect(await tableCollation(knex, '_objectstack_sequences')).toBe(expected);
    for (const c of await textColumns(knex, '_objectstack_sequences')) expect(c.collation, c.column).toBe(expected);
  });

  describe('CONTROL: a database whose character set is not utf8mb4', () => {
    let restore: { cs: string; k: string };
    let latin1Driver: SqlDriver;
    const warned: string[] = [];

    beforeAll(async () => {
      const knex = getKnex();
      const row = rowsOf(await knex.raw('SELECT DATABASE() AS db, @@character_set_database AS cs, @@collation_database AS k'))[0];
      restore = { cs: String(row.cs), k: String(row.k) };
      // The file's own database (`currentLiveSchema()`): no other file reads it.
      await knex.raw(`ALTER DATABASE \`${String(row.db)}\` CHARACTER SET latin1`);
      latin1Driver = new SqlDriver(DIALECT_CELLS.find((c) => c.id === 'mysql')!.config());
      const logger = (latin1Driver as unknown as { logger: { warn: (m: string, meta?: unknown) => void } }).logger;
      (latin1Driver as unknown as { logger: unknown }).logger = { ...logger, warn: (m: string) => { warned.push(m); } };
      await latin1Driver.getKnex().schema.dropTableIfExists(LATIN1);
      await latin1Driver.getKnex().schema.dropTableIfExists(`${LATIN1}_b`);
      await latin1Driver.initObjects([exactObject(LATIN1)]);
      await latin1Driver.initObjects([exactObject(`${LATIN1}_b`)]);
    });

    afterAll(async () => {
      const knex = getKnex();
      await latin1Driver?.getKnex().schema.dropTableIfExists(LATIN1).catch(() => {});
      await latin1Driver?.getKnex().schema.dropTableIfExists(`${LATIN1}_b`).catch(() => {});
      await latin1Driver?.disconnect?.();
      const db = String(rowsOf(await knex.raw('SELECT DATABASE() AS db'))[0].db);
      await knex.raw(`ALTER DATABASE \`${db}\` CHARACTER SET ${restore.cs} COLLATE ${restore.k}`);
    });

    it('creates the table as before: the database default, not the exact collation', async () => {
      const knex = latin1Driver.getKnex();
      expect(await tableCollation(knex, LATIN1)).not.toBe(expected);
      for (const c of await textColumns(knex, LATIN1)) expect(c.charset, c.column).toBe('latin1');
    });

    it('says so once per driver, naming the character set', () => {
      const lines = warned.filter((m) => m.includes('keep its default collation'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('latin1');
    });
  });
}
