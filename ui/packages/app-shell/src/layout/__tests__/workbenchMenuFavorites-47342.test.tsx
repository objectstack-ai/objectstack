// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench's Favorites list the menu items starred in each app
 * (objectstack#47342). The real sidebar over the real favorites store:
 *
 *  - the acceptance walk: a menu item starred in A, one in B and a record in A
 *    give two rows in A's and B's colours, with the entries' own labels; the
 *    full list holds all three, under A and B, and counts each kind;
 *  - an entry that is gone or not shown to the member leaves the rows and is
 *    dimmed in the full list, with a remove control;
 *  - two apps with an entry of one id: starring one does not star the other;
 *  - a pin stored before pins recorded their app is read as it is: opening the
 *    sidebar rewrites nothing, and it is lit in its own app alone;
 *  - while the app list is loading nothing reads as removed;
 *  - an action entry, a `{data}` record entry and a pin that names no app are
 *    in the full list, opening nothing, with the reason;
 *  - a phone's drawer draws the same rows.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      key === 'home.recentApps.itemType.nav'
        ? 'Menu item'
        : String(options?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_hole, name: string) => String(options?.[name] ?? '')),
    language: 'zh-Hans',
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
  useAuth: () => ({ user: null, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));

/** The objects this member may not read. */
let unreadable: string[] = [];
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/permissions')>()),
  usePermissions: () => ({ can: (object: string) => !unreadable.includes(object), hasCapabilities: () => true }),
}));

let metadataState: { apps: unknown[]; objects: unknown[]; getTypeStatus?: (type: string) => string };
vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => metadataState,
}));

vi.mock('../../providers/ExpressionProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useExpressionContext: () => ({ evaluator: { withContext: () => null } }),
  evaluateVisibility: (expr: unknown) => expr !== false && expr !== 'false',
  evaluateNavigationVisibility: (expr: unknown) => expr !== false && expr !== 'false',
  useHasExpressionScope: () => true,
}));

vi.mock('../../utils/getIcon', () => ({ getIcon: () => () => null }));
vi.mock('../../hooks/useRecentItems', () => ({ useRecentItems: () => ({ recentItems: [] }) }));
const dispatched = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('../../hooks/useNavActionDispatch', () => ({ useNavActionDispatch: () => dispatched.run }));
vi.mock('../../context/NavigationContext', () => ({
  useNavigationContext: () => ({ context: 'app', currentAppName: 'crm' }),
}));
vi.mock('../ContextSelectors', () => ({
  useAppContextSelectors: () => ({ contextValues: {}, element: null }),
  contextSelectorQueryKey: (id: string) => (id === 'active_package' ? 'package' : id),
  STUDIO_PACKAGE_SELECTOR_ID: 'active_package',
}));
vi.mock('../LocalizedSidebarTrigger', () => ({ LocalizedSidebarTrigger: () => null }));

// The sidebar's source reaches these lazily; their load is paid at collection.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/spec/kernel';
import { SidebarProvider, useSidebar } from '@object-ui/components';
import { SchemaRendererContext } from '@object-ui/react';
import { UnifiedSidebar } from '../UnifiedSidebar';
import { FavoritesProvider, type FavoriteItem } from '../../context/FavoritesProvider';
import { autoTileColor } from '../appTileColors';

const STORE = 'objectui-favorites';
const starredAt = '2026-11-20T09:00:00.000Z';

/** A label as the server serves it, in the member's language, beside the English one a pin stored. */
const object = (id: string, objectName: string, label: string, more: object = {}) => ({ id, type: 'object', objectName, label, ...more });
const CRM_MENU = [
  { id: 'grp_sales', type: 'group', label: '销售', children: [object('nav_leads', 'crm_lead', '线索', { icon: 'user-plus' })] },
  object('nav_orders', 'crm_order', '客户订单'),
];
const HR_MENU = [object('nav_staff', 'hr_employee', '员工'), object('nav_orders', 'hr_order', '采购单')];
const workbench = { name: 'workbench', label: '工作台', _packageId: 'com.objectstack.workbench', active: true, navigation: [object('nav_tasks', 'sys_task', '任务')] };
const crm = (navigation: unknown[] = CRM_MENU) => ({ name: 'crm', label: '客户管理', active: true, _packageId: 'com.acme.crm', navigation });
const hr = (navigation: unknown[] = HR_MENU) => ({ name: 'hr', label: '人事', active: true, navigation });

const pin = (app: string, navId: string, href = `/apps/${app}/x`): FavoriteItem => ({
  id: `nav:${app}:${navId}`,
  app,
  navId,
  type: 'nav',
  pinned: true,
  label: `stored ${navId}`,
  href,
  favoritedAt: starredAt,
});
/** As stored before pins recorded their app. */
const oldPin = (navId: string, href: string): FavoriteItem => ({ id: `nav:${navId}`, navId, type: 'nav', pinned: true, label: `stored ${navId}`, href, favoritedAt: starredAt });
const RECORD: FavoriteItem = { id: 'record:crm_lead:1', type: 'record', label: '王小明', href: '/apps/com.acme.crm/crm_lead/record/1', favoritedAt: starredAt };

