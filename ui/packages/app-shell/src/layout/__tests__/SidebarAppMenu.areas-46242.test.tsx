// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46242 — the app menu shows an app's areas under its name, and
 * the console's sidebar lists them no more. The real sidebar draws the real
 * menu over the real primitives, so what is pressed, focused and announced
 * here is what a reader gets.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, act, within, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import type { NavigationArea } from '@object-ui/types';

// ---------------------------------------------------------------------------
// Mocks — providers and console-only chrome.
// ---------------------------------------------------------------------------

// Partial mock: @object-ui/components also imports from @object-ui/i18n
// (createSafeTranslation), so the rest of the module must stay real.
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key).replace('{{app}}', String(options?.app)),
  }),
  useObjectLabel: () => ({
    objectLabel: ({ label }: { label?: string }) => label,
    viewLabel: (_o: string, _v: string, fallback?: string) => fallback,
    dashboardLabel: ({ label }: { label?: string }) => label,
  }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'ada' }, activeOrganization: null }),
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

vi.mock('../../utils', () => ({
  resolveKeyedI18nLabel: (label: unknown) => (typeof label === 'string' ? label : ''),
  matchAppBySegment: (apps: Array<{ name?: string }>, segment?: string) =>
    apps.find((a) => a?.name === segment),
  appRouteSegment: (app: { name?: string }) => app?.name,
}));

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
vi.mock('../../context/NavigationContext', () => ({
  useNavigationContext: () => ({ context: 'app', currentAppName: 'crm' }),
}));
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
let designing = false;
vi.mock('../designMode', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useDesignModeActive: () => designing,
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
import { SidebarProvider } from '@object-ui/components';
import { AdapterCtx } from '@object-ui/react';
import { registerUnsavedEdits } from '../../chrome/unsavedEdits';
import { readAreaMemory, rememberArea } from '../areaPages';
import { UnifiedSidebar } from '../UnifiedSidebar';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const entry = (id: string, objectName: string, extra: object = {}) => ({ id, type: 'object', label: `${id} entry`, objectName, ...extra });
const area = (id: string, label: string, ...navigation: object[]) => ({ id, label, navigation }) as NavigationArea;

const erp = {
  name: 'crm',
  label: 'Northwind',
  active: true,
  areas: [
    area('home', 'Home', entry('mine', 'inspection', { visible: false }), entry('todo', 'task')),
    area('sales', 'Sales', entry('orders', 'order'), entry('customers', 'customer')),
    area('buying', 'Purchasing', entry('purchases', 'purchase')),
    area('stock', 'Stock', entry('movements', 'movement'), entry('stock_customers', 'customer')),
    area('making', 'Making', entry('work', 'work_order')),
    area('quality', 'Quality', entry('inspections', 'inspection')),
    area('closed', 'Never Shown', entry('never', 'plan', { visible: false })),
  ],
};
const service = {
  name: 'service',
  label: 'Customers',
  active: true,
  areas: [area('leads', 'Leads', entry('lead', 'lead')), area('tickets', 'Tickets', entry('ticket', 'ticket'))],
};
const workshop = {
  name: 'workshop',
  label: 'Workshop',
  active: true,
  areas: [area('one', 'Only One', entry('w', 'work_order')), area('gone', 'Not Here', entry('x', 'plan', { visible: false }))],
};
const expenses = { name: 'expenses', label: 'Expenses', active: true, navigation: [entry('expense', 'expense')] };

const page: { path: string; navigate: NavigateFunction | null } = { path: '', navigate: null };
function PageProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  React.useEffect(() => {
    page.path = `${location.pathname}${location.search}`;
    page.navigate = navigate;
  });
  return null;
}

const findOne = vi.fn();
const onAppChange = vi.fn();

function open(path: string, apps: unknown[] = [erp, service, workshop, expenses]) {
  metadataState = { apps, objects: [] };
  return render(tree(path));
}

