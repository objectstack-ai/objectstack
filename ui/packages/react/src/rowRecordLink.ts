/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46178 — the record a row leads to when its list says so
 * (`recordLink`) and the reader may open it: a related list of bill lines
 * whose rows open the bill.
 *
 * The list that owns the rows works it out and hands it to whatever draws them
 * (the grid, its phone cards, the card gallery), so every face opens the same
 * record. `null` for a row leaves the row leading to its own record, and its
 * name its own.
 */
export interface RowRecordLink {
  /** The field of the row that names the record. */
  field: string;
  /** The object of the record. */
  objectName: string;
  recordId: string | number;
  /** The record's name, which a card is titled by. */
  label: string;
  /** Which record this is, in words, for a cell that shows another field: `Purchase bill: PB-000012`. */
  hint: string;
  /** Open it; a modifier or middle click opens it in a new tab. */
  open: (event?: { metaKey?: boolean; ctrlKey?: boolean; button?: number }) => void;
}

/** Where each row leads, for a list that carries `recordLink`; the function is absent for every other list. */
export type RowRecordLinkOf = (row: any) => RowRecordLink | null;
