/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An inbox row names the request's first changed field, before and requested,
 * and how many more it changed (objectstack#40400). The declared actions bar
 * is doubled.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
// Loaded up front: the source under test reaches these through a dynamic import.
import '@objectstack/formula/eval-permissions';

vi.mock('../views/DeclaredActionsBar.js', () => ({
  DeclaredActionsBar: () => <div data-testid="declared-actions-probe" />,
}));

import { MetadataCtx } from '@object-ui/react';
import { InboxApprovalItem } from './InboxApprovalItem';

const QUOTE = {
  name: 'quote',
  label: 'Quote',
  fields: {
    amount: { type: 'currency', label: 'Amount' },
    discount: { type: 'percent', label: 'Discount' },
    terms: { type: 'select', label: 'Payment Terms', options: [{ value: 'net30', label: 'Net 30' }, { value: 'prepay', label: 'Prepay 50%' }] },
    owner: { type: 'lookup', reference: 'sys_user', label: 'Owner' },
  },
};

function mount(row: Record<string, unknown>, definition: unknown = QUOTE) {
  const metadata = {
    objects: [],
    getItem: async (type: string, name: string) => (type === 'object' && name === 'quote' ? definition : null),
  };
  render(
    <MetadataCtx.Provider value={metadata as never}>
      <InboxApprovalItem
        request={{ id: 'areq_1', processLabel: 'Quote discount', recordTitle: 'Annual framework', row }}
        onOpen={() => {}}
        onDecided={() => {}}
      />
    </MetadataCtx.Provider>,
  );
}

const ROW = {
  id: 'areq_1',
  object_name: 'quote',
  payload: { discount: 0.25, amount: 90000, terms: 'prepay' },
  payload_labels: { discount: 'Discount', amount: 'Amount', terms: 'Payment Terms' },
  prior_values: { terms: 'net30', discount: 0, amount: 120000 },
  opening_reading: { discount: 0.25, amount: 90000, terms: 'prepay' },
};

afterEach(cleanup);

describe('an inbox row names the first changed field (objectstack#40400)', () => {
  it('draws the first field in the object\'s order through its cell, and counts the rest', async () => {
    mount(ROW);
    const line = await screen.findByTestId('inbox-changed-field');
    await waitFor(() => expect(line.getAttribute('data-changed-field')).toBe('amount'));
    expect(line.textContent).toContain('Amount');
    expect(line.querySelector('[data-changed-before]')?.textContent).toMatch(/120,000/);
    expect(line.querySelector('[data-changed-requested]')?.textContent).toMatch(/90,000/);
    expect(screen.getByTestId('inbox-changed-field-more').textContent).toContain('2');
  });

  it('draws text under the served label when the definition is withheld', async () => {
    mount({ ...ROW, prior_values: { terms: 'net30' } }, null);
    const line = await screen.findByTestId('inbox-changed-field');
    expect(line.textContent).toContain('Payment Terms');
    expect(line.querySelector('[data-changed-before]')?.textContent).toMatch(/: net30$/);
    expect(screen.queryByTestId('inbox-changed-field-more')).toBeNull();
  });

  it('draws a reference as text, never through a cell that may draw a link inside the row', async () => {
    mount({ ...ROW, prior_values: { owner: 'u1' }, opening_reading: { owner: 'u2' }, payload: { owner: 'u2' } });
    const line = await screen.findByTestId('inbox-changed-field');
    await waitFor(() => expect(line.textContent).toContain('Owner'));
    expect(line.querySelector('a')).toBeNull();
  });

  it('adds no line to a request that holds no prior values', () => {
    mount({ ...ROW, prior_values: null });
    expect(screen.queryByTestId('inbox-changed-field')).toBeNull();
    cleanup();
    const { prior_values: _drop, ...unrecorded } = ROW;
    mount(unrecorded);
    expect(screen.queryByTestId('inbox-changed-field')).toBeNull();
  });
});
