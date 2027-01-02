// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { normalizeSupportedLocales, platformLocaleTagOf, resolveLocaleAmong } from '@objectstack/spec/system';

/**
 * The key a locale's bundle is held under: the platform locale table's tag
 * for any code the table knows (ruling F of #29349: `zh-Hans` is the write
 * tag, `zh-CN` a read alias), the code itself otherwise. The same fold
 * `FileI18nAdapter` in `@objectstack/service-i18n` applies, so both providers
 * of the slot hold one bundle per language: a platform plugin's `zh-CN`
 * strings and a package's `zh-Hans` strings answer a `zh-CN` reader and a
 * `zh-Hans` reader alike.
 */
function bundleKey(locale: string): string {
  return platformLocaleTagOf(locale) ?? locale;
}

/**
 * Recursively merge `source` into `target`. Nested plain objects are merged
 * rather than replaced, so multiple plugins can each contribute their own
 * slice of a locale's translations (e.g. `{objects: {account: ...}}` and
 * `{objects: {task: ...}}`) without clobbering one another.
 * Exported for the authored-translation sync (#2591).
 */
export function deepMerge(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...target };
  for (const key of Object.keys(source)) {
    const tVal = target[key];
    const sVal = source[key];
    if (
      tVal && sVal
      && typeof tVal === 'object' && !Array.isArray(tVal)
      && typeof sVal === 'object' && !Array.isArray(sVal)
    ) {
      result[key] = deepMerge(
        tVal as Record<string, unknown>,
        sVal as Record<string, unknown>,
      );
    } else {
      result[key] = sVal;
    }
  }
  return result;
}

/**
 * Resolve a locale code against available locales with fallback.
 *
 * This is `resolveLocaleAmong` from `@objectstack/spec/system`, the one
 * locale-matching ladder the spec's `resolveBundleLocale` also runs, so the
 * two resolvers cannot answer differently. Fallback chain:
 *   1. Exact match (e.g. `zh-CN` → `zh-CN`)
 *   2. Case-insensitive match (e.g. `zh-cn` → `zh-CN`)
 *   3. The same platform table language, through the table's read aliases
 *      (e.g. `zh-TW` / `zh-HK` → `zh-Hant`, `zh` → `zh-CN`, `ja` → `ja-JP`)
 *   4. Base language match (e.g. `zh-CN` → `zh`)
 *   5. Variant expansion (e.g. `es-MX` → `es-ES`)
 *
 * Returns the matched locale code, or `undefined` when no match is found.
 */
export function resolveLocale(requestedLocale: string, availableLocales: string[]): string | undefined {
  return resolveLocaleAmong(requestedLocale, availableLocales);
}

/**
 * The offered locale a requested one means, or `undefined`: the ONE matcher
 * for "is this locale offered here, and as which code", where the offered
 * codes are a deployment's locale list (`II18nService.getLocales()`).
 *
 * Setup's default language (`localization.locale`) accepts a value through
 * it, and the IdP locale claim (`plugin-auth`'s `resolveIdpLocale`) closes a
 * claimed locale through it, so a language one door takes the other takes
 * too.
 *
 * It is {@link resolveLocale}, which is `resolveLocaleAmong` from
 * `@objectstack/spec/system`: exact, case-insensitive, the same platform
 * locale table language (`platformLocaleTagOf`, through the table's read
 * aliases, so `zh-TW` is `zh-Hant` and never `zh-Hans`, and `en-US` is
 * `en`), then base language and variant (`fr-FR` is an offered `fr`, `fr` an
 * offered `fr-FR`). Kept as its own name for the doors that ask the
 * offered-locale question; the ladder is the one every locale resolver runs.
 */
export function resolveOfferedLocale(requested: string, offered: readonly string[]): string | undefined {
  return resolveLocaleAmong(requested, offered);
}

