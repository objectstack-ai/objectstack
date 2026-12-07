// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The object labels the home-currency lock names, in the caller's language
 * (objectstack#39710).
 *
 * The lock's sentences (`localization-currency-lock.ts`) were already in the
 * caller's language, but the objects they list were named by their AUTHORED
 * label: a zh-CN admin on Setup → 语言与区域 read
 * 「已被 1 个对象（Invoice）和 4 条汇率使用」 where the navigation named the same
 * object 「发票」.
 *
 * ## The mechanism, reused
 *
 * An object's label in a language is the metadata route's answer
 * (`GET /meta/object`), and nothing here is a second way to get it:
 *
 *  - the bundle is every locale the `i18n` service holds, keyed by locale;
 *  - the options are the route's: the request's locale NEGOTIATED against
 *    those locales (`resolveBundleLocale`, the platform's one ladder), the
 *    deployment's declared fallback (`getFallbackLocale()`), and the language
 *    labels are authored in (`getSourceLocale()`, else `getDefaultLocale()`);
 *  - the translator is the spec's `translateObject`, handed the object's
 *    packaged declaration (`registry.getPackagedObjectBase`) so a renamed
 *    packaged object reads its rename, never the catalog's translation of its
 *    old label (ADR-0029 D9.2a).
 *
 * The same few lines of glue each server-side reader carries around that rule
 * (rest's `metaTranslateOptions`, objectql's `negotiatedMessageLocale`,
 * plugin-approvals' reader labels); none is reachable from this package without
 * a new export, so only the plumbing is repeated.
 *
 * Every read is feature-detected and survives a throw: with no service, no
 * locale, or a service that cannot hand its translations over, the authored
 * label stands — the sentence the page showed before.
 */

import { resolveBundleLocale, translateObject, type TranslationBundle } from '@objectstack/spec/system';

/** An object's label in `locale`: the translated one, else `label` as authored. */
export type CurrencyLockObjectLabel = (object: { name: string; label: string }, locale: string | undefined) => string;

/** The `i18n` service surface read here; every member optional. */
interface I18nLike {
  getLocales?(): unknown;
  getTranslations?(locale: string): unknown;
  getFallbackLocale?(): unknown;
  getSourceLocale?(): unknown;
  getDefaultLocale?(): unknown;
}

/** The registry surface read here. */
interface RegistryLike {
  getPackagedObjectBase?(name: string): unknown;
}

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/** Every locale the service holds, keyed by locale; `undefined` when it holds none or cannot say. */
function bundleOf(i18n: I18nLike): TranslationBundle | undefined {
  if (typeof i18n.getLocales !== 'function' || typeof i18n.getTranslations !== 'function') return undefined;
  const locales = i18n.getLocales();
  if (!Array.isArray(locales)) return undefined;
  const bundle: Record<string, unknown> = {};
  for (const code of locales) {
    if (!nonEmpty(code)) continue;
    const data = i18n.getTranslations(code);
    if (data && typeof data === 'object') bundle[code] = data;
  }
  return Object.keys(bundle).length > 0 ? (bundle as TranslationBundle) : undefined;
}

/** The metadata route's translate options for `locale`, read off the service. */
function optionsOf(i18n: I18nLike, bundle: TranslationBundle, locale: string) {
  const fallback = typeof i18n.getFallbackLocale === 'function' ? i18n.getFallbackLocale() : undefined;
  const source = typeof i18n.getSourceLocale === 'function' ? i18n.getSourceLocale() : undefined;
  const def = nonEmpty(source)
    ? source
    : typeof i18n.getDefaultLocale === 'function'
      ? i18n.getDefaultLocale()
      : undefined;
  return {
    locale: resolveBundleLocale(bundle as Record<string, unknown>, locale) ?? locale,
    ...(nonEmpty(fallback) ? { fallbackChain: [fallback] } : {}),
    ...(nonEmpty(def) ? { defaultLocale: def } : {}),
  };
}

/**
 * The lock's object-label reader over the `i18n` service and the object
 * registry, both read at each ask (the service registers after the settings
 * plugin's `init`).
 */
export function currencyLockObjectLabels(
  readI18n: () => unknown,
  readRegistry: () => unknown,
): CurrencyLockObjectLabel {
  return (object, locale) => {
    if (!locale) return object.label;
    try {
      const i18n = readI18n() as I18nLike | undefined;
      if (!i18n || typeof i18n !== 'object') return object.label;
      const bundle = bundleOf(i18n);
      if (!bundle) return object.label;
      const registry = readRegistry() as RegistryLike | undefined;
      const base =
        registry && typeof registry.getPackagedObjectBase === 'function'
          ? registry.getPackagedObjectBase(object.name)
          : undefined;
      const translated = translateObject({ name: object.name, label: object.label }, bundle, {
        ...optionsOf(i18n, bundle, locale),
        ...(base && typeof base === 'object' ? { packagedBase: base } : {}),
      }).label;
      return nonEmpty(translated) ? translated : object.label;
    } catch {
      // A misbehaving service never turns the page's statement or a refused
      // write into a 500: the authored label stands.
      return object.label;
    }
  };
}
