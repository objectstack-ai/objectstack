/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48142: a bulk action's `confirmText` may print the total of one
 * numeric field over the records the run covers, `{{ sum.<field> }}`.
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import type { BulkActionDef, BulkActionParam } from '@object-ui/types';

import { BulkActionDialog } from '../components/BulkActionDialog';
import { bulkConfirmText } from '../components/bulkConfirmText';

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn() as any;
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const FIELDS = {
  name: { type: 'text' },
  total: { type: 'currency' },
  paid_in: { type: 'text' },
  amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'paid_in' } },
  invoice: { type: 'master_detail', reference: 'invoice' },
  line_amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'invoice.paid_in' } },
  hours: { type: 'number' },
  fixed_hours: { type: 'number', scale: 2 },
  rate: { type: 'percent' },
  done: { type: 'boolean' },
  net: { type: 'formula', returnType: 'currency' },
  label: { type: 'formula', returnType: 'text' },
  weight: { type: 'number', unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
  quantity: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'uom' } },
  uom: { type: 'text' },
};

const money = (value: number, currency: string, tag = 'en-US') =>
  new Intl.NumberFormat(tag, { style: 'currency', currency }).format(value);

function fill(
  source: string,
  rows: Array<Record<string, unknown>>,
  { locale = 'en-US', currency = 'USD' as string | undefined, params = [] as BulkActionParam[], values = {} } = {},
) {
  return bulkConfirmText(
    source,
    { count: rows.length, params, values, sums: { rows, objectFields: FIELDS, standardUnitLabel: (code) => (code === 'KGM' ? 'kg' : undefined) } },
    locale,
    currency,
  );
}

