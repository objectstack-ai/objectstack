/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41397 — a sign-in refused with `signup_disabled` (framework
 * ADR-0166 D3): the method is linked to no account here and signing up
 * through it is off. The login page names the refused provider it serves
 * (`?link=`), says to ask an administrator when there is no other way in, and
 * once the person signs in another way takes them to the Linked Accounts page
 * carrying the provider, where linking waits for their own press (D6 T2).
 *
 * Driven through the real LoginPage over the real `AuthProvider` and a mock
 * client, as `LoginPage.dev-admin-hint.test.tsx`.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '@object-ui/auth';
import type { AuthClient, AuthPublicConfig } from '@object-ui/auth';
import type { TranslateFn } from '@object-ui/i18n';
import { LoginPage } from '../LoginPage';
import { withConsoleBase } from '../../../utils/consoleBase';
import { LINKED_ACCOUNTS_PATH, signupDisabledLanding, signupDisabledMessage } from '../signupDisabledArrival';
import { ssoCallbackRefusalMessage } from '../ssoCallbackRefusal';
import { serveDeploymentWithOwner } from '../../../__tests__/helpers/ownerProbeDouble';

serveDeploymentWithOwner();
vi.mock('../followAuthorize', () => ({ followOauthAuthorize: vi.fn() }));

const WITH_PASSWORD: AuthPublicConfig = {
  emailPassword: { enabled: true },
  socialProviders: [{ id: 'wecom', name: 'WeCom', enabled: true, type: 'oidc' }],
};
const WECOM_ONLY: AuthPublicConfig = {
  emailPassword: { enabled: false },
  socialProviders: [{ id: 'wecom', name: 'WeCom', enabled: true, type: 'oidc' }],
};

/** Echoes the key and the provider, so the pins read which sentence was asked for. */
const t = ((key: string, params?: Record<string, unknown>) =>
  params?.provider ? `${key}(${String(params.provider)})` : key) as unknown as TranslateFn;

describe('signupDisabledMessage', () => {
  it('names a served provider when there is another way in', () => {
    expect(signupDisabledMessage(t, 'wecom', WITH_PASSWORD)).toBe('auth.login.errors.signupDisabledProvider(WeCom)');
  });

  it('says to ask an administrator when the refused provider is the only way in', () => {
    expect(signupDisabledMessage(t, 'wecom', WECOM_ONLY)).toBe('auth.login.errors.signupDisabledNoOtherWay(WeCom)');
    expect(signupDisabledMessage(t, 'wecom', { ...WECOM_ONLY, features: { sso: true } })).toBe(
      'auth.login.errors.signupDisabledProvider(WeCom)',
    );
  });

  it('reads as the general sentence without a provider, or with one this deployment does not serve', () => {
    expect(signupDisabledMessage(t, null, WITH_PASSWORD)).toBe('auth.login.errors.signupDisabled');
    expect(signupDisabledMessage(t, '<b>evil</b>', WITH_PASSWORD)).toBe('auth.login.errors.signupDisabled');
    expect(signupDisabledMessage(t, 'wecom', null)).toBe('auth.login.errors.signupDisabled');
  });

  it("is the refusal table's own sentence for the code", () => {
    expect(ssoCallbackRefusalMessage(t, { code: 'signup_disabled', description: null })).toBe('auth.login.errors.signupDisabled');
  });
});

describe('signupDisabledLanding', () => {
  it('goes to Linked Accounts carrying the provider, or an empty one', () => {
    expect(signupDisabledLanding('signup_disabled', 'wecom')).toBe(`${LINKED_ACCOUNTS_PATH}?link=wecom`);
    expect(signupDisabledLanding('signup_disabled', null)).toBe(`${LINKED_ACCOUNTS_PATH}?link=`);
  });

  it('CONTROL: any other code keeps the page redirect', () => {
    expect(signupDisabledLanding('access_denied', 'wecom')).toBeNull();
    expect(signupDisabledLanding(undefined, 'wecom')).toBeNull();
  });
});

describe('LoginPage with ?error=signup_disabled', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function createMockClient(config: AuthPublicConfig): AuthClient {
    let signedIn: unknown = null;
    return {
      getSession: vi.fn(async () => signedIn),
      getConfig: vi.fn().mockResolvedValue(config),
      signIn: vi.fn(async () => {
        const answer = { user: { id: 'u1', name: 'Zhang Wei', email: 'zhang.wei@acme.cn' }, session: { token: 'tok' } };
        signedIn = answer;
        return answer;
      }),
    } as unknown as AuthClient;
  }

  function renderLogin(client: AuthClient, search: string) {
    window.history.replaceState({}, '', `/login${search}`);
    return render(
      <AuthProvider authUrl="/api/v1/auth" client={client}>
        <MemoryRouter initialEntries={[`/login${search}`]}>
          <LoginPage />
        </MemoryRouter>
      </AuthProvider>,
    );
  }

  it('names the refused provider, and after a password sign-in lands on Linked Accounts with it', async () => {
    renderLogin(createMockClient(WITH_PASSWORD), '?error=signup_disabled&link=wecom&redirect=%2Fapps%2Fcrm');

    await waitFor(() =>
      expect(screen.getByTestId('sso-callback-refusal').textContent).toContain("WeCom isn't linked to your account"),
    );

    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email'), 'zhang.wei@acme.cn');
    await user.type(screen.getByLabelText('Password'), 'pw-41397-x');
    await user.click(screen.getByRole('button', { name: 'Sign In' }));

    const assign = vi.mocked(window.location.assign);
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(String(assign.mock.calls[0]![0])).toBe(withConsoleBase(`${LINKED_ACCOUNTS_PATH}?link=wecom`));
  });

  it('tells a person with no other way in to ask an administrator', async () => {
    renderLogin(createMockClient(WECOM_ONLY), '?error=signup_disabled&link=wecom');
    await waitFor(() =>
      expect(screen.getByTestId('sso-callback-refusal').textContent).toContain('Ask your administrator to set up an account'),
    );
  });
});
