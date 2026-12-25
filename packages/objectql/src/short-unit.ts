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
 * work that waits for its commit. A COMMIT whose answer was lost is one that
 * failed, with nothing waiting for it run, and its error
 * (`ERR_TRANSACTION_OUTCOME_UNKNOWN`) reaches the caller as the driver threw it.
 */

import { driverSupportsShortTransactions, driverSupportsTransactions } from '@objectstack/spec/data';

/**
 * How long a save waits for its turn. With the 5 s a unit may last, a sandboxed
 * body still gets the answer within its own limit of 30 s.
 */
export const SHORT_UNIT_WAIT_MS = 8_000;

interface ShortUnitDriver {
  beginShortTransaction(options?: { maxWaitMs?: number }): Promise<unknown>;
}

/** Does `driver` open a short unit, having no ordinary transaction to open? */
export function opensShortUnit(driver: unknown): driver is ShortUnitDriver {
  return !driverSupportsTransactions(driver as Parameters<typeof driverSupportsTransactions>[0])
    && driverSupportsShortTransactions(driver as Parameters<typeof driverSupportsShortTransactions>[0]);
}

export function beginShortUnit(driver: ShortUnitDriver): Promise<unknown> {
  return driver.beginShortTransaction({ maxWaitMs: SHORT_UNIT_WAIT_MS });
}
