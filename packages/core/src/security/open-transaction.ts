// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44419] The transaction open on `ql` that the caller runs inside (the
 * engine's ambient unit, `ObjectQL`'s `txStore`), `undefined` outside one or
 * for a `ql` without the store.
 *
 * Such a caller joins no read in flight and shares none of its own: a read
 * started outside may be waiting for the connection the transaction holds, a
 * pool of one in SQLite, and joining it would leave each waiting for the other.
 */
export function openTransactionOf(ql: any): unknown {
  return typeof ql?.txStore?.getStore === 'function' ? ql.txStore.getStore()?.transaction : undefined;
}

/**
 * The scope of the unit of work open on `ql` where the caller runs. The engine
 * gives a savepoint a handle of its own and the scope of the transaction around
 * it, so this names the whole unit. `undefined` where the entry carries none.
 */
export function openUnitScopeOf(ql: any): unknown {
  return typeof ql?.txStore?.getStore === 'function' ? ql.txStore.getStore()?.scope : undefined;
}

/** Can `value` key a `WeakMap`: is it a handle that can be told from every other? */
export const isWeakKey = (value: unknown): value is object =>
  (typeof value === 'object' && value !== null) || typeof value === 'function';
