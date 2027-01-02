/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The address value shape, and the ONE formatting rule every address surface
 * renders it with.
 *
 * This module exists because the rule had exactly one implementation and only
 * one consumer could reach it (objectui#4037). `AddressField`'s readonly branch
 * collapsed a stored address to a formatted line, while the display (read)
 * registry the detail page uses mapped `address` straight to `JsonCellRenderer`
 * — so the same stored value rendered as `Street, City, State ZIP, Country` in
 * a readonly form and as `{"street":"…","city":"…"}` on the detail page.
 *
 * The fix keeps ONE definition rather than a second copy next to the renderer:
 * a duplicated rule is a rule that drifts, and two spellings of the same
 * address on two surfaces of one app is the very failure the issue reports.
 *
 * Deliberately pure — no React, no component imports — so the eager
 * `@object-ui/fields` barrel can use it for cell rendering without pulling
 * `AddressField` (and its inputs) out of the lazily-loaded widget chunk.
 */

import { ISO_3166_ALPHA2_ENGLISH_NAMES, isValueDomainMember } from '@objectstack/spec/browser-safe';
import type { AddressValue } from '@objectstack/spec/data';

/**
 * Address data structure — `z.input` of `@objectstack/spec`'s
 * `AddressValueSchema`, which is what the platform stores and what
 * `/api/v1/data/**` serves back.
 *
 * The postal code is spelled `postalCode` (objectstack#5143). `AddressField`
 * used to read and write `zipCode`, a key that appears nowhere in the spec, so
 * the stored postal code never reached the input — and whatever the user then
 * typed into that apparently-empty box was written under a key
 * `AddressValueSchema` strips: lost outright on a new record, and on an
 * existing one silently discarded while the stale stored value survived. (A
 * postal code nobody touched did survive an unrelated edit, because the write
 * spread the whole stored object through; the issue's account of that half is
 * corrected in `AddressField.postalCode.test.tsx`.) One name, on both sides:
 * the contract's.
 *
 * IMPORTED rather than declared since objectui#4167. rc.6 publishes
 * `AddressValue` under this exact name, and the local copy — whose own comment
 * already claimed to be "the part names of `AddressSchema`" — declared five of
 * the seven parts. `countryCode` and `formatted` were missing, which is
 * objectstack#4115's failure class precisely: a canonical CLAIM over a narrower
 * shape, believed by the next reader. The claim is now the code.
 *
 * `AddressField` draws five inputs for the seven parts. `formatted` is a derived
 * one-line rendering of the parts (what this module computes), and `countryCode`
 * is written with `country` by the one country input (objectstack#47108). A part
 * no input writes is kept by the `{ ...address }` spread in `handleFieldChange`.
 *
 * The declaration moved here (objectui#4037) so the display cell renderer and
 * the widget share one definition; the SOURCE of that definition is the spec.
 */
export type { AddressValue };

/**
 * The shape written by builds up to and including 17.0.0-rc.1, whose postal
 * code landed under `zipCode` (objectstack#5143). Read-time compatibility ONLY,
 * and deliberately not part of {@link AddressValue}: authoring code must not be
 * able to spell `zipCode`, and nothing here ever writes it back — the first
 * edit of any part normalizes the record onto `postalCode` (see
 * `AddressField`'s `handleFieldChange`). This is not a producer alias to be
 * honoured forever; it exists to carry data THIS widget mis-wrote, and can go
 * once no such data remains.
 */
export type LegacyAddressValue = AddressValue & { zipCode?: string };

/** Postal code of a stored address, preferring the canonical key. */
export function readPostalCode(addr: AddressValue): string | undefined {
  return addr.postalCode ?? (addr as LegacyAddressValue).zipCode;
}

/**
 * One address part, normalized for joining: absent, non-string and
 * whitespace-only parts all collapse to `''` so the caller's `filter(Boolean)`
 * drops them. This is what keeps a partial address free of dangling separators
 * and of the string `undefined`.
 */
function part(value: unknown): string {
  if (value == null) return '';
  return String(value).trim();
}

/**
 * Whether no part of an address is filled: every value it holds is absent or
 * whitespace. The parts with no input of their own (`countryCode`, `formatted`)
 * count too, so an address that holds only those is not blank. The server's
 * `required` check calls the same values empty (`isEmptyForRequired`,
 * `@objectstack/core`).
 */
export function isBlankAddress(addr: AddressValue): boolean {
  return Object.values(addr).every((value) => part(value) === '');
}

/** The `valueDomain` of a country code, whose members are the country list. */
export const COUNTRY_CODE_VALUE_DOMAIN = 'iso_3166_alpha2';

/** Whether `field` is a text field the `iso_3166_alpha2` domain governs. */
export function isCountryCodeField(field: unknown): boolean {
  return (field as { valueDomain?: unknown } | null | undefined)?.valueDomain === COUNTRY_CODE_VALUE_DOMAIN;
}

/** Whether `code` is a country code the platform accepts. */
export function isCountryCode(code: unknown): code is string {
  return typeof code === 'string' && isValueDomainMember(COUNTRY_CODE_VALUE_DOMAIN, code);
}

let codesCache: readonly string[] | undefined;

/**
 * Every country code, in code order: the two-letter codes the spec's own
 * membership test accepts, so the list is the server's and not a second one.
 */
export function countryCodes(): readonly string[] {
  if (!codesCache) {
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
    codesCache = letters.flatMap((a) => letters.map((b) => a + b)).filter(isCountryCode);
  }
  return codesCache;
}

const regionNames = new Map<string, Intl.DisplayNames | undefined>();

/**
 * A country's name in `locale`; the code itself where the runtime has no name
 * for it. Chinese, in either script, takes CLDR's short names (台湾, 香港, 澳门),
 * by the maintainer's ruling on objectstack#47108. Any other language takes the
 * long ones. US English, the language addresses store the name in, reads the
 * stored names, so the name picked is the name stored (objectstack#47901).
 */
export function countryName(code: string, locale: string): string {
  if (locale === 'en' || locale === 'en-US') return storedCountryName(code);
  if (!regionNames.has(locale)) {
    let names: Intl.DisplayNames | undefined;
    try {
      names = new Intl.DisplayNames([locale], { type: 'region', style: /^zh\b/i.test(locale) ? 'short' : 'long' });
    } catch {
      // A malformed locale tag: the codes are shown.
    }
    regionNames.set(locale, names);
  }
  return regionNames.get(locale)?.of(code) ?? code;
}

/** Lower case, no accents: "cote d'ivoire" finds "Côte d’Ivoire". */
function searchable(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/’/g, "'").trim().toLowerCase();
}

