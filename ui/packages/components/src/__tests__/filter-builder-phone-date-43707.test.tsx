/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43707 / #43709 — one date in the advanced filter can be read, and
 * every control of a filter row is 44 px high on a phone.
 *
 * One date or date-time shared the cell of its relative choice, or took a cell
 * of its own as narrow, and had room for a few letters beside its two buttons.
 * The relative choice, the record picker and the currency picker had no phone
 * height, and an option of a list was 28 px high.
 *
 * jsdom lays nothing out, so these cases read the class tokens the layout rests
 * on. `ui/e2e/form-controls-phone-touch.spec.ts` measures them.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SchemaRendererContext } from '@object-ui/react';
import { FilterBuilder } from '../custom/filter-builder';

afterEach(cleanup);

const FIELDS = [
  { value: 'on', label: 'On', type: 'date' },
  { value: 'at', label: 'At', type: 'datetime' },
  { value: 'clock', label: 'Clock', type: 'time' },
  { value: 'amount', label: 'Amount', type: 'number' },
  { value: 'stage', label: 'Stage', type: 'select', options: [{ value: 'open', label: 'Open' }, { value: 'won', label: 'Won' }] },
  { value: 'owner', label: 'Owner', type: 'lookup', referenceTo: 'account' },
  { value: 'price', label: 'Price', type: 'currency', currencyField: 'currency_code' },
];
const DATES: Record<string, string> = { on: '2026-12-23', at: '2026-12-23T02:30:00.000Z' };

function renderRow(field: string, operator: string, value: unknown, dataSource?: unknown) {
  const group = { id: 'root', logic: 'and', conditions: [{ id: 'c1', field, operator, value }] };
  const onChange = vi.fn();
  const ui = <FilterBuilder fields={FIELDS as never} value={group as never} onChange={onChange} />;
  render(dataSource ? <SchemaRendererContext.Provider value={{ dataSource } as never}>{ui}</SchemaRendererContext.Provider> : ui);
  return onChange;
}

const cell = (el: Element) => el.closest('.grid.grid-cols-12 > *')!;
const relative = (field: string) => screen.queryByTestId(`filter-relative-date-${field}`);
const dateInput = () => document.querySelector('input[type="date"], input[type="datetime-local"]')!;

describe('one date takes the row’s whole width (objectstack#43707)', () => {
  it.each(['on', 'at'])('%s: on the line under its relative choice', (field) => {
    renderRow(field, 'after', DATES[field]);
    expect(cell(dateInput())).toHaveClass('col-span-12');
    expect(cell(relative(field)!)).toHaveClass('col-span-4', 'max-sm:col-span-6');
    expect(cell(relative(field)!).nextElementSibling).toBe(cell(dateInput()));
  });

  it.each(['on', 'at'])('%s: on an operator with no relative choice', (field) => {
    renderRow(field, 'equals', DATES[field]);
    expect(relative(field)).toBeNull();
    expect(cell(dateInput())).toHaveClass('col-span-12');
  });

  it('a relative date draws no line for a date', () => {
    renderRow('on', 'after', '{today}');
    expect(relative('on')).toBeInTheDocument();
    expect(dateInput()).toBeNull();
  });

  it('one time keeps its cell', () => {
    renderRow('clock', 'after', '10:30');
    expect(cell(document.querySelector('input[type="time"]')!)).toHaveClass('col-span-4', 'max-sm:col-span-6');
  });

  it('a number range takes the whole width below sm only', () => {
    renderRow('amount', 'between', [1000, 25000]);
    const range = cell(screen.getByTestId('filter-range-amount'));
    expect(range).toHaveClass('col-span-4', 'max-sm:col-span-12');
    expect(range).not.toHaveClass('max-sm:col-span-6');
  });
});

describe('every control of the row is 44 px high below sm (objectstack#43709)', () => {
  it('the relative choice, which keeps its height from sm up', () => {
    renderRow('on', 'after', '{today}');
    expect(relative('on')).toHaveClass('h-9', 'max-sm:h-11');
  });

  it('each option of a list, and a held value that is no option', () => {
    renderRow('stage', 'in', ['open', 'gone']);
    const rows = screen.getAllByRole('checkbox').map((box) => box.closest('label')!);
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).toHaveClass('py-1', 'max-sm:min-h-11');
  });

  it('a record typed by its id, in 16 px text', () => {
    renderRow('owner', 'equals', 'a1');
    expect(screen.getByDisplayValue('a1')).toHaveClass('h-9', 'max-sm:h-11', 'max-sm:text-base');
  });

  it('the currency picker of an amount', () => {
    renderRow('price', 'greater_than', 100);
    expect(screen.getByTestId('filter-currency-picker')).toHaveClass('h-9', 'max-sm:h-11');
  });

  it('the record picker, and the tap area of its clear button', async () => {
    const find = vi.fn().mockResolvedValue({ data: [{ id: 'a1', name: 'Northwind' }], total: 1 });
    const onChange = renderRow('owner', 'equals', 'a1', { find });
    const picker = await screen.findByTestId('lookup-picker-owner');
    expect(picker).toHaveClass('h-9', 'max-sm:h-11');
    // A button of its own beside the picker's, not an icon inside it.
    const clear = await screen.findByRole('button', { name: 'Remove Northwind' });
    expect(picker).not.toContainElement(clear);
    expect(clear).toHaveClass('absolute', 'max-sm:after:absolute', 'max-sm:after:size-11');
    fireEvent.click(clear);
    expect(onChange.mock.calls.at(-1)![0].conditions[0].value).toBe('');
    expect(screen.queryByTestId('lookup-search-owner')).toBeNull();
    expect(picker).toHaveFocus();
  });
});

describe('a long operator wraps below sm, and only there (objectstack#45035)', () => {
  it('two lines on a phone, the one-line height from sm up', () => {
    renderRow('amount', 'greater_than_or_equal', 5000);
    const operator = screen.getByText('Greater than or equal').closest('[role="combobox"]')!;
    expect(operator).toHaveClass('h-9', 'max-sm:min-h-11', 'max-sm:h-auto', 'max-sm:[&>span]:line-clamp-2');
  });
});
