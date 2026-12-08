// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40336 — a person with NO organization creates their first one
 * from a page action whose `onSuccess.navigate` hops to an organization page.
 *
 * The hop runs as soon as the create answers. The console learns the new
 * active organization from its server-moved re-read (objectstack#40210,
 * `useServerOrganizationAdoption`), which is still in flight at that moment.
 * Before this card `RequireOrganization` judged that instant: no active
 * organization and an empty list, so it sent the person to `/organizations`
 * (on the cloud control plane, back to 我的组织) and the hop was lost. Now the
 * re-read holds the provider's organizations loading flag while the provider
 * holds no active organization, and the gate waits for the answer.
 *
 * Real `AuthProvider`, real `createAuthenticatedFetch` (the data lane whose
 * 2xx `organization/create` reports the change), real `RequireOrganization`
 * under a router; the auth server is a double held here, and its re-read's
 * list answer is held open so each case decides when the adoption settles.
 */

import React, { useEffect } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { AuthProvider, createAuthenticatedFetch, useAuth } from '@object-ui/auth';
import type { AuthClient, AuthOrganization } from '@object-ui/auth';

import '@object-ui/components';

let metadata: Record<string, unknown> = { apps: [], loading: false, getTypeStatus: () => 'ready' };
vi.mock('../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => metadata,
}));

import { RequireOrganization } from '../ConsoleShell';

const USER = 'u_40336';
const EXISTING: AuthOrganization = { id: 'org_existing', name: 'Existing Org', slug: 'existing' } as AuthOrganization;
const CREATED: AuthOrganization = { id: 'org_created', name: 'Created Org', slug: 'created' } as AuthOrganization;
const LANDING = '/apps/cloud_control/page/get_started';
/** The control plane's organizations page, a console route the gate lets through with no organization (objectstack#40181). */
const HOST_ORGANIZATIONS = '/apps/cloud_control/page/organization_switch';

/** The served Account app declaring the host's organizations row, as the cloud control plane does. */
const ACCOUNT_APP_WITH_HOST_ROW = {
  name: 'account',
  navigation: [
    {
      id: 'grp_account_menu',
      type: 'group',
      label: 'Account Menu',
      children: [
        {
          id: 'grp_account_menu_organization',
          type: 'group',
          label: 'Organization',
          children: [{ id: 'nav_cloud_organization_switch', type: 'url', label: 'My Organizations', url: HOST_ORGANIZATIONS, target: '_self' }],
        },
      ],
    },
  ],
};

/** A deferred value: the test decides when the server's list answers. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/**
 * An auth server holding its own memberships and active organization. After
 * boot, each list read waits on the next entry of `held` when one is queued.
 */
function createServer(initial: AuthOrganization[], features: Record<string, unknown> = { multiOrgEnabled: true }) {
  const memberships: AuthOrganization[] = [...initial];
  let active: AuthOrganization | null = initial[0] ?? null;
  const held: Array<ReturnType<typeof deferred<void>>> = [];
  let sessionFails = false;
  const client = {
    getConfig: vi.fn(async () => ({ features })),
    getSession: vi.fn(async () => {
      if (sessionFails) throw new Error('session read failed');
      return {
        user: { id: USER, name: 'Owner', email: 'owner@test.com' },
        session: { token: 'tok-40336', activeOrganizationId: active?.id ?? null },
      };
    }),
    signOut: vi.fn().mockResolvedValue(undefined),
    listOrganizations: vi.fn(async () => {
      const gate = held.shift();
      if (gate) await gate.promise;
      return [...memberships];
    }),
    getActiveOrganization: vi.fn(async () => active),
    setActiveOrganization: vi.fn(async (orgId: string) => {
      active = memberships.find((o) => o.id === orgId) ?? null;
      return active;
    }),
    getActiveMember: vi.fn().mockResolvedValue(null),
  };
  return {
    client: client as unknown as AuthClient,
    /** What better-auth's `organization/create` does: the new organization is the session's active one. */
    create(org: AuthOrganization) { memberships.push(org); active = org; },
    /** Hold the next re-read's list answer open. */
    hold() { const d = deferred<void>(); held.push(d); return d; },
    failSessionReads() { sessionFails = true; },
  };
}

