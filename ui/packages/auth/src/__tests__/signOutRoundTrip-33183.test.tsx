/**
 * An explicit sign-out that leaves through the identity provider's logout is
 * still an explicit sign-out when the provider brings the tab back
 * (objectstack#33183, the maintainer's ruling 6879236460: after an explicit
 * sign-out the sign-in page stays, with a button to sign in again).
 *
 * `AuthProvider` keeps "ended by sign-out" in React state, which a full page
 * load does not keep. The tab's note (`../signOutRoundTrip`) carries it:
 *  - `createAuthClient.signOut` writes it just before following a
 *    provider-logout URL, and only then;
 *  - the sign-out purge that runs before the page unloads keeps it;
 *  - the first `AuthProvider` mount after the round trip starts with
 *    `sessionEndedBySignOut: true`, and drops the note, so it is read once;
 *  - a note older than the round trip's window is a fresh visit;
 *  - the note names the sign-in page the provider returns to, and only a load
 *    of that page reads it: a provider that never sends the browser back
 *    leaves it behind, and the next load of another page in the tab (a deep
 *    link) is a fresh visit, so `LoginRedirect` keeps its `?redirect=`.
 */

import React, { useEffect } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, waitFor, cleanup } from '@testing-library/react';
import { createAuthClient, TokenStorage } from '../createAuthClient';
import { AuthProvider } from '../AuthProvider';
import { useAuth } from '../useAuth';
import type { AuthClient } from '../types';
import type { AuthContextValue } from '../AuthContext';
import {
  SIGN_OUT_ROUND_TRIP_KEY,
  SIGN_OUT_ROUND_TRIP_MAX_AGE_MS,
  inAppPath,
  markSignOutReturnTo,
  markSignOutRoundTrip,
  readSignOutReturnTo,
  readSignOutRoundTrip,
} from '../signOutRoundTrip';

/** The sign-in page the sign-out returns to (`resolveSpaRoute('/login')` with no base element). */
const SIGN_IN_PAGE = '/login';

/** Load `pathname` in this tab, as a full page load lands on it. */
function loadAt(pathname: string) {
  Object.defineProperty(window, 'location', {
    writable: true,
    value: { ...window.location, pathname } as unknown as Location,
  });
}

const END_SESSION_URL =
  'https://idp.example.com/end-session?post_logout_redirect_uri=https%3A%2F%2Fenv.example.com%2Flogin';

function signOutFetch(answer: unknown, status = 200) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!url.includes('/sign-out')) {
      return new Response(JSON.stringify({ message: 'Not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify(answer), { status, headers: { 'Content-Type': 'application/json' } });
  });
}

let originalLocation: Location;
let assignSpy: ReturnType<typeof vi.fn>;
/** Whether the note was already written when the navigation started. */
let noteAtAssign: Array<string | null>;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  TokenStorage.clear();
  noteAtAssign = [];
  originalLocation = window.location;
  assignSpy = vi.fn(() => {
    noteAtAssign.push(sessionStorage.getItem(SIGN_OUT_ROUND_TRIP_KEY));
  });
  Object.defineProperty(window, 'location', {
    writable: true,
    value: {
      ...originalLocation,
      origin: 'https://env.example.com',
      pathname: SIGN_IN_PAGE,
      assign: assignSpy,
    } as unknown as Location,
  });
});

afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'location', { writable: true, value: originalLocation });
  sessionStorage.clear();
  vi.restoreAllMocks();
});

const authRef: { current: AuthContextValue | null } = { current: null };
function Probe() {
  const auth = useAuth();
  useEffect(() => {
    authRef.current = auth;
  }, [auth]);
  return <span data-testid="ended">{String(auth.sessionEndedBySignOut)}</span>;
}

function signedOutClient(): AuthClient {
  return {
    getSession: vi.fn().mockResolvedValue(null),
    listOrganizations: vi.fn().mockResolvedValue([]),
    getActiveOrganization: vi.fn().mockResolvedValue(null),
  } as unknown as AuthClient;
}

