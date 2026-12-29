/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45310: a cell this person may not write says why it is grey, on
 * the cell (hover, screen reader) and in one line under the grid (a phone). A
 * column nobody fills in the grid says nothing.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { GridFieldWidget as GridField } from './grid-field/GridFieldWidget';
import type { LineFieldAccess } from './GridField';

type Row = Record<string, unknown>;

const REASON = "You don't have permission to edit this field.";
const COLUMNS = [
  { name: 'item', label: 'Item', type: 'text' },
  { name: 'quantity', label: 'Quantity', type: 'number' },
  { name: 'unit_price', label: 'Unit price', type: 'currency', required: true },
  { name: 'discount', label: 'Discount', type: 'percent' },
  { name: 'amount', label: 'Amount', type: 'currency', computed: 'quantity * unit_price' },
];
const LINE = { item: 'Lamp', quantity: 2, unit_price: null, discount: null };

const without = (names: string[], serverComputes: string[] = []): LineFieldAccess => ({
  mayWrite: (name) => !names.includes(name),
  serverComputes: (name) => serverComputes.includes(name),
});

function mount(fieldAccess: LineFieldAccess | undefined, props: Row = {}, columns: Row[] = COLUMNS, rows: Row[] = [LINE]) {
  return render(
    <GridField value={rows} onChange={() => {}} fieldAccess={fieldAccess} field={{ columns } as never} {...props} />,
  );
}

const cell = (name: string, line = 0) =>
  document.querySelector(`[data-grid-cell="${line}:${name}"]`) as HTMLTableCellElement;
/** The columns whose cell on a line gives the reason, on hover and as text. */
const explained = (line = 0) =>
  COLUMNS.map((c) => c.name).filter((name) => {
    const said = [cell(name, line).title === REASON, cell(name, line).textContent?.includes(REASON) ?? false];
    expect(said[0], name).toBe(said[1]);
    return said[0];
  });
const note = () => screen.queryByTestId('line-items-refused-columns')?.textContent ?? null;

describe('a line cell the person may not write says why (objectstack#45310)', () => {
  it('on the cell and in one line under the grid', () => {
    mount(without(['unit_price']));
    expect((screen.getByLabelText('Unit price') as HTMLInputElement).disabled).toBe(true);
    expect(explained()).toEqual(['unit_price']);
    expect(note()).toContain('Unit price');
    expect(note()).not.toContain('Item');
  });

  it('names each refused column once, however many lines there are', () => {
    mount(without(['unit_price', 'discount']), {}, COLUMNS, [LINE, LINE]);
    expect(explained(1)).toEqual(['unit_price', 'discount']);
    expect(note()).toContain('Unit price, Discount');
  });

  it('gives the reason, not "is required", on a required cell the person cannot fill', () => {
    mount(without(['unit_price']), {}, COLUMNS, [{ id: 'l1', ...LINE }]);
    expect(cell('unit_price').title).toBe(REASON);
  });

  it('asks the right of the line itself: refused on a stored line, open on a new one', () => {
    const createOnly: LineFieldAccess = {
      mayWrite: (name, line) => name !== 'unit_price' || line === 'new',
      serverComputes: () => false,
    };
    mount(createOnly, {}, COLUMNS, [{ id: 'l1', ...LINE }, LINE]);
    expect([explained(0), explained(1)]).toEqual([['unit_price'], []]);
  });

  it('says one sentence when nothing on the lines is theirs to fill', () => {
    mount({ mayWrite: () => false, serverComputes: () => false });
    expect(explained()).toEqual(['item', 'quantity', 'unit_price', 'discount']);
    expect(note()).not.toContain('Unit price');
    expect(note()).toContain('these records');
  });

  it.each<[string, LineFieldAccess | undefined, Row, Row[]]>([
    ['every field is written', without([]), {}, COLUMNS],
    ['no host says who edits', undefined, {}, COLUMNS],
    ['the column is computed', without(['amount']), {}, COLUMNS],
    ['the server works the field out for everyone', without(['unit_price'], ['unit_price']), {}, COLUMNS],
    ['the column is locked for everyone', without(['unit_price']), {}, COLUMNS.map((c) => (c.name === 'unit_price' ? { ...c, uiReadonly: true } : c))],
    ['the whole grid is only read', without(['unit_price']), { displayMode: 'list' }, COLUMNS],
  ])('says nothing when %s', (_what, access, props, columns) => {
    mount(access, props, columns);
    expect(explained()).toEqual([]);
    expect(note()).toBeNull();
  });
});