function tree(path: string) {
  return (
    <AdapterCtx.Provider value={{ findOne } as never}>
      <MemoryRouter initialEntries={[path]}>
        <PageProbe />
        <SidebarProvider>
          <UnifiedSidebar activeAppName="crm" onAppChange={onAppChange} railOverlay />
        </SidebarProvider>
        <button type="button">page button</button>
        <input aria-label="page field" />
      </MemoryRouter>
    </AdapterCtx.Provider>
  );
}

const go = (path: string) => act(() => void page.navigate!(path));
const head = () => screen.getByTestId('sidebar-app-menu-trigger');
const menu = () => screen.getByTestId('sidebar-app-menu');
const openMenu = () => fireEvent.keyDown(head(), { key: 'Enter' });
const areaTile = (label: string) => within(menu()).getByRole('menuitem', { name: label });
const press = async (label: string) => {
  openMenu();
  await act(async () => void fireEvent.click(areaTile(label)));
};
const key = (name: string) => fireEvent.keyDown(document.activeElement!, { key: name });

beforeEach(() => {
  permissionsState = { can: () => true, hasCapabilities: () => true };
  localStorage.clear();
  designing = false;
  findOne.mockReset();
  onAppChange.mockReset();
});

describe('the first row and the menu', () => {
  it('names the app and the area of the page, and the sidebar lists no areas', () => {
    open('/apps/crm/order');
    expect(head()).toHaveAttribute('title', 'Northwind / Sales');
    expect(screen.queryByText('Purchasing')).not.toBeInTheDocument();
    go('/apps/crm/movement');
    expect(head()).toHaveAttribute('title', 'Northwind / Stock');
  });

  it("shows the open app's visible areas with the current one marked, and other apps closed", () => {
    open('/apps/crm/order');
    openMenu();
    const grid = within(menu()).getByRole('group', { name: 'Areas of Northwind' });
    expect(within(grid).getAllByRole('menuitem').map((tile) => tile.textContent)).toEqual([
      'Home', 'Sales', 'Purchasing', 'Stock', 'Making', 'Quality',
    ]);
    expect(areaTile('Sales')).toHaveAttribute('aria-current', 'true');
    expect(within(menu()).queryByRole('menuitem', { name: 'Leads' })).not.toBeInTheDocument();
  });

  it('opens and closes an area list in place, and says which it is', () => {
    open('/apps/crm/order');
    openMenu();
    const arrow = () => within(menu()).getByRole('menuitem', { name: 'Areas of Customers' });
    expect(arrow()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(arrow());
    expect(arrow()).toHaveAttribute('aria-expanded', 'true');
    expect(areaTile('Leads')).toBeInTheDocument();
    expect(areaTile('Sales')).toBeInTheDocument();
    fireEvent.click(arrow());
    expect(within(menu()).queryByRole('menuitem', { name: 'Leads' })).not.toBeInTheDocument();
  });

  it('draws an app with one visible area, or none, as an ordinary row', () => {
    open('/apps/crm/order');
    openMenu();
    for (const name of ['Workshop', 'Expenses']) {
      expect(within(menu()).getByRole('menuitem', { name })).toBeInTheDocument();
      expect(within(menu()).queryByRole('menuitem', { name: `Areas of ${name}` })).not.toBeInTheDocument();
    }
  });

  it('gives a person who sees one area no slash, arrow or grid', () => {
    permissionsState = { can: (name) => name === 'order', hasCapabilities: () => true };
    open('/apps/crm/order', [erp, expenses]);
    expect(head().textContent).toBe('Northwind');
    openMenu();
    expect(within(menu()).getAllByRole('menuitem').map((row) => row.textContent)).toEqual(['Northwind', 'Expenses']);
  });

  it('keeps the list in the sidebar of a host that draws no app menu', () => {
    metadataState = { apps: [erp], objects: [] };
    render(
      <MemoryRouter initialEntries={['/apps/crm/order']}>
        <SidebarProvider>
          <UnifiedSidebar activeAppName="crm" />
        </SidebarProvider>
      </MemoryRouter>,
    );
    expect(screen.getByText('Purchasing')).toBeInTheDocument();
  });
});

describe('what the top-level navigation of an app with areas holds (objectstack#46266)', () => {
  // As the server answers it: entries of other packages fold into `navigation`, a group they bring along with them.
  const added = [
    entry('visits', 'visit'),
    { id: 'reports', type: 'group', label: 'Reports', children: [entry('surveys', 'survey')] },
  ];
  const extended = { ...erp, navigation: added };
  const tiles = (name: string) =>
    within(within(menu()).getByRole('group', { name })).getAllByRole('menuitem').map((tile) => tile.textContent);

  it('is one more area at the end, Other, and holds every one of its entries', async () => {
    open('/apps/crm/order', [extended]);
    openMenu();
    expect(tiles('Areas of Northwind')).toEqual(['Home', 'Sales', 'Purchasing', 'Stock', 'Making', 'Quality', 'Other']);
    await act(async () => void fireEvent.click(areaTile('Other')));
    expect(page.path).toBe('/apps/crm/visit');
    expect(head()).toHaveAttribute('title', 'Northwind / Other');
    expect(screen.getByRole('link', { name: 'visits entry' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reports/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'orders entry' })).not.toBeInTheDocument();
  });

  it('shows Other on a page of one of them, and the declared area on a page both hold', () => {
    const both = [{ ...extended, navigation: [...added, entry('orders_too', 'order')] }];
    const first = open('/apps/crm/survey', both);
    expect(head()).toHaveAttribute('title', 'Northwind / Other');
    first.unmount();
    open('/apps/crm/order', both);
    expect(head()).toHaveAttribute('title', 'Northwind / Sales');
  });

  it('is no area for a person who may open none of them', () => {
    permissionsState = { can: (name) => !['visit', 'survey'].includes(name), hasCapabilities: () => true };
    open('/apps/crm/order', [extended]);
    openMenu();
    expect(tiles('Areas of Northwind')).not.toContain('Other');
  });

  it('is offered for an app that is not open, one with a single declared area included', () => {
    open('/apps/crm/order', [erp, { ...workshop, navigation: added }]);
    openMenu();
    fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Areas of Workshop' }));
    expect(tiles('Areas of Workshop')).toEqual(['Only One', 'Other']);
  });

  it('is on the app root only after the declared areas, and an app without areas gets none', () => {
    open('/apps/crm', [extended, expenses]);
    expect(head()).toHaveAttribute('title', 'Northwind / Home');
    openMenu();
    expect(within(menu()).queryByRole('menuitem', { name: 'Areas of Expenses' })).not.toBeInTheDocument();
  });

  it('is named in the sidebar of a host that draws no app menu', () => {
    metadataState = { apps: [extended], objects: [] };
    render(
      <MemoryRouter initialEntries={['/apps/crm/order']}>
        <SidebarProvider>
          <UnifiedSidebar activeAppName="crm" />
        </SidebarProvider>
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: 'Other' })).toBeInTheDocument();
  });
});

