/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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
import { ChangedFieldLine } from './ChangedFields';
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
      due: { type: 'date', label: 'Due', dueLike: true, settledWhen: "record.stage == 'done'" },
      stage: { type: 'text', label: 'Stage' },
    },
  };
  const submitted = { id: 'm_1', name: 'Cups', weight: 4, weight_unit: 'BOX', pieces: 3, organization_id: 'org_a' };
  const read = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\u00a0/g, ' ');

  const mountMaterial = (request: Record<string, unknown>) => {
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
    render(
      <MetadataCtx.Provider value={metadata as never}>
        <AdapterCtx.Provider value={dataSource as never}>
          <SchemaRendererProvider dataSource={dataSource as never}>
            <RecordContextProvider
              objectName="sys_approval_request"
              recordId="areq_1"
              data={{ ...BASE, object_name: 'material', record_id: 'm_1', ...request }}
            >
              <ApprovalDecisionRenderer />
              <ChangedFieldLine request={{ object_name: 'material', ...request }} />
            </RecordContextProvider>
          </SchemaRendererProvider>
        </AdapterCtx.Provider>
      </MetadataCtx.Provider>,
    );
  };
  const sides = (el: Element | null) => [
    read(el?.querySelector('[data-changed-before]')).replace(/^Before: /, ''),
    read(el?.querySelector('[data-changed-requested]')).replace(/^Requested: /, ''),
  ];

  it('each value in the unit of its own row', async () => {
    mountMaterial({
      payload: submitted, opening_reading: submitted,
      prior_values: { weight: 500, weight_unit: 'GRM', pieces: 2 },
    });
    const card = await screen.findByTestId('changed-fields');
    const change = (key: string) => sides(rowOf(card, key));
    await waitFor(() => expect(change('weight')).toEqual(['500 gram', '4 Box of 12']));
    expect(change('weight_unit')).toEqual(['gram', 'Box of 12']);
    expect(change('pieces')).toEqual(['2', '3']);
    const snapshot = screen.getByTestId('submitted-record');
    await waitFor(() => expect(read(snapshot)).toContain('Current value:9 kilogram'));
    expect(read(snapshot)).toContain('4 Box of 12');
  });

  // The save asked for 600 gram; a step after it rewrote that to 0.6 kilogram.
  const saved = { ...submitted, weight: 600, weight_unit: 'GRM' };
  const { weight_unit: _unit, ...savedWithoutUnit } = saved;
  const reads = (weight: number, unit: string) => ({ ...submitted, weight, weight_unit: unit });
  const rewritten = reads(0.6, 'KGM');
  it.each<[string, Record<string, unknown>, [string, string]]>([
    ['the save changed both, and nothing after it', { payload: rewritten, opening_reading: rewritten, prior_values: { weight: 500, weight_unit: 'GRM' } }, ['500 gram', '0.6 kilogram']],
    ['the save left the unit alone, and so did the rest', { payload: saved, opening_reading: saved, prior_values: { weight: 500 } }, ['500 gram', '600 gram']],
    ['a step rewrote the unit before the request', { payload: saved, opening_reading: rewritten, prior_values: { weight: 500 } }, ['500', '0.6 kilogram']],
    ['the submitted record does not say the unit', { payload: savedWithoutUnit, opening_reading: rewritten, prior_values: { weight: 500 } }, ['500', '0.6 kilogram']],
    ['the unit was blank before the save', { payload: saved, opening_reading: saved, prior_values: { weight: 500, weight_unit: null } }, ['500', '600 gram']],
    // Rewritten, then sent back: what the revision first changes joins the set as it read at the send-back.
    ['a revision first changed the quantity', { payload: saved, opening_reading: reads(0.7, 'KGM'), prior_values: { weight: 0.6 }, round: 2 }, ['0.6', '0.7 kilogram']],
    ['a revision first changed the unit', { payload: saved, opening_reading: reads(0.6, 'TNE'), prior_values: { weight: 500, weight_unit: 'KGM' }, round: 2 }, ['500', '0.6 tonne']],
    ['a revision put the saved unit back', { payload: saved, opening_reading: saved, prior_values: { weight: 500, weight_unit: 'KGM' }, round: 2 }, ['500', '600 gram']],
  ])('an old value shows a unit only where it is known to be its own: %s', async (_case, request, expected) => {
    mountMaterial(request);
    const card = await screen.findByTestId('changed-fields');
    await waitFor(() => expect(sides(rowOf(card, 'weight'))).toEqual(expected));
    // The inbox row says the same.
    await waitFor(() => expect(sides(screen.getByTestId('inbox-changed-field'))).toEqual(expected));
  });

  // The request names the prior values first read at a send-back (objectstack#45266).
  const named = (fields: string[]) => ({ prior_values_from_send_back: fields });
  it.each<[string, Record<string, unknown>, [string, string]]>([
    ['a revision put the saved unit back, and the next step opened at its own round 1', { payload: saved, opening_reading: saved, prior_values: { weight: 500, weight_unit: 'KGM' }, ...named(['weight_unit']) }, ['500 gram', '600 gram']],
    ['a revision first changed the unit', { payload: saved, opening_reading: reads(0.6, 'TNE'), prior_values: { weight: 500, weight_unit: 'KGM' }, ...named(['weight_unit']), round: 2 }, ['500 gram', '0.6 tonne']],
    ['the save changed both, and the record was sent back', { payload: rewritten, opening_reading: rewritten, prior_values: { weight: 500, weight_unit: 'GRM' }, ...named([]), round: 2 }, ['500 gram', '0.6 kilogram']],
    ['a step rewrote the unit before the request', { payload: saved, opening_reading: rewritten, prior_values: { weight: 500 }, ...named([]) }, ['500 gram', '0.6 kilogram']],
    ['the submitted record does not say the unit', { payload: savedWithoutUnit, opening_reading: rewritten, prior_values: { weight: 500, weight_unit: 'KGM' }, ...named(['weight_unit']) }, ['500', '0.6 kilogram']],
    ['the submitted record does not hold a quantity read at a send-back', { payload: { id: 'm_1', weight_unit: 'GRM' }, opening_reading: reads(700, 'GRM'), prior_values: { weight: 0.6 }, ...named(['weight']), round: 2 }, ['0.6', '700 gram']],
    ['the save left the quantity alone and a revision changed it', { payload: saved, opening_reading: reads(700, 'GRM'), prior_values: { weight: 600 }, ...named(['weight']), round: 2 }, ['600 gram', '700 gram']],
    ['a step rewrote the quantity a revision then changed, and a later step put the unit back', { payload: saved, opening_reading: reads(700, 'GRM'), prior_values: { weight: 0.6 }, ...named(['weight']) }, ['600 gram', '700 gram']],
  ])('an old value reads in the unit it had before the save, by the names the request gives: %s', async (_case, request, expected) => {
    mountMaterial(request);
    const card = await screen.findByTestId('changed-fields');
    await waitFor(() => expect(sides(rowOf(card, 'weight'))).toEqual(expected));
    await waitFor(() => expect(sides(screen.getByTestId('inbox-changed-field'))).toEqual(expected));
  });

  it('a field a revision put back to its value before the save is not listed as changed', async () => {
    mountMaterial({ payload: saved, opening_reading: saved, prior_values: { weight: 500, weight_unit: 'KGM' }, ...named(['weight_unit']) });
    const card = await screen.findByTestId('changed-fields');
    expect(rowOf(card, 'weight')).not.toBeNull();
    expect(rowOf(card, 'weight_unit')).toBeNull();
  });

  // The save moved a finished record's date and reopened it: the old date was settled, so it is not overdue.
  it.each<[string, Record<string, unknown>]>([
    ['the request names the values read at a send-back', named([])],
    ['the request was opened before requests named them', {}],
  ])('an old deadline is judged by the state it had before the save, also after a send-back: %s', async (_case, names) => {
    const reopened = { ...submitted, due: '2020-02-01', stage: 'draft' };
    mountMaterial({ payload: reopened, opening_reading: { ...reopened, due: '2020-03-01' }, prior_values: { due: '2020-01-01', stage: 'done' }, ...names, round: 2 });
    const card = await screen.findByTestId('changed-fields');
    const overdue = (side: string) => rowOf(card, 'due').querySelector(`[data-changed-${side}] .text-red-600`);
    await waitFor(() => expect(overdue('requested')).not.toBeNull());
    expect(overdue('before')).toBeNull();
    const line = screen.getByTestId('inbox-changed-field');
    expect(line.getAttribute('data-changed-field')).toBe('due');
    expect(line.querySelector('[data-changed-before] .text-red-600')).toBeNull();
  });

  it('a reader who may not read the unit field sees both numbers alone', async () => {
    DENIED.add('material.weight_unit');
    try {
      mountMaterial({ payload: saved, opening_reading: saved, prior_values: { weight: 500, weight_unit: 'KGM' } });
      const card = await screen.findByTestId('changed-fields');
      expect(sides(rowOf(card, 'weight'))).toEqual(['500', '600']);
    } finally {
      DENIED.delete('material.weight_unit');
    }
  });
});

