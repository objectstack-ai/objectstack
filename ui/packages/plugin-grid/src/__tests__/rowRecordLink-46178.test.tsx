/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46178 — a grid whose host says where each row leads
 * (`rowRecordLink`): the first column and the phone card open that record, the
 * card is titled by it, and every row's "⋮" offers Open, the row's own record,
 * also where nothing else is offered. A row the host answers `null` for, and
 * every grid without the prop, is as before.
 */

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import React from 'react';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, RelatedRecordActionsProvider, SchemaRendererProvider, type RowRecordLink } from '@object-ui/react';
import { ObjectGrid } from '../ObjectGrid';

// Edit and Delete ask the server about each row; there is none here, so every
// question is answered "not known", for the whole file.
vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));

beforeAll(() => {
  registerAllFields();
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn() as unknown as Element['scrollIntoView'];
});

const ORIGINAL_INNER_WIDTH = window.innerWidth;
const setWidth = (px: number) => Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: px });
afterEach(() => { cleanup(); setWidth(ORIGINAL_INNER_WIDTH); });

const ROWS = [
  { id: 'l1', name: 'LINE-1', product: 'Steel plate', bill: { id: 'b1', name: 'PB-12' }, qty: 4 },
  { id: 'l2', name: 'LINE-2', product: 'Paint', bill: null, qty: 5 },
];
const FIELDS = {
  name: { type: 'text', label: 'Number' },
  product: { type: 'text', label: 'Product' },
  bill: { type: 'lookup', label: 'Bill', reference: 'bill' },
  qty: { type: 'number', label: 'Qty' },
};
const hrefOf = (object: string, id: string | number) => `/apps/x/${object}/record/${id}`;

function mount({ columns = ['bill', 'product', 'qty'], linked = true, edit = false, nameField = 'name', props = {} }: { columns?: string[]; linked?: boolean; edit?: boolean; nameField?: string | null; props?: Record<string, unknown> } = {}) {
  const open = vi.fn();
  const onRowClick = vi.fn();
  // `nameField: null`: a child nothing names, whose first shown column titles its card.
  const { name: _name, ...unnamed } = FIELDS;
  const dataSource: any = { getObjectSchema: async (name: string) => (nameField ? { name, nameField, fields: FIELDS } : { name, fields: unnamed }) };
  const rowRecordLink = (row: any): RowRecordLink | null => (row.bill
    ? { field: 'bill', objectName: 'bill', recordId: row.bill.id, label: row.bill.name, hint: `Bill: ${row.bill.name}`, open: (event) => open(row.bill.id, event) }
    : null);
  render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource}>
        <RelatedRecordActionsProvider value={{ resolve: () => ({}), recordHref: hrefOf, openRecord: vi.fn() }}>
          <ObjectGrid
            schema={{ type: 'object-grid', objectName: 'line', columns: columns.map((field) => ({ field })), data: { provider: 'value', items: ROWS } } as any}
            dataSource={dataSource}
            onRowClick={onRowClick}
            {...(linked ? { rowRecordLink } : {})}
            {...(edit ? { onEdit: vi.fn() } : {})}
            {...props}
          />
        </RelatedRecordActionsProvider>
      </SchemaRendererProvider>
    </ActionProvider>,
  );
  return { open, onRowClick };
}

