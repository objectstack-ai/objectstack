// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * UnifiedSidebar — each user's open and closed groups are remembered in the
 * browser, and the group holding the current page opens (objectstack#39054,
 * rows 6–7 of the Setup navigation epic objectstack#39050).
 *
 * One `describe` per acceptance line of the card:
 *
 * 1. Collapse a group, reload: it stays collapsed; the key holds user, app
 *    and group (another user, or the same group id in another app, does not
 *    see the choice).
 * 2. The user's choice wins over the author's `expanded`, in both directions.
 * 3. Navigating to a page inside a collapsed group (a link, or a jump from the
 *    command palette: both are a route change) opens it, and the remembered
 *    choice is not rewritten.
 * 4. With storage throwing, the sidebar draws the author's defaults.
 *
 * The count-based collapse stays removed: that is pinned, unedited, by
 * `UnifiedSidebar.groupDefaultOpen-13336.test.tsx`.
 *
 * Harness: that file's provider / chrome mocks, with `useAuth` answering a
 * signed-in user the test chooses; `@object-ui/layout` and
 * `@object-ui/components` stay REAL.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router-dom';
import type { NavigationItem } from '@object-ui/types';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
    language: 'en',
  }),
  useObjectLabel: () => ({
    objectLabel: ({ label }: { label?: string }) => label,
    viewLabel: (_o: string, _v: string, fallback?: string) => fallback,
    dashboardLabel: ({ label }: { label?: string }) => label,
    appLabel: ({ label }: { label?: string }) => label,
  }),
}));

let signedInUserId: string | null = 'user_ada';
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: signedInUserId ? { id: signedInUserId } : null, activeOrganization: null }),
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
}));

vi.mock('../../utils/getIcon', () => ({ getIcon: () => () => null }));
vi.mock('../../hooks/useRecentItems', () => ({ useRecentItems: () => ({ recentItems: [] }) }));
vi.mock('../../hooks/useFavorites', () => ({
  useFavorites: () => ({ favorites: [], removeFavorite: vi.fn() }),
}));
vi.mock('../../hooks/useNavPins', () => ({
  useNavPins: () => ({ togglePin: vi.fn(), applyPins: (items: unknown) => items }),
}));
vi.mock('../../hooks/useNavActionDispatch', () => ({
  useNavActionDispatch: () => vi.fn(),
}));
vi.mock('../../context/NavigationContext', () => ({
  useNavigationContext: () => ({ context: 'app', currentAppName: 'setup' }),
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

const entries = (prefix: string, count: number): NavigationItem[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `nav_${prefix}_${i + 1}`,
    type: 'object',
    objectName: `${prefix}_${i + 1}`,
    label: `${prefix} ${i + 1}`,
  })) as NavigationItem[];

/** An undeclared group (opens by default) and a group declared closed. */
const NAVIGATION: NavigationItem[] = [
  { id: 'group_configuration', type: 'group', label: 'Configuration', children: entries('config', 4) },
  { id: 'group_advanced', type: 'group', label: 'Advanced', expanded: false, children: entries('advanced', 3) },
] as NavigationItem[];

/** The key the card asks for: user, app, group. */
const keyFor = (user: string, app: string, group: string) => `nav-group-open:${user}:/apps/${app}:${group}`;

/** The router's `navigate`, handed out after commit: a route change as a link or the command palette makes it. */
let navigateTo: NavigateFunction | null = null;
const holdNavigate = (navigate: NavigateFunction) => {
  navigateTo = navigate;
};
function NavigatorHandle() {
  const navigate = useNavigate();
  React.useEffect(() => holdNavigate(navigate), [navigate]);
  return null;
}

/** One page load: a fresh mount of the sidebar, as a reload gives. */
function load(path = '/apps/setup', app = 'setup') {
  metadataState = {
    apps: [
      { name: 'setup', label: 'Setup', active: true, navigation: NAVIGATION },
      { name: 'crm', label: 'CRM', active: true, navigation: NAVIGATION },
    ],
    objects: [],
  };
  return render(
    <MemoryRouter initialEntries={[path]}>
      <NavigatorHandle />
      <SidebarProvider>
        <UnifiedSidebar activeAppName={app} />
      </SidebarProvider>
    </MemoryRouter>,
  );
}

function reload(path?: string, app?: string) {
  cleanup();
  return load(path, app);
}

/** Every key of the group-memory family in storage, read through `Storage.key`. */
function storedGroupKeys(): string[] {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key?.startsWith('nav-group-open:')) keys.push(key);
  }
  return keys;
}

