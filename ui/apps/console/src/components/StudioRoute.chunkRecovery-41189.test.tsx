// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41189 — a Studio builder chunk that fails to load no longer
 * blanks the Console.
 *
 * The builder arrives through `lazy(() => import('./studioBuilder'))`. When the
 * browser aborts its chunk request, the import rejects with "Failed to fetch
 * dynamically imported module", and `/studio/*` sits outside every other error
 * boundary, so the rejection used to unmount the whole React root. The `/studio`
 * element now carries `StudioChunkRecovery` (`./studioChunkRecovery`), and this
 * file pins what it does:
 *
 *  1. a builder chunk that fails to load reloads the page ONCE, and counts it;
 *  2. a second failure within the guard draws the app-shell fallback, not an
 *     empty container, and does not reload;
 *  3. a builder that mounts clears the counter;
 *  4. any other error draws the fallback with no reload, a render error
 *     carrying the same message included (only the loader's own rejection
 *     reloads);
 *  5. where sessionStorage cannot keep the counter, nothing reloads.
 *
 * The second `describe` (objectstack#41544) pins the fallback a chunk failure
 * draws: `lazy()` keeps its rejection for the page's life, so Try again would
 * remount a subtree that throws the same error at once. A chunk failure offers
 * Refresh instead, which clears the counter and reloads; drawing the fallback
 * clears nothing, so only a click buys the next automatic reload.
 *
 * ## The instrument
 *
 * `vi.mock('./studioBuilder')` answers a module whose exports are GETTERS read
 * by `StudioRoute.tsx`'s lazy factory: in `chunk` mode the read throws the
 * browser's dynamic-import fetch error, so the lazy load rejects with that
 * exact error, as an aborted chunk request does. (A factory that throws would
 * not do: vitest wraps a factory's error in its own, whose message is no
 * longer the browser's.) A `lazy()` caches its result for the module's life,
 * so each case imports a FRESH `StudioRoute` after `vi.resetModules()`.
 *
 * `window.location` is unforgeable in jsdom, so its `reload` is replaced on
 * the Location prototype for the file, and restored after.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Routes } from 'react-router-dom';

let auth = { isAuthenticated: true, isLoading: false, user: { id: 'u1' } as unknown };

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body,
  } as unknown as Response;
}

const { builder, CHUNK_ERROR_MESSAGE } = vi.hoisted(() => ({
  builder: { mode: 'ok' as 'ok' | 'chunk' | 'render-chunk-message' | 'render-error' },
  CHUNK_ERROR_MESSAGE:
    'Failed to fetch dynamically imported module: http://localhost/assets/studioBuilder-Ab12Cd34.js',
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => auth,
  createAuthenticatedFetch: () => async () =>
    jsonResponse({ authenticated: true, userId: 'u1', systemPermissions: ['studio.access'] }),
}));

// `AuthGuard` reads `useAuth` through the auth package's own module graph; the
// same seam `StudioRoute.test.tsx` documents.
vi.mock('../../../../packages/auth/src/useAuth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => auth,
}));

// The real barrel's surface is inherited (`check:vi-mock-inherit`); its
// `ErrorBoundary` and its fallback stay REAL, they are the subject.
vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ConnectedShell: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  RequireOrganization: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  RedirectWithSplash: () => <div data-testid="redirect" />,
  LoadingFallback: () => <div data-testid="loading" />,
  LoadingScreen: () => <div data-testid="error-screen" />,
  getProductName: () => 'ObjectOS',
  useHomePath: () => '/home',
}));

function BuilderScreen() {
  if (builder.mode === 'render-chunk-message') throw new TypeError(CHUNK_ERROR_MESSAGE);
  if (builder.mode === 'render-error') throw new Error('builder exploded');
  return <div data-testid="studio-entry">entry</div>;
}

function builderExport() {
  if (builder.mode === 'chunk') throw new TypeError(CHUNK_ERROR_MESSAGE);
  return BuilderScreen;
}

vi.mock('./studioBuilder', () => ({
  get StudioEntryRedirect() {
    return builderExport();
  },
  get StudioDesignSurface() {
    return builderExport();
  },
  get StudioPillarRedirect() {
    return builderExport();
  },
}));

// Loaded once at module scope, outside every test window (ui/AGENTS.md 测试纪律):
// the cases re-import it after `vi.resetModules()`, which then re-evaluates
// modules already transformed instead of paying the first load inside a case.
import './StudioRoute';

const RELOAD_KEY = 'os-studio-chunk-reloads';

const reload = vi.fn();
const locationProto = Object.getPrototypeOf(window.location) as object;
const ownReload = Object.getOwnPropertyDescriptor(window.location, 'reload');
const protoReload = Object.getOwnPropertyDescriptor(locationProto, 'reload');

async function renderStudio(url: string) {
  vi.resetModules();
  const { studioRoutes } = await import('./StudioRoute');
  const { container } = render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>{studioRoutes}</Routes>
    </MemoryRouter>,
  );
  return container;
}

/** The app-shell `ErrorBoundary`'s fallback: its Try again and Go home buttons. */
async function findFallback() {
  return screen.findAllByRole('button');
}

beforeEach(() => {
  auth = { isAuthenticated: true, isLoading: false, user: { id: 'u1' } };
  builder.mode = 'ok';
  reload.mockReset();
  window.sessionStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ data: [] })));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterAll(() => {
  if (ownReload) Object.defineProperty(window.location, 'reload', ownReload);
  if (protoReload) Object.defineProperty(locationProto, 'reload', protoReload);
});

