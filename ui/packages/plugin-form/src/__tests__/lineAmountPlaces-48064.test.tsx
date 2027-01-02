/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48064 — on every host of the line grid, an amount typed with more
 * decimal places than its line's currency has is refused on its cell, and the
 * save writes nothing. An amount stored that way holds up no save.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, fireEvent, cleanup, screen } from '@testing-library/react';
import React from 'react';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import { RecordContextProvider, SchemaRendererProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { LineItemsPanel } from '../LineItemsPanel';
import { MasterDetailForm } from '../MasterDetailForm';

registerAllFields();
afterEach(() => {
  cleanup();
  onError.mockClear();
});

const BILL = {
  name: 'bill',
  fields: {
    name: { type: 'text', label: 'Name' },
    currency_code: { type: 'text', label: 'Currency' },
    total: { type: 'currency', label: 'Total', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
    customer: { type: 'master_detail', label: 'Customer', reference: 'customer' },
  },
};
const CUSTOMER = { name: 'customer', fields: { title: { type: 'text', label: 'Title' }, currency: { type: 'text', label: 'Currency' } } };
const STORED = [
  { id: 'b1', name: 'dollars', currency_code: 'USD', total: 10.999, customer: 'c1' },
  { id: 'b2', name: 'yen', currency_code: 'JPY', total: 1200, customer: 'c1' },
  { id: 'b3', name: 'none', currency_code: null, total: 1, customer: 'c1' },
];
const COLUMNS = [
  { name: 'name', label: 'Name', type: 'text' },
  { name: 'total', label: 'Total', type: 'currency' },
];
const TOO_MANY = 'Decimal places allowed in Total: 2';

const source = (bill: unknown = BILL, customer: Record<string, unknown> = {}) => ({
  getObjectSchema: vi.fn(async (name: string) => (name === 'bill' ? bill : CUSTOMER)),
  find: vi.fn(async () => ({ data: STORED.map((r) => ({ ...r })) })),
  findOne: vi.fn(async () => ({ id: 'c1', title: 'Acme', ...customer })),
  customer: { id: 'c1', title: 'Acme', ...customer },
  batchTransaction: vi.fn(async (ops: any[]) => ({ results: ops.map((op) => ({ id: op.id, ...op.data })) })),
  onMutation: () => () => {},
}) as any;
const page = (children: React.ReactNode) =>
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <LocalizationProvider value={{ locale: 'en-US', timezone: 'UTC', currency: 'USD' } as any}>{children}</LocalizationProvider>
    </I18nProvider>,
  );

const onError = vi.fn();
/** Each host: how it opens, its Save, and what it has said about a save it did not send. */
const HOSTS: Array<[string, (ds: any) => void, () => HTMLElement, () => unknown]> = [
  ['LineItemsPanel', (ds) => page(
    <SchemaRendererProvider dataSource={ds}>
      <RecordContextProvider objectName="customer" recordId="c1" data={ds.customer} objectSchema={CUSTOMER} dataSource={ds}>
        <LineItemsPanel schema={{ childObject: 'bill', relationshipField: 'customer', parentObject: 'customer', parentId: 'c1', columns: COLUMNS } as any} />
      </RecordContextProvider>
    </SchemaRendererProvider>,
  ), () => screen.getByRole('button', { name: 'Save' }), () => screen.queryByRole('alert')?.textContent],
  ['MasterDetailForm', (ds) => page(
    <MasterDetailForm
      schema={{ objectName: 'customer', mode: 'edit', recordId: 'c1', fields: ['title'], details: [{ childObject: 'bill', relationshipField: 'customer', columns: COLUMNS }], onSuccess: vi.fn(), onError } as any}
      dataSource={ds}
    />,
  ), () => screen.getByTestId('md-form-submit'), () => onError.mock.calls[0]?.[0]?.message],
];

describe.each(HOSTS)('an amount typed in a line of %s', (_name, open, saveButton, told) => {
  const cell = (line: number, column: number) => document.querySelector(`[data-cell="${line}-${column}"]`) as HTMLInputElement;
  const type = (line: number, column: number, value: string) => {
    fireEvent.change(cell(line, column), { target: { value } });
    fireEvent.blur(cell(line, column));
  };
  const ready = () => waitFor(() => expect(cell(2, 1)).not.toBeNull());
  const written = (ds: any) => (ds.batchTransaction.mock.calls[0][0] as any[]).filter((op) => op.object === 'bill').map((op) => [op.id, op.data]);

  it('with too many decimal places is refused on its cell, and saved once corrected', async () => {
    const ds = source();
    open(ds);
    await ready();
    type(1, 1, '12.5');
    type(0, 1, '12.999');
    await waitFor(() => expect(cell(0, 1).getAttribute('aria-invalid')).toBe('true'));
    expect(screen.getAllByText(TOO_MANY)).toHaveLength(1);
    // Judged by its own line's currency: no decimals in yen.
    expect(screen.getAllByText('Total must be a whole number')).toHaveLength(1);
    fireEvent.click(saveButton());
    await waitFor(() => expect(told()).toBe(`Row 1: ${TOO_MANY}; Row 2: Total must be a whole number`));
    expect(ds.batchTransaction).not.toHaveBeenCalled();
    expect(cell(0, 1).value).toBe('12.999');

    type(0, 1, '12.99');
    type(1, 1, '12');
    fireEvent.click(saveButton());
    await waitFor(() => expect(ds.batchTransaction).toHaveBeenCalledTimes(1));
    expect(written(ds)).toEqual([['b1', { total: 12.99 }], ['b2', { total: 12 }]]);
  });

  it('with too many decimal places holds up the other lines too, until its line is removed', async () => {
    const ds = source();
    open(ds);
    await ready();
    type(1, 1, '1300');
    type(0, 1, '12.999');
    fireEvent.click(saveButton());
    await waitFor(() => expect(told()).toBe(`Row 1: ${TOO_MANY}`));
    expect(ds.batchTransaction).not.toHaveBeenCalled();
    expect(screen.getByTestId('line-items-amount-refused-0').textContent).toBe(TOO_MANY);

    fireEvent.click(screen.getByTestId('line-items-remove-0'));
    fireEvent.click(saveButton());
    await waitFor(() => expect(ds.batchTransaction).toHaveBeenCalledTimes(1));
    expect(written(ds)).toEqual(expect.arrayContaining([['b2', { total: 1300 }], ['b1', undefined]]));
  });

  it('is judged by the currency its document names, where its field follows that one', async () => {
    const follows = { ...BILL, fields: { ...BILL.fields, total: { ...BILL.fields.total, currencyConfig: { currencyMode: 'record', currencyField: 'customer.currency' } } } };
    const ds = source(follows, { currency: 'JPY' });
    open(ds);
    await ready();
    type(0, 1, '12.5');
    await waitFor(() => expect(screen.getAllByText('Total must be a whole number')).toHaveLength(1));
    fireEvent.click(saveButton());
    await waitFor(() => expect(told()).toBe('Row 1: Total must be a whole number'));
    expect(ds.batchTransaction).not.toHaveBeenCalled();
  });

  // objectstack#48129: in a line's own currency, and in its document's.
  it.each([['currency_code', {}], ['customer.currency', { currency: 'USD' }]])(
    'is meant where its field declares `maxDecimals: any` (`%s`)',
    async (currencyField, customer) => {
      const total = { ...BILL.fields.total, currencyConfig: { currencyMode: 'record', currencyField, maxDecimals: 'any' } };
      const ds = source({ ...BILL, fields: { ...BILL.fields, total } }, customer);
      open(ds);
      await ready();
      type(0, 1, '0.0125');
      expect(cell(0, 1).getAttribute('aria-invalid')).not.toBe('true');
      fireEvent.click(saveButton());
      await waitFor(() => expect(ds.batchTransaction).toHaveBeenCalledTimes(1));
      expect(written(ds)).toEqual([['b1', { total: 0.0125 }]]);
    },
  );

  it('is refused where its field declares `maxDecimals: currency` and follows its document (objectstack#48129)', async () => {
    const total = { ...BILL.fields.total, currencyConfig: { currencyMode: 'record', currencyField: 'customer.currency', maxDecimals: 'currency' } };
    const ds = source({ ...BILL, fields: { ...BILL.fields, total } }, { currency: 'KWD' });
    open(ds);
    await ready();
    type(0, 1, '1.2345');
    fireEvent.click(saveButton());
    await waitFor(() => expect(told()).toBe('Row 1: Decimal places allowed in Total: 3'));
    expect(ds.batchTransaction).not.toHaveBeenCalled();
  });

  it('stored with too many, or in a line that names no currency, holds up nothing', async () => {
    const ds = source();
    open(ds);
    await ready();
    expect(screen.queryByText(TOO_MANY)).toBeNull();
    type(0, 0, 'renamed');
    type(2, 1, '1.2345');
    fireEvent.click(saveButton());
    await waitFor(() => expect(ds.batchTransaction).toHaveBeenCalledTimes(1));
    expect(written(ds)).toEqual([['b1', { name: 'renamed' }], ['b3', { total: 1.2345 }]]);
  });
});
