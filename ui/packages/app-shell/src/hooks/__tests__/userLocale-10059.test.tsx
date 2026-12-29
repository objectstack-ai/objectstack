/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A signed-in user's language has ONE source of truth: `sys_user.locale`
 * (objectui#10059, ruling batch #193 item 5 letter C on objectui#10051).
 *
 * Every assertion here is one of the card's acceptance pins, and each is
 * written against the OBSERVABLE it names rather than against the call that
 * implements it:
 *
 *   - the language the provider is actually in (`useObjectTranslation`'s
 *     `language`, which is what every consumer renders from), and
 *   - what the column holds afterwards, read back off the adapter the profile
 *     page writes through — never `update` having been called, which a writer
 *     that wrote the wrong value would also satisfy.
 *
 * The device slot is asserted where the ruling demotes it: as a CACHE that the
 * column overwrites, never as a second setting.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { I18nProvider, LOCALE_STORAGE_KEY, useObjectTranslation } from '@object-ui/i18n';
import { notifyDataChanged } from '@object-ui/react';
import { toast } from 'sonner';

/** Mutable session/adapter the mocked hooks read at call time. */
const session = vi.hoisted(() => ({
  user: null as { id: string } | null,
  adapter: null as unknown,
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: session.user,
    isAuthenticated: Boolean(session.user),
    isLoading: false,
  }),
}));

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => session.adapter,
}));

// Passthrough dropdown primitives — the open/close choreography is Radix's
// business, exactly as `LocaleSwitcher.persistence.test.tsx` treats it.
vi.mock('@object-ui/components', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Button: (p: any) => <button {...p} />,
  DropdownMenu: (p: any) => <div>{p.children}</div>,
  DropdownMenuTrigger: (p: any) => <div>{p.children}</div>,
  DropdownMenuContent: (p: any) => <div>{p.children}</div>,
  DropdownMenuItem: ({ onClick, children }: any) => <div onClick={onClick}>{children}</div>,
}));
vi.mock('lucide-react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Globe: () => <span />,
}));

// The hook's module graph reaches this one through a dynamic import; loaded here,
// its first load is paid at collection and never inside a case's clock.
import '@objectstack/formula/eval-permissions';
import { LocaleSwitcher, localeLabel } from '../../layout/LocaleSwitcher';
import { useSignedInUserLocale, pickRenderableLocale } from '../useUserLocale';

/**
 * The `sys_user` row, behind the two adapter methods both writers use. `update`
 * mutates it, so a test can ask what the COLUMN says rather than what the
 * writer was called with.
 */
function fakeUserAdapter(locale: string | null, opts: { failWrites?: boolean } = {}) {
  const row: { id: string; locale: string | null } = { id: 'usr_1', locale };
  return {
    row,
    findOne: vi.fn(async () => ({ ...row })),
    update: vi.fn(async (_object: string, _id: string, patch: { locale?: string | null }) => {
      if (opts.failWrites) throw new Error('403 field is not writable');
      row.locale = patch.locale ?? null;
      return { ...row };
    }),
  };
}

/** The UI's own answer to "what language am I in", plus the shell's reader. */
function Probe() {
  useSignedInUserLocale();
  const { language } = useObjectTranslation();
  return <span data-testid="language">{language}</span>;
}

function mount() {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <Probe />
      <LocaleSwitcher />
    </I18nProvider>,
  );
}

const shownLanguage = () => screen.getByTestId('language').textContent;

/**
 * Resolves once the column has been read AND the shell has acted on the answer.
 * `findOne` having been CALLED says neither: the answer lands later, and until
 * then a check that nothing moved holds for a reader that would move it, and a
 * click races an answer that is free to take the switch back.
 */
async function columnApplied(adapter: ReturnType<typeof fakeUserAdapter>) {
  await waitFor(() => expect(adapter.findOne).toHaveBeenCalled());
  await act(async () => {
    await Promise.all(adapter.findOne.mock.results.map((read) => read.value));
  });
}

