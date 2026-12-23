/**
 * usePackageL10n
 *
 * Resolves a marketplace package's translatable fields against the
 * current i18n locale. Mirrors the server-side resolver
 * `resolvePackageL10n` in @objectstack/spec/marketplace but stays inline here
 * so the app-shell doesn't pull the full spec package into its bundle;
 * `usePackageL10n-43390.test.ts` holds the two to one answer.
 *
 * Resolution chain (first hit wins):
 *   1. the entries of the viewer's language, best first ({@link matchingLocales})
 *   2. translations[<fallback locale>]          (default `en`)
 *   3. base column on the package row           (snake_case from REST)
 */

import { useMemo } from 'react';
import { useObjectTranslation } from '@object-ui/i18n';
import { platformLocaleTagOf } from '@objectstack/spec/browser-safe';
import type { MarketplacePackageSummary, MarketplacePackageTranslation } from './marketplaceApi.js';

type L10nField = keyof MarketplacePackageTranslation;

const FALLBACK_LOCALE = 'en';

function languageOf(locale: string): string {
  const dash = locale.indexOf('-');
  return dash === -1 ? locale : locale.slice(0, dash);
}

function uniqueLocales(codes: ReadonlyArray<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of codes) {
    if (!c || seen.has(c)) continue;
    seen.add(c);
    out.push(c);
  }
  return out;
}

/**
 * The platform locale table's tag for `code`, dropping trailing subtags the
 * table does not name (`zh-Hant-US` → `zh-Hant`, `pt-PT` → `pt` → `pt-BR`).
 */
function tableLanguageOf(code: string): string | undefined {
  const parts = code.split('-');
  for (let n = parts.length; n > 0; n--) {
    const tag = platformLocaleTagOf(parts.slice(0, n).join('-'));
    if (tag !== undefined) return tag;
  }
  return undefined;
}

/**
 * The keys of `available` that carry `locale`'s language, best first: exact →
 * the keys that mean the same platform table language, the bare language ahead
 * of its variants ('zh-Hant' → 'zh-TW', 'zh' → 'zh-CN' / 'zh-Hans') → the bare
 * language → any other variant of the language, in key order. A viewer of
 * Traditional Chinese reads the Traditional entry whatever the key order, and
 * the Simplified one when the listing has no other Chinese.
 */
export function matchingLocales(available: ReadonlyArray<string>, locale: string): string[] {
  const lang = languageOf(locale);
  const variants = available.filter((code) => code === lang || code.startsWith(`${lang}-`));
  const tag = tableLanguageOf(locale);
  const sameLanguage = tag === undefined
    ? []
    : [lang, ...variants].filter((code) => tableLanguageOf(code) === tag);
  return uniqueLocales([locale, ...sameLanguage, lang, ...variants]).filter((code) => available.includes(code));
}

function pickFromTranslations(
  translations: MarketplacePackageSummary['translations'] | undefined,
  locale: string,
  field: L10nField,
): string | undefined {
  if (!translations) return undefined;
  const chain = uniqueLocales([...matchingLocales(Object.keys(translations), locale), FALLBACK_LOCALE]);
  for (const code of chain) {
    const entry = translations[code];
    if (!entry) continue;
    const value = entry[field];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

function baseColumn(pkg: MarketplacePackageSummary, field: L10nField): string | undefined {
  // Map camelCase L10n field → REST snake_case column.
  const SNAKE: Record<L10nField, string> = {
    displayName: 'display_name',
    description: 'description',
    readme: 'readme',
    tagline: 'tagline',
    // Captions live only inside translations on the wire — no base column.
    screenshotCaptions: 'screenshotCaptions',
  };
  const v = (pkg as unknown as Record<string, unknown>)[SNAKE[field]] ?? (pkg as unknown as Record<string, unknown>)[field];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

export interface LocalizedPackage {
  displayName: string;
  description: string | undefined;
  readme: string | undefined;
  tagline: string | undefined;
}

/**
 * Resolve `displayName`, `description`, `readme`, and `tagline` for a
 * package against the active locale. `displayName` is guaranteed to be
 * a non-empty string (falls back to `manifest_id` as a last resort) so
 * callers can render it without further guards.
 */
export function usePackageL10n(
  pkg: Pick<MarketplacePackageSummary, 'manifest_id' | 'display_name' | 'translations'> & {
    description?: string | null;
    readme?: string | null;
  } | null | undefined,
): LocalizedPackage {
  const { language } = useObjectTranslation();
  return useMemo<LocalizedPackage>(() => {
    if (!pkg) {
      return { displayName: '', description: undefined, readme: undefined, tagline: undefined };
    }
    const locale = language || FALLBACK_LOCALE;
    const displayName =
      pickFromTranslations(pkg.translations ?? undefined, locale, 'displayName')
      ?? baseColumn(pkg as MarketplacePackageSummary, 'displayName')
      ?? pkg.manifest_id;
    const description =
      pickFromTranslations(pkg.translations ?? undefined, locale, 'description')
      ?? baseColumn(pkg as MarketplacePackageSummary, 'description');
    const readme =
      pickFromTranslations(pkg.translations ?? undefined, locale, 'readme')
      ?? baseColumn(pkg as MarketplacePackageSummary, 'readme');
    const tagline =
      pickFromTranslations(pkg.translations ?? undefined, locale, 'tagline')
      ?? baseColumn(pkg as MarketplacePackageSummary, 'tagline');
    return { displayName, description, readme, tagline };
  }, [pkg, language]);
}

/**
 * Stateless variant for use in `.map()` over a list of packages where
 * calling `usePackageL10n` per row would violate the rules of hooks.
 * The caller passes the language they obtained once from
 * `useObjectTranslation()` at the top of the component.
 */
export function localizePackage(
  pkg: Pick<MarketplacePackageSummary, 'manifest_id' | 'display_name' | 'description' | 'translations'>,
  language: string,
): LocalizedPackage {
  const locale = language || FALLBACK_LOCALE;
  const displayName =
    pickFromTranslations(pkg.translations ?? undefined, locale, 'displayName')
    ?? baseColumn(pkg as MarketplacePackageSummary, 'displayName')
    ?? pkg.manifest_id;
  const description =
    pickFromTranslations(pkg.translations ?? undefined, locale, 'description')
    ?? baseColumn(pkg as MarketplacePackageSummary, 'description');
  const readme =
    pickFromTranslations(pkg.translations ?? undefined, locale, 'readme')
    ?? baseColumn(pkg as MarketplacePackageSummary, 'readme');
  const tagline =
    pickFromTranslations(pkg.translations ?? undefined, locale, 'tagline')
    ?? baseColumn(pkg as MarketplacePackageSummary, 'tagline');
  return { displayName, description, readme, tagline };
}
