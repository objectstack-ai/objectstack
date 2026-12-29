/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39480 — a stored row whose operator is not in its field's
 * current operator list still shows that operator, so opening and saving the
 * filter never silently changes it.
 *
 * The case that reached it: `radio` joined the select bucket
 * (`FILTER_SELECT_LIKE_TYPES`), so it is offered `equals` / `in` / … and no
 * longer the text operators. A sharing-rule condition saved earlier as
 * `{ jinji_chengdu: { $contains: 'jin' } }` reads back as a `contains` row on a
 * radio field (the sharing-rule editor hands that row to this builder). The
 * dropdown mounted only the bucket, so the trigger drew BLANK — the
 * objectui#4768 / #7561 shape. The fix is generic: the row's own operator is
 * mounted as an extra entry on every branch, not only the JSON-column one.
 *
 * What a FRESH choice is offered does not change: the extra entry appears only
 * on the row that already holds it (CONTROL cases below).
 *
 * Direction: with the held operator mounted only on the JSON-column branch,
 * the trigger reads '' and the list lacks 'Contains' — the first two cases are
 * red.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { FilterBuilder, type FilterBuilderRowGroup } from '../custom/filter-builder';

afterEach(cleanup);

const RADIO = {
  value: 'jinji_chengdu',
  label: 'Urgency',
  type: 'radio',
  options: [
    { value: 'gao', label: 'High' },
    { value: 'jinji', label: 'Urgent' },
  ],
};
const TITLE = { value: 'title', label: 'Title', type: 'text' };
const FIELDS = [RADIO, TITLE];

const SELECT_LABELS = ['Equals', 'Does not equal', 'Is empty', 'Is not empty', 'In', 'Not in'];

function renderRows(conditions: Array<Record<string, unknown>>) {
  const onChange = vi.fn();
  const value = { id: 'root', logic: 'and', conditions } as unknown as FilterBuilderRowGroup;
  render(<FilterBuilder fields={FIELDS} value={value} onChange={onChange} />);
  return { onChange };
}

/** The operator trigger of row `row` (each row draws field, operator, value). */
function operatorTrigger(row: number): HTMLElement {
  return screen.getAllByRole('combobox')[row * 3 + 1];
}

async function openList(trigger: HTMLElement): Promise<string[]> {
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  return waitFor(() => {
    const found = screen.getAllByRole('option');
    expect(found.length).toBeGreaterThan(0);
    return found.map((o) => o.textContent ?? '');
  });
}

const STORED = { id: 'c1', field: 'jinji_chengdu', operator: 'contains', value: 'jin' };

describe('a stored operator outside its field’s current list (objectstack#39480)', () => {
  it('a radio row stored with `contains` opens showing Contains, not a blank trigger', () => {
    renderRows([STORED]);
    expect(operatorTrigger(0).textContent).toBe('Contains');
  });

  it('the held operator is mounted as one extra entry beside the select bucket', async () => {
    renderRows([STORED]);
    expect(await openList(operatorTrigger(0))).toEqual(['Equals', 'Does not equal', 'Contains', ...SELECT_LABELS.slice(2)]);
  });

  it('opening the row writes nothing, and saving another edit carries it unchanged', async () => {
    const { onChange } = renderRows([
      STORED,
      { id: 'c2', field: 'title', operator: 'contains', value: '' },
    ]);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'pump' } });
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const group = onChange.mock.calls[onChange.mock.calls.length - 1][0] as FilterBuilderRowGroup;
    expect(group.conditions[0]).toEqual(STORED);
    expect(group.conditions[1]).toMatchObject({ field: 'title', operator: 'contains', value: 'pump' });
  });

  it('CONTROL: a radio row on an offered operator is offered the select bucket only', async () => {
    renderRows([{ id: 'c1', field: 'jinji_chengdu', operator: 'equals', value: 'jinji' }]);
    expect(operatorTrigger(0).textContent).toBe('Equals');
    expect(await openList(operatorTrigger(0))).toEqual(SELECT_LABELS);
  });

  it('CONTROL: the extra entry lives on its own row — a sibling radio row is not offered it', async () => {
    renderRows([STORED, { id: 'c2', field: 'jinji_chengdu', operator: 'equals', value: 'jinji' }]);
    expect(await openList(operatorTrigger(1))).toEqual(SELECT_LABELS);
  });
});
