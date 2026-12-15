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
 */

export function countsWithPairAdditions(
  base: Readonly<Record<string, number>>,
  pair: Readonly<Record<string, number>> | null,
  overrides: ReadonlyArray<{ type: string }> | null,
): Record<string, number> {
  if (!pair) return { ...base };
  const overridden: Record<string, number> = {};
  for (const o of overrides ?? []) overridden[o.type] = (overridden[o.type] ?? 0) + 1;
  const out: Record<string, number> = { ...base };
  for (const [type, n] of Object.entries(pair)) {
    const added = Math.max(0, n - (overridden[type] ?? 0));
    if (added > 0) out[type] = (out[type] ?? 0) + added;
  }
  return out;
}
