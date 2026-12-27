/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46346 — a session read that nobody answered does not sign the
 * person out, and it is asked again until the server answers.
 *
 * Real `AuthProvider`, `AuthGuard`, `TokenStorage`, `createAuthenticatedFetch`
 * and `createAuthClient`: whether a read was answered is known only to a client
 * that module built. The two wires are scripted at their fetch seams.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AuthProvider } from '../AuthProvider';
import { AuthGuard } from '../AuthGuard';
import { useAuth } from '../useAuth';
import { createAuthClient, TokenStorage } from '../createAuthClient';
import { createAuthenticatedFetch } from '../createAuthenticatedFetch';
import { ActiveOrganizationStorage, SessionUserScope } from '../ActiveOrganizationStorage';
import type { AuthContextValue } from '../AuthContext';

const AUTH_URL = 'http://localhost/api/v1/auth';
const ADA = { id: 'u_1', name: 'Ada', email: 'ada@example.com' };
const GRACE = { id: 'u_2', name: 'Grace', email: 'grace@example.com' };
const ORGS = [{ id: 'org_1', name: 'First', slug: 'first' }, { id: 'org_2', name: 'Second', slug: 'second' }];

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const sessionOf = (user: object) => async () => json({ user, session: { id: 's', activeOrganizationId: 'org_1' } });

const offline = async (): Promise<Response> => { throw new TypeError('Failed to fetch'); };
const status = (code: number) => async () => json({ message: 'no' }, code);

/** What `get-session` answers next. */
let answer: () => Promise<Response>;
let sessionReads = 0;
let auth: AuthContextValue;

/** The page a signed-in person has open: an open dialog with something typed. */
function Page() {
  auth = useAuth() as AuthContextValue;
  return (
    <div role="dialog">
      <span data-testid="name">{auth.user?.name}</span>
      <input aria-label="secret" defaultValue="" />
    </div>
  );
}

async function pass(ms = 0) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

/** Sign Ada in, open her page and type into it. */
async function openPage() {
  answer = sessionOf(ADA);
  const client = createAuthClient({
    baseURL: AUTH_URL,
    fetchFn: (async (input: RequestInfo | URL) => {
      const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
      if (path.endsWith('/get-session')) { sessionReads += 1; return answer(); }
      if (path.endsWith('/organization/list')) return json(ORGS);
      if (path.endsWith('/organization/set-active')) return json(ORGS[1], 200, { 'set-auth-token': 'token-signed' });
      return json(null);
    }) as typeof fetch,
  });
  render(
    <AuthProvider authUrl={AUTH_URL} client={client}>
      <AuthGuard fallback={<p>Sign-in page</p>}><Page /></AuthGuard>
    </AuthProvider>,
  );
  await pass();
  fireEvent.change(screen.getByLabelText('secret'), { target: { value: 'typed by Ada' } });
  localStorage.setItem('kept-for-ada', '1');
  sessionReads = 0;
  return client;
}

/** One data call answers a renewed token, so the provider reads the session again. */
async function renewToken() {
  vi.stubGlobal('fetch', vi.fn(async () => json({}, 200, { 'set-auth-token': `token-${Math.random()}` })));
  await act(async () => { await createAuthenticatedFetch()('/api/v1/data/project'); });
  await pass();
}

function expectSamePage() {
  expect(screen.queryByText('Sign-in page')).toBeNull();
  expect(screen.getByTestId('name').textContent).toBe('Ada');
  // The very same dialog: a page mounted again would have an empty field.
  expect((screen.getByLabelText('secret') as HTMLInputElement).value).toBe('typed by Ada');
  expect(localStorage.getItem('kept-for-ada')).toBe('1');
}

function expectSignedOut() {
  expect(screen.getByText('Sign-in page')).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
}

