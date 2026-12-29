// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46560 — opening an app, from the app menu or from the home,
 * returns to the page last open in it. The real sidebar remembers, the real
 * menu and dock open, and a page that is gone is drawn by the real
 * `NotFoundState`.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';

// ---------------------------------------------------------------------------
// Mocks — providers and console-only chrome.
// ---------------------------------------------------------------------------

// Partial mock: @object-ui/components also imports from @object-ui/i18n
// (createSafeTranslation), so the rest of the module must stay real.
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key).replace('{{app}}', String(options?.app)).replace('{{page}}', String(options?.page)),
  }),
  useObjectLabel: () => ({
    objectLabel: ({ label }: { label?: string }) => label,
    viewLabel: (_o: string, _v: string, fallback?: string) => fallback,
    dashboardLabel: ({ label }: { label?: string }) => label,
  }),
}));

// Mutable: another person, or another organization, in the same browser.
let viewer: { user: { id: string } | null; activeOrganization: null };
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => viewer,
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));

// Mutable permission state — swapped per test, re-read on every render.
let permissionsState: {
  can: (objectName: string, action: string) => boolean;
  hasCapabilities: (caps: string[]) => boolean;
};
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => permissionsState,
  };
});

let metadataState: { apps: unknown[]; objects: unknown[] };
vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => metadataState,
}));

vi.mock('../../providers/ExpressionProvider', () => ({
  useExpressionContext: () => ({ evaluator: null }),
  // Mirrors the real evaluateVisibility's literal handling — enough for
  // fixtures gating with `visible: false`.
  evaluateVisibility: (expr: unknown) => expr !== false && expr !== 'false',
  evaluateNavigationVisibility: (expr: unknown) => expr !== false && expr !== 'false',
  useHasExpressionScope: () => true,
}));

vi.mock('../../utils', async () => {
  const { matchAppBySegment, appRouteSegment } = await import('../../utils/appRoute');
  return {
    resolveKeyedI18nLabel: (label: unknown) => (typeof label === 'string' ? label : ''),
    matchAppBySegment,
    appRouteSegment,
  };
});

// Lazy lucide DynamicIcon would suspend mid-test; a null icon is enough here.
vi.mock('../../utils/getIcon', () => ({ getIcon: () => () => null }));

vi.mock('../../hooks/useRecentItems', () => ({ useRecentItems: () => ({ recentItems: [] }) }));
vi.mock('../../hooks/useFavorites', () => ({
  useFavorites: () => ({ favorites: [], removeFavorite: vi.fn() }),
}));
vi.mock('../../hooks/useNavPins', () => ({
  useNavPins: () => ({ togglePin: vi.fn(), applyPins: (items: unknown) => items }),
}));
const dispatchNavAction = vi.fn();
vi.mock('../../hooks/useNavActionDispatch', () => ({
  useNavActionDispatch: () => dispatchNavAction,
}));
vi.mock('../../context/NavigationContext', async () => {
  const { useLocation: useRoute } = await import('react-router-dom');
  return {
    useNavigationContext: () => ({ context: 'app', currentAppName: useRoute().pathname.split('/')[2] }),
  };
});
// The sidebar also imports the per-selector scope-key derivation (#3500) to
// build Studio's home link; keep those exports on the mock or the module is
// missing them at import time.
vi.mock('../ContextSelectors', () => ({
  useAppContextSelectors: () => ({ contextValues: {}, element: null }),
  contextSelectorQueryKey: (id: string) => (id === 'active_package' ? 'package' : id),
  STUDIO_PACKAGE_SELECTOR_ID: 'active_package',
}));
vi.mock('../LocalizedSidebarTrigger', () => ({
  LocalizedSidebarTrigger: () => null,
}));

// The app menu's own neighbours: none of them is this file's subject.
vi.mock('../../hooks/useLauncherApps', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useLauncherApps: (apps: unknown[]) => ({ apps }) }));
vi.mock('../../hooks/useAddAppEntries', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAddAppEntries: () => [],
  useMayAddApp: () => false,
}));
vi.mock('../designMode', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useDesignModeActive: () => false,
}));
vi.mock('../../hooks/useStudioDesignGate', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useStudioEntryGate: () => null,
}));
vi.mock('../ShellPageActions', () => ({ useAppStudioEntry: () => ({ entry: null }) }));
vi.mock('../InboxBell', () => ({ InboxBell: () => null }));
vi.mock('../AccountMenu', () => ({ AccountMenu: () => null }));

