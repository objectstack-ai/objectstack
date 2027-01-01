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
 *
 * It also holds which argument of a `define*` helper is the author's document:
 * the first, except for `defineSeed(object, dataset)`. The authored-source load
 * (`config.ts`), the source walk and the site finder all ask
 * {@link documentArgument}, so a refused dataset is what the migration chain
 * reads and what `--write` edits.
 */

import type { Segment } from './authored-source-codemod.js';

/** The seed helper: it reads the object it is handed and keeps none of it ({@link SEED_HELPER_READS}). */
export const SEED_HELPER = 'defineSeed';

/**
 * The index of the document among the arguments of every `define*` helper of
 * `@objectstack/spec` that takes more than one. A helper with one parameter
 * takes its document there and is not listed.
 * `test/migrate-meta-define-seed-45582.test.ts` counts the parameters of every
 * exported helper and fails, by name, on one that takes more and is not here.
 */
export const DOCUMENT_ARGUMENT: ReadonlyMap<string, number> = new Map([
  // `defineStack(stack, options)`
  ['defineStack', 0],
  [SEED_HELPER, 1],
]);

/** The index of the argument of `helper` that is the author's document. */
export function documentArgument(helper: string): number {
  return DOCUMENT_ARGUMENT.get(helper) ?? 0;
}

/**
 * The dataset of a refused `defineSeed(object, dataset)` call, as the helper
 * would have built it: `__refusedSeed(realDefineSeed)` for the shim module
 * `config.ts` generates.
 *
 * The object's name and the defaults of the top-level keys the author left out
 * are read from the helper itself, called with an empty dataset, so nothing of
 * the seed schema is repeated here. What the author wrote is handed on as
 * written. The probe's own object name is never handed on: a dataset whose
 * object has no name stays without one, and the stack schema refuses it.
 * None of the added keys is in the source literal, so `--write` never
 * edits one there: the writer refuses such a key as `injected`.
 */
export const REFUSED_SEED_PRELUDE: readonly string[] = [
  `const __refusedSeed = (defineSeed) => ([object, dataset], calledFrom) => {`,
  `  if (dataset === null || typeof dataset !== 'object') return dataset;`,
  `  const seed = { ...dataset, object: object?.name };`,
  `  let empty = {};`,
  `  try { empty = defineSeed({ name: 'empty', fields: {} }, { records: [] }); } catch { /* no defaults to add */ }`,
  `  for (const [key, value] of Object.entries(empty)) {`,
  `    if (key !== 'records' && key !== 'object' && seed[key] === undefined) seed[key] = value;`,
  `  }`,
  `  __recordRefused({ helper: ${JSON.stringify(SEED_HELPER)}, calledFrom, stack: { data: [seed] }, again: ({ data }) => defineSeed(object, data[0]) });`,
  `  return seed;`,
  `};`,
];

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
