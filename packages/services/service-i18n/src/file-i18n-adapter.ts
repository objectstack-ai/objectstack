// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { normalizeSupportedLocales, platformLocaleTagOf } from '@objectstack/spec/system';
import type { II18nService, Logger } from '@objectstack/spec/contracts';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Configuration options for FileI18nAdapter.
 */
export interface FileI18nAdapterOptions {
  /** Default locale (e.g. 'en') */
  defaultLocale?: string;
  /** Directory containing locale files (JSON). Each file should be named `{locale}.json`. */
  localesDir?: string;
  /** Fallback locale when a key is not found in the requested locale */
  fallbackLocale?: string;
  /**
   * Where `t()` reports a translation it could not serve as asked (#28109).
   * Each report is said ONCE (see {@link FileI18nAdapter.MISSING_TRANSLATION_REPORT_LIMIT}).
   * Omitted, the adapter stays silent, as it always was; `I18nServicePlugin`
   * passes the plugin logger. What `t()` returns never depends on it.
   */
  logger?: Pick<Logger, 'warn' | 'debug'>;
}

/**
 * Resolve a nested key in a translations object using dot notation.
 *
 * @param data - Translation data object
 * @param key - Dot-separated key (e.g. 'objects.account.label')
 * @returns The resolved string value, or undefined if not found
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

/**
 * Deep-merge two plain objects recursively.
 * Arrays and non-plain-object values from `source` overwrite those in `target`.
 * A source key whose value is `undefined` is skipped: a bundle that leaves a
 * leaf unset (a module's `apps.APP.label`, which the owning package
 * translates) must not erase the value an earlier bundle supplied.
 * Exported for the plugin's authored-translation re-sync (#2591), which must
 * merge multiple authored items targeting the same locale with the exact
 * semantics the adapter itself uses.
 */
export function deepMerge(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...target };
  for (const key of Object.keys(source)) {
    const tVal = target[key];
    const sVal = source[key];
    if (sVal === undefined) continue;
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
 * The key a locale's bundle is held under: the platform locale table's tag
 * for any code the table knows (ruling F of #29349: `zh-Hans` is the write
 * tag, `zh-CN` a read alias), the code itself otherwise.
 *
 * One language is one bundle. A platform plugin still ships `zh-CN` while a
 * package writes `zh-Hans`; held under two keys, a `zh-CN` reader got the
 * platform strings and none of the package's, and a `zh-Hans` reader the
 * reverse. Folding at write time AND at read time makes every spelling of a
 * language read the same merged bundle, and `getLocales()` report the
 * language once, by its table tag. A code the table does not know (`fr-CA`,
 * `th`) keeps its own key: no region fallback is guessed here.
 */
function bundleKey(locale: string): string {
  return platformLocaleTagOf(locale) ?? locale;
}

/**
 * Interpolate parameters into a translated string.
 * Replaces `{{paramName}}` with the corresponding value from params. Whitespace
 * inside the braces is allowed (`{{ paramName }}`), as the Console's i18next
 * reads the same bundle string, so one translation renders the same on both
 * sides. A placeholder with no value is left exactly as written, spaces
 * included. Single braces (`{paramName}`) are not a placeholder.
 *
 * @param template - Template string with `{{key}}` placeholders
 * @param params - Parameter map
 * @returns Interpolated string
 */
function interpolate(template: string, params: Record<string, unknown>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, key: string) => {
    return params[key] != null ? String(params[key]) : match;
  });
}

/**
 * File-based I18n adapter implementing II18nService.
 *
 * Loads JSON translation files from a directory on disk.
 * Each file should be named `{locale}.json` and contain a flat or nested
 * key-value map of translations.
 *
 * Supports:
 * - Dot-notation key resolution (e.g. 'objects.account.label')
 * - Parameter interpolation via `{{paramName}}` syntax (inner whitespace allowed)
 * - Fallback locale for missing translations
 * - Runtime translation loading via loadTranslations()
 *
 * Suitable for server-side rendering, CLI tools, and development environments.
 *
 * @example
 * ```ts
 * const i18n = new FileI18nAdapter({
 *   defaultLocale: 'en',
 *   localesDir: './i18n',
 *   fallbackLocale: 'en',
 * });
 *
 * i18n.t('objects.account.label', 'zh-CN'); // '客户'
 * i18n.t('greeting', 'en', { name: 'World' }); // 'Hello, World!'
 * ```
 */
