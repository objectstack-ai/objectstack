// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a sharing rule's grants need after a commit is sent again when the database refused it
 * because of another transaction: the pass that follows a write of the rule, and the
 * withdrawal of the rows that name people once the rule shares with a business unit. The
 * write has committed by then, so nobody else can send it again.
 */

import { openTransactionKind } from '@objectstack/objectql';
import { isLockConflict } from './unit-rule-pass.js';

/** How often {@link againOnLockConflict} runs its body in all. */
export const LOCK_CONFLICT_TRIES = 3;
/** The wait before the second try; each later one waits that much longer. */
const PAUSE_MS = 50;

/**
 * A wait for a lock that ended without it: PostgreSQL's `lock_not_available` and
 * `query_canceled`, MySQL's 1205, and SQLite's `SQLITE_BUSY` (`SQLITE_BUSY_SNAPSHOT` waits for nothing).
 */
const WAITED_IN_VAIN: ReadonlySet<unknown> = new Set(['55P03', '57014', 'ER_LOCK_WAIT_TIMEOUT', 'SQLITE_BUSY', 'SQLITE_BUSY_TIMEOUT']);

/** `error` and what caused it, the outermost first. A pass that could not confirm its grants says why there. */
function causes(error: unknown): unknown[] {
  const chain: unknown[] = [];
  for (let at = error; at != null && !chain.includes(at); at = (at as { cause?: unknown }).cause) chain.push(at);
  return chain;
}

/** Refused because of another transaction, and at once: a deadlock, a serialization failure, a row it had just written. */
function isRepeatable(error: unknown): boolean {
  const chain = causes(error);
  return chain.some(isLockConflict) && !chain.some((each) => WAITED_IN_VAIN.has((each as { code?: unknown }).code));
}

/**
 * Run `body`, and again while the database refuses it for another transaction at once
 * ({@link isRepeatable}), {@link LOCK_CONFLICT_TRIES} times in all. ⛔ Not after a wait for a lock
 * that timed out: whoever wrote the rule would wait that long again each time. What the last try fails with is
 * thrown. ⛔ Never again inside an open transaction: that one is its owner's to send again.
 */
export async function againOnLockConflict<T>(engine: unknown, body: () => Promise<T>): Promise<T> {
  for (let tried = 1; ; tried += 1) {
    try {
      return await body();
    } catch (error) {
      if (!(await mayTryAgain(engine, error, tried))) throw error;
    }
  }
}

/**
 * May what failed with `error` at its `tried`th try be tried again, by the rules of {@link againOnLockConflict}?
 * Answers yes once the wait before that try is over. For a caller whose next try is not the same as the last.
 */
export async function mayTryAgain(engine: unknown, error: unknown, tried: number): Promise<boolean> {
  if (!isRepeatable(error) || tried >= LOCK_CONFLICT_TRIES || openTransactionKind(engine) !== 'none') return false;
  await new Promise((resolve) => { setTimeout(resolve, tried * PAUSE_MS); });
  return true;
}
