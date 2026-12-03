// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An action's `notices` (`ui/action-notices.ts`) for the reader's locale.
 *
 * Each notice's `title` and `body` live at the notice's one translation
 * address, keyed by the snake_case notice NAME the action declares:
 * `objects.<object>._actions.<action>.notices.<notice>.title` / `.body` for a
 * bound action, `globalActions.<action>.notices.<notice>.*` for an object-less
 * one — the action's one address, as every other action copy key.
 *
 * Overlaid NOTICE BY NOTICE and leaf by leaf, only where the action itself
 * authors the text: a bundle cannot add a notice (a translated entry under a
 * name the action does not declare is never drawn and is not copied in), nor
 * a leaf the notice does not author (a translated `title` on a notice that
 * writes only `body` would give it a heading in one locale and none in the
 * source; `os validate` reports both). A leaf the bundle does not carry keeps
 * the authored text — a string or an inline locale map, left as written for
 * the renderer to resolve. Nothing else on a notice is touched: `severity`
 * and the `visible` condition are not copy.
 *
 * Internal to `@objectstack/spec`: {@link translateAction} is the one caller,
 * and hands in the lookup that walks the locale chain at the action's
 * address, so this module never learns the bundle's shape.
 */

/** One declared notice as the resolver sees it — the copy leaves only. */
export interface ActionNoticeLike {
  title?: unknown;
  body?: unknown;
  [key: string]: unknown;
}

/**
 * The bundle's sentence for one leaf of one declared notice, across the
 * locale chain, or `undefined` when no locale carries it.
 */
export type ActionNoticeLookup = (notice: string, leaf: 'title' | 'body') => string | undefined;

/**
 * The translated `notices` map, or the declared map itself (same reference)
 * when the bundle overlays nothing — {@link translateAction} decides from the
 * reference whether to write the key at all.
 */
export function overlayActionNotices<N extends Record<string, ActionNoticeLike>>(
  declared: N | undefined,
  lookup: ActionNoticeLookup,
): N | undefined {
  if (!declared || typeof declared !== 'object') return declared;
  let out: Record<string, ActionNoticeLike> | undefined;
  for (const name of Object.keys(declared)) {
    const notice = declared[name];
    if (!notice || typeof notice !== 'object') continue;
    let translated: ActionNoticeLike | undefined;
    for (const leaf of ['title', 'body'] as const) {
      if (notice[leaf] === undefined) continue;
      const sentence = lookup(name, leaf);
      if (sentence === undefined) continue;
      translated ??= { ...notice };
      translated[leaf] = sentence;
    }
    if (translated) {
      out ??= { ...declared };
      out[name] = translated;
    }
  }
  return (out as N | undefined) ?? declared;
}
