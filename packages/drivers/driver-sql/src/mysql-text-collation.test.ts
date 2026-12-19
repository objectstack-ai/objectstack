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
  readExactTextCollation,
  resolveExactTextCollation,
} from './mysql-text-collation.js';

const MY = MYSQL_EXACT_TEXT_COLLATION;
const MARIA = MARIADB_EXACT_TEXT_COLLATION;
const decide = (serverVersion: unknown, listed: readonly string[], databaseCharset: unknown = 'utf8mb4', connectionCharset?: unknown) =>
  exactTextCollationFor({ serverVersion, databaseCharset, listed, connectionCharset });

describe('exactTextCollationFor', () => {
  it.each([
    ['8.0.46-0ubuntu0.24.04.6', [MY], MY],
    ['8.0.17', [MY], MY],
    ['8.4.3', [MY], MY],
    ['9.1.0', [MY], MY],
    ['10.11.14-MariaDB-0ubuntu0.24.04.1', [MARIA], MARIA],
    // The `5.5.5-` prefix an older MariaDB wire handshake puts before its version.
    ['5.5.5-10.11.14-MariaDB', [MARIA], MARIA],
    // A MariaDB that lists both (a later release may add the MySQL name as an alias) still takes its own.
    ['11.4.2-MariaDB', [MARIA, MY], MARIA],
    // A MariaDB whose version text drops the family name: its own list says which it is.
    ['10.11.14', [MARIA], MARIA],
    ['11.4.2', [MARIA], MARIA],
  ] as const)('a utf8mb4 database on %s listing %j takes %s', (version, listed, collation) => {
    expect(decide(version, listed)).toEqual({ collation });
  });

  it.each([
    // MariaDB before 10.2.2 has no NO PAD collation.
    ['10.1.48-MariaDB', [], /does not list utf8mb4_nopad_bin; MariaDB 10.2.2 or later has it/],
    ['10.2.1-MariaDB', [MY], /does not list utf8mb4_nopad_bin/],
    // Below the MySQL floor, even if a name were listed.
    ['8.0.16', [MY], /is not MySQL 8.0.17 or later/],
    ['5.7.44-log', [], /is not MySQL 8.0.17 or later/],
    ['', [MY], /\(version unknown\) is not MySQL 8.0.17 or later/],
    [undefined, [MY], /is not MySQL 8.0.17 or later/],
    // TiDB by name, at and above the version floor.
    ['8.0.11-TiDB-v7.5.0', [MY], /is TiDB/],
    ['8.0.17-TiDB-v8.5.0', [MY], /is TiDB/],
    // A server at 8.0.17 or later that does not list the name: the default, not a refused CREATE TABLE.
    ['8.0.36-other-mysql-wire', [], /does not list utf8mb4_0900_bin or utf8mb4_nopad_bin/],
    ['8.4.3', [], /does not list utf8mb4_0900_bin/],
    ['9.1.0', [], /does not list utf8mb4_0900_bin/],
  ] as const)('a server answering %s and listing %j keeps the default', (version, listed, reason) => {
    const verdict = decide(version, listed);
    expect(verdict.collation).toBeNull();
    expect('reason' in verdict && verdict.reason).toMatch(reason);
  });

  it.each([['latin1'], ['utf8mb3'], ['utf8'], [null]])('a %s database keeps the default on either family', (charset) => {
    for (const [version, listed] of [['8.0.46', [MY]], ['10.11.14-MariaDB', [MARIA]]] as const) {
      const verdict = decide(version, listed, charset);
      expect(verdict.collation).toBeNull();
      expect('reason' in verdict && verdict.reason).toMatch(/not utf8mb4/);
    }
  });

  it('reads the character set case-insensitively', () => {
    expect(decide('8.0.46', [MY], 'UTF8MB4')).toEqual({ collation: MY });
  });

  it('a connection that names another character set keeps the default, on either family', () => {
    for (const [version, listed] of [['8.0.46', [MY]], ['10.11.14-MariaDB', [MARIA]]] as const) {
      const verdict = decide(version, listed, 'utf8mb4', 'latin1');
      expect(verdict.collation).toBeNull();
      expect('reason' in verdict && verdict.reason).toMatch(/connection names character set latin1/);
    }
  });

  it('a connection that names utf8mb4, or none, changes nothing', () => {
    expect(decide('8.0.46', [MY], 'utf8mb4', 'utf8mb4')).toEqual({ collation: MY });
    expect(decide('8.0.46', [MY], 'utf8mb4', 'UTF8MB4')).toEqual({ collation: MY });
    expect(decide('8.0.46', [MY], 'utf8mb4', '')).toEqual({ collation: MY });
    expect(decide('8.0.46', [MY], 'utf8mb4', undefined)).toEqual({ collation: MY });
  });
});

