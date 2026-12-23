// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43258 — within one package the builder mounts ONCE, whatever
 * page the left menu opens.
 *
 * The package's section pages (`/studio/PKG/overview`, `.../access-overview`)
 * and its "All metadata" area (`/studio/PKG/metadata/*`) are two routes. While
 * their elements were two different trees, every move between them unmounted
 * the builder and mounted another, and every read the surface holds was sent
 * again: the package list, the type registry, both diagnostics sweeps, the
 * customizations and the drafts ledger.
 *
 * The REAL `studioRoutes` are driven, with the REAL `StudioPillarRedirect`;
 * the builder is a stub that counts its mounts and unmounts, so what is
 * measured is what the ROUTE does to it. What the real surface does with the
 * state it now keeps is pinned beside it
 * (`StudioDesignSurface.sectionSwitch-43258.test.tsx` in app-shell).
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';

const auth = { isAuthenticated: true, isLoading: false, user: { id: 'u1' } as unknown };

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => body } as unknown as Response;
}

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => auth,
  createAuthenticatedFetch: () => async () =>
    jsonResponse({ authenticated: true, userId: 'u1', systemPermissions: ['studio.access'], objects: {}, fields: {} }),
}));

// `AuthGuard` reads `useAuth` through the auth package's own module graph; the
// same seam `StudioRoute.test.tsx` documents.
vi.mock('../../../../packages/auth/src/useAuth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => auth,
}));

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

/** Every builder mount and unmount, with the page it was drawing. */
const { builder } = vi.hoisted(() => ({ builder: { mounts: [] as string[], unmounts: 0 } }));

vi.mock('./studioBuilder', async () => ({
  StudioEntryRedirect: () => <div data-testid="studio-entry" />,
  StudioDesignSurface: function CountedBuilder({ area }: { area?: string }) {
    const { packageId, tab } = useParams();
    const page = `${packageId}/${area ?? tab}`;
    // A layout effect, not a passive one: React runs it, and its cleanup, inside
    // the commit that puts the page on the screen or takes it off. So a case that
    // has seen a page's text reads a record that already holds that mount and
    // every one before it. A passive effect runs in a later task, and a slow
    // worker reads the record before it.
    React.useLayoutEffect(() => {
      builder.mounts.push(page);
      return () => {
        builder.unmounts += 1;
      };
      // One entry per mount, naming the page it mounted on.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return <div data-testid="builder">{page}</div>;
  },
  StudioPillarRedirect: (await vi.importActual<typeof import('@object-ui/app-shell')>('@object-ui/app-shell'))
    .StudioPillarRedirect,
}));

import { studioRoutes } from './StudioRoute';

let go: (to: string) => void = () => {};

function Navigator() {
  const navigate = useNavigate();
  React.useEffect(() => {
    go = (to) => void navigate(to);
  });
  return <div data-testid="pathname">{useLocation().pathname}</div>;
}

function open(url: string) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Navigator />
      <Routes>
        {studioRoutes}
        <Route path="*" element={<div data-testid="elsewhere" />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function visit(to: string, page: string, pathname: string = to) {
  act(() => go(to));
  await waitFor(() => expect(screen.getByTestId('pathname')).toHaveTextContent(new RegExp(`^${pathname}$`)));
  await waitFor(() => expect(screen.getByTestId('builder')).toHaveTextContent(new RegExp(`^${page}$`)));
}

beforeEach(() => {
  builder.mounts = [];
  builder.unmounts = 0;
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ data: [] })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('/studio/PKG — one builder across the package (objectstack#43258)', () => {
  it('a section page, a type list, a section page and another list mount the builder once', async () => {
    open('/studio/crm/overview');
    expect(await screen.findByTestId('builder')).toHaveTextContent('crm/overview');

    await visit('/studio/crm/metadata/object', 'crm/metadata');
    await visit('/studio/crm/access-overview', 'crm/access-overview');
    await visit('/studio/crm/metadata/agent', 'crm/metadata');

    expect(builder.mounts).toEqual(['crm/overview']);
    expect(builder.unmounts).toBe(0);
  });

  it('opened on the area first, the same: the section page takes over the builder the area mounted', async () => {
    open('/studio/crm/metadata/flow');
    expect(await screen.findByTestId('builder')).toHaveTextContent('crm/metadata');

    await visit('/studio/crm/owd', 'crm/owd');
    await visit('/studio/crm/metadata', 'crm/metadata');

    expect(builder.mounts).toEqual(['crm/metadata']);
    expect(builder.unmounts).toBe(0);
  });

  it('the area is never read as the bare package address: its root stays, the bare address redirects', async () => {
    open('/studio/crm/metadata');
    expect(await screen.findByTestId('builder')).toHaveTextContent('crm/metadata');
    expect(screen.getByTestId('pathname')).toHaveTextContent(/^\/studio\/crm\/metadata$/);

    await visit('/studio/crm', 'crm/overview', '/studio/crm/overview');
  });

  it('a retired pillar address never mounts the builder on its own segment', async () => {
    open('/studio/crm/automations');
    expect(await screen.findByTestId('builder')).toHaveTextContent('crm/metadata');
    expect(screen.getByTestId('pathname')).toHaveTextContent('/studio/crm/metadata/flow');
    expect(builder.mounts).toEqual(['crm/metadata']);
  });
});