export interface CountryOption {
  code: string;
  label: string;
  /** The reader's name and the English ones, so any of them finds the country. */
  names: string[];
}

const optionsByLocale = new Map<string, CountryOption[]>();

/** Every country under its name in `locale`, in that language's order. */
export function countryOptions(locale: string): CountryOption[] {
  let options = optionsByLocale.get(locale);
  if (!options) {
    options = countryCodes()
      .map((code) => {
        const label = countryName(code, locale);
        return { code, label, names: [label, storedCountryName(code), ...otherStoredNames(code)].map(searchable) };
      })
      .sort((a, b) => a.label.localeCompare(b.label, locale));
    optionsByLocale.set(locale, options);
  }
  return options;
}

/** The best match first: the code or a whole name, then a name's start, then any part of one. */
export function matchingCountries(options: CountryOption[], query: string): { found: CountryOption[]; exact: boolean } {
  const wanted = searchable(query);
  if (!wanted) return { found: options, exact: false };
  const ranked: CountryOption[][] = [[], [], []];
  for (const option of options) {
    if (option.code.toLowerCase() === wanted || option.names.includes(wanted)) ranked[0].push(option);
    else if (option.names.some((name) => name.startsWith(wanted))) ranked[1].push(option);
    else if (option.names.some((name) => name.includes(wanted))) ranked[2].push(option);
  }
  return { found: ranked.flat(), exact: ranked[0].length > 0 };
}

/**
 * The country list as the options a filter offers: the code is the value, the
 * name in `locale` the label. With a `query`, only what the form's own picker
 * finds for it, best match first.
 */
export function countryChoices(locale: string, query = ''): Array<{ value: string; label: string }> {
  return matchingCountries(countryOptions(locale), query).found.map(({ code, label }) => ({ value: code, label }));
}

/**
 * The name `value` reads as where `field` holds a country code: `undefined` for
 * any other field, and for a value that is no code, which is shown as stored.
 */
export function countryFieldText(field: unknown, value: unknown, locale: string): string | undefined {
  return isCountryCodeField(field) && isCountryCode(value) ? countryName(value, locale) : undefined;
}

/**
 * The name an address stores in `country` for a country picked from the list
 * (objectstack#47108). English whatever the reader's language: one country is
 * stored under one name, which rules and reports can compare. The reader sees
 * {@link addressCountry}. The ONE place that decides the stored name, and not
 * this browser's own CLDR, which names four countries differently from another
 * browser's (objectstack#47901).
 */
export function storedCountryName(code: string): string {
  return ISO_3166_ALPHA2_ENGLISH_NAMES[code] ?? code;
}

/**
 * The other English names a browser's own CLDR gave and an address may hold
 * from before the stored name was fixed (objectstack#47901). Read only.
 */
const OTHER_STORED_NAMES: Readonly<Record<string, string>> = {
  FK: 'Falkland Islands (Islas Malvinas)',
  HK: 'Hong Kong SAR China',
  MO: 'Macao SAR China',
  PS: 'Palestinian Territories',
};

function otherStoredNames(code: string): string[] {
  return code in OTHER_STORED_NAMES ? [OTHER_STORED_NAMES[code]] : [];
}