// The sidebar's module graph loads these on first use; pay that during
// collection, not inside a case.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/spec/kernel';
import { ActiveOrganizationStorage } from '@object-ui/auth';
import { SidebarProvider } from '@object-ui/components';
import { AdapterCtx } from '@object-ui/react';
import { NotFoundState } from '../../components/NotFoundState';
import { registerUnsavedEdits } from '../../chrome/unsavedEdits';
import { WorkbenchAppDock } from '../../console/workbench/WorkbenchAppDock';
import { rememberArea } from '../areaPages';
import { SIDEBAR_AREA_STATE } from '../sidebarAreaElection';
import { UnifiedSidebar } from '../UnifiedSidebar';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const entry = (id: string, objectName: string, extra: object = {}) => ({ id, type: 'object', label: `${id} entry`, objectName, ...extra });

const erp = {
  name: 'crm',
  label: 'Northwind',
  active: true,
  areas: [
    { id: 'sales', label: 'Sales', navigation: [entry('orders', 'order'), entry('customers', 'customer')] },
    { id: 'stock', label: 'Stock', navigation: [entry('movements', 'movement')] },
  ],
};
const workshop = {
  name: 'workshop',
  label: 'Workshop',
  active: true,
  areas: [{ id: 'one', label: 'Only One', navigation: [entry('work', 'work_order'), entry('plans', 'plan')] }],
};
const expenses = {
  name: 'expenses',
  label: 'Expenses',
  active: true,
  navigation: [entry('claims', 'expense'), entry('trips', 'trip'), { id: 'figures', type: 'dashboard', label: 'Figures', dashboardName: 'figures' }],
};
const workbench = {
  name: 'workbench',
  label: 'Workbench',
  active: true,
  _packageId: 'com.objectstack.workbench',
  navigation: [entry('tasks', 'sys_task')],
};
const every = [erp, workshop, expenses, workbench];

const page: { path: string; state: unknown; navigate: NavigateFunction | null } = { path: '', state: null, navigate: null };
function PageProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  React.useEffect(() => {
    page.path = `${location.pathname}${location.search}`;
    page.state = location.state;
    page.navigate = navigate;
  });
  return null;
}

/** Records and dashboards that a page would answer "not found" for. */
let missing: string[];
function Page() {
  const { pathname } = useLocation();
  return missing.includes(pathname) ? <NotFoundState title="Gone" description="No such page" actions={[]} testId="gone" /> : <p>content</p>;
}

/** The console as far as this subject goes: the sidebar of the app the address names, or the home, and a page. */
function Shell() {
  const { pathname } = useLocation();
  const name = pathname.split('/')[2] ?? '';
  return (
    <>
      <PageProbe />
      {name === '' ? (
        <WorkbenchAppDock launcherApps={every} routeApps={every} />
      ) : (
        <SidebarProvider>
          <UnifiedSidebar activeAppName={name} onAppChange={(to) => void page.navigate!(`/apps/${to}`)} railOverlay />
        </SidebarProvider>
      )}
      <Routes>
        <Route path="*" element={<Page />} />
      </Routes>
    </>
  );
}

const findOne = vi.fn();
const tree = (path: string) => (
  <AdapterCtx.Provider value={{ findOne } as never}>
    <MemoryRouter initialEntries={[path]}>
      <Shell />
    </MemoryRouter>
  </AdapterCtx.Provider>
);
const open = (path: string, apps: unknown[] = every) => {
  metadataState = { apps, objects: [] };
  return render(tree(path));
};
const go = (path: string) => act(() => void page.navigate!(path));
const openMenu = () => fireEvent.keyDown(screen.getByTestId('sidebar-app-menu-trigger'), { key: 'Enter' });
const row = (label: string) =>
  within(screen.getByTestId('sidebar-app-menu')).getByRole('menuitem', { name: new RegExp(`^${label}`) });
const lastPageOf = (label: string) => within(row(label)).queryByTestId('sidebar-app-menu-last-page')?.textContent ?? null;
const switchTo = (label: string) => {
  openMenu();
  act(() => void fireEvent.click(row(label)));
};
const ada = { userId: 'ada', orgId: null };