/**
 * In-memory i18n service fallback.
 *
 * Implements the II18nService contract with basic translate/load/getLocales
 * operations.  Used by ObjectKernel as an automatic fallback when no real
 * i18n plugin (e.g. I18nServicePlugin) is registered.
 *
 * Supports runtime translation loading, locale management, and
 * locale code fallback (e.g. `zh` → `zh-CN`).
 * Does not load files from disk — operates purely in-memory.
 */
export function createMemoryI18n() {
  const translations = new Map<string, Record<string, unknown>>();
  // Runtime-AUTHORED overlay (#2591): translations published as `translation`
  // metadata. Kept separate from the static map so a re-sync can REPLACE the
  // whole authored layer (clear-then-reload — deleted keys must not linger),
  // while authored values win over static bundle values on read.
  const authored = new Map<string, Record<string, unknown>>();
  // [#41089] Every bundle that reached the static map, in arrival order, with
  // the package it came from when the caller named one. `translations` stays
  // the deep-merge of these, so a store nobody removes from answers exactly as
  // it did before. The list is what lets `replacePackageTranslations` take a
  // package's own rows out again: the locales it touched are re-merged from
  // what is left, in the same order, and a key only that package carried is
  // gone with no restart.
  const contributions: Array<{ source?: string; locale: string; data: Record<string, unknown> }> = [];
  let defaultLocale = 'en';
  // [#7679] The app's DECLARED `i18n.supportedLocales`, injected by
  // `AppPlugin.loadTranslations` the same way `defaultLocale` is. `undefined`
  // means the app declared nothing, which must keep reporting every loaded
  // locale. Held as a read-time filter, never as a prune of `translations`:
  // platform plugins push their bundles at `kernel:ready`, after the app
  // plugin has run, so anything pruned once would grow back.
  let supportedLocales: string[] | undefined;
  // [#15694] The app's DECLARED `i18n.fallbackLocale`, injected by
  // `AppPlugin.loadTranslations` the same way `defaultLocale` and
  // `supportedLocales` are. `undefined` means the app declared nothing, which
  // must leave `t()` answering exactly as it did before this existed — an app
  // that never wrote a `fallbackLocale` is not opting into a longer chain.
  let fallbackLocale: string | undefined;
  // [#33634] The app's DECLARED `i18n.sourceLocale` — the language its inline
  // labels are written in — injected by `AppPlugin.loadTranslations` beside
  // the other three. `undefined` means the app declared nothing, and the
  // serving layer then reads `defaultLocale` as the authored language, as it
  // always has. It changes no `t()` lookup.
  let sourceLocale: string | undefined;
  // [#43800] The source language each package declared for itself, by package
  // id. A package that declared none has no entry.
  const packageSourceLocales = new Map<string, string>();
  // [#42127, ADR-0156 D2] This engine's change counter. Every `write` row of
  // `MEMORY_I18N_METHOD_KINDS` moves it, inside that method, before it changes
  // anything. Read through the returned object's `revision`.
  let changeRevision = 0;

  /**
   * Resolve a dot-notation key from a nested object.
   */
  function resolveKey(data: Record<string, unknown>, key: string): string | undefined {
    const parts = key.split('.');
    let current: unknown = data;
    for (const part of parts) {
      if (current == null || typeof current !== 'object') return undefined;
      current = (current as Record<string, unknown>)[part];
    }
    return typeof current === 'string' ? current : undefined;
  }

  /** Re-merge one locale's static bundle from the contributions still held. */
  function rebuildLocale(locale: string): void {
    let merged: Record<string, unknown> | undefined;
    for (const entry of contributions) {
      if (entry.locale !== locale) continue;
      merged = merged ? deepMerge(merged, entry.data) : { ...entry.data };
    }
    if (merged) translations.set(locale, merged);
    else translations.delete(locale);
  }

  /** Merged (static ⊕ authored) view of a single, exact locale key. */
  function mergedLocale(locale: string): Record<string, unknown> | undefined {
    locale = bundleKey(locale);
    const stat = translations.get(locale);
    const auth = authored.get(locale);
    if (stat && auth) return deepMerge(stat, auth);
    return auth ?? stat;
  }

  /**
   * Find translation data for a locale, with fallback resolution.
   */
  function resolveTranslations(locale: string): Record<string, unknown> | undefined {
    // Exact match
    const exact = mergedLocale(locale);
    if (exact) return exact;

    // Locale fallback (zh → zh-CN, en-us → en-US, etc.)
    const allLocales = [...new Set([...translations.keys(), ...authored.keys()])];
    const resolved = resolveLocale(locale, allLocales);
    if (resolved) return mergedLocale(resolved);

    return undefined;
  }

  return {
    // [#4058] `degraded` (ADR-0076 D12): translations, locale fallback and
    // interpolation are all real — what is missing is persistence and the
    // authoring surface service-i18n adds. `handlerReady` left at the
    // `degraded` default (true): the dispatcher's `/i18n` domain does serve
    // this implementation.
    __serviceInfo: {
      status: 'degraded' as const,
      message: 'In-memory translations — real lookup and locale fallback, but nothing is persisted. Register I18nServicePlugin from @objectstack/service-i18n for the full implementation.',
    },
    _serviceName: 'i18n',

    /**
     * [#42127, ADR-0156 D2] A number that moves whenever anything this engine
     * answers may have changed: every call to a `write` method of
     * {@link MEMORY_I18N_METHOD_KINDS} moves it, a call that leaves every
     * answer equal included (an empty withdraw, an authored layer replaced by
     * an equal one). A move where nothing changed costs a cache hit, never
     * staleness. Compared, never interpreted; in-process, ⛔ never on the wire.
     *
     * Not declared on `II18nService`, as `MetadataManager#revision` and
     * `SchemaRegistry#revision` are not declared on theirs: a reader checks
     * for a number and, with none, declines to cache (ADR-0156 D2).
     *
     * What it cannot see, and no in-tree caller does:
     * - an in-place edit of a tree `getTranslations` handed out. With no
     *   authored layer for the locale, the stored static tree is returned by
     *   reference;
     * - a later edit of a bundle object a caller passed to `loadTranslations`
     *   or `replacePackageTranslations`. It is held by reference in the
     *   arrival list, and in the served tree for any subtree the merge took
     *   without copying.
     *
     * A cache keyed on this counter bounds both only by its age cap
     * (`META_COMPILE_CACHE_MAX_AGE_BOUNDS`, `@objectstack/metadata-protocol`).
     * A caller must not edit what it hands in or gets back. Copying on the
     * way out would put a deep copy on every translation read.
     */
    get revision(): number {
      return changeRevision;
    },

    t(key: string, locale: string, params?: Record<string, unknown>): string {
      const data = resolveTranslations(locale) ?? mergedLocale(defaultLocale);
      let value = data ? resolveKey(data, key) : undefined;

      // [#15694] The DECLARED fallback (`i18n.fallbackLocale`), consulted per
      // KEY after the requested locale — the same second leg
      // `FileI18nAdapter.t()` has taken all along, so ONE declaration gets ONE
      // answer whichever provider is serving. Per key, not per bundle: the
      // line above swaps whole bundles and only when the requested locale has
      // none, so a `zh-CN` bundle that simply lacks the key never reached
      // anything else and `t()` returned the key itself.
      //
      // Guarded on `fallbackLocale` being set, so a stack that declared none
      // keeps today's chain exactly; `!== locale` skips the re-lookup that
      // just failed, matching the adapter.
      if (value === undefined && fallbackLocale && bundleKey(fallbackLocale) !== bundleKey(locale)) {
        const fallbackData = resolveTranslations(fallbackLocale);
        value = fallbackData ? resolveKey(fallbackData, key) : undefined;
      }

      if (value == null) return key;
      if (!params) return value;
      // Interpolation format: {{paramName}}, inner whitespace allowed
      // ({{ paramName }}) as the Console's i18next reads the same string —
      // matches FileI18nAdapter. A hole with no value stays exactly as written.
      return value.replace(/\{\{\s*(\w+)\s*\}\}/g, (hole, name) => (params[name] == null ? hole : String(params[name])));
    },

    getTranslations(locale: string): Record<string, unknown> {
      return resolveTranslations(locale) ?? {};
    },

    loadTranslations(locale: string, data: Record<string, unknown>): void {
      changeRevision++;
      // One language, one bundle: `zh-CN` and `zh-Hans` merge under the table tag.
      locale = bundleKey(locale);
      contributions.push({ locale, data });
      const existing = translations.get(locale);
      if (existing) {
        translations.set(locale, deepMerge(existing, data));
      } else {
        translations.set(locale, { ...data });
      }
    },

    /**
     * Replace everything one package contributed to the static layer (#41089).
     *
     * The package's earlier rows, whichever locales they were in, are taken
     * out, and `byLocale` goes in under the package's id at the end of the
     * arrival order, the place a `loadTranslations` of the same bundles would
     * take. Every locale either set touches is re-merged from what is left.
     * So a key the new version dropped stops resolving at once, and rows other
     * packages or platform plugins loaded stay as they were. An empty
     * `byLocale` withdraws the package: that is the uninstall, and a version
     * that ships no translations at all. `byLocale` may also be the package's
     * list of bundles (`translations`, one `Record<locale, data>` each), loaded
     * in list order as that many `loadTranslations` calls would be.
     *
     * @see II18nService.replacePackageTranslations — [#41419] the declared
     * contract this implements; the seams call it there.
     */
    replacePackageTranslations(
      packageId: string,
      byLocale: Record<string, Record<string, unknown>> | ReadonlyArray<Record<string, unknown>>,
    ): void {
      changeRevision++;
      const affected = new Set<string>();
      for (let i = contributions.length - 1; i >= 0; i--) {
        if (contributions[i].source !== packageId) continue;
        affected.add(contributions[i].locale);
        contributions.splice(i, 1);
      }
      for (const bundle of Array.isArray(byLocale) ? byLocale : [byLocale ?? {}]) {
        for (const [locale, data] of Object.entries(bundle ?? {})) {
          if (!data || typeof data !== 'object') continue;
          const key = bundleKey(locale);
          contributions.push({ source: packageId, locale: key, data: data as Record<string, unknown> });
          affected.add(key);
        }
      }
      for (const locale of affected) rebuildLocale(locale);
    },

    /**
     * Replace the ENTIRE runtime-authored translation layer (#2591). Called
     * by the authored-translation sync with the full current set of active
     * `translation` metadata items keyed by locale. Wholesale replacement —
     * not a merge — so deleted items/keys stop resolving on the next sync.
     */
    replaceAuthoredTranslations(byLocale: Record<string, Record<string, unknown>>): void {
      changeRevision++;
      authored.clear();
      for (const [locale, data] of Object.entries(byLocale ?? {})) {
        if (!data || typeof data !== 'object') continue;
        // Two spellings of one language deep-merge into one entry, in the order given.
        const key = bundleKey(locale);
        const existing = authored.get(key);
        authored.set(key, existing ? deepMerge(existing, data) : { ...data });
      }
    },

    /** @see II18nService.getAuthoredTranslations — [#46993] the authored layer alone, for this one language. */
    getAuthoredTranslations(locale: string): Record<string, unknown> {
      return authored.get(bundleKey(locale)) ?? {};
    },

    /**
     * Report the locales this stack offers.
     *
     * [#7679] When the app declared `i18n.supportedLocales`, that declaration
     * IS the answer — in declared order, and including a declared locale no
     * bundle was ever loaded for (declared-but-unserved). Reporting the
     * declaration rather than an intersection is what gives a client the
     * signal that the locale it is being offered has nothing behind it yet;
     * quietly dropping it would leave the gap invisible on both sides. It is
     * also the only answer that does not depend on how much had loaded by the
     * time this was called.
     *
     * With nothing declared, the loaded set — the behaviour every app that
     * never opted in already has.
     */
    getLocales(): string[] {
      if (supportedLocales) return [...supportedLocales];
      return [...new Set([...translations.keys(), ...authored.keys()])];
    },

    /** @see II18nService.setSupportedLocales — [#7679] */
    setSupportedLocales(locales: readonly string[] | undefined): void {
      changeRevision++;
      supportedLocales = normalizeSupportedLocales(locales);
    },

    getDefaultLocale(): string {
      return defaultLocale;
    },

    setDefaultLocale(locale: string): void {
      changeRevision++;
      defaultLocale = locale;
    },

    /**
     * @see II18nService.setFallbackLocale — [#15694]
     *
     * ⛔ There is deliberately NO `getFallbackLocale()` beside this. The two
     * are different questions: this one is what the provider was TOLD, the
     * accessor is what the serving layer ASKS it in order to build the
     * metadata-document translators' fallback chain (#14882). Answering the
     * second from `defaultLocale` — the only value that was always available
     * here — would settle the default-locale contract question #14882 leaves
     * deliberately open, from a degraded provider. Without the accessor those
     * reads keep the resolvers' own default, which is known and intentional.
     */
    setFallbackLocale(locale: string): void {
      changeRevision++;
      fallbackLocale = locale;
    },

    /**
     * @see II18nService.getSourceLocale — [#33634]
     *
     * Unlike the fallback pair, the accessor IS implemented here: it answers
     * only what {@link setSourceLocale} was told, `undefined` otherwise, so it
     * never has to derive a value — the collapse to `defaultLocale` is the
     * serving layer's, not this provider's.
     */
    getSourceLocale(): string | undefined {
      return sourceLocale;
    },

    /** @see II18nService.setSourceLocale — [#33634] */
    setSourceLocale(locale: string): void {
      changeRevision++;
      sourceLocale = locale;
    },

    /** @see II18nService.getPackageSourceLocale — [#43800] */
    getPackageSourceLocale(packageId: string): string | undefined {
      return packageSourceLocales.get(packageId);
    },

    /** @see II18nService.setPackageSourceLocale — [#43800] */
    setPackageSourceLocale(packageId: string, locale: string | undefined): void {
      changeRevision++;
      if (locale) packageSourceLocales.set(packageId, locale);
      else packageSourceLocales.delete(packageId);
    },
  };
}

