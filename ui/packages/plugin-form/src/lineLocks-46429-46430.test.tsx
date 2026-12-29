/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46429, objectstack#46430 — a field of a line that the save leaves
 * out takes no input and no pick, in the line grid and in the full form of the
 * line alike, so the amount and the total on the screen are the stored ones.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { SchemaRendererProvider } from '@object-ui/react';
import { MePermissionsProvider } from '@object-ui/permissions';
import { registerAllFields } from '@object-ui/fields';
import { MasterDetailForm } from './MasterDetailForm';

registerAllFields();
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

type Row = Record<string, any>;
type Place = 'grid' | 'form';

const PRODUCTS: Row[] = [
  { id: 'p1', name: 'Widget', price: 25, note: 'A widget', cost: 11, rush: true, list_code: 'W-1', memo: 'from p1' },
  { id: 'p2', name: 'Gadget', price: 50, note: 'A gadget', cost: 22, list_code: 'G-2', memo: 'from p2' },
  { id: 'p3', name: 'Bare', price: 70, note: null, cost: 33, list_code: 'B-3', memo: null },
];

interface Setup {
  lines?: Row[];
  /** Over the line's field definitions. */
  fields?: Record<string, Row>;
  /** Over the grid's columns, by field name. */
  columns?: Record<string, Row>;
  productFields?: Record<string, Row>;
  /** Columns after the fixture's own. */
  extraColumns?: Row[];
  /** Over the document. */
  order?: Row;
  /** The fields this person may not write. */
  refused?: string[];
  /** Over the document's object, and over the line's. */
  orderDef?: Row;
  lineDef?: Row;
}

const NEW_LINE: Row[] = [];
const STORED: Row[] = [{ id: 'l1', order: 'o1', product: 'p1', qty: 2, price: 5, note: 'n', amount: 10 }];
const P = (source: string) => ({ dialect: 'cel', source });

