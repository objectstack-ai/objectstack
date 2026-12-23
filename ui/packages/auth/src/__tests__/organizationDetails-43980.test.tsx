/**
 * objectstack#43980 — the console names an organization by its new name after
 * a metadata action renamed it, without a reload.
 *
 * The rename (`organization/update`) runs over the data lane or through the
 * action door, so the provider hears of it through a report and reads the
 * organization list once. Real `AuthProvider`, real
 * `createAuthenticatedFetch`; the auth client is a double that holds its own
 * organizations, and `fetch` (the data lane's wire) is stubbed.
 */

import React, { useEffect } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { AuthProvider } from '../AuthProvider';
import { useAuth } from '../useAuth';
import { createAuthenticatedFetch } from '../createAuthenticatedFetch';
import { ActiveOrganizationStorage } from '../ActiveOrganizationStorage';
import { changesOrganizationDetails, notifyOrganizationDetailsMayHaveChanged } from '../organization-change-events';
import type { AuthClient, AuthOrganization } from '../types';

const org = (id: string, name: string) => ({ id, name, slug: id, logo: null }) as AuthOrganization;

function createServer() {
  const rows = [org('org_a', 'Alpha'), org('org_b', 'Beta')];
  const client = {
    getSession: vi.fn(async () => ({
      user: { id: 'u_43980', name: 'Owner', email: 'owner@test.com' },
      session: { token: 'tok-43980', activeOrganizationId: 'org_a' },
    })),
    signOut: vi.fn().mockResolvedValue(undefined),
    listOrganizations: vi.fn(async () => rows.map((r) => ({ ...r }))),
    getActiveOrganization: vi.fn(async () => rows[0]),
    setActiveOrganization: vi.fn(async (id: string) => rows.find((r) => r.id === id) ?? null),
    getActiveMember: vi.fn().mockResolvedValue({ id: 'm', organizationId: 'org_a', userId: 'u_43980', role: 'owner' }),
  };
  const rename = (id: string, name: string) => { rows.find((r) => r.id === id)!.name = name; };
  return { client: client as unknown as AuthClient & typeof client, rename, rows };
}

/** Every state the provider rendered, so a flash of "not resolved" is seen. */
const resolvedStates: boolean[] = [];

function Probe() {
  const auth = useAuth();
  useEffect(() => { resolvedStates.push(auth.isMembershipResolved && !auth.isOrganizationsLoading); });
  return (
    <>
      <span data-testid="active">{auth.isMembershipResolved ? (auth.activeOrganization?.name ?? 'NONE') : 'loading'}</span>
      <span data-testid="list">{auth.organizations.map((o) => o.name).join(',')}</span>
      <button data-testid="switch" onClick={() => { void auth.switchOrganization('org_b'); }} />
    </>
  );
}

const text = (id: string) => screen.getByTestId(id).textContent;

async function boot() {
  const server = createServer();
  render(<AuthProvider authUrl="/api/auth" client={server.client}><Probe /></AuthProvider>);
  await waitFor(() => expect(text('active')).toBe('Alpha'));
  await waitFor(() => expect(text('list')).toBe('Alpha,Beta'));
  for (const call of Object.values(server.client)) if (vi.isMockFunction(call)) call.mockClear();
  resolvedStates.length = 0;
  return server;
}

/** Auth reads the provider sent since boot, by name. */
const reads = (client: Record<string, unknown>) => Object.fromEntries(
  Object.entries(client).flatMap(([name, fn]) => (vi.isMockFunction(fn) && fn.mock.calls.length ? [[name, fn.mock.calls.length]] : [])),
);

/** One macrotask, for the cases that prove nothing was sent. */
// eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- yields one macrotask so a report, had there been one, would have started its read
const yieldOnce = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

async function dataLane(path: string, status = 200, method = 'POST') {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status, headers: { 'content-type': 'application/json' } })));
  await act(async () => { await createAuthenticatedFetch({ sameOriginOnly: true })(path, { method }); });
}

