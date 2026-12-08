/**
 * objectstack#40210 — the console follows an active organization the SERVER
 * moved.
 *
 * A metadata `type: 'api'` action that posts better-auth's
 * `organization/create` runs over the data lane (`createAuthenticatedFetch`):
 * the server makes the new organization active, writes no cookie and rotates
 * no token, so before this card the provider kept the previous organization
 * (and its `X-Tenant-ID` stamp, and the sidebar) until a reload.
 *
 * The auth server is a double held in this file that remembers its own active
 * organization, so each case asserts the provider ends up claiming what the
 * server holds. Real `AuthProvider`, real `createAuthenticatedFetch`, real
 * `ActiveOrganizationStorage`; only `fetch` (the data lane's wire) is stubbed.
 */

import React, { useEffect } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { AuthProvider } from '../AuthProvider';
import { useAuth } from '../useAuth';
import { createAuthenticatedFetch } from '../createAuthenticatedFetch';
import { ActiveOrganizationStorage } from '../ActiveOrganizationStorage';
import { TokenStorage } from '../createAuthClient';
import { movesActiveOrganization, organizationChangeEvents } from '../organization-change-events';
import type { AuthContextValue } from '../AuthContext';
import type { AuthClient, AuthOrganization } from '../types';

const USER = 'u_40210';
const FIRST: AuthOrganization = { id: 'org_first', name: 'First Org', slug: 'first' } as AuthOrganization;
const CREATED: AuthOrganization = { id: 'org_created', name: 'Created Org', slug: 'created' } as AuthOrganization;

/** An auth server that holds its own active organization and membership list. */
function createServer() {
  const memberships: AuthOrganization[] = [FIRST];
  let active: AuthOrganization | null = FIRST;
  const client = {
    getSession: vi.fn(async () => ({
      user: { id: USER, name: 'Owner', email: 'owner@test.com' },
      session: { token: 'tok-40210', activeOrganizationId: active?.id ?? null },
    })),
    signOut: vi.fn().mockResolvedValue(undefined),
    listOrganizations: vi.fn(async () => [...memberships]),
    getActiveOrganization: vi.fn(async () => active),
    setActiveOrganization: vi.fn(async (orgId: string) => {
      active = memberships.find((o) => o.id === orgId) ?? null;
      return active;
    }),
    getActiveMember: vi.fn().mockResolvedValue(null),
  };
  /** What better-auth's `organization/create` does to the server's state. */
  const create = (org: AuthOrganization, keepCurrent = false) => {
    memberships.push(org);
    if (!keepCurrent) active = org;
  };
  return { client: client as unknown as AuthClient & typeof client, create, serverActive: () => active };
}

const authRef: { current: AuthContextValue | null } = { current: null };

function Probe() {
  const auth = useAuth();
  useEffect(() => {
    authRef.current = auth;
  });
  return (
    <>
      <span data-testid="org">{auth.user && auth.isMembershipResolved ? (auth.activeOrganization?.name ?? 'NONE') : 'loading'}</span>
      <span data-testid="count">{auth.organizations.length}</span>
    </>
  );
}

async function boot(client: AuthClient) {
  render(
    <AuthProvider authUrl="/api/auth" client={client}>
      <Probe />
    </AuthProvider>,
  );
  await waitFor(() => expect(screen.getByTestId('org').textContent).toBe(FIRST.name));
}

