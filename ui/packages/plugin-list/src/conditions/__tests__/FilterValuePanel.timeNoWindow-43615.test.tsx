/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43615 — a time-of-day field is offered no date window.
 *
 * "Today" and "This week" are spans of days. The filter panel drew them for
 * every date-like field, and picking one wrote a pair of days onto a field that
 * holds only a time. A window that a saved filter already holds stays visible,
 * and typing a time replaces it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import type { FilterBuilderRow } from '@object-ui/components';
import { FilterValuePanel, QUICK_DATE_WINDOWS, quickDateWindowValue } from '../FilterValuePanel';

afterEach(cleanup);

/** Every row the panel handed back, newest last. */
const onRow = vi.fn<(row: FilterBuilderRow) => void>();
beforeEach(() => onRow.mockClear());

function Host({ type, value }: { type: string; value: FilterBuilderRow['value'] }) {
  const [current, setCurrent] = React.useState<FilterBuilderRow>({ id: 'r', field: 'at', operator: 'between', value });
  const change = (next: FilterBuilderRow) => {
    onRow(next);
    setCurrent(next);
  };
  return <FilterValuePanel field={{ value: 'at', label: 'At', type }} row={current} onChange={change} />;
}

const offered = () => screen.queryAllByRole('radio').map((el) => el.getAttribute('data-testid'));
const windowId = (w: string) => `filter-values-window-${w}`;
const from = () => screen.getByTestId('filter-values-date-from');
const to = () => screen.getByTestId('filter-values-date-to');

describe('which fields are offered a date window (objectstack#43615)', () => {
  it.each(['date', 'datetime'])('a %s field is offered all of them, above the custom range', (type) => {
    render(<Host type={type} value={[]} />);
    expect(offered()).toEqual(QUICK_DATE_WINDOWS.map(windowId));
    expect(screen.getByRole('radiogroup', { name: 'At' })).toBeInTheDocument();
    expect(screen.getByText('Custom range')).toBeInTheDocument();
  });

  it('a time field is offered none, only its two times', () => {
    render(<Host type="time" value={[]} />);
    expect(offered()).toEqual([]);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByText('Custom range')).toBeNull();
    expect(screen.getByRole('group', { name: 'At' })).toContainElement(from());
    fireEvent.change(from(), { target: { value: '09:00' } });
    fireEvent.change(to(), { target: { value: '17:30' } });
    expect(onRow).toHaveBeenLastCalledWith(expect.objectContaining({ value: ['09:00', '17:30'] }));
  });
});

describe('a time filter saved with a window', () => {
  it.each(QUICK_DATE_WINDOWS)('shows %s as what it holds, and offers no other', (held) => {
    render(<Host type="time" value={quickDateWindowValue(held)} />);
    expect(offered()).toEqual([windowId(held)]);
    expect(screen.getByTestId(windowId(held))).toBeChecked();
    expect(from()).toHaveValue('');
  });

  it('typing a time replaces it, in the same input, and it is offered no more', () => {
    render(<Host type="time" value={quickDateWindowValue('today')} />);
    const input = from();
    fireEvent.change(input, { target: { value: '09:00' } });
    expect(onRow).toHaveBeenLastCalledWith(expect.objectContaining({ value: ['09:00', ''] }));
    expect(offered()).toEqual([]);
    // One tree in both states: a new input here would drop the reader's focus.
    expect(from()).toBe(input);
  });
});
