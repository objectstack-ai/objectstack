// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45158] The objects only the TOP LEVEL of a multi-package stack declares, as
 * a run over ONE of its packages reads them; and [#45531] the fields extensions
 * add to any object of such a stack ({@link withFieldsExtensionsAdd}).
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

import { deepEqualAuthored } from '@objectstack/spec/shared';
import { objectsAsServed, packagesOf, recordsOf } from './object-graph.js';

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

/**
 * The `objectExtensions` the top level of a stack with `packages[]` declares
 * itself. The run over the whole stack holds them at its top level, where a
 * composed stack also repeats every package's entries; a repeat is told by its
 * value, as the boot tells it (`unclaimedTopLevel`, `@objectstack/metadata`).
 * A run over one package holds them in the context entry.
 *
 * An entry with a field that names a picklist no package declares is left out:
 * the boot does not register it (`registerUnclaimedTopLevelExtensions`,
 * `@objectstack/objectql`), so the object is served without its fields.
 */
export function topLevelExtensionsOf(stack: AnyRec): unknown[] {
  const entries = packagesOf(stack);
  const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const inPackages = (key: string): unknown[] => entries.flatMap(({ manifest }) => (isRec(manifest) ? listOf(manifest[key]) : []));
  const carried = inPackages('objectExtensions');
  const picklists = new Set(inPackages('picklists').map((list) => (isRec(list) ? list.name : undefined)));
  return [
    ...listOf(stack.objectExtensions).filter((ext) => !carried.some((other) => deepEqualAuthored(other, ext))),
    ...entries.flatMap((entry) => listOf(entry.objectExtensions)),
  ].filter((ext) => isRec(ext) && recordsOf(ext.fields).every((f) => typeof f.picklist !== 'string' || picklists.has(f.picklist)));
}

/**
 * [#45531] `objects`, as a rule reads them out of a stack with `packages[]`,
 * each with the fields it lacks that an `objectExtensions` entry of any
 * package or of the top level adds to it. One to one and in order; an object
 * nothing adds to is returned as it is, and so is every object of a stack
 * without `packages[]`, where {@link objectsAsServed} reads every extension.
 *
 * ⛔ Only adds. A field the object already carries keeps its definition, though
 * the app may serve the extension's: judging it by the second declaration
 * would refuse stacks that pass, and no ruling covers that refusal. For the
 * same reason `id` is never added, nor a name `answered` gives (a column the
 * rule already takes without a definition), and an object with no readable
 * field map gets none.
 */
export function withFieldsExtensionsAdd(
  stack: unknown,
  objects: readonly AnyRec[],
  answered: (object: AnyRec) => Iterable<string> = () => [],
): AnyRec[] {
  if (!isRec(stack) || stack.packages === undefined) return [...objects];
  const packages = [...packagesOf(stack), { manifest: { objectExtensions: topLevelExtensionsOf(stack) } }];
  const served = objectsAsServed({ objects: [...objects], packages }).objects;
  return objects.map((object, i) => {
    const { fields } = object;
    if (served[i] === object || !fields || typeof fields !== 'object') return object;
    const known = new Set(['id', ...recordsOf(fields).map((f) => String(f.name)), ...answered(object)]);
    const added = recordsOf(served[i]!.fields).filter((f) => !known.has(String(f.name)));
    if (added.length === 0) return object;
    return {
      ...object,
      fields: Array.isArray(fields)
        ? [...fields, ...added]
        : { ...fields, ...Object.fromEntries(added.map((f) => [String(f.name), f])) },
    };
  });
}
