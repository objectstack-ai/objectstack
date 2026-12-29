/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46010 — the Subtotal, Tax and Total under a form's lines never
 * add two currencies. A line of 1,200 yen and one of 1,200 dollars used to read
 * Subtotal 2,400.00 and Total 2,640.00. The three amounts now stand once for
 * each currency the lines hold, each with that currency's sign and decimals.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, waitFor, screen, fireEvent, within } from '@testing-library/react';
import * as React from 'react';
import { LocalizationProvider } from '@object-ui/i18n';
import { registerAllFields } from '@object-ui/fields';
import { MasterDetailForm } from './MasterDetailForm';

registerAllFields();
afterEach(cleanup);

const BY_LINE = { currencyMode: 'record', currencyField: 'currency_code' };
const FIXED_EUR = { currencyMode: 'fixed', defaultCurrency: 'EUR' };
const BY_HEADER = { currencyMode: 'record', currencyField: 'claim.currency_code' };
const CLAIM = {
  name: 'claim',
  fields: {
    title: { type: 'text', label: 'Title' },
    currency_code: { type: 'text', label: 'Currency' },
    tax_rate: { type: 'number', label: 'Tax Rate' },
  },
};
const child = (name: string, currencyConfig?: object) => ({
  name,
  fields: {
    name: { type: 'text', label: 'Name' },
    currency_code: { type: 'text', label: 'Currency' },
    amount: { type: 'currency', label: 'Amount', ...(currencyConfig ? { currencyConfig } : {}) },
    claim: { type: 'master_detail', label: 'Claim', reference: 'claim' },
  },
});
type Line = Record<string, unknown>;
const line = (id: string, currency_code: string | null, amount: number | null): Line => ({ id, name: id, currency_code, amount, claim: 'c1' });

/** The edit form over stored lines, tax 10%, for a tenant in dollars. */
async function open(collections: Record<string, { config?: object; lines: Line[]; refused?: boolean }>, header: Line = {}) {
  const dataSource = {
    getObjectSchema: vi.fn(async (name: string) => (name === 'claim' ? CLAIM : child(name, collections[name].config))),
    find: vi.fn(async (name: string) => {
      if (collections[name]?.refused) throw new Error('not now');
      return { data: (collections[name]?.lines ?? []).map((l) => ({ ...l })) };
    }),
    findOne: vi.fn(async () => ({ id: 'c1', title: 'Trip', tax_rate: 10, ...header })),
    batchTransaction: vi.fn(),
    onMutation: () => () => {},
  } as any;
  render(
    <LocalizationProvider value={{ locale: 'en-US', timezone: 'UTC', currency: 'USD' } as any}>
      <MasterDetailForm
        schema={{
          objectName: 'claim', mode: 'edit', recordId: 'c1', fields: ['title', 'tax_rate', 'currency_code'],
          details: Object.keys(collections).map((name) => ({
            childObject: name, relationshipField: 'claim', amountField: 'amount', columns: ['name', 'currency_code', 'amount'].map((n) => ({ name: n })),
          })),
        } as any}
        dataSource={dataSource}
      />
    </LocalizationProvider>,
  );
  const lines = Object.values(collections).reduce((n, c) => n + c.lines.length, 0);
  await waitFor(() => expect(document.querySelectorAll('[data-testid="line-items-row"], tbody tr').length).toBeGreaterThanOrEqual(lines));
}

const flat = (el: HTMLElement) => (el.textContent ?? '').replace(/\u00a0/g, ' ').trim();
/** Subtotal, tax and total of each block, in the order they stand. */
const blocks = () => within(screen.getByTestId('md-totals')).getAllByTestId('md-totals-currency').map((block) =>
  ['md-subtotal', 'md-tax', 'md-grand-total'].map((id) => flat(within(block).getByTestId(id))));

