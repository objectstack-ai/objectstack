/**
 * objectui#12808 — one console open, one `GET /api/v1/auth/get-session`.
 *
 * The card measured two before the first app render: the pre-React preflight
 * (`lib/auth-preflight.ts`, awaited in `main.tsx`) validating the stored Bearer,
 * then `AuthProvider`'s own mount asking the same question with the same Bearer.
 * The preflight now hands its answer on, and `AuthProvider` takes it, once, for
 * its first state.
 *
 * These run the REAL preflight and the REAL `AuthProvider` with its own
 * better-auth client — no injected client double — over one stubbed `fetch`, so
 * the count is of requests that would reach the wire, and the slot the two
 * sides spell by hand is exercised from both ends.
 */

import React, { useLayoutEffect } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, cleanup } from '@testing-library/react';
import { AuthProvider, useAuth } from '@object-ui/auth';
import { preflightAuth, SESSION_CHECK_TIMEOUT_MS } from '../lib/auth-preflight';

const AUTH_URL = '/api/v1/auth';
const TOKEN = 'tok_valid';

const SESSION_BODY = {
  user: { id: 'u_1', name: 'Ada', email: 'ada@example.test' },
  session: { id: 's_1', userId: 'u_1', token: TOKEN, expiresAt: '2099-01-01T00:00:00.000Z' },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

let sessionAnswer: () => unknown = () => SESSION_BODY;
const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.includes('/get-session')) return json(sessionAnswer());
  if (url.includes('/sign-out')) return json({ success: true });
  if (url.includes('/sign-in/email')) return json({ user: SESSION_BODY.user, token: TOKEN });
  if (url.includes('/organization/')) return json([]);
  return json(null);
});

function getSessionCalls(): number {
  return fetchStub.mock.calls.filter(([input]) => String(input instanceof Request ? input.url : input).includes('/get-session')).length;
}

const probe: { current: ReturnType<typeof useAuth> | null } = { current: null };
function Probe({ sink }: { sink: typeof probe }) {
  const value = useAuth();
  useLayoutEffect(() => {
    sink.current = value;
  });
  return <span data-testid="who">{value.isLoading ? 'loading' : value.user?.name ?? 'nobody'}</span>;
}

function mountConsole() {
  return render(
    <React.StrictMode>
      <AuthProvider authUrl={AUTH_URL}>
        <Probe sink={probe} />
      </AuthProvider>
    </React.StrictMode>,
  );
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchStub);
  fetchStub.mockClear();
  sessionAnswer = () => SESSION_BODY;
  localStorage.clear();
  delete (globalThis as unknown as Record<symbol, unknown>)[Symbol.for('objectui.authPreflightSession')];
  probe.current = null;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('one console open, one get-session (objectui#12808)', () => {
  it('the preflight plus AuthProvider\'s first render ask once', async () => {
    localStorage.setItem('auth-session-token', TOKEN);

    // The real boot order: `main.tsx` awaits the preflight, then renders.
    await preflightAuth(AUTH_URL);
    expect(getSessionCalls()).toBe(1);

    mountConsole();
    expect(await screen.findByText('Ada')).toBeTruthy();
    // Let every mount effect (and StrictMode's replay of them) run out.
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

    expect(getSessionCalls()).toBe(1);
    expect(probe.current?.isAuthenticated).toBe(true);
    // Parsed as `getSession()` parses the wire body: dates revived.
    expect(probe.current?.session?.expiresAt).toBeInstanceOf(Date);
  });

  it('CONTROL: a sign-out then sign-in reads the session again', async () => {
    localStorage.setItem('auth-session-token', TOKEN);
    await preflightAuth(AUTH_URL);
    mountConsole();
    await screen.findByText('Ada');
    expect(getSessionCalls()).toBe(1);

    await act(async () => { await probe.current!.signOut(); });
    expect(screen.getByTestId('who').textContent).toBe('nobody');
    await act(async () => { await probe.current!.signIn('ada@example.test', 'pw'); });
    await act(async () => { await probe.current!.refreshSession(); });

    // The handoff was the first state only: the next read went to the server.
    expect(getSessionCalls()).toBe(2);
    expect(screen.getByTestId('who').textContent).toBe('Ada');
  });

  it('CONTROL: the answer is consumed once — a second provider asks the server', async () => {
    localStorage.setItem('auth-session-token', TOKEN);
    await preflightAuth(AUTH_URL);
    const first = mountConsole();
    await screen.findByText('Ada');
    first.unmount();

    mountConsole();
    await screen.findByText('Ada');
    await waitFor(() => expect(getSessionCalls()).toBeGreaterThanOrEqual(2));
  });

  it('CONTROL: a stale token hands nothing on, and AuthProvider asks itself', async () => {
    localStorage.setItem('auth-session-token', 'tok_stale');
    sessionAnswer = () => null;

    await preflightAuth(AUTH_URL);
    expect(localStorage.getItem('auth-session-token')).toBeNull();

    mountConsole();
    await waitFor(() => expect(screen.getByTestId('who').textContent).toBe('nobody'));
    expect(getSessionCalls()).toBeGreaterThanOrEqual(2);
  });
});

/**
 * objectstack#43338 — a server that is still starting judges no token. The
 * preflight keeps it, and `AuthProvider` asks again after mount, in the loading
 * state, until the server answers.
 */
