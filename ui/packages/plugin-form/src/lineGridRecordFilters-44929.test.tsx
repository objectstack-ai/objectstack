/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44929 — in a line grid, a `lookupFilters` value `{ $record }`
 * reads the line being edited, as the line's own form reads its record: the
 * cells not saved yet included, asked again when the cell it reads changes, one
 * lookup hop too, and left out while that cell is empty. A path through the
 * relationship to the parent reads the header as the user has it, unsaved
 * values included, on a saved line and on one started with Add
 * (objectstack#45389).
 *
 * Measured through the three hosts that edit child records in place: the entry
 * form, the record page's body table in its edit state and `record:line_items`.
 *
 * objectstack#45414 — the same three hosts for the child field's other picker
 * keys: `dependsOn`, and a person field's `lookupFilters`.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { InlineEditProvider, RecordContextProvider, SchemaRendererContext, useInlineEdit } from '@object-ui/react';
import { LineItemsField, RECORD_BEING_EDITED_KEY, registerAllFields } from '@object-ui/fields';
import { MasterDetailForm } from './MasterDetailForm';
import { LineItemsPanel } from './LineItemsPanel';
import { RecordBodyTableEditor, RecordEditSessionContext } from './RecordBodyTableEditor';
import { hydrateColumns } from './deriveMasterDetail';

registerAllFields();
// A pick is remembered per browser, and the next picker asks for it by id.
afterEach(() => { cleanup(); localStorage.clear(); });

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
  customer: [{ id: 'c1', name: 'Acme' }, { id: 'c2', name: 'Globex' }],
  sys_user: [{ id: 'u1', name: 'Uma Reyes', department: 'sales' }, { id: 'u2', name: 'Vic Stone', department: 'hr' }],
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
    v && typeof v === 'object' && '$in' in v ? (v as { $in: unknown[] }).$in.includes(row[k])
      : v && typeof v === 'object' && '$ne' in v ? row[k] !== v.$ne : row[k] === v);
}

function source(line = LINE) {
  const filters: Record<string, unknown>[] = [];
  const peopleFilters: Record<string, unknown>[] = [];
  const hopReads: unknown[] = [];
  const ds = {
    getObjectSchema: vi.fn(async (name: string) =>
      name === 'order_line' ? line : name === 'sales_order' ? ORDER : { name, fields: { name: { type: 'text', label: 'Name' } } }),
    find: vi.fn(async (name: string, params?: { $filter?: Record<string, unknown> }) => {
      // The candidate query, not the read of the names the cells hold.
      if (name === 'special_price' && params?.$filter && !('id' in params.$filter)) filters.push(params.$filter);
      if (name === 'sys_user' && !('id' in (params?.$filter ?? {}))) peopleFilters.push(params?.$filter ?? {});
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
  return { ds, filters, peopleFilters, hopReads };
}
type Source = ReturnType<typeof source>['ds'];

/** The page's own field, changed in place and not saved. */
function StageCustomer() {
  const inline = useInlineEdit();
  return (
    <>
      <button type="button" onClick={() => inline?.setField('customer', 'c2')}>Stage Globex</button>
      <button type="button" onClick={() => inline?.setField('customer', null)}>Stage no customer</button>
    </>
  );
}
const recordPage = (ds: Source, child: React.ReactNode) => (
  <RecordContextProvider objectName="sales_order" recordId="o1" data={ROWS.sales_order[0]} objectSchema={ORDER} dataSource={ds as never}>
    <InlineEditProvider>
      <StageCustomer />
      {child}
    </InlineEditProvider>
  </RecordContextProvider>
);
const stageOnPage = async (name: 'Globex' | null) => {
  await act(async () => { fireEvent.click(screen.getByText(name ? `Stage ${name}` : 'Stage no customer')); });
};
/** Pick a customer in the entry form's header, or clear the one it holds. */
const pickInHeader = async (name: 'Acme' | 'Globex' | null) => {
  const header = () => screen.getByLabelText(/^Customer/);
  if (name === null) {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Remove (Acme|Globex)$/ })); });
    return;
  }
  await act(async () => { fireEvent.click(header()); });
  const option = await screen.findByRole('option', { name: new RegExp(name) });
  await act(async () => { fireEvent.click(option); });
  await waitFor(() => expect(header().textContent).toContain(name));
};
const HOSTS: Array<[string, (ds: Source, more?: { name: string }[]) => React.ReactElement, typeof stageOnPage]> = [
  ['the entry form', (ds) => (
    <MasterDetailForm
      dataSource={ds as never}
      schema={{
        objectName: 'sales_order', mode: 'edit', recordId: 'o1', fields: ['name', 'customer'],
        details: [{ childObject: 'order_line', relationshipField: 'order' }],
      } as never}
    />
  ), pickInHeader],
  ["the record page's body table in its edit state", (ds) => recordPage(ds, (
    <RecordEditSessionContext.Provider value={{ register: () => () => {}, reportDirty: () => {}, saving: false }}>
      <RecordBodyTableEditor objectName="order_line" relationshipField="order" />
    </RecordEditSessionContext.Provider>
  )), stageOnPage],
  ['record:line_items', (ds, more = []) => recordPage(ds, (
    <LineItemsPanel
      schema={{
        childObject: 'order_line', relationshipField: 'order', parentObject: 'sales_order', parentId: 'o1',
        columns: [{ name: 'product' }, { name: 'special_price' }, { name: 'qty' }, ...more],
      }}
    />
  )), stageOnPage],
];