describe('createAuthClient.signOut writes the note only for a provider logout', () => {
  it('writes it before the browser leaves for the provider', async () => {
    const client = createAuthClient({
      baseURL: '/api/v1/auth',
      fetchFn: signOutFetch({ success: true, url: END_SESSION_URL, redirect: true }),
    });
    await client.signOut();
    expect(assignSpy).toHaveBeenCalledWith(END_SESSION_URL);
    expect(noteAtAssign).toHaveLength(1);
    expect(noteAtAssign[0]).not.toBeNull();
    expect(readSignOutRoundTrip()).toBe(true);
    // The note names the sign-in page the provider returns to, and only a load of it reads the note.
    expect(readSignOutRoundTrip(Date.now(), SIGN_IN_PAGE)).toBe(true);
    expect(readSignOutRoundTrip(Date.now(), '/apps/crm/crm_account')).toBe(false);
  });

  it('CONTROL: writes nothing when the sign-out stays in the page', async () => {
    const client = createAuthClient({ baseURL: '/api/v1/auth', fetchFn: signOutFetch({ success: true }) });
    await client.signOut();
    expect(assignSpy).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(SIGN_OUT_ROUND_TRIP_KEY)).toBeNull();
  });

  it('writes nothing for a failed sign-out', async () => {
    const client = createAuthClient({
      baseURL: '/api/v1/auth',
      fetchFn: signOutFetch({ message: 'boom', url: END_SESSION_URL, redirect: true }, 500),
    });
    await expect(client.signOut()).rejects.toThrow('boom');
    expect(sessionStorage.getItem(SIGN_OUT_ROUND_TRIP_KEY)).toBeNull();
  });

  it('the sign-out purge keeps the note (the key spelled out in the purge list)', async () => {
    const real = createAuthClient({
      baseURL: '/api/v1/auth',
      fetchFn: signOutFetch({ success: true, url: END_SESSION_URL, redirect: true }),
    });
    const client = {
      signOut: real.signOut,
      getSession: vi.fn().mockResolvedValue({
        user: { id: 'u_alice', name: 'Alice', email: 'alice@test.com' },
        session: { token: 'tok-alice' },
      }),
      listOrganizations: vi.fn().mockResolvedValue([]),
      getActiveOrganization: vi.fn().mockResolvedValue(null),
    } as unknown as AuthClient;
    render(
      <AuthProvider authUrl="/api/v1/auth" client={client}>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() => expect(authRef.current?.user?.name).toBe('Alice'));
    sessionStorage.setItem('objectui:metadata:app:org_a:abc', '[]');

    await act(async () => {
      await authRef.current!.signOut();
    });

    expect(assignSpy).toHaveBeenCalledWith(END_SESSION_URL);
    expect(sessionStorage.getItem('objectui:metadata:app:org_a:abc')).toBeNull();
    expect(readSignOutRoundTrip()).toBe(true);
  });
});