describe('applyExactTextCollation', () => {
  const create = (collation: string | null, connection: Record<string, unknown> = {}) =>
    knexFactory({ client: 'mysql2', connection }).schema.createTable('t', (t) => {
      applyExactTextCollation(t, collation);
      t.string('id').primary();
      t.text('body');
    }).toString();

  it('names the collation as the table default', () => {
    expect(create(MY)).toMatch(/\) collate utf8mb4_0900_bin$/);
  });

  it('leaves the statement as it was on null', () => {
    const sql = create(null);
    expect(sql).not.toMatch(/collate/i);
    expect(sql).toBe('create table `t` (`id` varchar(255), `body` text, primary key (`id`))');
  });

  // Why the gate reads the connection: knex writes its `charset` into the statement, ahead of the collation.
  it("puts a connection's character set before the collation", () => {
    expect(create(MY, { charset: 'utf8mb4' })).toMatch(/\) default character set utf8mb4 collate utf8mb4_0900_bin$/);
    expect(create(null, { charset: 'latin1' })).toMatch(/\) default character set latin1$/);
  });
});

describe('readExactTextCollation and resolveExactTextCollation', () => {
  const fakeKnex = (sv: string, cs: string, listed: readonly string[], connection: Record<string, unknown> = {}) => {
    const raw = vi.fn(async (_sql: string, bindings: string[]) =>
      [[{ sv, cs, m0: listed.includes(bindings[0]!) ? 1 : 0, m1: listed.includes(bindings[1]!) ? 1 : 0 }], []]);
    return { raw, client: { connectionSettings: connection } } as unknown as Knex & { raw: typeof raw };
  };

  it("asks the server's collation list for both names in the one read", async () => {
    const knex = fakeKnex('8.0.46', 'utf8mb4', [MY]);
    expect(await readExactTextCollation(knex)).toEqual({ collation: MY });
    expect(knex.raw).toHaveBeenCalledTimes(1);
    const [sql, bindings] = knex.raw.mock.calls[0]!;
    expect(sql).toMatch(/information_schema\.COLLATIONS/);
    expect(bindings).toEqual([MARIA, MY]);
  });

  it('a server that does not list the name answers null, not the name', async () => {
    expect((await readExactTextCollation(fakeKnex('8.0.46', 'utf8mb4', []))).collation).toBeNull();
    expect((await readExactTextCollation(fakeKnex('10.11.14-MariaDB', 'utf8mb4', [MY]))).collation).toBeNull();
  });

  it("reads the connection's character set from the knex client", async () => {
    const verdict = await readExactTextCollation(fakeKnex('8.0.46', 'utf8mb4', [MY], { charset: 'latin1' }));
    expect(verdict.collation).toBeNull();
  });

  it('answers the collation and says nothing when it applies', async () => {
    const warn = vi.fn();
    expect(await resolveExactTextCollation(fakeKnex('8.0.46', 'utf8mb4', [MY]), { warn })).toBe(MY);
    expect(await resolveExactTextCollation(fakeKnex('10.11.14-MariaDB', 'utf8mb4', [MARIA]), { warn })).toBe(MARIA);
    expect(warn).not.toHaveBeenCalled();
  });

  it('answers null and says so once per knex instance', async () => {
    const warn = vi.fn();
    const knex = fakeKnex('8.0.46', 'latin1', [MY]);
    expect(await resolveExactTextCollation(knex, { warn })).toBeNull();
    expect(await resolveExactTextCollation(knex, { warn })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatch(/keep its default collation, because the database's character set is latin1/);
    await resolveExactTextCollation(fakeKnex('8.4.3', 'utf8mb4', []), { warn });
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[1]![0]).toMatch(/because the server \(8\.4\.3\) does not list utf8mb4_0900_bin/);
    expect(warn.mock.calls[1]![0]).toMatch(/To get exact text comparison, create the database with CHARACTER SET utf8mb4/);
    // The connection's own charset is the thing to change there, not the database.
    await resolveExactTextCollation(fakeKnex('8.0.46', 'utf8mb4', [MY], { charset: 'latin1' }), { warn });
    expect(warn).toHaveBeenCalledTimes(3);
    expect(warn.mock.calls[2]![0]).toBe(
      '[sql-driver] Tables created on this database keep its default collation, because the connection names '
        + 'character set latin1, which every CREATE TABLE then carries, not utf8mb4. Text equality, uniqueness and '
        + 'grouping there follow that collation and may fold case and accents, unlike SQLite and PostgreSQL. '
        + "To get exact text comparison, set the connection's charset to utf8mb4, or remove it from the connection settings.",
    );
  });
});

// ── The answers, on every cell of the driver axis ───────────────────────────

/** Issue-prefixed: the live cells give each FILE a database, not each suite. */
const EXACT = 'os41874_text_exact';
const UNIQ = 'os41874_text_unique';
const LATIN1 = 'os41874_text_latin1';
const ABSENT = 'os41874_text_absent';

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

    it('$nin on text keeps every row that is not identical to a listed value', async () => {
      expect(await ids({ name: { $nin: ['northwind', 'Contoso'] } })).toEqual(['r1', 'r3', 'r4', 'r5']);
    });

    it('CONTROL: $icontains still folds ASCII case on the exact table', async () => {
      // `Nörthwind` stays out: the fold is ASCII-only, as before.
      expect(await ids({ name: { $icontains: 'northWIND' } })).toEqual(['r1', 'r2', 'r3', 'r5']);
    });

    // Code-point order: what SQLite's BINARY and both exact MySQL-family collations answer.
    // PostgreSQL follows its database collation (ICU `en-US` sorts linguistically), so it has no pin here.
    if (cell.id !== 'pg') {
      it('sorting on text is code-point order', async () => {
        const rows = await driver.find(EXACT, { orderBy: [{ field: 'name', order: 'asc' }] }, BYPASS);
        expect(rows.map((r) => String(r.name))).toEqual(
          ['Contoso', 'NORTHWIND', 'Northwind', 'Northwind ', 'N\u00f6rthwind', 'northwind'],
        );
      });
    }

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
    // The oracle is the family alone, not the module's reading: CI's MySQL 8.0, or a MariaDB pointed at by hand.
    const row = rowsOf(await getKnex().raw('SELECT VERSION() AS sv'))[0];
    expected = /mariadb/i.test(String(row?.sv)) ? MARIADB_EXACT_TEXT_COLLATION : MYSQL_EXACT_TEXT_COLLATION;
  });

  it("the server's own collation list decides: a name it does not have falls back, and is not refused", async () => {
    const knex = getKnex();
    const missing = ['utf8mb4_nopad_os41874_absent', 'utf8mb4_0900_os41874_absent'] as const;
    await knex.schema.dropTableIfExists(ABSENT);
    // CONTROL: the server refuses the name when a CREATE TABLE carries it, the boot failure a guess would cause.
    const refusal = await knex.schema
      .createTable(ABSENT, (t) => { t.collate(missing[1]); t.string('id').primary(); })
      .then(() => null, (e: unknown) => e as Error & { code?: string });
    expect(refusal?.code).toBe('ER_UNKNOWN_COLLATION');
    // The read asks the server, so the names it lacks answer null, and the table is created as before.
    const verdict = await readExactTextCollation(knex, missing);
    expect(verdict.collation).toBeNull();
    await knex.schema.createTable(ABSENT, (t) => { applyExactTextCollation(t, verdict.collation); t.string('id').primary(); });
    const db = rowsOf(await knex.raw('SELECT @@collation_database AS k'))[0];
    expect(await tableCollation(knex, ABSENT)).toBe(String(db.k));
    await knex.schema.dropTableIfExists(ABSENT);
    // CONTROL: the real names, on the same server, answer the family's own.
    expect(await readExactTextCollation(knex)).toEqual({ collation: expected });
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
