// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Account app's Preferences page (objectstack#39902): the language this
 * account uses, on `sys_user.locale`, and this browser's theme and inbox
 * announcement switches. The profile page's language card moved here
 * (objectui#7501, objectui#11865), so the properties it pinned are pinned here:
 *
 *  1. **The offered set is the i18n provider's `offerableLanguages`**, in the
 *     fixed order, not a list of this file's own.
 *  2. **A language pick writes the data API** (`adapter.update` on `sys_user`),
 *     never better-auth's `updateUser`, which does not know the column.
 *  3. **"Use the deployment default" writes `null`**, never `''`.
 *  4. **A stored spelling (`zh-CN`) checks its table tag (`zh-Hans`)**, and a
 *     stored tag the table does not name is still shown.
 *  5. **Read-only follows the field's edit affordance**, with the reason.
 *  6. **A failed row read hides the section** rather than guess the value.
 *  7. **A pick re-reads the column once the write settles**, so picking the
 *     language the interface already runs in (no remount) still moves the
 *     check off "Use the deployment default".
 *  8. **A failed "Use the deployment default" write says so** in a toast and
 *     leaves the stored language checked.
 *  9. **"Use the deployment default" forgets this browser's cached language**
 *     (objectstack#40297): the console re-renders in the deployment language at
 *     once, no key outranks it on the next boot, and a later change of the
 *     deployment default reaches the user.
 */

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock('sonner', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown> & { toast: Record<string, unknown> }>();
  return { ...actual, toast: Object.assign(vi.fn(), actual.toast, { error: toastError }) };
});

const { user, updateUser, findOne, update, offerable, appContent, writable, language, changeLanguage } = vi.hoisted(
  () => ({
    user: { value: { id: 'usr_1', name: 'Ada', email: 'ada@example.com' } as Record<string, unknown> | null },
    updateUser: vi.fn(async () => {}),
    findOne: vi.fn<(resource: string, id: string) => Promise<unknown>>(async () => ({ id: 'usr_1' })),
    update: vi.fn<(resource: string, id: string, data: unknown) => Promise<unknown>>(async () => ({})),
    offerable: { value: ['en', 'zh-Hans', 'ar', 'ja', 'de'] as readonly string[] },
    appContent: { value: null as readonly string[] | null },
    writable: { value: true },
    language: { value: 'en' },
    changeLanguage: vi.fn(async (_code: string) => {}),
  }),
);

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: user.value, updateUser, isLoading: false }),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
    language: language.value,
    changeLanguage,
    offerableLanguages: offerable.value,
  }),
  useAppContentLanguages: () => appContent.value,
}));

/** A STABLE adapter, as the app's provider hands out. */
const ADAPTER = vi.hoisted(() => ({ findOne, update }));

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => ADAPTER,
}));

vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ isLoaded: true, checkField: () => writable.value }),
}));

const { PreferencesPage } = await import('../PreferencesPage');
const { useRegisterUnsavedEdits } = await import('@object-ui/app-shell');
const { LocalizationFetchProvider } = await import('../../../LocalizationFetchProvider');
const { __resetPreferredLocaleForTests } = await import('../../../languageSeed');
const { resolveBootstrapLanguage } = await import('@object-ui/i18n');
const { clearSharedDiscoveryCache } = await import('../../../../../../packages/data-objectstack/src/sharedDiscovery');

async function renderPage() {
  render(<PreferencesPage />);
  return screen.findByTestId('preferences-account');
}

const cell = (code: string) => screen.getByTestId(`preferences-language-${code}`);
const defaultCell = () => screen.getByTestId('preferences-language-leading');
const pressed = () =>
  [...document.querySelectorAll('[data-testid^="preferences-language-"][aria-pressed="true"]')].map((el) =>
    el.getAttribute('data-testid')!.replace('preferences-language-', ''),
  );

