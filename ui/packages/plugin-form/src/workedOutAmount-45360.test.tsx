/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45360 — the forms around the line grid: an amount whose formula
 * calls a function is worked out for every reader, and one that reads a linked
 * record leaves the document totals with a word on it, however the line was
 * edited.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { registerAllFields } from '@object-ui/fields';
import { MePermissionsProvider } from '@object-ui/permissions';
import { MasterDetailForm } from './MasterDetailForm';
import { operandsOf } from './deriveMasterDetail';

registerAllFields();
afterEach(cleanup);

const ROUNDED = 'double(round(record.qty * record.price * 100)) / 100';
const LINKED = 'record.qty * record.product.price';
const AWAITS = 'Lines without an amount are added to the total when you save';

/** A person with every grant on both objects and no capability, so no whole definition is served to them. */
const MEMBER: any = {
  authenticated: true, userId: 'u1', tenantId: null, roles: [], permissionSets: [], systemPermissions: [], fields: {},
  objects: Object.fromEntries(['quote', 'quote_line'].map((o) => [o, { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true }])),
};

async function open(expression: string, form: Record<string, unknown> = {}, detail: Record<string, unknown> = {}) {
  const objects: Record<string, any> = {
    quote: { name: 'quote', fields: { name: { type: 'text', label: 'Name' }, total: { type: 'number', label: 'Total' }, tax: { type: 'number', label: 'Tax' } } },
    quote_line: {
      name: 'quote_line',
      fields: {
        quote: { type: 'master_detail', label: 'Quote', reference: 'quote' },
        product: { type: 'lookup', label: 'Product', reference: 'product' },
        item: { type: 'text', label: 'Item' },
        qty: { type: 'number', label: 'Qty' },
        price: { type: 'number', label: 'Price' },
        amount: { type: 'formula', returnType: 'number', label: 'Amount', expression },
      },
    },
  };
  const lines = [
    { id: 'l1', quote: 'q1', product: 'p1', item: 'Desk', qty: 2, price: 25, amount: 50 },
    { id: 'l2', quote: 'q1', product: 'p2', item: 'Lamp', qty: 3, price: 25, amount: 75 },
  ];
  const dataSource: any = {
    getObjectSchema: vi.fn(async (name: string) => objects[name]),
    find: vi.fn(async (name: string) => ({ data: name === 'quote_line' ? lines.map((l) => ({ ...l })) : [] })),
    findOne: vi.fn(async () => ({ id: 'q1', name: 'First', total: 125, tax: 10 })),
    create: vi.fn(), update: vi.fn(), delete: vi.fn(), batchTransaction: vi.fn(),
  };
  const view = render(
    <MePermissionsProvider initialPermissions={MEMBER}>
      <MasterDetailForm
        dataSource={dataSource}
        schema={{
          objectName: 'quote', mode: 'edit', recordId: 'q1', fields: ['name'],
          details: [{
            childObject: 'quote_line', relationshipField: 'quote', amountField: 'amount', totalField: 'total',
            columns: [{ name: 'item' }, { name: 'qty' }, { name: 'price' }, { name: 'amount' }], ...detail,
          }],
          ...form,
        } as any}
      />
    </MePermissionsProvider>,
  );
  await screen.findByTestId('line-items-remove-1');
  return view;
}

const total = () => screen.getByTestId('line-items-total').textContent;
const type = (label: string, at: number, value: string) =>
  fireEvent.change(screen.getAllByLabelText(label)[at], { target: { value } });

describe('the form around the lines', () => {
  it.each([
    ['drawn', {}],
    ['not drawn', { columns: [{ name: 'item' }, { name: 'qty' }, { name: 'price' }] }],
  ])('works out a %s amount that calls a function, for a person served only their own fields', async (_case, detail) => {
    await open(ROUNDED, {}, detail);
    type('Qty', 0, '4');
    expect(total()).toBe('175');
    expect(screen.queryByText(AWAITS)).toBeNull();
  });

  it('says under the tax stack that a line is still to be added', async () => {
    await open(LINKED, { taxRateField: 'tax' });
    expect(screen.getByTestId('md-subtotal').textContent).toBe('125.00');
    type('Item', 0, 'Table');
    expect(screen.queryByTestId('md-totals-await-save')).toBeNull();
    type('Qty', 0, '4');
    expect(screen.getByTestId('md-subtotal').textContent).toBe('75.00');
    expect(screen.getByTestId('md-totals-await-save').textContent).toBe(AWAITS);
  });

  it.each([
    ['another field', 'item', 'Table', '125', false],
    ['a field the amount reads', 'qty', '4', '75', true],
  ])('a line whose full form changed %s', async (_case, field, value, sum, awaits) => {
    const { container } = await open(LINKED, {}, { inlineMode: 'form' });
    fireEvent.click(container.querySelector('[data-testid="line-items-expand-0"]')!);
    const editor = await screen.findByTestId('md-row-form');
    const input = await waitFor(() => {
      const el = editor.querySelector<HTMLInputElement>(`[data-field="${field}"] input`);
      expect(el?.value).toBeTruthy();
      return el!;
    });
    fireEvent.change(input, { target: { value } });
    fireEvent.submit(editor.querySelector('form')!);
    await waitFor(() => expect(screen.queryByTestId('md-row-form')).toBeNull());
    expect(total()).toBe(sum);
    expect(!!screen.queryByText(AWAITS)).toBe(awaits);
  });
});

it('operandsOf names what an expression reads on the line, never the functions it calls', () => {
  expect(operandsOf(ROUNDED)).toEqual(['qty', 'price']);
  expect(operandsOf(LINKED)).toEqual(['qty', 'product']);
  expect(operandsOf('qty * unit_price')).toEqual(['qty', 'unit_price']);
  expect(operandsOf('coalesce(record.note, "record.qty") == current_user.id')).toEqual(['note']);
  expect(operandsOf(undefined)).toEqual([]);
  // One that does not parse is read by its words, the record itself left out.
  expect(operandsOf('record.qty * * record.price')).toEqual(['qty', 'price']);
});
