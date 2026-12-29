/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The master-detail form's tax stack adds only DECLARED amounts into its
 * Subtotal. One entry declaring an amount column is enough to draw the stack;
 * a sibling entry that declares none must not be summed by a column that
 * merely happens to be named `amount`.
 *
 * Two derived entries under a parent with a tax rate: the group placing
 * `po_line` declares `amountField: 'line_total'`; the one placing `po_misc`
 * declares nothing, yet its
 * child has an `amount` column. The line enters 100, the misc row 50, the rate
 * 10%: the stack reads 100 / 10 / 110, never 150 / 15 / 165. The same holds
 * when the sibling entry names only a `totalField` and no `amountField`: the
 * stack sums the entries `totalsCurrency` reads its currency from, and no other.
 * Such an entry is refused by the spec (objectstack#41466); handed to the
 * renderer all the same, it draws no footer either: no column is summed for its
 * name, `amount` included.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, waitFor, screen, fireEvent } from '@testing-library/react';
import * as React from 'react';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import { registerAllFields } from '@object-ui/fields';
import { MasterDetailForm } from './MasterDetailForm';

registerAllFields();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const PARENT = 'po';
const PARENT_SCHEMA = {
  name: PARENT,
  fields: {
    ref: { type: 'text', label: 'Ref' },
    tax_rate: { type: 'number', label: 'Tax Rate' },
  },
  // The group placing `po_line` declares its amount (the FK's
  // `inlineAmountField` before spec 19.1.0, objectstack#41414); the one
  // placing `po_misc` declares none.
  fieldGroups: [
    { key: 'lines', label: 'Lines', relatedList: 'po_line', amountField: 'line_total' },
    { key: 'misc', label: 'Misc', relatedList: 'po_misc' },
  ],
};

const CHILDREN: Record<string, unknown> = {
  po_line: {
    name: 'po_line',
    fields: {
      po: { type: 'master_detail', label: 'PO', reference: PARENT },
      line_total: { type: 'number', label: 'Line Total' },
    },
  },
  po_misc: {
    name: 'po_misc',
    fields: {
      // Its placing group names no `amountField`: this entry declares no amount.
      po: { type: 'master_detail', label: 'PO', reference: PARENT },
      amount: { type: 'number', label: 'Misc Amount' },
    },
  },
};

function dataSource() {
  return {
    getObjectSchema: vi.fn(async (obj: string) => (obj === PARENT ? PARENT_SCHEMA : CHILDREN[obj])),
    find: vi.fn().mockResolvedValue({ data: [] }),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    bulk: vi.fn(),
  } as never;
}

async function stackFor(miscDetail: Record<string, unknown>) {
    const view = render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <LocalizationProvider value={{ locale: 'en' }}>
          <MasterDetailForm
            schema={
              {
                objectName: PARENT,
                mode: 'create',
                fields: ['ref', 'tax_rate'],
                details: [{ childObject: 'po_line' }, miscDetail],
              } as never
            }
            dataSource={dataSource()}
          />
        </LocalizationProvider>
      </I18nProvider>,
    );

    // Both grids are drawn: add one row to each.
    const adds = await waitFor(() => {
      const found = screen.getAllByTestId('line-items-add');
      expect(found).toHaveLength(2);
      return found;
    });
    fireEvent.click(adds[0]);
    fireEvent.click(adds[1]);
    const line = await waitFor(() => screen.getAllByLabelText('Line Total')[0] as HTMLInputElement);
    fireEvent.change(line, { target: { value: '100' } });
    const misc = await waitFor(() => screen.getAllByLabelText('Misc Amount')[0] as HTMLInputElement);
    fireEvent.change(misc, { target: { value: '50' } });
    expect(misc.value).toBe('50');

    const rate = await waitFor(() => {
      const el = view.container.querySelector('input[name="tax_rate"]') as HTMLInputElement | null;
      expect(el).not.toBeNull();
      return el!;
    });
    fireEvent.change(rate, { target: { value: '10' } });

    const read = (id: string) => (screen.getByTestId(id).textContent ?? '').replace(/\s+/g, ' ').trim();
    await waitFor(() => {
      expect(read('md-tax')).not.toBe('0.00');
      expect(read('md-subtotal')).not.toBe('0.00');
    });
    const footers = Array.from(view.container.querySelectorAll('tfoot')).map((f) =>
      (f.textContent ?? '').replace(/\s+/g, ' ').trim(),
    );
    return { subtotal: read('md-subtotal'), tax: read('md-tax'), total: read('md-grand-total'), footers };
}

describe('the tax stack Subtotal adds only declared amounts', () => {
  it('an undeclared sibling entry with an `amount` column is not summed by name', async () => {
    expect(await stackFor({ childObject: 'po_misc', title: 'Misc' })).toEqual({
      subtotal: '100.00',
      tax: '10.00',
      total: '110.00',
      // The stack subsumes the declared grid's footer; the undeclared grid has none.
      footers: [],
    });
  });

  it('a sibling entry naming only a `totalField` is not summed into the stack, and draws no footer of `amount`', async () => {
    const got = await stackFor({ childObject: 'po_misc', title: 'Misc', totalField: 'misc_total' });
    expect(got).toEqual({
      subtotal: '100.00',
      tax: '10.00',
      total: '110.00',
      // objectstack#41466: its `amount` column is no longer summed by name, so
      // no grid on the form draws a footer.
      footers: [],
    });
  });
});