describe('[#46178] on a computer', () => {
  it('the first column is the link to the record the row leads to; one with none links to itself', async () => {
    setWidth(1280);
    const { open, onRowClick } = mount();
    const [first, second] = await screen.findAllByTestId('primary-field-link');
    expect(first).toHaveAttribute('href', hrefOf('bill', 'b1'));
    expect(first).not.toHaveAttribute('title');
    fireEvent.click(first);
    expect(open).toHaveBeenCalledWith('b1', undefined);
    expect(onRowClick).not.toHaveBeenCalled();
    expect(second).toHaveAttribute('href', hrefOf('line', 'l2'));
    fireEvent.click(second);
    expect(onRowClick.mock.calls[0][0]).toMatchObject({ id: 'l2' });
  });

  it('a first column that shows another field says which record it opens', async () => {
    setWidth(1280);
    mount({ columns: ['product', 'bill'] });
    const [first, second] = await screen.findAllByTestId('primary-field-link');
    expect(first).toHaveTextContent('Steel plate');
    expect(first).toHaveAttribute('href', hrefOf('bill', 'b1'));
    expect(first).toHaveAttribute('title', 'Bill: PB-12');
    expect(second).not.toHaveAttribute('title');
  });

  it('a press on the row opens the record it leads to', async () => {
    setWidth(1280);
    const { open, onRowClick } = mount();
    fireEvent.click(await screen.findByText('Steel plate'));
    expect(open.mock.calls[0][0]).toBe('b1');
    fireEvent.click(screen.getByText('Paint'));
    expect(open).toHaveBeenCalledTimes(1);
    expect(onRowClick.mock.calls[0][0]).toMatchObject({ id: 'l2' });
  });

  it('a reader who may change nothing still gets a ⋮ with Open, the row itself', async () => {
    setWidth(1280);
    const { open, onRowClick } = mount();
    await screen.findByText('Steel plate');
    const triggers = await screen.findAllByTestId('row-action-trigger');
    expect(triggers).toHaveLength(2);
    await userEvent.click(triggers[0]);
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Open']);
    fireEvent.click(within(menu).getByTestId('row-action-open'));
    expect(onRowClick.mock.calls[0][0]).toMatchObject({ id: 'l1' });
    expect(open).not.toHaveBeenCalled();
  });

  it('the context menu offers the row itself once', async () => {
    setWidth(1280);
    const { open, onRowClick } = mount();
    fireEvent.contextMenu(await screen.findByText('Steel plate'));
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByTestId('row-action-open')).toBeNull();
    fireEvent.click(within(menu).getByTestId('row-context-open'));
    expect(onRowClick.mock.calls[0][0]).toMatchObject({ id: 'l1' });
    expect(open).not.toHaveBeenCalled();
  });

  it('without the prop the rows lead to themselves and no ⋮ appears (control)', async () => {
    setWidth(1280);
    mount({ linked: false });
    const [first] = await screen.findAllByTestId('primary-field-link');
    expect(first).toHaveAttribute('href', hrefOf('line', 'l1'));
    expect(screen.queryAllByTestId('row-action-trigger')).toHaveLength(0);
  });
});

describe('[#46178] on a phone', () => {
  const titles = () => screen.getAllByTestId('grid-card-title').map((el) => el.textContent);

  it('the card is titled by the record it leads to and opens it; its line below does not repeat it', async () => {
    setWidth(390);
    const { open, onRowClick } = mount();
    await waitFor(() => expect(titles()).toEqual(['PB-12', 'LINE-2']));
    const [card, own] = screen.getAllByTestId('grid-mobile-card');
    expect(within(card).getAllByText('PB-12')).toHaveLength(1);
    expect(card).toHaveTextContent('Steel plate');
    fireEvent.click(card);
    expect(open.mock.calls[0][0]).toBe('b1');
    fireEvent.keyDown(card, { key: 'Enter' });
    expect(open).toHaveBeenCalledTimes(2);
    expect(onRowClick).not.toHaveBeenCalled();
    fireEvent.click(own);
    expect(onRowClick.mock.calls[0][0]).toMatchObject({ id: 'l2' });
  });

  it.each<[string, Parameters<typeof mount>[0], string]>([
    ['the first column titles a child with no name', { columns: ['product', 'bill', 'qty'], nameField: null }, 'Paint'],
    ['the name is a column', { columns: ['name', 'bill', 'qty'] }, 'LINE-2'],
    ['the host names the title column', { columns: ['bill', 'product', 'qty'], props: { cardTitleField: 'product' } }, 'Paint'],
  ])('a card titled by the bill keeps the column that would have titled it: %s', async (_name, how, own) => {
    setWidth(390);
    mount(how);
    await waitFor(() => expect(titles()).toEqual(['PB-12', own]));
    const [card, other] = screen.getAllByTestId('grid-mobile-card');
    expect(card).toHaveTextContent(own === 'LINE-2' ? 'LINE-1' : 'Steel plate');
    expect(card).toHaveTextContent('4');
    expect(within(card).getAllByText('PB-12')).toHaveLength(1);
    // A card titled by it does not repeat it.
    expect(within(other).getAllByText(own)).toHaveLength(1);
  });

  it('its ⋮ opens the row itself, before Edit', async () => {
    setWidth(390);
    const { open, onRowClick } = mount({ edit: true });
    await waitFor(() => expect(titles()).toEqual(['PB-12', 'LINE-2']));
    await userEvent.click(within(screen.getAllByTestId('grid-mobile-card')[0]).getByTestId('row-action-trigger'));
    const menu = await screen.findByRole('menu');
    fireEvent.click(within(menu).getByTestId('row-action-open'));
    expect(onRowClick.mock.calls[0][0]).toMatchObject({ id: 'l1' });
    expect(open).not.toHaveBeenCalled();
  });

  it('without the prop the card keeps its own name (control)', async () => {
    setWidth(390);
    mount({ linked: false });
    await waitFor(() => expect(titles()).toEqual(['LINE-1', 'LINE-2']));
  });
});
