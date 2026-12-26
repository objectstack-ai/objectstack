/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `row-table`'s `object_action` row actions (objectstack#41401) through the
 * console's real action runtime, wired as `PageView` wires it. The network
 * (`authFetch` for the action, `apiFetch` for the table's binding, the data
 * source's `find` for the record), the metadata read and the toast library are
 * stubbed; the runner, its handlers and its dialogs are the real ones.
 *
 * The declared action is `sys_invitation.copy_invitation_link`'s shape: a
 * `script` action with a `resultDialog` and a `visible` over fields the rows
 * of the table do not carry.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useNavigate: () => vi.fn(),
}));

const authFetchSpy = vi.fn();
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'User', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => authFetchSpy,
}));

const held = { systemPermissions: [] as string[] };
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    usePermissions: () => ({
      ...(actual.usePermissions as () => Record<string, unknown>)(),
      systemPermissions: held.systemPermissions,
    }),
  };
});

vi.mock('sonner', () => {
  const fn: any = vi.fn();
  fn.error = vi.fn();
  fn.success = vi.fn();
  fn.info = vi.fn();
  fn.warning = vi.fn();
  return { toast: fn };
});

import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import { I18nProvider } from '@object-ui/i18n';
import {
  ElementApiRereadScope,
  MetadataCtx,
  SchemaRenderer,
  SchemaRendererContext,
  createElementApiReread,
  subscribeDataChanges,
  type MetadataContextValue,
} from '@object-ui/react';
import { markSwitchedOffActions } from '@object-ui/core';
import type { DeclaredNode } from '@object-ui/types';
import { ConsoleActionRuntimeProvider } from '../../../hooks/useConsoleActionRuntime';
import { readRowTableActions } from '../rowTableActions';
import '../productBlocks';
// #40029 batch 11: the source under test reaches these through `import()`;
// loading them here pays the transform during collection, not in a clocked case.
import '@objectstack/formula/eval-permissions';

const COPY_LINK = {
  name: 'copy_invitation_link',
  label: 'Copy invitation link',
  type: 'script',
  visible: "record.status == 'pending'",
  successMessage: 'Link ready',
  resultDialog: { title: 'Invitation link', acknowledge: 'Done', fields: [{ path: 'link', label: 'Link', format: 'text' }] },
};
const CANCEL = {
  name: 'cancel_invitation',
  label: 'Cancel invitation',
  type: 'script',
  variant: 'danger',
  confirmText: 'Cancel this invitation?',
  successMessage: 'Invitation canceled',
};

const ENTRY = { name: 'copy_link', type: 'object_action', object: 'sys_invitation', action: 'copy_invitation_link', recordId: 'invitationId' };
const CANCEL_ENTRY = { ...ENTRY, name: 'cancel', action: 'cancel_invitation' };

const ROWS = [
  { invitationId: 'inv1', email: 'ada@example.com', open: true },
  { invitationId: 'inv2', email: 'bob@example.com', open: false },
  { email: 'member@example.com', open: true },
];

interface PageOptions {
  rowActions?: unknown[];
  actions?: Array<Record<string, unknown>>;
  /** What the metadata read answers; the object with `actions` when omitted. */
  definition?: unknown;
  record?: Record<string, unknown> | null;
  find?: (object: string, query: unknown) => Promise<unknown>;
  answer?: { ok: boolean; status: number; body: unknown };
  /** Wire the runtime's refresh to the page's re-read signal, as `PageView` does. */
  refreshRereads?: boolean;
  fallback?: unknown;
}