export class FileI18nAdapter implements II18nService {
  private readonly translations = new Map<string, Record<string, unknown>>();
  /**
   * Runtime-AUTHORED overlay (#2591): translations published as `translation`
   * metadata in the Studio. Kept separate from the static `translations` map
   * so a re-sync can REPLACE the whole authored layer (clear-then-reload) —
   * deep-merging authored items into the static map would make deleted keys
   * linger forever. Authored values win over static bundle values on read.
   */
  private readonly authoredTranslations = new Map<string, Record<string, unknown>>();
  /**
   * [#41089] Every bundle that reached `translations`, in arrival order, with
   * the package it came from when the caller named one. `translations` stays
   * the deep-merge of these, so a store nobody removes from answers exactly
   * as before; `replacePackageTranslations` re-merges the locales a package
   * touched from what is left once its rows are out.
   */
  private readonly contributions: Array<{ source?: string; locale: string; data: Record<string, unknown> }> = [];
  /** Per-locale merged view (static ⊕ authored), invalidated on any write. */
  private readonly mergedCache = new Map<string, Record<string, unknown>>();
  private defaultLocale: string;
  private readonly fallbackLocale: string | undefined;
  /**
   * [#33634] The app's DECLARED `i18n.sourceLocale`, injected by
   * `AppPlugin.loadTranslations` the same way `defaultLocale` is. `undefined`
   * means the app declared nothing (the serving layer then reads
   * `defaultLocale` as the authored language). It changes no `t()` lookup.
   */
  private sourceLocale: string | undefined;

  /**
   * [#43800] The source language each package declared for itself, by package
   * id. A package that declared none has no entry.
   */
  private readonly packageSourceLocales = new Map<string, string>();
  /**
   * [#7679] The app's DECLARED `i18n.supportedLocales`, injected by
   * `AppPlugin.loadTranslations` the same way `defaultLocale` is. `undefined`
   * means the app declared nothing, which must keep reporting every loaded
   * locale. Deliberately NOT a prune of `translations`: the platform plugins
   * push their bundles at `kernel:ready`, after the app plugin has run, so
   * this can only work as a read-time filter in `getLocales()`.
   */
  private supportedLocales: string[] | undefined;
  private readonly logger: Pick<Logger, 'warn' | 'debug'> | undefined;
  /** What `t()` has already reported (#28109): `locale` alone, or `locale|key`. */
  private readonly reportedMisses = new Set<string>();
  /**
   * [#42127, ADR-0156 D2] This adapter's change counter. Every `write` row of
   * {@link FILE_I18N_ADAPTER_METHOD_KINDS} moves it, inside that method,
   * before it changes anything. Read it through {@link revision}.
   */
  private changeRevision = 0;

  /**
   * [#42127, ADR-0156 D2] A number that moves whenever anything this adapter
   * answers may have changed: every call to a `write` method of
   * {@link FILE_I18N_ADAPTER_METHOD_KINDS} moves it, a call that leaves every
   * answer equal included (an empty withdraw, an authored layer replaced by an
   * equal one). A move where nothing changed costs a cache hit, never
   * staleness. Compared, never interpreted; in-process, ⛔ never on the wire.
   *
   * Not declared on `II18nService`, as `MetadataManager#revision` and
   * `SchemaRegistry#revision` are not declared on theirs: a reader checks for
   * a number and, with none, declines to cache (ADR-0156 D2).
   *
   * What it cannot see, and no in-tree caller does:
   * - an in-place edit of a tree {@link getTranslations} handed out. The
   *   stored static tree, or the cached merged view, is returned by reference;
   * - a later edit of a bundle object a caller passed to
   *   {@link loadTranslations} or {@link replacePackageTranslations}. It is
   *   held by reference in the arrival list, and in the served tree for any
   *   subtree the merge took without copying.
   *
   * A cache keyed on this counter bounds both only by its age cap
   * (`META_COMPILE_CACHE_MAX_AGE_BOUNDS`, `@objectstack/metadata-protocol`).
   * A caller must not edit what it hands in or gets back. Copying on the way
   * out would put a deep copy on every translation read.
   */
  get revision(): number {
    return this.changeRevision;
  }

