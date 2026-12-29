/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46178 — a related list whose rows lead to the record a lookup of
 * theirs names (`recordLink: { recordId }`), here bill lines that open their
 * bill. Through the real table; the phone's cards are the gallery's, drawn in
 * `app-shell` (`relatedListRecordLinkPhone-46178.test.tsx`):
 *
 * 1. The first column, whatever field it shows, and a press on the row open
 *    the bill.
 * 2. A row whose bill is empty, or came back as a bare id because the reader
 *    may not open it, opens itself, named by its own name.
 * 3. Every row's "⋮" has Open, the line itself, also for a reader who may
 *    change nothing.
 * 4. The answer to "may the reader open it" costs no read per row.
 * 5. A list without the key is as it was.
 */
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, waitFor, screen, fireEvent, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import * as React from 'react';
import '@object-ui/components';
import { registerAllFields } from '@object-ui/fields';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { RecordContextProvider, RelatedRecordActionsProvider, SchemaRendererProvider } from '@object-ui/react';
import { RelatedList } from '../RelatedList';
import { RelatedListCompactContext } from '../relatedListCompact';
import { RecordRelatedListRenderer } from '../renderers/record-related-list';

registerAllFields();
beforeAll(() => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** Every observed element is in view at once: a compact card reads its rows only there. */
class InView {
  constructor(private readonly callback: (entries: unknown[]) => void) {}
  observe(target: Element) { this.callback([{ isIntersecting: true, target }]); }
  unobserve() {}
  disconnect() {}
}

const SCHEMAS: Record<string, any> = {
  bill_line: {
    name: 'bill_line', label: 'Bill line', nameField: 'number',
    fields: {
      number: { type: 'text', label: 'Number' },
      product: { type: 'text', label: 'Product' },
      contact: { type: 'email', label: 'Contact' },
      order: { type: 'lookup', label: 'Order', reference: 'order' },
      bill: { type: 'lookup', label: 'Purchase bill', reference: 'bill' },
      bills: { type: 'lookup', label: 'Bills', reference: 'bill', multiple: true },
    },
  },
  bill: { name: 'bill', label: 'Bill', nameField: 'number', fields: { number: { type: 'text', label: 'Number' } } },
};
/** The server's answer: `l3` keeps the bare id of a bill this reader may not open. */
const ROWS = [
  { id: 'l1', number: 'LINE-1', product: 'Steel plate', contact: 'nora@northwind.example', bill: { id: 'b1', number: 'PB-12' }, bills: [] },
  { id: 'l2', number: 'LINE-2', product: 'Paint', contact: 'paint@northwind.example', bill: null, bills: [] },
  { id: 'l3', number: 'LINE-3', product: 'Bolts', bill: 'b9', bills: [] },
];
const hrefOf = (object: string, id: string | number) => `/apps/x/${object}/record/${id}`;

interface Mount {
  columns?: string[];
  recordLink?: { recordId: string } | null;
  compact?: boolean;
  fields?: Record<string, unknown>;
  redactFields?: string[];
}

async function mount({ columns = ['bill', 'product'], recordLink = { recordId: 'bill' }, compact = false, fields = {}, redactFields }: Mount = {}) {
  const dataSource: any = {
    getObjectSchema: vi.fn(async (name: string) => SCHEMAS[name]),
    // A read of the bills themselves finds none the rows did not carry.
    find: vi.fn(async (object: string) => (object === 'bill_line' ? { data: ROWS.map((row) => ({ ...row })), total: ROWS.length } : { data: [], total: 0 })),
    findOne: vi.fn(async () => null),
  };
  const openRecord = vi.fn();
  const onRowClick = vi.fn();
  // Read only: no edit, no delete.
  const permissions: MePermissionsAuthenticatedResponse = {
    authenticated: true, userId: 'u1', tenantId: null, positions: [], hasAnyQueue: false, objectsUsingQueues: [], permissionSets: [],
    objects: { bill_line: { allowRead: true } as never, bill: { allowRead: true } as never }, fields: fields as never,
  };
  render(
    <MePermissionsProvider initialPermissions={permissions}>
      <SchemaRendererProvider dataSource={dataSource}>
        <RelatedRecordActionsProvider value={{ resolve: () => ({}), recordHref: hrefOf, openRecord }}>
          <RelatedListCompactContext.Provider value={compact}>
            <RelatedList title="Bills" type="table" api="bill_line" objectName="bill_line" referenceField="order" parentId="o1"
              columns={columns} dataSource={dataSource} onRowClick={onRowClick} {...(recordLink ? { recordLink } : {})} {...(redactFields ? { redactFields } : {})} />
          </RelatedListCompactContext.Provider>
        </RelatedRecordActionsProvider>
      </SchemaRendererProvider>
    </MePermissionsProvider>,
  );
  return { dataSource, openRecord, onRowClick, opened: () => ({ other: openRecord.mock.calls.map((c) => [c[0], c[1]]), own: onRowClick.mock.calls.map(([row]) => row.id) }) };
}
const rowOf = (text: string) => screen.getByText(text).closest('tr') as HTMLElement;
const menuOf = async (row: HTMLElement) => {
  await userEvent.click(within(row).getByTestId('data-table-row-actions'));
  return screen.findByRole('menu');
};

describe('[#46178] a related list table on a computer', () => {
  it('the first column that shows the bill, and a press elsewhere on the row, open the bill', async () => {
    const { opened } = await mount();
    const link = await screen.findByRole('link', { name: 'PB-12' });
    expect(link).toHaveAttribute('href', hrefOf('bill', 'b1'));
    fireEvent.click(link);
    fireEvent.click(screen.getByText('Steel plate'));
    expect(opened()).toEqual({ other: [['bill', 'b1'], ['bill', 'b1']], own: [] });
  });

  it('a first column that shows another field is the link, and its tooltip names the bill', async () => {
    const { opened } = await mount({ columns: ['product', 'bill'] });
    await waitFor(() => expect(screen.getByRole('link', { name: 'Steel plate' })).toHaveAttribute('title', 'Purchase bill: PB-12'));
    const link = screen.getByRole('link', { name: 'Steel plate' });
    expect(link).toHaveAttribute('href', hrefOf('bill', 'b1'));
    fireEvent.click(link);
    // The rows with no bill to open draw their value without the link.
    expect(screen.getAllByTestId('related-row-link')).toHaveLength(1);
    expect(opened()).toEqual({ other: [['bill', 'b1']], own: [] });
  });

  it('a first column that is a link of its own is the link to the bill alone; a row that opens itself keeps its own', async () => {
    const { opened } = await mount({ columns: ['contact', 'product'] });
    const link = await screen.findByTestId('related-row-link');
    expect(link).toHaveTextContent('nora@northwind.example');
    expect(link.querySelector('a, button')).toBeNull();
    fireEvent.click(within(link).getByText('nora@northwind.example'));
    expect(opened()).toEqual({ other: [['bill', 'b1']], own: [] });
    expect(screen.getByRole('link', { name: 'paint@northwind.example' })).toHaveAttribute('href', 'mailto:paint@northwind.example');
  });

  it.each(['ctrlKey', 'metaKey'])('a press with %s on the row opens the bill in a new tab', async (key) => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { opened } = await mount();
    await screen.findByRole('link', { name: 'PB-12' });
    fireEvent.click(screen.getByText('Steel plate'), { [key]: true });
    expect(open.mock.calls).toEqual([[hrefOf('bill', 'b1'), '_blank']]);
    expect(opened()).toEqual({ other: [], own: [] });
    open.mockRestore();
  });

  it('a row with no bill, or one the reader may not open, opens itself', async () => {
    const { opened } = await mount();
    await screen.findByRole('link', { name: 'PB-12' });
    fireEvent.click(screen.getByText('Paint'));
    fireEvent.click(screen.getByText('Bolts'));
    expect(opened()).toEqual({ other: [], own: ['l2', 'l3'] });
  });

  it('a reader who may change nothing has Open in every ⋮: the line itself', async () => {
    const { opened } = await mount();
    await screen.findByRole('link', { name: 'PB-12' });
    const menu = await menuOf(rowOf('Steel plate'));
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent?.trim())).toEqual(['Open']);
    await userEvent.click(within(menu).getByRole('menuitem'));
    expect(opened()).toEqual({ other: [], own: ['l1'] });
    expect(screen.getAllByTestId('data-table-row-actions')).toHaveLength(ROWS.length);
  });

  it('asks the bill with the rows, though no column shows it, and never once per row', async () => {
    const { dataSource } = await mount({ columns: ['product'] });
    await screen.findByRole('link', { name: 'Steel plate' });
    const asked = dataSource.find.mock.calls.map(([object]: [string]) => object);
    expect(asked.filter((object: string) => object === 'bill_line')).toHaveLength(1);
    // One question for every id that came back bare, whatever their number.
    expect(asked.filter((object: string) => object === 'bill').length).toBeLessThanOrEqual(1);
    expect(dataSource.findOne).not.toHaveBeenCalled();
    const request = dataSource.find.mock.calls.find(([object]: [string]) => object === 'bill_line')![1];
    expect(request.$expand).toContain('bill');
  });

  it.each<[string, Mount]>([
    ['no recordLink (control)', { recordLink: null }],
    ['a list, not one record', { recordLink: { recordId: 'bills' } }],
    ['the relationship itself', { recordLink: { recordId: 'order' } }],
    ['a field that is not there', { recordLink: { recordId: 'nope' } }],
    ['a field the block hides', { redactFields: ['bill'] }],
    ['a field the reader may not read', { fields: { 'bill_line.bill': { readable: false, editable: false } } }],
  ])('%s: the rows lead to themselves and no ⋮ appears', async (_name, how) => {
    const { opened } = await mount({ columns: ['product'], ...how });
    fireEvent.click(await screen.findByText('Steel plate'));
    expect(opened()).toEqual({ other: [], own: ['l1'] });
    expect(screen.queryByTestId('related-row-link')).toBeNull();
    expect(screen.queryByTestId('data-table-row-actions')).toBeNull();
  });
});

