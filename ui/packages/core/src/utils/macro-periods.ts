/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { DATE_MACRO_WRAPPED_RE, isDateMacroToken } from '@objectstack/spec/browser-safe';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:T.*)?$/;

/** The two bounds of one condition, `{ $gte, $lte }` and its exclusive forms. */
const LOWER = ['$gte', '$gt'];
const UPPER = ['$lte', '$lt'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);

const isMacro = (value: unknown): boolean => {
  const name = typeof value === 'string' ? DATE_MACRO_WRAPPED_RE.exec(value)?.[1] : undefined;
  return name !== undefined && isDateMacroToken(name);
};

/** Whether `from` is after `to`, as times where both name one and as days otherwise. */
function isReversed(from: unknown, to: unknown): boolean {
  if (typeof from !== 'string' || typeof to !== 'string' || !ISO_DATE_RE.test(from) || !ISO_DATE_RE.test(to)) return false;
  if (from.length === 10 || to.length === 10) return from.slice(0, 10) > to.slice(0, 10);
  return Date.parse(from) > Date.parse(to);
}

/**
 * `resolved`, with each period that ends before it starts put back as it was
 * written, if a date macro wrote it (objectstack#47078).
 *
 * "The start of this month to yesterday" is empty on the 1st. Read in the
 * browser it reaches the dataset query as two plain days, which the server
 * refuses for an opening or a closing balance: it cannot tell them from two days
 * a person typed the wrong way round. The server reads the same macros in the
 * same time zone, so it is given them, and it answers the empty period.
 *
 * Everything else stays as resolved, and a filter without such a period is
 * returned as the same object.
 *
 * @param resolved - The filter after `resolveFilterPlaceholders`, which replaces
 *   values in place, so both trees have one shape.
 * @param written - The filter before it.
 */
export function withEmptyMacroPeriodsAsWritten<T>(resolved: T, written: unknown): T {
  return walk(resolved, written) as T;
}

function walk(resolved: unknown, written: unknown): unknown {
  if (resolved === written) return resolved;
  if (Array.isArray(resolved) && Array.isArray(written)) {
    // `$between`, in the object form and in the rule-array one.
    if (resolved.length === 2 && written.some(isMacro) && isReversed(resolved[0], resolved[1])) return written;
    const out = resolved.map((member, i) => walk(member, written[i]));
    return out.some((member, i) => member !== resolved[i]) ? out : resolved;
  }
  if (!isRecord(resolved) || !isRecord(written)) return resolved;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(resolved)) out[key] = walk(value, written[key]);
  for (const lower of LOWER) {
    for (const upper of UPPER) {
      if (!isReversed(resolved[lower], resolved[upper]) || ![written[lower], written[upper]].some(isMacro)) continue;
      out[lower] = written[lower];
      out[upper] = written[upper];
    }
  }
  return Object.keys(out).some((key) => out[key] !== resolved[key]) ? out : resolved;
}
