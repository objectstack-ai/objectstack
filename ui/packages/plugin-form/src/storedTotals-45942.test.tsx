/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45942 — the total a form writes on the parent is the sum of the
 * amounts the server stored, also where the grid could not work an amount out:
 * its expression reads a linked record, or its column was authored with a type.
 * Where the grid can (objectstack#45360), the save writes the total once.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { registerAllFields } from '@object-ui/fields';
import { Toaster } from '@object-ui/components';
import { RecordContextProvider, SchemaRendererProvider } from '@object-ui/react';
import { LineItemsPanel } from './LineItemsPanel';
import { MasterDetailForm } from './MasterDetailForm';
import { lineTotal } from './lineTotal';
import { totalsToCorrect } from './storedTotals';

registerAllFields();
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const ARITHMETIC = 'record.qty * record.price';
const ROUNDED = 'double(round(record.qty * record.price * 100)) / 100';
const LINKED = 'record.qty * record.product.price';
const UNTYPED = [{ name: 'item' }, { name: 'qty' }, { name: 'price' }, { name: 'amount' }];
const TYPED = [
  { name: 'item', label: 'Item', type: 'text' },
  { name: 'qty', label: 'Qty', type: 'number' },
  { name: 'price', label: 'Price', type: 'number' },
  { name: 'amount', label: 'Amount', type: 'number' },
];

/** A server that computes `amount` itself, whatever it is sent, and answers each write with the record as stored. */
function server(expression: string, type = 'number') {
  const objects: Record<string, any> = {
    quote: { name: 'quote', fields: { name: { type: 'text', label: 'Name' }, total: { type: 'number', label: 'Total' } } },
    quote_line: {
      name: 'quote_line',
      fields: {
        quote: { type: 'master_detail', label: 'Quote', reference: 'quote' },
        item: { type: 'text', label: 'Item' },
        qty: { type: 'number', label: 'Qty' },
        price: { type: 'number', label: 'Price', defaultValue: 25 },
        amount: { type, label: 'Amount', expression },
      },
    },
  };
  const stored: Record<string, Record<string, any>> = {
    quote: { q1: { id: 'q1', name: 'First', total: 125 } },
    quote_line: {
      l1: { id: 'l1', quote: 'q1', item: 'Desk', qty: 2, price: 25, amount: 50 },
      l2: { id: 'l2', quote: 'q1', item: 'Lamp', qty: 3, price: 25, amount: 75 },
    },
  };
  let next = 0;
  const put = (object: string, id: string, data: Record<string, any>) => {
    const row = { ...stored[object][id], ...data, id };
    if (object === 'quote_line') row.amount = row.qty * row.price;
    stored[object][id] = row;
    return { ...row };
  };
  const dataSource: any = {
    getObjectSchema: vi.fn(async (name: string) => objects[name]),
    find: vi.fn(async (name: string) => ({ data: Object.values(stored[name]).map((r) => ({ ...r })) })),
    findOne: vi.fn(async (name: string, id: string) => ({ ...stored[name][id] })),
    create: vi.fn(),
    update: vi.fn(async (name: string, id: string, data: any) => put(name, id, data)),
    delete: vi.fn(),
    onMutation: () => () => {},
    batchTransaction: vi.fn(async (ops: any[]) => {
      const results: any[] = [];
      for (const op of ops) {
        const data = Object.fromEntries(Object.entries(op.data ?? {}).map(([k, v]: any) => [k, typeof v?.$ref === 'number' ? results[v.$ref].id : v]));
        results.push(put(op.object, op.action === 'create' ? `new${++next}` : op.id, data));
      }
      return { results };
    }),
  };
  const sumOf = (quote: string) =>
    Object.values(stored.quote_line).filter((l) => l.quote === quote).reduce((n, l) => n + l.amount, 0);
  return { dataSource, stored, sumOf };
}

const detail = (columns: unknown[]) => ({
  childObject: 'quote_line', relationshipField: 'quote', columns, amountField: 'amount', totalField: 'total',
});

async function addLine(container: HTMLElement, row: number) {
  const at = (selector: string) =>
    waitFor(() => {
      const el = container.querySelector<HTMLInputElement>(selector);
      if (!el) throw new Error(`${selector} is not drawn yet`);
      return el;
    });
  const add = await at('[data-testid="line-items-add"]');
  await act(async () => { fireEvent.click(add); });
  for (const [cell, value] of [[`${row}-0`, 'Chair'], [`${row}-1`, '4'], [`${row}-2`, '25']]) {
    const input = await at(`[data-cell="${cell}"]`);
    await act(async () => { fireEvent.change(input, { target: { value } }); });
  }
}

const hosts = {
  form: (dataSource: any, columns: unknown[], onSuccess?: () => void) => render(
    <>
      <Toaster />
      <MasterDetailForm
        dataSource={dataSource}
        schema={{ objectName: 'quote', mode: 'edit', recordId: 'q1', fields: ['name'], details: [detail(columns)], onSuccess } as any}
      />
    </>,
  ),
  panel: (dataSource: any, columns: unknown[]) => render(
    <SchemaRendererProvider dataSource={dataSource}>
      <RecordContextProvider objectName="quote" recordId="q1" data={{ id: 'q1', total: 125 }} dataSource={dataSource}>
        <LineItemsPanel schema={{ type: 'record:line_items', ...detail(columns) } as any} />
      </RecordContextProvider>
    </SchemaRendererProvider>,
  ),
};

async function save(host: keyof typeof hosts, container: HTMLElement) {
  if (host === 'form') await act(async () => { fireEvent.submit(container.querySelector('form')!); });
  else await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
}

describe.each(['form', 'panel'] as const)('the %s', (host) => {
  it.each([
    ['an amount over a linked record', LINKED, UNTYPED],
    ['an amount column authored with a type', ARITHMETIC, TYPED],
  ])('writes the total with a new line on %s', async (_case, expression, columns) => {
    const { dataSource, stored, sumOf } = server(expression);
    const { container } = hosts[host](dataSource, columns);
    await screen.findByDisplayValue('Lamp');
    await addLine(container, 2);
    await save(host, container);
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledWith('quote', 'q1', { total: 225 }));
    expect(stored.quote.q1.total).toBe(sumOf('q1'));
  });

  it('writes the total with a stored line whose quantity changed', async () => {
    const { dataSource, stored, sumOf } = server(LINKED);
    const { container } = hosts[host](dataSource, UNTYPED);
    const qty = await screen.findByDisplayValue('3');
    await act(async () => { fireEvent.change(qty, { target: { value: '5' } }); });
    await save(host, container);
    await waitFor(() => expect(stored.quote.q1.total).toBe(175));
    expect(sumOf('q1')).toBe(175);
  });

  it.each([
    ['arithmetic', ARITHMETIC],
    ['a function call', ROUNDED],
  ])('writes once where the grid works the amount out: %s', async (_case, expression) => {
    const { dataSource, stored } = server(expression);
    const { container } = hosts[host](dataSource, UNTYPED);
    await screen.findByDisplayValue('Lamp');
    await addLine(container, 2);
    expect(screen.getByTestId('line-items-total').textContent).toBe('225');
    await save(host, container);
    await waitFor(() => expect(stored.quote.q1.total).toBe(225));
    expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1);
    expect(dataSource.update).not.toHaveBeenCalled();
  });

  it('says so when the total is refused, and the lines stay saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { dataSource, stored } = server(LINKED);
    dataSource.update.mockRejectedValue(new Error('This record is closed'));
    const onSuccess = vi.fn();
    const { container } = hosts[host](dataSource, UNTYPED, onSuccess);
    await screen.findByDisplayValue('Lamp');
    await addLine(container, 2);
    await save(host, container);
    expect(await screen.findByText('The lines were saved, but the total could not be updated')).toBeTruthy();
    expect(stored.quote_line.new1).toMatchObject({ item: 'Chair', amount: 100 });
    if (host === 'form') expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1);
  });
});

