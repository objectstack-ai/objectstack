// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42609 — `/studio/*` renders instants in the zone the server
 * serves, as `/home` and `/apps` do. Studio mounts its own `ProtectedRoute`,
 * which did not read the caller's regional defaults, so no display zone was
 * ever declared there and every Studio time followed the browser's clock.
 *
 * The route subtree, the auth guard and the localization read are real; the
 * shell and the builder are stubs.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Routes } from 'react-router-dom';
import { formatDateTime } from '@object-ui/core';
import { useDisplayLocale, useLocalization } from '@object-ui/i18n';

/** What the control plane declares: each viewer sees their own zone (objectstack#42495). */
const host = { viewerTimeZone: false };

const auth = { isAuthenticated: true, isLoading: false, user: { id: 'u1' } };

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => body } as unknown as Response;
}

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => auth,
  createAuthenticatedFetch: () => async () =>
    jsonResponse({ authenticated: true, userId: 'u1', systemPermissions: ['studio.access'], objects: {}, fields: {} }),
}));

// `AuthGuard` reaches `useAuth` through the auth package's own module graph.
vi.mock('../../../../packages/auth/src/useAuth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => auth,
}));

vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ConnectedShell: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  RequireOrganization: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  StudioDesignSurface: () => {
    const { currency } = useLocalization();
    return <time>{`${formatDateTime('2026-12-21T21:04:00Z', { style: 'compact', locale: 'en-US' })} ${useDisplayLocale()} ${currency}`}</time>;
  },
  isViewerTimeZoneDeclared: () => host.viewerTimeZone,
}));

import { studioRoutes } from './StudioRoute';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
    jsonResponse(String(input).endsWith('/auth/me/localization')
      ? { authenticated: true, locale: 'de-DE', currency: 'EUR', timezone: 'Asia/Shanghai' }
      : { data: [] })));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  host.viewerTimeZone = false;
});

async function studioTime(expected: RegExp) {
  render(
    <MemoryRouter initialEntries={['/studio/crm/metadata/flow']}>
      <Routes>{studioRoutes}</Routes>
    </MemoryRouter>,
  );
  const time = await screen.findByText(/2026/, undefined, { timeout: 10_000 });
  await waitFor(() => expect(time).toHaveTextContent(expected));
}

it('Studio draws a time in the zone the server serves, and reads the served locale and currency with it', async () => {
  await studioTime(/^Dec 22, 2026 5:04\sam de-DE EUR$/);
});

it('Studio on a host that shows each viewer their own zone draws the browser zone (objectstack#42495)', async () => {
  host.viewerTimeZone = true;
  const real = Intl.DateTimeFormat.prototype.resolvedOptions;
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (this: Intl.DateTimeFormat) {
    return { ...real.call(this), timeZone: 'America/New_York' };
  });
  await studioTime(/^Dec 21, 2026 4:04\spm de-DE EUR$/);
});