// Installed once at module scope, after the descriptors above are read.
if (ownReload?.configurable === false) {
  throw new Error('window.location.reload is not replaceable in this jsdom');
}
if (ownReload) Object.defineProperty(window.location, 'reload', { configurable: true, value: reload });
else Object.defineProperty(locationProto, 'reload', { configurable: true, value: reload });

describe('/studio/* — a builder chunk that fails to load (objectstack#41189)', () => {
  it('reloads the page once, counting the reload, and shows the loading state meanwhile', async () => {
    builder.mode = 'chunk';
    await renderStudio('/studio');

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(window.sessionStorage.getItem(RELOAD_KEY)).toBe('1');
    expect(screen.getByTestId('loading')).toBeInTheDocument();
  });

  it('a second failure within the guard draws the fallback, not an empty container, and does not reload', async () => {
    window.sessionStorage.setItem(RELOAD_KEY, '1');
    builder.mode = 'chunk';
    const container = await renderStudio('/studio');

    expect(await findFallback()).toHaveLength(2);
    expect(container).not.toBeEmptyDOMElement();
    expect(container.textContent).toContain(CHUNK_ERROR_MESSAGE);
    expect(reload).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(RELOAD_KEY)).toBe('1');
  });

  it('a builder that mounts clears the counter', async () => {
    window.sessionStorage.setItem(RELOAD_KEY, '1');
    await renderStudio('/studio');

    expect(await screen.findByTestId('studio-entry')).toBeInTheDocument();
    await waitFor(() => expect(window.sessionStorage.getItem(RELOAD_KEY)).toBeNull());
    expect(reload).not.toHaveBeenCalled();
  });

  it('any other error draws the fallback with no reload', async () => {
    builder.mode = 'render-error';
    const container = await renderStudio('/studio');

    expect(await findFallback()).toHaveLength(2);
    expect(container.textContent).toContain('builder exploded');
    expect(reload).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(RELOAD_KEY)).toBeNull();
  });

  it("a fetch error thrown from a render, not the builder loader, does not reload", async () => {
    builder.mode = 'render-chunk-message';
    const container = await renderStudio('/studio');

    expect(await findFallback()).toHaveLength(2);
    expect(container).not.toBeEmptyDOMElement();
    expect(reload).not.toHaveBeenCalled();
  });

  it('where sessionStorage cannot keep the counter, nothing reloads and the fallback draws', async () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
      removeItem: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    builder.mode = 'chunk';
    await renderStudio('/studio');

    expect(await findFallback()).toHaveLength(2);
    expect(reload).not.toHaveBeenCalled();
  });
});

// No I18nProvider is mounted, so a button's name is its translation key: the
// pins name the keys, which also pins that Refresh reuses a translated string.
const REFRESH = 'common.refresh';
const TRY_AGAIN = 'console.errors.tryAgain';
const GO_HOME = 'console.errors.goHome';

describe('/studio/* — the fallback for a chunk that failed to load offers Refresh (objectstack#41544)', () => {
  it('offers Refresh and Go Home, not Try Again, and drawing it clears nothing', async () => {
    window.sessionStorage.setItem(RELOAD_KEY, '1');
    builder.mode = 'chunk';
    await renderStudio('/studio');

    expect(await screen.findByRole('button', { name: REFRESH })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: GO_HOME })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: TRY_AGAIN })).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem(RELOAD_KEY)).toBe('1');
    expect(reload).not.toHaveBeenCalled();
  });

  it('Refresh clears the counter and reloads once', async () => {
    window.sessionStorage.setItem(RELOAD_KEY, '1');
    builder.mode = 'chunk';
    await renderStudio('/studio');

    fireEvent.click(await screen.findByRole('button', { name: REFRESH }));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem(RELOAD_KEY)).toBeNull();
  });

  it('one click buys at most one automatic reload: the next failure after it draws the fallback again', async () => {
    window.sessionStorage.setItem(RELOAD_KEY, '1');
    builder.mode = 'chunk';
    await renderStudio('/studio');
    fireEvent.click(await screen.findByRole('button', { name: REFRESH }));
    expect(reload).toHaveBeenCalledTimes(1);
    cleanup();

    // The reloaded page: the chunk fails again, the guard allows its one reload.
    await renderStudio('/studio');
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
    expect(window.sessionStorage.getItem(RELOAD_KEY)).toBe('1');
    cleanup();

    // The page after that: the guard is spent, so the fallback draws and nothing reloads.
    await renderStudio('/studio');
    expect(await screen.findByRole('button', { name: REFRESH })).toBeInTheDocument();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('a later chunk failure, not the builder loader, also offers Refresh and never reloads by itself', async () => {
    builder.mode = 'render-chunk-message';
    await renderStudio('/studio');

    expect(await screen.findByRole('button', { name: REFRESH })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: TRY_AGAIN })).not.toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
  });

  it('any other error keeps Try Again and Go Home, with no Refresh', async () => {
    builder.mode = 'render-error';
    await renderStudio('/studio');

    expect(await screen.findByRole('button', { name: TRY_AGAIN })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: GO_HOME })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: REFRESH })).not.toBeInTheDocument();
  });
});