describe('the search', () => {
  const more = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((n) => ({ ...expenses, name: `x_${n}`, label: `Extra ${n}` }));
  it('finds areas by name and shows each with its app', () => {
    open('/apps/crm/order', [erp, service, ...more]);
    openMenu();
    fireEvent.change(screen.getByTestId('sidebar-app-menu-search'), { target: { value: 'ticK' } });
    expect(within(menu()).getByRole('menuitem', { name: 'Customers' })).toBeInTheDocument();
    expect(areaTile('Tickets')).toBeInTheDocument();
    expect(within(menu()).queryByRole('menuitem', { name: 'Leads' })).not.toBeInTheDocument();
    expect(within(menu()).queryByRole('menuitem', { name: 'Northwind' })).not.toBeInTheDocument();
  });
});

describe("the app's root, a phone's home", () => {
  const landing = [{ item: 'purchases', visible: 'false' }, { item: 'work', visible: 'true' }];
  it('shows the area of the landing that holds for the person, by any address of the app', () => {
    open('/apps/crm', [{ ...erp, landing }]);
    expect(head()).toHaveAttribute('title', 'Northwind / Making');
  });
  it('shows the area last used in this browser first', () => {
    rememberArea({ userId: 'ada', orgId: null }, 'crm', 'stock', null);
    open('/apps/crm', [{ ...erp, landing }]);
    expect(head()).toHaveAttribute('title', 'Northwind / Stock');
  });
  it('shows the first visible area when neither says', () => {
    open('/apps/crm', [erp]);
    expect(head()).toHaveAttribute('title', 'Northwind / Home');
  });
});

