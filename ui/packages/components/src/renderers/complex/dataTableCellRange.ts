/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The geometry of a range of cells (objectstack#45404): which cells of the
 * page a rectangle covers, and where the cells of a clipboard land in it.
 * Positions are those of the drawn rows and columns; nothing here reads a value.
 */

export interface CellPosition {
  rowIndex: number;
  colIndex: number;
}

/** A rectangle of cells, both ends included. */
export interface CellRect {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export function rectBetween(a: CellPosition, b: CellPosition): CellRect {
  return {
    top: Math.min(a.rowIndex, b.rowIndex),
    left: Math.min(a.colIndex, b.colIndex),
    bottom: Math.max(a.rowIndex, b.rowIndex),
    right: Math.max(a.colIndex, b.colIndex),
  };
}

export const rectRows = (rect: CellRect): number => rect.bottom - rect.top + 1;
export const rectColumns = (rect: CellRect): number => rect.right - rect.left + 1;
export const isOneCell = (rect: CellRect): boolean => rectRows(rect) === 1 && rectColumns(rect) === 1;

export function rectHolds(rect: CellRect | null, rowIndex: number, colIndex: number): rect is CellRect {
  return rect !== null
    && rowIndex >= rect.top && rowIndex <= rect.bottom
    && colIndex >= rect.left && colIndex <= rect.right;
}

/** Where a clipboard's cells land. */
export interface PastePlan {
  /** The cells the paste covers, inside the page: the range afterwards. */
  target: CellRect;
  /** The clipboard cell written into a covered cell. */
  sourceOf: (rowIndex: number, colIndex: number) => { row: number; column: number };
  /** Clipboard rows below the last row of the page, which nothing takes. */
  rowsOutside: number;
  /** Clipboard columns past the last column of the page, which nothing takes. */
  columnsOutside: number;
}

/**
 * Lay a clipboard of `rows` × `columns` cells over `range`.
 *
 * One value fills the whole range. A block repeats only when the range is an
 * exact multiple of it both ways, as a spreadsheet does; otherwise it goes in
 * once from the range's first cell, past the range when it is larger. What
 * falls outside the page is counted, never written.
 */
export function planPaste(
  clipboard: { rows: number; columns: number },
  range: CellRect,
  page: { rows: number; columns: number },
): PastePlan | null {
  if (clipboard.rows < 1 || clipboard.columns < 1 || page.rows < 1 || page.columns < 1) return null;
  const repeats = rectRows(range) % clipboard.rows === 0 && rectColumns(range) % clipboard.columns === 0;
  const rows = repeats ? rectRows(range) : clipboard.rows;
  const columns = repeats ? rectColumns(range) : clipboard.columns;
  const bottom = Math.min(page.rows - 1, range.top + rows - 1);
  const right = Math.min(page.columns - 1, range.left + columns - 1);
  return {
    target: { top: range.top, left: range.left, bottom, right },
    sourceOf: (rowIndex, colIndex) => ({
      row: (rowIndex - range.top) % clipboard.rows,
      column: (colIndex - range.left) % clipboard.columns,
    }),
    rowsOutside: range.top + rows - 1 - bottom,
    columnsOutside: range.left + columns - 1 - right,
  };
}
