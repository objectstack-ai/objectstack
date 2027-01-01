/**
 * objectstack#32140 — the console's Home renders in the signed-in user's saved
 * language (`sys_user.locale`) on a browser that holds no language entry yet.
 *
 * The one reader that applies the column to the UI language,
 * `useSignedInUserLocale`, is mounted ONCE, in `ConnectedShellInner`. `/home`
 * and `/apps/:appName/*` sit under one pathless layout route in the console,
 * so one `ConnectedShell` instance stays mounted across the hop between them;
 * the routes below reproduce that shape. The reader sits outside the shell's
 * `key={language}` remount, so neither the hop nor a language switch reads the
 * row again.
 *
 * What is real: `ConnectedShell` and everything it mounts, `I18nProvider`, the
 * reader, the globe menu (`LocaleSwitcher`) and the router. The adapter is a
 * fake that serves the `sys_user` row and the shell's metadata reads; the
 * session is mocked as signed in. The probes stand where Home's page and an
 * app's content render and report the language they render in.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
// The source under test loads these lazily; warmed here so the first load is
// paid at import, not inside a case's clock (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { AdapterCtx, subscribeDataChanges } from '@object-ui/react';
import { I18nProvider, LOCALE_STORAGE_KEY, useObjectTranslation } from '@object-ui/i18n';

/** Mutable session the mocked `useAuth` reads at call time. */
const session = vi.hoisted(() => ({ user: null as { id: string; email: string } | null }));

/** The `sys_user` row behind the fake adapter, and every read of it. */
const userRow = vi.hoisted(() => ({ locale: null as string | null, reads: 0, readAs: [] as Array<[string, string | null]> }));

/** The fake adapter's write announcements. */
const mutations = vi.hoisted(() => ({ listeners: new Set<(event: { resource: string; id: string }) => void>() }));

const fakeAdapter = vi.hoisted(() => ({
  clearCache: () => {},
  getObjectSchema: async () => null,
  getClient: () => ({
    meta: {
      getItems: (type: string) => Promise.resolve({ type, items: [] }),
      getItem: () => Promise.resolve({ item: null }),
    },
  }),
  findOne: async (object: string, id: string) => {
    if (object !== 'sys_user') return null;
    userRow.reads += 1;
    userRow.readAs.push([id, userRow.locale]);
    return { id, locale: userRow.locale };
  },
  update: async (object: string, id: string, patch: { locale?: string | null }) => {
    userRow.locale = patch.locale ?? null;
    // As the real adapter does: announced once the server has answered.
    await new Promise((resolve) => setTimeout(resolve, 10));
    mutations.listeners.forEach((listener) => listener({ resource: object, id }));
    return { id, locale: userRow.locale };
  },
  onMutation: (listener: (event: { resource: string; id: string }) => void) => {
    mutations.listeners.add(listener);
    return () => mutations.listeners.delete(listener);
  },
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: session.user,
    session: null,
    isAuthenticated: Boolean(session.user),
    isLoading: false,
    isAuthEnabled: true,
    error: null,
  }),
  createAuthenticatedFetch: () => globalThis.fetch,
}));

// The adapter is not under test: the shell hands the fake to every
// `useAdapter()` reader through the real context.
vi.mock('../../providers/AdapterProvider', async () => {
  const { useAdapter } = await import('@object-ui/react');
  return {
    AdapterProvider: ({ children }: { children: ReactNode }) => (
      <AdapterCtx.Provider value={fakeAdapter as never}>{children}</AdapterCtx.Provider>
    ),
    useAdapter,
  };
});

// Passthrough dropdown primitives, as `userLocale-10059.test.tsx` treats them:
// the menu's open/close choreography is Radix's business.
vi.mock('@object-ui/components', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Button: (p: any) => <button {...p} />,
  DropdownMenu: (p: any) => <div>{p.children}</div>,
  DropdownMenuTrigger: (p: any) => <div>{p.children}</div>,
  DropdownMenuContent: (p: any) => <div>{p.children}</div>,
  DropdownMenuItem: ({ onClick, children }: any) => <div onClick={onClick}>{children}</div>,
}));

import { ConnectedShell } from '../ConsoleShell';
import { LocaleSwitcher } from '../../layout/LocaleSwitcher';

function HomeProbe() {
  const { language } = useObjectTranslation();
  return (
    <div>
      <span data-testid="home-language">{language}</span>
      <Link to="/apps/crm">Open CRM</Link>
      <LocaleSwitcher />
    </div>
  );
}

function AppProbe() {
  const { language } = useObjectTranslation();
  return <span data-testid="app-language">{language}</span>;
}

/** One shell over `/home` and `/apps/:appName/*`, as the console's pathless layout route mounts it. */
function consoleAt(path: string) {
  return (
    <I18nProvider>
      <MemoryRouter initialEntries={[path]}>
        <ConnectedShell>
          <Routes>
            <Route path="/home" element={<HomeProbe />} />
            <Route path="/apps/:appName/*" element={<AppProbe />} />
          </Routes>
        </ConnectedShell>
      </MemoryRouter>
    </I18nProvider>
  );
}

const renderConsoleAt = (path: string) => render(consoleAt(path));

const homeLanguage = () => screen.getByTestId('home-language').textContent;

/**
 * The offered spelling of a saved `zh-CN`: the reader answers what the
 * provider can switch to, through the platform locale table.
 */
const SIMPLIFIED_CHINESE = 'zh-Hans';

/** Let the after-first-paint read and any queued switch settle. */
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 150)); });

