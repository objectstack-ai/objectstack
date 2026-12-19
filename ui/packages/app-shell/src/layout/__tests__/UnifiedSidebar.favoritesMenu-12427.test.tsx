// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * UnifiedSidebar: one Favorites section at the top, and one ⋯ menu per entry
 * (objectui#12427).
 *
 * - Every navigation entry shows one hover-revealed ⋯ trigger and no pin
 *   icon. Its menu adds the entry to Favorites or removes it, through the
 *   same pin store (`nav:NAVID`, `pinned: true`), so the entry lands in the
 *   section at the top.
 * - The favorites that are not navigation entries (an object, a record) are
 *   rows of the same section, after the pinned entries. There is no Favorites
 *   group after Recent any more. A stored favorite renders there as stored:
 *   no migration, and the store is not rewritten.
 * - On a phone no navigation entry has a trigger, as before (objectui#1055).
 * - Object settings opens the entry's Studio surface in the app the sidebar draws, and
 *   a favorite's in the app its own address names (objectui#12520).
 *
 * Harness: the provider and chrome stand-ins of
 * `UnifiedSidebar.pinnedOrder-12059.test.tsx`. The real `FavoritesProvider`,
 * `useNavPins`, `NavigationRenderer` and `SidebarItemMenu` are used, and the
 * principal's two answers are swapped per test.
 */

// Pays the source's first dynamic loads at collection, never inside a clocked case.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { NavigationItem } from '@object-ui/types';
// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/lint';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      String(options?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_hole, name: string) =>
        String(options?.[name] ?? ''),
      ),
    language: 'en',
  }),
  useObjectLabel: () => ({
    objectLabel: ({ label }: { label?: string }) => label,
    viewLabel: (_o: string, _v: string, fallback?: string) => fallback,
    dashboardLabel: ({ label }: { label?: string }) => label,
    appLabel: ({ label }: { label?: string }) => label,
  }),
}));

const viewer = vi.hoisted(() => ({ isAdmin: true, canAuthorMetadata: true }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: null, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: viewer.isAdmin, isResolved: true }),
}));

vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/permissions')>()),
  usePermissions: () => ({ can: () => true, hasCapabilities: () => viewer.canAuthorMetadata }),
}));

let metadataState: { apps: unknown[]; objects: unknown[]; readObjectScope?: unknown; getTypeStatus?: unknown };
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
  // The workbench's compact favorite rows name their kind (objectstack#39946).
  capitalizeFirst: (text: string) => text.charAt(0).toUpperCase() + text.slice(1),
}));

vi.mock('../../utils/getIcon', () => ({ getIcon: () => () => null }));
const recent = vi.hoisted(() => ({ items: [] as unknown[] }));
vi.mock('../../hooks/useRecentItems', () => ({ useRecentItems: () => ({ recentItems: recent.items }) }));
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

import { SidebarProvider } from '@object-ui/components';
import { UnifiedSidebar } from '../UnifiedSidebar';
import { FavoritesProvider, type FavoriteItem } from '../../context/FavoritesProvider';
import { DesignModeProvider, useDesignMode, useDesignModeController } from '../designMode';

const entry = (id: string, objectName: string, label: string): NavigationItem =>
  ({ id, type: 'object', objectName, label }) as NavigationItem;

const NAVIGATION: NavigationItem[] = [
  entry('nav_leads', 'crm_lead', 'Leads'),
  entry('nav_accounts', 'account', 'Accounts'),
  { id: 'nav_help', type: 'url', url: 'https://example.com/help', target: '_blank', label: 'Help' } as NavigationItem,
];

