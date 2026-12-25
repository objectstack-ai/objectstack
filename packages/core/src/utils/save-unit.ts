// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44542] The door for a save that is stored whole or not at all
 * (ADR-0119 D4): the cross-object batch and an atomic batch on one object.
 *
 * Behind it the engine opens an ordinary transaction where the driver has one,
 * and a short one where the driver has only that (a remote Turso database, when
 * switched on). A plain `engine.transaction()` never opens a short one. The
 * difference is a symbol in the options and not a declared option, so it is no
 * part of the engine contract a plugin writes against.
 *
 * ⛔ For the platform's own two batch doors, and for nothing else. The exports
 * below are public only because those doors live in other packages. A short
 * transaction makes every other write to the database wait, and ADR-0119 D4-R2
 * names who may open one: a plugin calls `engine.transaction()`, and a body
 * `ctx.api.transaction()`.
 */

import { driverSupportsShortTransactions } from '@objectstack/spec/data';
import type { EngineTransactionOptions, IObjectQLEngine } from '@objectstack/spec/contracts';
import { engineCanRollBack } from './migration-journal.js';

const ONE_SAVE: unique symbol = Symbol.for('objectstack.core.oneSave');

type Transaction = IObjectQLEngine['transaction'];

/** `engine.transaction()` for one save, or `undefined` for an engine without transactions. @internal */
export function saveUnitOf(engine: unknown): Transaction | undefined {
  const e = engine as { transaction?: Transaction } | null | undefined;
  if (typeof e?.transaction !== 'function') return undefined;
  return (callback, context, options) => e.transaction!(callback, context, { ...options, [ONE_SAVE]: true } as EngineTransactionOptions);
}

/** For the engine: was this `transaction()` call made through {@link saveUnitOf}? @internal */
export function isForOneSave(options: unknown): boolean {
  return (options as { [ONE_SAVE]?: unknown } | null | undefined)?.[ONE_SAVE] === true;
}

/**
 * Can this engine store one save whole or not at all? True wherever
 * {@link engineCanRollBack} is, and also where the default driver opens short
 * transactions. ⛔ Not a substitute for `engineCanRollBack`: a publish, a
 * migration or a restore may not run in a short one.
 *
 * @internal
 */
export function engineCanSaveWhole(engine: unknown): boolean {
  if (engineCanRollBack(engine)) return true;
  const e = engine as {
    transaction?: unknown;
    getDefaultDriverName?: () => string | undefined;
    getDriverByName?: (name: string) => unknown;
  } | null | undefined;
  if (typeof e?.transaction !== 'function') return false;
  const name = e.getDefaultDriverName?.();
  return driverSupportsShortTransactions(
    (name ? e.getDriverByName?.(name) : undefined) as Parameters<typeof driverSupportsShortTransactions>[0],
  );
}

const NOT_STORED = new Set(['ERR_TRANSACTION_BUSY', 'ERR_TRANSACTION_TIME_LIMIT', 'ERR_TRANSACTION_ENDED']);

/**
 * Is `error` the end of the whole short transaction, and not one row's own
 * failure? Then it is the answer to the save, and no row carries it.
 *
 * @internal
 */
export function isSaveUnitOver(error: unknown): boolean {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' && NOT_STORED.has(code);
}
