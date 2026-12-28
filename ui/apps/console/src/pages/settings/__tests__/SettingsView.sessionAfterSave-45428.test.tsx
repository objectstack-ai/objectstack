/**
 * objectstack#45428 — the Access policy page holds the screen watermark's
 * switch, and the server states the mark on the session. A save there reads
 * the session again, so the administrator sees the result without a reload.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider, en } from '@object-ui/i18n';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const refreshSession = vi.fn(async () => undefined);
const AUTH = { getAuthConfig: vi.fn(async () => ({})), refreshAuthConfig: vi.fn(async () => ({})), refreshSession };
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => AUTH,
}));

import { toast } from 'sonner';
import { SettingsView } from '../SettingsView';

const ok = (data: unknown) =>
  ({ ok: true, status: 200, statusText: 'OK', headers: new Headers(), json: async () => ({ success: true, data }) }) as unknown as Response;

const page = (namespace: string) => ({
  manifest: { namespace, version: 1, label: 'Page', specifiers: [{ type: 'text', key: 'word', label: 'Word' }] },
  values: { word: { value: 'before', source: 'tenant', locked: false } },
});

beforeEach(() => {
  refreshSession.mockClear();
  vi.mocked(toast.success).mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function saveOn(namespace: string) {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) =>
    ok(init?.method === 'PUT' ? { values: { word: { value: 'after', source: 'tenant', locked: false } } } : page(namespace))));
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MemoryRouter initialEntries={[`/settings/${namespace}`]}>
        <Routes>
          <Route path="/settings/:namespace" element={<SettingsView />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
  fireEvent.change(await screen.findByDisplayValue('before'), { target: { value: 'after' } });
  fireEvent.click(screen.getByRole('button', { name: en.console.settingsView.saveChanges }));
  await waitFor(() => expect(toast.success).toHaveBeenCalled());
}

describe('the settings page reads the session again after a save (objectstack#45428)', () => {
  it('on the Access policy page', async () => {
    await saveOn('access_policy');
    expect(refreshSession).toHaveBeenCalledTimes(1);
  });

  it('and on no other page', async () => {
    await saveOn('mail');
    expect(refreshSession).not.toHaveBeenCalled();
  });
});