async function mount({ orderDef = {}, lineDef = {}, lines = NEW_LINE, fields = {}, columns = {}, productFields = {}, extraColumns = [], order = {}, refused }: Setup = {}) {
  const lineFields: Record<string, Row> = {
    order: { type: 'master_detail', label: 'Order', reference: 'order' },
    product: { type: 'lookup', label: 'Product', reference: 'product' },
    qty: { type: 'number', label: 'Qty', defaultValue: 1 },
    price: { type: 'number', label: 'Price' },
    note: { type: 'text', label: 'Note' },
    // In the full form only: the grid has no column for it.
    memo: { type: 'text', label: 'Memo' },
    amount: { type: 'number', label: 'Amount' },
  };
  for (const [name, def] of Object.entries(fields)) lineFields[name] = { ...lineFields[name], ...def };
  const schemas: Record<string, unknown> = {
    order: { name: 'order', ...orderDef, fields: { name: { type: 'text', label: 'Name' }, currency: { type: 'text', label: 'Currency' } } },
    product: {
      name: 'product', nameField: 'name',
      fields: {
        name: { type: 'text', label: 'Name' }, price: { type: 'number', label: 'Price' }, note: { type: 'text', label: 'Note' },
        cost: { type: 'number', label: 'Cost' }, list_code: { type: 'text', label: 'Code' }, memo: { type: 'text', label: 'Memo' }, ...productFields,
      },
    },
    order_line: { name: 'order_line', ...lineDef, fields: lineFields },
  };
  const gridColumns = ['product', 'qty', 'price', 'note', 'amount'].map((name) => ({
    name,
    label: lineFields[name].label,
    type: lineFields[name].type,
    ...(name === 'product' ? { reference: 'product' } : {}),
    ...(name === 'amount' ? { computed: true, expr: 'qty * price' } : {}),
    ...columns[name],
  }));
  gridColumns.push(...(extraColumns as typeof gridColumns));
  const stored = lines.map((r) => ({ ...r }));
  const dataSource: any = {
    getObjectSchema: vi.fn(async (name: string) => schemas[name]),
    find: vi.fn(async (name: string, params?: { $filter?: { id?: { $in?: unknown[] } } }) => {
      const wanted = params?.$filter?.id?.$in;
      const all = name === 'product' ? PRODUCTS.filter((r) => !wanted || wanted.includes(r.id)) : stored;
      return { data: all.map((r) => ({ ...r })), total: all.length };
    }),
    findOne: vi.fn(async (name: string, id: string) =>
      name === 'product' ? { ...PRODUCTS.find((r) => r.id === id) } : { id: 'o1', name: 'First', ...order }),
    create: vi.fn(),
    update: vi.fn(),
    batchTransaction: vi.fn(async (ops: any[]) => ({ results: ops.map((op, i) => ({ id: op.id ?? `new${i}`, ...op.data })) })),
    onMutation: () => () => {},
  };
  const may = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
  const permissions: any = {
    authenticated: true,
    objects: { order: may, order_line: may, product: may },
    fields: Object.fromEntries((refused ?? []).map((name) => [`order_line.${name}`, { readable: true, editable: false }])),
    permissionSets: ['sales'],
  };
  const form = (
    <MasterDetailForm
      dataSource={dataSource}
      schema={{
        type: 'object-master-detail-form', objectName: 'order', mode: 'edit', recordId: 'o1',
        details: [{ childObject: 'order_line', relationshipField: 'order', columns: gridColumns, amountField: 'amount', formFields: ['product', 'qty', 'price', 'note', 'memo'] }],
      } as any}
    />
  );
  const { container } = render(
    <SchemaRendererProvider dataSource={dataSource}>
      {refused ? <MePermissionsProvider initialPermissions={permissions}>{form}</MePermissionsProvider> : form}
    </SchemaRendererProvider>,
  );
  await screen.findByTestId(lines.length > 0 ? 'line-items-expand-0' : 'line-items-add');
  const dialog = () => screen.getByTestId('md-row-form');
  /** A field of the open full form, else the cell of the grid's line. */
  const scope = () => within(screen.queryByTestId('md-row-form') ?? (container as HTMLElement));
  const input = (label: string) =>
    scope().getAllByLabelText(label, { exact: false }).find((el) => el instanceof HTMLInputElement) as HTMLInputElement;
  const click = (el: HTMLElement) => act(async () => { fireEvent.click(el); });
  const api = {
    container,
    dataSource,
    dialog,
    value: (label: string) => input(label).value,
    /** Can somebody type in the field: `false` for a locked input and for a field drawn as text. */
    takesInput: (label: string) => scope().queryAllByLabelText(label, { exact: false }).some((el) => el instanceof HTMLInputElement && !el.disabled && !el.readOnly),
    text: () => (screen.queryByTestId('md-row-form') ?? container).textContent ?? '',
    type: (label: string, value: string) => act(async () => { fireEvent.change(input(label), { target: { value } }); }),
    addLine: () => click(screen.getByTestId('line-items-add')),
    open: async (row = 0) => {
      await click(screen.getByTestId(`line-items-expand-${row}`));
      await waitFor(() => expect(dialog().querySelector('[data-field="note"]')).not.toBeNull());
      await waitFor(() => expect(dataSource.getObjectSchema).toHaveBeenCalledWith('product'));
      await act(async () => {});
    },
    press: async (id: string) => { await click(within(dialog()).getByTestId(id)); },
    apply: async () => {
      await click(within(dialog()).getByTestId('md-row-apply'));
      await waitFor(() => expect(screen.queryByTestId('md-row-form')).toBeNull());
    },
    choose: async (name: string) => {
      await click(scope().getAllByTestId(/^lookup-trigger/)[0]);
      const option = await waitFor(() => {
        const el = screen.getAllByRole('option', { hidden: true }).find((o) => (o.getAttribute('title') ?? o.textContent ?? '').includes(name));
        if (!el) throw new Error(`${name} not offered`);
        return el;
      });
      await click(option);
    },
    pick: async (name: string) => {
      await api.choose(name);
      await waitFor(() => expect(scope().getAllByTestId(/^lookup-trigger/)[0].textContent).toContain(name));
    },
    save: async () => {
      await waitFor(() => expect(screen.getByTestId('md-form-submit')).toBeEnabled());
      await act(async () => { fireEvent.submit(container.querySelector('form')!); });
      await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalled());
      return (dataSource.batchTransaction.mock.calls[0][0] as any[]).filter((op) => op.object === 'order_line');
    },
  };
  return api;
}

// A column without its type makes the grid read the line's own fields.
const HYDRATED = { price: { type: undefined }, note: { type: undefined } };
const EUR = { currency: 'EUR' };

const RULES: [string, Setup][] = [
  ['readonlyWhen over the line', { fields: { price: { readonlyWhen: P('record.qty == 2') } } }],
  ['readonlyWhen over the document', { order: EUR, fields: { price: { readonlyWhen: P("parent.currency == 'EUR'") } } }],
  ['uiReadonlyWhen over the line', { fields: { price: { uiReadonlyWhen: P('record.qty == 2') } } }],
  ['uiReadonlyWhen over the document', { order: EUR, fields: { price: { uiReadonlyWhen: P("parent.currency == 'EUR'") } } }],
  ['uiReadonlyWhen of the line object', { lineDef: { uiReadonlyWhen: P('record.qty == 2') } }],
];

