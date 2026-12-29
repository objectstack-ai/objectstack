/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45940 — on every host of the line grid, an amount whose currency
 * its own line states is drawn, and worked out, in that line's currency. The
 * grid's half is in `@object-ui/fields` (`GridField.lineCurrency-45940`); here
 * the child's own definitions reach it, and the amount a host works out itself
 * for a new line (`settleRows`) is rounded by the same currency.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, fireEvent, cleanup, screen } from '@testing-library/react';
import React from 'react';
import { LocalizationProvider } from '@object-ui/i18n';
import { RecordContextProvider, SchemaRendererProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { LineItemsPanel } from '../LineItemsPanel';
import { MasterDetailForm } from '../MasterDetailForm';
import { RecordBodyTableEditor, RecordEditSessionContext, type BodyTableEditHandle } from '../RecordBodyTableEditor';
import { currencyFieldDefsOf, lineColumnCurrencies } from '../parentCurrencyColumns';

registerAllFields();
afterEach(cleanup);

const cel = (source: string) => ({ dialect: 'cel', source });
const BY_LINE = { currencyMode: 'record', currencyField: 'currency_code' };
const BILL = {
  name: 'bill',
  fields: {
    name: { type: 'text', label: 'Name' },
    qty: { type: 'number', label: 'Qty', defaultValue: 1 },
    // Filled by the host after the line is drawn, so the host works out `total`.
    price: { type: 'number', label: 'Price', defaultValue: cel('record.qty * 10.1234') },
    currency_code: { type: 'text', label: 'Currency', valueDomain: 'iso_4217_currency', defaultValue: 'JPY' },
    total: { type: 'currency', label: 'Total', currencyConfig: BY_LINE },
    worked_out: { type: 'currency', label: 'Worked out', currencyConfig: BY_LINE, expression: cel('record.qty * record.price') },
    net: { type: 'formula', returnType: 'currency', label: 'Net', currencyConfig: BY_LINE, expression: cel('record.total') },
    paid: { type: 'summary', label: 'Paid', currencyConfig: BY_LINE, summaryOperations: { object: 'payment', field: 'amount', function: 'sum' } },
    customer: { type: 'master_detail', label: 'Customer', reference: 'customer' },
  },
};
const CUSTOMER = { name: 'customer', fields: { title: { type: 'text', label: 'Title' } } };
const STORED = [
  { id: 'b1', name: 'yen', currency_code: 'JPY', total: 1200, net: 1100, paid: 1000, customer: 'c1' },
  { id: 'b2', name: 'dollars', currency_code: 'USD', total: 1200, net: 1100, paid: 1000, customer: 'c1' },
  { id: 'b3', name: 'none', currency_code: null, total: 1200, net: 1100, paid: 1000, customer: 'c1' },
];
const WORKED_OUT = [
  { name: 'name', label: 'Name', type: 'text' },
  { name: 'qty', label: 'Qty', type: 'number' },
  { name: 'price', label: 'Price', type: 'number' },
  { name: 'currency_code', label: 'Currency', type: 'text' },
  { name: 'total', label: 'Total', type: 'currency', computed: true, expr: 'record.qty * record.price' },
];

const flat = (s: string | null | undefined) => (s ?? '').replace(/\u00a0/g, ' ').trim();
const source = (rows: object[]) => ({
  getObjectSchema: vi.fn(async (name: string) => (name === 'bill' ? BILL : CUSTOMER)),
  find: vi.fn(async () => ({ data: rows.map((r) => ({ ...r })) })),
  findOne: vi.fn(async () => null),
  batchTransaction: vi.fn(async (_ops: any[]) => ({ results: [{ id: 'c1' }, { id: 'n1' }] })),
  onMutation: () => () => {},
}) as any;
const page = (children: React.ReactNode) =>
  render(<LocalizationProvider value={{ locale: 'en-US', timezone: 'UTC', currency: 'USD' } as any}>{children}</LocalizationProvider>);
const panel = (ds: any, props: Record<string, unknown>) => page(
  <SchemaRendererProvider dataSource={ds}>
    <LineItemsPanel schema={{ childObject: 'bill', relationshipField: 'customer', parentObject: 'customer', parentId: 'c1', ...props } as any} />
  </SchemaRendererProvider>,
);
/** What the grid shows for a worked-out total, once the host has filled the price it is worked out from. */
const shownTotal = () => flat(document.querySelector('[data-computed="total"]')?.textContent);

describe('record:line_items lists amounts in each line\'s own currency (objectstack#45940)', () => {
  it('a stored amount, a formula and a roll-up, from the child\'s own definitions', async () => {
    const { container } = panel(source(STORED), {
      readonly: true,
      columns: ['name', 'total', 'net', 'paid'].map((name) => ({ name })),
    });
    await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(3));
    await waitFor(() => expect(flat(container.textContent)).toContain('¥1,200'));
    const lines = [...container.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].slice(2).map((td) => flat(td.textContent)));
    expect(lines).toEqual([
      ['¥1,200', '¥1,100', '¥1,000'],
      ['$1,200.00', '$1,100.00', '$1,000.00'],
      ['1,200', '1,100', '1,000'],
    ]);
  });
});

