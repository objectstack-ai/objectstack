/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** The most columns the list opens with, as a related list on a record page. */
export const DRILL_LIST_MAX_COLUMNS = 6;

/**
 * The fields the list behind a number shows when nobody names any
 * (objectstack-ai/objectstack#44995): the record's name, then the object's own
 * `highlightFields` (ADR-0085, "how to list this object"), as a related list
 * and a lookup picker do. The fields the number stands for are always among
 * them: one that is no highlight comes right after the name, and the last
 * highlights make room. An object that declares none shows the name and the
 * drilled fields.
 */
export function drillListFields(
  nameField: string | null | undefined,
  highlights: readonly string[],
  drilled: readonly string[],
): string[] {
  const name = nameField ? [nameField] : [];
  const own = Array.from(new Set([...name, ...highlights]));
  const shown = new Set([...name, ...drilled]);
  for (const field of own) {
    if (shown.size >= DRILL_LIST_MAX_COLUMNS) break;
    shown.add(field);
  }
  return Array.from(new Set([
    ...name,
    ...drilled.filter((field) => !own.includes(field)),
    ...own.filter((field) => shown.has(field)),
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
