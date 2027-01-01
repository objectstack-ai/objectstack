// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43505] One table's columns on PostgreSQL and MySQL, facts and declared
 * order in ONE catalog query.
 *
 * knex's `columnInfo()` answers the facts keyed by column name with no
 * `ORDER BY`, so `introspectColumns` paid a second read of the same view for
 * the order (#11163). `information_schema.columns` is slow on PostgreSQL
 * (about 6 ms a read with no network), and a schema sync reads every table.
 *
 * The answer has `columnInfo()`'s shape and values, in ordinal order: the same
 * view, the same scoping (PostgreSQL: the named schema or `current_schema()`;
 * MySQL: the connection's database, whatever `schema` says, as `columnInfo()`
 * does there), and on the MySQL family the literal text `NULL` that MariaDB
 * reports for "no default" read as `null`.
 */

import type { Knex } from 'knex';

/** One column as knex's `columnInfo()` reports it. */
export interface ColumnFacts {
  type: string;
  nullable: boolean;
  maxLength: number | string | null;
  defaultValue: unknown;
  /** A decimal column's declared digits; `columnInfo()` does not report them. */
  numericPrecision?: number;
  numericScale?: number;
  /** [#45994] How many bits a `bit` column holds; `columnInfo()` does not report them for MySQL. */
  bits?: number;
}

/**
 * The declared digits of a DECIMAL column, from the catalog's
 * `numeric_precision` / `numeric_scale`. Only a decimal: the same two columns
 * count BITS for an integer or a float on PostgreSQL. A decimal declared
 * without digits has neither on PostgreSQL (`numeric`), and its database's own
 * on MySQL (10, 0) and SQL Server (18, 0).
 */
export function decimalDigits(row: {
  data_type?: unknown;
  numeric_precision?: unknown;
  numeric_scale?: unknown;
}): Pick<ColumnFacts, 'numericPrecision' | 'numericScale'> {
  if (!/^(numeric|decimal)$/i.test(String(row.data_type ?? ''))) return {};
  if (row.numeric_precision == null || row.numeric_scale == null) return {};
  return { numericPrecision: Number(row.numeric_precision), numericScale: Number(row.numeric_scale) };
}

const FACTS = `SELECT column_name AS column_name, data_type AS data_type, is_nullable AS is_nullable,
        column_default AS column_default, character_maximum_length AS max_length,
        numeric_precision AS numeric_precision, numeric_scale AS numeric_scale
   FROM information_schema.columns
  WHERE table_name = ?`;

/** The table's columns by name, inserted in declared order; empty when there is no such table. */
export async function orderedColumnFacts(
  knex: Knex,
  dialect: 'postgres' | 'mysql',
  tableName: string,
  schema?: string,
): Promise<Map<string, ColumnFacts>> {
  let rows: any[];
  if (dialect === 'postgres') {
    const result = await knex.raw(
      `${FACTS}
    AND table_catalog = current_database()
    AND table_schema = ${schema === undefined ? 'current_schema()' : '?'}
  ORDER BY ordinal_position`,
      schema === undefined ? [tableName] : [tableName, schema],
    );
    rows = result.rows;
  } else {
    const result = await knex.raw(
      `${FACTS}
    AND table_schema = DATABASE()
  ORDER BY ordinal_position`,
      [tableName],
    );
    rows = result[0];
  }
  return new Map(
    rows.map((row): [string, ColumnFacts] => [
      row.column_name,
      {
        type: row.data_type,
        nullable: row.is_nullable === 'YES',
        maxLength: row.max_length,
        defaultValue: dialect === 'mysql' && row.column_default === 'NULL' ? null : row.column_default,
        ...decimalDigits(row),
        // PostgreSQL counts a `bit` as it counts a text, MySQL as it counts a number.
        ...(/^bit$/i.test(row.data_type) && { bits: Number(row.max_length ?? row.numeric_precision ?? 1) }),
      },
    ]),
  );
}
