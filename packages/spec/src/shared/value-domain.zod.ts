// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Standard value domains: one closed vocabulary and one membership predicate for settings and fields.
 *
 * `Specifier.valueDomain` (settings) and `Field.valueDomain` (objects) both
 * reference the schema below and both are judged by the predicate below.
 *
 * Maintainer ruling 2026-09-02 (A on the field-level card, verbatim 「同意」):
 * `FieldSchema` gains a `valueDomain` slot whose vocabulary is exactly the
 * settings specifier's three members — one closed vocabulary and one
 * membership predicate shared by settings specifiers and object fields; the
 * vocabulary does not widen. Before that ruling the vocabulary lived in
 * `system/settings-manifest.zod.ts` and the predicate lived in
 * `service-settings` only, so a second declaring surface would have meant a
 * second copy of both. This module is the one home; `SpecifierValueDomainSchema`
 * is an alias of {@link ValueDomainSchema} (same name, same three members, same
 * shape — nothing consuming it moved).
 *
 * ## Why the PREDICATE lives in `packages/spec` at all
 *
 * Prime Directive #2 keeps business logic out of the spec, and the earlier
 * TSDoc of this vocabulary read that as "the list does not live here". The
 * ruling above settles it the other way for this one predicate, on the same
 * footing as the package's existing shared verdicts: `filterVerdict`, the
 * comparand-shape door. Each is a pure, dependency-free function two or more
 * doors must answer IDENTICALLY — and "the same answer on both doors" is
 * exactly what a shared contract is for. The predicate takes no I/O, holds no
 * state, and reads no runtime service; the write path (engine) and the
 * settings door call it, they do not re-derive it.
 *
 * ## The definitions of membership, per domain
 *
 * "The IANA time zone database" and "what this Node happens to enumerate" are
 * measurably different sets, and picking the wrong one rejects legal values.
 * Every definition below was measured on the repo's Node 22 baseline
 * (v22.22.2, full-icu); the shared test re-measures each trap so drift goes
 * red instead of rotting.
 *
 * - `iana_time_zone` — an IANA/tzdb zone identifier (`UTC`, `Asia/Kolkata`,
 *   `Europe/Kyiv`). **Membership is the `Intl.DateTimeFormat` probe**
 *   (construct with `{ timeZone: value }`, catch the `RangeError`) — the
 *   definition `isValidTimeZone` in
 *   `packages/core/src/security/resolve-authz-context.ts` and
 *   `localization.manifest.test.ts` already use.
 *   NOT `Intl.supportedValuesOf('timeZone')`: measured, it returns 418 CLDR
 *   *canonical* names and omits `UTC` (this platform's own declared default),
 *   `Asia/Kolkata` (a curated option in the shipped localization manifest),
 *   `Europe/Kyiv`, `Asia/Ho_Chi_Minh`, `US/Eastern` and `GMT` — ICU keeps the
 *   old spellings (`Asia/Calcutta`, `Europe/Kiev`) as its canonical names, so
 *   testing membership against that list rejects values every runtime accepts.
 *   The probe is case-insensitive (`europe/zurich` constructs fine) — that IS
 *   the pinned definition: the accepted domain equals what every `Intl`-based
 *   consumer downstream accepts. `Europe/Munich` and `Mars/Olympus` are
 *   shape-valid zones that do not exist, and the probe refuses both — the
 *   thing a `pattern` cannot do.
 * - `iso_4217_currency` — an ISO 4217 alphabetic currency code (`USD`, `CHF`),
 *   exact uppercase as the standard spells it. Membership is the key set of the
 *   checked-in CLDR snapshot `CURRENCY_FRACTION_DIGITS`
 *   (`data/currency-fraction-digits.ts`, 162 codes): that table was generated
 *   FROM `Intl.supportedValuesOf('currency')` on the baseline, and the shared
 *   test pins the two equal, so this is the same set the settings door has
 *   enforced since it shipped — read from a snapshot rather than probed at
 *   run time for the reason that table's own header gives (the verdict cannot
 *   vary with the host's ICU build, and the check takes no `Intl` dependency).
 *   Known, deliberate gaps of that definition: the recently assigned `VED` and
 *   the metal/fund codes (`XAU`, `XAG`, …). Widen by regenerating the snapshot,
 *   never by falling back to a regex.
 * - `iso_3166_alpha2` — an ISO 3166-1 alpha-2 country code (`US`, `GB`, `CN`),
 *   exact uppercase. There is no standard-library oracle for this one:
 *   measured, `Intl.DisplayNames(…, { type: 'region' }).of()` returns a
 *   distinct name for `ZZ` ("Unknown Region" — the exact value this domain
 *   exists to reject) and for `UK` (a CLDR alias that is not an ISO 3166-1
 *   code), so "the name differs from the input" is not a membership test.
 *   Membership is the explicit list of the 249 officially assigned codes
 *   ({@link ISO_3166_ALPHA2_CODES}); user-assigned and reserved elements
 *   (`ZZ`, `XX`, `UK`, `AA`, `QM`–`QZ`, …) are deliberately absent. One strict
 *   spelling is the shape AI-authored metadata cannot get subtly wrong.
 *
 * The vocabulary is closed and deliberately small: a member earns its place by
 * a metadata key that actually needs it, not by being a standard that exists.
 * `bcp47_locale` was proposed and dropped (no membership registry to enforce
 * against — `Intl.getCanonicalLocales('xx-YY')` succeeds, so a "domain" would
 * only re-check syntax, the weakness `pattern` already has).
 */

import { z } from 'zod';

/**
 * The closed standard-domain vocabulary. Declared once here; referenced by
 * `Specifier.valueDomain` (`system/settings-manifest.zod.ts`, under its
 * historical export name `SpecifierValueDomainSchema`) and by
 * `Field.valueDomain` (`data/field.zod.ts`).
 */
export const ValueDomainSchema = z.enum([
  'iana_time_zone',
  'iso_4217_currency',
  'iso_3166_alpha2',
]);
export type ValueDomain = z.input<typeof ValueDomainSchema>;

/**
 * Field names that read as a code of one domain: a `text` field with one of
 * these names (whole name, case-insensitive) is expected to declare that
 * `valueDomain`. The one copy of the word list: `@objectstack/lint` warns
 * from it, and the authoring catalog of #35345 is to read this same list. It
 * maps names onto the vocabulary and adds no member to it; a `Record` over
 * {@link ValueDomain}, so a member added without a list fails to compile.
 * Deliberately small, because a hit is only a warning: `os validate`,
 * `os build` and the save door are unchanged, but `os lint --strict` fails
 * until the field declares the domain.
 */
export const VALUE_DOMAIN_FIELD_NAMES: Readonly<Record<ValueDomain, readonly string[]>> = Object.freeze({
  iso_4217_currency: Object.freeze(['currency', 'currency_code']),
  iso_3166_alpha2: Object.freeze(['country', 'country_code']),
  iana_time_zone: Object.freeze(['time_zone', 'timezone', 'tz']),
});

// [#40029] The membership predicate, the ISO 3166 lists and the per-domain tests
// live in the zod-free `./value-domain-membership`, so a browser's first load
// (and `@objectstack/formula`) reads them without this schema; served from here
// as before.
export { ISO_3166_ALPHA2_CODES, ISO_3166_ALPHA2_ENGLISH_NAMES, isValueDomainMember } from './value-domain-membership';