const cells = () => within(screen.getByTestId('line-items')).queryAllByTestId('lookup-trigger');
/** The lookup cell of a column on a line, from 0. */
function cell(line: number, column: 'product' | 'special_price'): HTMLElement {
  return cells()[line * 2 + (column === 'product' ? 0 : 1)];
}
async function addLine(lines: number) {
  await act(async () => { fireEvent.click(screen.getByTestId('line-items-add')); });
  await waitFor(() => expect(cells()).toHaveLength(lines * 2));
}
const offered = () => screen.queryAllByRole('option').map((o) => o.getAttribute('title'));
async function open(line: number, column: 'product' | 'special_price') {
  await act(async () => { fireEvent.click(cell(line, column)); });
  await waitFor(() => expect(offered().length).toBeGreaterThan(0));
}

describe.each(HOSTS)('%s reads { $record } off the line being edited (objectstack#44929)', (_host, element, changeCustomer) => {
  async function mount(line = LINE) {
    const all = source(line);
    render(<SchemaRendererContext.Provider value={{ dataSource: all.ds } as never}>{element(all.ds)}</SchemaRendererContext.Provider>);
    await screen.findByTestId('line-items');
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
    await addLine(2);

    await open(1, 'special_price');
    expect(offered()).toEqual(['Price for A', 'Price for A, south', 'Price for B']);
    expect(filters).toEqual([{ status: 'approved' }]);
    expect(hopReads).toEqual([]);
  });

  it("sends the header's value on a saved line and on one started with Add (objectstack#45389)", async () => {
    const { filters } = await mount(LINE_BY_PARENT);
    await open(0, 'special_price');
    expect(offered()).toEqual(['Price for A', 'Price for B']);
    expect(filters).toEqual([{ status: 'approved', customer: 'c1' }]);
    await act(async () => { fireEvent.click(cell(0, 'special_price')); });

    await addLine(2);
    await open(1, 'special_price');
    expect(offered()).toEqual(['Price for A', 'Price for B']);
    expect(filters.slice(1).filter((f) => f.customer !== 'c1')).toEqual([]);
  });

  it('asks again with a header value that is not saved yet, on both lines, and leaves the entry out once the header is emptied (objectstack#45389)', async () => {
    const { filters } = await mount(LINE_BY_PARENT);
    await addLine(2);
    await open(1, 'special_price');
    expect(filters.at(-1)).toEqual({ status: 'approved', customer: 'c1' });
    await act(async () => { fireEvent.click(cell(1, 'special_price')); });

    await changeCustomer('Globex');
    await open(1, 'special_price');
    await waitFor(() => expect(offered()).toEqual(['Price for A, south']));
    expect(filters.at(-1)).toEqual({ status: 'approved', customer: 'c2' });
    await act(async () => { fireEvent.click(cell(1, 'special_price')); });
    await open(0, 'special_price');
    // The held value heads the list, checked.
    await waitFor(() => expect(offered()).toEqual(['Price for A', 'Price for A, south']));
    expect(filters.at(-1)).toEqual({ status: 'approved', customer: 'c2' });
    await act(async () => { fireEvent.click(cell(0, 'special_price')); });

    await changeCustomer(null);
    await open(1, 'special_price');
    await waitFor(() => expect(offered()).toEqual(['Price for A', 'Price for A, south', 'Price for B']));
    expect(filters.at(-1)).toEqual({ status: 'approved' });
  });

  it('reads the default of a hidden field of the line on a new line (objectstack#45389)', async () => {
    const { filters } = await mount({
      ...LINE,
      fields: { ...LINE.fields, region: { ...LINE.fields.region, defaultValue: 'south' } as typeof LINE.fields.region },
    });
    await addLine(2);
    await open(1, 'special_price');
    expect(offered()).toEqual(['Price for A, south']);
    expect(filters).toEqual([{ status: 'approved', region: 'south' }]);
  });
});

