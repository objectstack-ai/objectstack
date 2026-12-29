/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43252: a pick in a line grid keeps what a person wrote.
 *
 * The grid's same-named copy used to replace every sibling cell the picked
 * record had a field for, typed text included. It now follows the overwrite
 * rule of `lookupAutofill`: a pick fills an empty cell, or one an earlier pick
 * filled. Every case reads the row the grid hands its host, which is what the
 * form saves.
 */

import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, act, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { LocalizationProvider } from '@object-ui/i18n';
import { SchemaRendererContext } from '@object-ui/react';
import { GridFieldWidget as GridField } from './grid-field/GridFieldWidget';
import { planLookupAutofill } from './GridField';
import { fillsAfterPick } from './pickOverwriteRule';

afterEach(cleanup);

type Row = Record<string, unknown>;

const PRODUCTS: Row[] = [
  { id: 'p1', name: 'Widget', description: 'Standard widget', unit: 'box', unit_price: 25 },
  { id: 'p2', name: 'Gadget', description: 'Pocket gadget', unit: 'set', unit_price: 50 },
  { id: 'p3', name: 'Sample', description: null, unit: null, unit_price: null },
  // Priced in their own currency (`amount`, in `currency_code`), or not at all.
  { id: 'y1', name: 'Yen lamp', currency_code: 'JPY', amount: 80 },
  { id: 'y2', name: 'Yen chair', currency_code: 'JPY', amount: 60 },
  { id: 'e1', name: 'Euro desk', currency_code: 'EUR', amount: 90 },
  { id: 'n1', name: 'Unpriced', currency_code: 'JPY' },
];
const ds = {
  getObjectSchema: vi.fn(async () => ({
    name: 'product', nameField: 'name',
    fields: { name: { type: 'text' }, description: { type: 'text' }, unit: { type: 'text' }, unit_price: { type: 'number' },
      currency_code: { type: 'text' }, amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
    },
  })),
  find: vi.fn(async (_object: string, params?: { $filter?: { id?: { $in?: unknown[] } } }) => {
    const wanted = params?.$filter?.id?.$in;
    const hits = PRODUCTS.filter((r) => !wanted || wanted.includes(r.id));
    return { data: hits.map((r) => ({ ...r })), total: hits.length };
  }),
  findOne: vi.fn(async (_object: string, id: string) => PRODUCTS.find((r) => r.id === id) ?? null),
};

const text = (name: string) => ({ name, label: name, type: 'text' as const });
const columns = [
  { name: 'product', label: 'Product', type: 'lookup' as const, reference: 'product' },
  text('description'),
  text('unit'),
  { name: 'unit_price', label: 'unit_price', type: 'number' as const },
];
const BLANK: Row = { product: null, description: null, unit: null, unit_price: null };

function Host({ start, columns: drawn = columns, ...grid }: { start: Row[]; newRowValues?: Row; lookupAutofill?: object; columnFields?: object; columns?: object[] }) {
  const [rows, setRows] = React.useState<Row[]>(start);
  return (
    <SchemaRendererContext.Provider value={{ dataSource: ds } as never}>
      <GridField value={rows} onChange={(next: Row[]) => setRows(next)} field={{ columns: drawn } as never} {...(grid as object)} />
      <output data-testid="rows">{JSON.stringify(rows)}</output>
    </SchemaRendererContext.Provider>
  );
}

const lines = (): Row[] => JSON.parse(screen.getByTestId('rows').textContent || '[]');
const cell = (name: string) => screen.getAllByLabelText(name).find((el) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)!;
const type = (name: string, value: string) => { fireEvent.change(cell(name), { target: { value } }); };

async function openList(at = 0) {
  await act(async () => { fireEvent.click(screen.getAllByTestId('lookup-trigger')[at]); });
}
async function pick(name: string, id: string, at = 0) {
  await openList(at);
  const option = await waitFor(() => {
    const el = screen.getAllByRole('option').find((o) => (o.getAttribute('title') ?? o.textContent ?? '').includes(name));
    if (!el) throw new Error(`${name} not offered`);
    return el;
  }, { timeout: 3000 });
  await act(async () => { fireEvent.click(option); });
  await waitFor(() => expect(lines()[at].product).toBe(id));
}

