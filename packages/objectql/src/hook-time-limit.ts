// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The mark on an error that says a hook ran out of its time, not that it
 * refused (`batch-hooks.ts`, `reportBatchRefusal`). `@objectstack/runtime` puts
 * it on the sandbox's own limit error. ⛔ No imports: the runtime's job worker
 * is built from this file, without the engine.
 */
const HOOK_TIME_LIMIT = Symbol.for('objectstack.hookTimeLimit');

/** `err`, marked as a hook's time limit. */
export function markHookTimeLimit<E extends Error>(err: E): E {
  return Object.defineProperty(err, HOOK_TIME_LIMIT, { value: true });
}

export function isHookTimeLimit(err: unknown): boolean {
  return typeof err === 'object' && err !== null && HOOK_TIME_LIMIT in err;
}