describe('going to an area', () => {
  it('opens its first entry, then the page left open there', async () => {
    open('/apps/crm/customer');
    await press('Stock');
    // Both areas hold the customers; Stock was never used, so it opens on its own first entry.
    expect(page.path).toBe('/apps/crm/movement');
    await press('Sales');
    expect(page.path).toBe('/apps/crm/customer');
    expect(head()).toHaveAttribute('title', 'Northwind / Sales');
  });

  it('shows the pressed area on a page that another area holds too', async () => {
    open('/apps/crm/movement');
    await press('Stock');
    go('/apps/crm/customer');
    expect(head()).toHaveAttribute('title', 'Northwind / Stock');
    await press('Sales');
    expect(page.path).toBe('/apps/crm/order');
    await press('Stock');
    expect(page.path).toBe('/apps/crm/customer');
    expect(head()).toHaveAttribute('title', 'Northwind / Stock');
  });

  it('gives a page to the area whose entry the person sees', () => {
    open('/apps/crm/inspection');
    expect(head()).toHaveAttribute('title', 'Northwind / Quality');
  });

  it('opens the record left open when it can still be read, and the first entry when it cannot', async () => {
    open('/apps/crm/order/record/7');
    await press('Stock');
    findOne.mockResolvedValueOnce({ id: '7' });
    await press('Sales');
    await waitFor(() => expect(page.path).toBe('/apps/crm/order/record/7'));
    for (const answer of [() => Promise.resolve(null), () => Promise.reject({ statusCode: 403 })]) {
      go('/apps/crm/order/record/7');
      await press('Stock');
      findOne.mockImplementationOnce(answer);
      await press('Sales');
      await waitFor(() => expect(page.path).toBe('/apps/crm/order'));
    }
  });

  it('drops an answer that comes after the person went elsewhere', async () => {
    open('/apps/crm/order/record/7');
    await press('Stock');
    let answer!: (record: unknown) => void;
    findOne.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await press('Sales');
    go('/apps/crm/purchase');
    await act(async () => answer({ id: '7' }));
    expect(page.path).toBe('/apps/crm/purchase');
  });

  it('drops an answer that comes after the sidebar has gone', async () => {
    const withSidebar = (sidebar: boolean) => (
      <AdapterCtx.Provider value={{ findOne } as never}>
        <MemoryRouter initialEntries={['/apps/crm/order/record/7']}>
          <PageProbe />
          <SidebarProvider>
            {sidebar && <UnifiedSidebar activeAppName="crm" onAppChange={onAppChange} railOverlay />}
          </SidebarProvider>
        </MemoryRouter>
      </AdapterCtx.Provider>
    );
    metadataState = { apps: [erp], objects: [] };
    const view = render(withSidebar(true));
    await press('Stock');
    let answer!: (record: unknown) => void;
    findOne.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await press('Sales');
    view.rerender(withSidebar(false));
    await act(async () => answer({ id: '7' }));
    expect(page.path).toBe('/apps/crm/movement');
  });

  it('opens the page itself when the answer about its record is long in coming', async () => {
    open('/apps/crm/order/record/7');
    await press('Stock');
    findOne.mockReturnValueOnce(new Promise(() => {}));
    await press('Sales');
    expect(page.path).toBe('/apps/crm/movement');
    await waitFor(() => expect(page.path).toBe('/apps/crm/order/record/7'), { timeout: 2000 });
  });

  it('knows the page of an entry whose url names its app by another segment, in every app', async () => {
    const packaged = {
      ...service,
      _packageId: 'com.example.service',
      areas: [service.areas[0], area('desk', 'Desk', { id: 'board', type: 'url', label: 'Board', url: '/apps/service/page/board' })],
    };
    open('/apps/crm/order', [erp, packaged]);
    openMenu();
    fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Areas of Customers' }));
    await act(async () => void fireEvent.click(areaTile('Desk')));
    expect(page.path).toBe('/apps/com.example.service/page/board');
  });

  it('opens the first entry when the stored address is broken', async () => {
    rememberArea({ userId: 'ada', orgId: null }, 'crm', 'sales', '/order/view/%zz');
    open('/apps/crm/movement');
    await press('Sales');
    expect(page.path).toBe('/apps/crm/order');
  });

  it('asks about unsaved edits only where the page it opens would drop them', async () => {
    const ask = vi.fn(() => false);
    vi.stubGlobal('confirm', ask);
    const release = registerUnsavedEdits('Lose them?', { keeps: (url) => url.pathname.startsWith('/apps/crm/') });
    try {
      open('/apps/crm/order');
      await press('Stock');
      expect(ask).not.toHaveBeenCalled();
      expect(page.path).toBe('/apps/crm/movement');
      openMenu();
      fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Areas of Customers' }));
      await act(async () => void fireEvent.click(areaTile('Tickets')));
      expect(ask).toHaveBeenCalledWith('Lose them?');
      expect(page.path).toBe('/apps/crm/movement');
    } finally {
      release();
      vi.unstubAllGlobals();
    }
  });

  it('follows the page to its area when its entry is only judged after the page has opened', () => {
    permissionsState = { can: (name) => name !== 'customer', hasCapabilities: () => true };
    const view = open('/apps/crm/customer');
    expect(head()).toHaveAttribute('title', 'Northwind / Home');
    permissionsState = { can: () => true, hasCapabilities: () => true };
    view.rerender(tree('/apps/crm/customer'));
    expect(head()).toHaveAttribute('title', 'Northwind / Sales');
  });

  it('opens the first entry when the stored page is no entry the person sees', async () => {
    open('/apps/crm/customer');
    await press('Stock');
    permissionsState = { can: (name) => name !== 'customer', hasCapabilities: () => true };
    go('/apps/crm/movement');
    await press('Sales');
    expect(page.path).toBe('/apps/crm/order');
  });

  it('opens another app in the area last used there, and as before when none is', async () => {
    open('/apps/crm/order');
    openMenu();
    fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Customers' }));
    expect(onAppChange).toHaveBeenCalledWith('service');
    onAppChange.mockReset();
    openMenu();
    fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Areas of Customers' }));
    await act(async () => void fireEvent.click(areaTile('Tickets')));
    expect(page.path).toBe('/apps/service/ticket');
  });
});

