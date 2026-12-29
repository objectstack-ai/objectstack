/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39255 — a settings save reads the served auth config again.
 *
 * The console reads `/api/v1/auth/config` once per signed-in stretch and binds
 * its `features` into every action predicate and notice. Setting up mail moves
 * `features.emailDelivery`, so without a re-read the invite dialogs kept
 * saying no email goes out until a reload. The provider half
 * (`refreshAuthConfig` drops the cache and gives `getAuthConfig` a new
 * identity) is pinned in `packages/auth/src/__tests__/refreshAuthConfig-39255.test.tsx`;
 * this file pins that the settings page asks for it after a save, a clear and
 * an action, and never on a load or a refused save.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider, en } from '@object-ui/i18n';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const refreshAuthConfig = vi.fn(async () => ({ features: { emailDelivery: true } }));
const AUTH = { getAuthConfig: vi.fn(async () => ({})), refreshAuthConfig };
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => AUTH,
}));

import { toast } from 'sonner';
import { SettingsView } from '../SettingsView';

function mailPayload(host: string) {
  return {
    manifest: {
      namespace: 'mail',
      version: 1,
      label: 'Email',
      specifiers: [
        { type: 'text', key: 'smtp_host', label: 'SMTP host' },
        { type: 'action_button', id: 'test', label: 'Send test email' },
      ],
    },
    values: { smtp_host: { value: host, source: 'tenant', locked: false } },
  };
}

function ok(body: unknown): Response {
  return { ok: true, status: 200, statusText: 'OK', headers: new Headers(), json: async () => body } as unknown as Response;
}

const fetchMock = vi.fn();
let refusePut = false;

beforeEach(() => {
  refusePut = false;
  refreshAuthConfig.mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method === 'PUT') {
      if (refusePut) {
        return {
          ok: false,
          status: 400,
          statusText: 'Bad Request',
          headers: new Headers(),
          json: async () => ({ success: false, error: { code: 'VALIDATION_FAILED', message: 'Refused' } }),
        } as unknown as Response;
      }
      const sent = JSON.parse(String(init!.body)) as Record<string, unknown>;
      return ok({ success: true, data: { values: { smtp_host: { value: sent.smtp_host, source: 'tenant', locked: false } } } });
    }
    if (method === 'POST') return ok({ success: true, data: { ok: true, message: 'Test email sent' } });
    return ok({ success: true, data: mailPayload('localhost') });
  });
  vi.stubGlobal('fetch', fetchMock);
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderPage() {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MemoryRouter initialEntries={['/settings/mail']}>
        <Routes>
          <Route path="/settings/:namespace" element={<SettingsView />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

describe('the settings page reads the auth config again after a change (objectstack#39255)', () => {
  it('control: loading the page does not refresh the auth config', async () => {
    renderPage();
    expect(await screen.findByDisplayValue('localhost')).toBeTruthy();
    expect(refreshAuthConfig).not.toHaveBeenCalled();
  });

  it('a successful save refreshes it once', async () => {
    renderPage();
    fireEvent.change(await screen.findByDisplayValue('localhost'), { target: { value: 'smtp.example.com' } });
    fireEvent.click(screen.getByRole('button', { name: en.console.settingsView.saveChanges }));
    await waitFor(() => expect(refreshAuthConfig).toHaveBeenCalledTimes(1));
  });

  it('a successful action refreshes it once', async () => {
    renderPage();
    expect(await screen.findByDisplayValue('localhost')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send test email' }));
    await waitFor(() => expect(refreshAuthConfig).toHaveBeenCalledTimes(1));
  });

  it('a refused save does not refresh it', async () => {
    refusePut = true;
    renderPage();
    fireEvent.change(await screen.findByDisplayValue('localhost'), { target: { value: 'smtp.example.com' } });
    fireEvent.click(screen.getByRole('button', { name: en.console.settingsView.saveChanges }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(refreshAuthConfig).not.toHaveBeenCalled();
  });

  it('a refresh that fails still reads as a save, with no error', async () => {
    refreshAuthConfig.mockRejectedValueOnce(new Error('offline'));
    renderPage();
    fireEvent.change(await screen.findByDisplayValue('localhost'), { target: { value: 'smtp.example.com' } });
    fireEvent.click(screen.getByRole('button', { name: en.console.settingsView.saveChanges }));
    await waitFor(() => expect(refreshAuthConfig).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(toast.success).toHaveBeenCalledWith(en.console.settingsView.saved);
    expect(toast.error).not.toHaveBeenCalled();
  });
});
