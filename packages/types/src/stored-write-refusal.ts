// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The mark the engine (`stored-write-refusal.ts`, `@objectstack/objectql`) and
 * the sandbox (`stored-write-mark.ts`, `@objectstack/runtime`) put on such an
 * error: the same registered symbol.
 */
const STORED_WRITE_REFUSAL = Symbol.for('objectstack.storedWriteRefusal');

/**
 * The write that `err` refuses although it is stored, or `undefined` when `err`
 * is no such refusal. The rows are in the store, so the write must not be sent
 * again.
 *
 * The mark is on the error object itself, and the engine takes it off once
 * the error leaves the caller of the write it is about. So nothing a
 * sandboxed body throws can be taken for one, and one that is read here is about
 * the write the reader made.
 */
export function storedWriteOf(err: unknown): { readonly object?: string; readonly event?: string } | undefined {
  const write = typeof err === 'object' && err !== null ? (err as Record<symbol, unknown>)[STORED_WRITE_REFUSAL] : undefined;
  return typeof write === 'object' && write !== null ? write : undefined;
}
