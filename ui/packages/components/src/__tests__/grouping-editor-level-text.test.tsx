/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A grouping level's own heading and empty-group word (`label`, `nullLabel`,
 * the spec's `GroupingFieldSchema`) describe the field the level holds. The
 * Group panel passes them through while that field stays, and drops both when
 * another field is picked for the level: on the new field they would head
 * groups of a different meaning with the old caption and empty word.
 */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { GroupingEditor, type GroupingConfigValue } from '../custom/grouping-editor';

const FIELD_OPTIONS = [
  { value: 'client', label: 'Client' },
  { value: 'status', label: 'Status' },
];

function renderEditor(value: GroupingConfigValue) {
  const onChange = vi.fn();
  render(<GroupingEditor value={value} onChange={onChange} fieldOptions={FIELD_OPTIONS} />);
  return onChange;
}

const authored: GroupingConfigValue = {
  fields: [{ field: 'client', order: 'desc', collapsed: true, label: 'OAuth client', nullLabel: 'No client' }],
};

describe('the Group panel and a level\'s own text', () => {
  it('picking another field for the level drops its heading and empty-group word', async () => {
    const onChange = renderEditor(authored);
    fireEvent.keyDown(screen.getByTestId('grouping-field-0'), { key: 'ArrowDown' });
    const listbox = await screen.findByRole('listbox');
    fireEvent.click(within(listbox).getAllByRole('option').find((o) => o.textContent === 'Status')!);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toStrictEqual({
      fields: [{ field: 'status', order: 'desc', collapsed: true }],
    });
  });

  it('CONTROL — changing the order keeps them: the level still holds the same field', () => {
    const onChange = renderEditor(authored);
    fireEvent.click(screen.getByTestId('grouping-order-0'));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toStrictEqual({
      fields: [{ field: 'client', order: 'asc', collapsed: true, label: 'OAuth client', nullLabel: 'No client' }],
    });
  });
});
