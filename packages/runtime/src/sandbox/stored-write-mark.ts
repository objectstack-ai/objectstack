// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The mark on the refusal of a stored write (`hook-result-stored.ts`), holding
 * the context of the refused hook. Two readers in other packages spell the same
 * registered symbol: the engine, which lets the write finish before the error
 * leaves (`packages/objectql/src/stored-write-refusal.ts`), and the actions
 * door, which carries the sentence (`actionsDoorAnswerOf`, `@objectstack/types`).
 */
const STORED_WRITE_REFUSAL = Symbol.for('objectstack.storedWriteRefusal');

export function markStoredWriteRefusal(err: Error, engineCtx: object): void {
  Object.defineProperty(err, STORED_WRITE_REFUSAL, { value: engineCtx, configurable: true });
}

/** The engine takes the mark off once the error leaves the caller of the write it is about. */
export function isStoredWriteRefusal(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as Record<symbol, unknown>)[STORED_WRITE_REFUSAL] !== undefined;
}