describe('an amount the host works out on a new line takes that line\'s decimals (objectstack#45940)', () => {
  // The quantity comes last: the grid works the total out over the old price,
  // the host fills the new price and works it out again, 2 x 20.2468.
  const addLine = async () => {
    fireEvent.click(await screen.findByTestId('line-items-add'));
    await waitFor(() => expect(shownTotal()).toBe('¥10'));
    fireEvent.change(document.querySelector('[data-cell="0-0"]')!, { target: { value: 'Bolts' } });
    fireEvent.change(document.querySelector('[data-cell="0-1"]')!, { target: { value: '2' } });
    await waitFor(() => expect(shownTotal()).toBe('¥40'));
  };

  it('LineItemsPanel', async () => {
    const ds = source([]);
    panel(ds, { columns: WORKED_OUT });
    await addLine();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(ds.batchTransaction).toHaveBeenCalledTimes(1));
    const ops = ds.batchTransaction.mock.calls[0][0] as Array<{ object: string; data: Record<string, unknown> }>;
    expect(ops.find((op) => op.object === 'bill')!.data).toMatchObject({ currency_code: 'JPY', total: 40 });
  });

  it('MasterDetailForm', async () => {
    const ds = source([]);
    page(
      <MasterDetailForm
        schema={{ objectName: 'customer', mode: 'create', fields: ['title'], details: [{ childObject: 'bill', relationshipField: 'customer', columns: WORKED_OUT }], onSuccess: vi.fn() } as any}
        dataSource={ds}
      />,
    );
    await addLine();
    fireEvent.click(screen.getByTestId('md-form-submit'));
    await waitFor(() => expect(ds.batchTransaction).toHaveBeenCalledTimes(1));
    expect(ds.batchTransaction.mock.calls[0][0][1].data).toMatchObject({ currency_code: 'JPY', total: 40 });
  });
});

describe('RecordBodyTableEditor (objectstack#45940)', () => {
  it('the sign beside a stored line\'s amount is that line\'s, and so are a new line\'s decimals', async () => {
    let handle: BodyTableEditHandle | null = null;
    const session = { register: (h: BodyTableEditHandle) => { handle = h; return () => {}; }, reportDirty: vi.fn(), saving: false };
    page(
      <RecordContextProvider objectName="customer" recordId="c1" dataSource={source(STORED) as never}>
        <RecordEditSessionContext.Provider value={session as never}>
          <RecordBodyTableEditor objectName="bill" relationshipField="customer" />
        </RecordEditSessionContext.Provider>
      </RecordContextProvider>,
    );
    const rows = () => (handle as BodyTableEditHandle | null)?.snapshot()?.rows ?? [];
    await waitFor(() => expect(rows()).toHaveLength(3));
    const signs = () => screen.getAllByLabelText('Total').map((input) => flat(input.parentElement?.textContent));
    await waitFor(() => expect(signs()).toEqual(['¥', '$', '']));
    fireEvent.click(screen.getByTestId('line-items-add'));
    await waitFor(() => expect(rows()[3]).toMatchObject({ currency_code: 'JPY', price: 10.1234, worked_out: 10 }));
  });
});

describe('lineColumnCurrencies', () => {
  const FIELDS = {
    ...BILL.fields,
    advance: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'customer.currency_code' } },
    fee: { type: 'currency' },
  };
  it('the header\'s code for a column that follows it, the line\'s or the home currency for every other amount', () => {
    const defs = currencyFieldDefsOf(FIELDS);
    expect(Object.keys(defs ?? {})).toEqual(['total', 'worked_out', 'net', 'paid', 'advance', 'fee']);
    expect(lineColumnCurrencies({ currency_code: 'KWD' }, { advance: 'EUR' }, defs, 'USD'))
      .toEqual({ total: 'KWD', worked_out: 'KWD', net: 'KWD', paid: 'KWD', advance: 'EUR', fee: 'USD' });
    expect(lineColumnCurrencies({}, { advance: undefined }, defs, 'USD'))
      .toEqual({ total: undefined, worked_out: undefined, net: undefined, paid: undefined, advance: undefined, fee: 'USD' });
    expect(lineColumnCurrencies({}, undefined, undefined, 'USD')).toEqual({});
  });
});
