/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The sign-in page's "Have an invitation?" line holds its box from the first
 * paint, so the bootstrap probe's answer moves nothing below it (the
 * dev-admin row and the footer).
 *
 * Under a posture closed to strangers the offer is `pending` until the probe
 * answers, and the probe's usual answer makes it `by-invitation`. jsdom has no
 * layout, so the box is pinned by what decides it: while `pending` the page
 * already draws the line's paragraph, with the same text and the same classes
 * plus `invisible`, in the same slot the shown line later takes. The layout
 * measurement in a real browser is on the pull request.
 *
 * Rendered as shipped: this package's `LoginPage`, `@object-ui/auth`'s real
 * form over a real `createAuthClient`, and a real `I18nProvider`. Only `fetch`
 * is a stub; it holds `/bootstrap-status` open until the test answers it.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { AuthProvider, createAuthClient } from '@object-ui/auth';
import type { AuthPublicConfig } from '@object-ui/auth';
import type { AudiencePosture } from '@objectstack/spec/system';
import { LoginPage } from '../LoginPage';
import { InvitationLinkHint } from '../invitationArrival';
import type { SignUpOffer } from '../signUpOffer';

const AUTH_URL = 'http://localhost/api/v1/auth';
const en = builtInLocales.en.auth;
const HINT = en.login.invitationLinkHint;
const SHOWN = 'invitation-link-hint';
const RESERVED = 'invitation-link-hint-reserved';

const INVITE_ONLY: AuthPublicConfig = {
  emailPassword: { enabled: true, disableSignUp: false, requireEmailVerification: false },
  features: { audiencePosture: 'invite_only' as AudiencePosture },
};

function withI18n(children: React.ReactNode) {
  return (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      {children}
    </I18nProvider>
  );
}

/** A signed-out visitor on an invite-only server whose probe answers when `answerProbe` is called. */
function renderLoginWithHeldProbe() {
  let answerProbe: (hasOwner: boolean) => void = () => {};
  const held = new Promise<boolean>((resolve) => {
    answerProbe = resolve;
  });
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const fetchFn = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith('/bootstrap-status')) return json({ hasOwner: await held });
    if (url.endsWith('/config')) return json({ success: true, data: INVITE_ONLY });
    return json(null);
  }) as typeof fetch;
  vi.stubGlobal('fetch', fetchFn);
  const client = createAuthClient({ baseURL: AUTH_URL, fetchFn });
  render(
    withI18n(
      <AuthProvider authUrl={AUTH_URL} client={client}>
        <MemoryRouter initialEntries={['/login']}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    ),
  );
  return { answerProbe: (hasOwner: boolean) => act(async () => answerProbe(hasOwner)) };
}

/** The classes that decide the box: every class except `invisible`. */
function boxClasses(el: HTMLElement): string[] {
  return [...el.classList].filter((c) => c !== 'invisible').sort();
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('InvitationLinkHint — reserves its line while the sign-up offer is pending', () => {
  it('pending: draws the line invisible and hidden from assistive technology, with the shown text and box', () => {
    const { unmount } = render(withI18n(<InvitationLinkHint offer="pending" />));
    const reserved = screen.getByTestId(RESERVED);
    expect(reserved).toHaveClass('invisible');
    expect(reserved).toHaveAttribute('aria-hidden', 'true');
    expect(reserved).toHaveTextContent(HINT);
    const reservedBox = boxClasses(reserved);
    unmount();

    render(withI18n(<InvitationLinkHint offer="by-invitation" />));
    const shown = screen.getByTestId(SHOWN);
    expect(shown).not.toHaveClass('invisible');
    expect(shown).not.toHaveAttribute('aria-hidden');
    expect(shown).toHaveTextContent(HINT);
    expect(boxClasses(shown)).toEqual(reservedBox);
  });

  it.each<SignUpOffer>(['form', 'closed'])('%s: draws nothing, reserved or shown', (offer) => {
    render(withI18n(<InvitationLinkHint offer={offer} />));
    expect(screen.queryByTestId(SHOWN)).toBeNull();
    expect(screen.queryByTestId(RESERVED)).toBeNull();
  });
});

describe('LoginPage — the probe answer moves nothing below the hint line', () => {
  it('holds the line from before the probe answers, and the shown line takes the same slot', async () => {
    const { answerProbe } = renderLoginWithHeldProbe();
    await screen.findByLabelText(en.login.emailLabel);

    const reserved = await screen.findByTestId(RESERVED);
    expect(screen.queryByTestId(SHOWN)).toBeNull();
    const parent = reserved.parentElement;
    const before = reserved.previousElementSibling;
    const reservedBox = boxClasses(reserved);

    await answerProbe(true);
    const shown = await screen.findByTestId(SHOWN);
    expect(screen.queryByTestId(RESERVED)).toBeNull();
    expect(shown.parentElement).toBe(parent);
    expect(shown.previousElementSibling).toBe(before);
    expect(boxClasses(shown)).toEqual(reservedBox);
    expect(shown).toHaveTextContent(HINT);
  });

  it('a deployment with no owner yet releases the reserved line: no hint is offered there', async () => {
    const { answerProbe } = renderLoginWithHeldProbe();
    await screen.findByTestId(RESERVED);
    await answerProbe(false);
    await waitFor(() => expect(screen.queryByTestId(RESERVED)).toBeNull());
    expect(screen.queryByTestId(SHOWN)).toBeNull();
  });
});
