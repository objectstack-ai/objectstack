/**
 * LoginPage — an OAuth hand-off with `prompt=login` shows the sign-in form to
 * a session older than the signed request, and replays the request without
 * `login` once a newer session exists (`../oauthPromptLogin`).
 *
 * The real `AuthProvider` runs over a mock client, so a sign-in on the form
 * reaches the page the way it does in the browser. `followOauthAuthorize` is
 * replaced by a spy: what the page replays, and whether it replays at all, is
 * what these pins read.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '@object-ui/auth';
import type { AuthClient } from '@object-ui/auth';
import { LoginPage } from '../LoginPage';
import { followOauthAuthorize } from '../followAuthorize';
import {
  isOauthPromptSessionFresh,
  oauthPromptAsksForSignIn,
  oauthSignedRequestIssuedAt,
  withoutPromptLogin,
} from '../oauthPromptLogin';

vi.mock('../followAuthorize', () => ({ followOauthAuthorize: vi.fn() }));

const USER = { id: 'u1', name: 'Ada', email: 'ada@example.com' };
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

/** The signed authorize request the provider puts on the sign-in URL, issued `issuedAt`. */
function handOff(extra: Record<string, string>, issuedAt: Date | null): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: 'project_env1',
    redirect_uri: 'https://env.example.com/api/v1/auth/callback/objectstack-cloud',
    scope: 'openid email profile',
    state: 's',
    ...extra,
    exp: '1900000000',
  });
  if (issuedAt) params.set('ba_iat', String(issuedAt.getTime()));
  params.set('sig', 'c2lnbmF0dXJl');
  return `?${params}`;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  vi.mocked(followOauthAuthorize).mockClear();
  vi.stubGlobal('fetch', (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith('/bootstrap-status')) return json(200, { hasOwner: true });
    if (url.includes('/oauth2/client-name?')) return json(404, { success: false });
    throw new Error(`prompt=login test: no double for ${url}`);
  }) as typeof fetch);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function createMockClient(arrival: { createdAt?: Date } | null) {
  let signedIn: { user: typeof USER; session: { token: string; createdAt: Date } } | null = null;
  const client = {
    getSession: vi.fn(async () =>
      signedIn ?? (arrival ? { user: USER, session: { token: 'arrival-token', ...arrival } } : null),
    ),
    getConfig: vi.fn().mockResolvedValue({}),
    signIn: vi.fn(async () => {
      signedIn = { user: USER, session: { token: 'signed-in-token', createdAt: new Date() } };
      return { user: USER, session: undefined };
    }),
    signInWithProvider: vi.fn().mockResolvedValue(undefined),
  };
  return client as typeof client & AuthClient;
}

function renderLogin(search: string, client: AuthClient) {
  window.history.replaceState({}, '', `/login${search}`);
  return render(
    <AuthProvider authUrl="/api/v1/auth" client={client}>
      <MemoryRouter initialEntries={[`/login${search}`]}>
        <LoginPage />
      </MemoryRouter>
    </AuthProvider>,
  );
}

async function signInOnTheForm() {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Email'), USER.email);
  await user.type(screen.getByLabelText('Password'), 'hunter2hunter2');
  await user.click(screen.getByRole('button', { name: 'Sign In' }));
}

/** The one request the page replayed, as its parameters. */
async function replayed(): Promise<URLSearchParams> {
  await waitFor(() => expect(followOauthAuthorize).toHaveBeenCalled());
  expect(followOauthAuthorize).toHaveBeenCalledTimes(1);
  return new URLSearchParams(vi.mocked(followOauthAuthorize).mock.calls[0][0]);
}

