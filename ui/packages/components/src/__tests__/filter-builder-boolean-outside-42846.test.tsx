// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42846 — the boolean value control shows a stored value that is
 * no boolean.
 *
 * A row holding `done = "maybe"` drew the "Select value" placeholder: the
 * filter looked unfilled while it held a value the server refuses. The value
 * now has an item of its own, as an option Select's outside value has.
 */

import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { FilterBuilder } from '../custom/filter-builder';

const FIELDS = [{ value: 'done', label: 'Done', type: 'boolean' }];

function renderRow(stored: unknown) {
  const onChange = vi.fn();
  const value = { id: 'root', logic: 'and', conditions: [{ id: 'c1', field: 'done', operator: 'equals', value: stored }] };
  render(<FilterBuilder fields={FIELDS as never} value={value as never} onChange={onChange} />);
  return { onChange, trigger: () => screen.getAllByRole('combobox')[2] };
}

describe('the boolean value control and a stored value that is no boolean (objectstack#42846)', () => {
  it('shows it as it was written, and offers it beside True and False', () => {
    const { trigger, onChange } = renderRow('maybe');
    expect(trigger().textContent).toBe('maybe');
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });
    expect(screen.getByTestId('filter-value-outside-options-done').textContent).toBe('maybe');
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a pick replaces it with the boolean picked', () => {
    const { trigger, onChange } = renderRow('maybe');
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('option', { name: 'True' }), { key: 'Enter' });
    expect(onChange.mock.calls.at(-1)?.[0].conditions[0].value).toBe(true);
  });

  it.each([[true, 'True'], [false, 'False'], ['', 'Select value']])('CONTROL: %j draws %s and mounts no outside item', (stored, text) => {
    const { trigger } = renderRow(stored);
    expect(trigger().textContent).toBe(text);
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });
    expect(screen.queryByTestId('filter-value-outside-options-done')).toBeNull();
    expect(screen.getAllByRole('option')).toHaveLength(2);
  });
});
