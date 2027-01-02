// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Record Validator
 *
 * Validates an incoming insert/update payload against the canonical
 * `Field` metadata of an `ObjectSchema`. Implements ROADMAP §M10.4 —
 * "Zod-at-rest" — but does not require constructing a Zod schema:
 * we walk the field map directly, which is both faster and lets us
 * produce per-field error envelopes shaped for REST consumption.
 *
 * Rules applied (in order, stop at first error per field), in the order
 * `validateOne` runs them:
 *
 *  - `required`     ADR-0113 write contract: on INSERT a missing/null/empty
 *                   value is rejected; on UPDATE a SUPPLIED missing value is
 *                   rejected (a PATCH may not null out a required field) while
 *                   an omitted field never 400s — legacy null rows rest. On a
 *                   multi-value field `[]` is an empty value (#9476 — the
 *                   #9447 ruling: required means non-empty array). A missing
 *                   value that is not required ends the walk here.
 *  - operator object  a value carrying declared filter operators (`{ $in: […] }`)
 *                   is refused on every field whose declared value is a SCALAR
 *                   — a `where` clause pasted into the SET half of a write
 *                   (#5922).
 *  - string types   (`BOUNDED_STRING_FIELD_TYPES`) any object (a plain object,
 *                   an array, a `Date`, a `Map`, a class instance) is
 *                   `invalid_type`, never stringified (#29133, #29645); a number or
 *                   a boolean is judged, and stored, as its string reading
 *                   (#29241). Then, on that string:
 *    - the NUL character (U+0000) is `invalid_format`: PostgreSQL text cannot
 *                   hold it, so it is refused on every database, unless the
 *                   platform itself writes (`ValidateRecordOptions.systemWrite`)
 *    - `maxLength` / `minLength`
 *    - `valueDomain`  a declared standard domain's membership, judged by the
 *                   spec's shared `isValueDomainMember` — the WRITTEN value
 *                   only (#14168, maintainer ruling 2026-09-02 option A)
 *    - format       email / url / phone   (lightweight RFC-aware regex)
 *  - color          a hex colour string, `#rgb` / `#rgba` / `#rrggbb` /
 *                   `#rrggbbaa` in either case, stored as written; a value that
 *                   is no string is `invalid_type`
 *  - number types   an array, boolean or object is `invalid_number`, never
 *                   coerced (#20309); a number must be finite, and a string
 *                   must be one the spec's numeric grammar reads
 *                   (`parseNumericString`) — stored as that number. Then:
 *    - `min` / `max`  (number/currency/percent/rating/slider/progress — `progress`
 *                   since #20386; it takes neither `scale` nor `precision`)
 *    - `scale`      more decimal places than the field's STORED allowance →
 *                   `max_scale` (#7501; rejection, NEVER rounding —
 *                   maintainer ruling 2026-08-11), on `number` / `percent` /
 *                   `rating` / `slider` — ⛔ NOT `currency`, from which the
 *                   key is retired (ruling 5791803339, batch #215 item 1
 *                   letter B). The allowance is the declared `scale` on each
 *                   of those but ONE: on a
 *                   fraction-stored `percent` it is `scale + 2`, because
 *                   there `scale` counts DISPLAYED percentage-point decimals
 *                   and the stored fraction carries the same quantity two
 *                   places further right (ruling batch #161 item 3 letter B,
 *                   2026-09-18).
 *    - `precision`  more digits in total than the field's declared count →
 *                   `max_precision` (#19992; rejection, never rounding), on
 *                   `number` / `currency` / `percent` / `rating` / `slider`.
 *                   The DECIMAL(p, s) reading: the value's digits counted at
 *                   the decimal places the `scale` rule above applies (the
 *                   value's own, when it applies none), so `precision: 5,
 *                   scale: 2` refuses `1234.5`. A fraction-stored `percent` is
 *                   always counted two places further right. No column change.
 *  - boolean / toggle: must coerce to boolean
 *  - date / datetime: must be ISO-parsable, naming a year from 0001 to 9999
 *                   for a `date` and from 1000 to 9999 for a `datetime` (#20280);
 *                   a `date` string also carries a leading `YYYY-MM-DD` (#20481);
 *                   a string's leading day exists, and a `datetime` string is
 *                   an ISO 8601 spelling (#20525) — refused, never rolled over;
 *                   a readable value outside its kind's years is refused with
 *                   a sentence naming those years (#20846)
 *  - time:          a zone-less wall clock `HH:MM[:SS[.f]]`, or an ISO instant
 *                   with a four-digit UTC year (#20671); a `Z` / offset suffix
 *                   on a time of day is refused with its own sentence
 *  - select / radio (single value): one option code. Any object (a plain
 *                   object, an array, a `Date`, a `Map`, a class instance) is
 *                   `invalid_type`, whether or not `options` are declared
 *                   (#29244, #29562); a number or a boolean is judged, and
 *                   stored, as its string reading (#29562). Then the value must
 *                   appear in `options`, or be one the write names for the
 *                   field in `keptOptionValues` (an import's kept cell, #22183).
 *  - multi-value fields: the value must be an array. On an option type
 *                   (`multiple: true` select / radio, multiselect, checkboxes,
 *                   tags) each element is one option code, judged as the
 *                   single value is: an object element is `invalid_type`, a
 *                   number or boolean element is judged and stored as its
 *                   string, and each element must appear in `options`.
 *  - value shape    references, media and structured JSON parse against the
 *                   spec's `valueSchemaFor` (ADR-0104 D1), under the
 *                   deployment's posture (see the arm). A `vector`'s list also
 *                   has exactly the field's declared `dimensions` entries,
 *                   whatever the posture; without `dimensions` any length.
 *                   An `address`'s `countryCode` is an ISO 3166-1 alpha-2 code,
 *                   whatever the posture (`address-country-code.ts`).
 *
 * System-injected fields (`id`, `created_at`, `created_by`,
 * `updated_at`, `updated_by`, and provenance-flagged `system`/`readonly`
 * columns such as an injected `organization_id`) are never REQUIRED here —
 * the engine and the audit plugin supply them.
 *
 * [#21663] A `readonly` field's VALUE is still judged for its SHAPE when the
 * engine's write path calls {@link validateRecordInScope} with `'include'` or
 * `'only'` — see {@link ReadonlyValueScope} for which arms that is and why the
 * engine does so only where the payload is final (after the readonly strip).
 * The public {@link validateRecord} is unchanged. A `system`
 * column that is NOT `readonly` (`owner_id`) and a lifecycle name with no
 * `readonly` flag keep the full skip.
 *
 * On failure, a `ValidationError` is thrown with `.fields[]` holding
 * one entry per offending field. REST translates this into a
 * `400 { code: 'VALIDATION_FAILED', message, fields }` envelope so
 * the UI can highlight the specific input.
 */

import type { RuleMessageRendering } from './rule-message-render.js';
import { ADDRESS_COUNTRY_CODE_DOMAIN, refusedCountryCode } from './address-country-code.js';
import {
  isMultiValueField as specIsMultiValueField,
  valueSchemaFor,
  isPlainRecord,
  ALL_OPERATORS,
  RETIRED_FILTER_OPERATORS,
  BOUNDED_STRING_FIELD_TYPES,
  SINGLE_OPTION_TYPES,
  MULTI_OPTION_TYPES,
  VALUE_DOMAIN_FIELD_TYPES,
  REFERENCE_VALUE_TYPES,
  FILE_REFERENCE_TYPES,
  STRUCTURED_JSON_TYPES,
  NUMERIC_VALUE_TYPES,
  COMPUTED_VALUE_TYPES,
  percentScaleOf,
  parseNumericString,
  classifyFilterToken,
  normalizeUrlFieldValue,
  PHONE_FIELD_VALUE_RE,
  URL_FIELD_STORED_VALUE_RE,
} from '@objectstack/spec/data';
import type { FieldErrorCode } from '@objectstack/spec/api';
// [#24131] `isMissing` / `isEmptyForRequired` — the emptiness rule `required`
// is judged by — live in core, so the public-form submit door in
// `@objectstack/rest` judges a form's `required` by the same rule.
import { SUPPORTED_TEMPORAL_YEARS, isOutsideTemporalYearRange, isUninterpretableTemporalComparand, multiValueStorageForm, isMissing, isEmptyForRequired, isFederatedObject, missingRequiredParts, ENGINE_LIFECYCLE_COLUMNS, blankAsNullColumns, blankStorageForm, type BlankAsNullReach } from '@objectstack/core';
import { isValueDomainMember, type ValueDomain } from '@objectstack/spec/shared';
import {
  renderValidationMessage,
  translateObject,
  type ObjectLike,
  type TranslateDocumentOptions,
  type TranslationBundle,
  type ValidationMessageTranslator,
} from '@objectstack/spec/system';

// Lifecycle columns the engine always owns and the client never supplies. These
// are skipped by NAME because they are not author-declared business fields.
// NOTE: `organization_id` / `tenant_id` are intentionally NOT here (#1592) — the
// engine-injected tenant column is marked `system: true` and skipped via
// provenance below, while a genuinely DECLARED required `organization_id`
// business field (e.g. `sys_team`, a `managedBy: 'better-auth'` table where the
// column is not injected) must get a normal required-check instead of silently
// passing NULL through to the driver.
const SKIP_FIELDS = new Set<string>(ENGINE_LIFECYCLE_COLUMNS);

// Linear-time email check. Domain labels exclude '.', so the quantifiers on
// either side of each '.' can't overlap — this avoids the polynomial
// backtracking (ReDoS) of the naive `[^\s@]+\.[^\s@]+` shape while still
// requiring a local part, an '@', and a dotted domain.
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
// Permissive URL pattern for `url` fields. Four accepted shapes:
//   1. `scheme://…`  — any scheme + non-empty body, so non-HTTP URIs used by
//      drivers (libsql://, postgres://, mysql://, file://, s3://, …) pass.
//   2. root-relative / protocol-relative refs (`/path`, `//host/path`) — the
//      common same-origin asset form. This is what the platform's OWN storage
//      service returns for an uploaded file: the console avatar uploader
//      (@object-ui, createObjectStackUploadAdapter) PUTs the image to storage
//      and then writes `sys_user.image` (a Field.url) = `/api/v1/storage/files/
//      <id>`. Rejecting it made every avatar upload fail `invalid_url` and —
//      on the better-auth `update-user` path — surface as a raw HTTP 500.
//   3. `data:` URIs — base64-embedded images (the default object-URL upload
//      client's inline form).
//   4. `blob:` object-URLs.
// A bare scheme-less string with no leading `/` (e.g. "notaurl") is still
// rejected. Stricter per-field checks can be enforced via custom validators.
// The pattern is the spec's (`URL_FIELD_STORED_VALUE_RE`, built from the same
// text as the Console's client-side url rule), so the two cannot drift.
const URL_RE = URL_FIELD_STORED_VALUE_RE;
// The spec's, read by the Console's forms too, so the two cannot drift.
const PHONE_RE = PHONE_FIELD_VALUE_RE;
// CSS hex notation: the rule the Setup settings door judges its `color` values
// by (`DECLARED_VALUE_FORMATS` in `@objectstack/service-settings`), whose tests
// hold the two doors to one table of colours. ⛔ Change both or neither.
const HEX_COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export interface FieldValidationError {
  field: string;
  /**
   * Which constraint the value violated — the spec's field-level catalog
   * (ADR-0114), not a union maintained here.
   *
   * This was a hand-listed literal union, which is the shape that drifts
   * silently: adding a validator case meant remembering to widen it, and a
   * consumer's `switch` over it went non-exhaustive in a package the change never
   * touched. The catalog is the single list, and `FieldErrorSchema.code` validates
   * against it on the way out.
   */
  code: FieldErrorCode;
  /** Rendered in the caller's locale (#3957) — see `renderValidationMessage`. */
  message: string;
  /**
   * The field's display name in the caller's locale — what `message` names it
   * by. `field` keeps the API name so a form can still focus the right input
   * (#3957).
   */
  label?: string;
  /**
   * The violated constraint as discrete values (`{ min: 0 }`,
   * `{ maxLength: 512, actual: 3000 }`), so a client can format its own text
   * instead of parsing `message`. Mirrors `FieldErrorSchema.constraint`.
   */
  constraint?: Record<string, unknown>;
  /** The offending value, where it is short and safe to echo (options, states). */
  value?: string | number | boolean;
  /** Allowed values for select/multiselect, when applicable. */
  options?: string[];
  /**
   * [#44987] The app author's diagnosis, when `message` is the sentence for the
   * person who made the call. {@link ValidationError} takes it off the entry and
   * carries it as its own `developerMessage`, so no `fields[]` entry ships it.
   */
  developerMessage?: string;
}

/**
 * [#16159] The ADR-0112 `code` {@link ValidationError} carries, as a constant a
 * consumer can import instead of re-spelling.
 *
 * This is the LAST row of #16159's eleven-row census, and the one whose
 * consumer-side re-spelling is measurably the widest: `'VALIDATION_FAILED'` is
 * re-authored as an inline literal at 148 non-test sites in 33 files across
 * this repo. Most of those are INDEPENDENT PRODUCERS minting their own
 * house-code envelope, not consumers of this class — but the recognizers that
 * genuinely catch THIS error had, until now, no importable spelling to compare
 * against: `packages/types/src/validation-failure.ts` and
 * `packages/rest/src/error-response.ts` both test
 * `code === 'VALIDATION_FAILED' || name === 'ValidationError'`, each holding
 * its own copy of the string, each free to drift from what this engine throws
 * with no compile error to say so.
 *
 * ⛔ The string is byte-identical to the literal it replaces. This moves where a
 * spelling lives, never what it says.
 *
 * ⛔⛔ It also does NOT answer the question the card fenced off: `secret-fields.ts`
 * spells its refusal `EMPTY_CREDENTIAL_REFUSAL_CODE = 'VALIDATION_ERROR'` while
 * this one is `'VALIDATION_FAILED'`, and *"whether they should converge is a
 * question this card does not answer"*. Publishing the current spelling leaves
 * that decision exactly as open as it was: converging them was a breaking
 * rename of a registered wire code before this constant existed and still is
 * after, and a rename would move this constant's VALUE, not its existence.
 *
 * ⚠️ `VALIDATION_FAILED` IS registered in `ERROR_CODE_LEDGER` under
 * `@objectstack/objectql` (`packages/spec/src/api/error-code-ledger.zod.ts`),
 * so this declaration is a `constdef` stamp site `check:error-code-provenance`
 * DOES see — that gate skips unregistered codes — and it is listed under this
 * package's own owner key, which is what makes the gate accept it. Equally, no
 * row moves in `packages/runtime/src/dispatcher-error-vocabulary.ts`: that
 * table records UNREGISTERED code sites, so a registered code is invisible to
 * it by construction. The two gates are exactly inverted — measured on this
 * branch, not assumed.
 *
 * The `_CODE` NAME and the bare `readonly code = VALIDATION_FAILED_CODE;`
 * spelling are load-bearing rather than cosmetic: the first is the shape
 * `check:error-code-provenance`'s `constdef` pattern can see, the second is the
 * shape `check:dispatcher-error-vocabulary` classifies as `classconst` — its
 * pattern requires the constant name to be followed by `;`, `,` or a newline,
 * so an `as const` suffix on the FIELD takes the site out of it. ⛔ Never rename
 * out of either shape to quiet a gate.
 *
 * ⚠️ Re-exported from the `index.ts` barrel beside the class, and ⛔ NOT from the
 * lean `./core` entry — matching every existing `*_CODE` in this package.
 * {@link ValidationError} itself IS on `./core`, so this row adds one more
 * instance to the asymmetry #16260 owns; ⛔ deciding that question for one
 * member of the family inside a mechanical sweep is the thing this card's
 * slicing exists to prevent.
 */
export const VALIDATION_FAILED_CODE = 'VALIDATION_FAILED' as const;

export class ValidationError extends Error {
  readonly code = VALIDATION_FAILED_CODE;
  readonly fields: FieldValidationError[];
  /**
   * [#44987] What the app's author reads, set only when an entry carried one:
   * the text `message` would have had without the split, every entry included.
   * The channel `DELETE_RESTRICTED` uses: logged, and on the wire beside `error`.
   */
  declare readonly developerMessage?: string;
  constructor(fields: FieldValidationError[]) {
    // The top-level message is what generic UI surfaces (toasts, CLI output)
    // display verbatim, so it must carry the HUMAN messages — most notably a
    // validation rule's author-written `message` (often localized), which used
    // to be buried in `fields[]` while the toast showed only
    // "Validation failed for 1 field(s): _record (rule_violation)".
    // Machine-readable field/code pairs remain available on `.fields`.
    const said = fields.map((f) => (f.message?.trim() ? f.message : `${f.field} (${f.code})`));
    const split = fields.some((f) => f.developerMessage !== undefined);
    // Two rules refusing one clean-up say one sentence to the person, so it is
    // said once; the author's text keeps both.
    super((split ? [...new Set(said)] : said).join('; ') || 'Validation failed');
    this.name = 'ValidationError';
    this.fields = split ? fields.map(({ developerMessage: _lifted, ...entry }) => entry) : fields;
    if (split) {
      this.developerMessage = fields.map((f, i) => f.developerMessage ?? said[i]).join('; ');
      authoredEntries.set(this, fields);
    }
  }
}

/** [#44987] What {@link authoredEntriesOf} answers, for an error that lifted a `developerMessage`. */
const authoredEntries = new WeakMap<ValidationError, readonly FieldValidationError[]>();

/**
 * [#44987] The entries `err` was built from, each still carrying its own
 * `developerMessage`. ⛔ A site that builds a second {@link ValidationError}
 * out of a caught one starts here, never from `err.fields`: those entries no
 * longer hold the author's text, and the new error would have none.
 */
export function authoredEntriesOf(err: ValidationError): readonly FieldValidationError[] {
  return authoredEntries.get(err) ?? err.fields;
}

type Mode = 'insert' | 'update';

interface FieldDef {
  name?: string;
  /**
   * Author-declared display label. The message templates name the field by
   * THIS, not by `name` — a user has never seen `penalty_amount`, and on a
   * localized app the declared label is already in their language (#3957).
   */
  label?: string;
  type: string;
  required?: boolean;
  readonly?: boolean;
  system?: boolean;
  /**
   * The field's own visibility predicate (ADR-0036 B2). Read here for one
   * question only — {@link requiredWhenShown}: does the engine judge this
   * field's `required` against its visibility (ADR-0113 D1 as amended)?
   */
  visibleWhen?: unknown;
  /** How many numbers a `vector` value holds. Absent: any count. */
  dimensions?: number;
  /** The parts a filled-in `address` value must carry. See `missingRequiredParts`. */
  requiredParts?: readonly string[];
  multiple?: boolean;
  maxLength?: number;
  minLength?: number;
  min?: number;
  max?: number;
  /** Max decimal places for number types — enforced by rejection (#7501). */
  scale?: number;
  /**
   * Max TOTAL digits for number types — the `p` of a DECIMAL(p, s), enforced
   * by rejection (#19992). See {@link digitCountAt} for what is counted.
   */
  precision?: number;
  /**
   * Standard value domain the WRITTEN value must be a member of (#14168) —
   * the same closed vocabulary and the same membership predicate a settings
   * specifier's `valueDomain` uses, so a time zone accepted in Settings is the
   * time zone accepted in a field. Typed as the spec's `ValueDomain` rather
   * than `string`: an unknown domain word has no membership test to run, and
   * `isValueDomainMember` is a total function over exactly this union.
   */
  valueDomain?: ValueDomain;
  options?: Array<{ value: string | number; label?: string } | string | number>;
  /**
   * The shared picklist the field takes its options from. The registry's fold
   * writes that list's resolved options onto the field before it reaches this
   * door (`SchemaRegistry.resolvePicklistOptions`), so `options` above IS the
   * picklist's set; this key only lets a refusal name the list, and marks a
   * field whose list did not resolve as one that accepts no value at all.
   */
  picklist?: string;
  /**
   * The field's unique declaration (`true` / `'global'` / `'organization'`),
   * read only through the spec's `isUniqueDeclared` — the predicate every
   * driver materializes its constraint by. [#29176] It decides whether the
   * write door stores a text-like `''` as `null`
   * ({@link normalizeBlankTypedValues}).
   */
  unique?: unknown;
}

// [#24131] `isMissing` (the def-free "missing": `undefined`, `null`, a blank
// string) and `isEmptyForRequired` (#9476 — that, plus `[]` where the DECLARED
// value is a set, per the #9447 ruling) moved to `@objectstack/core`
// (`utils/required-emptiness.ts`, which carries their contract) unchanged, and
// are imported above. Only the two `required` read sites call
// `isEmptyForRequired` — a bare `[]` on a non-required multi-value field still
// flows to the array-shape branch.

/**
 * How many decimal places a finite number carries (#7501).
 *
 * Measured from the number's own canonical string form — `String(n)` — rather
 * than by multiply-and-round arithmetic, for two reasons:
 *
 *  - `n * 10 ** scale` overflows to `Infinity` for large magnitudes
 *    (`1e308` at `scale: 10`), turning an integral value into a false
 *    rejection; the string form never overflows.
 *  - the canonical string is exactly what JSON serialization produces, so the
 *    count judged here is the count the client's own payload showed. A float
 *    artifact like `0.1 + 0.2` really IS `0.30000000000000004` on the wire,
 *    and judging the canonical form reports it as the 17 decimal places the
 *    stored value would carry — the honest verdict under a rejection contract.
 *
 * Exponent forms are normalized: `1e-7` → 7 places, `1.5e-7` → 8,
 * `1.23e+21` → 0. Callers guard `Number.isFinite` first; a non-numeric string
 * (which `String` would render as `NaN`) falls out of the regex and counts 0.
 */
export function decimalPlacesOf(n: number): number {
  const m = /^-?\d+(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(String(n));
  if (!m) return 0;
  const fractionDigits = m[1] ? m[1].length : 0;
  const exponent = m[2] ? Number(m[2]) : 0;
  return Math.max(0, fractionDigits - exponent);
}

/**
 * How many digits a finite number occupies when written with at least
 * `minPlaces` decimal places — the count a declared `precision` bounds (#19992).
 *
 * The DECIMAL(p, s) reading, the one SQL and Salesforce ("Length" + "Decimal
 * Places") share: `precision` counts every digit of the value, integer and
 * fraction together, at the column's decimal places. So the count is the
 * number of digits from the value's first non-zero digit down to its last
 * decimal place, where "last decimal place" is `minPlaces` or the value's own
 * last one, whichever is further right:
 *
 *  - `1234.5` at 2 places is `1234.50` → 6; `123.45` → 5; `5` → `5.00` → 3.
 *    Hence `precision: 5, scale: 2` refuses `1234.5` and holds up to `999.99`.
 *  - at 0 places the value's own digits count: `1e18` → 19, `100` → 3 (a
 *    trailing zero of the INTEGER part is a digit), `0.05` → 1 (a leading zero
 *    never is), `1.2345` → 5.
 *  - zero occupies no digits, so it fits every declaration.
 *
 * Equivalently, a value `v` with at most `minPlaces` decimals needs more than
 * `p` digits exactly when `|v| >= 10^(p - minPlaces)` — the DECIMAL(p, s)
 * range — which is also what the count answers when `minPlaces` exceeds `p`
 * (`precision: 1, scale: 2` holds `0.05` and refuses `0.1`), so no declaration
 * the spec accepts is left without a meaning here.
 *
 * Measured from the canonical string form for the reasons {@link decimalPlacesOf}
 * gives (no overflow, the count the client's own payload showed); exponent forms
 * are normalized the same way (`1.23e+21` → 22 at 0 places, `1.5e-7` → 2).
 * Callers guard `Number.isFinite` first.
 */
function digitCountAt(n: number, minPlaces: number): number {
  const m = /^-?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(String(n));
  if (!m) return 0;
  const fraction = m[2] ?? '';
  // The value is int(mantissa) × 10^exponent.
  let exponent = (m[3] ? Number(m[3]) : 0) - fraction.length;
  const mantissa = (m[1] + fraction).replace(/^0+/, '');
  if (mantissa === '') return 0; // zero
  const significant = mantissa.replace(/0+$/, '');
  exponent += mantissa.length - significant.length;
  // Now `significant` has no leading or trailing zero, and the value's own
  // decimal places are `max(0, -exponent)`.
  const places = Math.max(minPlaces, -exponent, 0);
  return significant.length + exponent + places;
}

/**
 * What the validator needs in order to speak the caller's language (#3957).
 *
 * Threaded in from `ExecutionContext.locale` — the field whose contract already
 * reads "Drives message catalogs and number/date formatting", resolved once per
 * request from the `localization` settings (ADR-0053 Phase 2). Nothing here is
 * required: with no context the messages render in `en` exactly as they did
 * before, so a programmatic / bare-kernel caller is unaffected.
 */
export interface ValidationMessageContext {
  /** BCP-47 locale of the principal performing the write. */
  locale?: string;
  /**
   * `II18nService.t`-compatible lookup for MESSAGES: a deployment's
   * `validation.field.*` message override and an authored rule message's
   * catalog entry. A metadata LABEL is not asked through it — see
   * {@link labelTranslation}.
   */
  translate?: ValidationMessageTranslator;
  /**
   * [#34030] How a metadata LABEL a refusal names — a field's, an option's, an
   * object's — is put in the caller's language: the deployment's translations
   * and the `ResolveOptions` the metadata route serves the same labels with
   * (the request's locale, the declared fallback chain, and the authored
   * language: `i18n.sourceLocale`, else `defaultLocale`). So a request in the
   * authored language reads the label as written, never the `defaultLocale`
   * row `t()` would fall to, and a refusal names a field with the word the
   * form showed. A thunk, asked when a refusal names something, and [#37909]
   * once per write to an object that has a rule and no `{{` in an authored
   * message, to learn whether a translation of one carries a hole
   * (`rendersRuleMessageHoles`): building the bundle reads every locale the
   * service holds.
   *
   * Absent, or answering `undefined` (no i18n service, no locale): the
   * declared labels.
   */
  labelTranslation?: (objectName?: string) => ValidationLabelTranslation | undefined;
  /** Object name — needed to address the field's label in the bundle. */
  objectName?: string;
  /**
   * [ADR-0029 D9.2a] The PACKAGED (code-shipped) declaration of the rule of
   * this name on `objectName` — a `conditional` branch addressed by its own
   * name — read from the packaged owner's declaration, the base `/meta` hands
   * its translator as `packagedBase`. An authored `rule.message` that diverged
   * from it is a tenant's rewrite, and the catalog (the packaged rule's
   * translation) is not applied to it.
   *
   * Absent when no packaged owner is registered for the object (a
   * runtime-authored object, a registry-less host), and `undefined` for a rule
   * the packaged declaration does not carry (one an `objectExtensions` entry
   * folds on, translated under its own name): either way there is nothing to
   * diverge from, and the catalog applies, as on `/meta`.
   */
  packagedRule?: (ruleName: string) => unknown;
  /**
   * [#37909, ruling P3] What an authored rule message's `{{ }}` holes may show
   * and format with: the fields the caller may read unmasked, the tenant
   * default currency and the reference timezone, computed by the engine once
   * per write (`engine-rule-message-rendering.ts`), only for an object whose
   * rule messages or their translations carry a hole. Absent, every hole
   * renders empty.
   */
  rendering?: RuleMessageRendering;
}

/**
 * [#34030] The deployment's translations, keyed by locale (`undefined` when it
 * holds none), and the options a metadata label is resolved with, the object's
 * packaged base among them (#45687) —
 * {@link ValidationMessageContext.labelTranslation}'s answer.
 */
export interface ValidationLabelTranslation {
  bundle: TranslationBundle | undefined;
  options: TranslateDocumentOptions;
}

/**
 * [#34030] An object document with the labels a refusal names, put in the
 * caller's language by `translateObject` (`@objectstack/spec/system`) — the
 * translator `GET /meta/object/:name` serves the object with, so the rule that
 * decides which language the inline label is lives in one place. ⛔ No key is
 * spelled here.
 *
 * The declared document comes back when there is nothing to translate with,
 * and when the translator throws: a misbehaving i18n service must not turn a
 * refusal into a 500.
 */
export function translatedLabels<T extends ObjectLike>(
  doc: T,
  ctx: Pick<ValidationMessageContext, 'labelTranslation'> | undefined,
): T {
  if (typeof ctx?.labelTranslation !== 'function') return doc;
  try {
    const translation = ctx.labelTranslation(typeof doc.name === 'string' ? doc.name : undefined);
    if (!translation) return doc;
    return translateObject(doc, translation.bundle, translation.options);
  } catch {
    return doc;
  }
}

/**
 * The field's display name in the caller's locale: translation bundle →
 * declared `label` → API name. The API name is the last resort precisely
 * because surfacing it is the bug (#3957); it stays available to clients as
 * `FieldValidationError.field`. The bundle is read by the metadata route's
 * rule ({@link translatedLabels}, #34030).
 */
export function resolveFieldLabel(
  name: string,
  def: { label?: string } | undefined,
  ctx: ValidationMessageContext | undefined,
): string {
  const declared = def?.label?.trim();
  let label: string | undefined = declared;
  if (ctx?.objectName && ctx.locale) {
    // The label as declared, so the translator can tell the package's text from a tenant's.
    const doc = translatedLabels({ name: ctx.objectName, fields: { [name]: { label: def?.label } } }, ctx);
    const fields = doc.fields as Record<string, { label?: string }> | undefined;
    label = fields?.[name]?.label?.trim();
  }
  return typeof label === 'string' && label.length > 0 ? label : name;
}

/**
 * Build one per-field error: the machine triple (`code` + `constraint` +
 * `field`) plus its rendering in the caller's locale.
 *
 * `messageKey` defaults to `code` and is only set explicitly where one wire code
 * needs more than one sentence (a multiselect's `invalid_option` names the
 * offending element; a `datetime` reads differently from a `date`). The catalog
 * is keyed by message, the wire by `code` — ADR-0114's vocabulary does not split
 * just because a sentence differs.
 *
 * `messageParams` fills a sentence's words that are no constraint of THIS field
 * — [#20846] the supported years of a `date` / `datetime`, a fact of the
 * platform — so they are interpolated into the message and never shipped:
 * `constraint` is the published payload, and a key added there for a sentence
 * would widen it with no reader.
 *
 * Exported because the object-level rule evaluator (`rule-validator.ts`) emits
 * into the SAME envelope and must localize its built-in messages the same way —
 * two constructors would drift.
 */
export function buildFieldError(
  args: {
    field: string;
    code: FieldErrorCode;
    /** Field definition, for its declared `label`. */
    def?: { label?: string };
    /** Discrete constraint values — interpolated into the message AND shipped. */
    constraint?: Record<string, unknown>;
    /** The offending value, when short and safe to echo. */
    value?: string | number | boolean;
    /** Catalog key; defaults to `code`. */
    messageKey?: string;
    options?: string[];
    /** Interpolated into the message ONLY — never shipped (see above). */
    messageParams?: Record<string, unknown>;
  },
  ctx?: ValidationMessageContext,
): FieldValidationError {
  const label = resolveFieldLabel(args.field, args.def, ctx);
  const message = renderValidationMessage(
    {
      messageKey: args.messageKey ?? args.code,
      label,
      field: args.field,
      // `value` rides the same interpolation namespace as the constraint keys,
      // so a template can say `{{value}}` without a second parameter channel.
      params: {
        ...(args.messageParams ?? {}),
        ...(args.constraint ?? {}),
        ...(args.value !== undefined ? { value: args.value } : {}),
      },
    },
    { locale: ctx?.locale, translate: ctx?.translate },
  );
  return {
    field: args.field,
    code: args.code,
    message,
    label,
    ...(args.constraint && Object.keys(args.constraint).length > 0 ? { constraint: args.constraint } : {}),
    ...(args.value !== undefined ? { value: args.value } : {}),
    ...(args.options ? { options: args.options } : {}),
  };
}

/** An address part as the address form names it, in the caller's language. */
function addressPartName(part: string, ctx?: ValidationMessageContext): string {
  return renderValidationMessage(
    { messageKey: `address_part_${part}`, label: part },
    { locale: ctx?.locale, translate: ctx?.translate },
  );
}

function optionValues(options: FieldDef['options']): string[] {
  if (!Array.isArray(options)) return [];
  return options.map((o) =>
    typeof o === 'object' && o !== null ? String((o as any).value) : String(o),
  );
}

/**
 * A field whose persisted value is an ARRAY of scalars: either an
 * inherently-multi type, or a single-value type flagged `multiple: true`.
 * THE definition is the spec's (ADR-0104 D1) — previously a hand-copy here
 * and in rest/import-coerce that had to be kept in lock-step manually.
 */
function isMultiValueField(def: FieldDef): boolean {
  return specIsMultiValueField(def as { type: string; multiple?: boolean });
}

/**
 * [#5922] Filter-operator keys, as a lookup set — **derived from the spec's own
 * vocabulary, never restated here.**
 *
 * `ALL_OPERATORS` is `FILTER_OPERATORS` + `LOGICAL_OPERATORS`: the keys every
 * backend is expected to evaluate, plus the three combinators. The retired ones
 * (`$regex` / `$options`) are folded in from `RETIRED_FILTER_OPERATORS` because
 * this rule asks *"was a filter written here?"*, and a filter carrying a retired
 * spelling is still a filter — `plugin-auth`'s ObjectQL adapter emits `$regex`
 * today, so the shape is live, not historical.
 *
 * ## Why derived and not `key.startsWith('$')`
 *
 * The repo already carries hand-rolled `keys.some(k => k.startsWith('$'))`
 * shape tests: five when this was written (`having-filter.ts`, `driver-memory`'s
 * matcher and `filter-refusal.ts`, `driver-mongodb`'s `mongodb-filter.ts`,
 * `driver-turso`'s `remote-transport.ts`), four since commit `8fec76a2b` retired
 * the matcher. None of them is exported, and none is reachable from
 * this package without inverting the layering — `@objectstack/objectql` depends
 * on no driver. Writing a sixth `startsWith('$')` here is the accident #5659
 * names: one question, N private answers, and the day one of them changes only
 * some of them follow.
 *
 * So this consumes the **shared vocabulary** instead, which is exactly what the
 * two blessed consumers of `FILTER_OPERATORS` already do (`driver-memory`'s
 * `SUPPORTED_FIELD_OPERATORS` and `service-analytics`' coverage test — the
 * spec's own note calls deriving enforcement from it "the right design"). An
 * operator added to the protocol is refused here the same day it is declared,
 * with nothing to remember.
 *
 * The deliberate consequence: an **undeclared** `$`-spelling (`{ $inn: … }`) is
 * NOT matched. It is not a filter any backend can execute, so it is not this
 * rule's business — judging every plain object on a scalar field is the broader
 * question (#5922's option A), and answering it here by accident would be a
 * scope this ruling did not take.
 */
const FILTER_OPERATOR_KEYS: ReadonlySet<string> = new Set<string>([
  ...ALL_OPERATORS,
  ...Object.keys(RETIRED_FILTER_OPERATORS),
]);

/**
 * [#5922] The declared filter operators this value carries as own keys — empty
 * when the value is not an operator object at all.
 *
 * `isPlainRecord` (the spec's, shared with the authoring-key lint) is the
 * object test: a `Date`, an array, a class instance and a `null` are all
 * comparands or plain garbage, never a filter node.
 */
function filterOperatorKeysIn(value: unknown): string[] {
  if (!isPlainRecord(value) || value instanceof Date) return [];
  return Object.keys(value).filter((k) => FILTER_OPERATOR_KEYS.has(k));
}

/**
 * [#5922] May this field's declared value legitimately BE an object?
 *
 * Two classes, and only two: a multi-value field stores an ARRAY (and is
 * refused as `invalid_type_array` below when it is not one), and the
 * structured-JSON class (`json` / `composite` / `repeater` / `record` /
 * `location` / `address` / `vector`) stores an object BY DEFINITION — a `json`
 * column holding `{ "$in": ["a","b"] }` is a user's data, not a mis-written
 * filter, and this validator has no way to tell those apart nor any business
 * trying. Every other declared type stores a SCALAR, which is what makes the
 * operator-object rejection decidable at all.
 */
function valueMayBeAnObject(def: FieldDef): boolean {
  return isMultiValueField(def) || STRUCTURED_JSON_TYPES.has(def.type);
}

/**
 * Coerce lone scalars into single-element arrays for multi-value fields,
 * IN PLACE, before validation (#2552). Legacy clients (e.g. pre-#2186
 * console bulk-edit) PATCH `{ labels: "frontend" }` at a multiselect —
 * without this the scalar used to be stored verbatim, silently corrupting
 * the column's shape for every consumer that expects an array.
 *
 * [#21238] What a value becomes is `@objectstack/core`'s
 * `multiValueStorageForm`, the one rule the row-level write `check` also puts
 * the image it judges through: only unambiguous scalars (string/number/boolean)
 * are wrapped, a blank is left as missing, and anything else (plain objects,
 * nested garbage) is left untouched so that `validateRecord` can reject it with
 * `invalid_type`. WHICH columns it is applied to is this door's: a declared
 * multi-valued field (`isMultiValueField`), never a lifecycle column or one the
 * engine owns (`system` / `readonly`) — except that [#21663] a `readonly`
 * field is reached under the same {@link ReadonlyValueScope} the validator is
 * handed, so a readonly value is judged in the form a non-readonly one is.
 * ⛔ Pass `'include'` / `'only'` only AFTER the readonly strip: the strip keeps
 * a key whose value is no longer the caller's, and a wrap here changes the
 * value's identity.
 */
export function normalizeMultiValueFields(
  objectSchema: { fields?: Record<string, FieldDef> } | undefined | null,
  data: Record<string, unknown> | undefined | null,
  readonlyValues: ReadonlyValueScope = 'skip',
): void {
  if (!objectSchema?.fields || !data) return;
  for (const [name, value] of Object.entries(data)) {
    const def = objectSchema.fields[name];
    if (!def || !isMultiValueField(def) || !isInReadonlyScope(name, def, readonlyValues)) continue;
    const stored = multiValueStorageForm(value);
    if (stored !== value) data[name] = stored;
  }
}

/**
 * [#21663] Which `readonly` field values a write-door call reaches, beside the
 * fields a caller may write.
 *
 * ## Why the split exists
 *
 * The static readonly strip ({@link stripReadonlyFields} in
 * `rule-validator.ts`) takes a NON-system caller's value off a readonly field,
 * and a system write is exempt from it (seed replay, migration, a hook-owned
 * stamp). The record validator skipped every readonly field outright, on the
 * premise that the strip had already removed anything a caller sent. That
 * premise is false for exactly the writers the strip exempts: under
 * `isSystem` a readonly value went to the driver unjudged, so a seed's
 * `'yesterday'` on a readonly `datetime` — or an unresolved `cel` envelope —
 * was stored verbatim, while the same value on a non-readonly field was
 * refused. Triage's ruling on #21663: the strip keeps its system exemption,
 * and the value-shape check runs for every write.
 *
 * ## The three scopes
 *
 *  - `'skip'` — a readonly field is not reached. The update path's first
 *    validation passes it, AFTER both read-only strips (the insert path's
 *    order): the multi-value wrap and this pass judge the payload left once
 *    the fields the caller may not write are removed. A readonly value still on
 *    that payload is a system writer's, a hook's or a stamp, and the second
 *    pass (`'only'`) judges it, so this pass need not.
 *  - `'include'` — the caller-writable fields AND each readonly field's value,
 *    for a payload that is FINAL (the insert path and the dry run, both after
 *    their strips).
 *  - `'only'` — readonly fields alone, for the update path's second pass after
 *    its strip, whose caller-writable fields the first pass already judged.
 *
 * ## Which arms a readonly value reaches — its SHAPE, never its constraints
 *
 * A readonly value is judged by the per-type arms that ask "is this a value of
 * the declared type at all", with the same wire code and the same sentence a
 * non-readonly field gets: a `date` / `datetime` / `time` the platform reads,
 * a number for a number-typed field, a boolean, an array for a multi-value
 * field, no plain object or array on a string-typed field, no object of any
 * kind as a select's value or option element, no filter-operator object, and the ADR-0104 reference / media / structured-JSON shape under
 * the object's own posture (warn-first until the deployment's evidence says
 * otherwise). It is never REQUIRED.
 *
 * ⛔ It does NOT reach the author-declared constraints on top of the type:
 * option membership (`invalid_option`), `maxLength` / `minLength`,
 * `valueDomain`, `min` / `max` / `scale` / `precision`, a vector's
 * `dimensions`, or the email / url / phone / color formats (the spec's stored
 * shape for those types is a plain string).
 * Option membership is the load-bearing exclusion: `sys_activity.type` is a
 * readonly `select` whose declared options are the BUILT-IN set of an open
 * vocabulary, and the maintainer ruling recorded at commit 88b9d749a binds that
 * an author-contributed value is stored, not refused — enforcing the enum on a
 * system-owned write is a direction that ruling did not take.
 *
 * A `system` column that is not `readonly` (`owner_id`) and a lifecycle name
 * with no `readonly` flag are not reached in any scope: neither is the
 * system-exempt half of the strip this split repairs.
 */
export type ReadonlyValueScope = 'skip' | 'include' | 'only';

/** A field the caller writes and `validateRecord` has always walked. */
function isCallerWritableField(name: string, def: FieldDef): boolean {
  return !SKIP_FIELDS.has(name) && !def.system && !def.readonly;
}

/**
 * [#46593] Whether a create in an external object must bring its `id`: the
 * object declares it `required`. The remote table is not the platform's, and
 * its key can be a value only the caller knows (an order number), so the
 * platform's own id, written where none is sent, would be a wrong one.
 *
 * The one exception to {@link SKIP_FIELDS}, and for presence alone: what an id
 * may hold is the key's own door's to judge. ⛔ Not for a managed object, whose
 * `id` the platform makes whatever is declared, and not on an update, whose
 * `id` addresses the record.
 */
function callerOwesId(objectSchema: { fields?: Record<string, FieldDef> } | undefined | null): boolean {
  const def = objectSchema?.fields?.id;
  return !!def && def.required === true && def.readonly !== true && isFederatedObject(objectSchema);
}

/** Is `def` reached under `scope`? See {@link ReadonlyValueScope}. */
function isInReadonlyScope(name: string, def: FieldDef, scope: ReadonlyValueScope): boolean {
  if (def.readonly === true) return scope !== 'skip';
  return scope !== 'only' && isCallerWritableField(name, def);
}

/**
 * [#20308] A BLANK string on a non-string-typed column is that column's typed
 * blank, `null` — the write door's one reading of it. [#29176] So is `''` on
 * an optional text-like column a unique constraint covers, and [#29277] `''`
 * on an optional single-value option, reference or file column, and [#29343]
 * `[]` or `''` on an optional list-valued column (each its own section below).
 *
 * "Blank" is exactly what {@link isMissing} calls missing: `''` or a string of
 * whitespace. "Non-string-typed" is the spec's `NON_TEXT_STORED_VALUE_TYPES` —
 * the numeric class (`progress` and `summary` included), the boolean class,
 * `date`, `datetime` and `time`. Read as the constant, never re-listed.
 *
 * ## Why the door has to say it
 *
 * The validator has always READ a blank as missing: `validateOne` returns on
 * `isMissing` before any type check. Nothing WROTE it that way, so the blank
 * went on to the driver exactly as sent — memory and SQLite stored `''` in a
 * number, boolean, date, datetime or time column, and PostgreSQL refused the
 * statement (`22P02` / `22007`, a `500` at REST). One clear of one field, three
 * outcomes; objectui's date and time boxes send `''` when cleared. This makes
 * storage agree with the platform's own reading.
 *
 * ## [#29176] The one string-stored arm: an optional column a unique constraint covers
 *
 * Exactly `''` on a column that is ALL of: text-like
 * (`STRING_VALUE_TYPES` minus `password` / `secret`), not `required: true`, and covered by a
 * unique constraint — its own `unique`, or membership in a declared
 * `indexes[]` entry whose `unique` asks for one (`isUniqueDeclared`, the
 * predicate the drivers build their constraints by) — is `null` from the door
 * on. Every driver's unique constraint is NULL-distinct (driver-sql's index,
 * the memory driver's key model), so a cleared value then holds no value to
 * the index as well as to the reader; stored as `''` it was a value, and the
 * second record cleared was refused `409 UNIQUE_VIOLATION` although neither
 * held one. Its own edges, each deliberate:
 *
 *  - exactly `''`, never whitespace: the `$empty` operator's ruled table reads
 *    `''` and `null` as one answer on a text-like column and whitespace as a
 *    value, so this rewrite changes no `$empty` / `is_empty` answer;
 *  - never a `required` column: there `''` is refused `required` as before,
 *    and must not first become a `null` a `defaultValue` would fill;
 *  - a blank here also takes a declared `defaultValue` on insert, as the typed
 *    arm's does — the door runs before the defaults, by design.
 *
 * ## [#29277] One-string columns on the `$empty` table's `null_only` row
 *
 * Exactly `''` on a column that is ALL of: on the `$empty` table's
 * `null_only` row (`expandEmptyOperator`, the table's own answer — so a
 * `multiple: true` column, the `multi_value` row, is out), storing ONE string
 * (`ONE_STRING_STORED_TYPES`: option, reference and file types), and not `required: true` — is `null` from
 * the door on, unique or not (maintainer ruling B on #29346, record
 * 6579813296). `''` is neither an option
 * code, a record id nor a file id, so it holds no value there; the ruled table
 * reads only `null` as empty on that row, and is unchanged — a row that
 * already stores `''` keeps answering as a value until a data step cleans it.
 * On a unique column the second record cleared is no longer refused `409`.
 * The same edges as the text arm: never whitespace (a value), never a
 * `required` column, and a blank on insert takes a declared `defaultValue`.
 *
 * ## [#29343] List-valued columns on the `$empty` table's `multi_value` row
 *
 * The empty list `[]`, or exactly `''`, on an optional column on the
 * `multi_value` row (`multiselect`, `checkboxes`, `tags`, a multi-capable type
 * with `multiple: true`) is `null` from the door on, unique or not — the same
 * ruling's execution step 2. An empty list holds no member, and `''` is never
 * one (`normalizeMultiValueFields` leaves a blank unwrapped); stored as the
 * JSON text `'[]'` / `'""'`, the second record cleared on a unique column was
 * refused `409`. The ruled table reads `null` and `[]` as empty on that row,
 * and is unchanged. The same edges: never whitespace, never a `required`
 * column, a non-empty list untouched, and a blank on insert takes a declared
 * `defaultValue`.
 *
 * ## What it does NOT touch
 *
 * ⛔ Every other string-stored column — text no unique constraint covers, and
 * the `null_only` types that do not store one string
 * (object/array-stored and engine-owned; `@objectstack/core`'s
 * `blank-storage-form.ts` says why each is out). There `''` is a value, and the
 * spec's value round-trip fixture pins it on text (`str_empty`: an empty
 * string must not become null). ⛔ A non-blank value, and every non-string value
 * but a list-valued column's `[]`, of any type: `null`, `0`, `false`, `'abc'`,
 * `['a']` pass through untouched, so every type check and refusal downstream
 * sees what it saw.
 *
 * ## One rule, two readers
 *
 * Which columns, and which blanks, is `blankAsNullColumns` /
 * `blankStorageForm` in `@objectstack/core` (`blank-storage-form.ts`) — the
 * one spelling of all four arms. This door applies it; the seed loader's
 * replay (`@objectstack/metadata-protocol`, the `blankAsNull` replay
 * comparand) compares a seed value in the form it stores, so a seed `''` the
 * door stores as `null` is not a change on every replay.
 *
 * ## Where it runs, and why there
 *
 * `ObjectQL.insert()` / `update()` apply it to the CALLER'S payload before
 * anything else reads it — before the middleware chain, the caller-value
 * snapshots, `defaultValue`s, the hooks, the strips and validation. So every
 * stage agrees on one image: a `readonlyWhen` lock judges the same value it
 * snapshots, a blank takes a declared `defaultValue` on insert exactly as an
 * explicit `null` does (`applyFieldDefaults`, #2706), and `required` refuses
 * it exactly as it refuses `null`. `ObjectQL.validate()` (the dry run) applies
 * it at the same point, so a preview agrees with the write. ⛔ No driver copy:
 * every REST, batch and import door reaches the engine through those methods.
 *
 * A value a `before*` hook writes AFTER the door is the hook's own, and is not
 * normalised: a server-side producer writing `''` into a typed column is fixed
 * at that producer.
 *
 * Takes one record or an array of them (the insert door's batch form). Pure:
 * the caller's objects are never mutated — the same reference comes back when
 * nothing changed, else a shallow copy (per row, and a copied array).
 */
export function normalizeBlankTypedValues<T>(
  objectSchema: { fields?: Record<string, FieldDef>; indexes?: unknown } | undefined | null,
  data: T,
): T {
  const fields = objectSchema?.fields;
  if (!fields || !data || typeof data !== 'object') return data;
  // Read once per call, and only when a row carries a blank at all.
  let columns: ReadonlyMap<string, BlankAsNullReach> | undefined;
  const reachOf = (name: string) => (columns ??= blankAsNullColumns(objectSchema)).get(name);
  if (Array.isArray(data)) {
    let rows: unknown[] | undefined;
    for (let i = 0; i < data.length; i++) {
      const row = normalizeBlankTypedRow(reachOf, data[i]);
      if (row !== data[i]) (rows ??= data.slice())[i] = row;
    }
    return (rows ?? data) as T;
  }
  return normalizeBlankTypedRow(reachOf, data) as T;
}

function normalizeBlankTypedRow(
  reachOf: (name: string) => BlankAsNullReach | undefined,
  row: unknown,
): unknown {
  if (!isPlainRecord(row)) return row;
  let out: Record<string, unknown> | undefined;
  for (const [name, value] of Object.entries(row)) {
    const blank = typeof value === 'string' ? isMissing(value) : Array.isArray(value) && value.length === 0;
    if (!blank) continue;
    if (blankStorageForm(value, reachOf(name)) !== null) continue;
    (out ??= { ...row })[name] = null;
  }
  return out ?? row;
}

/**
 * [#20309] The declared types the record validator's number arm judges: the
 * spec's numeric class minus its server-computed class, both read as constants.
 * One predicate for the arm and for {@link normalizeNumericStringValues}, so
 * what is judged and what is rewritten cannot drift apart.
 */
function isJudgedNumberType(type: string): boolean {
  return NUMERIC_VALUE_TYPES.has(type) && !COMPUTED_VALUE_TYPES.has(type);
}

/**
 * [#27236] A plain object literal (`{ … }` or a null-prototype record), never
 * an array, a `Date` or another class instance. It chooses the sentence of a
 * `currency` field's `invalid_number` refusal, never the verdict.
 */
function isPlainObjectValue(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * [#29562] Any object: a plain object, an array, a `Date`, a `Map`, a class
 * instance. The option arms' shape test, and [#29645] the string arm's. An
 * option code or a text value is a string, and no object has a string reading
 * a caller meant as one (`String(new Date())` is neither a code nor a title),
 * so those arms refuse every object rather than only the plain ones
 * {@link isPlainObjectValue} names.
 */
function isObjectValue(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

/** [#29562] The received-shape word an option or string arm's refusal names. */
function receivedObjectShape(value: object): string {
  return Array.isArray(value) ? 'an array' : 'an object';
}

/**
 * [#20309] A STRING on a number-typed field that the platform's numeric grammar
 * reads is written as the NUMBER it denotes — so what the record validator's
 * number arm judges is what the driver stores.
 *
 * The grammar is the spec's one, `parseNumericString` (`@objectstack/spec/data`,
 * #20336): a JSON number literal naming a finite double. The filter door
 * narrows a comparand by the same reading. ⛔ No second grammar here: its case
 * table (`NUMERIC_STRING_GRAMMAR_CASES`) decides hex, padded, exponent and
 * every other form, and this function pre-decides none of them.
 *
 * "Number-typed" is exactly what the arm judges ({@link isJudgedNumberType}),
 * on exactly the fields `validateRecord` walks: never a `SKIP_FIELDS` name or a
 * `system` field, unless [#21663] it is `readonly` — whose value's shape is
 * judged on every write ({@link ReadonlyValueScope}), so its numeric string is
 * written as its number like any other. A value nobody judges is not
 * rewritten. Safe ahead of the readonly strip, where this runs: it runs before
 * the caller-value snapshot too, so the strip compares the rewritten value with
 * itself and still drops a non-system caller's readonly key.
 *
 * ## Why the door has to say it
 *
 * The arm judged `Number(value)` while the write carried `value`, so an
 * accepted string reached the driver as sent: memory stored `'12'` and read it
 * back as the string `'12'`, while SQLite's column affinity stored the plain
 * forms as numbers but kept `'0x10'` as TEXT (read back as 16). One write, two
 * stored shapes. A shipped producer sends numeric strings — objectui's CSV
 * import legacy per-row fallback posts the raw cell — so the census answer on
 * #20309 accepts the grammar's strings and stores their number rather than
 * refusing every string.
 *
 * ## What it does NOT touch
 *
 * ⛔ A string the grammar does not read: it stays as sent, and the number arm
 * refuses it with `invalid_number`. (A blank never reaches here as a string on
 * these types: {@link normalizeBlankTypedValues} made it `null` first.) ⛔ Every
 * non-string value, of any type. ⛔ `summary` and the other computed types,
 * whose value's shape is their producer's (the seat ruling on #20308).
 *
 * ## Where it runs
 *
 * Beside {@link normalizeBlankTypedValues}, at the same three points of
 * `ObjectQL` — `insert()`, `update()` and `validate()` (the dry run) — before
 * anything reads the payload, so the middleware, the caller snapshots, the
 * hooks, the `readonlyWhen` locks and the validator all see the number. Every
 * REST, batch and import door reaches the engine through those methods. ⛔ No
 * driver copy. A value a `before*` hook writes after the door is the hook's
 * own and is not rewritten; the arm still judges it by the same grammar.
 *
 * ## [#29241] The string arm's half: a number or a boolean on a text field
 *
 * The mirror case on the string-stored side. The record validator's string arm
 * (`BOUNDED_STRING_FIELD_TYPES`, the spec's set: text, textarea, email, url,
 * phone, password, markdown, html, richtext, code, signature, qrcode) judges a
 * number or a boolean by its string reading, `String(value)`: `42` is bounded,
 * domain-checked and format-checked as `'42'`, `true` as `'true'`. The write
 * carried the raw scalar, so driver-memory stored and read back the number `42`
 * while a TEXT column hands back a string: one write, two stored shapes, and
 * an equality filter or a sort that differs by driver. This writes the string
 * the arm judged, on the same fields the numeric half reads (the validator's
 * walk, `readonly` included). A single write is admitted or refused exactly as
 * before; what changes is the stored form, and with it every answer that reads
 * the stored value. A `unique` text field's key now compares the string, so
 * `42` after `"42"` is refused as a duplicate (and on SQLite, which stored
 * `true` and `1` both as `'1.0'`, those two no longer collide), and a filter
 * comparing the field to the number `42` no longer matches a row written as
 * `42`.
 *
 * ⛔ Not touched: a string (judged and written as itself), `null` and a missing
 * key, an object of any kind (the arm refuses it, #29133 / #29645), every
 * other non-scalar, and every field outside the set — `json` and the structured
 * types, the number and boolean fields and the reference types. The option
 * types have their own half, below.
 *
 * ## [#29562] The option arms' half: a number or a boolean on an option field
 *
 * The same split on the option family (`SINGLE_OPTION_TYPES` select / radio,
 * `MULTI_OPTION_TYPES` multiselect / checkboxes / tags, and a `multiple: true`
 * select / radio). The spec's stored value is an option code, a string, or an
 * array of them (`valueSchemaFor`), and the record validator's option arms judge
 * membership by `String(value)` (per element on a multi-value field). The write
 * carried the raw scalar, so `3` on a select was stored as the number `3` on
 * driver-memory and as the TEXT `"3.0"` on SQLite, and `[3]` on a multiselect
 * as `[3]` on both, beside rows holding the code `"3"`. This writes the string
 * the arm judged: `3` as `"3"`, `true` as `"true"`, and each number or boolean
 * element of a multi-value option field's array the same way (a lone scalar
 * there is written as its string, and the engine then wraps it). A single write
 * is admitted or refused exactly as before; a `unique` option field's key now
 * compares the string, so `3` after `"3"` collides. ⛔ Not touched: a string,
 * `null`, an object (the arm refuses any object, #29244 / #29562), an array on a
 * single-value field (refused) and every element that is not a number or a
 * boolean.
 *
 * ## [#34916] The boolean arm's half: a string or a number on a boolean field
 *
 * The record validator's boolean arm admits more than a JS boolean: `0` / `1`,
 * `'0'` / `'1'` and `'true'` / `'false'` pass it too. The write carried the
 * reading as sent, so `'true'` reached the driver as the TEXT `'true'`. SQLite
 * kept it as text beside rows holding the integer `1`, so a filter on
 * `won = true` missed the row, and a `requiredWhen: record.won == true` read
 * the string, judged `'true' == true` false and admitted the write the rule
 * should refuse. The console's inline grid sends exactly these strings: it
 * draws a boolean column as a select whose option values are `'true'` /
 * `'false'`. This writes the boolean the arm judged ({@link BOOLEAN_READINGS}):
 * `'true'`, `'1'` and `1` as `true`, `'false'`, `'0'` and `0` as `false`, on
 * `boolean` / `toggle` fields. The accepted set does not move: a value outside
 * those readings (`'yes'`, `'TRUE'`, `2`, an array) stays as sent, and the arm
 * refuses it with `invalid_boolean` as before. ⛔ No driver copy: a row already
 * stored as text is the read side's to present (driver-sql `formatOutput`).
 *
 * ## The url arm's half: a bare domain on a `url` field
 *
 * A string on a `url` field that is a scheme-less, host-shaped value
 * (`acme.example`, `www.acme.example/path`) is written as `https://` + the
 * trimmed value, by the spec's `normalizeUrlFieldValue` — the one rule the
 * Console's `UrlField` applies on blur, so client and server cannot drift.
 * Every value the url arm accepted before (`scheme://…`, `/…`, `data:`,
 * `blob:`) is not host-shaped and is written as sent; a value still not a URL
 * after the rule (`not a url`, `javascript:alert(1)`) is refused
 * `invalid_url` as before.
 *
 * Same contract as {@link normalizeBlankTypedValues}: one record or an array of
 * them, pure — the same reference comes back when nothing changed, else a
 * shallow copy (per row, and a copied array).
 */
export function normalizeNumericStringValues<T>(
  objectSchema: { fields?: Record<string, FieldDef> } | undefined | null,
  data: T,
): T {
  const fields = objectSchema?.fields;
  if (!fields || !data || typeof data !== 'object') return data;
  if (Array.isArray(data)) {
    let rows: unknown[] | undefined;
    for (let i = 0; i < data.length; i++) {
      const row = normalizeNumericStringRow(fields, data[i]);
      if (row !== data[i]) (rows ??= data.slice())[i] = row;
    }
    return (rows ?? data) as T;
  }
  return normalizeNumericStringRow(fields, data) as T;
}

/**
 * [#34916] The non-boolean values the record validator's boolean arm admits,
 * and the boolean each one reads as. Exactly the arm's list (`validateOne`,
 * the `boolean` / `toggle` branch): compared by `SameValueZero`, so `'TRUE'`,
 * `' true'` and `2` are not here, and the arm refuses them.
 */
const BOOLEAN_READINGS: ReadonlyMap<unknown, boolean> = new Map<unknown, boolean>([
  ['true', true], ['1', true], [1, true],
  ['false', false], ['0', false], [0, false],
]);

function normalizeNumericStringRow(fields: Record<string, FieldDef>, row: unknown): unknown {
  if (!isPlainRecord(row)) return row;
  let out: Record<string, unknown> | undefined;
  for (const [name, value] of Object.entries(row)) {
    const isString = typeof value === 'string';
    const isArray = Array.isArray(value);
    if (!isString && !isArray && !isStringReadScalar(value)) continue;
    // Own-property: a field name may be `constructor` / `valueOf`.
    const def = Object.prototype.hasOwnProperty.call(fields, name) ? fields[name] : undefined;
    if (!def || !isInReadonlyScope(name, def, 'include')) continue;
    if (def.type === 'boolean' || def.type === 'toggle') {
      // [#34916] The boolean arm's reading, written as the boolean it judged.
      // Anything else is left as sent, for the arm to refuse.
      const judged = BOOLEAN_READINGS.get(value);
      if (judged !== undefined) (out ??= { ...row })[name] = judged;
      continue;
    }
    if (isString) {
      if (def.type === 'url') {
        // A bare domain on a `url` field is stored with `https://` — the
        // spec's one rule, shared with the Console's `UrlField`
        // (`normalizeUrlFieldValue`, `@objectstack/spec/data`). Anything the
        // rule does not read stays as sent, for the url arm to judge.
        const url = normalizeUrlFieldValue(value);
        if (url !== value) (out ??= { ...row })[name] = url;
        continue;
      }
      if (!isJudgedNumberType(def.type)) continue;
      const n = parseNumericString(value);
      if (n === undefined) continue;
      (out ??= { ...row })[name] = n;
    } else if (isArray) {
      // [#29562] A multi-value option field's elements, each read as the
      // single value is. An array on any other field is not this door's: a
      // single select refuses it, and a reference or JSON array is its own.
      if (!isOptionType(def.type) || !isMultiValueField(def)) continue;
      const elements = optionElementsAsStrings(value as unknown[]);
      if (elements !== value) (out ??= { ...row })[name] = elements;
    } else if (BOUNDED_STRING_FIELD_TYPES.has(def.type) || isOptionType(def.type)) {
      // [#29241] The string arm's reading of a number or a boolean, and
      // [#29562] the option arms' reading of one (a lone scalar on a
      // multi-value option field too: the engine wraps the string it gets).
      (out ??= { ...row })[name] = String(value);
    }
  }
  return out ?? row;
}

/**
 * [#29562] An option-family type: a single-value `select` / `radio`
 * (`SINGLE_OPTION_TYPES`) or a multi-option `multiselect` / `checkboxes` /
 * `tags` (`MULTI_OPTION_TYPES`), the spec's two sets. Its stored value is an
 * option code, a string, or an array of them (`valueSchemaFor`).
 */
function isOptionType(type: string): boolean {
  return SINGLE_OPTION_TYPES.has(type) || MULTI_OPTION_TYPES.has(type);
}

/**
 * [#29562] A multi-value option field's array with each number or boolean
 * element written as its string reading — the same `String(value)` the option
 * arm judges membership by. Every other element (a string, `null`, an object
 * the arm refuses) is left as sent. The same array comes back when nothing
 * changed, else a copy.
 */
function optionElementsAsStrings(value: readonly unknown[]): readonly unknown[] {
  let out: unknown[] | undefined;
  for (let i = 0; i < value.length; i++) {
    if (isStringReadScalar(value[i])) (out ??= value.slice())[i] = String(value[i]);
  }
  return out ?? value;
}

/**
 * [#29241] A number or a boolean: the scalars the record validator's string arm
 * judges by their string reading (`String(value)`), so the door writes that
 * string into a text-family field ({@link normalizeNumericStringValues}).
 */
function isStringReadScalar(value: unknown): value is number | boolean {
  return typeof value === 'number' || typeof value === 'boolean';
}

/**
 * Coerce `boolean`-typed fields from their SQL storage form (integer `0`/`1`,
 * or the strings `'0'`/`'1'`/`'true'`/`'false'`) into real JS booleans, on a
 * SHALLOW COPY of `row`. SQLite/libsql have no native boolean, so a driver
 * returns `1` for a `true` column — which then leaks into CEL/flow conditions
 * where `record.is_escalated != true` becomes `1 != true` (always true, no
 * int↔bool coercion) and a re-entry guard never trips (2026-07-06 infinite
 * escalation loop). Returns the input unchanged when there is nothing to coerce.
 *
 * Only touches declared `boolean` fields; every other value is passed through.
 * Null/undefined are preserved (a nullable boolean stays null, not `false`).
 */
export function coerceBooleanFields<T extends Record<string, unknown>>(
  objectSchema: { fields?: Record<string, FieldDef> } | undefined | null,
  row: T | undefined | null,
): T {
  if (!objectSchema?.fields || !row || typeof row !== 'object') return row as T;
  let copy: Record<string, unknown> | undefined;
  for (const [name, def] of Object.entries(objectSchema.fields)) {
    if (!def || def.type !== 'boolean') continue;
    if (!(name in row)) continue;
    const v = (row as Record<string, unknown>)[name];
    if (v === null || v === undefined || typeof v === 'boolean') continue;
    let coerced: boolean;
    if (typeof v === 'number') coerced = v !== 0;
    else if (typeof v === 'string') {
      const s = v.trim().toLowerCase();
      if (s === '1' || s === 'true') coerced = true;
      else if (s === '0' || s === 'false' || s === '') coerced = false;
      else continue; // unrecognised — leave as-is
    } else continue;
    if (!copy) copy = { ...(row as Record<string, unknown>) };
    copy[name] = coerced;
  }
  return (copy ?? row) as T;
}

/**
 * The one parse issue an author can act on, out of everything zod reported for
 * a value-shape rejection.
 *
 * NOT `issues[0]`. zod reports per-member issues before the object-level
 * `unrecognized_keys` one, so on a value whose keys were RENAMED the actionable
 * message sorts LAST. A `location` stored as `{latitude, longitude}` — the
 * exact legacy shape `scan-value-shapes` names in its own header as one the
 * scan exists to find — reports:
 *
 *     [0] invalid_type       lat   Invalid input: expected number, received undefined
 *     [1] invalid_type       lng   Invalid input: expected number, received undefined
 *     [2] unrecognized_keys        ... Did you mean `latitude` -> `lat`, `longitude` -> `lng`? ...
 *
 * The rename IS the prescription, and the distance fallback will not hand it
 * over: `latitude` -> `lat` is 5 edits against a budget of
 * `Math.max(2, Math.floor(key.length / 3))` = 2 (spec `shared/suggestions.zod.ts`).
 * What the fallback hands over instead is not silence — `altitude` is a
 * declared member of the same shape, 2 edits away and inside the budget — so
 * `LocationValueSchema`'s `aliases` entry is OVERRULING a confident wrong
 * answer rather than filling a gap: the lookup is
 * `aliases[aliasProbe(key)] ?? findClosestMatches(…)`, table first and winning
 * outright. That is the entry's real job here, and spec's
 * `data/field-value.test.ts` pins both halves of it. Reading positionally
 * builds that hint and then discards it,
 * leaving an operator running `os migrate value-shapes` to derive the rename
 * themselves while the identically-shaped `address` case is handed it.
 *
 * The preference is a NO-OP for every other class rather than merely harmless
 * to it, which is what makes it safe as a blanket rule: of the sixteen types
 * these readers cover, only `location` and `address` are backed by a
 * `strictObject`, so only they can emit `unrecognized_keys` at all. The
 * reference and file-reference classes are strings, `composite` / `record` /
 * `repeater` / `vector` are open records and arrays, `json` is `z.unknown()`,
 * and the one deliberately loose object shape (`FileValueSchema`) never refuses
 * a key. For the other fourteen this cannot change a single character; both
 * classes it does reach curate the alias map that makes the undeclared key the
 * more actionable half of the rejection.
 *
 * Shared by both readers for the reason `valueShapeViolation` is exported
 * rather than re-derived one layer up: two readings of the same rejection
 * drifting by one clause is how one path prescribes the rename and the other
 * hands out `expected number, received undefined`.
 *
 * [#22908] On a multi-valued field the schema is `z.array(element)`, so the
 * chosen issue's path starts with the offending element's index, and the
 * detail names it (`at index 1: …`): a refusal of a three-element id list
 * that does not say which element is wrong leaves its author to guess. Only a
 * multi-valued field is prefixed. `repeater` and `vector` are arrays too, but
 * their index is part of the type's own payload, and their detail is left as
 * it was.
 */
function valueShapeDetail(
  def: FieldDef,
  error: { issues: ReadonlyArray<{ code: string; message: string; path?: ReadonlyArray<PropertyKey> }> },
): string {
  const { issues } = error;
  const issue = issues.find((i) => i.code === 'unrecognized_keys') ?? issues[0];
  if (!issue) return 'invalid value shape';
  const index = issue.path?.[0];
  return isMultiValueField(def) && typeof index === 'number' ? `at index ${index}: ${issue.message}` : issue.message;
}

/**
 * [#20846] A supported year as a range sentence names it: four digits, the
 * `YYYY` a value in that year is written with (`0001`, never `1`).
 */
function fourDigitYear(year: number): string {
  return String(year).padStart(4, '0');
}

/**
 * [#20671] Is this a time of day with a zone suffix — `"10:00Z"`,
 * `"10:00:00+08:00"`, `"10:00-0530"` — whose wall clock is one the `time`
 * rule reads once the suffix is dropped? It chooses the sentence of an
 * `invalid_time` refusal, never the verdict: a `time` field carries no zone
 * (ADR-0053 D-C1), so the sentence says to drop the suffix or to use a
 * `datetime` field for an instant. The wall-clock half is judged by core's
 * rule, the one the verdict asks, so `"25:00Z"` gets the plain sentence.
 */
function isZonedTimeOfDay(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const m = /^(\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?:[Zz]|[+-]\d{2}:?\d{2})$/.exec(value.trim());
  return m !== null && !isUninterpretableTemporalComparand('time', m[1]);
}

function validateOne(
  name: string,
  def: FieldDef,
  value: unknown,
  skipRequired = false,
  mediaStrict = false,
  ctx?: ValidationMessageContext,
  valueStrict = false,
  onAdmitted?: AdmittedValueShapeViolationSink,
  // [#21663] A `readonly` field's value: its type's SHAPE arms only, never a
  // constraint — see {@link ReadonlyValueScope}. Each `if (shapeOnly) return
  // null` below sits where an arm's shape test ends and its constraints begin.
  shapeOnly = false,
  // [#22183] The values outside `def.options` this write admits for this field
  // — the cells an import kept (`ValidateRecordOptions.keptOptionValues`).
  // Read by the two option arms only; every other arm ignores it.
  keptOptions: readonly string[] = [],
  // `ValidateRecordOptions.systemWrite`: the NUL test alone reads it.
  systemWrite = false,
  // This field's value in `ValidateRecordOptions.storedRow`: the address's
  // country code alone reads it.
  stored?: unknown,
): FieldValidationError | null {
  const fail = (
    code: FieldErrorCode,
    constraint?: Record<string, unknown>,
    messageKey?: string,
    options?: string[],
    value?: string | number | boolean,
    messageParams?: Record<string, unknown>,
  ) => buildFieldError({ field: name, code, def, constraint, messageKey, options, value, messageParams }, ctx);

  // A field bound to a shared picklist is judged against the list's resolved
  // options like any inline list; the refusal names the list. When the list
  // did not resolve, the field has no options and accepts no value — refused
  // rather than read as free-form, which would accept anything.
  const picklist = typeof def.picklist === 'string' && def.picklist.length > 0 ? def.picklist : undefined;
  const picklistUnresolved = () =>
    fail('invalid_option', undefined, 'invalid_option_picklist_unresolved', undefined, undefined, { picklist });

  // ── required ────────────────────────────────────────────────────
  // `autonumber` is runtime-owned: the value is generated by the engine /
  // driver (the SQL driver assigns it from a persistent sequence AFTER this
  // validation runs), so a missing value is never a client error — see #1603.
  if (!skipRequired && def.required && isEmptyForRequired(def, value) && def.type !== 'autonumber') {
    return fail('required');
  }
  if (isMissing(value)) return null; // nothing else to check

  const t = def.type;

  // ── [#5922] an operator object is a FILTER, never a scalar VALUE ─
  // `{ title: { $in: ['a','b'] } }` in a write payload is a `where` clause that
  // was pasted into the SET half. Before this check the two halves of the same
  // mistake had two fates chosen by the field's type: `number` said "n must be
  // a number" and never reached the driver, while `text` handed the operator
  // object to `driver.update` verbatim — the row then holds a serialized
  // `{"$in":["a","b"]}` (or whatever the driver makes of it) and the damage
  // surfaces far from its cause, as "this record's title turned into garbage".
  //
  // It runs BEFORE the per-type branches for two reasons. The near one: the
  // ADR-0104 reference / structured-JSON branch below WARNS and reports the
  // value to `onAdmittedValueShapeViolation` before returning null, and that
  // sink means *this deployment stored a non-conforming value* — recording it
  // for a write we are about to refuse would enter a counterexample against a
  // contract nothing actually broke (see `AdmittedValueShapeViolation`). The
  // far one: the branches that happen to refuse this shape today mostly do so
  // by ACCIDENT — `select`/`url`/`email`/`phone` only because
  // `String({ $in: [...] })` is `"[object Object]"`, which fails their regex or
  // their option list. An accident that fires on four types and not on the
  // other eleven is not a rule; this is.
  //
  // Reachability is external, not theoretical (#5922): flow's `update_record`
  // spreads authored fields straight into `data`
  // (`service-automation/src/builtin/crud-nodes.ts`), and a REST PATCH body is
  // the same shape. An AI-authored filter builder emitting into `fields`
  // instead of `filter` produces exactly this payload — PD #12's lenient
  // consumer is precisely where such an error would otherwise hide.
  if (!valueMayBeAnObject(def)) {
    const ops = filterOperatorKeysIn(value);
    if (ops.length > 0) {
      const plural = ops.length > 1 ? 'are filter operators' : 'is a filter operator';
      return fail(
        'invalid_type',
        {
          type: t,
          detail:
            `${ops.join(', ')} ${plural}, not a value — a filter belongs in the query ` +
            `'where', not in the write payload`,
        },
        // Same wire code and same catalog entry as the ADR-0104 shape refusal
        // one branch down: one sentence for "this value's SHAPE is wrong for
        // this field's declared type", already localized in all four bundles.
        // A fifth near-duplicate message key would be catalog drift, not
        // clarity — the key is keyed by SENTENCE, and this is that sentence.
        'invalid_value_shape',
      );
    }
  }

  // ── string types (BOUNDED_STRING_FIELD_TYPES) ───────────────────
  // The membership is the SPEC'S set, not a local list, on purpose (#11875):
  // this branch is the write seam that makes a declared `maxLength` /
  // `minLength` actually bind, and `FieldSchema` refuses the keys on any type
  // outside the same set — so the two seams reading one constant is what
  // keeps declared = enforced from drifting (they were two hand-copies until
  // `signature`/`qrcode` joined and only one copy moved). The set held
  // text / textarea / email / url / phone / password / markdown / html /
  // richtext / code at #11566; `signature` and `qrcode` joined at #11875
  // (maintainer ruling 2026-08-25, option 1) — their stored value is the
  // author's own string (routinely a data URI far past 255 chars), and this
  // branch enforcing their bound is what licenses their unbounded TEXT column
  // in driver-sql (the #11794 invariant). The email/url/phone format checks
  // below stay per-type conditions inside the branch.
  if (BOUNDED_STRING_FIELD_TYPES.has(t)) {
    // A string type's stored shape is a string; everything below is a bound,
    // a domain or a format the author declared on top of it.
    //
    // [#29133] A plain object or an array is refused, never stringified. The
    // arm used to judge `String(value)` while the write carried `value`, so
    // `{ nested: true }` passed every bound (`"[object Object]"` is 15 chars)
    // and reached the driver as sent, which stored its JSON text — on create,
    // PATCH and the screen-flow resume alike. Neither shape is the spec's
    // stored value for this class and neither has a string reading the author
    // meant, so the arm refuses it with the number arm's #20309 posture: never
    // silently alter a value. It is a SHAPE test, so it runs ahead of
    // `shapeOnly`. A number or a boolean keeps its string reading, and
    // [#29241] `normalizeNumericStringValues` has already written that string
    // into the payload at the door, so the driver stores what was judged; a
    // filter-operator object was already refused above, with its own sentence.
    //
    // [#29645] Every object, not only a plain one, by the option arms' test
    // (#29562): a `Date`, a `Map`, a `Set`, a class instance or a typed array
    // passed on its string reading, so driver-memory stored the object itself
    // and SQLite stored a `Date` as its epoch number and the rest as their
    // JSON text (`{}` for a `Map` or a `Set`). On `email`, `url` and `phone`
    // the format check refused that string by accident; the shape is now
    // refused first, on all twelve types alike. It is never stringified.
    if (isObjectValue(value)) {
      return fail(
        'invalid_type',
        { type: t, detail: `expected a string, received ${receivedObjectShape(value)}` },
        // The ADR-0104 shape sentence the operator refusal above also uses:
        // one catalog entry for "this value's SHAPE is wrong for this type".
        'invalid_value_shape',
      );
    }
    if (shapeOnly) return null;
    const s = typeof value === 'string' ? value : String(value);
    // PostgreSQL text cannot hold this one character; SQLite and MySQL stored it.
    // Refused here, one value is one answer everywhere. A field the platform
    // fills itself (`readonly`) returned above, and a record the platform writes
    // (a job's error, a mail's body) is not lost over a character it was sent.
    if (!systemWrite && s.includes('\u0000')) {
      return fail(
        'invalid_format',
        { type: t, detail: 'it holds the NUL character (U+0000), which a text value cannot carry; remove it' },
        'invalid_value_shape',
      );
    }
    if (def.maxLength !== undefined && s.length > def.maxLength) {
      return fail('max_length', { maxLength: def.maxLength, actual: s.length });
    }
    if (def.minLength !== undefined && s.length < def.minLength) {
      return fail('min_length', { minLength: def.minLength, actual: s.length });
    }
    // ── `valueDomain` — membership in a published standard (#14168) ──
    // Maintainer ruling 2026-09-02 (option A): ONE closed vocabulary and ONE
    // membership predicate, shared by settings specifiers and object fields —
    // so a currency code accepted in Settings is the code accepted in a field.
    // The predicate is imported, never re-implemented: the repo already carries
    // hand-rolled copies of the IANA probe, and a second opinion on membership
    // is how "accepted in Settings, refused in a field" happens.
    //
    // The applicability door is the SPEC'S `VALUE_DOMAIN_FIELD_TYPES`, read as
    // a constant for the same reason this branch reads `BOUNDED_STRING_FIELD_TYPES`
    // (#11875): two seams reading one constant cannot drift into two opinions.
    // The set is a strict subset of the bounded-string family (`text` alone
    // today, against twelve) — which is why the check sits inside this branch
    // and why the subset relation is pinned as a test rather than assumed.
    // `FieldSchema` refuses the key outside the set at parse with a located
    // issue at [valueDomain], and its refusal message states this seam's half
    // of the contract verbatim: "the write-time validator applies `valueDomain`
    // to exactly those types". Judging a hand-built runtime schema's key on the
    // other eleven would make that sentence false.
    //
    // WRITTEN VALUE ONLY — the `min`/`max`/`maxLength` transition-gate class: a
    // stored value outside a domain declared later is never re-read and survives
    // unrelated edits (an omitted field never reaches here on update), and an
    // absent/empty value is the `required` check's business above, not this one.
    if (
      def.valueDomain !== undefined &&
      VALUE_DOMAIN_FIELD_TYPES.has(t) &&
      !isValueDomainMember(def.valueDomain, s)
    ) {
      // One wire code — the ADR-0114 catalog member `value_domain`, with the
      // domain shipped in `constraint` so a client can name it. The finer
      // per-domain message key spells the standard out for a human ("a valid
      // ISO 4217 currency code, e.g. CHF") in all four locales; it is a
      // RENDERING choice and never reaches the wire, the same code/messageKey
      // split `invalid_value_shape` and `required_cleared` use. The value is
      // echoed because every one of those templates interpolates `{{value}}` —
      // an uninterpolated placeholder ships `{{value}}` to the user verbatim.
      return fail(
        'value_domain',
        { valueDomain: def.valueDomain },
        `value_domain_${def.valueDomain}`,
        undefined,
        s,
      );
    }
    if (t === 'email' && !EMAIL_RE.test(s)) {
      return fail('invalid_email');
    }
    if (t === 'url' && !URL_RE.test(s)) {
      return fail('invalid_url');
    }
    if (t === 'phone' && !PHONE_RE.test(s)) {
      return fail('invalid_phone');
    }
    return null;
  }

  // ── color ──────────────────────────────────────────────────────
  // Outside the string arm on purpose: `color` takes no `maxLength` /
  // `minLength` (the spec keeps it out of `BOUNDED_STRING_FIELD_TYPES`). No
  // value but a string has a colour reading, so a number is refused as itself
  // and never judged as its text.
  if (t === 'color') {
    if (typeof value !== 'string') return fail('invalid_type', undefined, 'invalid_color');
    return shapeOnly || HEX_COLOR_RE.test(value) ? null : fail('invalid_format', undefined, 'invalid_color');
  }

  // ── number types (NUMERIC_VALUE_TYPES ∖ COMPUTED_VALUE_TYPES) ────
  // The door is the SPEC'S numeric class minus the spec's server-computed
  // class, both read as constants for the reason the string branch above reads
  // `BOUNDED_STRING_FIELD_TYPES` (#11875): a type joining either set there moves
  // this door with no second list to forget. It was a hand-list of five until
  // #20308 — `progress`, a member of the numeric class, had no type check at
  // all, so `'abc'` was stored verbatim in a numeric column on memory and SQLite
  // (and failed at the driver, as a 500, on PostgreSQL).
  //
  // ⛔ `summary` is subtracted, by the seat ruling on #20308: it is also in
  // `COMPUTED_VALUE_TYPES` — 「Server-computed types: never client-written;
  // shape is producer-owned」 — so its value's shape is the roll-up producer's
  // to decide, not this caller-value check's. Judging it here refused the
  // producer's own write: a `max` / `min` roll-up over a temporal child field
  // recomputes to a date string, and the child write that triggered it then
  // failed with `ERR_SUMMARY_RECOMPUTE` on memory and SQLite. A blank on a
  // `summary` is still `null` at the door (`normalizeBlankTypedValues` reads the
  // whole numeric class).
  //
  // [#20309] A value that is neither a number nor a string is refused: an
  // array, a boolean, a plain object, a `Date`. The arm used to judge
  // `Number(value)` on every value while the write carried `value`, so each of
  // these that JS coerces to a finite number passed and reached the driver as
  // sent: `[500]` (SQLite stored the TEXT `'[500]'`, memory the array), `[]`,
  // `true` / `false`. None is the spec's stored value for this class
  // (`valueSchemaFor`: `z.number().finite()`) and none has a numeric reading
  // to parse, so the arm refuses it and never silently alters it (the #7501
  // posture). A number is judged as itself and written as itself.
  //
  // [#20309] A STRING is judged by the platform's one numeric grammar,
  // `parseNumericString` (`@objectstack/spec/data`, #20336), never by
  // `Number()` and ⛔ never by a second grammar here. `Number()` also read a
  // radix literal (`'0x10'`), a whitespace-padded one (`' 12 '`) and the
  // non-JSON spellings `'+5'` / `'.5'` / `'5.'` / `'007'` as finite, so those
  // were accepted and are now `invalid_number`; the grammar's case table
  // decides every form. An admitted string is judged as the number it denotes,
  // and `normalizeNumericStringValues` has already written that number into
  // the payload at the door, so the driver stores what was judged. `min`,
  // `max`, `scale` and `precision` below read that number, as they read a
  // number.
  //
  // [#27236] A plain object on a `currency` field is the retired
  // `{ value, currency }` shape (ADR-0104 D1). It keeps the code, so no client
  // contract moves; its sentence says the value is a bare number and where the
  // currency is declared. The sentence is the spec catalog's, never a copy.
  if (isJudgedNumberType(t)) {
    if (typeof value !== 'number' && typeof value !== 'string') {
      return fail('invalid_number', undefined, t === 'currency' && isPlainObjectValue(value) ? 'invalid_number_currency_object' : undefined);
    }
    const n = typeof value === 'number' ? value : parseNumericString(value);
    if (n === undefined || !Number.isFinite(n)) {
      return fail('invalid_number');
    }
    if (shapeOnly) return null;
    // `min` / `max` bind on every type through this door, `progress` included.
    // [#20386] `progress` joined the TYPE check above in #20308 and, with this
    // change, the bounds: `FieldSchema.min` / `max` declare 「Checked on the
    // WRITTEN value only」 with no type exclusion, and triage 5865053231 ruled
    // ENFORCE — a `progress` field that declares `max: 100` stored `150` (and
    // `min: 0` stored `-5`) with 201 on memory and SQLite while `number`
    // refused both. It answers the `number` field's codes, `min_value` /
    // `max_value`. A narrowing of what a caller may write, shipped BREAKING.
    if (def.min !== undefined && n < def.min) {
      return fail('min_value', { min: def.min });
    }
    if (def.max !== undefined && n > def.max) {
      return fail('max_value', { max: def.max });
    }
    // ⛔ …and only the bounds. `scale` and `precision` below keep the five
    // types they always read, because each key's own contract names them:
    // `scale` 「Applies to `number`, `percent`, `rating` and `slider` fields」,
    // `precision` 「Enforced on writes of `number`, `currency`, `percent`,
    // `rating` and `slider` fields … Not read on any other field type」.
    // Starting either on `progress` would narrow a write that no contract
    // names, so this return stays below the bounds and above both.
    if (t === 'progress') return null;
    // ── `scale` — enforced by REJECTION, never rounding (#7501) ──
    // Maintainer ruling 2026-08-11: an over-scale value is refused the way an
    // out-of-range one is; silent rounding is silently altering data. Applies
    // to NEW writes only — already-stored values are read back untouched.
    // ⛔ The boundary, because this is the package's only other `.scale` reader
    // and therefore the tempting place to put a rounding (#10280): this branch
    // governs CALLER-SUPPLIED values, which are refusable because there is
    // somebody to refuse. A formula's output is PLATFORM-COMPUTED — nobody to
    // refuse — so its `scale` is applied by rounding at the producer, in
    // `applyFormulaPlan`. Rounding here instead would convert #7501's rejection
    // into the silent alteration the ruling forbids. Nothing was carved out of
    // #7501 to make that work: the type door below already excludes formula /
    // summary / autonumber outputs from this function's reach, so the formula
    // rounding fills a hole #7501 never covered.
    // Only a well-formed declaration (integer ≥ 0) is enforced: `scale: 2.5`
    // has no defined meaning, and inventing one here (floor? round?) would be
    // the consumer-side guessing PD #12 forbids — a malformed declaration
    // stays unenforced exactly as every declaration was before this branch.
    //
    // ── `currency` is OUTSIDE the enforced set (#19629) ──
    // Maintainer ruling 5791803339 (batch #215 item 1, letter B): `scale` is
    // retired from the `currency` type. `FieldSchema` refuses the key there at
    // parse, with the remedy ruling 5805782503 (batch #218 item 2, letter 乙)
    // words (delete the key; the currency's CLDR fraction digits decide its
    // display), so no authored currency field declares it any more — and this
    // branch stops reading `def.scale` for the type, so a declaration that
    // reaches here anyway (a stored field that predates the refusal, a
    // hand-built runtime schema) narrows nothing either. The key was the
    // currency field's one enforced effect: the amount's cell never read it,
    // so an author who set it bought a narrower write contract and no visible
    // change. `min` / `max` and the finite-number check above still apply to
    // `currency` unchanged.
    // ⛔ Not replaced here by a read of any other key: a currency write
    // carries whatever decimals it carries (ruling 乙), unless the field
    // declares `currencyConfig.maxDecimals: 'currency'` (record 8296609929 on
    // #48129, which changes both rulings for such a field only). That one is
    // judged by `currency-decimals.ts`, after this function: the limit is the
    // currency's, which may stand on the stored row, a parent record or the
    // organization, and this function reads none of them.
    //
    // `scaleAllowance` keeps the allowance this branch APPLIED (or `undefined`
    // when it applies none), because the `precision` count below is taken at
    // exactly those decimal places — one reading of the field's scale, never
    // a second derivation of it.
    let scaleAllowance: number | undefined;
    if (
      t !== 'currency' &&
      def.scale !== undefined &&
      Number.isInteger(def.scale) &&
      def.scale >= 0
    ) {
      // ── the ONE type whose declared `scale` is not its stored allowance ──
      // Maintainer ruling batch #161 item 3 letter B (2026-09-18): on a
      // `percent` field `scale` is the number of decimal places of the
      // PERCENTAGE-POINT value as displayed and entered — the objectui#9295
      // convention — and the storage side DERIVES from the field's storage
      // scale rather than being declared a second time. A fraction-stored
      // percent (`percentScaleOf` = `fraction`, i.e. no `max` above 1) holds
      // the same quantity two places further right: the widget offers
      // `12.34`, the write is `0.1234`. So its stored value is allowed
      // `scale + 2` places. A whole-percent field (`max > 1`) stores the
      // displayed number itself and is unchanged, as is every OTHER type in
      // the enforced set — `number` / `rating` / `slider` carry no percent
      // semantics and nothing derives for them.
      // ⛔ The derivation is read from `percentScaleOf`, the spec's single
      // source of truth for "what magnitude is this percentage stored at" —
      // not re-decided here from `max`, which would be a second copy of the
      // rule the edit widget and the analytics wire already read.
      const allowed = t === 'percent' && percentScaleOf(def) === 'fraction'
        ? def.scale + 2
        : def.scale;
      scaleAllowance = allowed;
      const actual = decimalPlacesOf(n);
      if (actual > allowed) {
        // The envelope names the allowance that was APPLIED, not the raw
        // declaration. `actual` counts places in the number as WRITTEN, so a
        // constraint naming `def.scale` beside a stored fraction's count
        // would render "at most 2 decimal places (got 5)" on a field that
        // accepts 4 — a true refusal described by a false constraint, and the
        // `max_scale` message template renders both numbers verbatim.
        return fail('max_scale', { scale: allowed, actual });
      }
    }
    // ── `precision` — enforced by REJECTION, never rounding (#19992) ──
    // Triage on #19992 (ENFORCE, by the maintainer's #18900 ④ criterion
    // 「主流平台有没有这个能力 —— 有 ⇒ 补消费端」): a total-digit bound is the
    // mainstream DECIMAL(p, s) / Salesforce Length + Decimal Places, and the
    // metadata designer writes it, so the declared count binds here — refused
    // like `max_scale`, for the same reason: rounding is silently altering data.
    // New writes only; a stored value above a count declared later rests.
    //
    // The count is `digitCountAt`: the value's digits from its first non-zero
    // digit down to the decimal places the `scale` branch above applied — so
    // `precision: 5, scale: 2` refuses `1234.5` (`1234.50`, 6 digits) and the
    // integer part may carry `precision − scale` digits. With no allowance
    // applied (no `scale` declared, or `currency`, whose `scale` is refused)
    // the value's OWN decimal places count: a currency amount's written
    // decimals are part of its total, while the decimals themselves stay
    // unconstrained (ruling 乙, above) — only the total is bounded.
    //
    // ⛔ The one derived floor: a fraction-stored `percent` is counted at least
    // two places right even with no `scale` declared — the same two-place
    // shift the `scale + 2` allowance above encodes (ruling batch #161 item 3
    // letter B). With it the count is that of the PERCENTAGE-POINT value as
    // displayed and entered (`1000%` is stored `10`, counted `10.00`, 4 digits),
    // so a percent's `precision` means one thing whether or not `scale` is
    // declared. Read from `percentScaleOf`, never re-decided from `max`.
    //
    // Only a well-formed declaration is enforced, for the reason given for
    // `scale` above; `FieldSchema` refuses a non-integer or negative count at
    // parse (#8321). ⛔ No column follows: every numeric column stays the fixed
    // NUMERIC_COLUMN_REPRESENTATION exact decimal, so this seam is the whole of
    // the enforcement — sizing DDL from `precision` is a migration question
    // this rule does not answer.
    if (
      def.precision !== undefined &&
      Number.isInteger(def.precision) &&
      def.precision >= 0
    ) {
      const minPlaces =
        scaleAllowance ?? (t === 'percent' && percentScaleOf(def) === 'fraction' ? 2 : 0);
      const actual = digitCountAt(n, minPlaces);
      if (actual > def.precision) {
        // The envelope names the decimal places the count was TAKEN at, as
        // `max_scale` names its applied allowance. When the field's places
        // padded the value (`1234.5` counted as `1234.50`) the sentence says
        // so; otherwise the plain one — a user who typed 6 digits and reads
        // "got 7" with no reason given has been handed a riddle.
        const own = decimalPlacesOf(n);
        const counted = Math.max(minPlaces, own);
        return fail(
          'max_precision',
          { precision: def.precision, scale: counted, actual },
          counted > own ? 'max_precision_scaled' : 'max_precision',
        );
      }
    }
    return null;
  }

  // ── boolean ────────────────────────────────────────────────────
  if (t === 'boolean' || t === 'toggle') {
    if (typeof value === 'boolean') return null;
    if (value === 0 || value === 1 || value === '0' || value === '1' || value === 'true' || value === 'false') return null;
    return fail('invalid_boolean');
  }

  // ── date/datetime ───────────────────────────────────────────────
  if (t === 'date' || t === 'datetime') {
    const readable = value instanceof Date || (typeof value === 'string' && !Number.isNaN(Date.parse(value)));
    // …and the value is one `@objectstack/core`'s
    // `isUninterpretableTemporalComparand` reads — the temporal-comparand
    // door's rule, asked here rather than copied, so a value is refused as a
    // written value exactly when it is refused as a comparand. What that one
    // rule holds a `date` / `datetime` to:
    //
    // - [#20264] a year from 0001 to 9999 for a `date` and [#20280] from 1000
    //   to 9999 for a `datetime`, MySQL's documented `DATETIME` floor, whatever
    //   the spelling (a `Date` or a string; `isOutsideTemporalYearRange`). A
    //   `datetime` stored below year 1000 before that floor is read as stored
    //   and is not rewritten; a write that carries one is refused. A date written as
    //   `+010000-01-01T00:00:00.000Z` has no leading `YYYY-MM-DD`, so the
    //   storage rule kept it verbatim (a stored non-day, 201 on memory and
    //   SQLite) and PostgreSQL refused it with a 500; year 0 is a 500 on
    //   PostgreSQL on both kinds.
    // - [#20481] a `date` STRING the `date` storage rule reads: a leading
    //   `YYYY-MM-DD` (after trimming), which `temporalStorageForm` collapses to
    //   that day. The rule hands every other string back unchanged, so
    //   `"2026/07/15"`, `"07/15/2026"`, `"15 July 2026"` or `"2026-7-15"` —
    //   each `Date.parse`-readable — was stored verbatim on memory and SQLite,
    //   a non-day that sorts and compares as text beside real days, while
    //   PostgreSQL read it by its `DateStyle` (`07/08/2026` is July 8 under
    //   MDY and August 7 under DMY). No other spelling is canonicalised, on
    //   purpose: `07/08/2026` names two days, and a guess stores the wrong one
    //   silently.
    // - [#20525] a STRING whose leading day exists, for a `date` and for the
    //   day part of a `datetime`, and a `datetime` string in one of the ISO
    //   8601 spellings the platform writes. `Date.parse` rolled an impossible
    //   day over (`"2026-02-30T10:00:00Z"` was stored as March 2 on every
    //   backend) and a `date` kept it verbatim (`"2026-02-30"`, a day that does
    //   not exist, on memory and SQLite; a 500 on PostgreSQL); it read a
    //   non-ISO `datetime` in the server process's zone. [#20549] Both
    //   predicates moved into that rule, so the comparand door refuses them
    //   too.
    //
    // Refused, never rolled over and never re-read: the same `invalid_date`
    // wire code as every other value that is not a valid date, naming the
    // field. The rule's two comparand-only exemptions never reach here: a
    // blank is missing before this arm, and a `{placeholder}` is not
    // `Date.parse`-readable. `readable` stays on top of the rule, and it is
    // the one place the two doors differ: a NUMBER is refused as a written
    // `date` / `datetime` (the stored form is text, never epoch milliseconds),
    // while a comparand may be one. It also refuses a string with a real
    // leading day and nothing `Date.parse` reads after it (`2026-07-15T25:00`),
    // which the `date` rule reads as its day when it is a comparand. A `Date`
    // names a real instant and is judged by its year only.
    if (readable && !isUninterpretableTemporalComparand(t, value)) return null;
    // Same wire code, four sentences: "a valid date" vs "a valid datetime",
    // and [#20846] each kind's range sentence for a readable value whose year
    // falls outside the kind's supported years — the class the one rule asks
    // `isOutsideTemporalYearRange` about, whatever else is wrong with the value,
    // which is the class the temporal-comparand door names by its years too.
    // "Must be a valid datetime (ISO-8601)" is false for `0500-07-15T10:00:00Z`
    // (valid ISO 8601) and sends its author to rewrite a spelling when no
    // spelling of year 500 is admitted: the year is what is refused. The years
    // are core's `SUPPORTED_TEMPORAL_YEARS`, the range that one predicate
    // judges by, handed to the sentence as message-only parameters: ⛔ no new
    // key on `constraint` (the published payload) and no literal year here or
    // in the catalog. A value that is not `readable` — unparseable, or a
    // number, which is never a written `date` / `datetime` whatever its year —
    // keeps the ISO sentence.
    const years = readable && isOutsideTemporalYearRange(value, t) ? SUPPORTED_TEMPORAL_YEARS[t] : undefined;
    const sentence = t === 'datetime'
      ? (years ? 'invalid_datetime_range' : 'invalid_datetime')
      : (years ? 'invalid_date_range' : 'invalid_date');
    return fail(
      'invalid_date',
      { type: t },
      sentence,
      undefined,
      undefined,
      years && { firstYear: fourDigitYear(years.first), lastYear: fourDigitYear(years.last) },
    );
  }

  // ── time (time-of-day) ──────────────────────────────────────────
  // A `Field.time` is a zone-less wall clock, NOT an instant (ADR-0053 D-C1).
  // [#20671] Judged by `@objectstack/core`'s one rule, the one the date /
  // datetime arm above asks, so a value is refused as a written `time` exactly
  // when it is refused as a `time` comparand. What that rule reads:
  //
  // - a bare `HH:MM[:SS[.fraction]]` in range, stored as `HH:MM:SS`;
  // - an instant in one of the ISO 8601 spellings a `datetime` is written in,
  //   on a calendar day that exists, whose UTC year has four digits; the
  //   storage rule keeps its UTC time of day. A `Date` is judged by that year.
  //
  // It replaced a private pair of patterns that admitted what the rule does not
  // read. A time of day with a `Z` or an offset (`"10:00Z"`, `"10:00+08:00"`)
  // was stored verbatim on memory and SQLite and as `"10:00:00"` on
  // PostgreSQL, so one write read back two ways. A `hasDate` test with no
  // anchor matched inside `"+010000-01-01T10:00:00Z"`, so an extended-year
  // instant was stored verbatim on memory and SQLite and was a 500 on
  // PostgreSQL. Each is refused now with `invalid_time`, never a 500. A zone
  // suffix on a time of day gets its own sentence, which says what to do: drop
  // the suffix, or use a `datetime` field for an instant.
  //
  // `readable` holds the write door to what the comparand door exempts. A
  // number is refused as a written `time` (a comparand may be epoch
  // milliseconds), and so is a `{placeholder}`, which is filter vocabulary and
  // not a value. A blank is missing before this arm.
  if (t === 'time') {
    const readable = value instanceof Date || (typeof value === 'string' && classifyFilterToken(value) === null);
    if (readable && !isUninterpretableTemporalComparand(t, value)) return null;
    return fail('invalid_time', undefined, isZonedTimeOfDay(value) ? 'invalid_time_zoned' : 'invalid_time');
  }

  // ── select / radio (single-value) ───────────────────────────────
  // A `select`/`radio` flagged `multiple: true` is a multiselect in
  // disguise — it falls through to the multi-value branch below (#2552;
  // previously an array here was stringified to "a,b" and wrongly
  // rejected as invalid_option, while a scalar slipped straight through).
  //
  // [#18408] The gate is the NEGATION of that branch's own predicate, ⛔ not a
  // raw `def.multiple !== true`. The two are extensionally equal only while
  // `select` and `radio` both sit in `MULTI_CAPABLE_TYPES` and in neither
  // multi-option set — a membership `packages/spec` owns and may move. Spelling
  // the complement as the flag would make this dispatch answer the multi-value
  // question from two authorities that happen to agree today, which is the
  // drift the one-definition ruling (#17469) closes.
  if ((t === 'select' || t === 'radio') && !isMultiValueField(def)) {
    // [#29244] A single-value select stores ONE option code (the spec's
    // `valueSchemaFor`: a declared code, or a string when no `options` are
    // declared). A plain object or an array is refused as a shape, never
    // judged by its string reading: with no `options` the arm returned before
    // looking at the value, so `{ a: 1 }` and `['x']` reached the driver as
    // sent; with `options`, `['a']` passed membership as `String(['a'])` and
    // the driver stored the array. Neither the list nor the filter door (which
    // refuses an object or array comparand on this field) can read either.
    // Same posture and sentence as the string arm's #29133 rule. A SHAPE test,
    // so it runs ahead of `shapeOnly` and of option membership; a filter
    // operator object was already refused above, with its own sentence.
    //
    // [#29562] Every object, not only a plain one: a `Date`, a `Map` or a class
    // instance fell through to membership, so a free select stored it as sent
    // (SQLite as its epoch or JSON text). It is never stringified. A number or
    // a boolean is judged by its string reading below, and
    // `normalizeNumericStringValues` has already written that string into the
    // payload at the door, so the driver stores what was judged.
    if (isObjectValue(value)) {
      return fail(
        'invalid_type',
        { type: t, detail: `expected one option value, received ${receivedObjectShape(value)}` },
        'invalid_value_shape',
      );
    }
    // Option membership is the rest of the arm, and it is a constraint: ⛔ never
    // on a readonly value (the open-vocabulary ruling, see ReadonlyValueScope).
    if (shapeOnly) return null;
    const allowed = optionValues(def.options);
    if (picklist !== undefined && allowed.length === 0) return picklistUnresolved();
    // [#22183] A value an import kept is admitted on that write; the list is
    // not widened, so the refusal below still names the declared options.
    if (allowed.length > 0 && !allowed.includes(String(value)) && !keptOptions.includes(String(value))) {
      return fail(
        'invalid_option',
        { allowed: allowed.join(', ') },
        picklist !== undefined ? 'invalid_option_picklist' : 'invalid_option',
        allowed,
        undefined,
        picklist !== undefined ? { picklist } : undefined,
      );
    }
    return null;
  }

  // ── multi-value fields: value must be an ARRAY ──────────────────
  // Scalars are wrapped upstream by `normalizeMultiValueFields`; whatever
  // still isn't an array here (objects, nested junk) is a shape error —
  // storing it verbatim corrupts the column for every array-consumer (#2552).
  if (isMultiValueField(def)) {
    if (!Array.isArray(value)) {
      return fail('invalid_type', undefined, 'invalid_type_array');
    }
    // [#22908] A multi-valued `lookup` / `user` / `file` / `image` holds record
    // ids or `sys_file` ids, never options, and each ELEMENT's stored form is the
    // single value's (ADR-0104 D1): `valueSchemaFor` derives `z.array(element)`
    // for it. So this branch judges option types only, and a value-shape type
    // falls through to the ADR-0104 arm below, which parses the whole array with
    // that derived schema under the same posture, the same sink and the same
    // `invalid_type` refusal as a single value. ⛔ No second shape rule here: an
    // element rule of this branch's own is the drift this arm's shared schema
    // exists to prevent. The early `return null` it replaces let an embedded
    // record, a boolean or a number through as an element on every door,
    // including a system write. Whether a referenced id EXISTS is still
    // `assertReferencesResolve`'s question, with its own `isSystem` latitude.
    if (!isValueShapeJudgedType(t)) {
      // [#29244] Each element is one option code, as for a single value. An
      // element that is a plain object or an array is refused as a shape: with
      // no `options` this branch admitted any array, and with `options` a
      // nested `['a']` passed membership as `String(['a'])`. A shape test, so
      // ahead of `shapeOnly`; an array of scalars is judged as before.
      // [#29562] Every object element, as for a single value: a `Date` element
      // was stored as its ISO text and a `Map` as `{}`. A number or boolean
      // element is judged by its string reading, and the door wrote that string.
      const nested = value.find(isObjectValue);
      if (nested !== undefined) {
        return fail(
          'invalid_type',
          { type: t, detail: `expected an array of option values, received an element that is ${receivedObjectShape(nested)}` },
          'invalid_value_shape',
        );
      }
      if (shapeOnly) return null;
      const allowed = optionValues(def.options);
      if (allowed.length === 0) {
        // A picklist-bound field with no options is a list that did not
        // resolve, never a free-form one: nothing it could hold has been offered.
        return picklist !== undefined && value.length > 0 ? picklistUnresolved() : null;
      }
      for (const v of value) {
        // [#22183] Each item an import kept is admitted on that write, and only it.
        if (!allowed.includes(String(v)) && !keptOptions.includes(String(v))) {
          return fail(
            'invalid_option',
            { allowed: allowed.join(', ') },
            picklist !== undefined ? 'invalid_option_value_picklist' : 'invalid_option_value',
            allowed,
            String(v),
            picklist !== undefined ? { picklist } : undefined,
          );
        }
      }
      return null;
    }
  }

  // ── previously-opaque types: value-shape contract (ADR-0104 D1) ─────
  // Single-value references (id string), file-likes (a `sys_file` id), and
  // structured JSON payloads (location/address/composite/repeater/record/
  // vector) are checked against the spec's `valueSchemaFor`.
  //
  // Enforcement differs by class, because the EVIDENCE for enforcing differs
  // (#3617, splitting what #3438 originally packaged as one flip):
  //
  //  - **Media** (`file`/`image`/`avatar`/`video`/`audio`) enforces as soon as
  //    THIS DEPLOYMENT has completed and self-check-verified its
  //    file-as-reference migration. Its legacy values — inline blobs, bare
  //    URLs — are exactly what that migration converts, so a verified
  //    deployment has been SHOWN to have none left. `mediaStrict` carries that
  //    per-deployment fact in (the engine reads the `sys_migration` flag);
  //    ADR-0104 R7 external URLs are the deliberate exception the migration
  //    reports and never converts, so a deployment still holding them fails
  //    its self-check and stays lenient here.
  //  - **References and structured JSON** enforce on their OWN evidence: the
  //    `os migrate value-shapes` scan, which walks every stored value of these
  //    classes against this same schema and records
  //    `adr-0104-value-shapes` only at zero violations. They are NOT gated on
  //    the file migration's flag — that one asserts file values were migrated
  //    and reconciled, and says nothing about whether a `lookup` id or a
  //    `location` payload is well formed. Borrowing it would be an authority
  //    answering a question nobody asked it.
  //
  // Two flags rather than one, because they attest two different facts; a
  // deployment can legitimately have passed either without the other.
  if (isValueShapeJudgedType(t)) {
    // The parts an address leaves out, refused under `required` whatever the
    // field's own `required` says. A strict shape refusal comes first: it names
    // the misspelt key that left the part empty. The warn-first path below
    // comes after, because it records a value as stored.
    const missingParts = shapeOnly ? [] : missingRequiredParts(def, value);
    const refuseMissingParts = () => fail(
      'required',
      { missingParts },
      'required_parts',
      undefined,
      undefined,
      { parts: missingParts.map((part) => addressPartName(part, ctx)).join(', ') },
    );
    // A list that has not the declared number of entries is no vector of this
    // field. `dimensions` is the author's constraint on top of the shape, as
    // `requiredParts` is, so it refuses under every posture, in the same order.
    const wrongLength = !shapeOnly && t === 'vector' && Array.isArray(value)
      && Number.isInteger(def.dimensions) && value.length !== def.dimensions;
    const refuseLength = () => fail(
      'invalid_shape', { dimensions: def.dimensions, actual: (value as unknown[]).length }, 'invalid_vector_length',
    );
    // A country code outside the standard: a constraint on top of the shape too.
    const wrongCode = shapeOnly ? undefined : refusedCountryCode(def, value, stored);
    const refuseCountryCode = () => fail(
      'value_domain',
      { valueDomain: ADDRESS_COUNTRY_CODE_DOMAIN, part: 'countryCode' },
      'address_country_code',
      undefined,
      wrongCode,
    );
    const parsed = shapeSchemaFor(def).safeParse(value);
    if (!parsed.success) {
      const detail = valueShapeDetail(def, parsed.error);
      const isMedia = FILE_REFERENCE_TYPES.has(t);
      if (isMedia ? mediaStrictEffective(mediaStrict) : valueShapeStrictEffective(valueStrict)) {
        return fail('invalid_type', { type: t, detail }, 'invalid_value_shape');
      }
      if (missingParts.length > 0) return refuseMissingParts();
      if (wrongLength) return refuseLength();
      if (wrongCode !== undefined) return refuseCountryCode();
      // [#4769] The write is about to be ADMITTED: this deployment will hold a
      // value that the same contract, once enforced, rejects. Report it before
      // the log line, and unconditionally — `warnOnce` dedupes by field, and a
      // deployment's evidence must count every value, not every distinct field.
      // Whoever may attest this deployment's ADR-0104 posture reads this: a
      // boot cannot certify a contract it has itself just broken.
      if (onAdmitted) {
        try {
          onAdmitted({ gate: isMedia ? 'media' : 'value-shape', field: name, type: t, detail });
        } catch {
          // An evidence sink must never be the reason a write fails.
        }
      }
      // The warn-first path is a DEVELOPER log line, not an end-user message —
      // it names the API field and stays English so it greps the same in every
      // deployment's logs.
      const message = `${name} has an invalid ${t} value: ${detail}`;
      warnOnce(
        `${t}:${name}`,
        `[value-shape] ${message} — accepted for now (ADR-0104 warn-first; run \`os migrate ` +
          (isMedia ? 'files-to-references' : 'value-shapes') +
          ' --apply` to migrate this deployment and enforce)',
      );
    }
    if (wrongLength) return refuseLength();
    if (missingParts.length > 0) return refuseMissingParts();
    return wrongCode !== undefined ? refuseCountryCode() : null;
  }

  // Remaining types (formula/summary/autonumber outputs, json/code payloads)
  // are explicitly open per the spec contract — see field-value.zod.ts.
  return null;
}

/**
 * All-class strict opt-in (ADR-0104). Turns on EVERY value class at once,
 * including ones whose per-deployment migration has not run here — so it is
 * the "I already know my data" lever, not the blessed route. The blessed route
 * is running the migration that produces the evidence.
 */
function VALUE_SHAPE_STRICT(): boolean {
  return typeof process !== 'undefined' && process.env?.OS_DATA_VALUE_SHAPE_STRICT_ENABLED === '1';
}

/**
 * Escape hatch: keep media value shapes lenient even on a deployment whose
 * migration verified. For an operator who hits an unforeseen rejection and
 * needs their app writing again before diagnosing.
 */
function LAX_MEDIA_VALUES(): boolean {
  return typeof process !== 'undefined' && process.env?.OS_ALLOW_LAX_MEDIA_VALUES === '1';
}

/**
 * The same escape hatch for the reference / structured-JSON classes, whose
 * evidence is the `adr-0104-value-shapes` scan rather than the file migration.
 * Deliberately a SECOND variable: the two gates open on different evidence, so
 * an operator backing out of one has said nothing about the other.
 */
function LAX_VALUE_SHAPES(): boolean {
  return typeof process !== 'undefined' && process.env?.OS_ALLOW_LAX_VALUE_SHAPES === '1';
}

/**
 * Does a media value-shape violation reject, for this deployment?
 *
 * Three inputs, and the precedence is chosen so a CONTRADICTORY configuration
 * lands on the safe side: the opt-out wins over the opt-in, because the cost
 * of wrongly staying lenient is a warning nobody reads, while the cost of
 * wrongly enforcing is a working app that stops writing.
 */
export function mediaStrictEffective(deploymentVerified: boolean): boolean {
  if (LAX_MEDIA_VALUES()) return false;
  if (VALUE_SHAPE_STRICT()) return true;
  return deploymentVerified;
}

/**
 * The reference / structured-JSON counterpart — identical precedence, its own
 * pair of inputs. A sibling function rather than one parameterised helper so
 * each gate names the evidence it opens on at its own call site; collapsing
 * them would save three lines and lose the distinction the ADR spent an
 * addendum drawing.
 */
export function valueShapeStrictEffective(deploymentVerified: boolean): boolean {
  if (LAX_VALUE_SHAPES()) return false;
  if (VALUE_SHAPE_STRICT()) return true;
  return deploymentVerified;
}

/**
 * Has an environment switch already settled the reference / structured-JSON
 * posture, so the boot advisory for the scan (#3438) would be untrue or
 * useless?
 *
 * `OS_DATA_VALUE_SHAPE_STRICT_ENABLED=1` means enforcement is already on for
 * every class, so a line announcing "warn mode is in effect" would be false.
 * `OS_ALLOW_LAX_VALUE_SHAPES=1` means the operator opted out deliberately —
 * running the scan would not change what they get, so pointing at it is noise.
 *
 * Exported rather than re-read in the engine for the same reason the scanner
 * imports `valueShapeViolation`: two readings of these variables drifting by
 * one clause is how a deployment gets told to run a migration that would not
 * change its posture, or gets told nothing while it still would.
 *
 * The predicate is exactly the pair {@link valueShapeStrictEffective} consults
 * ahead of the deployment flag — the announcement stays silent in precisely
 * the cases where the flag it reports on cannot decide the posture.
 */
export function valueShapePostureSetByEnv(): boolean {
  return LAX_VALUE_SHAPES() || VALUE_SHAPE_STRICT();
}

/**
 * The media counterpart, standing in the same relation to
 * {@link mediaStrictEffective}. A sibling rather than a parameter for the
 * reason the two `*StrictEffective` functions are siblings: each gate names
 * the switches it answers to at its own call site, and the two sets differ by
 * more than a name — `OS_DATA_VALUE_SHAPE_STRICT_ENABLED` opens both, while
 * each opt-out reaches only its own class.
 */
export function mediaPostureSetByEnv(): boolean {
  return LAX_MEDIA_VALUES() || VALUE_SHAPE_STRICT();
}

/**
 * Is `value` a violation of `def`'s declared stored shape — the SAME question
 * `validateOne` asks, exported so the `os migrate value-shapes` scanner counts
 * exactly what strict mode would reject and nothing else.
 *
 * The scanner must not re-derive this. Two implementations of "malformed"
 * drifting by one clause is how a deployment passes a scan and then has writes
 * rejected anyway — the migration would be attesting a fact the validator does
 * not recognise, which is precisely the borrowed-evidence failure the ADR's
 * addendum forbids one layer up.
 *
 * Returns the actionable parse issue's message (see `valueShapeDetail` — the
 * undeclared-key one when present, which is the half carrying the rename),
 * or `null` when the value conforms.
 * A value that is missing (per `isMissing`) is never a violation: absence is
 * the `required` check's business, not the shape contract's.
 */
export function valueShapeViolation(def: FieldDef, value: unknown): string | null {
  if (isMissing(value)) return null;
  if (!isValueShapeJudgedType(def.type)) return null;
  const parsed = shapeSchemaFor(def).safeParse(value);
  if (parsed.success) return null;
  return valueShapeDetail(def, parsed.error);
}

/**
 * Is `type` one the ADR-0104 value-shape arm judges against the spec's
 * `valueSchemaFor`: a reference, a file reference or a structured-JSON type?
 *
 * One predicate for the three places that ask it ({@link validateOne}'s arm,
 * its multi-value branch, and {@link valueShapeViolation}), so the branch that
 * hands a multi-valued element to the arm and the arm itself cannot disagree
 * about which types that is (#22908).
 */
function isValueShapeJudgedType(type: string): boolean {
  return REFERENCE_VALUE_TYPES.has(type) || FILE_REFERENCE_TYPES.has(type) || STRUCTURED_JSON_TYPES.has(type);
}

/**
 * Is this field one the value-shape scan covers, and one a client may write?
 * `system` / `readonly` / lifecycle columns are skipped: the engine owns them,
 * so a client never writes them and they must never be counted as blocking a
 * gate that governs client writes.
 *
 * [#21663] That is no longer the same thing as "never validated on a write".
 * A `readonly` reference / structured-JSON value IS judged on every write now
 * ({@link ReadonlyValueScope}) — under the posture its object resolves, and
 * this predicate is also what the engine's dormancy test counts, so an object
 * whose only covered fields are readonly stays warn-first for them: the value
 * is admitted, logged and reported to `onAdmittedValueShapeViolation`, never
 * stored silently. ⛔ Widening this predicate to readonly columns is NOT the
 * fix for that: every object carries injected readonly lookups (`created_by`,
 * `updated_by`, `organization_id`), so it would make every object non-dormant
 * — the defect the dormancy test was written to close.
 */
export function isScannableValueShapeField(name: string, def: FieldDef | undefined): boolean {
  if (!def || SKIP_FIELDS.has(name) || def.system || def.readonly) return false;
  return REFERENCE_VALUE_TYPES.has(def.type) || STRUCTURED_JSON_TYPES.has(def.type);
}

const warnedShapes = new Set<string>();
function warnOnce(key: string, message: string): void {
  if (warnedShapes.has(key)) return;
  warnedShapes.add(key);
  console.warn(message);
}

/**
 * Per-field-definition cache of the spec's derived value schema. Building a
 * Zod schema is an order of magnitude costlier than parsing with it, so the
 * derivation runs once per field def (ADR-0104 performance budget). Keyed on
 * def identity — `validateRecord`'s update path passes the registry's own
 * field objects (no clones), so the map hits.
 */
const shapeSchemaCache = new WeakMap<FieldDef, ReturnType<typeof valueSchemaFor>>();
function shapeSchemaFor(def: FieldDef): ReturnType<typeof valueSchemaFor> {
  let schema = shapeSchemaCache.get(def);
  if (!schema) {
    schema = valueSchemaFor(def as { type: string; multiple?: boolean; options?: FieldDef['options'] }, 'stored');
    shapeSchemaCache.set(def, schema);
  }
  return schema;
}

/**
 * One ADR-0104 value-shape violation this deployment ADMITTED (#4769).
 *
 * "Admitted", not "found": the warn-first path let the value through, so the
 * store now holds it. That is a different fact from a rejection — a rejected
 * value never becomes part of this deployment's data and settles nothing about
 * it, while an admitted one is a standing counterexample to the very contract
 * the gate would later enforce.
 *
 * It exists because a NEGATIVE needs only one witness. Certifying a deployment
 * clean takes a complete scan (`os migrate …`); showing it is not clean takes
 * a single admitted value, which the write path has already computed with the
 * exact predicate strict mode uses. So this costs nothing and is exactly as
 * authoritative as the enforcement it anticipates.
 */
export interface AdmittedValueShapeViolation {
  /**
   * Which ADR-0104 gate this value would fail once enforced — the two classes
   * are attested by two different migrations, so a counterexample to one says
   * nothing about the other (see `FILE_REFERENCES_MIGRATION_ID` vs
   * `VALUE_SHAPES_MIGRATION_ID`).
   */
  gate: 'media' | 'value-shape';
  /** API field name the value was written to. */
  field: string;
  /** The declared field type, so a report can group by what went wrong. */
  type: string;
  /**
   * The prescription an author acts on — `valueShapeDetail`'s reading of the
   * rejection, the same string the warn-first log line and the
   * `os migrate value-shapes` finding carry. Not positional.
   */
  detail: string;
}

/** Where {@link AdmittedValueShapeViolation}s are reported. Never throws into
 *  the write path: the caller wraps it. */
export type AdmittedValueShapeViolationSink = (violation: AdmittedValueShapeViolation) => void;

export interface ValidateRecordOptions {
  /**
   * Has THIS DEPLOYMENT completed and self-check-verified the ADR-0104
   * file-as-reference migration (#3617)? When true, a malformed media value
   * rejects instead of warning.
   *
   * Passed in rather than read here because the fact lives in the database
   * (`sys_migration`) while this validator is synchronous and per-write — the
   * engine reads it once and memoizes. Defaults to `false`: a caller that
   * cannot say stays lenient, so nothing starts rejecting writes merely
   * because the evidence was unavailable.
   */
  mediaValueShapeStrict?: boolean;

  /**
   * Has THIS DEPLOYMENT completed and self-check-verified the ADR-0104
   * non-media value-shape scan (`os migrate value-shapes`, #3438)? When true, a
   * malformed reference (`lookup` / `master_detail` / `user` / `tree`) or
   * structured-JSON (`location` / `address` / `composite` / `repeater` /
   * `record` / `vector`) value rejects instead of warning.
   *
   * Separate from {@link mediaValueShapeStrict} because the two facts are
   * attested by two different migrations and either can hold without the other.
   * Same default and same reason: a caller that cannot say stays lenient, so
   * nothing starts rejecting writes merely because the evidence was
   * unavailable.
   */
  valueShapeStrict?: boolean;

  /**
   * Locale + translation hooks for the human half of each error (#3957). Omit
   * and messages render in `en` against the declared labels — the pre-#3957
   * behavior for any caller that has no principal to read a locale from.
   */
  messages?: ValidationMessageContext;

  /**
   * Called for every value-shape violation this call ADMITS (#4769) — i.e. the
   * warn-first path, never the rejecting one. The engine passes a sink so the
   * deployment's own contradiction of an ADR-0104 contract is recorded where
   * the fresh-datastore attestation can see it, instead of being a log line
   * that only a human ever reads.
   *
   * Omitted by every caller that does not attest anything; the check costs one
   * truthiness test on a path that is already building an error message.
   */
  onAdmittedValueShapeViolation?: AdmittedValueShapeViolationSink;

  /**
   * [#22183] Per field name, the values outside the field's options that THIS
   * write admits: the cells a data import kept because they matched no option
   * (`ImportRequest.createMissingOptions`). The engine passes the write's
   * `ExecutionContext.keptOptionValues` here; the import runner is its one
   * producer.
   *
   * Read by the `select` / `radio` and multi-value option arms only, and only
   * as "this exact value is admitted": every other value outside the options is
   * refused as before, the refusal still names the declared options, and a
   * picklist that did not resolve stays refused. Omitted — every write but an
   * import that kept a value — means no value is admitted beyond the options.
   */
  keptOptionValues?: Readonly<Record<string, readonly string[]>>;

  /**
   * Is this write made in the system context (`ExecutionContext.isSystem`)?
   * Then a text holding the NUL character goes to the database as before, and
   * the database answers: the platform's own records (job errors, mail bodies,
   * inbox rows, delivery outcomes) carry text it was sent, and losing the
   * record would be worse than the character. Read by that one test only.
   */
  systemWrite?: boolean;

  /**
   * On an update of one record, the record as it is stored. Read by one test
   * only: an address sent back with the country code the record already holds
   * is not refused for that code. Omitted (an update by condition, a caller
   * that has not read the record), every code sent is judged.
   */
  storedRow?: Record<string, unknown> | null;
}

/**
 * [#22183] The kept values {@link ValidateRecordOptions.keptOptionValues} names
 * for one field, or none. Only an array is a list of kept values.
 */
function keptOptionsFor(
  kept: ValidateRecordOptions['keptOptionValues'],
  name: string,
): readonly string[] {
  const values = kept?.[name];
  return Array.isArray(values) ? values : [];
}

/**
 * [ADR-0113 D1, as amended] Is this field's `required` judged together with its
 * own `visibleWhen`? A field that declares both is "required when shown": the
 * engine waives the requirement for a write whose merged record the predicate
 * cleanly hides, and judges the rest by the non-regression invariant against
 * the prior record. That judgement needs the merged and prior records and the
 * acting user, which this module never holds, so it lives in the rule
 * validator (`evaluateValidationRules`) and the engine's write path asks this
 * module to leave such a field's presence to it ({@link validateRecordInScope}'s
 * `requiredVisibility: 'deferred'`).
 *
 * A `readonly` field is never required here (the engine owns its presence) and
 * an `autonumber` is runtime-owned, so neither is in the set: the same two
 * exemptions the `required` arm below makes.
 */
export function requiredWhenShown(
  def: { required?: boolean; readonly?: boolean; type?: string; visibleWhen?: unknown } | undefined | null,
): boolean {
  return !!def
    && def.required === true
    && def.visibleWhen != null
    && def.readonly !== true
    && def.type !== 'autonumber';
}

/**
 * Validate a payload against a list of declared fields. `objectSchema`
 * comes from `ObjectQL.getRegistry().getObject(name)` and exposes a
 * `fields` map of `{ [fieldName]: FieldDef }`.
 *
 * Returns void on success; throws `ValidationError` on failure.
 *
 * A `readonly` field is not reached here, exactly as before #21663: this
 * public helper has no readonly strip to stand before or after, so it cannot
 * say whether a readonly value on `data` is one a write would store. The
 * engine's write path asks {@link validateRecordInScope}, which can.
 */
export function validateRecord(
  objectSchema: { fields?: Record<string, FieldDef> } | undefined | null,
  data: Record<string, unknown> | undefined | null,
  mode: Mode,
  options: ValidateRecordOptions = {},
): void {
  validateRecordInScope(objectSchema, data, mode, 'skip', options);
}

/**
 * [#27259] The insert write's verdict on the values a row SUPPLIES — what
 * `ObjectQL.insert()` refuses about a value whatever defaults, hooks and the
 * store go on to add. `os validate` and `os build` ask it about each seed
 * record, so a seed value the load would refuse is refused at authoring time
 * with the same code and the same sentence.
 *
 * ⛔ One judge, not a second one: the door's own two rewrites
 * ({@link normalizeBlankTypedValues}, {@link normalizeNumericStringValues}),
 * the multi-value wrap ({@link normalizeMultiValueFields}) and then
 * {@link validateRecordInScope} with the insert path's `'include'` scope, in
 * the insert path's order. A value the load accepts after a rewrite (a numeric
 * string on a number field, a scalar on a multi-value one) passes here too.
 *
 * What it leaves to the load, by construction:
 *  - a missing value (`undefined`, `null`, blank): whether the row needs one is
 *    `required`, which a `defaultValue` or a hook may still satisfy. A
 *    SUPPLIED empty array on a required multi-value field is not missing: it
 *    is refused `required` here, as the insert path refuses it;
 *  - a name the schema does not declare: the undeclared-field refusal is
 *    another door's;
 *  - every non-value rule: validation rules, references resolving, permissions.
 *
 * Messages render as {@link validateRecord}'s do (`en` and the declared
 * labels unless `options.messages` says otherwise). ADR-0104 value shapes keep
 * the deployment's posture, so with the default options they warn, never
 * refuse. Throws `ValidationError` on failure; never mutates `data`.
 */
export function validateInsertValues(
  objectSchema: { fields?: Record<string, FieldDef> } | undefined | null,
  data: Record<string, unknown> | undefined | null,
  options: ValidateRecordOptions = {},
): void {
  const fields = objectSchema?.fields;
  if (!fields || !data) return;
  const row = { ...normalizeNumericStringValues(objectSchema, normalizeBlankTypedValues(objectSchema, data)) };
  normalizeMultiValueFields(objectSchema, row, 'include');
  const supplied: Record<string, FieldDef> = {};
  for (const [name, value] of Object.entries(row)) {
    // Own-property: a field name may be `constructor` / `valueOf`.
    if (isMissing(value) || !Object.prototype.hasOwnProperty.call(fields, name)) continue;
    supplied[name] = fields[name];
  }
  validateRecordInScope({ fields: supplied }, row, 'insert', 'include', options);
}

/**
 * [#21663] {@link validateRecord}, told where its payload stands relative to
 * the readonly strip — see {@link ReadonlyValueScope} for the three scopes,
 * the arms a readonly value reaches, and why it is never one of its
 * constraints.
 *
 * Module-internal on purpose: re-exported from neither package entry, so the
 * published `validateRecord` signature is unchanged. The scope is a fact only
 * the engine's write path knows. ⛔ It passes `'include'` / `'only'` only
 * where the payload is FINAL; a readonly value judged ahead of the strip may
 * be one the strip is about to drop.
 */
export function validateRecordInScope(
  objectSchema: { fields?: Record<string, FieldDef> } | undefined | null,
  data: Record<string, unknown> | undefined | null,
  mode: Mode,
  scope: ReadonlyValueScope,
  options: ValidateRecordOptions = {},
  // [ADR-0113 D1, as amended] `'deferred'` leaves the presence of a field that
  // is required when shown ({@link requiredWhenShown}) to the rule validator,
  // which the engine's write path runs on the same write. ⛔ Only a caller that
  // does run `evaluateValidationRules` afterwards may pass it; the default keeps
  // such a field required unconditionally, the "counts as shown" answer.
  requiredVisibility: 'enforced' | 'deferred' = 'enforced',
): void {
  if (!objectSchema?.fields || !data) return;

  const errors: FieldValidationError[] = [];
  const fields = objectSchema.fields;
  const mediaStrict = options.mediaValueShapeStrict === true;
  const valueStrict = options.valueShapeStrict === true;
  const messages = options.messages;
  const onAdmitted = options.onAdmittedValueShapeViolation;
  const kept = options.keptOptionValues;

  if (mode === 'insert') {
    // Walk all declared fields — required check applies even when
    // the caller didn't supply the field at all.
    if (scope !== 'only' && callerOwesId(objectSchema) && isEmptyForRequired(fields.id, data.id)) {
      errors.push(buildFieldError({ field: 'id', code: 'required', def: fields.id }, messages));
    }
    for (const [name, def] of Object.entries(fields)) {
      if (!isInReadonlyScope(name, def, scope)) continue;
      // [#21663] A readonly value: its SHAPE, never required (the engine owns
      // its presence) and never a constraint — see ReadonlyValueScope.
      const shapeOnly = def.readonly === true;
      const deferRequired = requiredVisibility === 'deferred' && requiredWhenShown(def);
      const err = validateOne(name, def, data[name], shapeOnly || deferRequired, mediaStrict, messages, valueStrict, onAdmitted, shapeOnly, keptOptionsFor(kept, name), options.systemWrite === true);
      if (err) errors.push(err);
    }
  } else {
    // Update — validate only supplied fields; an OMITTED field never 400s.
    for (const [name, value] of Object.entries(data)) {
      const def = fields[name];
      if (!def) continue;
      if (!isInReadonlyScope(name, def, scope)) continue;
      if (def.readonly === true) {
        // [#21663] Same as the insert walk: shape only, so no `required_cleared`
        // either — clearing a readonly column is the engine's business.
        const err = validateOne(name, def, value, true, mediaStrict, messages, valueStrict, onAdmitted, true);
        if (err) errors.push(err);
        continue;
      }
      // ADR-0113 non-regression: a PATCH may not null OUT a required field.
      // The key is in the payload (we are iterating it), so a missing value
      // is an explicit clear, not an omission — the write would take the
      // record from compliant to violating. Legacy null rows still rest: a
      // write that does not touch the field never reaches this check. (The
      // one over-approximation — explicit null onto an already-null legacy
      // row — is rejected too; that write was a no-op plus a false claim.)
      // [ADR-0113 D1, as amended] …unless the field is required only when
      // shown and the caller runs the rule validator, which judges the clear
      // against the field's visibility and the prior record.
      const deferRequired = requiredVisibility === 'deferred' && requiredWhenShown(def);
      if (def.required && !deferRequired && isEmptyForRequired(def, value) && def.type !== 'autonumber') {
        // Same catalog as every other built-in message (#3957) — one wire code
        // (`required`), a distinct sentence for the clear-out case.
        errors.push(buildFieldError(
          { field: name, code: 'required', def, messageKey: 'required_cleared' },
          messages,
        ));
        continue;
      }
      // skipRequired: PATCH-omitted fields must not 400. (No def clone — the
      // registry's own field object flows through so the ADR-0104 value-shape
      // schema cache, keyed on def identity, hits.)
      const err = validateOne(name, def, value, true, mediaStrict, messages, valueStrict, onAdmitted, false, keptOptionsFor(kept, name), options.systemWrite === true, options.storedRow?.[name]);
      if (err) errors.push(err);
    }
  }

  if (errors.length > 0) throw new ValidationError(errors);
}
