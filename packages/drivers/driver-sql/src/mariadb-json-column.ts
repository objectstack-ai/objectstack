// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43128] Which columns of a MariaDB table are its `json` columns.
 *
 * MariaDB has no json type of its own. It stores a column declared `json` as
 * `longtext` with the CHECK `json_valid(<column>)` on that column, and its
 * catalog answers `longtext` for it, so the drift check read every json column
 * the platform itself had made as a textual one.
 *
 * The CHECK is what tells the two apart, and `longtext` alone does not: on a
 * column that has it the server marks the values as json and `mysql2` decodes
 * them, and on a plain `longtext` column it does not, so a list written there
 * reads back as one string (both measured on 10.11). That second column is
 * real drift.
 *
 * [#43198] The catalog prints the CHECK's column in the quotes of the session's
 * `sql_mode`: backticks, or double quotes under `ANSI_QUOTES`. Both are read.
 */

import type { Knex } from 'knex';
import { isMariaDbServerVersion } from './mysql-column-restatement.js';

/** What the server answers for an `information_schema` table it does not have. */
const ER_UNKNOWN_TABLE = 1109;

/**
 * The names of `table`'s json columns on MariaDB; none on another server of
 * the MySQL family, whose catalog says `json` itself. `schema` is the database
 * the table is in, the session's own when absent.
 *
 * A MariaDB too old to have `CHECK_CONSTRAINTS` in its catalog answers none,
 * and its columns stay `longtext`. Any other failed read is thrown: an empty
 * answer there would report every json column as drift.
 */
export async function mariadbJsonColumns(knex: Knex, table: string, schema?: string): Promise<ReadonlySet<string>> {
  const [[server]] = (await knex.raw('SELECT VERSION() AS sv')) as unknown as [Array<{ sv: unknown }>];
  if (!isMariaDbServerVersion(server?.sv)) return new Set();
  try {
    const [rows] = (await knex.raw(
      `SELECT c.COLUMN_NAME AS name FROM information_schema.COLUMNS c
         JOIN information_schema.CHECK_CONSTRAINTS k
           ON k.CONSTRAINT_SCHEMA = c.TABLE_SCHEMA AND k.TABLE_NAME = c.TABLE_NAME AND k.CONSTRAINT_NAME = c.COLUMN_NAME
        WHERE c.TABLE_SCHEMA = COALESCE(?, DATABASE()) AND c.TABLE_NAME = ? AND c.DATA_TYPE = 'longtext'
          AND k.CHECK_CLAUSE IN (
            CONCAT('json_valid(\`', REPLACE(c.COLUMN_NAME, '\`', '\`\`'), '\`)'),
            CONCAT('json_valid("', REPLACE(c.COLUMN_NAME, '"', '""'), '")'))`,
      [schema ?? null, table],
    )) as unknown as [Array<{ name: string }>];
    return new Set(rows.map((row) => row.name));
  } catch (error) {
    if ((error as { errno?: unknown } | null)?.errno === ER_UNKNOWN_TABLE) return new Set();
    throw error;
  }
}
