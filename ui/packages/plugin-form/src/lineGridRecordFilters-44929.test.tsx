/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44929 — in a line grid, a `lookupFilters` value `{ $record }`
 * reads the line being edited, as the line's own form reads its record: the
 * cells not saved yet included, asked again when the cell it reads changes, one
 * lookup hop too, and left out while that cell is empty. A path through the
 * relationship to the parent reads the stored parent on a saved line and is left
 * out on one started with Add, which does not hold its parent until it is saved.
 *
 * Measured through the three hosts that edit child records in place: the entry
 * form, the record page's body table in its edit state and `record:line_items`.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RecordContextProvider, SchemaRendererContext } from '@object-ui/react';
import { LineItemsField, RECORD_BEING_EDITED_KEY, registerAllFields } from '@object-ui/fields';
import { MasterDetailForm } from './MasterDetailForm';
import { LineItemsPanel } from './LineItemsPanel';
import { RecordBodyTableEditor, RecordEditSessionContext } from './RecordBodyTableEditor';
import { hydrateColumns } from './deriveMasterDetail';

registerAllFields();
afterEach(cleanup);

const LINE = {
  name: 'order_line',
  fields: {
    order: { type: 'master_detail', label: 'Order', reference: 'sales_order' },
    product: { type: 'lookup', label: 'Product', reference: 'product' },
    special_price: {
      type: 'lookup', label: 'Special Price', reference: 'special_price', allowCreate: false,
      lookupFilters: [
        { field: 'status', operator: 'eq', value: 'approved' },
        { field: 'product', operator: 'eq', value: { $record: 'product' } },
        { field: 'family', operator: 'eq', value: { $record: 'product.family' } },
        // A field of the line that no host draws a column for.
        { field: 'region', operator: 'eq', value: { $record: 'region' } },
      ],
    },
    region: { type: 'text', label: 'Region', hidden: true },
    qty: { type: 'number', label: 'Qty' },
  },
};
/** The same line with its one filter read through the relationship to the parent. */
const LINE_BY_PARENT: typeof LINE = {
  ...LINE,
  fields: {
    ...LINE.fields,
    special_price: {
      ...LINE.fields.special_price,
      lookupFilters: [
        { field: 'status', operator: 'eq', value: 'approved' },
        { field: 'customer', operator: 'eq', value: { $record: 'order.customer' } },
      ],
    },
  },
};
const ORDER = {
  name: 'sales_order',
  fields: { name: { type: 'text', label: 'Name' }, customer: { type: 'lookup', label: 'Customer', reference: 'customer' } },
  fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'order_line' }],
};
const ROWS: Record<string, Record<string, unknown>[]> = {
  sales_order: [{ id: 'o1', name: 'Order 1', customer: 'c1' }],
  order_line: [{ id: 'l1', order: 'o1', product: 'pa', special_price: 'sa', region: 'north', qty: 1 }],
  product: [{ id: 'pa', name: 'Pump A', family: 'pumps' }, { id: 'pb', name: 'Valve B', family: 'valves' }],
  special_price: [
    { id: 'sa', name: 'Price for A', status: 'approved', product: 'pa', family: 'pumps', region: 'north', customer: 'c1' },
    { id: 'sa3', name: 'Price for A, south', status: 'approved', product: 'pa', family: 'pumps', region: 'south', customer: 'c2' },
    { id: 'sa2', name: 'Draft for A', status: 'draft', product: 'pa', family: 'pumps', region: 'north', customer: 'c1' },
    { id: 'sb', name: 'Price for B', status: 'approved', product: 'pb', family: 'valves', region: 'north', customer: 'c1' },
  ],
};

function matches(row: Record<string, unknown>, filter: Record<string, unknown> = {}): boolean {
  return Object.entries(filter).every(([k, v]) =>
    v && typeof v === 'object' && '$in' in v ? (v as { $in: unknown[] }).$in.includes(row[k]) : row[k] === v);
}

