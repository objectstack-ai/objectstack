/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The request page shows what the request changed, each field as "before →
 * requested" (objectstack#40400, item 1): read from the request's own
 * `prior_values` and `opening_reading`, never from the record as it reads now,
 * each value through the record page's cell for its type, above the "As
 * submitted" card. The declared actions bar is doubled.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
// Loaded up front: the source under test reaches these through a dynamic import.
import '@objectstack/formula/eval-permissions';
import '@object-ui/plugin-detail';

vi.mock('../DeclaredActionsBar.js', () => ({
  DeclaredActionsBar: () => <div data-testid="declared-actions-probe" />,
}));

const DENIED = new Set(['quote.internal_margin']);
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  const perms = {
    isLoaded: true,
    can: () => true,
    check: () => ({ allowed: true }),
    checkField: (object: string, field: string) => !DENIED.has(`${object}.${field}`),
    getFieldPermissions: () => ({ readable: true, writable: false }),
  };
  return { ...actual, usePermissions: () => perms };
});

import { AdapterCtx, MetadataCtx, RecordContextProvider } from '@object-ui/react';
import { ApprovalDecisionRenderer } from './ApprovalDecisionPanel';
import { resetApproverDirectoryCache } from '../../hooks/useApproverDirectory';

const QUOTE = {
  name: 'quote',
  label: 'Quote',
  fields: {
    name: { type: 'text', label: 'Quote Name' },
    amount: { type: 'currency', label: 'Amount' },
    discount: { type: 'percent', label: 'Discount' },
    terms: {
      type: 'select',
      label: 'Payment Terms',
      options: [{ value: 'net30', label: 'Net 30' }, { value: 'prepay', label: 'Prepay 50%' }],
    },
    internal_margin: { type: 'number', label: 'Internal Margin' },
  },
};

/** As submitted. */
const SUBMITTED = { id: 'q_1', name: 'Annual framework', amount: 90000, discount: 0.25, terms: 'prepay', internal_margin: 0.3 };

/** As it reads now: someone moved the discount again after submission. */
const CURRENT = { ...SUBMITTED, discount: 0.4 };

const BASE = {
  id: 'areq_1',
  process_name: 'flow:quote_discount',
  object_name: 'quote',
  record_id: 'q_1',
  status: 'pending',
  submitter_id: 'u9',
  pending_approvers: ['u1'],
  viewer: { can_act: true, is_submitter: false, can_override: false },
  payload: SUBMITTED,
};

const WITH_PRIOR = {
  ...BASE,
  prior_values: { amount: 120000, discount: 0, terms: 'net30', internal_margin: 0.1 },
  opening_reading: { name: 'Annual framework', amount: 90000, discount: 0.25, terms: 'prepay', internal_margin: 0.3 },
};

function mount(request: Record<string, unknown>) {
  const adapter = {
    getObjectSchema: vi.fn(async (name: string) => (name === 'quote' ? QUOTE : null)),
    findOne: vi.fn(async () => CURRENT),
    find: vi.fn(async () => ({ data: [] })),
  };
  const metadata = {
    objects: [QUOTE],
    getItem: async (type: string, name: string) => (type === 'object' && name === 'quote' ? QUOTE : null),
  };
  render(
    <MetadataCtx.Provider value={metadata as never}>
      <AdapterCtx.Provider value={adapter as never}>
        <RecordContextProvider objectName="sys_approval_request" recordId="areq_1" data={request}>
          <ApprovalDecisionRenderer />
        </RecordContextProvider>
      </AdapterCtx.Provider>
    </MetadataCtx.Provider>,
  );
  return screen.getByTestId('approval-decision-panel');
}

const rowOf = (card: HTMLElement, key: string) => card.querySelector(`[data-changed-field="${key}"]`) as HTMLElement;

beforeEach(() => resetApproverDirectoryCache());
afterEach(cleanup);

describe('the request page shows each changed field as before → requested (objectstack#40400)', () => {
  it('lists the held fields, in page order, each value through its type\'s cell, above the "As submitted" card', async () => {
    const panel = mount(WITH_PRIOR);
    const card = await within(panel).findByTestId('changed-fields');
    expect([...card.querySelectorAll('[data-changed-field]')].map((el) => el.getAttribute('data-changed-field'))).toEqual([
      'amount',
      'discount',
      'terms',
    ]);
    expect(within(card).getByTestId('changed-fields-count').textContent).toBe('3');
    const terms = rowOf(card, 'terms');
    expect(terms.querySelector('[data-changed-before]')?.textContent).toContain('Net 30');
    expect(terms.querySelector('[data-changed-requested]')?.textContent).toContain('Prepay 50%');
    const discount = rowOf(card, 'discount');
    expect(discount.textContent).toContain('Discount');
    expect(discount.querySelector('[data-changed-before]')?.textContent).toMatch(/0\s*%/);
    expect(discount.querySelector('[data-changed-requested]')?.textContent).toMatch(/25\s*%/);
    expect(rowOf(card, 'amount').querySelector('[data-changed-before]')?.textContent).toMatch(/120,000/);
    // Above the snapshot card.
    const record = within(panel).getByTestId('approval-decision-record');
    const order = [...record.querySelectorAll('[data-testid]')].map((el) => el.getAttribute('data-testid'));
    expect(order.indexOf('changed-fields')).toBeLessThan(order.indexOf('submitted-record'));
  });

  it('never reads the current record: a value moved after submission does not show as requested', async () => {
    const panel = mount(WITH_PRIOR);
    const card = await within(panel).findByTestId('changed-fields');
    await waitFor(() => expect(within(panel).getByTestId('submitted-record').getAttribute('data-current')).toBe('readable'));
    expect(rowOf(card, 'discount').textContent).not.toMatch(/40\s*%/);
  });

  it('leaves out a field the reader may not read', async () => {
    const panel = mount(WITH_PRIOR);
    const card = await within(panel).findByTestId('changed-fields');
    expect(rowOf(card, 'internal_margin')).toBeNull();
    expect(card.textContent).not.toContain('Internal Margin');
  });

  it('draws no card on a request that holds no prior values, or none recorded', async () => {
    for (const request of [{ ...BASE, prior_values: null }, BASE, { ...BASE, prior_values: {} }]) {
      const panel = mount(request);
      await within(panel).findByTestId('submitted-record');
      expect(within(panel).queryByTestId('changed-fields')).toBeNull();
      cleanup();
    }
  });
});