beforeEach(() => {
  window.localStorage.clear();
  session.user = { id: 'usr_1', email: 'u@example.com' };
  userRow.locale = null;
  userRow.reads = 0;
  userRow.readAs = [];
});

afterEach(() => {
  cleanup();
});

describe('Home renders in the saved language from an empty storage (objectstack#32140)', () => {
  it('a saved zh-CN turns Home Chinese with nothing in localStorage, and caches it on the device', async () => {
    userRow.locale = 'zh-CN';
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBeNull();

    renderConsoleAt('/home');

    await waitFor(() => expect(homeLanguage()).toBe(SIMPLIFIED_CHINESE));
    // The device slot now caches the column, so the next boot paints Chinese
    // before any read.
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe(SIMPLIFIED_CHINESE);
    expect(userRow.reads).toBe(1);
  });

  it('with no switch, the boot reads the row once and the Home -> app hop reads nothing again', async () => {
    userRow.locale = 'zh-CN';
    renderConsoleAt('/home');
    await waitFor(() => expect(homeLanguage()).toBe(SIMPLIFIED_CHINESE));
    fireEvent.click(screen.getByRole('link', { name: 'Open CRM' }));
    await waitFor(() => expect(screen.getByTestId('app-language')).toHaveTextContent(SIMPLIFIED_CHINESE));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proving that nothing more is read
    await settle();
    expect(userRow.readAs).toEqual([['usr_1', 'zh-CN']]);
  });

  it('a language switch reads the row twice in total: at boot, and after its own write', async () => {
    userRow.locale = 'zh-CN';
    renderConsoleAt('/home');
    await waitFor(() => expect(homeLanguage()).toBe(SIMPLIFIED_CHINESE));
    await settle();
    expect(userRow.reads).toBe(1);

    // A switch through the globe menu: the shell relabels under
    // `key={language}`, and the reader sits outside that remount. The one read
    // it makes is for the write the switch announces (objectstack#47411), as
    // for a save of the profile card.
    fireEvent.click(screen.getByText('Deutsch'));
    await waitFor(() => expect(homeLanguage()).toBe('de'));
    await waitFor(() => expect(userRow.reads).toBe(2));
    await settle();
    // Which two: the boot's read, and one that answers what the switch wrote.
    expect(userRow.readAs).toEqual([['usr_1', 'zh-CN'], ['usr_1', 'de']]);
    expect(homeLanguage()).toBe('de');

    // The hop: same shell, so the reader stays mounted and asks nothing.
    fireEvent.click(screen.getByRole('link', { name: 'Open CRM' }));
    await waitFor(() => expect(screen.getByTestId('app-language')).toHaveTextContent('de'));
    await settle();
    expect(userRow.reads).toBe(2);
  });

  it('PRESERVED: an explicit device choice stands when the column is unset', async () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, 'ja');
    userRow.locale = null;
    renderConsoleAt('/home');

    await waitFor(() => expect(userRow.reads).toBe(1));
    await settle();
    await waitFor(() => expect(homeLanguage()).toBe('ja'));
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('ja');
  });

  it('PRESERVED: signed out, nothing is read and the device language stands', async () => {
    session.user = null;
    window.localStorage.setItem(LOCALE_STORAGE_KEY, 'ja');
    userRow.locale = 'zh-CN';
    renderConsoleAt('/home');

    await waitFor(() => expect(homeLanguage()).toBe('ja'));
    await settle();
    expect(userRow.reads).toBe(0);
    expect(homeLanguage()).toBe('ja');
  });
});

/**
 * objectstack#47411 — the switch writes `sys_user.locale` while the shell
 * remounts everything under its language key, and the readers above that key
 * (the regional defaults every date is formatted with) read again on that
 * write. So the write is announced however long the remount takes.
 */
describe("the switch's own write reaches the readers above the language key (objectstack#47411)", () => {
  it('announces the write that settles during the remount, once', async () => {
    const written: unknown[] = [];
    const stop = subscribeDataChanges((change) => {
      if (change.objectName === 'sys_user') written.push(change);
    });
    try {
      userRow.locale = 'en';
      renderConsoleAt('/home');
      await waitFor(() => expect(userRow.reads).toBe(1));
      await waitFor(() => expect(homeLanguage()).toBe('en'));
      expect(written).toEqual([]);

      fireEvent.click(screen.getByText('Deutsch'));
      await waitFor(() => expect(written).toHaveLength(1));
      await waitFor(() => expect(homeLanguage()).toBe('de'));
      expect(userRow.locale).toBe('de');
      // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proving that the write is announced once
      await settle();
      expect(written).toHaveLength(1);
    } finally {
      stop();
    }
  });

  it("the next person signs in to their own language, and the last one's late write reads nothing for them", async () => {
    userRow.locale = 'de';
    const { rerender } = renderConsoleAt('/home');
    await waitFor(() => expect(homeLanguage()).toBe('de'));

    session.user = { id: 'usr_2', email: 'next@example.com' };
    userRow.locale = 'ja';
    rerender(consoleAt('/home'));
    await waitFor(() => expect(homeLanguage()).toBe('ja'));
    expect(userRow.readAs).toEqual([['usr_1', 'de'], ['usr_2', 'ja']]);

    act(() => mutations.listeners.forEach((listener) => listener({ resource: 'sys_user', id: 'usr_1' })));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proving that nothing more is read
    await settle();
    expect(userRow.reads).toBe(2);
    expect(homeLanguage()).toBe('ja');
  });
});
