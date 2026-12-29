/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * OAuthConsentPage names the requesting application through the route the
 * server serves, and never shows the raw `client_id` in the name's place
 * (objectui#12301).
 *
 * The page used to ask `/oauth2/applications/ID/public`, a route no server
 * mounts; every lookup answered 404 and the page fell back to naming the
 * application by its raw `client_id`. The served lookup is
 * `GET /api/v1/auth/oauth2/public-client?client_id=…`
 * (`@better-auth/oauth-provider`'s `getOAuthClientPublic`, session-required,
 * answering RFC 7591 client metadata: the name is `client_name`).
 *
 * The URL pin is not a copied string: it is the URL the REAL
 * `@objectstack/client` builds for `oauth.applications.getPublic`, so a page
 * that drifts from the SDK's declared route goes red here, and so does a
 * regression to the old path.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, within, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ObjectStackClient } from '@objectstack/client';
import { AuthProvider } from '@object-ui/auth';
import type { AuthClient } from '@object-ui/auth';
import { OAuthConsentPage } from '../OAuthConsentPage';

const SERVER_URL = import.meta.env.VITE_SERVER_URL || '';
/** Carries characters that must be encoded, so the encoding is pinned too. */
const CLIENT_ID = 'acme/notes app';
const SEARCH = `?client_id=${encodeURIComponent(CLIENT_ID)}&scope=openid%20email&sig=s1`;

type Answer =
  | { kind: 'http'; status: number; body: unknown }
  | { kind: 'network' }
  | { kind: 'never' };

/** The server's account of the signed request, for a client a platform administrator registered. */
const ADMIN_REGISTERED: Answer = {
  kind: 'http',
  status: 200,
  body: {
    success: true,
    data: { clientId: CLIENT_ID, redirectUri: 'https://acme.example/cb', registeredByAdministrator: true },
  },
};

const CONSENT_REQUEST_PATH = '/api/v1/auth/oauth-consent/request';
const CONSENT_DECISION_PATH = '/api/v1/auth/oauth2/consent';