beforeEach(() => {
  user.value = { id: 'usr_1', name: 'Ada', email: 'ada@example.com' };
  findOne.mockReset();
  findOne.mockImplementation(async () => ({ id: 'usr_1' }));
  update.mockReset();
  update.mockImplementation(async () => ({}));
  updateUser.mockClear();
  changeLanguage.mockClear();
  toastError.mockClear();
  offerable.value = ['en', 'zh-Hans', 'ar', 'ja', 'de'];
  appContent.value = null;
  writable.value = true;
  language.value = 'en';
  vi.stubGlobal('confirm', vi.fn(() => false));
  // “Use the deployment default” asks the server what it now serves; no test
  // here reaches a real socket. Signed out by default: nothing is switched.
  __resetPreferredLocaleForTests();
  clearSharedDiscoveryCache();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ authenticated: false }) })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Preferences — this account’s language (objectstack#39902)', () => {
  it('offers the provider’s languages in the fixed order, after “Use the deployment default”', async () => {
    const section = await renderPage();
    const grid = within(section).getByTestId('preferences-language-grid');
    expect(
      within(grid)
        .getAllByRole('button')
        .map((b) => b.getAttribute('data-testid')),
    ).toEqual(['zh-Hans', 'en', 'ja', 'de', 'ar'].map((c) => `preferences-language-${c}`));
    expect(defaultCell()).toHaveTextContent('Use the deployment default');
  });

  it('an unset column checks “Use the deployment default”, and nothing else', async () => {
    await renderPage();
    expect(pressed()).toEqual(['leading']);
  });

  it('a stored zh-CN checks 简体中文', async () => {
    findOne.mockImplementation(async () => ({ id: 'usr_1', locale: 'zh-CN' }));
    await renderPage();
    await waitFor(() => expect(pressed()).toEqual(['zh-Hans']));
  });

  it('a stored tag the table does not name is shown first, and checked', async () => {
    findOne.mockImplementation(async () => ({ id: 'usr_1', locale: 'th' }));
    await renderPage();
    await waitFor(() => expect(pressed()).toEqual(['th']));
    const grid = screen.getByTestId('preferences-language-grid');
    expect(within(grid).getAllByRole('button')[0]).toBe(cell('th'));
  });

  it('a pick switches the interface and writes the data API, not better-auth', async () => {
    await renderPage();
    fireEvent.click(cell('ja'));
    await waitFor(() => expect(update).toHaveBeenCalledWith('sys_user', 'usr_1', { locale: 'ja' }));
    expect(changeLanguage).toHaveBeenCalledWith('ja');
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('“Use the deployment default” writes null, not an empty tag', async () => {
    findOne.mockImplementation(async () => ({ id: 'usr_1', locale: 'de' }));
    await renderPage();
    await waitFor(() => expect(pressed()).toEqual(['de']));
    fireEvent.click(defaultCell());
    await waitFor(() => expect(update).toHaveBeenCalledWith('sys_user', 'usr_1', { locale: null }));
    await waitFor(() => expect(pressed()).toEqual(['leading']));
  });

  it('picking the language already in use, with the column unset, checks it once the write settles', async () => {
    // A stateful row: the page must read back what it wrote, not assume it.
    let stored: string | null = null;
    findOne.mockImplementation(async () => ({ id: 'usr_1', locale: stored }));
    update.mockImplementation(async (_r, _id, data) => {
      stored = (data as { locale: string | null }).locale;
      return {};
    });
    await renderPage();
    expect(pressed()).toEqual(['leading']);
    // `en` is the interface language: the console does not remount the page.
    fireEvent.click(cell('en'));
    await waitFor(() => expect(update).toHaveBeenCalledWith('sys_user', 'usr_1', { locale: 'en' }));
    await waitFor(() => expect(pressed()).toEqual(['en']));
  });

  it('a pick whose write fails leaves the stored value checked', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    update.mockImplementation(async () => {
      throw new Error('403 Forbidden');
    });
    await renderPage();
    fireEvent.click(cell('en'));
    await waitFor(() => expect(update).toHaveBeenCalled());
    await waitFor(() => expect(findOne).toHaveBeenCalledTimes(2));
    expect(pressed()).toEqual(['leading']);
    warn.mockRestore();
  });

  it('a failed “Use the deployment default” write shows an error toast and keeps the language checked', async () => {
    findOne.mockImplementation(async () => ({ id: 'usr_1', locale: 'de' }));
    update.mockImplementation(async () => {
      throw new Error('locale is read-only');
    });
    await renderPage();
    await waitFor(() => expect(pressed()).toEqual(['de']));
    fireEvent.click(defaultCell());
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(toastError).toHaveBeenCalledWith('Failed to save', { description: 'locale is read-only' });
    expect(pressed()).toEqual(['de']);
    await waitFor(() => expect(defaultCell()).not.toBeDisabled());
  });

  it('with unsaved edits elsewhere a pick asks first; Cancel writes nothing', async () => {
    function Dirty() {
      useRegisterUnsavedEdits(true, 'Leave?');
      return null;
    }
    render(<Dirty />);
    await renderPage();
    fireEvent.click(cell('ja'));
    fireEvent.click(defaultCell());
    expect(window.confirm).toHaveBeenCalledTimes(2);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(update).not.toHaveBeenCalled();
    expect(changeLanguage).not.toHaveBeenCalled();
  });

  it('read-only when the column is not the person’s to edit, with the reason', async () => {
    writable.value = false;
    await renderPage();
    expect(cell('ja')).toBeDisabled();
    expect(defaultCell()).toBeDisabled();
    expect(screen.getByTestId('preferences-language-read-only')).toHaveTextContent(
      'Your administrator manages the language for your account.',
    );
  });

  it('marks languages the app content is not translated into, with one hint line', async () => {
    appContent.value = ['en', 'zh-Hans'];
    await renderPage();
    expect(screen.getByTestId('preferences-language-ja-default-mark')).toBeInTheDocument();
    expect(screen.queryByTestId('preferences-language-en-default-mark')).toBeNull();
    expect(screen.getAllByTestId('preferences-language-app-content-default')).toHaveLength(1);
  });

  it('hides the section when the row cannot be read; this browser’s section stays', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    findOne.mockImplementation(async () => {
      throw new Error('403');
    });
    render(<PreferencesPage />);
    await screen.findByTestId('preferences-browser');
    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(screen.queryByTestId('preferences-account')).toBeNull();
    warn.mockRestore();
  });
});

