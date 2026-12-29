/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45360 — a line's amount before the save, where its expression is
 * more than arithmetic. Over the line's own fields the grid works it out as the
 * server stores it. Where it reads more than the line (a linked record), the
 * amount stands until what it reads changes; then the cell is blank and the
 * total says that such a line is added at the save.
 */
import { describe, it, expect, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { ExpressionEngine } from '@objectstack/formula';
import { computeRow, GridField, preloadGridField, totalAwaitsSave, type GridColumn } from './GridField';
import * as packageEntry from '../index';

afterEach(cleanup);
await preloadGridField();

const DRAWN: GridColumn[] = [
  { name: 'item', label: 'Item', type: 'text' },
  { name: 'quantity', label: 'Quantity', type: 'number' },
  { name: 'price', label: 'Price', type: 'number' },
];
const amountOf = (expr: string, over: Partial<GridColumn> = {}): GridColumn =>
  ({ name: 'amount', label: 'Amount', type: 'number', computed: true, expr, ...over });
const ROUNDED = 'double(round(record.quantity * record.price * 100)) / 100';
const LINKED = 'record.quantity * record.product.price';

/** What the server stores: the engine over the row, `null` for a fault (objectql `applyFormulaPlan`). */
const serverStores = (expr: string, record: Record<string, unknown>) => {
  const answer = ExpressionEngine.evaluate({ dialect: 'cel', source: expr }, { now: new Date(), record });
  return answer.ok ? answer.value : null;
};

describe('computeRow gives the amount the server stores (objectstack#45360)', () => {
  const rows = [
    { quantity: 3, price: 25.555 },
    { quantity: 0, price: 25 },
    { quantity: null, price: 25 },
    { quantity: 3, price: null },
    { price: 25 },
  ];
  it.each([
    'record.quantity * record.price',
    'record.quantity * record.price * (1 - 0.1)',
    ROUNDED,
    'round(record.quantity * record.price)',
    'record.quantity == null ? 0.0 : record.quantity * record.price',
    'coalesce(record.quantity, 1) * record.price',
    'record.quantity > 2 ? record.price : 0',
  ])('%s, a blank operand included', (expr) => {
    const columns = [...DRAWN, amountOf(expr)];
    for (const row of rows) expect(computeRow(columns, row).amount, JSON.stringify(row)).toBe(serverStores(expr, row));
  });

  it('reads a cleared cell as the blank the server stores', () => {
    const columns = [...DRAWN, amountOf('coalesce(record.quantity, 1) * record.price')];
    expect(computeRow(columns, { quantity: '', price: '25' }).amount).toBe(25);
  });

  it('rounds to the column scale, or to the minor unit of its currency', () => {
    const row = { quantity: 3, price: 1.2345 };
    const expr = 'coalesce(record.quantity, 0) * record.price';
    expect(computeRow([amountOf(expr, { scale: 1 })], row).amount).toBe(3.7);
    expect(computeRow([amountOf(expr, { type: 'currency' })], row, 'KWD').amount).toBe(3.704);
  });

  it('works an amount out after the computed column a function reads', () => {
    const net: GridColumn = { name: 'net', label: 'Net', type: 'number', computed: true, expr: 'record.quantity * record.price' };
    expect(computeRow([amountOf('round(record.net)'), net], { quantity: 3, price: 1.5 })).toMatchObject({ net: 4.5, amount: 5 });
  });
});

describe('an amount only the save knows', () => {
  const columns = [...DRAWN, amountOf(LINKED)];
  const stored = { id: 'L1', item: 'Bolt', quantity: 2, product: 'p1', amount: 50 };

  it.each([
    ['a linked record', LINKED],
    ['the day', 'record.quantity * double(today().getFullYear())'],
    ['the person', 'current_user.id == "u1" ? record.quantity : 0'],
    ['an option label', 'label(record.product) == "A" ? record.quantity : 0'],
  ])('stands until the line changes what it reads: %s', (_name, expr) => {
    const cols = [...DRAWN, amountOf(expr)];
    const renamed = computeRow(cols, { ...stored, item: 'Nut' }, undefined, undefined, undefined, stored);
    expect(renamed.amount).toBe(50);
    expect(totalAwaitsSave([renamed], 'amount')).toBe(false);
    const edited = computeRow(cols, { ...renamed, quantity: 4 }, undefined, undefined, undefined, renamed);
    expect(edited.amount).toBeNull();
    expect(totalAwaitsSave([edited], 'amount')).toBe(true);
    // The next edit of another cell does not bring the old amount back.
    const again = computeRow(cols, { ...edited, item: 'Bolt' }, undefined, undefined, undefined, edited);
    expect(again.amount).toBeNull();
    expect(totalAwaitsSave([again], 'amount')).toBe(true);
  });

  // The server binds a line's fields under `record` alone, so the grid does not answer for it.
  it('is one whose function call names a cell without `record.`', () => {
    const cols = [...DRAWN, amountOf('round(quantity * price)')];
    const line = { ...stored, price: 25 };
    expect(computeRow(cols, { ...line, item: 'Nut' }, undefined, undefined, undefined, line).amount).toBe(stored.amount);
    const edited = computeRow(cols, { ...line, quantity: 4 }, undefined, undefined, undefined, line);
    expect(edited.amount).toBeNull();
    expect(totalAwaitsSave([edited], 'amount')).toBe(true);
  });

  it('is told by the package entry too', () => {
    expect(packageEntry.totalAwaitsSave).toBe(totalAwaitsSave);
  });

  it('carries to an amount that reads it', () => {
    const cols = [...DRAWN, { ...amountOf(LINKED), name: 'net' }, amountOf('record.net * 2')];
    const line = { ...stored, net: 25 };
    const edited = computeRow(cols, { ...line, quantity: 4 }, undefined, undefined, undefined, line);
    expect(edited).toMatchObject({ net: null, amount: null });
    expect(totalAwaitsSave([edited], 'amount')).toBe(true);
  });

  it('never reaches a payload', () => {
    const edited = computeRow(columns, { ...stored, quantity: 4 }, undefined, undefined, undefined, stored);
    expect(Object.keys(edited)).toEqual(Object.keys(stored));
    expect(JSON.parse(JSON.stringify(edited))).toEqual({ ...stored, quantity: 4, amount: null });
  });

  it('CONTROL: a blank operand of an amount the line decides is not waited for', () => {
    const cols = [...DRAWN, amountOf(ROUNDED)];
    const edited = computeRow(cols, { ...stored, price: 25, quantity: null }, undefined, undefined, undefined, stored);
    expect(edited.amount).toBeNull();
    expect(totalAwaitsSave([edited], 'amount')).toBe(false);
  });
});

describe('the grid', () => {
  function Host({ start, ...rest }: { start: any[] } & Record<string, unknown>) {
    const [rows, setRows] = React.useState(start);
    return <GridField value={rows} onChange={(next: any) => setRows(next)} {...(rest as any)} />;
  }
  const lines = () => [
    { id: 'L1', item: 'Bolt', quantity: 2, price: 25, product: 'p1', amount: 50 },
    { id: 'L2', item: 'Nut', quantity: 1, price: 20, product: 'p2', amount: 20 },
  ];
  const total = () => screen.getByTestId('line-items-total').textContent;
  const note = () => screen.queryByTestId('line-items-total-awaits-save');
  const type = (label: string, line: number, value: string) =>
    fireEvent.change(screen.getAllByLabelText(label)[line], { target: { value } });

  it.each([
    ['drawn', { field: { columns: [...DRAWN, amountOf(ROUNDED)], totalField: 'amount' } }],
    ['not drawn', { field: { columns: DRAWN, totalField: 'amount' }, offGridColumns: [amountOf(ROUNDED)] }],
  ])('a %s amount with a function follows the edit and a new line, and so does the total', (_name, props) => {
    render(<Host start={lines()} {...props} />);
    type('Quantity', 0, '4');
    expect(total()).toBe('120');
    fireEvent.click(screen.getByTestId('line-items-add'));
    type('Quantity', 2, '3');
    type('Price', 2, '10');
    expect(total()).toBe('150');
    expect(note()).toBeNull();
  });

  it.each([
    ['drawn', { field: { columns: [...DRAWN, amountOf(LINKED)], totalField: 'amount' } }],
    ['not drawn', { field: { columns: DRAWN, totalField: 'amount' }, offGridColumns: [amountOf(LINKED)] }],
  ])('a %s amount over a linked record leaves the total, which says so', (_name, props) => {
    render(<Host start={lines()} {...props} />);
    type('Item', 0, 'Washer');
    expect(total()).toBe('70');
    expect(note()).toBeNull();
    type('Quantity', 0, '4');
    expect(total()).toBe('20');
    expect(note()).toHaveTextContent('Lines without an amount are added to the total when you save');
    fireEvent.click(screen.getByTestId('line-items-remove-0'));
    expect(note()).toBeNull();
  });

  it('a line Add just started says nothing yet', () => {
    render(<Host start={lines()} newRowValues={{ quantity: 1 }} field={{ columns: [...DRAWN, amountOf(LINKED)], totalField: 'amount' }} />);
    fireEvent.click(screen.getByTestId('line-items-add'));
    expect(note()).toBeNull();
    type('Quantity', 2, '3');
    expect(note()).toBeInTheDocument();
  });
});
