// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The field-value type classes (which field types store a string, a number, a
 * reference, a file id, …), the reference-target reading, the file-id token
 * test and the multi-value predicate — the plain half of `./field-value.zod.ts`.
 *
 * Moved verbatim out of `./field-value.zod.ts` (#40029) so a browser consumer
 * can read it without linking zod: `./field-value.zod.ts` re-exports every name
 * from here, so `@objectstack/spec/data` serves the SAME objects it always did,
 * and `@objectstack/spec/browser-safe` serves them too. This module is in the
 * `./browser-safe` graph, which `check:browser-reachable-entries` holds zod-free
 * across every chunk it reaches — ⛔ no `zod` import here, direct or through a
 * relative hop (`./field.zod` is reached by `import type` only, erased).
 */

import { SystemObjectName } from '../system/constants/system-names';
import type { FieldType } from './field.zod';

/* ────────────────────────────────────────────────────────────────────────────
 * Semantic type classes
 *
 * Membership is over `FieldType` values only. Driver-internal aliases that are
 * NOT authorable field types (`integer`, `int`, `float`, `object`, `array`,
 * external `reference`) stay in their drivers, layered on top of these sets.
 * ──────────────────────────────────────────────────────────────────────────── */

/** Value is a plain string (validated per-type: email/url/phone formats, lengths). */
export const STRING_VALUE_TYPES: ReadonlySet<string> = new Set([
  'text', 'textarea', 'email', 'url', 'phone', 'password', 'secret',
  'markdown', 'html', 'richtext', 'code',
  'color', 'signature', 'qrcode',
] as const satisfies readonly FieldType[]);

/** Value is a finite numeric scalar. `currency` IS a bare number (see header). */
export const NUMERIC_VALUE_TYPES: ReadonlySet<string> = new Set([
  'number', 'currency', 'percent', 'rating', 'slider', 'progress', 'summary',
] as const satisfies readonly FieldType[]);

/** Value is a JS boolean on the wire (driver read-coercion repairs SQL 0/1). */
export const BOOLEAN_VALUE_TYPES: ReadonlySet<string> = new Set([
  'boolean', 'toggle',
] as const satisfies readonly FieldType[]);

/** Naive calendar day, stored `YYYY-MM-DD` — NOT an instant (ADR-0053). */
export const CALENDAR_DATE_TYPES: ReadonlySet<string> = new Set([
  'date',
] as const satisfies readonly FieldType[]);

/** UTC instant, stored as ISO-8601 with explicit zone (ADR-0053). */
export const INSTANT_TYPES: ReadonlySet<string> = new Set([
  'datetime',
] as const satisfies readonly FieldType[]);

/** Wall-clock time of day, `HH:MM[:SS[.fff]]` with no zone (ADR-0053 D-C1) — not `Date.parse`-able (#2004). */
export const CLOCK_TIME_TYPES: ReadonlySet<string> = new Set([
  'time',
] as const satisfies readonly FieldType[]);

/**
 * [#14079/#15683] Field types a SQL compiler must NOT aim a text operator at,
 * decided by the DECLARATION — the numeric, boolean and temporal value
 * classes, i.e. the columns a text operator can only ever be aimed at by
 * mistake.
 *
 * `FILTER_TEXT_CASES` (`filter-text-conformance.ts`) declares what that mistake
 * answers (maintainer ruling 2026-09-05, recorded on #14079): a stored value
 * that is not a string never satisfies a positive text operator and always
 * satisfies `$notContains`. The JS faces read that off the value itself
 * (`typeof value !== 'string'`). A SQL compiler cannot read the value at
 * compile time and reads the DECLARED type instead — this set is what it
 * consults, so `driver-sql`, `driver-turso`'s remote transport and
 * `service-analytics`' SQL lowerings classify a column by one list rather
 * than four.
 *
 * The temporal classes are members by RULING, not by storage. #14079 left them
 * out because their stored form is a dialect question (ADR-0053: canonical ISO
 * TEXT on SQLite, a native type on Postgres), so one filter answered three ways
 * across the SQL family — SQLite matched the ISO text, live Postgres refused at
 * query time with SQLSTATE 42883 (`operator does not exist: date ~~ unknown`, a
 * `DATABASE_ERROR` 500), MySQL was never measured. The maintainer ruled that
 * cell on 2026-09-05 (recorded on #15683): 「a text operator over a column whose
 * DECLARED type is temporal is type-gated exactly like the numeric and boolean
 * classes; the SQLite ISO-text match is not a contract」. So a temporal column
 * answers the same declared no-match on every dialect, Postgres's 500 becomes
 * that declared answer, and a caller who wants "records in 2026" uses the range
 * operators. Driver-internal aliases (`integer`, `int`, `float`) stay layered
 * in their drivers, as this section's header says.
 *
 * ⚠️ This set is keyed on the DECLARED type, which is why it can hold a class
 * whose stored value IS a string on one backend — and on more than one. The JS
 * evaluators answer off the VALUE and are NOT consumers of this set, so a
 * temporal column diverges from the answer declared here on every one of them.
 * Measured on #15683, so the gap is a number rather than a caveat:
 * `driver-memory` canonicalises a declared temporal write to ISO TEXT (#4047),
 * for a `Date` input and a string input alike, so a positive text operator
 * MATCHES there — the exact complement of this set's answer (commit 51efbf116
 * pinned it as a named divergence in that driver's conformance suite). `formula`'s
 * `matchesFilterCondition(record, filter)` takes a bare record and its own
 * docblock says it "has no schema to consult"; `having` filters AGGREGATED rows
 * whose columns carry no field declaration at all. Neither could key on the
 * declaration without being handed one.
 */
export const NON_TEXT_STORED_VALUE_TYPES: ReadonlySet<string> = new Set([
  ...NUMERIC_VALUE_TYPES,
  ...BOOLEAN_VALUE_TYPES,
  ...CALENDAR_DATE_TYPES,
  ...INSTANT_TYPES,
  ...CLOCK_TIME_TYPES,
]);

/** Single-choice option types: value is one declared option code. */
export const SINGLE_OPTION_TYPES: ReadonlySet<string> = new Set([
  'select', 'radio',
] as const satisfies readonly FieldType[]);

/** Inherently-multi option types: value is an array of option codes (tags: free-form). */
export const MULTI_OPTION_TYPES: ReadonlySet<string> = new Set([
  'multiselect', 'checkboxes', 'tags',
] as const satisfies readonly FieldType[]);

/**
 * Value points at another record: a record-id string in stored form, the
 * related record object in expanded form (`$expand` overwrites in place).
 */
export const REFERENCE_VALUE_TYPES: ReadonlySet<string> = new Set([
  'lookup', 'master_detail', 'user', 'tree',
] as const satisfies readonly FieldType[]);

/**
 * Reference types whose target object is FIXED BY THE TYPE rather than chosen
 * by the author, mapped to that target.
 *
 * `user` is the only member: `field.zod` defines it as "a lookup specialized to
 * the `sys_user` system object … target fixed to the `sys_user` system object",
 * and the `Field.user()` builder — unlike `Field.lookup(reference, …)` /
 * `Field.masterDetail(reference, …)` — takes NO target argument and writes
 * `reference: 'sys_user'` itself. The target is a CONSTANT OF THE TYPE, so
 * `reference` on a `user` field materializes that constant; it does not supply
 * it. Metadata authored without it (hand-written JSON, an AI author, a Studio
 * form) is fully specified, not under-specified.
 *
 * Enforced at both ends since #24952 (#24808 ruled A on #24854, shipped in an
 * 18.x minor under the amended 「甲」 ruling): `FieldSchema` refuses a `user`
 * field whose `reference` names any object but `sys_user`, and
 * {@link referenceTargetOf} answers this constant for a member type whatever
 * the carrier says, so a row that reached a reader without the parse (a stored
 * body saved before the refusal, a raw registration) still resolves to the one
 * target the type declares. A link to another object is a `lookup`.
 */
const IMPLICIT_REFERENCE_TARGETS: ReadonlyMap<string, string> = new Map([
  ['user', SystemObjectName.USER],
]);

/**
 * The object a reference-typed field points at — the SINGLE arbiter of "what
 * does this field expand into", for the gate that admits an `expand` and the
 * engine that performs it alike.
 *
 * Returns `undefined` only when the field genuinely names no target: a
 * non-reference type, or a `lookup`/`master_detail` with no `reference` (an
 * authoring bug — those types carry an author-chosen target, nothing can supply
 * it for them, and `FieldSchema` refuses the omission).
 *
 * A `tree` with no `reference` is NOT that case (#23065). Its target is the
 * object that declares it — a hierarchy is parent/child within one object, and
 * `refuseForeignTreeReference` tells authors to drop the key — but that is a
 * fact of the field's position, which a reader of one field cannot see. So it
 * is written onto the field where the object is known, and not derived here:
 * `ObjectSchema` / `ObjectExtensionSchema`'s parse and the engine's object
 * registry give the field its own object's name (`materializeTreeSelfReferences`,
 * `object.zod.ts`), and a reader of a parsed or registered object receives an
 * ordinary self-reference. This function answers `undefined` for a bare
 * `{ type: 'tree' }` only because no object came with it. ⛔ A caller that holds
 * the object does not patch the gap with its own fallback: it reads the object
 * through one of those doors.
 *
 * Framework#4443 / cloud#983: the two callers used to read `field.reference`
 * raw, which made a `{ type: 'user' }` field targetless to BOTH — the expand
 * gate refused `?expand=<that field>` with `400 INVALID_FIELD … declares no
 * target object`, so an AI-authored app whose default list view expanded its
 * "responsible person" column answered its very first screen with an error
 * page. Deriving the target here (rather than requiring every author to
 * restate a constant) is what keeps the gate and the engine agreeing on the
 * one question they both ask.
 */
export function referenceTargetOf(def: unknown): string | undefined {
  if (!def || typeof def !== 'object') return undefined;
  const { type } = def as { type?: unknown };
  const reference = referenceCarrierOf(def, 'referenceTargetOf');
  if (typeof type !== 'string' || !REFERENCE_VALUE_TYPES.has(type)) return undefined;
  // [#24952] A type that fixes its target answers that target, whatever the
  // carrier says: the carrier is still READ above (an unreadable one throws),
  // but for `user` it can only materialize the constant — `FieldSchema`
  // refuses any other name.
  const implicit = IMPLICIT_REFERENCE_TARGETS.get(type);
  if (implicit) return implicit;
  return reference || undefined;
}

/**
 * The `reference` carrier read as the string the contract declares it to be —
 * or a THROW, when the key is present in a shape no reader can read.
 *
 * `FieldSchema.reference` is `z.string().optional()`, so `ObjectSchema.safeParse`
 * already refuses an object- or array-valued carrier at the contract door, with a
 * located `invalid_type` issue. This accessor is the OTHER door: the one a value
 * reaches only when it never went through parse at all — a hand-built test
 * fixture, a driver's raw registry entry, a metadata row rehydrated past its
 * schema.
 *
 * Returning `undefined` there is the defect this function exists to end. A reader
 * that answers "no target" for `{ object: 'shop_invoice' }` is blind in BOTH
 * directions at once: the carrier is refused where it was written and read as
 * absent where it is consumed, so nothing anywhere reports it. A fixture in that
 * shape passes, and goes on passing until an assertion comes to depend on the
 * parent it silently could not see.
 *
 * ## `null` and `undefined` are ABSENCE, not a wrong shape — and do not throw
 *
 * They express that the field names no target, which is a legal thing for a field
 * to say: `undefined` is what `.optional()` admits, and `null` is what the
 * blueprint's `StrictField` admits. Deciding whether an ABSENT target is legal
 * needs to know which schema a literal is an instance of, and that is the parse
 * step's question, not this accessor's. An empty string is absence too — it names
 * no object — and is likewise returned as `undefined` rather than thrown on, so
 * this function's answer stays exactly what every caller already read.
 *
 * ## Why a throw rather than a finding
 *
 * A finding needs a reader that can still read the record to report it. This one
 * cannot: the carrier is the very thing it was asked for. `TypeError` follows the
 * class this package's other total accessors already throw —
 * `getDriverConfigJsonSchemaById` in `data/driver/config-registry.zod.ts` is the
 * reference text — so a caller that catches one catches this.
 *
 * @param def   The field definition (or field-def-adjacent literal) to read.
 * @param reader A label naming the caller, so the message says who could not read it.
 */
export function referenceCarrierOf(def: unknown, reader = 'referenceCarrierOf'): string | undefined {
  if (!def || typeof def !== 'object') return undefined;
  const { reference } = def as { reference?: unknown };
  if (reference === undefined || reference === null) return undefined;
  if (typeof reference === 'string') return reference === '' ? undefined : reference;
  throw new TypeError(
    `${reader}: \`reference\` is ${describeCarrierValue(reference)}, and FieldSchema declares it as an `
      + 'optional STRING (the target object\'s name). A non-string carrier is refused by '
      + 'ObjectSchema.safeParse, so this value never went through parse — spell the target as the object '
      + 'name (reference: \'shop_invoice\'), or omit the key when the field names no target.',
  );
}

/** How a value that is not a readable `reference` is named in the refusal above. */
function describeCarrierValue(value: unknown): string {
  if (Array.isArray(value)) return `an array (length ${value.length})`;
  if (typeof value === 'object') return 'an object';
  return `a ${typeof value}`;
}

/**
 * Media/attachment types. The STORED value of every member is an opaque
 * `sys_file` id (`FileReferenceIdValueSchema`). The `expanded` READ
 * value is one of three forms: the inline metadata object
 * (`{url, name?, size?, ...}`, `FileValueSchema`), derived rather than
 * stored, when the id resolves to a file; the bare id, unchanged, when it does
 * not; and `{ id, metadataRefused: true }` (`FileRefusedValueSchema`)
 * when the reader is refused the `sys_file` read that resolves it. ADR-0104 D3
 * wave 2 (file-as-reference) narrowed the stored value, and the classifier in
 * `./field-value.zod.ts`, beside those three schemas, is where that landed:
 * `valueSchemaFor` returns the id ALONE for
 * `form === 'stored'` and the union of all three only for `'expanded'`. Both
 * directions are pinned in `field-value.test.ts`.
 *
 * Legacy values already in storage — an inline blob, an external URL — are
 * admitted by the RUNTIME, never by this schema: they surface as warn-first
 * ADR-0104 value-shape warnings from `@objectstack/objectql`'s record
 * validator until a deployment opts into strict enforcement.
 */
export const FILE_REFERENCE_TYPES: ReadonlySet<string> = new Set([
  'image', 'file', 'avatar', 'video', 'audio',
] as const satisfies readonly FieldType[]);

/**
 * Does a stored file-field string look like an opaque `sys_file` id, rather
 * than the URL a file field legitimately holds in the legacy/dual-mode world?
 *
 * ADR-0104 D3 wave 2 makes this the SINGLE arbiter for both directions of the
 * reference path — the read resolver (which ids does the engine expand?) and
 * the write claimer (which ids does storage take ownership of?). Two
 * hand-copied predicates that drift by one character would silently claim
 * files nobody expands, or expand files nobody owns; there is exactly one
 * definition so that cannot happen.
 *
 * A minted id is uuid/nanoid-shaped: word characters and `-`, nothing else. A
 * URL — `https://…`, `/api/…`, `data:…`, `blob:…` — always carries a `:`, `/`
 * or `.` and so can never match.
 */
export function isFileIdToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);
}