describe('going to an area with an entry for the docs, after they were read (objectstack#48607)', () => {
  const withDocs = {
    ...erp,
    areas: erp.areas.map((each) =>
      each.id === 'stock' ? { ...each, navigation: [...each.navigation, { id: 'manual', type: 'doc', book: 'guide', label: 'Manual' }] } : each,
    ),
  };
  const memory = () => readAreaMemory({ userId: 'ada', orgId: null }, 'crm');

  it('opens its first entry, or the page left open there before, with its own menu', async () => {
    open('/apps/crm/order', [withDocs]);
    go('/apps/crm/docs/guide');
    go('/apps/crm/docs/guide/start');
    go('/apps/crm/order');
    await press('Stock');
    expect(page.path).toBe('/apps/crm/movement');
    expect(screen.getByText('Manual')).toBeInTheDocument();
    go('/apps/crm/customer');
    go('/apps/crm/docs/guide');
    await press('Sales');
    await press('Stock');
    expect(page.path).toBe('/apps/crm/customer');
  });

  it('leaves the area last used as it was', () => {
    open('/apps/crm/order', [withDocs]);
    go('/apps/crm/docs/guide');
    expect(memory()).toEqual({ last: 'sales', pages: { sales: '/order' } });
  });

  it('opens no page of the docs that this browser stored before', async () => {
    rememberArea({ userId: 'ada', orgId: null }, 'crm', 'stock', '/docs/guide');
    open('/apps/crm/order', [withDocs]);
    await press('Stock');
    expect(page.path).toBe('/apps/crm/movement');
  });
});

