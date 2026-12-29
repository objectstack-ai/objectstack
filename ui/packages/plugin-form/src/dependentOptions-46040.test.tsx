/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46040 — a line grid's select cell offers on each line what the
 * line's own form offers, and a change of the parent empties the choices that
 * no longer fit, those the grid draws no column for included. Measured through
 * the three hosts that edit child records in place.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { InlineEditProvider, RecordContextProvider, SchemaRendererContext } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { MasterDetailForm } from './MasterDetailForm';
import { LineItemsPanel } from './LineItemsPanel';
import { RecordBodyTableEditor, RecordEditSessionContext } from './RecordBodyTableEditor';
import { deriveColumns, hydrateColumns, offGridDependentColumns } from './deriveMasterDetail';

registerAllFields();
afterEach(() => { cleanup(); localStorage.clear(); });

const fits = (value: string, label: string, product: string) => ({ value, label, visibleWhen: { dialect: 'cel', source: `record.product == '${product}'` } });
const LINE = {
  name: 'order_line',
  fields: {
    order: { type: 'master_detail', label: 'Order', reference: 'sales_order' },
    product: { type: 'select', label: 'Product', options: [{ value: 'pump', label: 'Pump' }, { value: 'valve', label: 'Valve' }] },
    pack: { type: 'select', label: 'Pack', dependsOn: ['product'], options: [fits('crate', 'Crate', 'pump'), fits('bag', 'Bag', 'valve')] },
    special_price: { type: 'lookup', label: 'Special Price', reference: 'special_price', dependsOn: ['product'] },
    finish: { type: 'select', label: 'Finish', options: [fits('painted', 'Painted', 'pump'), { value: 'raw', label: 'Raw' }] },
    locked_price: { type: 'lookup', label: 'Locked Price', reference: 'special_price', dependsOn: ['product'], uiReadonly: true },
    internal: { type: 'lookup', label: 'Internal', reference: 'special_price', dependsOn: ['product'], hidden: true },
    note: { type: 'text', label: 'Note' },
  },
};
const words = { booleanLabel: (on: boolean) => String(on) };
const columnsOf = (...names: string[]) => names.map((name) => ({ name }));

describe('what the columns carry', () => {
  it("a select column carries its field's dependsOn and its options' conditions, derived or authored", () => {
    const expected = { type: 'select', dependsOn: ['product'], dependsOnLabels: { product: 'Product' }, options: LINE.fields.pack.options };
    expect(deriveColumns(LINE, { relationshipField: 'order', ...words }).find((c) => c.name === 'pack')).toMatchObject(expected);
    expect(hydrateColumns(columnsOf('pack'), LINE, words)[0]).toMatchObject(expected);
  });

  it("an option an author listed takes the condition of the field's option, save one it brings", () => {
    const own = { value: 'bag', label: 'Sack', visibleWhen: 'true' };
    const [col] = hydrateColumns([{ name: 'pack', type: 'select', options: [{ value: 'crate', label: 'Big crate' }, own] as never }], LINE, words);
    expect(col.options).toEqual([{ value: 'crate', label: 'Big crate', visibleWhen: LINE.fields.pack.options[0].visibleWhen }, own]);
  });

  it('a select with neither is as it was', () => {
    expect(hydrateColumns(columnsOf('product'), LINE, words)[0]).toEqual({
      name: 'product', type: 'select', label: 'Product', required: false, options: LINE.fields.product.options,
    });
  });

  it("offGridDependentColumns names the line form's dependent fields the grid leaves out", () => {
    const names = (...listed: string[]) => offGridDependentColumns(columnsOf(...listed), LINE, 'order').map((c) => c.name);
    expect(names('product')).toEqual(['pack', 'special_price', 'finish', 'locked_price']);
    expect(names('product', 'pack', 'finish')).toEqual(['special_price', 'locked_price']);
    expect(offGridDependentColumns(columnsOf('product'), LINE, 'order').find((c) => c.name === 'locked_price')).toMatchObject({ uiReadonly: true });
    expect(offGridDependentColumns(columnsOf('product'), undefined, 'order')).toEqual([]);
  });
});

const ORDER = {
  name: 'sales_order',
  fields: { name: { type: 'text', label: 'Name' } },
  fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'order_line', formColumns: columnsOf('product', 'pack', 'note') }],
};
const STORED = { id: 'l1', order: 'o1', product: 'pump', pack: 'crate', special_price: 's1', finish: 'painted', locked_price: 's2', internal: 's3', note: 'a' };

