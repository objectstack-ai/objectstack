/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44333 — a unit code cell of an inline child grid is the record
 * form's unit picker. Driven across the seam: the columns `deriveDetail` builds
 * from the child object, drawn by the real line grid, over a data source that
 * answers the two unit tables.
 */
import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { act, render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { SchemaRendererContext } from '@object-ui/react';
import { LineItemsField, preloadGridField } from '@object-ui/fields';
import { en } from '@object-ui/i18n';
import { deriveColumns, deriveDetail, hydrateColumns } from './deriveMasterDetail';

await preloadGridField();

afterEach(cleanup);

const booleanLabel = (value: boolean) => (value ? en.common.yes : en.common.no);

const CODE = { unitMode: 'code' };
const lineSchema = {
  name: 'stock_movement_line',
  fields: {
    movement: { type: 'master_detail', label: 'Movement', reference: 'stock_movement', inlineEdit: 'grid' },
    unit: { type: 'text', label: 'Unit', unitConfig: CODE },
    qty: { type: 'number', label: 'Quantity', unitConfig: { unitMode: 'record', unitField: 'qty_unit', unitDimension: 'mass' } },
    qty_unit: { type: 'text', label: 'Quantity unit' },
    note: { type: 'text', label: 'Note' },
  },
};

const unitConfigOf = (cols: readonly object[], name: string) =>
  (cols.find((c) => (c as { name: string }).name === name) as { unitConfig?: unknown }).unitConfig;

describe('the derivation carries a unit code field\'s unitConfig onto its column (objectstack#44333)', () => {
  it('a declared unit code field, and the field a record-mode quantity points at with its dimension; no other column', () => {
    const cols = deriveColumns(lineSchema, { relationshipField: 'movement', booleanLabel });
    expect(unitConfigOf(cols, 'unit')).toEqual(CODE);
    expect(unitConfigOf(cols, 'qty_unit')).toEqual({ unitMode: 'code', unitDimension: 'mass' });
    expect(unitConfigOf(cols, 'qty')).toBeUndefined();
    expect(unitConfigOf(cols, 'note')).toBeUndefined();
  });

  it('an authored column, typed text or untyped, carries it; one given another type does not', () => {
    const cols = hydrateColumns(
      [{ name: 'unit' }, { name: 'qty_unit', type: 'text' }],
      lineSchema,
      { booleanLabel },
    );
    expect(unitConfigOf(cols, 'unit')).toEqual(CODE);
    expect(unitConfigOf(cols, 'qty_unit')).toEqual({ unitMode: 'code', unitDimension: 'mass' });
    const select = hydrateColumns([{ name: 'unit', type: 'select', options: [{ label: 'pc', value: 'H87' }] }], lineSchema, { booleanLabel });
    expect(unitConfigOf(select, 'unit')).toBeUndefined();
  });
});

describe('the line grid\'s unit cell (objectstack#44333)', () => {
  const UNITS = [
    { code: 'BOX_12', label: 'Box of 12', dimension: 'package', retired: false },
    { code: 'JIN1', label: 'Jin', dimension: 'mass', retired: true },
  ];

  type Row = Record<string, unknown>;
  /** The grid under a host that holds its rows; `rows()` reads what it was last handed. */
  async function drawGrid(initial: Row[], props: Record<string, unknown> = {}) {
    const dataSource = { find: async (object: string) => ({ data: object === 'sys_unit' ? UNITS : [] }) };
    const { columns } = deriveDetail('stock_movement_line', lineSchema, 'stock_movement', { booleanLabel });
    let held = initial;
    function Host() {
      const [value, setValue] = React.useState(initial);
      return (
        <SchemaRendererContext.Provider value={{ dataSource } as never}>
          <LineItemsField
            {...props}
            value={value}
            onChange={(next: Row[]) => {
              held = next;
              setValue(next);
            }}
            field={{ columns } as never}
          />
        </SchemaRendererContext.Provider>
      );
    }
    // The unit tables are read before the first assertion.
    await act(async () => {
      render(<Host />);
    });
    return { rows: () => held };
  }
  const LINE = { unit: null, qty: 1, qty_unit: 'KGM', note: '' };
  const unitCell = () => screen.getByRole('button', { name: 'Unit' });
  const paste = (text: string) => fireEvent.paste(unitCell(), { clipboardData: { getData: () => text } });

  it('lists live organization units and standard codes by name, stores the picked code and shows its name', async () => {
    const grid = await drawGrid([LINE]);
    fireEvent.click(unitCell());
    const box = await screen.findByRole('option', { name: /Box of 12/ });
    expect(screen.queryByRole('option', { name: /Jin/ })).toBeNull();
    fireEvent.click(box);
    expect(grid.rows()[0].unit).toBe('BOX_12');
    await waitFor(() => expect(unitCell()).toHaveTextContent('Box of 12'));
  });

  it('is limited to the dimension of the quantity that points at it', async () => {
    await drawGrid([LINE]);
    fireEvent.click(screen.getByRole('button', { name: 'Quantity unit' }));
    await screen.findByRole('option', { name: /kilogram/ });
    expect(screen.queryByRole('option', { name: /piece/ })).toBeNull();
  });

  it.each([
    ['its name', 'piece'],
    ['its code', 'H87'],
  ])('keyboard: typing %s in the cell searches, Enter picks, Tab goes on to the next cell', async (_by, typed) => {
    const user = userEvent.setup();
    const grid = await drawGrid([LINE]);
    unitCell().focus();
    await user.keyboard(typed);
    expect(screen.getByTestId('line-items-unit-panel').querySelector('input')).toHaveValue(typed);
    await user.keyboard('{Enter}');
    expect(grid.rows()[0].unit).toBe('H87');
    await waitFor(() => expect(unitCell()).toHaveFocus());
    expect(unitCell()).toHaveTextContent('piece');
    await user.tab();
    expect(screen.getByRole('spinbutton', { name: 'Quantity' })).toHaveFocus();
  });

  it('Esc closes the list and writes nothing', async () => {
    const user = userEvent.setup();
    const grid = await drawGrid([{ ...LINE, unit: 'H87' }]);
    unitCell().focus();
    await user.keyboard('kilo{Escape}');
    expect(screen.queryByTestId('line-items-unit-panel')).toBeNull();
    expect(grid.rows()[0].unit).toBe('H87');
  });

  it.each([
    ['a code', 'KGM\n', 'KGM'],
    ['an exact name', 'Kilogram', 'KGM'],
  ])('paste: %s is written as the code', async (_what, text, code) => {
    const grid = await drawGrid([LINE]);
    paste(text);
    expect(grid.rows()[0].unit).toBe(code);
    expect(screen.queryByTestId('line-items-unit-panel')).toBeNull();
  });

  it('paste: text that names no unit writes nothing and opens the list searching for it', async () => {
    const grid = await drawGrid([LINE]);
    paste('unlisted');
    expect(grid.rows()[0].unit).toBeNull();
    expect(screen.getByTestId('line-items-unit-panel').querySelector('input')).toHaveValue('unlisted');
  });

  it('a retired or unknown stored code stays shown and stored', async () => {
    const grid = await drawGrid([{ ...LINE, unit: 'JIN1', qty_unit: 'NOPE' }]);
    fireEvent.click(unitCell());
    await screen.findByRole('option', { name: /Box of 12/ });
    expect(unitCell()).toHaveTextContent('JIN1');
    expect(screen.getByRole('button', { name: 'Quantity unit', hidden: true })).toHaveTextContent('NOPE');
    expect(grid.rows()[0]).toMatchObject({ unit: 'JIN1', qty_unit: 'NOPE' });
  });

  it.each([
    ['read-only table', { readonly: true }],
    ['at-a-glance list', { displayMode: 'list', onRowExpand: () => {} }],
  ])('%s: shows the name, and a code with no live unit as the code', async (_face, props) => {
    await drawGrid([{ ...LINE, unit: 'BOX_12', qty_unit: 'JIN1' }], props);
    expect(await screen.findByText('Box of 12')).toBeInTheDocument();
    expect(screen.getByText('JIN1')).toBeInTheDocument();
    expect(screen.queryByText('BOX_12')).toBeNull();
  });
});
