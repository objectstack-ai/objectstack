/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43935 — when a filter goes away, keyboard focus stays with the
 * filters. The control that had it goes with the filter, and focus fell to the
 * page: the next Tab started at the top.
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { FilterBuilderRow, FilterBuilderRowGroup } from '@object-ui/components';
import { ConditionChipRow } from '../ListConditionControls';
import { PhoneFilterSheet } from '../../phone/PhoneListPanels';
import { quickDateWindowValue } from '../FilterValuePanel';
import type { ConditionField } from '../conditionModel';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const FIELDS: ConditionField[] = [
  { value: 'due', label: 'Due', type: 'date' },
  { value: 'name', label: 'Name', type: 'text' },
  { value: 'city', label: 'City', type: 'text' },
];
const due: FilterBuilderRow = { id: 'r-due', field: 'due', operator: 'between', value: quickDateWindowValue('today') };
const name: FilterBuilderRow = { id: 'r-name', field: 'name', operator: 'contains', value: 'a' };
const city: FilterBuilderRow = { id: 'r-city', field: 'city', operator: 'contains', value: 'b' };
const group = (conditions: FilterBuilderRow[], logic: 'and' | 'or' = 'and'): FilterBuilderRowGroup => ({ id: 'root', logic, conditions });

interface HostProps {
  filters: FilterBuilderRowGroup;
  /** The host writes the change only when told to. */
  late?: boolean;
  /** The button that drops every filter: the row's own 「Reset」, or a 「Discard」 the host draws at the row's end. */
  reset?: 'own' | 'end';
}

let write = () => {};

function Host({ filters: initial, late, reset }: HostProps) {
  const [filters, setFilters] = React.useState(initial);
  const clear = () => setFilters(group([]));
  const some = (filters.conditions ?? []).length > 0;
  return (
    <>
      <button type="button" data-testid="elsewhere">Elsewhere</button>
      <ConditionChipRow
        sort={[]}
        sortFields={FIELDS}
        filters={filters}
        filterFields={FIELDS}
        onFiltersChange={(next) => {
          if (late) write = () => setFilters(next);
          else setFilters(next);
        }}
        renderAdvanced={() => null}
        renderSortLevels={() => null}
        onReset={reset === 'own' && some ? clear : undefined}
        end={reset === 'end' ? <>{some && <button type="button" data-testid="host-discard" onClick={clear}>Discard</button>}<span>Personalized</span></> : undefined}
      />
    </>
  );
}

/** Presses a control as the keyboard does: it has focus, then it is clicked. */
const press = (testId: string) => {
  const control = screen.getByTestId(testId);
  act(() => control.focus());
  fireEvent.click(control);
};
const label = (field: string) => screen.getByTestId(`filter-chip-open-${field}`);
const add = () => screen.getByTestId('condition-add-filter');

describe('ConditionChipRow — focus after a filter goes away (objectstack#43935)', () => {
  it('goes to the filter that took the place, else to the last one, else to the Filter button', () => {
    render(<Host filters={group([due, name, city])} />);
    press('filter-chip-remove-name');
    expect(label('city')).toHaveFocus();
    press('filter-chip-remove-city');
    expect(label('due')).toHaveFocus();
    press('filter-chip-remove-due');
    expect(add()).toHaveFocus();
    expect(add()).toHaveTextContent('Filter');
  });

  it('the whole label is ringed while its button has keyboard focus, not the text alone', () => {
    render(<Host filters={group([due])} />);
    expect(label('due')).toHaveClass('focus-visible:outline-none');
    expect(screen.getByTestId('filter-chip-due')).toHaveClass(
      'has-[[data-filter-stop]:focus-visible]:ring-2',
      'has-[[data-filter-stop]:focus-visible]:ring-inset',
      'has-[[data-filter-stop]:focus-visible]:ring-ring',
    );
  });

  it('a filter closed unfinished with Escape goes the same way', () => {
    render(<Host filters={group([due, name])} />);
    press('filter-chip-open-due');
    const from = screen.getByTestId('condition-panel-r-due-values-date-from');
    act(() => from.focus());
    fireEvent.change(from, { target: { value: '2026-12-01' } });
    // The panel is still in use: focus stays in it although the host has already dropped the filter.
    expect(from).toHaveFocus();
    fireEvent.keyDown(from, { key: 'Escape' });
    expect(screen.queryByTestId('filter-chip-due')).toBeNull();
    expect(label('name')).toHaveFocus();
  });

  it('the × of an unfinished filter does too, for the last filter as well', () => {
    render(<Host filters={group([due])} />);
    press('filter-chip-open-due');
    fireEvent.change(screen.getByTestId('condition-panel-r-due-values-date-from'), { target: { value: '2026-12-01' } });
    press('filter-chip-remove-due');
    expect(screen.queryByTestId('filter-chip-due')).toBeNull();
    expect(add()).toHaveFocus();
  });

  it('the one label of an advanced filter leaves focus on the Filter button', () => {
    render(<Host filters={group([due, name], 'or')} />);
    press('filter-chip-remove-advanced');
    expect(add()).toHaveFocus();
  });

  it.each([
    ['own', 'condition-reset'],
    ['end', 'host-discard'],
  ] as const)('the button that drops every filter (%s) leaves focus on the Filter button', (reset, testId) => {
    render(<Host filters={group([due, name])} reset={reset} />);
    press(testId);
    expect(screen.queryByTestId(testId)).toBeNull();
    expect(add()).toHaveFocus();
  });

  it('waits for a host that writes the change later', () => {
    render(<Host filters={group([due, name])} late />);
    press('filter-chip-remove-due');
    expect(screen.getByTestId('filter-chip-remove-due')).toHaveFocus();
    act(() => write());
    expect(label('name')).toHaveFocus();
  });

  it('leaves focus alone where the reader has put it meanwhile', () => {
    render(<Host filters={group([due, name])} late />);
    press('filter-chip-remove-due');
    act(() => screen.getByTestId('elsewhere').focus());
    act(() => write());
    expect(screen.queryByTestId('filter-chip-due')).toBeNull();
    expect(screen.getByTestId('elsewhere')).toHaveFocus();
  });
});

describe('PhoneFilterSheet — focus after a filter goes away (objectstack#43935)', () => {
  const remove = (at: number) => {
    const menu = screen.getAllByTestId('phone-filter-item-menu')[at];
    act(() => menu.focus());
    fireEvent.keyDown(menu, { key: 'Enter' });
    const item = screen.getByTestId('phone-filter-item-remove');
    act(() => item.focus());
    fireEvent.click(item);
  };

  it('goes to the item that took the place, else to the last one, else to Add filter', async () => {
    vi.useFakeTimers();
    // Past the menu's own focus return, which runs in a timer.
    const menuClosed = () => act(() => vi.runAllTimersAsync());
    render(<PhoneFilterSheet open onOpenChange={() => {}} fields={FIELDS} value={group([due, name])} onApply={() => {}} />);
    remove(0);
    await menuClosed();
    expect(screen.getAllByTestId('phone-filter-item')).toHaveLength(1);
    expect(screen.getByTestId('phone-filter-item-open')).toHaveFocus();
    remove(0);
    await menuClosed();
    expect(screen.queryByTestId('phone-filter-item')).toBeNull();
    expect(screen.getByTestId('phone-filter-add')).toHaveFocus();
  });
});
