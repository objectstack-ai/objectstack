/**
 * objectstack#46178 — on a phone a related list draws its rows as cards, and
 * with `recordLink` each card is titled by the record its row leads to and
 * opens it; the card's "⋮" opens the row itself, also for a reader who may
 * change nothing. A row with none, or with one the reader may not open, is
 * titled by its own name and opens itself. Through the real list and the real
 * gallery, which `plugin-detail` cannot import.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@object-ui/components';
import '@object-ui/plugin-list';
import { registerAllFields } from '@object-ui/fields';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { RelatedList } from '@object-ui/plugin-detail';
import { RelatedRecordActionsProvider, SchemaRendererProvider } from '@object-ui/react';

registerAllFields();
const WIDTH = window.innerWidth;
const setWidth = (value: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value });
afterEach(() => { cleanup(); setWidth(WIDTH); });

const SCHEMAS: Record<string, unknown> = {
  bill_line: {
    name: 'bill_line', label: 'Bill line', nameField: 'number',
    fields: {
      number: { type: 'text', label: 'Number' },
      product: { type: 'text', label: 'Product' },
      order: { type: 'lookup', label: 'Order', reference: 'order' },
      bill: { type: 'lookup', label: 'Purchase bill', reference: 'bill' },
    },
  },
  bill: { name: 'bill', label: 'Bill', nameField: 'number', fields: { number: { type: 'text', label: 'Number' } } },
};
/** The server's answer: `l3` keeps the bare id of a bill this reader may not open. */
const ROWS = [
  { id: 'l1', number: 'LINE-1', product: 'Steel plate', bill: { id: 'b1', number: 'PB-12' } },
  { id: 'l2', number: 'LINE-2', product: 'Paint', bill: null },
  { id: 'l3', number: 'LINE-3', product: 'Bolts', bill: 'b9' },
];

function mount(linked: boolean) {
  setWidth(390);
  const dataSource: any = {
    getObjectSchema: vi.fn(async (name: string) => SCHEMAS[name]),
    find: vi.fn(async (object: string) => (object === 'bill_line' ? { data: ROWS.map((row) => ({ ...row })), total: ROWS.length } : { data: [], total: 0 })),
    findOne: vi.fn(async () => null),
  };
  const openRecord = vi.fn();
  const onRowClick = vi.fn();
  const permissions: MePermissionsAuthenticatedResponse = {
    authenticated: true, userId: 'u1', tenantId: null, positions: [], hasAnyQueue: false, objectsUsingQueues: [], permissionSets: [],
    objects: { bill_line: { allowRead: true } as never, bill: { allowRead: true } as never }, fields: {},
  };
  render(
    <MePermissionsProvider initialPermissions={permissions}>
      <SchemaRendererProvider dataSource={dataSource}>
        <RelatedRecordActionsProvider value={{ resolve: () => ({}), recordHref: (object, id) => `/apps/x/${object}/record/${id}`, openRecord }}>
          <RelatedList title="Bills" type="table" api="bill_line" objectName="bill_line" referenceField="order" parentId="o1"
            columns={['bill', 'product']} dataSource={dataSource} onRowClick={onRowClick} {...(linked ? { recordLink: { recordId: 'bill' } } : {})} />
        </RelatedRecordActionsProvider>
      </SchemaRendererProvider>
    </MePermissionsProvider>,
  );
  return () => ({ other: openRecord.mock.calls.map((c) => [c[0], c[1]]), own: onRowClick.mock.calls.map(([row]) => row.id) });
}
const cardOf = (text: string) => screen.getByText(text).closest('[role="listitem"]') as HTMLElement;
const titles = () => screen.queryAllByRole('listitem').map((card) => within(card).getByRole('heading', { level: 3 }).textContent);

describe('[#46178] a related list on a phone', () => {
  it('a card is titled by the bill its row leads to and opens it; its ⋮ opens the line', async () => {
    const opened = mount(true);
    await waitFor(() => expect(titles()).toEqual(['PB-12', 'LINE-2', 'LINE-3']));
    fireEvent.click(cardOf('Steel plate'));
    fireEvent.click(cardOf('Paint'));
    fireEvent.click(cardOf('Bolts'));
    await userEvent.click(within(cardOf('Steel plate')).getByRole('button', { name: 'Open menu' }));
    await userEvent.click(await screen.findByTestId('gallery-card-open'));
    expect(opened()).toEqual({ other: [['bill', 'b1']], own: ['l2', 'l3', 'l1'] });
  });

  it('without the key a card opens its row and has no ⋮ (control)', async () => {
    const opened = mount(false);
    await waitFor(() => expect(screen.getByText('Steel plate')).toBeTruthy());
    fireEvent.click(cardOf('Steel plate'));
    expect(opened()).toEqual({ other: [], own: ['l1'] });
    expect(screen.queryByRole('button', { name: 'Open menu' })).toBeNull();
  });
});
