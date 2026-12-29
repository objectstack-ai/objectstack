/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46040 — a select cell offers on each line what the line's form
 * offers, and an edit of the parent empties the choices that no longer fit,
 * those with no column included.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { GridField, preloadGridField, type GridColumn } from './GridField';

afterEach(cleanup);
await preloadGridField();

const fits = (value: string, product: string) => ({ value, label: value.toUpperCase(), visibleWhen: `record.product == '${product}'` });
const PRODUCT: GridColumn = { name: 'product', label: 'Product', type: 'select', options: [{ value: 'bolt', label: 'Bolt' }, { value: 'nut', label: 'Nut' }] };
const PACK = {
  name: 'pack', label: 'Pack', type: 'select', dependsOn: ['product'], dependsOnLabels: { product: 'Product' },
  options: [fits('bolt-box', 'bolt'), fits('nut-bag', 'nut')],
} as unknown as GridColumn;

function setup(line: Record<string, unknown>, columns: GridColumn[], rest: Record<string, unknown> = {}) {
  const saved = vi.fn();
  function Host() {
    const [rows, setRows] = React.useState<any[]>([line]);
    return <GridField value={rows} onChange={(next: any) => { saved(next); setRows(next); }} {...({ field: { columns }, ...rest } as any)} />;
  }
  render(<Host />);
  return { line: () => saved.mock.lastCall?.[0][0] };
}
const cell = (name: string) => screen.getByRole('combobox', { name });
const offered = () => within(screen.getByTestId('line-items-select-panel')).queryAllByRole('option').map((o) => o.textContent);
const choose = (name: string, option: string) => {
  fireEvent.click(cell(name));
  fireEvent.click(within(screen.getByTestId('line-items-select-panel')).getByRole('option', { name: option }));
};

describe('a select cell with dependsOn', () => {
  it('offers what fits the line, and is emptied when the parent changes', () => {
    const { line } = setup({ id: 'L1', product: 'bolt', pack: 'bolt-box' }, [PRODUCT, PACK]);
    fireEvent.click(cell('Pack'));
    expect(offered()).toEqual(['BOLT-BOX']);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    choose('Product', 'Nut');
    expect(line()).toMatchObject({ product: 'nut', pack: null });
    fireEvent.click(cell('Pack'));
    expect(offered()).toEqual(['NUT-BAG']);
  });

  it('asks for the parent first, and keeps showing the value the line holds', () => {
    setup({ id: 'L1', product: null, pack: 'bolt-box' }, [PRODUCT, PACK]);
    expect(cell('Pack')).toHaveTextContent('BOLT-BOX');
    fireEvent.click(cell('Pack'));
    expect(offered()).toEqual([]);
    expect(screen.getByTestId('line-items-select-empty')).toHaveTextContent('Product');
  });

  it('a stored value that does not fit shows its word and is not offered', () => {
    setup({ id: 'L1', product: 'nut', pack: 'bolt-box' }, [PRODUCT, PACK]);
    expect(cell('Pack')).toHaveTextContent('BOLT-BOX');
    fireEvent.click(cell('Pack'));
    expect(offered()).toEqual(['NUT-BAG']);
  });

  it('a multi-select offers and keeps what fits', () => {
    const tags = { ...PACK, name: 'extras', label: 'Extras', type: 'multiselect', options: [...PACK.options!, { value: 'gift', label: 'Gift' }] } as GridColumn;
    const { line } = setup({ id: 'L1', product: 'bolt', extras: ['bolt-box', 'gift'] }, [PRODUCT, tags]);
    choose('Product', 'Nut');
    expect(line()).toMatchObject({ extras: ['gift'] });
    fireEvent.click(screen.getByLabelText('Extras'));
    const panel = screen.getByTestId('line-items-multiselect-panel');
    expect(within(panel).queryByText('BOLT-BOX')).toBeNull();
    expect(within(panel).getByText('NUT-BAG')).toBeInTheDocument();
  });
});

describe('a dependent field with no column', () => {
  const PRICE = { name: 'special_price', type: 'lookup', reference: 'price', dependsOn: ['product'] } as unknown as GridColumn;
  const stored = { id: 'L1', product: 'bolt', pack: 'bolt-box', special_price: 'sp1' };

  it('is emptied when its parent changes', () => {
    const { line } = setup(stored, [PRODUCT], { offGridColumns: [PRICE, PACK] });
    choose('Product', 'Nut');
    expect(line()).toEqual({ id: 'L1', product: 'nut', pack: null, special_price: null });
  });

  it('stays where the person may not write it', () => {
    const fieldAccess = { mayWrite: (name: string) => name !== 'special_price', serverComputes: () => false };
    const { line } = setup(stored, [PRODUCT], { offGridColumns: [PRICE], fieldAccess });
    choose('Product', 'Nut');
    expect(line()).toMatchObject({ product: 'nut', special_price: 'sp1' });
  });
});
