// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42846 — a roll-up's filter and a lookup's filter pick the value
 * of a choice field from that field's options.
 *
 * The value was a text box for every field, so "Closed Won" (the label an
 * author sees) or a misspelled code was stored and matched no record: the
 * roll-up read 0 and the lookup offered nothing, without a word.
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('../useMetadata', () => ({
  useMetadataClient: () => ({
    list: vi.fn().mockResolvedValue([]),
    listDrafts: vi.fn().mockResolvedValue([]),
  }),
}));

const CHILD_FIELDS = [
  {
    name: 'stage',
    label: 'Stage',
    type: 'select',
    hidden: false,
    options: [
      { value: 'closed_won', label: 'Closed Won' },
      { value: 'closed_lost', label: 'Closed Lost' },
    ],
  },
  { name: 'code', label: 'Code', type: 'text', hidden: false },
  { name: 'amount', label: 'Amount', type: 'number', hidden: false },
];

vi.mock('../previews/useObjectFields', () => ({
  useObjectFields: (obj?: string) => ({ fields: obj ? CHILD_FIELDS : [], loading: false, error: null }),
}));

// The inspector reaches dynamic imports of these; their first load is paid here,
// at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import { ObjectFieldInspector } from './ObjectFieldInspector';

afterEach(cleanup);

/** Draws the inspector on one field and answers the definition its last patch stored. */
function renderField(field: Record<string, unknown>): () => Record<string, any> {
  const onPatch = vi.fn();
  render(
    <ObjectFieldInspector
      type="object"
      name="parent_obj"
      draft={{ name: 'parent_obj', fields: { probe: { label: 'Probe', ...field } } }}
      selection={{ kind: 'field', id: 'probe' }}
      onPatch={onPatch}
      onClearSelection={vi.fn()}
      onSelectionChange={vi.fn()}
      readOnly={false}
      locale={'en-US'}
    />,
  );
  return () => onPatch.mock.lastCall?.[0].fields.probe;
}

const rollup = (filter: Record<string, unknown>) =>
  renderField({ type: 'summary', summaryOperations: { object: 'child_obj', function: 'sum', field: 'amount', filter } });
const lookup = (filter: Record<string, unknown>) =>
  renderField({ type: 'lookup', reference: 'child_obj', lookupFilters: [filter] });

/** Opens the row's option list and picks `label`. */
function pickOption(label: string) {
  fireEvent.click(screen.getByTestId('filter-option-value'));
  fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: new RegExp(label) }));
}

describe('a roll-up filter picks a choice field\'s value (objectstack#42846)', () => {
  it('stores the picked option\'s value', () => {
    const stored = rollup({ stage: 'closed_lost' });
    expect(screen.getByTestId('filter-option-value')).toHaveTextContent('Closed Lost');
    pickOption('Closed Won');
    expect(stored().summaryOperations.filter).toEqual({ stage: 'closed_won' });
  });

  it('"in" picks several and stores the list', () => {
    const stored = rollup({ stage: { $in: ['closed_won'] } });
    const trigger = screen.getByTestId('filter-option-values');
    expect(trigger).toHaveTextContent('Closed Won');
    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /Closed Lost/ }));
    expect(stored().summaryOperations.filter).toEqual({ stage: { $in: ['closed_won', 'closed_lost'] } });
  });

  it('says that a stored label matches no record, and corrects it in one click', () => {
    const stored = rollup({ stage: 'Closed Won' });
    fireEvent.click(within(screen.getByTestId('filter-option-warning')).getByRole('button'));
    expect(stored().summaryOperations.filter).toEqual({ stage: 'closed_won' });
  });

  it('a value outside the options stays as stored, and the row says so', () => {
    rollup({ stage: 'won' });
    expect(screen.getByTestId('filter-option-value')).toHaveTextContent('won');
    expect(screen.getByTestId('filter-option-warning')).toHaveTextContent('won');
  });

  it('control: a text field, and "contains", keep the text box', () => {
    rollup({ code: 'A-1' });
    expect(screen.getByLabelText('Value')).toHaveValue('A-1');
    expect(screen.queryByTestId('filter-option-value')).toBeNull();
    cleanup();
    rollup({ stage: { $contains: 'won' } });
    expect(screen.getByLabelText('Value')).toHaveValue('won');
    expect(screen.queryByTestId('filter-option-warning')).toBeNull();
  });
});

describe('a lookup filter picks a choice field\'s value (objectstack#42846)', () => {
  it('stores the picked option\'s value', () => {
    const stored = lookup({ field: 'stage', operator: 'eq', value: 'closed_lost' });
    pickOption('Closed Won');
    expect(stored().lookupFilters).toEqual([{ field: 'stage', operator: 'eq', value: 'closed_won' }]);
  });

  it('control: a text field keeps the text box', () => {
    lookup({ field: 'code', operator: 'eq', value: 'A-1' });
    expect(screen.getByLabelText('Value')).toHaveValue('A-1');
    expect(screen.queryByTestId('filter-option-value')).toBeNull();
  });
});
