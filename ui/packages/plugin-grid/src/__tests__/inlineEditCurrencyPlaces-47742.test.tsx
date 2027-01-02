/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An amount typed into a list cell with more decimal places than its currency
 * has is refused under the cell, and no other amount is saved in its place
 * (objectstack#47742). The box used to round it as the edit ended: 10.999 was
 * stored as 11.
 *
 * Driven on the real `ObjectGrid` → `DataTable` → `CurrencyField` path; the
 * network is the only fake, so what `update` was given is the write itself.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
import { __clearRecordCrudVerdictCache } from '../hooks/useRecordCrudVerdicts';
import { installExplainDouble } from './explainDouble';

registerAllFields();

beforeEach(() => {
  __clearRecordCrudVerdictCache();
  installExplainDouble();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup(amount: number) {
  const row = { id: 'r1', name: 'Row One', amount };
  const update = vi.fn(async (_object: string, _id: string, changes: Record<string, unknown>) => Object.assign(row, changes));
  const dataSource = {
    update,
    find: async () => ({ data: [{ ...row }], total: 1, hasMore: false, pageSize: 50 }),
    findOne: async () => ({ ...row }),
    getObjectSchema: async (name: string) => ({
      name,
      fields: {
        id: { type: 'text' },
        name: { type: 'text', label: 'Name' },
        amount: { type: 'currency', label: 'Amount', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } },
      },
    }),
  } as any;
  const schema: any = {
    type: 'object-grid',
    objectName: 'expense_47742',
    editable: true,
    columns: [{ field: 'name', label: 'Name', type: 'text' }, { field: 'amount', label: 'Amount', type: 'currency' }],
  };
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource}>
        <button data-testid="outside">outside</button>
        <ObjectGrid schema={schema} dataSource={dataSource} />
      </SchemaRendererProvider>
    </ActionProvider>
    </I18nProvider>,
  );
  return { update };
}

const box = () => document.querySelector<HTMLInputElement>('[data-in-cell-input]');

async function openEditor(shown: string) {
  const cell = (await screen.findByText(shown)).closest('td')!;
  fireEvent.click(cell);
  fireEvent.doubleClick(cell);
  await waitFor(() => expect(box()).not.toBeNull());
  await act(async () => {});
  box()!.focus();
}

const leaves: Array<[string, () => void]> = [
  ['Enter', () => fireEvent.keyDown(box()!, { key: 'Enter' })],
  ['a press outside', () => fireEvent.pointerDown(screen.getByTestId('outside'))],
];

describe('an amount with too many decimal places in a list cell', () => {
  it.each(leaves)('%s keeps the editor open, says why once and saves nothing; a corrected one is saved', async (_how, leave) => {
    const { update } = setup(5);
    await openEditor('$5.00');
    fireEvent.change(box()!, { target: { value: '10.999' } });
    act(leave);
    await waitFor(() => expect(screen.getAllByText('Decimal places allowed in Amount: 2')).toHaveLength(1));
    expect(box()).toHaveValue(10.999);
    expect(update).not.toHaveBeenCalled();

    fireEvent.change(box()!, { target: { value: '10.99' } });
    act(leave);
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][2]).toEqual({ amount: 10.99 });
  });

  it.each(leaves)('%s on a stored 10.999 nobody changed closes the editor and saves nothing', async (_how, leave) => {
    const { update } = setup(10.999);
    await openEditor('$11.00');
    act(leave);
    await waitFor(() => expect(box()).toBeNull());
    expect(update).not.toHaveBeenCalled();
  });
});
