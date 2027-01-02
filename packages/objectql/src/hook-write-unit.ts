// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 D4, D6 "Engine"; ADR-0170 D5; #44854] The unit of work a hook asks
 * for with `requireTransaction` (`IObjectQLEngine.registerHook`).
 *
 * The write door opened a unit only for a hook declared in metadata
 * (`opensAfterAbortUnit`). A hook registered in code that must commit or roll
 * back with the write it reacts to, as the withdrawal of a sharing rule's
 * grants must, could not say so. Here is what the door asks about such a hook,
 * and how hook bodies run in the unit it opens.
 *
 * ## Refused, never run without one
 *
 * The engine's transaction covers the default datasource alone. A write no unit
 * can cover is refused as the door is entered, before a hook, a middleware or
 * the driver runs ({@link refuseUncoveredWrite}). `canRequireTransaction` gives
 * the same answer before anything is registered.
 *
 * ## Every hook body in a savepoint
 *
 * A unit opened because a hook asked surrounds every hook of the write, also
 * those that asked for nothing and handle their own failures. On PostgreSQL one
 * refused statement would then cost the whole write. So every hook body runs in
 * a savepoint there, a nested write's included ({@link runHandlerInUnit}).
 * ADR-0169 D4 says this of code-registered hooks; a metadata hook with
 * `onError: 'log'` on the same object needs it as much. The body's first
 * statement opens the savepoint (#46095), so a body that sends none costs none:
 * two statements for each body and row made a list of 200 up to 16 times slower.
 *
 * A body that catches the refusal and returns keeps the write, but what the body
 * itself wrote is undone with its savepoint. That is logged at `error`.
 *
 * Units opened for any other reason (a caller's `transaction()`, a metadata
 * hook that can abort) are as they were: no savepoint.
 *
 * ## `'savepoint'`: undone alone inside an open transaction
 *
 * With that value the hook asks for the same unit, and where a transaction is
 * already open for ONE savepoint around the write and all its hooks
 * (`write-savepoint.ts`, ADR-0172 D2). The hook bodies get none of their own for it.
 *
 * With `transactionFields` a hook asks for the updates that carry one of
 * these fields, and no other update pays. The door decides from what the caller
 * sends. A field that a hook adds later is covered where the update has a unit of
 * its own by then, as it has with a metadata `before*` hook on the object, and
 * refused where it has none ({@link refuseFieldAddedOutsideUnit}).
 */

import { driverSupportsTransactions } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { HookEntry } from './engine-top-level.js';
import { hookMatchesObject } from './engine-top-level.js';
import { runInSavepoint, savepointOnceWriting } from './open-transaction.js';
import { TransactionUnsupportedError } from './transaction-errors.js';
import type { WriteSavepoint } from './write-savepoint.js';
import type { ObjectQL } from './engine.js';
import { runAsHookOf } from './short-unit.js';
import { unitDatasourceOf } from './unit-datasource.js';

/** The events of a write: those a unit around the write surrounds. */
const WRITE_EVENTS = [
  'beforeInsert', 'afterInsert', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete',
] as const;

/**
 * Why the write door opens a unit of its own: `'abort'` for a metadata hook
 * that can abort or write early (#22782, #34412), `'required'` for a hook that
 * asked. A {@link WriteSavepoint} for one that asked with `'savepoint'`: a unit
 * as for `'required'`, or a savepoint of the transaction that is open.
 * `'covered'`: an entry of `updateEach`, whose call has the unit. `false`: none.
 */
export type OwnWriteUnit = false | 'abort' | 'required' | 'covered' | WriteSavepoint;

/**
 * The driver's mark on the error of a savepoint it rolled back because the body
 * had caught a refused statement: `SAVEPOINT_UNDONE` in `@objectstack/driver-sql`,
 * by its registered name, because the engine imports no driver.
 */
const SAVEPOINT_UNDONE: unique symbol = Symbol.for('objectstack.driver.savepointUndone');

/** The unit entry as the engine's ambient store holds it, with this module's one mark. */
interface MarkedUnit { transaction?: unknown; hookSavepoints?: boolean }

/** The `ObjectQL` members the functions below read, each typed as the class member. */
interface UnitHost {
  readonly facade: ObjectQL;
  getDriver: ObjectQL['getDriver'];
  readonly hooks: ObjectQL['hooks'];
  isClosedUnitHandle: ObjectQL['isClosedUnitHandle'];
  readonly logger: ObjectQL['logger'];
  transactionCoversDriverFor: ObjectQL['transactionCoversDriverFor'];
  readonly txStore: ObjectQL['txStore'];
}

/**
 * Refuse `requireTransaction` on an event no write unit surrounds: a read, or
 * an event a plugin dispatches itself. Registered there it would promise
 * something the engine does not do (ADR-0078).
 */
export function assertValidRequireTransaction(requireTransaction: unknown, event: string): void {
  if (requireTransaction !== undefined && typeof requireTransaction !== 'boolean' && requireTransaction !== 'savepoint') {
    throw new Error(
      `[ObjectQL] Hook '${event}' declares \`requireTransaction: ${JSON.stringify(requireTransaction)}\`. It takes `
      + "`true`, `false` or `'savepoint'`.",
    );
  }
  if (!requireTransaction || (WRITE_EVENTS as readonly string[]).includes(event)) return;
  throw new Error(
    `[ObjectQL] Hook '${event}' declares \`requireTransaction\`, which only a write can give: `
    + `${WRITE_EVENTS.map((e) => `'${e}'`).join(' / ')}. On this event no transaction would be opened, `
    + 'and the hook would run without the one it asks for. Register it on one of those events, or drop the option.',
  );
}

/**
 * Refuse `transactionFields` where nothing reads it: on any event but
 * those of an update, without a field named, or beside any value but
 * `'savepoint'`. ⛔ `true` too: it lets an update join the open transaction with
 * no unit of its own, which the exits cannot tell from a field that was set late.
 */
export function assertValidTransactionFields(fields: unknown, requireTransaction: unknown, event: string): void {
  if (fields === undefined) return;
  const named = Array.isArray(fields) && fields.length > 0 && fields.every((field) => typeof field === 'string' && field !== '');
  if (named && requireTransaction === 'savepoint' && (event === 'beforeUpdate' || event === 'afterUpdate')) return;
  throw new Error(
    `[ObjectQL] Hook '${event}' declares \`transactionFields: ${JSON.stringify(fields)}\`. It takes a list of at `
    + "least one field name, on 'beforeUpdate' or 'afterUpdate', beside `requireTransaction: 'savepoint'`: it says for which "
    + 'updates that option asks.',
  );
}

/** Does one of `payloads` carry a field of `fields`? */
const carries = (payloads: readonly unknown[], fields: readonly string[]): boolean =>
  payloads.some((data) => data !== null && typeof data === 'object' && fields.some((field) => Object.prototype.hasOwnProperty.call(data, field)));

/**
 * Does a hook on this verb of `object` ask for the unit, and one of them with
 * `'savepoint'`? A hook that names fields asks where one of `payloads`, what the
 * caller writes, carries one, and with `everyUpdate` whatever they carry.
 */
export function asksForUnit(
  host: Pick<UnitHost, 'hooks'>,
  events: readonly string[],
  object: string,
  payloads: readonly unknown[] = [],
  everyUpdate = false,
): boolean | 'savepoint' {
  let asked: boolean | 'savepoint' = false;
  for (const event of events) {
    for (const entry of (host.hooks.get(event) ?? []) as HookEntry[]) {
      if (!entry.requireTransaction || !hookMatchesObject(entry, object)) continue;
      if (entry.transactionFields && !everyUpdate && !carries(payloads, entry.transactionFields)) continue;
      if (entry.requireTransaction === 'savepoint') return 'savepoint';
      asked = true;
    }
  }
  return asked;
}

/**
 * [ADR-0172 D2] The unit of an update as its write starts. The door answers
 * `'abort'` only with no transaction open, and a middleware may have opened one
 * since: joined, the update would not be undone on its own. So, on an object
 * where a hook names fields, the door's question is asked again (`ask`), and is
 * answered as if that transaction had been open from the start: a savepoint, or
 * `false`, where {@link refuseFieldAddedOutsideUnit} judges a field added later.
 */
export function unitAsTheUpdateStarts(
  host: Pick<UnitHost, 'hooks' | 'isClosedUnitHandle' | 'txStore'>,
  object: string,
  context: ExecutionContext | undefined,
  unit: OwnWriteUnit,
  ask: () => OwnWriteUnit,
): OwnWriteUnit {
  if (unit !== 'abort') return unit;
  const named = context?.transaction;
  const open = (named !== undefined && !host.isClosedUnitHandle(named)) || host.txStore.getStore()?.transaction !== undefined;
  if (!open) return unit;
  const names = ['beforeUpdate', 'afterUpdate'].some((event) => ((host.hooks.get(event) ?? []) as HookEntry[])
    .some((entry) => entry.transactionFields && hookMatchesObject(entry, object)));
  return names ? ask() : unit;
}

/**
 * Throw where an update that opened no unit carries a field some hook asks one
 * for: the caller did not send it, so it was added after the door had decided, by
 * a `beforeUpdate` hook or a middleware. Asked of the data the driver is about to
 * get, at both exits of `update()` (every entry of `updateEach` leaves by one),
 * so that what the engine itself adds late counts too, and what it took out does
 * not. ⛔ Before the exit's first write, the credential row included.
 */
export function refuseFieldAddedOutsideUnit(
  host: Pick<UnitHost, 'getDriver' | 'hooks'>,
  object: string,
  data: unknown,
  unit: OwnWriteUnit,
): void {
  if (unit) return;
  for (const event of ['beforeUpdate', 'afterUpdate']) {
    for (const entry of (host.hooks.get(event) ?? []) as HookEntry[]) {
      const field = entry.transactionFields?.find((name) => carries([data], [name]));
      if (field === undefined || !hookMatchesObject(entry, object)) continue;
      throw new TransactionUnsupportedError(
        host.getDriver(object).name,
        `The update of '${object}' was refused before the record was written: its data carries '${field}', and a hook on the `
          + 'object asks for a transaction around every update that carries it (`transactionFields`). The field was set after '
          + 'the engine had decided how the update runs, by a hook registered in code or by a middleware. Register that hook '
          + `with \`requireTransaction: 'savepoint'\` on the updates of '${object}', so that every update of it runs in a transaction.`,
      );
    }
  }
}

/** Can the engine open a unit that covers a write to `object`? The body of `ObjectQL#canRequireTransaction`. */
export function canOpenUnitFor(host: Pick<UnitHost, 'facade' | 'getDriver'>, object: string): boolean {
  const { driver } = unitDatasourceOf(host.facade);
  try {
    return host.getDriver(object) === driver && driverSupportsTransactions(driver);
  } catch {
    return false; // no driver serves the object
  }
}

/**
 * Throw when a write to `object`, which a hook wants in a transaction, would
 * run in none: `open` is the handle of the unit it would join, if any. An
 * object no driver serves is left to the write, which reports it.
 */
export function refuseUncoveredWrite(
  host: Pick<UnitHost, 'facade' | 'getDriver' | 'transactionCoversDriverFor'>,
  object: string,
  open: ExecutionContext['transaction'],
): void {
  let datasource: string;
  try {
    datasource = host.getDriver(object).name;
  } catch {
    return;
  }
  if (open !== undefined ? host.transactionCoversDriverFor(object, open) : canOpenUnitFor(host, object)) return;
  throw new TransactionUnsupportedError(
    datasource,
    `The write to '${object}' was refused before anything was written: a hook on it asks for a transaction `
      + `(\`requireTransaction\`), and none covers the datasource '${datasource}'. A transaction covers the `
      + 'default datasource alone, and only where its driver supports transactions. Store the object there, or '
      + 'register the hook only where `canRequireTransaction` answers `true` for the object.',
  );
}

/** Mark the unit just opened, so that hook bodies in it run in a savepoint. */
export function markHookSavepoints(txStore: Pick<UnitHost['txStore'], 'getStore'>): void {
  const unit = txStore.getStore() as MarkedUnit | undefined;
  if (unit) unit.hookSavepoints = true;
}

/**
 * Run one hook body of `event` on `object`: in a savepoint inside a unit a hook
 * asked for, and as it is anywhere else. A savepoint's own entry carries the
 * mark on, so a write the body makes has its hooks in savepoints too.
 *
 * [#48213] The body runs under its own event, so a short unit that a `before*`
 * hook opens itself is known as one that ends before the save ({@link runAsHookOf}).
 *
 * A body that threw is thrown on. One that returned after catching a statement
 * the database refused has its savepoint rolled back, the driver says so with
 * its mark, and the write goes on. Any other error ends the write: without the
 * mark nothing says that the transaction is still there.
 */
export async function runHandlerInUnit(
  host: Pick<UnitHost, 'facade' | 'logger' | 'txStore'>,
  hook: { event: string; object: string | undefined; name: string | undefined; packageId: string | undefined },
  handler: () => unknown,
): Promise<void> {
  const body = () => runAsHookOf(hook.event, handler);
  if (!(host.txStore?.getStore() as MarkedUnit | undefined)?.hookSavepoints) {
    await body();
    return;
  }
  let returned = false;
  try {
    const asked = savepointOnceWriting(host.facade);
    const savepoint = asked instanceof Promise ? await asked : asked;
    if (!savepoint) {
      await runInSavepoint(host.facade, async () => {
        await body();
        returned = true;
      });
      return;
    }
    let failed: { readonly error: unknown } | undefined;
    try {
      await savepoint.run(body);
      returned = true;
    } catch (error) {
      failed = { error };
    }
    const ended = savepoint.end(failed);
    if (ended) await ended;
    if (failed) throw failed.error;
  } catch (error) {
    if (!returned || (error as { [SAVEPOINT_UNDONE]?: unknown } | null | undefined)?.[SAVEPOINT_UNDONE] !== true) throw error;
    host.logger.error(
      '[hook] A hook caught a statement the database refused and let the write go on, so what the hook itself wrote '
        + 'was undone and is NOT stored. The write is stored and will look complete. Fix the refused statement, or run '
        + 'it in its own savepoint (`runInSavepoint`), so that a refusal undoes nothing else.',
      error instanceof Error ? error : undefined,
      { event: hook.event, object: hook.object, hook: hook.name, packageId: hook.packageId },
    );
  }
}
