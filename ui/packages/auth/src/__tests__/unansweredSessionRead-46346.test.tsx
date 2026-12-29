/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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

import React, { useEffect } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AuthProvider } from '../AuthProvider';
import { AuthGuard } from '../AuthGuard';
import { useAuth } from '../useAuth';
import { createAuthClient, TokenStorage } from '../createAuthClient';
import { createAuthenticatedFetch } from '../createAuthenticatedFetch';
import { ActiveOrganizationStorage, SessionUserScope } from '../ActiveOrganizationStorage';
import { notifyActiveOrganizationMayHaveMoved } from '../organization-change-events';
import type { AuthContextValue } from '../AuthContext';

const AUTH_URL = 'http://localhost/api/v1/auth';
const ADA = { id: 'u_1', name: 'Ada', email: 'ada@example.com' };
const GRACE = { id: 'u_2', name: 'Grace', email: 'grace@example.com' };
const ORGS = [{ id: 'org_1', name: 'First', slug: 'first' }, { id: 'org_2', name: 'Second', slug: 'second' }];

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const sessionOf = (user: { id: string }) => async () =>
  json({ user, session: { id: 's', token: `tok-${user.id}`, activeOrganizationId: 'org_1' } });

const offline = async (): Promise<Response> => { throw new TypeError('Failed to fetch'); };
const status = (code: number) => async () => json({ message: 'no' }, code);
const portalPage = async () =>
  new Response('<!doctype html><p>Join this network</p>', { status: 200, headers: { 'Content-Type': 'text/html' } });

const binaryPage = async () =>
  new Response('<html/>', { status: 200, headers: { 'Content-Type': 'application/xhtml+xml' } });
/** No answer, and no error either: only the reader's own time limit ends it. */
const hangs = () => new Promise<Response>(() => {});
const abortOf = (signal?: AbortSignal | null) => new Promise<never>((_resolve, reject) => {
  signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
});

/** What `get-session` answers next. */
let answer: () => Promise<Response>;
let sessionReads = 0;
let auth: AuthContextValue;

/** The provider's value, on the sign-in page too. */
function Handle() {
  const value = useAuth() as AuthContextValue;
  useEffect(() => { auth = value; }, [value]);
  return null;
}

/** The page a signed-in person has open: an open dialog with something typed. */
function Page() {
  const value = useAuth() as AuthContextValue;
  return (
    <div role="dialog">
      <span data-testid="name">{value.user?.name}</span>
      <input aria-label="secret" defaultValue="" />
    </div>
  );
}

async function pass(ms = 0) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

/** Sign Ada in, open her page and type into it. */
async function openPage(session = sessionOf(ADA), signedIn = true) {
  answer = session;
  const client = createAuthClient({
    baseURL: AUTH_URL,
    fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
      if (path.endsWith('/get-session')) { sessionReads += 1; return Promise.race([answer(), abortOf(init?.signal)]); }
      // The server's own shape: a flat token, and no session.
      if (path.endsWith('/sign-in/email')) {
        return json({ redirect: false, token: 'tok-u_2', user: GRACE }, 200, { 'set-auth-token': 'tok-u_2.signed' });
      }
      if (path.endsWith('/organization/list')) return json(ORGS);
      if (path.endsWith('/organization/set-active')) return json(ORGS[1], 200, { 'set-auth-token': 'tok-u_1.switched' });
      return json(null);
    }) as typeof fetch,
  });
  const { unmount } = render(
    <AuthProvider authUrl={AUTH_URL} client={client}>
      <Handle />
      <AuthGuard fallback={<p>Sign-in page</p>}><Page /></AuthGuard>
    </AuthProvider>,
  );
  await pass();
  if (!signedIn) return { client, unmount };
  fireEvent.change(screen.getByLabelText('secret'), { target: { value: 'typed by Ada' } });
  localStorage.setItem('kept-for-ada', '1');
  sessionReads = 0;
  return { client, unmount };
}

