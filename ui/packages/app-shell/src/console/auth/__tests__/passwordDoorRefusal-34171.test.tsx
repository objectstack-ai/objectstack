/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#34171 — a cloud-managed runtime refuses "Forgot password?" with
 * 409 `RESOURCE_CONFLICT` in the ADR-0112 envelope, because no local password
 * is set or reset there for anyone. The forgot-password page this package
 * publishes shows that refusal in the session's language and points at the
 * identity provider's button, not the server's English sentence.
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
import { passwordDoorRefusalMessages, signInRefusalMessages } from '../signInRefusalMessages';

registerBuiltInLocales();

const AUTH_URL = 'http://localhost/api/v1/auth';
const MANAGED_SENTENCE =
  "This environment is cloud-managed: you sign in through the hosting organisation's identity provider, and no "
  + 'local password is set or reset here for anyone, an administrator included. No reset link or code was sent.';

/** `/request-password-reset` answers `body` with `status`; everything else answers empty. */
function server(status: number, body: unknown): typeof fetch {
  const json = (s: number, b: unknown) =>
    new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
  return (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/request-password-reset')) return json(status, body);
    if (url.endsWith('/config')) return json(200, {});
    return json(200, null);
  }) as typeof fetch;
}

async function submitAgainst(fetchFn: typeof fetch): Promise<string> {
  const client = createAuthClient({ baseURL: AUTH_URL, fetchFn });
  render(
    <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }} persistLanguage={false}>
      <AuthProvider authUrl={AUTH_URL} client={client}>
        <MemoryRouter initialEntries={['/forgot-password']}>
          <ForgotPasswordPage />
        </MemoryRouter>
      </AuthProvider>
    </I18nProvider>,
  );
  const l = builtInLocales['zh-Hans'].auth.forgotPassword;
  await userEvent.type(await screen.findByLabelText(l.emailLabel), 'someone@example.com');
  await userEvent.click(screen.getByRole('button', { name: l.submitButton }));
  return (await screen.findByRole('alert')).textContent ?? '';
}

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const zhErrors = builtInLocales['zh-Hans'].auth.login.errors;
const enErrors = builtInLocales.en.auth.login.errors;

describe('ForgotPasswordPage — a cloud-managed reset refusal is localized (objectstack#34171)', () => {
  it('the zh pack translates the managed reset sentence', () => {
    expect(zhErrors.managedPasswordReset).toBeTruthy();
    expect(zhErrors.managedPasswordReset).not.toBe(enErrors.managedPasswordReset);
  });

  it('409 RESOURCE_CONFLICT in the envelope shows the localized sentence, not the server text', async () => {
    const text = await submitAgainst(
      server(409, { success: false, error: { code: 'RESOURCE_CONFLICT', message: MANAGED_SENTENCE } }),
    );
    expect(text).toBe(zhErrors.managedPasswordReset);
    expect(screen.queryByText(MANAGED_SENTENCE)).toBeNull();
  });

  it('CONTROL: another refusal still shows its own server message', async () => {
    const raw = 'The server refused this reset for a reason the page has no text for.';
    const text = await submitAgainst(server(400, { code: 'UNMAPPED_REFUSAL_FOR_TEST', message: raw }));
    expect(text).toBe(raw);
  });
});

describe('passwordDoorRefusalMessages — the reset doors carry the managed sentence and the length bounds only (objectstack#34171, objectstack#40296)', () => {
  const t = ((key: string, opts?: { defaultValue?: string }) => opts?.defaultValue ?? key) as never;

  it('maps RESOURCE_CONFLICT and the length bounds, and nothing from the sign-in step', () => {
    const map = passwordDoorRefusalMessages(t);
    expect(Object.keys(map)).toEqual([
      'RESOURCE_CONFLICT',
      'INVALID_OTP',
      'OTP_EXPIRED',
      'OTP_NOT_FOUND',
      'TOO_MANY_ATTEMPTS',
      'PASSWORD_TOO_SHORT',
      'PASSWORD_TOO_LONG',
      'PASSWORD_POLICY_VIOLATION:dev_seed_password',
      'PASSWORD_POLICY_VIOLATION:password_complexity',
    ]);
    // The sign-in map's two-factor sentence must not reach a reset door.
    expect(map.INVALID_CODE).toBeUndefined();
    expect(signInRefusalMessages(t).INVALID_CODE).toBeTruthy();
  });

  it('the sign-in and reset sentences differ: the sign-in one points above, the reset one at the sign-in page', () => {
    expect(passwordDoorRefusalMessages(t).RESOURCE_CONFLICT).not.toBe(signInRefusalMessages(t).RESOURCE_CONFLICT);
  });
});