const seed = (favorites: FavoriteItem[]) => localStorage.setItem(STORE, JSON.stringify(favorites));
const stored = () => JSON.parse(localStorage.getItem(STORE) ?? '[]') as FavoriteItem[];

function Where() {
  return <output data-testid="location">{useLocation().pathname}</output>;
}
/** The console's own `fetch`, for an entry that reads its record from an API. */
const apiFetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ id: 'lead_1' }) }) as unknown as Response);
const ui = (app: string) => (
  <MemoryRouter initialEntries={[`/apps/${app}`]}>
    <Where />
    <SchemaRendererContext.Provider value={{ dataSource: null, apiFetch }}>
      <FavoritesProvider>
        <SidebarProvider>
          <UnifiedSidebar activeAppName={app} />
        </SidebarProvider>
      </FavoritesProvider>
    </SchemaRendererContext.Provider>
  </MemoryRouter>
);
const APPS = [workbench, crm(), hr()];
async function open(app: string, apps: unknown[] = APPS, more: Partial<typeof metadataState> = {}) {
  metadataState = { apps, objects: [], ...more };
  const view = render(ui(app));
  // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- yields one macrotask inside act, so the lazy gates settle; several cases then assert what is NOT drawn
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return view;
}

const section = () => screen.getByTestId('nav-favorites-section');
const rows = () => screen.queryAllByTestId('workbench-favorite-row');
const labels = () => rows().map((row) => row.textContent?.trim());
const tile = (row: HTMLElement) => within(row).getByTestId('workbench-recent-tile').getAttribute('data-app-tile');
async function fullList() {
  await userEvent.setup().click(within(section()).getByTestId('all-favorites-entry'));
  const list = await screen.findByTestId('all-favorites-list');
  const groups = within(list).getAllByTestId('all-favorites-group').map((group) => [
    group.getAttribute('aria-label'),
    within(group).getAllByTestId('all-favorites-row').map((row) => row.textContent?.trim()),
  ]);
  const row = (id: string) => within(list).getAllByTestId('all-favorites-row').find((el) => el.dataset.favoriteId === id)!;
  return { list, groups, row };
}
async function star(label: string, entry: 'Add to favorites' | 'Remove from favorites') {
  fireEvent.keyDown(screen.getAllByRole('button', { name: `More actions for ${label}` })[0], { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name: entry }));
}

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
}

