// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44246] `increment` on a by-id update: change a stored number by an amount,
 * with optional bounds. `UpdateIncrementOptions` in `@objectstack/spec/contracts`
 * is the contract. `engine-update.ts` calls these steps in this order:
 *
 * 1. {@link judgeCallerIncrement}: the caller's spelling, and whether the
 *    object's driver can do it. Before anything runs.
 * 2. {@link provisionalAmounts}: the new number under its field in the write's
 *    data, from an unlocked read, so that the middleware chain (field
 *    permissions, row checks) judges the field as it judges any written one.
 * 3. {@link settleIncrement}, first thing in the write's unit: the row is read
 *    again WITH a lock, the bounds are judged on it, and the settled number
 *    replaces the provisional one. Until the unit ends no other writer can
 *    move it, so every reader after this point (hooks, rules, stored
 *    expressions, the row check, the events) reads the number that is stored.
 *    Where no lock can be held ({@link incrementGuard}), the statement of step
 *    5 compares the field with the number read here, and writes nothing if
 *    another writer moved it.
 * 4. {@link assertIncrementKept}, after the hooks and the read-only strips.
 * 5. {@link writeIncrement}: the driver's one statement. It adds the amount and
 *    judges the bounds itself, so the lock is never the only guard.
 */

import type { DriverOptions, QueryAST } from '@objectstack/spec/data';
import { NUMERIC_VALUE_TYPES, driverSupportsTransactions } from '@objectstack/spec/data';
import type { DriverIncrement, IDataDriver } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { HooksAndFunctionsHost } from './engine-hooks-and-functions.js';
import { baseQuantityOutputs, planBaseQuantities } from './base-quantity-projection.js';
import { ConcurrentUpdateError } from './concurrent-update-error.js';
import { planHomeAmounts } from './home-amount-projection.js';
import { IncrementOutOfBoundsError, IncrementUnsupportedError } from './increment-out-of-bounds-error.js';
import { ReadonlyFieldRejectedError } from './readonly-strict-errors.js';
import { ValidationError, buildFieldError, decimalPlacesOf, type ValidationMessageContext } from './validation/record-validator.js';

/** A judged `increment`: at least one field, each amount and bound a finite number. */
export type CallerIncrement = Readonly<Record<string, DriverIncrement>>;

type Row = Record<string, unknown>;
type FieldDefs = Record<string, { type?: unknown; expression?: unknown; readonly?: unknown; label?: string } | null | undefined>;

const has = (bag: object, key: string): boolean => Object.prototype.hasOwnProperty.call(bag, key);
const isPlainObject = (value: unknown): value is Row =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function fieldsOf(schema: unknown): FieldDefs | undefined {
  const fields = (schema as { fields?: unknown } | undefined)?.fields;
  return isPlainObject(fields) ? (fields as FieldDefs) : undefined;
}

/**
 * The fields the engine calculates from others when it writes: a home amount
 * and its rate (ADR-0144 D5), a base quantity and its factor (ADR-0158 U7 R2).
 * The projection puts the right number into the payload, but
 * {@link writeIncrement} adds the amount to the stored one instead, so an
 * increment of such a field would store a number that no longer follows its
 * inputs. A caller's is refused as read-only later; a system write is not.
 */
function projectedFields(schema: unknown): ReadonlySet<string> {
  return new Set([
    ...planHomeAmounts(schema).flatMap((entry) => [entry.homeField, entry.rateField]),
    ...baseQuantityOutputs(planBaseQuantities(schema)),
  ]);
}

/**
 * Judge the caller's `increment` on one `update` call: the judged map, or
 * `undefined` when the call carries none. A misuse is a plain `Error`, the
 * class every option the engine cannot execute gets: a mistake of the calling
 * code, never a request a person made.
 */
