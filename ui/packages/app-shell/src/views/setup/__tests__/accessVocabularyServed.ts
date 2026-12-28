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
import { readAccessWords, type AccessWords } from '../accessVocabularyWords.js';

/** The served vocabulary module: one `messages` record per locale. */
export type ServedVocabulary = Record<string, Record<string, string>>;

let loaded: ServedVocabulary | undefined;

/** Every exported table of the server's vocabulary module, by export name. */
export async function loadServedVocabulary(): Promise<ServedVocabulary> {
  if (loaded) return loaded;
  // The server package's source module, by relative path: app-shell does not
  // depend on the plugin. Only the test program compiles this directory.
  const mod = (await import(
    '../../../../../../../packages/plugins/plugin-security/src/translations/access-vocabulary.js'
  )) as Record<string, unknown>;
  const tables: ServedVocabulary = {};
  for (const [name, value] of Object.entries(mod)) {
    if (name.endsWith('AccessVocabularyMessages') && value && typeof value === 'object') {
      tables[name] = value as Record<string, string>;
    }
  }
  loaded = tables;
  return tables;
}

/** The served table a test locale reads: `zh-CN` for a Chinese one, `en` otherwise. */
export function servedMessagesFor(tables: ServedVocabulary, locale: string): Record<string, string> {
  const name = locale.toLowerCase().startsWith('zh') ? 'zhCNAccessVocabularyMessages' : 'enAccessVocabularyMessages';
  const table = tables[name];
  if (!table) throw new Error(`the server's vocabulary module exports no ${name}`);
  return table;
}

/**
 * The record-scope words, each served as a word no copy table could hold,
 * so a page that spells a scope itself is caught (objectstack#43150).
 */
export const SCOPES_REWORDED: Record<string, string> = {
  securityAccessValueScopeOwn: 'S1',
  securityAccessValueScopeOwnAndReports: 'S2',
  securityAccessValueScopeUnit: 'S3',
  securityAccessValueScopeUnitAndBelow: 'S4',
  securityAccessValueScopeCompany: 'S6',
  securityAccessValueScopeOrg: 'S5',
};

/** The words Setup reads in `locale` from the served bundle, read without installing an instance. */
export function servedWords(tables: ServedVocabulary, locale: string): AccessWords {
  const bundle = transformSpecTranslations({ messages: servedMessagesFor(tables, locale) });
  return readAccessWords({ languages: [locale], getResourceBundle: () => bundle });
}

/**
 * Installs an i18next instance in `locale` holding the served bundle, as the
 * console's boot load leaves it. `createI18n` registers it with react-i18next
 * (`initReactI18next`), so a page rendered with no provider above reads it.
 */
export function installServedBundle(tables: ServedVocabulary, locale: string) {
  return i18nWithServedMessages(locale, servedMessagesFor(tables, locale));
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
