// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45158] The objects only the TOP LEVEL of a multi-package stack declares, as
 * a run over ONE of its packages reads them.
 *
 * That run is handed the artifact's `packages[]` and, where the top level holds
 * items no package holds, one more entry (`artifactResolutionContext`,
 * `@objectstack/cli`): the items under `manifest`, and beside `manifest`, under
 * `objectExtensions`, the top-level extensions no package carries. The key marks
 * the entry: a package states its extensions inside its `manifest`.
 *
 * ⛔ Beside `manifest` on purpose. A rule that judges every package's extension
 * reads `manifest.objectExtensions`, so it does not judge a top-level one in
 * each package's run; here it is only folded into the object it extends.
 */

import { objectsAsServed, packagesOf } from './object-graph.js';

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * `stack` as the run would read it with no top-level entry: what a rule asks
 * when the entry may resolve a name and must not turn one it could not judge
 * into a refusal. The stack itself when it carries none.
 */
export function withoutTopLevelContext(stack: AnyRec): AnyRec {
  const entries = packagesOf(stack);
  const packages = entries.filter((entry) => !Array.isArray(entry.objectExtensions));
  return packages.length === entries.length ? stack : { ...stack, packages };
}

/**
 * The top-level objects of the run's context with the fields the running app
 * serves on them: what a package's `objectExtensions` adds, and what a
 * top-level entry adds. One fold, {@link objectsAsServed}; the top level is its
 * last carrier, as the engine registers it after the packages. Empty for every
 * stack without that entry.
 */
export function topLevelObjectsAsServed(stack: unknown): AnyRec[] {
  const entries = packagesOf(stack);
  return entries.flatMap((entry) => {
    if (!Array.isArray(entry.objectExtensions) || !isRec(entry.manifest)) return [];
    const packages = [...entries, { manifest: { objectExtensions: entry.objectExtensions } }];
    return objectsAsServed({ objects: entry.manifest.objects, packages }).objects;
  });
}
