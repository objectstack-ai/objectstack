/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Which columns a table list's phone card reads (objectstack#45792).
 *
 * A list that declares its columns is about those columns, on a phone as on a
 * computer: its card follows them, in the order its table draws them. The
 * object's `highlightFields` stay the answer of a list that declares none.
 *
 * The rule lives in the grid, not in a host. Every table list ends here,
 * whether a list page, a page's own table block or an object view hands it
 * over, and only the grid knows what its table finally shows: the columns
 * after `hidden`, field-level security and a disabled package's fields, the
 * columns that show a field of a related record, and the order the reader
 * dragged them into.
 */
import type { ObjectGridSchema } from '@object-ui/types';
import { normalizeColumns } from './objectGridColumns';

/**
 * Whether the grid was handed a projection: `columns`, or a `fields` list. An
 * empty `columns` alone declares none, as for the table's own default columns.
 * An empty `fields` does: a list whose every column is hidden from this reader
 * hands both empty, and its table draws no column.
 */
function declaresProjection(schema: Pick<ObjectGridSchema, 'columns' | 'fields'>): boolean {
  return normalizeColumns(schema.columns) !== undefined || Array.isArray(schema.fields);
}

/**
 * The columns the card's body reads in place of the object's
 * `highlightFields`, or `undefined` when the list declares none.
 *
 * `shownColumns` are the columns the table draws, without the one that titles
 * the card. `order` is the reader's own column order; a column it does not
 * name comes last, as in the table.
 */
export function phoneCardListColumns<C extends { accessorKey: string }>(
  schema: Pick<ObjectGridSchema, 'columns' | 'fields'>,
  shownColumns: readonly C[],
  order: readonly string[] | undefined,
): readonly C[] | undefined {
  if (!declaresProjection(schema)) return undefined;
  if (!order || order.length === 0) return shownColumns;
  const rank = new Map(order.map((name, i) => [name, i]));
  const rankOf = (column: C): number => rank.get(column.accessorKey) ?? order.length;
  return [...shownColumns].sort((a, b) => rankOf(a) - rankOf(b));
}
