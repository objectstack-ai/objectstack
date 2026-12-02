/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A ⌘K navigation entry found by one of its search aliases (objectstack#39055).
 *
 * A navigation entry declares `keywords`: other words a person types to find
 * it, such as its old name after a rename. The server serves them already
 * merged for the viewer's locale (the entry's source words plus that locale's
 * bundle words, `translateApp` in `@objectstack/spec`), so the palette reads
 * the one list on the entry and resolves no bundle itself.
 *
 * An entry is found by its own terms (label, machine name) first; only when
 * none of them answers is a keyword tried, and then the hit names that
 * keyword, which the palette shows beside the entry. A keyword hit is a found
 * entry like any other.
 */

import { matchesPaletteQuery } from './paletteMatch.js';

/** What matching a navigation entry answered. */
export interface PaletteNavHit {
  /** Whether the entry answers the query. */
  found: boolean;
  /** The keyword that found it, when none of its own terms did. */
  keyword?: string;
}

/** The entry's served `keywords`: its string members, in order. */
export function navEntryKeywords(item: { keywords?: unknown }): string[] {
  const { keywords } = item;
  return Array.isArray(keywords) ? keywords.filter((word): word is string => typeof word === 'string') : [];
}

/**
 * Whether `query` finds an entry with these `terms` and `keywords`
 * ({@link matchesPaletteQuery}'s rule for each): by a term, with no keyword
 * named; else by the first keyword that matches, named.
 */
export function paletteKeywordHit(
  query: string,
  terms: ReadonlyArray<string | null | undefined>,
  keywords: readonly string[],
): PaletteNavHit {
  if (matchesPaletteQuery(query, terms)) return { found: true };
  const keyword = keywords.find((word) => matchesPaletteQuery(query, [word]));
  return keyword === undefined ? { found: false } : { found: true, keyword };
}