  /**
   * [#28109] How many distinct misses `t()` reports before it goes quiet and
   * says so once. `t()` sits on every translated string the server renders,
   * and its locale often comes straight from `Accept-Language`, so an
   * unbounded set would grow (and log) once per header value a client sends.
   * 1000 is above every per-locale gap the shipped bundles leave today
   * (measured in the PR) and costs at most some tens of KB of short strings.
   */
  static readonly MISSING_TRANSLATION_REPORT_LIMIT = 1000;

  constructor(options: FileI18nAdapterOptions = {}) {
    this.defaultLocale = options.defaultLocale ?? 'en';
    this.fallbackLocale = options.fallbackLocale;
    this.logger = options.logger;

    if (options.localesDir) {
      this.loadFromDirectory(options.localesDir);
    }
  }

  t(key: string, locale: string, params?: Record<string, unknown>): string {
    // Try requested locale
    let value = this.resolveFromLocale(key, locale);

    if (value === undefined) {
      // Try fallback locale — unless it names the same bundle that just failed.
      const fallback = this.fallbackLocale && bundleKey(this.fallbackLocale) !== bundleKey(locale)
        ? this.fallbackLocale : undefined;
      if (fallback) value = this.resolveFromLocale(key, fallback);
      if (this.logger) this.reportMiss(key, locale, fallback, value !== undefined);
    }

    // Return key if not found
    if (value === undefined) return key;

    // Interpolate parameters
    if (params && Object.keys(params).length > 0) {
      return interpolate(value, params);
    }

    return value;
  }

  getTranslations(locale: string): Record<string, unknown> {
    const key = bundleKey(locale);
    const authored = this.authoredTranslations.get(key);
    if (!authored) return this.translations.get(key) ?? {};
    const cached = this.mergedCache.get(key);
    if (cached) return cached;
    const merged = deepMerge(this.translations.get(key) ?? {}, authored);
    this.mergedCache.set(key, merged);
    return merged;
  }

  /**
   * Add a bundle for `locale`, deep-merged into what that LANGUAGE already
   * holds: `zh-CN` and `zh-Hans` land in one bundle, under the table tag
   * (see `bundleKey`).
   */
  loadTranslations(locale: string, translations: Record<string, unknown>): void {
    this.changeRevision++;
    locale = bundleKey(locale);
    this.contributions.push({ locale, data: translations });
    const existing = this.translations.get(locale);
    if (existing) {
      // Deep-merge so multiple plugins can contribute to the same nested keys
      // (e.g. each plugin adds its own objects under `objects.*`)
      this.translations.set(locale, deepMerge(existing, translations));
    } else {
      this.translations.set(locale, { ...translations });
    }
    this.mergedCache.delete(locale);
  }

