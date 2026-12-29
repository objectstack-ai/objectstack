/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43786 — a filter edited from its chip keeps the chip, and the
 * panel that hangs from it, while its value is unfinished. Half a range
 * filters nothing, so the host's group loses the row; the chip went with it
 * and took the open panel along before the second bound could be typed.
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { FilterBuilderRow, FilterBuilderRowGroup } from '@object-ui/components';
import { quickDateWindowValue } from '../FilterValuePanel';
import { ConditionChipRow } from '../ListConditionControls';
import type { ConditionField } from '../conditionModel';

afterEach(cleanup);

const FIELDS: ConditionField[] = [
  { value: 'due', label: 'Due', type: 'date' },
  { value: 'at', label: 'At', type: 'datetime' },
  { value: 'name', label: 'Name', type: 'text' },
  {
    value: 'stage',
    label: 'Stage',
    type: 'select',
    options: [
      { value: 'open', label: 'Open' },
      { value: 'won', label: 'Won' },
    ],
  },
];
const today = (field: string): FilterBuilderRow => ({ id: `r-${field}`, field, operator: 'between', value: quickDateWindowValue('today') });
const stage: FilterBuilderRow = { id: 'r-stage', field: 'stage', operator: 'in', value: ['open'] };

/** Every group the row handed the host, newest last. */
const onGroup = vi.fn<(group: FilterBuilderRowGroup) => void>();
beforeEach(() => onGroup.mockClear());

/**
 * A host that holds the group it is handed and hands it in again. A field in
 * `heldOnly` is offered only while a filter names it, as both hosts offer a
 * hidden or draft-only field (`filterConditionFieldsOf`).
 */
function Host({ conditions, heldOnly = [] }: { conditions: FilterBuilderRow[]; heldOnly?: string[] }) {
  const [filters, setFilters] = React.useState<FilterBuilderRowGroup>({ id: 'root', logic: 'and', conditions });
  const change = (next: FilterBuilderRowGroup) => {
    onGroup(next);
    setFilters(next);
  };
  const offered = FIELDS.filter((f) => !heldOnly.includes(f.value) || filters.conditions?.some((c) => c.field === f.value));
  return (
    <ConditionChipRow
      sort={[]}
      sortFields={FIELDS}
      filters={filters}
      filterFields={offered}
      onFiltersChange={change}
      renderAdvanced={() => null}
      renderSortLevels={() => null}
    />
  );
}

const heldFields = () => onGroup.mock.lastCall?.[0].conditions?.map((c) => c.field);
const chip = (field: string) => screen.queryByTestId(`filter-chip-${field}`);
const openChip = (field: string) => fireEvent.click(screen.getByTestId(`filter-chip-open-${field}`));
const bound = (field: string, end: 'from' | 'to') => screen.getByTestId(`condition-panel-r-${field}-values-date-${end}`);

