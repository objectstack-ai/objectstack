/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45940 — an amount whose currency each line states itself
 * (`currencyMode: 'record'` with a sibling `currencyField`) reads in its own
 * line's currency: the sign and the decimals. The grid asked the COLUMN, and
 * every such column answered with the tenant's currency, so a bill of 1,200
 * yen was shown and printed as `$1,200.00`.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import * as React from 'react';
import { LocalizationProvider } from '@object-ui/i18n';
import { PrintPageProvider } from '@object-ui/react';
import { GridFieldWidget as GridField } from './grid-field/GridFieldWidget';
import type { GridColumn } from './GridField';

afterEach(() => cleanup());

/** `Intl` separates a code from its amount with a no-break space. */
const flat = (s: string | null | undefined): string => (s ?? '').replace(/\u00a0/g, ' ').trim();

const BY_LINE = { currencyMode: 'record', currencyField: 'currency_code' } as const;
const FIELDS = {
  total: { type: 'currency', currencyConfig: BY_LINE },
  net: { type: 'formula', returnType: 'currency', currencyConfig: BY_LINE },
};
const COLUMNS: GridColumn[] = [
  { name: 'name', label: 'Name', type: 'text' },
  { name: 'total', label: 'Total', type: 'currency' },
  { name: 'net', label: 'Net', type: 'currency' },
];
const LINES = [
  { id: 'a', name: 'yen', currency_code: 'JPY', total: 1200, net: 1100 },
  { id: 'b', name: 'dollars', currency_code: 'USD', total: 1200, net: 1100 },
  { id: 'c', name: 'none', currency_code: null, total: 1200, net: 1100 },
  // A reader who may not read the currency field is served no such key.
  { id: 'd', name: 'not served', total: 1200, net: 1100 },
];

function grid(props: Record<string, unknown> = {}, { columns = COLUMNS, print = false, ...cfg }: Record<string, any> = {}) {
  const onChange = vi.fn();
  const body = <GridField {...({ value: LINES, onChange, columnFields: FIELDS, field: { columns, ...cfg }, ...props } as any)} />;
  const { container } = render(
    <LocalizationProvider value={{ currency: 'USD', locale: 'en' }}>
      {print ? <PrintPageProvider value={{ paperSize: 'A4' }}>{body}</PrintPageProvider> : body}
    </LocalizationProvider>,
  );
  return { container, onChange };
}

/** Each line's cells after the line number, as text. */
const cells = (container: HTMLElement) =>
  [...container.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].slice(1).map((td) => flat(td.textContent)));

const EXPECTED = [
  ['yen', '¥1,200', '¥1,100'],
  ['dollars', '$1,200.00', '$1,100.00'],
  ['none', '1,200', '1,100'],
  ['not served', '1,200', '1,100'],
];

describe('an amount in its own line\'s currency (objectstack#45940)', () => {
  it.each([['on the screen', false], ['on a print page', true]])('the read-only table %s, a stored amount and a formula', (_, print) => {
    expect(cells(grid({ readonly: true }, { print }).container)).toEqual(EXPECTED);
  });

  it('list mode reads the same', () => {
    const { container } = grid({ displayMode: 'list', onRowExpand: () => {} });
    expect(cells(container).map((line) => line.slice(0, 3))).toEqual(EXPECTED);
  });

  it('the editable grid: the sign beside the input is the line\'s', () => {
    grid();
    expect(screen.getAllByLabelText('Total').map((input) => flat(input.parentElement?.textContent))).toEqual(['¥', '$', '', '']);
  });

  it('the column makes room for the widest sign on its lines', () => {
    const widthOf = (currency_code: string) => {
      const { container } = grid({ value: [LINES[1], { ...LINES[0], currency_code }] });
      const width = parseInt([...container.querySelectorAll('th')].find((th) => th.textContent === 'Total')!.style.width, 10);
      cleanup();
      return width;
    };
    expect(widthOf('JPY')).toBe(widthOf('USD'));
    expect(widthOf('KWD')).toBeGreaterThan(widthOf('USD'));
  });

  it('a `fixed` definition reads in its own code, and a column no definition stands behind in the tenant\'s', () => {
    const { container } = grid({
      readonly: true,
      columnFields: { total: { type: 'currency', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'EUR' } } },
    });
    expect(cells(container)[0]).toEqual(['yen', '€1,200.00', '$1,100.00']);
  });

  it('a column the host named follows the header, whatever the line holds; a blank header shows no sign', () => {
    const { container } = grid({ readonly: true, columnCurrencies: { total: 'EUR', net: undefined } });
    expect(cells(container)[0]).toEqual(['yen', '€1,200.00', '1,100']);
  });

  it('an authored prefix stays, with the line\'s decimals', () => {
    const { container } = grid({ readonly: true }, { columns: [{ ...COLUMNS[1], prefix: '#' }] });
    expect(cells(container).map(([total]) => total).slice(0, 2)).toEqual(['#1,200', '#1,200.00']);
  });
});

