// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48083 — the typed `/new` address of an object whose generic
 * create is closed opens no form, as `?form=new` opens none
 * (objectstack#39555): the object's list stands in its place. Judged once the
 * permissions are read; before that an open object reads closed too.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach, afterAll } from 'vitest';
import React from 'react';
import { render, cleanup, screen } from '@testing-library/react';
// Loaded at collection, outside a case's time limit (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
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
vi.mock('../../views/RecordFormPage', () => ({ RecordFormPage: () => <div data-testid="record-form-page" /> }));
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
const { API_OPERATIONS, ANSWER } = vi.hoisted(() => ({
  API_OPERATIONS: { sys_team: ['get', 'list'] } as Record<string, string[]>,
  ANSWER: { isLoaded: true },
}));
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    // A `/me/permissions` answer that grants every verb once it is read, and
    // none before; the served operation set differs between the objects.
    usePermissions: () => ({
      ...actual.usePermissions(),
      isLoaded: ANSWER.isLoaded,
      can: () => ANSWER.isLoaded,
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
    { name: 'by_hand_closed', label: 'Closed', userActions: { create: false }, fields: { name: { type: 'text', label: 'Name' } } },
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
  return <div data-testid="location">{location.pathname}</div>;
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

afterEach(() => {
  cleanup();
  ANSWER.isLoaded = true;
});

describe('objectstack#48083 — the /new address of an object whose generic create is closed', () => {
  it.each(['sys_team', 'by_hand_closed'])('opens the list of %s, not a form', async (object) => {
    mountAt(`/apps/crm/${object}/new`);
    await screen.findByTestId('object-view');
    expect(screen.getByTestId('location')).toHaveTextContent(new RegExp(`/${object}$`));
    expect(screen.queryByTestId('record-form-page')).toBeNull();
  });

  it('an object with open create opens its form (control)', async () => {
    mountAt('/apps/crm/showcase_task/new');
    await screen.findByTestId('record-form-page');
    expect(screen.getByTestId('location')).toHaveTextContent(/showcase_task\/new$/);
  });

  it('leaves no address while the permissions are still being read', async () => {
    ANSWER.isLoaded = false;
    mountAt('/apps/crm/showcase_task/new');
    await screen.findByTestId('record-form-page');
    expect(screen.getByTestId('location')).toHaveTextContent(/showcase_task\/new$/);
  });
});
