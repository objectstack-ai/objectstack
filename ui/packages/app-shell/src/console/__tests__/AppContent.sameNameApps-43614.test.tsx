// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43614 — two packages each ship an app named `showcase_app`. The
 * router resolved each address to its own app, then handed the shell the app's
 * NAME, and the sidebar drew the first app of that name whatever the address
 * said. The shell is now handed the app's key (`appIdentityKey`), so the head,
 * the menu and the checked row are the addressed app's, and choosing the other
 * row opens the other app.
 *
 * Real subjects: `AppContent`, `UnifiedSidebar`, `SidebarAppMenu`. The harness
 * is `AppContent.recentOnPackageRoute-11818.test.tsx`'s.
 */

// Pays the source's first dynamic loads at collection, never inside a clocked case.
import '@object-ui/components';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, cleanup, fireEvent, waitFor, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';

// The sidebar's own reads (the bell, the package list) answer empty. One
// double for the whole file: a read may leave after a case has returned.
vi.stubGlobal('fetch', vi.fn(async () => new Response('{"data":[]}', { status: 200 })));

vi.mock('@object-ui/plugin-form', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ModalForm: () => null,
}));

vi.mock('@object-ui/plugin-designer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-designer')>()),
  CreateAppPage: () => <div data-testid="create-app-page" />,
  EditAppPage: () => <div data-testid="edit-app-page" />,
  DashboardDesignPage: () => <div data-testid="dashboard-design-page" />,
}));

// The real sidebar and the real switcher under the props `AppContent` hands the
// shell; the shell's other chrome is not under test here.
vi.mock('../../layout/ConsoleLayout', async () => {
  const { SidebarProvider } = await import('@object-ui/components');
  const { UnifiedSidebar } = await import('../../layout/UnifiedSidebar');
  type Props = { activeAppName: string; onAppChange: (segment: string) => void; children?: React.ReactNode };
  return {
    ConsoleLayout: ({ activeAppName, onAppChange, children }: Props) => (
      <SidebarProvider>
        <div data-testid="shell-app-key">{activeAppName}</div>
        <UnifiedSidebar activeAppName={activeAppName} onAppChange={onAppChange} railOverlay />
        {children}
      </SidebarProvider>
    ),
  };
});
vi.mock('../../chrome/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('../../chrome/KeyboardShortcutsDialog', () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock('../../chrome/OnboardingWalkthrough', () => ({ OnboardingWalkthrough: () => null }));
vi.mock('../../views/ObjectView', () => ({ ObjectView: () => <div data-testid="object-view" /> }));
vi.mock('../../views/RecordDetailView', () => ({ RecordDetailView: () => null }));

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

const SHOWCASE = {
  name: 'showcase_app',
  label: 'Showcase',
  _packageId: 'com.example.showcase',
  navigation: [{ id: 'tasks', type: 'object', objectName: 'showcase_task', label: 'Tasks' }],
};
/** Another package's app of the same name, with a menu of its own. */
const OWN = {
  name: 'showcase_app',
  label: 'OWN APP',
  _packageId: 'com.example.qaholder',
  navigation: [{ id: 'own', type: 'object', objectName: 'showcase_task', label: 'Own tasks' }],
};
const CRM = {
  name: 'crm',
  label: 'CRM',
  _packageId: 'com.example.crm',
  navigation: [{ id: 'crm_tasks', type: 'object', objectName: 'showcase_task', label: 'CRM tasks' }],
};
const APPS = [SHOWCASE, OWN, CRM];

const OBJECTS = [{ name: 'showcase_task', label: 'Task', pluralLabel: 'Tasks', fields: { title: { type: 'text' } } }];

// One value for the whole run: the route's effects key on these members, and
// a fresh value per render would re-run them without end.
const METADATA = {
  apps: APPS,
  objects: OBJECTS,
  loading: false,
  ensureType: undefined,
  error: null,
  refresh: async () => {},
};
vi.mock('../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => METADATA,
}));

const ACTION_RUNNER = { execute: () => {}, runner: { registerHandler: () => {}, getContext: () => ({}) } };
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useActionRunner: () => ACTION_RUNNER,
  useGlobalUndo: () => {},
  useMutationInvalidationBridge: () => {},
}));

import { AppContent } from '../AppContent';

afterEach(() => {
  cleanup();
  // The page last open in an app is remembered in the browser: each case starts without one.
  localStorage.clear();
});

/** Where the router is, read back after a switch. */
function Address() {
  return <div data-testid="address">{useLocation().pathname}</div>;
}

/** Mount the console's app router at `path`; the object list page renders. */
async function visit(path: string): Promise<void> {
  const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
  render(
    <I18nProvider instance={i18n}>
      <MemoryRouter initialEntries={[path]}>
        <Address />
        <Routes>
          <Route path="/apps/:appName/*" element={<AppContent />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
  await screen.findByTestId('object-view', undefined, { timeout: 5000 });
}

const trigger = () => screen.getByTestId('sidebar-app-menu-trigger');
const menuLabels = () =>
  ['Tasks', 'Own tasks', 'CRM tasks'].filter((label) => screen.queryAllByText(label, { selector: 'a *, a' }).length > 0);

/** Opens the sidebar's app menu as a keyboard user does, and answers its rows. */
async function openAppMenu(): Promise<HTMLElement[]> {
  trigger().focus();
  fireEvent.keyDown(trigger(), { key: 'Enter' });
  return screen.findAllByTestId(/^sidebar-app-menu-row-/);
}
const checked = (rows: HTMLElement[]) => rows.filter((r) => r.querySelector('svg.lucide-check')).map((r) => r.textContent);

describe('the shell opens the app its address names when two packages share the name (objectstack#43614)', () => {
  it.each([
    { here: SHOWCASE, menu: 'Tasks', other: OWN, otherMenu: 'Own tasks' },
    { here: OWN, menu: 'Own tasks', other: SHOWCASE, otherMenu: 'Tasks' },
  ])('at $here._packageId: the head and the menu are $here.label\'s, and $other.label opens from the list', async ({ here, menu, other, otherMenu }) => {
    await visit(`/apps/${here._packageId}/showcase_task`);
    expect(trigger()).toHaveTextContent(here.label);
    expect(menuLabels()).toEqual([menu]);
    const rows = await openAppMenu();
    expect(checked(rows)).toEqual([here.label]);
    fireEvent.click(rows.find((r) => r.textContent === other.label)!);
    await waitFor(() => expect(screen.getByTestId('address').textContent).toMatch(new RegExp(`^/apps/${other._packageId}(/|$)`)));
    await waitFor(() => expect(trigger()).toHaveTextContent(other.label));
    expect(menuLabels()).toEqual([otherMenu]);
  });

  it('control: an app whose name nobody shares is published by that name, at its package\'s address and at its name\'s', async () => {
    await visit('/apps/com.example.crm/showcase_task');
    expect(screen.getByTestId('shell-app-key')).toHaveTextContent(/^crm$/);
    expect(trigger()).toHaveTextContent('CRM');
    cleanup();
    await visit('/apps/crm/showcase_task');
    expect(screen.getByTestId('shell-app-key')).toHaveTextContent(/^crm$/);
    expect(trigger()).toHaveTextContent('CRM');
    expect(menuLabels()).toEqual(['CRM tasks']);
  });
});
