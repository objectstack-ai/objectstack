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

import { AdapterCtx, MetadataCtx, RecordContextProvider, SchemaRendererProvider } from '@object-ui/react';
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

/*
 * objectstack#44732 (ADR-0158 R1 display) — a submitted, a changed and a
 * current quantity each show the unit of the row they were read from.
 */
describe('a quantity on the request page shows its unit (objectstack#44732)', () => {
  const MATERIAL = {
    name: 'material',
    label: 'Material',
    fields: {
      name: { type: 'text', label: 'Name' },
      weight: { type: 'number', label: 'Weight', unitConfig: { unitMode: 'record', unitField: 'weight_unit' } },
      weight_unit: { type: 'text', label: 'Weight unit' },
      pieces: { type: 'number', label: 'Pieces' },
    },
  };
  const submitted = { id: 'm_1', name: 'Cups', weight: 4, weight_unit: 'BOX', pieces: 3, organization_id: 'org_a' };
  const read = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\u00a0/g, ' ');

  it('each value in the unit of its own row', async () => {
    const units = [
      { code: 'BOX', label: 'Box of 12', retired: false, organization_id: 'org_a' },
      { code: 'BOX', label: 'Box of 24', retired: false, organization_id: 'org_b' },
    ];
    const dataSource = {
      getObjectSchema: vi.fn(async () => MATERIAL),
      findOne: vi.fn(async () => ({ ...submitted, weight: 9, weight_unit: 'KGM' })),
      find: vi.fn(async (object: string) => ({ data: object === 'sys_unit' ? units : [] })),
    };
    const metadata = { objects: [MATERIAL], getItem: async () => MATERIAL };
    const request = {
      ...BASE, object_name: 'material', record_id: 'm_1', payload: submitted, opening_reading: submitted,
      prior_values: { weight: 500, weight_unit: 'GRM', pieces: 2 },
    };
    render(
      <MetadataCtx.Provider value={metadata as never}>
        <AdapterCtx.Provider value={dataSource as never}>
          <SchemaRendererProvider dataSource={dataSource as never}>
            <RecordContextProvider objectName="sys_approval_request" recordId="areq_1" data={request}>
              <ApprovalDecisionRenderer />
            </RecordContextProvider>
          </SchemaRendererProvider>
        </AdapterCtx.Provider>
      </MetadataCtx.Provider>,
    );
    const card = await screen.findByTestId('changed-fields');
    const change = (key: string) => [
      read(rowOf(card, key).querySelector('[data-changed-before]')).replace(/^Before: /, ''),
      read(rowOf(card, key).querySelector('[data-changed-requested]')).replace(/^Requested: /, ''),
    ];
    await waitFor(() => expect(change('weight')).toEqual(['500 gram', '4 Box of 12']));
    expect(change('weight_unit')).toEqual(['gram', 'Box of 12']);
    expect(change('pieces')).toEqual(['2', '3']);
    const snapshot = screen.getByTestId('submitted-record');
    await waitFor(() => expect(read(snapshot)).toContain('Current value:9 kilogram'));
    expect(read(snapshot)).toContain('4 Box of 12');
  });
});
