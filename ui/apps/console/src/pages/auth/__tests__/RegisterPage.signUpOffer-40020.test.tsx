/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40020 — the register page draws the host's sign-up offer
 * (`features.signUpOffer` on `/auth/config`): what an account created here
 * gets, already worded by the host in the request language.
 *
 *  - an ordinary sign-up: the title and every line, under the card's
 *    description and above the fields;
 *  - an invitation sign-up, or the deployment's first owner: not drawn, the
 *    offer describes neither account;
 *  - CONTROL: no offer served, nothing drawn.
 *
 * Rendered with a real `AuthProvider` over a real `createAuthClient`; only
 * `fetch` is a stub. Page copy is read from the en pack.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { AuthProvider, createAuthClient } from '@object-ui/auth';
import type { AuthPublicConfig } from '@object-ui/auth';
import { RegisterPage } from '../RegisterPage';

const AUTH_URL = 'http://localhost/api/v1/auth';
const en = builtInLocales.en.auth;
const INVITE_QUERY = `?redirect=${encodeURIComponent('/accept-invitation/inv_40020')}`;

const OFFER = {
  title: 'Free plan, yours to keep',
  lines: ['Up to 3 members', 'About 30 AI questions a week', '1 GB of storage'],
};

function configWith(offer?: typeof OFFER): AuthPublicConfig {
  return {
    emailPassword: { enabled: true, disableSignUp: false, requireEmailVerification: false },
    features: { audiencePosture: 'open', ...(offer ? { signUpOffer: offer } : {}) },
  };
}

function stubServer(config: AuthPublicConfig, hasOwner: boolean): typeof fetch {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  return (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith('/bootstrap-status')) return json({ hasOwner });
    if (url.endsWith('/config')) return json({ success: true, data: config });
    // The invitation preview: a server without the route keeps the generic copy.
    if (url.includes('/organization/invitation-preview')) return new Response(null, { status: 404 });
    return json(null);
  }) as typeof fetch;
}

function renderAt(path: string, config: AuthPublicConfig, { hasOwner = true } = {}) {
  const fetchFn = stubServer(config, hasOwner);
  vi.stubGlobal('fetch', fetchFn);
  window.history.replaceState({}, '', path);
  const client = createAuthClient({ baseURL: AUTH_URL, fetchFn });
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <AuthProvider authUrl={AUTH_URL} client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/register" element={<RegisterPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </I18nProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/');
});

describe('RegisterPage — the host sign-up offer (objectstack#40020)', () => {
  it('an ordinary sign-up: the title and every item on one line, under the description, above the fields', async () => {
    renderAt('/register', configWith(OFFER));

    const name = await screen.findByLabelText(en.register.nameLabel);
    const offer = screen.getByTestId('register-sign-up-offer');
    expect(within(offer).getByText(OFFER.title)).toBeInTheDocument();
    const list = within(offer).getByRole('list', { name: OFFER.title });
    const items = within(list).getAllByRole('listitem');
    // One line of running text (ruling A): each item is the host's words after
    // a middle dot that assistive tech skips; no icon, no words of the page's own.
    expect(items.map((li) => li.textContent)).toEqual(OFFER.lines.map((line) => `·${line}`));
    for (const li of items) {
      expect(li.firstElementChild).toHaveAttribute('aria-hidden', 'true');
      expect(li.firstElementChild).toHaveTextContent('·');
    }
    expect(offer.querySelector('svg')).toBeNull();

    // Right under the header: its title, then the page's own description.
    const header = screen.getByTestId('register-intro').previousElementSibling as HTMLElement;
    expect(within(header).getByRole('heading', { name: en.register.title })).toBeInTheDocument();
    expect(header.lastElementChild).toHaveTextContent(en.register.description);
    expect(screen.getByTestId('register-intro')).toContainElement(offer);
    // Above the form's first field.
    expect(offer.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('an invitation sign-up: not drawn', async () => {
    renderAt(`/register${INVITE_QUERY}`, configWith(OFFER));

    expect(await screen.findByRole('heading', { name: en.register.invitationTitle })).toBeInTheDocument();
    await screen.findByLabelText(en.register.nameLabel);
    expect(screen.queryByTestId('register-sign-up-offer')).toBeNull();
    expect(screen.queryByText(OFFER.title)).toBeNull();
  });

  it('the first owner of the deployment: not drawn', async () => {
    renderAt('/register', configWith(OFFER), { hasOwner: false });

    expect(await screen.findByRole('heading', { name: en.register.firstOwner.title })).toBeInTheDocument();
    expect(screen.queryByTestId('register-sign-up-offer')).toBeNull();
    expect(screen.queryByText(OFFER.title)).toBeNull();
  });

  it('CONTROL: no offer served, nothing drawn and no intro under the description', async () => {
    renderAt('/register', configWith());

    expect(await screen.findByRole('heading', { name: en.register.title })).toBeInTheDocument();
    await screen.findByLabelText(en.register.nameLabel);
    expect(screen.queryByTestId('register-sign-up-offer')).toBeNull();
    expect(screen.queryByTestId('register-intro')).toBeNull();
  });
});