function source(line = LINE) {
  const filters: Record<string, unknown>[] = [];
  const hopReads: unknown[] = [];
  const ds = {
    getObjectSchema: vi.fn(async (name: string) =>
      name === 'order_line' ? line : name === 'sales_order' ? ORDER : { name, fields: { name: { type: 'text', label: 'Name' } } }),
    find: vi.fn(async (name: string, params?: { $filter?: Record<string, unknown> }) => {
      // The candidate query, not the read of the names the cells hold.
      if (name === 'special_price' && params?.$filter && !('id' in params.$filter)) filters.push(params.$filter);
      const data = (ROWS[name] ?? []).filter((r) => matches(r, params?.$filter)).map((r) => ({ ...r }));
      return { data, total: data.length };
    }),
    findOne: vi.fn(async (name: string, id: string, params?: { $select?: string[] }) => {
      if (name === 'product' && params?.$select) hopReads.push([id, params.$select]);
      return { ...(ROWS[name] ?? []).find((r) => r.id === id) };
    }),
    create: vi.fn(), update: vi.fn(), delete: vi.fn(), batchTransaction: vi.fn(),
    onMutation: () => () => {},
  };
  return { ds, filters, hopReads };
}
type Source = ReturnType<typeof source>['ds'];

const recordPage = (ds: Source, child: React.ReactNode) => (
  <RecordContextProvider objectName="sales_order" recordId="o1" data={ROWS.sales_order[0]} objectSchema={ORDER} dataSource={ds as never}>
    {child}
  </RecordContextProvider>
);
const HOSTS: Array<[string, (ds: Source) => React.ReactElement]> = [
  ['the entry form', (ds) => (
    <MasterDetailForm
      dataSource={ds as never}
      schema={{
        objectName: 'sales_order', mode: 'edit', recordId: 'o1', fields: ['name'],
        details: [{ childObject: 'order_line', relationshipField: 'order' }],
      } as never}
    />
  )],
  ["the record page's body table in its edit state", (ds) => recordPage(ds, (
    <RecordEditSessionContext.Provider value={{ register: () => () => {}, reportDirty: () => {}, saving: false }}>
      <RecordBodyTableEditor objectName="order_line" relationshipField="order" />
    </RecordEditSessionContext.Provider>
  ))],
  ['record:line_items', (ds) => recordPage(ds, (
    <LineItemsPanel
      schema={{
        childObject: 'order_line', relationshipField: 'order', parentObject: 'sales_order', parentId: 'o1',
        columns: [{ name: 'product' }, { name: 'special_price' }, { name: 'qty' }],
      }}
    />
  ))],
];

/** The lookup cell of a column on a line, from 0. */
function cell(line: number, column: 'product' | 'special_price'): HTMLElement {
  return screen.getAllByTestId('lookup-trigger')[line * 2 + (column === 'product' ? 0 : 1)];
}
const offered = () => screen.queryAllByRole('option').map((o) => o.getAttribute('title'));
async function open(line: number, column: 'product' | 'special_price') {
  await act(async () => { fireEvent.click(cell(line, column)); });
  await waitFor(() => expect(offered().length).toBeGreaterThan(0));
}