/**
 * The country of an address as the reader sees it, and its code when the two
 * stored keys agree. They agree when `country` is blank, the code itself, the
 * name stored for it or the one another browser stored before; the name is then
 * shown in `locale`. Where they differ
 * `country` is right and shown as stored: an address edited by an older form
 * kept its first code under a new name.
 */
export function addressCountry(addr: AddressValue, locale?: string): { code?: string; text: string } {
  const country = part(addr.country);
  const code = part(addr.countryCode);
  if (!isCountryCode(code)) return { text: country || code };
  const agrees = [code, storedCountryName(code), ...otherStoredNames(code)].some((name) => name.toLowerCase() === country.toLowerCase());
  return !country || agrees ? { code, text: countryName(code, locale || 'en') } : { text: country };
}

/**
 * Language subtags whose addresses are conventionally written LARGEST-FIRST —
 * country, then region, then city, then street (objectui#4028).
 *
 * Deliberately a language-subtag set and not a country table. The two candidate
 * channels were compared before picking this one:
 *
 *   - The ADDRESS's own country (`countryCode`) would be the more correct
 *     channel — an address format is a property of where the mail goes, not of
 *     who is reading — but only an address whose country was picked from the
 *     list has one. A `country` free-text match ("中国" / "China" / "PRC")
 *     would be a name-guessing table, invented here rather than derived from
 *     anything.
 *   - The reader's DISPLAY LOCALE is the channel this repo already resolves
 *     once, for every display formatter, through `useDisplayLocale()` (tenant
 *     regional default -> active UI language -> `'en'`; objectui#4033/#4468).
 *     Both callers pass that, so a stored address reads the same way in a
 *     readonly form and in a grid cell.
 *
 * The limit is stated rather than hidden: a `zh` reader looking at a US address
 * gets it largest-first. That is the reading order their own locale writes
 * addresses in, and it is the trade an often empty `countryCode` channel forces
 * today; the refinement is a follow-up, not a silent assumption.
 *
 * Region subtags are ignored (`zh-CN`, `zh-Hant-TW` and `zh` all match) — the
 * convention here follows the language, and `useDisplayLocale()` can serve any
 * of those spellings.
 */
const LARGE_TO_SMALL_LANGUAGES = new Set(['zh', 'ja', 'ko']);

/** Primary language subtag of a BCP-47 tag, lowercased (`'zh-CN'` -> `'zh'`). */
function languageOf(locale: string | undefined): string {
  return (locale || '').split(/[-_]/)[0].toLowerCase();
}

/**
 * Formats a stored address as a single line, in the part order the reader's
 * locale writes addresses in.
 *
 * Two orders, and the second is exactly the first reversed:
 *
 *   - **small-to-large** (default; `en` and every Latin/Cyrillic/Arabic locale
 *     this repo ships) — `Street, City, State ZIP, Country`. Unchanged from
 *     what `AddressField`'s readonly branch has always produced, so English and
 *     provider-less rendering are byte-identical to before.
 *   - **large-to-small** ({@link LARGE_TO_SMALL_LANGUAGES}) — `Country, ZIP
 *     State, City, Street`. A `zh` console rendering a Chinese address
 *     largest-first is the whole point of objectui#4028: `中国, 310000 浙江,
 *     杭州, 中策路 1 号` rather than the US-ordered line it produced before.
 *
 * Only the ORDER varies. The separator stays `', '` in both, because that is
 * not what the issue reports and because these lines carry mixed-script data —
 * a US address read on a `zh` console would look stranger under fullwidth
 * punctuation than under the comma it already has.
 *
 * The state/postal-code pair keeps its one comma-delimited group in both
 * orders, space-separated inside it ("CA 94102" / "310000 浙江"); either part
 * alone occupies the group by itself. Missing parts are dropped rather than
 * spaced over, so a street-only address is `"中策路 1 号"` and never `", , ,"`.
 *
 * Returns `''` when no part is usable — callers decide what an empty address
 * looks like (an `EmptyValue` placeholder for the cell renderer), and a value
 * carrying no recognized part at all is NOT silently blanked: see
 * `AddressCellRenderer`, which falls back to JSON so unknown data stays visible.
 *
 * @param locale - BCP-47 tag from `useDisplayLocale()`. Omitted (tests, and any
 *   caller with no React context) means the small-to-large default, which is
 *   what this function did unconditionally before objectui#4028.
 */
export function formatAddress(addr: AddressValue, locale?: string): string {
  const street = part(addr.street);
  const city = part(addr.city);
  const state = part(addr.state);
  const postalCode = part(readPostalCode(addr));
  const country = addressCountry(addr, locale).text;

  if (LARGE_TO_SMALL_LANGUAGES.has(languageOf(locale))) {
    const postalAndState = [postalCode, state].filter(Boolean).join(' ');
    return [country, postalAndState, city, street].filter(Boolean).join(', ');
  }

  const stateAndPostal = [state, postalCode].filter(Boolean).join(' ');
  return [street, city, stateAndPostal, country].filter(Boolean).join(', ');
}
