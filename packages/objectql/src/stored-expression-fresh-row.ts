// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44638] The row a by-id update works its stored expressions out from.
 *
 * `update()` reads the row before the `beforeUpdate` hooks, without a lock. A
 * stored expression (a field with a column and an `expression`) used to be
 * computed from that read plus the patch. Another update of the same row that
 * committed in between was not seen, so the row kept the other one's input and
 * got a result worked out from the old one: `counted` 98, `system` 101 and a
 * `difference` of -4. Nothing corrected it until an input changed again, and no
 * waiting hook was needed: two plain updates at the same moment did it nearly
 * every time.
 *
 * So a write that stores such a result reads the row again, after the hooks and
 * the read-only strips, and settles on that row. `engine-update.ts` calls:
 *
 * 1. {@link storesAnExpression}: whether this payload needs it. A payload that
 *    touches no input and carries no computed field does not, and pays nothing.
 * 2. {@link onFreshRow}: the second read and the rest of the write on it, up to
 *    and including the statement, in one short transaction that holds the row.
 *
 * The rest of the write reads that row too (the home amount, the validation
 * rules, the row check, `previous` in `afterUpdate`). A rule that compares the
 * expression with its inputs would otherwise meet a fresh result beside old
 * inputs and refuse a correct save.
 *
 * The transaction is short on purpose. The `beforeUpdate` hooks run before it,
 * and the `afterUpdate` hooks and the parent's roll-up after its commit, as
 * they do for a write that opens none: no hook runs while the row is held here.
 *
 * Where no lock can be held the row is still read again, unlocked: a driver
 * without row locks or transactions (memory, MongoDB, remote libSQL), a
 * federated object (its remote role may hold no privilege to lock,
 * `DriverCapabilities.lockRows`), and an object whose write runs outside a
 * transaction that is open on another datasource. That closes the time the
 * hooks take, and leaves the moment between this read and the statement.
 */

import { driverSupportsTransactions } from '@objectstack/spec/data';
import type { DriverOptions } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { IDataDriver } from '@objectstack/core';
import { isFederatedObject } from './federated-object.js';
import { storedExpressionsReading } from './engine-top-level.js';
import type { FormulaPlanEntry } from './engine-top-level.js';
import type { PendingSecretRow } from './engine-secret-internal-fields.js';
import type { ObjectQL } from './engine.js';

type Row = Record<string, unknown>;

/**
 * Whether writing `payload` stores a computed value: it names an input of a
 * stored expression, directly or through another one, or it carries a computed
 * field already (a value the first pass moved, or one the caller sent, which
 * the computed one replaces).
 */
export function storesAnExpression(plan: FormulaPlanEntry[], payload: Readonly<Row>): boolean {
  if (plan.length === 0) return false;
  const written = new Set(Object.keys(payload));
  return plan.some((entry) => written.has(entry.name)) || storedExpressionsReading(plan, written).length > 0;
}

export interface FreshRowWrite {
  engine: ObjectQL;
  driver: IDataDriver;
  /** The object's registered schema. */
  schema: unknown;
  context: ExecutionContext | undefined;
  /** The statement's own options; their `transaction`, when set, is the open one the write rides. */
  driverOptions: DriverOptions | undefined;
  /** Read the row, with `lockRows` where `locked`; refuses a row that is gone. */
  read: (locked: boolean) => Promise<Row>;
}

/**
 * Read the row again and run `settle` on it: the rest of the write, the
 * statement included. `settle` gets the driver options its statement must use,
 * which name the transaction holding the row.
 */
export async function onFreshRow<T>(
  w: FreshRowWrite,
  settle: (row: Row, driverOptions: DriverOptions | undefined) => Promise<T>,
): Promise<T> {
  const { driver, driverOptions } = w;
  const open = driverOptions?.transaction !== undefined && driverOptions.transaction !== null;
  const canLock = driver.supports?.lockRows === true && !isFederatedObject(w.schema);
  // The write rides an open transaction: the row is held until that one ends.
  if (open) return settle(await w.read(canLock), driverOptions);
  if (!canLock || !driverSupportsTransactions(driver) || insideAnotherTransaction(w.engine, w.context)) {
    return settle(await w.read(false), driverOptions);
  }
  // The object's OWN driver, not `engine.transaction()`, which opens on the
  // default datasource only. Published for the engine's inner reads
  // (`runOpenedUnit`): on a single-connection pool a read outside the
  // transaction would wait for the connection the transaction holds.
  const transaction = await driver.beginTransaction();
  let settled: T;
  try {
    settled = await w.engine['runOpenedUnit'](transaction, driver, async () => (
      settle(await w.read(true), { ...driverOptions, transaction } as DriverOptions)
    ));
    await driver.commit(transaction);
  } catch (error) {
    // The write's own error is the answer; a failed rollback adds nothing to it.
    await driver.rollback(transaction).catch(() => undefined);
    throw error;
  }
  return settled;
}

/**
 * A transaction reaches this call but not this object's driver: the object
 * lives on another datasource, and its write is let through outside that
 * transaction (an append-only ledger). A unit published here would answer for
 * the handle the context still carries, so none is opened.
 */
function insideAnotherTransaction(engine: ObjectQL, context: ExecutionContext | undefined): boolean {
  const threaded = context?.transaction;
  return (threaded !== undefined && !engine['isClosedUnitHandle'](threaded))
    || engine['txStore'].getStore()?.transaction !== undefined;
}

/**
 * The sealed credential rows, enrolled in the transaction the statement runs
 * in. They were sealed before it opened, with the options of that moment: on a
 * single-connection pool their insert would wait for the connection the
 * transaction holds. Left alone where `sys_secret` lives on another datasource.
 */
export function enrolSecretRows(
  engine: ObjectQL,
  driver: IDataDriver,
  rows: PendingSecretRow[],
  driverOptions: DriverOptions | undefined,
): PendingSecretRow[] {
  const transaction = driverOptions?.transaction;
  if (rows.length === 0 || transaction === undefined || engine.getDriverForObject('sys_secret') !== driver) return rows;
  return rows.map((row) => ({ ...row, driverOptions: { ...(row.driverOptions as DriverOptions | undefined), transaction } }));
}
