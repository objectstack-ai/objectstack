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
 * - MySQL 8.0.17+: `utf8mb4_0900_bin`. MariaDB has no such name (ER 1273).
 * - MariaDB: `utf8mb4_nopad_bin`. MySQL has no such name.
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
 * - the server has the name: MySQL 8.0.17 or later, or MariaDB. An older
 *   MySQL, or a server that only reports a MySQL version (TiDB answers
 *   `8.0.11-TiDB-…`), keeps today's behaviour.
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

/** The exact text collation on MariaDB. */
export const MARIADB_EXACT_TEXT_COLLATION = 'utf8mb4_nopad_bin';

/** The oldest MySQL that has {@link MYSQL_EXACT_TEXT_COLLATION}. */
const MYSQL_EXACT_TEXT_COLLATION_SINCE: readonly [number, number, number] = [8, 0, 17];

/** What a server and database answer to "which collation makes text equality exact here?". */
export type ExactTextCollationVerdict =
  | { collation: string }
  | { collation: null; reason: string };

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
 * The exact text collation for a server answering `serverVersion` to
 * `VERSION()` and a database whose character set is `databaseCharset`
 * (`@@character_set_database`), or `null` with the reason it does not apply.
 * Pure: the decision {@link readExactTextCollation} reads the inputs for.
 */
export function exactTextCollationFor(serverVersion: unknown, databaseCharset: unknown): ExactTextCollationVerdict {
  const charset = typeof databaseCharset === 'string' ? databaseCharset.toLowerCase() : '';
  if (charset !== 'utf8mb4') {
    return {
      collation: null,
      reason: `the database's character set is ${charset || 'unknown'}, not utf8mb4`,
    };
  }
  const version = typeof serverVersion === 'string' ? serverVersion : '';
  if (isMariaDbServerVersion(version)) return { collation: MARIADB_EXACT_TEXT_COLLATION };
  const v = leadingVersion(version);
  if (v && atLeast(v, MYSQL_EXACT_TEXT_COLLATION_SINCE) && !/tidb/i.test(version)) {
    return { collation: MYSQL_EXACT_TEXT_COLLATION };
  }
  return {
    collation: null,
    reason: `the server (${version || 'version unknown'}) has no ${MYSQL_EXACT_TEXT_COLLATION}; MySQL 8.0.17 or later, or MariaDB, has an exact one`,
  };
}

/** The row array of a `knex.raw` answer: mysql2 answers `[rows, fields]`. */
const rowsOf = (res: any): any[] => (Array.isArray(res?.[0]) ? res[0] : (res?.rows ?? res ?? []));

/** Reads the server version and the database's character set, and decides. One round-trip. */
export async function readExactTextCollation(knex: Knex | Knex.Transaction): Promise<ExactTextCollationVerdict> {
  const row = rowsOf(await knex.raw('SELECT VERSION() AS sv, @@character_set_database AS cs'))[0] ?? {};
  return exactTextCollationFor(row.sv, row.cs);
}

/** The knex instances whose driver already said, once, that their tables keep the folding default. */
const toldFoldingDefault = new WeakSet<object>();

/**
 * The collation to name on a table about to be created on the MySQL family,
 * or `null` to create it as before. Read per call (only a table creation asks,
 * and the database's character set can change between two of them); the
 * fallback is said once per knex instance. A failed read is not caught: the
 * `CREATE TABLE` it precedes runs on the same connection.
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
        + 'unlike SQLite and PostgreSQL. To get exact text comparison, create the database with '
        + `CHARACTER SET utf8mb4 on MySQL 8.0.17 or later (${MYSQL_EXACT_TEXT_COLLATION}) or on MariaDB (${MARIADB_EXACT_TEXT_COLLATION}).`,
      { reason: verdict.reason },
    );
  }
  return null;
}

/** Names `collation` as the table's default collation; `null` leaves the table as it was. */
export function applyExactTextCollation(table: Knex.CreateTableBuilder, collation: string | null): void {
  if (collation !== null) table.collate(collation);
}
