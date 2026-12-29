/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A condition that compares two fields of the record (objectstack#45477), in
 * the list's own controls: the view's locked chip, the reader's chip, the
 * phone's list and the value panel each name the second field by its label.
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { FilterBuilderRow, FilterBuilderRowGroup } from '@object-ui/components';
import { ConditionChipRow, FilterPanel, advancedFilterFields } from '../ListConditionControls';
import { PhoneFilterSheet } from '../../phone/PhoneListPanels';
import { filterConditionFieldsOf } from '../../ListView';
import { fieldNamesOf, readViewConditions, seedValueFor, type ConditionField } from '../conditionModel';

afterEach(cleanup);

const FIELDS: ConditionField[] = [
  { value: 'left', label: 'Left to deliver', type: 'number' },
  { value: 'on_order', label: 'On order', type: 'number' },
  { value: 'city', label: 'City', type: 'select', options: [{ value: 'paris', label: 'Paris' }] },
  { value: 'bill_city', label: 'Billing city', type: 'select', options: [{ value: 'paris', label: 'Paris' }] },
  { value: 'sent_on', label: 'Sent on', type: 'date' },
  { value: 'due_on', label: 'Due on', type: 'date' },
  { value: 'account', label: 'Account', type: 'lookup', referenceTo: 'account' },
];
const COMPARED: FilterBuilderRow = { id: 'r1', field: 'left', operator: 'greater_than', value: { $field: 'on_order' } };
const group = (...conditions: FilterBuilderRow[]): FilterBuilderRowGroup => ({ id: 'root', logic: 'and', conditions });

function chips(props: Partial<React.ComponentProps<typeof ConditionChipRow>>) {
  return render(
    <ConditionChipRow
      sort={[]}
      sortFields={FIELDS}
      filters={group()}
      filterFields={FIELDS}
      onFiltersChange={() => {}}
      renderAdvanced={() => null}
      renderSortLevels={() => null}
      {...props}
    />,
  );
}
const viewChips = () => screen.getAllByTestId('view-condition-chip').map((c) => c.textContent);

describe("the view's own chip", () => {
  it('names both fields, for a rule and for the triple it is lowered to', () => {
    chips({ viewFilter: [
      { field: 'left', operator: 'greater_than', value: { $field: 'on_order' } },
      ['left', '>', { $field: 'on_order' }],
      { field: 'sent_on', operator: 'after', value: { $field: 'due_on' } },
      ['city', '=', { $field: 'bill_city' }],
    ] });
    expect(viewChips()).toEqual([
      'Left to deliver: Greater than On order',
      'Left to deliver: > On order',
      'Sent on: after Due on',
      'City: = Billing city',
    ]);
  });

  it('names the operator on a choice field, so the second label never reads as a choice', () => {
    chips({ viewFilter: [{ field: 'city', operator: 'equals', value: { $field: 'bill_city' } }] });
    expect(viewChips()).toEqual(['City: equals Billing city']);
  });

  it('does not name a second date moved by days, whose label alone would say another condition', () => {
    chips({ viewFilter: [['sent_on', '<', { $field: 'due_on', addDays: 3 }]] });
    expect(screen.getByTestId('view-condition-chip').textContent).not.toContain('Due on');
  });

  it('names a field the reader is not offered by its own name', () => {
    chips({ viewFilter: [{ field: 'left', operator: 'less_than', value: { $field: 'hidden_qty' } }] });
    expect(viewChips()).toEqual(['Left to deliver: Less than hidden_qty']);
  });

  it("names the related record's own field on a condition reached through a lookup", async () => {
    const getObjectSchema = vi.fn(async () => ({
      fields: { credit_used: { type: 'number', label: 'Credit used' }, credit_limit: { type: 'number', label: 'Credit limit' } },
    }));
    chips({
      viewFilter: [{ field: 'account.credit_used', operator: 'greater_than', value: { $field: 'credit_limit' } }],
      dataSource: { getObjectSchema, find: vi.fn() } as never,
    });
    await waitFor(() => expect(viewChips()).toEqual(['Account › Credit used: Greater than Credit limit']));
  });
});

describe("the reader's own condition", () => {
  it('is a chip that names both fields, and its panel shows the second one', () => {
    const onFiltersChange = vi.fn();
    chips({ filters: group(COMPARED), onFiltersChange });
    const chip = screen.getByTestId('filter-chip-open-left');
    expect(chip.textContent).toBe('Left to deliver: Greater than On order');
    expect(chip.getAttribute('title')).toBe('Left to deliver: Greater than On order');
    fireEvent.click(chip);
    const shown = screen.getByTestId('condition-panel-r1-values-compared-field');
    expect(shown.textContent).toContain('On order');
    expect(screen.queryByTestId('condition-panel-r1-values-number')).toBeNull();
    expect(onFiltersChange).not.toHaveBeenCalled();
  });

  it('gives the second field up for a value, on the same operator', () => {
    const onChange = vi.fn();
    render(<FilterPanel fields={FIELDS} value={group(COMPARED)} onChange={onChange} renderAdvanced={() => null} conditionId="r1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Compare with a value' }));
    // No value yet: the list is not filtered by it, and the panel asks for one.
    expect(onChange.mock.lastCall![0].conditions).toEqual([]);
    fireEvent.change(screen.getByTestId('filter-panel-values-number'), { target: { value: '5' } });
    expect(onChange.mock.lastCall![0].conditions).toEqual([{ ...COMPARED, value: 5 }]);
  });

  it('offers only operators that compare two fields, and keeps the second one', async () => {
    const onChange = vi.fn();
    render(<FilterPanel fields={FIELDS} value={group(COMPARED)} onChange={onChange} renderAdvanced={() => null} conditionId="r1" />);
    fireEvent.keyDown(screen.getByTestId('filter-panel-values-operator'), { key: 'ArrowDown' });
    const options = await waitFor(() => screen.getAllByRole('option'));
    expect(options.map((o) => o.textContent)).toEqual(['Greater than', '≥', '≤', 'equals']);
    fireEvent.click(options[1]);
    expect(onChange.mock.lastCall![0].conditions).toEqual([{ ...COMPARED, operator: 'greater_than_or_equal' }]);
  });

  it('leaves a pick of its field free for a condition with a value', () => {
    render(<FilterPanel fields={FIELDS} value={group(COMPARED)} onChange={() => {}} renderAdvanced={() => null} startField="left" />);
    expect(screen.getByTestId('filter-panel-values-number')).toBeTruthy();
  });

  it('reads the same on a phone', () => {
    render(<PhoneFilterSheet open onOpenChange={() => {}} fields={FIELDS} value={group(COMPARED)} onApply={() => {}} />);
    expect(screen.getByTestId('phone-filter-item-condition').textContent).toBe('Greater than On order');
  });
});

describe('the fields and values around it', () => {
  it('keeps a hidden second field in the list, so its label is known', () => {
    expect([...fieldNamesOf([COMPARED])]).toEqual(['left', 'on_order']);
    const fields = filterConditionFieldsOf(FIELDS as never, {
      defs: { on_order: { hidden: true }, due_on: { hidden: true } },
      perms: { isLoaded: false } as never,
      objectName: 'line',
      held: fieldNamesOf([COMPARED]),
      columnOrder: [],
      draftOnly: new Set(),
    }) as ConditionField[];
    const names = fields.map((f) => f.value);
    expect(names).toContain('on_order');
    expect(names).not.toContain('due_on');
    const disabled = FIELDS.map((f) => (f.value === 'on_order' ? { ...f, disabled: true } : f));
    expect(advancedFilterFields(disabled, group(COMPARED)).map((f) => f.value)).toContain('on_order');
  });

  it('never carries the second field into a list, a range or an operator without a value', () => {
    const value = COMPARED.value;
    expect(seedValueFor('in', value)).toEqual([]);
    expect(seedValueFor('between', value)).toEqual([]);
    expect(seedValueFor('contains', value)).toBe('');
    expect(seedValueFor('is_empty', value)).toBeUndefined();
    expect(seedValueFor('less_than', value)).toEqual(value);
  });

  it('still reads a record in the value slot as a condition on the related record', () => {
    expect(readViewConditions(['account', '=', { industry: 'tech' }])).toEqual([
      { key: 'view-0', field: 'account.industry', operator: 'equals', value: 'tech' },
    ]);
  });
});
