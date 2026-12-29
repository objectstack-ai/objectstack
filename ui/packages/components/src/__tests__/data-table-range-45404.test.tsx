/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A range of cells in the select-first table (objectstack#45404): how one is
 * selected, copied, pasted into and cleared, and what the table asks its host
 * to save. A click, a double-click, a link and a paste on one cell stay as
 * `data-table-select-first-35684.test.tsx` and `data-table-keys-35687.test.tsx`
 * pin them.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ComponentRegistry } from '@object-ui/core';
// Registers `data-table` at module scope, not in a hook (objectui#3010).
import '../renderers';
// `react-page` reaches a dynamic `import('@object-ui/react-runtime')`: pay its load
// at collection, never inside a case's clocked window (`check:test-source-alias`).
import '@object-ui/react-runtime';
import { GridCellSelectionProvider, type GridCellSelection, type GridRangeRefusal, type GridRangeWrite } from '../context/gridCellSelection';

const written: string[] = [];
beforeEach(() => {
  written.length = 0;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: vi.fn(async (text: string) => { written.push(text); }) },
  });
});
afterEach(cleanup);

const ROWS = ['Alpha', 'Beta', 'Gamma', 'Delta'].map((name, i) => ({ id: String(i + 1), name, amount: (i + 1) * 10, code: `C-${i + 1}` }));

function renderTable(facts: (row: any, columnKey: string) => object | null = () => null, answer: GridRangeRefusal[] | null = [], block = true) {
  const DataTable = ComponentRegistry.get('data-table')!;
  const saveRange = vi.fn(async (_write: GridRangeWrite) => answer);
  const onRowSave = vi.fn(async (..._args: unknown[]) => {});
  const selection: GridCellSelection = {
    ...(block ? { saveRange } : {}),
    describeCell: (row, key) => ({
      ...(key === 'amount' ? { fromText: (text: string) => (/^\d+$/.test(text) ? Number(text) : undefined) } : {}),
      ...facts(row, key),
    }),
  };
  const schema = {
    type: 'data-table',
    columns: [
      { header: 'Name', accessorKey: 'name', cell: (value: string) => <a href="#x">{value}</a> },
      { header: 'Amount', accessorKey: 'amount', type: 'number' },
      { header: 'Code', accessorKey: 'code', editable: false },
    ],
    data: ROWS, editable: true, onRowSave, searchable: false, pagination: false,
  };
  const { container } = render(<GridCellSelectionProvider value={selection}><DataTable schema={schema} /></GridCellSelectionProvider>);
  const cell = (row: number, col: number) => container.querySelector<HTMLElement>(`[data-grid-cell="${row}:${col}"]`)!;
  const catcher = () => container.querySelector<HTMLInputElement>('[data-slot="cell-type-catcher"]')!;
  const inRange = () => Array.from(container.querySelectorAll('[data-slot="cell-range"]'), (el) => el.closest('td')!.getAttribute('data-grid-cell'));
  const paste = async (text: string) => {
    await act(async () => {
      fireEvent.paste(catcher(), { clipboardData: { getData: (type: string) => (type === 'text/plain' ? text : '') } });
    });
  };
  const key = (name: string, more = {}) => fireEvent.keyDown(catcher(), { key: name, ...more });
  const drag = (from: [number, number], to: [number, number], pressed: Element = cell(...from)) => {
    const under = vi.fn(() => cell(...to));
    document.elementFromPoint = under as never;
    fireEvent.mouseDown(pressed, { button: 0, clientX: 5, clientY: 5 });
    fireEvent.mouseMove(document, { buttons: 1, clientX: 60, clientY: 60 });
    fireEvent.mouseUp(document, { button: 0 });
    fireEvent.click(cell(...to).closest('tr')!);
  };
  return { container, cell, catcher, inRange, paste, key, drag, saveRange, onRowSave };
}

const changesOf = (write: GridRangeWrite) => write.rows.map(({ row, changes }) => [row.id, changes]);