describe('the entry form reads its header as the user has it (objectstack#45389)', () => {
  function mountForm(schema: Record<string, unknown>, line: unknown = LINE_BY_PARENT) {
    const all = source(line as typeof LINE);
    render(
      <SchemaRendererContext.Provider value={{ dataSource: all.ds } as never}>
        <MasterDetailForm
          dataSource={all.ds as never}
          schema={{
            objectName: 'sales_order', fields: ['name', 'customer'],
            details: [{ childObject: 'order_line', relationshipField: 'order' }], ...schema,
          } as never}
        />
      </SchemaRendererContext.Provider>,
    );
    return all;
  }

  it('on a new record: no customer leaves the entry out, and each pick asks again', async () => {
    const { filters, ds } = mountForm({ mode: 'create' });
    await screen.findByTestId('line-items-add');
    const first = cells().length;
    if (first === 0) await addLine(1);
    await open(0, 'special_price');
    expect(filters.at(-1)).toEqual({ status: 'approved' });
    await act(async () => { fireEvent.click(cell(0, 'special_price')); });

    for (const [name, id] of [['Acme', 'c1'], ['Globex', 'c2']] as const) {
      await pickInHeader(name);
      await open(0, 'special_price');
      await waitFor(() => expect(filters.at(-1)).toEqual({ status: 'approved', customer: id }));
      await act(async () => { fireEvent.click(cell(0, 'special_price')); });
    }
    // The header is on screen: its row is never asked for.
    expect(ds.findOne.mock.calls.filter(([name]) => name === 'sales_order')).toEqual([]);
  });

  it("a pick in the header counts for the child's create.visibleWhen before it is saved", async () => {
    mountForm(
      { mode: 'edit', recordId: 'o1' },
      { ...LINE_BY_PARENT, userActions: { create: { visibleWhen: "record.customer != 'c2'" } } },
    );
    const add = () => screen.queryByTestId('line-items-add');
    await waitFor(() => expect(add()).not.toBeNull());
    await pickInHeader('Globex');
    await waitFor(() => expect(add()).toBeNull());
    await pickInHeader('Acme');
    await waitFor(() => expect(add()).not.toBeNull());
  });

  it("in a line's full form, which stays open while the header changes", async () => {
    const { filters } = mountForm(
      {
        mode: 'edit', recordId: 'o1',
        details: [{ childObject: 'order_line', relationshipField: 'order', columns: [{ name: 'product' }, { name: 'special_price' }], formFields: ['special_price', 'note'] }],
      },
      { ...LINE_BY_PARENT, fields: { ...LINE_BY_PARENT.fields, note: { type: 'text', label: 'Note' } } },
    );
    const expand = await screen.findByTestId('line-items-expand-0');
    await act(async () => { fireEvent.click(expand); });
    const price = () => within(screen.getByTestId('md-row-form')).getByLabelText(/Special Price/);
    await waitFor(() => expect(price().textContent).toContain('Price for A'));
    const note = () => within(screen.getByTestId('md-row-form')).getByLabelText(/Note/) as HTMLInputElement;
    fireEvent.change(note(), { target: { value: 'typed' } });

    await pickInHeader('Globex');
    await act(async () => { fireEvent.click(price()); });
    await waitFor(() => expect(offered()).toEqual(['Price for A', 'Price for A, south']));
    expect(filters.at(-1)).toEqual({ status: 'approved', customer: 'c2' });
    expect(note().value).toBe('typed');
  });

  it('reads a header field the form does not draw off the stored header', async () => {
    const { filters } = mountForm({ mode: 'edit', recordId: 'o1', fields: ['name'] });
    await waitFor(() => expect(cell(0, 'special_price').textContent).toContain('Price for A'));
    await addLine(2);
    await open(1, 'special_price');
    expect(filters).toEqual([{ status: 'approved', customer: 'c1' }]);
  });

  it('names the header itself on a line that is not saved yet', async () => {
    const { filters } = mountForm({ mode: 'edit', recordId: 'o1' }, {
      ...LINE,
      fields: {
        ...LINE.fields,
        special_price: { ...LINE.fields.special_price, lookupFilters: [{ field: 'order', operator: 'eq', value: { $record: 'order' } }] },
      },
    });
    await waitFor(() => expect(cells()).toHaveLength(2));
    await addLine(2);
    await act(async () => { fireEvent.click(cell(1, 'special_price')); });
    await waitFor(() => expect(filters.at(-1)).toEqual({ order: 'o1' }));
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

describe.each(HOSTS)('%s offers what the line\'s form offers for the other picker keys (objectstack#45414)', (_host, element) => {
  const scopedLine = (dependsOn: unknown[] | undefined) => ({
    ...LINE,
    fields: {
      ...LINE.fields,
      special_price: { type: 'lookup', label: 'Special Price', reference: 'special_price', allowCreate: false, ...(dependsOn ? { dependsOn } : {}) },
      agent: { type: 'user', label: 'Agent', lookupFilters: [{ field: 'department', operator: 'eq', value: 'sales' }] },
    },
  }) as unknown as typeof LINE;
  /** The lookup cells, the waiting ones included. */
  const lookups = () => within(screen.getByTestId('line-items')).queryAllByTestId(/^lookup-trigger/);
  const price = (line: number) => lookups()[line * 2 + 1];
  const click = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };

  async function mount(dependsOn: unknown[] | undefined) {
    const all = source(scopedLine(dependsOn));
    render(<SchemaRendererContext.Provider value={{ dataSource: all.ds } as never}>{element(all.ds, [{ name: 'agent' }])}</SchemaRendererContext.Provider>);
    await screen.findByTestId('line-items');
    await waitFor(() => expect(within(price(0)).getByText('Price for A')).toBeTruthy());
    await click(screen.getByTestId('line-items-add'));
    await waitFor(() => expect(lookups()).toHaveLength(4));
    return all;
  }

  it('dependsOn: a line offers what fits its parent cell, and waits while that cell is empty', async () => {
    const { filters } = await mount(['product']);
    await click(price(0));
    await waitFor(() => expect(offered()).toEqual(['Price for A', 'Price for A, south', 'Draft for A']));
    expect(filters).toEqual([{ product: 'pa' }]);
    await click(price(0));

    expect((price(1) as HTMLButtonElement).disabled).toBe(true);
    expect(price(1).textContent).toContain('Select Product first');
    await click(lookups()[2]);
    await click(await screen.findByRole('option', { name: /Valve B/ }));
    await click(price(1));
    await waitFor(() => expect(offered()).toEqual(['Price for B']));
    expect(filters.slice(1)).toEqual([{ product: 'pb' }]);
  });

  it('dependsOn: another parent empties the pick on that line, as on the record form, and on no other', async () => {
    await mount(['product']);
    await click(lookups()[2]);
    await click(await screen.findByRole('option', { name: /Pump A/ }));
    await click(price(1));
    await click(await screen.findByRole('option', { name: /Price for A, south/ }));
    await waitFor(() => expect(price(1).textContent).toContain('Price for A, south'));

    await click(lookups()[0]);
    await click(await screen.findByRole('option', { name: /Valve B/ }));
    await waitFor(() => expect(price(0).textContent).not.toContain('Price for A'));
    expect(price(1).textContent).toContain('Price for A, south');
  });

  it('dependsOn naming the header scopes a line not saved yet by the header too', async () => {
    const { filters } = await mount([{ field: 'order', param: 'sales_order' }]);
    await click(price(0));
    await waitFor(() => expect(filters).toEqual([{ sales_order: 'o1' }]));
    await click(price(0));
    expect((price(1) as HTMLButtonElement).disabled).toBe(false);
    await click(price(1));
    await waitFor(() => expect(filters.length).toBeGreaterThan(1));
    expect(filters.at(-1)).toEqual({ sales_order: 'o1' });
  });

  it("a person cell applies the field's lookupFilters", async () => {
    const { peopleFilters } = await mount(undefined);
    const grid = screen.getByTestId('line-items');
    const column = [...grid.querySelectorAll('thead th')].findIndex((th) => th.textContent?.includes('Agent'));
    await click(grid.querySelectorAll('tbody tr')[0].children[column].querySelector<HTMLElement>('[data-cell]')!);
    await waitFor(() => expect(screen.getByTestId('line-items-user-panel').textContent).toContain('Uma Reyes'));
    expect(screen.getByTestId('line-items-user-panel').textContent).not.toContain('Vic Stone');
    expect(peopleFilters[0]).toEqual({ department: 'sales', banned: { $ne: true } });
  });

  it('CONTROL: a lookup that declares neither key offers every record', async () => {
    const { filters } = await mount(undefined);
    await click(price(1));
    await waitFor(() => expect(offered()).toHaveLength(ROWS.special_price.length));
    // An unscoped query carries no filter, so none was recorded.
    expect(filters).toEqual([]);
  });
});

describe('dependsOn naming the header, in the entry form (objectstack#45414)', () => {
  const byHeader = {
    ...LINE,
    fields: {
      order: LINE.fields.order,
      special_price: { type: 'lookup', label: 'Special Price', reference: 'special_price', dependsOn: ['order'] },
      note: { type: 'text', label: 'Note' },
    },
  };
  function mountEntry(schema: Record<string, unknown>) {
    const all = source(byHeader as never);
    render(
      <SchemaRendererContext.Provider value={{ dataSource: all.ds } as never}>
        <MasterDetailForm
          dataSource={all.ds as never}
          schema={{
            objectName: 'sales_order', fields: ['name'], ...schema,
            details: [{ childObject: 'order_line', relationshipField: 'order', columns: [{ name: 'special_price' }], formFields: ['special_price', 'note'] }],
          } as never}
        />
      </SchemaRendererContext.Provider>,
    );
    return all;
  }
  const gated = () => screen.queryAllByTestId('lookup-trigger-gated');

  it("the full form of a line not saved yet reads the header's id", async () => {
    const { filters } = mountEntry({ mode: 'edit', recordId: 'o1' });
    await screen.findByTestId('line-items-expand-0');
    await act(async () => { fireEvent.click(screen.getByTestId('line-items-add')); });
    await act(async () => { fireEvent.click(await screen.findByTestId('line-items-expand-1')); });
    const picker = await within(await screen.findByTestId('md-row-form')).findByLabelText(/Special Price/);
    await act(async () => { fireEvent.click(picker); });
    await waitFor(() => expect(filters.at(-1)).toEqual({ order: 'o1' }));
    expect(gated()).toEqual([]);
  });

  it('under a header not saved yet the cell waits: no record can belong to it', async () => {
    const { filters } = mountEntry({ mode: 'create' });
    const add = await screen.findByTestId('line-items-add');
    if (gated().length === 0) await act(async () => { fireEvent.click(add); });
    await waitFor(() => expect(gated().length).toBeGreaterThan(0));
    expect(gated()[0].textContent).toContain('Select Order first');
    expect(filters).toEqual([]);
  });
});
