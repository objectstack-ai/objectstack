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

import { createHash } from 'node:crypto';
import { driverSupportsShortTransactions } from '@objectstack/spec/data';
import type { EngineTransactionOptions, IObjectQLEngine, SaveReceipt, StoredSaveRecord } from '@objectstack/spec/contracts';
import { engineCanRollBack } from './migration-journal.js';

const ONE_SAVE: unique symbol = Symbol.for('objectstack.core.oneSave');

type Transaction = IObjectQLEngine['transaction'];

/**
 * `engine.transaction()` for one save, or `undefined` for an engine without
 * transactions. [#44543] With a `receipt`, a short transaction stores one save
 * per `receipt.id`: when it is stored already, the call throws before the
 * callback runs, and {@link storedSaveRecordsOf} reads the first answer from the
 * error. An ordinary transaction writes no receipt.
 *
 * @internal
 */
export function saveUnitOf(engine: unknown, receipt?: SaveReceipt): Transaction | undefined {
  const e = engine as { transaction?: Transaction } | null | undefined;
  if (typeof e?.transaction !== 'function') return undefined;
  return (callback, context, options) => e.transaction!(callback, context, { ...options, [ONE_SAVE]: receipt ?? true } as EngineTransactionOptions);
}

/** For the engine: was this `transaction()` call made through {@link saveUnitOf}? @internal */
export function isForOneSave(options: unknown): boolean {
  return Boolean((options as { [ONE_SAVE]?: unknown } | null | undefined)?.[ONE_SAVE]);
}

/** For the engine: the receipt {@link saveUnitOf} was given. @internal */
export function receiptOfSave(options: unknown): SaveReceipt | undefined {
  const save = (options as { [ONE_SAVE]?: SaveReceipt | true } | null | undefined)?.[ONE_SAVE];
  return typeof save === 'object' ? save : undefined;
}

/**
 * The records of the first save, when `error` says that this one is stored
 * already. ⛔ Not a failure: the caller answers with them.
 *
 * @internal
 */
export function storedSaveRecordsOf(error: unknown): readonly StoredSaveRecord[] | undefined {
  const records = (error as { storedSaveRecords?: unknown } | null | undefined)?.storedSaveRecords;
  return Array.isArray(records) ? (records as StoredSaveRecord[]) : undefined;
}

/**
 * The receipt of a save with its caller's own key. The user is the one the
 * write is authorized as (`ExecutionContext.userId`): the owner of an API key,
 * the person an agent acts for. So nobody finds out by a key what another
 * person saved. `content` is what makes two saves the same: the route, the
 * object and the body. The order of the body's keys does not count.
 *
 * @internal
 */
export function saveReceiptFor(
  who: { organizationId?: string | null; userId?: string | null },
  key: string,
  content: unknown,
): SaveReceipt {
  return {
    id: sha256([who.organizationId ?? null, who.userId ?? null, key]),
    fingerprint: sha256(content),
  };
}

const sha256 = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value, sortedKeys) ?? '').digest('hex');

/** A `JSON.stringify` replacer: an object's keys in one order. */
function sortedKeys(_key: string, value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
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
