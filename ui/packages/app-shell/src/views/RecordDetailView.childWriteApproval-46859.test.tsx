/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46859 — a write to a LINE that starts an approval on the record
 * locks the open record page, with no reload.
 *
 * An amount rolled up from the lines can start an approval on their parent. The
 * record itself is read again after a line write (objectui#12244), but the
 * approval state was read again only for a write to the record itself, so the
 * new amount stood beside an Edit, a New and row menus the server refuses.
 *
 * What this file pins, through the real page and the real MutationEvent bridge,
 * over a backend that rolls the amount up and opens the request before the line
 * write answers, as the server does:
 *
 *   1. A line insert, edit or delete that starts a locking approval draws the
 *      pending tag and withdraws the header's Edit, the list's New and the row
 *      menus.
 *   2. A line write that starts none leaves them, and costs exactly one
 *      approvals read.
 *   3. A change that names the record and its lines at once (`'*'`) costs one
 *      approvals read too, and the page's own record being deleted costs none,
 *      also where the object is a child of itself.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MetadataCtx, notifyDataChanged, useMutationInvalidationBridge } from '@object-ui/react';
import { RelatedCountStore } from '@object-ui/components';
import type { DataSourceMutationEvent } from '@object-ui/types';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u_rep', name: 'Ada', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));

// Orthogonal chrome — same posture as RecordDetailView.childWriteRefreshesParent-12244.
vi.mock('./ActionConfirmDialog', () => ({ ActionConfirmDialog: () => null }));
vi.mock('./ActionParamDialog', () => ({ ActionParamDialog: () => null }));
vi.mock('./ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

// The line list draws its rows through the registered `object-grid`.
import '@object-ui/plugin-grid';
import { RecordDetailView } from './RecordDetailView';
import { __resetRecordApprovalsStore } from '../hooks/useRecordApprovals';
// Paid at collection, not inside a clocked case: the page reaches this module lazily
// (check:test-source-alias, the source reach).
import '@objectstack/formula/eval-permissions';

/** Desktop, pinned: a phone draws the lines as cards with no row menu. */
beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});

const PARENT = 'os_46859_deal';
const LINE = 'os_46859_deal_line';
const RECORD_ID = 'd-1';
const REQUEST_ID = 'req-1';

const OBJECTS = [
  {
    name: PARENT,
    label: 'Deal',
    fields: {
      id: { type: 'text', label: 'Id' },
      name: { type: 'text', label: 'Name' },
      amount: { type: 'number', label: 'Amount' },
      // Makes a change to a deal a change to a CHILD of a deal too.
      parent_deal: { type: 'lookup', reference: PARENT, label: 'Parent Deal' },
    },
    highlightFields: ['amount'],
    relatedLists: [{ list: LINE, columns: ['name', 'amount'] }, '*'],
  },
  {
    name: LINE,
    label: 'Deal Line',
    fields: {
      id: { type: 'text', label: 'Id' },
      name: { type: 'text', label: 'Name' },
      amount: { type: 'number', label: 'Amount' },
      deal: { type: 'master_detail', reference: PARENT, label: 'Deal' },
    },
  },
];

/**
 * A server that rolls the deal's amount up from its lines and, when the new
 * amount satisfies `needsApproval`, opens a locking approval request on the
 * deal, all before the line write answers.
 */
function makeBackend(needsApproval: (amount: number) => boolean) {
  const lines = [
    { id: 'l-1', name: 'Seat licence', amount: 40000, deal: RECORD_ID },
    { id: 'l-2', name: 'Onboarding', amount: 30000, deal: RECORD_ID },
  ];
  const amount = () => lines.reduce((sum, line) => sum + line.amount, 0);
  let request: Record<string, unknown> | null = null;
  const listeners = new Set<(e: DataSourceMutationEvent) => void>();
  const wrote = (event: DataSourceMutationEvent) => {
    if (event.resource === LINE && !request && needsApproval(amount())) {
      request = {
        id: REQUEST_ID,
        process_name: 'flow:large_deal',
        object_name: PARENT,
        record_id: RECORD_ID,
        status: 'pending',
        submitter_id: 'u_rep',
        pending_approvers: ['u_manager'],
        lock_record: true,
      };
    }
    for (const listener of Array.from(listeners)) listener(event);
  };
  const ds = {
    find: vi.fn(async (objectName: string) =>
      objectName === LINE
        ? { data: lines.map((line) => ({ ...line })), total: lines.length }
        : { data: [], total: 0 }),
    findOne: vi.fn(async (objectName: string, id: string) =>
      objectName === PARENT && id === RECORD_ID ? { id, name: 'Northwind renewal', amount: amount() } : null),
    create: vi.fn(async (objectName: string, row: { id: string; name: string; amount: number }) => {
      lines.push({ ...row, deal: RECORD_ID });
      wrote({ type: 'create', resource: objectName, id: row.id });
      return row;
    }),
    update: vi.fn(async (objectName: string, id: string, patch: { amount: number }) => {
      Object.assign(lines.find((line) => line.id === id)!, patch);
      wrote({ type: 'update', resource: objectName, id });
      return { id, ...patch };
    }),
    delete: vi.fn(async (objectName: string, id: string) => {
      if (objectName === LINE) lines.splice(lines.findIndex((line) => line.id === id), 1);
      wrote({ type: 'delete', resource: objectName, id });
      return true;
    }),
    onMutation: (cb: (e: DataSourceMutationEvent) => void) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
  const approvalsReads: string[] = [];
  const answer = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/approvals/requests?object=')) {
      approvalsReads.push(url);
      return answer({ data: request ? [request] : [] });
    }
    if (url.endsWith(`/approvals/requests/${REQUEST_ID}`)) return answer(request);
    return answer({ data: [] });
  }));
  return { ds, approvalsReads };
}

