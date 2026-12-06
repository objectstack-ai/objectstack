// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * UnifiedSidebar — 收藏 / Favorites and 最近使用 / Recent are disclosures whose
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
 *    still lists its own entries (`UnifiedSidebar.recentThisApp-36112.test.tsx`).
 *
 * Harness: `UnifiedSidebar.recentThisApp-36112.test.tsx`'s, with the favorites
 * store answering one starred dashboard.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

/** What the recent-items store holds, swapped per test. */
const recent = vi.hoisted(() => ({ items: [] as unknown[] }));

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
    favorites: [STARRED_DASHBOARD],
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

// The sidebar's source reaches `@objectstack/lint` lazily; its load is paid at collection.
import '@objectstack/lint';
import { SidebarProvider } from '@object-ui/components';
import { UnifiedSidebar } from '../UnifiedSidebar';
import { UserStateAdaptersProvider } from '../../context/UserStateAdapters';
import { SidebarSectionsProvider, SIDEBAR_SECTIONS_PREFERENCE_KEY } from '../../context/SidebarSectionsProvider';
import { autoTileColor } from '../appTileColors';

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

function renderSidebar(app: string) {
  metadataState = { apps: APPS, objects: [] };
  return render(
    <MemoryRouter initialEntries={[`/apps/${app}`]}>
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
    const first = renderSidebar('crm');
    await user.click(favoritesButton());
    await user.click(recentButton());
    first.unmount();

    renderSidebar('hr');
    expect(favoritesButton()).toHaveAttribute('aria-expanded', 'false');
    expect(recentButton()).toHaveAttribute('aria-expanded', 'true');
    expect(within(group(recentButton())).getByRole('link', { name: /Jane Doe/ })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(SIDEBAR_SECTIONS_PREFERENCE_KEY)!)).toEqual([{ favorites: false, recent: true }]);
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