describe('a server that cannot answer yet does not sign the person out (objectstack#43338)', () => {
  const ORG_KEY = 'auth-active-organization-id:u:u_1';
  const SLOT = Symbol.for('objectui.authPreflightSession');
  type Answer = () => Response | Promise<Response>;

  /** `get-session` answers `script` in turn, and its last entry from then on. */
  function serve(...script: Answer[]) {
    const queue = [...script];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes('/get-session')) return json(url.includes('/organization/') ? [] : null);
      asked.push(new Headers(init?.headers).get('authorization'));
      const next = queue.length > 1 ? queue.shift()! : queue[0]!;
      return new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        void (async () => next())().then(resolve, reject);
      });
    }));
  }
  const status = (code: number): Answer => () => json({ message: 'no' }, code);
  const networkError: Answer = () => Promise.reject(new TypeError('Failed to fetch'));
  const silence: Answer = () => new Promise<Response>(() => {});
  const cutOff: Answer = () =>
    new Response(new ReadableStream({ start: (c) => c.error(new TypeError('connection reset')) }), { status: 200 });
  const signedIn: Answer = () => json(SESSION_BODY);

  let asked: (string | null)[] = [];
  const storedToken = () => localStorage.getItem('auth-session-token');
  const who = () => screen.getByTestId('who').textContent;
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  beforeEach(() => {
    vi.useFakeTimers();
    asked = [];
    localStorage.setItem('auth-session-token', TOKEN);
    localStorage.setItem(ORG_KEY, 'org_1');
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each<[string, Answer]>([
    ['500', status(500)],
    ['502', status(502)],
    ['503', status(503)],
    ['504', status(504)],
    ['429', status(429)],
    ['408', status(408)],
    ['a network error', networkError],
    ['a 200 whose body is cut off', cutOff],
  ])('the preflight keeps the token and the active organization on %s', async (_name, answer) => {
    serve(answer);
    await preflightAuth(AUTH_URL);
    expect(asked).toEqual([`Bearer ${TOKEN}`]);
    expect(storedToken()).toBe(TOKEN);
    expect(localStorage.getItem(ORG_KEY)).toBe('org_1');
    expect((globalThis as unknown as Record<symbol, unknown>)[SLOT]).toBeUndefined();
  });

  it.each<[string, Answer]>([
    ['401', status(401)],
    ['400', status(400)],
    ['403', status(403)],
    ['404', status(404)],
    ['a 200 that names no user', () => json(null)],
    ['a 200 that is not JSON', () => new Response('<html></html>', { status: 200 })],
  ])('the preflight removes both on %s', async (_name, answer) => {
    serve(answer);
    await preflightAuth(AUTH_URL);
    expect(storedToken()).toBeNull();
    expect(localStorage.getItem(ORG_KEY)).toBeNull();
  });

  it.each([TOKEN, null])('a check with no answer stops holding the boot at the stated time (token: %s)', async (token) => {
    if (!token) localStorage.removeItem('auth-session-token');
    serve(silence);
    let done = false;
    void preflightAuth(AUTH_URL).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(SESSION_CHECK_TIMEOUT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    expect(storedToken()).toBe(token);
    expect(localStorage.getItem(ORG_KEY)).toBe('org_1');
  });

  it('the limit covers a parse-time request that hangs, too', async () => {
    serve(signedIn);
    const early = Symbol.for('objectui.earlySessionCheck');
    const holder = globalThis as unknown as Record<symbol, unknown>;
    holder[early] = { authUrl: AUTH_URL, token: TOKEN, body: new Promise(() => {}) };
    try {
      let done = false;
      void preflightAuth(AUTH_URL).then(() => { done = true; });
      await vi.advanceTimersByTimeAsync(SESSION_CHECK_TIMEOUT_MS);
      expect(done).toBe(true);
      expect(storedToken()).toBe(TOKEN);
    } finally {
      delete holder[early];
    }
  });

  it('after mount it asks again, shows nobody while it waits, and signs in once the server answers', async () => {
    serve(status(503), status(503), networkError, signedIn);
    await preflightAuth(AUTH_URL);
    // Not StrictMode: its replayed mount effect would take two answers a turn.
    render(<AuthProvider authUrl={AUTH_URL}><Probe sink={probe} /></AuthProvider>);
    await pass(0);
    expect(who()).toBe('loading');
    expect(probe.current?.isAuthenticated).toBe(false);
    await pass(1_000);
    expect(who()).toBe('loading');
    await pass(2_000);
    expect(who()).toBe('Ada');
    expect(storedToken()).toBe(TOKEN);
    // Every ask carried the token: no cookie question before it was judged.
    expect(asked).toEqual(Array(4).fill(`Bearer ${TOKEN}`));
  });

  it.each<[string, Answer]>([
    ['401', status(401)],
    ['403', status(403)],
    ['a 200 that names no user', () => json(null)],
  ])('when the later check refuses with %s the token goes and nobody is signed in', async (_name, refusal) => {
    serve(status(503), status(503), refusal);
    await preflightAuth(AUTH_URL);
    render(<AuthProvider authUrl={AUTH_URL}><Probe sink={probe} /></AuthProvider>);
    await pass(0);
    expect(who()).toBe('loading');
    await pass(1_000);
    expect(who()).toBe('nobody');
    expect(storedToken()).toBeNull();
  });
});
