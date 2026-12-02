// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39042 (epic objectstack#39050, row 0b): the Setup app's first
 * page draws its page alone. objectstack#36732 (item 5, option A) had put the
 * host's first-run checklist above that page through a slot; the product
 * owner asked for the checklist to live at the bottom of the sidebar only, so
 * the slot is gone and the page Setup's root lands on is drawn with nothing
 * above it, on any width.
 *
 * These cases drive the real `AppContent` over a served Setup app whose first
 * entry is `sys_user`: the root lands there and the route's page is the first
 * thing drawn in the content column. The sidebar entry that now carries the
 * checklist, and when it stays, are pinned in the console's
 * FirstRunChecklist tests.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
// The page reaches a dynamic `@objectstack/lint` import; its first load is paid
// here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { MePermissionsProvider, type MePermissionsResponse } from '@object-ui/permissions';
import { SchemaRendererContext } from '@object-ui/react';

// AGENTS.md §测试纪律 — the lazy page modules are stubbed so no unbounded
// `import()` races a bounded `findBy` window.
vi.mock('../../views/metadata-admin', () => ({
  MetadataDirectoryPage: () => <div data-testid="metadata-directory-page" />,
  MetadataResourceListPage: () => <div data-testid="metadata-resource-list-page" />,
  MetadataResourceEditPage: () => <div data-testid="metadata-resource-edit-page" />,
  MetadataResourceHistoryPage: () => <div data-testid="metadata-resource-history-page" />,
  MetadataDiagnosticsPage: () => <div data-testid="metadata-diagnostics-page" />,
}));

vi.mock('@object-ui/plugin-designer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-designer')>()),
  CreateAppPage: () => <div data-testid="create-app-page" />,
  EditAppPage: () => <div data-testid="edit-app-page" />,
  DashboardDesignPage: () => <div data-testid="dashboard-design-page" />,
}));

vi.mock('../../layout/ConsoleLayout', () => ({
  ConsoleLayout: ({ activeAppName, children }: { activeAppName?: string; children?: React.ReactNode }) => (
    <div data-testid="console-layout" data-active-app={activeAppName}>
      {children}
    </div>
  ),
}));
vi.mock('../../chrome/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('../../chrome/KeyboardShortcutsDialog', () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock('../../chrome/OnboardingWalkthrough', () => ({ OnboardingWalkthrough: () => null }));
vi.mock('../../views/ObjectView', () => ({
  ObjectView: () => <div data-testid="object-view" />,
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      String(options?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(options?.[name] ?? '')),
  }),
  useObjectLabel: () => ({
    objectLabel: ({ label }: { label?: string }) => label,
    objectPluralLabel: ({ label }: { label?: string }) => label,
    appLabel: ({ name, label }: { name: string; label?: string }) => label ?? name,
  }),
}));

// One auth value for every render, as the real provider memoises it:
// `AppContent` re-reads the auth config whenever `getAuthConfig`'s identity
// changes, so a fresh function per render re-renders it without end once
// anything re-renders it.
const authValue = {
  user: { id: 'u_1', name: 'Member', email: 'member@example.com', role: 'member' },
  getAuthConfig: async () => ({ features: {} }),
  activeOrganization: { id: 'org_1', name: 'Org' },
};
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => authValue,
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));

const dataSourceStub = {
  onConnectionStateChange: () => () => {},
  getConnectionState: () => 'connected',
};
vi.mock('../../providers/AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => dataSourceStub,
}));

/** The app list as the server hands it to this session. */
let metadataApps: unknown[] = [];
vi.mock('../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({
    apps: metadataApps,
    objects: [],
    loading: false,
    ensureType: undefined,
    error: null,
    refresh: vi.fn(async () => {}),
  }),
}));

const actionRunnerStub = { registerHandler: vi.fn(), getContext: () => ({}) };
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useActionRunner: () => ({ execute: vi.fn(), runner: actionRunnerStub }),
  useGlobalUndo: () => {},
  useMutationInvalidationBridge: () => {},
}));

import { AppContent } from '../AppContent';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="pathname">{location.pathname}</div>;
}

const EVERYTHING_READABLE = {
  authenticated: true,
  userId: 'u_1',
  tenantId: null,
  positions: [],
  hasAnyQueue: false,
  objectsUsingQueues: [],
  permissionSets: [],
  objects: { '*': { allowRead: true } },
  fields: {},
} as MePermissionsResponse;

function renderConsoleAt(initialUrl: string) {
  return render(
    <SchemaRendererContext.Provider value={{ dataSource: null, apiFetch: vi.fn() } as never}>
      <MePermissionsProvider initialPermissions={EVERYTHING_READABLE}>
        <MemoryRouter initialEntries={[initialUrl]}>
          <LocationProbe />
          <Routes>
            <Route path="/apps/:appName/*" element={<AppContent />} />
          </Routes>
        </MemoryRouter>
      </MePermissionsProvider>
    </SchemaRendererContext.Provider>,
  );
}

/**
 * What the content column draws before `page` in document order, the page's
 * own ancestors aside: every element that carries text or a test id.
 */
function drawnBefore(page: HTMLElement, column: HTMLElement): string[] {
  const drawn: string[] = [];
  for (const el of Array.from(column.querySelectorAll<HTMLElement>('*'))) {
    if (el === page) break;
    if (el.contains(page)) continue;
    const label = el.getAttribute('data-testid') ?? (el.textContent?.trim() || null);
    if (label) drawn.push(label);
  }
  return drawn;
}

const pathname = () => screen.getByTestId('pathname').textContent;
const entry = (id: string, objectName: string) => ({ id, type: 'object', objectName, label: objectName });

const SETUP = {
  name: 'setup',
  label: 'Setup',
  _packageId: 'com.objectstack.setup',
  navigation: [entry('nav_users', 'sys_user'), entry('nav_teams', 'sys_team')],
};

let restoreWidth: (() => void) | null = null;
function atWidth(width: number) {
  const before = window.innerWidth;
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  window.dispatchEvent(new Event('resize'));
  restoreWidth = () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: before });
    window.dispatchEvent(new Event('resize'));
  };
}

describe('objectstack#39042 — the Setup app\'s first page draws its page alone', () => {
  beforeEach(() => {
    metadataApps = [SETUP];
  });
  afterEach(() => {
    restoreWidth?.();
    restoreWidth = null;
  });

  it('the root lands on Setup\'s first page, and nothing is drawn above that page', async () => {
    atWidth(1280);
    renderConsoleAt('/apps/com.objectstack.setup');
    const page = await screen.findByTestId('object-view');
    expect(pathname()).toBe('/apps/com.objectstack.setup/sys_user');
    expect(drawnBefore(page, screen.getByTestId('console-layout'))).toEqual([]);
  });

  it('a direct visit to that page draws nothing above it either', async () => {
    atWidth(1280);
    renderConsoleAt('/apps/com.objectstack.setup/sys_user?palette=1');
    const page = await screen.findByTestId('object-view');
    expect(drawnBefore(page, screen.getByTestId('console-layout'))).toEqual([]);
  });

  it('on a phone the first page is drawn alone too', async () => {
    atWidth(375);
    renderConsoleAt('/apps/com.objectstack.setup/sys_user');
    const page = await screen.findByTestId('object-view');
    expect(drawnBefore(page, screen.getByTestId('console-layout'))).toEqual([]);
  });
});