export function judgeCallerIncrement(
  object: string,
  increment: unknown,
  byId: boolean,
  data: unknown,
  schema: unknown,
  driver: IDataDriver,
): CallerIncrement | undefined {
  if (increment === undefined || increment === null) return undefined;
  const refuse = (why: string): never => {
    throw new Error(`update('${object}') option 'increment' ${why}`);
  };
  if (!byId) refuse('changes one record, and this update addresses rows by a predicate: address one record by id.');
  if (!isPlainObject(increment)) return refuse('must be a plain object of `{ <field>: { by, min?, max? } }`.');
  const entries = Object.entries(increment);
  if (entries.length === 0) refuse('is empty: name at least one field, or omit it.');
  const fields = fieldsOf(schema);
  const projected = projectedFields(schema);
  const judged: Record<string, DriverIncrement> = {};
  for (const [field, change] of entries) {
    if (!isPlainObject(change)) return refuse(`takes an object for '${field}': \`{ by, min?, max? }\`.`);
    const unknown = Object.keys(change).filter((k) => k !== 'by' && k !== 'min' && k !== 'max');
    if (unknown.length > 0) refuse(`does not know ${unknown.map((k) => `'${k}'`).join(', ')} on '${field}': it takes \`by\`, \`min\` and \`max\`.`);
    const { by, min, max } = change as Partial<DriverIncrement>;
    if (typeof by !== 'number' || !Number.isFinite(by) || by === 0) return refuse(`needs a finite number other than 0 as \`by\` of '${field}'.`);
    for (const bound of [min, max]) {
      if (bound !== undefined && (typeof bound !== 'number' || !Number.isFinite(bound))) refuse(`needs finite numbers as the bounds of '${field}'.`);
    }
    if (min !== undefined && max !== undefined && min > max) refuse(`has a \`min\` above the \`max\` of '${field}'.`);
    if (isPlainObject(data) && has(data, field)) refuse(`names '${field}', which the data sets too: write it in one of the two.`);
    if (field === 'id') refuse('cannot change the `id` of a record.');
    const def = fields && has(fields, field) ? fields[field] : undefined;
    // Undeclared is refused on an object with no field list too: SQLite adds to a text column as if it held 0.
    if (!def) return refuse(`names '${field}', which '${object}' does not declare.`);
    const type = String(def.type);
    const computed = Boolean(def.expression) || projected.has(field);
    if (type === 'summary' || !NUMERIC_VALUE_TYPES.has(type) || computed) {
      refuse(`names '${field}', which is not a stored number the caller may write (${computed ? 'computed' : type}).`);
    }
    judged[field] = { by, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
  }
  if (driver.supports?.atomicIncrement !== true || typeof driver.incrementById !== 'function') {
    throw new IncrementUnsupportedError(object, driver.name);
  }
  return judged;
}

/**
 * How the number the write is judged by stays the number it stores:
 *
 * - `lock`: a transaction already reaches the write; the row is locked in it.
 *   `reached` is that question, answered by the handle the statement will ride.
 * - `unit`: the write opens its own transaction and locks the row in that.
 * - `compare`: no lock can be held here (remote libSQL has no transaction, the
 *   engine opens one on the default datasource only, and a system log object is
 *   written outside the transaction of another datasource), so the statement
 *   compares. `inLine` says whether the write also waits for the writers ahead
 *   of it (`increment-line.ts`): not inside a transaction the caller holds,
 *   whose rows those writers may be waiting for.
 */
export function incrementGuard(
  host: Pick<HooksAndFunctionsHost, 'defaultDriver' | 'drivers' | 'isClosedUnitHandle' | 'txStore'>,
  driver: IDataDriver,
  context: ExecutionContext | undefined,
  reached: boolean,
): { by: 'lock' | 'unit' | 'compare'; inLine: boolean } {
  const threaded = context?.transaction;
  const open = reached || (threaded !== undefined && !host.isClosedUnitHandle(threaded)) || host.txStore.getStore()?.transaction !== undefined;
  const locks = driver.supports?.lockRows === true;
  if (open) return { by: locks && reached ? 'lock' : 'compare', inLine: false };
  const defaultDriver = host.defaultDriver ? host.drivers.get(host.defaultDriver) : undefined;
  return locks && driver === defaultDriver && driverSupportsTransactions(driver)
    ? { by: 'unit', inLine: false }
    : { by: 'compare', inLine: true };
}

/** `stored + by` as decimals: a sum of two has no more decimal places than the longer of them. */
export function decimalSum(stored: number, by: number): number {
  const sum = stored + by;
  const places = Math.max(decimalPlacesOf(stored), decimalPlacesOf(by));
  return places > 100 || !Number.isFinite(sum) ? sum : Number(sum.toFixed(places));
}

/** The stored number, or `undefined` for an empty field. */
function storedNumber(row: Row | null | undefined, field: string): number | undefined {
  const value = row?.[field];
  if (value === null || value === undefined || value === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

/**
 * The numbers the middleware chain judges the write by. A row that is not there
 * (or an empty field) gives the amount itself: the chain, then the locked read,
 * answer for the row as they do for any update.
 */
export function provisionalAmounts(increment: CallerIncrement, row: Row | null | undefined): Row {
  return Object.fromEntries(
    Object.entries(increment).map(([field, { by }]) => [field, decimalSum(storedNumber(row, field) ?? 0, by)]),
  );
}

/** The numbers the write stores, judged on the locked (or compared) row: an empty field and a broken bound are refused here. */
export function settleIncrement(
  object: string,
  id: unknown,
  increment: CallerIncrement,
  row: Row,
  schema: unknown,
  messages?: ValidationMessageContext,
): Row {
  const fields = fieldsOf(schema);
  const settled: Row = {};
  for (const [field, { by, min, max }] of Object.entries(increment)) {
    const def = fields?.[field] ?? undefined;
    const stored = storedNumber(row, field);
    if (stored === undefined) throw new ValidationError([buildFieldError({ field, code: 'required', def }, messages)]);
    const sum = decimalSum(stored, by);
    const broken = min !== undefined && sum < min ? 'min' : max !== undefined && sum > max ? 'max' : undefined;
    if (broken) throw new IncrementOutOfBoundsError(object, String(id), field, broken, (broken === 'min' ? min : max)!, by, def?.label);
    settled[field] = sum;
  }
  return settled;
}

/**
 * After the hooks and both read-only strips: every settled number is still the
 * one the write carries. A strip that took one refuses the write (elsewhere it
 * drops the field, and the caller would believe the stock was taken). A hook
 * that wrote another number is refused, because the statement adds an amount.
 */
export function assertIncrementKept(object: string, settled: Row, payload: Row, schema: unknown): void {
  const dropped = Object.keys(settled).filter((field) => !has(payload, field));
  if (dropped.length > 0) {
    const fields = fieldsOf(schema);
    const refusal = new ReadonlyFieldRejectedError(object, dropped, dropped.map((field) => ({
      object, fields: [field], reason: fields?.[field]?.readonly === true ? 'readonly' as const : 'readonly_when' as const,
    })));
    // Its own sentence speaks of `strictReadonlyWrites`, which this caller did not pass.
    refusal.message = `update('${object}') option 'increment' names ${dropped.map((f) => `'${f}'`).join(', ')}, which is read-only for this write ` +
      '(`readonly`, or locked by its `readonlyWhen`). Nothing was written.';
    throw refusal;
  }
  const changed = Object.keys(settled).filter((field) => payload[field] !== settled[field]);
  if (changed.length > 0) throw hookMovedIncrement(object, changed);
}

/**
 * A hook the write cannot go on after: it is the hook that needs the fix, so
 * the refusal has a code of its own (`ERROR_CODE_LEDGER`) and no status, as the
 * other hook refusals (`HookTargetRebindError`).
 */
function hookBrokeIncrement(message: string): Error {
  return Object.assign(new Error(message), { code: 'ERR_HOOK_MOVED_INCREMENT' as const });
}

function hookMovedIncrement(object: string, fields: string[]): Error {
  return hookBrokeIncrement(
    `update('${object}') option 'increment' was refused: a 'beforeUpdate' hook changed ${fields.map((f) => `'${f}'`).join(', ')} ` +
      'while the update was adding an amount to it. Nothing was written. Throw from the hook to refuse the write, ' +
      'or set another field.',
  );
}

/**
 * A `beforeUpdate` hook runs in the write's own transaction, so the lock does
 * not stop it from writing the row through `ctx.api`. Then the settled number
 * is no longer the one the statement would store. ⛔ Not asked under `compare`:
 * there another caller may have moved the row, and the statement finds out.
 */
export function assertRowNotMovedByHook(object: string, increment: CallerIncrement, before: Row, now: Row | null): void {
  const moved = Object.keys(increment).filter((field) => storedNumber(before, field) !== storedNumber(now, field));
  if (moved.length > 0) throw hookMovedIncrement(object, moved);
}

/**
 * The statement must run in the transaction that holds the lock: in another one
 * it waits for that lock until the database gives up. A hook can hand the write
 * another one through `ctx.input.options`.
 */
export function assertSameTransaction(object: string, lockedIn: unknown, writesIn: unknown): void {
  if (lockedIn === writesIn) return;
  throw hookBrokeIncrement(
    `update('${object}') option 'increment' was refused: a 'beforeUpdate' hook moved the write to another transaction ` +
      'than the one that holds the row. Nothing was written. Leave `ctx.input.options.transaction` as it is.',
  );
}

/** The one statement: the amounts added, the bounds and the precondition in its own WHERE, the rest of the payload set. */
export async function writeIncrement(
  driver: IDataDriver,
  object: string,
  id: string | number,
  increment: CallerIncrement,
  columns: Row,
  precondition: Row | undefined,
  options: DriverOptions | undefined,
  /** Under `compare`, the row the numbers were judged on. */
  judgedOn?: Row,
): Promise<Row> {
  const set = Object.fromEntries(Object.entries(columns).filter(([field]) => field !== 'id' && !has(increment, field)));
  const compare = judgedOn && Object.fromEntries(Object.keys(increment).map((field) => [field, judgedOn[field]]));
  // Both conditions may name one field, so neither is merged into the other.
  const conditions = [precondition, compare].filter((part) => part !== undefined && Object.keys(part).length > 0);
  const where = (conditions.length > 1 ? { $and: conditions } : conditions[0]) as QueryAST['where'];
  const written = await driver.incrementById!(object, id, { increment, set, ...(where ? { where } : {}) }, options);
  if (written) return written;
  // The settled numbers passed their bounds on the row as read, so the row lost a compare of the statement.
  throw new ConcurrentUpdateError(object, String(id), 'changed');
}
