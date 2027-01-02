/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48244 — a page load whose session read has no answer for longer
 * than its whole wait opens in place later, with the app's own translations.
 * Real providers, guard, start screen, loaders and `publishAuthState`; only the
 * wire is scripted. The mount is `main.tsx`'s and `App`'s, cut to one route.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AuthGuard, AuthProvider, TokenStorage } from '@object-ui/auth';
import { LoadingScreen } from '@object-ui/app-shell';
import { I18nProvider, LOCALE_STORAGE_KEY, preloadBootstrapLocale, useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { publishAuthState } from '../i18nSession';
import { loadLanguage } from '../loadLanguage';
import { loadLocales } from '../loadLocales';
import { __resetLocalesRead } from '../localesRead';

const zh = builtInLocales['zh-Hans'];
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Server = 'no network' | 'silent' | 'up' | 'refuses';
let server: Server;
let i18nReads: string[] = [];

async function wire(input: RequestInfo | URL): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
  if (url.pathname.startsWith('/api/v1/i18n/')) i18nReads.push(url.pathname);
  if (server === 'no network') throw new TypeError('Failed to fetch');
  if (server === 'silent') return json({}, 503);
  if (url.pathname.endsWith('/get-session')) {
    if (server === 'refuses') return json(null);
    return json({ user: { id: 'u_1', name: 'Ada', email: 'ada@example.com' }, session: { id: 's', token: 'tok' } });
  }
  if (url.pathname === '/api/v1/i18n/locales') return json({ data: { locales: [{ code: 'zh-Hans' }] } });
  if (url.pathname.startsWith('/api/v1/i18n/translations/')) {
    return json({ data: { translations: { objects: { crm_lead: { label: '线索' } } } } });
  }
  return json([]);
}

function LeadPage() {
  const { objectLabel } = useObjectLabel();
  return <h1>{objectLabel({ name: 'crm_lead', label: 'Lead' })}</h1>;
}

function SignInPage() {
  const { t, changeLanguage } = useObjectTranslation();
  return <button onClick={() => void changeLanguage('en')}>{t('auth.login.submitButton')}</button>;
}

async function pass(ms = 0) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

const network = (online: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);

async function open(withFrame = true) {
  await preloadBootstrapLocale({ hasLoader: true });
  render(
    <I18nProvider loadLanguage={loadLanguage} loadLocales={loadLocales}>
      <AuthProvider authUrl="http://localhost/api/v1/auth" onAuthStateChange={publishAuthState}>
        <AuthGuard fallback={<SignInPage />} loadingFallback={withFrame ? <LoadingScreen /> : undefined}>
          <LeadPage />
        </AuthGuard>
      </AuthProvider>
    </I18nProvider>,
  );
  await pass();
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem(LOCALE_STORAGE_KEY, 'zh-Hans');
  TokenStorage.set('tok');
  i18nReads = [];
  vi.stubGlobal('fetch', vi.fn(wire));
});
afterEach(() => {
  cleanup();
  __resetLocalesRead();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  TokenStorage.clear();
  localStorage.clear();
});

describe('the app’s translations after a session read with no answer (objectstack#48244)', () => {
  it('offline for longer than the wait: back online, the page opens by itself in the app’s translation', async () => {
    network(false);
    server = 'no network';
    await open();
    await pass(120_000);
    expect(screen.getByText(zh.console.error.offline)).toBeInTheDocument();
    expect(i18nReads).toEqual([]);

    network(true);
    server = 'up';
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await pass(1_000);
    expect(screen.getByRole('heading', { name: '线索' })).toBeInTheDocument();
  });

  it('a server silent for the whole wait, then Retry: the same', async () => {
    network(true);
    server = 'silent';
    await open();
    await pass(70_000);
    expect(screen.getByText(zh.console.error.connectionFailed)).toBeInTheDocument();
    expect(i18nReads).toEqual([]);

    server = 'up';
    fireEvent.click(screen.getByRole('button', { name: zh.console.actions.retry }));
    await pass(1_000);
    expect(screen.getByRole('heading', { name: '线索' })).toBeInTheDocument();
  });

  it('a session refused after that wait is a sign-out: nothing is asked for', async () => {
    network(true);
    server = 'silent';
    await open();
    await pass(70_000);
    server = 'refuses';
    fireEvent.click(screen.getByRole('button', { name: zh.console.actions.retry }));
    await pass(1_000);
    expect(screen.getByRole('button', { name: zh.auth.login.submitButton })).toBeInTheDocument();
    expect(i18nReads).toEqual([]);
  });

  it('on a sign-in page shown after that wait, a language switch does not wait for the server', async () => {
    network(true);
    server = 'silent';
    await open(false);
    await pass(70_000);
    fireEvent.click(screen.getByRole('button', { name: zh.auth.login.submitButton }));
    await pass(1_000);
    expect(screen.getByRole('button', { name: builtInLocales.en.auth.login.submitButton })).toBeInTheDocument();
    expect(i18nReads).toEqual([]);
  });
});
