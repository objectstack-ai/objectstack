/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The list of field names a settings control writes back, `next`, with the
 * names of `stored` it was never handed (`isWithheld`: fields the reader may
 * not read) put back where they stood. The reader cannot arrange what is not
 * on their list, so each keeps its place among its neighbours, by the rule a
 * saved column order follows (`inReaderOrder` in app-shell's
 * `personalViews.ts`):
 *
 * - the longest run of `stored` names still in their old order in `next` are
 *   the ones that stayed; of several, the one that keeps the earlier names;
 * - a withheld name stands directly behind the last name that stayed and
 *   stood before it, and at the front when there is none;
 * - one that no name of `next` stood behind is still last;
 * - several withheld names keep their order among themselves.
 */
export function keepWithheldEntries(
  stored: readonly string[],
  next: readonly string[],
  isWithheld: (name: string) => boolean,
): string[] {
  const withheld = stored.filter(isWithheld);
  if (withheld.length === 0) return [...next];
  const place = new Map(next.map((name, i) => [name, i]));
  const kept = stored.filter((name) => place.has(name) && !withheld.includes(name));
  // The length of the longest run in order that starts with each kept name.
  const runs: number[] = [];
  for (let i = kept.length - 1; i >= 0; i -= 1) {
    runs[i] = 1 + Math.max(0, ...kept.slice(i + 1).map((name, j) =>
      (place.get(name)! > place.get(kept[i])! ? runs[i + 1 + j] : 0)));
  }
  const stayed = new Set<string>();
  let left = Math.max(0, ...runs);
  let from = -1;
  kept.forEach((name, i) => {
    if (runs[i] !== left || place.get(name)! < from) return;
    stayed.add(name);
    from = place.get(name)!;
    left -= 1;
  });
  // `behind[n]`: the withheld names that stand behind the first `n` of `next`.
  const behind: string[][] = Array.from({ length: next.length + 1 }, () => []);
  const lastKept = kept.length > 0 ? stored.lastIndexOf(kept[kept.length - 1]) : -1;
  let at = 0;
  stored.forEach((name, i) => {
    if (stayed.has(name)) at = place.get(name)! + 1;
    else if (withheld.includes(name)) behind[i > lastKept ? next.length : at].push(name);
  });
  return behind.flatMap((names, n) => (n === 0 ? names : [next[n - 1], ...names]));
}