describe('a pick in a line grid fills only an empty cell or an earlier pick\'s fill (objectstack#43252)', () => {
  it('type, then pick: the typed text and price stay, the empty cell fills', async () => {
    render(<Host start={[BLANK]} />);
    type('description', 'For the Berlin office');
    type('unit_price', '19');
    await pick('Widget', 'p1');
    expect(lines()).toEqual([{ product: 'p1', description: 'For the Berlin office', unit: 'box', unit_price: 19 }]);
    expect(cell('description')).toHaveValue('For the Berlin office');
  });

  it('pick, then pick another: every cell the first pick filled follows the second', async () => {
    render(<Host start={[BLANK]} />);
    await pick('Widget', 'p1');
    expect(lines()).toEqual([{ product: 'p1', description: 'Standard widget', unit: 'box', unit_price: 25 }]);
    await pick('Gadget', 'p2');
    expect(lines()).toEqual([{ product: 'p2', description: 'Pocket gadget', unit: 'set', unit_price: 50 }]);
  });

  it('pick, edit, then pick another: only the edited cell stays', async () => {
    render(<Host start={[BLANK]} />);
    await pick('Widget', 'p1');
    type('unit_price', '22');
    await pick('Gadget', 'p2');
    expect(lines()).toEqual([{ product: 'p2', description: 'Pocket gadget', unit: 'set', unit_price: 22 }]);
  });

  it("pick, then pick a record with those fields empty: the first record's values go, a typed one stays", async () => {
    render(<Host start={[BLANK]} />);
    await pick('Widget', 'p1');
    type('unit', 'pallet');
    await pick('Sample', 'p3');
    expect(lines()).toEqual([{ product: 'p3', description: null, unit: 'pallet', unit_price: null }]);
  });

  it('pick, clear, then pick another: the cells the first pick filled follow the second', async () => {
    render(<Host start={[BLANK]} />);
    await pick('Widget', 'p1');
    type('unit', 'pallet');
    await openList();
    await act(async () => { fireEvent.click(await screen.findByTestId('lookup-footer-clear')); });
    await waitFor(() => expect(lines()[0].product).toBeNull());
    await pick('Gadget', 'p2');
    expect(lines()).toEqual([{ product: 'p2', description: 'Pocket gadget', unit: 'pallet', unit_price: 50 }]);
  });

  it('a saved line: another product keeps the price and text the line was saved with', async () => {
    render(<Host start={[{ id: 'l1', product: 'p1', description: 'Standard widget', unit: null, unit_price: 25 }]} />);
    await pick('Gadget', 'p2');
    expect(lines()).toEqual([{ id: 'l1', product: 'p2', description: 'Standard widget', unit: 'set', unit_price: 25 }]);
  });

  it('a saved line keeps its price when the same product was picked on another line first', async () => {
    const saved = { id: 'l1', product: 'p1', description: 'Standard widget', unit: 'box', unit_price: 25 };
    render(<Host start={[saved, BLANK]} />);
    await pick('Widget', 'p1', 1);
    await pick('Gadget', 'p2', 0);
    expect(lines()).toEqual([{ ...saved, product: 'p2' }, { product: 'p1', description: 'Standard widget', unit: 'box', unit_price: 25 }]);
    // Control: the line whose own pick filled it still follows its next pick.
    await pick('Gadget', 'p2', 1);
    expect(lines()[1]).toEqual({ product: 'p2', description: 'Pocket gadget', unit: 'set', unit_price: 50 });
  });
});

describe('a cell still on the default a new line started on (objectstack#43252)', () => {
  const newRowValues = { unit: 'pcs', unit_price: 0 };

  it("takes the picked record's value", async () => {
    render(<Host start={[{ ...BLANK, ...newRowValues }]} newRowValues={newRowValues} />);
    await pick('Widget', 'p1');
    expect(lines()).toEqual([{ product: 'p1', description: 'Standard widget', unit: 'box', unit_price: 25 }]);
  });

  it('stays when a person set it, to another value or back to the default', async () => {
    render(<Host start={[{ ...BLANK, ...newRowValues }]} newRowValues={newRowValues} />);
    type('unit', 'pc');
    type('unit', 'pcs');
    type('unit_price', '5');
    await pick('Widget', 'p1');
    expect(lines()).toEqual([{ product: 'p1', description: 'Standard widget', unit: 'pcs', unit_price: 5 }]);
  });

  it('stays when the picked record has nothing to put there', async () => {
    render(<Host start={[{ ...BLANK, ...newRowValues }]} newRowValues={newRowValues} />);
    await pick('Sample', 'p3');
    expect(lines()).toEqual([{ product: 'p3', description: null, unit: 'pcs', unit_price: 0 }]);
  });

  it('stays on a saved line: there it is the stored value', async () => {
    render(<Host start={[{ id: 'l1', ...BLANK, ...newRowValues }]} newRowValues={newRowValues} />);
    await pick('Widget', 'p1');
    expect(lines()).toEqual([{ id: 'l1', product: 'p1', description: 'Standard widget', unit: 'pcs', unit_price: 0 }]);
  });

  it('a declared `lookupAutofill` pair keeps its own rule: the default is a value', async () => {
    render(<Host start={[{ ...BLANK, ...newRowValues }]} newRowValues={newRowValues} lookupAutofill={{ product: [{ target: 'unit_price', source: 'unit_price' }] }} />);
    await pick('Widget', 'p1');
    expect(lines()).toEqual([{ product: 'p1', description: 'Standard widget', unit: 'box', unit_price: 0 }]);
  });
});

