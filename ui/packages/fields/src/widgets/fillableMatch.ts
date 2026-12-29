/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * How a pick-or-type list ranks its listed options against the typed text
 * (objectstack#39560): one whose value or label IS the text (any case) first,
 * then one that starts with it, then one that only contains it, each rank in
 * the list's own order. The list draws its "Use «text»" row after every
 * listed option, so the row Enter commits is a listed value whenever one
 * matches. Shared by every fillable face: `RegistryRefField`'s preference arm
 * and `LocaleTagField`.
 */

/** What a listed option is matched by: the value it stores and the words it is shown by. */
export interface MatchableOption {
  value: string;
  label: string;
}

function matchesSearch(option: MatchableOption, needle: string): boolean {
  if (!needle) return true;
  const q = needle.toLowerCase();
  return option.value.toLowerCase().includes(q) || option.label.toLowerCase().includes(q);
}

/**
 * How closely a listed option matches the typed text, lower first: 0 — its
 * value or label IS the text; 1 — one starts with it; 2 — one only contains
 * it. Case-insensitive, as {@link matchesSearch} is.
 */
function matchRank(option: MatchableOption, needle: string): number {
  const q = needle.toLowerCase();
  const texts = [option.value.toLowerCase(), option.label.toLowerCase()];
  if (texts.some((text) => text === q)) return 0;
  if (texts.some((text) => text.startsWith(q))) return 1;
  return 2;
}

/**
 * The options that match `needle`, closest first ({@link matchRank}); options
 * of one rank keep the list's own order, and an empty search keeps it whole.
 */
export function rankedMatches<T extends MatchableOption>(options: readonly T[], needle: string): T[] {
  const hits = options.filter((option) => matchesSearch(option, needle));
  if (!needle) return hits;
  return hits
    .map((option, at) => ({ option, at, rank: matchRank(option, needle) }))
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map((hit) => hit.option);
}