const OBJECT_FAVORITE: FavoriteItem = {
  id: 'object:crm_deal',
  label: 'Deals',
  href: '/apps/crm/crm_deal',
  type: 'object',
  favoritedAt: '2026-10-01T00:00:00.000Z',
};
const RECORD_FAVORITE: FavoriteItem = {
  id: 'record:account:1',
  label: 'Acme',
  href: '/apps/crm/account/record/1',
  type: 'record',
  favoritedAt: '2026-10-02T00:00:00.000Z',
};
/** An object favorite starred in another app (objectui#12520). */
const OTHER_APP_FAVORITE: FavoriteItem = {
  id: 'object:sales_quote',
  label: 'Quotes',
  href: '/apps/sales/sales_quote',
  type: 'object',
  favoritedAt: '2026-10-04T00:00:00.000Z',
};
const RECENT = {
  id: 'metadata:object:account',
  type: 'metadata',
  label: 'account',
  href: '/apps/crm/metadata/object/account',
  visitedAt: '2026-10-08T09:00:00.000Z',
};

/** The provider's local key for a signed-out session. */
const STORE_KEY = 'objectui-favorites';

function seed(favorites: FavoriteItem[]) {
  localStorage.setItem(STORE_KEY, JSON.stringify(favorites));
}

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
}

/** Where the router is, query string included. */
function Where() {
  const location = useLocation();
  return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
}

function renderSidebar(scope: Partial<Pick<typeof metadataState, 'readObjectScope' | 'getTypeStatus'>> = {}, app = 'crm') {
  // Each app is owned by a package, so Object settings has a Studio surface to open
  // (objectui#12520); `sales` is the app another favorite was starred in. Both
  // packages are served writable (`beforeEach`), so the gate's package half
  // passes (objectui#12615). The workbench lists every app's favorites
  // (objectstack#39946), so a favorite starred in Sales is seen there.
  metadataState = {
    apps: [
      { name: 'crm', label: 'CRM', active: true, _packageId: 'com.acme.crm', navigation: NAVIGATION },
      { name: 'sales', label: 'Sales', active: true, _packageId: 'com.acme.sales', navigation: [] },
      { name: 'workbench', label: 'Workbench', active: true, _packageId: 'com.objectstack.workbench', navigation: [] },
    ],
    objects: [],
    ...scope,
  };
  return render(
    <MemoryRouter initialEntries={[`/apps/${app}`]}>
      <FavoritesProvider>
        <SidebarProvider>
          <UnifiedSidebar activeAppName={app} />
        </SidebarProvider>
      </FavoritesProvider>
      <Where />
    </MemoryRouter>,
  );
}

const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

/**
 * A stored favorite's row reads its stored label alone (`Acme`): its icon is a
 * tile, which carries no text (objectstack#36141).
 */

/** Every sidebar group's label text, top to bottom. */
const groupLabels = () =>
  [...document.querySelectorAll('[data-sidebar="group-label"]')].map((el) => el.textContent?.trim());
const favoritesSection = () =>
  (screen.queryByText('Favorites')?.closest('[data-sidebar="group"]') as HTMLElement | null | undefined) ?? null;
const favoriteLabels = () => within(favoritesSection()!).getAllByRole('link').map((a) => a.textContent);
/** The rows of the app's menu: every row outside the Favorites section. */
const menuRows = () =>
  [...document.querySelectorAll<HTMLElement>('[data-sidebar="menu-item"]')].filter(
    (row) => !favoritesSection()?.contains(row),
  );

async function openMenu(label: string, scope: HTMLElement = document.body): Promise<string[]> {
  // objectui#12615 — Object settings waits on the package list's verdict; let it settle.
  await tick();
  fireEvent.keyDown(within(scope).getByRole('button', { name: `More actions for ${label}` }), { key: 'Enter' });
  return (await screen.findAllByRole('menuitem')).map((el) => el.textContent ?? '');
}

beforeEach(() => {
  localStorage.clear();
  viewer.isAdmin = true;
  viewer.canAuthorMetadata = true;
  // objectui#12615 — both apps' packages are served writable, so the Object settings
  // gate's package half passes and this file's own questions are the ones asked.
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => ({
      headers: new Headers(), ok: true,
      status: 200,
      json: async () =>
        String(url).endsWith('/api/v1/packages/summary')
          ? { data: { packages: [{ manifest: { id: 'com.acme.crm', name: 'CRM' }, writable: true }, { manifest: { id: 'com.acme.sales', name: 'Sales' }, writable: true }] } }
          : { data: [] },
    })),
  );
  recent.items = [];
  setViewportWidth(1280);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setViewportWidth(1024);
});

