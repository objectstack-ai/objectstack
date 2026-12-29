/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40296 — the console app's own sign-in and sign-up pages name the
 * served `features.publicBaseUrl` when better-auth's origin check refuses the
 * request (`403 INVALID_ORIGIN`, the bare English "Invalid origin").
 *
 * The map's sentences are pinned next to the map in `@object-ui/app-shell`
 * (`authRefusalSentences-40296.test.ts`); what is pinned here is the console
 * pages' half: each of the three places that reads the map (the sign-in card,
 * the dev-admin row and the register form) passes the address the config read
 * served. Rendered as shipped: a real `AuthProvider` over a real
 * `createAuthClient` and a real `I18nProvider`; only `fetch` is a stub, and
 * the expected text is read from the zh pack.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales, registerBuiltInLocales } from '@object-ui/i18n/locales';
import { AuthProvider, createAuthClient } from '@object-ui/auth';
import type { AuthPublicConfig } from '@object-ui/auth';
import { LoginPage } from '../LoginPage';
import { RegisterPage } from '../RegisterPage';

// Keep the zh catalogue resident so its lazy load stays out of the findBy windows.
registerBuiltInLocales();

const AUTH_URL = 'http://localhost/api/v1/auth';
const BASE_URL = 'http://localhost:3782';
const VENDOR_TEXT = 'Invalid origin';
const zh = builtInLocales['zh-Hans'].auth;

function configWith(publicBaseUrl?: string): AuthPublicConfig {
  return {
    emailPassword: { enabled: true, disableSignUp: false, requireEmailVerification: false },
    features: {
      audiencePosture: 'open',
      ...(publicBaseUrl ? { publicBaseUrl } : {}),
    },
    devSeedAdmin: { email: 'admin@objectos.ai', password: 'admin123' },
  } as AuthPublicConfig;
}

/** A server with an owner whose origin check refuses every sign-in and sign-up. */
function originRefusingServer(config: AuthPublicConfig): typeof fetch {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  return (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith('/bootstrap-status')) return json(200, { hasOwner: true });
    if (url.includes('/sign-in/email') || url.includes('/sign-up/email')) {
      return json(403, { code: 'INVALID_ORIGIN', message: VENDOR_TEXT });
    }
    if (url.endsWith('/config')) return json(200, { success: true, data: config });
    return json(200, null);
  }) as typeof fetch;
}

function renderAt(path: string, config: AuthPublicConfig) {
  const fetchFn = originRefusingServer(config);
  vi.stubGlobal('fetch', fetchFn);
  window.history.replaceState({}, '', path);
  const client = createAuthClient({ baseURL: AUTH_URL, fetchFn });
  return render(
    <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }} persistLanguage={false}>
      <AuthProvider authUrl={AUTH_URL} client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </I18nProvider>,
  );
}

async function submitSignIn(): Promise<string> {
  // The dev-admin row is drawn by the same config read that carries the address.
  await screen.findByTestId('dev-admin-hint');
  await userEvent.type(await screen.findByLabelText(zh.login.emailLabel), 'someone@example.com');
  await userEvent.type(screen.getByLabelText(zh.login.passwordLabel), 'hunter2hunter2');
  await userEvent.click(screen.getByRole('button', { name: zh.login.submitButton }));
  return (await screen.findByRole('alert')).textContent ?? '';
}

async function clickDevAdmin(): Promise<string> {
  await userEvent.click(await screen.findByTestId('dev-admin-signin'));
  return (await within(screen.getByTestId('dev-admin-hint')).findByRole('alert')).textContent ?? '';
}

async function submitSignUp(): Promise<string> {
  await userEvent.type(await screen.findByLabelText(zh.register.nameLabel), 'Ada');
  await userEvent.type(screen.getByLabelText(zh.register.emailLabel), 'ada@example.com');
  await userEvent.type(screen.getByLabelText(zh.register.passwordLabel), 'hunter2hunter2');
  await userEvent.type(screen.getByLabelText(zh.register.confirmPasswordLabel), 'hunter2hunter2');
  await userEvent.click(screen.getByRole('button', { name: zh.register.submitButton }));
  return (await screen.findByRole('alert')).textContent ?? '';
}

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/');
});

describe('console LoginPage — a refused origin names the served address (objectstack#40296)', () => {
  it('the sign-in card shows the sentence naming features.publicBaseUrl', async () => {
    renderAt('/login', configWith(BASE_URL));
    const text = await submitSignIn();
    expect(text).toBe(zh.login.errors.invalidOrigin.replace('{{url}}', BASE_URL));
    expect(screen.queryByText(VENDOR_TEXT)).toBeNull();
  });

  it('the dev-admin row shows the same sentence naming features.publicBaseUrl', async () => {
    renderAt('/login', configWith(BASE_URL));
    const text = await clickDevAdmin();
    expect(text).toBe(zh.login.errors.invalidOrigin.replace('{{url}}', BASE_URL));
  });

  it('CONTROL: a server that serves no address gets the sentence without one', async () => {
    renderAt('/login', configWith());
    expect(await submitSignIn()).toBe(zh.login.errors.invalidOriginNoUrl);
  });
});

describe('console RegisterPage — a refused origin names the served address (objectstack#40296)', () => {
  it('the register form shows the sentence naming features.publicBaseUrl', async () => {
    renderAt('/register', configWith(BASE_URL));
    const text = await submitSignUp();
    expect(text).toBe(zh.register.errors.invalidOrigin.replace('{{url}}', BASE_URL));
    expect(screen.queryByText(VENDOR_TEXT)).toBeNull();
  });

  it('CONTROL: a server that serves no address gets the sentence without one', async () => {
    renderAt('/register', configWith());
    expect(await submitSignUp()).toBe(zh.register.errors.invalidOriginNoUrl);
  });
});
