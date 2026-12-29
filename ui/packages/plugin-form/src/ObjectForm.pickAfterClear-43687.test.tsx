/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43687: in a record form, what an earlier pick filled in follows
 * the next pick, also when the lookup was cleared in between, or when a pick
 * in between wrote nothing into the field (its amount is in another currency,
 * or its record does not carry the field). A value a person typed stays.
 *
 * Every case goes through ObjectForm and the real lookup, and reads the value
 * the form saves. The line grid's half is
 * `GridField.pickKeepsText-43252.test.tsx` in `@object-ui/fields`.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, fireEvent, screen, act, cleanup } from '@testing-library/react';
import React from 'react';

import { ObjectForm } from './ObjectForm';
import { registerAllFields } from '@object-ui/fields';
import { SchemaRendererContext } from '@object-ui/react';
import { LocalizationProvider } from '@object-ui/i18n';

registerAllFields();
afterEach(cleanup);

const SCHEMAS: Record<string, unknown> = {
  // A quote line priced in yen; the catalog prices each product in its own currency.
  quote_line: {
    name: 'quote_line',
    fields: {
      product: {
        type: 'lookup',
        label: 'Product',
        reference: 'product',
        lookupAutofill: [
          { target: 'unit_price', source: 'list_price' },
          { target: 'description', source: 'summary' },
        ],
      },
      unit_price: { type: 'currency', label: 'Unit Price', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'JPY' } },
      description: { type: 'text', label: 'Description' },
    },
  },
  product: {
    name: 'product',
    fields: {
      name: { type: 'text', label: 'Name' },
      currency_code: { type: 'text', label: 'Currency' },
      list_price: { type: 'currency', label: 'List Price', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
      summary: { type: 'text', label: 'Summary' },
    },
  },
};
const PRODUCTS: Record<string, unknown>[] = [
  { id: 'y1', name: 'Yen lamp', currency_code: 'JPY', list_price: 80, summary: 'A lamp' },
  { id: 'y2', name: 'Yen chair', currency_code: 'JPY', list_price: 60, summary: 'A chair' },
  { id: 'e1', name: 'Euro desk', currency_code: 'EUR', list_price: 90, summary: 'A desk' },
  { id: 'n1', name: 'Unpriced', currency_code: 'JPY', summary: 'No price served' },
];
const LINE = { id: 'l9', product: 'y1', unit_price: 80, description: 'A lamp' };

const makeDS = () => ({
  getObjectSchema: vi.fn(async (name: string) => SCHEMAS[name]),
  find: vi.fn(async (_name: string, params?: { $filter?: { id?: { $in?: unknown[] } } }) => {
    const wanted = params?.$filter?.id?.$in;
    const rows = PRODUCTS.filter((r) => !wanted || wanted.includes(r.id));
    return { data: rows.map((r) => ({ ...r })), total: rows.length };
  }),
  findOne: vi.fn(async (name: string, id: string) => {
    const row = [...PRODUCTS, ...(name === 'quote_line' ? [LINE] : [])].find((r) => r.id === id);
    return row ? { ...row } : null;
  }),
  create: vi.fn(async (_o: string, d: Record<string, unknown>) => ({ id: 'l1', ...d })),
  update: vi.fn(async (_o: string, id: string, d: Record<string, unknown>) => ({ id, ...d })),
});

const field = (name: string) => document.querySelector(`input[name="${name}"]`) as HTMLInputElement | null;
const price = () => field('unit_price')?.value ?? '';
const type = async (name: string, value: string) => {
  await act(async () => { fireEvent.change(field(name)!, { target: { value } }); });
};