function source() {
  const written = vi.fn(async (ops: unknown[]) => ({ success: true, results: ops.map(() => ({ success: true, data: {} })) }));
  const ds = {
    getObjectSchema: vi.fn(async (name: string) => (name === 'order_line' ? LINE : name === 'sales_order' ? ORDER : { name, fields: {} })),
    find: vi.fn(async (name: string) => {
      const data = name === 'order_line' ? [{ ...STORED }] : [];
      return { data, total: data.length };
    }),
    findOne: vi.fn(async (name: string, id: string) => (name === 'sales_order' ? { id, name: 'Order 1' } : { id })),
    create: vi.fn(), update: vi.fn(async () => ({})), delete: vi.fn(), batchTransaction: written,
    onMutation: () => () => {},
  };
  return { ds, written };
}
type Source = ReturnType<typeof source>['ds'];
const recordPage = (ds: Source, child: React.ReactNode) => (
  <RecordContextProvider objectName="sales_order" recordId="o1" data={{ id: 'o1', name: 'Order 1' }} objectSchema={ORDER} dataSource={ds as never}>
    <InlineEditProvider>{child}</InlineEditProvider>
  </RecordContextProvider>
);
const HOSTS: Array<[string, (ds: Source) => React.ReactElement]> = [
  ['the entry form', (ds) => (
    <MasterDetailForm
      dataSource={ds as never}
      schema={{
        objectName: 'sales_order', mode: 'edit', recordId: 'o1', fields: ['name'],
        details: [{ childObject: 'order_line', relationshipField: 'order', columns: columnsOf('product', 'pack', 'note') }],
      } as never}
    />
  )],
  ["the record page's body table in its edit state", (ds) => recordPage(ds, (
    <RecordEditSessionContext.Provider value={{ register: () => () => {}, reportDirty: () => {}, saving: false }}>
      <RecordBodyTableEditor objectName="order_line" relationshipField="order" />
    </RecordEditSessionContext.Provider>
  ))],
  ['record:line_items', (ds) => recordPage(ds, (
    <LineItemsPanel schema={{ childObject: 'order_line', relationshipField: 'order', parentObject: 'sales_order', parentId: 'o1', columns: columnsOf('product', 'pack', 'note') }} />
  ))],
];

const cell = (name: string) => screen.getByRole('combobox', { name });
const panel = () => within(screen.getByTestId('line-items-select-panel'));
/** A closing panel hands the focus back a moment later, which would close a panel opened before that. */
const closed = (name: string) => waitFor(() => expect(cell(name)).toHaveFocus());
const pick = async (name: string, option: string) => {
  await act(async () => { fireEvent.click(cell(name)); });
  await act(async () => { fireEvent.click(panel().getByRole('option', { name: option })); });
  await closed(name);
};
async function mount(element: (ds: Source) => React.ReactElement) {
  const all = source();
  render(<SchemaRendererContext.Provider value={{ dataSource: all.ds } as never}>{element(all.ds)}</SchemaRendererContext.Provider>);
  await waitFor(() => expect(cell('Pack')).toHaveTextContent('Crate'));
  return all;
}

describe.each(HOSTS)('%s', (_host, element) => {
  it('narrows the select to the line, and empties it when its parent changes', async () => {
    await mount(element);
    await act(async () => { fireEvent.click(cell('Pack')); });
    expect(panel().getAllByRole('option').map((o) => o.textContent)).toEqual(['Crate']);
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: 'Escape' }); });
    await closed('Pack');

    await pick('Product', 'Valve');
    expect(cell('Pack')).toHaveTextContent('—');
    await act(async () => { fireEvent.click(cell('Pack')); });
    expect(panel().getAllByRole('option').map((o) => o.textContent)).toEqual(['Bag']);
  });
});

it('the save writes the fields with no column that the change emptied, and leaves the others alone', async () => {
  const { written } = await mount(HOSTS[2][1]);
  await pick('Product', 'Valve');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
  await waitFor(() => expect(written).toHaveBeenCalled());
  const line = (written.mock.calls[0][0] as Array<{ object?: string; data?: Record<string, unknown> }>).find((op) => op.object === 'order_line');
  expect(line?.data).toMatchObject({ product: 'valve', pack: null, special_price: null, finish: null });
  expect(line?.data).not.toMatchObject({ locked_price: null });
  expect(line?.data).not.toMatchObject({ internal: null });
});
