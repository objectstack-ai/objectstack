/**
 * objectstack#39937 — the English catalogue is fetched on demand like the
 * others, and only by the members who need it.
 *
 * Until this card `locales/registry.ts` imported `en` statically, so the
 * English catalogue (about 74 KB gzipped) was in every console member's first
 * load, whatever their language. Now:
 *
 *   - `preloadBootstrapLocale` loads `en` for a member who boots in English, or
 *     in a language this package ships no catalogue for, and for nobody else;
 *   - `createI18n` fetches a catalogue of its fallback chain on the first
 *     lookup that misses while that catalogue is not resident, merges it
 *     without overwriting `config.resources`, once per instance;
 *   - a lookup that HITS never fetches, so a `zh-Hans` member, whose pack holds
 *     every `en` key, never fetches `en`.
 *
 * Every case takes a fresh module graph (`vi.resetModules()`), because "not
 * yet resident" is the state under test and the registry memoises for the life
 * of its module instance. ⛔ No React here, for the reason
 * `lazy-locale-catalogues-7479.test.tsx` gives.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import en from '../locales/en.js';
import zhHans from '../locales/zh-Hans.js';

async function freshI18n() {
  vi.resetModules();
  const [i18n, registry, provider] = await Promise.all([
    import('../i18n.js'),
    import('../locales/registry.js'),
    import('../provider.js'),
  ]);
  return { ...i18n, ...registry, preloadBootstrapLocale: provider.preloadBootstrapLocale };
}

/** Let every pending catalogue fetch and its store write settle. */
async function settle(loadBuiltInLocale: (code: string) => Promise<unknown>) {
  await loadBuiltInLocale('en');
  await new Promise((resolve) => setTimeout(resolve, 0));
}

const boot = (defaultLanguage: string) => ({
  config: { defaultLanguage, detectBrowserLanguage: false },
  persistLanguage: false,
});

describe('nothing is resident before anyone asks', () => {
  it('the registry starts empty, `en` included', async () => {
    const { getLoadedBuiltInLocales, isBuiltInLocaleLoaded } = await freshI18n();
    expect(getLoadedBuiltInLocales()).toEqual({});
    expect(isBuiltInLocaleLoaded('en')).toBe(false);
  });
});

describe('`preloadBootstrapLocale` loads `en` only for the members who render in it', () => {
  it('an English member: `en` is resident before the first render', async () => {
    const { preloadBootstrapLocale, getLoadedBuiltInLocales } = await freshI18n();
    await preloadBootstrapLocale(boot('en'));
    expect(Object.keys(getLoadedBuiltInLocales())).toEqual(['en']);
  });

  it('a `zh-Hans` member: their pack, and no `en`', async () => {
    const { preloadBootstrapLocale, getLoadedBuiltInLocales } = await freshI18n();
    await preloadBootstrapLocale(boot('zh-Hans'));
    expect(Object.keys(getLoadedBuiltInLocales())).toEqual(['zh-Hans']);
  });

  it('a member in a stored alias (`zh-CN`): the pack it reads as, and no `en`', async () => {
    const { preloadBootstrapLocale, getLoadedBuiltInLocales } = await freshI18n();
    await preloadBootstrapLocale(boot('zh-CN'));
    expect(Object.keys(getLoadedBuiltInLocales())).toEqual(['zh-Hans']);
  });

  it('a language this package ships no pack for: `en`, the language the interface renders in', async () => {
    const { preloadBootstrapLocale, getLoadedBuiltInLocales } = await freshI18n();
    await preloadBootstrapLocale({
      config: { defaultLanguage: 'tlh', detectBrowserLanguage: false, resources: { tlh: { app: { hello: 'nuqneH' } } } },
      persistLanguage: false,
    });
    expect(Object.keys(getLoadedBuiltInLocales())).toEqual(['en']);
  });
});

describe('a hit never fetches `en`', () => {
  it('a `zh-Hans` instance renders its own pack and leaves `en` unfetched', async () => {
    const { preloadBootstrapLocale, createI18n, isBuiltInLocaleLoaded, loadBuiltInLocale } = await freshI18n();
    await preloadBootstrapLocale(boot('zh-Hans'));
    const i18n = createI18n({ defaultLanguage: 'zh-Hans', detectBrowserLanguage: false });

    expect(i18n.t('common.save')).toBe(zhHans.common.save);
    expect(i18n.t('common.cancel')).toBe(zhHans.common.cancel);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(isBuiltInLocaleLoaded('en')).toBe(false);
    // Control: the loader itself works in this graph.
    await loadBuiltInLocale('en');
    expect(isBuiltInLocaleLoaded('en')).toBe(true);
  });

  it('a `zh-CN` instance (fallback chain `zh-Hans`, then `en`) leaves `en` unfetched too', async () => {
    const { preloadBootstrapLocale, createI18n, isBuiltInLocaleLoaded } = await freshI18n();
    await preloadBootstrapLocale(boot('zh-CN'));
    const i18n = createI18n({ defaultLanguage: 'zh-CN', detectBrowserLanguage: false });

    expect(i18n.t('common.save')).toBe(zhHans.common.save);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(isBuiltInLocaleLoaded('en')).toBe(false);
  });
});

