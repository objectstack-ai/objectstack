/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40898 — a password sign-in continues into an administrator's
 * forced password change, so the temporary password is typed once.
 *
 * The real `AuthProvider` and `LoginForm` run over a stub client: `signIn`
 * answers a session (the sign-in answer carries no posture), and the session
 * read after it answers `user.authGate`, as plugin-auth's `customSession`
 * decorates `/get-session` alone.
 */
import React from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { AuthProvider } from '../AuthProvider';
import { LoginForm, type LoginFormProps } from '../LoginForm';
import type { LoginFormSignInStep } from '../ForcedPasswordChangeStep';
import type { AuthClient } from '../types';

const TEMPORARY = 'Temp0rary!Issued-Pass';
const CHOSEN = 'Ch0sen!ByThe-User-2026';
const USER = { id: 'u1', name: 'Issued User', email: 'issued@example.com' };
const SESSION = { token: 'session-token' };
const HELD = {
  user: { ...USER, authGate: { code: 'PASSWORD_RESET_REQUIRED', message: 'Change your password.' } },
  session: SESSION,
};

function refusal(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

/** A session read that answers `afterSignIn` once someone has signed in. */
function stubClient(afterSignIn: unknown, overrides: Partial<AuthClient> = {}): AuthClient {
  return {
    signIn: vi.fn().mockResolvedValue({ user: USER, session: SESSION }),
    signOut: vi.fn().mockResolvedValue(undefined),
    // The mount's boot read finds nobody; every later read is after the sign-in.
    getSession: vi.fn().mockResolvedValueOnce(null).mockResolvedValue(afterSignIn),
    changePassword: vi.fn().mockResolvedValue(undefined),
    getConfig: vi.fn().mockResolvedValue({ emailPassword: { enabled: true, minPasswordLength: 12 } }),
    ...overrides,
  } as unknown as AuthClient;
}

function renderLogin(client: AuthClient, props: LoginFormProps = {}) {
  const steps: LoginFormSignInStep[] = [];
  const onSuccess = vi.fn();
  render(
    <AuthProvider authUrl="/api/v1/auth" client={client}>
      <LoginForm onSuccess={onSuccess} onSignInStepChange={(s) => steps.push(s)} {...props} />
    </AuthProvider>,
  );
  return { steps, onSuccess };
}

async function signInWithTemporaryPassword() {
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: USER.email } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: TEMPORARY } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
}

function chooseNewPassword(next: string, confirm = next) {
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: next } });
  fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: confirm } });
  fireEvent.click(screen.getByRole('button', { name: 'Change password & continue' }));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('LoginForm — the forced password change continues the sign-in (objectstack#40898)', () => {
  it('asks for the new password only, and sends the password just typed as the current one', async () => {
    const client = stubClient(HELD);
    const { steps, onSuccess } = renderLogin(client);

    await signInWithTemporaryPassword();
    await screen.findByTestId('forced-password-change');
    // No field asks for the temporary password again.
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.queryByLabelText(/temporary|current/i)).toBeNull();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(steps).toEqual(['checking', 'changing-password']);

    chooseNewPassword(CHOSEN);
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(client.changePassword).toHaveBeenCalledWith(TEMPORARY, CHOSEN, { revokeOtherSessions: true });
    expect(steps).toEqual(['checking', 'changing-password', null]);
  });

  it('lets go at once when no forced change is pending: no step, no change request', async () => {
    const client = stubClient({ user: USER, session: SESSION });
    const { steps, onSuccess } = renderLogin(client);

    await signInWithTemporaryPassword();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('forced-password-change')).toBeNull();
    expect(client.changePassword).not.toHaveBeenCalled();
    expect(steps).toEqual(['checking', null]);
  });

  it('an expired password is not this step: today’s full-screen form keeps it', async () => {
    const client = stubClient({ user: { ...USER, authGate: { code: 'PASSWORD_EXPIRED', message: '' } }, session: SESSION });
    const { onSuccess } = renderLogin(client);

    await signInWithTemporaryPassword();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('forced-password-change')).toBeNull();
  });

  it('a refused sign-in lets go, with no step', async () => {
    const client = stubClient(HELD, {
      signIn: vi.fn().mockRejectedValue(refusal('INVALID_EMAIL_OR_PASSWORD', 'Invalid email or password')),
    });
    const { steps, onSuccess } = renderLogin(client);

    await signInWithTemporaryPassword();
    await screen.findByText('Invalid email or password');
    expect(steps).toEqual(['checking', null]);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.queryByTestId('forced-password-change')).toBeNull();
  });

  it('a two-factor sign-in keeps today’s path: the code step, never this one', async () => {
    const client = stubClient(HELD, { signIn: vi.fn().mockResolvedValue({ twoFactor: { methods: ['totp'] } }) });
    const { steps } = renderLogin(client);

    await signInWithTemporaryPassword();
    await screen.findByTestId('two-factor-challenge');
    expect(steps).toEqual(['checking', null]);
    expect(screen.queryByTestId('forced-password-change')).toBeNull();
  });
});

