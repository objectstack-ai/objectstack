/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The settings label convention: one lookup of
 * `<ns>.settings.<namespace>.<suffix>` in whichever loaded translation pack
 * carries a `settings` branch, else the literal the manifest authors.
 *
 * ONE rule, every reader: the settings pages (`useSettingsLabel` in the
 * console), the audit browser's settings words, and the `setting-ref` cell
 * face (objectstack#41947) name a setting by it, so a setting reads the same
 * on its settings page and wherever a row about it is listed. A leaf module
 * with no runtime imports, so exporting it from the package entry adds no
 * module to anyone's graph.
 */

/** The i18next surface the lookup reads (the shape `useObjectTranslation().i18n` has). */
export interface SettingsTextI18n {
  language?: string;
  getResourceBundle?: (lng: string, ns: string) => unknown;
  exists: (key: string) => boolean;
}

/** The translate function the lookup calls (the shape `useObjectTranslation().t` has). */
export type SettingsTextT = (key: string, options?: { defaultValue?: string }) => unknown;

/** Top-level i18next namespaces never treated as a settings pack. */
export const SETTINGS_TEXT_BUILTIN_ROOTS: ReadonlySet<string> = new Set([
  'common',
  'validation',
  'errors',
  'system',
  'auth',
]);

/**
 * One convention lookup, `<ns>.settings.<namespace>.<suffix>`: the translated
 * string from any pack that has it, else `fallback`.
 */
export function resolveSettingsText(
  i18n: SettingsTextI18n | null | undefined,
  t: SettingsTextT,
  namespace: string,
  suffix: string,
  fallback: string | undefined,
): string | undefined {
  if (!namespace) return fallback;
  try {
    if (!i18n || typeof i18n.getResourceBundle !== 'function') return fallback;
    const bundle = i18n.getResourceBundle(i18n.language || 'en', 'translation') as
      | Record<string, unknown>
      | undefined;
    if (!bundle) return fallback;
    const packs = Object.keys(bundle).filter(
      (key) =>
        !SETTINGS_TEXT_BUILTIN_ROOTS.has(key) &&
        bundle[key] &&
        typeof bundle[key] === 'object' &&
        (bundle[key] as Record<string, unknown>).settings,
    );
    for (const ns of packs) {
      const key = `${ns}.settings.${namespace}.${suffix}`;
      // objectui#11801 — a probe is a CONVENTION lookup, so a miss is the
      // design working (the manifest literal renders), not a missing string.
      // Ask i18next whether the key exists first: `exists()` never reaches the
      // dev missing-key handler, while a `t()` miss logs one "Missing
      // translation" warning per key. Discovery admits built-in groups whose
      // `settings` member is a menu label (`workspace`, `sidebar`, `user`) or
      // another page's strings (`organization`), and the server translates
      // `label`/`help` but not every option, so most probes here miss on
      // purpose. `useObjectLabel` excludes its own convention probes the same way.
      if (!i18n.exists(key)) continue;
      const translated = t(key, { defaultValue: '' });
      if (typeof translated === 'string' && translated !== '' && translated !== key) return translated;
    }
  } catch {
    // Graceful degradation when the i18n provider is unavailable.
  }
  return fallback;
}
