/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43465 — both bounds of a custom range stay inside the panel.
 *
 * The two native inputs shared one line at `width: 100%` each. A native date
 * input does not shrink below the text it shows, so the second bound of a
 * `datetime` range ran 196px past the panel at 1280 and was cut off at 390.
 *
 * jsdom lays nothing out, so these cases hold the classes the wrap rests on:
 * the line may wrap, and an input is sized by its own content (`w-auto` with an
 * `auto` flex basis), which is what the browser compares with the line's room.
 * An input at `w-full` breaks that, and tailwind-merge keeps only one width.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { FilterValuePanel } from '../FilterValuePanel';

afterEach(cleanup);

const CASES = [
  { type: 'datetime', input: 'datetime-local' },
  { type: 'date', input: 'date' },
  { type: 'time', input: 'time' },
] as const;

describe('FilterValuePanel — a custom range fits the panel (objectstack#43465)', () => {
  it.each(CASES)('a $type range wraps by the room its two inputs need', ({ type, input }) => {
    render(
      <FilterValuePanel
        field={{ value: 'at', label: 'At', type }}
        row={{ id: 'r', field: 'at', operator: 'between', value: [] }}
        onChange={() => {}}
      />,
    );
    const from = screen.getByTestId('filter-values-date-from');
    const to = screen.getByTestId('filter-values-date-to');
    expect(from.parentElement).toBe(to.parentElement);
    expect(from.parentElement!.classList).toContain('flex-wrap');
    for (const bound of [from, to]) {
      expect(bound.getAttribute('type')).toBe(input);
      expect(bound.classList).toContain('w-auto');
      expect(bound.classList).toContain('flex-auto');
      expect(bound.classList).not.toContain('w-full');
    }
  });

  it('the start still comes first, and each input writes its own bound', () => {
    const onChange = vi.fn();
    render(
      <FilterValuePanel
        field={{ value: 'on', label: 'On', type: 'date' }}
        row={{ id: 'r', field: 'on', operator: 'between', value: ['2026-12-23', '2026-12-25'] }}
        onChange={onChange}
      />,
    );
    const from = screen.getByTestId('filter-values-date-from');
    const to = screen.getByTestId('filter-values-date-to');
    expect(from.nextElementSibling).toBe(to);
    fireEvent.change(from, { target: { value: '2026-12-22' } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ value: ['2026-12-22', '2026-12-25'] }));
    fireEvent.change(to, { target: { value: '2026-12-26' } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ value: ['2026-12-23', '2026-12-26'] }));
  });
});