describe('the document totals keep currencies apart (objectstack#46010)', () => {
  it('lines in two currencies: the three amounts once for each, and no sum of both', async () => {
    await open({ bill: { config: BY_LINE, lines: [line('a', 'JPY', 1200), line('b', 'USD', 1200), line('c', 'JPY', 300)] } });
    await waitFor(() => expect(blocks()).toEqual([
      ['¥1,500', '¥150', '¥1,650'],
      ['$1,200.00', '$120.00', '$1,320.00'],
    ]));
    expect(screen.getByTestId('md-totals').textContent).not.toMatch(/2,400|2,700|2,640|2,970/);
  });

  it('lines all in one currency of their own: that currency\'s sign and decimals', async () => {
    await open({ bill: { config: BY_LINE, lines: [line('a', 'JPY', 1200), line('b', 'JPY', 1200)] } });
    await waitFor(() => expect(blocks()).toEqual([['¥2,400', '¥240', '¥2,640']]));
  });

  it('a line with no code stands apart, without a sign', async () => {
    await open({ bill: { config: BY_LINE, lines: [line('a', 'JPY', 1200), line('b', null, 1200)] } });
    await waitFor(() => expect(blocks()).toEqual([
      ['¥1,200', '¥120', '¥1,320'],
      ['1,200.00', '120.00', '1,320.00'],
    ]));
  });

  it('a line with no amount brings no block of its own', async () => {
    await open({ bill: { config: BY_LINE, lines: [line('a', 'JPY', 1200), line('b', 'USD', null)] } });
    await waitFor(() => expect(blocks()).toEqual([['¥1,200', '¥120', '¥1,320']]));
  });

  it('follows the lines as they are typed: a line moved to another currency moves its amount', async () => {
    await open({ bill: { config: BY_LINE, lines: [line('a', 'JPY', 1200), line('b', 'USD', 1200)] } });
    await waitFor(() => expect(blocks()).toHaveLength(2));
    fireEvent.change(document.querySelector('[data-cell="1-1"]')!, { target: { value: 'JPY' } });
    await waitFor(() => expect(blocks()).toEqual([['¥2,400', '¥240', '¥2,640']]));
  });

  it('two collections in two currencies are two blocks, and in one currency one', async () => {
    await open({ bill: { lines: [line('a', null, 100)] }, fee: { config: FIXED_EUR, lines: [line('f', null, 50)] } });
    await waitFor(() => expect(blocks()).toEqual([['$100.00', '$10.00', '$110.00'], ['€50.00', '€5.00', '€55.00']]));
    cleanup();
    await open({ bill: { lines: [line('a', null, 100)] }, fee: { lines: [line('f', null, 50)] } });
    await waitFor(() => expect(blocks()).toEqual([['$150.00', '$15.00', '$165.00']]));
  });

  it('while one table is not read, one block of dashes, whatever currencies the other holds', async () => {
    await open({
      bill: { config: BY_LINE, lines: [line('a', 'JPY', 1200), line('b', 'USD', 1200)] },
      fee: { lines: [], refused: true },
    });
    await waitFor(() => expect(blocks()).toEqual([['—', '—', '—']]));
    expect(document.querySelector('[data-cell="1-1"]')).not.toBeNull();
  });

  it('an amount that follows the header reads in the header\'s currency, as before', async () => {
    await open({ bill: { config: BY_HEADER, lines: [line('a', 'JPY', 100), line('b', 'USD', 50)] } }, { currency_code: 'EUR' });
    await waitFor(() => expect(blocks()).toEqual([['€150.00', '€15.00', '€165.00']]));
  });

  it('with no lines there is one block, in the currency the amount states or with no sign', async () => {
    await open({ bill: { config: FIXED_EUR, lines: [] } });
    await waitFor(() => expect(blocks()).toEqual([['€0.00', '€0.00', '€0.00']]));
    cleanup();
    await open({ bill: { config: BY_LINE, lines: [] } });
    await waitFor(() => expect(blocks()).toEqual([['0.00', '0.00', '0.00']]));
  });
});
