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
