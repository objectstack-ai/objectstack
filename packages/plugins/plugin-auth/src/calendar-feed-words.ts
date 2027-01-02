// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { pickSentenceLocale, platformLocaleNamedBy } from '@objectstack/core';
import { translateMetaList } from '@objectstack/rest';
import { normalizeRecipientLocale } from '@objectstack/service-messaging';
import type { PlatformLocaleTag } from '@objectstack/spec/system';
import { resolveI18nLabel, type I18nLabel } from '@objectstack/spec/ui';

import type { CalendarViewNaming } from './calendar-feed-source.js';

/**
 * The words a calendar feed writes itself, in every platform language: the
 * line in front of a record's address in each event's description.
 *
 * The words before the colon are the ones the help text of
 * `sys_calendar_feed.record_url_base` quotes in the same language;
 * `calendar-feed-words.test.ts` holds the two together.
 */
export const CALENDAR_FEED_OPEN_LABELS = {
  en: 'Open in the platform:',
  'zh-Hans': '在平台中打开：',
  'zh-Hant': '在平台中開啟：',
  es: 'Abrir en la plataforma:',
  ar: 'فتح في المنصة:',
  fr: 'Ouvrir dans la plateforme\u00A0:',
  'pt-BR': 'Abrir na plataforma:',
  ru: 'Открыть в платформе:',
  de: 'In der Plattform öffnen:',
  ja: 'プラットフォームで開く：',
  ko: '플랫폼에서 열기:',
} as const satisfies Record<PlatformLocaleTag, string>;

const WRITTEN = Object.keys(CALENDAR_FEED_OPEN_LABELS) as PlatformLocaleTag[];

/**
 * The language a feed is written in: its owner's own stored one
 * (`sys_user.locale`), else their organization's, else the app's default.
 * `undefined` when none is named. A calendar app fetches the feed with no
 * person at it, so the request names no language.
 *
 * `organizationLocale` is asked only when the owner's own value names no
 * platform language. When it rejects, no language is named: the events are
 * what the person subscribed to, and none is dropped over the language of the
 * words around them.
 */
export async function calendarFeedLanguage(
  ownerLocale: unknown,
  organizationLocale: () => Promise<string | undefined>,
): Promise<string | undefined> {
  const own = normalizeRecipientLocale(ownerLocale);
  if (platformLocaleNamedBy(own)) return own;
  try {
    return await organizationLocale();
  } catch (err) {
    console.warn(`[calendar-feed] the organization's language could not be read, so a feed's own words are in English and its name is as written: ${String((err as Error)?.message ?? err)}`);
    return undefined;
  }
}

/** The line in front of a record's address in `language`, else in English. */
export function calendarFeedOpenLabel(language: string | undefined): string {
  return CALENDAR_FEED_OPEN_LABELS[pickSentenceLocale([language], WRITTEN)];
}

/** Where the translations of a metadata document are read. */
interface TranslationServices {
  getI18n(): unknown;
  getServedRead(): unknown;
}

/** `document` in `language`, as every `/meta` read translates it (`translateMetaList`). */
async function translatedDocument(
  type: 'view' | 'object',
  document: Record<string, any>,
  language: string,
  services: TranslationServices,
): Promise<Record<string, any>> {
  const [translated] = await translateMetaList({
    resolveI18nService: async () => services.getI18n(),
    resolveProtocol: async () => services.getServedRead(),
    requestLocale: () => language,
  }, type, [document]) as [Record<string, any>];
  return translated;
}

/**
 * `object` in `language`, which the option labels of an event's title are read
 * from: the labels the console shows the owner. With no `language`, or where
 * the translations cannot be read (which is logged), it is as declared.
 */
export async function calendarFeedObject(
  object: Record<string, any>,
  language: string | undefined,
  services: TranslationServices,
): Promise<Record<string, any>> {
  if (!language) return object;
  try {
    return await translatedDocument('object', object, language, services);
  } catch (err) {
    console.warn(`[calendar-feed] the translations of an object's option labels could not be read, so events are titled by them as declared: ${String((err as Error)?.message ?? err)}`);
    return object;
  }
}

/**
 * The view's name in `language`, as the console names the view: the served
 * document's label, translated by the function every `/meta` read translates
 * it with (`translateMetaList`: the catalog's
 * `objects.<object>._views.<view>.label`, which a label changed after the
 * package shipped it is not looked up in), and an inline locale map read by
 * the console's rule (`resolveI18nLabel`). ⛔ No lookup of its own.
 *
 * With no `language` the label is not translated. Translations that cannot be
 * read leave the label as written, and are logged.
 */
export async function calendarViewName(
  { label, fallback, translatedOn }: CalendarViewNaming,
  language: string | undefined,
  services: TranslationServices,
): Promise<string> {
  let served = label;
  if (translatedOn && language) {
    try {
      served = translatedOn.labelOf(await translatedDocument(translatedOn.type, translatedOn.document, language, services));
    } catch (err) {
      console.warn(`[calendar-feed] the translations of a calendar view's name could not be read, so it is named as written: ${String((err as Error)?.message ?? err)}`);
    }
  }
  return resolveI18nLabel(served as I18nLabel | undefined, language)?.trim() || fallback;
}
