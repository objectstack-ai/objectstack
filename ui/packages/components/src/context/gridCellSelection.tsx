/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * GridCellSelection — the select-first cell model of a data-table, opted into
 * by a HOST, never by metadata (objectstack#35684, objectstack#35687).
 *
 * Inside a provider whose value is not `null`, a data cell is SELECTED by a
 * single click, never edited by it and never opening the record. An editor
 * opens on double-click, Enter, F2 or typing (Space included; a two-state
 * cell flips instead); the title link or a touch tap opens the record; Esc
 * cancels; Enter commits and stays on the cell, Tab commits and moves (in a
 * multi-line editor Enter is a newline and Ctrl/Cmd+Enter commits). A cell that opens no editor says why
 * in place. Outside a provider (`null`, the default) the table keeps its
 * click-to-edit / click-to-open behaviour byte for byte, so every host that
 * does not mount this keeps what it had.
 *
 * `ObjectGrid` mounts it around the table it draws, when its host asks for the
 * model (`ListView`, the list page, does).
 */

import React from 'react';

/** What a host knows about one cell that the table cannot read off a column. */
export interface GridCellFacts {
  /**
   * Why this cell opens no editor, as a sentence in the reader's language.
   * Present ⇒ the cell selects but never edits, and an attempt to edit it
   * (double-click, Enter, F2, typing) shows this sentence on the cell.
   */
  readOnlyReason?: string | null;
  /**
   * The host is still reading what decides whether this cell edits (the
   * record's lock, the reader's verdict on the record). An attempt to edit it
   * meanwhile opens no editor: the cell shows `text`, and once `settled`
   * settles (resolved or rejected) the same attempt, with the same typed key,
   * is asked again — unless the reader selected another cell, asked something
   * newer of it or opened an editor in the meantime. A toggle, a paste or a
   * clear asked meanwhile waits the same way: nothing is written before the
   * read settles. Absent ⇒ nothing is being read.
   */
  checking?: { text: string; settled: Promise<unknown> } | null;
  /**
   * What a printable key typed on the selected cell does: `replace` opens the
   * editor with the typed text in place of the value (text, numbers); `open`
   * opens the editor over the value and the key is not written (a picker, a
   * date). Absent ⇒ the table decides from the column's type.
   */
  typing?: 'replace' | 'open';
  /** A two-state value: a click on the selected cell, or Space, flips it and commits. */
  toggles?: boolean;
  /**
   * A rating out of this many stars, set in place and never in an editor: on
   * the selected cell a digit key sets that many stars (0 clears), a click on
   * a star the cell draws (`data-rating-star`) sets it, and Backspace or
   * Delete clears it; each commits. A digit sets at most 9, so on a wider
   * scale the top values are set by a click.
   */
  stars?: number;
  /**
   * The value pasted text stands for in this cell, or `undefined` when the
   * text is not one (Ctrl/Cmd+V on the selected cell then writes nothing).
   */
  fromText?: (text: string) => unknown;
  /**
   * What copying this cell puts on the clipboard for a value (objectstack#45404):
   * the text a spreadsheet reads it as, and the text `fromText` reads back.
   * Absent ⇒ the value as a string.
   */
  toText?: (value: unknown) => string;
  /** What this cell takes instead (a date with the year first, a record copied from a list), said where `fromText` reads no value. */
  textRefusal?: string;
  /**
   * A value this cell's text cannot stand for (the record behind a name), as an
   * opaque string copied beside the text, or `undefined` where the text is
   * enough (objectstack#45404). Only a list of the same site reads it back.
   */
  toToken?: (value: unknown) => string | undefined;
  /**
   * The value a token written by `toToken`, of this cell or another, stands
   * for in this one, or `undefined` when it stands for none here: the pasted
   * text is then read with `fromText`.
   */
  fromToken?: (token: string) => unknown;
  /** The cell is read-only whatever record it is on: a paste names its column once. */
  readOnlyColumn?: boolean;
  /**
   * Where this cell's editor draws: `below` opens it as a panel under the
   * cell, which keeps showing its value (a picker: a list, a calendar); absent
   * or `cover`, the editor is a layer over the cell itself (typed input).
   */
  editor?: 'cover' | 'below';
  /**
   * Why Backspace or Delete on the selected cell leaves it as it is (a
   * required field), as a sentence in the reader's language. Absent ⇒ those
   * keys clear the cell and save at once.
   */
  clearRefusal?: string | null;
  /**
   * Why a value committed into this cell is refused before it is saved, or
   * `null` when it is accepted. A refused commit keeps the editor open with
   * what was typed, and says the reason under it; Escape discards.
   */
  validate?: (value: unknown) => string | null | undefined;
}

/**
 * The reference cells of a select-first grid (objectstack#36015): the columns
 * whose cells name records of another object as chips, and how the host opens
 * one in place. In such a cell a single click on a chip opens its record with
 * {@link GridReferenceCells.openRecord} (and selects the cell), a click beside
 * the chips only selects, Ctrl/Cmd+Enter opens the first chip the same way,
 * and an edit button is drawn while the pointer is over the cell or the cell
 * is selected and it opens an editor. A Ctrl/Cmd-click on a chip still
 * follows its link (a new tab).
 */
export interface GridReferenceCells {
  /**
   * Whether this column's cells are reference cells. Asked per column on every
   * render, so it answers from the column alone. A column of people is not one:
   * its chips only select.
   */
  isReferenceColumn: (columnKey: string) => boolean;
  /** Open the record a chip names, in place (the list's side drawer). */
  openRecord: (objectName: string, recordId: string) => void;
}

/** One record a range write changes. */
export interface GridRangeRow {
  row: any;
  /** The row as it was when the paste or the clear was asked. */
  startedOn: any;
  /** The fields to write, by column key. */
  changes: Record<string, unknown>;
}

/** One cell a range write left as it was, and why, in the reader's language. */
export interface GridRangeRefusal {
  row: any;
  columnKey: string;
  reason: string;
}

/** A block pasted into the list, or a selected range cleared (objectstack#45404). */
export interface GridRangeWrite {
  kind: 'paste' | 'clear';
  /** The records to change, each once; empty when no covered cell takes a value. */
  rows: GridRangeRow[];
  /** Cells the table left out before asking. */
  skipped: GridRangeRefusal[];
  /** Covered columns that are read-only on every record. */
  readOnlyColumns: string[];
  /** Copied rows and columns that fall outside the rows and columns shown. */
  rowsOutside: number;
  columnsOutside: number;
  /** Bring a cell into view and select it. */
  reveal: (row: any, columnKey: string) => void;
}

export interface GridCellSelection {
  /**
   * The host's facts for one cell. The table asks for them when the reader
   * acts on a cell (an edit, a key, a paste), and for the selected cell's
   * `aria-readonly` (objectstack#35689): once as the cell becomes selected,
   * and again when its row is re-read or the provider's value is a new
   * object. The value's identity is part of this contract: keep it stable
   * across renders (memoise it) and hand a new one only when an answer may
   * have changed, or the selected cell is asked on every render.
   */
  describeCell?: (row: any, columnKey: string) => GridCellFacts | null | undefined;
  /** Called when a cell becomes the selected one (a host may prefetch what an edit will need). */
  onCellSelect?: (row: any, columnKey: string) => void;
  /**
   * Asked when a value is committed into a cell (an editor's commit, a toggle
   * or a paste) that changes what the cell shows, before anything is staged
   * or saved. A promise holds the write until it settles: `true` writes the
   * value as any commit is written, `false` (or a rejection) writes nothing
   * and the cell keeps what it showed. `null` / `undefined` ⇒ no question;
   * the value is written at once. It is asked by a table that saves each cell
   * as it is committed (one wired with `onRowSave`), the only way a table
   * edits since the staged model was retired (objectstack#35827). A host asks,
   * for example, before a move of a state-machine field (objectstack#35685).
   * `startedOn` is the row the edit began on (objectstack#44385): `row` itself,
   * unless the table has taken a newer one since. A host that writes the value
   * on its own guards that write with this row's version.
   */
  confirmCommit?: (row: any, columnKey: string, value: unknown, startedOn?: any) => Promise<boolean> | null | undefined;
  /**
   * Save a range write (objectstack#45404), asking what must be asked first,
   * and tell the reader what became of it. Resolves the cells it could not
   * write, which the table marks, or `null` when the reader called it off and
   * nothing was written. It does not reject. Called with no `rows` too, to say
   * why nothing was written. Absent ⇒ a range is selected and copied, and never
   * written.
   */
  saveRange?: (write: GridRangeWrite) => Promise<GridRangeRefusal[] | null>;
  /**
   * Whether a row's record no longer exists, asked when a finished read left
   * out a row whose refused edit the table still keeps (objectstack#45197). The
   * table cannot tell from its rows: a page, a filter or a search leaves a row
   * out the same way a delete does. `true` drops the edit, and is also the
   * answer for a record the reader may no longer read: nothing can be saved to
   * either. `false`, a rejection or no such member keeps it.
   */
  isRecordGone?: (row: any) => Promise<boolean>;
  /**
   * The grid's reference cells and how a chip in one opens its record
   * (objectstack#36015). Absent ⇒ a chip is like any link a cell draws: a
   * single click only selects the cell.
   */
  referenceCells?: GridReferenceCells | null;
}

const GridCellSelectionContext = React.createContext<GridCellSelection | null>(null);

export function GridCellSelectionProvider({
  value,
  children,
}: {
  value: GridCellSelection | null;
  children: React.ReactNode;
}): React.ReactElement {
  return <GridCellSelectionContext.Provider value={value}>{children}</GridCellSelectionContext.Provider>;
}

/** The select-first cell model in force here, or `null` when no host asked for it. */
export function useGridCellSelection(): GridCellSelection | null {
  return React.useContext(GridCellSelectionContext);
}
