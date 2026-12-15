// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41095 item 6 — every Studio page's browser tab read only the
 * product name ("ObjectOS"), where a Console page reads `APP — PRODUCT`.
 * `/studio/*` mounts outside `ConsoleLayout`, whose `AppShell` writes the tab
 * title everywhere else, so nothing under Studio wrote one.
 *
 * Pinned on the REAL `studioRoutes` subtree (the element `App.tsx` mounts),
 * with the same mocks `StudioRoute.accessNotice-12035.test.tsx` uses:
 *   - a Studio page's tab names Studio in the caller's language;
 *   - leaving Studio puts back the title the tab had before, so the next
 *     page's own writer (the shell's scoped capture) starts from its value.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Routes, Route, useNavigate } from 'react-router-dom';
import { createI18n } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';

/** Auth facts. `AuthGuard` itself stays real. */
const auth = { isAuthenticated: true, isLoading: false, user: { id: 'u1' } as unknown };

/** What `GET /auth/me/permissions` reports, swapped per test. */
let systemPermissions: string[] = [];

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body,
  } as unknown as Response;
}

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => auth,
  createAuthenticatedFetch: () => async () =>
    jsonResponse({ authenticated: true, userId: 'u1', systemPermissions, objects: {}, fields: {} }),
}));

// `AuthGuard` reaches `useAuth` through the auth package's OWN module graph,
// not through its entry point — the same seam `StudioRoute.test.tsx` documents.
vi.mock('../../../../packages/auth/src/useAuth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => auth,
}));

// Barrel cost, measured in `StudioRoute.test.tsx`: pull the `chrome/`
// submodule instead of transforming the whole `@object-ui/app-shell` graph.
const builderLanding = vi.fn();
vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ...(await vi.importActual<Record<string, unknown>>(
    '../../../../packages/app-shell/src/chrome/index'
  )),
  ConnectedShell: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  RequireOrganization: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  LoadingFallback: () => <div data-testid="loading" />,
  LoadingScreen: () => <div data-testid="error-screen" />,
  getProductName: () => 'ObjectOS',
  // objectstack#36908 — bare `/studio` is Studio's entry, which draws no page.
  StudioEntryRedirect: () => {
    builderLanding();
    return <div data-testid="studio-entry">entry</div>;
  },
  StudioDesignSurface: () => <div data-testid="studio-pillar-builder" />,
}));

import { STUDIO_ENTRY_CAPABILITY } from './studioEntry';
import { studioRoutes } from './StudioRoute';

type Language = keyof typeof builtInLocales;

/** Studio's name, as one pack writes it (`console.studio.title`). */
const studioIn = (lang: Language) => builtInLocales[lang].console.studio.title;

function LeaveStudio() {
  const navigate = useNavigate();
  return (
    <button type="button" data-testid="leave" onClick={() => navigate('/home')}>
      leave
    </button>
  );
}

function renderStudio(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <LeaveStudio />
      <Routes>
        {studioRoutes}
        <Route path="/home" element={<div data-testid="home-launcher">home</div>} />
        <Route path="/login" element={<div data-testid="login-page">login</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  systemPermissions = [STUDIO_ENTRY_CAPABILITY];
  builderLanding.mockClear();
  document.title = 'ObjectOS';
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ data: [] })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a Studio page names Studio in its tab (objectstack#41095 item 6)', () => {
  it.each(['en', 'zh-Hans'] as const)('%s', async (lang) => {
    createI18n({ defaultLanguage: lang, detectBrowserLanguage: false });
    renderStudio('/studio/');

    await waitFor(() => expect(screen.getByTestId('studio-entry')).toBeInTheDocument());
    expect(document.title).toBe(`${studioIn(lang)} — ObjectOS`);
  });

  it('zh-Hans reads 应用搭建 — ObjectOS', async () => {
    createI18n({ defaultLanguage: 'zh-Hans', detectBrowserLanguage: false });
    renderStudio('/studio/');
    await waitFor(() => expect(document.title).toBe('应用搭建 — ObjectOS'));
  });

  it('leaving Studio puts back the title the tab had before it', async () => {
    createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
    document.title = 'Before — ObjectOS';
    renderStudio('/studio/');
    await waitFor(() => expect(document.title).toBe(`${studioIn('en')} — ObjectOS`));

    fireEvent.click(screen.getByTestId('leave'));
    await waitFor(() => expect(screen.getByTestId('home-launcher')).toBeInTheDocument());
    expect(document.title).toBe('Before — ObjectOS');
  });
});
