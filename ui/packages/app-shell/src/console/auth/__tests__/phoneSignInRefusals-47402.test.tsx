/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47402 — a sign-in refused at the phone door read English in every
 * language: `INVALID_PHONE_NUMBER_OR_PASSWORD` had no entry in the map both
 * login pages pass, and two refusals the client itself words carried no code.
 *
 * Rendered as shipped, as `loginRefusalCodes-11058.test.tsx` does for the email
 * door: only `fetch` is a stub, and the expected text is read from the packs.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales, registerBuiltInLocales } from '@object-ui/i18n/locales';
import { AuthProvider, createAuthClient } from '@object-ui/auth';
import { LoginPage } from '../LoginPage';

registerBuiltInLocales();

const AUTH_URL = 'http://localhost/api/v1/auth';
const zh = builtInLocales['zh-Hans'].auth.login;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** The zh sign-in page of a deployment with phone sign-in on, whose phone doors answer `door`. */
function openPage(features: Record<string, unknown>, door: () => Response) {
  const fetchFn = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/sign-in/phone-number') || url.includes('/phone-number/verify')) return door();
    if (url.includes('/phone-number/send-otp')) return json(200, { message: 'code sent' });
    if (url.endsWith('/config')) return json(200, { success: true, data: { features: { phoneNumber: true, ...features } } });
    return json(200, null);
  }) as typeof fetch;
  render(
    <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }} persistLanguage={false}>
      <AuthProvider authUrl={AUTH_URL} client={createAuthClient({ baseURL: AUTH_URL, fetchFn })}>
        <MemoryRouter initialEntries={['/login']}>
          <LoginPage />
        </MemoryRouter>
      </AuthProvider>
    </I18nProvider>,
  );
}

async function submitPhonePassword(): Promise<string> {
  await userEvent.type(await screen.findByLabelText(zh.emailOrPhoneLabel), '13800000000');
  await userEvent.type(screen.getByLabelText(zh.passwordLabel), 'hunter2hunter2');
  await userEvent.click(screen.getByRole('button', { name: zh.submitButton }));
  return (await screen.findByRole('alert')).textContent ?? '';
}

const wrongPassword = () =>
  json(401, { code: 'INVALID_PHONE_NUMBER_OR_PASSWORD', message: 'Invalid phone number or password' });

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('a refused phone sign-in reads in the page\'s language (objectstack#47402)', () => {
  it('a wrong password', async () => {
    openPage({}, wrongPassword);
    expect(await submitPhonePassword()).toBe(zh.errors.invalidPhoneCredentials);
  });

  it('a wrong password where no mail leaves the deployment points to the administrator', async () => {
    openPage({ emailDelivery: false }, wrongPassword);
    expect(await submitPhonePassword()).toBe(zh.errors.invalidPhoneCredentialsNoMail);
  });

  it('an answer that signs nobody in, which the client words itself', async () => {
    openPage({}, () => json(200, { token: null, user: null }));
    expect(await submitPhonePassword()).toBe(zh.errors.invalidPhoneCredentials);
  });

  it('a right verification code for a number no account holds', async () => {
    openPage({ phoneNumberOtp: true }, () => json(200, { status: true, token: null, user: null }));
    await userEvent.click(await screen.findByRole('button', { name: zh.usePhoneOtpText }));
    await userEvent.type(screen.getByLabelText(zh.phoneLabel), '13800000000');
    await userEvent.click(screen.getByRole('button', { name: zh.sendOtpButton }));
    await userEvent.type(screen.getByLabelText(zh.otpCodeLabel), '123456');
    await waitFor(() => expect(screen.getByRole('button', { name: zh.submitButton })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: zh.submitButton }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(zh.errors.phoneNotRegistered));
  });
});

describe('every shipped language has the sentences (objectstack#47402)', () => {
  it.each(Object.entries(builtInLocales))('%s', (code, pack) => {
    const errors = pack.auth.login.errors;
    const en = builtInLocales.en.auth.login.errors;
    for (const key of ['invalidPhoneCredentials', 'invalidPhoneCredentialsNoMail', 'phoneNotRegistered'] as const) {
      expect(errors[key], key).toBeTruthy();
      if (code !== 'en') expect(errors[key], key).not.toBe(en[key]);
    }
    // The pause and the way out are the email refusal's own words: only the
    // sentence that names what was wrong differs.
    const tail = (text: string) => text.slice(text.search(/[.。]\s*/) + 1);
    expect(tail(errors.invalidPhoneCredentials)).toBe(tail(errors.invalidCredentials));
    expect(tail(errors.invalidPhoneCredentialsNoMail)).toBe(tail(errors.invalidCredentialsNoMail));
  });
});