describe('{{ sum.<field> }} in a bulk confirm sentence', () => {
  it('totals the rows, formatted as the list writes the amount', () => {
    const rows = [{ id: '1', total: 1200 }, { id: '2', total: 34.5 }, { id: '3', total: null }];
    expect(fill('Mark {{ count }} invoices paid, {{ sum.total }} in total?', rows))
      .toBe(`Mark 3 invoices paid, ${money(1234.5, 'USD')} in total?`);
    expect(fill('{{sum.total}}', rows, { locale: 'de-DE', currency: 'EUR' })).toBe(money(1234.5, 'EUR', 'de-DE'));
  });

  it('adds decimal strings, leaves no binary residue, and keeps a declared width', () => {
    expect(fill('{{ sum.hours }}', [{ hours: '0.1' }, { hours: 0.2 }])).toBe('0.3');
    expect(fill('{{ sum.fixed_hours }}', [{ fixed_hours: 1.5 }, { fixed_hours: 1.5 }])).toBe('3.00');
    expect(fill('{{ sum.net }}', [{ net: 10 }, { net: 5 }])).toBe(money(15, 'USD'));
  });

  it('gives each currency its own total, and never one across them', () => {
    const rows = [
      { amount: 100, paid_in: 'USD' }, { amount: 50, paid_in: 'EUR' }, { amount: 25, paid_in: 'USD' },
      { amount: null, paid_in: 'JPY' },
    ];
    expect(fill('{{ sum.amount }}', rows)).toBe(`${money(125, 'USD')} + ${money(50, 'EUR')}`);
    // An amount that names no currency stays apart, and takes no one's.
    expect(fill('{{ sum.amount }}', [...rows, { amount: 7, paid_in: null }]))
      .toBe(`${money(125, 'USD')} + ${money(50, 'EUR')} + 7.00`);
  });

  it("reads a parent's currency off the expanded parent", () => {
    expect(fill('{{ sum.line_amount }}', [
      { line_amount: 1, invoice: { id: 'a', paid_in: 'USD' } }, { line_amount: 2, invoice: { id: 'b', paid_in: 'EUR' } },
    ])).toBe(`${money(1, 'USD')} + ${money(2, 'EUR')}`);
  });

  it('names the unit of a quantity, one total per unit', () => {
    expect(fill('{{ sum.weight }}', [{ weight: 2 }, { weight: 3 }])).toBe('5\u00a0kg');
    expect(fill('{{ sum.quantity }}', [{ quantity: 2, uom: 'KGM' }, { quantity: 3, uom: 'BOX' }, { quantity: 4, uom: 'KGM' }]))
      .toBe('6\u00a0kg + 3\u00a0BOX');
  });

  it('ignores a formatter: the total is finished text', () => {
    // Read back as a number, the German 1.234 would be one and a bit.
    expect(fill('{{ sum.hours | number }}', [{ hours: 1234 }], { locale: 'de-DE' })).toBe('1.234');
    expect(fill('{{ sum.hours | currency:EUR }}', [{ hours: 12 }])).toBe('12');
  });

  it('shows the sentence as the author wrote it when the engine refuses another hole', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const source = '{{ sum.hours }} at {{ count | currency }}?';
    expect(bulkConfirmText(source, { count: 1, sums: { rows: [{ hours: 2 }], objectFields: FIELDS } }, 'en-US')).toBe(source);
  });

  it('leaves the name to a param called `sum`', () => {
    const params: BulkActionParam[] = [{ name: 'sum', type: 'number' }];
    expect(fill('Set it to {{ sum }}? {{ sum.total }}', [{ total: 5 }], { params, values: { sum: 9 } })).toBe('Set it to 9? ');
  });

  it('touches no other hole that starts with the word', () => {
    const params: BulkActionParam[] = [{ name: 'summary', type: 'text' }];
    expect(fill('{{ summary }}', [], { params, values: { summary: 'x' } })).toBe('x');
  });

  it.each([
    ['a field the object lacks', '{{ sum.totl }}', [{ total: 1 }], "sum.totl"],
    ['an inherited name', '{{ sum.constructor }}', [{ total: 1 }], "sum.constructor"],
    ['a deeper path', '{{ sum.invoice.total }}', [{ total: 1 }], "sum.invoice.total"],
    ['the bare root', '{{ sum }}', [{ total: 1 }], "no such field"],
    ['a text field', '{{ sum.name }}', [{ name: '12' }], "'text'"],
    ['a percent', '{{ sum.rate }}', [{ rate: 0.1 }], "'percent'"],
    ['a boolean', '{{ sum.done }}', [{ done: true }], "'boolean'"],
    ['a text formula', '{{ sum.label }}', [{ label: '4' }], "'formula'"],
    ['a field no row carries', '{{ sum.total }}', [{ id: '1' }, { id: '2' }], 'may not read'],
    ['amounts whose currency no row carries', '{{ sum.amount }}', [{ amount: 1 }, { amount: 2 }], "'paid_in'"],
    ["a parent's currency behind a bare id", '{{ sum.line_amount }}', [{ line_amount: 1, invoice: 'a' }], "'invoice'"],
  ])('prints a dash and warns for %s', (_what, source, rows, named) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(fill(`All: ${source}.`, rows)).toBe('All: \u2014.');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(named));
  });

  it('prints a dash, with no warning, when every row is empty', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(fill('{{ sum.total }}', [{ total: null }, { total: null }])).toBe('\u2014');
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('BulkActionDialog', () => {
  it('totals the records the run covers', async () => {
    const def: BulkActionDef = {
      name: 'mark_paid', label: 'Mark as paid', operation: 'update', patch: { status: 'paid' },
      confirmText: { dialect: 'template', source: 'Mark {{ count }} invoices paid, {{ sum.total }} in total?' },
    };
    render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <LocalizationProvider value={{ locale: 'en-US', currency: 'USD' }}>
          <BulkActionDialog
            def={def}
            rows={[{ id: 'r1', name: 'INV-1', total: 1000 }, { id: 'r2', name: 'INV-2', total: 250.5 }]}
            resource="invoice"
            dataSource={{ update: vi.fn(async () => ({})), delete: vi.fn(async () => ({})) } as any}
            objectFields={FIELDS as any}
            open
            onClose={() => {}}
          />
        </LocalizationProvider>
      </I18nProvider>,
    );
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(document.getElementById(dialog.getAttribute('aria-describedby') ?? '')?.textContent)
      .toBe(`Mark 2 invoices paid, ${money(1250.5, 'USD')} in total?`));
  });
});