/** One data call answers a token (Ada's own, renewed), so the provider reads the session again. */
async function renewToken(token = 'tok-u_1.renewed') {
  vi.stubGlobal('fetch', vi.fn(async () => json({}, 200, { 'set-auth-token': token })));
  await act(async () => { await createAuthenticatedFetch()('/api/v1/data/project'); });
  await pass();
}

/** One data call answers `401`, so the provider checks that the session still lives. */
async function refusedCall() {
  vi.stubGlobal('fetch', vi.fn(status(401)));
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
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // the middle of the jitter
    localStorage.clear();
    sessionStorage.clear();
    ActiveOrganizationStorage.clear();
    SessionUserScope._resetForTests();
    TokenStorage.set('tok-u_1');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
    localStorage.clear();
    SessionUserScope._resetForTests();
  });

  describe('the person stays signed in, on the same page', () => {
    it.each([
      ['a transport error', offline],
      ['a 503', status(503)],
      ['a 429', status(429)],
      ['a page in place of JSON, a network\'s own sign-in page (200)', portalPage],
      ['the same page under a content type read as a Blob (200)', binaryPage],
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

    it('with a session held by its cookie alone, no token stored', async () => {
      TokenStorage.clear();
      await openPage(async () => json({ user: ADA, session: { id: 's', activeOrganizationId: 'org_1' } }));
      expect(TokenStorage.get()).toBeNull();
      answer = offline;
      await act(async () => { await auth.refreshSession(); });
      expectSamePage();
      answer = status(401);
      await pass(1_000);
      expectSignedOut();
    });

    it('through refreshSession right after an email sign-in', async () => {
      TokenStorage.clear();
      await openPage(async () => json(null), false);
      expectSignedOut();
      await act(async () => { await auth.signIn(GRACE.email, 'password'); });
      expect(TokenStorage.get()).toBe('tok-u_2.signed');
      answer = offline;
      await act(async () => { await auth.refreshSession(); });
      expect(screen.getByTestId('name').textContent).toBe('Grace');
      answer = status(401);
      await pass(1_000);
      expectSignedOut();
    });

    it('when a read begun before an email sign-in is given up after it', async () => {
      await openPage();
      answer = hangs;
      await renewToken();
      await act(async () => { await auth.signIn(GRACE.email, 'password'); });
      await pass(10_000);
      expect(screen.getByTestId('name').textContent).toBe('Grace');
      answer = sessionOf(GRACE);
      await pass(1_000);
      expect(screen.getByTestId('name').textContent).toBe('Grace');
      expect(TokenStorage.get()).toBe('tok-u_2');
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
      ['no session (200, null)', async () => json(null)],
      ['no session (200, a body that names no user)', async () => json({})],
      ['no session (200, a user without a session)', async () => json({ user: ADA })],
      ['revoked or expired (401)', status(401)],
      ['refused, a banned account among them (403)', status(403)],
    ])('%s', async (_name, ended) => {
      await openPage();
      answer = ended;
      await renewToken();
      expectSignedOut();
    });

    it('nobody answered, and the stored token is of another session (an impersonation)', async () => {
      await openPage();
      answer = offline;
      await renewToken('tok-u_2.signed');
      expectSignedOut();
      await pass(300_000);
      expect(sessionReads).toBe(1);
      expect(TokenStorage.get()).toBe('tok-u_2.signed');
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
      const { client } = await openPage();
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

    it.each([
      [0, 750],
      [1, 1_250],
    ])('each wait is moved a little (random %d: %d ms)', async (random, wait) => {
      await openPage();
      vi.mocked(Math.random).mockReturnValue(random);
      answer = offline;
      await renewToken();
      await pass(wait - 1);
      expect(sessionReads).toBe(1);
      await pass(1);
      expect(sessionReads).toBe(2);
    });

    it('`focus` starts the waits over, from the shortest', async () => {
      await openPage();
      answer = offline;
      await renewToken();
      await pass(20_000); // the next one would be at 45 s
      expect(sessionReads).toBe(5);
      await act(async () => { window.dispatchEvent(new Event('focus')); });
      await pass();
      expect(sessionReads).toBe(6);
      await pass(1_000);
      expect(sessionReads).toBe(7);
    });

    it('a read that hangs is given up after ten seconds, and asked again', async () => {
      await openPage();
      answer = hangs;
      await renewToken();
      await pass(9_999);
      expect(sessionReads).toBe(1);
      await pass(1);
      await pass(1_000);
      expect(sessionReads).toBe(2);
      await pass(300_000);
      expect(sessionReads).toBeGreaterThan(8);
      expectSamePage();
      answer = status(401);
      await pass(40_000);
      expectSignedOut();
    });

    it('one read at a time: `focus` waits for a read that hangs, then asks', async () => {
      await openPage();
      answer = offline;
      await renewToken();
      await pass(14_000);
      expect(sessionReads).toBe(4);
      answer = hangs;
      await pass(1_000);
      expect(sessionReads).toBe(5);
      answer = status(401);
      await act(async () => { window.dispatchEvent(new Event('focus')); });
      await pass(9_999);
      expect(sessionReads).toBe(5);
      expectSamePage();
      await pass(1);
      await pass(1_000);
      expect(sessionReads).toBeGreaterThan(5);
      expectSignedOut();
    });

    it('a call refused with `401` after a read that hung ends the session at once', async () => {
      await openPage();
      answer = offline;
      await renewToken();
      answer = hangs;
      await pass(12_000); // asked at 1 s, given up at 11 s, the next is at 13 s
      expect(sessionReads).toBe(2);
      answer = status(401);
      expectSamePage();
      await refusedCall();
      expectSignedOut();
    });

    it('a check after a `401` that hangs does not hold back the next one', async () => {
      await openPage();
      answer = hangs;
      await refusedCall();
      await pass(10_000);
      answer = status(401);
      expectSamePage();
      await refusedCall();
      expectSignedOut();
    });

    it.each([
      ['for a moved organization', () => { notifyActiveOrganizationMayHaveMoved(); }],
      ['after a password change', () => { void auth.changePassword('old', 'new', { revokeOtherSessions: true }); }],
    ])('a read %s that hangs does not end the asking', async (_name, start) => {
      await openPage();
      answer = offline;
      await renewToken();
      answer = hangs;
      await act(async () => { start(); });
      answer = status(401);
      await pass(9_000);
      expect(sessionReads).toBe(2);
      expectSamePage();
      await pass(3_000);
      expectSignedOut();
    });

    it('leaving the page (unmount) ends the asking', async () => {
      const { unmount } = await openPage();
      answer = offline;
      await renewToken();
      unmount();
      await pass(300_000);
      window.dispatchEvent(new Event('online'));
      await pass();
      expect(sessionReads).toBe(1);
    });

    it('an answer that arrives after the sign-out is dropped', async () => {
      await openPage();
      answer = offline;
      await renewToken();
      let settle!: (r: Response) => void;
      answer = () => new Promise<Response>((resolve) => { settle = resolve; });
      await pass(1_000);
      await act(async () => { await auth.signOut(); });
      settle(await sessionOf(ADA)());
      await pass(300_000);
      expectSignedOut();
      expect(sessionReads).toBe(2);
    });

    it('an answer that arrives after a newer read is dropped', async () => {
      await openPage();
      answer = offline;
      await renewToken();
      let settle!: (r: Response) => void;
      answer = () => new Promise<Response>((resolve) => { settle = resolve; });
      await pass(1_000);
      answer = sessionOf({ ...ADA, name: 'Ada in Second' } as typeof ADA);
      await act(async () => { await auth.switchOrganization('org_2'); });
      settle(await sessionOf(ADA)());
      await pass(300_000);
      expect(screen.getByTestId('name').textContent).toBe('Ada in Second');
      expect(sessionReads).toBe(3);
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
