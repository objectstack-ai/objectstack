// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46464] The parent a row really had when a write moved it to another, [#46847]
 * deleted it, or left it where another save had just put it.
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
 * [#46847] The same hole was open for a write that moves nothing as far as it
 * can tell: a delete, an update by condition of an amount, and an update that
 * names the parent the first read found and so moves the row back. They know no
 * third parent either, and ask for it ({@link ParentMovingWrite.every}).
 *
 * ## What it costs
 *
 * A move: one read, and a transaction around the two statements where none is
 * open.
 *
 * Any other write of ONE row that was read before: nothing. Its statement
 * compares the links with that read ({@link ParentMovingWrite.compare}). A row
 * that another save moved is not found by it, and only then is the read above
 * made and the write sent again. [#47876] An update by condition whose `after*`
 * hooks had the row read takes the keys from the read those hooks cost anyway.
 *
 * An update by condition of several rows, and a delete by condition of them:
 * the read of the foreign keys they made before is made under the lock instead,
 * so what is added is the transaction where none is open. Where hooks had the
 * rows read, the locked read of `predicate-write-rows.ts` brings the keys.
 *
 * A write that no roll-up reads asks nothing and sends what it sent before. So
 * does an update by id that names no link: its answer names the parent.
 *
 * ## Two writes over the same rows
 *
 * [#47657] The locked read takes its rows in id order, and a write by condition
 * in the order of its plan, so the write must reach no row the read does not
 * hold: two writes could wait for each other. Where the read found none, none
 * is written ({@link ParentMovingWrite.unmatched}). Past the ids one statement
 * binds the condition runs alone, and may meet a row that came to match since.
 * If the database then ends this write, its unit is run again.
 *
 * ## What it does not see
 *
 * An update by id that names the parent the first read found, on a driver
 * without row locks and for an `increment` that could not lock its row: an
 * update that compares is two requests there where a plain one is one.
 */

import { driverSupportsTransactions } from '@objectstack/spec/data';
import type { DriverOptions, QueryAST } from '@objectstack/spec/data';
import type { IDataDriver } from '@objectstack/core';
import { beginUnit } from './begin-unit.js';
import { isFederatedObject } from './federated-object.js';
import { reachOf, runUnitAgain } from './predicate-write-rows.js';

type Row = Record<string, unknown>;

export interface ParentMovingWrite<T> {
  driver: IDataDriver;
  /** The object's registered schema. */
  schema: unknown;
  /** The foreign keys of the roll-ups this write can move (`summaryKeysMoved`), or those over the object of a delete. */
  keys: readonly string[];
  /** What an update writes. Empty for a delete. */
  payload: Readonly<Row>;
  /** The rows as they were read before the hooks. None where they were read again since. */
  read: readonly (Readonly<Row> | null | undefined)[];
  /** The rows the write reaches. */
  target: QueryAST;
  driverOptions: DriverOptions | undefined;
  /** The most ids one statement binds. */
  idLimit: number;
  /** Takes the foreign keys of each row this write moves, as they were when it landed. Where it holds rows already, they were read under the lock. */
  noted: Row[];
  /** [#46847] Ask also where the write gives no row another parent: its answer does not say which one the row has. */
  every?: boolean;
  /**
   * [#46847] The write of the one row in `read`, if it still stores `links`:
   * the same number of statements as `write`. `undefined` when no such row was
   * found. Left out where the driver cannot compare, or for a stand-in of it.
   */
  compare?: (links: Readonly<Row>) => Promise<T | undefined>;
  /**
   * [#47657] The answer of a write by condition that finds no row. Given, no
   * statement is sent where the locked read found none: a row that comes to
   * match right then is left as it is, as if it had come after this write.
   */
  unmatched?: T;
}

/**
 * Run `write`, and note the parents its rows had when it landed if it moves one
 * of them, or if the caller asks for them ({@link ParentMovingWrite.every}). `write` gets the target and the driver options its statement must
 * use. The target then names the rows that were noted and no other, so none
 * that came to match in between is moved unseen. Where the read finds more than
 * `idLimit` rows, or rows it cannot name by id (`reachOf`), or none and without
 * a lock, the condition runs alone, and a row that comes to match right then is
 * moved and not noted.
 */
export async function writeNotingParents<T>(
  w: ParentMovingWrite<T>,
  write: (target: QueryAST, driverOptions: DriverOptions | undefined) => Promise<T>,
): Promise<T> {
  const { driver, driverOptions, target } = w;
  const moves = movesAParent(w);
  if (w.noted.length > 0 || w.keys.length === 0 || (!moves && !w.every)) return write(target, driverOptions);
  const [only] = w.read;
  if (!moves && w.compare && only && w.read.length === 1) {
    const links = Object.fromEntries(w.keys.map((key) => [key, only[key] ?? null]));
    const answer = await w.compare(links);
    if (answer !== undefined) {
      w.noted.push(links);
      return answer;
    }
  }
  const noteAndWrite = async (options: DriverOptions | undefined, lockRows: boolean): Promise<T> => {
    // In id order, so two such writes over the same rows queue instead of deadlocking.
    const rows = ((await driver.find(
      target.object,
      { ...target, fields: ['id', ...w.keys], ...(lockRows && { orderBy: [{ field: 'id', order: 'asc' }] }) } as QueryAST,
      lockRows ? { ...options, lockRows } : options,
    )) ?? []) as Row[];
    // One by one: a call that spreads the rows of a large write runs out of stack.
    for (const row of rows) w.noted.push(row);
    if (lockRows && rows.length === 0 && w.unmatched !== undefined) return w.unmatched;
    return write(reachOf(target, rows, w.schema, w.idLimit), options);
  };
  const locks = driver.supports?.lockRows === true && !isFederatedObject(w.schema);
  if (driverOptions?.transaction !== undefined && driverOptions.transaction !== null) return noteAndWrite(driverOptions, locks);
  if (!locks || !driverSupportsTransactions(driver)) return noteAndWrite(driverOptions, false);
  // As in `reference-row-lock.ts`: only the driver's own statements run in it,
  // so there is no engine work to enrol.
  return runUnitAgain(driver, () => beginUnit(driver), (transaction) => {
    w.noted.length = 0;
    return noteAndWrite({ ...driverOptions, transaction } as DriverOptions, true);
  });
}

/** Does the payload give one of the rows read another parent? */
function movesAParent({ keys, payload, read }: Pick<ParentMovingWrite<unknown>, 'keys' | 'payload' | 'read'>): boolean {
  return keys.some((key) => key in payload && read.some((row) => row && linkOf(row[key]) !== linkOf(payload[key])));
}

/** A stored link as the recompute reads it: no parent is `null`, absent or blank. */
const linkOf = (value: unknown): string => (value === null || value === undefined ? '' : String(value));
