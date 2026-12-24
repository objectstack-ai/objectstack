/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** One column of the drill list: a field name, or a list view's own column entry. */
export type DrillColumn = string | Record<string, unknown>;

/**
 * `columns` in one form. The grid reads a list of bare field names only when
 * every entry is one, and drops a name standing among column entries.
 */
export function uniformColumns(columns: readonly DrillColumn[]): DrillColumn[] {
  if (columns.every((column) => typeof column === 'string')) return [...columns];
  return columns.map((column) => (typeof column === 'string' ? { field: column } : column));
}
