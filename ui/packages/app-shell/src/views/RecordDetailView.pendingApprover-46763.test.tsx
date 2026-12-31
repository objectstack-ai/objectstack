// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46763 — the record page of a reader only a pending approval step
 * lets in: it draws the record, one line that says why, and the decision, and
 * none of the controls the server would refuse. The page goes by the server's
 * word alone (`readBasis`): a step that waits on somebody with a right of their
 * own hides nothing, and without an answer the page is as it was.
 *
 * The record page and its blocks are real; the data source is a double.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/lint';

vi.mock('@object-ui/auth', async (importOriginal) => {
  const auth = { user: { id: 'u1', name: 'Ada' }, activeOrganization: null };
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useAuth: () => auth,
    createAuthenticatedFetch: () => (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
  };
});
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));

import { I18nProvider } from '@object-ui/i18n';
import { AdapterCtx, MetadataCtx, SchemaRendererProvider } from '@object-ui/react';
import '@object-ui/components';
import '@object-ui/plugin-grid';
import '@object-ui/plugin-detail';
import './record-attachments-renderer';
import { FavoritesProvider } from '../context/FavoritesProvider';
import { __resetRecordApprovalsStore } from '../hooks/useRecordApprovals';
import { __clearRecordEditableCache } from '../../../plugin-detail/src/useRecordEditable';
import { RecordDetailView } from './RecordDetailView';
import { RecordDuplicateContext } from './recordDuplicateHost';

const WAIT = { timeout: 8000 };
const EXPENSE = {
  name: 'pa_expense', label: 'Expense', nameField: 'name', enable: { feeds: true, files: true },
  fields: { name: { type: 'text', label: 'Name' }, city: { type: 'text', label: 'City' } },
  actions: [
    { name: 'pay_out', label: 'Pay out', type: 'api', target: '/api/v1/pay', locations: ['record_page'] },
    { name: 'policy', label: 'Policy', type: 'url', target: '/policy', locations: ['record_page'] },
  ],
};
const LINE = {
  name: 'pa_line', label: 'Line', nameField: 'name', sharingModel: 'controlled_by_parent',
  fields: { name: { type: 'text', label: 'Name' }, expense: { type: 'master_detail', label: 'Expense', reference: 'pa_expense', required: true } },
};
const TASK = {
  name: 'pa_task', label: 'Task', nameField: 'name',
  fields: { name: { type: 'text', label: 'Name' }, expense: { type: 'lookup', label: 'Expense', reference: 'pa_expense' } },
};
const REQUESTS = {
  name: 'sys_approval_request', label: 'Approval Request', fields: { id: { type: 'text' }, status: { type: 'text' } },
  actions: ['approve', 'reject'].map((verb) => ({
    name: `approval_${verb}`, label: verb === 'approve' ? 'Approve' : 'Reject', variant: verb === 'approve' ? 'primary' : 'danger', type: 'api', method: 'POST',
    target: `/api/v1/approvals/requests/{id}/${verb}`, visible: 'record.viewer.can_act', locations: ['record_section'],
  })),
};
const OBJECTS = [EXPENSE, LINE, TASK];
const PENDING = {
  id: 'req_1', process_name: 'flow:sign', process_label: 'Sign-off', object_name: 'pa_expense', record_id: 'E-1', status: 'pending', lock_record: false,
  submitter_id: 'u2', submitter_name: 'Grace', submitted_at: '2026-12-02T07:00:00Z', pending_approvers: ['u1'],
  pending_approver_names: { u1: 'Ada' }, viewer: { can_act: true, is_submitter: false },
};

/** What the page payload says of the reader; `undefined` leaves the part out, as an older server does. */
let readBasis: unknown;
let adapter: Record<string, any>;
/** The server's answer to "may this reader edit the record?" (objectstack#47355). */
let mayEdit = true;
const onEdit = vi.fn();

