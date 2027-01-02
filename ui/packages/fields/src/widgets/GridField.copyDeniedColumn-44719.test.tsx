/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44719, objectstack#45309: a copy of a line does not take the value
 * of a field this person may not write on a new line, whether or not a column
 * draws it. The save leaves such a field out, so the copy would show a price and
 * an amount the line does not get.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LineItemsField, preloadGridField, type LineFieldAccess } from './GridField';

// At module level, not in a hook: on a busy machine the first load outlasts the hook timeout.
await preloadGridField();
afterEach(cleanup);

const LINE = { id: 'l1', item: 'Desk', qty: 2, price: 25, discount: 9, amount: 50 };
const AMOUNT = { name: 'amount', type: 'number', computed: true, expr: 'qty * price' };
const without = (names: string[], serverComputes: string[] = []): LineFieldAccess => ({
  mayWrite: (name) => !names.includes(name),
  serverComputes: (name) => serverComputes.includes(name),
});

function copyOf(fieldAccess: LineFieldAccess, { drawn = ['item', 'qty', 'price', 'discount'], amount = {}, ...props }: Record<string, any> = {}) {
  const onChange = vi.fn();
  const columns = [...drawn.map((name: string) => ({ name, type: name === 'item' ? 'text' : 'number' })), ...(amount ? [{ ...AMOUNT, ...amount }] : [])];
  render(<LineItemsField {...({ value: [LINE], onChange, newRowValues: { discount: 5 }, field: { columns }, fieldAccess, ...props } as any)} />);
  fireEvent.click(screen.getByTestId('line-items-duplicate-0'));
  return onChange.mock.calls[0][0][1];
}

describe('a copy of a line and a field the person may not write', () => {
  it('holds there what a new line holds, and works its computed cells out again', () => {
    expect(copyOf(without(['price', 'discount']))).toEqual({ item: 'Desk', qty: 2, price: null, discount: 5, amount: null });
  });

  it('works a computed cell out again behind the column chooser too: the footer total reads it', () => {
    expect(copyOf(without(['price']), { amount: { defaultHidden: true } })).toMatchObject({ price: null, amount: null });
  });

  it('leaves a field that has no column behind too', () => {
    expect(copyOf(without(['price', 'discount']), { drawn: ['item', 'qty'] })).toEqual({ item: 'Desk', qty: 2, price: null, discount: 5, amount: null });
  });

  it('starts a refused computed cell blank, and keeps one the server works out', () => {
    expect(copyOf(without(['amount']))).toMatchObject({ price: 25, amount: null });
    cleanup();
    expect(copyOf(without(['amount'], ['amount']))).toMatchObject({ price: 25, amount: 50 });
  });

  it('does not keep an undrawn amount only the server can work out over a price it left behind', () => {
    const offGridColumns = [{ ...AMOUNT, expr: 'round(qty * price)' }];
    expect(copyOf(without(['price'], ['amount']), { amount: null, offGridColumns })).toMatchObject({ price: null, amount: null });
    cleanup();
    expect(copyOf(without([]), { amount: null, offGridColumns })).toMatchObject({ price: 25, amount: 50 });
  });

  it('asks the right to create, not the right to edit', () => {
    const createOnly: LineFieldAccess = { mayWrite: (_name, line) => line === 'new', serverComputes: () => false };
    expect(copyOf(createOnly)).toEqual({ item: 'Desk', qty: 2, price: 25, discount: 9, amount: 50 });
  });

  it('starts a field its author keeps out of copies as a new line does, but for the number that holds the place', () => {
    const access = { ...without([]), leftOutOfCopy: (name: string) => ['discount', 'price', 'place'].includes(name) };
    const line = { ...LINE, place: 10 };
    const columns = [...['item', 'qty', 'price', 'discount', 'place'].map((name) => ({ name, type: name === 'item' ? 'text' : 'number' })), AMOUNT];
    expect(copyOf(access, { value: [line, { ...line, id: 'l2', place: 20 }], field: { columns, sortField: 'place' } }))
      .toEqual({ item: 'Desk', qty: 2, price: null, discount: 5, amount: null, place: 15 });
  });

  it('CONTROL: a person who may write them gets the whole line', () => {
    expect(copyOf(without([]))).toEqual({ item: 'Desk', qty: 2, price: 25, discount: 9, amount: 50 });
  });
});
