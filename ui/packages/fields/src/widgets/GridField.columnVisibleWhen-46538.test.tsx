/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A line grid column with a `visibleWhen` (objectstack#46538): one question for
 * the whole grid over the header (`parent`). FALSE takes the column out of the
 * grid and out of the column chooser; a value on any line, an unread header or
 * a predicate that cannot be evaluated keeps it.
 */
import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { GridFieldWidget } from './grid-field/GridFieldWidget';

afterEach(cleanup);

type Row = Record<string, unknown>;
const cel = (source: string) => ({ dialect: 'cel' as const, source });
const SHELF = { name: 'shelf', label: 'Shelf', type: 'text' as const, visibleWhen: cel('parent.has_shelves == true') };
const ITEM = { name: 'item', label: 'Item', type: 'text' as const };
const WITH = { has_shelves: true };
const WITHOUT = { has_shelves: false };

interface Setup {
  columns?: Row[];
  rows?: Row[];
  parent?: Row;
  field?: Row;
  /** The grid and the button beside it stand in one dialog, as in a create form. */
  inDialog?: boolean;
  [prop: string]: unknown;
}

function mount({ columns = [ITEM, SHELF], rows = [{ id: 'l1', item: 'Bolt' }], parent = WITHOUT, field, inDialog, ...props }: Setup = {}) {
  let api: { setParent: (next: Row | undefined) => void; rows: () => Row[] };
  function Host() {
    const [value, setValue] = React.useState(rows);
    const [header, setHeader] = React.useState<Row | undefined>(parent);
    api = { setParent: setHeader, rows: () => value };
    return (
      <>
        <div role={inDialog ? 'dialog' : undefined}>
          <GridFieldWidget
            value={value}
            onChange={setValue}
            contextRecord={header}
            field={{ name: 'lines', type: 'grid', columns, ...field } as never}
            {...props}
          />
          <button type="button">outside</button>
        </div>
        <div role="dialog"><button type="button">in a dialog</button></div>
      </>
    );
  }
  render(<Host />);
  return {
    rows: () => api.rows(),
    header: (next: Row | undefined) => React.act(() => api.setParent(next)),
  };
}
const headers = () => [...document.querySelectorAll('thead th')].map((th) => th.textContent).filter((text) => text && text !== '#');
const cells = (label: string) => screen.queryAllByLabelText(label) as HTMLInputElement[];

describe('a column whose visibleWhen reads the header', () => {
  it('is in the grid while the predicate is TRUE and follows the header at once', () => {
    const grid = mount();
    expect(headers()).toEqual(['Item']);
    grid.header(WITH);
    expect(headers()).toEqual(['Item', 'Shelf']);
    grid.header(WITHOUT);
    expect(headers()).toEqual(['Item']);
  });

  it('takes the shorthand string the spec takes', () => {
    mount({ columns: [ITEM, { ...SHELF, visibleWhen: 'parent.has_shelves' }] });
    expect(headers()).toEqual(['Item']);
  });

  it('is decided the same way in the read-only table and in list mode', () => {
    mount({ readonly: true });
    expect(headers()).toEqual(['Item']);
    cleanup();
    mount({ readonly: true, parent: WITH });
    expect(headers()).toEqual(['Item', 'Shelf']);
    cleanup();
    mount({ displayMode: 'list' });
    expect(headers()).toEqual(['Item']);
  });
});

describe('unknown is not hidden', () => {
  it.each([
    ['no header', undefined],
    ['a header not read yet', {}],
    ['a header that lacks the field', { status: 'draft' }],
  ])('shows the column with %s', (_name, parent) => {
    const grid = mount();
    expect(headers()).toEqual(['Item']);
    grid.header(parent);
    expect(headers()).toEqual(['Item', 'Shelf']);
  });

  it('does not ask a header that has not been read, though the predicate would answer FALSE', () => {
    const grid = mount({ columns: [ITEM, { ...SHELF, visibleWhen: cel('has(parent.has_shelves)') }], parent: {} });
    expect(headers()).toEqual(['Item', 'Shelf']);
    grid.header({ status: 'draft' });
    expect(headers()).toEqual(['Item']);
  });

  it('shows the column when the predicate reads a root the grid does not bind', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mount({ columns: [ITEM, { ...SHELF, visibleWhen: cel('current_user.id == "u1"') }] });
    expect(headers()).toEqual(['Item', 'Shelf']);
    vi.restoreAllMocks();
  });
});