beforeEach(() => {
  localStorage.clear();
  unreadable = [];
  dispatched.run.mockClear();
  setViewportWidth(1280);
  vi.stubGlobal('fetch', vi.fn(async () => ({ headers: new Headers(), ok: true, status: 200, json: async () => ({ data: [] }) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setViewportWidth(1024);
});

describe('the workbench lists every app’s starred menu items (objectstack#47342)', () => {
  it('starred in A and in B, with a record in A: two rows in their apps’ colours; the full list holds all three', async () => {
    const inCrm = await open('crm');
    await star('线索', 'Add to favorites');
    inCrm.unmount();
    const inHr = await open('hr');
    await star('员工', 'Add to favorites');
    inHr.unmount();
    expect(stored().map((f) => [f.id, f.app, f.navId])).toEqual([
      ['nav:com.acme.crm:nav_leads', 'com.acme.crm', 'nav_leads'],
      ['nav:hr:nav_staff', 'hr', 'nav_staff'],
    ]);
    seed([RECORD, ...stored()]);

    await open('workbench');
    expect(labels()).toEqual(['线索', '员工']);
    expect(rows().map(tile)).toEqual([autoTileColor('crm'), autoTileColor('hr')]);
    expect(within(rows()[0]).getByTestId('workbench-recent-tile')).toHaveAttribute('data-icon', 'user-plus');
    expect(rows().map((row) => row.getAttribute('href'))).toEqual(['/apps/com.acme.crm/crm_lead', '/apps/hr/hr_employee']);

    const { list, groups } = await fullList();
    expect(groups).toEqual([
      ['客户管理', ['王小明crm_lead', '线索Menu item']],
      ['人事', ['员工Menu item']],
    ]);
    expect(within(list).getByTestId('all-favorites-nav-count')).toHaveTextContent('Menu items 2/20');
    expect(within(list).getByTestId('all-favorites-count')).toHaveTextContent('Content 1/20');
  });

  it('the tooltip names the entry, its kind, its app and when it was starred; the ⋯ removes it', async () => {
    seed([pin('hr', 'nav_staff')]);
    await open('workbench');
    await userEvent.setup().hover(rows()[0]);
    const parts = ((await screen.findByRole('tooltip')).textContent ?? '').split(' · ');
    expect(parts.slice(0, 3)).toEqual(['员工', 'Menu item', '人事']);
    expect(parts[3]).toMatch(/^Starred /);
    await star('员工', 'Remove from favorites');
    await waitFor(() => expect(screen.queryByTestId('nav-favorites-section')).not.toBeInTheDocument());
    expect(stored()).toEqual([]);
  });

  it.each([
    ['removed from the menu', () => crm([CRM_MENU[1]]), []],
    ['hidden by its `visible`', () => crm([object('nav_leads', 'crm_lead', '线索', { visible: false })]), []],
    ['in a group that is hidden', () => crm([{ ...CRM_MENU[0], visible: false }]), []],
    ['of an object the member may not read', () => crm(), ['crm_lead']],
  ])('an entry %s: no row; dimmed in the full list, with a remove control', async (_what, app, hidden) => {
    unreadable = hidden;
    seed([pin('com.acme.crm', 'nav_leads'), pin('hr', 'nav_staff')]);
    await open('workbench', [workbench, app(), hr()]);
    expect(labels()).toEqual(['员工']);
    const { row } = await fullList();
    const gone = row('nav:com.acme.crm:nav_leads');
    expect(gone).toHaveAttribute('data-unavailable', 'true');
    expect(gone).toHaveTextContent('Menu item · No longer in the app’s menu');
    expect(gone.querySelector('.opacity-50')).not.toBeNull();
    expect(within(gone).queryByRole('link')).not.toBeInTheDocument();
    fireEvent.click(within(gone).getByRole('button', { name: /^Remove / }));
    expect(stored().map((f) => f.id)).toEqual(['nav:hr:nav_staff']);
  });

  it('an app the member can no longer open: no row; dimmed under App unavailable', async () => {
    seed([pin('retired', 'nav_x'), { ...RECORD, href: '/apps/retired/x/record/1' }]);
    await open('workbench');
    expect(rows()).toHaveLength(0);
    expect((await fullList()).groups).toEqual([['App unavailable', ['stored nav_xMenu item · App unavailable', '王小明App unavailable']]]);
  });

  it('while the app list is loading nothing is called removed, and the row comes with the list', async () => {
    seed([pin('hr', 'nav_staff')]);
    const view = await open('workbench', [workbench], { getTypeStatus: () => 'loading' });
    expect(rows()).toHaveLength(0);
    const { row } = await fullList();
    expect(row('nav:hr:nav_staff')).not.toHaveAttribute('data-unavailable');
    expect(row('nav:hr:nav_staff').querySelector('.opacity-50')).toBeNull();
    metadataState = { apps: APPS, objects: [], getTypeStatus: () => 'ready' };
    view.rerender(ui('workbench'));
    expect(labels()).toEqual(['员工']);
  });

  it('what works only in its own app’s menu is in the full list alone, opening nothing, and can be removed', async () => {
    const own = [
      { id: 'nav_run', type: 'action', label: '同步', actionDef: { actionName: 'sync' } },
      object('nav_mine', 'crm_lead', '我的线索', { recordId: '{data}', dataSource: { provider: 'api', read: { url: '/api/v1/mine-47342' }, path: 'id' } }),
      { id: 'nav_nowhere', type: 'page', label: '帮助' },
    ];
    seed([pin('com.acme.crm', 'nav_run', ''), pin('com.acme.crm', 'nav_mine'), pin('com.acme.crm', 'nav_nowhere', ''), oldPin('nav_staff', '')]);
    await open('workbench', [workbench, crm(own), hr()]);
    await waitFor(() => expect(apiFetch).toHaveBeenCalled());
    const { groups, row } = await fullList();
    expect(rows()).toHaveLength(0);
    expect(groups).toEqual([
      ['客户管理', ['同步', '我的线索', '帮助'].map((name) => `${name}Menu item · Works only from its own app’s menu`)],
      ['Other', ['员工Menu item · Works only from its own app’s menu']],
    ]);
    expect(row('nav:com.acme.crm:nav_run').querySelector('.opacity-50')).toBeNull();
    fireEvent.click(within(row('nav:com.acme.crm:nav_run')).getByRole('button', { name: /^Remove / }));
    expect(stored().map((f) => f.id)).toEqual(['nav:com.acme.crm:nav_mine', 'nav:com.acme.crm:nav_nowhere', 'nav:nav_staff']);
  });

  it('the workbench’s own starred entries are rows too, an action among them runs', async () => {
    const run = { id: 'nav_run', type: 'action', label: '同步', actionDef: { actionName: 'sync' } };
    seed([pin('com.objectstack.workbench', 'nav_tasks'), pin('com.objectstack.workbench', 'nav_run', '')]);
    await open('workbench', [{ ...workbench, navigation: [...workbench.navigation, run] }, crm()]);
    expect(labels()).toEqual(['任务', '同步']);
    fireEvent.click(rows()[1]);
    expect(dispatched.run).toHaveBeenCalledWith(expect.objectContaining({ id: 'nav_run' }));
  });

  it('at most eight rows, in the pins’ order', async () => {
    const menu = Array.from({ length: 11 }, (_, i) => object(`nav_${i}`, `o${i}`, `菜单${i}`));
    seed(menu.map((item) => pin('hr', item.id)).reverse());
    await open('workbench', [workbench, hr(menu)]);
    expect(labels()).toEqual(['菜单10', '菜单9', '菜单8', '菜单7', '菜单6', '菜单5', '菜单4', '菜单3']);
  });

  it('a phone’s drawer draws the same rows, with no drag', async () => {
    setViewportWidth(390);
    seed([pin('hr', 'nav_staff'), RECORD]);
    metadataState = { apps: APPS, objects: [] };
    render(
      <MemoryRouter initialEntries={['/apps/workbench']}>
        <FavoritesProvider>
          <SidebarProvider defaultOpen>
            <OpenDrawer />
            <UnifiedSidebar activeAppName="workbench" />
          </SidebarProvider>
        </FavoritesProvider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(labels()).toEqual(['员工']));
    expect(rows()[0]).not.toHaveAttribute('aria-describedby');
    expect(within(section()).getByTestId('all-favorites-entry')).toBeInTheDocument();
  });
});

describe('a pin belongs to its app (objectstack#47342)', () => {
  it('two apps with an entry of one id: starring one does not star the other, and each is kept', async () => {
    const inCrm = await open('crm');
    await star('客户订单', 'Add to favorites');
    inCrm.unmount();
    const inHr = await open('hr');
    expect(screen.queryByTestId('nav-favorites-section')).not.toBeInTheDocument();
    await star('采购单', 'Add to favorites');
    expect(stored().map((f) => f.id)).toEqual(['nav:com.acme.crm:nav_orders', 'nav:hr:nav_orders']);
    // And removing one leaves the other.
    await star('采购单', 'Remove from favorites');
    expect(stored().map((f) => f.id)).toEqual(['nav:com.acme.crm:nav_orders']);
    inHr.unmount();
  });

  it('an old pin is read as stored: lit in its own app alone, listed by the workbench, nothing rewritten', async () => {
    seed([oldPin('nav_orders', '/apps/crm/crm_order'), RECORD]);
    const before = localStorage.getItem(STORE);
    const inHr = await open('hr');
    expect(screen.queryByTestId('nav-favorites-section')).not.toBeInTheDocument();
    inHr.unmount();
    const inCrm = await open('crm');
    expect(within(section()).getByRole('link', { name: '客户订单' })).toBeInTheDocument();
    inCrm.unmount();
    const home = await open('workbench');
    expect(labels()).toEqual(['客户订单']);
    expect(localStorage.getItem(STORE)).toBe(before);
    fireEvent.click(rows()[0]);
    expect(screen.getByTestId('location')).toHaveTextContent('/apps/com.acme.crm/crm_order');
    home.unmount();
    // Unstarring it removes the stored one, in its app and in the workbench alike.
    for (const app of ['crm', 'workbench']) {
      localStorage.setItem(STORE, before!);
      const view = await open(app);
      await star('客户订单', 'Remove from favorites');
      expect(stored().map((f) => f.id)).toEqual([RECORD.id]);
      view.unmount();
    }
  });
});

/** Opens the phone's drawer once. */
function OpenDrawer() {
  const { setOpenMobile, isMobile } = useSidebar();
  React.useEffect(() => { if (isMobile) setOpenMobile(true); }, [isMobile, setOpenMobile]);
  return null;
}

describe('a starred entry that names a value which does not exist (objectstack#47788)', () => {
  const today = (filters: object) => object('nav_today', 'crm_lead', 'Due today', { filters });

  it('is in neither list and stays stored; once the entry is corrected it is back', async () => {
    seed([pin('com.acme.crm', 'nav_orders'), pin('com.acme.crm', 'nav_today')]);
    const broken = await open('workbench', [workbench, crm([...CRM_MENU, today({ due_date: '{today}' })])]);
    expect(labels()).toEqual(['客户订单']);
    expect((await fullList()).groups).toEqual([['客户管理', [expect.stringContaining('客户订单')]]]);
    expect(stored().map((f) => f.navId)).toEqual(['nav_orders', 'nav_today']);
    broken.unmount();
    await open('workbench', [workbench, crm([...CRM_MENU, today({ status: 'open' })])]);
    expect(labels()).toEqual(['客户订单', 'Due today']);
  });
});
