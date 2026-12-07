// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The any-of group element of a view filter list: its one key and the predicate
 * that tells a group element from a rule.
 *
 * Moved verbatim out of `./view.zod.ts` (#40029) so a browser consumer can read
 * it without linking zod: `./view.zod.ts` re-exports every name from here, so
 * `@objectstack/spec/ui` serves the SAME objects it always did, and
 * `@objectstack/spec/browser-safe` serves them too. This module is in the
 * `./browser-safe` graph, which `check:browser-reachable-entries` holds zod-free
 * across every chunk it reaches — ⛔ no `zod` import here, direct or through a
 * relative hop.
 *
 * `VIEW_FILTER_OR_GROUP_KEY` gained `export` so `./view.zod.ts` can import it;
 * `./view.zod.ts` does not re-export it, so no public entry serves it.
 */

/**
 * [#28020] The one key of an any-of group element of a view filter list
 * ({@link ViewFilterOrGroupSchema}). Its value is an array of builder rows, so
 * the wire door strips row decorations inside it too.
 */
export const VIEW_FILTER_OR_GROUP_KEY = 'or' as const;

/**
 * [#28020] True when `value` is an any-of group element of a view filter list
 * ({@link ViewFilterOrGroupSchema}): a plain object carrying its own
 * `or` key.
 *
 * It answers WHICH element kind a value is, not whether it is a valid one: the
 * schema routes every element this predicate claims to the group shape, which
 * then judges it (a non-array `or`, an empty one, a stray key). Exported for
 * the readers that walk a stored filter list and must step INTO a group rather
 * than misread it as a rule or a field-keyed condition — the lint filter walks
 * and the view reference diagnostics. ⛔ Never restate the test at a reader:
 * this predicate is the one place the element kinds are told apart.
 */
export function isViewFilterOrGroup(value: unknown): value is { [VIEW_FILTER_OR_GROUP_KEY]: unknown } {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.prototype.hasOwnProperty.call(value, VIEW_FILTER_OR_GROUP_KEY);
}
