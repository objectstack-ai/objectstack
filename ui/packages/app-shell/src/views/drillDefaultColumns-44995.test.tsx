/**
 * objectstack-ai/objectstack#44995 — the REAL standard list behind a number
 * opens with the columns of the object's default list view. A column the
 * reader may not read is left out, and the counted field's 「is not null」
 * filters the list without a chip.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { DrillNavigationProvider, SchemaRendererProvider } from '@object-ui/react';
import { PermissionProvider } from '@object-ui/permissions';
import { DrillDownDrawer } from '@object-ui/plugin-dashboard';
import '@object-ui/plugin-list';

const OBJECT = 'order_line_44995';
const DEFINITION = {
  name: OBJECT,
  label: 'Order Line',
  nameField: 'name',
  fields: {
    name: { type: 'text', label: 'Name' },
    number: { type: 'text', label: 'Order Number' },
    customer: { type: 'text', label: 'Customer' },
    item: { type: 'text', label: 'Item' },
    quantity: { type: 'number', label: 'Quantity' },
    cost: { type: 'number', label: 'Cost' },
  },
};
const VIEWS = [
  { name: `${OBJECT}.late`, isDefault: false, columns: ['name'] },
  {
    name: `${OBJECT}.default`,
    isDefault: true,
    columns: [{ field: 'number', link: true }, { field: 'customer' }, { field: 'cost' }, { field: 'quantity' }],
    filter: [{ field: 'quantity', operator: 'greater_than', value: 5 }],
  },
];

async function headers(denied: string[]) {
  const ds = {
    find: vi.fn().mockResolvedValue({ data: [{ id: 'l1', name: 'L-1', number: 'SO-1', customer: 'Acme', item: 'Bolt', quantity: 3 }], total: 1 }),
    getObjectSchema: vi.fn(async () => structuredClone(DEFINITION)),
    listViews: vi.fn(async () => structuredClone(VIEWS)),
  };
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })));
  const permissions = [{
    object: OBJECT,
    roles: { viewer: { actions: ['read'], fieldPermissions: denied.map((field) => ({ field, read: false })) } },
  }];
  render(
    <PermissionProvider roles={[]} userRoles={['viewer']} permissions={permissions as never}>
      <SchemaRendererProvider dataSource={ds as never}>
        <DrillNavigationProvider value={{ openRecord: vi.fn() }}>
          <DrillDownDrawer
            open
            target="dialog"
            onClose={vi.fn()}
            title="Late"
            objectName={OBJECT}
            filter={{ $and: [{ customer: 'Acme' }, { item: { $null: false } }] }}
            defaultColumns={['item']}
            dataSource={ds}
          />
        </DrillNavigationProvider>
      </SchemaRendererProvider>
    </PermissionProvider>,
  );
  const dialog = await screen.findByTestId('drill-down-dialog');
  await within(dialog).findByText('SO-1');
  const drawn = within(dialog).getAllByRole('columnheader').map((h) => h.textContent?.trim()).filter(Boolean);
  return { dialog, drawn, query: JSON.stringify(ds.find.mock.calls.at(-1)) };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the list behind a number (#44995)', () => {
  it("opens with the default view's columns and the counted field, under the number's own conditions only", async () => {
    const { dialog, drawn, query } = await headers([]);
    expect(drawn.slice(0, 5)).toEqual(['Order Number', 'Item', 'Customer', 'Cost', 'Quantity']);
    expect(within(dialog).getByTestId('filter-chip-customer')).toBeInTheDocument();
    // Neither as the reader's chip nor as a locked one of the list's own filter.
    expect(within(dialog).queryByTestId('filter-chip-item')).toBeNull();
    expect(within(dialog).queryByTestId('view-condition-chip')).toBeNull();
    // Counting's own condition still filters; the view's filter does not.
    expect(query).toMatch(/\["item","is_?not_?null"|"item":\{"\$null":false\}/i);
    expect(query).not.toContain('"quantity",">"');
  });

  it('leaves out a column the reader may not read, the drilled field too', async () => {
    const { drawn, query } = await headers(['cost', 'item']);
    expect(drawn.slice(0, 3)).toEqual(['Order Number', 'Customer', 'Quantity']);
    expect(drawn).not.toContain('Cost');
    expect(drawn).not.toContain('Item');
    expect(query).not.toContain('"cost"');
  });
});
