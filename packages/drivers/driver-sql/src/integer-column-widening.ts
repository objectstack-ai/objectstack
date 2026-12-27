// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43978] A field that holds decimals, over a column that holds integers.
 *
 * `createColumn` gives a `rating` an integer column and every other numeric
 * field type `numeric(65,30)` ({@link numericColumnFor}), and the additive sync
 * never revisits an existing column. So a `rating` retyped `number` kept its
 * integer column. MySQL then stored 3.5 as 4 and answered success, PostgreSQL
 * refused the write, and a report filtered by 3.5 failed there.
 *
 * Widening the column keeps every stored integer and refuses no value, so the
 * drift entry is `safe`: a publish of the object, dev auto-reconcile and
 * `os migrate apply` all apply it.
 *
 * ## What is judged
 *
 * The column's present type under the present declaration: `integer` on
 * PostgreSQL or `int` on MySQL, under a field declared an exact-decimal type.
 * The driver builds that pair only for a `rating` retyped since, but the table
 * does not say who built a column, so an integer column made by hand under a
 * `number` field is widened too: its field declares decimals all the same.
 *
 * SQLite keeps a decimal in an integer column, so nothing is reported there. A
 * `real` column is not judged: it is the column an earlier release built for
 * the same declaration, and #16318 ruled that those are left as they are.
 */

import type { Knex } from 'knex';
import { NUMERIC_COLUMN_PRECISION, NUMERIC_COLUMN_SCALE, numericColumnFor } from '@objectstack/spec/data';

import { readMysqlColumnCatalog, restatedMysqlColumnSql } from './mysql-column-restatement.js';
import type { SqlDialectName } from './schema-drift.js';

const EXACT_DECIMAL = `(${NUMERIC_COLUMN_PRECISION},${NUMERIC_COLUMN_SCALE})`;

/** Per dialect, the integer column a `rating` is built with, and the column every other numeric field gets. */
const INTEGER_TO_EXACT = {
  postgres: { integer: 'integer', exact: `numeric${EXACT_DECIMAL}` },
  mysql: { integer: 'int', exact: `decimal${EXACT_DECIMAL}` },
} as const;

/**
 * The column a field declared `type` needs in place of its integer column
 * `physical`, or `null` when there is nothing to widen.
 */
export function widenedIntegerColumn(dialect: SqlDialectName, type: string | undefined, physical: string): string | null {
  if (dialect !== 'postgres' && dialect !== 'mysql') return null;
  if (numericColumnFor(type)?.kind !== 'exact') return null;
  const { integer, exact } = INTEGER_TO_EXACT[dialect];
  return physical.toLowerCase() === integer ? exact : null;
}

/**
 * The apply arm of `widen_integer_to_numeric`. The column keeps its values, its
 * NOT NULL and its DEFAULT.
 *
 * It runs inside a publish request, and a waiting ALTER queues every later
 * statement on the table behind it, so the lock wait is bounded by
 * `lockWaitMs`. A timeout, like any statement the database refuses, is thrown:
 * the caller logs it and reports the entry skipped.
 *
 * Two servers of one cluster both apply a publish, so the column is read again
 * first. One that is no longer an integer answers `true` when it is already
 * widened and `false` otherwise.
 */
export async function widenIntegerColumn(
  knex: Knex,
  dialect: 'postgres' | 'mysql',
  table: string,
  column: string,
  lockWaitMs: number,
): Promise<boolean> {
  return dialect === 'postgres'
    ? widenPostgresColumn(knex, table, column, lockWaitMs)
    : widenMysqlColumn(knex, table, column, lockWaitMs);
}

/** PostgreSQL converts the values, and carries the DEFAULT, by itself. */
async function widenPostgresColumn(knex: Knex, table: string, column: string, lockWaitMs: number): Promise<boolean> {
  return knex.transaction(async (trx) => {
    await trx.raw(`select set_config('lock_timeout', ?, true)`, [`${lockWaitMs}ms`]);
    await trx.raw('LOCK TABLE ?? IN ACCESS EXCLUSIVE MODE', [table]);
    const found = await trx.raw(
      'SELECT data_type FROM information_schema.columns '
        + 'WHERE table_schema = current_schema() AND table_name = ? AND column_name = ?',
      [table, column],
    );
    const dataType = String(found?.rows?.[0]?.data_type ?? '').toLowerCase();
    if (dataType !== INTEGER_TO_EXACT.postgres.integer) return dataType === 'numeric';
    await trx.raw(`ALTER TABLE ?? ALTER COLUMN ?? TYPE ${INTEGER_TO_EXACT.postgres.exact}`, [table, column]);
    return true;
  });
}

/**
 * MySQL's `MODIFY` drops whatever it does not repeat, so the whole column is
 * restated from the catalog. `lock_wait_timeout` belongs to the session, so one
 * connection is pinned and its value put back before the pool has it again.
 */
async function widenMysqlColumn(knex: Knex, table: string, column: string, lockWaitMs: number): Promise<boolean> {
  return knex.transaction(async (trx) => {
    const [prior] = await trx.raw('SELECT @@session.lock_wait_timeout AS seconds');
    await trx.raw('SET SESSION lock_wait_timeout = ?', [Math.ceil(lockWaitMs / 1000)]);
    try {
      const cat = await readMysqlColumnCatalog(trx, table, column);
      if (cat?.dataType !== INTEGER_TO_EXACT.mysql.integer) return cat?.dataType === 'decimal';
      // MariaDB's catalog holds a DEFAULT as the SQL that states it, and `NULL` for none.
      const defaultSql = cat.mariadb ? (cat.columnDefault === 'NULL' ? null : cat.columnDefault) : undefined;
      const definition = restatedMysqlColumnSql(trx, cat, { columnType: INTEGER_TO_EXACT.mysql.exact, defaultSql });
      await trx.raw(`ALTER TABLE ?? MODIFY ?? ${definition}`, [table, column]);
      return true;
    } finally {
      await trx.raw('SET SESSION lock_wait_timeout = ?', [Number(prior[0].seconds)]);
    }
  });
}
