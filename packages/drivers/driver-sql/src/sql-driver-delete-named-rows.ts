// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44872] The DELETE of rows named by id, on MySQL.
 *
 * MySQL waits for every row a DELETE reads, also the ones it does not delete.
 * When the ids are a large share of the table, or its statistics are behind, it
 * prefers to read all of it, and then waits at rows another transaction holds.
 * Two transactions that each hold rows of their own and delete them end in a
 * deadlock that way, although they share none. So the statement is told to go
 * through the primary key, and reads the rows it names only. Measured on 8.0.46.
 *
 * An UPDATE needs no such care: at read committed MySQL passes over a row that
 * another transaction holds and that does not match. A locked read of many ids
 * can read the whole table too, and there the same hint does not prevent it: a
 * scan of the whole primary key satisfies it.
 */

import type { DriverOptions } from '@objectstack/spec/data';
import type { Knex } from 'knex';
import type { SqlDriver } from './sql-driver.js';

interface DeleteNamedRowsHost {
  readonly knex: SqlDriver['knex'];
  readonly physicalTableByObject: SqlDriver['physicalTableByObject'];
}

/** Whether the condition binds the rows to a list of ids, alone or beside other terms. */
export function namesRows(where: unknown): boolean {
  if (typeof where !== 'object' || where === null) return false;
  const { id, $and } = where as { id?: { $in?: unknown } | null; $and?: unknown };
  return Array.isArray(id?.$in) || (Array.isArray($and) && $and.some(namesRows));
}

/**
 * Issue `builder`, whose condition names the rows, as a DELETE and answer its count.
 *
 * The builder must already be tenant-scoped (`applyTenantScope`); this function
 * applies no scope itself.
 *
 * Not on a federated object: its `id` may be another column than the primary
 * key of the remote table. A server that does not know the hint (MariaDB, MySQL
 * before 8.0.20) reads it as a comment or answers a warning, and deletes as before.
 */
export async function deleteNamedRows(host: DeleteNamedRowsHost, object: string, builder: Knex.QueryBuilder, options: DriverOptions | undefined): Promise<number> {
  if (host.knex.client.dialect !== 'mysql' || host.physicalTableByObject[object] !== undefined) return builder.delete();
  // knex drops `hintComment` on a DELETE, so the compiled statement gets it here.
  const { sql, bindings } = builder.delete().toSQL();
  const hinted = sql.replace(/^delete from (`[^`]+`) /, 'delete /*+ INDEX($1 PRIMARY) */ from $1 ');
  const runner = (options?.transaction as Knex.Transaction | undefined) ?? host.knex;
  const [answer] = await runner.raw(hinted, bindings as Knex.RawBinding[]);
  return answer.affectedRows;
}
