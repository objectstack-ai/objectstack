// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta`: which `define*` calls still refuse their definition once
 * the chain has migrated it.
 *
 * The authored-source load (`config.ts`) makes every helper tolerant, and the
 * command's verdict is the stack schema's. For most helpers the two agree: the
 * helper is that schema's parse and nothing more. `defineSeed` and
 * `defineStack` also hold rules the stack schema cannot see (a record key the
 * object has no field for, a dataset that depends on itself, two entries under
 * one name), so a stack can read as valid while the app still does not load.
 * The generated shim records a refused call of those two, and the real helper
 * is asked again about the migrated definition.
 *
 * `defineView` holds one such rule too (a container with no view in it). It is
 * not asked again: the form move of protocol 19 reads the objects beside a
 * view, so a view migrated alone is not the view the run migrated.
 */

type Stack = Record<string, unknown>;

/** One refused call, as the shim records it. */
interface RefusedCall {
  /** A stack the chain can migrate that holds the definition. */
  readonly stack: Stack;
  /** The real helper over the migrated stack: it throws when it still refuses. */
  readonly again: (migrated: Stack) => unknown;
}

/** The bundled config is a module graph of its own, so the record crosses on a global symbol, for one load. */
const RECORD = Symbol.for('objectstack:authored-source/refused-calls');
const slot = globalThis as { [RECORD]?: RefusedCall[] };

/** What the shim calls to record a {@link RefusedCall}. */
export const REFUSED_CALL_PRELUDE =
  `const __recordRefused = (refused) => globalThis[Symbol.for(${JSON.stringify(RECORD.description)})]?.push(refused);`;

/** Run one authored-source load, and return the refused calls it met beside its result. */
export async function withRefusedCalls<T>(load: () => Promise<T>): Promise<{ loaded: T; refused: readonly RefusedCall[] }> {
  const refused = (slot[RECORD] = []);
  try {
    return { loaded: await load(), refused };
  } finally {
    delete slot[RECORD];
  }
}

/** How many of `refused` the real helper still refuses after `migrate`, the run's own chain. */
export function stillRefused(refused: readonly RefusedCall[], migrate: (stack: Stack) => Stack): number {
  return refused.filter(({ stack, again }) => {
    const migrated = migrate(stack);
    try {
      again(migrated);
      return false;
    } catch {
      return true;
    }
  }).length;
}
