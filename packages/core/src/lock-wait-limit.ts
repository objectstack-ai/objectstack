// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The moment after which nothing done here may still wait for a database lock.
 *
 * Whoever answers a person within a time limit opens the scope with that limit
 * ({@link runWithLockWaitLimit}): the sandbox runner does, for the body of an
 * action, a hook or a job. A driver reads it ({@link lockWaitLimit}) before it
 * sends a statement and has the database give up a lock wait in time. The
 * statement then ends as a lost lock, inside the limit, and not when whoever
 * holds the lock is finished.
 *
 * It bounds waiting for a lock and nothing else: a statement that is slow by
 * itself runs on.
 *
 * It is an async scope and not an option of a call, because a body's one write
 * is many statements (its hooks, its audit rows), and each of them can wait.
 *
 * ## When it ends
 *
 * A limit that has passed is no reason to start giving up waits. Something
 * long-lived that is first created inside a scope (a timer, a listener, a
 * connection) keeps that scope for as long as it lives, so a reader treats a
 * passed limit as none. Work that is started inside a scope and answers to
 * nobody leaves it ({@link runWithoutLockWaitLimit}).
 */

import { AsyncLocalStorage } from 'node:async_hooks';

/** One store per process, on `globalThis`, so an ESM and a CJS copy of this package read the same scope. */
const STORE_KEY = Symbol.for('objectstack.core.lockWaitLimit');
const limits = ((globalThis as Record<symbol, unknown>)[STORE_KEY] ??=
  new AsyncLocalStorage<number | undefined>()) as AsyncLocalStorage<number | undefined>;

/** The limit the current code runs under, in epoch milliseconds, passed or not; `undefined` outside every scope. */
export function lockWaitLimit(): number | undefined {
  return limits.getStore();
}

/** Run `fn` under the limit `at` (epoch milliseconds), or under the one already in force if that is earlier and has not passed. */
export function runWithLockWaitLimit<T>(at: number, fn: () => T): T {
  const outer = limits.getStore();
  return limits.run(outer !== undefined && outer > Date.now() ? Math.min(at, outer) : at, fn);
}

/** Run `fn` under no limit: for work its starter does not wait for. */
export function runWithoutLockWaitLimit<T>(fn: () => T): T {
  return limits.run(undefined, fn);
}
