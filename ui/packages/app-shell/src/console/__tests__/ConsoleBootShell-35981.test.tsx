// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#35981 — the console's boot fallback draws the chrome's empty
 * frame on an app route once the session has answered with a user, and the
 * splash everywhere else.
 *
 * The frame is what a full-page open of an app route shows while the gates
 * after the session read are out (the adapter, the organization list, the
 * permission answer, the app list and the admin verdict). What those gates
 * exist for is pinned here as what the frame does NOT draw: no app name, no
 * navigation entry, nothing to press. It also stays the boot wait
 * (`data-boot-splash`), so what waits for the first paint past the splash
 * still waits.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const authState = vi.hoisted(() => ({
  isLoading: false,
  user: { id: 'u_35981', name: 'Ada Admin' } as { id: string; name: string } | null,
}));
vi.mock('@object-ui/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/auth')>();
  return { ...actual, useAuth: () => authState };
});

import { ConsoleBootFallback, ConsoleBootShell } from '../ConsoleBootShell';
import { LoadingFallback } from '../ConsoleShell';
import { RedirectWithRouteSkeleton, RedirectWithSplash } from '../../chrome/RedirectWithSplash';
import { LAST_LANDING_KIND_KEY } from '../lastLandingKind';

const RECORD = '/apps/crm/account/record/acc_1';

afterEach(() => {
  cleanup();
  authState.isLoading = false;
  authState.user = { id: 'u_35981', name: 'Ada Admin' };
});

function at(path: string, element: React.ReactNode) {
  return render(<MemoryRouter initialEntries={[path]}>{element}</MemoryRouter>);
}

const shell = () => document.querySelector('[data-boot-shell]');
const splashMarker = () => document.querySelector('[data-boot-splash]');

