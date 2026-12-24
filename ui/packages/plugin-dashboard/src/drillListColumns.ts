/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The columns the list behind a dashboard number opens with when nobody names
 * any (objectstack-ai/objectstack#44995): those of the object's default list
 * view, in its order, so whoever clicks reads the records the way the object's
 * own list shows them. The view gives its columns and nothing else: its filter
 * and its sort would list other records than the number counted, or in another
 * order than the drill's.
 */

import { columnIdentity } from '@object-ui/core';

/** One column of the drill list: a field name, or a list view's own column entry. */
export type DrillColumn = string | Record<string, unknown>;

/** What the drill reads of a served view row (`dataSource.listViews`). */
interface ViewRow {
  isDefault?: unknown;
  columns?: unknown;
  hiddenFields?: unknown;
  fieldOrder?: unknown;
}

const names = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

/** A view column without its button and its footer total: the drill list only shows. */
function shownColumn(column: DrillColumn): DrillColumn {
  if (typeof column === 'string') return column;
  const { action: _action, summary: _summary, ...shown } = column;
  return shown;
}

/**
 * The columns the default view among `views` shows, or `[]` when there is
 * none or it names none. The view's own `hiddenFields` and `fieldOrder` apply,
 * as on the object's page. Of two rows marked default the last one counts,
 * which is the one the object's page opens (`MetadataProvider`).
 */
export function defaultListColumns(views: unknown): DrillColumn[] {
  const view = (Array.isArray(views) ? (views as (ViewRow | null)[]) : []).filter((row) => row?.isDefault === true).pop();
  if (!view || !Array.isArray(view.columns)) return [];
  const hidden = new Set(names(view.hiddenFields));
  const order = new Map(names(view.fieldOrder).map((field, i) => [field, i]));
  const place = (column: DrillColumn) => order.get(columnIdentity(column) ?? '') ?? Infinity;
  const shown = (view.columns as DrillColumn[])
    .filter((column) => {
      const field = columnIdentity(column);
      return !!field && !hidden.has(field) && (typeof column === 'string' || column.hidden !== true);
    })
    .map(shownColumn);
  if (order.size === 0) return shown;
  // `Infinity - Infinity` is NaN, so two unplaced columns are compared as equal.
  return [...shown].sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b)));
}

/**
 * `columns` with the fields the number stands for: a field the list already
 * shows keeps its place, one it lacks comes right after the first column, the
 * one that opens the record.
 */
export function withDrilledFields(columns: readonly DrillColumn[], fields: readonly string[]): DrillColumn[] {
  const present = new Set(columns.map(columnIdentity));
  const missing = Array.from(new Set(fields)).filter((field) => !present.has(field));
  return [...columns.slice(0, 1), ...missing, ...columns.slice(1)];
}

/**
 * `columns` in one form. The grid reads a list of bare field names only when
 * every entry is one, and drops a name standing among column entries.
 */
export function uniformColumns(columns: readonly DrillColumn[]): DrillColumn[] {
  if (columns.every((column) => typeof column === 'string')) return [...columns];
  return columns.map((column) => (typeof column === 'string' ? { field: column } : column));
}