describe('a line that holds a value', () => {
  it('keeps the column in view, also when the header changes afterwards, and nothing is cleared', () => {
    const grid = mount({ rows: [{ id: 'l1', item: 'Bolt' }, { id: 'l2', item: 'Nut', shelf: 'A-1' }] });
    expect(headers()).toEqual(['Item', 'Shelf']);
    expect(cells('Shelf').map((c) => c.value)).toEqual(['', 'A-1']);
    grid.header(WITH);
    grid.header(WITHOUT);
    expect(headers()).toEqual(['Item', 'Shelf']);
    expect(grid.rows()[1]!.shelf).toBe('A-1');
  });

  it.each([
    ['an unticked box', 'boolean', false, false],
    ['a ticked box', 'boolean', true, true],
    ['an empty list', 'tags', [], false],
    ['zero', 'number', 0, true],
  ])('%s: a %s cell holding %j', (_name, type, value, shown) => {
    mount({ readonly: true, columns: [ITEM, { ...SHELF, type }], rows: [{ id: 'l1', shelf: value }] });
    expect(headers().includes('Shelf')).toBe(shown);
  });

  it('stays while the person empties its last cell, and leaves with them', () => {
    mount({ rows: [{ id: 'l1', item: 'Bolt', shelf: 'A-1' }] });
    const cell = cells('Shelf')[0]!;
    React.act(() => cell.focus());
    fireEvent.change(cell, { target: { value: '' } });
    expect(cells('Shelf')[0]).toBe(cell);
    fireEvent.change(cell, { target: { value: 'B-2' } });
    fireEvent.change(cell, { target: { value: '' } });
    expect(document.activeElement).toBe(cell);
    React.act(() => cells('Item')[0]!.focus());
    expect(headers()).toEqual(['Item']);
  });

  it.each([
    ['the window loses the focus', (cell: HTMLElement) => fireEvent.blur(cell), true],
    ['a dialog the cell opened takes it', () => screen.getByText('in a dialog').focus(), true],
    ['a field outside the grid takes it', () => screen.getByText('outside').focus(), false],
  ])('emptied, then %s', (_name, leave, stays) => {
    mount({ rows: [{ id: 'l1', item: 'Bolt', shelf: 'A-1' }] });
    const cell = cells('Shelf')[0]!;
    React.act(() => cell.focus());
    fireEvent.change(cell, { target: { value: '' } });
    React.act(() => { leave(cell); });
    expect(cells('Shelf')).toHaveLength(stays ? 1 : 0);
  });

  it('leaves with the person when the grid itself stands in a dialog', () => {
    mount({ rows: [{ id: 'l1', item: 'Bolt', shelf: 'A-1' }], inDialog: true });
    const cell = cells('Shelf')[0]!;
    React.act(() => cell.focus());
    fireEvent.change(cell, { target: { value: '' } });
    React.act(() => screen.getByText('outside').focus());
    expect(headers()).toEqual(['Item']);
  });

  it('keeps the column when the value was typed into an `expr` the grid does not work out', () => {
    const grid = mount({
      columns: [ITEM, { name: 'fee', label: 'Fee', type: 'number', expr: 'qty * 2', visibleWhen: SHELF.visibleWhen }],
      parent: WITH,
    });
    fireEvent.change(cells('Fee')[0]!, { target: { value: '7' } });
    grid.header(WITHOUT);
    expect(headers()).toEqual(['Item', 'Fee']);
    expect(cells('Fee')[0]!.value).toBe('7');
  });

  it('is not held by a value the grid works out itself, and the value is still worked out', () => {
    const grid = mount({
      columns: [
        { name: 'qty', label: 'Qty', type: 'number' },
        { name: 'double', label: 'Double', type: 'number', computed: true, expr: 'qty * 2', visibleWhen: SHELF.visibleWhen },
      ],
      rows: [{ id: 'l1', qty: 2, double: 4 }],
    });
    expect(headers()).toEqual(['Qty']);
    fireEvent.change(cells('Qty')[0]!, { target: { value: '5' } });
    expect(grid.rows()[0]!.double).toBe(10);
  });
});