const nav: { current: NavigateFunction | null } = { current: null };
const loadingSeen: boolean[] = [];

function Start() {
  const navigate = useNavigate();
  useEffect(() => { nav.current = navigate; }, [navigate]);
  return <div data-testid="start">START</div>;
}

function Where() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

const refresh: { current: (() => Promise<unknown>) | null } = { current: null };

function LoadingProbe() {
  const { user, isOrganizationsLoading, activeOrganization, refreshOrganizations } = useAuth();
  useEffect(() => { loadingSeen.push(isOrganizationsLoading); }, [isOrganizationsLoading]);
  useEffect(() => { refresh.current = () => refreshOrganizations(); }, [refreshOrganizations]);
  return <div data-testid="auth">{user ? (activeOrganization?.name ?? 'NONE') : 'loading'}</div>;
}

async function boot(client: AuthClient, expected: string, startAt = '/start') {
  render(
    <AuthProvider authUrl="/api/auth" client={client}>
      <LoadingProbe />
      <MemoryRouter initialEntries={[startAt]}>
        <Routes>
          <Route path="/start" element={<Start />} />
          <Route
            path={HOST_ORGANIZATIONS}
            element={
              <RequireOrganization>
                <Start />
              </RequireOrganization>
            }
          />
          <Route path="/organizations" element={<div data-testid="organizations">ORGANIZATIONS</div>} />
          <Route
            path="*"
            element={
              <RequireOrganization>
                <div data-testid="page">PAGE</div>
              </RequireOrganization>
            }
          />
        </Routes>
        <Where />
      </MemoryRouter>
    </AuthProvider>,
  );
  await waitFor(() => expect(screen.getByTestId('auth').textContent).toBe(expected));
  await waitFor(() => expect(nav.current).not.toBeNull());
  loadingSeen.length = 0;
}

/** A page action's `organization/create` over the data lane, then its `onSuccess` hop, in the same turn. */
async function createThenHop(status = 200) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ id: CREATED.id }), { status, headers: { 'content-type': 'application/json' } })));
  const authFetch = createAuthenticatedFetch({ sameOriginOnly: true });
  await act(async () => {
    await authFetch('/api/v1/auth/organization/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    nav.current!(LANDING);
  });
}