describe('selecting a range', () => {
  it('by dragging, from the pressed cell to the one released on', () => {
    const t = renderTable();
    t.drag([0, 0], [1, 1]);
    expect(t.inRange()).toEqual(['0:0', '0:1', '1:0', '1:1']);
    expect(t.cell(0, 0)).toHaveAttribute('data-selected-cell');
    expect(t.cell(1, 1)).toHaveAttribute('aria-selected', 'true');
  });
  it('by Shift+click and Shift+arrow; a plain click or arrow is one cell again', () => {
    const t = renderTable();
    fireEvent.click(t.cell(1, 1));
    fireEvent.click(t.cell(2, 1), { shiftKey: true });
    expect(t.inRange()).toEqual(['1:1', '2:1']);
    t.key('ArrowLeft', { shiftKey: true });
    expect(t.inRange()).toEqual(['1:0', '1:1', '2:0', '2:1']);
    expect(t.cell(1, 1)).toHaveAttribute('data-selected-cell');
    t.key('ArrowDown');
    expect(t.inRange()).toEqual([]);
    expect(t.cell(2, 1)).toHaveAttribute('data-selected-cell');
  });
  it('Esc takes the range away first and keeps the cell selected', () => {
    const t = renderTable();
    fireEvent.click(t.cell(0, 0));
    t.key('ArrowDown', { shiftKey: true });
    t.key('Escape');
    expect(t.inRange()).toEqual([]);
    expect(t.cell(0, 0)).toHaveAttribute('data-selected-cell');
  });
  it('typing goes into the first selected cell alone', () => {
    const t = renderTable();
    fireEvent.click(t.cell(0, 0));
    t.key('ArrowDown', { shiftKey: true });
    t.key('Enter');
    expect(t.inRange()).toEqual([]);
    expect(t.cell(0, 0)).toHaveAttribute('data-editing-cell');
  });
});

describe('a link in a cell', () => {
  it('starts a drag, and Shift+click on it selects up to it', () => {
    const t = renderTable();
    const link = (row: number) => t.cell(row, 0).querySelector('a')!;
    fireEvent.click(link(0));
    expect(fireEvent.click(link(1), { shiftKey: true })).toBe(false);
    expect(t.inRange()).toEqual(['0:0', '1:0']);
    t.drag([2, 0], [3, 0], link(2));
    expect(t.inRange()).toEqual(['2:0', '3:0']);
  });
});

