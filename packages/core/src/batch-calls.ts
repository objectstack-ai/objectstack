// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The calls of the engine that belong to one batch of a caller.
 *
 * A batch door saves its records one after another, each with a call of its
 * own. What a call may do at most, such as the time it waits for a lock, a
 * batch of 500 records would do 500 times over. So the doors run their loop in
 * {@link runAsOneBatch}, and whoever keeps such a limit counts on
 * {@link currentBatch}: one object for all the calls of the batch, in the way
 * the records of one bulk insert share one scratch object.
 *
 * It is a key and nothing else (for a `WeakMap`): each reader keeps its own
 * state beside it. ⛔ It says nothing about a transaction, a batch may have none.
 *
 * ## When it ends
 *
 * With the batch. Work that outlives it (an `async` hook, a timer) finds none,
 * and so counts for itself.
 *
 * It lives here because the doors (`@objectstack/metadata-protocol`,
 * `@objectstack/rest`) and a reader in a plugin share no other package.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

interface Batch {
  over: boolean;
}

/** One store per process, on `globalThis`, so an ESM and a CJS copy of this package read the same scope. */
const STORE_KEY = Symbol.for('objectstack.core.batchCalls');
const batches = ((globalThis as Record<symbol, unknown>)[STORE_KEY] ??= new AsyncLocalStorage<Batch>()) as AsyncLocalStorage<Batch>;

/** The batch the current code runs in; `undefined` outside one, and once it is over. */
export function currentBatch(): object | undefined {
  const batch = batches.getStore();
  return batch?.over === false ? batch : undefined;
}

/** Run the calls that `calls` makes as one batch. Inside a batch they belong to that one. */
export async function runAsOneBatch<T>(calls: () => Promise<T>): Promise<T> {
  if (currentBatch()) return calls();
  const batch: Batch = { over: false };
  try {
    return await batches.run(batch, calls);
  } finally {
    batch.over = true;
  }
}
