// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { pickSentenceLocale, platformLocaleNamedBy } from '@objectstack/core';
import { normalizeRecipientLocale } from '@objectstack/service-messaging';
import type { PlatformLocaleTag } from '@objectstack/spec/system';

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
 * The line in the language of the link's owner: their own stored language
 * (`sys_user.locale`), else their organization's, else English. A calendar app
 * fetches the feed with no person at it, so the request names no language.
 *
 * `organizationLocale` is asked only when the owner's own value names no
 * platform language. When it rejects, the line is English: the events are what
 * the person subscribed to, and none is dropped over the language of one line.
 */
export async function calendarFeedOpenLabel(
  ownerLocale: unknown,
  organizationLocale: () => Promise<string | undefined>,
): Promise<string> {
  const own = normalizeRecipientLocale(ownerLocale);
  if (platformLocaleNamedBy(own)) return CALENDAR_FEED_OPEN_LABELS[pickSentenceLocale([own], WRITTEN)];
  let shared: string | undefined;
  try {
    shared = await organizationLocale();
  } catch (err) {
    console.warn(`[calendar-feed] the organization's language could not be read, so a feed's own words are in English: ${String((err as Error)?.message ?? err)}`);
  }
  return CALENDAR_FEED_OPEN_LABELS[pickSentenceLocale([shared], WRITTEN)];
}