describe('the console follows a rename of an organization (objectstack#43980)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('renaming the active organization renames it everywhere, for one list read and no loading state', async () => {
    const server = await boot();
    server.rename('org_a', 'Alpha Two');
    await dataLane('/api/v1/auth/organization/update');

    await waitFor(() => expect(text('active')).toBe('Alpha Two'));
    expect(text('list')).toBe('Alpha Two,Beta');
    expect(reads(server.client)).toEqual({ listOrganizations: 1 });
    expect(resolvedStates).not.toContain(false);
    expect(ActiveOrganizationStorage.get()).toBe('org_a');
  });

  it('renaming another organization renames its row and leaves the active one alone', async () => {
    const server = await boot();
    server.rename('org_b', 'Beta Two');
    await dataLane('/api/v1/auth/organization/update');

    await waitFor(() => expect(text('list')).toBe('Alpha,Beta Two'));
    expect(text('active')).toBe('Alpha');
  });

  it('the action door\'s report has the same effect', async () => {
    const server = await boot();
    server.rename('org_a', 'Alpha Two');
    act(() => notifyOrganizationDetailsMayHaveChanged());

    await waitFor(() => expect(text('active')).toBe('Alpha Two'));
    expect(reads(server.client)).toEqual({ listOrganizations: 1 });
  });

  it('an ordinary action, a refused rename and a read send nothing', async () => {
    const server = await boot();
    await dataLane('/api/v1/actions/crm_lead/convert');
    await dataLane('/api/v1/data/crm_lead/1', 200, 'PATCH');
    await dataLane('/api/v1/auth/organization/invite-member');
    await dataLane('/api/v1/auth/organization/update', 403);
    await dataLane('/api/v1/auth/organization/update', 200, 'GET');
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing was sent
    await yieldOnce();

    expect(reads(server.client)).toEqual({});
  });

  it('of two renames in a row the later read stands, whichever answers last', async () => {
    const server = await boot();
    const answers: Array<(rows: AuthOrganization[]) => void> = [];
    server.client.listOrganizations.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
    act(() => { notifyOrganizationDetailsMayHaveChanged(); notifyOrganizationDetailsMayHaveChanged(); });
    await act(async () => { answers[1]([org('org_a', 'Third'), org('org_b', 'Beta')]); });
    await act(async () => { answers[0]([org('org_a', 'Second'), org('org_b', 'Beta')]); });

    expect(text('active')).toBe('Third');
    expect(text('list')).toBe('Third,Beta');
  });

  it('a switch made while the list is read stays: the read moves nothing and adds no row', async () => {
    const server = await boot();
    let answer: (rows: AuthOrganization[]) => void = () => undefined;
    server.client.listOrganizations.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    act(() => notifyOrganizationDetailsMayHaveChanged());
    await act(async () => { screen.getByTestId('switch').click(); });
    await waitFor(() => expect(text('active')).toBe('Beta'));
    await act(async () => { answer([org('org_a', 'Alpha Two'), org('org_b', 'Beta'), org('org_c', 'Gamma')]); });

    expect(text('active')).toBe('Beta');
    expect(text('list')).toBe('Alpha Two,Beta');
  });

  it('a failed read changes nothing', async () => {
    const server = await boot();
    server.client.listOrganizations.mockRejectedValueOnce(new Error('offline'));
    act(() => notifyOrganizationDetailsMayHaveChanged());
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing changed
    await yieldOnce();

    expect(server.client.listOrganizations).toHaveBeenCalledTimes(1);
    expect(text('active')).toBe('Alpha');
    expect(text('list')).toBe('Alpha,Beta');
  });
});

describe('changesOrganizationDetails — which calls report', () => {
  it.each([
    ['/api/v1/auth/organization/update', 'POST', true],
    ['https://host/api/v1/auth/organization/update/?x=1#y', 'post', true],
    ['/api/v1/auth/organization/update', undefined, false],
    ['/api/v1/auth/organization/update', 'GET', false],
    ['/api/v1/auth/organization/update-member-role', 'POST', false],
    ['/api/v1/auth/organization/update-team', 'POST', false],
    ['/api/v1/data/sys_organization/update', 'POST', false],
  ])('%s %s → %s', (url, method, expected) => {
    expect(changesOrganizationDetails(url, method)).toBe(expected);
  });
});
