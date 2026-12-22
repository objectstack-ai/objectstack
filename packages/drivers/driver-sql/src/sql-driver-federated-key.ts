// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42787] The key of a row whose caller supplied none, in a form the table's
 * key column can hold.
 *
 * The driver mints a nanoid for such a row, which is the platform's own key: a
 * table the platform makes keys on `varchar(255)`. An imported table
 * (ADR-0015 `external`) keys as its own system decided, and two common shapes
 * refuse a nanoid outright: a uuid column (`uniqueidentifier`, `RAW(16)`) and a
 * number the database hands out (`IDENTITY`, a sequence default, a trigger).
 *
 * So the column's type is read from the database's catalog and decides
 * ({@link InsertKeySource}). Read rather than declared, for the reason
 * `oracleRawUuidColumns` gives: a `text` id field is the pairing for all of
 * them, so nothing an author writes tells them apart.
 *
 * # Which databases ask
 *
 * SQL Server and Oracle. On every other dialect the answer is `'nanoid'` with
 * no read, as before this module.
 *
 * # What a read costs, and when it fails
 *
 * One catalog query per table per connection pool, the first time a row
 * arrives without a key. A table the platform made is read too and answers
 * `'nanoid'`: its `varchar` key is what the catalog says it is. A read that
 * fails, or finds no such column (a synonym, a table the login cannot see),
 * answers `'nanoid'` and records nothing, so the next insert asks again.
 *
 * The module imports `sql-driver.ts` for types only, so the two modules form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import { randomUUID } from 'node:crypto';
import type { DriverOptions } from '@objectstack/spec/data';
import type { Knex } from 'knex';
import { nanoid } from 'nanoid';
import { DEFAULT_ID_LENGTH } from './sql-driver-top-level.js';
import type { SqlDriver } from './sql-driver.js';

/**
 * Who makes the key of a row that arrived without one.
 *
 * - `'nanoid'`: the driver, the platform's own form. A text key column.
 * - `'uuid'`: the driver, a random uuid. A uuid key column, with or without a
 *   default of its own: a uuid written is the one form it always accepts.
 * - `'database'`: the database. A numeric key column can hold neither form, so
 *   the INSERT names no key at all, and the identity, default or trigger that
 *   fills it does. Where nothing fills it, the database's own refusal says the
 *   key is missing.
 */
export type InsertKeySource = 'nanoid' | 'uuid' | 'database';

/** The `SqlDriver` members this module reads; both insert facets' hosts carry them. */
export interface InsertKeyHost {
  getBuilder: SqlDriver['getBuilder'];
  readonly isMssql: SqlDriver['isMssql'];
  readonly isOracle: SqlDriver['isOracle'];
  remoteColumn: SqlDriver['remoteColumn'];
}

const MSSQL_NUMERIC = new Set(['tinyint', 'smallint', 'int', 'bigint', 'decimal', 'numeric', 'float', 'real', 'money', 'smallmoney']);
const ORACLE_NUMERIC = new Set(['NUMBER', 'FLOAT', 'BINARY_FLOAT', 'BINARY_DOUBLE']);

/** The readings, per root knex client: a reconnect starts with none. */
const readings = new WeakMap<object, Map<string, InsertKeySource>>();

/** What makes the key of a row `object` is given without one. See the module docblock. */
export async function insertKeySource(host: InsertKeyHost, object: string, options?: DriverOptions): Promise<InsertKeySource> {
  if (!host.isMssql && !host.isOracle) return 'nanoid';
  // No options: the root client is the cache's key. The builder is where the
  // object's physical table and schema are resolved, as its INSERT gets them.
  const builder = host.getBuilder(object) as unknown as {
    client: Knex.Client;
    _single?: { table?: unknown; schema?: unknown };
  };
  const table = builder._single?.table;
  if (typeof table !== 'string') return 'nanoid';
  const schema = typeof builder._single?.schema === 'string' ? builder._single.schema : undefined;
  const column = host.remoteColumn(object, 'id', 'id');

  let known = readings.get(builder.client);
  if (known === undefined) readings.set(builder.client, (known = new Map()));
  const key = JSON.stringify([schema ?? null, table, column]);
  const held = known.get(key);
  if (held !== undefined) return held;

  // `remoteName` may spell its schema (`dbo.customers`), which knex splits in
  // the statement; the catalog is asked for the same relation.
  const path = [...(schema === undefined ? [] : [schema]), ...table.split('.')];
  // On the caller's own connection inside its transaction: a second one could
  // wait on a pool the transaction holds.
  const runner = (options?.transaction ?? builder.client) as Pick<Knex, 'raw'>;
  let read: InsertKeySource | undefined;
  try {
    read = host.isMssql ? await mssqlKeySource(runner, path, column) : await oracleKeySource(runner, path, column);
  } catch {
    return 'nanoid';
  }
  if (read === undefined) return 'nanoid';
  known.set(key, read);
  return read;
}

