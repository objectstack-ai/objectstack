// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Field runtime VALUE-shape contract (ADR-0104 D1).
 *
 * `FieldSchema` owns what a field *definition* looks like; this module owns
 * what a field's runtime *value* looks like — the shape the write path
 * accepts, drivers persist, and an unexpanded API read returns. Before this
 * module the knowledge lived as private, hand-copied type sets in objectql's
 * record-validator, rest's import-coerce, driver-sql, and verify; adding one
 * multi-capable or JSON-shaped type meant updating four lists or silently
 * corrupting data. Those consumers now derive from the classes below.
 *
 * Two canonical forms exist per field (ADR-0104 D1):
 *  - `stored`   — the storage/wire form (e.g. lookup ⇒ record-id string,
 *                 `date` ⇒ `YYYY-MM-DD`, select ⇒ option code).
 *  - `expanded` — the enriched `$expand` read form (lookup ⇒ the related
 *                 record object). For types without an expansion,
 *                 expanded ≡ stored.
 *
 * "Reality wins": where the deployed stored shape is coherent, the contract
 * adopts it — deployed data is a wire contract we don't get to rewrite by
 * editing Zod. This is why `currency` is a bare number (the never-consumed
 * `CurrencyValueSchema` object is deleted) and `location` is `{lat, lng}` (what field-zoo
 * stores), not the never-consumed `{latitude, longitude}` shape.
 *
 * Purity: schemas/constants/derivation only — no runtime logic, no caching
 * (Prime Directive #2). Consumers cache `valueSchemaFor` results per field
 * definition; building a Zod schema per write is the one performance trap
 * this contract has (ADR-0104 performance budget).
 */

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { CLOCK_TIME_VALUE_PATTERN, FILE_REFERENCE_ID_PATTERN } from './field-value-shapes';
// A VALUE import into the `field.zod` ↔ `suggestions.zod` ↔ `strict-object`
// evaluation cycle (this module → `strict-object` → `suggestions.zod` →
// `field.zod` → this module). Safe in either entry order, including under
// `OS_EAGER_SCHEMAS=1`: everything a `strictObject(…)` call touches at
// construction is a hoisted `function` declaration (`strictObject`,
// `strictObjectError`, `declarationStore`), and the error map builds its
// suggester lazily on the first ISSUE, never at module scope. Measured with
// this file as the entry module under eager evaluation (#13802).
import { retiredKey } from '../shared/retired-key';
import { strictObject } from '../shared/strict-object';

/* The type classes, the reference-target reading, the file-id token test and
 * the multi-value predicate live in `./field-value-types` (#40029: zod-free, so
 * `@objectstack/spec/browser-safe` can serve them without the schema graph).
 * Re-exported here unchanged — the same objects — so every existing import
 * keeps working; the schemas below import what they use. */
export {
  STRING_VALUE_TYPES,
  NUMERIC_VALUE_TYPES,
  BOOLEAN_VALUE_TYPES,
  CALENDAR_DATE_TYPES,
  INSTANT_TYPES,
  CLOCK_TIME_TYPES,
  NON_TEXT_STORED_VALUE_TYPES,
  SINGLE_OPTION_TYPES,
  MULTI_OPTION_TYPES,
  REFERENCE_VALUE_TYPES,
  referenceTargetOf,
  referenceCarrierOf,
  FILE_REFERENCE_TYPES,
  isFileIdToken,
  RAW_FILE_VALUES_CONTEXT_KEY,
  STRUCTURED_JSON_TYPES,
  COMPUTED_VALUE_TYPES,
  MULTI_CAPABLE_TYPES,
  isMultiValueField,
  type ValueShapeFieldDef,
} from './field-value-types';
import {
  STRING_VALUE_TYPES,
  NUMERIC_VALUE_TYPES,
  BOOLEAN_VALUE_TYPES,
  CALENDAR_DATE_TYPES,
  INSTANT_TYPES,
  CLOCK_TIME_TYPES,
  SINGLE_OPTION_TYPES,
  MULTI_OPTION_TYPES,
  REFERENCE_VALUE_TYPES,
  FILE_REFERENCE_TYPES,
  isMultiValueField,
  type ValueShapeFieldDef,
} from './field-value-types';

/* ────────────────────────────────────────────────────────────────────────────
 * Canonical value schemas
 * ──────────────────────────────────────────────────────────────────────────── */

/** `YYYY-MM-DD` — the calendar-day stored form (driver collapses Date → day). */
export const CalendarDateValueSchema = lazySchema(() =>
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD (calendar day, not an instant)'));
export type CalendarDateValue = z.input<typeof CalendarDateValueSchema>;

/** ISO-8601 instant with explicit zone — the `datetime` stored form. */
export const InstantValueSchema = lazySchema(() =>
  z.string().refine((s) => !Number.isNaN(Date.parse(s)) && (/[Zz]$/.test(s) || /[+-]\d{2}:?\d{2}$/.test(s.slice(10))),
    'expected an ISO-8601 instant with explicit zone (e.g. 2026-03-15T14:30:00.000Z)'));
export type InstantValue = z.input<typeof InstantValueSchema>;

/** `HH:MM[:SS[.fff]]` with no zone — the `time` stored form (#2004, ADR-0053 D-C1). */
export const ClockTimeValueSchema = lazySchema(() =>
  z.string().regex(CLOCK_TIME_VALUE_PATTERN,
    'expected HH:MM or HH:MM:SS (wall-clock time of day, no time zone)'));
export type ClockTimeValue = z.input<typeof ClockTimeValueSchema>;

/**
 * GPS point — the shape field-zoo stores and renderers read. See header re: the
 * retired `{latitude, longitude}` form.
 *
 * **Strict as of #13802** (maintainer ruling 2026-09-01, option A). Every
 * member is optional except the pair, so under zod's default `.strip` a value
 * with a wrong key set still parsed GREEN and the wrong keys vanished from the
 * parse output — a stored-value scan over this class could only ever report a
 * clean count. An undeclared key is now refused, naming the key and the
 * closest declared one (`latitude` → `lat`). Where that refusal bites is the
 * ADR-0104 write path's own posture, not this schema's: record writes stay
 * warn-first until the deployment's `adr-0104-value-shapes` gate opens, and
 * no read path parses this shape (strictness-ledger `data/` row).
 */
export const LocationValueSchema = lazySchema(() => strictObject(
  {
    surface: 'this location value',
    // Customer-facing text: no issue ids (the anchor is the JSDoc above).
    history: 'Until this shape was closed, an undeclared key on a location value was silently '
      + 'dropped — the value parsed green with the key gone, so the mistake surfaced only as a '
      + 'blank on screen.',
    // The retired spec-only spelling (see the module header). The two entries
    // play DIFFERENT roles and neither is optional. The fallback is
    // `suggestRename` (`shared/rename-guess.ts`, the package's one rename
    // rule): budget `max(2, floor(len / 3))`, and at five characters or fewer
    // one edit counting an adjacent swap as one.
    //
    //  - `longitude` → `lng` is the unreachable case: 6 edits against a budget
    //    of 3, and no other declared member is closer, so without this entry
    //    the author gets no suggestion at all.
    //  - `latitude` → `lat` is 5 edits against a budget of 2 — also past the
    //    budget — but the fallback does NOT stay silent for it: `altitude` is
    //    a declared member 2 edits away, inside the budget, so the bare
    //    fallback answers `latitude` → `altitude`. This entry OVERRULES a
    //    confident wrong answer rather than filling a gap, which is the other
    //    job an alias does: `aliases[aliasProbe(key)] ?? suggestRename(…)`
    //    consults the table first and wins outright.
    //
    // The value contract has refused the pair since ADR-0104 D1, so the rename
    // is the one an author actually needs. `field-value.test.ts` pins both
    // roles, including the negative half for `latitude`.
    aliases: { latitude: 'lat', longitude: 'lng' },
  },
  {
    lat: z.number().min(-90).max(90).describe('Latitude'),
    lng: z.number().min(-180).max(180).describe('Longitude'),
    altitude: z.number().optional().describe('Altitude in meters'),
    accuracy: z.number().optional().describe('Accuracy in meters'),
  },
));
export type LocationValue = z.input<typeof LocationValueSchema>;

/**
 * Address Schema — structured address for the `address` field type.
 *
 * DECLARED here since #7127 (previously in `./field.zod`, which re-exports it
 * for compatibility): it is the enforced address VALUE contract, so this
 * module is its true home — and the old `field.zod` declaration was the ONE
 * runtime edge back into that file. `field.zod` now consumes this module's
 * value contract for its `defaultValue` gate, and a runtime edge in each
 * direction is an ESM evaluation cycle whose order-dependent TDZ crash this
 * move retires structurally (the only `./field.zod` import left is the
 * type-only `FieldType` one in `./field-value-types`, erased at runtime).
 *
 * **Strict as of #13802** (maintainer ruling 2026-09-01, option A). Every
 * member is optional, so under `.strip` a value with a completely wrong key
 * set parsed GREEN: the showcase seed wrote `postal_code`, the platform
 * accepted it, dropped it, and rendered an empty ZIP box (#13388), while a
 * stored-value scan over this class reported a clean count it could not earn.
 * An undeclared key is now refused, naming the key and the closest declared
 * one (`postal_code` → `postalCode`). Where that refusal bites is the ADR-0104
 * write path's own posture, not this schema's: record writes stay warn-first
 * until the deployment's `adr-0104-value-shapes` gate opens, and no read path
 * parses this shape (strictness-ledger `data/` row). ⛔ No consumer-side
 * alias follows from this — `postal_code` is refused, not read.
 */
export const AddressSchema = lazySchema(() => strictObject(
  {
    surface: 'this address value',
    // Customer-facing text: no issue ids (the anchors are in the JSDoc above).
    history: 'Until this shape was closed, an undeclared key on an address value was silently '
      + 'dropped — the value parsed green with the key gone, so a misspelled postal code surfaced '
      + 'only as an empty box on screen.',
    // `zipCode` is the spelling the address widget wrote for a release
    // (objectstack#5143) — a different WORD for the declared key, which edit
    // distance cannot reach. The rename names the key the contract lands on.
    aliases: { zipCode: 'postalCode', zip: 'postalCode', postcode: 'postalCode' },
  },
  {
    street: z.string().optional().describe('Street address'),
    city: z.string().optional().describe('City name'),
    state: z.string().optional().describe('State/Province'),
    postalCode: z.string().optional().describe('Postal/ZIP code'),
    country: z.string().optional().describe('Country name or code'),
    countryCode: z.string().optional().describe('ISO 3166-1 alpha-2 country code in capitals (e.g., US, GB). A record write refuses any other value.'),
    formatted: z.string().optional().describe('Formatted address string'),
  },
));

/** Structured address value — adopts the (previously unconsumed) `AddressSchema` as the enforced contract. */
export const AddressValueSchema = AddressSchema;
export type AddressValue = z.input<typeof AddressValueSchema>;

/**
 * Declared media value (ADR-0104 D3 wave 1) — the inline metadata object the
 * platform stores today for a `file` / `image` / `avatar` / `video` / `audio`
 * field. `url` is the one required member; the rest are optional descriptors
 * renderers read. Extra keys are tolerated (renderers add their own), but a
 * value with no `url` — an empty object, a `{ name }` fragment, a number — is
 * now rejected instead of waved through as an opaque payload.
 *
 * Wave 2 (file-as-reference) narrows the STORED form to an opaque `sys_file`
 * id and makes THIS the resolved `expanded` read shape, with `url` derived from
 * the `/files/:fileId` resolver rather than stored. It is one of three expanded
 * forms, beside the still-unresolved bare id and {@link FileRefusedValueSchema}.
 */
export const FileValueSchema = lazySchema(() => z.looseObject({
  url: z.string(),
  name: z.string().optional(),
  size: z.number().optional(),
  mimeType: z.string().optional(),
  alt: z.string().optional(),

  // Renamed from `duration` (#18669, ruling A, decision batch #151 item 4): the
  // unit of a duration-shaped number lives in the key NAME, not only in prose.
  // The company it kept is what made the bare name worth a rename — the only
  // other number on this shape is `size`, a BYTE count, so the one member that
  // measured time was indistinguishable from a count at the authoring site, and
  // a media length is exactly the value an author guesses at 1000x stakes.
  // ⛔ The value type is deliberately unchanged: a fractional second is a legal
  // media length (`12.34`), so no closed `DurationSeconds` and no `.int()`
  // floor rides along with the rename.
  durationSeconds: z.number().optional().describe('Media duration in seconds'),

  /** Tombstone for the rename above (#18669, ruling A, decision batch #151 item 4). */
  duration: retiredKey(
    '`FileValue.duration` was renamed to `durationSeconds` in @objectstack/spec 17 — '
    + 'the unit of a duration-shaped number lives in the key name, not only in the describe '
    + 'prose. Rename the key to `durationSeconds`; the value (seconds) is unchanged, and a '
    + 'fractional second is still legal.',
  ),
}));
export type FileValue = z.input<typeof FileValueSchema>;

/**
 * Media/attachment STORED value (ADR-0104 D3 wave 2) — an opaque `sys_file` id.
 *
 * Deliberately id-SHAPED rather than any non-empty string. The two legacy forms
 * a file field used to hold are both strings-or-objects that this rejects, and
 * rejecting them is the point:
 *
 *  - an **inline metadata blob** is no longer the stored form; it is the
 *    resolved `expanded` READ form ({@link FileValueSchema}), derived rather
 *    than stored;
 *  - an **external URL** was never a managed file. ADR-0104 R7 retires it toward
 *    an explicit `url` field, which under AI authoring is what stops "managed
 *    file" and "external link" from being the same declaration.
 *
 * Both surface through the warn-first value-shape rollout (R1/R2) rather than
 * as hard failures, so a deployment sees exactly which values still need the
 * backfill before it opts into strict enforcement.
 */
export const FileReferenceIdValueSchema = lazySchema(() =>
  z.string().regex(FILE_REFERENCE_ID_PATTERN, 'Expected an opaque sys_file id'),
);
export type FileReferenceIdValue = z.input<typeof FileReferenceIdValueSchema>;

/**
 * Media/attachment value whose metadata read was REFUSED to the reader — the
 * third `expanded` read form (ADR-0104 D3 wave 2), beside the resolved
 * {@link FileValueSchema} and the still-unresolved bare id.
 *
 * The engine expands a stored `sys_file` id by reading `sys_file` AS THE
 * CALLER. A reader who may read the record but not `sys_file` used to receive
 * the bare id back — the same value an id with no committed file row, or a
 * storage outage, produces — so a refused file and an absent one were one
 * answer on the wire. This shape is the refusal said in-band: the id the
 * record holds, and `metadataRefused: true`.
 *
 * That refusal is not the last word on a file the record OWNS. When a file's
 * `ref_object` / `ref_id` name the record being read, the engine reads its row
 * under the system context and puts the record to the download door's
 * field-owned verdict — the owner object's `fileAccessDelegate` where it
 * declares one, otherwise the caller's read of that record. A file the verdict
 * allows is served as a `sys_file` reader sees it ({@link FileValueSchema}).
 * So, for a refused reader, this marker means the record does not own the file
 * (an id copied in from another record, an attachment-only or unclaimed file,
 * an id with no row), or the verdict refused the owning record, or it could not
 * be asked. Nothing else is served: no `name`, `size` or `mimeType`, and no
 * `url` — the download door judges its own access (by the record that owns the
 * file, not by `sys_file` read), so a consumer derives the stable
 * `/files/:fileId` endpoint from the id exactly as it does for a bare id.
 *
 * Read-only by construction: the STORED form is
 * {@link FileReferenceIdValueSchema} alone, so this object is never a value a
 * record write accepts. Closed, so a consumer can tell it from a resolved
 * file value by shape — it carries no `url`, which {@link FileValueSchema}
 * requires.
 */
export const FileRefusedValueSchema = lazySchema(() => strictObject(
  {
    surface: 'this refused file value',
    // Customer-facing text: no issue ids (the anchors are in the JSDoc above).
    history: 'A refused file value is served by the platform and never written: it carries the '
      + 'file id the record holds and the refusal marker, nothing else.',
  },
  {
    id: FileReferenceIdValueSchema.describe('The sys_file id the record holds'),
    metadataRefused: z.literal(true).describe(
      'The reader was refused the file\'s metadata (no read on sys_file, and the record being read '
      + 'does not own the file or its download verdict did not allow it): name, size and type are '
      + 'withheld. Distinct from an empty field, which holds no file at all.',
    ),
  },
));
export type FileRefusedValue = z.input<typeof FileRefusedValueSchema>;

/**
 * Media/attachment value in either form — the TRANSITIONAL union that was the
 * stored contract before wave 2.
 *
 * @deprecated The stored form is {@link FileReferenceIdValueSchema}. The
 * expanded read form is one of three, {@link FileValueSchema}, the bare id or
 * {@link FileRefusedValueSchema}, and `valueSchemaFor(def, 'expanded')`
 * derives that union for a file field. This union admits only a non-empty
 * string or a {@link FileValueSchema} object, so the refused value
 * `{ id, metadataRefused: true }`, which carries no `url`, fails it. Retained
 * for consumers that genuinely need to accept a string or a file object during
 * the migration window, so they say so explicitly rather than by default.
 */
export const FileLikeValueSchema = lazySchema(() => z.union([
  z.string().min(1),
  FileValueSchema,
]));
export type FileLikeValue = z.input<typeof FileLikeValueSchema>;

/**
 * A stored reference value that is really an EMBEDDED RECORD, serialized.
 *
 * In a document store the expanded form arrives as an object and `z.string()`
 * already rejects it. In a SQL deployment the same value reaches storage as
 * JSON *text* in a TEXT column — a non-empty string — which is exactly how a
 * legacy embedded reference survives into a relational table. Anchored on the
 * first non-space character rather than a `JSON.parse` attempt so the check
 * stays allocation-free on the write path: no record id the platform mints, and
 * no external key any datasource can supply, begins with `{` or `[`.
 */
const EMBEDDED_REFERENCE_TEXT = /^\s*[[{]/;

/**
 * Record-id string — the stored form of every reference type.
 *
 * Non-empty is not the whole contract. `os migrate value-shapes` is the
 * evidence half of the ADR-0104 D1 per-deployment gate, and its own header
 * names "a `lookup` holding an expanded record object" as a case it exists to
 * find — but a bare `z.string().min(1)` accepts the JSON text such a value is
 * stored as, so the gate closed on evidence it never collected (#4455). The
 * scan deliberately imports the write-path predicate, so the write path was
 * equally blind and the value survived future writes too.
 *
 * The rejection is deliberately NARROW — an embedded object/array, not an id
 * charset. Its file sibling {@link FileReferenceIdValueSchema} can bound its
 * charset because a `sys_file` id is minted by the platform and by nothing
 * else; a reference id is whatever the target object's primary key holds,
 * including an external key an ADR-0015 federated datasource supplies. So this
 * rejects the shape that is provably not an id and leaves the id alphabet to
 * the object that owns it. Widening it further needs evidence about real
 * external keys, not a guess.
 */
export const ReferenceIdValueSchema = lazySchema(() =>
  z.string().min(1).refine((v) => !EMBEDDED_REFERENCE_TEXT.test(v), {
    message:
      'Expected a record id, but the value is an embedded record object. A reference stores an ' +
      'opaque id; the expanded record is the READ shape ($expand produces it) and is never stored. ' +
      'Replace the value with the referenced record\'s id.',
  }),
);
export type ReferenceIdValue = z.input<typeof ReferenceIdValueSchema>;

/**
 * Reference value served to a reader REFUSED the record it points at, on a
 * `lookup` or `user` field that declares `referenceNameVisible` — an
 * `expanded` read form, beside the still-bare id and the expanded record.
 *
 * `$expand` on such a field answers a target the reader may not read (the
 * object's read gate or its row scope refuses it) with the id the referencing
 * record holds, the target's ADR-0079 display name, and `readRefused: true`,
 * per element on a `multiple: true` field. `name` is what
 * `resolveRecordDisplayName` answers for the target (its `nameField`, else its
 * `displayNameField`, else the derived title field), or the `Record #` floor
 * with the id where a field-level rule on that field holds — the field's own
 * `referenceNameVisible` description lists those cases. The marker is the
 * refusal said in-band, the `metadataRefused` precedent of
 * {@link FileRefusedValueSchema}: a renderer tells this value from a target
 * the reader expanded with a narrow projection, shows the name as text and
 * links nothing.
 *
 * Read-only by construction: the STORED form is {@link ReferenceIdValueSchema}
 * alone, so this object is never a value a record write accepts. Closed, so
 * nothing else of the target can ride on it. The expanded union keeps its open
 * record member, so naming this shape accepts nothing that was refused before.
 */
export const ReferenceNameOnlyValueSchema = lazySchema(() => strictObject(
  {
    surface: 'this name-only reference value',
    // Customer-facing text: no issue ids (the anchors are in the JSDoc above).
    history: 'A name-only reference value is served by the platform and never written: it carries the '
      + 'id the record holds, the referenced record\'s display name and the refusal marker, nothing else.',
  },
  {
    id: ReferenceIdValueSchema.describe('The id of the referenced record, as the referencing record holds it'),
    name: z.string().min(1).describe(
      'The referenced record\'s display name (its object\'s `nameField`, else `displayNameField`, else the '
      + 'derived title field), or the `Record #` floor with the id where a field-level rule on that field holds',
    ),
    readRefused: z.literal(true).describe(
      'The reader was refused the referenced record (the object\'s read gate or its row scope): only its '
      + 'id and display name are served, and the name links nothing. Distinct from an expanded record and '
      + 'from a bare id.',
    ),
  },
));
export type ReferenceNameOnlyValue = z.input<typeof ReferenceNameOnlyValueSchema>;

function optionCodes(def: ValueShapeFieldDef): string[] {
  if (!Array.isArray(def.options)) return [];
  return def.options.map((o) => (typeof o === 'object' && o !== null ? String(o.value) : String(o)));
}

export type ValueForm = 'stored' | 'expanded';

/**
 * The runtime value schema for one field definition. Pure derivation — no
 * caching here; runtime consumers MUST cache per field definition (building a
 * `z.object` per write is an order of magnitude costlier than parsing).
 *
 * The schema describes a PRESENT value: null/undefined/required handling stays
 * with the caller (insert vs PATCH semantics differ — see record-validator).
 * Where the contract is deliberately open (`json`, `code` payloads, computed
 * types), the schema is `z.unknown()` — openness is now an explicit decision,
 * not an accident of nobody checking.
 */
export function valueSchemaFor(def: ValueShapeFieldDef, form: ValueForm = 'stored'): z.ZodType {
  const t = def.type;

  const element = ((): z.ZodType => {
    if (STRING_VALUE_TYPES.has(t)) return z.string();
    if (NUMERIC_VALUE_TYPES.has(t)) return z.number().finite();
    if (BOOLEAN_VALUE_TYPES.has(t)) return z.boolean();
    if (CALENDAR_DATE_TYPES.has(t)) return CalendarDateValueSchema;
    if (INSTANT_TYPES.has(t)) return InstantValueSchema;
    if (CLOCK_TIME_TYPES.has(t)) return ClockTimeValueSchema;
    if (SINGLE_OPTION_TYPES.has(t) || MULTI_OPTION_TYPES.has(t)) {
      // tags (and option types authored without options) are free-form strings.
      const codes = optionCodes(def);
      return codes.length > 0 ? z.enum(codes as [string, ...string[]]) : z.string();
    }
    if (REFERENCE_VALUE_TYPES.has(t)) {
      // Expanded form: `$expand` replaces the id in place with the related
      // record object (objectql engine `expandRelatedRecords`). The record's
      // own shape is that object's contract, not this field's — hence open.
      // A reader refused the target on a `referenceNameVisible` field is
      // served the named name-only value instead; the open member already
      // accepted it, so naming it changes no verdict.
      return form === 'expanded'
        ? z.union([ReferenceIdValueSchema, ReferenceNameOnlyValueSchema, z.record(z.string(), z.unknown())])
        : ReferenceIdValueSchema;
    }
    if (FILE_REFERENCE_TYPES.has(t)) {
      // Expanded form: the read path replaces a stored id in place with the
      // resolved `{ id, name, size, mimeType, url }` — same polymorphism the
      // reference types have, and for the same reason, so an unresolved id
      // (storage service absent, file not committed) stays valid. A reader
      // refused the file's metadata gets `{ id, metadataRefused: true }`
      // instead of the bare id, so the refusal is not read as an absent file.
      return form === 'expanded'
        ? z.union([FileReferenceIdValueSchema, FileValueSchema, FileRefusedValueSchema])
        : FileReferenceIdValueSchema;
    }
    if (t === 'location') return LocationValueSchema;
    if (t === 'address') return AddressValueSchema;
    if (t === 'composite') return z.record(z.string(), z.unknown());
    if (t === 'record') return z.record(z.string(), z.unknown());
    if (t === 'repeater') return z.array(z.record(z.string(), z.unknown()));
    if (t === 'vector') return z.array(z.number());
    // `json` payloads, computed outputs not covered by a shape class above
    // (`formula` / `autonumber` — producer-owned), and any future type default
    // to explicitly-open. Openness is a decision here, not an accident.
    return z.unknown();
  })();

  return isMultiValueField(def) ? z.array(element) : element;
}