type FakeDataSource = ReturnType<typeof makeBackend>['ds'];

/** The console mounts the MutationEvent bridge once, in `AppContent`. */
function ConsoleHost({ dataSource, children }: { dataSource: unknown; children: React.ReactNode }) {
  useMutationInvalidationBridge(dataSource);
  return <>{children}</>;
}

const METADATA = {
  objects: OBJECTS,
  pages: [],
  loading: false,
  error: null,
  refresh: async () => {},
  invalidate: () => {},
  ensureType: async () => [],
  getItem: async () => null,
  getItemsByType: () => [],
} as unknown as React.ContextType<typeof MetadataCtx>;

const parentReads = (ds: FakeDataSource) => ds.findOne.mock.calls.filter(([name]) => name === PARENT).length;

const approvalTag = () => screen.queryByTestId('record-approval-tag');
/** Every door to a write the page draws: the header's Edit, the list's New, the row menus. */
const writeDoors = () => ({
  edit: screen.queryAllByRole('button', { name: /^Edit$/ }).length > 0,
  create: screen.queryAllByRole('button', { name: /^New/ }).length > 0,
  rows: screen.queryAllByTestId('row-action-trigger').length > 0,
});
const OPEN = { edit: true, create: true, rows: true };
const WITHDRAWN = { edit: false, create: false, rows: false };

/** The deal's page on its line list, opened with no approval running. */
async function openDeal(needsApproval: (amount: number) => boolean) {
  const backend = makeBackend(needsApproval);
  render(
    <MemoryRouter initialEntries={[`/apps/crm/${PARENT}/record/${RECORD_ID}?related=${LINE}.deal`]}>
      <MetadataCtx.Provider value={METADATA}>
        <ConsoleHost dataSource={backend.ds}>
          <Routes>
            <Route
              path="/apps/:appName/:objectName/record/:recordId"
              element={<RecordDetailView dataSource={backend.ds} objects={OBJECTS} onEdit={() => {}} />}
            />
          </Routes>
        </ConsoleHost>
      </MetadataCtx.Provider>
    </MemoryRouter>,
  );
  await screen.findByText('Seat licence');
  await waitFor(() => expect(writeDoors()).toEqual(OPEN));
  expect(approvalTag()).toBeNull();
  expect(backend.approvalsReads).toHaveLength(1);
  expect(parentReads(backend.ds)).toBe(1);
  return backend;
}

beforeEach(() => {
  __resetRecordApprovalsStore();
  RelatedCountStore._reset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const LINE_WRITES: Array<[string, (amount: number) => boolean, (ds: FakeDataSource) => Promise<unknown>]> = [
  ['insert', (amount) => amount > 100000, (ds) => ds.create(LINE, { id: 'l-3', name: 'Support plan', amount: 50000 })],
  ['edit', (amount) => amount > 100000, (ds) => ds.update(LINE, 'l-2', { amount: 90000 })],
  ['delete', (amount) => amount < 50000, (ds) => ds.delete(LINE, 'l-2')],
];

describe('RecordDetailView — a line write that starts an approval on the record (objectstack#46859)', () => {
  it.each(LINE_WRITES)('a line %s that starts one locks the open page', async (_what, needsApproval, write) => {
    const { ds, approvalsReads } = await openDeal(needsApproval);

    await act(async () => { await write(ds); });

    await waitFor(() => expect(approvalTag()).toHaveAttribute('data-record-approval-locked'));
    await waitFor(() => expect(writeDoors()).toEqual(WITHDRAWN));
    expect(parentReads(ds)).toBe(2);
    expect(approvalsReads).toHaveLength(2);
  });

  it('a line insert, edit and delete that start none leave the page as it is, for one approvals read each', async () => {
    const { ds, approvalsReads } = await openDeal(() => false);

    let writes = 0;
    for (const [, , write] of LINE_WRITES) {
      await act(async () => { await write(ds); });
      writes += 1;
      await waitFor(() => expect(parentReads(ds)).toBe(1 + writes));
      await waitFor(() => expect(approvalsReads.length).toBeGreaterThanOrEqual(1 + writes));
      expect(approvalsReads).toHaveLength(1 + writes);
    }

    await waitFor(() => expect(writeDoors()).toEqual(OPEN));
    expect(approvalTag()).toBeNull();
  });

  it('a change that names the record and its lines at once is one approvals read', async () => {
    const { ds, approvalsReads } = await openDeal(() => false);

    await act(async () => { notifyDataChanged({ objectName: '*' }); });

    await waitFor(() => expect(parentReads(ds)).toBe(2));
    await waitFor(() => expect(approvalsReads.length).toBeGreaterThanOrEqual(2));
    expect(approvalsReads).toHaveLength(2);
  });

  it('the record deleted from its own page is not asked about, though its object is a child of itself', async () => {
    const { ds, approvalsReads } = await openDeal(() => false);

    await act(async () => { await ds.delete(PARENT, RECORD_ID); });

    await waitFor(() => expect(screen.queryByText('Seat licence')).toBeNull());
    expect(approvalsReads).toHaveLength(1);
  });
});