/**
 * Every function member key of the object {@link createMemoryI18n} returns
 * (the `revision` accessor and the service-info fields excluded).
 */
export type MemoryI18nMethodName = {
  [K in keyof ReturnType<typeof createMemoryI18n>]: ReturnType<typeof createMemoryI18n>[K] extends (...args: any[]) => any ? K : never;
}[keyof ReturnType<typeof createMemoryI18n>];

/**
 * [#42127, ADR-0156 D2] The kind of every method of the object
 * {@link createMemoryI18n} returns, the registry-revision pattern
 * (`SCHEMA_REGISTRY_METHOD_KINDS`, `@objectstack/objectql`). Exhaustive by
 * type: a new method is a compile error until it has a row here, and the
 * battery `i18n-change-revision.test.ts` in `@objectstack/service-i18n` then
 * holds every `write` row to moving `revision` and every `read` row to
 * leaving it, and every answer, alone. The safe answer for a method nobody
 * has read is `write`: it costs cache hits, never staleness.
 *
 * ⛔ `read` means "changes nothing any answer is a function of". This engine
 * has no `getFallbackLocale` by design (see `setFallbackLocale`).
 */
export const MEMORY_I18N_METHOD_KINDS: Readonly<Record<MemoryI18nMethodName, 'read' | 'write'>> = Object.freeze({
  t: 'read',
  getTranslations: 'read',
  getAuthoredTranslations: 'read',
  getLocales: 'read',
  getDefaultLocale: 'read',
  getSourceLocale: 'read',
  getPackageSourceLocale: 'read',
  loadTranslations: 'write',
  replacePackageTranslations: 'write',
  replaceAuthoredTranslations: 'write',
  setSupportedLocales: 'write',
  setDefaultLocale: 'write',
  setFallbackLocale: 'write',
  setSourceLocale: 'write',
  setPackageSourceLocale: 'write',
});
