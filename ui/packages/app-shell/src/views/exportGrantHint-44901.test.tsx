// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44901 — the console's three list pages hand their list the way to
 * Setup's permission sets, for a caller who may edit them, and only then.
 *
 * The object list page, the data page and the interface list page are mounted
 * with their real `ListView`, under the real permission provider answering what
 * the server serves an administrator holding no export grant.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { SidebarProvider } from '@object-ui/components';
import { MePermissionsProvider, type MePermissionsResponse } from '@object-ui/permissions';

let testDataSource: any;
const ACCOUNT = {
  name: 'crm_account',
  label: 'Account',
  pluralLabel: 'Accounts',
  fields: { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } },
  listViews: { all: { name: 'all', label: 'All', type: 'grid', columns: ['name'] } },
};

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada' }, activeOrganization: { id: 'org1', name: 'Acme' } }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRealtimeSubscription: () => ({ lastMessage: null }),
  useConflictResolution: () => ({ hasConflicts: false, resolveAllConflicts: () => {} }),
}));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => testDataSource,
  useMetadata: () => ({ objects: [ACCOUNT] }),
}));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));

// Reached through an `import()` inside a function body: the first load is paid
// at collection, never inside a case (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import { ObjectView } from './ObjectView';
import { ObjectDataPage } from './ObjectDataPage';
import { InterfaceListPage } from './InterfaceListPage';
import { ExpressionProvider } from '../providers/ExpressionProvider';

vi.stubGlobal('fetch', vi.fn(async () =>
  new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));

const ADMIN = ['manage_metadata', 'setup.access', 'studio.access'];
const SETS = '/apps/setup/component/security/access-directory/permission';

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function mount(entry: string, systemPermissions: string[]) {
  testDataSource = {
    find: vi.fn(async () => ({ data: [{ id: 'a1', name: 'Acme' }], total: 1 })),
    findOne: vi.fn(async () => null),
    getObjectSchema: vi.fn(async () => ACCOUNT),
    create: vi.fn(), update: vi.fn(), delete: vi.fn(),
  };
  const permissions = {
    authenticated: true, userId: 'u1', positions: [], permissionSets: [], fields: {}, systemPermissions,
    objects: { crm_account: { allowRead: true, apiOperations: ['get', 'list', 'create', 'update', 'delete'] } },
  } as unknown as MePermissionsResponse;
  const page = { name: 'accounts', label: 'Accounts', interfaceConfig: { source: 'crm_account', sourceView: 'all' } };
  return render(
    <I18nProvider instance={createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false })}>
      <MePermissionsProvider initialPermissions={permissions}>
        <ExpressionProvider user={{ id: 'u1', name: 'Ada' }}>
          <SidebarProvider>
            <MemoryRouter initialEntries={[entry]}>
              <Where />
              <Routes>
                <Route path="/apps/:appName/:objectName/data" element={<ObjectDataPage dataSource={testDataSource} objects={[ACCOUNT]} />} />
                <Route path="/apps/:appName/page/accounts" element={<InterfaceListPage page={page as any} />} />
                <Route path="/apps/:appName/:objectName" element={<ObjectView dataSource={testDataSource} objects={[ACCOUNT]} onEdit={() => {}} />} />
                <Route path="*" element={null} />
              </Routes>
            </MemoryRouter>
          </SidebarProvider>
        </ExpressionProvider>
      </MePermissionsProvider>
    </I18nProvider>,
  );
}

const PAGES: ReadonlyArray<[string, string]> = [
  ['the object list page', '/apps/crm/crm_account'],
  ['the data page', '/apps/crm/crm_account/data'],
  ['the interface list page', '/apps/crm/page/accounts'],
];

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('objectstack#44901 — an administrator without the export grant', () => {
  it.each(PAGES)('%s: Export is disabled, and the link opens Setup\'s permission sets', async (_name, entry) => {
    mount(entry, ADMIN);
    fireEvent.click(await screen.findByTestId('toolbar-display-trigger'));
    const link = await screen.findByTestId('export-grant-link');
    expect(screen.getByTestId('export-grant-entry')).toBeDisabled();
    expect(new URL(link.getAttribute('href')!, 'http://localhost').pathname).toBe(SETS);
    fireEvent.click(link);
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(SETS));
  });

  it('the object list page\'s Import / Export menu says the same, and its link is a menu item', async () => {
    mount('/apps/crm/crm_account', ADMIN);
    fireEvent.keyDown(await screen.findByTestId('object-view-import-export'), { key: 'Enter' });
    const entry = await screen.findByTestId('object-view-export-grant-entry');
    expect(entry).toHaveAttribute('aria-disabled', 'true');
    const reason = screen.getByTestId('object-view-export-grant-reason');
    const link = screen.getByTestId('object-view-export-grant-link');
    expect(link).toHaveAttribute('role', 'menuitem');
    expect(link).toHaveAttribute('aria-describedby', reason.id);
    // The way a keyboard picks it.
    fireEvent.keyDown(link, { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(SETS));
  });
});

describe('objectstack#44901 — a caller the link would not serve sees what they saw before', () => {
  it.each<[string, string[]]>([
    ['an ordinary member', []],
    ['a caller who opens Setup but may not edit permission sets', ['setup.access', 'studio.access']],
    ['a caller who may edit them but cannot open Setup', ['manage_metadata', 'studio.access']],
  ])('%s: no Export entry anywhere', async (_name, systemPermissions) => {
    mount('/apps/crm/crm_account', systemPermissions);
    fireEvent.click(await screen.findByTestId('toolbar-display-trigger'));
    await screen.findByTestId('view-settings-content');
    // The permissions have landed: the list has read its rows under them.
    await waitFor(() => expect(screen.getByText('Acme')).toBeInTheDocument());
    expect(screen.queryByTestId('export-grant-notice')).toBeNull();
    expect(screen.queryByTestId('object-view-export-grant-entry')).toBeNull();
    expect(screen.queryByTestId('display-export-group')).toBeNull();
  });
});