describe('the keyboard', () => {
  it('reaches every app, arrow and area', () => {
    open('/apps/crm/order');
    openMenu();
    const row = within(menu()).getByRole('menuitem', { name: 'Northwind' });
    act(() => row.focus());
    key('ArrowRight');
    expect(document.activeElement).toHaveAccessibleName('Areas of Northwind');
    key('ArrowLeft');
    expect(document.activeElement).toBe(row);
    key('ArrowDown');
    expect(document.activeElement).toBe(areaTile('Home'));
    key('ArrowRight');
    expect(document.activeElement).toBe(areaTile('Sales'));
    // Five in a row: Quality stands alone in the second.
    key('ArrowDown');
    expect(document.activeElement).toBe(areaTile('Quality'));
    key('ArrowDown');
    expect(document.activeElement).toHaveAccessibleName('Customers');
    key('ArrowUp');
    expect(document.activeElement).toBe(areaTile('Quality'));
    key('ArrowUp');
    expect(document.activeElement).toBe(areaTile('Home'));
    key('ArrowUp');
    expect(document.activeElement).toBe(row);
    key('Escape');
    expect(screen.queryByTestId('sidebar-app-menu')).not.toBeInTheDocument();
  });
});

describe('the keyboard, right to left', () => {
  it('goes with the reading direction', () => {
    open('/apps/crm/order');
    openMenu();
    // The console's direction provider puts the direction on the menu itself.
    menu().setAttribute('dir', 'rtl');
    act(() => areaTile('Home').focus());
    key('ArrowLeft');
    expect(document.activeElement).toBe(areaTile('Sales'));
    key('ArrowRight');
    expect(document.activeElement).toBe(areaTile('Home'));
  });
});

