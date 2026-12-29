// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46464] The parent a row really had when a write moved it to another.
 *
 * `update()` reads the row before the `beforeUpdate` hooks, and the recompute
 * of the roll-ups visits the parent of that read and the one the write names.
 * Another save that moved the row in between put it under a third parent. That
 * one counted the row, lost it to this write, and was visited by nobody: its
 * total stayed too high until a line under it was saved again.
 *
 * So a write that moves a row reads the foreign keys once more, right before
 * its statement ({@link writeNotingParents}), and the recompute visits the
 * parents of that read too. The read takes the lock the statement takes anyway,
 * in the same transaction, so the row is where it was read when it is written:
 *
 * - the other save has committed: the read finds the parent it chose, whether
 *   or not its own recompute has run. Each of the two reads its totals again
 *   after writing them (`summary-recompute-settle.ts`), so the last one is right;
 * - its transaction is open: the read waits for it, as the statement would have;
 * - this write is in a transaction: a locked read answers what is committed now
 *   (at the read committed every engine unit asks for, `begin-unit.ts`, and on
 *   MySQL at repeatable read too).
 *
 * Where no lock can be held (memory, MongoDB, remote libSQL, a federated
 * object) the read is a plain one. That closes the time the hooks and the
 * validation take, and leaves the moment between it and the statement.
 *
 * ## What it costs
 *
 * One read, for a write that names a foreign key of a roll-up and gives a row
 * another value than the first read found, and a transaction around the two
 * statements where none is open. Every other write sends what it sent before.
 *
 * ## What it does not see
 *
 * A write that names the parent the first read found moves nothing as far as it
 * can tell, and pays nothing. If another save moved the row meanwhile, this one
 * moves it back, and the parent in between keeps the row in its total.
 */

import { driverSupportsTransactions } from '@objectstack/spec/data';
import type { DriverOptions, QueryAST } from '@objectstack/spec/data';
import type { IDataDriver } from '@objectstack/core';
import { beginUnit } from './begin-unit.js';
import { isFederatedObject } from './federated-object.js';
import { reachOf } from './predicate-write-rows.js';

type Row = Record<string, unknown>;

export interface ParentMovingWrite {
  driver: IDataDriver;
  /** The object's registered schema. */
  schema: unknown;
  /** The foreign keys of the roll-ups this write can move (`summaryKeysMoved`). */
  keys: readonly string[];
  payload: Readonly<Row>;
  /** The rows as they were read before the hooks. None where they were read again since. */
  read: readonly (Readonly<Row> | null | undefined)[];
  /** The rows the write reaches. */
  target: QueryAST;
  driverOptions: DriverOptions | undefined;
  /** The most ids one statement binds. */
  idLimit: number;
  /** Takes the foreign keys of each row this write moves, as they were when it landed. */
  noted: Row[];
}

/**
 * Run `write`, and note the parents its rows had when it landed if it moves one
 * of them. `write` gets the target and the driver options its statement must
 * use. The target then names the rows that were noted and no other, so none
 * that came to match in between is moved unseen. Where the read finds no row,
 * or more than `idLimit`, or rows it cannot name by id (`reachOf`), the
 * condition runs alone, and a row that comes to match right then is moved and
 * not noted.
 */
export async function writeNotingParents<T>(
  w: ParentMovingWrite,
  write: (target: QueryAST, driverOptions: DriverOptions | undefined) => Promise<T>,
): Promise<T> {
  const { driver, driverOptions, target } = w;
  if (!movesAParent(w)) return write(target, driverOptions);
  const noteAndWrite = async (options: DriverOptions | undefined, lockRows: boolean): Promise<T> => {
    // In id order, so two such writes over the same rows queue instead of deadlocking.
    const rows = ((await driver.find(
      target.object,
      { ...target, fields: ['id', ...w.keys], ...(lockRows && { orderBy: [{ field: 'id', order: 'asc' }] }) } as QueryAST,
      lockRows ? { ...options, lockRows } : options,
    )) ?? []) as Row[];
    // One by one: a call that spreads the rows of a large write runs out of stack.
    for (const row of rows) w.noted.push(row);
    return write(reachOf(target, rows, w.schema, w.idLimit), options);
  };
  const locks = driver.supports?.lockRows === true && !isFederatedObject(w.schema);
  if (driverOptions?.transaction !== undefined && driverOptions.transaction !== null) return noteAndWrite(driverOptions, locks);
  if (!locks || !driverSupportsTransactions(driver)) return noteAndWrite(driverOptions, false);
  // As in `reference-row-lock.ts`: only the driver's own statements run in it,
  // so there is no engine work to enrol.
  const transaction = await beginUnit(driver);
  let answer: T;
  try {
    answer = await noteAndWrite({ ...driverOptions, transaction } as DriverOptions, true);
    await driver.commit(transaction);
  } catch (error) {
    // The write's own error is the answer; a failed rollback adds nothing to it.
    await driver.rollback(transaction).catch(() => undefined);
    throw error;
  }
  return answer;
}

/** Does the payload give one of the rows read another parent? */
function movesAParent({ keys, payload, read }: ParentMovingWrite): boolean {
  return keys.some((key) => key in payload && read.some((row) => row && linkOf(row[key]) !== linkOf(payload[key])));
}

/** A stored link as the recompute reads it: no parent is `null`, absent or blank. */
const linkOf = (value: unknown): string => (value === null || value === undefined ? '' : String(value));