const answer = (body: any) => ({
  object: 'pa_expense', id: 'E-1',
  record: { id: 'E-1', name: 'Trip to Oslo', city: 'Oslo' },
  related: (body.related ?? []).map((list: any) => ({ object: list.object, field: list.field, total: 1, records: [{ id: `${list.object}-1`, name: `${list.object} one` }] })),
  ...(body.dataLock ? { dataLock: { locked: false } } : {}),
  ...(body.readBasis && readBasis !== undefined ? { readBasis } : {}),
  ...(body.approvals ? { approvals: { requests: [PENDING], lock: { locked: false } } } : {}),
  ...(body.explain ? { explain: Object.fromEntries(body.explain.map((op: string) => [op, { allowed: op === 'update' ? mayEdit : true, object: 'pa_expense', operation: op, record: { recordId: 'E-1', visible: true } }])) } : {}),
  ...(body.discussion ? { discussion: { comments: [], reactions: { records: [] } } } : {}),
  ...(body.activity ? { activity: { total: 0, records: [] } } : {}),
  ...(body.attachments ? { attachments: { total: 1, records: [{ id: 'f1', parent_object: 'pa_expense', parent_id: 'E-1', file_id: 'file-1', file_name: 'ticket.pdf', uploaded_by: 'u1', created_at: '2026-12-02T10:00:00.000Z' }] } } : {}),
});

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  __resetRecordApprovalsStore();
  __clearRecordEditableCache();
  onEdit.mockClear();
  mayEdit = true;
  adapter = {
    find: vi.fn(async (object: string) => (object === 'pa_line' || object === 'pa_task' ? { data: [{ id: `${object}-1`, name: `${object} one` }], total: 1 } : { data: [], total: 0 })),
    findOne: vi.fn(async (_object: string, id: string) => ({ id, name: 'Trip to Oslo', city: 'Oslo' })),
    getRecordPage: vi.fn(async (_object: string, _id: string, body: unknown) => answer(body)),
    getObjectSchema: vi.fn(async (name: string) => [...OBJECTS, REQUESTS].find((o) => o.name === name) ?? null),
    onMutation: vi.fn(() => () => {}),
    getClient: () => ({}),
    create: vi.fn(), update: vi.fn(), delete: vi.fn(),
  };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const data = /\/approvals\/requests\/req_1$/.test(url) ? PENDING : /\/approvals\/requests\?/.test(url) ? [PENDING] : [];
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function open(basis: unknown) {
  readBasis = basis;
  const metadata = {
    objects: [...OBJECTS, REQUESTS], pages: [], apps: [], loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
    getItem: async (_type: string, name: string) => [...OBJECTS, REQUESTS].find((o) => o.name === name) ?? null, getItemsByType: () => [], getTypeStatus: () => 'ready',
  };
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MetadataCtx.Provider value={metadata as never}>
        <FavoritesProvider>
          <RecordDuplicateContext.Provider value={() => {}}>
          <AdapterCtx.Provider value={adapter as never}>
            <SchemaRendererProvider dataSource={adapter as never}>
              <MemoryRouter initialEntries={['/apps/pa/pa_expense/record/E-1?comments=1']}>
                <Link to="/apps/pa/pa_expense/record/E-2">Next record</Link>
                <Routes>
                  <Route path="/apps/:appName/:objectName/record/:recordId" element={<RecordDetailView dataSource={adapter as never} objects={OBJECTS} onEdit={onEdit} />} />
                </Routes>
              </MemoryRouter>
            </SchemaRendererProvider>
          </AdapterCtx.Provider>
          </RecordDuplicateContext.Provider>
        </FavoritesProvider>
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
  await screen.findAllByText('Oslo', undefined, WAIT);
  await screen.findByRole('button', { name: 'Approve' }, WAIT);
}

const note = () => screen.queryByTestId('record-read-basis-note');
/** The entries of the menu `trigger` opens. */
async function menuOf(trigger: HTMLElement): Promise<string[]> {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  const menu = await screen.findByRole('menu', undefined, WAIT);
  const names = within(menu).getAllByRole('menuitem').map((item) => item.textContent ?? '');
  fireEvent.keyDown(menu, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull(), WAIT);
  return names;
}
/** Every control of the record the page offers now, by the name a person reads. */
async function offered(): Promise<string[]> {
  const names: string[] = [];
  const buttons = (name: string | RegExp) => screen.queryAllByRole('button', { name });
  for (const name of ['Approve', 'Reject', 'Edit', 'Pay out', 'Policy']) if (buttons(name).length > 0) names.push(name);
  const more = buttons('More actions')[0];
  if (more) {
    names.push(...await menuOf(more));
  }
  if (document.querySelector('textarea, [contenteditable="true"]')) names.push('Comment');
  await act(async () => { fireEvent.click(screen.getAllByText('Oslo')[0]); });
  if (Array.from(document.querySelectorAll('input')).some((input) => input.value === 'Oslo')) names.push('Edit in place');
  for (const [tab, drawn] of [[/^Line/, () => screen.getByText('pa_line one')], [/^Task/, () => screen.getByText('pa_task one')], [/^Attachments/, () => screen.getByText('ticket.pdf')]] as const) {
    const at = screen.getAllByRole('tab', { name: tab })[0];
    fireEvent.mouseDown(at, { button: 0 });
    fireEvent.click(at);
    await waitFor(() => expect(drawn()).toBeInTheDocument(), WAIT);
    const panel = screen.getAllByRole('tabpanel').at(-1)!;
    const file = within(panel).queryByRole('button', { name: 'More for ticket.pdf' });
    if (file) names.push(...(await menuOf(file)).map((name) => `ticket.pdf: ${name}`));
    names.push(...within(panel).queryAllByRole('button', { name: /^(New|Upload|Row actions|Edit|Delete)/ }).map((b) => `${at.textContent!.replace(/\d+$/, '')}: ${b.getAttribute('aria-label') ?? b.textContent}`));
  }
  return names;
}

