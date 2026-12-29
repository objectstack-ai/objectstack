/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43537 — the sign-in service refused the address of the system a
 * person was signing in to: `error=invalid_redirect`, or `invalid_request` with
 * the description of an address that is not HTTPS, on its own login page. A person who arrives signed in used to be sent on at once:
 * the reason was dropped, and where the console's landing opens that system the
 * refused sign-in started over. The page now holds them with the reason until
 * they press the one way on.
 *
 * objectstack#43697 — the same for every other refusal, whatever its code, with
 * one general sentence. The last block pins the arrivals that still go on by
 * themselves.
 *
 * Driven through the real LoginPage over the real `AuthProvider` and a mock
 * client, as `LoginPage.signupDisabled-41397.test.tsx`. The signed-out sentence
 * for each refusal is a row of `LoginPage.error-banner.test.tsx`.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '@object-ui/auth';
import type { AuthClient } from '@object-ui/auth';
import { LoginPage } from '../LoginPage';
import { REFUSED_SIGN_IN_WAY_ON } from '../RefusedSignInNotice';
import { followOauthAuthorize } from '../followAuthorize';
import { LINKED_ACCOUNTS_PATH } from '../signupDisabledArrival';
import { LINK_REFUSAL_STORAGE_KEY } from '../../../components/LinkRefusalNotice';
import { withConsoleBase } from '../../../utils/consoleBase';
import { serveDeploymentWithOwner } from '../../../__tests__/helpers/ownerProbeDouble';

serveDeploymentWithOwner();
vi.mock('../followAuthorize', () => ({ followOauthAuthorize: vi.fn() }));

const SENTENCE =
  'The sign-in service does not accept the address of the system you are signing in to. Trying again will not help. Tell your administrator.';
/**
 * What the ObjectStack provider sends for an address that is not HTTPS, whole
 * (pinned at its door in plugin-auth `oauth-insecure-redirect-allowance.test.ts`).
 */
const NOT_HTTPS = 'Redirect URI must use HTTPS (HTTP allowed only for loopback hosts)';
const NOT_HTTPS_ARRIVAL = new URLSearchParams({ error: 'invalid_request', error_description: NOT_HTTPS }).toString();
const ANSWER = {
  user: { id: 'u1', name: 'Zhang Wei', email: 'zhang.wei@acme.cn' },
  session: { token: 'tok', createdAt: new Date() },
};

const assign = () => vi.mocked(window.location.assign);

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.mocked(followOauthAuthorize).mockClear();
  vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderLogin(search: string, { signedIn }: { signedIn: boolean }) {
  let answer: unknown = signedIn ? ANSWER : null;
  const client = {
    getSession: vi.fn(async () => answer),
    getConfig: vi.fn().mockResolvedValue({ emailPassword: { enabled: true } }),
    signIn: vi.fn(async () => {
      answer = ANSWER;
      return ANSWER;
    }),
  } as unknown as AuthClient;
  window.history.replaceState({}, '', `/login${search}`);
  return render(
    <AuthProvider authUrl="/api/v1/auth" client={client}>
      <MemoryRouter initialEntries={[`/login${search}`]}>
        <LoginPage />
      </MemoryRouter>
    </AuthProvider>,
  );
}

/** Long enough for the post-login effect to have left, had it been going to. */
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));

describe('a signed-in person whose system address was refused (objectstack#43537)', () => {
  for (const [code, description] of [
    ['invalid_request', NOT_HTTPS],
    ['invalid_redirect', 'invalid redirect uri'],
  ]) {
    it(`${code}: stays on the page with the reason, and leaves only when they press the way on`, async () => {
      renderLogin(`?${new URLSearchParams({ error: code, error_description: description })}`, { signedIn: true });

      expect((await screen.findByRole('alert')).textContent).toBe(SENTENCE);
      await settle();
      expect(assign()).not.toHaveBeenCalled();

      const detail = screen.getByTestId('sso-callback-refusal-detail');
      expect(detail.textContent).toBe(`${code}: ${description}`);
      expect(detail.closest('details')?.open).toBe(false);
      const notice = screen.getByTestId('refused-sign-in-notice');
      expect(notice.querySelectorAll('a')).toHaveLength(0);
      expect(notice.querySelectorAll('button')).toHaveLength(1);

      await userEvent.click(screen.getByRole('button', { name: 'Go to my account' }));
      await waitFor(() => expect(assign()).toHaveBeenCalledTimes(1));
      expect(assign()).toHaveBeenCalledWith(withConsoleBase(REFUSED_SIGN_IN_WAY_ON));
    });
  }

  it('draws markup in the description as text', async () => {
    const description = '<a href="http://crm.example.test/">Continue</a>';
    renderLogin(`?${new URLSearchParams({ error: 'invalid_redirect', error_description: description })}`, {
      signedIn: true,
    });

    const detail = await screen.findByTestId('sso-callback-refusal-detail');
    expect(detail.textContent).toBe(`invalid_redirect: ${description}`);
    expect(detail.children).toHaveLength(0);
  });

  it('a person who signs in on the page itself goes on as after any sign-in', async () => {
    renderLogin(`?${NOT_HTTPS_ARRIVAL}&redirect=%2Fapps%2Fcrm`, { signedIn: false });
    expect((await screen.findByRole('alert')).textContent).toBe(SENTENCE);

    await userEvent.type(await screen.findByLabelText('Email'), 'zhang.wei@acme.cn');
    await userEvent.type(screen.getByLabelText('Password'), 'pw-43537-x');
    await userEvent.click(screen.getByRole('button', { name: 'Sign In' }));

    await waitFor(() => expect(assign()).toHaveBeenCalledWith(withConsoleBase('/apps/crm')));
    expect(screen.queryByTestId('refused-sign-in-notice')).toBeNull();
  });
});

