// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46412] A roll-up whose total has not moved does not write its parent.
 *
 * A save that can move a total recomputes it (`summaryKeysMoved` judges by the
 * fields a save names). Often the total comes out as it was: a status set to
 * the value it had, or moved between two states the `filter` both counts. The
 * parent was written all the same, so its hooks, its flows and its audit row
 * ran for nothing, and so did those of every record above it. A recompute now
 * reads what the parent stores and leaves it alone when every total is there.
 *
 * ## Why the row is read under its lock
 *
 * The write did one thing beside storing: it waited. A save in a transaction
 * that has written this parent and not committed holds the row, and its lines
 * are not visible yet. A write queues behind it, and the second look
 * (`summary-recompute-settle.ts`) then reads the lines of both. A plain read
 * does not queue. It finds the old total, agrees with it and goes home, and
 * then the other save commits a total without this line in it.
 *
 * So the read that decides takes the lock the write would take, and the second
 * look follows it as it follows a write. In an open transaction the lock stays
 * until the commit, as the write's does. Outside one it is taken in a unit of
 * its own and let go: whoever writes the parent after that reads the lines
 * again after its own write, and this save's lines are committed.
 *
 * ## The records above it
 *
 * The write did a second thing: its own recompute went on to the record above.
 * After `ERR_SUMMARY_RECOMPUTE` a parent can hold its total while the record
 * above refused its own, and the request is sent again to repair that. So the
 * totals above a parent left alone are computed and compared too, up to the
 * last level, and one that is wrong is written.
 *
 * That check takes no lock and no second look. This save changed no row those
 * totals sum. A save that did recomputes them after its own write, so there is
 * no total that only this one could still bring up to date.
 *
 * ## A new line that surely moves its total (#46525)
 *
 * The read that finds a total unmoved is one more round trip where the answer
 * is known: a line just inserted with a figure other than zero moves an
 * unfiltered sum. Its parent is written at once ({@link sumsMovedByNewLines}).
 *
 * What cannot be known for certain is written, as before ({@link proofFor},
 * {@link isStoredAs}). A write too many is harmless and a missing one is not.
 */

import type { IDataDriver } from '@objectstack/core';
import { driverSupportsShortTransactions, driverSupportsTransactions } from '@objectstack/spec/data';
import type { DriverOptions, QueryAST } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { beginUnit } from './begin-unit.js';
import type { ObjectQL } from './engine.js';
import { isFederatedObject } from './federated-object.js';
import { SUMMARY_GROUPED_AGGREGATE_CHUNK } from './summary-aggregate.js';
import type { SummaryDescriptor } from './summary-aggregate.js';

type Row = Record<string, unknown>;

/** One parent and the totals just computed for it, by field. */
export interface ComputedParent {
  readonly parentObject: string;
  readonly parentId: string;
  readonly fields: Readonly<Row>;
  /** Its links to the records whose roll-ups read one of `fields`: they are read with it, and checked when it is left alone. */
  readonly links: readonly string[];
}

/**
 * How a read of `object` can prove that nobody is about to store another total:
 *
 * - `open`: under the row lock, in the transaction the write would run in;
 * - `own`: under the row lock, in a short transaction of its own;
 * - `plain`: the driver has no transactions, so nothing is ever pending;
 * - `undefined`: it cannot. A driver with transactions and no row lock (MongoDB,
 *   the memory driver, remote libSQL with its short units), and a federated
 *   object, whose remote role may hold no privilege to lock.
 */
interface Proof {
  readonly how: 'open' | 'own' | 'plain';
  readonly driver: IDataDriver;
  readonly driverOptions: DriverOptions | undefined;
}

function proofFor(engine: ObjectQL, object: string, context: ExecutionContext): Proof | undefined {
  if (isFederatedObject(engine.registry.getObject(object))) return undefined;
  const driver = engine['getDriver'](object);
  const driverOptions = engine['buildDriverOptions'](object, context) as DriverOptions | undefined;
  const locks = driver.supports?.lockRows === true;
  if (driverOptions?.transaction != null) return locks ? { how: 'open', driver, driverOptions } : undefined;
  if (driverSupportsTransactions(driver)) return locks ? { how: 'own', driver, driverOptions } : undefined;
  return driverSupportsShortTransactions(driver) ? undefined : { how: 'plain', driver, driverOptions };
}

/** [#48270] The driver of `object` and the options of a read that can lock its rows until the open transaction ends; `undefined` where none is open or it cannot. */
export function openRowLock(engine: ObjectQL, object: string, context: ExecutionContext): Pick<Proof, 'driver' | 'driverOptions'> | undefined {
  const proof = proofFor(engine, object, context);
  return proof?.how === 'open' ? proof : undefined;
}

/**
 * Those of `parents` that seem to store their totals already, with one read per
 * object and 500 parents. A parent with its row needs no more. One without is
 * still to be asked with {@link heldUnmoved} when its turn to be written comes,
 * so parents are locked one by one, in the order they are written. A single
 * parent in an open transaction is handed on unread: the locked read is the
 * only one it needs. With `above` this read decides, and each has its row.
 */