it.each(['number', 'formula'])('a second save before the lines are read again writes the total too: a %s amount', async (type) => {
  const { dataSource, stored, sumOf } = server(LINKED, type);
  const { container } = hosts.form(dataSource, UNTYPED);
  await screen.findByDisplayValue('Lamp');
  await addLine(container, 2);
  await save('form', container);
  await waitFor(() => expect(stored.quote.q1.total).toBe(225));
  const quantity = await waitFor(() => {
    const cell = container.querySelector<HTMLInputElement>('[data-cell="2-1"]');
    if (!cell || cell.disabled) throw new Error('the lines take no input yet');
    return cell;
  });
  await act(async () => { fireEvent.change(quantity, { target: { value: '6' } }); });
  await save('form', container);
  await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(stored.quote.q1.total).toBe(275));
  expect(sumOf('q1')).toBe(275);
});

it('a create writes the total on the record it created', async () => {
  const { dataSource, stored, sumOf } = server(LINKED);
  const onSuccess = vi.fn();
  const { container } = render(
    <MasterDetailForm
      dataSource={dataSource}
      schema={{ objectName: 'quote', mode: 'create', fields: ['name'], details: [detail(UNTYPED)], onSuccess } as any}
    />,
  );
  await addLine(container, 0);
  await act(async () => { fireEvent.submit(container.querySelector('form')!); });
  await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
  expect(stored.quote.new1.total).toBe(100);
  expect(sumOf('new1')).toBe(100);
  // The host is handed the record as it is now stored.
  expect(onSuccess.mock.calls[0][0]).toMatchObject({ id: 'new1', total: 100 });
});