describe('a session read that nobody answered (objectstack#46346)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    sessionStorage.clear();
    ActiveOrganizationStorage.clear();
    SessionUserScope._resetForTests();
    TokenStorage.set('token-before');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    localStorage.clear();
    SessionUserScope._resetForTests();
  });

  describe('the person stays signed in, on the same page', () => {
    it.each([
      ['a transport error', offline],
      ['a 503', status(503)],
      ['a 429', status(429)],
    ])('on a renewed token: %s', async (_name, unanswered) => {
      await openPage();
      answer = unanswered;
      await renewToken();
      expect(sessionReads).toBe(1);
      expectSamePage();
    });

    it('through refreshSession', async () => {
      await openPage();
      answer = offline;
      await act(async () => { await auth.refreshSession(); });
      expect(sessionReads).toBe(1);
      expectSamePage();
    });

    it('on a switch of organization', async () => {
      await openPage();
      answer = offline;
      await act(async () => { await auth.switchOrganization('org_2'); });
      expect(sessionReads).toBe(1);
      expectSamePage();
      expect(auth.activeOrganization?.id).toBe('org_2');
    });
  });

  describe('the server ends the session at once', () => {
    it.each([
      ['no session (200, no user)', async () => json(null)],
      ['revoked or expired (401)', status(401)],
      ['refused, a banned account among them (403)', status(403)],
    ])('%s', async (_name, ended) => {
      await openPage();
      answer = ended;
      await renewToken();
      expectSignedOut();
    });

    it('a different person takes over the page', async () => {
      await openPage();
      answer = sessionOf(GRACE);
      await renewToken();
      expect(screen.getByTestId('name').textContent).toBe('Grace');
      expect(localStorage.getItem('kept-for-ada')).toBeNull();
    });
  });

  describe('it is asked again, and the next answer decides', () => {
    it('"no session" signs out and clears what this browser held for the person', async () => {
      await openPage();
      answer = offline;
      await renewToken();
      answer = status(401);
      await pass(999);
      expectSamePage();
      await pass(1);
      expectSignedOut();
      expect(localStorage.getItem('kept-for-ada')).toBeNull();
      expect(TokenStorage.get()).toBeNull();
    });

    it('a different person replaces the first one', async () => {
      await openPage();
      answer = offline;
      await renewToken();
      answer = sessionOf(GRACE);
      await pass(1_000);
      expect(screen.getByTestId('name').textContent).toBe('Grace');
      expect(localStorage.getItem('kept-for-ada')).toBeNull();
    });

    it('the same person goes on, and the asking stops', async () => {
      await openPage();
      answer = offline;
      await renewToken();
      answer = sessionOf(ADA);
      await pass(1_000);
      expect(sessionReads).toBe(2);
      expectSamePage();
      await pass(300_000);
      expect(sessionReads).toBe(2);
    });

    it('it goes on for as long as nobody answers', async () => {
      await openPage();
      answer = offline;
      await renewToken();
      await pass(15_000);
      expect(sessionReads).toBe(5);
      await pass(600_000);
      expect(sessionReads).toBe(25);
      expectSamePage();
      answer = status(401);
      await pass(30_000);
      expectSignedOut();
    });

    it.each(['online', 'focus'])('at once on `%s`', async (event) => {
      await openPage();
      answer = offline;
      await renewToken();
      await pass(20_000);
      answer = status(401);
      expectSamePage();
      await act(async () => { window.dispatchEvent(new Event(event)); });
      await pass();
      expectSignedOut();
    });

    it('a switch of organization that fails meanwhile does not end the asking', async () => {
      const client = await openPage();
      answer = offline;
      await renewToken();
      // The retry is on its way when the switch starts, so its answer is dropped.
      let settle!: (r: Response) => void;
      answer = () => new Promise<Response>((resolve) => { settle = resolve; });
      await pass(1_000);
      vi.spyOn(client, 'setActiveOrganization').mockRejectedValueOnce(new Error('refused'));
      await act(async () => { await auth.switchOrganization('org_2').catch(() => undefined); });
      settle(await sessionOf(ADA)());
      await pass();
      answer = status(401);
      await pass(30_000);
      expectSignedOut();
    });

    it('signing out ends the asking', async () => {
      await openPage();
      answer = offline;
      await renewToken();
      await act(async () => { await auth.signOut(); });
      expectSignedOut();
      const asked = sessionReads;
      answer = sessionOf(ADA);
      await pass(300_000);
      expect(sessionReads).toBe(asked);
      expectSignedOut();
    });
  });
});
