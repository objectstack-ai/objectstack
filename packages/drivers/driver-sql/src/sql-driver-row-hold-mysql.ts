// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48445] The held read of `rowHoldFor` on MySQL: a save keeps the record it
 * names, and a delete of that record waits for it, or the other way round.
 *
 * MySQL has no lock like PostgreSQL's `FOR KEY SHARE`, which asks only that the
 * row stays. Its `FOR SHARE` stops every update of the row. Two saves under one
 * record that then both update it, which every roll-up total does, each wait for
 * the other: of 180 saves, 12 at a time, 23 were stored and the rest refused.
 *
 * So the hold is not on the record. It is on a row of the driver's lock table
 * (`sql-driver-object-lock-mysql.ts`) that stands for the record: `keep` and
 * `change` take it shared, `remove` takes it alone. An update of the record asks
 * for no such row and goes on beside a `keep`. `change` and `remove` then lock
 * the record itself as well, as `lockRows` does.
 *
 * ## The order, and which row
 *
 * The lock row is asked for before the record, by every hold, so no two of them
 * take the two the other way round. The one exception is a `change` or `remove`
 * that reads a record its first look did not show: it has that record already
 * when it asks for the lock row, and can be refused with `LOCK_CONFLICT`. The row is found from the id as the
 * table spells it: a key column may compare without regard to case, so the
 * caller's spelling is only a guess, and the rows that were read are checked
 * against the locks that were taken. A row without its lock is never answered:
 * the missing locks are taken and the rows are read again.
 *
 * Two records can fall on one lock row. A save then waits for the delete of the
 * other record. Two transactions that each take many lock rows, in several
 * statements, can share two of them and take them the other way round: one is
 * then refused with `LOCK_CONFLICT`, though they have no record in common. The
 * count of rows makes that rare (`RECORD_LOCK_ROWS`) and cannot rule it out: in
 * 30 pairs of deletes that each took 1,600 records with them, 9 of the 60 were refused.
 *
 * ## What is different from PostgreSQL
 *
 * - Only a delete that asked for `remove` waits. One that is sent to the driver
 *   by itself does not know about the lock rows.
 * - A transaction that updates a record and then saves another one that names it
 *   takes the record first and the lock row after it. Beside a delete of that
 *   record, one of the two is refused with `LOCK_CONFLICT` and can be sent again.
 *
 * - One transaction takes at most {@link LOCK_ROWS_AT_ONCE} lock rows alone, and as
 *   many shared. Past that it goes on as it did before there were holds: a delete
 *   locks the records themselves, a save locks nothing, and the two do not wait
 *   for each other.
 * - A lock row that is not free is waited for a few seconds ({@link WAIT_MS})
 *   and not as long as the server allows. The request then ends in `LOCK_CONFLICT`.
 *
 * ## Where it promises nothing
 *
 * Where `objectLockFor` gives no lock: a server that is not MySQL itself from
 * 8.0.1, and a schema that is not the platform's. And while the lock table is not
 * there with all its rows. A save must not fail for that, so it goes on as it did
 * before there were holds. The start makes the table; in a process that synced
 * no schema the first request has it made, and the holds begin when it is.
 *
 * ⛔ The number of a record may not change, not even between releases: two
 * servers that lock another row for one record do not see each other, and
 * nothing says so. The test pins it.
 *
 * The module imports `sql-driver.ts` for types only, so the two form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import { createHash } from 'node:crypto';
