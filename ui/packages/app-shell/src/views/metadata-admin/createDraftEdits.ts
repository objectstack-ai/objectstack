// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42846 — whether a New page holds something its author entered.
 *
 * A create draft is never empty: it starts with the type's defaults, and the
 * spec's create seed is folded in when the type registry answers. So the page
 * keeps the draft as it was before anyone touched it, and the draft holds an
 * edit where it says something else than that one.
 *
 * "Says something else" is not a byte comparison. A form writes `''` into a key
 * the untouched draft leaves out, a derived name goes back to `''`, and an
 * emptied group leaves `{}` behind: a key with nothing in it reads as an absent
 * key, on both sides, so a letter typed and deleted again leaves no edit. A
 * default the author emptied is still an edit, because the untouched draft has
 * a value there, and so is an array entry, even an empty one. Pure, so the rule
 * is pinned without a render.
 */

/** The value with its empty keys left out and its keys in one order; `undefined` when nothing is left. */
function contentOf(value: unknown): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  if (Array.isArray(value)) return value.length > 0 ? value.map((entry) => contentOf(entry) ?? null) : undefined;
  if (typeof value !== 'object') return value;
  const kept = Object.entries(value as Record<string, unknown>)
    .map(([key, entry]) => [key, contentOf(entry)] as const)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return kept.length > 0 ? Object.fromEntries(kept) : undefined;
}

/** Whether `draft` holds something `untouched`, the draft the New page opened with, does not. */
export function createDraftHoldsEdit(
  draft: Readonly<Record<string, unknown>>,
  untouched: Readonly<Record<string, unknown>>,
): boolean {
  return JSON.stringify(contentOf(draft)) !== JSON.stringify(contentOf(untouched));
}
