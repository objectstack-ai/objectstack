/**
 * objectstack#43935 — on a phone the controls these files draw in a list's
 * filter, sort and field panels are 44 px high, as the buttons of the sheet
 * around them are. They were 24 to 32 px. From `sm` up nothing changes. The
 * record picker of a lookup condition is a shared part and not held here.
 *
 * jsdom lays nothing out, so these cases hold the classes the heights rest on;
 * the heights were read in a browser at 390 and 1280.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import type { FilterBuilderRow } from '@object-ui/components';
import { FieldList } from '../FieldList';
import { FilterValuePanel } from '../FilterValuePanel';
import { FilterPanel, SortPanel } from '../ListConditionControls';
import type { ConditionField } from '../conditionModel';

afterEach(cleanup);

/** The classes of a control: its height from `sm` up, and 44 px below. */
const expectTouch = (testId: string, height: string, ...more: string[]) =>
  expect([...screen.getByTestId(testId).classList], testId).toEqual(expect.arrayContaining([height, 'max-sm:h-11', ...more]));

const options = Array.from({ length: 9 }, (_, i) => ({ value: `o${i}`, label: `Option ${i}` }));

const CASES: Array<{ what: string; type: string; operator: string; value: FilterBuilderRow['value']; controls: string[] }> = [
  { what: 'a relative date and a custom range', type: 'date', operator: 'between', value: ['{today}', '{today}'], controls: ['window-today', 'window-this_week', 'window-this_month', 'window-last_30_days', 'date-from', 'date-to'] },
  { what: 'one date and time', type: 'datetime', operator: 'after', value: '2026-12-23T10:30:00.000Z', controls: ['date'] },
  { what: 'an option list with its search', type: 'select', operator: 'in', value: ['o1'], controls: ['option-search', 'option-o0', 'option-o1'] },
  { what: 'a text', type: 'text', operator: 'contains', value: 'a', controls: ['text'] },
  { what: 'one number', type: 'number', operator: 'equals', value: 1, controls: ['number'] },
  { what: 'a number range', type: 'number', operator: 'between', value: [1, 2], controls: ['number-from', 'number-to'] },
  { what: 'yes or no', type: 'boolean', operator: 'equals', value: true, controls: ['boolean-true', 'boolean-false'] },
];

describe('FilterValuePanel — touch height on a phone (objectstack#43935)', () => {
  it.each(CASES)('$what: 44 px below sm, 32 px from sm up', ({ type, operator, value, controls }) => {
    const field = { value: 'f', label: 'F', type, ...(type === 'select' ? { options } : {}) } as ConditionField;
    render(
      <FilterValuePanel
        field={field}
        row={{ id: 'r', field: 'f', operator: operator as FilterBuilderRow['operator'], value }}
        onChange={() => {}}
        onBack={() => {}}
      />,
    );
    for (const control of controls) expectTouch(`filter-values-${control}`, 'h-8');
    expectTouch('filter-values-operator', 'h-7');
    expectTouch('filter-values-back', 'h-6', 'max-sm:w-11');
  });
});

const FIELDS = [
  { value: 'due', label: 'Due', type: 'date' },
  { value: 'name', label: 'Name', type: 'text' },
];

describe('The field list, in the filter, sort and view settings panels (objectstack#43935)', () => {
  it('a field to filter by, the search and the way to the advanced filter', () => {
    render(<FilterPanel fields={FIELDS} value={{ id: 'g', logic: 'and', conditions: [] }} onChange={() => {}} renderAdvanced={() => null} />);
    expectTouch('filter-panel-fields-item-due', 'h-8');
    expectTouch('filter-panel-fields-search', 'h-8');
    expectTouch('filter-panel-open-advanced', 'h-8');
  });

  it('a field to sort by, the two directions and the way to all levels', () => {
    render(<SortPanel fields={FIELDS} value={[]} onChange={() => {}} renderAdvanced={() => null} />);
    expectTouch('sort-panel-fields-item-due', 'h-8');
    expectTouch('sort-panel-order-asc', 'h-7');
    expectTouch('sort-panel-order-desc', 'h-7');
    expectTouch('sort-panel-open-advanced', 'h-8');
  });

  it('a shown field: its row, its handle and its hide button', () => {
    render(<FieldList fields={FIELDS} shownFields={['due', 'name']} onOrderChange={() => {}} onHide={() => {}} onShow={() => {}} testId="list" />);
    expectTouch('list-item-due', 'h-8');
    expectTouch('list-move-due', 'h-8', 'max-sm:w-8');
    expectTouch('list-hide-due', 'h-8', 'max-sm:w-11');
  });
});
