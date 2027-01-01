/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * LoginPage — OAuth callback `?error=` banner (objectui#2458 item 1).
 *
 * better-auth redirects a failed OAuth callback (expired hand-off, replayed
 * `state`, IdP error) to its error URL with `?error=<code>`; the runtime
 * points that at the console login page. The page must surface the code as a
 * visible banner — before this fix the user landed on a silent login form
 * right after successfully entering their password on the IdP.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '@object-ui/auth';
import type { AuthClient } from '@object-ui/auth';
import { LoginPage } from '../LoginPage';
import { serveDeploymentWithOwner } from '../../../__tests__/helpers/ownerProbeDouble';

// objectstack#32021 — the page asks whether this deployment has an owner; this one has.
serveDeploymentWithOwner();


afterEach(cleanup);

const GENERIC =
  'Single sign-on could not be completed — the sign-in link expired or was already used. Please try again.';

function createMockClient(): AuthClient {
  return {
    getSession: vi.fn().mockResolvedValue(null),
    getConfig: vi.fn().mockResolvedValue({}),
  } as unknown as AuthClient;
}

function renderLogin(search: string) {
  window.history.replaceState({}, '', `/login${search}`);
  return render(
    <AuthProvider authUrl="/api/v1/auth" client={createMockClient()}>
      <MemoryRouter initialEntries={[`/login${search}`]}>
        <LoginPage />
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('LoginPage — OAuth callback error banner', () => {
  it('surfaces ?error= as a visible alert banner, the code behind the details toggle', async () => {
    renderLogin('?error=state_mismatch');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(GENERIC);
    expect(screen.getByTestId('sso-callback-refusal-detail').textContent).toBe('state_mismatch');
  });

  it('keeps the error_description beside the code in the details toggle, out of the alert', async () => {
    renderLogin('?error=access_denied&error_description=User%20cancelled');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toMatch(/User cancelled/);
    expect(screen.getByTestId('sso-callback-refusal-detail').textContent).toBe('access_denied: User cancelled');
  });

  it('shows no banner on a plain login page', async () => {
    renderLogin('');

    // Wait for the form to settle, then assert no alert is present.
    await screen.findByLabelText('Email');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

/**
 * objectstack#32087 — each refusal the server lands here with reads as its own
 * end-user sentence, never as an expired link. The `error` / `error_description`
 * pairs are the ones the server redirects with: the first three measured
 * through plugin-auth's real SAML ACS pipeline (the one
 * `sso-saml-refusal-landing.test.ts` drives), with the audience gate's code
 * carrying its administrator-facing message; `state_not_found` is the OIDC
 * callback's answer to a request with no `state`; `unsolicited_response` is
 * the SAML ACS's refusal of an IdP-initiated response (objectstack#32132).
 */
describe('LoginPage — a refused single sign-on names its own cause (objectstack#32087)', () => {
  const SELF_REGISTRATION_CLOSED_MESSAGE =
    'This single sign-on provider does not create accounts for people who were not invited ' +
    '(audience posture invite_only). Ask an administrator for an invitation, or ask them to turn on ' +
    'just-in-time provisioning (allowJit) for this provider.';

  const EMAIL_DOMAIN_SENTENCE =
    "No account was created: your email address isn't at a domain this system accepts new accounts from. Use your organization email, or ask your administrator.";

  const ADDRESS_REFUSED_SENTENCE =
    'The sign-in service does not accept the address of the system you are signing in to. Trying again will not help. Tell your administrator.';

  const CASES: ReadonlyArray<{ code: string; label?: string; description?: string; sentence: string }> = [
    {
      code: 'SELF_REGISTRATION_CLOSED',
      description: SELF_REGISTRATION_CLOSED_MESSAGE,
      sentence: "Your account isn't set up for this system yet. Ask your administrator to invite you.",
    },
    {
      code: 'account_not_linked',
      sentence:
        "An account with your email already exists here, but it isn't connected to single sign-on. Sign in another way, or ask your administrator to connect it.",
    },
    {
      code: 'saml_error',
      description: 'Invalid SAML response',
      sentence:
        "Your organization's sign-in service sent a response this system could not accept. Ask your administrator to check the single sign-on setup.",
    },
    {
      code: 'invalid_saml_response',
      description: 'SAML response binding could not be validated',
      sentence:
        "Your organization's sign-in service sent a response this system could not accept. Ask your administrator to check the single sign-on setup.",
    },
    {
      code: 'unsolicited_response',
      sentence:
        "Sign-in has to start from this system's login page. Enter your work email here and choose Sign in with SSO.",
    },
    {
      code: 'state_not_found',
      sentence:
        "Sign-in has to start from this system's login page. Enter your work email here and choose Sign in with SSO.",
    },
    // plugin-auth `sso-account-at-proven-domain.ts`: an SSO account creation
    // refused, with the description that module redirects with.
    {
      code: 'EMAIL_DOMAIN_NOT_ALLOWED',
      label: 'EMAIL_DOMAIN_NOT_ALLOWED (SSO proven-domain rule)',
      description:
        'With SSO domain verification on, an identity provider creates an account only for an email address at a ' +
        'domain it has proven. Nothing was created.',
      sentence: EMAIL_DOMAIN_SENTENCE,
    },
    // plugin-auth `audience-posture.ts`: the `email_domain` posture refused a
    // self-serve creation (a social sign-up lands here through the errorURL)
    // with the same code; the one sentence is true of both emitters.
    {
      code: 'EMAIL_DOMAIN_NOT_ALLOWED',
      label: 'EMAIL_DOMAIN_NOT_ALLOWED (email_domain audience posture)',
      description:
        'Self-registration is limited to approved email domains, and this address ' +
        'is not on the list. Use your organization email, or ask an administrator for an invitation.',
      sentence: EMAIL_DOMAIN_SENTENCE,
    },
    // plugin-auth `directory-hold.ts`: the directory sync holds the sign-in method.
    {
      code: 'SIGN_IN_METHOD_HELD',
      description:
        "Signing in this way is on hold for this account, because your organization's directory did not find you. " +
        'Ask an administrator of this system.',
      sentence:
        "Signing in this way is on hold for your account, because your organization's directory did not find you. Ask an administrator of this system.",
    },
    {
      code: 'INVALID_EMAIL',
      description:
        'An identity provider creates an account only for an email address, and this sign-in resolved to a value that ' +
        "is not one. Map the provider's email attribute or claim to the one that carries the user's address. " +
        'Nothing was created.',
      sentence:
        "No account was created: your organization's sign-in service did not send a usable email address for you. Ask your administrator to check the single sign-on setup.",
    },
    // objectstack#42879 — a disabled account's social sign-in, with the pair
    // better-auth redirects with (the code is pinned at the callback in
    // plugin-auth `implicit-account-linking.test.ts`).
    {
      code: 'BANNED_USER',
      description:
        'You have been banned from this application. Please contact support if you believe this is an error.',
      sentence: 'Your account has been disabled, so you cannot sign in. Ask your administrator to enable it again.',
    },
    // objectstack#43537 — the ObjectStack provider's own refusals of an
    // authorize request, before it trusts the callback address.
    {
      code: 'invalid_request',
      description: 'Redirect URI must use HTTPS (HTTP allowed only for loopback hosts)',
      sentence: ADDRESS_REFUSED_SENTENCE,
    },
    {
      code: 'invalid_redirect',
      description: 'invalid redirect uri',
      sentence: ADDRESS_REFUSED_SENTENCE,
    },
  ];

  for (const { code, label, description, sentence } of CASES) {
    it(`${label ?? code}: its own sentence, not the generic one, with the technical cause only in the toggle`, async () => {
      const query = new URLSearchParams({ error: code, ...(description ? { error_description: description } : {}) });
      renderLogin(`?${query.toString()}`);

      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toBe(sentence);
      expect(alert.textContent).not.toBe(GENERIC);
      expect(alert.textContent).not.toContain(code);
      if (description) expect(alert.textContent).not.toContain(description);

      const detail = screen.getByTestId('sso-callback-refusal-detail');
      expect(detail.textContent).toBe(description ? `${code}: ${description}` : code);
      expect(detail.closest('details')).not.toBeNull();
      expect(alert.contains(detail)).toBe(false);
    });
  }

  it('CONTROL: a code with no sentence of its own keeps the generic one', async () => {
    renderLogin('?error=invalid_provider&error_description=id_token_audience_mismatch');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(GENERIC);
    expect(alert.textContent).not.toContain('id_token_audience_mismatch');
    expect(screen.getByTestId('sso-callback-refusal-detail').textContent).toBe(
      'invalid_provider: id_token_audience_mismatch',
    );
  });

  it('CONTROL: `invalid_request` that is not about the address keeps the generic one (objectstack#43537)', async () => {
    for (const description of ['authorization_code_not_found', 'The redirect_uri parameter is repeated', null]) {
      const query = new URLSearchParams({ error: 'invalid_request', ...(description ? { error_description: description } : {}) });
      renderLogin(`?${query}`);

      expect((await screen.findByRole('alert')).textContent).toBe(GENERIC);
      expect(screen.getByTestId('sso-callback-refusal-detail').textContent).toBe(
        description ? `invalid_request: ${description}` : 'invalid_request',
      );
      cleanup();
    }
  });

  it('CONTROL: a code named like an Object.prototype member keeps the generic one', async () => {
    renderLogin('?error=constructor');

    expect((await screen.findByRole('alert')).textContent).toBe(GENERIC);
  });
});
