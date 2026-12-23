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
 * The same empty variable under a key the engine does not know, such as
 * `{ id: undefined, multi: true }`, is refused too when the call carries no
 * condition. `rejectUnknownEngineOptions` refuses that key when it holds a value
 * and steps over it when it does not, so the call ran as `{ multi: true }`.
 *
 * What stays accepted, because each one SAYS every row: no condition key at
 * all, and `where: {}`. `where: []` is not judged here either: the engine
 * documents it as "no filter" (`lowerWhereFilterArray`).
 *
 * Reads are not judged: there `null` keeps meaning "no filter".
 */

import { invalidFilterError } from './filter-comparand-shape.js';
import { ENGINE_OPTION_KEY_SETS, ENGINE_WHERE_SLOTS } from './engine-top-level.js';

/** What the write would have done to every row, per verb. */
const CONSEQUENCE = {
  update: 'updated every row in scope',
  delete: 'deleted every row in scope',
} as const;

/** Every spelling of the condition: `where` and its alias `filter`. */
const CONDITION_KEYS: ReadonlySet<string> = new Set(
  ENGINE_WHERE_SLOTS.flatMap((slot) => [slot.canonical, ...slot.aliases]),
);

/**
 * Throw `INVALID_FILTER` / 400 when `options` gives no condition a value and
 * carries a key that is present but empty: a condition key, or a key that is no
 * option of the verb. A known option left empty (`context: undefined`) is not
 * judged, and neither is any key beside a condition that has a value, `{}`
 * included.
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
  const keys = Object.keys(bag);
  if (keys.some((key) => CONDITION_KEYS.has(key) && bag[key] != null)) return;
  const condition = keys.find((key) => CONDITION_KEYS.has(key));
  const key = condition
    ?? keys.find((k) => bag[k] == null && !ENGINE_OPTION_KEY_SETS[operation].has(k));
  if (key === undefined) return;
  const everyRow = `running it would have ${CONSEQUENCE[operation]}, so nothing was written.`;
  throw invalidFilterError(
    `${operation}('${object}'): '${key}' is ${String(bag[key])} on a multi: true ${operation}. ` +
    (condition !== undefined
      ? `An empty condition cannot be told apart from a condition that was meant to be there, and ${everyRow} ` +
        `Give a condition: check the variable it is read from. `
      : `'${key}' is not an option of ${operation} and the call has no condition, and ${everyRow} ` +
        `Give a condition in where, for example where: { id }, and check the variable it is read from. `) +
    `To ${operation} every row on purpose, write where: {}.`,
  );
}