/* objectstack#46047 — an empty amount reads the word its field declares, in every place the page draws one. */
describe('a null with a word of its own on the request page (objectstack#46047)', () => {
  const ACCOUNT = {
    name: 'account',
    label: 'Account',
    fields: {
      name: { type: 'text', label: 'Name' },
      credit_limit: { type: 'currency', label: 'Credit limit', nullLabel: 'Unlimited' },
      discount: { type: 'percent', label: 'Discount', nullLabel: 'Not agreed' },
      seats: { type: 'number', label: 'Seats' },
    },
  };
  const submitted = { id: 'a_1', name: 'Acme', credit_limit: null, discount: 0.1, seats: null };

  it('the submitted, the current and the changed value each read it', async () => {
    const dataSource = {
      getObjectSchema: vi.fn(async () => ACCOUNT),
      findOne: vi.fn(async () => ({ ...submitted, discount: null })),
      find: vi.fn(async () => ({ data: [] })),
    };
    const metadata = { objects: [ACCOUNT], getItem: async () => ACCOUNT };
    const request = {
      ...BASE, object_name: 'account', record_id: 'a_1', payload: submitted, opening_reading: submitted,
      prior_values: { credit_limit: 500, discount: null },
    };
    render(
      <MetadataCtx.Provider value={metadata as never}>
        <AdapterCtx.Provider value={dataSource as never}>
          <RecordContextProvider objectName="sys_approval_request" recordId="areq_1" data={request}>
            <ApprovalDecisionRenderer />
          </RecordContextProvider>
        </AdapterCtx.Provider>
      </MetadataCtx.Provider>,
    );
    const card = await screen.findByTestId('changed-fields');
    expect(rowOf(card, 'credit_limit').querySelector('[data-changed-requested]')?.textContent).toContain('Unlimited');
    expect(rowOf(card, 'discount').querySelector('[data-changed-before]')?.textContent).toContain('Not agreed');
    const record = screen.getByTestId('submitted-record');
    expect(within(record).getByText('Unlimited')).toBeTruthy();
    await waitFor(() => expect(record.querySelector('[data-submitted-current]')?.textContent).toContain('Not agreed'));
    // The field with no word keeps the dash.
    expect(record.querySelectorAll('[data-slot="empty-value"]:not([data-null-label])')).toHaveLength(1);
  });
});
