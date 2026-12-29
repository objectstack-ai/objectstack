/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39418 (item 1, the picker half) — a sharing rule's condition on a
 * single-choice (`radio`, Studio's 单选) field picks its value from the field's
 * options: the labels are shown, the option VALUE is stored.
 *
 * The sharing-rule form edits `criteria_json` with this widget, which hands the
 * raw field type to the shared `FilterBuilder`. The builder draws the option
 * picker only for the select-like bucket (`FILTER_SELECT_LIKE_TYPES`), which
 * did not hold `radio`: the value cell was a free-text input, the admin typed
 * the label (紧急), and the rule matched no row (the stored value is `jinji`).
 *
 * Direction: with `radio` out of the bucket the value cell is a text input and
 * every case here is red.
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { FilterConditionField } from '../FilterConditionField';

const OBJECT_SCHEMA = {
  name: 'repair_order',
  fields: [
    { name: 'title', label: '标题', type: 'text' },
    {
      name: 'jinji_chengdu',
      label: '紧急程度',
      type: 'radio',
      options: [
        { value: 'gao', label: '高' },
        { value: 'jinji', label: '紧急' },
      ],
    },
  ],
};

const dataSource = {
  getObjectSchema: async () => OBJECT_SCHEMA,
  find: async () => ({ data: [], total: 0 }),
};

/** The widget under its real contract: a parent that stores what it emits. */
function renderWidget() {
  const emitted: Array<string | object> = [];
  function Harness() {
    const [value, setValue] = React.useState<string | object>('');
    return (
      <FilterConditionField
        value={value}
        onChange={(next: string | object) => {
          emitted.push(next);
          setValue(next);
        }}
        dataSource={dataSource}
        dependentValues={{ object_name: 'repair_order' }}
        field={{ name: 'criteria_json', type: 'textarea' }}
      />
    );
  }
  render(<Harness />);
  return emitted;
}

async function addRow() {
  const add = await screen.findByRole('button', { name: /add filter/i });
  await waitFor(() => expect(add).not.toBeDisabled());
  fireEvent.click(add);
}

/** Open a REAL Radix dropdown by its trigger's index and read its option labels. */
async function optionsOf(index: number): Promise<string[]> {
  const triggers = screen.getAllByRole('combobox');
  fireEvent.keyDown(triggers[index], { key: 'ArrowDown' });
  return waitFor(() => {
    const options = screen.getAllByRole('option').map((o) => o.textContent ?? '');
    expect(options.length).toBeGreaterThan(0);
    return options;
  });
}

async function pickFrom(index: number, label: string) {
  const options = await optionsOf(index);
  expect(options, `no "${label}" in the dropdown`).toContain(label);
  fireEvent.click(screen.getAllByRole('option').find((o) => o.textContent === label)!);
  await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
}

describe('a sharing-rule condition on a radio field (objectstack#39418)', () => {
  it('draws the value cell as an option picker listing the labels, not a text input', async () => {
    renderWidget();
    await addRow();
    await pickFrom(0, '紧急程度');
    // Field, operator, value: three pickers, and no free-text value box.
    await waitFor(() => expect(screen.getAllByRole('combobox')).toHaveLength(3));
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(await optionsOf(2)).toEqual(expect.arrayContaining(['高', '紧急']));
  });

  it('stores the option value, not the label the admin picked', async () => {
    const emitted = renderWidget();
    await addRow();
    await pickFrom(0, '紧急程度');
    await waitFor(() => expect(screen.getAllByRole('combobox')).toHaveLength(3));
    await pickFrom(2, '紧急');
    await waitFor(() => expect(emitted.length).toBeGreaterThan(0));
    const last = emitted[emitted.length - 1];
    const text = typeof last === 'string' ? last : JSON.stringify(last);
    expect(text).toContain('jinji_chengdu');
    expect(text).toContain('"jinji"');
    expect(text).not.toContain('紧急');
  });
});
