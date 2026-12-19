// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41874] The collation a table the platform creates on the MySQL family
 * gives its text columns, so that text equality there is exact.
 *
 * A table created without naming a collation takes the database default, on
 * MySQL 8 `utf8mb4_0900_ai_ci`, on MariaDB `utf8mb4_general_ci`: both fold
 * case and accents, so `$eq` / `$in` on text matched rows SQLite and
 * PostgreSQL do not, `$ne` hid rows they keep, a unique field refused a value
 * that differs from a stored one only by case, and a grouped count merged such
 * values. The maintainer's ruling on the card (record 7854025657, letter C)
 * fixes the column, not the comparison: every reader of the table then agrees,
 * including readers not yet written, and the query compiler keeps no MySQL arm
 * for it.
 *
 * Which name, measured on MySQL 8.0.46 and MariaDB 10.11 (readings record
 * 7854773282): only a binary NO PAD collation answers what SQLite and
 * PostgreSQL answer — equal only when byte-identical, so case, accents,
 * trailing spaces, Unicode normal form and zero-width characters all count.
 *
 * - MySQL 8.0.17+: `utf8mb4_0900_bin`. MariaDB 10.11 has no such name (ER 1273).
 * - MariaDB 10.2.2+: `utf8mb4_nopad_bin`. MySQL has no such name.
 * - ⛔ Not `utf8mb4_bin`, the one name both have: it is PAD SPACE, so
 *   `'Northwind' = 'Northwind '` and a unique index refuses the second.
 * - ⛔ Not `utf8mb4_0900_as_cs`: it equates NFC with NFD and a word with
 *   and without a zero-width space, and against a column still at the old
 *   default it raises ER 1267 (illegal mix of collations) — a 500 on every
 *   relation filter from an old table into a new one.
 *
 * The collation goes on the TABLE (`CREATE TABLE … COLLATE …`), not on each
 * column: every text column of the table inherits it, `id` and the hash-shadow
 * columns included, and so does a column a later sync adds with
 * `ALTER TABLE … ADD COLUMN` (measured: a per-column `MODIFY` leaves the table
 * default behind, and the next added column takes the old one). JSON columns
 * carry no collation on MySQL, and MariaDB gives its JSON alias its own
 * `utf8mb4_bin`, so neither moves.
 *
 * Applied only where it changes nothing but the comparison:
 *
 * - the database's character set is `utf8mb4`. A collation named without a
 *   character set brings its own, so on a `latin1` or `utf8mb3` database it
 *   would also change every text column's character set and the key-width
 *   sizing the driver derives from it (`schemaBytesPerChar`, 1 → 4 bytes);
 * - the connection names no other character set. knex writes a host's
 *   `connection.charset` into every `CREATE TABLE` as
 *   `default character set …`, ahead of the collation, and a `utf8mb4`
 *   collation beside another character set is refused (ER 1253);
 * - the server lists the name in `information_schema.COLLATIONS`. The family
 *   and version decide which name to want; the server's own list decides
 *   whether it is there, so a guess from the `VERSION()` text never reaches a
 *   `CREATE TABLE` the server would refuse (ER 1273). `utf8mb4_nopad_bin` is
 *   wanted wherever it is listed: only MariaDB has it (10.2.2 and later), and
 *   that holds when the version text does not say MariaDB. Otherwise
 *   `utf8mb4_0900_bin` is wanted on a MySQL 8.0.17 or later that is not TiDB
 *   (TiDB answers `8.0.11-TiDB-…`, and its collations are not measured).
 *
 * Everywhere else the table is created as before, and the driver says so once
 * (`warn`: what is missing is a promise, not a write). Tables created before
 * this release keep the collation they have; nothing here converts one.
 *
 * Module-local functions, not `SqlDriver` methods: the class's `.d.ts`
 * carries its protected members, so a method would move a published entry
 * point.
 */

import type { Knex } from 'knex';
import { isMariaDbServerVersion } from './mysql-column-restatement.js';

/** The exact text collation on MySQL 8.0.17 and later. */
export const MYSQL_EXACT_TEXT_COLLATION = 'utf8mb4_0900_bin';