describe('a signed-in person whose sign-in was refused for any other reason (objectstack#43697)', () => {
  const GENERAL =
    'Something stopped this sign-in. You are still signed in here with your account. If it happens again, tell your administrator.';
  const REFUSALS: Array<[code: string, description: string | null]> = [
    // The ObjectStack provider does not know the system that asked.
    ['invalid_client', 'client not found'],
    // A callback whose `state` is not the one this browser holds.
    ['state_mismatch', null],
    // OAuth's general code for a malformed request, no address refused.
    ['invalid_request', 'authorization_code_not_found'],
    ['invalid_request', null],
    // Codes whose own sentence is written for the sign-in form.
    ['state_not_found', null],
    ['access_denied', 'You are not a member of this organization'],
    // No code of anyone's, and a name every object has.
    ['constructor', null],
  ];

  for (const [code, description] of REFUSALS) {
    it(`${code} (${description ?? 'no description'}): stays with the general sentence, and leaves only on the way on`, async () => {
      const query = new URLSearchParams({ error: code, ...(description ? { error_description: description } : {}) });
      renderLogin(`?${query}&redirect=%2Fapps%2Fcrm`, { signedIn: true });

      await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(GENERAL));
      expect(screen.getByRole('heading', { name: 'Sign-in was not completed' })).toBeInTheDocument();
      expect(screen.getByTestId('sso-callback-refusal-detail').textContent).toBe(
        description ? `${code}: ${description}` : code,
      );
      await settle();
      expect(assign()).not.toHaveBeenCalled();

      await userEvent.click(screen.getByRole('button', { name: 'Go to my account' }));
      await waitFor(() => expect(assign()).toHaveBeenCalledTimes(1));
      // Never the console's root nor the `redirect`: either may start that sign-in again.
      expect(assign()).toHaveBeenCalledWith(withConsoleBase(REFUSED_SIGN_IN_WAY_ON));
    });
  }

  it('a person who signs in on the page itself goes on as after any sign-in', async () => {
    renderLogin('?error=invalid_client&redirect=%2Fapps%2Fcrm', { signedIn: false });
    await screen.findByRole('alert');

    await userEvent.type(await screen.findByLabelText('Email'), 'zhang.wei@acme.cn');
    await userEvent.type(screen.getByLabelText('Password'), 'pw-43697-x');
    await userEvent.click(screen.getByRole('button', { name: 'Sign In' }));

    await waitFor(() => expect(assign()).toHaveBeenCalledWith(withConsoleBase('/apps/crm')));
    expect(screen.queryByTestId('refused-sign-in-notice')).toBeNull();
  });
});

describe('the signed-in arrivals that go on by themselves (objectstack#43537)', () => {
  it('no error: to the console, or to a safe redirect', async () => {
    renderLogin('', { signedIn: true });
    await waitFor(() => expect(assign()).toHaveBeenCalledWith(withConsoleBase('/')));
    cleanup();
    assign().mockClear();

    renderLogin('?redirect=%2Fapps%2Fcrm', { signedIn: true });
    await waitFor(() => expect(assign()).toHaveBeenCalledWith(withConsoleBase('/apps/crm')));
  });

  for (const code of [
    'email_does_not_match',
    'account_already_linked_to_different_user',
    'unable_to_link_account',
  ]) {
    it(`a refused account link (${code}): to the console, its code held for the landing`, async () => {
      renderLogin(`?error=${code}`, { signedIn: true });
      await waitFor(() => expect(assign()).toHaveBeenCalledWith(withConsoleBase('/')));
      expect(sessionStorage.getItem(LINK_REFUSAL_STORAGE_KEY)).toBe(code);
    });
  }

  it('signup_disabled: to Linked Accounts', async () => {
    renderLogin('?error=signup_disabled&link=wecom', { signedIn: true });
    await waitFor(() => expect(assign()).toHaveBeenCalledWith(withConsoleBase(`${LINKED_ACCOUNTS_PATH}?link=wecom`)));
  });

  it('an OAuth hand-off in progress is replayed, a refusal beside it or not', async () => {
    const handoff = 'client_id=mcp&redirect_uri=https%3A%2F%2Fclient.example.test%2Fcb';
    for (const search of [`?${handoff}`, `?${NOT_HTTPS_ARRIVAL}&${handoff}`, `?error=invalid_client&${handoff}`]) {
      vi.mocked(followOauthAuthorize).mockClear();
      renderLogin(search, { signedIn: true });
      await waitFor(() => expect(followOauthAuthorize).toHaveBeenCalledWith(search));
      expect(screen.queryByTestId('refused-sign-in-notice')).toBeNull();
      expect(assign()).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('the mobile sign-in hand-off is followed, a refusal beside it or not', async () => {
    const target = '/api/v1/auth/one-time-token/handoff?redirect_uri=ai.objectos.mobile%3A%2F%2Fauth%2Fcallback';
    for (const error of ['', `&${NOT_HTTPS_ARRIVAL}`, '&error=invalid_client']) {
      assign().mockClear();
      renderLogin(`?redirect=${encodeURIComponent(target)}${error}`, { signedIn: true });
      await waitFor(() => expect(assign()).toHaveBeenCalledWith(target));
      expect(screen.queryByTestId('refused-sign-in-notice')).toBeNull();
      cleanup();
    }
  });
});
