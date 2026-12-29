/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The display zone as an input of an evaluated expression (objectstack#42609).
 *
 * `DATEFORMAT` prints an instant in the display zone, and a console learns that
 * zone after it has started to draw, so a memoised evaluation that names the
 * function must key on the zone. It is the only formula function that reads it.
 *
 * Every schema node asks this question, and nearly none names the function. A
 * node that does not is never subscribed, so the zone's arrival neither
 * re-renders it nor gives its evaluated schema a new identity, which the blocks
 * that load on that identity would answer with a second request.
 */

import { useSyncExternalStore } from 'react';
import { getDisplayTimeZone, subscribeDisplayTimeZone } from '@object-ui/core';

/** Answers per authored object; an object still being walked answers `false`, which ends a cycle. */
const answers = new WeakMap<object, boolean>();

/**
 * Whether any text in `value`, at any depth of its arrays and plain objects, names `DATEFORMAT`.
 * A React element is not walked. `in` tells one without reading a member off an authored entry.
 */
function namesDateFormat(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('DATEFORMAT');
  if (!value || typeof value !== 'object') return false;
  const known = answers.get(value);
  if (known !== undefined) return known;
  answers.set(value, false);
  const proto = Object.getPrototypeOf(value);
  const authored = Array.isArray(value) || ((proto === Object.prototype || proto === null) && !('$$typeof' in value));
  const named = authored && Object.values(value).some(namesDateFormat);
  if (named) answers.set(value, true);
  return named;
}

const never = () => () => {};
const noZone = () => undefined;

/** The display zone when `source` prints in it, else `undefined` and no subscription. */
export function useExpressionDisplayZone(source: unknown): string | undefined {
  const reads = namesDateFormat(source);
  const read = reads ? getDisplayTimeZone : noZone;
  return useSyncExternalStore(reads ? subscribeDisplayTimeZone : never, read, read);
}
