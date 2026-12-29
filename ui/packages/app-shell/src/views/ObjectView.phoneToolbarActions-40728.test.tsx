/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40728 — on a phone the list's toolbar actions are on the page's
 * top row. Below `sm` the page bar and the view bar's acts are not drawn, so
 * before this `sys_user`, `sys_member` and `sys_invitation` offered Invite
 * User nowhere at 390 px. Now the declared primary toolbar action keeps one
 * inline slot, every other toolbar action is in the toolbar's one ⋯, and the
 * phone's own entries (「Select」, Import, favorites) end that same menu
 * (objectstack#40749): no ⋮ beside it. A list with no toolbar keeps its ⋮
 * More, and where the page's New leads (the phone 「+」) the primary goes into
 * the ⋯ like the rest.
 *
 * The three identity lists stand in with their Invite User toolbar action as
 * `packages/platform-objects` authors it (`variant: 'primary'`,
 * `locations: ['list']`, `icon: 'user-plus'`); the list body is a stand-in.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
// The page's draft bar reaches `import('@objectstack/lint')` inside a function;
// its first load is paid here, at collection, not in a clocked case.
import '@objectstack/lint';
// The metadata admin's tool-binding fields reach `import('@objectstack/metadata-core')`
// inside a function; its first load is paid here, at collection, too.
import '@objectstack/metadata-core';

/** Controllable principal verdict, keyed by action (`can()` is permissive by default). */
const principal: Record<string, boolean> = {};

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({
      check: () => ({ allowed: true }),
      checkField: () => true,
      getFieldPermissions: () => [],
      getRowFilter: () => undefined,
      getObjectApiOperations: () => undefined,
      roles: [],
      isLoaded: false,
      hasCapabilities: () => true,
      can: (_object: string, action: string) => principal[action] ?? true,
      cannot: (_object: string, action: string) => !(principal[action] ?? true),
    }),
    useFieldPermissions: () => ({ canRead: () => true, canWrite: () => true, permissions: [] }),
  };
});

/** The page's phone verdict: every case here is a phone. */
let phoneViewport = true;
vi.mock('../hooks/usePhoneViewport.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePhoneViewport: () => phoneViewport,
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada' }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => vi.fn(),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRealtimeSubscription: () => ({ lastMessage: null }),
  useConflictResolution: () => ({ hasConflicts: false, resolveAllConflicts: () => {} }),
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

// The list itself stands in as the box `ObjectGrid` draws at phone width: a
// scroller marked `data-fab-clearance`. Which classes the page gives it is the
// subject; what the real grid draws inside it is plugin-grid's pin.
vi.mock('@object-ui/plugin-list', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-list')>()),
  ListView: () => null,
}));
vi.mock('@object-ui/plugin-view', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ObjectView: () => <CardListStandIn />,
  ViewTabBar: () => null,
  ManageViewsDialog: () => null,
}));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));

import { ObjectView } from './ObjectView';
import { PhonePageBarProvider, PhonePageBarEnd } from '../layout/PhonePageBar';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { ConsoleActionRuntimeProvider } from '../hooks/useConsoleActionRuntime';
import { usePublishListSelectable } from '../../../plugin-grid/src/listPageScope';

const USER = { id: 'u1', name: 'Ada', profile: 'admin' };

/** The Invite User toolbar action, as the three identity objects author it. */
const INVITE = {
  name: 'invite_user',
  label: 'Invite User',
  icon: 'user-plus',
  variant: 'primary',
  locations: ['list'],
  type: 'script',
};
const SECOND = { name: 'add_member', label: 'Add Member', icon: 'user-plus', locations: ['list'], type: 'script' };

function objectDef(name: string, actions: unknown[] | undefined, create: boolean) {
  return {
    name,
    label: name,
    fields: { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } },
    actions,
    userActions: create ? undefined : { create: false },
  };
}