import { runWithLockWaitLimit } from '@objectstack/core';
import { StandardErrorCode } from '@objectstack/spec/api';
import type { DriverOptions } from '@objectstack/spec/data';
import type { DriverQuery, DriverRowHold } from '@objectstack/spec/contracts';
import type { Knex } from 'knex';
import type { ClassHeadHost } from './sql-driver-class-head.js';
import type { CrudHost } from './sql-driver-crud.js';
import {
  OBJECT_LOCK_ROWS, OBJECT_LOCK_TABLE, RECORD_LOCK_ROWS, ensureObjectLockTable, forgetLockTable, lockTableIsWhole, mysqlGivesObjectLocks,
} from './sql-driver-object-lock-mysql.js';
import { lockOutsideTransactionRefusal } from './sql-driver-skip-locked.js';
import { openMysqlTransaction } from './sql-driver-transactions.js';
import type { SqlDriver } from './sql-driver.js';

type Row = Record<string, unknown>;

/** The lock row that stands for a record. */
export function recordLockRow(object: string, id: unknown): number {
  return OBJECT_LOCK_ROWS + (createHash('sha256').update(`${object}\0${String(id)}`, 'utf8').digest().readUInt32BE(0) & (RECORD_LOCK_ROWS - 1));
}

/** The lock rows one transaction takes alone, at most, and the ones it takes shared. */
export const LOCK_ROWS_AT_ONCE = 4096;
/** The ones each open transaction took, or asked for: a lock outlives the statement that failed after it. */
const takenAlone = new WeakMap<object, Set<number>>();
const takenShared = new WeakMap<object, Set<number>>();
/** How long one lock row is waited for. The driver rounds it down to whole seconds. */
const WAIT_MS = 5_000;

/** How long a table that could not be made is left alone. Every save asks, and each try is a statement or two. */
const RETRY_MS = 60_000;
const notBefore = new WeakMap<object, number>();

/** Have the table made beside the request, which does not wait for it: it may be inside a transaction that has the pool's last connection. */
function makeTableBeside({ knex, logger }: Pick<ClassHeadHost, 'knex' | 'logger'>): void {
  if ((notBefore.get(knex) ?? 0) > Date.now()) return;
  notBefore.set(knex, Date.now() + RETRY_MS);
  ensureObjectLockTable(knex).then(() => notBefore.delete(knex), (error: unknown) => {
    logger.warn(`[driver-sql] The table ${OBJECT_LOCK_TABLE} is not ready. Until it is, a record saved while the record it names is deleted can keep a link to nothing.`, { error: String(error) });
  });
}

function rowsGone(object: string): Error {
  const err = new Error(
    `The records of "${object}" could not be held, because rows of ${OBJECT_LOCK_TABLE} were gone. They are made again. ` +
      'This operation was not carried out and can be sent again.',
  ) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.LOCK_CONFLICT;
  err.status = 409;
  return err;
}

/** The ids a query names, where it names nothing else. */
function idsNamed(where: unknown): unknown[] | undefined {
  const keys = where && typeof where === 'object' ? Object.keys(where) : [];
  if (keys.length !== 1 || keys[0] !== 'id') return undefined;
  const { id } = where as { id: unknown };
  if (typeof id === 'string' || typeof id === 'number') return [id];
  const list = id && typeof id === 'object' && Object.keys(id).length === 1 ? (id as { $in?: unknown }).$in : undefined;
  return Array.isArray(list) ? list : undefined;
}