  /**
   * Replace everything one package contributed to the static layer (#41089).
   *
   * The package's earlier rows, whichever locales they were in, are taken
   * out, and `byLocale` goes in under the package's id at the end of the
   * arrival order, the place a `loadTranslations` of the same bundles would
   * take. Every locale either set touches is re-merged from what is left.
   * So a key the new version dropped stops resolving at once (a reinstall or
   * an upgrade), and rows other packages or platform plugins loaded stay as
   * they were. An empty `byLocale` withdraws the package: the uninstall, and
   * a version that ships no translations at all. `byLocale` may also be the
   * package's list of bundles (`translations`, one `Record<locale, data>`
   * each), loaded in list order as that many `loadTranslations` calls would be.
   *
   * @see II18nService.replacePackageTranslations — [#41419] the declared
   * contract this implements; the seams call it there.
   */
  replacePackageTranslations(
    packageId: string,
    byLocale: Record<string, Record<string, unknown>> | ReadonlyArray<Record<string, unknown>>,
  ): void {
    this.changeRevision++;
    const affected = new Set<string>();
    for (let i = this.contributions.length - 1; i >= 0; i--) {
      if (this.contributions[i].source !== packageId) continue;
      affected.add(this.contributions[i].locale);
      this.contributions.splice(i, 1);
    }
    for (const bundle of Array.isArray(byLocale) ? byLocale : [byLocale ?? {}]) {
      for (const [locale, data] of Object.entries(bundle ?? {})) {
        if (!data || typeof data !== 'object') continue;
        const key = bundleKey(locale);
        this.contributions.push({ source: packageId, locale: key, data: data as Record<string, unknown> });
        affected.add(key);
      }
    }
    for (const locale of affected) {
      let merged: Record<string, unknown> | undefined;
      for (const entry of this.contributions) {
        if (entry.locale !== locale) continue;
        merged = merged ? deepMerge(merged, entry.data) : { ...entry.data };
      }
      if (merged) this.translations.set(locale, merged);
      else this.translations.delete(locale);
      this.mergedCache.delete(locale);
    }
  }

  /**
   * Replace the ENTIRE runtime-authored translation layer (#2591).
   *
   * Called by the I18nServicePlugin's authored-translation re-sync with the
   * full current set of active `translation` metadata items, keyed by
   * locale. Wholesale replacement — not a merge — so keys removed from (or
   * deleted with) an authored item stop resolving on the next sync, while
   * the static bundle layer underneath is untouched. Two spellings of one
   * language (`zh-CN`, `zh-Hans`) deep-merge into one entry, in the order
   * given (see `bundleKey`).
   */
  replaceAuthoredTranslations(byLocale: Record<string, Record<string, unknown>>): void {
    this.changeRevision++;
    this.authoredTranslations.clear();
    for (const [locale, data] of Object.entries(byLocale)) {
      if (!data || typeof data !== 'object') continue;
      const key = bundleKey(locale);
      const existing = this.authoredTranslations.get(key);
      this.authoredTranslations.set(key, existing ? deepMerge(existing, data) : { ...data });
    }
    this.mergedCache.clear();
  }

  /** @see II18nService.getAuthoredTranslations — [#46993] the authored layer alone, for this one language. */
  getAuthoredTranslations(locale: string): Record<string, unknown> {
    return this.authoredTranslations.get(bundleKey(locale)) ?? {};
  }

  /**
   * Report the locales this stack offers.
   *
   * [#7679] When the app declared `i18n.supportedLocales`, that declaration IS
   * the answer — in declared order, and including a declared locale no bundle
   * was ever loaded for (declared-but-unserved). Reporting the declaration
   * rather than an intersection is what gives a client the signal that a
   * locale it is offered has nothing behind it yet; quietly dropping it leaves
   * the gap invisible on both sides. It is also the only answer independent of
   * how much had loaded by the time this was called — the platform plugins are
   * still pushing bundles at `kernel:ready`.
   *
   * With nothing declared, the loaded set — the behaviour every app that never
   * opted in already has.
   */
  getLocales(): string[] {
    if (this.supportedLocales) return [...this.supportedLocales];
    const locales = new Set(this.translations.keys());
    for (const locale of this.authoredTranslations.keys()) locales.add(locale);
    return Array.from(locales);
  }

  /** @see II18nService.setSupportedLocales — [#7679] */
  setSupportedLocales(locales: readonly string[] | undefined): void {
    this.changeRevision++;
    this.supportedLocales = normalizeSupportedLocales(locales);
  }

  getDefaultLocale(): string {
    return this.defaultLocale;
  }

  setDefaultLocale(locale: string): void {
    this.changeRevision++;
    this.defaultLocale = locale;
  }

