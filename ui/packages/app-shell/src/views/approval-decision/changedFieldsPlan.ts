/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Which fields an approval request changed, each with its prior value and
 * its requested value (objectstack#40400). Pure. The rules are in
 * `ChangedFields.tsx`'s header.
 */

import { isSystemManagedField } from '@object-ui/types';
import { valuesDiffer, type FieldDefs } from './submittedRecordPlan.js';

/** One field the request changed: what it held before, and what the request asks for. */
export interface ChangedField {
  key: string;
  /** The value before the save that started the approval (`prior_values`). */
  prior: unknown;
  /** The value this request asks for: the record as this request opened. */
  requested: unknown;
}

/** The members of a served request row this plan reads. */
export interface ChangedFieldsSource {
  prior_values?: unknown;
  opening_reading?: unknown;
  payload?: unknown;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The fields `row` changed, in `order` (the record page's field order), the
 * fields `order` does not name after them in the set's own order.
 *
 * - Nothing unless `prior_values` is served as an object: `null` (no update
 *   started the run), absent (not recorded, or withheld from this reader) and
 *   `{}` all list nothing.
 * - The requested value is the request's `opening_reading` (the record as
 *   this request opened), else its `payload` (the record as submitted). The
 *   record's current value is never read.
 * - A field neither row serves to this reader is not listed, nor is one whose
 *   requested value no longer differs from its prior value (a revision that
 *   put it back), nor framework bookkeeping.
 * - `drawable`, when given, is the only fields listed: the ones the page
 *   draws for this reader.
 */
export function changedFieldsOf(
  row: ChangedFieldsSource | null | undefined,
  options: { order?: readonly string[]; fields?: FieldDefs; drawable?: (key: string) => boolean } = {},
): ChangedField[] {
  const prior = row?.prior_values;
  if (!isPlainObject(prior)) return [];
  const opening = isPlainObject(row?.opening_reading) ? row.opening_reading : undefined;
  const payload = isPlainObject(row?.payload) ? row.payload : undefined;
  const keys = Object.keys(prior).filter(
    (key) => key !== 'id' && key !== '_id' && !isSystemManagedField(key) && (options.drawable?.(key) ?? true),
  );
  const rank = new Map((options.order ?? []).map((key, i) => [key, i]));
  const ordered = keys
    .map((key, i) => ({ key, i, r: rank.get(key) ?? Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((entry) => entry.key);
  const out: ChangedField[] = [];
  for (const key of ordered) {
    const source = opening && key in opening ? opening : payload && key in payload ? payload : undefined;
    if (!source) continue;
    const requested = source[key];
    if (!valuesDiffer(options.fields?.[key], prior[key], requested)) continue;
    out.push({ key, prior: prior[key], requested });
  }
  return out;
}