describe('the held password lives in memory only (objectstack#40898)', () => {
  it('is never written to browser storage, nor left in any field of the step', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const client = stubClient(HELD);
    const { onSuccess } = renderLogin(client);

    await signInWithTemporaryPassword();
    await screen.findByTestId('forced-password-change');
    const fieldValues = Array.from(document.querySelectorAll('input')).map((i) => i.value);
    expect(fieldValues).not.toContain(TEMPORARY);

    chooseNewPassword(CHOSEN);
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const written = setItem.mock.calls.flat().join('\n');
    expect(written).not.toContain(TEMPORARY);
  });

  it('“Sign out instead” ends the session and drops it: signing in again sends what is typed then', async () => {
    const client = stubClient(HELD);
    const { steps, onSuccess } = renderLogin(client);

    await signInWithTemporaryPassword();
    await screen.findByTestId('forced-password-change');
    fireEvent.click(screen.getByTestId('forced-password-change-sign-out'));

    await screen.findByLabelText('Password');
    expect(client.signOut).toHaveBeenCalledTimes(1);
    expect(steps).toEqual(['checking', 'changing-password', null]);
    // The host is released only after the session ended.
    expect(onSuccess).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('');
    expect(client.changePassword).not.toHaveBeenCalled();
  });
});

describe('the step’s checks and refusals read as the full-screen form’s do (objectstack#40898)', () => {
  async function atStep(overrides: Partial<AuthClient> = {}, props: LoginFormProps = {}) {
    const client = stubClient(HELD, overrides);
    const rendered = renderLogin(client, props);
    await signInWithTemporaryPassword();
    await screen.findByTestId('forced-password-change');
    return { client, ...rendered };
  }

  it('states the served minimum and refuses a shorter one before sending', async () => {
    const { client } = await atStep();
    await screen.findByText('Use at least 12 characters.');
    chooseNewPassword('short');
    await screen.findByText('This password is too short. Use at least 12 characters.');
    expect(client.changePassword).not.toHaveBeenCalled();
  });

  it('refuses mismatched passwords, and the temporary password as the new one, before sending', async () => {
    const { client } = await atStep();
    chooseNewPassword(CHOSEN, `${CHOSEN}x`);
    await screen.findByText('New passwords do not match.');
    chooseNewPassword(TEMPORARY);
    await screen.findByText('Choose a new password that is different from your temporary password.');
    expect(client.changePassword).not.toHaveBeenCalled();
  });

  it('a wrong current password reads the form’s sentence, and the step stays', async () => {
    const { onSuccess } = await atStep({
      changePassword: vi.fn().mockRejectedValue(refusal('INVALID_PASSWORD', 'Invalid password')),
    });
    chooseNewPassword(CHOSEN);
    await screen.findByText('The password you entered is incorrect. Check it and try again.');
    expect(screen.getByTestId('forced-password-change')).toBeTruthy();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('a policy refusal reads the host sentence for its cause; another code never reads the sign-in map (objectstack#43177)', async () => {
    const changePassword = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(refusal('PASSWORD_POLICY_VIOLATION', 'server text'), { details: { cause: 'dev_seed_password' } }),
      )
      .mockRejectedValueOnce(refusal('PASSWORD_POLICY_VIOLATION', 'use three character classes'))
      .mockRejectedValueOnce(refusal('RESOURCE_CONFLICT', 'conflict text'));
    await atStep(
      { changePassword },
      {
        errorMessages: {
          'PASSWORD_POLICY_VIOLATION:dev_seed_password': 'host: a default password',
          RESOURCE_CONFLICT: 'host: about the sign-in',
        },
      },
    );
    chooseNewPassword(CHOSEN);
    await screen.findByText('host: a default password');
    chooseNewPassword(CHOSEN);
    await screen.findByText('use three character classes');
    chooseNewPassword(CHOSEN);
    await screen.findByText('conflict text');
  });

  it('a server length refusal names no number, and the step stops naming one', async () => {
    await atStep({
      changePassword: vi.fn().mockRejectedValue(refusal('PASSWORD_TOO_SHORT', 'Password too short')),
    });
    await screen.findByText('Use at least 12 characters.');
    chooseNewPassword(CHOSEN);
    await screen.findByText(
      "This password is shorter than this system's minimum length. Choose a longer password, or ask your administrator what the minimum is.",
    );
    expect(screen.queryByText('Use at least 12 characters.')).toBeNull();
  });
});

describe('the step ends the account’s other sessions unless the person keeps them', () => {
  async function changeWith(keepOthers: boolean) {
    const client = stubClient(HELD);
    const { onSuccess } = renderLogin(client);
    await signInWithTemporaryPassword();
    await screen.findByTestId('forced-password-change');
    const box = screen.getByRole('checkbox', { name: 'Sign out other devices' }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    if (keepOthers) fireEvent.click(box);
    chooseNewPassword(CHOSEN);
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    return client;
  }

  it('ends them by default', async () => {
    const client = await changeWith(false);
    expect(client.changePassword).toHaveBeenCalledWith(TEMPORARY, CHOSEN, { revokeOtherSessions: true });
  });

  it('keeps them when the box is cleared', async () => {
    const client = await changeWith(true);
    expect(client.changePassword).toHaveBeenCalledWith(TEMPORARY, CHOSEN, { revokeOtherSessions: false });
  });
});
