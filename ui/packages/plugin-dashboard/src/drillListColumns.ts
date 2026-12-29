/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** The most columns the list opens with, as a related list on a record page. */
export const DRILL_LIST_MAX_COLUMNS = 6;

/**
 * The fields the list behind a number shows when nobody names any
 * (objectstack-ai/objectstack#44995): the record's name, then `own`, the fields
 * the object is listed with elsewhere (its `highlightFields`, ADR-0085, else
 * its first business fields). The fields the number stands for are always
 * among them: one that is not in `own` comes right after the name, and the
 * last ones of `own` make room.
 */
export function drillListFields(
  nameField: string | null | undefined,
  own: readonly string[],
  drilled: readonly string[],
): string[] {
  const name = nameField ? [nameField] : [];
  const listed = Array.from(new Set([...name, ...own]));
  const shown = new Set([...name, ...drilled]);
  for (const field of listed) {
    if (shown.size >= DRILL_LIST_MAX_COLUMNS) break;
    shown.add(field);
  }
  return Array.from(new Set([
    ...name,
    ...drilled.filter((field) => !listed.includes(field)),
    ...listed.filter((field) => shown.has(field)),
  ]));
}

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