// The phone-OTP reset on the published page (objectstack#40492): the served
// minimum is stated in the session's language and an 11-character password is
// refused before the reset request; the server's own length refusal names no
// number, since the form already refused anything outside the rule it read.
describe('ForgotPasswordPage — the phone reset states and checks the served password length', () => {
  const rule = builtInLocales['zh-Hans'].auth.passwordRule;

  /** A server serving `emailPassword`; the reset door answers `resetStatus` / `resetBody`. */
  function phoneServer(emailPassword: Record<string, unknown>, resetStatus = 200, resetBody: unknown = {}) {
    const resets: unknown[] = [];
    const json = (s: number, b: unknown) =>
      new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/config')) return json(200, { emailPassword, features: { phoneNumberOtp: true } });
      if (url.includes('/phone-number/reset-password')) {
        resets.push(init?.body);
        return json(resetStatus, resetBody);
      }
      return json(200, {});
    }) as typeof fetch;
    return { fetchFn, resets };
  }

  async function resetWith(fetchFn: typeof fetch, password: string) {
    const client = createAuthClient({ baseURL: AUTH_URL, fetchFn });
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }} persistLanguage={false}>
        <AuthProvider authUrl={AUTH_URL} client={client}>
          <MemoryRouter initialEntries={['/forgot-password']}>
            <ForgotPasswordPage />
          </MemoryRouter>
        </AuthProvider>
      </I18nProvider>,
    );
    const l = builtInLocales['zh-Hans'].auth.forgotPassword;
    await userEvent.click(await screen.findByRole('button', { name: l.usePhoneResetText }));
    await userEvent.type(screen.getByLabelText(l.phoneLabel), '+15550000000');
    await userEvent.click(screen.getByRole('button', { name: l.sendOtpButton }));
    await userEvent.type(screen.getByLabelText(l.otpCodeLabel), '123456');
    await userEvent.type(screen.getByLabelText(l.newPasswordLabel), password);
    await userEvent.click(screen.getByRole('button', { name: l.resetButton }));
  }

  it('states a served minimum of 12 and refuses 11 characters before the reset request', async () => {
    const { fetchFn, resets } = phoneServer({ enabled: true, minPasswordLength: 12 });
    await resetWith(fetchFn, 'a'.repeat(11));
    expect(screen.getByText(rule.atLeast.replace('{{min}}', '12'))).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(rule.tooShort.replace('{{min}}', '12'));
    expect(resets).toHaveLength(0);
  });

  it('a server PASSWORD_TOO_SHORT refusal reads the no-number sentence', async () => {
    // better-auth's own refusal body on this door: `code` and `message` at the top level.
    const { fetchFn, resets } = phoneServer({ enabled: true, minPasswordLength: 12 }, 400, {
      code: 'PASSWORD_TOO_SHORT',
      message: 'Password too short',
    });
    await resetWith(fetchFn, 'a'.repeat(12));
    expect(await screen.findByRole('alert')).toHaveTextContent(zhErrors.passwordTooShort);
    expect(screen.queryByText('Password too short')).toBeNull();
    expect(resets).toHaveLength(1);
    // The cached minimum is stale now: the field states no number.
    expect(screen.queryByText(rule.atLeast.replace('{{min}}', '12'))).toBeNull();
  });
});