describe('AuthProvider reads the note once, on the mount after the round trip', () => {
  it('starts with sessionEndedBySignOut raised, and drops the note', async () => {
    markSignOutRoundTrip(SIGN_IN_PAGE);
    const view = render(
      <AuthProvider authUrl="/api/v1/auth" client={signedOutClient()}>
        <Probe />
      </AuthProvider>,
    );
    expect(view.getByTestId('ended').textContent).toBe('true');
    await waitFor(() => expect(sessionStorage.getItem(SIGN_OUT_ROUND_TRIP_KEY)).toBeNull());
    expect(view.getByTestId('ended').textContent).toBe('true');
  });

  it('a second load (a reload) is a fresh visit', async () => {
    markSignOutRoundTrip(SIGN_IN_PAGE);
    const first = render(
      <AuthProvider authUrl="/api/v1/auth" client={signedOutClient()}>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() => expect(sessionStorage.getItem(SIGN_OUT_ROUND_TRIP_KEY)).toBeNull());
    first.unmount();
    const second = render(
      <AuthProvider authUrl="/api/v1/auth" client={signedOutClient()}>
        <Probe />
      </AuthProvider>,
    );
    expect(second.getByTestId('ended').textContent).toBe('false');
  });

  it('CONTROL: with no note it starts lowered', () => {
    const view = render(
      <AuthProvider authUrl="/api/v1/auth" client={signedOutClient()}>
        <Probe />
      </AuthProvider>,
    );
    expect(view.getByTestId('ended').textContent).toBe('false');
  });

  it('a note older than the round trip window is a fresh visit', () => {
    markSignOutRoundTrip(SIGN_IN_PAGE, Date.now() - SIGN_OUT_ROUND_TRIP_MAX_AGE_MS - 1000);
    const view = render(
      <AuthProvider authUrl="/api/v1/auth" client={signedOutClient()}>
        <Probe />
      </AuthProvider>,
    );
    expect(view.getByTestId('ended').textContent).toBe('false');
  });

  it('a load of another page in the tab (the provider never sent the browser back) is a fresh visit, and drops the note', async () => {
    markSignOutRoundTrip(SIGN_IN_PAGE);
    loadAt('/apps/crm/crm_account');
    const deepLink = render(
      <AuthProvider authUrl="/api/v1/auth" client={signedOutClient()}>
        <Probe />
      </AuthProvider>,
    );
    expect(deepLink.getByTestId('ended').textContent).toBe('false');
    await waitFor(() => expect(sessionStorage.getItem(SIGN_OUT_ROUND_TRIP_KEY)).toBeNull());
    deepLink.unmount();
    // The provider's late return to the sign-in page then finds no note either.
    loadAt(SIGN_IN_PAGE);
    const late = render(
      <AuthProvider authUrl="/api/v1/auth" client={signedOutClient()}>
        <Probe />
      </AuthProvider>,
    );
    expect(late.getByTestId('ended').textContent).toBe('false');
  });

  it('reads the return path without its query or a trailing slash, under a Console base path too', () => {
    markSignOutRoundTrip('/_console/login');
    expect(readSignOutRoundTrip(Date.now(), '/_console/login')).toBe(true);
    expect(readSignOutRoundTrip(Date.now(), '/_console/login/')).toBe(true);
    expect(readSignOutRoundTrip(Date.now(), '/_console/apps/crm')).toBe(false);
    expect(readSignOutRoundTrip(Date.now(), '/login')).toBe(false);
    // A note that does not parse, or names no path, is no note.
    sessionStorage.setItem(SIGN_OUT_ROUND_TRIP_KEY, String(Date.now()));
    expect(readSignOutRoundTrip(Date.now(), '/_console/login')).toBe(false);
  });

  it('a session on return lowers it, whoever it belongs to', async () => {
    markSignOutRoundTrip(SIGN_IN_PAGE);
    const client = {
      ...signedOutClient(),
      getSession: vi.fn().mockResolvedValue({
        user: { id: 'u_bob', name: 'Bob', email: 'bob@test.com' },
        session: { token: 'tok-bob' },
      }),
    } as unknown as AuthClient;
    const view = render(
      <AuthProvider authUrl="/api/v1/auth" client={client}>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() => expect(view.getByTestId('ended').textContent).toBe('false'));
  });
});

/**
 * `signOut({ returnTo })` (objectstack#42893): the note carries the page the
 * person who signs in next goes on to, because the provider redirects only to
 * a registered address.
 */