describe('the full form of a saved line is judged as an update (objectstack#46430)', () => {
  it.each(RULES)('%s locks the field as it locks the cell, and the line keeps its value', async (_name, setup) => {
    const line = await mount({ lines: STORED, columns: HYDRATED, ...setup });
    expect(line.takesInput('Price')).toBe(false);
    await line.open();
    await waitFor(() => expect(line.takesInput('Price')).toBe(false));
    await line.apply();
    expect(line.value('Price')).toBe('5');
    expect(line.text()).toContain('Total10');
  });

  it.each(RULES)('%s locks nothing in the full form of a new line', async (_name, setup) => {
    const line = await mount({ columns: HYDRATED, ...setup });
    await line.addLine();
    await line.open();
    await line.type('Qty', '2');
    expect(line.takesInput('Price')).toBe(true);
  });

  it('a field no rule locks is typed in and saved, and the locked one is not sent', async () => {
    const line = await mount({ lines: STORED, columns: HYDRATED, fields: { price: { readonlyWhen: P('record.qty >= 2') } } });
    await line.open();
    await line.type('Qty', '3');
    await line.apply();
    const [op] = await line.save();
    expect(op.data).toEqual({ qty: 3, amount: 15 });
  });

  it('a line changed in the grid and not saved is judged as its cell is', async () => {
    const line = await mount({ lines: STORED, columns: HYDRATED, fields: { price: { readonlyWhen: P('record.qty == 2') } } });
    await line.type('Qty', '3');
    expect(line.takesInput('Price')).toBe(true);
    await line.open();
    expect(line.takesInput('Price')).toBe(true);
    await line.type('Qty', '2');
    await waitFor(() => expect(line.takesInput('Price')).toBe(false));
  });

  it('a rule reads the stored line as `previous`', async () => {
    const line = await mount({ lines: STORED, columns: HYDRATED, fields: { memo: { readonlyWhen: P('previous.qty == 2') } } });
    await line.type('Qty', '3');
    await line.open();
    await waitFor(() => expect(line.takesInput('Memo')).toBe(false));
  });

  it('a rule over the document follows an edit of the header that is not saved', async () => {
    const line = await mount({ lines: STORED, columns: HYDRATED, fields: { price: { readonlyWhen: P("parent.currency == 'EUR'") } } });
    await line.type('Currency', 'EUR');
    await line.open();
    await waitFor(() => expect(line.takesInput('Price')).toBe(false));
  });

  it('the form reads and writes no line of its own, and fills nothing on opening', async () => {
    const line = await mount({
      lines: [{ ...STORED[0], price: null, amount: null }], columns: HYDRATED,
      fields: { product: { lookupAutofill: [{ target: 'price', source: 'cost' }] } },
    });
    const reads = line.dataSource.find.mock.calls.filter(([name]: [string]) => name === 'order_line').length;
    await line.open();
    expect(line.value('Price')).toBe('');
    await line.apply();
    expect(line.dataSource.find.mock.calls.filter(([name]: [string]) => name === 'order_line')).toHaveLength(reads);
    expect(line.dataSource.findOne.mock.calls.filter(([name]: [string]) => name === 'order_line')).toEqual([]);
    expect(line.dataSource.update).not.toHaveBeenCalled();
    expect(line.dataSource.batchTransaction).not.toHaveBeenCalled();
  });
});

const LOCKED: [string, Setup][] = [
  ['readonly', { fields: { price: { readonly: true } }, columns: HYDRATED }],
  ['uiReadonly', { fields: { price: { uiReadonly: true } }, columns: HYDRATED }],
  ['readonly, every column typed', { fields: { price: { readonly: true } } }],
  ['readonly, for a person with their rights read', { fields: { price: { readonly: true } }, columns: HYDRATED, refused: [] }],
];

describe.each(LOCKED)('a field nobody writes by hand, shown in the grid: %s (objectstack#46429)', (_name, setup) => {
  it('takes no input on a saved line, which keeps its price and amount', async () => {
    const line = await mount({ lines: STORED, ...setup });
    await waitFor(() => expect(line.takesInput('Price')).toBe(false));
    expect(line.value('Price')).toBe('5');
    await line.type('Qty', '3');
    expect(line.text()).toContain('Total15');
    const [op] = await line.save();
    expect(op.data).toEqual({ qty: 3, amount: 15 });
  });

  it.each(['grid', 'form'] as Place[])('takes no value from a pick on a new line in the %s, so no amount is shown that is not stored', async (place) => {
    const line = await mount(setup);
    await line.addLine();
    expect(line.takesInput('Price')).toBe(false);
    if (place === 'form') await line.open();
    await line.pick('Widget');
    if (place === 'form') await line.apply();
    expect([line.value('Price'), line.value('Note')]).toEqual(['', 'A widget']);
    expect(line.text()).not.toContain('Total25');
    const [op] = await line.save();
    expect(op.data).not.toHaveProperty('price');
    expect(op.data.amount ?? null).toBeNull();
  });

  it('is not said to be the person\'s missing right', async () => {
    const line = await mount({ lines: STORED, ...setup });
    await waitFor(() => expect(line.takesInput('Price')).toBe(false));
    expect(line.text()).not.toContain('permission');
  });
});

it('a copy of a line leaves a readonly price out, and a declared default is shown (objectstack#46429)', async () => {
  const line = await mount({ lines: STORED, columns: HYDRATED, fields: { price: { readonly: true, defaultValue: 7 } } });
  await act(async () => { fireEvent.click(screen.getByTestId('line-items-duplicate-0')); });
  const prices = within(line.container).getAllByLabelText('Price', { exact: false }) as HTMLInputElement[];
  expect(prices.map((el) => el.value)).toEqual(['5', '7']);
  expect(line.text()).toContain('Total24');
});
