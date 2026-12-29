/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What a master-detail EDIT save writes to the header record
 * (objectstack#43205).
 *
 * A form with child rows holds the header as it read it, for as long as it
 * stays open. A save that touches only the lines must not write that copy
 * back: another session may have changed the header in the meantime.
 */

import { isSameStoredValue, isUnchangedEditPayload } from './sanitize';

/**
 * The header fields an edit save writes, or `null` when the save writes none
 * and the batch carries no header operation.
 *
 * - `values` is what the header form handed its `submitHandler`: the fields the
 *   user changed. A header with nothing changed hands over every field it
 *   holds (`dirtyEditPayload`'s empty-diff rule, which a single-record save
 *   needs); that payload is known by {@link isUnchangedEditPayload} and writes
 *   nothing here. A payload no read was diffed against is written in full.
 * - `totals` are the roll-ups the form sums from its lines. Each is written
 *   only when it differs from the total as stored, and always wins over a
 *   header control holding the same field: the lines own that number.
 * - `storedTotals` is the header record the form read, with the totals its own
 *   saves have written since. A total it does not carry is written.
 *
 * Pure: it reads only what it is handed.
 */
export function editHeaderWrite(
  values: Record<string, unknown>,
  totals: Record<string, unknown>,
  storedTotals: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  const write: Record<string, unknown> = isUnchangedEditPayload(values) ? {} : { ...values };
  for (const [field, sum] of Object.entries(totals)) {
    if (storedTotals && field in storedTotals && isSameStoredValue(sum, storedTotals[field])) delete write[field];
    else write[field] = sum;
  }
  return Object.keys(write).length > 0 ? write : null;
}

/** The roll-up totals the header holds since a form's own last save. */
export interface WrittenTotals {
  /** The header read that save was made over. A newer read supersedes them. */
  read: unknown;
  totals: Record<string, unknown>;
}

/** The header read with the totals this form wrote over it since. */
export function storedHeaderTotals(
  read: Record<string, unknown> | undefined,
  written: WrittenTotals | null,
): Record<string, unknown> | undefined {
  return written && written.read === read ? { ...read, ...written.totals } : read;
}
