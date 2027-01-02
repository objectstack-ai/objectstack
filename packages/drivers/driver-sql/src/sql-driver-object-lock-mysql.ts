// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45965] The lock of an object (`sql-driver-object-lock.ts`) on MySQL.
 *
 * MySQL has no lock by name that several transactions can share and that ends
 * with the transaction: `GET_LOCK` is held alone and belongs to the session. So
 * the lock is a row, locked `for share` or `for update`, in a table this driver
 * keeps for nothing else. InnoDB serves the requests for one row in turn, so a
 * write of a rule gets it under saves that keep coming.
 *
 * ## The rows are made once, and a request adds none of its own
 *
 * A row made at the first request for its object would be made inside a save: in
 * that save's own transaction it keeps the other saves out to the commit and can
 * end two of them in a deadlock, and on a second connection it can wait for the
 * pool the saves have emptied. So the table is made with its
 * {@link OBJECT_LOCK_ROWS} rows when the schema is, and an object takes the row
 * its number falls on. Where the start did not make it, the first request makes
 * the whole table, on a connection of its own. Two objects can fall on one row,
 * which costs a wait and nothing else.
 *
 * The table has to be an InnoDB table. Its engine is read when the table is
 * looked for, and a table of any other is refused like a missing one. The answer
 * is a refusal and not `undefined`, because `objectLockFor` answers at once and
 * the engine takes a statement to read; and each request looks again, so nothing
 * has to be restarted once the table is put right.
 *
 * [#48445] The rows after those of the objects are for records, one of them for
 * the record a save names or a delete removes (`sql-driver-row-hold-mysql.ts`).
 * A table that an earlier release made has none, and gets them at the next start.
 *
 * ⛔ Neither the table's name, nor the count of rows, nor the number may change,
 * not even between releases: a server that locks another row for the same name
 * keeps nobody in order, and nothing says so. The test pins them.
 *
 * ## The level is remembered, not asked for
 *
 * `@@transaction_isolation` answers the level of the session. The one an open
 * transaction was given is shown only to an account with more privileges than a
 * deployment's has. So `beginTransaction` notes what it asked for
 * (`openMysqlTransaction`), and where it asked for nothing the session's level is
 * the transaction's. A transaction this driver did not open is refused: its level
 * is not known, and a wrong answer would have the caller trust an old read.
 *
 * ## What differs from PostgreSQL
 *
 * - Rolling back a savepoint keeps a lock that was taken in it, unless the
 *   transaction had touched no table before the savepoint: the server then
 *   rolls the whole of it back.
 * - A wait that ends without the lock leaves the transaction as it was, but where
 *   `innodb_rollback_on_timeout` is on.
 * - A wait is counted in whole seconds, and the shortest is one.
 *
 * Only where the server is MySQL itself, from 8.0.1, and the schema is this
 * platform's to change. MariaDB and TiDB are not proved.
 *
 * The module imports `sql-driver.ts` for types only, so the two form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import { runWithLockWaitLimit } from '@objectstack/core';
import type { DriverObjectLockAnswer, DriverObjectLockMode, DriverObjectLockRequest } from '@objectstack/spec/contracts';
import type { IsolationLevel } from '@objectstack/spec/shared';
import type { Knex } from 'knex';
import { serverProductOf, skipsLockedRows } from './sql-driver-skip-locked.js';
import { openMysqlTransaction } from './sql-driver-transactions.js';

export const OBJECT_LOCK_TABLE = '_objectstack_object_lock';
/** A power of two, so the row of a number is its low bits. */
export const OBJECT_LOCK_ROWS = 4096;
/**
 * [#48445] The rows for records follow those for objects, so that neither ever waits for the other. A power of two as well.
 *
 * Many more than for objects, because one transaction takes hundreds of them and
 * two that share two rows can end in a deadlock. 200 saves in one transaction
 * beside a delete that takes 200 records with it: of 80 deletes, 25 were refused
 * with 4,096 rows, 1 with 65,536 and none with 262,144. Making those takes about
 * a second, once, and they take 7 MB.
 */
export const RECORD_LOCK_ROWS = 262_144;
/** Every row of the table: 0 up to this number. */
export const LOCK_TABLE_ROWS = OBJECT_LOCK_ROWS + RECORD_LOCK_ROWS;
/** The rows of one insert: under half a megabyte, for a server with a small `max_allowed_packet`. */
const ROWS_AT_ONCE = 50_000;

/** The row an object locks. */
export function objectLockRow(number: number): number {
  return number & (OBJECT_LOCK_ROWS - 1);
}

const LOCKING: Record<DriverObjectLockMode, string> = { shared: 'for share', exclusive: 'for update' };

const codeOf = (error: unknown): unknown => (error as { code?: unknown } | null | undefined)?.code;

/** Whether the server behind this knex gives the lock, as `connect()` read it. */
export function mysqlGivesObjectLocks(knex: Knex): boolean {
  return serverProductOf(knex) === 'mysql' && skipsLockedRows(knex);
}

/** The table of a driver's database, being made or found whole. One that failed is tried again. */
const tables = new WeakMap<object, Promise<void>>();
/** The drivers whose table was found whole, for a caller that has to answer at once. */
const whole = new WeakSet<object>();

/** [#48445] Whether the table was there with all its rows when it was last looked at. */
export function lockTableIsWhole(knex: Knex): boolean {
  return whole.has(knex);
}

/** The table, or a row of it, was not there: the next request looks again. */
export function forgetLockTable(knex: Knex): void {
  tables.delete(knex);
  whole.delete(knex);
}

/** Make the table and its rows where they are missing. Runs on a connection of its own, never on a caller's transaction: DDL would commit it. */
export function ensureObjectLockTable(knex: Knex): Promise<void> {
  const known = tables.get(knex);
  if (known) return known;
  const made = makeTable(knex);
  tables.set(knex, made);
  made.then(() => whole.add(knex), () => tables.delete(knex));
  return made;
}

/** The table is there, and it is not an InnoDB table. */
class WrongEngine extends Error {}

async function lookAtTable(knex: Knex): Promise<{ n: unknown; engine: string | null }> {
  return (await knex.raw(
    `select count(*) as n, (select engine from information_schema.tables where table_schema = database() and table_name = '${OBJECT_LOCK_TABLE}') as engine from ${OBJECT_LOCK_TABLE}`,
  ))[0][0];
}

async function makeTable(knex: Knex): Promise<void> {
  // Looked at first: an account that may not create tables is fine where the table is there.
  const found = await lookAtTable(knex).catch(async (error: unknown) => {
    if (codeOf(error) !== 'ER_NO_SUCH_TABLE') throw error;
    await knex.raw(`create table if not exists ${OBJECT_LOCK_TABLE} (number int not null primary key) engine = InnoDB`);
    // Looked at again: another server, or a person, may have made it first.
    return lookAtTable(knex);
  });
  if (found.engine?.toLowerCase() !== 'innodb') {
    throw new WrongEngine(`The table ${OBJECT_LOCK_TABLE} uses the storage engine ${found.engine} and has to use InnoDB.`);
  }
  if (Number(found.n) >= LOCK_TABLE_ROWS) return;
  // Only the missing ones: one that is there may be locked by a save, and the insert would wait for it.
  const [there] = await knex.raw<[Array<{ number: number }>]>(`select number from ${OBJECT_LOCK_TABLE}`);
  const numbers = new Set(there.map(({ number }) => number));
  const missing = Array.from({ length: LOCK_TABLE_ROWS }, (_, number) => number).filter((number) => !numbers.has(number));
  if (missing.length === 0) return;
  // One transaction, so the rows are there all or not at all. Another server may be making them too: both go upwards, so one waits for the other.
  await knex.transaction(async (trx) => {
    for (let from = 0; from < missing.length; from += ROWS_AT_ONCE) {
      const values = missing.slice(from, from + ROWS_AT_ONCE).map((number) => `(${number})`).join(',');
      await trx.raw(`insert into ${OBJECT_LOCK_TABLE} (number) values ${values} on duplicate key update number = number`);
    }
  });
}

/** Why a request got no answer. `fault` is any other error of the database. */
export type MysqlObjectLockFailure = 'not-our-transaction' | 'no-row' | 'wrong-engine' | 'wait-ended' | 'fault';

const FAILURES: ReadonlyMap<unknown, MysqlObjectLockFailure> = new Map([
  ['ER_NO_SUCH_TABLE', 'no-row'],
  ['ER_LOCK_WAIT_TIMEOUT', 'wait-ended'],
  // A limit on the time of a SELECT.
  ['ER_QUERY_TIMEOUT', 'wait-ended'],
]);

/** `refused` makes the error a request without an answer ends in. */
export async function takeMysqlObjectLock(
  knex: Knex,
  number: number,
  { mode, transaction, waitMs }: DriverObjectLockRequest,
  refused: (why: MysqlObjectLockFailure, cause?: unknown) => Error,
): Promise<DriverObjectLockAnswer> {
  const trx = transaction as Knex.Transaction;
  const opened = await openMysqlTransaction(trx);
  if (!opened) throw refused('not-our-transaction');

  const failed = (error?: unknown): Error => {
    const why = error === undefined ? 'no-row' : error instanceof WrongEngine ? 'wrong-engine' : (FAILURES.get(codeOf(error)) ?? 'fault');
    // The row, or the whole table, was taken away under this process: the next request makes it again.
    if (why === 'no-row') forgetLockTable(knex);
    return refused(why, error);
  };
  // Awaited in here: knex sends a statement at its `then`, and that has to be inside the scope of the limit.
  const ask = async (how: string): Promise<Array<{ level: string }>> => {
    const [found] = await trx.raw<[Array<{ level: string }>]>(
      `select number, @@transaction_isolation as level from ${OBJECT_LOCK_TABLE} where number = ? ${LOCKING[mode]}${how}`,
      [objectLockRow(number)],
    );
    return found;
  };
  let rows: Array<{ level: string }>;
  try {
    await ensureObjectLockTable(knex);
    try {
      rows = await ask(' nowait');
    } catch (error) {
      if (codeOf(error) !== 'ER_LOCK_NOWAIT') throw error;
      if (!(waitMs > 0)) return { lock: 'not-had' };
      rows = await runWithLockWaitLimit(Date.now() + waitMs, () => ask(''));
    }
  } catch (error) {
    throw failed(error);
  }
  // A request that locked no row holds nothing.
  if (!rows[0]) throw failed();
  return { lock: 'held', isolationLevel: opened.level ?? (rows[0].level.toLowerCase().replace('-', '_') as IsolationLevel) };
}
