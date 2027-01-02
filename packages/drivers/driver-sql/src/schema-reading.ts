// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48589] The columns and indexes of MANY tables in two catalog statements.
 *
 * A start syncs every table, and each one asked the catalog about itself alone:
 * is it there, its columns, its indexes, which of them are invalid, its indexes
 * again. Nothing changes on most starts, so a start was mostly waiting: about
 * six questions a table, each one trip to the database. `syncSchemasBatch`
 * reads all of them here first and hands each table its own part.
 *
 * ## What a kept reading may decide
 *
 * Only that nothing has to be done. It is older than the read it replaces: the
 * tables before this one were synced in between, and another replica can be
 * starting too. So whoever finds something missing or different in it drops it
 * and asks the database again before it alters, refuses or reports anything.
 *
 * ## What is left out
 *
 * A table that is not in the answer has no entry, and its sync reads it the
 * per-table way. That is a table that does not exist, and also each of these:
 *
 * - PostgreSQL: a table with an INVALID index, which needs one more question
 *   (is another session building it right now?);
 * - MySQL: a table with a hash-shadow index or a `longtext` column, each of
 *   which needs its own read to be understood (the shadow's key, MariaDB's json).
 *
 * The rows are read by the same functions as the per-table reads, so the two
 * cannot answer differently about one table.
 */

import type { Knex } from 'knex';
import { orderedColumnFactsOf } from './ordered-column-facts.js';
import { isHashShadowCarrier, type PhysicalIndex } from './schema-drift.js';
import type { IntrospectedColumn } from './sql-driver.js';
import { columnsOfFacts, mysqlIndexesOf, postgresIndexesOf } from './sql-driver-introspection.js';
import { postgresRelationSpellings } from './sql-driver-introspection-table.js';

/**
 * One table as last read, for the sync that is working on it. A key is absent
 * when nothing was read, or when the sync changed what was: the next step reads
 * the table again.
 */
export interface TableReading {
  columns?: IntrospectedColumn[];
  indexes?: PhysicalIndex[];
}

/** Table name → its reading. A table with no entry is read on its own. */
export type SchemaReading = Map<string, TableReading>;

/** The columns and indexes of `tables`, in two statements however many there are. */
export async function readTablesTogether(
  knex: Knex,
  dialect: 'postgres' | 'mysql',
  tables: readonly string[],
): Promise<SchemaReading> {
  const reading: SchemaReading = new Map();
  if (tables.length === 0) return reading;
  for (const [table, facts] of await orderedColumnFactsOf(knex, dialect, tables)) {
    if (dialect === 'mysql' && [...facts.values()].some((f) => f.type === 'longtext')) continue;
    reading.set(table, {
      columns: columnsOfFacts([...facts.keys()], Object.fromEntries(facts), { isMysql: dialect === 'mysql', isSqlite: false }),
      indexes: [],
    });
  }
  const present = [...reading.keys()];
  if (present.length === 0) return reading;
  for (const [table, rows] of await indexRowsOf(knex, dialect, present)) {
    const entry = reading.get(table);
    if (!entry) continue;
    if (dialect === 'postgres') {
      const { indexes, invalid } = postgresIndexesOf(rows);
      if (invalid.size > 0) reading.delete(table);
      else entry.indexes = indexes;
    } else {
      const indexes = mysqlIndexesOf(rows);
      if (indexes.some((i) => isHashShadowCarrier(i))) reading.delete(table);
      else entry.indexes = indexes;
    }
  }
  return reading;
}

/** The catalog's index rows by table, each table's in the order its own read has them. */
async function indexRowsOf(knex: Knex, dialect: 'postgres' | 'mysql', tables: readonly string[]): Promise<Map<string, any[]>> {
  let rows: any[];
  if (dialect === 'postgres') {
    const spellings = tables.map((t) => postgresRelationSpellings(t));
    const result: any = await knex.raw(
      `SELECT t.name AS table_name, i.relname AS index_name, ix.indisunique AS is_unique, ix.indisprimary AS is_primary,
              (ix.indpred IS NOT NULL) AS is_partial, ix.indisvalid AS is_valid,
              pg_get_indexdef(ix.indexrelid) AS indexdef
         FROM unnest(?::text[], ?::text[], ?::text[]) AS t(name, whole, qualified)
         JOIN pg_index ix ON ix.indrelid = COALESCE(to_regclass(t.whole), to_regclass(t.qualified))
         JOIN pg_class i ON i.oid = ix.indexrelid
        ORDER BY t.name, i.relname`,
      [[...tables], spellings.map((s) => s[0]), spellings.map((s) => s[1])] as any,
    );
    rows = result.rows;
  } else {
    // `EXPRESSION` is MySQL 8.0.13 and later; see `introspectIndexes`.
    const read = (columns: string) =>
      knex.raw(
        `SELECT TABLE_NAME AS table_name, ${columns}
           FROM information_schema.STATISTICS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${tables.map(() => '?').join(', ')})
          ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
        [...tables],
      );
    let result: any;
    try {
      result = await read('INDEX_NAME, NON_UNIQUE, COLUMN_NAME, EXPRESSION');
    } catch {
      result = await read('INDEX_NAME, NON_UNIQUE, COLUMN_NAME');
    }
    rows = result[0];
  }
  const byTable = new Map<string, any[]>();
  for (const row of rows) {
    const list = byTable.get(row.table_name);
    if (list) list.push(row);
    else byTable.set(row.table_name, [row]);
  }
  return byTable;
}
