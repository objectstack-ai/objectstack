/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An approver who may read none of the submitted record's fields is told so
 * (objectstack#39406). The request page used to draw nothing at all in that
 * place: no field, no heading, no note, so the approver could not tell an
 * access gap from an empty submission.
 *
 * Three ways the reader ends up seeing none of the snapshot's fields, each
 * pinned:
 *
 * 1. the reader may not read the object: its definition is withheld (the
 *    metadata read answers as for a name that names no object) and the
 *    service has redacted the snapshot to nothing;
 * 2. the reader may read the object but no field of it: the snapshot is
 *    redacted to nothing;
 * 3. the service served the snapshot whole and the reader's field
 *    permissions deny every field on this page.
 *
 * The redaction itself is not under test and does not change: no value
 * reaches the page in any of the three.
 *
 * Controls: a definition that is absent while the reader's permissions allow
 * the object (a deleted object) claims no access gap, and a reader who may
 * read one field gets the card, not the notice.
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
  /** The snapshot as the service serves it to this reader. */
  payload: Record<string, unknown>;
}) {
  const adapter = {
    getObjectSchema: vi.fn(async (name: string) => (name === 'repair_order' ? opts.definition : null)),
    findOne: vi.fn(async () => {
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
    payload: opts.payload,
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

describe('an approver who may read none of the submitted fields is told so (objectstack#39406)', () => {
  it('the object is withheld from the reader: the notice, not an empty pane', async () => {
    access.objectReadable = false;
    access.readableFields = new Set();
    const panel = mount({ definition: null, payload: {} });
    const notice = await within(panel).findByTestId('submitted-record-no-access');
    expect(notice.textContent).toBe(NOTICE);
    // Inside the record's place on the page, headed like the card it stands in for.
    const card = within(panel).getByTestId('submitted-record');
    expect(card.contains(notice)).toBe(true);
    expect(card.querySelector('[data-submitted-heading]')?.textContent).toBe('As submitted');
    expect(card.querySelectorAll('[data-submitted-field]')).toHaveLength(0);
    // The note about the CURRENT record would be noise beside it.
    expect(within(panel).queryByTestId('submitted-record-current-unreadable')).toBeNull();
    expectNoValueLeaks(panel);
  });

  it('the object reads but none of its fields does: the snapshot is redacted to nothing, and the notice says so', async () => {
    access.readableFields = new Set();
    // The served definition loses every field the reader may not read (ADR-0106 D1).
    const panel = mount({ definition: { ...REPAIR_ORDER, fields: {} }, payload: {} });
    const notice = await within(panel).findByTestId('submitted-record-no-access');
    expect(notice.textContent).toBe(NOTICE);
    expectNoValueLeaks(panel);
  });

  it('the snapshot is served whole and the reader may read none of its fields: the notice, and no value', async () => {
    access.readableFields = new Set();
    const panel = mount({ definition: REPAIR_ORDER, payload: SUBMITTED });
    const notice = await within(panel).findByTestId('submitted-record-no-access');
    expect(notice.textContent).toBe(NOTICE);
    expectNoValueLeaks(panel);
  });

  it('CONTROL: an absent definition the reader is allowed to read claims no access gap', async () => {
    const panel = mount({ definition: null, payload: SUBMITTED });
    // Let the definition read settle before asserting an absence.
    await waitFor(() => expect(within(panel).getByTestId('declared-actions-probe')).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(within(panel).queryByTestId('submitted-record-no-access')).toBeNull();
  });

  it('CONTROL: one readable field draws the card with that field and no notice', async () => {
    access.readableFields = new Set(['device']);
    const panel = mount({ definition: REPAIR_ORDER, payload: { device: 'Pump 3' } });
    const card = await within(panel).findByTestId('submitted-record');
    expect([...card.querySelectorAll('[data-submitted-field]')].map((el) => el.getAttribute('data-submitted-field')))
      .toEqual(['device']);
    expect(within(panel).queryByTestId('submitted-record-no-access')).toBeNull();
  });
});