/** `OBJECT_ID` resolves the name as the INSERT does; an alias type answers as the type it is made of. */
async function mssqlKeySource(runner: Pick<Knex, 'raw'>, path: string[], column: string): Promise<InsertKeySource | undefined> {
  const relation = path.map((part) => `[${part.replace(/]/g, ']]')}]`).join('.');
  const rows = (await runner.raw(
    'SELECT TYPE_NAME(system_type_id) AS type FROM sys.columns WHERE object_id = OBJECT_ID(?) AND name = ?',
    [relation, column],
  )) as unknown as Array<{ type: string }>;
  const type = rows[0]?.type;
  if (type === undefined) return undefined;
  if (type === 'uniqueidentifier') return 'uuid';
  return MSSQL_NUMERIC.has(type) ? 'database' : 'nanoid';
}

/** The owner is resolved as `oracleRawUuidColumns` resolves it. */
async function oracleKeySource(runner: Pick<Knex, 'raw'>, path: string[], column: string): Promise<InsertKeySource | undefined> {
  const table = path[path.length - 1]!;
  const owner = path.length > 1 ? path[path.length - 2]! : undefined;
  const rows = (await runner.raw(
    `SELECT DATA_TYPE, DATA_LENGTH FROM ALL_TAB_COLUMNS WHERE OWNER = ${owner === undefined ? `SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA')` : '?'} ` +
      'AND TABLE_NAME = ? AND COLUMN_NAME = ?',
    [...(owner === undefined ? [] : [owner]), table, column],
  )) as unknown as Array<{ DATA_TYPE: string; DATA_LENGTH: number }>;
  const found = rows[0];
  if (found === undefined) return undefined;
  if (found.DATA_TYPE === 'RAW' && found.DATA_LENGTH === 16) return 'uuid';
  return ORACLE_NUMERIC.has(found.DATA_TYPE) ? 'database' : 'nanoid';
}

/** Give `row` the key `source` makes, or none at all where the database makes it. */
export function assignInsertKey(row: Record<string, any>, source: InsertKeySource): void {
  // Not `id: undefined`: knex writes DEFAULT for that, which SQL Server refuses on an identity column.
  if (source === 'database') delete row.id;
  else row.id = source === 'uuid' ? randomUUID() : nanoid(DEFAULT_ID_LENGTH);
}

/**
 * Run an INSERT on a dialect whose INSERT answers no stored rows, and give each
 * of `written` that carries no key the one the database made for it, so
 * `readBackInsertedRows` can read the row by it. `written` and `formatted` are
 * the same rows in the same order, the second as the statement sends them.
 *
 * Only Oracle reaches the second arm: `'database'` is answered on SQL Server and
 * Oracle alone, and SQL Server's INSERT answers its rows.
 */
export async function insertLearningKeys(
  builder: Knex.QueryBuilder,
  idColumn: string,
  written: Record<string, any>[],
  formatted: Record<string, any>[],
): Promise<void> {
  if (written.every((row) => row.id !== undefined)) {
    await builder.insert(formatted);
    return;
  }
  const answered = (await builder.insert(formatted).returning(idColumn)) as Array<Record<string, any>>;
  written.forEach((row, i) => {
    if (row.id === undefined) row.id = answered[i]?.[idColumn];
  });
}
