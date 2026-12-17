// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40859 — an empty instance's sign-in page leads to the first-run
 * owner wizard (`/setup`), only while nobody has an account, and never under a
 * walled tenancy posture (ruling 7618467217 on #39047, item 12).
 *
 * Security face: the first-owner path. Under `group` / `isolated` the first
 * registrant is not promoted (plugin-security `bootstrap-platform-admin.ts`),
 * so a page that told a stranger "the first account you create owns this
 * deployment" would be false; the page keeps its returning-user copy there.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { AuthProvider, createAuthClient } from '@object-ui/auth';
import type { AuthPublicConfig, TenancyPosture } from '@object-ui/auth';
import type { AudiencePosture } from '@objectstack/spec/system';
import { LoginPage } from '../LoginPage';

const AUTH_URL = 'http://localhost/api/v1/auth';
const en = builtInLocales.en.auth;
const FIRST_OWNER_LINK = { name: en.login.firstOwner.createButton } as const;
const DEV_SEED = { devSeedAdmin: { email: 'admin@objectos.ai', password: 'admin123' } };

let bootstrapProbes = 0;

function configFor(tenancyPosture: TenancyPosture | undefined): AuthPublicConfig & typeof DEV_SEED {
  return {
    ...DEV_SEED,
    emailPassword: { enabled: true, disableSignUp: false, requireEmailVerification: false },
    features: {
      audiencePosture: 'invite_only' as AudiencePosture,
      ...(tenancyPosture === undefined ? {} : { tenancyPosture }),
    },
  };
}

function renderLogin(config: AuthPublicConfig, hasOwner: boolean) {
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
  window.history.replaceState({}, '', '/login');
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <AuthProvider authUrl={AUTH_URL} client={createAuthClient({ baseURL: AUTH_URL, fetchFn })}>
        <MemoryRouter initialEntries={['/login']}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </I18nProvider>,
  );
}

/** The config read and the owner probe have both been applied. */
async function settled() {
  await screen.findByTestId('dev-admin-hint');
  await screen.findByLabelText('Email');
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

describe('LoginPage — the empty instance leads to the first-run owner wizard (objectstack#40859)', () => {
  it.each([['single' as const], [undefined]])(
    'under tenancy %s with zero users, the lead links to /setup and nobody is welcomed back',
    async (tenancy) => {
      renderLogin(configFor(tenancy), false);
      await settled();

      expect(await screen.findByRole('heading', { name: en.login.firstOwner.title })).toBeInTheDocument();
      expect(screen.getByRole('link', FIRST_OWNER_LINK).getAttribute('href')).toBe('/setup');
      expect(screen.queryByRole('heading', { name: en.login.welcomeTitle })).toBeNull();
    },
  );

  it('with users present, there is no first-owner path', async () => {
    renderLogin(configFor('single'), true);
    await settled();

    expect(screen.getByRole('heading', { name: en.login.welcomeTitle })).toBeInTheDocument();
    expect(screen.queryByTestId('first-owner-sign-up')).toBeNull();
    expect(screen.queryByRole('link', FIRST_OWNER_LINK)).toBeNull();
  });

  it.each([['group' as const], ['isolated' as const]])(
    'under walled tenancy %s, zero users still offers no first-owner path, and nobody is welcomed back',
    async (tenancy) => {
      renderLogin(configFor(tenancy), false);
      await settled();

      expect(await screen.findByRole('heading', { name: en.login.title })).toBeInTheDocument();
      expect(screen.getByText(en.login.description)).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: en.login.welcomeTitle })).toBeNull();
      expect(screen.queryByText(en.login.firstOwner.description)).toBeNull();
      expect(screen.queryByRole('heading', { name: en.login.firstOwner.title })).toBeNull();
      expect(screen.queryByTestId('first-owner-sign-up')).toBeNull();
      expect(screen.queryByRole('link', FIRST_OWNER_LINK)).toBeNull();
    },
  );
});

describe('LoginPage — sign-up turned off on a deployment with no account yet (objectstack#41265)', () => {
  function signUpOffConfig(): AuthPublicConfig & typeof DEV_SEED {
    return {
      ...DEV_SEED,
      emailPassword: { enabled: true, disableSignUp: true, requireEmailVerification: false },
      features: { audiencePosture: 'open' as AudiencePosture },
    };
  }

  it('with zero users, the card asks to sign in and nobody is welcomed back', async () => {
    renderLogin(signUpOffConfig(), false);
    await screen.findByTestId('dev-admin-hint');
    await screen.findByLabelText('Email');

    expect(await screen.findByRole('heading', { name: en.login.title })).toBeInTheDocument();
    expect(screen.getByText(en.login.description)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: en.login.welcomeTitle })).toBeNull();
    // Sign-up is off: no owner path is offered either.
    expect(screen.queryByRole('heading', { name: en.login.firstOwner.title })).toBeNull();
    expect(screen.queryByTestId('first-owner-sign-up')).toBeNull();
    expect(screen.queryByRole('link', FIRST_OWNER_LINK)).toBeNull();
  });

  it('with users present, the card keeps welcoming back', async () => {
    renderLogin(signUpOffConfig(), true);
    await screen.findByTestId('dev-admin-hint');
    await screen.findByLabelText('Email');
    await waitFor(() => expect(bootstrapProbes).toBeLessThanOrEqual(1));

    expect(screen.getByRole('heading', { name: en.login.welcomeTitle })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: en.login.title })).toBeNull();
    expect(screen.queryByRole('link', FIRST_OWNER_LINK)).toBeNull();
  });
});
