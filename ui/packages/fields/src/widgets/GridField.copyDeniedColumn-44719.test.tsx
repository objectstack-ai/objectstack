/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44719: a copy of a line does not take the value of a column this
 * person may not write. The save leaves such a field out, so the copy would
 * show a price and an amount the line does not get.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LineItemsField, preloadGridField } from './GridField';

beforeAll(async () => { await preloadGridField(); });
afterEach(cleanup);

const LINE = { id: 'l1', item: 'Desk', qty: 2, price: 25, discount: 9, amount: 50 };
const copyOf = (denied: string[], amount = {}) => {
  const onChange = vi.fn();
  const column = (name: string, rest = {}) =>
    ({ name, type: 'number', ...rest, ...(denied.includes(name) ? { readonlyWhen: 'true', writeDenied: true } : {}) });
  const columns = [column('item', { type: 'text' }), column('qty'), column('price'), column('discount'), column('amount', { computed: true, expr: 'qty * price', ...amount })];
  render(<LineItemsField {...({ value: [LINE], onChange, newRowValues: { discount: 5 }, field: { columns } } as any)} />);
  fireEvent.click(screen.getByTestId('line-items-duplicate-0'));
  return onChange.mock.calls[0][0][1];
};

describe('a copy of a line and a column the person may not write (objectstack#44719)', () => {
  it('holds there what a new line holds, and works its computed cells out again', () => {
    expect(copyOf(['price', 'discount'])).toEqual({ item: 'Desk', qty: 2, price: null, discount: 5, amount: null });
  });

  it('works a computed cell out again behind the column chooser too: the footer total reads it', () => {
    expect(copyOf(['price'], { defaultHidden: true })).toMatchObject({ price: null, amount: null });
  });

  it('CONTROL: a person who may write them gets the whole line', () => {
    expect(copyOf([])).toEqual({ item: 'Desk', qty: 2, price: 25, discount: 9, amount: 50 });
  });
});
