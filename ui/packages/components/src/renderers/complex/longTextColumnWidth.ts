/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * How a data-table draws the long-text columns its host named
 * (`GridLongTextProvider`, objectstack#47644): the other columns are sized
 * first, a long text takes what is left, over a floor, and its cell shows at
 * most two lines. The floor is {@link LONG_TEXT_MIN_WIDTH}, or the width the
 * table estimates for the column where that is less: short values ask for no
 * more room than they need.
 */

import type { CSSProperties } from 'react';
import type { TableColumn } from '@object-ui/types';

/** The narrowest a column of long values is drawn, in px: about a short sentence over its two lines. */
export const LONG_TEXT_MIN_WIDTH = 200;

/**
 * The cell body of a long text: two lines, then an ellipsis. What a renderer
 * puts inside (a one-line clamp, the record link's, a document's paragraphs)
 * is opened up, so the two lines are counted here, over the whole value.
 */
export const LONG_TEXT_CELL_CLASS =
  'w-full line-clamp-2 whitespace-normal [overflow-wrap:anywhere] '
  + '[&_.truncate]:whitespace-normal [&_.truncate]:overflow-visible '
  + '[&_.line-clamp-1]:block [&_.line-clamp-1]:overflow-visible '
  + '[&_[data-markdown-face]_*]:my-0';

/** Whether the host named `col` a long text. A masked or content-sized column is never drawn as one. */
export function isLongTextColumn(col: TableColumn, named: readonly string[]): boolean {
  return named.length > 0 && !col.masked && !col.fitContent && named.includes(col.accessorKey);
}

/** Whether a long-text cell shows two lines: an authored `wrap`, either way, is the author's answer. */
export function clampsLongText(col: TableColumn, named: readonly string[]): boolean {
  return col.wrap === undefined && isLongTextColumn(col, named);
}

/**
 * The cell style of each long-text column that gives its width up, by key.
 * A width the reader dragged or an author set is not in it.
 *
 * The widths are a percentage over a pixel floor. In an automatic table
 * layout the pixel columns get their width first and the percentage columns
 * share what remains, so the browser re-sizes them with the table and nothing
 * is measured. `maxWidth` keeps the text's own length out of that layout; it
 * does not cap the drawn cell.
 */
export function longTextColumnStyles(
  columns: readonly TableColumn[],
  named: readonly string[],
  draggedWidths: Readonly<Record<string, number>>,
  estimatedWidths: Readonly<Record<string, number>>,
): Readonly<Record<string, CSSProperties>> {
  const yielding = columns.filter((col) => isLongTextColumn(col, named) && !col.width && !draggedWidths[col.accessorKey]);
  return Object.fromEntries(yielding.map((col) => {
    const floor = Math.min(LONG_TEXT_MIN_WIDTH, estimatedWidths[col.accessorKey] ?? LONG_TEXT_MIN_WIDTH);
    return [col.accessorKey, { width: `${100 / yielding.length}%`, minWidth: floor, maxWidth: floor }];
  }));
}
