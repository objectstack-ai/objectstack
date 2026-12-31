/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useEffect, useState } from 'react';
import { isValueDomainMember } from '@objectstack/spec/browser-safe';
import { resolveBuiltInLanguage } from '@object-ui/i18n';
import renamedZones from './timeZoneCities/renamed.js';

/** Zone id (as CLDR spells it) → the city's name in one language. */
export type TimeZoneCities = ReadonlyMap<string, string>;

/** A zone the picker offers. */
export interface TimeZoneOption {
  value: string;
  label: string;
}

function readPairs(packed: string): Map<string, string> {
  return new Map(
    packed.split('|').map((pair) => {
      const at = pair.indexOf('=');
      return [pair.slice(0, at), pair.slice(at + 1)] as const;
    }),
  );
}

/** One literal specifier per language, so each table is a chunk of its own. */
const CITY_LOADERS: Readonly<Record<string, () => Promise<{ default: string }>>> = {
  en: () => import('./timeZoneCities/en.js'),
  'zh-Hans': () => import('./timeZoneCities/zh-Hans.js'),
  'zh-Hant': () => import('./timeZoneCities/zh-Hant.js'),
  ja: () => import('./timeZoneCities/ja.js'),
  ko: () => import('./timeZoneCities/ko.js'),
  de: () => import('./timeZoneCities/de.js'),
  fr: () => import('./timeZoneCities/fr.js'),
  es: () => import('./timeZoneCities/es.js'),
  'pt-BR': () => import('./timeZoneCities/pt-BR.js'),
  ru: () => import('./timeZoneCities/ru.js'),
  ar: () => import('./timeZoneCities/ar.js'),
};

const loadedCities = new Map<string, TimeZoneCities>();

function cityTableOf(language: string): string {
  const tag = resolveBuiltInLanguage(language);
  return tag && Object.prototype.hasOwnProperty.call(CITY_LOADERS, tag) ? tag : 'en';
}

/** The city names of `language` if they are loaded, else `undefined`. */
export function loadedTimeZoneCities(language: string): TimeZoneCities | undefined {
  return loadedCities.get(cityTableOf(language));
}

/** Load the city names of `language`; a language without a table reads the English one. */
export async function loadTimeZoneCities(language: string): Promise<TimeZoneCities> {
  const tag = cityTableOf(language);
  const loaded = loadedCities.get(tag);
  if (loaded) return loaded;
  const cities = readPairs((await CITY_LOADERS[tag]()).default);
  loadedCities.set(tag, cities);
  return cities;
}

