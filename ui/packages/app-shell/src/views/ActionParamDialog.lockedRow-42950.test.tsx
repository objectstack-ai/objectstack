/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42950 — a `carryOver` param reads as a read-only field: a lookup
 * shows the record's name on its own row, another short value shows formatted,
 * and only JSON and long text are folded away. The value still goes out as the
 * row holds it, and nothing in the row can be typed into.
 *
 * No case may find the record's id on screen: a record the reader may not read,
 * and one whose read failed, are each said in words.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { ActionParamDef } from '@object-ui/core';
import { SchemaRendererProvider } from '@object-ui/react';
import { getLazyFieldWidget } from '@object-ui/fields';
import { ActionParamDialog } from './ActionParamDialog';

// Loaded at module scope, where no test timeout applies (ui/AGENTS.md).
await Promise.all(
  ['lookup', 'master_detail', 'user'].map((key) => (getLazyFieldWidget(key) as unknown as { load(): Promise<unknown> }).load()),
);

const ID = 'Ee0OUe4IRsnlATS0';
const CUSTOMER: ActionParamDef = {
  name: 'customer', label: 'Customer', type: 'lookup', referenceTo: 'account', carryOver: true, defaultValue: ID,
};
const locked = (param: Partial<ActionParamDef> & { name: string; type: string }): ActionParamDef =>
  ({ label: param.name, carryOver: true, ...param });

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

const schema = async (name: string) => ({ name, label: 'Account', fields: { id: { type: 'text' }, name: { type: 'text' } } });
const answers = (rows: unknown[]) => ({
  find: vi.fn(async () => ({ data: rows, total: rows.length })),
  findOne: vi.fn(async () => rows[0] ?? null),
  getObjectSchema: schema,
});

function openDialog(params: ActionParamDef[], dataSource: unknown = answers([])) {
  const resolve = vi.fn();
  render(
    <SchemaRendererProvider dataSource={dataSource as never}>
      <ActionParamDialog state={{ open: true, params, resolve }} onOpenChange={() => {}} />
    </SchemaRendererProvider>,
  );
  return resolve;
}
const row = (name: string) => screen.getByTestId(`param-carry-over-${name}`);
const confirm = () => fireEvent.click(screen.getByRole('button', { name: /confirm/i }));

afterEach(() => cleanup());

describe('ActionParamDialog — a locked param reads as a read-only field (objectstack#42950)', () => {
  it.each(['lookup', 'master_detail'])('a locked %s shows the name of the record, and sends its id', async (type) => {
    const resolve = openDialog([{ ...CUSTOMER, type }], answers([{ id: ID, name: 'Northwind Traders' }]));
    await waitFor(() => expect(within(row('customer')).getByText('Northwind Traders')).toBeVisible());
    expect(row('customer')).not.toHaveTextContent(ID);
    expect(row('customer').querySelectorAll(EDITABLE)).toHaveLength(0);
    expect(within(row('customer')).queryByRole('button')).toBeNull();
    confirm();
    await waitFor(() => expect(resolve).toHaveBeenCalledWith({ customer: ID }));
  });

  it('a record this person may not read is said in words, not as its id', async () => {
    openDialog([CUSTOMER], answers([]));
    await waitFor(() => expect(row('customer')).toHaveTextContent(/restricted/i));
    expect(row('customer')).not.toHaveTextContent(ID);
  });

  it('a record whose read failed is said in words, not as its id', async () => {
    const failed = vi.fn(async () => { throw new Error('network'); });
    openDialog([CUSTOMER], { find: failed, findOne: failed, getObjectSchema: schema });
    await waitFor(() => expect(row('customer')).toHaveTextContent(/unavailable/i));
    expect(row('customer')).not.toHaveTextContent(ID);
  });

  it('other short values show formatted, on the row', () => {
    openDialog([
      locked({ name: 'rate', type: 'percent', max: 100, defaultValue: 13 }),
      locked({ name: 'amount', type: 'currency', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'EUR' }, defaultValue: 1200 }),
      locked({ name: 'stage', type: 'select', options: [{ label: 'In review', value: 'in_review' }], defaultValue: 'in_review' }),
      locked({ name: 'due', type: 'date', defaultValue: '2026-03-09' }),
      locked({ name: 'code', type: 'text', defaultValue: 'Q-1024' }),
    ]);
    expect(row('rate')).toHaveTextContent('13%');
    expect(row('amount')).toHaveTextContent('€1,200.00');
    expect(row('stage')).toHaveTextContent('In review');
    expect(row('stage')).not.toHaveTextContent('in_review');
    expect(row('due')).toHaveTextContent('Mar 9');
    expect(row('code')).toHaveTextContent('Q-1024');
    for (const name of ['rate', 'amount', 'stage', 'due', 'code']) {
      expect(within(row(name)).queryByRole('button'), name).toBeNull();
      expect(row(name).querySelectorAll(EDITABLE), name).toHaveLength(0);
    }
  });

  it('a quantity names the unit the dialog holds for it, and the param it points at is that unit', () => {
    openDialog([
      locked({ name: 'weight', type: 'number', unitConfig: { unitMode: 'record', unitField: 'uom' }, defaultValue: 12 }),
      locked({ name: 'uom', type: 'text', defaultValue: 'KGM' }),
    ]);
    expect(row('weight').querySelector('[data-quantity-unit="KGM"]')).toHaveTextContent('12');
    expect(row('uom').querySelector('[data-quantity-unit="KGM"]')).not.toBeNull();
  });

  it('JSON and long text stay folded, and a password is never printed', () => {
    openDialog([
      locked({ name: 'policies', type: 'textarea', defaultValue: '[{"name":"own"}]' }),
      locked({ name: 'config', type: 'json', defaultValue: { a: 1 } }),
      locked({ name: 'terms', type: 'textarea', defaultValue: 'word '.repeat(60) }),
      locked({ name: 'pin', type: 'password', defaultValue: 'hunter2'.repeat(30) }),
    ]);
    for (const name of ['policies', 'config', 'terms']) {
      expect(within(row(name)).getByRole('button'), name).toHaveAttribute('aria-expanded', 'false');
    }
    fireEvent.click(within(row('policies')).getByRole('button'));
    expect(row('policies')).toHaveTextContent('[{"name":"own"}]');
    expect(row('pin')).not.toHaveTextContent('hunter2');
  });

  it('the lock says "Read-only" to assistive technology, and nothing on screen speaks of carrying over', () => {
    openDialog([locked({ name: 'code', type: 'text', label: 'Code', defaultValue: 'Q-1024' })]);
    const group = within(row('code')).getByRole('group', { name: 'Code' });
    expect(within(group).getByText('actionDialog.carryOverHint')).toHaveClass('sr-only');
  });
});
