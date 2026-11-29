// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37444 — an object page mounts the record-form modal the first
 * time it opens, so a list's first screen loads no form code.
 *
 * `AppContent` drew a closed `LazyModalForm` on every object page (the route's
 * object is always the form's default object), and a lazy component that is
 * drawn loads its chunk even closed: the whole of `@object-ui/plugin-form` was
 * fetched before every list's first screen. The bundle half is measured on the
 * built console and recorded on the PR; this file pins that the form module is
 * not evaluated until the form opens, and that it opens as before.
 *
 * The instrument: a counted `vi.mock` factory, which runs the first time the
 * module is imported. The module registry is per FILE, so the case that needs
 * it unloaded runs first, and the later case asserts the count it starts from.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach, afterAll } from 'vitest';
import React from 'react';
import { render, cleanup, waitFor, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
// The console layout's draft bar reaches a dynamic `@objectstack/lint` import;
// its first load is paid here, during collection, not inside a case's clock.
import '@objectstack/lint';

const { loads, modalOpen } = vi.hoisted(() => ({ loads: { form: 0 }, modalOpen: [] as boolean[] }));

vi.mock('@object-ui/plugin-form', async (importOriginal) => {
  loads.form += 1;
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    ModalForm: ({ schema }: { schema: { open?: boolean; objectName?: string } }) => {
      modalOpen.push(!!schema.open);
      return <div data-testid="modal-form" data-object={schema.objectName} data-open={String(!!schema.open)} />;
    },
    ObjectForm: () => null,
  };
});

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
    user: { id: 'u1', name: 'Ada', email: 'ada@example.com', role: 'user' },
    getAuthConfig: async () => ({ features: {} }),
    activeOrganization: null,
  }),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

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
  objects: [{ name: 'showcase_task', label: 'Task', fields: { subject: { type: 'text', label: 'Subject' } } }],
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

// An edit dialog reads the approvals of the record it edits; none runs here.
vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [] }), {
  status: 200,
  headers: { 'Content-Type': 'application/json' },
})));
afterAll(() => vi.unstubAllGlobals());

import { AppContent } from '../AppContent';

function mountAt(url: string) {
  const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
  render(
    <I18nProvider instance={i18n}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/apps/:appName/*" element={<AppContent />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

afterEach(() => cleanup());

describe('objectstack#37444 — an object page mounts the record form when it opens', () => {
  it('a list with no form open loads no form module and draws no modal', async () => {
    expect(loads.form).toBe(0);
    mountAt('/apps/crm/showcase_task');
    await screen.findByTestId('console-layout');
    // Long enough for a drawn lazy modal to have asked for its chunk and drawn.
    await new Promise<void>((resolve) => setTimeout(resolve, 200));
    expect(screen.queryByTestId('modal-form')).toBeNull();
    expect(loads.form).toBe(0);
  });

  it('opening the create form loads it and draws it open', async () => {
    expect(loads.form).toBe(0);
    mountAt('/apps/crm/showcase_task?form=new');
    const modal = await screen.findByTestId('modal-form');
    expect(modal).toHaveAttribute('data-object', 'showcase_task');
    await waitFor(() => expect(modal).toHaveAttribute('data-open', 'true'));
    expect(loads.form).toBe(1);
    // It is never drawn closed first: the opening render is the first one.
    expect(modalOpen[0]).toBe(true);
  });
});