/**
 * ExecutionContext key that makes a read return file-field values in their
 * STORED form (the bare `sys_file` id) instead of the expanded form the
 * engine's read resolver derives in place: the `{ id, name, url, … }` file
 * object, or `{ id, metadataRefused: true }` for a reader refused `sys_file`.
 *
 * Exists for the callers whose subject is the stored form itself — the
 * ADR-0104 backfill and `verifyFileReferences` reconciliation (#3617). On a
 * live kernel the resolver otherwise rewrites every resolvable id before the
 * scan sees it, so the reconciliation would report held references as absent:
 * false `stale_owner` noise, and — worse — a missed `unowned_reference` is a
 * false pass of the very gate that authorises irreversible behaviour.
 *
 * A spec-level constant for the same reason `isFileIdToken` is one: the
 * engine (which honours the key) and the storage service (which sends it)
 * must agree on the exact string, and two hand-copied literals drifting by a
 * character would silently re-enable expansion mid-scan.
 */
export const RAW_FILE_VALUES_CONTEXT_KEY = '__rawFileValues';

/** Structured JSON payloads persisted in JSON columns. */
export const STRUCTURED_JSON_TYPES: ReadonlySet<string> = new Set([
  'json', 'composite', 'repeater', 'record', 'location', 'address', 'vector',
] as const satisfies readonly FieldType[]);