describe('`overwrite: true` on a declared pair of the same name replaces the cell on every pick (objectstack#43252)', () => {
  const lookupAutofill = { product: [{ target: 'unit_price', source: 'unit_price', overwrite: true }] };

  it.each([
    ['a new line with a typed price', { ...BLANK, unit_price: 19 }],
    ['a saved line with its stored price', { id: 'l1', ...BLANK, product: 'p1', unit_price: 25 }],
  ])('%s: each pick writes the price, and the undeclared text still stays', async (_name, line) => {
    render(<Host start={[{ ...line, description: 'For the Berlin office' }]} lookupAutofill={lookupAutofill} />);
    await pick('Gadget', 'p2');
    expect(lines()[0]).toMatchObject({ product: 'p2', description: 'For the Berlin office', unit_price: 50 });
    type('unit_price', '45');
    await pick('Widget', 'p1');
    expect(lines()[0]).toMatchObject({ product: 'p1', description: 'For the Berlin office', unit_price: 25 });
  });
});

describe('a pick that writes nothing into a cell leaves it an earlier pick\'s fill (objectstack#43252)', () => {
  const amount = { name: 'amount', label: 'amount', type: 'currency' as const };
  const paid = { ...amount, name: 'paid', label: 'paid' };
  const yen = { type: 'currency', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'JPY' } };
  const line = (cellName: string, column: object, pairs?: object) => ({
    cellName,
    host: (
      <LocalizationProvider value={{ currency: 'USD' }}>
        <Host
          start={[{ product: null, [cellName]: null }]}
          columns={[columns[0], column]}
          columnFields={{ [cellName]: yen }}
          lookupAutofill={pairs}
        />
      </LocalizationProvider>
    ),
  });
  const sameNamed = () => line('amount', amount);
  const declared = () => line('paid', paid, { product: [{ target: 'paid', source: 'amount' }] });

  describe.each([['the same-named copy', sameNamed], ['a declared pair', declared]])('%s', (_copy, build) => {
    it.each([
      ['the amount is in another currency', 'Euro desk', 'e1', true],
      ['the record has no such field', 'Unpriced', 'n1', false],
    ])('fill, a pick where %s, then a third pick: the cell takes the third value', async (_why, name, id, noted) => {
      const { cellName, host } = build();
      render(host);
      await pick('Yen lamp', 'y1');
      expect(lines()[0]).toMatchObject({ product: 'y1', [cellName]: 80 });
      await pick(name, id);
      expect(lines()[0]).toMatchObject({ product: id, [cellName]: 80 });
      expect(!!screen.queryByTestId('line-items-autofill-withheld-0')).toBe(noted);
      await pick('Yen chair', 'y2');
      expect(lines()[0]).toMatchObject({ product: 'y2', [cellName]: 60 });
      expect(screen.queryByTestId('line-items-autofill-withheld-0')).toBeNull();
    });

    it.each([['Euro desk', 'e1'], ['Unpriced', 'n1']])('control: a value typed before or after the pick of %s stays', async (name, id) => {
      const { cellName, host } = build();
      render(host);
      await pick('Yen lamp', 'y1');
      type(cellName, '75');
      await pick(name, id);
      await pick('Yen chair', 'y2');
      expect(lines()[0]).toMatchObject({ product: 'y2', [cellName]: 75 });
      type(cellName, '');
      await pick('Yen lamp', 'y1');
      await pick(name, id);
      type(cellName, '70');
      await pick('Yen chair', 'y2');
      expect(lines()[0]).toMatchObject({ product: 'y2', [cellName]: 70 });
    });
  });

  it('fillsAfterPick: a fill is kept while its cell holds it, and forgotten once somebody wrote the cell', () => {
    expect(fillsAfterPick({ a: 1, b: 2, c: 3, d: 4 }, { a: 1, b: 9, c: 3, d: 4 }, { c: 5, d: null, e: 6 })).toEqual({ a: 1, c: 5, e: 6 });
  });
});

describe('planLookupAutofill: taking a fill back out copies no amount (objectstack#43252)', () => {
  it('a record with no price empties an earlier fill and says nothing about currencies', () => {
    const plan = planLookupAutofill(
      [columns[0], { name: 'unit_price', type: 'currency' }], columns[0], PRODUCTS[2],
      { row: { product: 'p1', unit_price: 25 }, previous: PRODUCTS[0] },
      { home: 'USD', sourceCurrency: () => ({ kind: 'home' }), targetCurrency: () => ({ kind: 'code', code: 'EUR' }) },
    );
    expect(plan).toEqual({ patch: { product: 'p3', unit_price: null }, withheld: [] });
  });
});
