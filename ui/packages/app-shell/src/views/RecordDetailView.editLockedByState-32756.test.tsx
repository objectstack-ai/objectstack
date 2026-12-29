/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#32756 — the console record page does not offer an Edit whose
 * form would open with nothing to edit.
 *
 * The card's object: every field of an expense claim carries
 * `readonlyWhen: "record.status == 'pending' || record.status == 'approved'"`.
 * On an approved claim the header's Edit was live and opened a form of
 * read-only values with an active Update. The page now judges the edit form's
 * fields with the form's own evaluator (`editFormLockedByState`) and, when the
 * record's state locks all of them, draws Edit disabled with the reason
 * beside it, as the approval lock does.
 *
 * Radix caution (carried from `RecordDetailView.userActionPredicates`): every
 * assertion about the Edit CTA runs before any overflow menu opens.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  // The wire is the global `fetch` this file stubs; the authenticated fetch hands its requests to it.
  createAuthenticatedFetch: () => (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

vi.mock('./ActionConfirmDialog', () => ({ ActionConfirmDialog: () => null }));
vi.mock('./ActionParamDialog', () => ({ ActionParamDialog: () => null }));
vi.mock('./ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

import { MetadataCtx } from '@object-ui/react';
import { RecordDetailView } from './RecordDetailView';

const OBJECT_NAME = 'ebqu_claim';
const RECORD_ID = 'CLM-1';

/** The card's predicate, verbatim. */
const LOCKED_WHEN = "record.status == 'pending' || record.status == 'approved'";

/**
 * Every business field carries the card's `readonlyWhen`. `id` and `owner`
 * are platform-managed columns the form never draws, so neither may keep Edit
 * live.
 */
const LOCKED_FIELDS = {
  id: { type: 'text', label: 'Id' },
  owner: { type: 'lookup', label: 'Owner', reference: 'sys_user' },
  name: { type: 'text', label: 'Title', readonlyWhen: LOCKED_WHEN },
  amount: { type: 'currency', label: 'Amount', readonlyWhen: LOCKED_WHEN },
  status: { type: 'text', label: 'Status', readonlyWhen: LOCKED_WHEN },
};

const APPROVED = { id: RECORD_ID, name: 'Taxi to client', amount: 42, status: 'approved', owner: 'u1' };
const DRAFT = { ...APPROVED, status: 'draft' };

function objectDef(fields: Record<string, unknown>) {
  return { name: OBJECT_NAME, label: 'Expense claim', managedBy: 'platform', fields };
}

function makeDataSource(record: Record<string, unknown>) {
  return {
    find: vi.fn(async () => ({ data: [] })),
    findOne: vi.fn(async () => record),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as any;
}

function makeMetadata(objects: any[]) {
  return {
    objects,
    pages: [],
    loading: false,
    error: null,
    refresh: async () => {},
    invalidate: () => {},
    ensureType: async () => [],
    getItem: async () => null,
    getItemsByType: () => [],
  } as any;
}

function headerToolbar(): HTMLElement | null {
  return document.querySelector('[role="toolbar"]');
}

function headerEditButton(): HTMLButtonElement | null {
  const bar = headerToolbar();
  if (!bar) return null;
  return (
    (Array.from(bar.querySelectorAll('button')).find(
      (b) => (b.textContent ?? '').trim().toLowerCase() === 'edit',
    ) as HTMLButtonElement | undefined) ?? null
  );
}

function stateLockBadge(): HTMLElement | null {
  return document.querySelector('[data-testid="record-state-lock"]');
}

/** Mount the console record page and wait for the record read and the header. */
async function mountRecordPage(record: Record<string, unknown>, fields: Record<string, unknown>, served?: any[]) {
  const objects = served ?? [objectDef(fields)];
  const dataSource = makeDataSource(record);
  render(
    <MemoryRouter initialEntries={[`/apps/fin/${OBJECT_NAME}/${RECORD_ID}`]}>
      <MetadataCtx.Provider value={makeMetadata(objects)}>
        <RecordDetailView
          dataSource={dataSource}
          objects={objects}
          onEdit={() => {}}
          objectNameOverride={OBJECT_NAME}
          recordIdOverride={RECORD_ID}
        />
      </MetadataCtx.Provider>
    </MemoryRouter>,
  );
  await waitFor(() => expect(dataSource.findOne).toHaveBeenCalled());
  // The header's group, not its Edit: an approval lock draws no Edit
  // (objectstack#35593).
  await waitFor(() => expect(headerToolbar()).toBeTruthy());
}

beforeEach(() => {
  cleanup();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('console record header — a record whose state locks every edit-form field (objectstack#32756)', () => {
  it('draws Edit disabled, with the reason beside it, when readonlyWhen locks every field', async () => {
    await mountRecordPage(APPROVED, LOCKED_FIELDS);

    await waitFor(() => expect(headerEditButton()).toBeDisabled());
    const badge = stateLockBadge();
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveAttribute('role', 'status');
    expect(badge).toHaveTextContent('Not editable in its current state');
  });

  it('CONTROL: one writable field keeps Edit enabled as today, and draws no reason', async () => {
    await mountRecordPage(APPROVED, {
      ...LOCKED_FIELDS,
      note: { type: 'textarea', label: 'Note' },
    });

    expect(headerEditButton()).not.toBeDisabled();
    expect(stateLockBadge()).toBeNull();
  });

  it('CONTROL: a state the predicate does not lock keeps Edit enabled', async () => {
    await mountRecordPage(DRAFT, LOCKED_FIELDS);

    expect(headerEditButton()).not.toBeDisabled();
    expect(stateLockBadge()).toBeNull();
  });

  // objectstack#35593 — under an approval lock the header draws no Edit at all
  // (it was drawn disabled): the approval tag in the header and the lock band
  // say why, and the state's lock badge still stays out of it.
  it('the approval lock speaks alone: no Edit, no state badge, no lock badge, the approval tag', async () => {
    // A locking approval request on the record, answered by the approvals list.
    const request = {
      id: 'req_1',
      object_name: OBJECT_NAME,
      record_id: RECORD_ID,
      status: 'pending',
      submitter_id: 'u1',
      pending_approvers: ['u_manager'],
      lock_record: true,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const u = String(url);
        const body = u.includes('/approvals/requests?object=')
          ? { data: [request] }
          : u.endsWith('/approvals/requests/req_1')
            ? request
            : { data: [] };
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );

    // Writable record under the lock: no Edit once the approvals read lands.
    // objectstack#35593: the header's approval tag names the lock (its title
    // says why), so the band draws no 「Locked for approval」 badge of its own.
    await mountRecordPage(DRAFT, LOCKED_FIELDS);
    await waitFor(() => expect(screen.getByTestId('record-approval-tag')).toHaveAttribute('data-record-approval-locked'));
    await waitFor(() => expect(headerEditButton()).toBeNull());
    expect(screen.queryByText('Locked for approval')).toBeNull();
    expect(stateLockBadge()).toBeNull();

    // Every field also state-locked: still the approval lock alone that speaks.
    cleanup();
    await mountRecordPage(APPROVED, LOCKED_FIELDS);
    await waitFor(() => expect(screen.getByTestId('record-approval-tag')).toHaveAttribute('data-record-approval-locked'));
    await waitFor(() => expect(headerEditButton()).toBeNull());
    expect(stateLockBadge()).toBeNull();
  });
});

/**
 * objectstack#38249 — an object whose whole-record hand lock (`uiReadonlyWhen`)
 * holds locks its inline lines in the edit form too, so the record page greys
 * Edit even though its field groups place a child collection — unless a child
 * field owns a hand lock that could open a line cell.
 */
describe('console record header — a hand-locked document with inline lines (objectstack#38249)', () => {
  const LINE_OBJECT = 'ebqu_claim_line';
  const parent = {
    ...objectDef({
      id: { type: 'text', label: 'Id' },
      name: { type: 'text', label: 'Title' },
      status: { type: 'text', label: 'Status' },
    }),
    uiReadonlyWhen: "record.status == 'approved'",
    groupSubforms: [{ childObject: LINE_OBJECT, relationshipField: 'claim' }],
  };
  const line = (amount: Record<string, unknown> = {}) => ({
    name: LINE_OBJECT,
    label: 'Claim line',
    fields: {
      claim: { type: 'master_detail', label: 'Claim', reference: OBJECT_NAME },
      amount: { type: 'currency', label: 'Amount', ...amount },
    },
  });

  it('draws Edit disabled when the object lock holds and no line cell can open', async () => {
    await mountRecordPage(APPROVED, {}, [parent, line()]);
    await waitFor(() => expect(headerEditButton()).toBeDisabled());
    expect(stateLockBadge()).toBeInTheDocument();
  });

  it("CONTROL: a child field whose own uiReadonlyWhen is 'false' keeps Edit enabled", async () => {
    await mountRecordPage(APPROVED, {}, [parent, line({ uiReadonlyWhen: 'false' })]);
    expect(headerEditButton()).not.toBeDisabled();
    expect(stateLockBadge()).toBeNull();
  });

  it('CONTROL: a state the object lock does not hold keeps Edit enabled', async () => {
    await mountRecordPage(DRAFT, {}, [parent, line()]);
    expect(headerEditButton()).not.toBeDisabled();
    expect(stateLockBadge()).toBeNull();
  });
});
