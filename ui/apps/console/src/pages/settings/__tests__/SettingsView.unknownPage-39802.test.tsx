/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A settings address that names no settings page (objectstack#39802).
 *
 * `GET /api/settings/:namespace` answers `404 UNKNOWN_NAMESPACE` for a
 * namespace no manifest registers, with the server's English diagnostic as
 * its message. The page says, in the reader's language, that no settings page
 * has that name, instead of printing the diagnostic. The refusal is read by
 * its status and code; any other failure keeps the error card (CONTROL).
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';

const getSettingsNamespace = vi.fn();

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api');
  return {
    ...actual,
    getSettingsNamespace: (...a: unknown[]) => getSettingsNamespace(...a),
  };
});

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ getAuthConfig: async () => ({ features: {} }) }),
}));

import { SettingsView } from '../SettingsView';
import { isUnknownSettingsPageRefusal } from '../SettingsPageNotFound';

/** A failed read as `api.ts`'s `jsonOrThrow` builds it. */
function rejection(status: number, error: Record<string, unknown>) {
  const err = new Error(String(error.message)) as Error & { status?: number; payload?: unknown };
  err.status = status;
  err.payload = { success: false, error };
  return err;
}

const SERVER_SENTENCE = "No settings manifest registered for namespace 'organization'.";
const UNKNOWN_PAGE = () => rejection(404, { code: 'UNKNOWN_NAMESPACE', message: SERVER_SENTENCE });

function renderView(namespace: string, language = 'en') {
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <MemoryRouter initialEntries={[`/settings/${namespace}`]}>
        <Routes>
          <Route path="/settings/:namespace" element={<SettingsView />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

beforeEach(() => {
  getSettingsNamespace.mockReset();
});
afterEach(() => cleanup());

describe('a settings address that names no page (objectstack#39802)', () => {
  it('draws the not-found card naming the address, not the server diagnostic, with a way back', async () => {
    getSettingsNamespace.mockRejectedValue(UNKNOWN_PAGE());
    const { container } = renderView('organization');

    const card = await screen.findByTestId('settings-page-not-found');
    expect(card.textContent).toContain('organization');
    expect(screen.queryByText(SERVER_SENTENCE)).toBeNull();
    expect(screen.getByRole('button', { name: /back/i })).toBeTruthy();
    expect(container.querySelector('input, textarea, [role="combobox"]')).toBeNull();
  });

  it('speaks the reader language: zh-CN draws the translated card, no English diagnostic', async () => {
    getSettingsNamespace.mockRejectedValue(UNKNOWN_PAGE());
    renderView('organization', 'zh-CN');

    const card = await screen.findByTestId('settings-page-not-found');
    expect(card.textContent).toMatch(/[一-鿿]/);
    expect(card.textContent).not.toMatch(/settings manifest|not exist/i);
  });

  it('CONTROL: another 404 keeps the error card and the server sentence', async () => {
    getSettingsNamespace.mockRejectedValue(rejection(404, { code: 'NOT_FOUND', message: 'Route not found.' }));
    renderView('organization');

    expect(await screen.findByText('Route not found.')).toBeTruthy();
    expect(screen.queryByTestId('settings-page-not-found')).toBeNull();
  });
});

describe('isUnknownSettingsPageRefusal', () => {
  it('reads the status and the code, never the message', () => {
    const body = { success: false, error: { code: 'UNKNOWN_NAMESPACE', message: 'anything' } };
    expect(isUnknownSettingsPageRefusal(404, body)).toBe(true);
    expect(isUnknownSettingsPageRefusal(400, body)).toBe(false);
    expect(isUnknownSettingsPageRefusal(404, { error: { code: 'NOT_FOUND', message: SERVER_SENTENCE } })).toBe(false);
    expect(isUnknownSettingsPageRefusal(404, undefined)).toBe(false);
    expect(isUnknownSettingsPageRefusal(undefined, body)).toBe(false);
  });
});
