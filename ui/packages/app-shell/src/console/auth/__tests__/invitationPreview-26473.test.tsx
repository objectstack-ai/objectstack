/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #26473 — a visitor who opens an invitation link signed out is greeted by
 * WHO invited them and to WHAT, on `DefaultLoginPage` and on the
 * `DefaultRegisterPage` it hands to.
 *
 * The server's signed-out read is `GET {authUrl}/organization/invitation-preview?id=ID`
 * (objectstack `plugin-auth` `invitation-preview.ts`): `{ success, data:
 * { organizationName, inviterName, email } }` with the address MASKED, and one
 * uniform 404 for any id that is not a pending, unexpired invitation. Three
 * outcomes are pinned here, each on both pages where it differs:
 *
 *  - found: the card names the inviter and the organization, and shows the
 *    masked address as the one to use, while the email field stays EMPTY — a
 *    masked value is not an address and is never prefilled;
 *  - a failed read (5xx, a network failure, a body of the wrong shape, or a
 *    server without the route, whose 404 is not the door's): today's generic
 *    copy, and the page keeps working.
 *
 * The door's own 404 — the invitation is gone — is #27509's, pinned in
 * `invitationGone-27509.test.tsx` beside this file.
 *
 * Rendered as shipped, like `defaultPagesFollowPosture-11705.test.tsx` beside
 * this file: the exported pages, `@object-ui/auth`'s real forms, a real
 * `AuthProvider` over a real `createAuthClient` and a real `I18nProvider`;
 * only `fetch` is a stub. Generic copy is read from the en pack.
 */

import '@testing-library/jest-dom/vitest';
import '@objectstack/formula/eval-permissions';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { AuthProvider, createAuthClient } from '@object-ui/auth';
import type { AuthPublicConfig } from '@object-ui/auth';
import { LoginPage } from '../LoginPage';
import { RegisterPage } from '../RegisterPage';

const AUTH_URL = 'http://localhost/api/v1/auth';
const en = builtInLocales.en.auth;
const INVITATION_ID = 'inv_26473';
const INVITE_QUERY = `?redirect=${encodeURIComponent(`/accept-invitation/${INVITATION_ID}`)}`;
const ORG = 'Xiaolin Decoration Studio';
const INVITER = 'Lin Xiao';
const MASKED = 'z***@example.com';

const CONFIG: AuthPublicConfig = {
  emailPassword: { enabled: true, disableSignUp: false, requireEmailVerification: false },
  features: { audiencePosture: 'invite_only' },
};

type PreviewAnswer = 'found' | 'found-no-inviter' | 'no-route' | 500 | 'network' | 'wrong-shape';

let previewRequests: string[];

function stubServer(answer: PreviewAnswer): typeof fetch {
  previewRequests = [];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/organization/invitation-preview')) {
      previewRequests.push(`${init?.method ?? 'GET'} ${url}`);
      switch (answer) {
        case 'found':
          return json({ success: true, data: { organizationName: ORG, inviterName: INVITER, email: MASKED } });
        case 'found-no-inviter':
          return json({ success: true, data: { organizationName: ORG, inviterName: null, email: MASKED } });
        case 'no-route':
          // better-auth's router for a path nothing serves: 404, empty body.
          return new Response(null, { status: 404, statusText: 'Not Found' });
        case 500:
          return json(
            { success: false, error: { code: 'INTERNAL_ERROR', message: 'The invitation preview is unavailable.' } },
            500,
          );
        case 'network':
          throw new TypeError('Failed to fetch');
        case 'wrong-shape':
          return json({ organizationName: ORG });
      }
    }
    if (url.endsWith('/bootstrap-status')) return json({ hasOwner: true });
    if (url.endsWith('/config')) return json({ success: true, data: CONFIG });
    return json(null);
  }) as typeof fetch;
}

function renderAt(path: string, answer: PreviewAnswer) {
  const fetchFn = stubServer(answer);
  vi.stubGlobal('fetch', fetchFn);
  const client = createAuthClient({ baseURL: AUTH_URL, fetchFn });
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <AuthProvider authUrl={AUTH_URL} client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </I18nProvider>,
  );
}