describe('UnifiedSidebar: one ⋯ trigger per entry, no pin icon (objectui#12427)', () => {
  it('every menu row carries exactly one row control, the hover-revealed ⋯ trigger', async () => {
    renderSidebar();
    await tick();
    const rows = menuRows();
    expect(rows.map((row) => within(row).getByRole('link').textContent)).toEqual(['Leads', 'Accounts', 'Help']);
    for (const row of rows) {
      const controls = row.querySelectorAll('[data-sidebar="menu-action"]');
      expect(controls).toHaveLength(1);
      expect(controls[0]).toHaveAttribute('data-testid', 'sidebar-item-menu-trigger');
      expect(controls[0].className).toContain('md:opacity-0');
    }
    expect(screen.queryAllByRole('button', { name: /^(Pin|Unpin) / })).toHaveLength(0);
  });

  it('an object entry\'s menu lists four entries for an admin who may author metadata', async () => {
    renderSidebar();
    expect(await openMenu('Leads')).toEqual(['Add to favorites', 'Open in new tab', 'Copy link', 'Object settings']);
  });

  it('and three for a non-admin', async () => {
    viewer.isAdmin = false;
    renderSidebar();
    expect(await openMenu('Leads')).toEqual(['Add to favorites', 'Open in new tab', 'Copy link']);
  });

  it('a right-click on the row opens the same menu', async () => {
    renderSidebar();
    await tick();
    fireEvent.contextMenu(screen.getByRole('link', { name: 'Leads' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((el) => el.textContent)).toEqual(['Add to favorites', 'Open in new tab', 'Copy link', 'Object settings']);
  });

  it('Add to favorites writes one nav pin, lands the entry at the top, and the entry then reads Remove', async () => {
    renderSidebar();
    await openMenu('Leads');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add to favorites' }));
    await waitFor(() => expect(favoritesSection()).not.toBeNull());
    expect(favoriteLabels()).toEqual(['Leads']);

    const stored = JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]') as FavoriteItem[];
    expect(stored.map((f) => [f.id, f.type, f.pinned])).toEqual([['nav:nav_leads', 'nav', true]]);

    expect((await openMenu('Leads', favoritesSection()!))[0]).toBe('Remove from favorites');
  });

  it('on a phone no menu entry has a trigger, as no entry had a pin icon', async () => {
    setViewportWidth(375);
    renderSidebar();
    await tick();
    expect(screen.queryAllByTestId('sidebar-item-menu-trigger')).toHaveLength(0);
  });
});

describe('UnifiedSidebar: the Favorites section sits at the top (objectui#12427)', () => {
  it('a stored object and record favorite render in the top section, as stored, with no rewrite', async () => {
    seed([OBJECT_FAVORITE, RECORD_FAVORITE]);
    const before = localStorage.getItem(STORE_KEY);
    renderSidebar();
    await tick();

    expect(favoriteLabels()).toEqual(['Deals', 'Acme']);
    expect(within(favoritesSection()!).getByRole('link', { name: /Acme/ })).toHaveAttribute('href', RECORD_FAVORITE.href);
    expect(localStorage.getItem(STORE_KEY)).toBe(before);
  });

  it('the section comes before the menu and Recent, and no Favorites group follows Recent', async () => {
    seed([RECORD_FAVORITE]);
    recent.items = [RECENT];
    renderSidebar();
    await tick();

    expect(groupLabels()).toEqual(['Favorites', 'Recent']);
    const favorites = favoritesSection()!;
    const firstMenuRow = menuRows()[0];
    expect(favorites.compareDocumentPosition(firstMenuRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a pinned entry and a stored favorite share the one section, pinned entries first', async () => {
    seed([
      RECORD_FAVORITE,
      { id: 'nav:nav_accounts', label: 'nav_accounts', href: '', type: 'nav', navId: 'nav_accounts', pinned: true, favoritedAt: '2026-10-03T00:00:00.000Z' },
    ]);
    renderSidebar();
    await tick();
    expect(screen.getAllByText('Favorites')).toHaveLength(1);
    expect(favoriteLabels()).toEqual(['Accounts', 'Acme']);
  });

  it('a stored favorite\'s menu removes it; Object settings shows for an object favorite and not for a record', async () => {
    seed([OBJECT_FAVORITE, RECORD_FAVORITE]);
    renderSidebar();
    await tick();

    expect(await openMenu('Deals')).toEqual(['Remove from favorites', 'Open in new tab', 'Copy link', 'Object settings']);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryAllByRole('menuitem')).toHaveLength(0));

    expect(await openMenu('Acme')).toEqual(['Remove from favorites', 'Open in new tab', 'Copy link']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from favorites' }));
    await waitFor(() => expect(favoriteLabels()).toEqual(['Deals']));
  });
});

describe('UnifiedSidebar: Object settings opens the Studio surface the app bar opens (objectui#12520, objectstack#36487)', () => {
  it('an object entry\'s Object settings opens the Data surface for its object, in the app\'s package', async () => {
    renderSidebar();
    await openMenu('Leads');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Object settings' }));
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/studio/com.acme.crm/metadata/object/crm_lead'),
    );
  });

  it('a favorite starred in another app opens that app\'s package, not this one\'s', async () => {
    seed([OTHER_APP_FAVORITE]);
    // objectstack#39946 — a business app lists its own favorites only; the
    // workbench lists every app's.
    renderSidebar({}, 'workbench');
    await tick();
    // objectstack#39945 — starred in Sales, seen in the workbench: the first
    // entry names the owning app instead of offering a toggle.
    expect(await openMenu('Quotes')).toEqual(['Starred in Sales', 'Open in new tab', 'Copy link', 'Object settings']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Object settings' }));
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent('/studio/com.acme.sales/metadata/object/sales_quote'),
    );
  });

  it('a dashboard favorite\'s menu offers no Studio entry: a dashboard is edited on its own page (objectstack#36487)', async () => {
    seed([{ id: 'dashboard:pipeline', label: 'Pipeline', href: '/apps/crm/dashboard/pipeline', type: 'dashboard', favoritedAt: '2026-10-03T00:00:00.000Z' }]);
    renderSidebar();
    await tick();
    expect(await openMenu('Pipeline')).toEqual(['Remove from favorites', 'Open in new tab', 'Copy link']);
  });
});

describe('objectstack#36141 — Favorites, Recent and the menu draw one tile per row', () => {
  const DASHBOARD_FAVORITE: FavoriteItem = {
    id: 'dashboard:pipeline',
    label: 'Pipeline',
    href: '/apps/crm/dashboard/pipeline',
    type: 'dashboard',
    favoritedAt: '2026-10-03T00:00:00.000Z',
  };
  const tileKind = (row: Element) =>
    row.querySelector('[data-object-icon-tile]') ? 'object' : row.querySelector('[data-neutral-icon-tile]') ? 'neutral' : 'none';

  it('an object or record favorite is its object’s tile, a dashboard favorite the neutral tile; no emoji', async () => {
    seed([OBJECT_FAVORITE, RECORD_FAVORITE, DASHBOARD_FAVORITE]);
    renderSidebar();
    await waitFor(() => expect(favoriteLabels()).toEqual(['Deals', 'Acme', 'Pipeline']));
    const links = within(favoritesSection()!).getAllByRole('link');
    expect(links.map(tileKind)).toEqual(['object', 'object', 'neutral']);
    expect(favoritesSection()!.textContent).not.toMatch(/[📊📈📄📋]/u);
  });

  it('a menu link that is not an object is the neutral tile beside the object rows', async () => {
    renderSidebar();
    await tick();
    expect(menuRows().map((row) => tileKind(within(row).getByRole('link')))).toEqual(['object', 'object', 'neutral']);
  });

  it('a Recent record is its object’s tile, a Recent metadata item the neutral tile', async () => {
    recent.items = [
      { id: 'record:account:1', type: 'record', label: 'Acme', href: '/apps/crm/account/record/1', visitedAt: '2026-10-08T10:00:00.000Z' },
      RECENT,
    ];
    renderSidebar();
    await tick();
    fireEvent.click(screen.getByText('Recent'));
    const group = screen.getByText('Recent').closest('[data-sidebar="group"]')!;
    expect(within(group as HTMLElement).getAllByRole('link').map(tileKind)).toEqual(['object', 'neutral']);
  });

  it('asks the objects its rows name in ONE presence read, and never asks a missing one by name (objectstack#34692)', async () => {
    seed([OBJECT_FAVORITE, RECORD_FAVORITE]);
    const calls: Array<{ names?: string[]; batch?: boolean }> = [];
    const readObjectScope = vi.fn((args: { names?: string[]; batch?: boolean }) => {
      calls.push(args);
      if (args.batch) {
        const asked = args.names ?? [];
        return { objects: asked.filter((n) => n === 'account').map((name) => ({ name, icon: 'building', color: 'teal' })), missing: asked.filter((n) => n !== 'account'), settled: true };
      }
      return { objects: (args.names ?? []).filter((n) => n === 'account').map((name) => ({ name, icon: 'building', color: 'teal' })) };
    });
    renderSidebar({ readObjectScope, getTypeStatus: () => 'idle' });
    await waitFor(() => expect(favoriteLabels()).toEqual(['Deals', 'Acme']));
    const presence = calls.filter((c) => c.batch);
    expect(presence.length).toBeGreaterThan(0);
    expect(presence.every((c) => [...(c.names ?? [])].sort().join() === 'account,crm_deal')).toBe(true);
    // `crm_deal` is missing: no by-name read names it, and its row is the neutral-coloured object tile.
    expect(calls.filter((c) => !c.batch && (c.names ?? []).includes('crm_deal'))).toEqual([]);
    const [deals, acme] = within(favoritesSection()!).getAllByRole('link');
    expect(deals.querySelector('[data-object-icon-tile]')?.getAttribute('data-object-icon-tile')).toBe('gray');
    expect(acme.querySelector('[data-object-icon-tile]')?.getAttribute('data-object-icon-tile')).toBe('teal');
  });
});

describe('UnifiedSidebar: no Favorites while the design mode is on (objectstack#36362)', () => {
  /** The shell's hold on the mode, as `ConsoleLayout` keeps it, with a switch for the test. */
  function Shell({ children }: { children: React.ReactNode }) {
    const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
    return <DesignModeProvider value={mode}>{children}</DesignModeProvider>;
  }
  function Switch() {
    const mode = useDesignMode();
    return (
      <>
        <button type="button" onClick={mode?.enter}>enter design</button>
        <button type="button" onClick={mode?.cancel}>leave design</button>
      </>
    );
  }

  it('the section (pinned entries and stored favorites) goes while the mode is on, and comes back after', async () => {
    seed([
      RECORD_FAVORITE,
      { id: 'nav:nav_accounts', label: 'nav_accounts', href: '', type: 'nav', navId: 'nav_accounts', pinned: true, favoritedAt: '2026-10-03T00:00:00.000Z' },
    ]);
    metadataState = {
      apps: [{ name: 'crm', label: 'CRM', active: true, _packageId: 'com.acme.crm', navigation: NAVIGATION }],
      objects: [],
    };
    render(
      <MemoryRouter initialEntries={['/apps/crm']}>
        <FavoritesProvider>
          <Shell>
            <Switch />
            <SidebarProvider>
              <UnifiedSidebar activeAppName="crm" />
            </SidebarProvider>
          </Shell>
        </FavoritesProvider>
      </MemoryRouter>,
    );
    await tick();
    expect(favoriteLabels()).toEqual(['Accounts', 'Acme']);

    fireEvent.click(screen.getByText('enter design'));
    expect(favoritesSection()).toBeNull();
    // The app's own entries stay, the pinned one included, in the menu, which
    // the mode's editor draws (objectstack#36363).
    const editor = await screen.findByTestId('design-mode-menu');
    expect(within(editor).getByTestId('design-menu-entry-nav_accounts')).toHaveTextContent('Accounts');

    fireEvent.click(screen.getByText('leave design'));
    expect(favoriteLabels()).toEqual(['Accounts', 'Acme']);
  });

  it('outside the mode the menu offers no 「Add menu item」 and no 「⋮」 of the editor (objectstack#36363)', async () => {
    metadataState = {
      apps: [{ name: 'crm', label: 'CRM', active: true, _packageId: 'com.acme.crm', navigation: NAVIGATION }],
      objects: [],
    };
    render(
      <MemoryRouter initialEntries={['/apps/crm']}>
        <FavoritesProvider>
          <Shell>
            <Switch />
            <SidebarProvider>
              <UnifiedSidebar activeAppName="crm" />
            </SidebarProvider>
          </Shell>
        </FavoritesProvider>
      </MemoryRouter>,
    );
    await tick();
    const editorParts = () => document.querySelectorAll('[data-testid^="design-menu-"], [data-testid="design-mode-menu"]');
    expect(menuRows().length).toBeGreaterThan(0);
    expect(editorParts()).toHaveLength(0);
    fireEvent.click(screen.getByText('enter design'));
    await screen.findByTestId('design-mode-menu');
    expect(editorParts().length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('leave design'));
    expect(editorParts()).toHaveLength(0);
  });
});

// objectstack#39946 — a business app lists its own favorites only, so a
// favorite starred in another app is seen in the workbench, which lists every
// app's; CRM no longer lists the Sales favorite at all.
describe('UnifiedSidebar: a favorite starred in another app (objectstack#39945)', () => {
  it('CRM lists its own favorite and not the one starred in Sales (objectstack#39946)', async () => {
    seed([OTHER_APP_FAVORITE, RECORD_FAVORITE]);
    renderSidebar();
    await tick();
    expect(favoriteLabels()).toEqual(['Acme']);
  });

  it('its ⋯ reads 「Starred in X」, whose submenu opens it in X or removes it', async () => {
    seed([OTHER_APP_FAVORITE, RECORD_FAVORITE]);
    renderSidebar({}, 'workbench');
    await tick();
    await openMenu('Quotes');
    const entry = screen.getByTestId('sidebar-item-menu-favorite');
    expect(entry).toHaveAttribute('data-favorite-elsewhere');
    fireEvent.keyDown(entry, { key: 'ArrowRight' });
    fireEvent.click(entry);
    expect(await screen.findByTestId('favorite-elsewhere-open')).toHaveTextContent('Open in Sales');
    fireEvent.click(screen.getByTestId('favorite-elsewhere-open'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(OTHER_APP_FAVORITE.href));
    // Opening it moves nothing: the one stored favorite keeps its address.
    const stored = JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]') as FavoriteItem[];
    expect(stored.map((f) => [f.id, f.href])).toEqual([
      [OTHER_APP_FAVORITE.id, OTHER_APP_FAVORITE.href],
      [RECORD_FAVORITE.id, RECORD_FAVORITE.href],
    ]);
  });

  it('取消收藏 from the submenu removes the one favorite', async () => {
    seed([OTHER_APP_FAVORITE, RECORD_FAVORITE]);
    renderSidebar({}, 'workbench');
    await tick();
    await openMenu('Quotes');
    const entry = screen.getByTestId('sidebar-item-menu-favorite');
    fireEvent.keyDown(entry, { key: 'ArrowRight' });
    fireEvent.click(entry);
    fireEvent.click(await screen.findByTestId('favorite-elsewhere-remove'));
    await waitFor(() => expect(favoriteLabels()).toEqual(['Acme']));
  });

  it('CONTROL: a favorite starred in this app keeps the plain Remove toggle', async () => {
    seed([OTHER_APP_FAVORITE, RECORD_FAVORITE]);
    renderSidebar();
    await tick();
    expect((await openMenu('Acme'))[0]).toBe('Remove from favorites');
    expect(screen.getByTestId('sidebar-item-menu-favorite')).not.toHaveAttribute('data-favorite-elsewhere');
  });
});
