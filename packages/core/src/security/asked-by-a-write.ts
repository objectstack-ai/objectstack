// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether the read being asked decides a write.
 *
 * A write may be admitted because the caller may READ a row: the one it
 * addresses, or a detail's master. `@objectstack/plugin-security`,
 * `@objectstack/plugin-sharing` and `@objectstack/objectql` each ask such a
 * question inside this scope ({@link askedByAWrite}).
 * A read that is granted for reading alone answers nothing there
 * ({@link isAskedByAWrite}): the read of a pending approver, which gives them
 * the record under review and no write (`@objectstack/plugin-sharing` and
 * `@objectstack/plugin-security` each serve a part of it).
 *
 * It is an async scope and not an option or a context key, so nothing a caller
 * sends can open it or close it. The question passes through the engine, which
 * asks the sharing service in turn: an argument would have to be carried
 * through both.
 *
 * ⛔ Open it around the question alone, never around the write itself: what a
 * hook of the write reads is a read like any other.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

/** One store per process, on `globalThis`, so an ESM and a CJS copy of this package read the same scope. */
const STORE_KEY = Symbol.for('objectstack.core.askedByAWrite');
const questions = ((globalThis as Record<symbol, unknown>)[STORE_KEY] ??=
  new AsyncLocalStorage<true>()) as AsyncLocalStorage<true>;

/**
 * Ask `question` on a write's behalf.
 *
 * @internal Public only because the packages that ask and that answer share no other.
 */
export function askedByAWrite<T>(question: () => Promise<T>): Promise<T> {
  return questions.run(true, question);
}

/**
 * Is the current code answering a question asked on a write's behalf?
 *
 * @internal Public only because the packages that ask and that answer share no other.
 */
export function isAskedByAWrite(): boolean {
  return questions.getStore() === true;
}
