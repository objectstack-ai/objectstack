/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40443 — the sign-up form states and checks the password length
 * rule the server serves on its public auth config
 * (`emailPassword.minPasswordLength` / `maxPasswordLength`), instead of a
 * fixed 8. A deployment that raises the minimum to 12 shows 12 in the
 * password field's placeholder and refuses an 11-character password before
 * any request; a server that serves no rule keeps the old minimum of 8.
 *
 * The provider and the form are real; only the auth client is a stand-in.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { AuthProvider } from '../AuthProvider';
import { RegisterForm } from '../RegisterForm';
import { ForgotPasswordForm } from '../ForgotPasswordForm';
import type { RegisterFormProps } from '../RegisterForm';
import type { AuthClient, AuthPublicConfig } from '../types';
import {
  fillPasswordLengthRule,
  passwordLengthProblem,
  readPasswordLengthRule,
} from '../password-length-rule';

afterEach(cleanup);

describe('readPasswordLengthRule (objectstack#40443)', () => {
  it('reads a served range', () => {
    expect(
      readPasswordLengthRule({ emailPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 64 } }),
    ).toEqual({ min: 12, max: 64, served: true });
  });

  it('falls back to a minimum of 8 and no maximum when the server serves none', () => {
    expect(readPasswordLengthRule({ emailPassword: { enabled: true } })).toEqual({ min: 8, served: false });
    expect(readPasswordLengthRule(null)).toEqual({ min: 8, served: false });
  });

  it('reads a value that is not a positive whole number as not served', () => {
    const config = { emailPassword: { enabled: true, minPasswordLength: '12', maxPasswordLength: 0 } };
    expect(readPasswordLengthRule(config as unknown as AuthPublicConfig)).toEqual({ min: 8, served: false });
  });

  it('judges a password against the rule', () => {
    const rule = { min: 12, max: 20, served: true };
    expect(passwordLengthProblem('a'.repeat(11), rule)).toBe('too_short');
    expect(passwordLengthProblem('a'.repeat(12), rule)).toBeNull();
    expect(passwordLengthProblem('a'.repeat(20), rule)).toBeNull();
    expect(passwordLengthProblem('a'.repeat(21), rule)).toBe('too_long');
    expect(passwordLengthProblem('a'.repeat(500), { min: 8, served: false })).toBeNull();
  });

  it('fills the {min} and {max} holes of a label', () => {
    expect(fillPasswordLengthRule('at least {min}, at most {max}', { min: 12, max: 64, served: true })).toBe(
      'at least 12, at most 64',
    );
    expect(fillPasswordLengthRule('no hole', { min: 12, served: true })).toBe('no hole');
  });
});

function renderForm(config: AuthPublicConfig, labels?: RegisterFormProps['labels']) {
  const signUp = vi.fn().mockResolvedValue({ user: { id: 'u1' } });
  const client = {
    getSession: vi.fn().mockResolvedValue(null),
    getConfig: vi.fn().mockResolvedValue(config),
    signUp,
  } as unknown as AuthClient;
  render(
    <AuthProvider authUrl="/api/v1/auth" client={client}>
      <RegisterForm labels={labels} />
    </AuthProvider>,
  );
  return signUp;
}

async function fillAndSubmit(password: string) {
  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Ada' } });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  fireEvent.change(screen.getByLabelText('Confirm Password'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));
}

