// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Standard value-domain MEMBERSHIP: the one predicate the settings door
 * (`Specifier.valueDomain`) and the record write path (`Field.valueDomain`)
 * both ask, and the per-domain tests behind it. The
 * vocabulary itself, and why each domain is judged the way it is, are
 * `ValueDomainSchema` and the module header of `./value-domain.zod.ts`.
 *
 * Zod-free (a type-only import of the vocabulary), so a browser's first load
 * and `@objectstack/formula` read the predicate without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

import { CURRENCY_FRACTION_DIGITS } from '../data/currency-fraction-digits';
import type { ValueDomain } from './value-domain.zod';

/**
 * `iana_time_zone` membership — the `Intl.DateTimeFormat` probe (see the
 * module header for why the enumeration is NOT the definition).
 */
function isIanaTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * The 249 officially assigned ISO 3166-1 alpha-2 codes — the explicit list the
 * module header argues no standard-library oracle can replace. Exported for
 * the structural pins (count, spelling) and for the settings door's own pins;
 * membership questions go through {@link isValueDomainMember}.
 */
export const ISO_3166_ALPHA2_CODES: ReadonlySet<string> = new Set(
  (
    'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ ' +
    'BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
    'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ ' +
    'DE DJ DK DM DO DZ ' +
    'EC EE EG EH ER ES ET ' +
    'FI FJ FK FM FO FR ' +
    'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY ' +
    'HK HM HN HR HT HU ' +
    'ID IE IL IM IN IO IQ IR IS IT ' +
    'JE JM JO JP ' +
    'KE KG KH KI KM KN KP KR KW KY KZ ' +
    'LA LB LC LI LK LR LS LT LU LV LY ' +
    'MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ ' +
    'NA NC NE NF NG NI NL NO NP NR NU NZ ' +
    'OM ' +
    'PA PE PF PG PH PK PL PM PN PR PS PT PW PY ' +
    'QA ' +
    'RE RO RS RU RW ' +
    'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ ' +
    'TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ ' +
    'UA UG UM US UY UZ ' +
    'VA VC VE VG VI VN VU ' +
    'WF WS ' +
    'YE YT ' +
    'ZA ZM ZW'
  ).split(' '),
);

/**
 * The English name of every code in {@link ISO_3166_ALPHA2_CODES}: what an
 * address stores in `country` for a country picked from the list, and the
 * English label of a country picker.
 *
 * Written out because `Intl.DisplayNames` is no fixed source (#47901): the
 * browsers and the server carry different CLDR builds, and one country was
 * stored under two names. Measured over all codes, Chromium 159 and Node's
 * CLDR 48 differ on four. The names are CLDR 48's long English ones; those
 * four (`FK`, `HK`, `MO`, `PS`) take CLDR's short form.
 *
 * ⚠ These are STORED values. A changed name leaves the addresses that hold the
 * old one, so a reader of stored addresses must go on accepting it.
 */
