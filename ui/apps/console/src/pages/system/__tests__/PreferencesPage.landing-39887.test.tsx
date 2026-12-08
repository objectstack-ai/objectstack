// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Account app's Preferences page, 「登录后进入：工作台 / 上次使用的应用」
 * (objectstack#39887):
 *
 *  1. **The two choices write the person's `ui.landing` row** through
 *     `useLandingPreference().setLanding`, the one the landing reads.
 *  2. **No stored choice checks where the person lands**: "the app I used
 *     last" while they have a last app, else the workbench.
 *  3. **A person not served the workbench is not offered the choice**: it
 *     could not change where they land.
 */

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const { landing, setLanding, served, lastApp } = vi.hoisted(() => ({
  lastApp: { value: 'crm' as string | null },
  landing: { value: null as 'workbench' | 'last_app' | null },
  setLanding: vi.fn(),
  served: { value: [] as Array<{ name: string; _packageId?: string }> },
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
    language: 'en',
    changeLanguage: async () => {},
    offerableLanguages: ['en'],
  }),
  useAppContentLanguages: () => null,
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  // No signed-in user: the language section stays out of this file's way.
  useAuth: () => ({ user: null, isLoading: false }),
}));

vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ apps: served.value }),
  useLauncherApps: () => ({ apps: served.value, pending: false }),
  useLandingPreference: () => ({ landing: landing.value, settled: true, setLanding }),
  useLastApp: () => ({ lastApp: lastApp.value, settled: true, rememberApp: () => {} }),
}));

const { PreferencesPage } = await import('../PreferencesPage');

const WORKBENCH = { name: 'workbench', _packageId: 'com.objectstack.workbench' };
const checked = () =>
  [...document.querySelectorAll('[data-testid^="preferences-landing-"][aria-checked="true"]')].map((el) =>
    el.getAttribute('data-testid')!.replace('preferences-landing-', ''),
  );

beforeEach(() => {
  landing.value = null;
  lastApp.value = 'crm';
  setLanding.mockClear();
  served.value = [{ name: 'crm' }, WORKBENCH];
});

afterEach(() => cleanup());

describe('Preferences — where a sign-in starts (objectstack#39887)', () => {
  it('offers the workbench and the last app, as one choice', () => {
    render(<PreferencesPage />);
    const group = screen.getByRole('radiogroup', { name: 'When you sign in' });
    expect(group).toBeInTheDocument();
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['The workbench', 'The app I used last']);
  });

  it('with no stored choice and a last app, "the app I used last" is checked', () => {
    render(<PreferencesPage />);
    expect(checked()).toEqual(['last_app']);
  });

  it('with no stored choice and no last app, the workbench is checked: that is where they land', () => {
    lastApp.value = null;
    render(<PreferencesPage />);
    expect(checked()).toEqual(['workbench']);
  });

  it('a stored choice is the one checked', () => {
    landing.value = 'workbench';
    render(<PreferencesPage />);
    expect(checked()).toEqual(['workbench']);
  });

  it('a pick keeps the choice through the preference the landing reads', () => {
    render(<PreferencesPage />);
    fireEvent.click(screen.getByTestId('preferences-landing-workbench'));
    expect(setLanding).toHaveBeenCalledWith('workbench');
  });

  it('is not offered to a person whose permission sets do not serve the workbench', () => {
    served.value = [{ name: 'crm' }];
    render(<PreferencesPage />);
    expect(screen.queryByTestId('preferences-landing')).toBeNull();
    // The rest of the page is still there.
    expect(screen.getByTestId('preferences-browser')).toBeInTheDocument();
  });
});