describe('the record page of a pending approver (objectstack#46763)', () => {
  it('offers the decision and none of what the server refuses, and says why', async () => {
    await open('approval_step');
    await waitFor(() => expect(note()).toHaveTextContent('This record is open to you only while your approval is pending. You can read it and decide.'), WAIT);
    expect(await offered()).toEqual(['Approve', 'Reject', 'Refresh', 'Policy', 'Share', 'ticket.pdf: Download', 'ticket.pdf: Version history']);
  });

  it.each([
    ['has a right of their own', 'own'],
    ['is refused the answer', { error: { code: 'NOT_IMPLEMENTED', status: 501 } }],
    ['gets no answer', undefined],
  ])('hides nothing where the reader %s', async (_who, basis) => {
    await open(basis);
    const all = await offered();
    expect(all).toEqual(expect.arrayContaining(['Approve', 'Reject', 'Share']));
    expect(note()).toBeNull();
    for (const name of ['Edit', 'Pay out', 'Change Owner', 'Duplicate', 'Delete', 'Line: New', 'Task: New', 'Attachments: Upload', 'ticket.pdf: Rename', 'ticket.pdf: Upload new version', 'ticket.pdf: Delete attachment', 'Comment', 'Edit in place']) expect(all, JSON.stringify(all) + name).toContain(name);
  });

  it('offers a reader who may not edit the record no New on the lines written by the right to it (objectstack#47355)', async () => {
    mayEdit = false;
    await open('own');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull(), WAIT);
    const all = await offered();
    expect(all.filter((name) => name.startsWith('Line: '))).toEqual([]);
    // A task is written by rights of its own.
    expect(all).toContain('Task: New');
  });

  it('asks again with a later read, and offers everything once the record is shared with them', async () => {
    await open('approval_step');
    await screen.findByTestId('record-read-basis-note', undefined, WAIT);
    readBasis = 'own';
    await act(async () => { window.dispatchEvent(new CustomEvent('objectui:record-changed', { detail: { objectName: 'pa_expense', recordId: 'E-1' } })); });
    await waitFor(() => expect(note()).toBeNull(), WAIT);
    expect(await offered()).toContain('Edit');
    // A right of their own is not asked about again: the next read is the plain one.
    const asked = adapter.getRecordPage.mock.calls.length;
    await act(async () => { window.dispatchEvent(new CustomEvent('objectui:record-changed', { detail: { objectName: 'pa_expense', recordId: 'E-1' } })); });
    await waitFor(() => expect(adapter.findOne).toHaveBeenCalled(), WAIT);
    expect(adapter.getRecordPage).toHaveBeenCalledTimes(asked);
  });

  it('on the way to the next record stays as it is, and carries nothing to that record', async () => {
    await open('approval_step');
    await screen.findByTestId('record-read-basis-note', undefined, WAIT);
    let arrive!: () => void;
    adapter.getRecordPage.mockImplementation((_object: string, id: string, body: any) => new Promise((resolve) => {
      arrive = () => resolve({ ...answer(body), id, record: { id, name: 'Trip to Bergen', city: 'Bergen' }, readBasis: 'own', approvals: { requests: [], lock: { locked: false } } });
    }));
    fireEvent.click(screen.getByRole('link', { name: 'Next record' }));
    await waitFor(() => expect(adapter.getRecordPage).toHaveBeenCalledWith('pa_expense', 'E-2', expect.anything()), WAIT);
    // The page still draws the record it was said of.
    expect(screen.getAllByText('Oslo').length).toBeGreaterThan(0);
    expect(note()).toBeInTheDocument();
    for (const name of ['Edit', 'Pay out']) expect(screen.queryByRole('button', { name })).toBeNull();
    await act(async () => { arrive(); });
    await screen.findAllByText('Bergen', undefined, WAIT);
    expect(note()).toBeNull();
    expect(await screen.findByRole('button', { name: 'Edit' }, WAIT)).toBeInTheDocument();
  });
});