beforeEach(() => {
  permissionsState = { can: () => true, hasCapabilities: () => true };
  viewer = { user: { id: 'ada' }, activeOrganization: null };
  missing = [];
  localStorage.clear();
  findOne.mockReset();
});

describe('switching to another app', () => {
  it('opens the page last open there, with areas, with one, and with none', () => {
    open('/apps/crm/customer');
    go('/apps/workshop/plan');
    go('/apps/expenses/trip');
    switchTo('Northwind');
    expect(page.path).toBe('/apps/crm/customer');
    switchTo('Workshop');
    expect(page.path).toBe('/apps/workshop/plan');
    switchTo('Expenses');
    expect(page.path).toBe('/apps/expenses/trip');
  });

  it('opens an app nobody has been in on its own address', () => {
    open('/apps/crm/customer');
    switchTo('Expenses');
    expect(page.path).toBe('/apps/expenses');
  });

  it('opens a record again, without asking about it first', () => {
    open('/apps/expenses/trip/record/7');
    go('/apps/crm/order');
    switchTo('Expenses');
    expect(page.path).toBe('/apps/expenses/trip/record/7');
    expect(findOne).not.toHaveBeenCalled();
  });

  it('keeps the filters of a list, which are its address, and not what lay over the page', () => {
    open('/apps/expenses/trip?filter%5Bstage%5D=open&recordId=7');
    go('/apps/crm/order');
    switchTo('Expenses');
    expect(page.path).toBe('/apps/expenses/trip?filter%5Bstage%5D=open');
  });

  it('never goes back to a form', () => {
    open('/apps/expenses/trip');
    go('/apps/expenses/trip/new');
    go('/apps/crm/order');
    switchTo('Expenses');
    expect(page.path).toBe('/apps/expenses/trip');
  });

  it('opens the workbench, where the menu lists it, on its own address', () => {
    (window as any).happyDOM.setViewport({ width: 1000, height: 900 });
    open('/apps/com.objectstack.workbench/sys_task');
    expect(localStorage).toHaveLength(0);
    rememberArea(ada, 'com.objectstack.workbench', 'platform:menu', '/sys_task');
    go('/apps/crm/order');
    openMenu();
    expect(lastPageOf('Workbench')).toBeNull();
    act(() => void fireEvent.click(row('Workbench')));
    expect(page.path).toBe('/apps/com.objectstack.workbench');
    (window as any).happyDOM.setViewport({ width: 1024, height: 768 });
  });

  it('asks about unsaved edits, and stays when the person does', () => {
    const ask = vi.fn(() => false);
    vi.stubGlobal('confirm', ask);
    open('/apps/expenses/trip');
    go('/apps/crm/order');
    const release = registerUnsavedEdits('Lose them?');
    try {
      switchTo('Expenses');
      expect(ask).toHaveBeenCalledWith('Lose them?');
      expect(page.path).toBe('/apps/crm/order');
    } finally {
      release();
      vi.unstubAllGlobals();
    }
  });
});

describe('the row of another app', () => {
  it('names the entry whose page it opens, and nothing of the page itself', () => {
    open('/apps/expenses/trip/record/7');
    go('/apps/workshop');
    go('/apps/crm/order');
    openMenu();
    expect(lastPageOf('Expenses')).toBe('Last at “trips entry”');
    expect(lastPageOf('Workshop')).toBeNull();
    expect(lastPageOf('Northwind')).toBeNull();
  });
});

describe('a page the menu holds no more', () => {
  it('opens the landing, and is not named', () => {
    open('/apps/expenses/trip');
    go('/apps/crm/order');
    permissionsState = { can: (name) => name !== 'trip', hasCapabilities: () => true };
    openMenu();
    expect(lastPageOf('Expenses')).toBeNull();
    act(() => void fireEvent.click(row('Expenses')));
    expect(page.path).toBe('/apps/expenses');
  });

  it.each([
    ['a page of an area that is gone', '/invoice'],
    ['an area that is gone, with no page', null],
  ])('opens the landing for %s', (_what, last) => {
    rememberArea(ada, 'crm', 'retired', last);
    open('/apps/expenses/trip');
    switchTo('Northwind');
    expect(page.path).toBe('/apps/crm');
  });

  it('opens the landing when its area is closed to the person now', () => {
    open('/apps/crm/movement');
    go('/apps/expenses/trip');
    permissionsState = { can: (name) => name !== 'movement', hasCapabilities: () => true };
    openMenu();
    expect(lastPageOf('Northwind')).toBeNull();
    act(() => void fireEvent.click(row('Northwind')));
    expect(page.path).toBe('/apps/crm');
  });
});