describe.each(HOSTS)('%s reads { $record } off the line being edited (objectstack#44929)', (_host, element) => {
  async function mount(line = LINE) {
    const all = source(line);
    render(<SchemaRendererContext.Provider value={{ dataSource: all.ds } as never}>{element(all.ds)}</SchemaRendererContext.Provider>);
    await waitFor(() => expect(within(cell(0, 'special_price')).getByText('Price for A')).toBeTruthy());
    return all;
  }

  it("offers what fits the line's product, and asks again after an unsaved change of it", async () => {
    const { filters, hopReads } = await mount();
    // A grid draws one picker per line: no hop is read before one is opened.
    expect(hopReads).toEqual([]);

    await open(0, 'special_price');
    expect(offered()).toEqual(['Price for A']);
    expect(filters).toEqual([{ status: 'approved', product: 'pa', family: 'pumps', region: 'north' }]);
    expect(hopReads).toEqual([['pa', ['id', 'family']]]);
    await act(async () => { fireEvent.click(cell(0, 'special_price')); });

    await open(0, 'product');
    await act(async () => { fireEvent.click(screen.getByRole('option', { name: /Valve B/ })); });
    // The pick made under the other product stays, as on the record form.
    expect(cell(0, 'special_price').textContent).toContain('Price for A');

    await open(0, 'special_price');
    // The held value heads the list, checked, as in every picker; B's is the only candidate.
    await waitFor(() => expect(offered()).toEqual(['Price for A', 'Price for B']));
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('aria-selected'))).toEqual(['true', 'false']);
    expect(filters.slice(1)).toEqual([{ status: 'approved', product: 'pb', family: 'valves', region: 'north' }]);
    expect(hopReads.slice(1)).toEqual([['pb', ['id', 'family']]]);
  });

  it('leaves the entries out while the cell they read is empty: the written filter still holds', async () => {
    const { filters, hopReads } = await mount();
    await act(async () => { fireEvent.click(screen.getByTestId('line-items-add')); });
    await waitFor(() => expect(screen.getAllByTestId('lookup-trigger')).toHaveLength(4));

    await open(1, 'special_price');
    expect(offered()).toEqual(['Price for A', 'Price for A, south', 'Price for B']);
    expect(filters).toEqual([{ status: 'approved' }]);
    expect(hopReads).toEqual([]);
  });

  it("sends the stored parent's value on a saved line, and leaves the entry out on one started with Add", async () => {
    const { filters } = await mount(LINE_BY_PARENT);
    await open(0, 'special_price');
    expect(offered()).toEqual(['Price for A', 'Price for B']);
    expect(filters).toEqual([{ status: 'approved', customer: 'c1' }]);
    await act(async () => { fireEvent.click(cell(0, 'special_price')); });

    await act(async () => { fireEvent.click(screen.getByTestId('line-items-add')); });
    await waitFor(() => expect(screen.getAllByTestId('lookup-trigger')).toHaveLength(4));
    await open(1, 'special_price');
    expect(offered()).toEqual(['Price for A', 'Price for A, south', 'Price for B']);
    expect(filters.slice(1)).toEqual([{ status: 'approved' }]);
  });
});

describe('only the derivation from the child object opts a column in (objectstack#44929)', () => {
  const booleanLabel = String;

  it('stamps a column whose filters read the record, naming the object of its hop, and no other', () => {
    const literal = { ...LINE.fields.special_price, lookupFilters: LINE.fields.special_price.lookupFilters.slice(0, 1) };
    const child = { fields: { ...LINE.fields, literal } };
    const [reads, other, plain] = hydrateColumns([{ name: 'special_price' }, { name: 'literal' }, { name: 'product' }], child, { booleanLabel });
    expect((reads as never)[RECORD_BEING_EDITED_KEY]).toEqual({ hopObjects: { product: 'product' } });
    for (const col of [other, plain]) expect(col).not.toHaveProperty(RECORD_BEING_EDITED_KEY);
  });

  it('CONTROL: the key written as data on a grid column resolves nothing', async () => {
    const { ds, filters } = source();
    const column = {
      name: 'special_price', type: 'lookup', reference: 'special_price',
      lookupFilters: LINE.fields.special_price.lookupFilters, [RECORD_BEING_EDITED_KEY]: { hopObjects: { product: 'product' } },
    };
    render(
      <SchemaRendererContext.Provider value={{ dataSource: ds } as never}>
        <LineItemsField value={[{ product: 'pa', special_price: null }]} onChange={() => {}} field={{ columns: [column] } as never} />
      </SchemaRendererContext.Provider>,
    );
    await act(async () => { fireEvent.click(await screen.findByTestId('lookup-trigger')); });
    await waitFor(() => expect(offered()).toEqual(['Price for A', 'Price for A, south', 'Price for B']));
    expect(filters).toEqual([{ status: 'approved' }]);
  });
});
