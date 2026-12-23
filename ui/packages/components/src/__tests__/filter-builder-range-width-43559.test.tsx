/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43559 — both ends of a date or time range can be read in the
 * advanced filter.
 *
 * The two boxes shared one cell of the row, about 170px at 1280. The platform's
 * date boxes had no room left beside their icon buttons and showed no date, and
 * two native time inputs ran over the remove button.
 *
 * jsdom lays nothing out, so these cases hold what the layout rests on: the
 * range sits in a cell of the row's whole width, its line may wrap, and each
 * box asks for its own room. A number range and every other operator keep their
 * place.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ComponentRegistry } from '@object-ui/core';
import { FilterBuilder } from '../custom/filter-builder';

afterEach(cleanup);

const FIELDS = [
  { value: 'on', label: 'On', type: 'date' },
  { value: 'at', label: 'At', type: 'datetime' },
  { value: 'clock', label: 'Clock', type: 'time' },
  { value: 'amount', label: 'Amount', type: 'number' },
];

const RANGES: Record<string, [string | number, string | number]> = {
  on: ['2026-12-23', '2026-12-25'],
  at: ['2026-12-23T02:30:00.000Z', '2026-12-25T14:45:00.000Z'],
  clock: ['10:30', '22:45'],
  amount: [1, 9],
};

function renderRow(field: string, operator: string, value: unknown) {
  const group = { id: 'root', logic: 'and', conditions: [{ id: 'c1', field, operator, value }] };
  render(<FilterBuilder fields={FIELDS as never} value={group as never} onChange={vi.fn()} />);
}

const range = (field: string) => screen.getByTestId(`filter-range-${field}`);
/** The grid cell of the row an element sits in. */
const cell = (el: Element) => el.closest('.grid.grid-cols-12 > *')!;
const relative = (field: string) => screen.queryByTestId(`filter-relative-date-${field}`);

describe('a range takes the row’s whole width where its boxes need it (objectstack#43559)', () => {
  it.each(['on', 'at', 'clock'])('%s: on a line of its own that may wrap, native inputs at their own width', (field) => {
    renderRow(field, 'between', RANGES[field]);
    expect(cell(range(field))).toHaveClass('col-span-12');
    expect(range(field)).toHaveClass('flex-wrap');
    const inputs = [...range(field).querySelectorAll('input')];
    expect(inputs).toHaveLength(2);
    for (const input of inputs) {
      expect(input).toHaveClass('w-auto', 'flex-auto');
      expect(input).not.toHaveClass('w-full');
    }
  });

  it.each(['on', 'at'])('%s: the choice of a relative window stays in its cell, before the dates', (field) => {
    renderRow(field, 'between', RANGES[field]);
    const choice = cell(relative(field)!);
    expect(choice).toHaveClass('col-span-4');
    expect(choice.nextElementSibling).toBe(cell(range(field)));
  });

  it('a relative window draws no line for dates', () => {
    renderRow('on', 'between', ['{week_start}', '{week_end}']);
    expect(relative('on')).toBeInTheDocument();
    expect(screen.queryByTestId('filter-range-on')).toBeNull();
  });
});

describe('the rest keeps its place', () => {
  it('a number range stays in its cell, on one line', () => {
    renderRow('amount', 'between', RANGES.amount);
    expect(cell(range('amount'))).toHaveClass('col-span-4');
    expect(range('amount')).not.toHaveClass('flex-wrap');
  });

  it('one date stays in the cell of its choice', () => {
    renderRow('on', 'after', '2026-12-23');
    const input = document.querySelector('input[type="date"]')!;
    expect(cell(input)).toBe(cell(relative('on')!));
    expect(cell(input)).toHaveClass('col-span-4');
  });
});

describe('with the host’s date widget', () => {
  const Stand = (props: Record<string, unknown>) => (
    <input id={props.id as string} readOnly value={String(props.value ?? '')} data-testid="stand-in" />
  );
  beforeAll(() => {
    ComponentRegistry.register('date', Stand as never, { namespace: 'field' });
  });
  afterAll(() => {
    ComponentRegistry.unregister('date', 'field');
  });

  it('each bound of a range asks for its own room; one date does not', () => {
    renderRow('on', 'between', RANGES.on);
    for (const end of ['start', 'end']) {
      expect(screen.getByTestId(`filter-range-on-${end}`)).toHaveClass('basis-60', 'min-w-0');
    }
    cleanup();
    renderRow('on', 'after', '2026-12-23');
    expect(screen.getByTestId('stand-in').parentElement).not.toHaveClass('basis-60');
  });
});
