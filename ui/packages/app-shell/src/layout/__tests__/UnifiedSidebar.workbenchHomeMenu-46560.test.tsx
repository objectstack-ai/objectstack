// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * UnifiedSidebar on the workbench, from 1024 px up: the home's left menu
 * (objectstack#46560). Pins the order (the console's three entries, the app's
 * own, the apps, All apps, Favorites), that the three survive an override that
 * drops them and a permission set that hides the workbench, the two counts, the
 * areas behind an app's arrow, and that a
 * narrower window keeps the menu it had.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
    language: 'en',
  }),
  useObjectLabel: () => ({
    objectLabel: ({ label, name }: { label?: string; name?: string }) => label || name,
    objectPluralLabel: ({ label, name }: { label?: string; name?: string }) => label || name,
    viewLabel: (_o: string, _v: string, fallback?: string) => fallback,
    dashboardLabel: ({ label }: { label?: string }) => label,
    appLabel: ({ label, name }: { label?: string; name?: string }) => label || name,
    appDescription: () => undefined,
  }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));

vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/permissions')>()),
  usePermissions: () => ({ can: () => true, hasCapabilities: () => true }),
}));

let metadataState: { apps: unknown[]; objects: unknown[] };
vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => metadataState,
}));

vi.mock('../../providers/ExpressionProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useExpressionContext: () => ({ evaluator: null }),
  evaluateVisibility: (expr: unknown) => expr !== false && expr !== 'false',
  evaluateNavigationVisibility: (expr: unknown) => expr !== false && expr !== 'false',
  useHasExpressionScope: () => true,
}));

vi.mock('../../utils', () => ({
  resolveKeyedI18nLabel: (label: unknown) => (typeof label === 'string' ? label : ''),
  matchAppBySegment: (apps: Array<{ name?: string }>, segment?: string) =>
    apps.find((a) => a?.name === segment),
  appRouteSegment: (app: { name?: string }) => app?.name,
  capitalizeFirst: (s: string) => s.charAt(0).toUpperCase() + s.slice(1),
}));

vi.mock('../../utils/getIcon', () => ({ getIcon: () => () => null }));
vi.mock('../../hooks/useRecentItems', () => ({ useRecentItems: () => ({ recentItems: [STARRED_DASHBOARD] }) }));
const STARRED_DASHBOARD = {
  id: 'dashboard:pipeline',
  type: 'dashboard',
  label: 'Pipeline board',
  href: '/apps/crm/dashboard/pipeline',
  favoritedAt: '2026-11-20T09:00:00.000Z',
};
/** A menu item starred in CRM: the workbench's Favorites list those (objectstack#47342). */
const STARRED_LEAD = {
  id: 'nav:crm:nav_lead',
  type: 'nav',
  app: 'crm',
  navId: 'nav_lead',
  pinned: true,
  label: 'stored label',
  href: '/apps/crm/lead',
  favoritedAt: '2026-11-20T09:00:00.000Z',
};
vi.mock('../../hooks/useFavorites', () => ({
  useFavorites: () => ({
    favorites: [STARRED_LEAD, STARRED_DASHBOARD],
    removeFavorite: vi.fn(),
    reorderFavorites: vi.fn(),
    refreshLabel: vi.fn(),
  }),
}));
vi.mock('../../hooks/useNavPins', () => ({
  useNavPins: () => ({ togglePin: vi.fn(), applyPins: (items: unknown) => items, pinnedIds: [], reorderPins: vi.fn() }),
}));
vi.mock('../../hooks/useNavActionDispatch', () => ({
  useNavActionDispatch: () => vi.fn(),
}));
vi.mock('../../context/NavigationContext', () => ({
  useNavigationContext: () => ({ context: 'app', currentAppName: 'crm' }),
}));
vi.mock('../ContextSelectors', () => ({
  useAppContextSelectors: () => ({ contextValues: {}, element: null }),
  contextSelectorQueryKey: (id: string) => (id === 'active_package' ? 'package' : id),
  STUDIO_PACKAGE_SELECTOR_ID: 'active_package',
}));
vi.mock('../LocalizedSidebarTrigger', () => ({
  LocalizedSidebarTrigger: () => null,
}));