describe('the note carries a return path (#42893)', () => {
  const INVITATION = '/accept-invitation/inv-1';
  const stored = () => JSON.parse(sessionStorage.getItem(SIGN_OUT_ROUND_TRIP_KEY)!) as Record<string, unknown>;

  it.each([
    '/accept-invitation/inv-1',
    '/apps/crm?tab=a%2Fb#top',
    '/',
  ])('inAppPath keeps %s', (path) => {
    expect(inAppPath(path)).toBe(path);
  });

  it.each([
    ['an absolute URL', 'https://elsewhere.example/x'],
    ['a protocol-relative URL', '//elsewhere.example/x'],
    ['another scheme', 'javascript:alert(1)'],
    ['a backslash', '/\\elsewhere.example/x'],
    ['a tab a browser drops', '/\t/elsewhere.example/x'],
    ['a newline a browser drops', '/\n/elsewhere.example/x'],
    ['dot segments that resolve to //', '/..//elsewhere.example/x'],
    ['a relative path', 'accept-invitation/inv-1'],
    ['an empty string', ''],
    ['too long a path', `/${'a'.repeat(2048)}`],
    ['no string', { toString: () => '/x' }],
    ['nothing', undefined],
  ])('inAppPath drops %s', (_label, value) => {
    expect(inAppPath(value)).toBeUndefined();
    // Neither note keeps it: the hold is noted without it, the door's is not written.
    markSignOutRoundTrip(SIGN_IN_PAGE, Date.now(), value as string);
    expect(Object.keys(stored()).sort()).toEqual(['at', 'path']);
    sessionStorage.clear();
    markSignOutReturnTo(value as string, ['/', SIGN_IN_PAGE]);
    expect(sessionStorage.getItem(SIGN_OUT_ROUND_TRIP_KEY)).toBeNull();
  });

  it('is judged again when it is read: a stored value that is no in-app path is no return path', () => {
    markSignOutRoundTrip(SIGN_IN_PAGE, Date.now(), INVITATION);
    expect(readSignOutReturnTo(Date.now(), SIGN_IN_PAGE)).toBe(INVITATION);
    sessionStorage.setItem(SIGN_OUT_ROUND_TRIP_KEY, JSON.stringify({ ...stored(), returnTo: '//elsewhere.example' }));
    expect(readSignOutReturnTo(Date.now(), SIGN_IN_PAGE)).toBeNull();
    // The hold does not depend on it.
    expect(readSignOutRoundTrip(Date.now(), SIGN_IN_PAGE)).toBe(true);
  });

  it('returning to the sign-in page: read there only, within the window, and the hold is as before', () => {
    const now = Date.now();
    markSignOutRoundTrip('/_console/login', now, INVITATION);
    expect(readSignOutRoundTrip(now, '/_console/login')).toBe(true);
    expect(readSignOutReturnTo(now, '/_console/login/')).toBe(INVITATION);
    expect(readSignOutReturnTo(now, '/_console/apps/crm')).toBeNull();
    expect(readSignOutReturnTo(now, '/_console/')).toBeNull();
    expect(readSignOutReturnTo(now + SIGN_OUT_ROUND_TRIP_MAX_AGE_MS + 1, '/_console/login')).toBeNull();
  });

  it('returning through the door: read on the root or the sign-in page, and holds nothing', () => {
    const now = Date.now();
    markSignOutReturnTo(INVITATION, ['/_console/', '/_console/login'], now);
    expect(readSignOutReturnTo(now, '/_console/')).toBe(INVITATION);
    expect(readSignOutReturnTo(now, '/_console')).toBe(INVITATION);
    expect(readSignOutReturnTo(now, '/_console/login')).toBe(INVITATION);
    expect(readSignOutReturnTo(now, '/_console/apps/crm')).toBeNull();
    expect(readSignOutReturnTo(now + SIGN_OUT_ROUND_TRIP_MAX_AGE_MS + 1, '/_console/')).toBeNull();
    expect(readSignOutRoundTrip(now, '/_console/')).toBe(false);
    expect(readSignOutRoundTrip(now, '/_console/login')).toBe(false);
  });

  function mount() {
    return render(
      <AuthProvider authUrl="/api/v1/auth" client={signedOutClient()}>
        <Probe />
      </AuthProvider>,
    );
  }

  it('AuthProvider serves it on the return, drops the note, and a reload has none', async () => {
    markSignOutRoundTrip(SIGN_IN_PAGE, Date.now(), INVITATION);
    const back = mount();
    await waitFor(() => expect(sessionStorage.getItem(SIGN_OUT_ROUND_TRIP_KEY)).toBeNull());
    expect(authRef.current!.signOutReturnTo).toBe(INVITATION);
    act(() => authRef.current!.clearSignOutReturnTo());
    expect(authRef.current!.signOutReturnTo).toBeNull();
    back.unmount();
    mount();
    expect(authRef.current!.signOutReturnTo).toBeNull();
  });

  it('a load of another page drops it: a later sign-in does not find it', async () => {
    markSignOutReturnTo(INVITATION, ['/', SIGN_IN_PAGE]);
    loadAt('/apps/crm');
    const deepLink = mount();
    expect(authRef.current!.signOutReturnTo).toBeNull();
    await waitFor(() => expect(sessionStorage.getItem(SIGN_OUT_ROUND_TRIP_KEY)).toBeNull());
    deepLink.unmount();
    loadAt('/');
    mount();
    expect(authRef.current!.signOutReturnTo).toBeNull();
  });
});
