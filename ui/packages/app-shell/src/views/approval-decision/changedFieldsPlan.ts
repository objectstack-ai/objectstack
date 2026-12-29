/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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
  /** The value before the save that started the approval ({@link valuesBeforeSave}). */
  prior: unknown;
  /** The value this request asks for: the record as this request opened. */
  requested: unknown;
}

/** The members of a served request row this plan reads. */
export interface ChangedFieldsSource {
  prior_values?: unknown;
  prior_values_from_send_back?: unknown;
  opening_reading?: unknown;
  payload?: unknown;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** The names `row` gives of the prior values first read at a send-back; `undefined` when it does not record them. */
export function readAtSendBack(row: ChangedFieldsSource | null | undefined): ReadonlySet<unknown> | undefined {
  const names = row?.prior_values_from_send_back;
  return Array.isArray(names) ? new Set<unknown>(names) : undefined;
}

/**
 * The value each field of the set held before the save that started the
 * approval; `undefined` where no set is served as an object.
 *
 * A prior value is that value, except one the row names as first read at a
 * send-back (objectstack#45266): the save left that field alone, a step of the
 * flow may have written it before the send-back, and the submitted record
 * (`payload`) is what holds its value before the save.
 */
export function valuesBeforeSave(row: ChangedFieldsSource | null | undefined): Record<string, unknown> | undefined {
  const prior = row?.prior_values;
  if (!isPlainObject(prior)) return undefined;
  const payload = isPlainObject(row?.payload) ? row.payload : {};
  const named = readAtSendBack(row);
  return Object.fromEntries(
    Object.entries(prior).map(([key, value]) => [key, named?.has(key) && key in payload ? payload[key] : value]),
  );
}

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
 *   requested value no longer differs from the one before the save (a revision
 *   that put it back), nor framework bookkeeping.
 * - `drawable`, when given, is the only fields listed: the ones the page
 *   draws for this reader.
 */
export function changedFieldsOf(
  row: ChangedFieldsSource | null | undefined,
  options: { order?: readonly string[]; fields?: FieldDefs; drawable?: (key: string) => boolean } = {},
): ChangedField[] {
  const prior = valuesBeforeSave(row);
  if (!prior) return [];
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