const feeds = { unread: 0, approvals: 0, approvalsServed: true };
vi.mock('../../hooks/sharedUserFeeds', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useSharedInboxFeed: () => ({
    status: 'ready',
    value: Array.from({ length: feeds.unread }, (_, i) => ({ id: `n${i}`, title: `Message ${i}`, is_read: false })),
  }),
  useSharedPendingApprovalRequests: () => ({ status: 'ready', value: { total: feeds.approvals, requests: [] } }),
}));
vi.mock('../../hooks/useApprovalsServed', () => ({ useApprovalsServed: () => feeds.approvalsServed }));
/** The apps a permission set of the person hides. */
let hiddenApps: string[] = [];
/** The first answer that says so is still out. */
let launcherPending = false;
vi.mock('../../hooks/useLauncherApps', async (importOriginal) => {
  const shown = (apps: any[]) => (apps ?? []).filter((app) => !hiddenApps.includes(app.name));
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useServedApps: shown,
    useLauncherApps: (apps: any[]) => ({ apps: shown(apps), pending: launcherPending }),
  };
});
/** The way into Studio the gate answers, `null` for who may not customize. */
// The sidebar's source reaches these lazily; their load is paid at collection.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/spec/kernel';
import { SidebarProvider } from '@object-ui/components';
import { UnifiedSidebar } from '../UnifiedSidebar';
import { UserStateAdaptersProvider } from '../../context/UserStateAdapters';
import { SidebarSectionsProvider } from '../../context/SidebarSectionsProvider';

const HOME = { id: 'nav_workbench_home', type: 'component', label: 'Home', componentRef: 'workbench:home' };
const APPROVALS = { id: 'nav_workbench_approvals', type: 'component', label: 'Approvals', componentRef: 'approvals:inbox' };
const TASKS = { id: 'nav_workbench_tasks', type: 'object', label: 'Tasks', objectName: 'sys_task' };
const NOTICE = { id: 'notice', type: 'url', label: 'Notice', url: 'https://example.com' };
const object = (name: string) => ({ id: `nav_${name}`, type: 'object', label: name, objectName: name });

const workbench = (navigation: unknown[]) => ({
  name: 'workbench',
  label: 'Workbench',
  _packageId: 'com.objectstack.workbench',
  active: true,
  navigation,
});
const ERP = {
  name: 'erp',
  label: 'ERP',
  active: true,
  areas: [
    { id: 'sales', label: 'Sales', navigation: [object('order')] },
    { id: 'stock', label: 'Stock', navigation: [object('item')] },
  ],
};
const CRM = { name: 'crm', label: 'CRM', active: true, navigation: [object('lead')] };
const SETUP = { name: 'setup', label: 'Setup', _packageId: 'com.objectstack.setup', active: true, navigation: [] };

function LocationProbe() {
  return <output data-testid="location">{useLocation().pathname}</output>;
}

function setViewportWidth(width: number) {
  (window as unknown as { happyDOM: { setViewport: (v: { width: number; height: number }) => void } }).happyDOM.setViewport({
    width,
    height: 900,
  });
}

function renderHome(navigation: unknown[] = [HOME, APPROVALS, TASKS], home: Record<string, unknown> = {}) {
  metadataState = { apps: [{ ...workbench(navigation), ...home }, SETUP, ERP, CRM], objects: [] };
  return render(
    <MemoryRouter initialEntries={['/apps/workbench/component/workbench/home']}>
      <LocationProbe />
      <UserStateAdaptersProvider>
        <SidebarSectionsProvider>
          <SidebarProvider>
            <UnifiedSidebar activeAppName="workbench" railOverlay />
          </SidebarProvider>
        </SidebarSectionsProvider>
      </UserStateAdaptersProvider>
    </MemoryRouter>,
  );
}

/** The menu's links and the All apps button, in document order, by their text without a count. */
function menu(): string[] {
  const content = document.querySelector('[data-sidebar="content"]') as HTMLElement;
  return Array.from(content.querySelectorAll('a, [data-testid="sidebar-home-all-apps"]')).map((el) =>
    (el.querySelector('span:not([data-testid])')?.textContent || el.textContent || '').trim(),
  );
}

const entry = (name: RegExp) => screen.getByRole('link', { name });

beforeEach(() => {
  localStorage.clear();
  setViewportWidth(1440);
  Object.assign(feeds, { unread: 0, approvals: 0, approvalsServed: true });
  hiddenApps = [];
  launcherPending = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ headers: new Headers(), ok: true, status: 200, json: async () => ({ data: [] }) })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setViewportWidth(1024);
});