function renderPage({
  rowActions = [{ ...ENTRY, visible: 'record.open' }],
  actions = [COPY_LINK, CANCEL],
  definition,
  record = { id: 'inv1', status: 'pending' },
  find = async () => ({ data: record ? [record] : [], total: record ? 1 : 0 }),
  answer = { ok: true, status: 200, body: { success: true, data: { link: 'https://x.test/i/1' } } },
  refreshRereads = true,
  fallback,
}: PageOptions = {}) {
  const apiFetch = vi.fn(async () => new Response(JSON.stringify({ records: ROWS }), { status: 200 }));
  authFetchSpy.mockImplementation(async () => ({
    ok: answer.ok,
    status: answer.status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => answer.body,
  }));
  const findSpy = vi.fn(find);
  const object = definition === undefined
    ? { name: 'sys_invitation', fields: { status: { type: 'text' } }, actions }
    : definition;
  const getItem = vi.fn(async (_type: string, _name: string) => object);
  const metadata = {
    apps: [], objects: [], dashboards: [], reports: [], pages: [], loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [], getItem, getItemsByType: () => [],
  } as unknown as MetadataContextValue;
  const reread = createElementApiReread();
  const dataSource = { find: findSpy } as never;
  const schema = {
    type: 'row-table',
    dataSource: { provider: 'api', read: { url: '/api/v1/people' } },
    properties: {
      rows: '${data.records}',
      columns: [{ path: 'email', label: 'Email' }],
      rowActions,
      ...(fallback !== undefined ? { rowActionsFallback: fallback } : {}),
    },
  } as unknown as DeclaredNode;
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MemoryRouter>
        <MetadataCtx.Provider value={metadata}>
          <ConsoleActionRuntimeProvider
            dataSource={dataSource}
            objects={[]}
            onRefresh={refreshRereads ? () => reread.reread() : () => {}}
          >
            <ElementApiRereadScope reread={reread}>
              <SchemaRendererContext.Provider value={{ dataSource, apiFetch }}>
                <SchemaRenderer schema={schema} />
              </SchemaRendererContext.Provider>
            </ElementApiRereadScope>
          </ConsoleActionRuntimeProvider>
        </MetadataCtx.Provider>
      </MemoryRouter>
    </I18nProvider>,
  );
  return { apiFetch, findSpy, getItem };
}

async function openMenu(row = 0) {
  const trigger = await screen.findByTestId(`row-table-actions-trigger-${row}`);
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Enter' });
  return screen.findByRole('menu');
}

async function choose(name: string) {
  fireEvent.click(within(await openMenu()).getByRole('menuitem', { name }));
}

/** The table is drawn and the object's metadata has answered. */
async function settled(getItem: ReturnType<typeof vi.fn>) {
  await screen.findByTestId('row-table-row-0');
  await waitFor(() => expect(getItem).toHaveBeenCalled());
  await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  held.systemPermissions = [];
  authFetchSpy.mockReset();
  for (const face of ['error', 'success', 'info', 'warning']) (toast as any)[face].mockClear();
});

describe('row-table object_action: what a row offers (objectstack#41401)', () => {
  it('offers the declared action, by its own label, on the rows the page admits that hold an id', async () => {
    const { getItem } = renderPage();
    const menu = await openMenu(0);
    expect(within(menu).getByRole('menuitem', { name: 'Copy invitation link' })).toBeInTheDocument();
    expect(screen.queryByTestId('row-table-actions-trigger-1')).toBeNull();
    expect(screen.queryByTestId('row-table-actions-trigger-2')).toBeNull();
    // One metadata read for the table, whatever the number of rows.
    expect(getItem.mock.calls).toEqual([['object', 'sys_invitation']]);
  });

  it('draws the page\'s label when it writes one, and a danger action destructive', async () => {
    renderPage({ rowActions: [{ ...CANCEL_ENTRY, label: 'Withdraw' }] });
    const entry = within(await openMenu()).getByRole('menuitem', { name: 'Withdraw' });
    expect(entry.className).toContain('text-destructive');
  });

  it.each([
    ['the caller does not hold its capability', { actions: [{ ...COPY_LINK, requiredPermissions: ['manage_users'] }] }],
    ['an administrator switched it off', { definition: markSwitchedOffActions({ actions: [{ ...COPY_LINK }] }, ['copy_invitation_link']) }],
    ['the object is served without it', { actions: [CANCEL] }],
    ['the object is not served', { definition: null }],
  ])('offers nothing when %s, and keeps the table', async (_why, options) => {
    const { getItem } = renderPage({ ...options, fallback: 'No actions' });
    await settled(getItem);
    expect(await screen.findByTestId('row-table-actions-fallback-0')).toHaveTextContent('No actions');
    expect(screen.queryByTestId('row-table-actions-trigger-0')).toBeNull();
    expect(screen.queryByTestId('row-table-datasource-error')).toBeNull();
  });

  it('offers it to a caller who holds its capability', async () => {
    held.systemPermissions = ['manage_users'];
    renderPage({ actions: [{ ...COPY_LINK, requiredPermissions: ['manage_users'] }] });
    expect(await screen.findByTestId('row-table-actions-trigger-0')).toBeInTheDocument();
  });
});