describe('Preferences — this browser (objectstack#39902)', () => {
  it('carries the theme choice and both announcement switches', async () => {
    render(<PreferencesPage />);
    const section = await screen.findByTestId('preferences-browser');
    for (const theme of ['light', 'dark', 'system']) {
      expect(within(section).getByTestId(`preferences-theme-${theme}`)).toBeInTheDocument();
    }
    expect(within(section).getByTestId('notification-toast-toggle')).toBeInTheDocument();
    expect(within(section).getByTestId('notification-desktop-toggle')).toBeInTheDocument();
  });
});

describe('Preferences — “Use the deployment default” forgets this browser’s cached language (objectstack#40297)', () => {
  /** The three keys the console caches a language under, as the card measured them. */
  const CHOICE = 'objectui-locale';
  const SEED = 'objectui-locale-seed';
  const BOOT = 'os:boot:lang';
  const DISCOVERY = '/api/v1/discovery';

  /**
   * A server whose deployment language is `deployment.value`. `/auth/me/localization`
   * answers by its rungs: the user's own `sys_user.locale`, else a stated
   * `Accept-Language`, else the deployment default. Discovery lists the
   * deployment language alone, so the browser's (`en-US`) is not stated.
   */
  const deployment = { value: 'zh-Hans' };
  let column: string | null = 'en';

  function fakeServer() {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith(DISCOVERY)) {
        const data = { locale: { default: deployment.value, supported: [deployment.value], timezone: 'UTC' } };
        return { ok: true, status: 200, json: async () => ({ success: true, data }) };
      }
      const stated = (init?.headers as Record<string, string> | undefined)?.['Accept-Language'];
      const locale = column ?? stated ?? deployment.value;
      return { ok: true, status: 200, json: async () => ({ authenticated: true, locale }) };
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  beforeEach(() => {
    window.localStorage.clear();
    deployment.value = 'zh-Hans';
    // The owner picked English once: the column and all three caches say `en`.
    column = 'en';
    window.localStorage.setItem(CHOICE, 'en');
    window.localStorage.setItem(SEED, 'en');
    window.localStorage.setItem(BOOT, 'en');
    findOne.mockImplementation(async () => ({ id: 'usr_1', locale: column }));
    update.mockImplementation(async (_r, _id, data) => {
      column = (data as { locale: string | null }).locale;
      return {};
    });
    // The provider's `languageChanged` choke point: every switch is persisted.
    changeLanguage.mockImplementation(async (code: string) => {
      language.value = code;
      window.localStorage.setItem(CHOICE, code);
    });
    fakeServer();
  });

  afterEach(() => {
    window.localStorage.clear();
    changeLanguage.mockReset();
  });

  async function chooseDeploymentDefault() {
    await renderPage();
    await waitFor(() => expect(pressed()).toEqual(['en']));
    fireEvent.click(defaultCell());
    await waitFor(() => expect(update).toHaveBeenCalledWith('sys_user', 'usr_1', { locale: null }));
    await waitFor(() => expect(defaultCell()).not.toBeDisabled());
  }

  it('re-renders in the deployment language at once and leaves no cached personal language behind', async () => {
    await chooseDeploymentDefault();
    await waitFor(() => expect(changeLanguage).toHaveBeenCalledWith('zh-Hans'));
    expect(pressed()).toEqual(['leading']);
    expect(window.localStorage.getItem(CHOICE)).toBeNull();
    expect(window.localStorage.getItem(BOOT)).toBeNull();
    // The seed holds the server's fresh answer, which is what the next boot reads.
    expect(window.localStorage.getItem(SEED)).toBe('zh-Hans');
    expect(resolveBootstrapLanguage({ hasLoader: true })).toBe('zh-Hans');
  });

  it('a user with no personal language follows a later change of the deployment default', async () => {
    await chooseDeploymentDefault();
    cleanup();
    // The administrator moves the deployment to Japanese; on the next boot the
    // console's every-boot localization read revalidates the seed.
    deployment.value = 'ja';
    render(
      <LocalizationFetchProvider endpoint="/api/v1/auth/me/localization">
        <span />
      </LocalizationFetchProvider>,
    );
    await waitFor(() => expect(window.localStorage.getItem(SEED)).toBe('ja'));
    expect(resolveBootstrapLanguage({ hasLoader: true })).toBe('ja');
  });

  it('a failed write keeps the cached language, so nothing moves', async () => {
    update.mockImplementation(async () => {
      throw new Error('locale is read-only');
    });
    await chooseDeploymentDefault();
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(changeLanguage).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(CHOICE)).toBe('en');
    expect(window.localStorage.getItem(SEED)).toBe('en');
    expect(window.localStorage.getItem(BOOT)).toBe('en');
  });
});
