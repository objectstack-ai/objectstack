// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41215 item 2 — the Studio menu's count of a type, on a base
 * package, counts what the base's list shows: the base's items and the items
 * its paired `<base>.custom` package adds (ADR-0146 D3, "On top, one
 * surface"; `ResourceListPage` lists both). A copy saved into the pair ("Save
 * as new" on a packaged permission set) was in the list and missing from the
 * menu's number.
 *
 * The facts, and only those (`customizationMarks.ts`):
 *  - the base's sweep counts the base's items; a served override is served as
 *    the base's item, so it is already one of them;
 *  - the pair's sweep counts every item the pair declares, its overrides
 *    among them;
 *  - the base's customization read lists the overrides by type.
 *
 * So a type's count is the base's plus the pair's less the pair's overrides
 * of it. Pure, so the sum is pinned without a render.
 *
 * objectstack#42846 — the same facts on the pair's own menu (`/studio/<base>.custom`):
 * its lists show what is served under the pair's id, so an override, served as
 * the base's item, is in the pair's sweep and on none of its lists
 * ({@link countsWithoutOverrides}).
 */

/** Per type, a pair's count less the overrides of it: the items the pair's own lists show. */
export function countsWithoutOverrides(
  pair: Readonly<Record<string, number>>,
  overrides: ReadonlyArray<{ type: string }>,
): Record<string, number> {
  const out: Record<string, number> = { ...pair };
  for (const { type } of overrides) if ((out[type] ?? 0) > 0) out[type] -= 1;
  return out;
}

export function countsWithPairAdditions(
  base: Readonly<Record<string, number>>,
  pair: Readonly<Record<string, number>> | null,
  overrides: ReadonlyArray<{ type: string }> | null,
): Record<string, number> {
  if (!pair) return { ...base };
  const out: Record<string, number> = { ...base };
  for (const [type, added] of Object.entries(countsWithoutOverrides(pair, overrides ?? []))) {
    if (added > 0) out[type] = (out[type] ?? 0) + added;
  }
  return out;
}
