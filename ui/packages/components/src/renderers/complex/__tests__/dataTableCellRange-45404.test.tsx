/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** Where a clipboard lands, and what goes on it and comes off it (objectstack#45404). */
import { describe, expect, it } from 'vitest';
import { planPaste, rectBetween, rectHolds } from '../dataTableCellRange';
import { clipboardCellMark, clipboardHtml, clipboardText, parseClipboardText, readClipboard, writeClipboard, CELL_TYPE } from '../dataTableCellClipboard';
import { gatherRangeWrite } from '../dataTableRangeWrite';

const page = { rows: 10, columns: 6 };
const at = (rowIndex: number, colIndex: number) => ({ rowIndex, colIndex });
const texts = (table: Array<Array<{ text: string }>> | null) => table?.map((row) => row.map((cell) => cell.text));

describe('planPaste', () => {
  it('is the same rectangle whichever corner the range began at', () => {
    expect(rectBetween(at(4, 3), at(1, 1))).toEqual({ top: 1, left: 1, bottom: 4, right: 3 });
    expect(rectHolds(rectBetween(at(4, 3), at(1, 1)), 2, 2)).toBe(true);
    expect(rectHolds(null, 0, 0)).toBe(false);
  });
  it('fills a range with one value', () => {
    const plan = planPaste({ rows: 1, columns: 1 }, rectBetween(at(1, 1), at(3, 2)), page)!;
    expect(plan.target).toEqual({ top: 1, left: 1, bottom: 3, right: 2 });
    expect(plan.sourceOf(3, 2)).toEqual({ row: 0, column: 0 });
  });
  it('repeats a block over a range it fits a whole number of times', () => {
    const plan = planPaste({ rows: 2, columns: 1 }, rectBetween(at(0, 0), at(3, 0)), page)!;
    expect([0, 1, 2, 3].map((row) => plan.sourceOf(row, 0).row)).toEqual([0, 1, 0, 1]);
  });
  it('pastes a block once, from the first cell, over a range it does not fit', () => {
    const plan = planPaste({ rows: 2, columns: 1 }, rectBetween(at(2, 1), at(4, 1)), page)!;
    expect(plan.target).toEqual({ top: 2, left: 1, bottom: 3, right: 1 });
  });
  it('goes on past a smaller range, and stops at the end of the list', () => {
    const plan = planPaste({ rows: 4, columns: 3 }, rectBetween(at(8, 4), at(8, 4)), page)!;
    expect(plan.target).toEqual({ top: 8, left: 4, bottom: 9, right: 5 });
    expect([plan.rowsOutside, plan.columnsOutside]).toEqual([2, 1]);
  });
});

describe('the clipboard', () => {
  it('reads what a spreadsheet writes: tabs, lines, quoted cells, a last line break', () => {
    expect(texts(parseClipboardText('a\tb\r\n"x\ty"\t"say ""hi"""\r\n'))).toEqual([['a', 'b'], ['x\ty', 'say "hi"']]);
    expect(texts(parseClipboardText('"two\nlines"'))).toEqual([['two\nlines']]);
    expect(texts(parseClipboardText('a\tb\nc'))).toEqual([['a', 'b'], ['c', '']]);
    expect(texts(parseClipboardText('5" pipe'))).toEqual([['5" pipe']]);
  });
  it('reads back what it wrote', () => {
    const table = [[{ text: 'a\nb' }, { text: '"q"' }], [{ text: '' }, { text: 'x\ty' }]];
    expect(texts(parseClipboardText(clipboardText(table)))).toEqual(texts(table));
  });
  it('keeps one cell copied alone as the whole text it is', () => {
    for (const text of ['Line one\nLine two', '"Acme"', 'a\tb']) {
      expect(clipboardText([[{ text }]])).toBe(text);
      const mark = clipboardCellMark([[{ text, token: 'r1' }]], 'https://one.example')!;
      expect(readClipboard(text, '', 'https://one.example', mark)).toEqual([[{ text, token: 'r1' }]]);
      expect(readClipboard(text, '', 'https://two.example', mark)).toEqual([[{ text }]]);
    }
    expect(clipboardCellMark([[{ text: 'a' }, { text: 'b' }]], 's')).toBeNull();
  });
  it('writes one cell as text alone, so it pastes into a sentence and not as a table', () => {
    const exec = document.execCommand;
    const copyOf = (table: Array<Array<{ text: string }>>) => {
      const types: string[] = [];
      document.execCommand = () => {
        const copy = Object.assign(new Event('copy', { bubbles: true, cancelable: true }), { clipboardData: { setData: (type: string) => types.push(type) } });
        return document.dispatchEvent(copy);
      };
      writeClipboard(table, 's');
      return types;
    };
    try {
      expect(copyOf([[{ text: 'Acme' }]])).toEqual(['text/plain', CELL_TYPE]);
      expect(copyOf([[{ text: 'Acme' }, { text: '5' }]])).toEqual(['text/plain', 'text/html']);
    } finally {
      document.execCommand = exec;
    }
  });
  it('keeps a line break inside its cell in a spreadsheet', () => {
    expect(clipboardHtml([[{ text: 'a\nb' }]], 's')).toContain('a<br style="mso-data-placement:same-cell">b');
  });
  it('reads a token only from a list of this site', () => {
    const table = [[{ text: 'Acme', token: '{"object":"account","ids":["a1"]}' }, { text: '<5>' }]];
    const html = `<meta charset="utf-8">${clipboardHtml(table, 'https://one.example')}`;
    expect(readClipboard(clipboardText(table), html, 'https://one.example')).toEqual(table);
    expect(readClipboard(clipboardText(table), html, 'https://two.example')![0][0].token).toBeUndefined();
    expect(readClipboard('Other', html, 'https://one.example')).toEqual([[{ text: 'Other' }]]);
    expect(readClipboard('', html, 'https://one.example')).toBeNull();
  });
  it('marks as text what a spreadsheet would change or run', () => {
    const marked = (text: string) => clipboardHtml([[{ text }]], 's').includes('mso-number-format');
    for (const text of ['013800138000', '=1+1', '-2+3', '-ABC', ' =1+1', '\t@a', 'a\n=1+1', '+ 1', '＝1+1', '＠a', '＋1', '－1+2']) expect(marked(text), text).toBe(true);
    for (const text of ['-5', '-1,200.50', '-.5', '-12%', '-1e-7', '-', 'A-1']) expect(marked(text), text).toBe(false);
  });
});

describe('gatherRangeWrite', () => {
  const column = (accessorKey: string, extra = {}) => ({ accessorKey, header: accessorKey, ...extra });
  const t = (key: string) => key;
  const row = { id: 'r1', a: 'old', b: 2, done: true };
  const reader = {
    factsOf: (_row: unknown, c: { accessorKey: string }) => ({
      b: { fromText: (text: string) => (/^\d+$/.test(text) ? Number(text) : undefined) },
      need: { clearRefusal: 'needed' },
      locked: { readOnlyReason: 'locked' },
      sum: { readOnlyReason: 'computed', readOnlyColumn: true },
      done: { toggles: true },
    } as Record<string, object>)[c.accessorKey] ?? null,
    editable: () => true,
    valueOf: (r: Record<string, unknown>, c: { accessorKey: string }) => r[c.accessorKey],
    sameValue: Object.is,
    t,
  };
  const write = (cells: Array<[string, string | null]>) => gatherRangeWrite(
    cells.map(([key, text]) => ({ rowKey: 'r1', row, column: column(key), source: text === null ? null : { text } })), reader,
  );

  it('puts what a record takes in one change and leaves out the rest with its reason', () => {
    const done = write([['a', 'new'], ['b', 'x'], ['locked', 'z'], ['sum', '9']]);
    expect(done.rows).toEqual([{ rowKey: 'r1', row, changes: { a: 'new' } }]);
    expect(done.skipped.map(({ columnKey, reason }) => [columnKey, reason])).toEqual([['b', 'table.pasteNotValue'], ['locked', 'locked']]);
    expect(done.readOnlyColumns).toEqual(['sum']);
  });
  it('writes nothing where the cell holds the value already', () => {
    expect(write([['a', 'old'], ['b', '2']]).rows).toEqual([]);
  });
  it('clears with an empty cell, but not a required one or one that is on or off', () => {
    const done = write([['a', ''], ['b', null], ['need', ''], ['done', null]]);
    expect(done.rows[0].changes).toEqual({ a: null, b: null });
    expect(done.skipped.map(({ reason }) => reason)).toEqual(['needed', 'table.cellHasNoEmpty']);
  });
});
