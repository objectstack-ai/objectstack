// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --write` — the seed helper, `defineSeed(object, …)` of
 * `@objectstack/spec`, as the source walk of `authored-source-codemod.ts`
 * reads it.
 *
 * A literal something else also references is refused `shared`, because an
 * edit would change that use too. Every scaffolded app hands each of its
 * objects to `defineSeed`, which reads a known few keys and keeps none of the
 * object. So that one reference counts as a second use only of an edit at a key
 * it reads. The walk decides WHETHER a reference is such a call (through its
 * import, never by its name); this module holds what the helper reads.
 */

import type { Segment } from './authored-source-codemod.js';

/** The seed helper: it reads the object it is handed and keeps none of it ({@link SEED_HELPER_READS}). */
export const SEED_HELPER = 'defineSeed';

/**
 * Everything `defineSeed(object, …)` reads off the object, at run time and in
 * its parameter type (`*` is any key). Its result carries the object's name and
 * nothing else of it, so an edit at any other path changes nothing there: an
 * object handed to it is not a second use of such an edit. An edit AT one of
 * these is, and stays refused. `authored-source-codemod-42736.test.ts` records
 * the reads of the installed `defineSeed` and holds them to this list.
 */
export const SEED_HELPER_READS: readonly (readonly string[])[] = [
  ['name'],
  ['fields', '*', 'type'],
  ['fields', '*', 'multiple'],
  ['systemFields', '*'],
  ['managedBy'],
  ['ownership'],
  ['tenancy', 'enabled'],
];

/** Whether `defineSeed` reads what an edit at `path` (relative to the object) changes. */
export function seedHelperReads(path: readonly Segment[]): boolean {
  return SEED_HELPER_READS.some((read) =>
    path.every((seg, i) => i >= read.length || read[i] === '*' || read[i] === seg));
}