/** The exact text collation on MariaDB (10.2.2 and later). */
export const MARIADB_EXACT_TEXT_COLLATION = 'utf8mb4_nopad_bin';

/** The oldest MySQL that has {@link MYSQL_EXACT_TEXT_COLLATION}. */
const MYSQL_EXACT_TEXT_COLLATION_SINCE: readonly [number, number, number] = [8, 0, 17];

/**
 * What a server and database answer to "which collation makes text equality
 * exact here?". On `null`, `reason` says why not and `remedy` says what to
 * change: the database's character set or the server for most reasons, the
 * connection's own setting when that is what stands in the way.
 */
export type ExactTextCollationVerdict =
  | { collation: string }
  | { collation: null; reason: string; remedy: string };

/** What to change when the database or the server is what keeps the default. */
const SERVER_REMEDY = 'create the database with CHARACTER SET utf8mb4 on MySQL 8.0.17 or later '
  + `(${MYSQL_EXACT_TEXT_COLLATION}) or on MariaDB 10.2.2 or later (${MARIADB_EXACT_TEXT_COLLATION})`;

/** What to change when the connection's character set is what keeps the default. */
const CONNECTION_REMEDY = "set the connection's charset to utf8mb4, or remove it from the connection settings";

/** What {@link exactTextCollationFor} decides from: the server's answers, and the connection's own setting. */
export interface ExactTextCollationInputs {
  /** `VERSION()`. */
  serverVersion: unknown;
  /** `@@character_set_database`. */
  databaseCharset: unknown;
  /** Which of the two exact names `information_schema.COLLATIONS` lists. */
  listed: readonly string[];
  /** The host's `connection.charset`, which knex writes into every `CREATE TABLE`; absent when unset. */
  connectionCharset?: unknown;
}

/** `8.0.46-0ubuntu0.24.04.6` → `[8, 0, 46]`; `undefined` when the answer does not start with a version. */
function leadingVersion(version: string): [number, number, number] | undefined {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
}

function atLeast(v: readonly number[], floor: readonly number[]): boolean {
  for (let i = 0; i < floor.length; i++) {
    if (v[i]! !== floor[i]!) return v[i]! > floor[i]!;
  }
  return true;
}

/**
 * The exact text collation for these inputs, or `null` with the reason it
 * does not apply. Pure: the decision {@link readExactTextCollation} reads the
 * inputs for.
 */
export function exactTextCollationFor(inputs: ExactTextCollationInputs): ExactTextCollationVerdict {
  const { serverVersion, databaseCharset, listed, connectionCharset } = inputs;
  const charset = typeof databaseCharset === 'string' ? databaseCharset.toLowerCase() : '';
  if (charset !== 'utf8mb4') {
    return {
      collation: null,
      reason: `the database's character set is ${charset || 'unknown'}, not utf8mb4`,
      remedy: SERVER_REMEDY,
    };
  }
  if (typeof connectionCharset === 'string' && connectionCharset !== '' && connectionCharset.toLowerCase() !== 'utf8mb4') {
    return {
      collation: null,
      reason: `the connection names character set ${connectionCharset}, which every CREATE TABLE then carries, not utf8mb4`,
      remedy: CONNECTION_REMEDY,
    };
  }
  if (listed.includes(MARIADB_EXACT_TEXT_COLLATION)) return { collation: MARIADB_EXACT_TEXT_COLLATION };
  const version = typeof serverVersion === 'string' ? serverVersion : '';
  const server = `the server (${version || 'version unknown'})`;
  if (isMariaDbServerVersion(version)) {
    return {
      collation: null,
      reason: `${server} does not list ${MARIADB_EXACT_TEXT_COLLATION}; MariaDB 10.2.2 or later has it`,
      remedy: SERVER_REMEDY,
    };
  }
  if (/tidb/i.test(version)) {
    return { collation: null, reason: `${server} is TiDB, whose collations are not measured`, remedy: SERVER_REMEDY };
  }
  const v = leadingVersion(version);
  if (!v || !atLeast(v, MYSQL_EXACT_TEXT_COLLATION_SINCE)) {
    return {
      collation: null,
      reason: `${server} is not MySQL 8.0.17 or later, which has ${MYSQL_EXACT_TEXT_COLLATION}`,
      remedy: SERVER_REMEDY,
    };
  }
  if (!listed.includes(MYSQL_EXACT_TEXT_COLLATION)) {
    return {
      collation: null,
      reason: `${server} does not list ${MYSQL_EXACT_TEXT_COLLATION} or ${MARIADB_EXACT_TEXT_COLLATION}`,
      remedy: SERVER_REMEDY,
    };
  }
  return { collation: MYSQL_EXACT_TEXT_COLLATION };
}