const disclosure = (label: string) => screen.getByRole('button', { name: label });
const expanded = (label: string) => disclosure(label).getAttribute('aria-expanded');

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  signedInUserId = 'user_ada';
  navigateTo = null;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('UnifiedSidebar — a collapsed group stays collapsed after a reload, keyed by user, app and group (objectstack#39054)', () => {
  it('collapse, reload: still collapsed, and the choice sits under the user + app + group key', () => {
    load();
    expect(expanded('Configuration')).toBe('true');
    fireEvent.click(disclosure('Configuration'));
    expect(expanded('Configuration')).toBe('false');
    expect(localStorage.getItem(keyFor('user_ada', 'setup', 'group_configuration'))).toBe('closed');

    reload();
    expect(expanded('Configuration')).toBe('false');
    expect(screen.queryByRole('link', { name: 'config 1' })).not.toBeInTheDocument();
  });

  it('another user on the same browser does not get the choice', () => {
    load();
    fireEvent.click(disclosure('Configuration'));

    signedInUserId = 'user_grace';
    reload();
    expect(expanded('Configuration')).toBe('true');
  });

  it('the same group id in another app does not get the choice', () => {
    load();
    fireEvent.click(disclosure('Configuration'));

    reload('/apps/crm', 'crm');
    expect(expanded('Configuration')).toBe('true');
    expect(screen.getByRole('link', { name: 'config 1' })).toHaveAttribute('href', '/apps/crm/config_1');
  });

  it('with no signed-in user nothing is written, so no choice can reach anyone else', () => {
    signedInUserId = null;
    load();
    fireEvent.click(disclosure('Configuration'));
    expect(expanded('Configuration')).toBe('false');
    expect(storedGroupKeys()).toEqual([]);

    reload();
    expect(expanded('Configuration')).toBe('true');
  });
});

describe('UnifiedSidebar — the user\'s choice wins over the author\'s `expanded` (objectstack#39054)', () => {
  it('a group declared `expanded: false` that the user opened is open after a reload', () => {
    load();
    expect(expanded('Advanced')).toBe('false');
    fireEvent.click(disclosure('Advanced'));
    expect(localStorage.getItem(keyFor('user_ada', 'setup', 'group_advanced'))).toBe('open');

    reload();
    expect(expanded('Advanced')).toBe('true');
    expect(screen.getByRole('link', { name: 'advanced 1' })).toBeInTheDocument();
  });

  it('a group open by default that the user closed is closed after a reload', () => {
    localStorage.setItem(keyFor('user_ada', 'setup', 'group_configuration'), 'closed');
    load();
    expect(expanded('Configuration')).toBe('false');
    expect(expanded('Advanced')).toBe('false');
  });
});

describe('UnifiedSidebar — moving to a page inside a collapsed group opens it without rewriting the choice (objectstack#39054)', () => {
  it('a route change into the collapsed group opens it; the stored choice stays "closed"', () => {
    load();
    fireEvent.click(disclosure('Configuration'));
    expect(expanded('Configuration')).toBe('false');

    act(() => navigateTo!('/apps/setup/config_3'));
    expect(expanded('Configuration')).toBe('true');
    expect(screen.getByRole('link', { name: 'config 3' })).toBeInTheDocument();
    expect(localStorage.getItem(keyFor('user_ada', 'setup', 'group_configuration'))).toBe('closed');

    // Back on a page outside the group, a reload shows it as the user left it.
    reload('/apps/setup');
    expect(expanded('Configuration')).toBe('false');
  });

  it('a group declared closed opens on a route change into it, and nothing is written', () => {
    load();
    act(() => navigateTo!('/apps/setup/advanced_2'));
    expect(expanded('Advanced')).toBe('true');
    expect(localStorage.getItem(keyFor('user_ada', 'setup', 'group_advanced'))).toBeNull();
  });

  it('loading a page inside a group remembered closed opens it, and the choice stays "closed"', () => {
    localStorage.setItem(keyFor('user_ada', 'setup', 'group_configuration'), 'closed');
    load('/apps/setup/config_2');
    expect(expanded('Configuration')).toBe('true');
    expect(localStorage.getItem(keyFor('user_ada', 'setup', 'group_configuration'))).toBe('closed');
  });

  it('collapsing the group again on the same page keeps it collapsed until the route moves back in', () => {
    load('/apps/setup/config_2');
    fireEvent.click(disclosure('Configuration'));
    expect(expanded('Configuration')).toBe('false');

    act(() => navigateTo!('/apps/setup/advanced_1'));
    expect(expanded('Configuration')).toBe('false');

    act(() => navigateTo!('/apps/setup/config_2'));
    expect(expanded('Configuration')).toBe('true');
    expect(localStorage.getItem(keyFor('user_ada', 'setup', 'group_configuration'))).toBe('closed');
  });
});

describe('UnifiedSidebar — storage that throws leaves the author\'s defaults (objectstack#39054)', () => {
  it('reads and writes that throw draw the authored state, and a toggle still works for the session', () => {
    // A storage whose every call throws, as blocked site data answers. Stubbed
    // as a whole object, not by patching `Storage.prototype`: happy-dom binds a
    // method onto the instance the first time it is read, so a prototype patch
    // made after the store was touched is never seen (vitest.setup.base.ts).
    const calls: string[] = [];
    const denied = (name: string) => (...args: unknown[]) => {
      calls.push(`${name}:${String(args[0])}`);
      throw new DOMException('The operation is insecure.', 'SecurityError');
    };
    vi.stubGlobal('localStorage', {
      getItem: denied('getItem'),
      setItem: denied('setItem'),
      removeItem: denied('removeItem'),
      clear: denied('clear'),
      key: denied('key'),
      length: 0,
    });
    expect(window.localStorage.getItem).toBe(globalThis.localStorage.getItem);

    load();
    expect(expanded('Configuration')).toBe('true');
    expect(expanded('Advanced')).toBe('false');
    expect(calls).toContain(`getItem:${keyFor('user_ada', 'setup', 'group_advanced')}`);

    fireEvent.click(disclosure('Advanced'));
    expect(expanded('Advanced')).toBe('true');
    expect(calls).toContain(`setItem:${keyFor('user_ada', 'setup', 'group_advanced')}`);
  });
});
