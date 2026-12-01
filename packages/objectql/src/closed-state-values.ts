// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D1, D2] An object's declared `closedStates`, read as the lock and
 * the registry fold read it. Kept apart from the lock (`closed-state-lock.ts`)
 * so the registry imports nothing of the engine's write path.
 */

/** One object's closed values, field → the values of it that close a record. */
export type ClosedValues = ReadonlyMap<string, ReadonlySet<string>>;

/** An object's declared closed values, or `undefined` when it declares none. */
export function closedValuesOf(schema: unknown): ClosedValues | undefined {
  const declared = (schema as { closedStates?: unknown } | null | undefined)?.closedStates;
  if (!declared || typeof declared !== 'object' || Array.isArray(declared)) return undefined;
  const out = new Map<string, ReadonlySet<string>>();
  for (const [field, values] of Object.entries(declared as Record<string, unknown>)) {
    if (!Array.isArray(values)) continue;
    const set = new Set(values.filter((v): v is string => typeof v === 'string'));
    if (set.size > 0) out.set(field, set);
  }
  return out.size > 0 ? out : undefined;
}
