/**
 * objectstack#40352 — adopting a server-moved active organization does not
 * re-run the provider's organization-list load for the same user.
 *
 * `useServerOrganizationAdoption` re-reads the session after a data-lane
 * create / set-active. Before this card it handed the reading's user to
 * `setUser` as a fresh object even when nothing about the user changed, and
 * the provider's "load organizations once authenticated" effect (keyed on
 * `user`) ran again: `isOrganizationsLoading` went up a second time, the
 * console's organization gate showed its fallback and the page remounted.
 *
 * Each case records every value of `isOrganizationsLoading` the gate renders
 * with, from mount, and waits for the provider's effects to settle before it
 * takes a baseline (a baseline read before the mount effects ran is the race
 * an earlier AuthProvider test had).
 *
 * Real `AuthProvider`, real `createAuthenticatedFetch`; the auth server is a
 * double held here and only `fetch` (the data lane's wire) is stubbed.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { AuthProvider } from '../AuthProvider';
import { useAuth } from '../useAuth';
import { createAuthenticatedFetch } from '../createAuthenticatedFetch';
import type { AuthClient, AuthOrganization } from '../types';

const FIRST: AuthOrganization = { id: 'org_first_40352', name: 'First Org', slug: 'first' } as AuthOrganization;
const CREATED: AuthOrganization = { id: 'org_created_40352', name: 'Created Org', slug: 'created' } as AuthOrganization;

/** An auth server that holds its own active organization, membership list and signed-in user. */
function createServer(start: AuthOrganization[]) {
  const memberships: AuthOrganization[] = [...start];
  let active: AuthOrganization | null = start[0] ?? null;
  let userId = 'u_40352';
  const client = {
    // A fresh object on every answer, as the wire gives one.
    getSession: vi.fn(async () => ({
      user: { id: userId, name: 'Owner', email: `${userId}@test.com` },
      session: { token: `tok-${userId}`, activeOrganizationId: active?.id ?? null },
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
  const create = (org: AuthOrganization) => {
    memberships.push(org);
    active = org;
  };
  /** The session now answers for another person (their own organization list). */
  const becomeUser = (id: string, orgs: AuthOrganization[]) => {
    userId = id;
    memberships.splice(0, memberships.length, ...orgs);
    active = orgs[0] ?? null;
  };
  return { client: client as unknown as AuthClient & typeof client, create, becomeUser };
}

/** Every value of the gate's loading flag, in render order, collapsed to its changes. */
let flags: boolean[] = [];

function Probe() {
  const auth = useAuth();
  if (flags[flags.length - 1] !== auth.isOrganizationsLoading) flags.push(auth.isOrganizationsLoading);
  return (
    <>
      <span data-testid="user">{auth.user?.id ?? 'none'}</span>
      <span data-testid="org">{auth.user && auth.isMembershipResolved ? (auth.activeOrganization?.name ?? 'NONE') : 'loading'}</span>
      <span data-testid="count">{auth.organizations.length}</span>
    </>
  );
}

/** Let every pending promise and passive effect run. */
async function settle() {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function boot(client: AuthClient, expectedOrg: string) {
  render(
    <AuthProvider authUrl="/api/auth" client={client}>
      <Probe />
    </AuthProvider>,
  );
  await waitFor(() => expect(screen.getByTestId('org').textContent).toBe(expectedOrg));
  await settle();
}

async function dataLanePost(path: string) {
  const wire = vi.fn(async () => new Response(JSON.stringify({ id: CREATED.id }), { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', wire);
  const authFetch = createAuthenticatedFetch({ sameOriginOnly: true });
  await act(async () => {
    await authFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  });
}

describe('organization adoption keeps the same user (objectstack#40352)', () => {
  beforeEach(() => {
    localStorage.clear();
    flags = [];
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('a first organization created over the data lane raises the gate\'s loading flag once', async () => {
    const server = createServer([]);
    await boot(server.client, 'NONE');
    const lists = server.client.listOrganizations.mock.calls.length;
    flags = [false];

    server.create(CREATED);
    await dataLanePost('/api/v1/auth/organization/create');
    await waitFor(() => expect(screen.getByTestId('org').textContent).toBe(CREATED.name));
    await settle();

    // The adoption's own hold, then its release: no second load for the same person.
    expect(flags).toEqual([false, true, false]);
    // The adoption's one read of the list, and no provider re-load beside it.
    expect(server.client.listOrganizations.mock.calls.length).toBe(lists + 1);
  });

  it('a person with organizations sees no loading flag after a data-lane create or set-active', async () => {
    const server = createServer([FIRST]);
    await boot(server.client, FIRST.name);
    const lists = server.client.listOrganizations.mock.calls.length;
    flags = [false];

    server.create(CREATED);
    await dataLanePost('/api/v1/auth/organization/create');
    await waitFor(() => expect(screen.getByTestId('org').textContent).toBe(CREATED.name));
    await dataLanePost('/api/v1/auth/organization/set-active');
    await settle();

    expect(flags).toEqual([false]);
    expect(server.client.listOrganizations.mock.calls.length).toBe(lists + 2);
    expect(screen.getByTestId('count').textContent).toBe('2');
  });

  it('a reading that names a different person still loads that person\'s organizations', async () => {
    const OTHER_ORG: AuthOrganization = { id: 'org_other_40352', name: 'Other Person Org', slug: 'other' } as AuthOrganization;
    const server = createServer([FIRST]);
    await boot(server.client, FIRST.name);
    const lists = server.client.listOrganizations.mock.calls.length;

    server.becomeUser('u_40352_other', [OTHER_ORG]);
    await dataLanePost('/api/v1/auth/organization/set-active');
    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('u_40352_other'));
    await waitFor(() => expect(screen.getByTestId('org').textContent).toBe(OTHER_ORG.name));
    await settle();

    // The adoption's read, plus the provider's own load for the new person.
    expect(server.client.listOrganizations.mock.calls.length).toBe(lists + 2);
  });
});
