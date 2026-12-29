/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * After a send-back and a resubmission, the "As submitted" card of the
 * round-two request draws what was submitted at round two (objectstack#40819):
 * the request's own `opening_reading` over `payload`, the run's start copy,
 * which still holds round one's values (ADR-0019 R3). Only an edit made after
 * this request opened is marked "Changed". The run here was started by a
 * manual submit, so the request holds no prior values and no "Changed in this
 * request" card is drawn: the "As submitted" card alone must be right.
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

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  const perms = {
    isLoaded: true,
    can: () => true,
    check: () => ({ allowed: true }),
    checkField: () => true,
    getFieldPermissions: () => ({ readable: true, writable: false }),
  };
  return { ...actual, usePermissions: () => perms };
});

import { AdapterCtx, MetadataCtx, RecordContextProvider } from '@object-ui/react';
import { ApprovalDecisionRenderer } from './ApprovalDecisionPanel';
import { resetApproverDirectoryCache } from '../../hooks/useApproverDirectory';

const BUDGET = {
  name: 'project_budget',
  label: 'Project Budget',
  fields: {
    name: { type: 'text', label: 'Budget Name' },
    amount: { type: 'currency', label: 'Amount' },
    note: { type: 'textarea', label: 'Note' },
  },
};

/** The run's start copy: round one's submission. */
const ROUND_ONE = { id: 'b_1', name: 'Offsite', amount: 900, note: 'first draft' };
/** The record as the round-two request opened: the submitter cut the amount and resubmitted. */
const ROUND_TWO = { name: 'Offsite', amount: 450, note: 'first draft' };

const REQUEST = {
  id: 'areq_2',
  process_name: 'flow:project_budget_approval',
  object_name: 'project_budget',
  record_id: 'b_1',
  status: 'pending',
  submitter_id: 'u9',
  pending_approvers: ['u1'],
  viewer: { can_act: true, is_submitter: false, can_override: false },
  payload: ROUND_ONE,
  prior_values: null,
  opening_reading: ROUND_TWO,
};

function mount(request: Record<string, unknown>, current: Record<string, unknown>) {
  const adapter = {
    getObjectSchema: vi.fn(async (name: string) => (name === 'project_budget' ? BUDGET : null)),
    findOne: vi.fn(async () => current),
    find: vi.fn(async () => ({ data: [] })),
  };
  const metadata = {
    objects: [BUDGET],
    getItem: async (type: string, name: string) => (type === 'object' && name === 'project_budget' ? BUDGET : null),
  };
  render(
    <MetadataCtx.Provider value={metadata as never}>
      <AdapterCtx.Provider value={adapter as never}>
        <RecordContextProvider objectName="sys_approval_request" recordId="areq_2" data={request}>
          <ApprovalDecisionRenderer />
        </RecordContextProvider>
      </AdapterCtx.Provider>
    </MetadataCtx.Provider>,
  );
  return screen.getByTestId('approval-decision-panel');
}

const fieldOf = (record: HTMLElement, key: string) => record.querySelector(`[data-submitted-field="${key}"]`) as HTMLElement;

beforeEach(() => resetApproverDirectoryCache());
afterEach(cleanup);

describe('a round-two request shows the resubmitted values as submitted (objectstack#40819)', () => {
  it('draws the opening reading as submitted, and marks nothing while the record still reads so', async () => {
    const panel = mount(REQUEST, { id: 'b_1', ...ROUND_TWO });
    const record = await within(panel).findByTestId('submitted-record');
    await waitFor(() => expect(record.getAttribute('data-current')).toBe('readable'));
    const amount = fieldOf(record, 'amount');
    expect(amount.textContent).toMatch(/450/);
    expect(amount.textContent).not.toMatch(/900/);
    expect(amount.getAttribute('data-changed')).toBeNull();
    expect(within(record).queryByTestId('submitted-field-changed')).toBeNull();
    // No prior values on a manual start: the "As submitted" card is the only place the values are drawn.
    expect(within(panel).queryByTestId('changed-fields')).toBeNull();
  });

  it('marks only an edit made after this request opened', async () => {
    const panel = mount(REQUEST, { id: 'b_1', ...ROUND_TWO, note: 'edited while pending' });
    const record = await within(panel).findByTestId('submitted-record');
    await waitFor(() => expect(fieldOf(record, 'note').getAttribute('data-changed')).toBe('true'));
    expect(fieldOf(record, 'note').textContent).toContain('edited while pending');
    expect(fieldOf(record, 'amount').getAttribute('data-changed')).toBeNull();
    expect(within(record).getAllByTestId('submitted-field-changed')).toHaveLength(1);
  });

  it('draws the snapshot when no opening reading is served', async () => {
    const { opening_reading: _withheld, ...withheld } = REQUEST;
    const panel = mount(withheld, { id: 'b_1', ...ROUND_TWO });
    const record = await within(panel).findByTestId('submitted-record');
    await waitFor(() => expect(fieldOf(record, 'amount').getAttribute('data-changed')).toBe('true'));
    expect(fieldOf(record, 'amount').textContent).toMatch(/900/);
  });
});