describe('the workbench home’s left menu (objectstack#46560)', () => {
  it('the fixed entries, the app’s own, the apps, All apps, then Favorites', () => {
    renderHome();
    expect(menu()).toEqual(['Home', 'Notifications', 'Approvals', 'Tasks', 'ERP', 'CRM', 'All apps', 'lead']);
  });

  it('every entry of the app’s default menu is drawn on a coloured tile', () => {
    renderHome([HOME, APPROVALS, TASKS, { id: 'nav_workbench_people', type: 'component', label: 'People', componentRef: 'workbench:people' }]);
    for (const name of [/^Home/, /Notifications/, /Approvals/, /Tasks/, /People/]) {
      expect(entry(name).querySelector('[data-object-icon-tile]')).not.toBeNull();
    }
  });

  it('the Apps heading folds the apps and opens them again', async () => {
    renderHome();
    const heading = screen.getByRole('button', { name: 'Apps' });
    expect(heading).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(heading);
    expect(menu()).toEqual(['Home', 'Notifications', 'Approvals', 'Tasks', 'lead']);
    await userEvent.click(heading);
    expect(menu()).toContain('ERP');
  });

  it('no Recent section: the home page lists the recent items', () => {
    renderHome();
    expect(screen.queryByText('Recent')).not.toBeInTheDocument();
  });

  it('the head is the deployment’s, not the app menu', () => {
    renderHome();
    expect(screen.getByTestId('sidebar-home-head')).toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-app-menu')).not.toBeInTheDocument();
  });

  it('an override that drops and reorders the entries leaves the fixed ones first and once', () => {
    renderHome([NOTICE, TASKS, HOME]);
    expect(menu().slice(0, 5)).toEqual(['Home', 'Notifications', 'Approvals', 'Notice', 'Tasks']);
  });

  it('a permission set that hides the workbench takes only the app’s own entries', () => {
    hiddenApps = ['workbench'];
    renderHome();
    expect(menu()).toEqual(['Home', 'Notifications', 'Approvals', 'ERP', 'CRM', 'All apps', 'lead']);
  });

  it('until the first answer says what a permission set hides, neither the app’s entries nor the apps are drawn', () => {
    launcherPending = true;
    renderHome();
    expect(menu()).toEqual(['Home', 'Notifications', 'Approvals', 'lead']);
  });

  it('an override with `active: false` does not take the home away', () => {
    renderHome(undefined, { active: false });
    expect(menu().slice(0, 4)).toEqual(['Home', 'Notifications', 'Approvals', 'Tasks']);
  });

  it('no Approvals where the deployment serves none', () => {
    feeds.approvalsServed = false;
    renderHome();
    expect(menu().slice(0, 3)).toEqual(['Home', 'Notifications', 'Tasks']);
  });

  it('each count sits on its own entry', () => {
    Object.assign(feeds, { unread: 4, approvals: 2 });
    renderHome();
    expect(entry(/Notifications/)).toHaveTextContent('4');
    expect(entry(/Approvals/)).toHaveTextContent('2');
    expect(entry(/^Home/)).not.toHaveTextContent(/\d/);
  });

  it('only an app with several areas has an arrow; closed until pressed, an area opens the app', async () => {
    const user = userEvent.setup();
    renderHome();
    expect(screen.queryByTestId('sidebar-home-app-toggle-crm')).not.toBeInTheDocument();
    const toggle = screen.getByTestId('sidebar-home-app-toggle-erp');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('sidebar-home-app-areas-erp')).not.toBeInTheDocument();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const areas = within(screen.getByTestId('sidebar-home-app-areas-erp')).getAllByRole('button');
    expect(areas.map((a) => a.textContent)).toEqual(['Sales', 'Stock']);
    await user.click(areas[1]);
    expect(screen.getByTestId('location')).toHaveTextContent('/apps/erp/item');
  });

  it('below 1024 px the menu stays the app’s own', () => {
    setViewportWidth(1023);
    renderHome();
    expect(menu()).toEqual(['Home', 'Approvals', 'Tasks', 'lead']);
    expect(screen.queryByTestId('sidebar-home-head')).not.toBeInTheDocument();
    expect(screen.getByText('Recent')).toBeInTheDocument();
  });
});