describe('opening by resting the mouse', () => {
  const mouse = { pointerType: 'mouse', buttons: 0 };
  const rest = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('opens after a rest, leaves the focus on the page, and closes when the mouse has left both', () => {
    open('/apps/crm/order');
    const field = screen.getByRole('button', { name: 'page button' });
    act(() => field.focus());
    fireEvent.pointerEnter(head(), mouse);
    rest(100);
    expect(screen.queryByTestId('sidebar-app-menu')).not.toBeInTheDocument();
    rest(100);
    expect(menu()).toBeInTheDocument();
    expect(document.activeElement).toBe(field);
    fireEvent.pointerLeave(head(), mouse);
    fireEvent.pointerEnter(menu(), mouse);
    rest(1000);
    expect(menu()).toBeInTheDocument();
    fireEvent.pointerLeave(menu(), mouse);
    rest(300);
    expect(screen.queryByTestId('sidebar-app-menu')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(field);
  });

  it('a press on the first row keeps the menu the mouse opened', () => {
    open('/apps/crm/order');
    fireEvent.pointerEnter(head(), mouse);
    rest(200);
    fireEvent.pointerDown(head(), { ...mouse, button: 0 });
    fireEvent.pointerLeave(head(), mouse);
    rest(1000);
    expect(menu()).toBeInTheDocument();
    fireEvent.pointerDown(head(), { ...mouse, button: 0 });
    expect(screen.queryByTestId('sidebar-app-menu')).not.toBeInTheDocument();
  });

  /** The mouse at a point of the page; the trigger is drawn at 0,0 to 200,30 here. */
  const moveTo = (clientX: number, clientY: number) => {
    head().getBoundingClientRect = () => new DOMRect(0, 0, 200, 30);
    fireEvent.pointerMove(document.body, { ...mouse, clientX, clientY });
  };

  it('stays shut under a resting mouse once closed, until the mouse has left the first row', () => {
    open('/apps/crm/order');
    fireEvent.pointerEnter(head(), mouse);
    moveTo(50, 10);
    rest(20);
    openMenu();
    key('Escape');
    expect(screen.queryByTestId('sidebar-app-menu')).not.toBeInTheDocument();
    // The modal menu gives the pointer back to the page: the mouse enters without having moved.
    fireEvent.pointerEnter(head(), mouse);
    rest(1000);
    expect(screen.queryByTestId('sidebar-app-menu')).not.toBeInTheDocument();
    moveTo(50, 300);
    fireEvent.pointerEnter(head(), mouse);
    rest(200);
    expect(menu()).toBeInTheDocument();
  });

  it('gives the focus to the first row when a menu the reader took over is dismissed', () => {
    open('/apps/crm/order');
    fireEvent.pointerEnter(head(), mouse);
    rest(200);
    fireEvent.pointerDown(head(), { ...mouse, button: 0 });
    const focus = vi.spyOn(head(), 'focus');
    key('Escape');
    rest(50);
    expect(screen.queryByTestId('sidebar-app-menu')).not.toBeInTheDocument();
    expect(focus).toHaveBeenCalled();
  });

  it('leaves a reader alone who is typing in a field of the page', () => {
    open('/apps/crm/order');
    act(() => screen.getByLabelText('page field').focus());
    fireEvent.pointerEnter(head(), mouse);
    rest(1000);
    expect(screen.queryByTestId('sidebar-app-menu')).not.toBeInTheDocument();
  });

  it('does not open in the design mode', () => {
    designing = true;
    open('/apps/crm/order');
    fireEvent.pointerEnter(head(), mouse);
    rest(1000);
    expect(screen.queryByTestId('sidebar-app-menu')).not.toBeInTheDocument();
  });

  it('does not open for a person who sees one area of each app', () => {
    permissionsState = { can: (name) => name === 'order', hasCapabilities: () => true };
    open('/apps/crm/order');
    fireEvent.pointerEnter(head(), mouse);
    rest(1000);
    expect(screen.queryByTestId('sidebar-app-menu')).not.toBeInTheDocument();
  });

  it('opens in an app without areas when another app shows some', () => {
    open('/apps/crm/order', [{ ...erp, areas: undefined, navigation: erp.areas[1].navigation }, service]);
    fireEvent.pointerEnter(head(), mouse);
    rest(200);
    expect(menu()).toBeInTheDocument();
  });

  it('does not open by touch, nor in a menu where no app has areas', () => {
    const view = open('/apps/crm/order');
    fireEvent.pointerEnter(head(), { ...mouse, pointerType: 'touch' });
    rest(1000);
    expect(screen.queryByTestId('sidebar-app-menu')).not.toBeInTheDocument();
    view.unmount();
    open('/apps/crm/order', [{ ...erp, areas: undefined, navigation: erp.areas[1].navigation }, expenses]);
    fireEvent.pointerEnter(head(), mouse);
    rest(1000);
    expect(screen.queryByTestId('sidebar-app-menu')).not.toBeInTheDocument();
  });
});
