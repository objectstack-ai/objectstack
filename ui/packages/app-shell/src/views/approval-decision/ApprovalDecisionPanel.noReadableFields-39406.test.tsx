/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The request page draws the submitted record an approver is served, even when
 * that approver may not read the object (objectstack#39406, ruled option E).
 *
 * The service serves the snapshot redacted by field and does not gate it on
 * object read; the object's definition, though, is withheld from a reader who
 * may not read the object. The page used to drop the served snapshot in that
 * case and draw nothing. Pinned here:
 *
 * 1. definition withheld, snapshot served whole: every served key is drawn
 *    under the label the service sent, a reference by the name the service
 *    resolved, headed with the object label the service sent; no notice;
 * 2. definition withheld, snapshot served without a field the reader may not
 *    read: that field appears nowhere;
 * 3. definition withheld, no field served: the notice, and no field;
 * 4. definition served, no field served: the notice;
 * 5. definition served, snapshot served whole, the reader's field
 *    permissions deny every field: no value is drawn, and the notice stands in
 *    their place, never a blank pane (objectstack#39709).
 *
 * Controls: a definition that is absent while the reader may read the object
 * (a deleted object) draws nothing and claims no gap; a reader who may read
 * one field gets the card with that field.
 *
 * The declared actions bar is doubled: what is under test is the page body.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('../DeclaredActionsBar.js', () => ({
  DeclaredActionsBar: () => <div data-testid="declared-actions-probe" />,
}));

/** What the reader may read, set per test. */
const access = {
  objectReadable: true,
  readableFields: new Set<string>(),
};

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  const perms = {
    isLoaded: true,
    can: (object: string) => object !== 'repair_order' || access.objectReadable,
    check: (object: string) => ({ allowed: object !== 'repair_order' || access.objectReadable }),
    checkField: (object: string, field: string) =>
      object !== 'repair_order' || access.readableFields.has(field),
    getFieldPermissions: () => ({ readable: true, writable: false }),
  };
  return { ...actual, usePermissions: () => perms };
});

// Paid during collection, not inside a case's clocked window: the card's child
// tables load this package lazily.
import '@object-ui/plugin-detail';
import { AdapterCtx, MetadataCtx, RecordContextProvider } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { ApprovalDecisionRenderer } from './ApprovalDecisionPanel';
import { resetApproverDirectoryCache } from '../../hooks/useApproverDirectory';

const REPAIR_ORDER = {
  name: 'repair_order',
  label: 'Repair Order',
  fields: {
    name: { type: 'text', label: 'Order No' },
    device: { type: 'text', label: 'Device' },
    fault: { type: 'textarea', label: 'Fault' },
    estimate: { type: 'currency', label: 'Estimate' },
  },
};

/** The record as submitted, whole. */
const SUBMITTED = { id: 'ro_1', name: 'RO-7', device: 'Pump 3', fault: 'Seal leaks', estimate: 1200 };

const NOTICE = "You don't have access to this object's fields; ask an administrator.";

function mount(opts: {
  /** The object definition the metadata read answers; null = withheld. */
  definition: Record<string, unknown> | null;
  /** The snapshot as the service serves it to this reader; absent = not served. */
  payload?: Record<string, unknown>;
  /** What the service serves beside the snapshot. */
  served?: {
    payload_labels?: Record<string, string>;
    payload_display?: Record<string, string>;
    object_label?: string;
    payload_withheld?: true;
  };
  /** The record as the data API serves it now; absent = the read is refused. */
  currentRow?: Record<string, unknown>;
}) {
  const adapter = {
    getObjectSchema: vi.fn(async (name: string) => (name === 'repair_order' ? opts.definition : null)),
    findOne: vi.fn(async () => {
      if (opts.currentRow) return opts.currentRow;
      throw Object.assign(new Error('forbidden'), { status: 403, code: 'PERMISSION_DENIED' });
    }),
    find: vi.fn(async () => ({ data: [] })),
  };
  const metadata = {
    objects: opts.definition ? [opts.definition] : [],
    getItem: async (type: string, name: string) =>
      type === 'object' && name === 'repair_order' ? opts.definition : null,
  };
  const request = {
    id: 'areq_1',
    process_name: 'flow:repair_approval',
    object_name: 'repair_order',
    record_id: 'ro_1',
    status: 'pending',
    submitter_id: 'u9',
    pending_approvers: ['u1'],
    pending_approver_names: { u1: 'Zhang Manager' },
    viewer: { can_act: true, is_submitter: false, can_override: false },
    ...(opts.payload ? { payload: opts.payload } : {}),
    ...opts.served,
  };
  render(
    <MetadataCtx.Provider value={metadata as never}>
      <AdapterCtx.Provider value={adapter as never}>
        <RecordContextProvider objectName="sys_approval_request" recordId={request.id} data={request}>
          <ApprovalDecisionRenderer />
        </RecordContextProvider>
      </AdapterCtx.Provider>
    </MetadataCtx.Provider>,
  );
  return screen.getByTestId('approval-decision-panel');
}