describe('row-table object_action: the run (objectstack#41401)', () => {
  it('runs the declared action on the record and shows its result dialog, as the object list does', async () => {
    const changes: string[] = [];
    const stop = subscribeDataChanges((change) => { changes.push(change.objectName); });
    const { findSpy, apiFetch } = renderPage();
    await choose('Copy invitation link');
    expect(await screen.findByText('Invitation link')).toBeInTheDocument();
    expect(screen.getByText('https://x.test/i/1')).toBeInTheDocument();
    expect(findSpy.mock.calls).toEqual([['sys_invitation', { $filter: { id: 'inv1' }, $top: 1 }]]);
    const [url, init] = authFetchSpy.mock.calls[0];
    expect(String(url)).toContain('/api/v1/actions/sys_invitation/copy_invitation_link');
    expect(JSON.parse(init.body)).toMatchObject({ recordId: 'inv1' });
    expect(init.body).not.toContain('_rowRecord');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(changes).toContain('sys_invitation'));
    // The runtime's refresh asked the page to read again; the block does not ask twice.
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(2));
    stop();
  });

  it('asks the action\'s own confirmation, then toasts its own message', async () => {
    renderPage({ rowActions: [CANCEL_ENTRY] });
    await choose('Cancel invitation');
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Cancel this invitation?');
    expect(authFetchSpy).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getAllByRole('button').at(-1)!);
    await waitFor(() => expect((toast as any).success).toHaveBeenCalled());
    expect((toast as any).success.mock.calls[0][0]).toBe('Invitation canceled');
  });

  it('asks the page to read again itself where the host\'s refresh does not', async () => {
    const { apiFetch } = renderPage({ refreshRereads: false, actions: [{ ...CANCEL, confirmText: undefined }], rowActions: [CANCEL_ENTRY] });
    await choose('Cancel invitation');
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(2));
  });

  it('collects the action\'s declared inputs first and sends them', async () => {
    renderPage({
      actions: [{ ...CANCEL, confirmText: undefined, params: [{ name: 'reason', label: 'Reason', type: 'text', required: true }] }],
      rowActions: [CANCEL_ENTRY],
    });
    await choose('Cancel invitation');
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(await within(dialog).findByRole('textbox'), { target: { value: 'typo' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(authFetchSpy).toHaveBeenCalledTimes(1));
    expect(JSON.parse(authFetchSpy.mock.calls[0][1].body)).toMatchObject({ recordId: 'inv1', params: { reason: 'typo' } });
  });

  it('toasts the server\'s refusal and reads nothing again', async () => {
    const { apiFetch } = renderPage({
      answer: { ok: false, status: 403, body: { success: false, error: { code: 'FORBIDDEN', message: 'You may not invite people' } } },
    });
    await choose('Copy invitation link');
    await waitFor(() => expect((toast as any).error).toHaveBeenCalled());
    expect(String((toast as any).error.mock.calls[0][0])).toContain('You may not invite people');
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });
});

describe('row-table object_action: refused before it runs (objectstack#41401)', () => {
  it.each([
    ['its own visible rejects the record', { record: { id: 'inv1', status: 'accepted' } }, 'Not available for this record'],
    ['the record is gone', { record: null }, 'Not available for this record'],
    [
      'its own disabled holds, with the declared reason',
      { actions: [{ ...COPY_LINK, disabled: "record.status == 'pending'", disabledReason: 'Already sent' }] },
      'Already sent',
    ],
    ['the record read is refused, with the server\'s sentence', { find: async () => { throw new Error('No read access') } }, 'No read access'],
  ])('says so and sends nothing when %s', async (_why, options, sentence) => {
    renderPage(options as PageOptions);
    await choose('Copy invitation link');
    await waitFor(() => expect((toast as any).error).toHaveBeenCalledWith(sentence, { duration: Infinity }));
    expect(authFetchSpy).not.toHaveBeenCalled();
  });
});

describe('readRowTableActions: object_action (objectstack#41401)', () => {
  const read = (extra: Record<string, unknown>) => readRowTableActions({ rowActions: [{ ...ENTRY, ...extra }] });

  it('reads the entry, a label not needed', () => {
    expect(read({})).toEqual({ ok: true, actions: [ENTRY], fallback: undefined });
  });

  it.each([
    [{ action: undefined }, 'row-table: rowActions[0].action is not a snake_case name.'],
    [{ object: 'Sys Invitation' }, 'row-table: rowActions[0].object is not a snake_case name.'],
    [{ recordId: '${ctx.record.id}' }, 'row-table: rowActions[0].recordId is not a dotted path into the row.'],
    [{ label: '' }, 'row-table: rowActions[0].label is not a string or a translation map.'],
    [
      { confirmText: 'Sure?' },
      'row-table: rowActions[0].confirmText is not a key an object_action row action reads: name, type, object, action, recordId, label, visible.',
    ],
  ])('refuses %j', (extra, message) => {
    expect(read(extra)).toEqual({ ok: false, message });
  });
});