describe('while the column is away', () => {
  it('flags no cell as required, and flags it again once the column is there', () => {
    const grid = mount({ columns: [ITEM, { ...SHELF, required: true }], newRowRequiredShown: true });
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0);
    grid.header(WITH);
    expect(cells('Shelf')[0]!.getAttribute('aria-invalid')).toBe('true');
  });

  it('is not offered in the column chooser; there, defaultHidden still starts it in the chooser', () => {
    const grid = mount({ columns: [ITEM, { ...SHELF, defaultHidden: true }] });
    expect(screen.queryByTestId('line-items-columns')).toBeNull();
    grid.header(WITH);
    expect(headers()).toEqual(['Item']);
    fireEvent.click(screen.getByTestId('line-items-columns'));
    fireEvent.click(screen.getByLabelText('Shelf'));
    expect(headers()).toEqual(['Item', 'Shelf']);
    expect(within(screen.getByTestId('line-items-columns')).getByText('+1')).toBeTruthy();
  });

  it('counts only the columns the chooser offers', () => {
    const NOTE = { name: 'note', label: 'Note', type: 'text' as const, defaultHidden: true };
    const grid = mount({ columns: [ITEM, NOTE, { ...SHELF, defaultHidden: true }], parent: WITH });
    fireEvent.click(screen.getByTestId('line-items-columns'));
    fireEvent.click(screen.getByLabelText('Note'));
    fireEvent.click(screen.getByLabelText('Shelf'));
    expect(within(screen.getByTestId('line-items-columns')).getByText('+2')).toBeTruthy();
    grid.header(WITHOUT);
    expect(within(screen.getByTestId('line-items-columns')).getByText('+1')).toBeTruthy();
  });

  it('still totals its lines, under no column', () => {
    mount({
      columns: [ITEM, { name: 'fee', label: 'Fee', type: 'number', computed: true, expr: 'qty * 2', visibleWhen: SHELF.visibleWhen }],
      rows: [{ id: 'l1', qty: 3, fee: 6 }],
      field: { totalField: 'fee' },
    });
    expect(headers()).toEqual(['Item']);
    expect(screen.getByTestId('line-items-total').textContent).toBe('6');
  });
});

describe('a header change', () => {
  /** Lines whose `item` counts its reads: a line that is drawn again reads it. */
  function countedLines() {
    const reads = new Set<string>();
    const rows = ['l1', 'l2', 'l3'].map((id) => Object.defineProperty({ id } as Row, 'item', {
      get: () => { reads.add(id); return 'Bolt'; },
    }));
    return { rows, reads };
  }

  it.each([
    ['no line when no column has a cell rule', {}, 0],
    ['every line when a column has one', { readonlyWhen: cel('parent.has_shelves == true') }, 3],
  ])('draws again %s', (_name, rule, drawn) => {
    const { rows, reads } = countedLines();
    const grid = mount({ columns: [{ ...ITEM, ...rule }], rows });
    expect(reads.size).toBe(3);
    reads.clear();
    grid.header(WITH);
    expect(reads.size).toBe(drawn);
  });
});
