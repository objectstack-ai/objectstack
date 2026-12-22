// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Test support: the server's access vocabulary, as the console receives it.
 *
 * The tables are `@objectstack/plugin-security`'s own
 * (`src/translations/access-vocabulary.ts`), loaded from its source, so a test
 * here reads the words the server serves, never a copy of them. The bundle is
 * built the way the console's loader builds it (`transformSpecTranslations`
 * over a `messages` group), and installed into a real i18next instance.
 */

import { createI18n, transformSpecTranslations } from '@object-ui/i18n';

/** The served vocabulary module: one `messages` record per locale. */
export type ServedVocabulary = Record<string, Record<string, string>>;

const VOCABULARY_SOURCE = new URL(
  '../../../../../../packages/plugins/plugin-security/src/translations/access-vocabulary.ts',
  import.meta.url,
);

/** Every exported table of the server's vocabulary module, by export name. */
export async function loadServedVocabulary(): Promise<ServedVocabulary> {
  const mod = (await import(/* @vite-ignore */ VOCABULARY_SOURCE.href)) as Record<string, unknown>;
  const tables: ServedVocabulary = {};
  for (const [name, value] of Object.entries(mod)) {
    if (name.endsWith('AccessVocabularyMessages') && value && typeof value === 'object') {
      tables[name] = value as Record<string, string>;
    }
  }
  return tables;
}

/**
 * An i18next instance in `language` holding the served bundle `messages`, as
 * the console's boot load leaves it; `messages` omitted = no bundle loaded.
 */
export function i18nWithServedMessages(language: string, messages?: Record<string, string>) {
  return createI18n({
    defaultLanguage: language,
    detectBrowserLanguage: false,
    resources: messages ? { [language]: transformSpecTranslations({ messages }) } : {},
  });
}