export async function seemUnmoved<P extends ComputedParent>(engine: ObjectQL, parents: readonly P[], context: ExecutionContext, above: boolean): Promise<Map<P, Row | undefined>> {
  const unmoved = new Map<P, Row | undefined>();
  for (const object of new Set(parents.map((parent) => parent.parentObject))) {
    const proof = proofFor(engine, object, context);
    if (!proof) continue;
    const own = parents.filter((parent) => parent.parentObject === object);
    if (own.length === 1 && proof.how === 'open' && !above) {
      unmoved.set(own[0]!, undefined);
      continue;
    }
    for (let start = 0; start < own.length; start += SUMMARY_GROUPED_AGGREGATE_CHUNK) {
      const chunk = own.slice(start, start + SUMMARY_GROUPED_AGGREGATE_CHUNK);
      const rows = await readParents(proof, object, chunk, proof.driverOptions);
      const byId = new Map(rows.map((row) => [String(row.id), row]));
      for (const parent of chunk) {
        const row = byId.get(parent.parentId);
        if (stores(row, parent)) unmoved.set(parent, above || proof.how === 'plain' ? row : undefined);
      }
    }
  }
  return unmoved;
}

/** The parent's row, read under its lock, when it stores every total; `undefined`: write it. */
export async function heldUnmoved(engine: ObjectQL, parent: ComputedParent, context: ExecutionContext): Promise<Row | undefined> {
  const proof = proofFor(engine, parent.parentObject, context);
  if (!proof || proof.how === 'plain') return undefined;
  const { driver, driverOptions } = proof;
  const read = async (options: DriverOptions | undefined): Promise<Row | undefined> => {
    const [row] = await readParents(proof, parent.parentObject, [parent], options);
    return stores(row, parent) ? row : undefined;
  };
  if (proof.how === 'open') return read({ ...driverOptions, lockRows: true });
  const transaction = await beginUnit(driver);
  try {
    const row = await read({ ...driverOptions, transaction, lockRows: true } as DriverOptions);
    await driver.commit(transaction);
    return row;
  } catch (error) {
    // The read's own error is the answer; a failed rollback adds nothing to it.
    await driver.rollback(transaction).catch(() => undefined);
    throw error;
  }
}

/** The driver's own read, as the update's: the hooks of a read are for the reads of an app. */
async function readParents(proof: Proof, object: string, parents: readonly ComputedParent[], options: DriverOptions | undefined): Promise<Row[]> {
  const ids = parents.map((parent) => parent.parentId);
  const fields = [...new Set(['id', ...parents.flatMap((parent) => [...Object.keys(parent.fields), ...parent.links])])];
  const query = { object, where: { id: ids.length === 1 ? ids[0] : { $in: ids } }, fields } as QueryAST;
  return ((await proof.driver.find(object, query, options)) ?? []) as Row[];
}

/**
 * [#46525] What an insert hands the recompute as its previous rows: none, and
 * the rows it names are new. A restore has no previous rows either, but it can
 * bring a parent back with its lines, and that parent stores their total.
 */
export const NEWLY_INSERTED: readonly never[] = Object.freeze([]);

/**
 * [#46525] Of `parents`, those an insert of `lines` has surely moved: a sum
 * over every line of the parent, and figures among the new ones that are all
 * above zero, or all below, so they cannot cancel out. Their parent needs no
 * look at what it stores.
 *
 * Only a wrong "moved" would cost anything, and it costs a write that stores
 * what is there: another save can have counted these lines already. So a figure
 * this does not know (none on the row, a text that is no number) is no answer,
 * and the parent is looked at as before.
 */
export function sumsMovedByNewLines<P extends { readonly parentId: string; readonly computed: readonly SummaryDescriptor[] }>(
  parents: readonly P[], lines: readonly unknown[],
): Set<P> {
  return new Set(parents.filter(({ parentId, computed }) => computed.some((desc) => {
    const { fn, fkField, sourceField, filter } = desc;
    if (fn !== 'sum' || filter !== undefined || sourceField === undefined) return false;
    const own = lines.filter((line): line is Row => line != null && typeof line === 'object' && String((line as Row)[fkField]) === parentId);
    const signs = new Set(own.map((line) => Math.sign(line[sourceField] === null ? 0 : numberOf(line[sourceField]) ?? NaN)));
    signs.delete(0);
    return signs.size === 1 && !signs.has(NaN);
  })));
}

const stores = (row: Row | undefined, parent: ComputedParent): boolean =>
  row !== undefined && Object.entries(parent.fields).every(([field, total]) => isStoredAs(row[field], total));

/**
 * Would writing `total` leave `stored` as it is? Only what is certain counts:
 * no `null` for a `0`, no rounding of a column, and no number past the integers
 * a double tells apart. A driver may answer a number as text.
 */
export function isStoredAs(stored: unknown, total: unknown): boolean {
  if (stored === null || stored === undefined || total === null || total === undefined) return stored == null && total == null;
  if (stored === total) return true;
  if (stored instanceof Date && total instanceof Date) return stored.getTime() === total.getTime();
  const [a, b] = [numberOf(stored), numberOf(total)];
  return a !== undefined && a === b && Math.abs(a) <= Number.MAX_SAFE_INTEGER;
}

/** A number, or a text that is one. */
function numberOf(value: unknown): number | undefined {
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}
