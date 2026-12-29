/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45082: `readonlyWhen` is judged on a stored line and not on a new
 * one, whatever the predicate reads. The server exempts an insert from it, which
 * is what makes `readonlyWhen: 'true'` "set on create, then fixed". The grid
 * judged it on every line, so a required field of that kind was locked on a new
 * line and the line could not be saved.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { GridFieldWidget as GridField } from './grid-field/GridFieldWidget';
import type { LineFieldAccess } from './GridField';

type Row = Record<string, unknown>;

/** The grid as a host holds it; `store()` gives the lines their ids, as a save does. */
function mount(rows: Row[], unit: Row, contextRecord?: Row, fieldAccess?: LineFieldAccess) {
  let set: React.Dispatch<React.SetStateAction<Row[]>> = () => {};
  function Host() {
    const [value, setValue] = React.useState(rows);
    set = setValue;
    return (
      <GridField
        value={value}
        onChange={(next) => setValue(next as Row[])}
        contextRecord={contextRecord}
        fieldAccess={fieldAccess}
        field={{
          columns: [
            { name: 'unit', label: 'Unit', type: 'text', required: true, ...unit },
            { name: 'quantity', label: 'Quantity', type: 'number' },
          ],
        } as never}
      />
    );
  }
  render(<Host />);
  return { store: () => React.act(() => set((prev) => prev.map((r, i) => ({ id: `l${i}`, ...r })))) };
}

const units = () => screen.getAllByLabelText('Unit') as HTMLInputElement[];
const locked = () => units().map((el) => el.disabled);

describe('a line grid judges `readonlyWhen` on a stored line only (objectstack#45082)', () => {
  it.each<[string, string, Row | undefined]>([
    ['is always true', 'true', undefined],
    ['reads the line', 'record.quantity == 2', undefined],
    ['reads the parent', "parent.status == 'paid'", { status: 'paid' }],
  ])('a predicate that %s: locked on the stored line, open on the new one', (_what, readonlyWhen, parent) => {
    mount([{ id: 'l1', unit: 'box', quantity: 2 }, { unit: '', quantity: 2 }], { readonlyWhen }, parent);
    expect(locked()).toEqual([true, false]);
  });

  it.each(['id', '_id', 'recordId'])('a line with `%s` is stored', (key) => {
    mount([{ [key]: 'l1', unit: 'box', quantity: 2 }], { readonlyWhen: 'true' });
    expect(locked()).toEqual([true]);
  });

  it('an added line takes a value, and is locked once it is stored', () => {
    const { store } = mount([], { readonlyWhen: 'true' });
    fireEvent.click(screen.getByTestId('line-items-add'));
    fireEvent.change(units()[0], { target: { value: 'pallet' } });
    expect(units()[0].value).toBe('pallet');
    expect(locked()).toEqual([false]);
    store();
    expect(units()[0].value).toBe('pallet');
    expect(locked()).toEqual([true]);
  });

  it('a duplicated line is new: open, while its source stays locked', () => {
    mount([{ id: 'l1', unit: 'box', quantity: 2 }], { readonlyWhen: 'true' });
    fireEvent.click(screen.getByTestId('line-items-duplicate-0'));
    expect(units().map((el) => el.value)).toEqual(['box', 'box']);
    expect(locked()).toEqual([true, false]);
  });

  it('`requiredWhen` is judged on both, as before', () => {
    mount([{ id: 'l1', unit: '', quantity: 2 }, { unit: '', quantity: 2 }, { unit: '', quantity: 3 }], {
      required: false,
      requiredWhen: 'record.quantity == 2',
    });
    expect([0, 1, 2].map((i) => screen.queryByTestId(`line-items-invalid-${i}-unit`) !== null)).toEqual([true, true, false]);
  });

  it('a column the person may not write is locked on both, and its `requiredWhen` is still judged', () => {
    mount([{ id: 'l1', unit: '', quantity: 2 }, { unit: '', quantity: 2 }, { unit: '', quantity: 3 }], {
      required: false,
      requiredWhen: 'record.quantity == 2',
    }, undefined, { mayWrite: (name) => name !== 'unit', serverComputes: () => false });
    expect(locked()).toEqual([true, true, true]);
    expect([0, 1, 2].map((i) => screen.queryByTestId(`line-items-invalid-${i}-unit`) !== null)).toEqual([true, true, false]);
  });

  it('a person who may add lines and not edit them: the stored line is locked, the new one open (objectstack#45309)', () => {
    mount([{ id: 'l1', unit: 'box', quantity: 2 }, { unit: '', quantity: 2 }], {}, undefined, { mayWrite: (_name, line) => line === 'new', serverComputes: () => false });
    expect(locked()).toEqual([true, false]);
  });

  it('a refused column stays locked where its own `readonlyWhen` is false', () => {
    mount([{ id: 'l1', unit: 'box', quantity: 2 }], { readonlyWhen: 'record.quantity == 9' }, undefined, { mayWrite: (name) => name !== 'unit', serverComputes: () => false });
    expect(locked()).toEqual([true]);
  });

  it('CONTROL: `uiReadonly: true` locks a new line too', () => {
    mount([{ unit: '', quantity: 2 }], { uiReadonly: true });
    expect(locked()).toEqual([true]);
  });
});
