// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40859 — the register page promises ownership only where the
 * server grants it (ruling 7618467217 on #39047, item 12).
 *
 * Security face: under `group` / `isolated` the first registrant is not
 * promoted (plugin-security `bootstrap-platform-admin.ts`), so "the account you
 * create now owns this deployment" would be false there; the card keeps its
 * ordinary sign-up copy. CONTROL: under `single` (and an undeclared posture) a
 * deployment with no account still leads with the owner copy.
 *
 * Rendered with a real `AuthProvider` over a real `createAuthClient`; only
 * `fetch` is a stub. Page copy is read from the en pack.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { AuthProvider, createAuthClient } from '@object-ui/auth';
import type { AuthPublicConfig, TenancyPosture } from '@object-ui/auth';
import { RegisterPage } from '../RegisterPage';

const AUTH_URL = 'http://localhost/api/v1/auth';
const en = builtInLocales.en.auth;

let bootstrapProbes = 0;

function configFor(tenancyPosture: TenancyPosture | undefined): AuthPublicConfig {
  return {
    emailPassword: { enabled: true, disableSignUp: false, requireEmailVerification: false },
    features: {
      audiencePosture: 'open',
      ...(tenancyPosture === undefined ? {} : { tenancyPosture }),
    },
  };
}

function renderRegister(config: AuthPublicConfig, hasOwner: boolean) {
  bootstrapProbes = 0;
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const fetchFn = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith('/bootstrap-status')) {
      bootstrapProbes += 1;
      return json({ hasOwner });
    }
    if (url.endsWith('/config')) return json({ success: true, data: config });
    return json(null);
  }) as typeof fetch;
  vi.stubGlobal('fetch', fetchFn);
  window.history.replaceState({}, '', '/register');
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <AuthProvider authUrl={AUTH_URL} client={createAuthClient({ baseURL: AUTH_URL, fetchFn })}>
        <MemoryRouter initialEntries={['/register']}>
          <Routes>
            <Route path="/register" element={<RegisterPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </I18nProvider>,
  );
}

/** The config read and the owner probe have both been applied. */
async function settled() {
  await screen.findByLabelText(en.register.nameLabel);
  await waitFor(() => expect(bootstrapProbes).toBe(1));
}

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/');
});

describe('RegisterPage — owner copy only where the first registrant is promoted (objectstack#40859)', () => {
  it.each([['group' as const], ['isolated' as const]])(
    'under walled tenancy %s with zero users, the card keeps its ordinary sign-up copy',
    async (tenancy) => {
      renderRegister(configFor(tenancy), false);
      await settled();

      expect(await screen.findByRole('heading', { name: en.register.title })).toBeInTheDocument();
      expect(screen.getByText(en.register.description)).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: en.register.firstOwner.title })).toBeNull();
      expect(screen.queryByText(en.register.firstOwner.description)).toBeNull();
    },
  );

  it.each([['single' as const], [undefined]])(
    'CONTROL: under tenancy %s with zero users, the card leads with the owner copy',
    async (tenancy) => {
      renderRegister(configFor(tenancy), false);
      await settled();

      expect(await screen.findByRole('heading', { name: en.register.firstOwner.title })).toBeInTheDocument();
      expect(screen.getByText(en.register.firstOwner.description)).toBeInTheDocument();
    },
  );
});