/** Server-computed types: never client-written; shape is producer-owned. */
export const COMPUTED_VALUE_TYPES: ReadonlySet<string> = new Set([
  'formula', 'summary', 'autonumber',
] as const satisfies readonly FieldType[]);

/**
 * Single-value types that become an ARRAY when flagged `multiple: true`
 * (`FieldSchema.multiple`: select/lookup/file/image; `radio` shares the select
 * branch; `user` stores identically to `lookup`). Previously hand-copied in
 * objectql record-validator AND rest import-coerce.
 */
export const MULTI_CAPABLE_TYPES: ReadonlySet<string> = new Set([
  'select', 'radio', 'lookup', 'user', 'file', 'image',
] as const satisfies readonly FieldType[]);

/**
 * The minimal slice of a field definition the value contract reads. Structural
 * (not `Field`) so runtime callers with their own trimmed field-def interfaces
 * (objectql's `FieldDef`, rest's `ExportFieldMeta`) can pass theirs verbatim.
 */
export interface ValueShapeFieldDef {
  type: string;
  multiple?: boolean;
  options?: Array<{ value: string | number } | string | number>;
}

/**
 * Whether a field's persisted value is an array — an inherently-multi option
 * type, or a multi-capable type flagged `multiple: true`. THE shared
 * definition (was duplicated verbatim in record-validator + import-coerce).
 */
export function isMultiValueField(def: ValueShapeFieldDef): boolean {
  if (MULTI_OPTION_TYPES.has(def.type)) return true;
  return MULTI_CAPABLE_TYPES.has(def.type) && def.multiple === true;
}
