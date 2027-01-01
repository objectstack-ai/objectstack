// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # What a server-side reader translates with, in the reader's language
 *
 * A mail, a notification, a refusal, an approval, an activity line and a share
 * page name objects, fields and options in the language of the person who reads
 * them. Each of them, the metadata route and analytics ask this module for the
 * same three things, so a name in a sentence is the name on the screen:
 *
 *  - {@link readerTranslation}: the translation table and the options of one
 *    item, by the package that owns it;
 *  - {@link readerLocale}: the tag those options, and a built-in catalog, are
 *    asked in;
 *  - {@link readerText}: one sentence of the i18n service (`t()`).
 *
 * ## The rule (#47374, #43800)
 *
 * `getLocales()` answers the languages the PROJECT declares
 * (`i18n.supportedLocales`), a statement about the project's own content. The
 * platform ships its text in every language of the platform locale table, and
 * the service holds it.
 *
 *  - An item whose package declares `i18n` is read in the declared languages
 *    alone: a translation it ships in a language it left out is not served.
 *  - Every other item, the platform's own included, is read in the reader's
 *    platform language too. Where the project declares a regional spelling of it
 *    (`de-DE` read by `de`, #47593), the project's names come first and the
 *    platform's fill in the ones it does not give.
 *
 * ⛔ No translator lives here and no key is spelled here: the lookup is
 * `@objectstack/spec/system`'s (`translateObject` and its siblings), the
 * ownership question is its `readsOwnLanguageOnly`, and the locale ladder is
 * its `resolveLocaleAmong`.
 */

import {
  PLATFORM_LOCALE_TAGS,
  itemOwnerPackageId,
  itemTranslateOptions,
  objectTranslateOptions,
  platformLocaleTagOf,
  readsOwnLanguageOnly,
  registeredItemOwnerPackageId,
  resolveLocaleAmong,
  type ItemTranslationI18n,
  type PlatformLocaleTag,
  type ResolveOptions,
  type TranslateDocumentOptions,
  type TranslationBundle,
} from '@objectstack/spec/system';

/** The slice of `II18nService` a reader asks; every member is feature-detected. */
export interface ReaderI18n extends ItemTranslationI18n {
  getLocales?(): unknown;
}

/** The two tables a reader translates from: {@link readerTranslationTables}. */
export interface ReaderTranslationTables {
  /** The languages the service reports (`getLocales()`), and no other. */
  readonly declared: TranslationBundle;
  /** Those, plus the platform language the reader asked for when the service holds it. */
  readonly platform: TranslationBundle;
}

/** One item's translation table and options, ready for its `@objectstack/spec/system` translator. */
export interface ItemTranslation<Options extends ResolveOptions = ResolveOptions> {
  /** `undefined` when the service holds no translation; the translators then answer the platform's built-in column labels alone. */
  readonly bundle: TranslationBundle | undefined;
  readonly options: Options;
}

/** What one reader's labels are translated with. */
export interface ReaderTranslation {
  /** {@link readerLocale} of the language asked for. */
  readonly locale: string;
  /** For an item of `ownerPackageId`; `undefined` for an item no package owns. */
  forItem(ownerPackageId: string | null | undefined): ItemTranslation;
  /**
   * For an object, with its packaged base, so a name the customer changed is
   * read as they wrote it (`objectTranslateOptions`). `registry` is the
   * engine's schema registry, `served` the served object where the reader
   * holds it.
   */
  forObject(registry: unknown, objectName: string, served?: unknown): ItemTranslation<TranslateDocumentOptions>;
}

const isTag = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** The offered code `requested` means, or `undefined`. */
function offeredMatch(available: unknown, requested: string): string | undefined {
  return Array.isArray(available) ? resolveLocaleAmong(requested, available.filter(isTag)) : undefined;
}

/** Whether `requested` names one platform language and `matched` another: `zh-Hant` and `zh-Hans`. */
function namesAnotherLanguage(requested: string, matched: string): boolean {
  const tag = platformLocaleTagOf(requested);
  return tag !== undefined && platformLocaleTagOf(matched) !== tag;
}

/**
 * The platform language `code` is a spelling of: what the locale table says,
 * and for a code it does not list (`de-DE`, `en-GB`) the tag it extends, then
 * the locale ladder's answer. The extended tag comes first because the ladder
 * compares the base language alone and would call `zh-Hant-US` Simplified.
 */
function platformLanguageOf(code: string): PlatformLocaleTag | undefined {
  const folded = code.toLowerCase();
  return platformLocaleTagOf(code)
    ?? PLATFORM_LOCALE_TAGS.find((tag) => folded.startsWith(`${tag.toLowerCase()}-`))
    ?? platformLocaleTagOf(resolveLocaleAmong(code, PLATFORM_LOCALE_TAGS));
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * `over` laid on `under`, key by key; neither is changed. An empty text in
 * `over` is a name nobody gave, so the one under it stays.
 */
function laidOver(under: unknown, over: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = isRecord(under) ? { ...under } : {};
  for (const [key, value] of Object.entries(over)) {
    if (value === '' || value === undefined) continue;
    out[key] = isRecord(value) ? laidOver(out[key], value) : value;
  }
  return out;
}

/**
 * {@link readerLocale} over a list the caller has read: what `getLocales()`
 * answered. For a door that reports a service that throws.
 */
export function readerLocaleAmong(available: unknown, requested: string): string {
  const matched = offeredMatch(available, requested);
  return matched === undefined || namesAnotherLanguage(requested, matched) ? requested : matched;
}

/** What `getLocales()` answers; `undefined` when the service has none or throws. */
function localesOf(i18n: ReaderI18n | null | undefined): unknown {
  if (typeof i18n?.getLocales !== 'function') return undefined;
  try {
    return i18n.getLocales();
  } catch {
    return undefined;
  }
}

/**
 * The tag to translate a document, or to read a built-in catalog, in for a
 * reader who asked for `requested`: the declared language it names (`en-US`
 * reads an `en` the project declares, `zh` its `zh-CN`), so the authored
 * language is recognised as such.
 *
 * It stays as asked when nothing matches, and when the match is another
 * platform language: `zh-Hant` in a project that declares `zh-Hans`. The
 * translators' own ladder still finds the project's Simplified text for it,
 * and the platform's own text answers in Traditional Chinese.
 *
 * It also stays as asked with no service, and with one that cannot say what it
 * holds or throws.
 */
export function readerLocale(i18n: ReaderI18n | null | undefined, requested: string): string {
  return readerLocaleAmong(localesOf(i18n), requested);
}

/** Whether the translations of one language hold a text at the dotted `key`. */
function holdsText(translations: unknown, key: string): boolean {
  let node: unknown = translations;
  for (const part of key.split('.')) {
    if (!node || typeof node !== 'object' || !Object.prototype.hasOwnProperty.call(node, part)) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return isTag(node);
}

/**
 * The tag to ask ONE key of the service in (`t()`, `readItemTranslation`).
 *
 * `t()` reads one language and then the deployment's fallback, so unlike a
 * document it cannot be handed a language that may miss: a Traditional reader
 * of a project that declares `zh-Hans` and falls back to `en` would read
 * English where the project wrote Simplified. So the reader's platform
 * language is asked where it holds the key, and the declared language it
 * matches everywhere else.
 *
 * `ownerPackageId` is the package whose text `key` is, where the caller knows
 * it: for one that declares `i18n` the platform language is never put before
 * the declared language that matches. With no match the tag stays as asked, so a
 * text it ships in a language it left out is still found by `t()`.
 */
export function readerTextLocale(
  i18n: ReaderI18n | null | undefined,
  key: string,
  requested: string,
  ownerPackageId?: string | null,
): string {
  const matched = offeredMatch(localesOf(i18n), requested);
  const declared = matched ?? requested;
  if (matched !== undefined && !namesAnotherLanguage(requested, matched)) return declared;
  if (ownerPackageId && !readsOwnLanguageOnly(i18n, ownerPackageId)) return declared;
  const tag = platformLanguageOf(requested);
  if (tag === undefined || typeof i18n?.getTranslations !== 'function') return declared;
  try {
    // A regional spelling the platform table does not list (`en-GB` read by
    // `en`) is the reader's own language: the project's words come first.
    if (matched !== undefined && platformLanguageOf(matched) === tag
      && holdsText(i18n.getTranslations(matched), key)) return matched;
    return holdsText(i18n.getTranslations(tag), key) ? tag : declared;
  } catch {
    return declared;
  }
}

/**
 * `i18n.t(key)` for a reader who asked for `requested`, in the language
 * {@link readerTextLocale} picks. It answers as `t()` does, the key itself on a
 * miss (and with no `t()` to ask), and throws what `t()` throws.
 */
export function readerText<Params>(
  i18n: (Omit<ReaderI18n, 't'> & { t?(key: string, locale: string, params?: Params): string }) | null | undefined,
  key: string,
  requested: string,
  params?: Params,
): string {
  if (typeof i18n?.t !== 'function') return key;
  const locale = readerTextLocale(i18n, key, requested);
  return params === undefined ? i18n.t(key, locale) : i18n.t(key, locale, params);
}

/**
 * Every language the service reports, keyed by locale, and the same table with
 * the reader's platform language added. Where the declared language the reader
 * matches is a regional spelling of it, both read one table: the project's
 * names over the platform's. `undefined` when the service reports no
 * language, holds no translation, or cannot hand them over.
 *
 * ⛔ A service that throws is the caller's to survive, and to report where it
 * does. One language that fails fails the whole table, so an answer never mixes
 * the languages that were read with the fallback for the one that was not.
 */
export function readerTranslationTables(
  i18n: ReaderI18n | null | undefined,
  requested: string | undefined,
): ReaderTranslationTables | undefined {
  if (typeof i18n?.getLocales !== 'function' || typeof i18n.getTranslations !== 'function') return undefined;
  const reported = i18n.getLocales();
  const locales = Array.isArray(reported) ? reported.filter(isTag) : [];
  if (locales.length === 0) return undefined;
  const declared: Record<string, unknown> = {};
  for (const code of locales) {
    const data = i18n.getTranslations(code);
    if (data && typeof data === 'object') declared[code] = data;
  }
  let platform = declared;
  const tag = requested === undefined ? undefined : platformLanguageOf(requested);
  if (requested !== undefined && tag !== undefined) {
    const listed = locales.some((code) => platformLocaleTagOf(code) === tag);
    const matched = resolveLocaleAmong(requested, locales);
    const regional = matched !== undefined && platformLocaleTagOf(matched) === undefined && platformLanguageOf(matched) === tag
      ? matched
      : undefined;
    if (!listed || regional !== undefined) {
      const held = i18n.getTranslations(tag);
      const own = regional === undefined ? undefined : declared[regional];
      const data = isRecord(own) ? laidOver(held, own) : held;
      if (isRecord(data) && Object.keys(data).length > 0) {
        platform = {
          ...declared,
          ...(regional !== undefined ? { [regional]: data } : {}),
          ...(listed ? {} : { [tag]: data }),
        };
      }
    }
  }
  return Object.keys(platform).length > 0
    ? { declared: declared as TranslationBundle, platform: platform as TranslationBundle }
    : undefined;
}

/**
 * The table an item of `ownerPackageId` is translated from: the declared
 * languages when that package declares `i18n`, else the reader's platform
 * language too. The question is the one `itemTranslateOptions` asks, so an
 * item's table and its options cannot come from different rules.
 */
export function itemTranslationTable(
  i18n: ReaderI18n | null | undefined,
  tables: ReaderTranslationTables | undefined,
  ownerPackageId: string | null | undefined,
): TranslationBundle | undefined {
  if (tables === undefined) return undefined;
  return readsOwnLanguageOnly(i18n, ownerPackageId) ? tables.platform : tables.declared;
}

/**
 * What the labels one reader is shown are translated with, built once for the
 * read. `undefined`, so the authored labels stand, for a service that cannot
 * hand its translations over (no `getLocales` / `getTranslations`).
 *
 * ⛔ A service that throws is the caller's to survive
 * ({@link readerTranslationTables}).
 */
export function readerTranslation(
  i18n: ReaderI18n | null | undefined,
  requested: string,
): ReaderTranslation | undefined {
  if (typeof i18n?.getLocales !== 'function' || typeof i18n.getTranslations !== 'function') return undefined;
  const tables = readerTranslationTables(i18n, requested);
  const locale = readerLocale(i18n, requested);
  return {
    locale,
    forItem: (owner) => ({
      bundle: itemTranslationTable(i18n, tables, owner),
      options: itemTranslateOptions(i18n, locale, owner),
    }),
    forObject: (registry, objectName, served) => {
      const options = objectTranslateOptions(i18n, locale, registry, objectName, served);
      // The owner `objectTranslateOptions` reads, so the table and the options
      // cannot come from two packages.
      const owner = itemOwnerPackageId(options.packagedBase, served)
        ?? registeredItemOwnerPackageId(registry, 'object', objectName);
      return { bundle: itemTranslationTable(i18n, tables, owner), options };
    },
  };
}