describe('a miss fetches the fallback catalogue', () => {
  it('renders the key, fetches `en`, then renders English, and announces the write', async () => {
    const { createI18n, loadBuiltInLocale } = await freshI18n();
    const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false, warnMissingKeys: false });
    const added = vi.fn();
    i18n.store.on('added', added);

    expect(i18n.t('common.save')).toBe('common.save');
    await settle(loadBuiltInLocale);

    expect(i18n.t('common.save')).toBe(en.common.save);
    // The `added` store event is what re-renders a reader already on screen.
    expect(added.mock.calls.map((call) => call.slice(0, 2))).toEqual([['en', 'translation']]);
  });

  it('merges under the caller’s `resources`, never over them', async () => {
    const { createI18n, loadBuiltInLocale } = await freshI18n();
    const i18n = createI18n({
      defaultLanguage: 'en',
      detectBrowserLanguage: false,
      warnMissingKeys: false,
      resources: { en: { common: { save: 'Keep it' } } },
    });

    expect(i18n.t('common.save')).toBe('Keep it');
    expect(i18n.t('common.cancel')).toBe('common.cancel');
    await settle(loadBuiltInLocale);

    expect(i18n.t('common.cancel')).toBe(en.common.cancel);
    expect(i18n.t('common.save')).toBe('Keep it');
  });

  it('writes once per instance and catalogue, however many lookups miss', async () => {
    const { createI18n, loadBuiltInLocale } = await freshI18n();
    const i18n = createI18n({ defaultLanguage: 'ko', detectBrowserLanguage: false, warnMissingKeys: false });
    const write = vi.spyOn(i18n, 'addResourceBundle');

    i18n.t('common.save');
    i18n.t('common.cancel');
    i18n.t('no.such.key');
    await settle(loadBuiltInLocale);
    i18n.t('still.no.such.key');
    await settle(loadBuiltInLocale);

    expect(write.mock.calls.map((call) => call[0])).toEqual(['en']);
    expect(i18n.t('common.save')).toBe(en.common.save);
  });

  it('a convention-key probe, or another namespace, fetches nothing', async () => {
    const { createI18n, isBuiltInLocaleLoaded, I18N_PROBE_FLAG } = await freshI18n();
    const i18n = createI18n({ defaultLanguage: 'ko', detectBrowserLanguage: false, warnMissingKeys: false });

    i18n.t('objects.account.label', { [I18N_PROBE_FLAG]: true });
    i18n.t('some.key', { ns: 'studio' });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(isBuiltInLocaleLoaded('en')).toBe(false);
  });
});

describe('a fallback fetch that fails is retried by a later miss, a bounded number of times', () => {
  let warn: ReturnType<typeof vi.spyOn> | undefined;
  afterEach(() => {
    warn?.mockRestore();
    vi.doUnmock('../locales/registry.js');
  });

  /** A fresh graph whose `en` fetch rejects the first `failures` times. */
  async function freshI18nWithFlakyEn(failures: number) {
    vi.resetModules();
    const calls: string[] = [];
    vi.doMock('../locales/registry.js', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../locales/registry.js')>();
      return {
        ...actual,
        loadBuiltInLocale: (lang: string) => {
          calls.push(lang);
          if (lang === 'en' && calls.filter((code) => code === 'en').length <= failures) {
            return Promise.reject(new Error('chunk failed to download'));
          }
          return actual.loadBuiltInLocale(lang);
        },
      };
    });
    const i18n = await import('../i18n.js');
    return { ...i18n, calls };
  }

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('one rejected fetch leaves the key, warns, and the next miss fetches again and renders English', async () => {
    const { createI18n, calls } = await freshI18nWithFlakyEn(1);
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false, warnMissingKeys: false });

    expect(i18n.t('common.save')).toBe('common.save');
    await flush();
    expect(i18n.t('common.save')).toBe('common.save');
    expect(String(warn.mock.calls[0]?.[0])).toContain("Failed to load the built-in catalogue for 'en'");

    await flush();
    await flush();
    expect(i18n.t('common.save')).toBe(en.common.save);
    expect(calls).toEqual(['en', 'en']);
  });

  it('a fetch that keeps failing is asked for at most FALLBACK_FETCH_ATTEMPTS times per instance', async () => {
    const { createI18n, calls, FALLBACK_FETCH_ATTEMPTS } = await freshI18nWithFlakyEn(Number.POSITIVE_INFINITY);
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false, warnMissingKeys: false });

    for (let render = 0; render < FALLBACK_FETCH_ATTEMPTS + 3; render += 1) {
      expect(i18n.t('common.save')).toBe('common.save');
      await flush();
    }

    expect(calls).toHaveLength(FALLBACK_FETCH_ATTEMPTS);
  });
});

describe('the dev warning waits for the fetch a miss started', () => {
  let warn: ReturnType<typeof vi.spyOn> | undefined;
  afterEach(() => warn?.mockRestore());

  it('is silent for the miss that started it, and warns once for a key still missing after', async () => {
    const { createI18n, loadBuiltInLocale } = await freshI18n();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false, warnMissingKeys: true });

    i18n.t('totally.missing.key');
    expect(warn).not.toHaveBeenCalled();
    await settle(loadBuiltInLocale);

    i18n.t('totally.missing.key');
    i18n.t('totally.missing.key');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('totally.missing.key');
  });
});