/** The row array of a `knex.raw` answer: mysql2 answers `[rows, fields]`. */
const rowsOf = (res: any): any[] => (Array.isArray(res?.[0]) ? res[0] : (res?.rows ?? res ?? []));

/** The two exact names, in the order the read looks them up. */
const EXACT_TEXT_COLLATIONS = [MARIADB_EXACT_TEXT_COLLATION, MYSQL_EXACT_TEXT_COLLATION] as const;

/**
 * Reads the server version, the database's character set and which exact
 * names the server lists, in one round-trip, and decides. `names` replaces
 * the two names looked up, in the same slots, for a test that asks a live
 * server about names it does not have; a replaced name stands in for its
 * slot's real one, and the verdict answers it.
 */
export async function readExactTextCollation(
  knex: Knex | Knex.Transaction,
  names: readonly [mariadb: string, mysql: string] = EXACT_TEXT_COLLATIONS,
): Promise<ExactTextCollationVerdict> {
  const row = rowsOf(await knex.raw(
    'SELECT VERSION() AS sv, @@character_set_database AS cs, '
      + "(SELECT COUNT(*) FROM information_schema.COLLATIONS WHERE COLLATION_NAME = ? AND CHARACTER_SET_NAME = 'utf8mb4') AS m0, "
      + "(SELECT COUNT(*) FROM information_schema.COLLATIONS WHERE COLLATION_NAME = ? AND CHARACTER_SET_NAME = 'utf8mb4') AS m1",
    [names[0], names[1]],
  ))[0] ?? {};
  const listed = EXACT_TEXT_COLLATIONS.filter((_, i) => Number(row[`m${i}`]) > 0);
  const verdict = exactTextCollationFor({
    serverVersion: row.sv,
    databaseCharset: row.cs,
    listed,
    connectionCharset: connectionCharsetOf(knex),
  });
  if (verdict.collation === null) return verdict;
  return { collation: names[verdict.collation === MARIADB_EXACT_TEXT_COLLATION ? 0 : 1] };
}

/** The `charset` knex's MySQL table compiler writes into a `CREATE TABLE`: the client's connection settings. */
function connectionCharsetOf(knex: Knex | Knex.Transaction): unknown {
  const settings = (knex as unknown as { client?: { connectionSettings?: { charset?: unknown } } }).client?.connectionSettings;
  return settings?.charset;
}

/** The knex instances whose driver already said, once, that their tables keep the folding default. */
const toldFoldingDefault = new WeakSet<object>();

/**
 * The collation to name on a table about to be created on the MySQL family,
 * or `null` to create it as before. Read per call, not cached: only a table
 * creation asks. The fallback is said once per knex instance. A failed read
 * is not caught: it stops the creation before the `CREATE TABLE`, as a
 * refused `CREATE TABLE` would.
 */
export async function resolveExactTextCollation(
  knex: Knex | Knex.Transaction,
  logger: { warn: (msg: string, meta?: any) => void },
): Promise<string | null> {
  const verdict = await readExactTextCollation(knex);
  if (verdict.collation !== null) return verdict.collation;
  if (!toldFoldingDefault.has(knex)) {
    toldFoldingDefault.add(knex);
    logger.warn(
      `[sql-driver] Tables created on this database keep its default collation, because ${verdict.reason}. `
        + 'Text equality, uniqueness and grouping there follow that collation and may fold case and accents, '
        + `unlike SQLite and PostgreSQL. To get exact text comparison, ${verdict.remedy}.`,
      { reason: verdict.reason },
    );
  }
  return null;
}

/** Names `collation` as the table's default collation; `null` leaves the table as it was. */
export function applyExactTextCollation(table: Knex.CreateTableBuilder, collation: string | null): void {
  if (collation !== null) table.collate(collation);
}