export const ISO_3166_ALPHA2_ENGLISH_NAMES: Readonly<Record<string, string>> = Object.freeze({
  AD: 'Andorra',
  AE: 'United Arab Emirates',
  AF: 'Afghanistan',
  AG: 'Antigua & Barbuda',
  AI: 'Anguilla',
  AL: 'Albania',
  AM: 'Armenia',
  AO: 'Angola',
  AQ: 'Antarctica',
  AR: 'Argentina',
  AS: 'American Samoa',
  AT: 'Austria',
  AU: 'Australia',
  AW: 'Aruba',
  AX: 'Åland Islands',
  AZ: 'Azerbaijan',
  BA: 'Bosnia & Herzegovina',
  BB: 'Barbados',
  BD: 'Bangladesh',
  BE: 'Belgium',
  BF: 'Burkina Faso',
  BG: 'Bulgaria',
  BH: 'Bahrain',
  BI: 'Burundi',
  BJ: 'Benin',
  BL: 'St. Barthélemy',
  BM: 'Bermuda',
  BN: 'Brunei',
  BO: 'Bolivia',
  BQ: 'Caribbean Netherlands',
  BR: 'Brazil',
  BS: 'Bahamas',
  BT: 'Bhutan',
  BV: 'Bouvet Island',
  BW: 'Botswana',
  BY: 'Belarus',
  BZ: 'Belize',
  CA: 'Canada',
  CC: 'Cocos (Keeling) Islands',
  CD: 'Congo - Kinshasa',
  CF: 'Central African Republic',
  CG: 'Congo - Brazzaville',
  CH: 'Switzerland',
  CI: 'Côte d’Ivoire',
  CK: 'Cook Islands',
  CL: 'Chile',
  CM: 'Cameroon',
  CN: 'China',
  CO: 'Colombia',
  CR: 'Costa Rica',
  CU: 'Cuba',
  CV: 'Cape Verde',
  CW: 'Curaçao',
  CX: 'Christmas Island',
  CY: 'Cyprus',
  CZ: 'Czechia',
  DE: 'Germany',
  DJ: 'Djibouti',
  DK: 'Denmark',
  DM: 'Dominica',
  DO: 'Dominican Republic',
  DZ: 'Algeria',
  EC: 'Ecuador',
  EE: 'Estonia',
  EG: 'Egypt',
  EH: 'Western Sahara',
  ER: 'Eritrea',
  ES: 'Spain',
  ET: 'Ethiopia',
  FI: 'Finland',
  FJ: 'Fiji',
  FK: 'Falkland Islands',
  FM: 'Micronesia',
  FO: 'Faroe Islands',
  FR: 'France',
  GA: 'Gabon',
  GB: 'United Kingdom',
  GD: 'Grenada',
  GE: 'Georgia',
  GF: 'French Guiana',
  GG: 'Guernsey',
  GH: 'Ghana',
  GI: 'Gibraltar',
  GL: 'Greenland',
  GM: 'Gambia',
  GN: 'Guinea',
  GP: 'Guadeloupe',
  GQ: 'Equatorial Guinea',
  GR: 'Greece',
  GS: 'South Georgia & South Sandwich Islands',
  GT: 'Guatemala',
  GU: 'Guam',
  GW: 'Guinea-Bissau',
  GY: 'Guyana',
  HK: 'Hong Kong',
  HM: 'Heard & McDonald Islands',
  HN: 'Honduras',
  HR: 'Croatia',
  HT: 'Haiti',
  HU: 'Hungary',
  ID: 'Indonesia',
  IE: 'Ireland',
  IL: 'Israel',
  IM: 'Isle of Man',
  IN: 'India',
  IO: 'British Indian Ocean Territory',
  IQ: 'Iraq',
  IR: 'Iran',
  IS: 'Iceland',
  IT: 'Italy',
  JE: 'Jersey',
  JM: 'Jamaica',
  JO: 'Jordan',
  JP: 'Japan',
  KE: 'Kenya',
  KG: 'Kyrgyzstan',
  KH: 'Cambodia',
  KI: 'Kiribati',
  KM: 'Comoros',
  KN: 'St. Kitts & Nevis',
  KP: 'North Korea',
  KR: 'South Korea',
  KW: 'Kuwait',
  KY: 'Cayman Islands',
  KZ: 'Kazakhstan',
  LA: 'Laos',
  LB: 'Lebanon',
  LC: 'St. Lucia',
  LI: 'Liechtenstein',
  LK: 'Sri Lanka',
  LR: 'Liberia',
  LS: 'Lesotho',
  LT: 'Lithuania',
  LU: 'Luxembourg',
  LV: 'Latvia',
  LY: 'Libya',
  MA: 'Morocco',
  MC: 'Monaco',
  MD: 'Moldova',
  ME: 'Montenegro',
  MF: 'St. Martin',
  MG: 'Madagascar',
  MH: 'Marshall Islands',
  MK: 'North Macedonia',
  ML: 'Mali',
  MM: 'Myanmar (Burma)',
  MN: 'Mongolia',
  MO: 'Macao',
  MP: 'Northern Mariana Islands',
  MQ: 'Martinique',
  MR: 'Mauritania',
  MS: 'Montserrat',
  MT: 'Malta',
  MU: 'Mauritius',
  MV: 'Maldives',
  MW: 'Malawi',
  MX: 'Mexico',
  MY: 'Malaysia',
  MZ: 'Mozambique',
  NA: 'Namibia',
  NC: 'New Caledonia',
  NE: 'Niger',
  NF: 'Norfolk Island',
  NG: 'Nigeria',
  NI: 'Nicaragua',
  NL: 'Netherlands',
  NO: 'Norway',
  NP: 'Nepal',
  NR: 'Nauru',
  NU: 'Niue',
  NZ: 'New Zealand',
  OM: 'Oman',
  PA: 'Panama',
  PE: 'Peru',
  PF: 'French Polynesia',
  PG: 'Papua New Guinea',
  PH: 'Philippines',
  PK: 'Pakistan',
  PL: 'Poland',
  PM: 'St. Pierre & Miquelon',
  PN: 'Pitcairn Islands',
  PR: 'Puerto Rico',
  PS: 'Palestine',
  PT: 'Portugal',
  PW: 'Palau',
  PY: 'Paraguay',
  QA: 'Qatar',
  RE: 'Réunion',
  RO: 'Romania',
  RS: 'Serbia',
  RU: 'Russia',
  RW: 'Rwanda',
  SA: 'Saudi Arabia',
  SB: 'Solomon Islands',
  SC: 'Seychelles',
  SD: 'Sudan',
  SE: 'Sweden',
  SG: 'Singapore',
  SH: 'St. Helena',
  SI: 'Slovenia',
  SJ: 'Svalbard & Jan Mayen',
  SK: 'Slovakia',
  SL: 'Sierra Leone',
  SM: 'San Marino',
  SN: 'Senegal',
  SO: 'Somalia',
  SR: 'Suriname',
  SS: 'South Sudan',
  ST: 'São Tomé & Príncipe',
  SV: 'El Salvador',
  SX: 'Sint Maarten',
  SY: 'Syria',
  SZ: 'Eswatini',
  TC: 'Turks & Caicos Islands',
  TD: 'Chad',
  TF: 'French Southern Territories',
  TG: 'Togo',
  TH: 'Thailand',
  TJ: 'Tajikistan',
  TK: 'Tokelau',
  TL: 'Timor-Leste',
  TM: 'Turkmenistan',
  TN: 'Tunisia',
  TO: 'Tonga',
  TR: 'Türkiye',
  TT: 'Trinidad & Tobago',
  TV: 'Tuvalu',
  TW: 'Taiwan',
  TZ: 'Tanzania',
  UA: 'Ukraine',
  UG: 'Uganda',
  UM: 'U.S. Outlying Islands',
  US: 'United States',
  UY: 'Uruguay',
  UZ: 'Uzbekistan',
  VA: 'Vatican City',
  VC: 'St. Vincent & Grenadines',
  VE: 'Venezuela',
  VG: 'British Virgin Islands',
  VI: 'U.S. Virgin Islands',
  VN: 'Vietnam',
  VU: 'Vanuatu',
  WF: 'Wallis & Futuna',
  WS: 'Samoa',
  YE: 'Yemen',
  YT: 'Mayotte',
  ZA: 'South Africa',
  ZM: 'Zambia',
  ZW: 'Zimbabwe',
});

