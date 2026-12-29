/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40523 — on the forgot-password page this package publishes, the
 * SMS code branch reads the session's language: its switch links, fields,
 * buttons, the resend countdown and the success screen, not the form's English
 * defaults.
 *
 * Rendered as shipped: the exported page, `@object-ui/auth`'s real form, a real
 * `AuthProvider` over a real `createAuthClient`, and a real `I18nProvider`.
 * Only `fetch` is a stub. The expected text is read from the zh-Hans pack.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales, registerBuiltInLocales } from '@object-ui/i18n/locales';
import { AuthProvider, createAuthClient } from '@object-ui/auth';
import { ForgotPasswordPage } from '../ForgotPasswordPage';

registerBuiltInLocales();

const AUTH_URL = 'http://localhost/api/v1/auth';

/** Phone-number OTP on; the send-code and reset doors both accept. */
function phoneOtpServer() {
  const calls: string[] = [];
  const json = (b: unknown) =>
    new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const fetchFn = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    if (url.endsWith('/config')) return json({ features: { phoneNumberOtp: true } });
    if (url.includes('/phone-number/reset-password')) return json({ status: true });
    return json({});
  }) as typeof fetch;
  return { fetchFn, calls };
}

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ForgotPasswordPage — the SMS branch reads the session language (objectstack#40523)', () => {
  const l = builtInLocales['zh-Hans'].auth.forgotPassword;

  it('zh: the switch links, fields, buttons, countdown and success screen are the pack strings', async () => {
    const { fetchFn, calls } = phoneOtpServer();
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }} persistLanguage={false}>
        <AuthProvider authUrl={AUTH_URL} client={createAuthClient({ baseURL: AUTH_URL, fetchFn })}>
          <MemoryRouter initialEntries={['/forgot-password']}>
            <ForgotPasswordPage />
          </MemoryRouter>
        </AuthProvider>
      </I18nProvider>,
    );

    await userEvent.click(await screen.findByRole('button', { name: l.usePhoneResetText }));

    expect(screen.getByRole('button', { name: l.useEmailResetText })).toBeInTheDocument();
    const phone = screen.getByLabelText(l.phoneLabel);
    expect(phone).toHaveAttribute('placeholder', l.phonePlaceholder);
    expect(screen.getByLabelText(l.otpCodeLabel)).toHaveAttribute('placeholder', l.otpCodePlaceholder);
    expect(screen.getByLabelText(l.newPasswordLabel)).toHaveAttribute('placeholder', l.newPasswordPlaceholder);
    expect(screen.getByRole('button', { name: l.resetButton })).toBeInTheDocument();

    await userEvent.type(phone, '+15550000000');
    await userEvent.click(screen.getByRole('button', { name: l.sendOtpButton }));
    // The countdown, with a real number in the form's `{seconds}` hole.
    expect(l.resendOtpCountdownText).toContain('{seconds}');
    expect(
      await screen.findByRole('button', { name: l.resendOtpCountdownText.replace('{seconds}', '60') }),
    ).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(l.otpCodeLabel), '123456');
    await userEvent.type(screen.getByLabelText(l.newPasswordLabel), 'a-long-enough-password');
    await userEvent.click(screen.getByRole('button', { name: l.resetButton }));

    expect(await screen.findByText(l.phoneSuccessTitle)).toBeInTheDocument();
    expect(screen.getByText(l.phoneSuccessDescription)).toBeInTheDocument();
    expect(calls.some((u) => u.includes('/phone-number/reset-password'))).toBe(true);

    // None of the form's English defaults was left on the way.
    for (const english of [
      'Reset via SMS code', 'Reset via email instead', 'Phone number', 'Verification code',
      'Get code', 'New password', 'Reset Password', 'Password reset',
    ]) {
      expect(screen.queryByText(english), english).toBeNull();
    }
  });
});