describe('RegisterForm — the served password length rule (objectstack#40443)', () => {
  const served12 = { emailPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 } };

  it('states a served minimum of 12 in the password field before submit', async () => {
    renderForm(served12);
    const password = await screen.findByLabelText('Password');
    await waitFor(() => expect(password.getAttribute('placeholder')).toBe('Create a password (min. 12 characters)'));
    expect(password.getAttribute('minlength')).toBe('12');
  });

  it('refuses an 11-character password under a served minimum of 12, with no request', async () => {
    const signUp = renderForm(served12);
    const password = await screen.findByLabelText('Password');
    await waitFor(() => expect(password.getAttribute('minlength')).toBe('12'));
    await fillAndSubmit('a'.repeat(11));

    await waitFor(() => expect(password.getAttribute('aria-invalid')).toBe('true'));
    expect(document.getElementById(password.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Password must be at least 12 characters',
    );
    expect(signUp).not.toHaveBeenCalled();
  });

  it('CONTROL: sends a 12-character password under a served minimum of 12', async () => {
    const signUp = renderForm(served12);
    const password = await screen.findByLabelText('Password');
    await waitFor(() => expect(password.getAttribute('minlength')).toBe('12'));
    await fillAndSubmit('a'.repeat(12));
    await waitFor(() => expect(signUp).toHaveBeenCalledTimes(1));
  });

  it('refuses a password longer than a served maximum, with no request', async () => {
    const signUp = renderForm({ emailPassword: { enabled: true, minPasswordLength: 10, maxPasswordLength: 20 } });
    const password = await screen.findByLabelText('Password');
    await waitFor(() => expect(password.getAttribute('minlength')).toBe('10'));
    await fillAndSubmit('a'.repeat(21));

    await waitFor(() => expect(password.getAttribute('aria-invalid')).toBe('true'));
    expect(document.getElementById(password.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Password must be at most 20 characters',
    );
    expect(signUp).not.toHaveBeenCalled();
  });

  it('fills a host label that carries the {min} hole', async () => {
    renderForm(served12, { passwordPlaceholder: 'Mot de passe ({min} caractères minimum)' });
    const password = await screen.findByLabelText('Password');
    await waitFor(() => expect(password.getAttribute('placeholder')).toBe('Mot de passe (12 caractères minimum)'));
  });

  describe('a server that serves no rule keeps today\'s behaviour', () => {
    it('states and checks the minimum of 8', async () => {
      const signUp = renderForm({ emailPassword: { enabled: true } });
      const password = await screen.findByLabelText('Password');
      expect(password.getAttribute('placeholder')).toBe('Create a password (min. 8 characters)');
      await fillAndSubmit('a'.repeat(7));
      await waitFor(() => expect(password.getAttribute('aria-invalid')).toBe('true'));
      expect(document.getElementById(password.getAttribute('aria-describedby')!)?.textContent).toBe(
        'Password must be at least 8 characters',
      );
      expect(signUp).not.toHaveBeenCalled();
    });

    it('checks no maximum (the server still refuses)', async () => {
      const signUp = renderForm({ emailPassword: { enabled: true } });
      await screen.findByLabelText('Password');
      await new Promise((resolve) => setTimeout(resolve, 0));
      await fillAndSubmit('a'.repeat(200));
      await waitFor(() => expect(signUp).toHaveBeenCalledTimes(1));
    });
  });
});

// The phone-OTP reset (objectstack#40492): the served minimum is stated under
// the new password field and a password outside a served bound is refused
// before the reset request; a server that serves no rule keeps today's form.
describe('ForgotPasswordForm phone reset — the served password length rule', () => {
  function renderPhoneReset(emailPassword: AuthPublicConfig['emailPassword']) {
    const resetPasswordWithPhoneOtp = vi.fn().mockResolvedValue(undefined);
    const client = {
      getSession: vi.fn().mockResolvedValue(null),
      getConfig: vi.fn().mockResolvedValue({ emailPassword, features: { phoneNumberOtp: true } }),
      requestPhonePasswordReset: vi.fn().mockResolvedValue(undefined),
      resetPasswordWithPhoneOtp,
    } as unknown as AuthClient;
    render(
      <AuthProvider authUrl="/api/v1/auth" client={client}>
        <ForgotPasswordForm />
      </AuthProvider>,
    );
    return resetPasswordWithPhoneOtp;
  }

  /** Opens the phone branch, gets a code, types the password; answers the submit button. */
  async function fillPhoneReset(password: string) {
    fireEvent.click(await screen.findByRole('button', { name: 'Reset via SMS code' }));
    fireEvent.change(screen.getByLabelText('Phone number'), { target: { value: '+15550000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Get code' }));
    const submit = screen.getByRole('button', { name: 'Reset Password' });
    await waitFor(() => expect(submit).not.toBeDisabled());
    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '123456' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: password } });
    return submit;
  }

  async function resetWith(password: string) {
    fireEvent.click(await fillPhoneReset(password));
  }

  it('states a served minimum of 12 and refuses 11 characters with no request', async () => {
    const reset = renderPhoneReset({ enabled: true, minPasswordLength: 12, maxPasswordLength: 128 });
    await resetWith('a'.repeat(11));
    const field = screen.getByLabelText('New password');
    expect(document.getElementById(field.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Use at least 12 characters.',
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This password is too short. Use at least 12 characters.',
    );
    expect(reset).not.toHaveBeenCalled();
  });

  it('refuses a password longer than a served maximum with no request', async () => {
    const reset = renderPhoneReset({ enabled: true, minPasswordLength: 10, maxPasswordLength: 20 });
    await resetWith('a'.repeat(21));
    expect(await screen.findByRole('alert')).toHaveTextContent('This password is too long. Use at most 20 characters.');
    expect(reset).not.toHaveBeenCalled();
  });

  it('CONTROL: sends a 12-character password under a served minimum of 12', async () => {
    const reset = renderPhoneReset({ enabled: true, minPasswordLength: 12 });
    await resetWith('a'.repeat(12));
    await waitFor(() => expect(reset).toHaveBeenCalledWith('+15550000000', '123456', 'a'.repeat(12)));
  });

  it('a server that serves no rule states nothing and sends the password as today', async () => {
    const reset = renderPhoneReset({ enabled: true });
    const submit = await fillPhoneReset('abc');
    expect(screen.getByLabelText('New password').hasAttribute('aria-describedby')).toBe(false);
    expect(screen.queryByText(/Use at least/)).toBeNull();
    fireEvent.click(submit);
    await waitFor(() => expect(reset).toHaveBeenCalledWith('+15550000000', '123456', 'abc'));
  });
});