function expectNoValueLeaks(panel: HTMLElement) {
  for (const value of ['RO-7', 'Pump 3', 'Seal leaks', '1,200', 'Device', 'Fault']) {
    expect(panel.textContent).not.toContain(value);
  }
}

beforeEach(() => {
  resetApproverDirectoryCache();
  access.objectReadable = true;
  access.readableFields = new Set(Object.keys(REPAIR_ORDER.fields));
});
afterEach(cleanup);

const SERVED_LABELS = { name: 'Order No', device: 'Device', fault: 'Fault', estimate: 'Estimate', assignee: 'Assignee' };

const fieldKeys = (root: HTMLElement) =>
  [...root.querySelectorAll('[data-submitted-field]')].map((el) => el.getAttribute('data-submitted-field'));

describe('the request page draws the snapshot an approver is served (objectstack#39406)', () => {
  it('1: definition withheld, snapshot served whole: every key under its served label, a reference by its served name, no notice', async () => {
    access.objectReadable = false;
    access.readableFields = new Set();
    const panel = mount({
      definition: null,
      payload: { ...SUBMITTED, assignee: 'u7' },
      served: { payload_labels: SERVED_LABELS, payload_display: { assignee: 'Ada Lovelace' }, object_label: 'Repair Order' },
    });
    const card = await within(panel).findByTestId('submitted-record');
    expect(fieldKeys(card)).toEqual(['name', 'device', 'fault', 'estimate', 'assignee']);
    const labelOf = (key: string) => card.querySelector(`[data-submitted-field="${key}"] dt`)?.textContent;
    expect(labelOf('device')).toBe('Device');
    expect(labelOf('assignee')).toBe('Assignee');
    expect(card.querySelector('[data-submitted-field="fault"] dd')?.textContent).toBe('Seal leaks');
    expect(card.querySelector('[data-submitted-field="estimate"] dd')?.textContent).toBe('1200');
    expect(card.querySelector('[data-submitted-field="assignee"] dd')?.textContent).toBe('Ada Lovelace');
    expect(card.querySelector('[data-submitted-heading]')?.textContent).toBe('As submitted');
    expect(card.textContent).toContain('Repair Order');
    expect(card.textContent).not.toContain('repair_order');
    expect(within(panel).queryByTestId('submitted-record-no-access')).toBeNull();
  });

  it('2: definition withheld, a field the reader may not read is not served, and appears nowhere', async () => {
    access.objectReadable = false;
    access.readableFields = new Set();
    const panel = mount({
      definition: null,
      payload: { name: 'RO-7', device: 'Pump 3' },
      served: { payload_labels: { name: 'Order No', device: 'Device' }, object_label: 'Repair Order' },
    });
    const card = await within(panel).findByTestId('submitted-record');
    expect(fieldKeys(card)).toEqual(['name', 'device']);
    expect(panel.textContent).not.toContain('Fault');
    expect(panel.textContent).not.toContain('Seal leaks');
  });

  it('3: definition withheld, no field served: the notice, and no field', async () => {
    access.objectReadable = false;
    access.readableFields = new Set();
    const panel = mount({ definition: null, payload: { id: 'ro_1' }, served: { object_label: 'Repair Order' } });
    const notice = await within(panel).findByTestId('submitted-record-no-access');
    expect(notice.textContent).toBe(NOTICE);
    const card = within(panel).getByTestId('submitted-record');
    expect(card.contains(notice)).toBe(true);
    expect(card.querySelectorAll('[data-submitted-field]')).toHaveLength(0);
    expectNoValueLeaks(panel);
  });

  it('4: definition served, no field served: the notice', async () => {
    access.readableFields = new Set();
    // The served definition loses every field the reader may not read (ADR-0106 D1).
    const panel = mount({ definition: { ...REPAIR_ORDER, fields: {} }, payload: {} });
    const notice = await within(panel).findByTestId('submitted-record-no-access');
    expect(notice.textContent).toBe(NOTICE);
    expectNoValueLeaks(panel);
  });

  it('5: definition served, fields served, the reader\'s field permissions deny every one: no value, and the notice in place of a blank pane (objectstack#39709)', async () => {
    access.readableFields = new Set();
    const panel = mount({ definition: REPAIR_ORDER, payload: SUBMITTED });
    const notice = await within(panel).findByTestId('submitted-record-no-access');
    expect(notice.textContent).toBe(NOTICE);
    expectNoValueLeaks(panel);
  });

  it('CONTROL: an absent definition the reader is allowed to read draws nothing and claims no gap', async () => {
    const panel = mount({ definition: null, payload: SUBMITTED, served: { payload_labels: SERVED_LABELS } });
    // Let the definition read settle before asserting an absence.
    await waitFor(() => expect(within(panel).getByTestId('declared-actions-probe')).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(within(panel).queryByTestId('submitted-record')).toBeNull();
    expect(within(panel).queryByTestId('submitted-record-no-access')).toBeNull();
  });

  it('CONTROL: one readable field draws the card with that field and no notice', async () => {
    access.readableFields = new Set(['device']);
    const panel = mount({ definition: REPAIR_ORDER, payload: { device: 'Pump 3' } });
    const card = await within(panel).findByTestId('submitted-record');
    expect(fieldKeys(card)).toEqual(['device']);
    expect(within(panel).queryByTestId('submitted-record-no-access')).toBeNull();
  });
});

/**
 * The read of the record comes from the pending approval, not from the
 * reader's permission sets (objectstack#39709): the definition is served, the
 * client's permissions hold no read of the object, so every client field
 * verdict on it fails closed. The service has already redacted the snapshot
 * per reader by FIELD (`payload-redaction.ts` in plugin-approvals), so the page
 * draws what it was served, and narrows nothing again by a verdict that only
 * says the reader's permission sets do not name the object.
 */
describe('the request page draws the served snapshot to an approver whose read comes from the approval (objectstack#39709)', () => {
  beforeEach(() => {
    access.objectReadable = false;
    access.readableFields = new Set();
  });

  const labelOf = (card: HTMLElement, key: string) => card.querySelector(`[data-submitted-field="${key}"] dt`)?.textContent;
  const valueOf = (card: HTMLElement, key: string) => card.querySelector(`[data-submitted-field="${key}"] dd`)?.textContent;

  it('definition served, no object read, snapshot served whole: every served field, under its label, no notice', async () => {
    const panel = mount({
      definition: REPAIR_ORDER,
      payload: SUBMITTED,
      served: { payload_labels: SERVED_LABELS, object_label: 'Repair Order' },
    });
    const card = await within(panel).findByTestId('submitted-record');
    // In the layout of the object's default record page, a long-form field last.
    expect(fieldKeys(card)).toEqual(['name', 'device', 'estimate', 'fault']);
    expect(labelOf(card, 'device')).toBe('Device');
    expect(labelOf(card, 'fault')).toBe('Fault');
    expect(valueOf(card, 'device')).toBe('Pump 3');
    expect(valueOf(card, 'fault')).toBe('Seal leaks');
    expect(within(panel).queryByTestId('submitted-record-no-access')).toBeNull();
  });

  it('definition served, no object read: a field the service withheld appears nowhere', async () => {
    const panel = mount({
      definition: REPAIR_ORDER,
      payload: { id: 'ro_1', name: 'RO-7', device: 'Pump 3' },
      served: { payload_labels: { name: 'Order No', device: 'Device' } },
    });
    const card = await within(panel).findByTestId('submitted-record');
    expect(fieldKeys(card)).toEqual(['name', 'device']);
    expect(panel.textContent).not.toContain('Seal leaks');
    expect(panel.textContent).not.toContain('1,200');
  });

  it('definition served, no object read, no field served: the notice, and no field', async () => {
    const panel = mount({ definition: REPAIR_ORDER, payload: { id: 'ro_1' } });
    const notice = await within(panel).findByTestId('submitted-record-no-access');
    expect(notice.textContent).toBe(NOTICE);
    expectNoValueLeaks(panel);
  });

  it('definition served, no object read, the record read through the approval: a field changed since is marked', async () => {
    const panel = mount({
      definition: REPAIR_ORDER,
      payload: SUBMITTED,
      currentRow: { ...SUBMITTED, device: 'Pump 4' },
    });
    const card = await within(panel).findByTestId('submitted-record');
    await waitFor(() => expect(card.getAttribute('data-current')).toBe('readable'));
    const changed = [...card.querySelectorAll('[data-changed="true"]')].map((el) => el.getAttribute('data-submitted-field'));
    expect(changed).toEqual(['device']);
    expect(card.querySelector('[data-submitted-field="device"] [data-submitted-current]')?.textContent).toContain('Pump 4');
  });

  it('object read, the field permissions withhold every declared field and leave an undeclared key: the notice, never a blank pane', async () => {
    access.objectReadable = true;
    access.readableFields = new Set(['legacy_note']);
    const panel = mount({ definition: REPAIR_ORDER, payload: { ...SUBMITTED, legacy_note: 'kept' } });
    const notice = await within(panel).findByTestId('submitted-record-no-access');
    expect(notice.textContent).toBe(NOTICE);
    expectNoValueLeaks(panel);
  });

  it('CONTROL: object read, a snapshot of undeclared keys only, nothing withheld: nothing drawn and no gap claimed', async () => {
    access.objectReadable = true;
    access.readableFields = new Set(['legacy_note']);
    const panel = mount({ definition: REPAIR_ORDER, payload: { id: 'ro_1', legacy_note: 'kept' } });
    await waitFor(() => expect(within(panel).getByTestId('declared-actions-probe')).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(within(panel).queryByTestId('submitted-record')).toBeNull();
    expect(within(panel).queryByTestId('submitted-record-no-access')).toBeNull();
  });

  it('CONTROL: object read, the reader\'s field permissions deny one served field: that field is not drawn, the rest are', async () => {
    access.objectReadable = true;
    access.readableFields = new Set(['name', 'device', 'estimate']);
    const panel = mount({ definition: REPAIR_ORDER, payload: SUBMITTED });
    const card = await within(panel).findByTestId('submitted-record');
    expect(fieldKeys(card)).toEqual(['name', 'device', 'estimate']);
    expect(panel.textContent).not.toContain('Seal leaks');
    expect(within(panel).queryByTestId('submitted-record-no-access')).toBeNull();
  });
});

/**
 * The values are withheld for now (objectstack#41159): the approvals read
 * serves `payload_withheld: true`, with no snapshot and nothing derived from
 * it, when the service cannot say which of the record's fields the reader may
 * see. The request page says the values are temporarily unavailable, in the
 * "As submitted" card, in place of the values; the decisions stay. The inbox's
 * detail pane and list drawer embed this same request page, so this pins both
 * places the Console draws a request's submitted values.
 */
describe('a request whose submitted values are withheld for now says so (objectstack#41159)', () => {
  const WITHHELD_KEY = 'approvalsInbox.snapshotWithheld';
  const packValue = (language: string): unknown =>
    WITHHELD_KEY.split('.').reduce<unknown>(
      (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
      (builtInLocales as Record<string, unknown>)[language],
    );

  it('payload_withheld: the notice in the "As submitted" card, no value, no field, and the decisions stay', async () => {
    const panel = mount({ definition: REPAIR_ORDER, served: { payload_withheld: true } });
    const card = within(panel).getByTestId('submitted-record-withheld');
    expect(card.querySelector('[data-submitted-heading]')?.textContent).toBe('As submitted');
    expect(within(card).getByTestId('submitted-record-withheld-notice').textContent).toBe(packValue('en'));
    expect(within(panel).getByTestId('declared-actions-probe')).toBeTruthy();
    // Let the definition read settle before asserting absences.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(within(panel).queryByTestId('submitted-record')).toBeNull();
    expect(within(panel).queryByTestId('submitted-record-no-access')).toBeNull();
    expect(panel.querySelectorAll('[data-submitted-field]')).toHaveLength(0);
    expectNoValueLeaks(panel);
  });

  it('the notice text is a key in every language pack, and a zh-Hans reader reads the zh-Hans value', () => {
    for (const language of Object.keys(builtInLocales)) {
      const value = packValue(language);
      expect(typeof value, `${language} defines ${WITHHELD_KEY}`).toBe('string');
      expect((value as string).trim(), `${language} defines ${WITHHELD_KEY}`).not.toBe('');
    }
    expect(packValue('zh-Hans')).not.toBe(packValue('en'));
    const request = { id: 'areq_1', object_name: 'repair_order', record_id: 'ro_1', status: 'pending', payload_withheld: true };
    render(
      <I18nProvider config={{ defaultLanguage: 'zh-Hans', detectBrowserLanguage: false }} persistLanguage={false}>
        <RecordContextProvider objectName="sys_approval_request" recordId="areq_1" data={request}>
          <ApprovalDecisionRenderer />
        </RecordContextProvider>
      </I18nProvider>,
    );
    expect(screen.getByTestId('submitted-record-withheld-notice').textContent).toBe(packValue('zh-Hans'));
  });

  it('CONTROL: a row without the member draws the values as before, and no withheld notice', async () => {
    const panel = mount({ definition: REPAIR_ORDER, payload: SUBMITTED });
    const card = await within(panel).findByTestId('submitted-record');
    expect(fieldKeys(card)).toEqual(['name', 'device', 'estimate', 'fault']);
    expect(card.querySelector('[data-submitted-field="device"] dd')?.textContent).toBe('Pump 3');
    expect(within(panel).queryByTestId('submitted-record-withheld')).toBeNull();
  });

  it('CONTROL: a served snapshot with no field left for the reader keeps its own notice, never the withheld one', async () => {
    access.readableFields = new Set();
    const panel = mount({ definition: { ...REPAIR_ORDER, fields: {} }, payload: {} });
    const notice = await within(panel).findByTestId('submitted-record-no-access');
    expect(notice.textContent).toBe(NOTICE);
    expect(within(panel).queryByTestId('submitted-record-withheld')).toBeNull();
  });
});