describe('a first organization\'s create hop lands on its page (objectstack#40336)', () => {
  beforeEach(() => {
    localStorage.clear();
    nav.current = null;
    refresh.current = null;
    loadingSeen.length = 0;
    metadata = { apps: [], loading: false, getTypeStatus: () => 'ready' };
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('no organization before the create: the gate waits for the re-read, then draws the landing page; never /organizations', async () => {
    const server = createServer([]);
    await boot(server.client, 'NONE');
    const list = server.hold();
    server.create(CREATED);
    await createThenHop();

    // The hop landed while the re-read is still open: the gate waits on it.
    expect(screen.getByTestId('location').textContent).toBe(LANDING);
    expect(screen.queryByTestId('organizations')).toBeNull();
    expect(screen.queryByTestId('page')).toBeNull();
    expect(loadingSeen).toEqual([true]);

    await act(async () => { list.resolve(); });
    await waitFor(() => expect(screen.getByTestId('page')).toBeTruthy());
    expect(screen.getByTestId('location').textContent).toBe(LANDING);
    expect(screen.getByTestId('auth').textContent).toBe(CREATED.name);
    await waitFor(() => expect(loadingSeen.at(-1)).toBe(false));
  });

  it('a re-read that fails still lets the gate decide: with no organization it sends the person to /organizations', async () => {
    const server = createServer([]);
    await boot(server.client, 'NONE');
    server.failSessionReads();
    await createThenHop();
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/organizations'));
    expect(screen.getByTestId('organizations')).toBeTruthy();
    expect(screen.getByTestId('auth').textContent).toBe('NONE');
  });

  it('two overlapping reports: the gate waits until the later one answers, and the flag ends lowered', async () => {
    const server = createServer([]);
    await boot(server.client, 'NONE');
    const first = server.hold();
    const second = server.hold();
    server.create(CREATED);
    await createThenHop();
    await createThenHop();
    expect(screen.queryByTestId('organizations')).toBeNull();

    // The earlier read answers first; the later one is still open: still waiting.
    await act(async () => { first.resolve(); });
    expect(screen.queryByTestId('organizations')).toBeNull();
    expect(screen.queryByTestId('page')).toBeNull();

    await act(async () => { second.resolve(); });
    await waitFor(() => expect(screen.getByTestId('page')).toBeTruthy());
    expect(screen.getByTestId('location').textContent).toBe(LANDING);
    expect(loadingSeen.at(-1)).toBe(false);
  });

  it('a person who already had an organization: the flag is never raised, the landing page draws at once, then follows the new one', async () => {
    const server = createServer([EXISTING]);
    await boot(server.client, EXISTING.name);
    const list = server.hold();
    server.create(CREATED);
    await createThenHop();
    // While the re-read is open: the page is drawn and the flag was never raised.
    expect(screen.getByTestId('page')).toBeTruthy();
    expect(loadingSeen).toEqual([]);
    await act(async () => { list.resolve(); });
    await waitFor(() => expect(screen.getByTestId('auth').textContent).toBe(CREATED.name));
    expect(screen.getByTestId('location').textContent).toBe(LANDING);
  });
  it('a list read already in flight when a re-read that fails settles: the gate holds until the list answers (separate flags)', async () => {
    const server = createServer([]);
    await boot(server.client, 'NONE');
    // refreshOrganizations is reading the list, held open.
    const list = server.hold();
    let refreshing!: Promise<unknown>;
    act(() => { refreshing = refresh.current!(); });
    server.create(CREATED);
    server.failSessionReads();
    // The create report's re-read fails and lowers its own state; the list read still holds the gate.
    await createThenHop();
    expect(screen.getByTestId('location').textContent).toBe(LANDING);
    expect(screen.queryByTestId('organizations')).toBeNull();
    expect(screen.queryByTestId('page')).toBeNull();

    // The list answers: the gate decides on it (the new organization is the server's active one).
    await act(async () => { list.resolve(); await refreshing; });
    await waitFor(() => expect(screen.getByTestId('page')).toBeTruthy());
    expect(screen.getByTestId('location').textContent).toBe(LANDING);
    expect(screen.queryByTestId('organizations')).toBeNull();
    expect(loadingSeen.at(-1)).toBe(false);
  });

  it('the create starts on a page under the gate (the host organizations page): the hop still waits, then lands', async () => {
    metadata = { apps: [ACCOUNT_APP_WITH_HOST_ROW], loading: false, getTypeStatus: () => 'ready' };
    const server = createServer([], { multiOrgEnabled: true, hostOrganizationMenu: true });
    // The gate lets the host organizations page through with no organization.
    await boot(server.client, 'NONE', HOST_ORGANIZATIONS);
    expect(screen.getByTestId('location').textContent).toBe(HOST_ORGANIZATIONS);
    expect(screen.getByTestId('start')).toBeTruthy();

    const list = server.hold();
    server.create(CREATED);
    await createThenHop();
    expect(screen.getByTestId('location').textContent).toBe(LANDING);
    expect(screen.queryByTestId('organizations')).toBeNull();
    expect(screen.queryByTestId('page')).toBeNull();

    await act(async () => { list.resolve(); });
    await waitFor(() => expect(screen.getByTestId('page')).toBeTruthy());
    expect(screen.getByTestId('location').textContent).toBe(LANDING);
    expect(screen.getByTestId('auth').textContent).toBe(CREATED.name);
  });
});