describe('a page whose entry moved', () => {
  it('opens in the area that holds it now', () => {
    const view = open('/apps/crm/customer');
    view.unmount();
    const [sales, stock] = erp.areas;
    const moved = {
      ...erp,
      areas: [
        { ...sales, navigation: [sales!.navigation[0]] },
        { ...stock, navigation: [...stock!.navigation, sales!.navigation[1]] },
      ],
    };
    open('/apps/expenses/trip', [moved, workshop, expenses, workbench]);
    switchTo('Northwind');
    expect(page.path).toBe('/apps/crm/customer');
    expect(page.state).toMatchObject({ [SIDEBAR_AREA_STATE]: 'stock' });
  });

  it('opens in the area with the entry of that very page, not the first that lists its object', () => {
    const urgent = { ...entry('urgent', 'order'), viewName: 'urgent' };
    const [sales, stock] = erp.areas;
    rememberArea(ada, 'crm', 'retired', '/order/view/urgent');
    open('/apps/expenses/trip', [{ ...erp, areas: [sales, { ...stock, navigation: [...stock!.navigation, urgent] }] }, expenses]);
    switchTo('Northwind');
    expect(page.path).toBe('/apps/crm/order/view/urgent');
    expect(page.state).toMatchObject({ [SIDEBAR_AREA_STATE]: 'stock' });
  });

  it('opens in an app that got areas since', () => {
    const view = open('/apps/expenses/trip');
    view.unmount();
    const { navigation, ...bare } = expenses;
    open('/apps/crm/order', [erp, { ...bare, areas: [{ id: 'all', label: 'All', navigation }] }]);
    switchTo('Expenses');
    expect(page.path).toBe('/apps/expenses/trip');
  });
});

describe('a page that only itself knows to be gone', () => {
  const record = '/apps/expenses/trip/record/7';

  it('opens the landing in its place, without an error page, from the menu and from the home', () => {
    open(record);
    go('/apps/crm/order');
    missing = [record];
    switchTo('Expenses');
    expect(page.path).toBe('/apps/expenses');
    expect(screen.queryByTestId('gone')).not.toBeInTheDocument();
    // The landing takes its place in the history: back leads to where the person came from.
    act(() => void page.navigate!(-1));
    expect(page.path).toBe('/apps/crm/order');

    go('/home');
    act(() => void fireEvent.click(screen.getByRole('link', { name: /Expenses/ })));
    expect(page.path).toBe('/apps/expenses');
  });

  it('keeps its answer for a person who followed a link to it', () => {
    missing = [record];
    open(record);
    expect(page.path).toBe(record);
    expect(screen.getByTestId('gone')).toBeInTheDocument();
  });
});

describe("the home's app row", () => {
  it('opens the page last open in the app, and the landing of an app nobody has been in', () => {
    open('/apps/expenses/trip');
    go('/home');
    expect(screen.getByRole('link', { name: /Workshop/ })).toHaveAttribute('href', '/apps/workshop');
    act(() => void fireEvent.click(screen.getByRole('link', { name: /Expenses/ })));
    expect(page.path).toBe('/apps/expenses/trip');
  });
});

describe('somebody else in this browser', () => {
  it.each([
    ['another person', 'bob', 'org_1'],
    ['another organization', 'ada', 'org_2'],
    ['nobody signed in', null, null],
  ])('%s gets no page of this person', (_who, userId, orgId) => {
    ActiveOrganizationStorage.set('org_1');
    const view = open('/apps/expenses/trip');
    go('/apps/crm/order');
    view.unmount();
    viewer = { user: userId === null ? null : { id: userId }, activeOrganization: null };
    if (orgId === null) ActiveOrganizationStorage.clear();
    else ActiveOrganizationStorage.set(orgId);
    open('/apps/crm/order');
    openMenu();
    expect(lastPageOf('Expenses')).toBeNull();
    act(() => void fireEvent.click(row('Expenses')));
    expect(page.path).toBe('/apps/expenses');
  });
});
