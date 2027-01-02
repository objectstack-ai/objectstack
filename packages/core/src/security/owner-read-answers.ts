// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The scope in which "may this person read this object?" is asked once.
 *
 * A write that names a new owner asks whether that person may read the object
 * (`owner-object-read-check.ts`, objectql), which resolves the person's grants
 * afresh. A door that writes many records one by one for a single request,
 * such as an import or *Change Owner* for several records, mostly names the
 * same few people, so it runs its loop in {@link askingOwnersOnce} and each
 * person is resolved once.
 *
 * {@link ownerReadScope} is a key and nothing else (for a `WeakMap`): the
 * reader keeps its answers beside it. A data batch already has such a key
 * ({@link currentBatch}) and needs no second one. An import does not run as
 * one batch on purpose: a batch shares one time limit for the locks its calls
 * wait for, which is meant for some hundred records and not for a whole file.
 *
 * The scope ends with the door's call. Work that outlives it finds none.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { currentBatch } from '../batch-calls.js';

interface Scope {
  over: boolean;
}

/** One store per process, on `globalThis`, so an ESM and a CJS copy of this package read the same scope. */
const STORE_KEY = Symbol.for('objectstack.core.ownerReadScope');
const scopes = ((globalThis as Record<symbol, unknown>)[STORE_KEY] ??= new AsyncLocalStorage<Scope>()) as AsyncLocalStorage<Scope>;

/** The scope the current code asks in; `undefined` outside one, and once it is over. */
export function ownerReadScope(): object | undefined {
  const scope = scopes.getStore();
  return scope?.over === false ? scope : currentBatch();
}

/** Run `writes`, asking about each new owner once. Inside a scope they belong to that one. */
export async function askingOwnersOnce<T>(writes: () => Promise<T>): Promise<T> {
  if (ownerReadScope()) return writes();
  const scope: Scope = { over: false };
  try {
    return await scopes.run(scope, writes);
  } finally {
    scope.over = true;
  }
}
