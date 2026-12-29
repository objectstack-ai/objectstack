/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The blank lines a create form's child collection starts with
 * (objectstack#41374): `initialRows` on a `details` entry, which the console
 * fills from the parent's placing field group (`fieldGroups[].initialRows`).
 *
 * A starting line is exactly the line the grid's Add makes on the child's
 * defaults (objectstack#35940): every column present and empty, the child's
 * static defaults over them, and the `UNTOUCHED_NEW_ROW` mark until its first
 * edit. So the rules Add's lines follow hold here unchanged: an untouched line
 * is skipped by the save (`isBlankRow`), is never flagged for an empty
 * required cell, and is not unsaved input for the close guard.
 *
 * Read only where it means something: a CREATE form (an edit shows the stored
 * lines and adds none), a collection drawn as a grid (a list with a per-row
 * form opens each line in its editor, which a blank list row cannot), and at
 * most `maxRows` lines.
 */

import { UNTOUCHED_NEW_ROW, type GridColumn } from '@object-ui/fields';

export interface InitialRowsInput {
  /** The entry's `initialRows`; anything but a whole number of at least 1 starts no line. */
  initialRows?: unknown;
  /** The entry's `maxRows`: the count is capped there, as Add is. */
  maxRows?: unknown;
  /** The collection's resolved form factor; `'form'` starts no line. */
  inlineMode?: unknown;
  /** The collection's resolved grid columns, each present on a line, empty. */
  columns?: readonly Pick<GridColumn, 'name'>[];
}

/** How many lines the collection starts with: 0 when it starts none. */
export function initialRowCount(input: InitialRowsInput): number {
  const { initialRows, maxRows, inlineMode } = input;
  if (inlineMode === 'form') return 0;
  if (typeof initialRows !== 'number' || !Number.isInteger(initialRows) || initialRows < 1) return 0;
  return typeof maxRows === 'number' && maxRows >= 0 ? Math.min(initialRows, Math.floor(maxRows)) : initialRows;
}

/**
 * The collection's starting lines: {@link initialRowCount} untouched lines on
 * `newRowValues` (the child's defaults; absent when its schema did not answer,
 * and then the lines start blank). A new object per line.
 */
export function initialRowsFor(
  input: InitialRowsInput,
  newRowValues: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown>[] {
  const count = initialRowCount(input);
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < count; i += 1) {
    const row: Record<string, unknown> = {};
    for (const c of input.columns ?? []) row[c.name] = null;
    rows.push({ ...row, ...newRowValues, [UNTOUCHED_NEW_ROW]: true });
  }
  return rows;
}