describe('reading a prompt=login hand-off', () => {
  it('asks for a sign-in only on a hand-off whose every prompt names login', () => {
    expect(oauthPromptAsksForSignIn(handOff({ prompt: 'login' }, null))).toBe(true);
    expect(oauthPromptAsksForSignIn(handOff({ prompt: 'login consent' }, null))).toBe(true);
    expect(oauthPromptAsksForSignIn(handOff({}, null))).toBe(false);
    expect(oauthPromptAsksForSignIn(handOff({ prompt: 'consent' }, null))).toBe(false);
    expect(oauthPromptAsksForSignIn('?prompt=login')).toBe(false);
  });

  it('reads the provider\'s issue stamp, and nothing that is not a positive integer', () => {
    expect(oauthSignedRequestIssuedAt('?ba_iat=1797414758397')).toBe(1797414758397);
    for (const bad of ['?ba_iat=', '?ba_iat=-1', '?ba_iat=1e12', '?ba_iat=0', '']) {
      expect(oauthSignedRequestIssuedAt(bad), bad).toBeNull();
    }
  });

  it('takes login out of prompt and keeps every other parameter, the signature included', () => {
    const only = new URLSearchParams(withoutPromptLogin(handOff({ prompt: 'login' }, minutesAgo(1))));
    expect(only.has('prompt')).toBe(false);
    expect(only.get('sig')).toBe('c2lnbmF0dXJl');
    expect(only.get('client_id')).toBe('project_env1');
    expect(only.get('state')).toBe('s');
    const mixed = new URLSearchParams(withoutPromptLogin(handOff({ prompt: 'login consent' }, null)));
    expect(mixed.get('prompt')).toBe('consent');
    const none = handOff({}, null);
    expect(withoutPromptLogin(none)).toBe(none);
  });

  it('a session is fresh when created at or after the stamp; without one, when it replaced the arrival session', () => {
    const issuedAt = Date.now() - 60_000;
    expect(isOauthPromptSessionFresh({ createdAt: new Date(issuedAt) }, { arrival: null, issuedAt })).toBe(true);
    expect(isOauthPromptSessionFresh({ createdAt: new Date(issuedAt - 1) }, { arrival: null, issuedAt })).toBe(false);
    const arrived = { token: 'a' };
    expect(isOauthPromptSessionFresh(arrived, { arrival: { session: arrived }, issuedAt: null })).toBe(false);
    expect(isOauthPromptSessionFresh({ token: 'b' }, { arrival: { session: arrived }, issuedAt: null })).toBe(true);
  });
});

describe('the sign-in page on a prompt=login hand-off', () => {
  it('a session older than the request shows the form and replays nothing', async () => {
    renderLogin(handOff({ prompt: 'login' }, minutesAgo(1)), createMockClient({ createdAt: minutesAgo(30) }));

    expect(await screen.findByLabelText('Email')).toBeTruthy();
    // Give the page every chance to replay: it must not.
    await new Promise((r) => setTimeout(r, 50));
    expect(followOauthAuthorize).not.toHaveBeenCalled();
  });

  it('a sign-in on that form replays the request once, with login taken out', async () => {
    renderLogin(handOff({ prompt: 'login' }, minutesAgo(1)), createMockClient({ createdAt: minutesAgo(30) }));

    await signInOnTheForm();

    const params = await replayed();
    expect(params.has('prompt')).toBe(false);
    expect(params.get('client_id')).toBe('project_env1');
    expect(params.get('sig')).toBe('c2lnbmF0dXJl');
  });

  it('a session newer than the request (back from a provider sign-in) is replayed at once, with login taken out', async () => {
    renderLogin(handOff({ prompt: 'login consent' }, minutesAgo(5)), createMockClient({ createdAt: minutesAgo(1) }));

    const params = await replayed();
    expect(params.get('prompt')).toBe('consent');
    expect(screen.queryByLabelText('Email')).toBeNull();
  });

  it('nobody signed in: the form, then one replay without login', async () => {
    renderLogin(handOff({ prompt: 'login' }, minutesAgo(1)), createMockClient(null));

    await signInOnTheForm();

    expect((await replayed()).has('prompt')).toBe(false);
  });

  it('CONTROL: a hand-off without prompt replays an old session at once, the request unchanged', async () => {
    const search = handOff({}, minutesAgo(1));
    renderLogin(search, createMockClient({ createdAt: minutesAgo(30) }));

    await waitFor(() => expect(followOauthAuthorize).toHaveBeenCalledTimes(1));
    expect(followOauthAuthorize).toHaveBeenCalledWith(search);
  });
});
