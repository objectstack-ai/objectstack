/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40511 — on the forgot-password page this package publishes, the
 * SMS code branch states its own subtitle in the session's language, and the
 * email branch keeps the reset-link one. Every shipped pack carries the phone
 * subtitle in its own language.
 *
 * Rendered as shipped: the exported page, `@object-ui/auth`'s real form, a real
 * `AuthProvider` over a real `createAuthClient`, and a real `I18nProvider`.
 * Only `fetch` is a stub. The expected text is read from the locale packs.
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

const phoneOtpServer = (async (input: string | URL | Request) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
  if (url.endsWith('/config')) return json({ features: { phoneNumberOtp: true } });
  return json({});
}) as typeof fetch;

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ForgotPasswordPage — the SMS branch states its own subtitle (objectstack#40511)', () => {
  it('zh: the email branch states the link sentence, the SMS branch the code sentence', async () => {
    const l = builtInLocales['zh-Hans'].auth.forgotPassword;
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }} persistLanguage={false}>
        <AuthProvider authUrl={AUTH_URL} client={createAuthClient({ baseURL: AUTH_URL, fetchFn: phoneOtpServer })}>
          <MemoryRouter initialEntries={['/forgot-password']}>
            <ForgotPasswordPage />
          </MemoryRouter>
        </AuthProvider>
      </I18nProvider>,
    );
    // This host passes no phone-switch label, so the link reads the form's English default.
    const toPhone = await screen.findByRole('button', { name: 'Reset via SMS code' });
    expect(screen.getByText(l.description)).toBeInTheDocument();
    expect(screen.queryByText(l.phoneDescription)).toBeNull();

    await userEvent.click(toPhone);
    expect(screen.getByText(l.phoneDescription)).toBeInTheDocument();
    expect(screen.queryByText(l.description)).toBeNull();
  });

  it('every shipped pack states the phone subtitle in its own language', () => {
    const en = builtInLocales.en.auth.forgotPassword.phoneDescription;
    expect(en).toBe("Enter your phone number and we'll text you a verification code.");
    for (const [locale, pack] of Object.entries(builtInLocales)) {
      const text = (pack as typeof builtInLocales.en).auth.forgotPassword.phoneDescription;
      expect(text, locale).toBeTruthy();
      if (locale !== 'en') expect(text, locale).not.toBe(en);
    }
  });
});
