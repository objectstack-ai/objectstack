/**
 * objectstack#46634 — the console loader names the deployment's source
 * language beside the active language's bundle, so its readers see a label an
 * installed package's owner changed, and every other language keeps the
 * package's translation.
 *
 * Driven through the real loader and the real lookup: the bundle and
 * `/i18n/locales` are served by URL, the definition is recorded the way
 * `AdapterProvider` records it.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createI18n, I18nProvider, recordServedObjects, useObjectLabel } from '@object-ui/i18n';
import { TokenStorage } from '@object-ui/auth';
import { loadLanguage } from './loadLanguage';
import { publishAuthState } from './i18nSession';
import { __resetLocalesRead } from './localesRead';

const SHIPPED: Record<string, string> = { en: 'Email', 'zh-CN': '邮箱' };

/** `/i18n/locales` answers `locales` (a 500 for `null`); every language ships its translation of the field. */
function serve(locales: Record<string, unknown> | null) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/v1/i18n/locales')) {
        return locales
          ? new Response(JSON.stringify({ success: true, data: locales }), { status: 200 })
          : new Response('{}', { status: 500 });
      }
      const locale = /\/translations\/([^/?]+)$/.exec(url)?.[1] ?? '';
      const translations = { objects: { contact: { fields: { email: { label: SHIPPED[locale] } } } } };
      return new Response(JSON.stringify({ success: true, data: { locale, translations } }), { status: 200 });
    }),
  );
}

/** What a reader in `lang` sees for a field the server serves as `served`. */
async function readerSees(lang: string, served: string) {
  const instance = createI18n({ defaultLanguage: lang, detectBrowserLanguage: false });
  instance.addResourceBundle(lang, 'translation', await loadLanguage(lang), true, true);
  recordServedObjects(instance, lang, [{ name: 'contact', fields: { email: { type: 'email', label: served } } }]);
  const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider instance={instance}>{children}</I18nProvider>;
  const { result } = renderHook(() => useObjectLabel(), { wrapper });
  return result.current.fieldLabel('contact', 'email', served);
}

const LOCALES = [{ code: 'en', label: 'en', isDefault: true }, { code: 'zh-CN', label: 'zh-CN', isDefault: false }];

beforeEach(() => {
  publishAuthState({ isAuthenticated: true, isLoading: false });
});

afterEach(() => {
  // One /i18n/locales read per page load: each case is its own page load.
  __resetLocalesRead();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  TokenStorage.clear();
});

describe('loadLanguage names the source language (objectstack#46634)', () => {
  it.each([
    ['with a declared fallback chain', { locales: LOCALES, sourceLocale: 'en', fallbackChain: ['zh-CN'] }],
    ['with no declared fallback chain', { locales: LOCALES, sourceLocale: 'en' }],
  ])('%s, a changed label is read in the source language only', async (_name, locales) => {
    serve(locales);
    expect(await readerSees('en', 'Work email')).toBe('Work email');
    expect(await readerSees('zh-CN', 'Work email')).toBe('邮箱');
  });

  it('follows a deployment whose source language is Chinese', async () => {
    serve({ locales: LOCALES, sourceLocale: 'zh-CN' });
    expect(await readerSees('zh-CN', '工作邮箱')).toBe('工作邮箱');
    expect(await readerSees('en', '工作邮箱')).toBe('Email');
  });

  it.each([
    ['names none', { locales: LOCALES }],
    ['cannot be read', null],
  ])('keeps the translation when the server %s', async (_name, locales) => {
    serve(locales);
    expect(await readerSees('en', 'Work email')).toBe('Email');
  });
});
