/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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