function respond(answer: Answer) {
  if (answer.kind === 'never') return new Promise(() => {});
  if (answer.kind === 'network') return Promise.reject(new TypeError('Failed to fetch'));
  return Promise.resolve({
    ok: answer.status >= 200 && answer.status < 300,
    status: answer.status,
    json: async () => answer.body,
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The URL `@objectstack/client` requests for `oauth.applications.getPublic`. */
async function sdkPublicClientUrl(clientId: string): Promise<string> {
  let requested = '';
  const sdk = new ObjectStackClient({
    baseUrl: SERVER_URL,
    fetch: (async (input: unknown) => {
      requested = String(input);
      return { ok: true, status: 200, statusText: 'OK', json: async () => ({}) };
    }) as never,
  });
  await sdk.oauth.applications.getPublic(clientId);
  return requested;
}

function authClient(signedIn: boolean): AuthClient {
  return {
    getSession: vi
      .fn()
      .mockResolvedValue(
        signedIn ? { user: { id: 'u1', email: 'me@example.com' }, session: {} } : null,
      ),
    getConfig: vi.fn().mockResolvedValue({ features: {} }),
  } as unknown as AuthClient;
}

function stubLookup(
  answer: Answer,
  request: Answer = ADMIN_REGISTERED,
  decision: () => ReturnType<typeof respond> = () => respond({ kind: 'http', status: 404, body: {} }),
) {
  // Typed as `fetch` is called (input, init), so a recorded call reads as both.
  const fetchMock = vi.fn((input: unknown, _init?: RequestInit) => {
    const url = String(input);
    if (url.includes(CONSENT_REQUEST_PATH)) return respond(request);
    if (url.includes(CONSENT_DECISION_PATH)) return decision();
    if (!url.includes('/oauth2/public-client')) {
      return Promise.resolve({ ok: false, status: 404, json: async () => ({}) });
    }
    return respond(answer);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function renderConsent(signedIn = true) {
  window.history.replaceState({}, '', `/oauth/consent${SEARCH}`);
  return render(
    <AuthProvider authUrl="/api/v1/auth" client={authClient(signedIn)}>
      <MemoryRouter initialEntries={[`/oauth/consent${SEARCH}`]}>
        <Routes>
          <Route path="/oauth/consent" element={<OAuthConsentPage />} />
          <Route path="/login" element={<div>login-stub</div>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

const lookupCalls = (fetchMock: ReturnType<typeof stubLookup>) =>
  fetchMock.mock.calls.map(([input]) => String(input)).filter((u) => u.includes('/oauth2/'));

describe('OAuthConsentPage — the public-client lookup (objectui#12301)', () => {
  it('asks the served route with the declared client_id parameter, the URL the SDK builds', async () => {
    const fetchMock = stubLookup({
      kind: 'http',
      status: 200,
      body: { client_id: CLIENT_ID, client_name: 'Acme Notes', redirect_uris: ['https://acme.example/cb'] },
    });
    renderConsent();

    await screen.findByText('Acme Notes wants to access your account');
    const expected = await sdkPublicClientUrl(CLIENT_ID);
    expect(expected).toContain('/api/v1/auth/oauth2/public-client?client_id=');
    expect(lookupCalls(fetchMock)).toEqual([expected]);
    expect(fetchMock).toHaveBeenCalledWith(expected, expect.objectContaining({ credentials: 'include' }));
  });

  it('names a registered client by its client_name and shows its logo_uri', async () => {
    stubLookup({
      kind: 'http',
      status: 200,
      body: {
        client_id: CLIENT_ID,
        client_name: 'Acme Notes',
        logo_uri: 'https://acme.example/logo.png',
        redirect_uris: ['https://acme.example/cb'],
      },
    });
    const { container } = renderConsent();

    expect(await screen.findByText('Acme Notes wants to access your account')).toBeTruthy();
    expect(screen.getByText('Acme Notes is requesting permission for me@example.com.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryAllByText(CLIENT_ID, { exact: false })).toHaveLength(0);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('https://acme.example/logo.png');
  });

  it.each<[string, Answer]>([
    ['an unknown client (404)', { kind: 'http', status: 404, body: { error: 'not_found', error_description: 'client not found' } }],
    ['a server error (500)', { kind: 'http', status: 500, body: { message: 'boom' } }],
    ['a network failure', { kind: 'network' }],
    ['an answer with no client_name', { kind: 'http', status: 200, body: { client_id: CLIENT_ID, redirect_uris: [] } }],
  ])('%s shows the could-not-identify state with the id labelled as the id', async (_label, answer) => {
    stubLookup(answer);
    renderConsent();

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('This application could not be identified.')).toBeTruthy();
    expect(within(alert).getByText('Client ID')).toBeTruthy();
    // The id appears exactly once, as the id — never in the name's place.
    const idNodes = screen.getAllByText(CLIENT_ID, { exact: false });
    expect(idNodes).toHaveLength(1);
    expect(idNodes[0].tagName).toBe('CODE');
    expect(alert.contains(idNodes[0])).toBe(true);
    expect(screen.getByText('an application wants to access your account')).toBeTruthy();
  });

  it('shows neither a name nor the id while the lookup is in flight', async () => {
    const fetchMock = stubLookup({ kind: 'never' });
    renderConsent();

    expect(await screen.findByText('an application is requesting permission for me@example.com.')).toBeTruthy();
    // The placeholder is drawn by the commit; the lookup starts in the passive
    // effect that runs after it, so the call is awaited rather than counted
    // the moment the text appears (objectui#12344).
    await waitFor(() => expect(lookupCalls(fetchMock)).toHaveLength(1));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryAllByText(CLIENT_ID, { exact: false })).toHaveLength(0);
    // The page asks once: still exactly one lookup after the in-flight reads.
    expect(lookupCalls(fetchMock)).toHaveLength(1);
  });

  it('does not ask the session-required route for a signed-out visitor', async () => {
    const fetchMock = stubLookup({
      kind: 'http',
      status: 200,
      body: { client_id: CLIENT_ID, client_name: 'Acme Notes' },
    });
    renderConsent(false);

    expect(await screen.findByText('login-stub')).toBeTruthy();
    expect(lookupCalls(fetchMock)).toEqual([]);
  });
});

/** The server's account of the signed request, answering `redirectUri` and `registeredByAdministrator`. */
const requestAnswer = (redirectUri: string, registeredByAdministrator: boolean): Answer => ({
  kind: 'http',
  status: 200,
  body: { success: true, data: { clientId: CLIENT_ID, redirectUri, registeredByAdministrator } },
});

const NAMED: Answer = {
  kind: 'http',
  status: 200,
  // The client's own registration metadata names a redirect the request does
  // not use: the destination shown is never read from it.
  body: { client_id: CLIENT_ID, client_name: 'Acme Notes', redirect_uris: ['https://declared.example/cb'] },
};

const authorizeButton = () => screen.getByRole('button', { name: /Authorize/ });
const denyButton = () => screen.getByRole('button', { name: /Deny/ });

describe('OAuthConsentPage — where the grant goes, and an unverified client', () => {
  it('asks the server about the signed request, sending the query it was given verbatim', async () => {
    const fetchMock = stubLookup(NAMED, requestAnswer('https://acme.example/cb', true));
    renderConsent();

    await screen.findByTestId('oauth-consent-destination');
    const calls = fetchMock.mock.calls.filter(([input]) => String(input).includes(CONSENT_REQUEST_PATH));
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0] as [string, RequestInit];
    expect(url).toBe(`${SERVER_URL}${CONSENT_REQUEST_PATH}`);
    expect(init).toEqual(expect.objectContaining({ method: 'POST', credentials: 'include' }));
    expect(JSON.parse(String(init.body))).toEqual({ oauth_query: SEARCH.slice(1) });
  });

  it('names the host the server says the grant is sent to, never a redirect the client declared', async () => {
    stubLookup(NAMED, requestAnswer('https://acme.example/cb?x=1', true));
    renderConsent();

    const destination = await screen.findByTestId('oauth-consent-destination');
    expect(within(destination).getByText('Access will be sent to:')).toBeTruthy();
    expect(within(destination).getByText('acme.example').tagName).toBe('CODE');
    expect(screen.queryAllByText('declared.example', { exact: false })).toHaveLength(0);
  });

  it('marks a dynamically registered client as unverified, naming the destination, and still lets the person decide', async () => {
    stubLookup(NAMED, requestAnswer('https://helper.example.net/oauth/cb', false));
    renderConsent();

    const mark = await screen.findByTestId('oauth-consent-unverified');
    expect(within(mark).getByText('Unverified application')).toBeTruthy();
    expect(
      within(mark).getByText(
        'No administrator here registered this application, so its name has not been checked. Authorize it only if you trust helper.example.net.',
      ),
    ).toBeTruthy();
    expect(within(screen.getByTestId('oauth-consent-destination')).getByText('helper.example.net')).toBeTruthy();
    expect(authorizeButton().hasAttribute('disabled')).toBe(false);
  });

  it('shows a client a platform administrator registered without the unverified mark', async () => {
    stubLookup(NAMED, requestAnswer('https://acme.example/cb', true));
    renderConsent();

    await screen.findByTestId('oauth-consent-destination');
    expect(screen.queryByTestId('oauth-consent-unverified')).toBeNull();
    expect(screen.queryByText('Unverified application')).toBeNull();
    expect(authorizeButton().hasAttribute('disabled')).toBe(false);
  });

  it.each<[string, string, string]>([
    ['a loopback redirect by its host and port', 'http://127.0.0.1:56789/callback', '127.0.0.1:56789'],
    ['a localhost redirect by its host and port', 'http://localhost:33418/oauth/done', 'localhost:33418'],
    ['a custom-scheme redirect as it is', 'cursor://anysphere.cursor-mcp/oauth/callback', 'cursor://anysphere.cursor-mcp/oauth/callback'],
    ['a reverse-domain redirect as it is', 'com.example.notes:/oauth2redirect', 'com.example.notes:/oauth2redirect'],
  ])('names %s', async (_label, redirectUri, shown) => {
    stubLookup(NAMED, requestAnswer(redirectUri, false));
    renderConsent();

    const destination = await screen.findByTestId('oauth-consent-destination');
    expect(within(destination).getByText(shown).tagName).toBe('CODE');
    expect(screen.getByTestId('oauth-consent-unverified')).toBeTruthy();
  });

  it.each<[string, Answer]>([
    ['refused (400)', { kind: 'http', status: 400, body: { success: false, error: { code: 'VALIDATION_ERROR' } } }],
    ['an unknown client (404)', { kind: 'http', status: 404, body: { success: false, error: { code: 'RESOURCE_NOT_FOUND' } } }],
    ['a network failure', { kind: 'network' }],
    ['an answer without a redirect', { kind: 'http', status: 200, body: { success: true, data: { registeredByAdministrator: true } } }],
    ['an answer without the registration fact', { kind: 'http', status: 200, body: { success: true, data: { redirectUri: 'https://acme.example/cb' } } }],
  ])('cannot be authorized when the destination is not confirmed: %s', async (_label, request) => {
    stubLookup(NAMED, request);
    renderConsent();

    const alert = await screen.findByTestId('oauth-consent-unconfirmed');
    expect(
      within(alert).getByText('Where this access would be sent could not be confirmed, so it cannot be authorized here.'),
    ).toBeTruthy();
    expect(screen.queryByTestId('oauth-consent-destination')).toBeNull();
    expect(authorizeButton().hasAttribute('disabled')).toBe(true);
    expect(denyButton().hasAttribute('disabled')).toBe(false);
  });

  it('cannot be authorized while the server has not yet answered', async () => {
    stubLookup(NAMED, { kind: 'never' });
    renderConsent();

    await screen.findByText('Acme Notes wants to access your account');
    expect(screen.queryByTestId('oauth-consent-destination')).toBeNull();
    expect(authorizeButton().hasAttribute('disabled')).toBe(true);
    expect(denyButton().hasAttribute('disabled')).toBe(false);
  });
});

/**
 * A posted decision answered with a redirect spends the signed query, so the
 * page never offers Authorize or Deny again. A redirect the tab does not leave
 * for (a native app's custom scheme) replaces the consent card with the
 * outcome and a link that opens the same redirect; an `http(s)` redirect keeps
 * navigating the tab away.
 */
describe('OAuthConsentPage — after a decision', () => {
  const APP_REDIRECT = 'workbuddy://workbuddy/mcp/custom-mcp%3Aobjectstack/oauth/callback';
  const decided = (redirect: string) => () =>
    respond({ kind: 'http', status: 200, body: { redirect_uri: redirect } });

  // While a decision is in flight Authorize reads "Authorizing…".
  const authorizeOrPending = () => screen.getByRole('button', { name: /Authoriz/ });

  function spyAssign() {
    return vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
  }

  const decisionCalls = (fetchMock: ReturnType<typeof stubLookup>) =>
    fetchMock.mock.calls.filter(([input]) => String(input).includes(CONSENT_DECISION_PATH));

  it.each<[string, () => HTMLElement, boolean, string]>([
    ['Authorize', authorizeButton, true, 'Access granted'],
    ['Deny', denyButton, false, 'Access denied'],
  ])('%s with a custom-scheme redirect ends on the outcome, with no decision buttons left', async (_label, button, accept, outcome) => {
    const redirect = `${APP_REDIRECT}?${accept ? 'code=c1' : 'error=access_denied'}&state=s1`;
    const assign = spyAssign();
    const fetchMock = stubLookup(NAMED, requestAnswer(APP_REDIRECT, false), decided(redirect));
    renderConsent();

    await screen.findByTestId('oauth-consent-destination');
    fireEvent.click(button());

    const done = await screen.findByTestId('oauth-consent-handed-off');
    expect(within(done).getByText(outcome)).toBeTruthy();
    expect(within(done).getByText('Return to Acme Notes to continue. You can close this tab.')).toBeTruthy();
    const open = within(done).getByTestId('oauth-consent-open-app');
    expect(open.tagName).toBe('A');
    expect(open.getAttribute('href')).toBe(redirect);
    expect(open.textContent).toBe('Open Acme Notes');
    // The redirect is still handed to the operating system, exactly once.
    expect(assign).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith(redirect);
    // Nothing on the page can post the spent query again.
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByTestId('oauth-consent-destination')).toBeNull();
    const calls = decisionCalls(fetchMock);
    expect(calls).toHaveLength(1);
    expect(JSON.parse(String((calls[0] as [string, RequestInit])[1].body))).toEqual({
      accept,
      oauth_query: SEARCH.slice(1),
    });
  });

  it('names no application on the outcome when the client was not identified', async () => {
    spyAssign();
    stubLookup({ kind: 'http', status: 404, body: {} }, requestAnswer(APP_REDIRECT, false), decided(`${APP_REDIRECT}?code=c1`));
    renderConsent();

    await screen.findByTestId('oauth-consent-destination');
    fireEvent.click(authorizeButton());

    const done = await screen.findByTestId('oauth-consent-handed-off');
    expect(within(done).getByText('Return to the application to continue. You can close this tab.')).toBeTruthy();
    expect(within(done).getByTestId('oauth-consent-open-app').textContent).toBe('Open the application');
  });

  it.each<[string, string]>([
    ['an https redirect', 'https://acme.example/cb?code=c1&state=s1'],
    ['a loopback redirect', 'http://127.0.0.1:56789/callback?code=c1&state=s1'],
  ])('CONTROL: %s keeps navigating the tab, shows no outcome card, and never enables the buttons again', async (_label, redirect) => {
    const assign = spyAssign();
    stubLookup(NAMED, requestAnswer(redirect, true), decided(redirect));
    renderConsent();

    await screen.findByTestId('oauth-consent-destination');
    fireEvent.click(authorizeButton());

    await waitFor(() => expect(assign).toHaveBeenCalledWith(redirect));
    expect(assign).toHaveBeenCalledTimes(1);
    // Let the decision's `finally` run before reading the buttons.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByTestId('oauth-consent-handed-off')).toBeNull();
    expect(authorizeOrPending().hasAttribute('disabled')).toBe(true);
    expect(denyButton().hasAttribute('disabled')).toBe(true);
  });

  it('CONTROL: a refused decision keeps the consent card and enables the buttons again', async () => {
    const assign = spyAssign();
    let refuse: (value: unknown) => void = () => {};
    const refused = new Promise((resolve) => {
      refuse = resolve;
    });
    stubLookup(NAMED, requestAnswer(APP_REDIRECT, false), () =>
      refused.then(() => respond({ kind: 'http', status: 400, body: { message: 'invalid_request' } })),
    );
    renderConsent();

    await screen.findByTestId('oauth-consent-destination');
    fireEvent.click(authorizeButton());
    await waitFor(() => expect(denyButton().hasAttribute('disabled')).toBe(true));
    expect(authorizeOrPending().hasAttribute('disabled')).toBe(true);

    refuse(undefined);
    await waitFor(() => expect(authorizeButton().hasAttribute('disabled')).toBe(false));
    expect(denyButton().hasAttribute('disabled')).toBe(false);
    expect(screen.queryByTestId('oauth-consent-handed-off')).toBeNull();
    expect(screen.getByTestId('oauth-consent-destination')).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
  });
});
