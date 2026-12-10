/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack-ai/objectstack#40661 — the app root reached through the app's
 * NAME alias moves to the app's one address first, and lands from there.
 *
 * The alias root used to start two `replace` redirects at once: the canonical
 * move (`/apps/NAME` to `/apps/PACKAGE_ID`) and the app root's landing, which
 * is relative to the URL and so was built on the alias
 * (`/apps/NAME/LANDING`). In a browser the committed location lags the URL
 * for a moment after a `replace`; the alias landing then took a third
 * redirect, and a palette open (`?palette=1`) asked in that window was
 * resolved against the alias root and dropped by the canonical move of the
 * alias landing, replayed with that render's empty search. Now the landing
 * holds its skeleton while the canonical move is pending, so the alias root
 * makes one move, and the landing is built on the package id.
 *
 * Observed at the navigator (every `push` / `replace` the router is asked to
 * make, as the browser probe logged `history.replaceState`), so a navigation
 * React batches away before it commits is still seen.
 *
 * Direction, written before the run: on the pre-fix wiring the alias-root case
 * is RED (an alias landing is navigated to); the package-id root is GREEN on
 * both sides.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, cleanup, waitFor, screen, act } from '@testing-library/react';
import {
  Routes,
  Route,
  unstable_HistoryRouter as HistoryRouter,
  UNSAFE_createMemoryHistory as createMemoryHistory,
} from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';

vi.mock('../../context/RecentItemsProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecentItems: () => ({ recentItems: [], addRecentItem: () => {}, clearRecentItems: () => {} }),
}));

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

vi.mock('../../layout/ConsoleLayout', () => ({
  ConsoleLayout: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="console-layout">{children}</div>
  ),
}));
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

/** The showcase app as the catalog serves it: a name AND a package id. */
const SHOWCASE = {
  name: 'showcase_app',
  label: 'Showcase',
  _packageId: 'com.example.showcase',
  isDefault: true,
  navigation: [{ id: 'tasks', type: 'object', objectName: 'showcase_task', label: 'Tasks' }],
};

const OBJECTS = [{ name: 'showcase_task', label: 'Task', pluralLabel: 'Tasks', fields: { title: { type: 'text' } } }];

/** The catalog a test serves. One value per test: the route's effects key on its members. */
const { metadataRef } = vi.hoisted(() => ({ metadataRef: { current: null as unknown } }));
function serve(apps: unknown[]): void {
  metadataRef.current = {
    apps,
    objects: OBJECTS,
    loading: false,
    ensureType: undefined,
    error: null,
    refresh: async () => {},
  };
}
vi.mock('../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => metadataRef.current,
}));

const ACTION_RUNNER = { execute: () => {}, runner: { registerHandler: () => {}, getContext: () => ({}) } };
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useActionRunner: () => ACTION_RUNNER,
  useGlobalUndo: () => {},
  useMutationInvalidationBridge: () => {},
}));

import { AppContent } from '../AppContent';

afterEach(cleanup);

/**
 * Mount the console's app router at `entry` on a history whose URL moves at
 * once while the router hears of each move only when `release()` is called:
 * the browser's lag between the URL and the committed location, held open.
 * Returns the navigations the router is asked to make, in order.
 */
function visit(entry: string) {
  const history = createMemoryHistory({ initialEntries: [entry], v5Compat: true });
  const asked: string[] = [];
  const spell = (to: unknown): string =>
    typeof to === 'string'
      ? to
      : `${(to as { pathname?: string }).pathname ?? ''}${(to as { search?: string }).search ?? ''}${(to as { hash?: string }).hash ?? ''}`;
  const push = history.push.bind(history);
  const replace = history.replace.bind(history);
  history.push = (to, state) => {
    asked.push(spell(to));
    push(to, state);
  };
  history.replace = (to, state) => {
    asked.push(spell(to));
    replace(to, state);
  };
  let held = true;
  const heldUpdates: Array<() => void> = [];
  const listen = history.listen.bind(history);
  history.listen = (listener) =>
    listen((update) => {
      if (held) heldUpdates.push(() => listener(update));
      else listener(update);
    });
  const release = () => {
    held = false;
    act(() => {
      for (const deliver of heldUpdates.splice(0)) deliver();
    });
  };
  const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
  render(
    <I18nProvider instance={i18n}>
      <HistoryRouter history={history as never}>
        <Routes>
          <Route path="/apps/:appName/*" element={<AppContent />} />
        </Routes>
      </HistoryRouter>
    </I18nProvider>,
  );
  return { history, asked, release };
}

/** Wait, while the router is held, for it to be asked more than `n` navigations; answer how many it was asked. */
async function askedWhileHeld(asked: string[], n: number): Promise<number> {
  await waitFor(() => expect(asked.length).toBeGreaterThan(n), { timeout: 1500 }).catch(() => undefined);
  return asked.length;
}

describe('the alias app root moves to the app\'s one address before it lands (objectstack-ai/objectstack#40661)', () => {
  it('while the canonical move is not yet committed, the alias root asks no landing on the alias', async () => {
    serve([SHOWCASE]);
    const { history, asked, release } = visit('/apps/showcase_app?palette=1');
    await waitFor(() => expect(asked[0]).toBe('/apps/com.example.showcase?palette=1'));
    // The committed location is still the alias root: its landing waits for
    // the move instead of building a landing on the alias.
    await askedWhileHeld(asked, 1);
    expect(asked.filter((to) => to.startsWith('/apps/showcase_app'))).toEqual([]);
    expect(asked).toEqual(['/apps/com.example.showcase?palette=1']);
    // Once the move commits, the landing is built on the package id, search kept.
    release();
    await screen.findByTestId('object-view', undefined, { timeout: 5000 });
    expect(history.location.pathname).toBe('/apps/com.example.showcase/showcase_task');
    expect(history.location.search).toBe('?palette=1');
    expect(asked.filter((to) => to.startsWith('/apps/showcase_app'))).toEqual([]);
  });

  it('CONTROL: the package-id root lands while the router is held — the hold does not hide a landing', async () => {
    serve([SHOWCASE]);
    const { asked, release } = visit('/apps/com.example.showcase?palette=1');
    await askedWhileHeld(asked, 0);
    expect(asked).toEqual(['/apps/com.example.showcase/showcase_task?palette=1']);
    release();
    await screen.findByTestId('object-view', undefined, { timeout: 5000 });
  });
});
