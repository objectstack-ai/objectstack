/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47414 — a refused verification code read English in every
 * language, on the sign-in page and on the password reset by text message:
 * neither page's map had better-auth's phone-number codes.
 *
 * Rendered as shipped: only `fetch` is a stub. Status, code and message are
 * what better-auth 1.7.29 answers (`plugins/phone-number`), and the expected
 * text is read from the packs.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales, registerBuiltInLocales } from '@object-ui/i18n/locales';
import { AuthProvider, createAuthClient } from '@object-ui/auth';
import { ForgotPasswordPage } from '../ForgotPasswordPage';
import { LoginPage } from '../LoginPage';

registerBuiltInLocales();

const AUTH_URL = 'http://localhost/api/v1/auth';
const zh = builtInLocales['zh-Hans'].auth;
const errors = zh.login.errors;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** The refusals of the code itself, answered by both doors that take one. */
const CODE_REFUSALS = [
  ['INVALID_OTP', 400, 'Invalid OTP', errors.phoneCodeInvalid],
  ['OTP_EXPIRED', 400, 'OTP expired', errors.phoneCodeExpired],
  ['OTP_NOT_FOUND', 400, 'OTP not found', errors.phoneCodeNotFound],
  ['TOO_MANY_ATTEMPTS', 403, 'Too many attempts', errors.phoneCodeTooManyAttempts],
] as const;

/** `page` in zh, on a server that texts codes; `refuse` answers the requests whose URL holds `path`. */
function openPage(page: 'login' | 'forgot-password', path: string, refuse: () => Response) {
  const fetchFn = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes(path)) return refuse();
    if (url.endsWith('/config')) {
      return json(200, { success: true, data: { features: { phoneNumber: true, phoneNumberOtp: true } } });
    }
    return json(200, null);
  }) as typeof fetch;
  render(
    <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }} persistLanguage={false}>
      <AuthProvider authUrl={AUTH_URL} client={createAuthClient({ baseURL: AUTH_URL, fetchFn })}>
        <MemoryRouter initialEntries={[`/${page}`]}>
          {page === 'login' ? <LoginPage /> : <ForgotPasswordPage />}
        </MemoryRouter>
      </AuthProvider>
    </I18nProvider>,
  );
}

const alertText = async () => (await screen.findByRole('alert')).textContent;

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('sign-in by verification code: a refusal reads in the page\'s language (objectstack#47414)', () => {
  it.each(CODE_REFUSALS)('%s', async (code, status, message, sentence) => {
    openPage('login', '/phone-number/verify', () => json(status, { message, code }));
    await userEvent.click(await screen.findByRole('button', { name: zh.login.usePhoneOtpText }));
    await userEvent.type(screen.getByLabelText(zh.login.phoneLabel), '13800000000');
    await userEvent.click(screen.getByRole('button', { name: zh.login.sendOtpButton }));
    await userEvent.type(screen.getByLabelText(zh.login.otpCodeLabel), '123456');
    await waitFor(() => expect(screen.getByRole('button', { name: zh.login.submitButton })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: zh.login.submitButton }));
    expect(await alertText()).toBe(sentence);
  });

  it('INVALID_PHONE_NUMBER, when a code is asked for', async () => {
    openPage('login', '/phone-number/send-otp', () =>
      json(400, { message: 'Invalid phone number', code: 'INVALID_PHONE_NUMBER' }));
    await userEvent.click(await screen.findByRole('button', { name: zh.login.usePhoneOtpText }));
    await userEvent.type(screen.getByLabelText(zh.login.phoneLabel), '12');
    await userEvent.click(screen.getByRole('button', { name: zh.login.sendOtpButton }));
    expect(await alertText()).toBe(errors.phoneNumberInvalid);
  });
});

describe('password reset by verification code: a refusal reads in the page\'s language (objectstack#47414)', () => {
  it.each(CODE_REFUSALS)('%s', async (code, status, message, sentence) => {
    openPage('forgot-password', '/phone-number/reset-password', () => json(status, { message, code }));
    const l = zh.forgotPassword;
    await userEvent.click(await screen.findByRole('button', { name: l.usePhoneResetText }));
    await userEvent.type(screen.getByLabelText(l.phoneLabel), '13800000000');
    await userEvent.click(screen.getByRole('button', { name: l.sendOtpButton }));
    await userEvent.type(screen.getByLabelText(l.otpCodeLabel), '123456');
    await userEvent.type(screen.getByLabelText(l.newPasswordLabel), 'a-long-enough-password');
    await waitFor(() => expect(screen.getByRole('button', { name: l.resetButton })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: l.resetButton }));
    expect(await alertText()).toBe(sentence);
  });
});

describe('every shipped language has the sentences (objectstack#47414)', () => {
  it.each(Object.entries(builtInLocales))('%s', (language, pack) => {
    const own = pack.auth.login.errors;
    const en = builtInLocales.en.auth.login.errors;
    for (const key of [
      'phoneCodeInvalid', 'phoneCodeExpired', 'phoneCodeNotFound', 'phoneCodeTooManyAttempts', 'phoneNumberInvalid',
    ] as const) {
      expect(own[key], key).toBeTruthy();
      if (language !== 'en') expect(own[key], key).not.toBe(en[key]);
    }
  });
});
