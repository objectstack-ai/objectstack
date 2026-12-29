/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A range of cells in the select-first table (objectstack#45404): selected by
 * dragging, Shift+click or Shift+arrow from the selected cell, copied with
 * Ctrl/Cmd+C, pasted into with Ctrl/Cmd+V and cleared with Backspace.
 *
 * The range is the selected cell plus the cell it reaches, both kept by record
 * and column, so a re-read that moves rows moves the range with them. The
 * table draws the selected cell as ever; this adds the range around it and the
 * marks a write leaves on the cells it could not write.
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { TableColumn } from '@object-ui/types';
import type { GridCellFacts, GridCellSelection, GridRangeRefusal } from '../../context/gridCellSelection';
import { cn } from '../../lib/utils';
import { CELL_TYPE, lastCopiedAs, readClipboard, writeClipboard, type ClipboardCell, type ClipboardTable } from './dataTableCellClipboard';
import { type CellPosition, type CellRect, isOneCell, planPaste, rectBetween, rectColumns, rectHolds, rectRows } from './dataTableCellRange';
import { followRangeDrag } from './dataTableRangeDrag';
import { gatherRangeWrite, type GatheredRangeWrite, type RangeWriteCell } from './dataTableRangeWrite';

type RowKey = unknown;

/** What the range needs of the table that draws it. */
export interface RangeTable {
  /** The select-first model in force, or `null`: then there is no range. */
  selection: GridCellSelection | null;
  rows: any[];
  columns: TableColumn[];
  keyOf: (row: any) => RowKey;
  selected: CellPosition | null;
  element: () => HTMLTableElement | null;
  selectCell: (rowIndex: number, colIndex: number) => void;
  /** What a cell holds, a value still being saved included. */
  valueOf: (row: any, column: TableColumn) => unknown;
  /** Whether the table itself lets the cell be edited. */
  editable: (row: any, column: TableColumn) => boolean;
  sameValue: (a: unknown, b: unknown) => boolean;
  /** Say a sentence on the selected cell. */
  notice: (text: string | null) => void;
  /** Give the selected cell the focus back, unless the reader took it elsewhere. */
  refocus: () => void;
  /** Say a sentence in the table's live region. */
  announce: (text: string) => void;
  /**
   * Hold the records of a write and run it: their cells draw the new values as
   * being saved, and their own saves wait. `run` answers the cells refused, or
   * `null` when nothing was written.
   */
  saveRows: (
    rows: ReadonlyArray<{ rowKey: RowKey; row: any; changes: Record<string, unknown> }>,
    run: () => Promise<GridRangeRefusal[] | null>,
  ) => Promise<GridRangeRefusal[] | null>;
  t: (key: string, options?: Record<string, unknown>) => string;
}

export interface TableRange {
  /** The range, when it is more than the selected cell. */
  rect: CellRect | null;
  dragging: boolean;
  /** Why the last write left a cell as it was. */
  markOf: (rowKey: RowKey, columnKey: string) => string | undefined;
  /** The range is the selected cell alone again. */
  collapse: () => void;
  /** Drop one cell's mark: it was edited. */
  unmark: (rowKey: RowKey, columnKey: string) => void;
  /** The cell took a value of its own: a write still running leaves no mark on it. */
  written: (rowKey: RowKey, columnKey: string) => void;
  extendTo: (rowIndex: number, colIndex: number) => void;
  /** A press that may become a drag over cells. */
  press: (e: React.MouseEvent, rowIndex: number, colIndex: number) => void;
  /** Esc: `true` when there was a range or a mark to take away. */
  dismiss: () => boolean;
  /** Where a Shift+arrow moves the far end from. */
  end: CellPosition | null;
  /** Copy the range that holds the cell, else the cell alone. `false` when the cell is masked. */
  copy: (rowIndex: number, colIndex: number) => boolean;
  /** Paste over the range when it holds the cell, else from the cell on. `false` when it is one cell into one cell, which the table pastes itself. */
  paste: (table: ClipboardTable, rowIndex: number, colIndex: number) => boolean;
  /** `false` when only one cell is selected, which the table clears itself. */
  clear: () => boolean;
  /** Whether the range holds the cell and can be written. */
  holds: (rowIndex: number, colIndex: number) => boolean;
  writable: boolean;
}

const NO_MARKS: ReadonlyMap<RowKey, Readonly<Record<string, string>>> = new Map();

/** The site a copied token is good for. */
const siteOf = (): string => (typeof window === 'undefined' ? '' : window.location.origin);

/** Text read from the clipboard as a table; what this page copied last is the table it was. */
export const readTable = (text: string): ClipboardTable | null => lastCopiedAs(text) ?? readClipboard(text, '', siteOf());

/** The clipboard of a paste event as a table, or `null` when it holds no text. */
export const pastedTable = (data: DataTransfer | null): ClipboardTable | null => {
  const text = data?.getData('text/plain') ?? '';
  const html = data?.getData('text/html') ?? '';
  const mark = data?.getData(CELL_TYPE) ?? '';
  return html === '' && mark === '' ? readTable(text) : readClipboard(text, html, siteOf(), mark);
};

/** The marks a write leaves, by record and column. */
function marksOf(
  gathered: GatheredRangeWrite<RowKey>,
  refused: GridRangeRefusal[],
  keyOf: (row: any) => RowKey,
): ReadonlyMap<RowKey, Readonly<Record<string, string>>> {
  const left = [...gathered.skipped, ...refused];
  // Nothing was written, for one reason: the message says it, and no cell needs to.
  if (gathered.rows.length === 0 && left.length > 1 && new Set(left.map(({ reason }) => reason)).size === 1) return NO_MARKS;
  const marks = new Map<RowKey, Record<string, string>>();
  for (const { row, columnKey, reason } of left) marks.set(keyOf(row), { ...marks.get(keyOf(row)), [columnKey]: reason });
  return marks;
}

function setMark(marks: Map<RowKey, Readonly<Record<string, string>>>, rowKey: RowKey, columnKey: string, reason: string | undefined): void {
  const rest: Record<string, string> = { ...marks.get(rowKey) };
  if (reason === undefined) delete rest[columnKey];
  else rest[columnKey] = reason;
  if (Object.keys(rest).length > 0) marks.set(rowKey, rest);
  else marks.delete(rowKey);
}

export function useTableRange(table: RangeTable): TableRange {
  const latest = useRef(table);
  useLayoutEffect(() => { latest.current = table; });
  const { rows, columns, keyOf, selected, selection } = table;

  const [endCell, setEndCell] = useState<{ rowKey: RowKey; columnKey: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [marks, setMarks] = useState(NO_MARKS);
  // The writes still running, oldest first, each with the cells something later has written.
  const runningRef = useRef<Array<Map<RowKey, Set<string>>>>([]);

  const end = useMemo((): CellPosition | null => {
    if (!endCell || !selected) return null;
    const rowIndex = rows.findIndex((row) => keyOf(row) === endCell.rowKey);
    const colIndex = columns.findIndex((column) => column.accessorKey === endCell.columnKey);
    return rowIndex < 0 || colIndex < 0 ? null : { rowIndex, colIndex };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `keyOf` is the table's module function
  }, [endCell, rows, columns, selected?.rowIndex, selected?.colIndex]);
  const rect = useMemo(() => {
    const all = selected && end ? rectBetween(selected, end) : null;
    return all && !isOneCell(all) ? all : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `selected` is rebuilt on every render
  }, [end, selected?.rowIndex, selected?.colIndex]);

  const setEnd = useCallback((rowIndex: number, colIndex: number) => {
    const { rows: shown, columns: drawn, keyOf: key } = latest.current;
    const row = shown[rowIndex];
    const column = drawn[colIndex];
    if (row !== undefined && column) setEndCell({ rowKey: key(row), columnKey: column.accessorKey });
  }, []);
  const collapse = useCallback(() => setEndCell(null), []);

  // The size of the range is said once it stands still.
  const size = rect && !dragging ? `${rectRows(rect)}:${rectColumns(rect)}` : null;
  useEffect(() => {
    if (!size) return;
    const [height, width] = size.split(':').map(Number);
    latest.current.announce(latest.current.t('table.rangeSelected', { rows: height, columns: width }));
  }, [size]);

  const show = (rowIndex: number, colIndex: number) => {
    latest.current.element()
      ?.querySelector<HTMLElement>(`[data-grid-cell="${rowIndex}:${colIndex}"]`)
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };
  const extendTo = (rowIndex: number, colIndex: number) => {
    table.notice(null);
    setEnd(rowIndex, colIndex);
    show(rowIndex, colIndex);
  };

  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  const press = (e: React.MouseEvent, rowIndex: number, colIndex: number) => {
    const element = table.element();
    if (!element) return;
    stopDrag.current?.();
    stopDrag.current = followRangeDrag(e, element, { rowIndex, colIndex }, {
      onStart: () => {
        latest.current.selectCell(rowIndex, colIndex);
        setDragging(true);
      },
      onCell: (cell) => setEnd(cell.rowIndex, cell.colIndex),
      onEnd: () => {
        stopDrag.current = null;
        setDragging(false);
      },
    });
  };

  const dismiss = (): boolean => {
    if (!rect && marks.size === 0) return false;
    collapse();
    setMarks(NO_MARKS);
    table.notice(null);
    return true;
  };
  const unmark = (rowKey: RowKey, columnKey: string) => setMarks((prev) => {
    if (prev.get(rowKey)?.[columnKey] === undefined) return prev;
    const next = new Map(prev);
    setMark(next, rowKey, columnKey, undefined);
    return next;
  });
  const overtake = (writes: ReadonlyArray<Map<RowKey, Set<string>>>, rowKey: RowKey, columnKey: string) => {
    for (const overtaken of writes) overtaken.set(rowKey, new Set(overtaken.get(rowKey)).add(columnKey));
  };
  const written = (rowKey: RowKey, columnKey: string) => {
    overtake(runningRef.current, rowKey, columnKey);
    unmark(rowKey, columnKey);
  };

  const factsOf = (row: any, column: TableColumn): GridCellFacts | null =>
    latest.current.selection?.describeCell?.(row, column.accessorKey) ?? null;
  // A masked column copies nothing: the mask is what the reader may see.
  const copied = (row: any, column: TableColumn): ClipboardCell => {
    if (column.masked) return { text: '' };
    const value = table.valueOf(row, column);
    if (value === null || value === undefined) return { text: '' };
    const facts = factsOf(row, column);
    const token = facts?.toToken?.(value);
    return { text: facts?.toText ? facts.toText(value) : String(value), ...(token === undefined ? {} : { token }) };
  };
  const copy = (rowIndex: number, colIndex: number): boolean => {
    if (rect && rectHolds(rect, rowIndex, colIndex)) {
      const across = columns.slice(rect.left, rect.right + 1);
      writeClipboard(rows.slice(rect.top, rect.bottom + 1).map((row) => across.map((column) => copied(row, column))), siteOf());
      return true;
    }
    const row = rows[rowIndex];
    const column = columns[colIndex];
    if (row === undefined || !column || column.masked) return false;
    writeClipboard([[copied(row, column)]], siteOf());
    return true;
  };

  /** Write what each cell of `target` takes from the clipboard, or clear it. */
  const write = async (
    kind: 'paste' | 'clear',
    target: CellRect,
    sourceOf: (rowIndex: number, colIndex: number) => ClipboardCell | null,
    outside: { rowsOutside: number; columnsOutside: number },
  ): Promise<void> => {
    const across = columns.slice(target.left, target.right + 1);
    const down = rows.slice(target.top, target.bottom + 1);
    const asked = down.flatMap((row, r) => across.map((column, c) => (
      { rowKey: keyOf(row), row, column, source: sourceOf(target.top + r, target.left + c) }
    )));
    setMarks(NO_MARKS);
    table.notice(null);
    // What decides a record's cells may still be read: nothing is judged before it is.
    const checking = down.flatMap((row) => across.map((column) => factsOf(row, column)?.checking)).filter((read) => !!read);
    if (checking.length > 0) {
      table.notice(checking[0]!.text);
      await Promise.allSettled(checking.map((read) => read!.settled));
      latest.current.notice(null);
    }
    const now = latest.current;
    const shown = new Map(now.rows.map((row) => [now.keyOf(row), row]));
    const cells = asked.flatMap((cell): RangeWriteCell<RowKey>[] => {
      const row = shown.get(cell.rowKey);
      return row === undefined ? [] : [{ ...cell, row }];
    });
    const startedOn = new Map(asked.map((cell) => [cell.rowKey, cell.row]));
    const gathered = gatherRangeWrite(cells, {
      factsOf,
      editable: now.editable,
      valueOf: now.valueOf,
      sameValue: now.sameValue,
      t: now.t,
    });
    const save = now.selection?.saveRange;
    if (!save || !(gathered.rows.length > 0 || gathered.skipped.length > 0 || gathered.readOnlyColumns.length > 0)) return;
    const run = () => save({
      kind,
      rows: gathered.rows.map(({ rowKey, row, changes }) => ({ row, changes, startedOn: startedOn.get(rowKey) ?? row })),
      skipped: gathered.skipped.map(({ row, columnKey, reason }) => ({ row, columnKey, reason })),
      readOnlyColumns: gathered.readOnlyColumns,
      ...outside,
      reveal: (row, columnKey) => {
        const { rows: current, columns: drawn, keyOf: key, selectCell } = latest.current;
        const rowIndex = current.findIndex((candidate) => key(candidate) === key(row));
        const colIndex = drawn.findIndex((column) => column.accessorKey === columnKey);
        if (rowIndex < 0 || colIndex < 0) return;
        selectCell(rowIndex, colIndex);
        show(rowIndex, colIndex);
      },
    });
    const overtaken = new Map<RowKey, Set<string>>();
    runningRef.current.push(overtaken);
    let refused: GridRangeRefusal[] | null;
    let before: Array<Map<RowKey, Set<string>>>;
    try {
      refused = gathered.rows.length > 0 ? await now.saveRows(gathered.rows, run) : await run();
    } finally {
      before = runningRef.current.slice(0, runningRef.current.indexOf(overtaken));
      runningRef.current = runningRef.current.filter((write) => write !== overtaken);
    }
    if (refused) {
      const left = marksOf(gathered, refused, now.keyOf);
      // The cells it wrote or says something of, unless something later did. One
      // it found holding the value already, which an earlier write may still be
      // saving, stays that write's.
      const sent = new Map(gathered.rows.map(({ rowKey, changes }) => [rowKey, changes]));
      const own = cells.flatMap(({ rowKey, column: { accessorKey: columnKey } }) => {
        const reason = left.get(rowKey)?.[columnKey];
        const says = reason !== undefined || columnKey in (sent.get(rowKey) ?? {});
        return says && !overtaken.get(rowKey)?.has(columnKey) ? [{ rowKey, columnKey, reason }] : [];
      });
      for (const { rowKey, columnKey } of own) overtake(before, rowKey, columnKey);
      setMarks((prev) => {
        const next = new Map(prev);
        for (const { rowKey, columnKey, reason } of own) setMark(next, rowKey, columnKey, reason);
        return next;
      });
    }
    // The host's question took the focus.
    latest.current.refocus();
  };
  const writable = !!selection?.saveRange;
  const paste = (clipboard: ClipboardTable, rowIndex: number, colIndex: number): boolean => {
    if (!writable) return false;
    const at = { rowIndex, colIndex };
    const range = rectHolds(rect, rowIndex, colIndex) ? rect : rectBetween(at, at);
    if (clipboard.length === 1 && clipboard[0].length === 1 && isOneCell(range)) return false;
    const plan = planPaste({ rows: clipboard.length, columns: clipboard[0].length }, range, { rows: rows.length, columns: columns.length });
    if (!plan) return true;
    const { target, sourceOf, rowsOutside, columnsOutside } = plan;
    // The range is what was pasted into, from its first cell.
    if (selected?.rowIndex !== target.top || selected.colIndex !== target.left) table.selectCell(target.top, target.left);
    setEnd(target.bottom, target.right);
    void write('paste', target, (rowIndex, colIndex) => {
      const at = sourceOf(rowIndex, colIndex);
      return clipboard[at.row][at.column];
    }, { rowsOutside, columnsOutside });
    return true;
  };
  const clear = (): boolean => {
    if (!rect) return false;
    if (writable) void write('clear', rect, () => null, { rowsOutside: 0, columnsOutside: 0 });
    return true;
  };

  return {
    rect,
    dragging,
    markOf: (rowKey, columnKey) => marks.get(rowKey)?.[columnKey],
    collapse,
    unmark,
    written,
    extendTo,
    press,
    dismiss,
    end: end ?? selected,
    copy,
    paste,
    clear,
    holds: (rowIndex, colIndex) => rectHolds(rect, rowIndex, colIndex),
    writable,
  };
}

/**
 * One cell's part of the range: the fill, and the frame along the range's
 * outer edges. The selected cell keeps its own frame and no fill, so the cell
 * typing goes into stands out.
 */
export function CellRangeLayer({ rect, rowIndex, colIndex, anchor }: { rect: CellRect; rowIndex: number; colIndex: number; anchor: boolean }) {
  return (
    <span
      aria-hidden
      data-slot="cell-range"
      className={cn(
        'pointer-events-none absolute inset-0 z-[1] border-primary',
        !anchor && 'bg-primary/10',
        rowIndex === rect.top && 'border-t-2',
        rowIndex === rect.bottom && 'border-b-2',
        colIndex === rect.left && 'border-s-2',
        colIndex === rect.right && 'border-e-2',
      )}
    />
  );
}

/**
 * The mark on a cell the last paste or clear left as it was: a tint, and a
 * corner that covers none of the value. The reason shows when it is selected.
 */
export function CellRangeMark({ reason }: { reason: string }) {
  return (
    <span role="img" data-slot="cell-range-mark" aria-label={reason} className="pointer-events-none absolute inset-0 z-[1] bg-warning/15">
      <span
        aria-hidden="true"
        className="absolute end-0 top-0 h-2.5 w-2.5 bg-warning [clip-path:polygon(0_0,100%_0,100%_100%)] rtl:[clip-path:polygon(0_0,100%_0,0_100%)]"
      />
    </span>
  );
}
