// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44638, #44793] The rows an update works its stored expressions out from.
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
 * [#47837] A by-id update that an `afterUpdate` handler hears of takes the same
 * second read, whatever it writes: the handler's `previous` is then the row the
 * statement replaced, and never an older one that puts another update's change
 * down to this one. Where nothing listens, nothing more is read.
 *
 * The rest of the write reads that row too (the home amount, the validation
 * rules, the row check, `previous` in `afterUpdate`). A rule that compares the
 * expression with its inputs would otherwise meet a fresh result beside old
 * inputs and refuse a correct save.
 *
 * The transaction is short on purpose. The `beforeUpdate` hooks run before it,
 * and the `afterUpdate` hooks and the parent's roll-up after its commit, as
 * they do for a write that opens none: neither runs while the row is held here.
 * A rule or a row check that reads a related record does run that object's
 * find hooks inside it.
 *
 * Where no lock can be held the row is still read again, unlocked: a driver
 * without row locks or transactions (memory, MongoDB, remote libSQL), a
 * federated object (its remote role may hold no privilege to lock,
 * `DriverCapabilities.lockRows`), and an object whose write runs outside a
 * transaction that is open on another datasource. That closes the time the
 * hooks take, and leaves the moment between this read and the statement.
 *
 * [#44793] A predicate (`multi: true`) update is the same write over the rows
 * its condition matches, and it stored the same wrong results. It calls
 * {@link onFreshMatchedRows}, which reads those rows again in one read for the
 * batch (ADR-0058 Amendment II.4). What stays on the first read is what ran on
 * it before the payload was final: `previous` in `beforeUpdate`, the
 * `readonlyWhen` strip, the closed-state lock, and the header of the parent
 * each row hangs off.
 *
 * [#47830] An update that may give a record its first company
 * (`first-owner-company.ts`) takes the same second read on both paths, so a
 * company that another writer gave it meanwhile is seen and kept.
 *
 * An `increment` has read its row again already and is never read here. Where
 * it could not lock that row (`incrementGuard`, `compare`), its statement
 * compares the inputs of the expressions it stores as well as the number it
 * changes ({@link expectingInputsAsRead}), so it is refused as a concurrent
 * update instead of storing an old result.
 */

import {
  NON_TEXT_STORED_VALUE_TYPES, REFERENCE_VALUE_TYPES, SINGLE_OPTION_TYPES, STRING_VALUE_TYPES,
  driverSupportsTransactions, isMultiValueField,
} from '@objectstack/spec/data';
import type { DriverOptions, QueryAST } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { IDataDriver } from '@objectstack/core';
import { beginUnit } from './begin-unit.js';
import { selectedStoredColumns } from './declared-read-columns.js';
import { isFederatedObject } from './federated-object.js';
import { reachOf } from './predicate-write-rows.js';
import { provisionedNoOperatorObjectColumn } from './no-operator-object-door.js';
import { fieldsMovedBy, planConversions } from './computed-write-steps.js';
import type { FormulaPlanEntry } from './engine-top-level.js';
import type { PendingSecretRow } from './engine-secret-internal-fields.js';
import type { ObjectQL } from './engine.js';

type Row = Record<string, unknown>;

/**
 * Whether writing `payload` stores a computed value: it names an input of a
 * stored expression, directly, through another one or [#46080] through a home
 * amount or a base quantity of `schema`, or it carries a computed field
 * already (a value the first pass moved, or one the caller sent, which the
 * computed one replaces).
 */
export function storesAnExpression(plan: FormulaPlanEntry[], payload: Readonly<Row>, schema?: unknown): boolean {
  if (plan.length === 0) return false;
  const moved = fieldsMovedBy(Object.keys(payload), plan, planConversions(schema));
  return plan.some((entry) => moved.has(entry.name));
}

export interface FreshRowWrite<Read = Row> {
  engine: ObjectQL;
  driver: IDataDriver;
  /** The object's registered schema. */
  schema: unknown;
  context: ExecutionContext | undefined;
  /** The statement's own options; their `transaction`, when set, is the open one the write rides. */
  driverOptions: DriverOptions | undefined;
  /** Read again, with `lockRows` where `locked`. A by-id update refuses a row that is gone here. */
  read: (locked: boolean) => Promise<Read>;
}

/**
 * Read again and run `settle` on what was read: the rest of the write, the
 * statement included. `settle` gets the driver options its statement must use,
 * which name the transaction holding the row.
 */
export async function onFreshRow<T, Read = Row>(
  w: FreshRowWrite<Read>,
  settle: (read: Read, driverOptions: DriverOptions | undefined) => Promise<T>,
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
  const transaction = await beginUnit(driver);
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

export interface FreshMatchedRowsWrite extends Omit<FreshRowWrite, 'read'> {
  /** The composed, row-scoped condition the write binds. */
  ast: QueryAST;
  /** The rows the first read returned; `null` when nothing has read them yet. */
  first: Row[] | null;
  /** The most ids one statement binds. */
  idLimit: number;
  /** Read the rows `reach` selects, with `lockRows` where `locked`. */
  read: (reach: QueryAST, locked: boolean) => Promise<Row[]>;
}

/** The matched rows of a predicate write as its statement finds them. */
export interface FreshMatchedRows {
  /** In the order of the first read, so a refusal names the row it named before. */
  rows: Row[];
  /** The same row as the first read returned it; `undefined` for a row that came to match since. */
  firstReadOf: (row: Row) => Row | undefined;
}

/**
 * [#44793] {@link onFreshRow} for a predicate write: read its matched rows
 * again, all in one read, and run `settle` on them.
 *
 * The read keeps to the rows the first one returned ({@link reachOf}), so it
 * can drop a row and never add one. Where the condition runs alone, a row that
 * came to match since is among them: the statement reaches it too, so it is
 * settled and judged with the others. A first read that matched nothing is not
 * repeated, and the write then reaches no row.
 */
export async function onFreshMatchedRows<T>(
  w: FreshMatchedRowsWrite,
  settle: (matched: FreshMatchedRows, driverOptions: DriverOptions | undefined) => Promise<T>,
): Promise<T> {
  const { first, ast } = w;
  const position = new Map((first ?? []).map((row, index) => [String(row?.id), index] as const));
  const firstReadOf = (row: Row): Row | undefined => {
    const index = position.get(String(row?.id));
    return index === undefined ? undefined : first![index];
  };
  if (first?.length === 0) return settle({ rows: [], firstReadOf }, w.driverOptions);
  const reach = first ? reachOf(ast, first, w.schema, w.idLimit) : ast;
  const place = (row: Row): number => position.get(String(row?.id)) ?? position.size;
  return onFreshRow({
    ...w,
    read: async (locked) => {
      // Locked in id order, so two such writes over the same rows queue instead of deadlocking.
      const rows = await w.read(locked ? { ...reach, orderBy: [{ field: 'id', order: 'asc' }] } as QueryAST : reach, locked);
      return { rows: first ? [...rows].sort((a, b) => place(a) - place(b)) : rows, firstReadOf };
    },
  }, settle);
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

/** The declared types whose column holds one plain value a condition can compare. The rest are JSON or file columns. */
const COMPARABLE_TYPES: ReadonlySet<string> = new Set([
  ...NON_TEXT_STORED_VALUE_TYPES, ...STRING_VALUE_TYPES, ...SINGLE_OPTION_TYPES, ...REFERENCE_VALUE_TYPES, 'autonumber',
]);

/**
 * `precondition` for a statement that writes `payload` on a row it could not
 * lock, plus the inputs of every expression the write stores, as `row` held
 * them: another writer that moved one makes the statement match nothing. An
 * input the payload writes itself is not compared, its new value is the one
 * the expression was worked out from.
 *
 * An instant is compared within its millisecond, as in `expect`
 * (`update-precondition.ts`). ⛔ An input of a JSON or file column has no
 * equality every database agrees on, so it is not compared.
 */
export function expectingInputsAsRead(
  precondition: Row | undefined,
  plan: FormulaPlanEntry[],
  payload: Readonly<Row>,
  row: Readonly<Row>,
  schema: unknown,
): Row | undefined {
  if (plan.length === 0) return precondition;
  const conversions = planConversions(schema);
  const written = new Set(Object.keys(payload));
  const moved = fieldsMovedBy(written, plan, conversions);
  const stored = plan.filter((entry) => moved.has(entry.name));
  if (stored.length === 0) return precondition;
  const computed = new Set(plan.map((entry) => entry.name));
  const fields = (schema as { fields?: Record<string, { type: string; multiple?: boolean } | undefined> } | undefined)?.fields;
  const inputs: Row = {};
  for (const name of selectedStoredColumns(schema as { fields?: unknown } | undefined, undefined) ?? []) {
    if (name === 'id' || written.has(name) || computed.has(name)) continue;
    const field = fields?.[name] ?? provisionedNoOperatorObjectColumn(name);
    if (!field || !COMPARABLE_TYPES.has(field.type) || isMultiValueField(field)) continue;
    const value = row[name];
    if (value === undefined || (typeof value === 'object' && value !== null)) continue;
    const moves = fieldsMovedBy([name], plan, conversions);
    if (!stored.some((entry) => moves.has(entry.name))) continue;
    const ms = field.type === 'datetime' && value !== null ? Date.parse(String(value)) : NaN;
    inputs[name] = Number.isFinite(ms) ? { $gte: new Date(ms).toISOString(), $lt: new Date(ms + 1).toISOString() } : value;
  }
  if (Object.keys(inputs).length === 0) return precondition;
  // Both may name one field, so neither is merged into the other.
  return precondition && Object.keys(precondition).length > 0 ? { $and: [precondition, inputs] } : inputs;
}