function makeDataSource() {
  return {
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(async () => null),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as any;
}

/**
 * `consoleRuntime` mounts the console's page-less action runtime around the
 * whole tree, as `ConsoleShell`'s `GlobalActionRuntimeProvider` does in the
 * app: the phone row is drawn outside the page, so that runtime is the one it
 * would reach if the page did not hand the row its own (objectstack#41169).
 */
async function renderList(def: any, { consoleRuntime = false }: { consoleRuntime?: boolean } = {}) {
  const dataSource = makeDataSource();
  const tree = (
    <PhonePageBarProvider>
      <PhonePageBarEnd />
      <Routes>
        <Route
          path="/apps/:appName/:objectName"
          element={<ObjectView dataSource={dataSource} objects={[def]} onEdit={() => {}} />}
        />
      </Routes>
    </PhonePageBarProvider>
  );
  render(
    <ExpressionProvider user={USER}>
      <MemoryRouter initialEntries={[`/apps/setup/${def.name}`]}>
        {consoleRuntime ? <ConsoleActionRuntimeProvider dataSource={dataSource}>{tree}</ConsoleActionRuntimeProvider> : tree}
      </MemoryRouter>
    </ExpressionProvider>,
  );
  await screen.findByTestId('card-scroller-stand-in');
  return screen.findByTestId('phone-page-bar-end');
}

function CardListStandIn() {
  const [root, setRoot] = React.useState<HTMLDivElement | null>(null);
  usePublishListSelectable(root, true);
  return <div ref={setRoot} data-testid="card-scroller-stand-in" />;
}

/** Opens the phone row's last trigger (its one menu) and answers the menu's items. */
async function openRowMenu(end: HTMLElement): Promise<string[]> {
  const triggers = end.querySelectorAll('button');
  const trigger = triggers[triggers.length - 1] as HTMLElement;
  fireEvent.keyDown(trigger, { key: 'Enter' });
  const menu = await screen.findByRole('menu');
  return within(menu).queryAllByRole('menuitem').map((el) => el.textContent?.trim() ?? '');
}

beforeEach(() => {
  phoneViewport = true;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    throw new Error(`unexpected request: ${String(url)}`);
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the phone row carries the list toolbar (objectstack#40728)', () => {
  for (const name of ['sys_user', 'sys_member', 'sys_invitation']) {
    it(`${name}: Invite User is on the phone row, and its menu is the one menu`, async () => {
      const end = await renderList(objectDef(name, [INVITE, SECOND], false));
      const toolbar = within(end).getByTestId('phone-toolbar-actions');
      expect(within(toolbar).getByRole('button', { name: /Invite User/ }), 'Invite User inline').toBeTruthy();
      expect(within(end).queryByTestId('object-view-more-actions'), 'no ⋮ beside the toolbar ⋯').toBeNull();

      const items = await openRowMenu(end);
      expect(items, 'the other toolbar action, in the ⋯').toContain('Add Member');
      expect(items, 'the phone entries end the same menu').toContain('Select');
      expect(items, 'the primary is not repeated in the menu').not.toContain('Invite User');
    });
  }

  it('where the page draws New (the phone 「+」), the primary is in the ⋯ with the rest', async () => {
    const end = await renderList(objectDef('sys_user', [INVITE, SECOND], true));
    expect(within(end).queryByRole('button', { name: /Invite User/ }), 'no inline primary beside the 「+」').toBeNull();
    const items = await openRowMenu(end);
    expect(items).toEqual(expect.arrayContaining(['Invite User', 'Add Member', 'Select']));
  });

  it('CONTROL: a list with no toolbar keeps the ⋮ More', async () => {
    const end = await renderList(objectDef('sys_audit_log', undefined, false));
    expect(within(end).queryByTestId('phone-toolbar-actions'), 'no toolbar on the row').toBeNull();
    expect(within(end).getByTestId('object-view-more-actions'), 'the ⋮ More').toBeTruthy();
    const items = await openRowMenu(end);
    expect(items).toContain('Select');
  });
});

/**
 * objectstack#41169 — the row's actions run through the LIST's runtime. The app
 * bar draws the row outside the page's `ActionProvider`, so before the page
 * wrapped the row in it, Invite User pressed on a phone ran through the
 * console's page-less runtime: its field-backed `email` param resolved against
 * no object (`.email`), the dialog refused it, and Confirm stayed disabled. The
 * desktop toolbar, inside the page, always drew the email input.
 */
describe('the phone row runs its actions through the list (objectstack#41169)', () => {
  /** Invite User as `sys_user` authors it: an api action with a field-backed `email` param. */
  const INVITE_WITH_PARAMS = {
    ...INVITE,
    type: 'api',
    target: '/api/v1/auth/organization/invite-member',
    params: [{ field: 'email', required: true }],
  };

  it('sys_user: Invite User on the phone row draws the email input, not a refusal', async () => {
    const def = objectDef('sys_user', [INVITE_WITH_PARAMS], false);
    (def.fields as Record<string, unknown>).email = { type: 'email', label: 'Email' };
    const end = await renderList(def, { consoleRuntime: true });
    fireEvent.click(within(end).getByRole('button', { name: /Invite User/ }));

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByTestId('action-param-body');
    expect(within(dialog).queryByTestId('param-unresolved-email'), 'email is not refused').toBeNull();
    expect(within(dialog).getByText('Email'), 'the field\'s label, resolved off sys_user').toBeTruthy();
    // The field's widget loads lazily: a skeleton first, then the input.
    await waitFor(() => expect(dialog.querySelector('input'), 'an input to type the address in').not.toBeNull());
  });
});
