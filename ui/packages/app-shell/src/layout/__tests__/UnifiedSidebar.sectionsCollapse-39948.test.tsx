// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * UnifiedSidebar — Favorites and Recent are disclosures whose
 * state is kept, the same in every app; the workbench's Recent lists every
 * app's entries (objectstack#39948).
 *
 *  - a fresh member sees Favorites open and Recent closed; each header is a
 *    button carrying `aria-expanded`, reached and toggled from the keyboard;
 *  - a toggle survives a reload and a switch to another app (the real
 *    `SidebarSectionsProvider`, its browser copy; the server row and the one
 *    shared read are pinned by `SidebarSectionsProvider-39948.test.tsx` and
 *    `consoleUserPreferenceBudget.test.tsx`);
 *  - in the workbench, Recent lists entries opened in several apps, at most
 *    five, one compact line each: the tile is drawn in its app's colour, and
 *    the name, kind, app and time are in the tooltip. A business app's Recent
 *    still lists its own entries (`UnifiedSidebar.recentThisApp-36112.test.tsx`);
 *  - objectstack#39946: a business app's Favorites list its own favorites; the
 *    workbench's list every app's, after its menu, compact as its Recent is,
 *    and a favorite whose app the member can no longer open is drawn dimmed,
 *    opens nothing, and its ⋯ still removes it;
 *  - objectstack#39947: the section ends with 「全部收藏」 (the workbench whenever
 *    it holds a favorite, a business app when its rows hide some), which opens
 *    every favorite grouped by app, unowned last, under the count against the
 *    cap; a row's remove control removes it, and a row opens its favorite.
 *
 * Harness: `UnifiedSidebar.recentThisApp-36112.test.tsx`'s, with the favorites
 * store answering one starred dashboard.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';

/** What the recent-items store holds, swapped per test. */
const recent = vi.hoisted(() => ({ items: [] as unknown[] }));
/** What the favorites store holds, swapped per test, and its remove. */
const starred = vi.hoisted(() => ({ items: [] as unknown[], remove: (() => {}) as (id: string) => void }));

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
  useAuth: () => ({ user: null, activeOrganization: null }),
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

