/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43135 — `503 SERVICE_UNAVAILABLE` on a sign-in (the server could
 * not reach its database) had no entry in the map both login pages pass, so
 * the form showed the server's English sentence in every language.
 *
 * The map is driven through the REAL catalogues, so the pin is the line a
 * person reads.
 */

import { describe, it, expect } from 'vitest';
import { createI18n, loadBuiltInLocale, type TranslateFn } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { signInRefusalMessages } from '../signInRefusalMessages';

async function translatorFor(language: 'en' | 'zh'): Promise<TranslateFn> {
  expect(await loadBuiltInLocale(language)).not.toBeNull();
  const i18n = createI18n({ defaultLanguage: language, detectBrowserLanguage: false, warnMissingKeys: false });
  await i18n.changeLanguage(language);
  return ((key: string, opts?: Record<string, unknown>) => String(i18n.t(key, opts))) as TranslateFn;
}

describe('signInRefusalMessages — a sign-in the server could not answer (objectstack#43135)', () => {
  it.each([['en', 'en'], ['zh', 'zh-Hans']] as const)(
    'SERVICE_UNAVAILABLE reads the pack sentence in %s',
    async (language, pack) => {
      const shown = signInRefusalMessages(await translatorFor(language)).SERVICE_UNAVAILABLE;
      expect(shown).toBeTruthy();
      expect(shown).toBe(builtInLocales[pack].auth.login.errors.serviceUnavailable);
    },
  );

  it.each(Object.entries(builtInLocales))('%s has a sentence of its own', (code, pack) => {
    const text = pack.auth.login.errors.serviceUnavailable;
    expect(text).toBeTruthy();
    if (code !== 'en') expect(text).not.toBe(builtInLocales.en.auth.login.errors.serviceUnavailable);
  });
});
