// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39555 — `?form=new` on an object whose generic create is closed
 * opens no record form.
 *
 * A better-auth table such as `sys_team` serves get/list only, so the create
 * form's own lock (`resolveAffordance('createFormFields', …)`) is closed and
 * the form could only draw read-only with its "no permission" sentence. The
 * console reads that same verdict before opening the overlay: on a closed
 * object nothing opens and the param is dropped; on an open object the form
 * opens exactly as before (the control case).
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach, afterAll } from 'vitest';
import React from 'react';
import { render, cleanup, waitFor, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
// The console layout's draft bar reaches a dynamic `@objectstack/lint` import;
// its first load is paid here, during collection, not inside a case's clock.
import '@objectstack/lint';

vi.mock('@object-ui/plugin-form', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ModalForm: ({ schema }: { schema: { open?: boolean; objectName?: string } }) => (
    <div data-testid="modal-form" data-object={schema.objectName} data-open={String(!!schema.open)} />
  ),
  ObjectForm: () => null,
}));

vi.mock('@object-ui/plugin-designer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-designer')>()),
  CreateAppPage: () => <div data-testid="create-app-page" />,
  EditAppPage: () => <div data-testid="edit-app-page" />,
  DashboardDesignPage: () => <div data-testid="dashboard-design-page" />,
}));

vi.mock('../../layout/ConsoleLayout', () => ({
  ConsoleLayout: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="console-layout">{children}</div>
  ),
}));
vi.mock('../../chrome/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('../../chrome/KeyboardShortcutsDialog', () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock('../../chrome/OnboardingWalkthrough', () => ({ OnboardingWalkthrough: () => null }));
vi.mock('../../views/ObjectView', () => ({ ObjectView: () => <div data-testid="object-view" /> }));
vi.mock('../../views/RecordDetailView', () => ({ RecordDetailView: () => <div data-testid="record-page" /> }));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: { id: 'u1', name: 'Ada', email: 'ada@example.com', role: 'admin' },
    getAuthConfig: async () => ({ features: {} }),
    activeOrganization: null,
  }),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

// The served operation sets `/me/permissions` hands down: the better-auth
// table serves get/list only; the ordinary object carries no set (unrestricted).
const { API_OPERATIONS } = vi.hoisted(() => ({
  API_OPERATIONS: { sys_team: ['get', 'list'] } as Record<string, string[]>,
}));
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    // A loaded `/me/permissions` answer that grants every verb; only the
    // served operation set differs between the two objects.
    usePermissions: () => ({
      ...actual.usePermissions(),
      isLoaded: true,
      can: () => true,
      getObjectApiOperations: (object: string) => API_OPERATIONS[object],
    }),
  };
});

const dataSourceStub = {
  onConnectionStateChange: () => () => {},
  getConnectionState: () => 'connected',
};
vi.mock('../../providers/AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => dataSourceStub,
}));

const METADATA = {
  apps: [{ name: 'crm', label: 'CRM', isDefault: true, navigation: [] }],
  objects: [
    { name: 'showcase_task', label: 'Task', fields: { subject: { type: 'text', label: 'Subject' } } },
    { name: 'sys_team', label: 'Team', fields: { name: { type: 'text', label: 'Name' } } },
  ],
  loading: false,
  ensureType: undefined,
  error: null,
  refresh: async () => {},
};
vi.mock('../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => METADATA,
}));

const ACTION_RUNNER = { execute: vi.fn(), runner: { registerHandler: () => {}, getContext: () => ({}) } };
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useActionRunner: () => ACTION_RUNNER,
  useGlobalUndo: () => {},
  useMutationInvalidationBridge: () => {},
}));

vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [] }), {
  status: 200,
  headers: { 'Content-Type': 'application/json' },
})));
afterAll(() => vi.unstubAllGlobals());

import { AppContent } from '../AppContent';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-search">{location.search}</div>;
}

function mountAt(url: string) {
  const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
  render(
    <I18nProvider instance={i18n}>
      <MemoryRouter initialEntries={[url]}>
        <LocationProbe />
        <Routes>
          <Route path="/apps/:appName/*" element={<AppContent />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

afterEach(() => cleanup());

describe('objectstack#39555 — ?form=new on an object whose generic create is closed', () => {
  it('opens no record form and drops the param', async () => {
    mountAt('/apps/crm/sys_team?form=new');
    await screen.findByTestId('console-layout');
    await waitFor(() => expect(screen.getByTestId('location-search')).toHaveTextContent(/^$/));
    // Long enough for an opened lazy modal to have drawn.
    await new Promise<void>((resolve) => setTimeout(resolve, 200));
    expect(screen.queryByTestId('modal-form')).toBeNull();
  });

  it('an object with open create still opens the form (control)', async () => {
    mountAt('/apps/crm/showcase_task?form=new');
    const modal = await screen.findByTestId('modal-form');
    expect(modal).toHaveAttribute('data-object', 'showcase_task');
    await waitFor(() => expect(modal).toHaveAttribute('data-open', 'true'));
    expect(screen.getByTestId('location-search')).toHaveTextContent('?form=new');
  });
});