vi.mock('../../providers/ExpressionProvider', () => ({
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
vi.mock('../../hooks/useRecentItems', () => ({ useRecentItems: () => ({ recentItems: recent.items }) }));
const STARRED_DASHBOARD = {
  id: 'dashboard:pipeline',
  type: 'dashboard',
  label: 'Pipeline board',
  href: '/apps/crm/dashboard/pipeline',
  favoritedAt: '2026-11-20T09:00:00.000Z',
};
vi.mock('../../hooks/useFavorites', () => ({
  useFavorites: () => ({
    favorites: starred.items,
    removeFavorite: (id: string) => starred.remove(id),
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

// The sidebar's source reaches these lazily; their load is paid at collection.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/spec/kernel';
import { SidebarProvider } from '@object-ui/components';
import { UnifiedSidebar } from '../UnifiedSidebar';
import { UserStateAdaptersProvider } from '../../context/UserStateAdapters';
import { SidebarSectionsProvider, SIDEBAR_SECTIONS_PREFERENCE_KEY } from '../../context/SidebarSectionsProvider';
import { autoTileColor } from '../appTileColors';
import { installSidebarPointerRules } from './sidebarButtonPointerRules';

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const record = (app: string, id: string, label: string, minutes: number) => ({
  id: `record:${app}_account:${id}`,
  type: 'record',
  label,
  href: `/apps/${app}/${app}_account/record/${id}`,
  visitedAt: minutesAgo(minutes),
});

const APPS = [
  { name: 'workbench', label: 'Workbench', _packageId: 'com.objectstack.workbench', active: true, navigation: [] },
  { name: 'crm', label: 'CRM', active: true, navigation: [] },
  { name: 'hr', label: 'HR', active: true, navigation: [] },
];

/** Where the router is, read by the tests that follow a click. */
function LocationProbe() {
  return <output data-testid="location">{useLocation().pathname}</output>;
}

function renderSidebar(app: string, apps: unknown[] = APPS) {
  metadataState = { apps, objects: [] };
  return render(
    <MemoryRouter initialEntries={[`/apps/${app}`]}>
      <LocationProbe />
      <UserStateAdaptersProvider>
        <SidebarSectionsProvider>
          <SidebarProvider>
            <UnifiedSidebar activeAppName={app} />
          </SidebarProvider>
        </SidebarSectionsProvider>
      </UserStateAdaptersProvider>
    </MemoryRouter>,
  );
}

const favoritesButton = () => screen.getByRole('button', { name: 'Favorites' });
const recentButton = () => screen.getByRole('button', { name: 'Recent' });
const group = (button: HTMLElement) => button.closest('[data-sidebar="group"]') as HTMLElement;

beforeEach(() => {
  localStorage.clear();
  recent.items = [];
  starred.items = [STARRED_DASHBOARD];
  starred.remove = () => {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ headers: new Headers(), ok: true, status: 200, json: async () => ({ data: [] }) })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the sidebar’s Favorites and Recent keep their open state (objectstack#39948)', () => {
  it('a fresh member: Favorites open, Recent closed, each header a button saying so', () => {
    recent.items = [record('crm', 'a1', 'Acme', 5)];
    renderSidebar('crm');
    expect(favoritesButton()).toHaveAttribute('aria-expanded', 'true');
    expect(within(group(favoritesButton())).getByRole('link', { name: /Pipeline board/ })).toBeInTheDocument();
    expect(recentButton()).toHaveAttribute('aria-expanded', 'false');
    expect(within(group(recentButton())).queryByRole('link')).not.toBeInTheDocument();
    // Nothing is written until the member chooses.
    expect(localStorage.getItem(SIDEBAR_SECTIONS_PREFERENCE_KEY)).toBeNull();
  });

  it.each(['crm', 'workbench'])('%s: Recent’s header is words and the arrow, as a group’s is (objectstack#46234)', (where) => {
    recent.items = [record('crm', 'a1', 'Acme', 5)];
    renderSidebar(where);
    expect(recentButton().querySelectorAll('svg')).toHaveLength(1);
    expect(recentButton()).toHaveTextContent(/^Recent$/);
  });

  it('the keyboard reaches both headers and toggles them', async () => {
    const user = userEvent.setup();
    recent.items = [record('crm', 'a1', 'Acme', 5)];
    renderSidebar('crm');
    favoritesButton().focus();
    await user.keyboard('{Enter}');
    expect(favoritesButton()).toHaveAttribute('aria-expanded', 'false');
    expect(within(group(favoritesButton())).queryByRole('link')).not.toBeInTheDocument();
    recentButton().focus();
    await user.keyboard('{Enter}');
    expect(recentButton()).toHaveAttribute('aria-expanded', 'true');
    expect(within(group(recentButton())).getByRole('link', { name: /Acme/ })).toBeInTheDocument();
  });

  it('a toggle survives a reload and a switch to another app', async () => {
    const user = userEvent.setup();
    recent.items = [record('crm', 'a1', 'Acme', 5), record('hr', 'e1', 'Jane Doe', 6)];
    // objectstack#39946 — a business app lists its own favorites: a conversation,
    // owned by no app, keeps the section in both.
    starred.items = [STARRED_DASHBOARD, { id: 'conversation:c1', type: 'conversation', label: 'Plan', href: '/ai/c1', favoritedAt: minutesAgo(1) }];
    const first = renderSidebar('crm');
    await user.click(favoritesButton());
    await user.click(recentButton());
    first.unmount();

    renderSidebar('hr');
    expect(favoritesButton()).toHaveAttribute('aria-expanded', 'false');
    expect(recentButton()).toHaveAttribute('aria-expanded', 'true');
    expect(within(group(recentButton())).getByRole('link', { name: /Jane Doe/ })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(SIDEBAR_SECTIONS_PREFERENCE_KEY)!)).toEqual([{ favorites: false, recent: true, apps: true }]);
  });
});

describe('the workbench’s Recent lists every app’s entries, compact (objectstack#39948)', () => {
  it('entries from several apps, newest first, at most five, each tile in its app’s colour', async () => {
    const user = userEvent.setup();
    recent.items = [
      record('crm', 'a1', 'Acme', 1),
      record('hr', 'e1', 'Jane Doe', 2),
      record('crm', 'a2', 'Globex', 3),
      record('hr', 'e2', 'John Roe', 4),
      record('crm', 'a3', 'Initech', 5),
      record('hr', 'e3', 'Sixth', 6),
    ];
    renderSidebar('workbench');
    await user.click(recentButton());
    const rows = within(group(recentButton())).getAllByTestId('workbench-recent-row');
    expect(rows.map((row) => row.textContent?.trim())).toEqual(['Acme', 'Jane Doe', 'Globex', 'John Roe', 'Initech']);
    const tiles = rows.map((row) => within(row).getByTestId('workbench-recent-tile').getAttribute('data-app-tile'));
    expect(tiles).toEqual(['crm', 'hr', 'crm', 'hr', 'crm'].map((app) => autoTileColor(app)));
    // The row carries its name alone; the kind and the app are the tooltip's.
    expect(rows[0]).not.toHaveTextContent('CRM');
  });

  it('the tooltip names the entry, its kind, its app and when it was opened', async () => {
    const user = userEvent.setup();
    recent.items = [record('hr', 'e1', 'Jane Doe', 10)];
    renderSidebar('workbench');
    await user.click(recentButton());
    await user.hover(within(group(recentButton())).getByTestId('workbench-recent-row'));
    const tooltip = await screen.findByRole('tooltip');
    const parts = (tooltip.textContent ?? '').split(' · ');
    expect(parts.slice(0, 3)).toEqual(['Jane Doe', 'hr_account', 'HR']);
    expect(parts).toHaveLength(4);
  });

  it('an entry opened outside every app is drawn on the neutral tile', async () => {
    const user = userEvent.setup();
    recent.items = [{ id: 'dashboard:global', type: 'dashboard', label: 'Global', href: '/dashboard/global', visitedAt: minutesAgo(1) }];
    renderSidebar('workbench');
    await user.click(recentButton());
    expect(within(group(recentButton())).getByTestId('workbench-recent-tile')).toHaveAttribute('data-app-tile', 'neutral');
  });
});

describe('Favorites: a business app lists its own; the workbench aggregates every app’s (objectstack#39946)', () => {
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  const CRM_RECORD = {
    id: 'record:crm_account:a1',
    type: 'record',
    label: 'Acme Corporation',
    href: '/apps/crm/crm_account/record/a1',
    favoritedAt: daysAgo(3),
  };
  const HR_DASHBOARD = { id: 'dashboard:headcount', type: 'dashboard', label: 'Headcount', href: '/apps/hr/dashboard/headcount', favoritedAt: daysAgo(1) };
  const CONVERSATION = { id: 'conversation:c1', type: 'conversation', label: 'Quarterly plan', href: '/ai/c1', favoritedAt: daysAgo(2) };
  const GONE_APP = { id: 'dashboard:old', type: 'dashboard', label: 'Old board', href: '/apps/retired/dashboard/old', favoritedAt: daysAgo(9) };
  const WORKBENCH_WITH_MENU = [
    {
      ...APPS[0],
      navigation: [
        { id: 'wb_home', type: 'url', url: '/apps/workbench', label: 'Home' },
        { id: 'wb_approvals', type: 'url', url: '/apps/workbench/approvals', label: 'Approvals' },
      ],
    },
    ...APPS.slice(1),
  ];

  const favoritesSection = () => screen.queryByTestId('nav-favorites-section');
  const favoriteRows = () => within(favoritesSection()!).getAllByTestId('workbench-favorite-row');

  it('a record starred in CRM shows in CRM’s sidebar and the workbench’s, not in HR’s', () => {
    starred.items = [CRM_RECORD];
    const crm = renderSidebar('crm');
    expect(within(favoritesSection()!).getByRole('link', { name: /Acme Corporation/ })).toBeInTheDocument();
    crm.unmount();

    const hr = renderSidebar('hr');
    expect(favoritesSection()).not.toBeInTheDocument();
    hr.unmount();

    renderSidebar('workbench');
    expect(within(favoritesSection()!).getByRole('link', { name: /Acme Corporation/ })).toBeInTheDocument();
  });

  it('a business app keeps the unowned conversation and its own, never another app’s; its rows are not compact', () => {
    starred.items = [CRM_RECORD, HR_DASHBOARD, CONVERSATION];
    renderSidebar('hr');
    const links = within(favoritesSection()!).getAllByRole('link');
    expect(links.map((link) => link.textContent?.trim())).toEqual(['Headcount', 'Quarterly plan']);
    expect(within(favoritesSection()!).queryByTestId('workbench-favorite-row')).not.toBeInTheDocument();
  });

  it('the workbench lists every app’s, after its menu, one compact line each, tile in its app’s colour', () => {
    starred.items = [CRM_RECORD, HR_DASHBOARD, CONVERSATION];
    renderSidebar('workbench', WORKBENCH_WITH_MENU);
    const menuEntry = screen.getByRole('link', { name: /Approvals/ });
    expect(menuEntry.compareDocumentPosition(favoritesSection()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const rows = favoriteRows();
    expect(rows.map((row) => row.textContent?.trim())).toEqual(['Acme Corporation', 'Headcount', 'Quarterly plan']);
    const tiles = rows.map((row) => within(row).getByTestId('workbench-recent-tile').getAttribute('data-app-tile'));
    // The conversation names no app: the neutral tile.
    expect(tiles).toEqual([autoTileColor('crm'), autoTileColor('hr'), 'neutral']);
    // Each tile draws its kind's icon (a record of an unloaded object, a dashboard, a conversation).
    expect(rows.map((row) => within(row).getByTestId('workbench-recent-tile').getAttribute('data-icon'))).toEqual([
      'file',
      'layout-dashboard',
      'message-circle',
    ]);
    // The row carries its name alone: no kind, no app.
    expect(rows[0]).not.toHaveTextContent('CRM');
    expect(rows[1]).not.toHaveTextContent(/Dashboard|HR/);
  });

  it('the tooltip names the favorite, its kind, its app and when it was starred', async () => {
    const user = userEvent.setup();
    starred.items = [HR_DASHBOARD];
    renderSidebar('workbench');
    await user.hover(favoriteRows()[0]);
    const parts = ((await screen.findByRole('tooltip')).textContent ?? '').split(' · ');
    expect(parts.slice(0, 3)).toEqual(['Headcount', 'Dashboard', 'HR']);
    expect(parts[3]).toMatch(/^Starred /);
    expect(parts).toHaveLength(4);
  });

  it('a favorite whose app the member can no longer open: dimmed, opens nothing, says so; its ⋯ removes it', async () => {
    const user = userEvent.setup();
    const removed: string[] = [];
    starred.remove = (id) => removed.push(id);
    starred.items = [GONE_APP, HR_DASHBOARD];
    renderSidebar('workbench');
    const [gone, live] = favoriteRows();
    expect(gone).toHaveAttribute('data-unavailable', 'true');
    expect(gone).toHaveAttribute('aria-disabled', 'true');
    expect(gone.className).toMatch(/opacity-50/);
    expect(within(gone).getByTestId('workbench-recent-tile')).toHaveAttribute('data-app-tile', 'neutral');
    // A click goes nowhere, nor does a middle click (its default is prevented).
    fireEvent.click(gone);
    expect(fireEvent(gone, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }))).toBe(false);
    expect(screen.getByTestId('location')).toHaveTextContent('/apps/workbench');
    // CONTROL: the live row's click opens it.
    expect(live).not.toHaveAttribute('data-unavailable');
    expect(fireEvent(live, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }))).toBe(true);
    fireEvent.click(live);
    expect(screen.getByTestId('location')).toHaveTextContent('/apps/hr/dashboard/headcount');

    // The mouse reaches it: the sidebar button's own aria-disabled rule would
    // set pointer-events none, and the tooltip would open by keyboard alone.
    const removeRules = installSidebarPointerRules();
    try {
      expect(getComputedStyle(gone).pointerEvents).toBe('auto');
      await user.hover(gone);
      expect((await screen.findByRole('tooltip')).textContent).toBe('Old board · App unavailable');
    } finally {
      removeRules();
    }

    // This harness's `t` returns the default text uninterpolated.
    const goneItem = gone.closest('[data-sidebar="menu-item"]') as HTMLElement;
    fireEvent.keyDown(within(goneItem).getByRole('button', { name: /^More actions for/ }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove from favorites' }));
    expect(removed).toEqual([GONE_APP.id]);
  });

  it('at most eight rows in the workbench', () => {
    starred.items = Array.from({ length: 11 }, (_, i) => ({ ...HR_DASHBOARD, id: `dashboard:d${i}`, label: `Board ${i}` }));
    renderSidebar('workbench');
    expect(favoriteRows()).toHaveLength(8);
  });
});

describe('Favorites end with 「全部收藏」: every favorite, grouped by app, against the cap (objectstack#39947)', () => {
  const board = (app: string, i: number) => ({
    id: `dashboard:${app}_${i}`,
    type: 'dashboard',
    label: `${app.toUpperCase()} board ${i}`,
    href: `/apps/${app}/dashboard/${app}_${i}`,
    favoritedAt: minutesAgo(i + 1),
  });
  const boards = (app: string, n: number) => Array.from({ length: n }, (_, i) => board(app, i));
  const CONVERSATION = { id: 'conversation:c1', type: 'conversation', label: 'Quarterly plan', href: '/ai/c1', favoritedAt: minutesAgo(1) };
  const entry = () => screen.queryByTestId('all-favorites-entry');
  const section = () => screen.getByTestId('nav-favorites-section');

  it('the workbench ends its section with the row as soon as it holds one favorite', () => {
    starred.items = [CONVERSATION];
    renderSidebar('workbench');
    const rows = within(section()).getAllByRole('listitem');
    expect(rows[rows.length - 1]).toContainElement(entry());
    expect(entry()).toHaveTextContent('All favorites');
  });

  it('a business app shows it when its eight rows hide some of its own, not before', () => {
    starred.items = boards('crm', 8);
    const eight = renderSidebar('crm');
    expect(entry()).not.toBeInTheDocument();
    eight.unmount();

    starred.items = boards('crm', 9);
    renderSidebar('crm');
    expect(entry()).toBeInTheDocument();
  });

  it('with twelve favorites the list holds all twelve, grouped by app, the unowned last, and reads 12/20', async () => {
    const user = userEvent.setup();
    starred.items = [CONVERSATION, ...boards('hr', 6), ...boards('crm', 5)];
    renderSidebar('workbench');
    await user.click(entry()!);

    const list = await screen.findByTestId('all-favorites-list');
    expect(within(list).getByTestId('all-favorites-count')).toHaveTextContent('12/20');
    expect(within(list).getByText('Favorites')).toBeInTheDocument();
    const groups = within(list).getAllByTestId('all-favorites-group');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['CRM', 'HR', 'Other']);
    expect(groups.map((g) => within(g).getAllByTestId('all-favorites-row').length)).toEqual([5, 6, 1]);
    expect(within(list).getAllByTestId('all-favorites-row')).toHaveLength(12);
    // Each row: its name over its kind, in its app's colour.
    const first = within(groups[0]).getAllByTestId('all-favorites-row')[0];
    expect(first).toHaveTextContent('CRM board 0');
    expect(first).toHaveTextContent('Dashboard');
    expect(within(first).getByTestId('workbench-recent-tile')).toHaveAttribute('data-app-tile', autoTileColor('crm'));
  });

  it('a row’s remove control removes that favorite; a row opens its favorite and closes the list', async () => {
    const user = userEvent.setup();
    const removed: string[] = [];
    starred.remove = (id) => removed.push(id);
    starred.items = boards('hr', 2);
    renderSidebar('workbench');
    await user.click(entry()!);
    const list = await screen.findByTestId('all-favorites-list');
    // This harness's `t` returns the default text uninterpolated: every remove control reads alike.
    await user.click(within(list).getAllByRole('button', { name: 'Remove {{name}} from favorites' })[0]);
    expect(removed).toEqual(['dashboard:hr_0']);

    await user.click(within(list).getByRole('link', { name: /HR board 1/ }));
    expect(screen.getByTestId('location')).toHaveTextContent('/apps/hr/dashboard/hr_1');
    expect(screen.queryByTestId('all-favorites-list')).not.toBeInTheDocument();
  });
});
