/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack-ai/objectstack#40661 — the app root reached through the app's
 * NAME alias moves onto the app's one address and lands in ONE redirect.
 *
 * The alias root used to start two `replace` redirects: the canonical move
 * (`/apps/NAME` to `/apps/PACKAGE_ID`) and the app root's landing, which is
 * relative to the URL. In a browser the committed location lags the URL for a
 * moment after a `replace`, so the landing was built from the alias root the
 * browser had already left (`/apps/NAME/LANDING`) and needed a move of its
 * own; and a palette open (`?palette=1`) asked in that window was dropped by
 * whichever of those redirects ran after it, from a render that still held the
 * empty search. Now the alias root redirects once, straight to the landing on
 * the package id; a root that opens no landing moves to the package id's root.
 *
 * Observed at the navigator (every `push` / `replace` the router is asked to
 * make, as the browser probe logged `history.replaceState`), with the router
 * held behind the URL as the browser holds it, so a navigation asked from a
 * stale render is seen even though nothing commits it.
 *
 * Direction, written before the run: on the pre-fix wiring the alias-root case
 * is RED (two redirects: the move, then a landing on the alias); the
 * package-id root and the alias root of an app with no landing are GREEN on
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
// Paid during collection, not inside a case's clock: the console's pages
// load these lazily (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';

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

// The shell's own hold on the design mode, arrival read included, over a bare frame.
vi.mock('../../layout/ConsoleLayout', async () => {
  const { useDesignModeController } = await import('../../layout/designMode');
  const { useDesignModeArrival } = await import('../../layout/useDesignModeArrival');
  return {
    ConsoleLayout: ({ children }: { children?: React.ReactNode }) => {
      const mode = useDesignModeController({ appName: 'showcase_app', appBasePath: '/apps/com.example.showcase', enabled: true });
      useDesignModeArrival(mode, true);
      return (
        <div data-testid="console-layout" data-design-mode={mode.active ? 'on' : 'off'}>
          {children}
        </div>
      );
    },
  };
});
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
import { designModeAddDashboardArrival } from '../../layout/designModeArrival';

// The no-landing screen reads the app's stored menu for a caller who can grant
// access; one double for the whole file, never torn down while a tree is up.
vi.stubGlobal(
  'fetch',
  vi.fn(async () => new Response(JSON.stringify({ effective: { name: 'showcase_app', navigation: [] } }), { status: 200 })),
);

afterEach(cleanup);

/**
 * Mount the console's app router at `entry` on a history whose URL moves at
 * once while the router hears of each move only when `release()` is called:
 * the browser's lag between the URL and the committed location, held open.
 * Returns the navigations the router is asked to make, in order.
 */
function visit(entry: string | { pathname: string; state: unknown }) {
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

describe('the alias app root moves onto the app\'s one address and lands in one redirect (objectstack-ai/objectstack#40661)', () => {
  it('the alias root asks one navigation: the landing on the package id, search kept', async () => {
    serve([SHOWCASE]);
    const { history, asked, release } = visit('/apps/showcase_app?palette=1');
    // Held behind the URL, as the browser holds the router after a `replace`:
    // nothing more may be asked from the alias root once its redirect is out.
    await askedWhileHeld(asked, 1);
    expect(asked).toEqual(['/apps/com.example.showcase/showcase_task?palette=1']);
    release();
    await screen.findByTestId('object-view', undefined, { timeout: 5000 });
    expect(history.location.pathname).toBe('/apps/com.example.showcase/showcase_task');
    expect(history.location.search).toBe('?palette=1');
    expect(asked).toEqual(['/apps/com.example.showcase/showcase_task?palette=1']);
  });

  it('CONTROL: the package-id root lands in one redirect', async () => {
    serve([SHOWCASE]);
    const { asked, release } = visit('/apps/com.example.showcase?palette=1');
    await askedWhileHeld(asked, 1);
    expect(asked).toEqual(['/apps/com.example.showcase/showcase_task?palette=1']);
    release();
    await screen.findByTestId('object-view', undefined, { timeout: 5000 });
  });

  it('CONTROL: the alias root of an app with no landing still moves onto the package id', async () => {
    serve([{ ...SHOWCASE, navigation: [] }]);
    const { history, asked, release } = visit('/apps/showcase_app?palette=1');
    await askedWhileHeld(asked, 1);
    expect(asked).toEqual(['/apps/com.example.showcase?palette=1']);
    release();
    await waitFor(() => expect(history.location.pathname).toBe('/apps/com.example.showcase'));
    expect(history.location.search).toBe('?palette=1');
  });
});

/*
 * A Studio dashboard list's 「New」 opens the app at its root with the arrival
 * that enters the design mode in the navigation state. The shell clears the
 * arrival with a `replace` of the root while the root redirects to its landing:
 * whichever is asked LAST is where the browser stays. With the clear last, the
 * address was the root again, its one redirect spent, and the skeleton stood
 * there for good.
 */
describe('the app root still lands when the visit enters the design mode (objectstack-ai/objectstack#45397)', () => {
  const ARRIVAL = designModeAddDashboardArrival('/studio/com.example.showcase/metadata/dashboard');

  it('the arrival is cleared before the root redirects, so the app opens on its landing with the mode on', async () => {
    serve([SHOWCASE]);
    const { history, asked, release } = visit({ pathname: '/apps/com.example.showcase', state: ARRIVAL });
    await askedWhileHeld(asked, 1);
    expect(asked).toEqual(['/apps/com.example.showcase', '/apps/com.example.showcase/showcase_task']);
    release();
    await screen.findByTestId('object-view', undefined, { timeout: 5000 });
    expect(history.location.pathname).toBe('/apps/com.example.showcase/showcase_task');
    expect(history.location.state).toBeNull();
    expect(screen.getByTestId('console-layout')).toHaveAttribute('data-design-mode', 'on');
  });

  it('CONTROL: an app with no landing stays at its root, says so, and the arrival is cleared there', async () => {
    serve([{ ...SHOWCASE, navigation: [] }]);
    const { history, asked, release } = visit({ pathname: '/apps/com.example.showcase', state: ARRIVAL });
    await askedWhileHeld(asked, 0);
    release();
    await screen.findByTestId('app-no-access-empty-state');
    expect(asked).toEqual(['/apps/com.example.showcase']);
    expect(history.location.state).toBeNull();
    expect(screen.getByTestId('console-layout')).toHaveAttribute('data-design-mode', 'on');
  });
});
