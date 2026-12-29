/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A row that compares its field with another field of the record
 * (objectstack#45477): `{ field: 'left', operator: 'greater_than', value: {
 * $field: 'on_order' } }`. The builder has no control that picks the second
 * field, so the row shows it by its label, offers only the operators that
 * compare two fields, and hands it back unchanged from every other edit.
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import React from 'react';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { FilterBuilder } from '../custom/filter-builder';

afterEach(cleanup);

const FIELDS = [
  { value: 'left', label: 'Left to deliver', type: 'number' },
  { value: 'on_order', label: 'On order', type: 'number' },
  { value: 'returned', label: 'Returned', type: 'number' },
  { value: 'due_on', label: 'Due on', type: 'date' },
  { value: 'sent_on', label: 'Sent on', type: 'date' },
  { value: 'note', label: 'Note', type: 'text' },
  { value: 'labels', label: 'Labels', type: 'tags' },
];
const COMPARED = { id: 'c1', field: 'left', operator: 'greater_than', value: { $field: 'on_order' } };

function renderRows(...conditions: Array<Record<string, unknown>>) {
  const onChange = vi.fn();
  const value = { id: 'root', logic: 'and', conditions };
  render(<FilterBuilder fields={FIELDS as never} value={value as never} onChange={onChange} />);
  return onChange;
}

const lastRows = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.lastCall![0].conditions;

async function open(trigger: 0 | 1) {
  fireEvent.keyDown(screen.getAllByRole('combobox')[trigger], { key: 'ArrowDown' });
  return waitFor(() => {
    const options = screen.getAllByRole('option');
    expect(options.length).toBeGreaterThan(0);
    return options;
  });
}
async function pick(trigger: 0 | 1, label: string) {
  const option = (await open(trigger)).find((o) => o.textContent === label);
  expect(option, `no "${label}" in the dropdown`).toBeTruthy();
  fireEvent.click(option!);
}

describe('a row that compares two fields', () => {
  it('gives the second field up for a value, on the same operator', () => {
    const onChange = renderRows(COMPARED);
    fireEvent.click(screen.getByRole('button', { name: 'Compare with a value' }));
    expect(lastRows(onChange)).toEqual([{ ...COMPARED, value: '' }]);
  });

  it('shows the second field by its label, in a cell nothing can be typed in', () => {
    renderRows(COMPARED);
    const cell = screen.getByTestId('filter-compared-field-left');
    expect(cell).toHaveTextContent('On order');
    expect(screen.queryByRole('spinbutton')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(document.body.textContent).not.toContain('[object Object]');
  });

  it('shows a date row without the relative dates, which are values', () => {
    renderRows({ id: 'c1', field: 'sent_on', operator: 'after', value: { $field: 'due_on' } });
    expect(screen.getByTestId('filter-compared-field-sent_on')).toHaveTextContent('Due on');
    expect(screen.queryByTestId('filter-relative-date-sent_on')).toBeNull();
  });

  it('names a second field the list does not carry by its own name', () => {
    renderRows({ ...COMPARED, value: { $field: 'gone_field' } });
    expect(screen.getByTestId('filter-compared-field-left')).toHaveTextContent('gone_field');
  });

  it('offers only operators that compare two fields, and keeps the second one on a change', async () => {
    const onChange = renderRows(COMPARED);
    const offered = (await open(1)).map((o) => o.textContent);
    expect(offered).toEqual(['Equals', 'Does not equal', 'Greater than', 'Less than', 'Greater than or equal', 'Less than or equal']);
    fireEvent.click(screen.getAllByRole('option').find((o) => o.textContent === 'Less than')!);
    expect(lastRows(onChange)).toEqual([{ ...COMPARED, operator: 'less_than' }]);
  });

  it('still offers every operator of the field on a row that holds a value', async () => {
    renderRows({ ...COMPARED, value: 5 });
    expect((await open(1)).map((o) => o.textContent)).toContain('Is empty');
  });

  it('goes back unchanged when another row is added, and can be removed', () => {
    const onChange = renderRows(COMPARED);
    fireEvent.click(screen.getByRole('button', { name: 'Add filter' }));
    expect(lastRows(onChange)[0]).toEqual(COMPARED);
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove condition' })[0]);
    expect(lastRows(onChange)).toHaveLength(1);
    expect(lastRows(onChange)[0].value).toBe('');
  });
});

describe('changing the first field of the comparison', () => {
  it('keeps the second field when the two still compare', async () => {
    const onChange = renderRows(COMPARED);
    await pick(0, 'Returned');
    expect(lastRows(onChange)).toEqual([{ ...COMPARED, field: 'returned' }]);
  });

  it.each([
    ['another kind of field', 'Note', { field: 'note', operator: 'equals' }],
    ['a list', 'Labels', { field: 'labels', operator: 'contains' }],
    ['the second field itself', 'On order', { field: 'on_order', operator: 'greater_than' }],
  ])('starts the row empty on %s', async (_what, label, row) => {
    const onChange = renderRows(COMPARED);
    await pick(0, label);
    expect(lastRows(onChange)).toEqual([{ id: 'c1', ...row, value: '' }]);
  });
});
