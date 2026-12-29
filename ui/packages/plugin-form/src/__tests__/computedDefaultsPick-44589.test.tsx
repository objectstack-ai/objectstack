/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A lookup pick and a computed default on one field: the pick wins
 * (objectstack#44589). The default is nobody's input, so it reads as empty to
 * the pick's overwrite rule, and it is never written over what a pick filled.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, fireEvent, cleanup, act, screen } from '@testing-library/react';
import React from 'react';
import { LocalizationProvider } from '@object-ui/i18n';
import { SchemaRendererContext } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { ObjectForm } from '../ObjectForm';
import { MasterDetailForm } from '../MasterDetailForm';

registerAllFields();
afterEach(cleanup);

const cel = (source: string) => ({ dialect: 'cel', source });
const PRODUCT = { name: 'product', fields: { name: { type: 'text' }, unit: { type: 'text' }, price: { type: 'number' } } };
const LINE = {
  name: 'line',
  fields: {
    qty: { type: 'number', label: 'Qty', defaultValue: 1 },
    unit: { type: 'text', label: 'Unit', defaultValue: cel("'pack of ' + string(record.qty)") },
    product: {
      type: 'lookup',
      label: 'Product',
      reference: 'product',
      lookupAutofill: [{ target: 'unit', source: 'unit' }],
    },
    quote: { type: 'master_detail', label: 'Quote', reference: 'quote' },
  },
};
const QUOTE = { name: 'quote', fields: { title: { type: 'text', label: 'Title' } } };
const ROWS = [
  { id: 'p1', name: 'Rope', unit: 'metre' },
  { id: 'p2', name: 'Bolt', unit: 'pack of 1' },
  { id: 'p3', name: 'Unitless', unit: null },
];

const makeDS = () => ({
  getObjectSchema: vi.fn(async (name: string) => ({ product: PRODUCT, quote: QUOTE, line: LINE })[name]),
  find: vi.fn(async (name: string, params?: any) => {
    const wanted = params?.$filter?.id?.$in as unknown[] | undefined;
    const data = name === 'product' ? ROWS.filter((r) => !wanted || wanted.includes(r.id)) : [];
    return { data: data.map((r) => ({ ...r })), total: data.length };
  }),
  findOne: vi.fn(async (name: string, id: string) => (name === 'product' ? { ...ROWS.find((r) => r.id === id)! } : null)),
  create: vi.fn(async (_o: string, d: Record<string, unknown>) => ({ id: 'l1', ...d })),
  update: vi.fn(),
  batchTransaction: vi.fn(async () => ({ results: [{ id: 'q1' }, { id: 'l1' }] })),
  onMutation: () => () => {},
});

const wrap = (form: React.ReactElement, ds: any) =>
  render(
    <LocalizationProvider value={{ locale: 'en-US', timezone: 'UTC' } as any}>
      <SchemaRendererContext.Provider value={{ dataSource: ds } as any}>{form}</SchemaRendererContext.Provider>
    </LocalizationProvider>,
  );
const input = (name: string) => document.querySelector(`[data-field="${name}"] input`) as HTMLInputElement | null;
const chooseOption = async (title: string) => {
  const option = await waitFor(() => {
    const el = screen.getAllByRole('option').find((o) => (o.getAttribute('title') ?? o.textContent ?? '').includes(title));
    if (!el) throw new Error(`${title} not offered`);
    return el;
  }, { timeout: 3000 });
  await act(async () => { fireEvent.click(option); });
};
const pick = async (title: string) => {
  const trigger = await screen.findByTestId('lookup-trigger-product');
  await act(async () => { fireEvent.click(trigger); });
  await chooseOption(title);
};
const openLine = async (extra: Record<string, unknown> = {}) => {
  const ds = makeDS();
  wrap(<ObjectForm schema={{ type: 'object-form', objectName: 'line', mode: 'create', fields: ['qty', 'unit', 'product'], ...extra } as any} dataSource={ds as any} />, ds);
  await waitFor(() => expect(input('unit')).toBeTruthy());
  return ds;
};

describe('on a create form', () => {
  it('a pick fills over the default, and the default never writes over the pick', async () => {
    await openLine();
    expect(input('unit')!.value).toBe('pack of 1');
    await pick('Rope');
    await waitFor(() => expect(input('unit')!.value).toBe('metre'));
    fireEvent.change(input('qty')!, { target: { value: '5' } });
    await waitFor(() => expect(input('qty')!.value).toBe('5'));
    expect(input('unit')!.value).toBe('metre');
  });

  it('a pick that fills the very value of the default owns it all the same', async () => {
    await openLine();
    await pick('Bolt');
    fireEvent.change(input('qty')!, { target: { value: '5' } });
    await waitFor(() => expect(input('qty')!.value).toBe('5'));
    expect(input('unit')!.value).toBe('pack of 1');
  });

  it('a pick with nothing to fill leaves the default, which goes on following', async () => {
    await openLine();
    await pick('Unitless');
    expect(input('unit')!.value).toBe('pack of 1');
    fireEvent.change(input('qty')!, { target: { value: '5' } });
    await waitFor(() => expect(input('unit')!.value).toBe('pack of 5'));
  });

  it('the value a lookup opened with fills over the default too', async () => {
    const ds = await openLine({ initialValues: { product: 'p1' } });
    await waitFor(() => expect(input('unit')!.value).toBe('metre'));
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0][1]).toMatchObject({ unit: 'metre', product: 'p1' });
  });

  it('CONTROL: a typed value is kept from a pick', async () => {
    await openLine();
    fireEvent.change(input('unit')!, { target: { value: 'crate' } });
    await pick('Rope');
    expect(input('unit')!.value).toBe('crate');
  });
});

describe('in a line grid', () => {
  const cell = (row: number, col: number) => document.querySelector(`[data-cell="${row}-${col}"]`) as HTMLInputElement | null;

  it.each([
    ['Rope', 'metre'],
    ['Bolt', 'pack of 1'],
  ])('a pick of %s fills over the default and keeps the cell', async (title, unit) => {
    const ds = makeDS();
    wrap(
      <MasterDetailForm
        schema={{
          objectName: 'quote',
          mode: 'create',
          fields: ['title'],
          details: [{
            childObject: 'line',
            relationshipField: 'quote',
            initialRows: 1,
            columns: [
              { name: 'qty', label: 'Qty', type: 'number' },
              { name: 'unit', label: 'Unit', type: 'text' },
              { name: 'product', label: 'Product', type: 'lookup', reference: 'product', displayField: 'name', idField: 'id' },
            ],
          }],
        } as any}
        dataSource={ds as any}
      />,
      ds,
    );
    await waitFor(() => expect(cell(0, 1)?.value).toBe('pack of 1'));
    const lookupCell = await waitFor(() => {
      const el = document.querySelector('[data-testid="line-items"] [role="combobox"], [data-testid="line-items"] [data-testid^="lookup-trigger"]') as HTMLElement | null;
      if (!el) throw new Error('lookup cell not ready');
      return el;
    });
    await act(async () => { fireEvent.click(lookupCell); });
    await chooseOption(title);
    await waitFor(() => expect(cell(0, 1)?.value).toBe(unit));
    fireEvent.change(cell(0, 0)!, { target: { value: '5' } });
    await waitFor(() => expect(cell(0, 0)?.value).toBe('5'));
    expect(cell(0, 1)?.value).toBe(unit);
  });
});