describe('a worked-out amount is stored at its own line\'s decimals (objectstack#45940)', () => {
  const WORKED_OUT: GridColumn[] = [
    { name: 'qty', label: 'Qty', type: 'number' },
    { name: 'price', label: 'Price', type: 'number' },
    { name: 'currency_code', label: 'Currency', type: 'text' },
    { name: 'total', label: 'Total', type: 'currency', computed: true, expr: 'record.qty * record.price' },
  ];
  const line = (currency_code: string | null) => ({ id: 'x', qty: 1, price: 10.1234, currency_code, total: 10 });
  const edited = (code: string | null, label: string, typed: string) => {
    const { onChange } = grid({ value: [line(code)] }, { columns: WORKED_OUT });
    fireEvent.change(screen.getByLabelText(label), { target: { value: typed } });
    const [row] = onChange.mock.calls.at(-1)![0];
    cleanup();
    return row.total;
  };

  it('yen to whole yen, dinar to three places, no code as worked out', () => {
    expect(edited('JPY', 'Qty', '3')).toBe(30);
    expect(edited('KWD', 'Qty', '3')).toBe(30.37);
    expect(edited('KWD', 'Qty', '4')).toBe(40.494);
    expect(edited(null, 'Qty', '2')).toBe(20.2468);
  });

  it('a new code on the line rounds the amount again', () => {
    expect(edited('KWD', 'Currency', 'JPY')).toBe(10);
  });
});

describe('the total over lines in several currencies (objectstack#45940)', () => {
  const totals = (container: HTMLElement) => {
    const cell = container.querySelector('[data-testid="line-items-total"]')!;
    return cell.children.length > 0 ? [...cell.children].map((el) => flat(el.textContent)) : [flat(cell.textContent)];
  };
  const LEDGER = [
    { id: 'a', currency_code: 'JPY', total: 1200 },
    { id: 'b', currency_code: 'USD', total: 100.5 },
    { id: 'c', currency_code: 'USD', total: 200 },
    // A line with no amount brings no currency into the total.
    { id: 'd', currency_code: 'EUR', total: null },
  ];

  it.each([['read-only', { readonly: true }], ['editable', {}]])('%s: one sum for each currency, never one mixed sum', (_, props) => {
    expect(totals(grid({ value: LEDGER, ...props }, { totalField: 'total' }).container)).toEqual(['¥1,200', '$300.50']);
  });

  it('an amount with no currency is a sum of its own, without a sign', () => {
    const value = [...LEDGER, { id: 'e', currency_code: '', total: 7 }];
    expect(totals(grid({ value, readonly: true }, { totalField: 'total' }).container)).toEqual(['¥1,200', '$300.50', '7']);
  });

  it('under a column that is not drawn, too', () => {
    const { container } = grid(
      { value: LEDGER, readonly: true, offGridColumns: [COLUMNS[1]] },
      { totalField: 'total', columns: [COLUMNS[0]] },
    );
    expect(totals(container)).toEqual(['¥1,200', '$300.50']);
  });

  it('lines in one currency keep the plain total they had', () => {
    const value = LEDGER.slice(1);
    expect(totals(grid({ value, readonly: true }, { totalField: 'total' }).container)).toEqual(['300.5']);
  });

  it('on paper the column is as wide as its widest sum', () => {
    const wide = [{ id: 'a', currency_code: 'JPY', total: 1 }, { id: 'b', currency_code: 'KWD', total: 999999 }, { id: 'c', currency_code: 'KWD', total: 999999 }];
    const sheet = (value: unknown) => grid({ value, readonly: true }, { print: true, totalField: 'total', columns: [COLUMNS[1]] }).container.querySelector('style')!.textContent!.replace(/"[^"]*"/g, '');
    const summed = sheet(wide);
    cleanup();
    // The same lines with the sum itself written as a line ask for the same width.
    expect(summed).toBe(sheet([{ id: 'a', currency_code: 'KWD', total: 1999998 }]));
  });
});