/** A metadata action's call over the data lane, answered `status`. */
async function dataLanePost(path: string, status = 200, method = 'POST') {
  const wire = vi.fn(async () => new Response(JSON.stringify({ id: CREATED.id }), { status, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', wire);
  const authFetch = createAuthenticatedFetch({ sameOriginOnly: true });
  await act(async () => {
    await authFetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : '{}' });
  });
}

describe('the console follows an active organization the server moved (objectstack#40210)', () => {
  beforeEach(() => {
    localStorage.clear();
    authRef.current = null;
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('a create over the data lane makes the new organization the console\'s active one, without a reload', async () => {
    const server = createServer();
    await boot(server.client);
    expect(ActiveOrganizationStorage.get()).toBe(FIRST.id);

    server.create(CREATED);
    await dataLanePost('/api/v1/auth/organization/create');

    await waitFor(() => expect(screen.getByTestId('org').textContent).toBe(CREATED.name));
    expect(screen.getByTestId('count').textContent).toBe('2');
    // The `X-Tenant-ID` stamp follows too: it is read from this storage.
    expect(ActiveOrganizationStorage.get()).toBe(CREATED.id);
    expect(server.serverActive()?.id).toBe(CREATED.id);
    // Adopted from the server's answer: no second `set-active` was sent.
    expect(server.client.setActiveOrganization).not.toHaveBeenCalled();
  });

  it('a create that kept the current organization adds the row and moves nothing', async () => {
    const server = createServer();
    await boot(server.client);

    server.create(CREATED, true);
    await dataLanePost('/api/v1/auth/organization/create');

    await waitFor(() => expect(screen.getByTestId('count').textContent).toBe('2'));
    expect(screen.getByTestId('org').textContent).toBe(FIRST.name);
    expect(ActiveOrganizationStorage.get()).toBe(FIRST.id);
  });

  it('a refused create reports nothing: no re-read', async () => {
    const server = createServer();
    await boot(server.client);
    const reads = server.client.getSession.mock.calls.length;

    await dataLanePost('/api/v1/auth/organization/create', 403);

    await new Promise((r) => setTimeout(r, 0));
    expect(server.client.getSession.mock.calls.length).toBe(reads);
    expect(screen.getByTestId('org').textContent).toBe(FIRST.name);
  });

  it('another organization call (an update) reports nothing: no re-read', async () => {
    const server = createServer();
    await boot(server.client);
    const reads = server.client.getSession.mock.calls.length;

    await dataLanePost('/api/v1/auth/organization/update');

    await new Promise((r) => setTimeout(r, 0));
    expect(server.client.getSession.mock.calls.length).toBe(reads);
  });
});

describe('a server-moved reading during a manual switch (objectstack#40210 L1 S1)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    localStorage.clear();
    TokenStorage.clear();
  });

  it('leaves the switch\'s in-flight flag raised, so a token rotation inside the switch does not re-read', async () => {
    const OTHER: AuthOrganization = { id: 'org_other', name: 'Other Org', slug: 'other' } as AuthOrganization;
    const server = createServer();
    server.create(OTHER, true);
    // Hold the switch's `set-active` round-trip open.
    let releaseSwitch!: () => void;
    const held = new Promise<void>((r) => {
      releaseSwitch = r;
    });
    const plainSetActive = server.client.setActiveOrganization.getMockImplementation()!;
    server.client.setActiveOrganization.mockImplementation(async (orgId: string) => {
      await held;
      return plainSetActive(orgId);
    });
    await boot(server.client);
    TokenStorage.set('tok-before-40210');

    let switching!: Promise<void>;
    act(() => {
      switching = authRef.current!.switchOrganization(OTHER.id);
    });

    // A create over the data lane answers while the switch is still out.
    server.create(CREATED, true);
    await dataLanePost('/api/v1/auth/organization/create');
    await waitFor(() => expect(screen.getByTestId('count').textContent).toBe('3'));
    const reads = server.client.getSession.mock.calls.length;

    // A rotation now is the switch's own (#5749/#5750): it must stay suppressed.
    act(() => {
      TokenStorage.set('tok-rotated-40210');
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(server.client.getSession.mock.calls.length).toBe(reads);

    releaseSwitch();
    await act(async () => {
      await switching;
    });
    await waitFor(() => expect(screen.getByTestId('org').textContent).toBe(OTHER.name));
    expect(ActiveOrganizationStorage.get()).toBe(OTHER.id);
  });
});

describe('two overlapping server-moved readings (objectstack#40210 delta L1 M1)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    localStorage.clear();
    TokenStorage.clear();
  });

  it('lower the in-flight flag once both answer, so a later token rotation re-reads', async () => {
    const server = createServer();
    await boot(server.client);
    TokenStorage.set('tok-before-40210-m1');

    // Hold the first reading's `get-session` open while a second report lands.
    let releaseFirst!: () => void;
    const firstHeld = new Promise<void>((r) => {
      releaseFirst = r;
    });
    const plainGetSession = server.client.getSession.getMockImplementation()!;
    server.client.getSession.mockImplementationOnce(async () => {
      await firstHeld;
      return plainGetSession();
    });

    server.create(CREATED);
    await dataLanePost('/api/v1/auth/organization/create');
    await dataLanePost('/api/v1/auth/organization/set-active');
    await waitFor(() => expect(screen.getByTestId('org').textContent).toBe(CREATED.name));
    releaseFirst();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    const reads = server.client.getSession.mock.calls.length;
    act(() => {
      TokenStorage.set('tok-rotated-40210-m1');
    });
    await waitFor(() => expect(server.client.getSession.mock.calls.length).toBe(reads + 1));
  });
});

describe('movesActiveOrganization — which calls report', () => {
  it.each([
    ['/api/v1/auth/organization/create', 'POST', true],
    ['/api/v1/auth/organization/set-active', 'POST', true],
    ['/api/v1/auth/organization/accept-invitation', 'POST', true],
    ['https://app.example.com/api/v1/auth/organization/create?x=1', 'POST', true],
    ['/api/v1/auth/organization/create', 'GET', false],
    ['/api/v1/auth/organization/create', 'HEAD', false],
    ['/api/v1/auth/organization/create', 'OPTIONS', false],
    ['/api/v1/auth/organization/create-something', 'POST', false],
    ['/api/v1/auth/organization/update', 'POST', false],
    ['/api/v1/auth/organization/invite-member', 'POST', false],
    ['/api/v1/auth/organization/remove-member', 'POST', false],
    ['/api/v1/auth/organization/check-slug', 'POST', false],
    ['/api/v1/data/organization/create', 'POST', false],
  ])('%s %s → %s', (url, method, expected) => {
    expect(movesActiveOrganization(url, method)).toBe(expected);
  });

  it('a report reaches a subscriber, and an unsubscribed one hears nothing', () => {
    const heard = vi.fn();
    const off = organizationChangeEvents.subscribe(heard);
    organizationChangeEvents.emit();
    off();
    organizationChangeEvents.emit();
    expect(heard).toHaveBeenCalledOnce();
  });
});