/** The city names of `language`; `undefined` until they are loaded. */
export function useTimeZoneCities(language: string) {
  const [, setLoads] = useState(0);
  useEffect(() => {
    let live = true;
    // English is loaded beside the reader's language: a city is found by either.
    // A table that cannot be fetched leaves the names the zone ids spell.
    void Promise.allSettled([loadTimeZoneCities(language), loadTimeZoneCities('en')]).then(() => {
      if (live) setLoads((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [language]);
  return loadedTimeZoneCities(language);
}

const cldrIdOf = readPairs(renamedZones);

/**
 * One id per zone, whichever of its two names it is written with: engines list
 * `Asia/Calcutta` where IANA now says `Asia/Kolkata`, and either can be stored.
 */
export function timeZoneKey(zone: string): string {
  return cldrIdOf.get(zone) ?? zone;
}

let zoneIdsCache: readonly string[] | undefined;

/**
 * Every zone that can be stored: `UTC`, which ICU's enumeration omits, then what
 * `Intl.supportedValuesOf('timeZone')` lists, kept only where the spec's
 * `iana_time_zone` membership test agrees. A runtime without the enumeration
 * offers `UTC` alone.
 */
export function timeZoneIds(): readonly string[] {
  if (zoneIdsCache) return zoneIdsCache;
  const supported = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
  const candidates = typeof supported === 'function' ? supported('timeZone') : [];
  zoneIdsCache = ['UTC', ...candidates.filter((zone) => zone !== 'UTC' && isValueDomainMember('iana_time_zone', zone))];
  return zoneIdsCache;
}

/** The city a zone id spells: `America/New_York` → `New York`. */
function cityInId(zone: string): string {
  return (zone.split('/').pop() ?? zone).replace(/_/g, ' ');
}

/** The zone's city in the language of `cities`, or the one its id spells. */
export function timeZoneCity(zone: string, cities: TimeZoneCities | undefined): string {
  return cities?.get(timeZoneKey(zone)) ?? cityInId(zone);
}

function offsetMinutes(format: Intl.DateTimeFormat, at: Date): number | undefined {
  const name = format.formatToParts(at).find((part) => part.type === 'timeZoneName')?.value ?? '';
  if (name === 'GMT') return 0;
  const match = /^GMT([+-])(\d{2}):(\d{2})/.exec(name);
  if (!match) return undefined;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === '-' ? -minutes : minutes;
}

function offsetText(minutes: number): string {
  const sign = minutes === 0 ? '±' : minutes < 0 ? '\u2212' : '+';
  const size = Math.abs(minutes);
  const rest = size % 60;
  return `${sign}${String(Math.floor(size / 60)).padStart(2, '0')}${rest ? `:${String(rest).padStart(2, '0')}` : ''}`;
}

const offsetCache = new Map<string, string>();

/**
 * The zone's offset as the curated time zones write it: `UTC+08`, or both
 * offsets of a zone that changes its clocks, `UTC+01/+02`. Empty when the
 * runtime cannot say.
 */
export function timeZoneOffset(zone: string, year: number = new Date().getUTCFullYear()): string {
  const key = `${year} ${zone}`;
  const cached = offsetCache.get(key);
  if (cached !== undefined) return cached;
  let text = '';
  try {
    const format = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' });
    const offsets = [0, 6]
      .map((month) => offsetMinutes(format, new Date(Date.UTC(year, month, 1))))
      .filter((minutes): minutes is number => minutes !== undefined)
      .sort((a, b) => a - b);
    if (offsets.length > 0) text = `UTC${[...new Set(offsets)].map(offsetText).join('/')}`;
  } catch {
    // A zone this runtime does not know has no offset to show.
  }
  offsetCache.set(key, text);
  return text;
}

/**
 * `(UTC+01/+02) Zurich`, the city in the language of `cities`. A stored value
 * the runtime knows no such zone for reads as stored.
 */
export function timeZoneLabel(zone: string, cities: TimeZoneCities | undefined): string {
  if (zone === 'UTC') return zone;
  const offset = timeZoneOffset(zone);
  return offset ? `(${offset}) ${timeZoneCity(zone, cities)}` : zone;
}

/** Case, accents and the id's underscores do not matter to a search. */
function searchable(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/_/g, ' ');
}

/** The zones a picker lists: the caller's common ones first, then every other. */
export function timeZoneOptions(
  common: readonly TimeZoneOption[],
  cities: TimeZoneCities | undefined,
): { common: readonly TimeZoneOption[]; rest: TimeZoneOption[] } {
  const listed = new Set(common.map((option) => timeZoneKey(option.value)));
  return {
    common,
    rest: timeZoneIds()
      .filter((zone) => !listed.has(timeZoneKey(zone)))
      .map((zone) => ({ value: zone, label: timeZoneLabel(zone, cities) })),
  };
}

/**
 * Whether `query` finds the zone: by its label, by its city in the reader's
 * language or in English, or by either of its IANA names.
 */
export function timeZoneMatches(option: TimeZoneOption, query: string, cities: TimeZoneCities | undefined): boolean {
  const needle = searchable(query.trim());
  if (needle === '') return true;
  const key = timeZoneKey(option.value);
  const texts = [option.label, option.value, key, timeZoneCity(option.value, cities)];
  const english = loadedTimeZoneCities('en');
  if (english) texts.push(timeZoneCity(option.value, english));
  for (const [iana, cldr] of cldrIdOf) if (cldr === key) texts.push(iana);
  return texts.some((text) => searchable(text).includes(needle));
}
