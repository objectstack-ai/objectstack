// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `multi: true` write whose condition is PRESENT but `undefined` or `null` is
 * refused, before any hook or driver runs.
 *
 * A driver reads an `undefined` or `null` `where` as "no filter", so a script
 * that builds its condition into a variable and finds it empty updated or
 * deleted every row and was told it succeeded. One level down the same mistake
 * is already refused: `{ field: undefined }` (`judgeLiteralComparand`,
 * `@objectstack/spec/data`).
 *
 * What stays accepted, because each one SAYS every row: no condition key at
 * all, and `where: {}`. `where: []` is not judged here either: the engine
 * documents it as "no filter" (`lowerWhereFilterArray`).
 *
 * Reads are not judged: there `null` keeps meaning "no filter".
 */

import { invalidFilterError } from './filter-comparand-shape.js';
import { ENGINE_WHERE_SLOTS } from './engine-top-level.js';

/** What the write would have done to every row, per verb. */
const CONSEQUENCE = {
  update: 'updated every row in scope',
  delete: 'deleted every row in scope',
} as const;

/**
 * Throw `INVALID_FILTER` / 400 when `options` carries a condition key and none
 * of the ones it carries has a value.
 *
 * Call it BEFORE `foldEngineOptionAliases`: the fold deletes a null `filter`
 * key, and after it `{ filter: undefined }` reads as no condition at all.
 *
 * `dispatch` is the engine's own dispatch verdict for the call. Only `multi`
 * reaches more than one row: an update addressed by its payload `id` writes
 * that one row whatever its empty `where` says.
 */
export function refuseNullWhereMultiWrite(
  object: string,
  operation: keyof typeof CONSEQUENCE,
  options: object | undefined,
  dispatch: 'by-id' | 'multi' | 'reject',
): void {
  if (!options || dispatch !== 'multi') return;
  const bag = options as Record<string, unknown>;
  const present = ENGINE_WHERE_SLOTS
    .flatMap((slot) => [slot.canonical, ...slot.aliases])
    .filter((key) => key in bag);
  if (present.length === 0 || present.some((key) => bag[key] != null)) return;
  const key = present[0];
  throw invalidFilterError(
    `${operation}('${object}'): '${key}' is ${String(bag[key])} on a multi: true ${operation}. ` +
    `An empty condition cannot be told apart from a condition that was meant to be there, and ` +
    `running it would have ${CONSEQUENCE[operation]}, so nothing was written. Give a condition: ` +
    `check the variable it is read from. To ${operation} every row on purpose, write where: {}.`,
  );
}