describe('the console boot fallback (objectstack#35981)', () => {
  it('draws the chrome frame on an app route once the session has a user', () => {
    at(RECORD, <ConsoleBootFallback />);
    expect(shell()).not.toBeNull();
    // Still the boot wait: readiness waits and first-paint-deferred reads key on it.
    expect(shell()).toHaveAttribute('data-boot-splash');
    // The sidebar and the route slot, the slot shaped like a record page.
    expect(document.querySelector('[data-sidebar="sidebar"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="route-metadata-skeleton"]')).not.toBeNull();
  });

  it('is what the shared LoadingFallback draws', () => {
    at(RECORD, <LoadingFallback />);
    expect(shell()).not.toBeNull();
  });

  it('is what a boot redirect paints during its hand-off, so the hand-off changes no pixels', () => {
    // The redirect fires from inside a gate that was drawing the frame
    // (`RequireOrganization` -> `/organizations`, `AppContent` -> home): it
    // paints the same frame until the destination renders.
    render(
      <MemoryRouter initialEntries={[RECORD]}>
        <Routes>
          <Route path="/apps/*" element={<RedirectWithSplash to="/organizations" replace />} />
          <Route path="/organizations" element={<div data-testid="organizations" />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(document.querySelector('[data-testid="organizations"]')).not.toBeNull();
    cleanup();
    // Measured at its first commit, before its navigation runs.
    let frameAtCommit: Element | null = null;
    function Probe() {
      React.useLayoutEffect(() => {
        frameAtCommit = shell();
      });
      return null;
    }
    render(
      <MemoryRouter initialEntries={[RECORD]}>
        <RedirectWithSplash to="/organizations" replace />
        <Probe />
      </MemoryRouter>,
    );
    expect(frameAtCommit).not.toBeNull();
  });

  it('draws no app, no navigation entry and nothing to press', () => {
    at(RECORD, <ConsoleBootShell />);
    const frame = shell()!;
    // The app list decides which app this is, the permission answer and the
    // admin verdict which entries exist: the frame shows none of it.
    expect(frame.textContent?.trim()).toBe('');
    expect(frame.querySelectorAll('a, button, input, [role="menuitem"], [role="link"]')).toHaveLength(0);
  });

  it('draws the shape the chrome will have on each route and width', () => {
    // The frame reads the same predicates as `ConsoleLayout`, so nothing it
    // draws is taken away when the chrome lands: from 768 px up no top bar,
    // and the sidebar's head (app menu, search, bell) and foot (account)
    // (objectstack#36112); a phone keeps the bar, but not on a record page
    // (objectstack#28483); an app's docs page is drawn like every other app
    // page from 768 px up (objectstack#37150), and on a phone has no sidebar
    // and keeps the bar (objectstack#35424).
    const width = window.innerWidth;
    const setWidth = (w: number) =>
      Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
    const sidebar = () => shell()!.querySelector('[data-sidebar="sidebar"]');
    const header = () => shell()!.querySelector('header');
    const head = () => shell()!.querySelector('[data-boot-sidebar-head]');
    const foot = () => shell()!.querySelector('[data-boot-sidebar-foot]');
    try {
      setWidth(1440);
      for (const path of [RECORD, '/apps/crm/account', '/apps/crm/docsearch', '/apps/crm/docs/manual/intro']) {
        at(path, <ConsoleBootShell />);
        expect(header(), path).toBeNull();
        expect(sidebar(), path).not.toBeNull();
        expect(head(), path).not.toBeNull();
        expect(foot(), path).not.toBeNull();
        cleanup();
      }
      setWidth(768);
      at('/apps/crm/docs/manual/intro', <ConsoleBootShell />);
      expect(header(), 'docs @768').toBeNull();
      expect(head(), 'docs @768').not.toBeNull();
      cleanup();
      setWidth(375);
      at('/apps/crm/docs/manual/intro', <ConsoleBootShell />);
      expect(sidebar(), 'docs @375').toBeNull();
      expect(header(), 'docs @375').not.toBeNull();
      cleanup();

      setWidth(375);
      at(RECORD, <ConsoleBootShell />);
      expect(header()).toBeNull();
      cleanup();
      at('/apps/crm/account', <ConsoleBootShell />);
      expect(header()).not.toBeNull();
      // The phone drawer has no head or foot: the bar carries those.
      expect(head()).toBeNull();
      expect(foot()).toBeNull();
      cleanup();
    } finally {
      setWidth(width);
    }
  });

  it('keeps the splash while the session read is out, off an app route, and with no user', () => {
    authState.isLoading = true;
    at(RECORD, <ConsoleBootFallback />);
    expect(shell()).toBeNull();
    expect(splashMarker()).not.toBeNull();
    cleanup();

    authState.isLoading = false;
    authState.user = null;
    at(RECORD, <ConsoleBootFallback />);
    expect(shell()).toBeNull();
    expect(splashMarker()).not.toBeNull();
    cleanup();

    authState.user = { id: 'u_35981', name: 'Ada Admin' };
    for (const path of ['/home', '/login', '/forms/intake', '/apps']) {
      at(path, <ConsoleBootFallback />);
      expect(shell(), path).toBeNull();
      expect(splashMarker(), path).not.toBeNull();
      cleanup();
    }
  });

  it('keeps the splash outside a router (a host that mounts the shell bare)', () => {
    render(<ConsoleBootFallback />);
    expect(shell()).toBeNull();
    expect(splashMarker()).not.toBeNull();
  });
});

describe('the route slot\'s skeleton comes from the URL alone (objectstack#39926)', () => {
  const slotKind = () =>
    document.querySelector('[data-testid="route-metadata-skeleton"]')?.getAttribute('data-skeleton-kind');

  it('the boot frame draws the kind the URL names, whatever the route reads', () => {
    // A page route reads `page` and `object`, a dashboard `dashboard` and
    // `object`: the shape is the route's, not the first read still out.
    for (const [path, kind] of [
      ['/apps/crm/page/welcome', 'page'],
      ['/apps/crm/dashboard/pipeline', 'dashboard'],
      [RECORD, 'detail'],
      ['/apps/crm/account', 'grid'],
      ['/apps/crm/account?form=new', 'detail'],
      ['/apps/crm', 'home'],
    ] as const) {
      at(path, <ConsoleBootShell />);
      expect(slotKind(), path).toBe(kind);
      cleanup();
    }
  });

  it('a redirect inside the chrome paints the destination\'s skeleton at its first commit, then the destination', () => {
    let atCommit: string | null | undefined;
    function Probe() {
      React.useLayoutEffect(() => {
        atCommit = document
          .querySelector('[data-testid="route-redirect-skeleton"]')
          ?.getAttribute('data-skeleton-kind');
      });
      return null;
    }
    render(
      <MemoryRouter initialEntries={['/apps/crm']}>
        <RedirectWithRouteSkeleton to="/apps/crm/page/welcome" replace />
        <Probe />
      </MemoryRouter>,
    );
    expect(atCommit).toBe('page');
    cleanup();

    render(
      <MemoryRouter initialEntries={['/apps/crm']}>
        <Routes>
          <Route path="/apps/crm" element={<RedirectWithRouteSkeleton to="/apps/crm/dashboard/pipeline" replace />} />
          <Route path="/apps/crm/dashboard/pipeline" element={<div data-testid="dashboard" />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(document.querySelector('[data-testid="dashboard"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="route-redirect-skeleton"]')).toBeNull();
  });
});

describe('the kept landing kind on the app root, `/` and `/home` (objectstack#39928)', () => {
  const slotKind = () =>
    document.querySelector('[data-testid="route-metadata-skeleton"]')?.getAttribute('data-skeleton-kind');
  const setWidth = (w: number) =>
    Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
  const width = window.innerWidth;
  afterEach(() => {
    setWidth(width);
    localStorage.clear();
  });

  it('the app root draws the kind its last landing drew from 768 px up, and `home` on a phone, whose root is its menu', () => {
    setWidth(1440);
    at('/apps/crm', <ConsoleBootShell />);
    expect(slotKind(), 'nothing kept').toBe('home');
    cleanup();
    localStorage.setItem(LAST_LANDING_KIND_KEY, 'workbench-home');
    at('/apps/crm', <ConsoleBootShell />);
    expect(slotKind()).toBe('workbench-home');
    cleanup();
    // A route the URL names keeps its own kind.
    at('/apps/crm/account', <ConsoleBootShell />);
    expect(slotKind()).toBe('grid');
    cleanup();
    setWidth(375);
    at('/apps/crm', <ConsoleBootShell />);
    expect(slotKind(), 'phone').toBe('home');
  });

  it('`/` and `/home` draw the frame in the kept kind from 768 px up, once the session has a user', () => {
    localStorage.setItem(LAST_LANDING_KIND_KEY, 'dashboard');
    for (const w of [1440, 1024, 768]) {
      setWidth(w);
      for (const path of ['/', '/home']) {
        at(path, <ConsoleBootFallback />);
        expect(shell(), `${path} @${w}`).not.toBeNull();
        expect(slotKind(), `${path} @${w}`).toBe('dashboard');
        // The desktop chrome an app draws: the sidebar, no top bar.
        expect(shell()!.querySelector('[data-boot-sidebar-head]'), `${path} @${w}`).not.toBeNull();
        expect(shell()!.querySelector('header'), `${path} @${w}`).toBeNull();
        cleanup();
      }
    }
  });

  it('`/` and `/home` keep the splash with nothing kept, on a phone, before the session answers, and with no user', () => {
    setWidth(1440);
    const splashOnly = (path: string, why: string) => {
      at(path, <ConsoleBootFallback />);
      expect(shell(), `${path}: ${why}`).toBeNull();
      expect(splashMarker(), `${path}: ${why}`).not.toBeNull();
      cleanup();
    };
    splashOnly('/home', 'nothing kept');
    localStorage.setItem(LAST_LANDING_KIND_KEY, 'grid');
    for (const path of ['/login', '/docs', '/organizations', '/homes']) splashOnly(path, 'not a landing resolver');
    authState.isLoading = true;
    splashOnly('/home', 'session read out');
    authState.isLoading = false;
    authState.user = null;
    splashOnly('/', 'no user');
    authState.user = { id: 'u_35981', name: 'Ada Admin' };
    setWidth(375);
    splashOnly('/home', 'phone');
  });
});
