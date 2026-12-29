/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42904 — a renewed session token does not reload the page of a
 * person who has not changed.
 *
 * Any API answer may carry a renewed token in `set-auth-token`. The provider
 * then reads the session again, and used to hold the fresh `user` object that
 * read answered. Its "load organizations once authenticated" effect keys on
 * that object, so `isOrganizationsLoading` went up, and the console's
 * organization gate replaced the page: an open dialog lost what was typed.
 *
 * Real `AuthProvider`, `TokenStorage` and `createAuthenticatedFetch`; the auth
 * server is a double and only `fetch` (the data lane's wire) is stubbed.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { AuthProvider } from '../AuthProvider';
import { useAuth } from '../useAuth';
import { TokenStorage } from '../createAuthClient';
import { createAuthenticatedFetch } from '../createAuthenticatedFetch';
import type { AuthClient, AuthOrganization, AuthUser } from '../types';

const ORG = { id: 'org_1', name: 'First Org', slug: 'first' } as AuthOrganization;

let flags: boolean[] = [];
let users: Array<AuthUser | null> = [];

function Probe() {
  const { user, isOrganizationsLoading, activeOrganization, isMembershipResolved } = useAuth();
  if (flags[flags.length - 1] !== isOrganizationsLoading) flags.push(isOrganizationsLoading);
  if (users[users.length - 1] !== user) users.push(user);
  return <span data-testid="org">{user && isMembershipResolved ? activeOrganization?.name : 'loading'}</span>;
}

async function settle() {
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

/** Mount for `user`, take a baseline, then let one data call answer a renewed token. */
async function renewWith(next: Record<string, unknown>) {
  let user: Record<string, unknown> = { id: 'u_1', name: 'Ada', email: 'ada@example.com', positions: ['org_member'] };
  const client = {
    getSession: vi.fn(async () => ({
      user: { ...user, positions: [...(user.positions as string[])] },
      session: { token: 'tok', activeOrganizationId: ORG.id },
    })),
    signOut: vi.fn().mockResolvedValue(undefined),
    listOrganizations: vi.fn(async () => [ORG]),
    getActiveOrganization: vi.fn(async () => ORG),
    setActiveOrganization: vi.fn(async () => ORG),
    getActiveMember: vi.fn().mockResolvedValue(null),
  };
  render(
    <AuthProvider authUrl="/api/auth" client={client as unknown as AuthClient}>
      <Probe />
    </AuthProvider>,
  );
  await waitFor(() => expect(screen.getByTestId('org').textContent).toBe(ORG.name));
  await settle();
  flags = [false];
  users = users.slice(-1);

  user = { ...user, ...next };
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200, headers: { 'set-auth-token': 'token-after' } })));
  await act(async () => { await createAuthenticatedFetch()('/api/v1/data/project'); });
  await settle();
  expect(TokenStorage.get()).toBe('token-after');
  expect(client.getSession).toHaveBeenCalledTimes(2);
  return client;
}

describe('a renewed session token keeps the held user (objectstack#42904)', () => {
  beforeEach(() => {
    localStorage.clear();
    TokenStorage.set('token-before');
    flags = [];
    users = [];
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('the same person: one user object, no loading flag, no second organization list', async () => {
    const client = await renewWith({});
    expect(users).toHaveLength(1);
    expect(flags).toEqual([false]);
    expect(client.listOrganizations).toHaveBeenCalledTimes(1);
  });

  it('a changed field is taken', async () => {
    await renewWith({ positions: ['org_member', 'org_admin'] });
    expect(users.at(-1)?.positions).toEqual(['org_member', 'org_admin']);
  });

  it('a different person is taken, and their organizations are loaded', async () => {
    const client = await renewWith({ id: 'u_2', name: 'Grace' });
    expect(users.at(-1)?.id).toBe('u_2');
    expect(client.listOrganizations).toHaveBeenCalledTimes(2);
  });
});
