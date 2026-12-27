// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46307 — an action pressed in Studio's page editor ran on the
 * sample record, which is a real one.
 *
 * The page editor, the blocks and the console action runtime above them are
 * real; the network, the toast and the metadata reads are doubles. Each block
 * is pressed three times over: on the Design canvas and in Preview, where
 * nothing may be sent, opened or left, and as the page itself draws it, where
 * the press must still do what it did.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const authFetchSpy = vi.fn();
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'User', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => authFetchSpy,
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), dismiss: vi.fn() }),
}));

import { toast } from 'sonner';
import { I18nProvider } from '@object-ui/i18n';
import {
  MetadataCtx,
  RecordContextProvider,
  SchemaRenderer,
  SchemaRendererProvider,
  type MetadataContextValue,
} from '@object-ui/react';
import '@object-ui/components';
import '@object-ui/fields';
import '@object-ui/plugin-detail';
import '@object-ui/plugin-form';
import '../../../console/blocks/productBlocks';
import '../../record-approval-decision-renderer';
import '../../approval-decision/ApprovalDecisionPanel';
import '../../record-approvals-renderer';
import { ConsoleActionRuntimeProvider } from '../../../hooks/useConsoleActionRuntime';
import { PagePreview } from './PagePreview';
// The source loads these lazily; pay that load at collection, not inside a
// case's clocked window.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

const SENTENCE = 'Actions run only on the real page, not in this preview.';

const at = (action: Record<string, unknown>) => ({ locations: ['record_page'], ...action });
const VENDOR = {
  name: 'vendor',
  label: 'Vendor',
  fields: { name: { type: 'text', label: 'Name' } },
  actions: [
    at({ name: 'do_api', label: 'Do api', type: 'api', target: '/api/v1/send-statement' }),
    at({ name: 'do_flow', label: 'Do flow', type: 'flow', target: 'send_statement' }),
    at({ name: 'do_script', label: 'Do script', type: 'script', target: 'send_statement' }),
    at({ name: 'do_url', label: 'Do url', type: 'url', target: '/elsewhere' }),
    at({ name: 'do_modal', label: 'Do modal', type: 'modal', target: 'vendor' }),
  ],
};
const RECEIPT = {
  name: 'receipt',
  label: 'Receipt',
  fields: { vendor: { type: 'lookup', label: 'Vendor', reference: 'vendor' } },
};
const REQUEST_OBJECT = {
  name: 'sys_approval_request',
  label: 'Approval request',
  fields: { status: { type: 'text', label: 'Status' } },
  actions: [
    { name: 'approval_approve', label: 'Approve it', type: 'api', target: '/api/v1/approvals/approve', locations: ['record_section'] },
  ],
};
const OBJECTS: Record<string, any> = { vendor: VENDOR, receipt: RECEIPT, sys_approval_request: REQUEST_OBJECT };
const SAMPLES: Record<string, any> = {
  vendor: { id: 'v1', name: 'Harbor Paper' },
  sys_approval_request: {
    id: 'q1', status: 'pending', object_name: 'vendor', record_id: 'v1',
    viewer: { can_act: true, is_submitter: false, can_override: false },
  },
};

/** The sample vendor's own pending request, sent in by the person looking. */
const PENDING_REQUEST = {
  id: 'q2', status: 'pending', object_name: 'vendor', record_id: 'v1', submitter_id: 'u1',
  pending_approvers: ['u2'], pending_approver_names: { u2: 'Ada' },
  viewer: { can_act: false, is_submitter: true },
};

const page = (components: unknown[], object: string) => ({
  name: 'a_page', label: 'A page', type: 'record', object, kind: 'full', regions: [{ name: 'main', components }],
});

const metadata = {
  apps: [], objects: Object.values(OBJECTS), dashboards: [], reports: [], pages: [], loading: false, error: null,
  refresh: async () => {}, invalidate: () => {}, ensureType: async () => [], getItemsByType: () => [],
  getItem: async (_type: string, name: string) => OBJECTS[name] ?? null,
} as unknown as MetadataContextValue;

const dataSource = {
  find: vi.fn(async () => ({ data: [], total: 0 })),
  findOne: vi.fn(async () => null),
  getObjectSchema: vi.fn(async (name: string) => OBJECTS[name] ?? { name, fields: {} }),
  create: vi.fn(async () => ({ id: 'new' })),
  update: vi.fn(async () => ({})),
  delete: vi.fn(async () => ({})),
};

