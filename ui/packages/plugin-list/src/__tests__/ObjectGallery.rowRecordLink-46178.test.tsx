/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46178 — a phone's card gallery whose host says where each card
 * leads (`rowRecordLink`): the card is titled by that record and opens it, and
 * its "⋮" opens the card's own. A card with none is titled by its own name.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RelatedRecordActionsProvider, type RowRecordLink } from '@object-ui/react';
import { ObjectGallery } from '../ObjectGallery';

const ROWS = [
  { id: 'l1', name: 'LINE-1', product: 'Steel plate', bill: { id: 'b1', name: 'PB-12' } },
  { id: 'l2', name: 'LINE-2', product: 'Paint', bill: null },
];
const FIELDS = {
  name: { type: 'text', label: 'Number' },
  product: { type: 'text', label: 'Product' },
  bill: { type: 'lookup', label: 'Bill', reference: 'bill' },
};
const hrefOf = (object: string, id: string | number) => `/apps/x/${object}/record/${id}`;
afterEach(cleanup);

async function mount(linked: boolean) {
  const open = vi.fn();
  const onRowClick = vi.fn();
  const dataSource = {
    find: vi.fn(async () => ({ data: ROWS })),
    getObjectSchema: vi.fn(async (name: string) => ({ name, nameField: 'name', fields: name === 'line' ? FIELDS : { name: { type: 'text' } } })),
  };
  const rowRecordLink = (row: any): RowRecordLink | null => (row.bill
    ? { field: 'bill', objectName: 'bill', recordId: row.bill.id, label: row.bill.name, hint: '', open: () => open(row.bill.id) }
    : null);
  render(
    <RelatedRecordActionsProvider value={{ resolve: () => ({}), recordHref: hrefOf, openRecord: vi.fn() }}>
      <ObjectGallery
        schema={{ type: 'object-gallery', objectName: 'line', data: ROWS, gallery: { titleField: 'product', visibleFields: ['product', 'bill', 'name'] } } as never}
        dataSource={dataSource as never}
        onRowClick={onRowClick as never}
        {...(linked ? { rowRecordLink } : {})}
      />
    </RelatedRecordActionsProvider>,
  );
  const headings = () => screen.getAllByRole('heading', { level: 3 }).map((el) => el.textContent);
  await waitFor(() => expect(headings()).toEqual(linked ? ['PB-12', 'LINE-2'] : ['Steel plate', 'Paint']));
  return { open, onRowClick, cards: screen.getAllByRole('listitem') };
}

describe('[#46178] ObjectGallery rowRecordLink', () => {
  it('titles, links and opens the record a card leads to, and does not repeat the title', async () => {
    const { open, onRowClick, cards } = await mount(true);
    expect(within(cards[0]).getAllByText('PB-12')).toHaveLength(1);
    expect(within(cards[0]).getByRole('link', { name: 'PB-12' }).getAttribute('href')).toBe(hrefOf('bill', 'b1'));
    fireEvent.click(cards[0]);
    expect(open).toHaveBeenCalledWith('b1');
    expect(within(cards[1]).getAllByText('LINE-2')).toHaveLength(1);
    fireEvent.click(cards[1]);
    expect(onRowClick.mock.calls.map(([row]) => row.id)).toEqual(['l2']);
  });

  it('the card\'s ⋮ opens its own record', async () => {
    const { open, onRowClick, cards } = await mount(true);
    await userEvent.click(within(cards[0]).getByRole('button', { name: 'Open menu' }));
    fireEvent.click(await screen.findByTestId('gallery-card-open'));
    expect(onRowClick.mock.calls.map(([row]) => row.id)).toEqual(['l1']);
    expect(open).not.toHaveBeenCalled();
  });

  it('without the prop a card has no ⋮ and opens itself (control)', async () => {
    const { onRowClick, cards } = await mount(false);
    expect(screen.queryByRole('button', { name: 'Open menu' })).toBeNull();
    fireEvent.click(cards[0]);
    expect(onRowClick.mock.calls.map(([row]) => row.id)).toEqual(['l1']);
  });

  it('a card with no name of its own that opens itself keeps the title every other list gives it', async () => {
    const rows = [
      { id: 'l1', product: { id: 'p1', name: 'Steel plate' }, bill: { id: 'b1', name: 'PB-12' }, qty: 4 },
      { id: 'l2', product: { id: 'p2', name: 'Paint' }, bill: null, qty: 5 },
    ];
    const fields = { product: { type: 'lookup', label: 'Product', reference: 'product' }, bill: FIELDS.bill, qty: { type: 'number', label: 'Qty' } };
    const dataSource = {
      find: vi.fn(async () => ({ data: rows })),
      getObjectSchema: vi.fn(async (name: string) => ({ name, fields: name === 'line' ? fields : { name: { type: 'text' } } })),
    };
    render(
      <ObjectGallery
        schema={{ type: 'object-gallery', objectName: 'line', data: rows, gallery: { titleField: 'product', visibleFields: ['product', 'bill', 'qty'] } } as never}
        dataSource={dataSource as never}
        onRowClick={vi.fn() as never}
        rowRecordLink={(row: any) => (row.bill
          ? { field: 'bill', objectName: 'bill', recordId: row.bill.id, label: row.bill.name, hint: '', open: vi.fn() }
          : null)}
      />,
    );
    await waitFor(() => expect(screen.getAllByRole('heading', { level: 3 }).map((el) => el.textContent)).toEqual(['PB-12', 'Paint']));
    const [first, second] = screen.getAllByRole('listitem');
    await waitFor(() => expect(first).toHaveTextContent('Steel plate'));
    // The title is not repeated below it.
    expect(within(second).getAllByText('Paint')).toHaveLength(1);
  });
});