  /**
   * The locale `t()` consults after the requested one — the `fallbackLocale`
   * this adapter was constructed with, which `I18nServicePlugin` receives
   * from the stack's `i18n` config (`fallbackLocale || defaultLocale || 'en'`,
   * collapsed by the `os serve` / dev-plugin boot).
   *
   * [#14882] Exposed so the REST metadata reads pass the SAME locale to the
   * document translators' `fallbackChain` that `t()` falls back to; without
   * it the translators defaulted to `['en']` and a `zh-CN` workspace's
   * courtesy `en` bundle outranked its authored Chinese labels.
   * `undefined` when the adapter was constructed without one.
   *
   * @see II18nService.getFallbackLocale
   */
  getFallbackLocale(): string | undefined {
    return this.fallbackLocale;
  }

  /**
   * The language the app's inline metadata labels are written in — the
   * `i18n.sourceLocale` `AppPlugin` threaded in, `undefined` when it declared
   * none. Answers only what {@link setSourceLocale} was told; the collapse to
   * {@link getDefaultLocale} is the serving layer's.
   *
   * [#33634] Read by the REST metadata reads and the other document-translator
   * callers as `ResolveOptions.defaultLocale`, so an `en` request on an
   * English-authored stack that defaults its users to `zh-CN` answers the
   * inline label instead of walking the fallback chain to the `zh-CN` row.
   *
   * @see II18nService.getSourceLocale
   */
  getSourceLocale(): string | undefined {
    return this.sourceLocale;
  }

  /** @see II18nService.setSourceLocale — [#33634] */
  setSourceLocale(locale: string): void {
    this.changeRevision++;
    this.sourceLocale = locale;
  }

  /** @see II18nService.getPackageSourceLocale — [#43800] */
  getPackageSourceLocale(packageId: string): string | undefined {
    return this.packageSourceLocales.get(packageId);
  }

  /** @see II18nService.setPackageSourceLocale — [#43800] */
  setPackageSourceLocale(packageId: string, locale: string | undefined): void {
    this.changeRevision++;
    if (locale) this.packageSourceLocales.set(packageId, locale);
    else this.packageSourceLocales.delete(packageId);
  }

