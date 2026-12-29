/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * The object grid's compact row — its default density — as classes another
 * table can take, so a table drawn beside a grid list has the grid's rows
 * rather than a second density of its own (objectstack#41645: the page
 * `row-table` block).
 *
 * objectstack#36048 — the compact row is 36px, its line included, and the
 * header is as tall. `ObjectGrid` reads the body-cell class for its `compact`
 * arm of `rowHeightCellClass`, so the two cannot drift; the header class is
 * the grid header's `h-9 py-0 text-xs` (`OBJECT_GRID_TABLE_DENSITY`, written
 * there as `[&_thead_th]:` variants Tailwind must see literally) plus the
 * `px-3` every grid header cell takes to line up with the cells below it.
 *
 * ⛔ Side-effect-free and import-free: this module rides in the `/core`
 * subpath (`./core.ts`), which the console shell loads on every first load.
 */

/**
 * A compact row's body cell: `px-3` inset, a 36px floor (`h-9`) so an actions
 * button never sets the row height, 14px text on a tight line.
 */
export const OBJECT_GRID_COMPACT_CELL_CLASS = 'px-3 py-1 h-9 text-sm leading-tight';

/** A compact row's header cell: 36px tall, no vertical padding, 12px text, the cells' `px-3` inset. */
export const OBJECT_GRID_COMPACT_HEAD_CLASS = 'h-9 px-3 py-0 text-xs';
