// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A navigation entry's search aliases for the reader's locale — the add rule
 * (#39055, seat ruling 7347779833 (a), following ADR-0149 D1).
 *
 * An entry's `keywords` (`ui/app.zod.ts`) are source-language words, as
 * authored. A translation bundle node `apps.<app>.navigation.<id>.keywords`
 * gives one locale's own. The match set for the entry is the source list PLUS
 * the current locale's list: a locale's words never replace the source words,
 * so an English source alias still finds the entry in a zh session, and a
 * zh-only alias joins it there and nowhere else.
 *
 * "The current locale's list" is the first list found along the locale chain,
 * the same rung order a translated label takes ({@link translateApp} walks
 * the chain and stops at the first locale that answers).
 *
 * Bundle keywords are not translations of the source list — they are further
 * words for the same entry — so ADR-0146 D2's changed/unchanged question,
 * which picks the catalog a TRANSLATED string is read from, does not drop
 * them when an override changes the source list: they are read from the
 * unchanged catalog (the override pair's, then the deployment's, locale by
 * locale), and the override's own list is always the source half.
 *
 * Internal to `@objectstack/spec`: {@link translateApp} is the one caller.
 */

/** The non-empty strings of an authored or bundled `keywords` value, or `undefined` when it holds none. */
function keywordList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const words = value.filter((word): word is string => typeof word === 'string' && word.length > 0);
  return words.length > 0 ? words : undefined;
}

/**
 * The entry's merged `keywords`: `source` first, then the first non-empty
 * list among `localeNodes` (the bundle's nav nodes for this entry, one per
 * locale of the chain, in chain order), each word once. `undefined` when the
 * bundle adds nothing, so the caller leaves the node's own key as it is.
 */
export function mergeNavKeywords(source: unknown, localeNodes: Iterable<unknown>): string[] | undefined {
  let added: string[] | undefined;
  for (const node of localeNodes) {
    added = node !== null && typeof node === 'object' ? keywordList((node as { keywords?: unknown }).keywords) : undefined;
    if (added) break;
  }
  if (!added) return undefined;
  return [...new Set([...(keywordList(source) ?? []), ...added])];
}