beforeEach(() => {
  window.localStorage.clear();
  session.user = null;
  session.adapter = null;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the signed-in user’s language comes from `sys_user.locale`', () => {
  it('seeds the UI from the column, over a device value that says otherwise', async () => {
    // The device remembers `en` from before; the account says `ja`.
    window.localStorage.setItem(LOCALE_STORAGE_KEY, 'en');
    const adapter = fakeUserAdapter('ja');
    session.user = { id: 'usr_1' };
    session.adapter = adapter;

    mount();

    await waitFor(() => expect(shownLanguage()).toBe('ja'));
    // …and the device slot is now a CACHE of the column, so the next boot
    // paints `ja` without waiting for the row.
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('ja');
  });

  it('leaves the device value alone when the column is unset', async () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, 'zh');
    const adapter = fakeUserAdapter(null);
    session.user = { id: 'usr_1' };
    session.adapter = adapter;

    mount();

    await columnApplied(adapter);
    // An unset column states nothing about this user, so the device choice
    // keeps deciding — and keeps deciding it stays `zh`.
    expect(shownLanguage()).toBe('zh');
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('zh');
  });

  it('follows the column when the profile page writes it, with no reload', async () => {
    const adapter = fakeUserAdapter(null);
    session.user = { id: 'usr_1' };
    session.adapter = adapter;

    mount();
    await columnApplied(adapter);
    expect(shownLanguage()).toBe('en');

    // What the profile page's language card does: write the column through the
    // adapter. Every adapter write reaches the invalidation bus in the console
    // (`useMutationInvalidationBridge`); here the bus is driven directly so the
    // pin covers this reader, not the bridge.
    adapter.row.locale = 'de';
    act(() => notifyDataChanged({ objectName: 'sys_user', recordId: 'usr_1' }));

    await waitFor(() => expect(shownLanguage()).toBe('de'));
  });
});

describe('the globe writes the column', () => {
  it('stores the switch on the server and shows it', async () => {
    const adapter = fakeUserAdapter(null);
    session.user = { id: 'usr_1' };
    session.adapter = adapter;

    mount();
    await columnApplied(adapter);

    fireEvent.click(screen.getByText('Deutsch'));

    await waitFor(() => expect(shownLanguage()).toBe('de'));
    // The column — not the call — is the thing the profile page reads back.
    await waitFor(() => expect(adapter.row.locale).toBe('de'));
  });

  it('reports a failed write loudly and leaves the switch standing', async () => {
    const errors = vi.spyOn(toast, 'error').mockImplementation(() => '' as never);
    const adapter = fakeUserAdapter('en', { failWrites: true });
    session.user = { id: 'usr_1' };
    session.adapter = adapter;

    mount();
    await columnApplied(adapter);

    fireEvent.click(screen.getByText('Deutsch'));

    // Loud: the user is told. ⛔ Never a silent no-op.
    await waitFor(() => expect(errors).toHaveBeenCalled());
    // And the local switch stands — the column is what did not move. The toast
    // says nothing about what is on screen yet, so wait for the switch there…
    await waitFor(() => expect(shownLanguage()).toBe('de'));
    // …then let everything the failure set off run out, and read again: the wait
    // alone would pass on the moment before a roll-back.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(shownLanguage()).toBe('de');
    // The device slot is written at the switch itself, so a roll-back shows here
    // even while the screen still lags behind it.
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('de');
    expect(adapter.row.locale).toBe('en');

    // "…until the next successful read": the column is still the decider, so
    // the next read of it takes the UI back. The read answers what it answered
    // the first time, which is precisely the case a value-diff would swallow.
    act(() => notifyDataChanged({ objectName: 'sys_user', recordId: 'usr_1' }));
    await waitFor(() => expect(shownLanguage()).toBe('en'));
  });

  it('stays device-only for a visitor with no `sys_user` row', async () => {
    const adapter = fakeUserAdapter(null);
    // Signed out: an adapter exists (the console mounts one before sign-in),
    // there is simply nobody to write for.
    session.user = null;
    session.adapter = adapter;

    mount();

    // The menu offers the platform locale table's tags (objectstack#30511).
    fireEvent.click(screen.getByText(localeLabel('zh-Hans')));

    await waitFor(() => expect(shownLanguage()).toBe('zh-Hans'));
    expect(adapter.update).not.toHaveBeenCalled();
    expect(adapter.findOne).not.toHaveBeenCalled();
    // The device slot is this visitor's own setting, exactly as before.
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('zh-Hans');
  });
});

describe('pickRenderableLocale', () => {
  const offerable = ['en', 'zh', 'ja', 'pt-BR'];

  it('takes the exact tag when the deployment offers it', () => {
    expect(pickRenderableLocale('pt-BR', offerable)).toBe('pt-BR');
  });

  it('falls back to the base language for a region tag', () => {
    // The column holds full BCP-47 (`zh-CN`); the packs are keyed by language.
    expect(pickRenderableLocale('zh-CN', offerable)).toBe('zh');
  });

  it('refuses a tag nothing can render, rather than painting the fallback', () => {
    expect(pickRenderableLocale('th', offerable)).toBeNull();
  });

  it('waits while the deployment’s locale list is still in flight', () => {
    expect(pickRenderableLocale('ja', null)).toBeNull();
  });
});