describe('totalsToCorrect', () => {
  const schema = { fields: { amount: { type: 'number', expression: ROUNDED } } };
  const totalOf = (rows: Record<string, any>[]) =>
    lineTotal(rows, { amountField: 'amount', amountFieldDef: undefined, parentCurrencyFields: undefined, relationshipField: 'doc' }, undefined, undefined, undefined);
  const lines = (over: object = {}) => ({
    childObject: 'line', relationshipField: 'doc', childSchema: schema, amountField: 'amount', totalField: 'total', rows: [], totalOf, ...over,
  });

  it('takes each collection its own creates, in the order the batch holds them', async () => {
    const ops: any[] = [
      { object: 'doc', action: 'create', data: {} },
      { object: 'line', action: 'create', data: {} },
      { object: 'line', action: 'create', data: {} },
      { object: 'fee', action: 'create', data: {} },
    ];
    const results = [{ id: 'd' }, { id: 'a', amount: 10 }, { id: 'b', amount: 20 }, { id: 'f', amount: 7 }];
    const correct = await totalsToCorrect({ findOne: vi.fn() } as any, ops, results, [
      // Blank lines are not written, so none of them takes a create.
      lines({ rows: [{ qty: 1 }, {}, { qty: 2 }] }),
      lines({ childObject: 'fee', totalField: 'fees', rows: [{ qty: 3 }] }),
    ], { total: 0, fees: 0 }, 0);
    expect(correct).toEqual({ total: 30, fees: 7 });
  });

  it('reads an amount the answer leaves out only where the server computes it', async () => {
    const findOne = vi.fn(async () => ({ id: 'a', amount: 10 }));
    const ops: any[] = [{ object: 'line', action: 'create', data: {} }];
    const read = (childSchema: any) =>
      totalsToCorrect({ findOne } as any, ops, [{ id: 'a' }], [lines({ childSchema, rows: [{ qty: 1, amount: 4 }] })], { total: 4 }, -1);
    expect(await read({ fields: { amount: { type: 'number' } } })).toEqual({});
    expect(findOne).not.toHaveBeenCalled();
    expect(await read(schema)).toEqual({ total: 10 });
    expect(findOne).toHaveBeenCalledWith('line', 'a');
  });
});