  /**
   * Load all JSON translation files from a directory.
   * Each file should be named `{locale}.json`.
   */
  private loadFromDirectory(dir: string): void {
    if (!fs.existsSync(dir)) return;

    const files = fs.readdirSync(dir);
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      const locale = file.replace(/\.json$/, '');
      const filePath = path.join(dir, file);
      try {
        const content = fs.readFileSync(filePath, 'utf-8');
        const data = JSON.parse(content) as Record<string, unknown>;
        this.loadTranslations(locale, data);
      } catch {
        // Skip files that can't be parsed
      }
    }
  }

  /**
   * Say, once, that `t()` could not answer `key` in `locale` (#28109). Only a
   * log line: the caller still gets the fallback text or the key.
   *
   * - The locale has no bundle at all (static or authored): ONE line per
   *   locale, not one per key. A locale nobody ships (a `fr` reader on the
   *   platform bundles) would otherwise report every key it renders.
   * - The fallback locale served the key: one line per key and locale. The
   *   key exists, so a translation for this locale is what is missing.
   * - No bundle holds the key: `debug`, always. Most `t()` callers probe on
   *   purpose (a deployment override address, a field label with a
   *   declared-label fallback) and read the echoed key as "not overridden",
   *   so a `warn` here would mostly report misses nobody has to fix.
   *
   * The first two are a `warn` only for a locale this stack OFFERS
   * (`getLocales()`: the declared `i18n.supportedLocales`, else every loaded
   * locale). For any other locale the client asked for something the app
   * never offered, often straight from `Accept-Language`; the fallback is the
   * designed answer there, so it is `debug`, and a client cannot drive the
   * warn volume by sending locales.
   */
  private reportMiss(key: string, locale: string, fallback: string | undefined, servedByFallback: boolean): void {
    const logger = this.logger;
    if (!logger) return;
    const held = bundleKey(locale);
    const hasBundle = this.translations.has(held) || this.authoredTranslations.has(held);
    const said = hasBundle ? `${locale}|${key}` : locale;
    if (this.reportedMisses.has(said)) return;
    const limit = FileI18nAdapter.MISSING_TRANSLATION_REPORT_LIMIT;
    if (this.reportedMisses.size >= limit) return;
    this.reportedMisses.add(said);

    const fallsBackTo = fallback ? `'${fallback}' (fallback locale) or to the key` : 'the key';
    const offered = this.getLocales().some((code) => bundleKey(code) === held);
    if (!hasBundle && offered) {
      logger.warn(
        `[i18n] locale '${locale}' is offered (i18n.supportedLocales) but has no translation bundle; ` +
        `strings requested in it fall back to ${fallsBackTo}. ` +
        `Load a '${locale}' bundle, or drop it from i18n.supportedLocales. Said once for this locale.`,
      );
    } else if (!hasBundle) {
      logger.debug(
        `[i18n] locale '${locale}' has no translation bundle and is not offered; ` +
        `strings requested in it fall back to ${fallsBackTo}. Said once for this locale.`,
      );
    } else if (servedByFallback) {
      const message =
        `[i18n] translation key '${key}' is missing in '${locale}'; served the '${fallback}' (fallback locale) text. ` +
        `Add it to the '${locale}' bundle. Said once for this key and locale.`;
      if (offered) logger.warn(message);
      else logger.debug(`${message} '${locale}' is not offered by this stack.`);
    } else {
      logger.debug(
        `[i18n] translation key '${key}' has no entry in '${locale}'${fallback ? ` or '${fallback}' (fallback locale)` : ''}; ` +
        'the key itself was returned. Said once for this key and locale.',
      );
    }
    if (this.reportedMisses.size >= limit) {
      logger.warn(
        `[i18n] ${limit} missing translations reported; further misses are not logged until the process restarts.`,
      );
    }
  }

  private resolveFromLocale(key: string, locale: string): string | undefined {
    locale = bundleKey(locale);
    // Authored layer wins over the static bundle (same precedence as
    // getTranslations' merged view) — cheap two-map probe instead of a merge.
    const authored = this.authoredTranslations.get(locale);
    if (authored) {
      const value = resolveKey(authored, key);
      if (value !== undefined) return value;
    }
    const data = this.translations.get(locale);
    if (!data) return undefined;
    return resolveKey(data, key);
  }
}

/**
 * Every public method key of {@link FileI18nAdapter} (accessors, fields and
 * private methods excluded).
 */
export type FileI18nAdapterMethodName = {
  [K in keyof FileI18nAdapter]: FileI18nAdapter[K] extends (...args: any[]) => any ? K : never;
}[keyof FileI18nAdapter];

/**
 * [#42127, ADR-0156 D2] The kind of every public {@link FileI18nAdapter}
 * method, the registry-revision pattern (`SCHEMA_REGISTRY_METHOD_KINDS`,
 * `@objectstack/objectql`). Exhaustive by type: a new public method is a
 * compile error until it has a row here, and the battery
 * `i18n-change-revision.test.ts` then holds every `write` row to moving
 * {@link FileI18nAdapter.revision} and every `read` row to leaving it, and
 * every answer, alone. The safe answer for a method nobody has read is
 * `write`: it costs cache hits, never staleness.
 *
 * ⛔ `read` means "changes nothing any answer is a function of".
 * `getTranslations` fills the private merged-view cache, which is derived
 * state, and `t` records misses that no answer reads: both are `read`.
 */
export const FILE_I18N_ADAPTER_METHOD_KINDS: Readonly<Record<FileI18nAdapterMethodName, 'read' | 'write'>> = Object.freeze({
  t: 'read',
  getTranslations: 'read',
  getAuthoredTranslations: 'read',
  getLocales: 'read',
  getDefaultLocale: 'read',
  getFallbackLocale: 'read',
  getSourceLocale: 'read',
  getPackageSourceLocale: 'read',
  loadTranslations: 'write',
  replacePackageTranslations: 'write',
  replaceAuthoredTranslations: 'write',
  setSupportedLocales: 'write',
  setDefaultLocale: 'write',
  setSourceLocale: 'write',
  setPackageSourceLocale: 'write',
});
