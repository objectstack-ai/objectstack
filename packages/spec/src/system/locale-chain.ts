// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which languages a text is looked up in before the authored text answers: the
 * one walk every resolver of `i18n-resolver.ts` and `readItemTranslation` run.
 *
 * Internal to this package: not re-exported from `system/index.ts`. The
 * console's `flowsLocaleChain` (`@object-ui/i18n`) is its twin, and a test
 * beside it holds the two to one answer.
 */

import type { ResolveOptions } from './i18n-resolver';
import { platformLocaleTagOf } from './platform-locales';

/**
 * [#39867] Whether two codes name one platform table language — `zh-CN`,
 * `zh`, `zh-Hans-CN` and `zh-Hans` do; a code outside the table names no
 * table language and matches nothing here.
 */
function sameLanguageTag(a: string, b: string): boolean {
  const tag = platformLocaleTagOf(a);
  return tag !== undefined && tag === platformLocaleTagOf(b);
}

/**
 * [#15711] Whether `locale` names the authored language itself. BCP-47 tags
 * are case-insensitive (`zh-cn` names `zh-CN`), the same rule
 * `resolveBundleLocale` applies, and two spellings of one platform table
 * language are one locale (#39867).
 */
export function isAuthoredLocale(locale: string, authored: string): boolean {
  return locale.toLowerCase() === authored.toLowerCase() || sameLanguageTag(locale, authored);
}

/**
 * [#43803] Whether two codes are one base language, in whatever script or
 * region: `zh-TW` and `zh-CN`, `fr-CA` and `fr`, `pt-PT` and `pt-BR`.
 *
 * This is the relation `resolveBundleLocale` ends on (base language, then any
 * variant), which already serves a `zh-TW` reader a bundle's Simplified text
 * when it holds no Traditional one. In the platform table only Chinese has two
 * rows of one base language; every other base has one, so between table tags
 * the rule changes Chinese alone.
 */
function sameBaseLanguage(a: string, b: string): boolean {
  const base = (code: string): string => code.split('-')[0].toLowerCase();
  return base(a) === base(b);
}

/**
 * Whether a reader of `locale` can read text written in `authored`: the
 * authored language itself, or the same base language in another script or
 * region (#43803). `false` when nobody said what the text is written in.
 */
export function readsAuthoredText(locale: string, authored: string | undefined): boolean {
  if (typeof authored !== 'string' || authored.length === 0) return false;
  return isAuthoredLocale(locale, authored) || sameBaseLanguage(locale, authored);
}

/**
 * The locales a lookup consults, in order, before the authored text answers:
 * the requested locale, then the DECLARED `fallbackChain`. A caller that
 * declares no chain gets the requested locale alone: nothing is invented
 * (#15711's second facet; the default used to be a literal `['en']`).
 *
 * A reader who can read the authored text gets it before another language's
 * translation:
 *
 * - `locale` is the authored language (`ResolveOptions.defaultLocale`): the
 *   chain is skipped, because the authored text is that locale's text (#15711).
 * - `locale` is the same base language in another script or region (#43803): the
 *   chain keeps only the locales of that base language. A `zh-TW` reader of a
 *   `zh-CN` app walks past `en`, and still reads a `zh-CN` fallback bundle,
 *   which is closer to them than the authored text of an app or of the
 *   platform. ⛔ Nothing is converted between scripts.
 */
export function localeChain(opts?: ResolveOptions): string[] {
  const locale = opts?.locale ?? 'en';
  const authored = opts?.defaultLocale;
  const declared = opts?.fallbackChain ?? [];
  const fallbacks = authored === undefined || !readsAuthoredText(locale, authored)
    ? declared
    : isAuthoredLocale(locale, authored) ? [] : declared.filter((code) => sameBaseLanguage(code, locale));
  // Preserve order, drop duplicates.
  return [...new Set([locale, ...fallbacks])];
}
