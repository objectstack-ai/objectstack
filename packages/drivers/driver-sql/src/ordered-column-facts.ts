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

const FACT_COLUMNS = `column_name AS column_name, data_type AS data_type, is_nullable AS is_nullable,
        column_default AS column_default, character_maximum_length AS max_length,
        numeric_precision AS numeric_precision, numeric_scale AS numeric_scale`;

const FACTS = `SELECT ${FACT_COLUMNS}
   FROM information_schema.columns
  WHERE table_name = ?`;

/** One catalog row as `columnInfo()` would report it. */
function factsOf(dialect: 'postgres' | 'mysql', row: any): ColumnFacts {
  return {
    type: row.data_type,
    nullable: row.is_nullable === 'YES',
    maxLength: row.max_length,
    defaultValue: dialect === 'mysql' && row.column_default === 'NULL' ? null : row.column_default,
    ...decimalDigits(row),
    // PostgreSQL counts a `bit` as it counts a text, MySQL as it counts a number.
    ...(/^bit$/i.test(row.data_type) && { bits: Number(row.max_length ?? row.numeric_precision ?? 1) }),
  };
}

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
  return new Map(rows.map((row): [string, ColumnFacts] => [row.column_name, factsOf(dialect, row)]));
}

/**
 * [#48589] {@link orderedColumnFacts} of many tables in ONE catalog query, by
 * table name. A table the database does not have is not in the answer.
 */
export async function orderedColumnFactsOf(
  knex: Knex,
  dialect: 'postgres' | 'mysql',
  tables: readonly string[],
): Promise<Map<string, Map<string, ColumnFacts>>> {
  const read = (named: string, scope: string, bindings: unknown[]) =>
    knex.raw(
      `SELECT table_name AS table_name, ${FACT_COLUMNS}
   FROM information_schema.columns
  WHERE table_name ${named}
    AND ${scope}
  ORDER BY table_name, ordinal_position`,
      bindings as any,
    );
  const rows: any[] = dialect === 'postgres'
    ? (await read('= ANY (?::text[])', 'table_catalog = current_database() AND table_schema = current_schema()', [[...tables]])).rows
    : (await read(`IN (${tables.map(() => '?').join(', ')})`, 'table_schema = DATABASE()', [...tables]))[0];
  const byTable = new Map<string, Map<string, ColumnFacts>>();
  for (const row of rows) {
    let facts = byTable.get(row.table_name);
    if (!facts) byTable.set(row.table_name, (facts = new Map()));
    facts.set(row.column_name, factsOf(dialect, row));
  }
  return byTable;
}