/** The preview was asked for, and its answer had the chance to land. */
async function previewAnswered() {
  await waitFor(() => expect(previewRequests).toHaveLength(1));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DefaultLoginPage — the invitation landing reads the signed-out preview (#26473)', () => {
  it('found: names the inviter and the organization, and shows the masked address', async () => {
    renderAt(`/login${INVITE_QUERY}`, 'found');

    const heading = await screen.findByRole('heading', { name: new RegExp(ORG) });
    expect(heading).toHaveTextContent(INVITER);
    expect(screen.getByText(new RegExp(MASKED.replace(/[*.]/g, '\\$&')))).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: en.login.invitationTitle })).toBeNull();
    // One anonymous read, by the id the link carries.
    expect(previewRequests).toEqual([
      `GET ${AUTH_URL}/organization/invitation-preview?id=${INVITATION_ID}`,
    ]);
    // The masked value is a hint, never a prefill.
    expect(await screen.findByLabelText(en.login.emailLabel)).toHaveValue('');
  });

  it('found without an inviter name: names the organization alone', async () => {
    renderAt(`/login${INVITE_QUERY}`, 'found-no-inviter');

    const heading = await screen.findByRole('heading', { name: new RegExp(ORG) });
    expect(heading).not.toHaveTextContent('null');
    expect(screen.queryByRole('heading', { name: en.login.invitationTitle })).toBeNull();
  });

  it.each(['no-route', 500, 'network', 'wrong-shape'] as const)(
    'a failed read (%s): keeps the generic copy and the sign-in form',
    async (answer) => {
      renderAt(`/login${INVITE_QUERY}`, answer);
      await previewAnswered();

      expect(await screen.findByRole('heading', { name: en.login.invitationTitle })).toBeInTheDocument();
      expect(await screen.findByLabelText(en.login.emailLabel)).toBeInTheDocument();
      expect(screen.queryByText(new RegExp(ORG))).toBeNull();
    },
  );

  it('asks for no preview when the visitor did not come from an invitation', async () => {
    renderAt('/login', 'found');
    await screen.findByLabelText(en.login.emailLabel);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(previewRequests).toEqual([]);
  });
});

describe('DefaultRegisterPage — the sign-up step reads the same preview (#26473)', () => {
  it('found: names the inviter and the organization, shows the masked address, prefills nothing', async () => {
    renderAt(`/register${INVITE_QUERY}`, 'found');

    const heading = await screen.findByRole('heading', { name: new RegExp(ORG) });
    expect(heading).toHaveTextContent(INVITER);
    expect(screen.getByText(new RegExp(MASKED.replace(/[*.]/g, '\\$&')))).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: en.register.invitationTitle })).toBeNull();
    expect(screen.getByLabelText(en.register.emailLabel)).toHaveValue('');
  });

  it('a server without the route: keeps the generic invitation copy and the form', async () => {
    renderAt(`/register${INVITE_QUERY}`, 'no-route');
    await previewAnswered();

    expect(await screen.findByRole('heading', { name: en.register.invitationTitle })).toBeInTheDocument();
    expect(screen.getByText(en.register.invitationDescription)).toBeInTheDocument();
    expect(screen.getByLabelText(en.register.emailLabel)).toBeInTheDocument();
  });

  it('a failed read: keeps the generic copy and the form', async () => {
    renderAt(`/register${INVITE_QUERY}`, 500);
    await previewAnswered();

    expect(await screen.findByRole('heading', { name: en.register.invitationTitle })).toBeInTheDocument();
    expect(screen.getByLabelText(en.register.emailLabel)).toBeInTheDocument();
  });
});

/** The tab's sign-out note, as `signOut({ returnTo })` leaves it for the return to `/login`. */
describe('DefaultLoginPage — back from a sign-out that asked for the invitation (objectstack#42893)', () => {
  const NOTE = 'objectui:auth:signed-out-via-provider';
  const noteFor = (returnTo: string) =>
    sessionStorage.setItem(NOTE, JSON.stringify({ at: Date.now(), path: '/login', returnTo, returnAt: ['/login'] }));

  beforeEach(() => window.history.replaceState({}, '', '/login'));
  afterEach(() => {
    sessionStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  it('opens for that invitation, without a `?redirect=` on the address', async () => {
    noteFor(`/accept-invitation/${INVITATION_ID}`);
    renderAt('/login', 'found');
    expect(await screen.findByRole('heading', { name: new RegExp(ORG) })).toHaveTextContent(INVITER);
    expect(previewRequests).toHaveLength(1);
  });

  it('CONTROL: an address with its own `?redirect=` keeps it', async () => {
    noteFor('/accept-invitation/another');
    renderAt(`/login${INVITE_QUERY}`, 'found');
    await screen.findByRole('heading', { name: new RegExp(ORG) });
    expect(previewRequests).toEqual([`GET ${AUTH_URL}/organization/invitation-preview?id=${INVITATION_ID}`]);
  });
});
