// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44901 — the object list page and the data page hand their list the
 * way to Setup's permission sets, for a caller who may edit them, and only then.
 * (The interface list page offers export to nobody: it hands its list
 * `allowExport: false`.)
 *
 * Both are mounted with their real `ListView`, under the real permission
 * provider answering what the server serves an administrator holding no export
 * grant.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { SidebarProvider } from '@object-ui/components';
import { MePermissionsProvider, type MePermissionsResponse } from '@object-ui/permissions';

const ACCOUNT = {
  name: 'crm_account',
  label: 'Account',
  pluralLabel: 'Accounts',
  fields: { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } },
  listViews: { all: { name: 'all', label: 'All', type: 'grid', columns: ['name'] } },
};

/** The deployment's tenancy posture and the caller's operator standing, per case. */
const deployment = vi.hoisted(() => ({ tenancyPosture: 'single', isPlatformAdmin: false }));
const getAuthConfig = vi.hoisted(() => vi.fn(async () => ({ features: { tenancyPosture: deployment.tenancyPosture } })));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: { id: 'u1', name: 'Ada', isPlatformAdmin: deployment.isPlatformAdmin },
    activeOrganization: { id: 'org1', name: 'Acme' },
    getAuthConfig,
  }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRealtimeSubscription: () => ({ lastMessage: null }),
  useConflictResolution: () => ({ hasConflicts: false, resolveAllConflicts: () => {} }),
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
import { ExpressionProvider } from '../providers/ExpressionProvider';

vi.stubGlobal('fetch', vi.fn(async () =>
  new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));

const ADMIN = ['manage_metadata', 'setup.access', 'studio.access'];
const SETS = '/apps/setup/component/security/access-directory/permission';

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function mount(entry: string, systemPermissions: string[]) {
  const dataSource = {
    find: vi.fn(async () => ({ data: [{ id: 'a1', name: 'Acme' }], total: 1 })),
    findOne: vi.fn(async () => null),
    getObjectSchema: vi.fn(async () => ACCOUNT),
    create: vi.fn(), update: vi.fn(), delete: vi.fn(),
  } as any;
  const permissions = {
    authenticated: true, userId: 'u1', positions: [], permissionSets: [], fields: {}, systemPermissions,
    objects: { crm_account: { allowRead: true, apiOperations: ['get', 'list', 'create', 'update', 'delete'] } },
  } as unknown as MePermissionsResponse;
  return render(
    <I18nProvider instance={createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false })}>
      <MePermissionsProvider initialPermissions={permissions}>
        <ExpressionProvider user={{ id: 'u1', name: 'Ada' }}>
          <SidebarProvider>
            <MemoryRouter initialEntries={[entry]}>
              <Where />
              <Routes>
                <Route path="/apps/:appName/:objectName/data" element={<ObjectDataPage dataSource={dataSource} objects={[ACCOUNT]} />} />
                <Route path="/apps/:appName/:objectName" element={<ObjectView dataSource={dataSource} objects={[ACCOUNT]} onEdit={() => {}} />} />
                <Route path="*" element={null} />
              </Routes>
            </MemoryRouter>
          </SidebarProvider>
        </ExpressionProvider>
      </MePermissionsProvider>
    </I18nProvider>,
  );
}

/**
 * The object list page offers no Export. This caller may not import either, so
 * the whole Import / Export menu is gone; View settings holds none beside it
 * at any time (objectstack#46212).
 */
async function expectNoExportOnListPage() {
  await waitFor(() => expect(screen.queryByTestId('object-view-import-export')).toBeNull());
  await expectNoExportInSettings();
}

async function expectNoExportInSettings() {
  fireEvent.click(await screen.findByTestId('toolbar-display-trigger'));
  await screen.findByTestId('view-settings-content');
  expect(screen.queryByTestId('export-grant-notice')).toBeNull();
  expect(screen.queryByTestId('display-export-group')).toBeNull();
}

beforeEach(() => {
  localStorage.clear();
  deployment.tenancyPosture = 'single';
  deployment.isPlatformAdmin = false;
});
afterEach(cleanup);

describe('objectstack#44901 — an administrator without the export grant', () => {
  it('the data page: Export in View settings is disabled, and the link opens Setup\'s permission sets', async () => {
    mount('/apps/crm/crm_account/data', ADMIN);
    fireEvent.click(await screen.findByTestId('toolbar-display-trigger'));
    const link = await screen.findByTestId('export-grant-link');
    expect(screen.getByTestId('export-grant-entry')).toBeDisabled();
    expect(new URL(link.getAttribute('href')!, 'http://localhost').pathname).toBe(SETS);
    fireEvent.click(link);
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(SETS));
  });

  it('the object list page: the Import / Export menu says the same, and its link is a menu item', async () => {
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

  it('the object list page: View settings beside that menu repeats none of it', async () => {
    mount('/apps/crm/crm_account', ADMIN);
    // The verdict is in: the menu beside it offers Export.
    await waitFor(() => expect(screen.getByTestId('object-view-import-export')).toHaveTextContent('Export'));
    await expectNoExportInSettings();
  });
});

describe('objectstack#44901 — where organizations are walled off, only the platform operator writes permission sets', () => {
  it.each(['isolated', 'group'])('%s: an organization\'s administrator gets no Export entry', async (posture) => {
    deployment.tenancyPosture = posture;
    mount('/apps/crm/crm_account', ADMIN);
    expect(await screen.findByText('Acme')).toBeInTheDocument();
    // Before the posture is known the entry stands; once it is, it goes.
    await expectNoExportOnListPage();
  });

  it('isolated: the platform operator still gets the link', async () => {
    deployment.tenancyPosture = 'isolated';
    deployment.isPlatformAdmin = true;
    mount('/apps/crm/crm_account', ADMIN);
    fireEvent.keyDown(await screen.findByTestId('object-view-import-export'), { key: 'Enter' });
    expect(await screen.findByTestId('object-view-export-grant-link')).toBeInTheDocument();
  });
});

describe('objectstack#44901 — a caller the link would not serve sees what they saw before', () => {
  it.each<[string, string[]]>([
    ['an ordinary member', []],
    ['a caller who opens Setup but may not edit permission sets', ['setup.access', 'studio.access']],
    ['a caller who may edit them but cannot open Setup', ['manage_metadata', 'studio.access']],
  ])('%s: no Export entry anywhere', async (_name, systemPermissions) => {
    mount('/apps/crm/crm_account', systemPermissions);
    // The permissions have landed: the list has read its rows under them.
    expect(await screen.findByText('Acme')).toBeInTheDocument();
    await expectNoExportOnListPage();
  });
});
