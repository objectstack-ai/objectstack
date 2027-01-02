// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42843] A statement the database gave up because of another transaction:
 * the loser of a deadlock, a lock that was not free in time, or a row another
 * transaction changed first under `REPEATABLE READ` or `SERIALIZABLE`.
 *
 * Nothing is wrong with the request or with the store, and the same request
 * sent again normally succeeds. The dialect's error left the driver as it was
 * and ended in `DATABASE_ERROR` / 500, which a caller cannot tell from a
 * fault. It is now `LOCK_CONFLICT` / 409, the catalog's `retry_backoff` code.
 *
 * ## Why the driver does not run it again itself
 *
 * A deadlock ends the whole transaction, so the unit of work has to be run
 * again and not the statement. Only the caller holds that unit, and hooks that
 * ran inside it may have acted outside the database. (The issue of an autonumber,
 * which the driver runs by itself, is run again there.)
 *
 * ## What the text says, and what it leaves out
 *
 * That this operation was not carried out: true of the statement on every
 * dialect. ⛔ Not that nothing of the request was stored. A MySQL lock wait
 * timeout ends its statement only, and a PostgreSQL savepoint outlives a
 * deadlock. Whoever ends the transaction answers for the rest:
 * {@link lostTransactionConflict}, thrown by `commit` alone.
 *
 * SQL Server and Oracle are not read here; their deadlocks stay faults.
 */

import { StandardErrorCode } from '@objectstack/spec/api';

const DEADLOCK =
  'The database stopped this operation because it and another one were each waiting for a row the other had locked. ' +
  'It was not carried out and can be sent again.';
/** ⚠️ "timed out" is read: `defaultIsTransientError` (`@objectstack/core`) retries an import's batch on it. */
const LOCK_WAIT =
  'This operation timed out waiting for a row or a table that another one had locked. ' +
  'It was not carried out and can be sent again.';
const CHANGED_FIRST =
  'Another operation changed the same rows at the same time, so the database stopped this one. ' +
  'It was not carried out and can be sent again.';

const EARLIER_STEP =
  'The database stopped an earlier step of this operation because of another one, so this step was not carried out. ' +
  'The whole operation can be sent again.';
const NOTHING_STORED =
  'The database stopped a step of this operation because of another one, so nothing of it was stored. ' +
  'It can be sent again.';

/**
 * [#42988] This driver's own code, not a dialect's: a statement refused because
 * an earlier one lost its lock and the transaction with it. It is on the error
 * a refused statement ends in, so every exit that asks below answers for it.
 */
export const TRANSACTION_LOST = 'TRANSACTION_LOST';

const SAYS: ReadonlyMap<unknown, string> = new Map([
  // PostgreSQL: deadlock_detected, lock_not_available, serialization_failure.
  ['40P01', DEADLOCK],
  ['55P03', LOCK_WAIT],
  ['40001', CHANGED_FIRST],
  // MySQL: 1213 and 1205.
  ['ER_LOCK_DEADLOCK', DEADLOCK],
  ['ER_LOCK_WAIT_TIMEOUT', LOCK_WAIT],
  [TRANSACTION_LOST, EARLIER_STEP],
]);

/**
 * The `LOCK_CONFLICT` / 409 for an error the database raised because of another
 * transaction, or `undefined` for every other error. The dialect's error rides
 * along as a non-enumerable `cause`; none of its words are in the text.
 */
export function lockConflictRefusal(error: unknown): Error | undefined {
  const says = SAYS.get((error as { code?: unknown } | null | undefined)?.code);
  return says === undefined ? undefined : conflict(says, error);
}

/**
 * [#42988] What `commit` answers when `lost`, an error met inside the
 * transaction, cost it everything: a conflict if another transaction caused it,
 * `undefined` if not.
 */
export function lostTransactionConflict(lost: unknown): Error | undefined {
  return lockConflictRefusal(lost) && conflict(NOTHING_STORED, lost);
}

/** [#48587] The same answer for a wait this driver ended itself: an autonumber counter not free within `SqlDriver.autonumberWaitMs`. */
export function lockWaitConflict(cause: unknown): Error {
  return conflict(LOCK_WAIT, cause);
}

function conflict(says: string, cause: unknown): Error {
  const err = new Error(says) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.LOCK_CONFLICT;
  err.status = 409;
  Object.defineProperty(err, 'cause', { value: cause, enumerable: false, writable: true, configurable: true });
  return err;
}