/**
 * The console resolves a stored tag on the platform's one locale ladder,
 * `resolveLocaleAmong` (exact → case → platform table language → base
 * language → variant), the server's `resolveLocale` order, so a legacy
 * mis-cased row and a tag the deployment offers only as a variant no longer
 * render English.
 */
/**
 * objectstack#30511: before the base-language step, the platform locale
 * table's reading. A row stored as `zh-TW` is Traditional, and the first `zh`
 * variant a list offers is not necessarily so.
 */
describe('pickRenderableLocale reads a stored tag as the platform locale table does', () => {
  // The renderer's own list when no deployment list is wired: the table's tags.
  const builtIn = ['en', 'zh-Hans', 'zh-Hant', 'es', 'ar', 'fr', 'pt-BR', 'ru', 'de', 'ja', 'ko'];

  it('renders a Traditional row Traditional, whichever spelling it was stored in', () => {
    for (const stored of ['zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant', 'zh-Hant-TW', 'ZH-tw']) {
      expect(pickRenderableLocale(stored, builtIn), stored).toBe('zh-Hant');
    }
  });

  it('renders a Simplified row Simplified', () => {
    for (const stored of ['zh', 'zh-CN', 'zh-SG', 'zh-Hans', 'zh-Hans-CN']) {
      expect(pickRenderableLocale(stored, builtIn), stored).toBe('zh-Hans');
    }
  });

  it('reads the old `pt` code as the pt-BR pack', () => {
    expect(pickRenderableLocale('pt', builtIn)).toBe('pt-BR');
  });

  it('finds the same language under a deployment\'s own spelling of it', () => {
    expect(pickRenderableLocale('zh-HK', ['en', 'zh-CN', 'zh-TW'])).toBe('zh-TW');
    expect(pickRenderableLocale('zh', ['en', 'zh-TW', 'zh-CN'])).toBe('zh-CN');
  });

  it('CONTROL: a deployment that offers no Traditional spelling falls through to the base language order', () => {
    expect(pickRenderableLocale('zh-TW', ['en', 'zh-CN'])).toBe('zh-CN');
  });
});

describe('pickRenderableLocale follows the server resolveLocale order', () => {
  // What a deployment's locale endpoint answers: full BCP-47 tags.
  const served = ['en', 'zh-CN', 'ja-JP'];

  it('folds case to the offered spelling (a legacy mis-cased row)', () => {
    expect(pickRenderableLocale('zh-cn', served)).toBe('zh-CN');
    expect(pickRenderableLocale('ZH-CN', served)).toBe('zh-CN');
  });

  it('expands a bare language to the offered variant', () => {
    expect(pickRenderableLocale('zh', served)).toBe('zh-CN');
    expect(pickRenderableLocale('ja', served)).toBe('ja-JP');
  });

  it('reaches the offered variant through a script-tagged tag', () => {
    expect(pickRenderableLocale('zh-Hans-CN', served)).toBe('zh-CN');
  });

  it('falls back to the base language for an unoffered region', () => {
    expect(pickRenderableLocale('en-GB', served)).toBe('en');
    expect(pickRenderableLocale('EN-gb', served)).toBe('en');
  });

  it('prefers the base language over a sibling variant', () => {
    expect(pickRenderableLocale('pt-PT', ['en', 'pt', 'pt-BR'])).toBe('pt');
  });

  it('takes the first offered variant when several share a base', () => {
    expect(pickRenderableLocale('es', ['en', 'es-MX', 'es-AR'])).toBe('es-MX');
  });

  it('takes the variant the platform locale table reads as the language before the first variant', () => {
    // `es-ES` is a read alias of the table's `es`, so the table step answers
    // it ahead of the variant step, as the server's ladder does.
    expect(pickRenderableLocale('es', ['en', 'es-MX', 'es-ES'])).toBe('es-ES');
  });

  it('still matches nothing for a language nobody offers', () => {
    expect(pickRenderableLocale('th-TH', served)).toBeNull();
    expect(pickRenderableLocale('xx-YY', served)).toBeNull();
    expect(pickRenderableLocale('zh', [])).toBeNull();
  });

  it('renders the offered variant for a bare column, end to end', async () => {
    const adapter = fakeUserAdapter('zh');
    session.user = { id: 'usr_1' };
    session.adapter = adapter;

    render(
      <I18nProvider
        config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}
        loadLocales={async () => ['en', 'zh-CN']}
      >
        <Probe />
      </I18nProvider>,
    );

    // The offered entry is the platform locale table tag since objectstack#30514.
    await waitFor(() => expect(shownLanguage()).toBe('zh-Hans'));
  });
});
