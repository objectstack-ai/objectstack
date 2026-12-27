// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43576 — the value of a choice field in a dataset's scope filter
 * is picked from the field's options, by label, and stored as the option's
 * value. A stored value no option carries is shown and left alone.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./useDatasetFields', () => ({
  useObjectOptions: () => ({ options: [], loading: false }),
  useDatasetFieldCatalog: () => ({
    relationships: [],
    fieldOptions: [
      { value: 'status', label: 'Status', type: 'select', group: 'Contract', options: [{ value: 'draft', label: 'Draft' }, { value: 'signed', label: 'Signed off' }] },
    ],
    loading: false,
  }),
  useDatasetUsage: () => ({ reports: 0, dashboards: 0, loading: false }),
  fieldTypeToDimensionType: () => 'string',
}));

import { DatasetDefaultInspector } from './DatasetDefaultInspector';

beforeAll(() => {
  // Radix Select probes pointer-capture and scroll APIs the test DOM lacks.
  Object.assign(Element.prototype, { hasPointerCapture: () => false, setPointerCapture: () => {}, releasePointerCapture: () => {}, scrollIntoView: () => {} });
});
afterEach(cleanup);

/** Open the scope filter of a dataset that stores `status = value`; answers its patches and the value control. */
function openScope(value: string) {
  const onPatch = vi.fn();
  render(
    <DatasetDefaultInspector
      type="dataset"
      name="contracts"
      locale="en-US"
      draft={{ name: 'contracts', object: 'contract', dimensions: [], measures: [], filter: { status: { $eq: value } } }}
      onPatch={onPatch}
      readOnly={false}
    />,
  );
  fireEvent.click(screen.getByText('1 condition'));
  const boxes = screen.getAllByRole('combobox');
  return { onPatch, control: boxes[boxes.length - 1] };
}

describe('objectstack#43576 — the dataset scope filter picks a choice field\'s value from its options', () => {
  it('offers the options by label and stores the picked value', async () => {
    const user = userEvent.setup();
    const { onPatch, control } = openScope('draft');
    expect(control).toHaveTextContent('Draft');
    await user.click(control);
    await user.click(screen.getByRole('option', { name: /Signed off/ }));
    expect(onPatch).toHaveBeenCalledWith({ filter: { status: { $eq: 'signed' } } });
  });

  it('shows a stored value no option carries and does not rewrite it', () => {
    const { onPatch, control } = openScope('archived');
    expect(control).toHaveTextContent('archived');
    expect(onPatch).not.toHaveBeenCalled();
  });
});