describe('copying, pasting and clearing a range', () => {
  it('one cell copied and pasted onto another is the whole text, line breaks included', async () => {
    const t = renderTable();
    const text = 'Line one\nLine\ttwo';
    ROWS[0].name = text;
    fireEvent.click(t.cell(0, 0));
    t.key('c', { ctrlKey: true });
    ROWS[0].name = 'Alpha';
    expect(written).toEqual([text]);
    fireEvent.click(t.cell(1, 0));
    await t.paste(text);
    await waitFor(() => expect(t.onRowSave).toHaveBeenCalledWith(1, { name: text }, ROWS[1]));
    expect(t.saveRange).not.toHaveBeenCalled();
  });
  it('a second paste on the same records waits for the first', async () => {
    const t = renderTable();
    let landed = (_refused: GridRangeRefusal[]) => {};
    t.saveRange.mockImplementationOnce(() => new Promise((resolve) => { landed = resolve; }));
    fireEvent.click(t.cell(0, 0));
    await t.paste('One\nTwo');
    fireEvent.click(t.cell(0, 1));
    await t.paste('1\n2');
    expect(t.saveRange).toHaveBeenCalledTimes(1);
    await act(async () => { landed([]); });
    expect(changesOf(t.saveRange.mock.calls[1][0])).toEqual([['1', { amount: 1 }], ['2', { amount: 2 }]]);
  });
  it('a paste that waits holds its cells: what is typed there meanwhile is saved after it', async () => {
    const t = renderTable();
    let landed = (_refused: GridRangeRefusal[]) => {};
    t.saveRange.mockImplementationOnce(() => new Promise((resolve) => { landed = resolve; }));
    fireEvent.click(t.cell(0, 0));
    await t.paste('One\nTwo');
    fireEvent.click(t.cell(0, 1));
    await t.paste('1\n2');
    // Drawn at once, though the write waits for the first.
    expect(t.cell(1, 1)).toHaveTextContent('2');
    fireEvent.click(t.cell(1, 1));
    await t.paste('3');
    expect(t.onRowSave).not.toHaveBeenCalled();
    await act(async () => { landed([]); });
    await waitFor(() => expect(t.onRowSave).toHaveBeenCalledTimes(1));
    expect(changesOf(t.saveRange.mock.calls[1][0])).toEqual([['1', { amount: 1 }], ['2', { amount: 2 }]]);
    expect(t.onRowSave.mock.calls[0].slice(0, 2)).toEqual([1, { amount: 3 }]);
    expect(t.onRowSave.mock.invocationCallOrder[0]).toBeGreaterThan(t.saveRange.mock.invocationCallOrder[1]);
  });
  it('the last value of a cell stands when it is the one the first save sent', async () => {
    const t = renderTable();
    let landed = (_refused: GridRangeRefusal[]) => {};
    t.saveRange.mockImplementationOnce(() => new Promise((resolve) => { landed = resolve; }));
    fireEvent.click(t.cell(0, 1));
    await t.paste('5\n5');
    fireEvent.click(t.cell(0, 1));
    await t.paste('6\n6');
    fireEvent.click(t.cell(1, 1));
    await t.paste('5');
    await act(async () => { landed([]); });
    await waitFor(() => expect(t.onRowSave).toHaveBeenCalledTimes(1));
    expect(changesOf(t.saveRange.mock.calls[1][0])).toEqual([['1', { amount: 6 }], ['2', { amount: 6 }]]);
    expect(t.onRowSave.mock.calls[0].slice(0, 2)).toEqual([1, { amount: 5 }]);
  });
  it('and when it is the one the cell\'s own save sent', async () => {
    const t = renderTable();
    let landed = () => {};
    t.onRowSave.mockImplementationOnce(() => new Promise<void>((resolve) => { landed = resolve; }));
    fireEvent.click(t.cell(1, 1));
    await t.paste('5');
    fireEvent.click(t.cell(0, 1));
    await t.paste('6\n6');
    fireEvent.click(t.cell(1, 1));
    await t.paste('5');
    await act(async () => { landed(); });
    await waitFor(() => expect(t.onRowSave).toHaveBeenCalledTimes(2));
    expect(changesOf(t.saveRange.mock.calls[0][0])).toEqual([['1', { amount: 6 }], ['2', { amount: 6 }]]);
    expect(t.onRowSave.mock.calls[1].slice(0, 2)).toEqual([1, { amount: 5 }]);
  });
  it('a slower paste on other records leaves the marks of a later one', async () => {
    const t = renderTable();
    let landed = (_refused: GridRangeRefusal[]) => {};
    t.saveRange.mockImplementationOnce(() => new Promise((resolve) => { landed = resolve; }));
    fireEvent.click(t.cell(0, 0));
    await t.paste('One\nTwo');
    fireEvent.click(t.cell(2, 0));
    await t.paste('Three\tx\nFour\t9');
    const marked = () => Array.from(t.container.querySelectorAll('[data-slot="cell-range-mark"]'), (el) => el.closest('td')!.getAttribute('data-grid-cell'));
    expect(marked()).toEqual(['2:1']);
    await act(async () => { landed([]); });
    expect(marked()).toEqual(['2:1']);
  });
  describe('a cell written again while a paste runs', () => {
    /** Paste `One` and `x` on the first record, held until the answer it returns is given. */
    const held = async (text = 'One\tx') => {
      const t = renderTable();
      let landed = (_refused: GridRangeRefusal[] | null) => {};
      t.saveRange.mockImplementationOnce(() => new Promise((resolve) => { landed = resolve; }));
      fireEvent.click(t.cell(0, 0));
      await t.paste(text);
      /** The marked cells, once no cell says that it is saving or saved: that sign stands in a mark's place. */
      const marked = async () => {
        await waitFor(() => expect(t.container.querySelector('[data-slot="cell-save-state"]')).toBeNull(), { timeout: 5000 });
        return Array.from(t.container.querySelectorAll('[data-slot="cell-range-mark"]'), (el) => el.closest('td')!.getAttribute('data-grid-cell'));
      };
      const land = (refused: GridRangeRefusal[] | null = []) => act(async () => { landed(refused); });
      return { ...t, marked, land };
    };
    it('has no mark once the next paste saved it', async () => {
      const t = await held();
      fireEvent.click(t.cell(0, 0));
      await t.paste('Two\t9');
      await t.land();
      await waitFor(() => expect(t.saveRange).toHaveBeenCalledTimes(2));
      expect(changesOf(t.saveRange.mock.calls[1][0])).toEqual([['1', { name: 'Two', amount: 9 }]]);
      expect(await t.marked()).toEqual([]);
    });
    it('nor when the server refused the first paste on it', async () => {
      const t = await held('One\t8');
      fireEvent.click(t.cell(0, 0));
      await t.paste('Two\t9');
      await t.land([{ row: ROWS[0], columnKey: 'amount', reason: 'Over the limit.' }]);
      await waitFor(() => expect(t.saveRange).toHaveBeenCalledTimes(2));
      expect(await t.marked()).toEqual([]);
    });
    it('nor when a value was set in it alone', async () => {
      const t = await held();
      fireEvent.click(t.cell(0, 1));
      await t.paste('9');
      await t.land();
      await waitFor(() => expect(t.onRowSave).toHaveBeenCalledTimes(1));
      expect(await t.marked()).toEqual([]);
    });
    it('keeps the mark of a next paste that ended first', async () => {
      const t = await held('One\t8\nTwo\t8');
      fireEvent.click(t.cell(1, 1));
      await t.paste('x\n9');
      await t.land();
      await waitFor(() => expect(t.saveRange).toHaveBeenCalledTimes(2));
      expect(await t.marked()).toEqual(['1:1']);
    });
    const OVER = [{ row: ROWS[0], columnKey: 'amount', reason: 'Over the limit.' }];
    it('keeps the mark of the first when the next one found the value there, and ended after it', async () => {
      const t = await held('One\t8');
      fireEvent.click(t.cell(0, 0));
      await t.paste('Two\t8');
      await t.land(OVER);
      await waitFor(() => expect(t.saveRange).toHaveBeenCalledTimes(2));
      expect(changesOf(t.saveRange.mock.calls[1][0])).toEqual([['1', { name: 'Two' }]]);
      expect(await t.marked()).toEqual(['0:1']);
    });
    it('or before it', async () => {
      const t = await held('One\t8');
      fireEvent.click(t.cell(0, 1));
      await t.paste('8\n8');
      expect(changesOf(t.saveRange.mock.calls[1][0])).toEqual([['2', { amount: 8 }]]);
      await t.land(OVER);
      expect(await t.marked()).toEqual(['0:1']);
    });
    it('or when the next one wrote nothing and marked nothing', async () => {
      const t = await held('One\t8');
      fireEvent.click(t.cell(0, 1));
      await t.paste('x\nx');
      await t.land(OVER);
      expect(await t.marked()).toEqual(['0:1']);
    });
    it('or when an editor opened on it is left without a change', async () => {
      const t = await held('One\t8');
      fireEvent.click(t.cell(0, 1));
      t.key('F2');
      const input = t.cell(0, 1).querySelector('input')!;
      expect(input).toHaveValue(8);
      fireEvent.keyDown(input, { key: 'Enter' });
      await t.land(OVER);
      expect(await t.marked()).toEqual(['0:1']);
      expect(t.onRowSave).not.toHaveBeenCalled();
    });
    it('and has the mark of the first when nothing else wrote it', async () => {
      const t = await held();
      fireEvent.click(t.cell(1, 0));
      await t.paste('Two\t9');
      await t.land();
      expect(await t.marked()).toEqual(['0:1']);
    });
  });
  it('a paste on other records does not wait', async () => {
    const t = renderTable();
    t.saveRange.mockImplementationOnce(() => new Promise(() => {}));
    fireEvent.click(t.cell(0, 0));
    await t.paste('One\nTwo');
    fireEvent.click(t.cell(2, 0));
    await t.paste('Three\nFour');
    expect(t.saveRange).toHaveBeenCalledTimes(2);
  });
  it('a list that writes no block keeps pasted lines in the one cell', async () => {
    const t = renderTable(undefined, undefined, false);
    fireEvent.click(t.cell(0, 0));
    await t.paste('Line one\nLine two');
    await waitFor(() => expect(t.onRowSave).toHaveBeenCalledWith(0, { name: 'Line one\nLine two' }, ROWS[0]));
  });
  it('copies rows and columns as a spreadsheet lays them out', () => {
    const t = renderTable();
    fireEvent.click(t.cell(0, 0));
    fireEvent.click(t.cell(1, 1), { shiftKey: true });
    t.key('c', { ctrlKey: true });
    expect(written).toEqual(['Alpha\t10\r\nBeta\t20']);
  });
  it('writes a block by position, one change per record, and the range becomes the block', async () => {
    const t = renderTable();
    fireEvent.click(t.cell(1, 0));
    await t.paste('One\t5\tX\nTwo\tsix\tY\n');
    expect(t.saveRange).toHaveBeenCalledTimes(1);
    const write = t.saveRange.mock.calls[0][0];
    expect(changesOf(write)).toEqual([['2', { name: 'One', amount: 5 }], ['3', { name: 'Two' }]]);
    expect(write.skipped.map(({ row, columnKey }) => [row.id, columnKey])).toEqual([['3', 'amount']]);
    expect(write.readOnlyColumns).toEqual(['code']);
    expect(t.inRange()).toHaveLength(6);
    expect(t.onRowSave).not.toHaveBeenCalled();
    // The cell left as it was is marked, and says why once it is selected.
    await waitFor(() => expect(t.cell(2, 1).querySelector('[data-slot="cell-range-mark"]')).not.toBeNull());
    fireEvent.click(t.cell(2, 1));
    expect(await waitFor(() => document.querySelector('[data-testid="cell-readonly-reason"]')!)).toHaveTextContent(/can't go in this cell/);
  });
  it('fills a range with one value and says what falls outside the list', async () => {
    const t = renderTable();
    fireEvent.click(t.cell(0, 1));
    fireEvent.click(t.cell(2, 1), { shiftKey: true });
    await t.paste('7');
    expect(changesOf(t.saveRange.mock.calls[0][0])).toEqual([['1', { amount: 7 }], ['2', { amount: 7 }], ['3', { amount: 7 }]]);
    fireEvent.click(t.cell(3, 0));
    await t.paste('A\nB\nC');
    expect(t.saveRange.mock.calls[1][0]).toMatchObject({ rowsOutside: 2, columnsOutside: 0 });
  });
  it('clears a range with Backspace', async () => {
    const t = renderTable();
    fireEvent.click(t.cell(0, 0));
    t.key('ArrowDown', { shiftKey: true });
    await act(async () => { t.key('Backspace'); });
    expect(t.saveRange.mock.calls[0][0].kind).toBe('clear');
    expect(changesOf(t.saveRange.mock.calls[0][0])).toEqual([['1', { name: null }], ['2', { name: null }]]);
  });
  it('marks what the host could not write, and nothing when the reader called it off', async () => {
    const refused = renderTable(undefined, [{ row: ROWS[1], columnKey: 'name', reason: 'Locked' }]);
    fireEvent.click(refused.cell(0, 0));
    await refused.paste('One\nTwo');
    await waitFor(() => expect(refused.cell(1, 0).querySelector('[data-slot="cell-range-mark"]')).toHaveAttribute('aria-label', 'Locked'));
    expect(refused.cell(1, 0)).toHaveTextContent('Beta');
    cleanup();
    const cancelled = renderTable(undefined, null);
    fireEvent.click(cancelled.cell(0, 0));
    await cancelled.paste('One\nTwo');
    await waitFor(() => expect(cancelled.cell(0, 0)).toHaveTextContent('Alpha'));
    expect(cancelled.container.querySelector('[data-slot="cell-range-mark"]')).toBeNull();
  });
  it('waits for what decides a record\'s cells before it writes', async () => {
    let settle = () => {};
    const settled = new Promise<void>((resolve) => { settle = resolve; });
    let known = false;
    const t = renderTable((row) => (known ? (row.id === '1' ? { readOnlyReason: 'In approval' } : null) : { checking: { text: 'Checking', settled } }));
    fireEvent.click(t.cell(0, 0));
    await t.paste('One\nTwo');
    expect(t.saveRange).not.toHaveBeenCalled();
    known = true;
    await act(async () => { settle(); });
    await waitFor(() => expect(t.saveRange).toHaveBeenCalledTimes(1));
    expect(changesOf(t.saveRange.mock.calls[0][0])).toEqual([['2', { name: 'Two' }]]);
    expect(t.saveRange.mock.calls[0][0].skipped[0].reason).toBe('In approval');
  });
  it('one cell pasted into one cell is the cell\'s own save', async () => {
    const t = renderTable();
    fireEvent.click(t.cell(0, 0));
    await t.paste('Solo');
    await waitFor(() => expect(t.onRowSave).toHaveBeenCalledTimes(1));
    expect(t.saveRange).not.toHaveBeenCalled();
  });
});