async function open(schema: Record<string, unknown> = { mode: 'create' }) {
  const ds = makeDS();
  render(
    <LocalizationProvider value={{ currency: 'USD' }}>
      <SchemaRendererContext.Provider value={{ dataSource: ds } as never}>
        <ObjectForm schema={{ type: 'object-form', objectName: 'quote_line', ...schema } as any} dataSource={ds as any} />
      </SchemaRendererContext.Provider>
    </LocalizationProvider>,
  );
  await waitFor(() => { if (!field('description') || !field('unit_price')) throw new Error('form not ready'); });
  // The pick judges a price by its field on the product's schema.
  await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalledWith('product'));
  await act(async () => { await ds.getObjectSchema.mock.results.at(-1)?.value; });
  return ds;
}
async function openList() {
  await act(async () => { fireEvent.click(await screen.findByTestId('lookup-trigger-product')); });
}
async function pick(name: string) {
  await openList();
  const option = await waitFor(() => {
    const el = screen.getAllByRole('option').find((o) => (o.getAttribute('title') ?? o.textContent ?? '').includes(name));
    if (!el) throw new Error(`${name} not offered`);
    return el;
  }, { timeout: 3000 });
  await act(async () => { fireEvent.click(option); });
  await waitFor(() => expect(screen.getByTestId('lookup-trigger-product').textContent).toContain(name));
}
async function clear() {
  await openList();
  await act(async () => { fireEvent.click(await screen.findByTestId('lookup-footer-clear')); });
  await waitFor(() => expect(screen.getByTestId('lookup-trigger-product').textContent).not.toMatch(/lamp|chair|desk/));
}

describe('ObjectForm: a pick after the lookup was cleared (objectstack#43687)', () => {
  it('pick, clear, pick another: the filled values follow, and are what the form saves', async () => {
    const ds = await open();
    await pick('Yen lamp');
    expect(price()).toContain('80');
    await clear();
    await pick('Yen chair');
    expect(price()).toContain('60');
    expect(field('description')?.value).toBe('A chair');
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(ds.create).toHaveBeenCalled());
    expect(ds.create.mock.calls[0][1]).toMatchObject({ product: 'y2', unit_price: 60, description: 'A chair' });
  });

  it.each(['before', 'after'])('control: a value typed %s the clear stays, the other field follows', async (when) => {
    await open();
    await pick('Yen lamp');
    if (when === 'before') await type('description', 'For the Berlin office');
    await clear();
    if (when === 'after') await type('description', 'For the Berlin office');
    await pick('Yen chair');
    expect(field('description')?.value).toBe('For the Berlin office');
    expect(price()).toContain('60');
  });

  it('a form opened on a product: what the opening filled follows a pick after a clear', async () => {
    await open({ mode: 'create', initialValues: { product: 'y1' } });
    await waitFor(() => expect(price()).toContain('80'));
    await clear();
    await pick('Yen chair');
    expect(price()).toContain('60');
    expect(field('description')?.value).toBe('A chair');
  });

  it('a form opened with a product and its own price (a duplicated record): the price is no fill, so it stays', async () => {
    await open({ mode: 'create', initialValues: { product: 'y1', unit_price: 80 } });
    await waitFor(() => expect(field('description')?.value).toBe('A lamp'));
    await pick('Yen chair');
    expect(field('description')?.value).toBe('A chair');
    expect(price()).toContain('80');
  });

  it('control: a saved record keeps its stored values, cleared first or not', async () => {
    await open({ mode: 'edit', recordId: 'l9' });
    await waitFor(() => expect(screen.getByTestId('lookup-trigger-product').textContent).toContain('Yen lamp'));
    await clear();
    await pick('Yen chair');
    expect(price()).toContain('80');
    expect(field('description')?.value).toBe('A lamp');
  });
});

describe('ObjectForm: a pick that writes nothing into a field leaves it an earlier pick\'s fill (objectstack#43687)', () => {
  it.each([
    ['its amount is in another currency', 'Euro desk', true],
    ['its record does not carry the field', 'Unpriced', false],
  ])('fill, a pick where %s, then a third pick: the price takes the third value', async (_why, middle, noted) => {
    await open();
    await pick('Yen lamp');
    await pick(middle);
    expect(price()).toContain('80');
    expect(!!screen.queryByTestId('lookup-autofill-withheld')).toBe(noted);
    await pick('Yen chair');
    expect(price()).toContain('60');
    expect(screen.queryByTestId('lookup-autofill-withheld')).toBeNull();
  });

  it.each(['before', 'after'])('control: a price typed %s the withheld pick stays', async (when) => {
    await open();
    await pick('Yen lamp');
    if (when === 'before') await type('unit_price', '75');
    await pick('Euro desk');
    if (when === 'after') await type('unit_price', '75');
    await pick('Yen chair');
    expect(price()).toContain('75');
    expect(field('description')?.value).toBe('A chair');
  });
});
