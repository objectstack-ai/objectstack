/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The sentence an action's answer carries at `path` (objectstack#41478), or
 * `undefined` when there is none: a missing path, a value that is not a
 * string, and a blank string all leave the success toast its other copy.
 *
 * `payload` is what a `{{ result.… }}` hole of `successMessage` reads, so the
 * two spell one value the same way. `path` is dotted; a numeric segment
 * indexes a list, and only an own key is read.
 *
 * The answer is DATA. It is returned as it came and is never filled as a
 * template, so a `{{ }}` or `${…}` in a server's sentence stays text.
 */
export function answerMessage(payload: unknown, path: unknown): string | undefined {
  if (typeof path !== 'string' || path === '') return undefined;
  let current: unknown = payload;
  for (const segment of path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(current, segment)) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return typeof current === 'string' && current.trim() !== '' ? current : undefined;
}