describe('[#46178] the `record:related_list` block', () => {
  async function mountBlock(more: Record<string, unknown>) {
    const dataSource: any = {
      getObjectSchema: vi.fn(async (name: string) => SCHEMAS[name]),
      find: vi.fn(async () => ({ data: ROWS.map((row) => ({ ...row })), total: ROWS.length })),
    };
    const openRecord = vi.fn();
    render(
      <SchemaRendererProvider dataSource={dataSource}>
        <RelatedRecordActionsProvider value={{ resolve: () => ({}), recordHref: hrefOf, openRecord }}>
          <RecordContextProvider objectName="order" recordId="o1" dataSource={dataSource}>
            <RecordRelatedListRenderer schema={{ objectName: 'bill_line', relationshipField: 'order', columns: ['product'], ...more } as any} />
          </RecordContextProvider>
        </RelatedRecordActionsProvider>
      </SchemaRendererProvider>,
    );
    await screen.findByText('Steel plate');
    return openRecord;
  }

  it('hands its `recordLink` to the list', async () => {
    const openRecord = await mountBlock({ recordLink: { recordId: 'bill' } });
    fireEvent.click(await screen.findByRole('link', { name: 'Steel plate' }));
    expect(openRecord.mock.calls.map((c) => [c[0], c[1]])).toEqual([['bill', 'b1']]);
  });

  it('without the key no row leads to a bill (control)', async () => {
    await mountBlock({});
    expect(screen.queryByTestId('related-row-link')).toBeNull();
  });
});

describe('[#46178] the compact card', () => {
  it('a compact card names the bill and opens it; one with none names the line', async () => {
    vi.stubGlobal('IntersectionObserver', InView);
    const { opened, dataSource } = await mount({ compact: true });
    fireEvent.click(await screen.findByRole('button', { name: 'PB-12' }));
    fireEvent.click(screen.getByRole('button', { name: 'LINE-2' }));
    fireEvent.click(screen.getByRole('button', { name: 'LINE-3' }));
    expect(opened()).toEqual({ other: [['bill', 'b1']], own: ['l2', 'l3'] });
    // The card asks only for what it draws, the bill among it.
    const request = dataSource.find.mock.calls.find(([object]: [string]) => object === 'bill_line')![1];
    expect(request.$select).toContain('bill');
  });
});
