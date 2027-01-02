// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44542] The engine's side of a SHORT write transaction (ADR-0119 D4): the
 * one a driver without ordinary transactions opens for a single save, when
 * `supports.shortTransactions` is set.
 *
 * Three callers reach it: the cross-object batch and an atomic batch on one
 * object, through `saveUnitOf` (`@objectstack/core`), and `ctx.api.transaction`,
 * through `ScopedContext`. A plain `engine.transaction()` never opens one, so
 * sign-in, publish, restore and every plugin that holds the engine keep the
 * answer they had: a unit makes all other writes to the database wait, and ends
 * by itself after a few seconds.
 *
 * Inside, a short unit is a unit like any other: the same handle in
 * `options.transaction`, the same join of a nested call, the same queue for the
 * work that waits for its commit. When the answer to a COMMIT is lost, the
 * driver finds out what happened (`sys_write_receipt`): `commit()` resolves for
 * a save that is stored, so the waiting work runs, and throws for one that is
 * not. When it cannot find out, that is a commit that failed, with nothing
 * waiting for it run, and the error (`ERR_TRANSACTION_OUTCOME_UNKNOWN`) reaches
 * the caller as the driver threw it.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { SaveReceipt } from '@objectstack/spec/contracts';
import { driverSupportsShortTransactions, driverSupportsTransactions } from '@objectstack/spec/data';

/**
 * How long a save waits for its turn. With the 5 s a unit may last, a sandboxed
 * body still gets the answer within its own limit of 30 s.
 */
export const SHORT_UNIT_WAIT_MS = 8_000;

interface ShortUnitDriver {
  beginShortTransaction(options?: { maxWaitMs?: number; receipt?: SaveReceipt }): Promise<unknown>;
}

/** Does `driver` open a short unit, having no ordinary transaction to open? */
export function opensShortUnit(driver: unknown): driver is ShortUnitDriver {
  return !driverSupportsTransactions(driver as Parameters<typeof driverSupportsTransactions>[0])
    && driverSupportsShortTransactions(driver as Parameters<typeof driverSupportsShortTransactions>[0]);
}

/** One hook body while it runs. `beforeSave`: the save it belongs to has not written its record yet. */
interface RunningHook { readonly beforeSave: boolean }

const runningHook = new AsyncLocalStorage<RunningHook>();

/** The short units a `before*` write hook opened itself, by the hook body that did. */
const openedBeforeSave = new WeakMap<object, RunningHook>();

const BEFORE_SAVE: ReadonlySet<string> = new Set(['beforeInsert', 'beforeUpdate', 'beforeDelete', 'beforeRestore']);

/** [#48213] Run the body of one hook of `event`, so that a short unit it opens is known as its own. */
export function runAsHookOf<T>(event: string, body: () => T): T {
  return runningHook.run({ beforeSave: BEFORE_SAVE.has(event) }, body);
}

/**
 * [#48213] Did the `before*` hook running here open the short unit of `handle`
 * itself? That unit ends before the hook's save writes its record, so what it
 * holds is free again by then. A write the hook makes inside the unit is covered
 * by it, and so are the hooks of that write: they run as hooks of their own.
 */
export function endsBeforeSave(handle: unknown): boolean {
  const opener = typeof handle === 'object' && handle !== null ? openedBeforeSave.get(handle) : undefined;
  return opener !== undefined && (runningHook.getStore() ?? opener) === opener;
}

/** [#44543] With `receipt`, throws before anything runs when that save is stored already. */
export async function beginShortUnit(driver: ShortUnitDriver, receipt?: SaveReceipt): Promise<unknown> {
  const hook = runningHook.getStore();
  const handle = await driver.beginShortTransaction({ maxWaitMs: SHORT_UNIT_WAIT_MS, ...(receipt ? { receipt } : {}) });
  if (hook?.beforeSave && typeof handle === 'object' && handle !== null) openedBeforeSave.set(handle, hook);
  return handle;
}

/**
 * [#44544] Why the short unit of `handle` ended by itself, if it did: then this
 * is the answer to the save. Inside, a check that cannot read may refuse the row
 * in its own words ("no such order"), which would be false.
 */
export function endedEarly(handle: unknown): Error | undefined {
  return (handle as { endedEarly?: Error } | null | undefined)?.endedEarly;
}