let fetched: string[];
beforeEach(() => {
  fetched = [];
  const answer = async (input: unknown, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    fetched.push(`${(init?.method ?? 'GET').toUpperCase()} ${url}`);
    const object = url.match(/^\/api\/v1\/(?:meta\/object|data)\/([a-z_]+)/)?.[1] ?? '';
    const body = url.startsWith('/api/v1/meta/object/') ? { item: OBJECTS[object] }
      : url.startsWith('/api/v1/data/') ? { records: [SAMPLES[object]] }
        : url.includes('/approvals/requests?') ? { data: [PENDING_REQUEST] }
          : { success: true, data: {} };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  vi.stubGlobal('fetch', vi.fn(answer));
  authFetchSpy.mockImplementation(answer);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function Address() {
  return <output data-testid="address">{useLocation().pathname}</output>;
}

type Face = 'design' | 'preview' | 'page';

function renderOn(face: Face, components: unknown[], object = 'vendor') {
  const draft = page(components, object);
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter>
        <MetadataCtx.Provider value={metadata}>
          <SchemaRendererProvider dataSource={dataSource as never}>
            <ConsoleActionRuntimeProvider dataSource={dataSource} objects={Object.values(OBJECTS)}>
              {face === 'page' ? (
                <RecordContextProvider objectName={object} recordId={SAMPLES[object].id} data={SAMPLES[object]} objectSchema={OBJECTS[object]}>
                  {components.map((schema, i) => <SchemaRenderer key={i} schema={schema as never} />)}
                </RecordContextProvider>
              ) : (
                <PagePreview
                  type="page" name="a_page" draft={draft} editing={face === 'design'} selection={null}
                  onSelectionChange={() => {}} onPatch={vi.fn() as any} locale="en-US"
                />
              )}
            </ConsoleActionRuntimeProvider>
          </SchemaRendererProvider>
        </MetadataCtx.Provider>
        <Address />
      </MemoryRouter>
    </I18nProvider>,
  );
}

/** Everything a press may do: send, open a dialog, leave. */
const effects = () => [
  ...fetched.filter((call) => !call.startsWith('GET ')),
  ...screen.queryAllByRole('dialog', { hidden: true }).map(() => 'dialog'),
  ...(screen.getByTestId('address').textContent === '/' ? [] : ['left']),
];

const press = async (name: string) => {
  const button = await screen.findByRole('button', { name, hidden: true });
  await act(async () => { fireEvent.click(button); });
};
const pressRowAction = async () => {
  const trigger = await screen.findByTestId('row-table-actions-trigger-0');
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Enter' });
  const entry = await screen.findByRole('menuitem', { name: 'Do row', hidden: true });
  await act(async () => { fireEvent.click(entry); });
};

const pressCreateNew = async () => {
  const trigger = await screen.findByTestId('lookup-trigger-vendor');
  await act(async () => { fireEvent.click(trigger); });
  await press('Create new');
};

const quick = (name: string) => ({ type: 'record:quick_actions', properties: { actionNames: [name] } });
const api = { type: 'api', target: '/api/v1/send-statement' };
const CASES: Array<[string, unknown, () => Promise<void>, string?]> = [
  ['quick action, api', quick('do_api'), () => press('Do api')],
  ['quick action, flow', quick('do_flow'), () => press('Do flow')],
  ['quick action, script', quick('do_script'), () => press('Do script')],
  ['quick action, url', quick('do_url'), () => press('Do url')],
  ['quick action, modal', quick('do_modal'), () => press('Do modal')],
  ['page header action', { type: 'page:header', properties: { title: 'Vendor', actions: ['do_api'] } }, () => press('Do api')],
  [
    'alert call to action',
    { type: 'record:alert', properties: { title: 'Look', action: { actionName: 'do_api' } } },
    () => press('Do api'),
  ],
  ['action button', { type: 'action:button', properties: { label: 'Do it', actionType: 'api', target: '/api/v1/send-statement' } }, () => press('Do it')],
  ['element button', { type: 'element:button', properties: { label: 'Do it', action: api } }, () => press('Do it')],
  [
    'row table action',
    {
      type: 'row-table',
      properties: {
        rows: [{ id: 'r1', name: 'Row one' }],
        columns: [{ path: 'name', label: 'Name' }],
        rowActions: [{ name: 'do_row', label: 'Do row', ...api }],
      },
    },
    pressRowAction,
  ],
  [
    'lookup field, Create new',
    { type: 'object-form', properties: { objectName: 'receipt', mode: 'create', fields: ['vendor'] } },
    pressCreateNew,
  ],
  // Sends without the action runner.
  ['approvals block, Send reminder', { type: 'record:approvals' }, () => press('Send reminder')],
  // The bar in it mounts an action runtime of its own.
  ['approval decision', { type: 'record:approval_decision' }, () => press('Approve it'), 'sys_approval_request'],
];

describe.each(CASES)('%s', (_block, schema, pressIt, object) => {
  it.each(['design', 'preview'] as const)('runs nothing on the %s face, and says so', async (face) => {
    renderOn(face, [schema], object);
    // The sample record has arrived: the blocks are drawn again around it.
    await screen.findByText('Preview record');
    await pressIt();
    await waitFor(() => expect(said()).toEqual([SENTENCE]));
    expect(effects()).toEqual([]);
  });

  it('runs on the page itself', async () => {
    renderOn('page', [schema], object);
    await pressIt();
    await waitFor(() => expect(effects()).not.toEqual([]));
    expect(said()).not.toContain(SENTENCE);
  });
});

/** Every toast raised, whichever way. */
const said = () => [toast, toast.info, toast.error, toast.success, toast.warning]
  .flatMap((raise) => vi.mocked(raise as any).mock.calls.map(([message]: any[]) => message));