/**
 * One membership test per domain — a `Record` over the vocabulary, so a
 * member added to `ValueDomainSchema` without a definition here fails
 * to compile rather than becoming a declared-but-unenforceable domain.
 */
const DOMAIN_MEMBERSHIP: Readonly<Record<ValueDomain, (value: string) => boolean>> = {
  iana_time_zone: isIanaTimeZone,
  iso_4217_currency: (value) => Object.prototype.hasOwnProperty.call(CURRENCY_FRACTION_DIGITS, value),
  iso_3166_alpha2: (value) => ISO_3166_ALPHA2_CODES.has(value),
};

/**
 * Is `value` a member of `domain`? THE shared membership predicate — the one
 * answer the settings door and the record write path both give, so a value
 * accepted in Settings is the same value accepted in a field and vice versa.
 *
 * Judges a single string exactly as written (no trimming, no case folding of
 * its own — the time-zone probe's case-insensitivity is the probe's, and the
 * two code domains are exact uppercase). Element-wise iteration over a
 * multi-value carrier, and the prose a refusal message needs, are the
 * caller's: this function answers membership and nothing else.
 *
 * Total over the vocabulary AND closed outside it: a `domain` that is not a
 * member — including one that names an `Object.prototype` member such as
 * `toString`, `valueOf`, `constructor` or `__proto__` — answers `false`. It
 * never throws and never answers a non-boolean, so a caller reaching this
 * published export from plain JS or from metadata cannot get a membership
 * false positive out of an unknown domain word. See the guard's own comment.
 */
export function isValueDomainMember(domain: ValueDomain, value: string): boolean {
  // ⛔ The own-property guard is load-bearing, not defensive noise. `domain` is
  // typed, but this function is PUBLISHED (`api-surface/shared.json`), so a
  // plain-JS consumer — or any caller handing over a domain string read from
  // METADATA rather than written in source — arrives with no type checking at
  // all, and metadata-sourced strings are exactly where `constructor` and
  // `toString` show up. `DOMAIN_MEMBERSHIP` is an object literal, so it
  // inherits `Object.prototype` and a bare `DOMAIN_MEMBERSHIP[domain]` resolves
  // a prototype member for such a word: measured on the baseline, `toString`
  // answered `'[object Object]'` (a truthy STRING), `valueOf` and `constructor`
  // answered truthy OBJECTS, and `__proto__`, `nope` and `''` threw a
  // `TypeError` off a non-callable. A predicate whose whole job is to refuse
  // non-members therefore failed OPEN on three of them.
  //
  // The guard collapses every off-vocabulary domain onto one answer — `false`,
  // never truthy and never a throw — whether it is prototype-resolvable or
  // plainly absent. It narrows: nothing that was accepted before is refused
  // now, because every accepted `domain` is an own key. It is the same
  // spelling the `iso_4217_currency` definition above already uses.
  //
  // ⛔ Not `Object.create(null)` for the record: the null prototype would turn
  // the truthy answers into throws rather than into `false`, and it would cost
  // the `Readonly<Record<ValueDomain, …>>` annotation that makes a vocabulary
  // member added without a definition fail to COMPILE — the guarantee the
  // record's own doc comment above exists to state.
  if (!Object.prototype.hasOwnProperty.call(DOMAIN_MEMBERSHIP, domain)) return false;
  return DOMAIN_MEMBERSHIP[domain](value);
}
