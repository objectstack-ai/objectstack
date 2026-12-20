/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * LoginPage — a wrong account goes back to the sign-in page (objectstack#40667,
 * `../directSignIn`).
 *
 * The identity provider refused the account the person signed in with for
 * this environment (`error=access_denied`, the host's reason `not_member` or
 * `invitation_pending`). Under direct sign-in the page starts the door again
 * with `prompt=login`, so the provider shows its sign-in form and the person
 * can choose another account. Once: a second refusal after that start holds
 * on the refusal, whose button starts again with `prompt=login` only when
 * pressed. Never where the door could start a SAML provider (`features.sso`
 * usable), which refuses `prompt` with a JSON 400 a browser would show raw.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '@object-ui/auth';
import type { AuthClient } from '@object-ui/auth';
import { LoginPage } from '../LoginPage';
import {
  decideDirectSignIn,
  directSignInStartUrl,
  PROMPT_LOGIN_RESTART_KEY,
} from '../directSignIn';
import { serveDeploymentWithOwner } from '../../../__tests__/helpers/ownerProbeDouble';

// The page asks whether this deployment has an owner; this one has.
serveDeploymentWithOwner();

beforeEach(() => {
  window.sessionStorage.clear();
  vi.spyOn(window.location, 'replace').mockImplementation(() => undefined);
  vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

const ON = { features: { directSignIn: true, localSignIn: 'hidden' as const } };
/** Direct sign-in on, and enterprise SSO usable: the door's provider may be a SAML one. */
const ON_SSO = { features: { directSignIn: true, localSignIn: 'hidden' as const, sso: true } };

const NOT_MEMBER_SENTENCE =
  "The account you signed in with is not a member of this environment's organization. Sign in with an account that is, or ask an administrator of the organization to invite you.";

/** An `access_denied` return carrying the host's reason, as the callback lands it. */
function refusedWith(reason: string, error = 'access_denied'): string {
  return `?${new URLSearchParams({
    redirect: '/apps/crm',
    error,
    error_description: 'You are not authorized to sign in to this environment.',
    objectstack_error_reason: reason,
  })}`;
}

const RETURN_PATH = '/login?redirect=%2Fapps%2Fcrm&direct=returned';
const door = (returnPath: string, prompt = false) =>
  `/api/v1/auth/sign-in/direct?callbackURL=${encodeURIComponent(returnPath)}${prompt ? '&prompt=login' : ''}`;

function renderLogin(search: string, config: unknown) {
  window.history.replaceState({}, '', `/login${search}`);
  const client = {
    getSession: vi.fn().mockResolvedValue(null),
    getConfig: vi.fn().mockResolvedValue(config),
  } as unknown as AuthClient;
  return render(
    <AuthProvider authUrl="/api/v1/auth" client={client}>
      <MemoryRouter initialEntries={[`/login${search}`]}>
        <LoginPage />
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('decideDirectSignIn — a refused account (objectstack#40667)', () => {
  const decide = (features: unknown, search: string, promptLoginRestarted: boolean | null) =>
    decideDirectSignIn({ features: features as never, search, promptLoginRestarted });

  it('restarts on both wrong-account reasons when the last start carried no prompt', () => {
    expect(decide(ON.features, refusedWith('not_member'), false)).toBe('restart');
    expect(decide(ON.features, refusedWith('invitation_pending'), false)).toBe('restart');
  });

  it('holds once the last start already carried prompt=login, or the tab cannot say', () => {
    expect(decide(ON.features, refusedWith('not_member'), true)).toBe('hold');
    expect(decide(ON.features, refusedWith('invitation_pending'), true)).toBe('hold');
    expect(decide(ON.features, refusedWith('not_member'), null)).toBe('hold');
    expect(decideDirectSignIn({ features: ON.features, search: refusedWith('not_member') })).toBe('hold');
  });

  it('holds where the door may start a SAML provider (enterprise SSO usable)', () => {
    expect(decide(ON_SSO.features, refusedWith('not_member'), false)).toBe('hold');
    expect(decide(ON_SSO.features, refusedWith('invitation_pending'), false)).toBe('hold');
  });

  it('CONTROL: another reason, another code, or no reason holds as before', () => {
    expect(decide(ON.features, refusedWith('suspended'), false)).toBe('hold');
    expect(decide(ON.features, refusedWith('not_member', 'invalid_provider'), false)).toBe('hold');
    expect(decide(ON.features, '?error=access_denied', false)).toBe('hold');
    expect(decide({}, refusedWith('not_member'), false)).toBe('off');
  });

  it('adds prompt=login to the door, never to the return address, which drops the reason', () => {
    expect(directSignInStartUrl('/api/v1/auth', '/login', refusedWith('not_member'), { promptLogin: true })).toBe(
      door(RETURN_PATH, true),
    );
    expect(directSignInStartUrl('/api/v1/auth', '/login', refusedWith('not_member'))).toBe(door(RETURN_PATH));
  });
});

describe('LoginPage — a refused account restarts the door with prompt=login (objectstack#40667)', () => {
  it.each(['not_member', 'invitation_pending'])('%s: starts the door again with prompt=login, once', async (reason) => {
    renderLogin(refusedWith(reason), ON);
    await waitFor(() => expect(window.location.replace).toHaveBeenCalledTimes(1));
    expect(window.location.replace).toHaveBeenCalledWith(door(RETURN_PATH, true));
    expect(window.sessionStorage.getItem(PROMPT_LOGIN_RESTART_KEY)).not.toBeNull();
    expect(screen.queryByTestId('sso-callback-refusal')).toBeNull();
  });

  it('a second refusal after that start holds on the refusal, and starts again with prompt=login only when asked', async () => {
    window.sessionStorage.setItem(PROMPT_LOGIN_RESTART_KEY, '1');
    renderLogin(refusedWith('not_member'), ON);
    const retry = await screen.findByTestId('direct-sign-in-retry-button');
    expect(screen.getByRole('alert').textContent).toBe(NOT_MEMBER_SENTENCE);
    expect(window.location.replace).not.toHaveBeenCalled();
    fireEvent.click(retry);
    expect(window.location.replace).toHaveBeenCalledWith(door(RETURN_PATH, true));
  });

  it('holds on the refusal where the door may start a SAML provider, and its button sends no prompt', async () => {
    renderLogin(refusedWith('not_member'), ON_SSO);
    const retry = await screen.findByTestId('direct-sign-in-retry-button');
    expect(screen.getByRole('alert').textContent).toBe(NOT_MEMBER_SENTENCE);
    expect(window.location.replace).not.toHaveBeenCalled();
    fireEvent.click(retry);
    expect(window.location.replace).toHaveBeenCalledWith(door(RETURN_PATH));
  });

  it('holds on the refusal when the tab cannot keep the note, instead of risking a loop', async () => {
    // A tab store that reads, and refuses to keep this note (a full quota).
    const kept = new Map<string, string>();
    const refusing = {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (key === PROMPT_LOGIN_RESTART_KEY) throw new Error('quota');
        kept.set(key, value);
      },
      removeItem: (key: string) => void kept.delete(key),
      clear: () => kept.clear(),
      key: () => null,
      length: 0,
    } as unknown as Storage;
    vi.spyOn(window, 'sessionStorage', 'get').mockReturnValue(refusing);
    renderLogin(refusedWith('not_member'), ON);
    await screen.findByTestId('direct-sign-in-retry-button');
    expect(screen.getByRole('alert').textContent).toBe(NOT_MEMBER_SENTENCE);
    expect(window.location.replace).not.toHaveBeenCalled();
  });

  it('a plain start clears the note, so the next refusal restarts again', async () => {
    window.sessionStorage.setItem(PROMPT_LOGIN_RESTART_KEY, '1');
    renderLogin('?redirect=%2Fapps%2Fcrm', ON);
    await waitFor(() => expect(window.location.replace).toHaveBeenCalledWith(door(RETURN_PATH)));
    expect(window.sessionStorage.getItem(PROMPT_LOGIN_RESTART_KEY)).toBeNull();
  });
});