export function mysqlRowHoldFor(
  crud: Pick<CrudHost, 'backendStatementFault'>,
  head: Pick<ClassHeadHost, 'knex' | 'schemaMode' | 'logger'>,
  driver: Pick<SqlDriver, 'find'>,
  object: string,
  hold: DriverRowHold,
  /** `find` with a lock on the records themselves. */
  locked: (query: DriverQuery, options: DriverOptions, how?: DriverRowHold) => Promise<Row[]>,
): ReturnType<SqlDriver['rowHoldFor']> {
  const { knex } = head;
  if (head.schemaMode !== 'managed' || !mysqlGivesObjectLocks(knex)) return undefined;
  if (!lockTableIsWhole(knex)) {
    makeTableBeside(head);
    return undefined;
  }

  return async (query: DriverQuery, options: DriverOptions) => {
    const trx = options.transaction as Knex.Transaction | undefined;
    if (!trx) throw lockOutsideTransactionRefusal(object);
    const skip = options.skipLockedRows === true;
    const { skipLockedRows: _skip, lockRows: _lock, ...plain } = options;

    const opened = await openMysqlTransaction(trx);
    /** The lock rows asked for, and those of them this transaction has, or goes on without. */
    const asked = new Set<number>();
    const had = new Set<number>();
    /** Those of `numbers` this transaction may still take. It goes on without the others. */
    const withinLimit = (numbers: number[]): number[] => {
      const byTransaction = hold === 'remove' ? takenAlone : takenShared;
      const taken = byTransaction.get(opened ?? trx) ?? new Set<number>();
      byTransaction.set(opened ?? trx, taken);
      return numbers.filter((number) => {
        if (taken.has(number) || taken.size < LOCK_ROWS_AT_ONCE) return taken.add(number);
        asked.add(number);
        had.add(number);
        return false;
      });
    };
    const take = async (wanted: number[]): Promise<void> => {
      const numbers = withinLimit(wanted);
      if (numbers.length === 0) return;
      const ask = async (how: string): Promise<Array<{ number: number }>> => {
        const [rows] = await trx.raw<[Array<{ number: number }>]>(
          `select number from ${OBJECT_LOCK_TABLE} where number in (${numbers.map(() => '?').join(', ')}) order by number ` +
            `${hold === 'remove' ? 'for update' : 'for share'}${how}`,
          numbers,
        );
        return rows;
      };
      let found: Array<{ number: number }>;
      try {
        // Free in almost every case, and then nothing is set on the session.
        found = await ask(skip ? ' skip locked' : ' nowait').catch((error: unknown) => {
          if ((error as { code?: unknown } | null | undefined)?.code !== 'ER_LOCK_NOWAIT') throw error;
          return runWithLockWaitLimit(Date.now() + WAIT_MS, () => ask(''));
        });
      } catch (error) {
        if ((error as { code?: unknown } | null | undefined)?.code !== 'ER_NO_SUCH_TABLE') throw crud.backendStatementFault(object, error);
        forgetLockTable(knex);
        throw rowsGone(object);
      }
      // A request that locked no row holds nothing.
      if (!skip && found.length < numbers.length) {
        forgetLockTable(knex);
        throw rowsGone(object);
      }
      for (const number of numbers) asked.add(number);
      for (const { number } of found) had.add(number);
    };
    const missingFor = (ids: readonly unknown[]): number[] =>
      [...new Set(ids.map((id) => recordLockRow(object, id)))].filter((number) => !asked.has(number)).sort((a, b) => a - b);

    const { fields } = query;
    const idAdded = Array.isArray(fields) && fields.length > 0 && !fields.includes('id');
    const withId = idAdded ? { ...query, fields: [...fields, 'id'] } : query;
    // A plain read shows what is committed at read committed only. Above it, a
    // `keep` reads the record under a shared lock: it stops an update, and it is current.
    const keepsPlainly = hold === 'keep' && opened?.level === 'read_committed';
    // A shared lock cannot skip in the spelling knex has for MySQL, so a `keep` that skips takes the lock of a `change`.
    const read = (): Promise<Row[]> => (keepsPlainly ? driver.find(object, withId, plain) : locked(withId, options, skip && hold === 'keep' ? 'change' : hold));

    let numbers = missingFor(idsNamed(query.where) ?? (await driver.find(object, { ...query, fields: ['id'] }, plain)).map(({ id }) => id));
    for (;;) {
      if (numbers.length > 0) await take(numbers);
      const rows = await read();
      numbers = missingFor(rows.map(({ id }) => id));
      if (numbers.length > 0) continue;
      const held = skip ? rows.filter(({ id }) => had.has(recordLockRow(object, id))) : rows;
      if (idAdded) for (const row of held) delete row.id;
      return held;
    }
  };
}
