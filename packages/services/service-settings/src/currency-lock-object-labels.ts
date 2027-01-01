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
 *  - the bundle and the options are the route's, by the package that owns the
 *    object (`readerTranslation`, `@objectstack/types`, objectstack#43800);
 *  - the translator is the spec's `translateObject`, handed the object's
 *    packaged declaration (`registry.getPackagedObjectBase`) so a renamed
 *    packaged object reads its rename, never the catalog's translation of its
 *    old label (ADR-0029 D9.2a).
 *
 * Every read is feature-detected and survives a throw: with no service, no
 * locale, or a service that cannot hand its translations over, the authored
 * label stands — the sentence the page showed before.
 */

import { itemOwnerPackageId, translateObject } from '@objectstack/spec/system';
import { readerTranslation } from '@objectstack/types';

/** An object's label in `locale`: the translated one, else `label` as authored. */
export type CurrencyLockObjectLabel = (object: { name: string; label: string }, locale: string | undefined) => string;

/** The `i18n` service surface read here; every member optional. */
interface I18nLike {
  getLocales?(): unknown;
  getTranslations?(locale: string): unknown;
  getFallbackLocale?(): unknown;
  getSourceLocale?(): unknown;
  getDefaultLocale?(): unknown;
  getPackageSourceLocale?(packageId: string): unknown;
}

/** The registry surface read here. */
interface RegistryLike {
  getPackagedObjectBase?(name: string): unknown;
  getObject?(name: string): unknown;
}

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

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
      const reader = readerTranslation(i18n, locale);
      if (!reader) return object.label;
      const registry = readRegistry() as RegistryLike | undefined;
      const base =
        registry && typeof registry.getPackagedObjectBase === 'function'
          ? registry.getPackagedObjectBase(object.name)
          : undefined;
      const { bundle, options } = reader.forItem(itemOwnerPackageId(base, registry?.getObject?.(object.name)));
      if (!bundle) return object.label;
      const translated = translateObject({ name: object.name, label: object.label }, bundle, {
        ...options,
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