describe('ConditionChipRow — a half-filled range keeps its chip and its panel (objectstack#43786)', () => {
  it.each([
    ['due', 'from', 'to', '2026-12-01', '2026-12-05', 'Due: between Dec 1, 2026 – …'],
    ['due', 'to', 'from', '2026-12-05', '2026-12-01', 'Due: between … – Dec 5, 2026'],
    ['at', 'from', 'to', '2026-12-01T09:00', '2026-12-05T17:00', /^At: between .*Dec 1, 2026.* – …$/],
  ] as const)('%s: from Today to a custom range, the %s bound first', (field, first, second, firstText, secondText, label) => {
    render(<Host conditions={[today(field)]} />);
    openChip(field);
    const input = bound(field, first);
    fireEvent.change(input, { target: { value: firstText } });

    // Half a range: no filter in the host's group, the panel and its input still there.
    expect(heldFields()).toEqual([]);
    expect(bound(field, first)).toBe(input);
    expect(input).toHaveValue(firstText);
    expect(screen.getByTestId(`filter-chip-open-${field}`)).toHaveTextContent(label);

    fireEvent.change(bound(field, second), { target: { value: secondText } });
    expect(heldFields()).toEqual([field]);
    expect(bound(field, first)).toHaveValue(firstText);
    expect(bound(field, second)).toHaveValue(secondText);
    expect(chip(field)).not.toHaveTextContent('…');
  });

  it('a half-filled chip is dashed, as every control of the row that is not in force', () => {
    render(<Host conditions={[today('due')]} />);
    expect(chip('due')).not.toHaveClass('border-dashed');
    openChip('due');
    fireEvent.change(bound('due', 'from'), { target: { value: '2026-12-01' } });
    expect(chip('due')).toHaveClass('border-dashed');
    fireEvent.change(bound('due', 'to'), { target: { value: '2026-12-05' } });
    expect(chip('due')).not.toHaveClass('border-dashed');
  });

  it('the filter keeps its place among the others, and they keep filtering', () => {
    render(<Host conditions={[today('due'), stage]} />);
    const order = () => screen.getAllByTestId(/^filter-chip-open-/).map((c) => c.getAttribute('data-testid'));
    const before = order();
    openChip('due');
    fireEvent.change(bound('due', 'from'), { target: { value: '2026-12-01' } });
    expect(heldFields()).toEqual(['stage']);
    expect(order()).toEqual(before);
    fireEvent.change(bound('due', 'to'), { target: { value: '2026-12-05' } });
    expect(heldFields()).toEqual(['due', 'stage']);
    expect(order()).toEqual(before);
  });

  it.each([
    ['due', '2026-12-01', '2026-12-05', 'Due: between Dec 1, 2026 – …', 'Due: between Dec 1, 2026 – Dec 5, 2026'],
    ['at', '2026-12-01T09:00', '2026-12-05T17:00', /^At: between .*Dec 1, 2026.* – …$/, /^At: between .*Dec 1, 2026.* – .*Dec 5, 2026/],
  ] as const)('%s: a field offered only while a filter names it keeps its label and its date boxes', (field, from, to, half, full) => {
    render(<Host conditions={[today(field)]} heldOnly={[field]} />);
    openChip(field);
    const input = bound(field, 'from');
    fireEvent.change(input, { target: { value: from } });
    expect(heldFields()).toEqual([]);
    expect(bound(field, 'from')).toBe(input);
    expect(screen.getByTestId(`filter-chip-open-${field}`)).toHaveTextContent(half);
    expect(screen.getByTestId(`condition-panel-r-${field}-values`)).toHaveTextContent(new RegExp(`^${field === 'due' ? 'Due' : 'At'}`));

    fireEvent.change(bound(field, 'to'), { target: { value: to } });
    expect(heldFields()).toEqual([field]);
    expect(bound(field, 'from')).toHaveValue(from);
    expect(screen.getByTestId(`filter-chip-open-${field}`)).toHaveTextContent(full);
  });

  it('closed with one date only, the filter is gone', () => {
    render(<Host conditions={[today('due')]} />);
    openChip('due');
    fireEvent.change(bound('due', 'from'), { target: { value: '2026-12-01' } });
    fireEvent.keyDown(bound('due', 'from'), { key: 'Escape' });
    expect(chip('due')).toBeNull();
    expect(heldFields()).toEqual([]);
    expect(screen.getByTestId('condition-chips')).toBeInTheDocument();
  });

  it('the × of a half-filled chip removes it', () => {
    render(<Host conditions={[today('due'), stage]} />);
    openChip('due');
    fireEvent.change(bound('due', 'from'), { target: { value: '2026-12-01' } });
    fireEvent.click(screen.getByTestId('filter-chip-remove-due'));
    expect(chip('due')).toBeNull();
    expect(chip('stage')).toBeInTheDocument();
    expect(heldFields()).toEqual(['stage']);
  });

  it('a list with its last option unticked keeps its panel too, so another can be ticked', () => {
    render(<Host conditions={[stage]} />);
    openChip('stage');
    const panel = screen.getByTestId('condition-panel-r-stage-values');
    fireEvent.click(screen.getByText('Open', { selector: '[data-testid="condition-panel-r-stage-values"] *' }));
    expect(heldFields()).toEqual([]);
    expect(screen.getByTestId('condition-panel-r-stage-values')).toBe(panel);
    expect(screen.getByTestId('filter-chip-open-stage').textContent).toBe('Stage: is any of');
  });

  it('a cleared text keeps its panel, so another word can be typed', () => {
    vi.useFakeTimers();
    try {
      render(<Host conditions={[{ id: 'r-name', field: 'name', operator: 'contains', value: 'ann' }]} />);
      openChip('name');
      const input = screen.getByTestId('condition-panel-r-name-values-text');
      const type = (value: string) => {
        fireEvent.change(input, { target: { value } });
        // The box waits a beat after the last keystroke before it hands the text back.
        act(() => vi.advanceTimersByTime(1000));
      };
      type('');
      expect(heldFields()).toEqual([]);
      expect(screen.getByTestId('condition-panel-r-name-values-text')).toBe(input);
      expect(screen.getByTestId('filter-chip-open-name').textContent).toBe('Name: contains');
      type('bob');
      expect(heldFields()).toEqual(['name']);
      expect(screen.getByTestId('filter-chip-open-name').textContent).toBe('Name: contains bob');
    } finally {
      vi.useRealTimers();
    }
  });

  it('CONTROL: a filter added new has no chip until both dates are in', () => {
    render(<Host conditions={[]} />);
    fireEvent.click(screen.getByTestId('condition-add-filter'));
    fireEvent.click(screen.getByText('Due'));
    fireEvent.change(screen.getByTestId('filter-panel-values-date-from'), { target: { value: '2026-12-01' } });
    expect(chip('due')).toBeNull();
    expect(onGroup).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('filter-panel-values-date-to'), { target: { value: '2026-12-05' } });
    expect(heldFields()).toEqual(['due']);
    expect(chip('due')).toBeInTheDocument();
  });
});
