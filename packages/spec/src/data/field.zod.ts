// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { strictObject } from '../shared/strict-object';
import type { KeySetGuidance } from '../shared/suggestions.zod';
// Package-internal, like `strict-object` itself — the `shared/index.ts` barrel
// deliberately does not re-export it, so nothing about the public API surface
// moves. No cycle back into this file: that module's only runtime import is
// `shared/visibility-strict-options.ts`, which imports nothing at runtime.
import { SELECT_OPTION_EDITABILITY_GUIDANCE } from '../shared/editability-boundary';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
// The ADR-0078 completeness predicate the choice door below applies, read
// rather than restated: one notion of "a choice with no option source" for
// the author-time finding and the parse refusal. No cycle: that module
// imports nothing at runtime.
import { checkFieldCompleteness, FIELD_CHOICE_WITHOUT_OPTIONS } from '../kernel/functional-completeness';
import { SnakeCaseIdentifierSchema } from '../shared/identifiers.zod';
import { EvaluatedExpressionInputSchema } from '../shared/expression.zod';
import { ConditionalFormattingRuleSchema } from '../shared/conditional-formatting.zod';
import { FilterConditionSchema } from './filter.zod';
import { fieldKeyGuidanceAsStrictOptions, fieldSchemaAliases, SELECT_OPTION_ALIASES } from './field-key-aliases';
import { DEFAULT_AUTONUMBER_FORMAT } from './autonumber-format';
import { refuseSuggestFromOnUnwritableField, SuggestFromSchema } from './field-suggest-from';
import { BaseQuantitySchema } from './base-quantity';
import { findRepeatedOptionValue, repeatedOptionValueMessage } from './option-values-distinct';
// #7127 — the `defaultValue` authoring gate: shape discrimination (literal /
// runtime token / CEL envelope), the per-token × per-type table, and the
// shared literal-vs-stored-contract check. `default-value-shape` reaches
// `field-value.zod`, whose only import back into THIS file is the type-only
// `FieldType` (erased at runtime) — `AddressSchema` moved there (see its
// re-export below), so the edge is one-way and no runtime ESM cycle closes.
import {
  checkLiteralDefaultValue,
  defaultValueTokenIssue,
  discriminateDefaultValueShape,
  suggestDefaultValueToken,
} from './default-value-shape';
import { AddressSchema, FILE_REFERENCE_TYPES, MULTI_CAPABLE_TYPES, MULTI_OPTION_TYPES, REFERENCE_VALUE_TYPES, SINGLE_OPTION_TYPES } from './field-value.zod';
import { ValueDomainSchema } from '../shared/value-domain.zod';
// The standard unit table (ADR-0158 U1). Imports nothing, so no cycle.
import { STANDARD_UNITS, UNIT_DIMENSIONS, standardUnitOf } from './standard-units';
import { SystemObjectName } from '../system/constants/system-names';

/**
 * [#24952] The one object a `user` field links to — `IMPLICIT_REFERENCE_TARGETS`'s
 * constant (`field-value.zod.ts`), read here by the refusal of any other name.
 */
const USER_FIELD_TARGET: string = SystemObjectName.USER;

/**
 * Field Type Enum
 */
import { lazySchema } from '../shared/lazy-schema';
import { retiredKey } from '../shared/retired-key';
// The values, declared zod-free so `@objectstack/spec/browser-safe` can serve them
// (#40029); re-exported here so `./data` serves the same array.
import { FIELD_TYPES } from './field-types';

export { FIELD_TYPES } from './field-types';

export const FieldType = z.enum(FIELD_TYPES);

export type FieldType = z.input<typeof FieldType>;

/**
 * Field types whose stored value is a BOUNDED STRING — the set on which a
 * `maxLength` / `minLength` character bound describes something that is
 * actually stored (#11566, maintainer ruling 2026-08-24).
 *
 * This is the write-time validator's own enforcement list (objectql
 * `record-validator.ts`, the string-types branch) promoted to the protocol:
 * three lists used to disagree (field.form showed the key for 3 types,
 * object.form for 9, the validator enforced 10), and the validator's ten is
 * the only one with a measured reader. `FieldSchema` refuses `maxLength`
 * outside this set (see the superRefine below) — and, per the #11949 ruling
 * (2026-08-25), `minLength` too: the twin defect pair converges on the same
 * template — and the two authoring forms show both keys for exactly this
 * set — declared converges to enforced (ADR-0078).
 *
 * `signature` / `qrcode` joined in #11875 (maintainer ruling 2026-08-25,
 * option 1): their stored value IS the author's own string and routinely far
 * past 255 characters (a data-URI PNG for `signature`), and the write-time
 * validator now enforces their declared bound — declared = enforced holds in
 * both directions, which is also what licenses their unbounded TEXT column in
 * `driver-sql` (the #11794 invariant: TEXT is permitted exactly because the
 * write seam enforces the declared `maxLength`).
 *
 * Deliberately NOT here: `secret` (stored ciphertext handle — the authored
 * value's length is not what the column holds; ADR-0100 — explicitly outside
 * the #11875 ruling), `color` (short by construction — same ruling),
 * `select`/`multiselect` (bounded by their options, not by a character count),
 * `json`/`code`-adjacent structured types other than `code` itself, and every
 * non-string type.
 */
export const BOUNDED_STRING_FIELD_TYPES: ReadonlySet<string> = new Set([
  'text', 'textarea', 'email', 'url', 'phone', 'password',
  'markdown', 'html', 'richtext', 'code',
  // #11875 — the write seam enforces these two's declared bound (see above).
  'signature', 'qrcode',
] as const satisfies readonly FieldType[]);

/**
 * Field types on which `valueDomain` is authorable — the set whose stored
 * value is ONE plain string that names a member of a published standard
 * (maintainer ruling 2026-09-02, option A on #14168: a field-level
 * `valueDomain` drawn from the settings specifier's closed vocabulary; see
 * `shared/value-domain.zod.ts`).
 *
 * Measured against BOUNDED_STRING_FIELD_TYPES (the `maxLength` / `minLength`
 * family, twelve types) and deliberately NARROWER. A domain member is a short
 * identifier (`UTC`, `CHF`, `CH`) and the whole stored value is that
 * identifier, so only the type that stores a single plain string qualifies.
 * The other eleven store something else: `textarea` / `markdown` / `html` /
 * `richtext` / `code` store a multi-line body; `email` / `url` / `phone`
 * already carry their own shape family and a currency code is never an
 * email; `password` stores a masked credential (ADR-0100); `signature` /
 * `qrcode` store a data URI. Declaring a domain on any of those would parse
 * and describe nothing that is stored — the declared-but-inert shape
 * ADR-0078 keeps out — so `FieldSchema` refuses it there (the superRefine
 * below, the #11566 template).
 *
 * `select` is NOT here, on purpose: a select's membership boundary is its
 * `options` table, exhaustive on the write path. The settings specifier lets
 * a domain DEMOTE `options` to a suggestion list; importing that semantics
 * onto fields is a second ruling, not a widening of this set.
 */
export const VALUE_DOMAIN_FIELD_TYPES: ReadonlySet<string> = new Set([
  'text',
] as const satisfies readonly FieldType[]);

/**
 * The types on which `multiple: true` is DECLARABLE — `MULTI_CAPABLE_TYPES` ∪
 * `MULTI_OPTION_TYPES`, derived from the two sets rather than re-listed
 * (#12017 two-copies failure shape; the #11875 lesson that a hand-written
 * enumeration goes one revision stale).
 *
 * Exported for ONE reader beside this file's superRefine: the AI blueprint
 * field (`ai/solution-blueprint.zod.ts`), which refuses `multiple: true` on
 * exactly the types this file refuses it on, reading this set rather than a
 * copy. It answers "may an author DECLARE `multiple: true` here", and
 * is not a third answer to "is this field multi-valued". That question has
 * exactly one answer — `isMultiValueField` (`field-value.zod.ts`) — and both of
 * the sets this one unions stay untouched.
 *
 * ⚠️ Computed on FIRST USE, never at module top level. `field-value.zod` reaches
 * back into this module through `shared/strict-object` → `shared/suggestions.zod`,
 * so on the import orders that enter `field-value.zod` first its `const` bindings
 * are still in the temporal dead zone while THIS module body runs — measured as
 * `TypeError: MULTI_CAPABLE_TYPES is not iterable` in six spec suites. Spreading
 * the sets inside the refinement (which runs at parse time, long after every
 * module has settled) is the same discipline `lazySchema` applies above.
 */
let multiDeclarableTypes: ReadonlySet<string> | undefined;
export function multiDeclarableFieldTypes(): ReadonlySet<string> {
  return (multiDeclarableTypes ??= new Set([...MULTI_CAPABLE_TYPES, ...MULTI_OPTION_TYPES]));
}

/**
 * What the refusal offers as a remedy: the declarable set MINUS `radio`.
 *
 * `radio` is multi-CAPABLE by the value contract — `isMultiValueField` still
 * promotes it, which is the #11437 ruling's untouched half — and is refused at
 * the authoring seam by that same ruling's own check. Offering it here would
 * send the author from one refusal straight into another, so it is filtered
 * out mechanically instead of by a second hand-written list.
 */
let multiDeclarableRemedyTypes: readonly string[] | undefined;
function multiDeclarableRemedyTypeList(): readonly string[] {
  return (multiDeclarableRemedyTypes ??= [...multiDeclarableFieldTypes()].filter((t) => t !== 'radio'));
}

/**
 * Field types whose value is edited in a MULTILINE text editor whose inline
 * (non-fullscreen) surface is sized by the HTML `rows` attribute — the set on
 * which an authored `rows` height hint reaches a real reader (objectui#6140,
 * maintainer ruling 2026-08-25, Option A).
 *
 * Measured from the consuming widgets, the #11566 method (the list with a
 * measured reader is the one promoted to the protocol): objectui's
 * `TextAreaField` reads the key for `textarea` (`textareaField?.rows || 4`),
 * and `RichTextField` — the one widget registered for the `markdown`, `html`
 * and `richtext` keys (objectui#5498) — reads it for the other three
 * (`richField?.rows || 8`, passed to the inline editor surface; the
 * fullscreen/dialog surface sizes itself and ignores it). The RULED pair is
 * `markdown`/`html` — the two objectui metadata types that lacked the
 * declaration, while `TextareaFieldMetadata` already declared `rows` and is
 * the precedent the ruling cites. `textarea`/`richtext` are members because
 * the same measured read serves them and this schema refuses the key on
 * EVERY type today — declaring the ruled pair while still refusing the
 * precedent type's own declared key would manufacture a fresh
 * declared-vs-enforced split on the type the ruling aligns to.
 *
 * Deliberately NOT here: `code` (its editor has no `rows` read — the only
 * `rows` occurrences in objectui's field widgets are the two quoted above),
 * and every single-line string type.
 */
const MULTILINE_EDITOR_FIELD_TYPES: ReadonlySet<string> = new Set([
  'textarea', 'markdown', 'html', 'richtext',
] as const satisfies readonly FieldType[]);

/**
 * Field types whose empty value may carry a word of its own (`nullLabel`): the
 * numeric types and the two computed types that draw through their faces. An
 * empty amount can mean something (no limit, not agreed yet), and these are
 * the faces that read the key. Admitting another type means teaching its
 * read-only faces first.
 */
const NULL_LABEL_FIELD_TYPES: ReadonlySet<string> = new Set([
  'number', 'currency', 'percent', 'formula', 'summary',
] as const satisfies readonly FieldType[]);

/**
 * Field types whose value is a calendar instant that can PASS — the set on
 * which the deadline semantic (`dueLike` / `settledWhen`) is authorable
 * (objectui#11815, maintainer ruling D: declared-only overdue).
 *
 * The two types the overdue affordance is drawn for: objectui's date and
 * datetime cells are the one consumer, and they share one overdue predicate
 * at day granularity. Deliberately NOT here: `time` (a time of day has no
 * calendar day to fall behind), and every type that merely CARRIES a date
 * somewhere — a `formula` returning `date` is computed per read, so a deadline
 * belongs on the stored column it derives from. `FieldSchema` refuses both
 * keys outside this set (the superRefine below, the #11566 template), so a
 * deadline declared on a `text` field is refused loudly instead of parsing and
 * painting nothing.
 */
const DEADLINE_FIELD_TYPES: ReadonlySet<string> = new Set([
  'date', 'datetime',
] as const satisfies readonly FieldType[]);

/**
 * Field types whose stored value the RUNTIME owns outright — issued by the
 * engine (or the driver's persistent sequence), never supplied by a caller on
 * either write path. Today exactly `autonumber` (#5503).
 *
 * This is the PROTOCOL's statement of that ownership, so the consumers that act
 * on it read one vocabulary instead of each carrying its own literal: objectql's
 * write-path strips (`isRuntimeOwnedField` / `stripRuntimeOwnedFields`, which
 * treat these types as implicitly read-only), and the create-side static
 * `readonly` strip, which EXCLUDES these types rather than pre-empting a
 * whitelist it does not implement (`staticReadonlyInsertSubject`, #5628/#14147
 * — the exclusion the deleted DataProtocol ingress copy used to carry).
 *
 * Keep the set to types whose value is (a) persisted, (b) issued by the runtime,
 * and (c) never legitimately supplied by a caller. `formula` and `summary` are
 * deliberately NOT here: they are derived-on-read/roll-up, not stored values a
 * caller could forge into a sequence.
 *
 * A runtime-issued value is issued AS AN IDENTIFIER, and an identifier that
 * may repeat is not one — so since #13894 (maintainer ruling 2026-08-31 on
 * hotcrm#1301) a field of one of these types also defaults to
 * `unique: 'organization'` when the author omits `unique` (materialized in
 * `FieldSchema`'s `.overwrite()` tail, the `case_number` template); an
 * authored `unique: false` opts out. This set is NOT what that default reads —
 * it keys on `type === 'autonumber'` directly, the same test the platform's
 * duplicate scan (`os migrate duplicates`) uses to call a field an identifier
 * — but the two facts belong to the same ownership: the runtime mints it, the
 * runtime keeps it unique.
 */
export const RUNTIME_OWNED_FIELD_TYPES: ReadonlySet<string> = new Set<string>(['autonumber']);

/**
 * The stored value of a select option: the system-identifier character rule
 * (lowercase, starts with a letter, then letters, digits, `_` or `.`) with a
 * floor of ONE character instead of two.
 *
 * An option value is a data value, not a machine name: grades `a` / `b` / `c`,
 * sizes `s` / `m` / `l` are the natural spelling of a one-letter choice, and
 * the two-character floor of `SystemIdentifierSchema` refused them at publish
 * while the author's labels stayed `A` / `B` / `C`. Only this one surface is
 * widened; object, field and every other machine name keep
 * `SystemIdentifierSchema` / `SnakeCaseIdentifierSchema` and their floor.
 * Every face that reuses `SelectOptionSchema.shape` (the form-view option, the
 * picklist item and its extension, the field-level picklist override) takes
 * this rule with it.
 */
const SelectOptionValueSchema = lazySchema(() => z
  .string()
  .min(1, { message: 'Option value must not be empty' })
  .regex(/^[a-z][a-z0-9_.]*$/, {
    message:
      'Option value must be lowercase, starting with a letter, and may contain letters, numbers, underscores, or dots (e.g., "a", "in_progress")',
  }));

/**
 * Select Option Schema
 * 
 * Defines option values for select/picklist fields.
 * 
 * **CRITICAL RULE**: The `value` field is a machine identifier that gets stored in the database.
 * It MUST be lowercase to avoid case-sensitivity issues in queries and comparisons.
 * 
 * @example Good
 * { label: 'New', value: 'new' }
 * { label: 'In Progress', value: 'in_progress' }
 * { label: 'Closed Won', value: 'closed_won' }
 * 
 * @example Bad (will be rejected)
 * { label: 'New', value: 'New' } // uppercase
 * { label: 'In Progress', value: 'In Progress' } // spaces and uppercase
 * { label: 'Closed Won', value: 'Closed_Won' } // mixed case
 */
/**
 * Shared history for the authorable shapes in this file (#4001).
 *
 * This object carries more silently-stripped keys than any other in the spec,
 * and it documented the fact about itself for two releases: the notes below on
 * `accept`/`maxSize` and on the five pruned governance keys both say a write
 * "parsed clean and the key was silently stripped", and both call it the
 * ADR-0104 failure class. `FieldSchema` was not `.strict()`, so the only
 * available fix each time was a comment. This is the fix those comments wanted.
 */
const FIELD_HISTORY =
  'Until this shape was closed these were dropped silently — the field was still created, '
  + 'minus whatever the key was meant to constrain, protect or compute.';

/**
 * ## An option is offered or withheld — it is never "shown but unselectable"
 * (#8201 — boundary, not gap)
 *
 * There is no `disabled`, `readonly` or `readonlyWhen` on a select option, and
 * that is a **deliberate boundary** rather than a slot nobody added. It is the
 * 2026-08-12 #7887 ruling reaching its third shape, on that ruling's own
 * premise re-measured for this one: nothing in the object-field pipeline these
 * options feed reads a per-option enabled/disabled flag — objectui's select and
 * radio widgets treat the FIELD-level state as the single authority — so
 * declaring one here would ship the ADR-0049 declared-but-unenforced shape.
 * (A shown-but-unselectable option does exist in objectui's SDUI component
 * family, but on that package's own option vocabulary, not this shape.)
 *
 * Writing one anyway stays a loud parse error — unchanged — and since #8201
 * that error carries {@link SELECT_OPTION_EDITABILITY_GUIDANCE}, which points
 * at the two things that are real: {@link SelectOptionSchema.visibleWhen} to
 * withdraw THIS option (per record or, uniquely on this surface, per
 * `current_user` — ADR-0068), and `readonly` / `readonlyWhen` on the FIELD to
 * freeze the whole picker.
 *
 * If a non-selectable field option ever earns a real reader, that is a spec
 * decision that widens the accepted set — this boundary records what the
 * platform honours today, not a claim that the answer can never change.
 */
export const SelectOptionSchema = lazySchema(() => strictObject({
  surface: 'this select option',
  history: FIELD_HISTORY,
  // The table lives in `field-key-aliases.ts`: an extension's option patch
  // carries the rows whose target it admits (ADR-0146 D10).
  aliases: SELECT_OPTION_ALIASES,
  // #8201. No alias row for the editability family, per the same red line the
  // mother ruling drew: an alias names a key the shape must then accept, and
  // this shape accepts none of them. The set consumes those spellings before
  // the rename channel runs, and none of the table's alias keys is a member, so
  // no existing pointer is shadowed (`alias-integrity.test.ts`, #7889).
  guidanceSets: [SELECT_OPTION_EDITABILITY_GUIDANCE],
}, {
  label: z.string().describe('Display label (human-readable, any case allowed)').meta({ title: 'Label' }),
  value: SelectOptionValueSchema.describe('Stored value (lowercase machine identifier, one character or more)').meta({ title: 'Value' }),
  /**
   * Optional secondary text for the option (objectui#6153, inheriting the
   * objectui#6140 ruling frame — maintainer 2026-08-25: a key that is
   * genuinely consumed gets declared). Consumed-but-undeclared until now:
   * objectui's `LookupField` takes a lookup's authored static `options` as its
   * own open local type and SEARCHES this key (`opt.description &&
   * opt.description.toLowerCase().includes(q)`), and its `recordToOption`
   * produces the same key for fetched options — while this strict shape
   * refused it at publish, so the search behaviour was real for a key no
   * author could legally write. The object-definition authoring form
   * (`object.metadata-form.ts` options repeater) has offered a `description` input all
   * along; this declaration is what makes that offer honest. Per the same
   * inherited ruling this option shape declares `description` and no cascade
   * key of its own — `field-rows-option-description.test.ts` pins that
   * refusal. The cascade key this package declares is the camelCase
   * `dependsOn`, the `FieldSchema` member below; objectui mirrors that
   * spelling on its own metadata type (maintainer ruling 2026-09-02 on
   * objectui#6153).
   */
  description: z.string().optional().describe('Optional secondary/help text for this option. Lookup option search matches it in addition to the label; renderers may show it as supporting text.').meta({ title: 'Description' }),
  color: z.string().optional().describe('Color code for badges/charts').meta({ title: 'Color' }),
  default: z.boolean().optional().describe('Is default option').meta({ title: 'Default' }),
  /**
   * Per-option visibility predicate (CEL) — the option is offered only when this
   * evaluates TRUE. Omit = always available. Evaluated against the live `record`
   * PLUS the host's global predicate scope, which carries `current_user` — so it
   * expresses BOTH cascading/dependent options (`record.country == 'cn'`) AND
   * role/context gating (`'admin' in current_user.positions`).
   *
   * Options resolve through `resolveCascadingOptions` against that scope
   * (ADR-0068 / objectui#2284), while field- and section-level rules go through
   * `evalFieldPredicate` — a different evaluator, but since objectui#6010 (field)
   * and objectui#6110 + objectui#6111 (section) it is handed the same host scope, so
   * `current_user` resolves on those surfaces too. What still separates this one
   * is ENFORCEMENT, not vocabulary: per-option `visibleWhen` is the only
   * VISIBILITY predicate the SERVER also evaluates — the rule validator refuses
   * a write of a value whose predicate is false, and one whose predicate cannot
   * be evaluated (ADR-0137 D2) — while a field or section
   * predicate is a rendering rule and nothing more. So a user-gated CHOICE
   * belongs here; a user-gated FIELD belongs on a permission set. When the
   * predicate references sibling fields, declare those on the field's `dependsOn`
   * so the form can gate and re-evaluate the option list as the parent changes.
   *
   * ⚠️ Client-side hiding is UX, not authorization. When an option is gated for
   * access-control reasons the server MUST also reject writes of its value (the
   * rule-validator evaluates the picked value's `visibleWhen`) — hiding it in the
   * dropdown alone is bypassable.
   *
   * ⛔ No read THROUGH a reference field (`record.account.tier`): the predicate
   * sees the reference's bare id, never the related record, so the read faults
   * and the server refuses every write that picks the option (ADR-0137 D2).
   * `objectstack validate` refuses it (#20078); a `validations[]` `script` rule
   * is the seam that reads one hop through a reference. `current_user` reads are
   * not record traversals and are unaffected.
   */
  visibleWhen: EvaluatedExpressionInputSchema.optional().describe("Per-option visibility predicate (CEL) — option is offered only when TRUE (else omitted). Env: the live `record` plus the host predicate scope, which binds `current_user`. The one VISIBILITY predicate the SERVER also enforces — the rule validator refuses a write of a value whose predicate is false, or cannot be evaluated — so a user-gated CHOICE belongs here. e.g. P`record.country == 'cn'` or P`'admin' in current_user.positions`. On an OBJECT field's option it reads the record's OWN columns: the server never reads a related record there, so a read THROUGH a reference field (`record.account.tier`) would fault and every write picking the option would be refused, and `objectstack validate` refuses it — enforce such a restriction with a `validations[]` `script` rule, whose `condition` is read one hop through a reference.").meta({ title: 'Visible When' }),
  /**
   * The lifecycle category of this option (#23809) — one closed vocabulary for
   * every object on the platform:
   *
   * - `open` — a step on the way (New, Contacted, In Progress, Negotiation).
   * - `won`  — the SUCCESSFUL end, for every object: a deal's Closed Won, a
   *   lead's Converted, a task's Done, a case's Resolved.
   * - `lost` — the UNSUCCESSFUL end, for every object: Closed Lost,
   *   Unqualified, Cancelled, Closed Unresolved.
   *
   * Declared once on the option and read by every renderer of the object's
   * `stageField` — the record path, the kanban column order, the "closed"
   * filters, the dashboard won / lost measures — instead of a renderer
   * guessing a terminus from the value's spelling (`closed_won`). The spelling
   * is the one the page layer already ships: `record:path` `stages[].terminal`
   * (`ui/component.zod.ts`) takes `won` / `lost`, and objectui's record path
   * renderer honours it ahead of its spelling heuristic — one fact, one
   * vocabulary from the data layer to the page, no conversion between two.
   *
   * - On a plain single-choice field the key is optional, and an ABSENT kind
   *   reads as `open`. Nothing writes that default in at parse: absent stays
   *   absent, so the stage-field rule can tell "declared open" from "forgot
   *   the key".
   * - On the field an object's `stageField` names, EVERY option must declare
   *   it — `ObjectSchema` refuses the object otherwise, naming the field and
   *   the option. No default there: a default would draw an AI-authored
   *   lifecycle that forgot the key as the same wrong path, only declared.
   * - Only a single-value `select` / `radio` field's options take it (a
   *   lifecycle is one value per record); `FieldSchema` refuses it on any
   *   other field's options. A shared `picklist`'s options take it too — the
   *   same shape, reused verbatim. A form view's option list does not
   *   (`FormSelectOptionSchema`): the lifecycle is the object field's.
   */
  kind: z.enum(['open', 'won', 'lost']).optional().describe("Lifecycle category of this option: 'open' (a step on the way), 'won' (the successful end: a deal's Closed Won, a task's Done, a case's Resolved) or 'lost' (the unsuccessful end: Closed Lost, Cancelled, Unqualified). Absent reads as 'open'. Required on every option of the field an object's `stageField` names. Only on a single-value `select` / `radio` field.").meta({ title: 'Kind' }),
}));

/**
 * Location Coordinates Schema
 * GPS coordinates for location field type
 *
 * @deprecated Never consumed by the runtime, and its key names contradict what
 * the platform actually stores: a `location` value is `{lat, lng}` (see the
 * field-zoo round-trip oracle), not `{latitude, longitude}`. Use
 * `LocationValueSchema` / `valueSchemaFor` from `field-value.zod.ts`
 * (ADR-0104 D1). Removal rides the next spec major.
 */
export const LocationCoordinatesSchema = lazySchema(() => z.object({
  latitude: z.number().min(-90).max(90).describe('Latitude coordinate'),
  longitude: z.number().min(-180).max(180).describe('Longitude coordinate'),
  altitude: z.number().optional().describe('Altitude in meters'),
  accuracy: z.number().optional().describe('Accuracy in meters'),
}));

/**
 * Why `currencyConfig` has no decimal-places key — the one reason, shared by the
 * tombstone for the removed key and the answers for its two natural spellings.
 * `maxDecimals` is no such key: it takes no number, it says what a write with
 * more decimals than the currency's own gets (record 8296609929 on #48129).
 */
const CURRENCY_DECIMAL_PLACES_ARE_THE_CURRENCYS =
  'a currency amount\'s decimal places are its currency\'s CLDR fraction digits (2 for USD, '
  + '0 for JPY, 3 for KWD), which every display face derives from the currency itself, so '
  + 'there is no decimal-places setting to declare. Do not move the number to the '
  + 'field-level `precision`: that key is the amount\'s TOTAL digit count (a DECIMAL(18,2) '
  + 'amount declares `precision: 18`), not its decimal places. To refuse an amount with more '
  + 'decimals than its currency has, declare `currencyConfig.maxDecimals: \'currency\'`.';

/**
 * Prescriptions for the decimal-places spellings this surface refuses.
 *
 * #19992 (ADR-0049 enforce-or-remove, triage direction REMOVE under ruling 乙 on
 * #19910 — 「a currency's decimal places are the currency's, not a setting」):
 * `precision` was a declared, validated key that no renderer or runtime ever
 * read. objectui's `CurrencyField` derives the width from the currency's CLDR
 * fraction digits (read points recorded in `liveness/field.json`, row
 * `currencyConfig`), and no code read the key at all — measured with a lit
 * control (`currencyConfig.currencyMode` IS read) over objectstack
 * `packages/**` + `examples/**`, objectui (the console's tree and `main`) and
 * cloud `main`. Its only reader was
 * its own ISO 4217 contradiction check (#7918), which policed a width nothing
 * applied; that check, the `.overwrite()` that baked a default `2` into parse
 * output (#11423), and the `decimals` / `scale` → `precision` aliases all left
 * with the key. Stored rows and built artifacts carrying the baked `2` are
 * stripped on rehydration by the ADR-0087 conversion
 * `currency-config-precision-removed`.
 *
 * `decimals` and `scale` were never keys here — they were `aliases` pointing an
 * author at `precision`. With the target gone the alias would point at a
 * refusal, so each gets the same answer as the tombstone instead of a bare
 * unknown-key report (the edit-distance fallback reaches neither).
 */
const CURRENCY_CONFIG_DECIMAL_PLACES_GUIDANCE: Readonly<Record<string, string>> = {
  precision:
    '`currencyConfig.precision` was removed in @objectstack/spec 17.5.0 (ADR-0049 enforce-or-remove) '
    + '— no renderer or runtime ever read it: '
    + CURRENCY_DECIMAL_PLACES_ARE_THE_CURRENCYS
    + ' Delete the key. '
    + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  decimals:
    '`currencyConfig.decimals` is not a currency configuration key, and nothing replaces it: '
    + CURRENCY_DECIMAL_PLACES_ARE_THE_CURRENCYS
    + ' Delete the key.',
  scale:
    '`currencyConfig.scale` is not a currency configuration key, and nothing replaces it: '
    + CURRENCY_DECIMAL_PLACES_ARE_THE_CURRENCYS
    + ' Delete the key.',
};

/**
 * [ADR-0144 D2] `currencyMode: 'record'` ⇔ `currencyField`, and no
 * `defaultCurrency` beside it. A `record`-mode amount has no currency until a
 * pointer names the sibling code field; a pointer under `dynamic` / `fixed` is
 * read by nothing, and neither is a `defaultCurrency` under `record` — each is
 * the declared-but-inert shape ADR-0078 keeps out. `record` is new, so no
 * stored row carries the second one (unlike `dynamic`, whose inert code is
 * tolerated for the rows #27157 left behind). One located issue per inert or
 * missing key; what the pointer NAMES is the object's to judge (object.zod.ts).
 */
function refuseRecordModeKeyMismatch(
  config: { currencyMode: 'dynamic' | 'fixed' | 'record'; defaultCurrency?: string; currencyField?: string; homeAmount?: unknown },
  ctx: z.RefinementCtx,
): void {
  // [ADR-0144 D5] `homeAmount` converts a record's own currency into the home
  // currency, so it has a reader only under `record`: a `fixed` amount has one
  // currency for every row and a `dynamic` amount is already in the home
  // currency, so the engine converts neither and the declaration would be inert.
  if (config.currencyMode !== 'record' && config.homeAmount !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['homeAmount'],
      message:
        `\`homeAmount\` is read only under \`currencyMode: 'record'\`, and this config is \`${config.currencyMode}\`: `
        + 'only an amount whose records each carry their own currency is converted into the home currency. '
        + 'Set `currencyMode: \'record\'` with its `currencyField`, or delete `homeAmount`.',
    });
  }
  if (config.currencyMode === 'record' && config.defaultCurrency !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['defaultCurrency'],
      message:
        `\`defaultCurrency\` is not read under \`currencyMode: 'record'\`, where each record names its own currency in `
        + 'the field `currencyField` names: delete `defaultCurrency`, or use `currencyMode: \'fixed\'` if the field has '
        + 'one currency.',
    });
  }
  if (config.currencyMode === 'record' && config.currencyField === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['currencyField'],
      message:
        '`currencyMode: \'record\'` needs `currencyField`: name the field on this object that holds each '
        + 'record\'s ISO 4217 code — a `text` field with `valueDomain: \'iso_4217_currency\'`, conventionally '
        + '`currency_code`; on a `master_detail` child, `PARENT_FIELD.CODE_FIELD` follows the parent\'s code — '
        + 'or use `currencyMode: \'fixed\'` (one currency) or `\'dynamic\'` (the tenant default).',
    });
  } else if (config.currencyMode !== 'record' && config.currencyField !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['currencyField'],
      message:
        `\`currencyField\` is read only under \`currencyMode: 'record'\`, and this config is \`${config.currencyMode}\`: `
        + 'set `currencyMode: \'record\'` if each record carries its own currency, or delete `currencyField`.',
    });
  }
}

/**
 * The refusal a `fixed` currency config without a code meets (#27157, ruling
 * 6464202770 on #27119, Q2 = X). Until this ruling the schema filled the code
 * in with `'CNY'`, so the field silently became a yuan field.
 */
const CURRENCY_CONFIG_FIXED_WITHOUT_CODE =
  '`currencyConfig.currencyMode: \'fixed\'` needs `defaultCurrency`, the field\'s one currency: '
  + 'give its ISO 4217 code (e.g. `defaultCurrency: \'USD\'`), or use `currencyMode: \'dynamic\'` '
  + 'to display amounts in the tenant default currency (the `localization.currency` setting). '
  + 'Since @objectstack/spec 18 nothing fills a code in; it used to be `\'CNY\'`.';

/** The message an empty `homeAmount` pointer meets, naming the pointer and what it must name. */
const homeAmountEmptyPointer = (key: string, names: string): string =>
  `\`homeAmount.${key}\` names a field: an empty name points at nothing — name ${names} on this object.`;

/**
 * The message a missing (or non-string) `homeAmount` pointer meets. ADR-0144
 * D5 requires all three whenever `homeAmount` is declared, and nothing fills
 * one in, so the remedy is to name the field or to drop the declaration.
 */
const homeAmountPointerRequired = (key: string, names: string): (() => string) => () =>
  `\`homeAmount\` needs \`${key}\`, the name of ${names} on this object: the engine has no default for it. `
  + 'Name the field, or delete `homeAmount` if the amount needs no stored home-currency projection.';

/** The spelling of `homeAmount.rateFrom`: two field machine names and one dot. */
const HOME_AMOUNT_RATE_FROM_PATH = /^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/;

/** The message any other spelling of `homeAmount.rateFrom` meets. */
const HOME_AMOUNT_RATE_FROM_SHAPE =
  '`homeAmount.rateFrom` is `LOOKUP.AMOUNT`: a `lookup` field of this object, one dot, and the amount on the record it '
  + 'names whose stored exchange rate this amount takes over (e.g. `rateFrom: \'reverses.amount\'`). It names one hop. '
  + 'Delete `rateFrom` if every record converts at the rate of its own `rateDate`.';

/**
 * [ADR-0144 D5] `homeAmount` — a `record`-mode amount's stored home-currency
 * projection, declared by three pointers into the same object. At write the
 * engine converts the amount at the rate of the record's document date and
 * stores the result in `field` and the rate it used in `rateField` (ruling
 * 6465431966 D1: "STORED with the rate used"). Every pointer is required: D8
 * rule 2 lets every currency-related field exist only as an author-declared
 * field referenced by pointer, so the engine has no default to fall back on —
 * no injected column, no fixed name, and no `created_at` as the document
 * date. The names `rateDate` / `rateField` are this card's spelling (ADR-0144
 * Open item 1); the ADR corrects the drafted optional `rateField?` to required.
 *
 * `rateFrom` is the one optional pointer, for a record that reverses or
 * corrects another: while its lookup is filled, the amount takes the rate the
 * named record stored instead of its own document date's, so the two stored
 * home amounts cancel. It adds a source of the rate, never a value: the engine
 * still writes both fields. Its spelling is judged here; what the first segment
 * names is the object's to judge, and the second the stack's and the engine
 * registry's (`homeAmountRateFromLookupError` and
 * `homeAmountRateFromAmountError`, record-currency-path.ts).
 *
 * This shape sees only names. What each one names — a `dynamic`-mode stored
 * `currency` field, a `date` / `datetime` field, a `number` field, the home
 * and rate fields `readonly` — is the object's to judge
 * (`refuseDishonestHomeAmount`, object.zod.ts), because only the object holds
 * the field map. Nothing reads the declaration until the engine's write-time
 * projection ships: the key ships in the same release as that engine (ADR-0144
 * D9, release R2).
 */
const HomeAmountSchema = strictObject({
  surface: "this amount's `homeAmount` declaration",
  history:
    'This shape was closed from the day it was declared — an unknown key here was never accepted, so a '
    + 'misspelled pointer cannot parse and leave the home amount, its date or its rate unwritten.',
  aliases: {
    homeField: 'field', target: 'field', amountField: 'field',
    date: 'rateDate', dateField: 'rateDate', documentDate: 'rateDate',
    rate: 'rateField', exchangeRate: 'rateField', rateUsed: 'rateField',
    rateSource: 'rateFrom', rateOf: 'rateFrom', copyRateFrom: 'rateFrom', inheritRateFrom: 'rateFrom', rateFromField: 'rateFrom',
  },
}, {
  field: z.string({ error: homeAmountPointerRequired('field', 'the `dynamic`-mode `currency` field that stores the home amount') }).min(1, homeAmountEmptyPointer('field', 'the `dynamic`-mode `currency` field that stores the home amount'))
    .describe('The field on the same object that stores the amount converted into the home currency: a stored `currency` field in `dynamic` mode (it displays in `localization.currency`, so metadata never names the home currency), declaring `readonly: true` — only the engine writes it. Conventionally `AMOUNT_home`.'),
  rateDate: z.string({ error: homeAmountPointerRequired('rateDate', 'the `date` / `datetime` field whose value picks the rate') }).min(1, homeAmountEmptyPointer('rateDate', 'the `date` / `datetime` field whose value picks the rate'))
    .describe('The field on the same object holding the record\'s document date, whose value picks the exchange rate: a `date` or `datetime` field. Required, with no default — the engine never guesses the date (not `created_at`).'),
  rateField: z.string({ error: homeAmountPointerRequired('rateField', 'the `number` field that stores the rate used') }).min(1, homeAmountEmptyPointer('rateField', 'the `number` field that stores the rate used'))
    .describe('The field on the same object that stores the exchange rate the conversion used: a `number` field declaring `readonly: true` — only the engine writes it. Required: the home amount is stored with the rate used. Conventionally `AMOUNT_rate`.'),
  rateFrom: z.string({ error: HOME_AMOUNT_RATE_FROM_SHAPE }).regex(HOME_AMOUNT_RATE_FROM_PATH, HOME_AMOUNT_RATE_FROM_SHAPE).optional()
    .describe('Optional, for a record that reverses or corrects another: `LOOKUP.AMOUNT`, a single-value `lookup` field of this object declaring `deleteBehavior: \'restrict\'`, one dot, and the `record`-mode amount with its own `homeAmount` on the object it references. While the lookup is filled, the amount converts at the rate that record\'s amount stored (`rateDate` is not read, and no exchange rate has to exist), so the two home amounts cancel; while it is empty, at the rate of `rateDate`.'),
});

/** `fixed` ⇒ an authored `defaultCurrency`; `dynamic` reads none, so it needs none. */
function refuseFixedCurrencyWithoutCode(
  config: { currencyMode: 'dynamic' | 'fixed' | 'record'; defaultCurrency?: string },
  ctx: z.RefinementCtx,
): void {
  if (config.currencyMode === 'fixed' && config.defaultCurrency === undefined) {
    ctx.addIssue({ code: 'custom', path: ['defaultCurrency'], message: CURRENCY_CONFIG_FIXED_WITHOUT_CODE });
  }
}

/**
 * Does a roll-up with this `summaryOperations.function` read a child field?
 *
 * `count` counts the matching child rows and reads no field, so it needs no
 * `summaryOperations.field`; `sum`, `min`, `max` and `avg` aggregate one, so
 * they do. This is the ONE place that rule is written: the schema's refusal
 * below and Studio's roll-up editor (which hides the child-field control for
 * `count`) both read it. An unset function answers `true`, so an editor still
 * offers the control before a function is picked.
 */
export function summaryFunctionReadsField(fn: string | undefined): boolean {
  return fn !== 'count';
}

/** The refusal a non-`count` roll-up without `summaryOperations.field` meets, naming its function. */
const summaryWithoutFieldMessage = (fn: string): string =>
  `\`summaryOperations.function: '${fn}'\` needs \`summaryOperations.field\`, the child field the ${fn} `
  + 'aggregates: name it (e.g. `field: \'amount\'`), or use `function: \'count\'`, which counts the '
  + 'child rows and reads no field.';

/** `sum`/`min`/`max`/`avg` ⇒ an authored `field`; `count` reads none, so it needs none. */
function refuseSummaryWithoutField(
  ops: { function: string; field?: string },
  ctx: z.RefinementCtx,
): void {
  if (summaryFunctionReadsField(ops.function) && ops.field === undefined) {
    ctx.addIssue({ code: 'custom', path: ['field'], message: summaryWithoutFieldMessage(ops.function) });
  }
}

/**
 * Currency Configuration Schema
 * Configuration for currency field type supporting multi-currency — and, in the
 * same shape, for a `formula` field whose `returnType` is `currency` (#22727).
 *
 * A `summary` field spells its currency in the same shape (ADR-0144 D6,
 * amended 2026-11-09 by #31743, ruling A: "A `summary` rolled up through that
 * same master_detail is single-currency by construction, and is admitted in
 * the parent's currency."). The roll-up lives on the parent, and the parent's
 * code field is its sibling, so it declares `currencyMode: 'record'` with a
 * one-segment `currencyField` naming that code field: the declaration a
 * sibling-code amount already makes, so a reader that resolves a record-mode
 * amount resolves the roll-up the same way and no key is added. Whether the
 * child amount it rolls up follows that very code through that very
 * `master_detail` is a question about two objects, answered where both are
 * held, never by this one-config shape. A roll-up of an amount in the home
 * currency (a child `currency` field in `dynamic` mode, a stored home amount
 * included) declares `currencyMode: 'dynamic'` with no `defaultCurrency`: a
 * `dynamic` amount is in the organization's home currency (ADR-0144 D8 rule 5,
 * `localization.currency`), so its total is too, and the Console draws it in
 * that currency without metadata naming it (#33659; widened to every `dynamic`
 * child amount by seat ruling record 7000258793). So does a roll-up of a child
 * `sum` / `min` / `max` / `avg` summary that itself declares `dynamic` (#39070,
 * seat word 7606566574): that summary's own roll-up is judged the same way, so
 * an acyclic chain of them totals amounts in the home currency, and a chain that
 * returns to itself is refused.
 * Outside those two roll-ups a `summary` may declare only `fixed` (read by the
 * analytics layer); a `count` roll-up, every other `dynamic` config and every
 * other `record` roll-up are refused at the object door
 * (`refuseUnadmittedSummaryCurrency`) and in `defineStack`'s cross-reference
 * pass (`collectRecordCurrencyPathErrors`).
 *
 * Note: Currency codes are validated by length only (3 characters) to support:
 * - Standard ISO 4217 codes (USD, EUR, CNY, etc.)
 * - Cryptocurrency codes (BTC, ETH, etc.)
 * - Custom business-specific codes
 * Stricter validation can be implemented at the application layer based on business requirements.
 *
 * There is no decimal-places key: a currency's decimal places are its CLDR
 * fraction digits (see {@link CURRENCY_CONFIG_DECIMAL_PLACES_GUIDANCE} for the
 * removed `precision`).
 *
 * `defaultCurrency` has no default (#27157, ruling 6464202770 on #27119, Q2 =
 * X: an amount whose currency is not known takes the tenant default, and
 * nothing guesses). It used to be `.default('CNY')`, so a `fixed` config with
 * no code became a yuan field without anyone writing yuan, and every
 * `dynamic` config's parse output carried a `'CNY'` its readers had to know to
 * ignore — a default the #9689 principle forbids materializing. A `fixed`
 * config now needs its code ({@link CURRENCY_CONFIG_FIXED_WITHOUT_CODE}); a
 * `dynamic` one parses to output with no `defaultCurrency` unless one was
 * written. Stored rows and built artifacts that carry the baked `'CNY'` on a
 * `dynamic` config are stripped on rehydration by the ADR-0087 conversion
 * `currency-config-dynamic-default-currency-removed`. A `fixed` config is never
 * converted: one with a code keeps it, and a stored row saved without one (rows
 * are kept as authored) loads with diagnostics and is refused at its next save.
 */
export const CurrencyConfigSchema = lazySchema(() => strictObject({
  surface: 'this currency configuration',
  history: FIELD_HISTORY,
  aliases: { mode: 'currencyMode', currency: 'defaultCurrency', code: 'defaultCurrency', isoCode: 'defaultCurrency' },
  guidance: CURRENCY_CONFIG_DECIMAL_PLACES_GUIDANCE,
}, {
  currencyMode: z.enum(['dynamic', 'fixed', 'record']).default('dynamic').describe('Currency mode. `fixed`: the field has one currency, `defaultCurrency`. `dynamic` (the default): the field has no currency of its own — amounts display in the tenant default currency (the `localization.currency` setting; a plain number when none is set) and `defaultCurrency` is not read. `record`: each record has its own currency, the ISO 4217 code stored in the field `currencyField` names — a sibling field, or on a `master_detail` child the parent\'s code field, which the child then follows; `defaultCurrency` is refused. The value is a bare number in every mode (ADR-0104 D1).'),
  defaultCurrency: z.string().length(3).optional().describe('The currency code (ISO 4217, e.g. USD, CNY, EUR) of a `fixed`-mode field: its one currency, required under `fixed`. Not read under `dynamic` (the default), where amounts display in the tenant default currency, and refused under `record`, where each record names its own.'),
  // ADR-0144 D2 — the pointer of a `record`-mode amount. Optional at the key
  // level and never empty; `refuseRecordModeKeyMismatch` below makes it
  // required under `record` and refuses it under the other two modes, and the
  // object's `superRefine` (`refuseDishonestRecordCurrencyField`,
  // object.zod.ts) checks what it names, because only the object holds the
  // sibling field map. Amended 2026-11-09 (#31743, ruling A): a two-segment
  // path `PARENT_FIELD.CODE_FIELD` follows the parent's code; the object door
  // judges its spelling too (`refuseDishonestRecordCurrencyPath`), so this
  // one-config shape, a standalone field and an extension's field parse a
  // dotted pointer exactly as they did before the amendment.
  currencyField: z.string().min(1, '`currencyField` names a field: an empty name points at nothing — name the field on this object that holds each record\'s ISO 4217 code, conventionally `currency_code`.').optional().describe('`record` mode only, and required there: the name of the field on the same object that holds each record\'s currency — a `text` field declaring `valueDomain: \'iso_4217_currency\'` (conventionally `currency_code`). On a `master_detail` child it may instead be a two-segment path, `PARENT_FIELD.CODE_FIELD`: a `master_detail` field of this object (never a `lookup`), one dot, and that code field on the parent it references, so the child follows its parent\'s currency and stores no code of its own (ADR-0144 D2, amended). Refused under `dynamic` and `fixed`, and never empty.'),
  // ADR-0144 D5 — the stored home-currency projection, declared by pointer.
  // Optional; `refuseRecordModeKeyMismatch` below refuses it outside `record`,
  // and the object's `superRefine` (`refuseDishonestHomeAmount`,
  // object.zod.ts) checks what its three pointers name.
  homeAmount: HomeAmountSchema.optional().describe('`record` mode only, optional: where the engine stores this amount converted into the organization\'s home currency (the `localization.currency` setting) at write, at the rate of the record\'s document date, and the rate it used. `field` names a `dynamic`-mode `currency` field, `rateDate` a `date` / `datetime` field and `rateField` a `number` field, all on the same object; these three are required, and the home and rate fields declare `readonly: true` because only the engine writes them. Optional `rateFrom` lets a record that reverses or corrects another take over that record\'s stored rate. Consolidated totals aggregate the home field. Refused under `dynamic` and `fixed`.'),
  // #48129 (record 8296609929) — what a write with more decimals than the
  // currency's own gets. It changes rulings 5791803339 and 5805782503 (a
  // currency write's decimals are unconstrained) for a field declaring
  // `'currency'` only: absent, they stand. No default, so a form that treats
  // an undeclared field its own way can still tell it from `'any'`. A word and
  // never a number: the limit is the currency's, and a record-mode field has
  // as many limits as currencies. `FieldSchema`
  // refuses it where the engine stores no amount a caller sent.
  maxDecimals: z.enum(['currency', 'any']).optional().describe('What happens to an amount with more decimals than its currency has (CLDR fraction digits: 2 for USD, 0 for JPY, 3 for KWD). `currency`: the write is refused (`VALIDATION_FAILED`, `max_scale` on the field), never rounded, and so is a write that changes only the currency of a stored amount the new currency cannot hold; an amount that stays as it is stored, in its currency, passes, and with no currency known, or one CLDR does not list, there is no limit. `any`: more decimals are meant, and stored as sent, e.g. a unit price of 0.0125 USD. Absent: the server stores the amount as sent. Only on a `currency` field without an `expression`; a `readonly` field is not judged.'),
  // #19992 — no `.overwrite()` here any more: the #7918 ISO 4217 contradiction
  // check and the #11423 default-materializing `.overwrite()` both existed only
  // for the removed `precision` key (see CURRENCY_CONFIG_DECIMAL_PLACES_GUIDANCE
  // above). #27157 — `fixed` ⇒ a code; ADR-0144 D2 — `record` ⇔ a pointer and
  // no code; ADR-0144 D5 — `homeAmount` under `record` only; all below. Parse
  // output is `{ currencyMode }` plus the `defaultCurrency`, `currencyField`,
  // `homeAmount` and `maxDecimals` the author wrote.
}).superRefine(refuseFixedCurrencyWithoutCode).superRefine(refuseRecordModeKeyMismatch));

/**
 * Address Schema — structured address for the `address` field type.
 *
 * DECLARED in `./field-value.zod` since #7127 (it IS the enforced address
 * VALUE contract, ADR-0104 D1) and re-exported here for compatibility. The
 * move is what lets THIS file import the value-contract module for its
 * `defaultValue` gate without closing a runtime ESM cycle: `field-value.zod`
 * dereferenced `AddressSchema` at module-eval time, and that top-level read
 * was the one runtime edge back into this file (its remaining `FieldType`
 * import is type-only, erased at runtime).
 */
export { AddressSchema };

/** One member of a field's `requiredParts`: a part of {@link AddressSchema} that the address form has an input for. */
const addressRequiredPartSchema = () => AddressSchema.keyof().exclude(['countryCode', 'formatted'], {
  error: (iss) => {
    const offered = "Write one of `street`, `city`, `state`, `postalCode`, `country`.";
    return iss.input === 'countryCode' || iss.input === 'formatted'
      ? `\`${iss.input}\` cannot be a required part: the address form has no input for it, so nobody could save the form. ${offered}`
      : `${JSON.stringify(iss.input)} is not a part of an address that can be required. ${offered}`;
  },
});

/**
 * Field Schema - Best Practice Enterprise Pattern
 */
/**
 * Field Definition Schema
 * Defines the properties, type, and behavior of a single field (column) on an object.
 * 
 * @example Lookup Field
 * {
 *   name: "account_id",
 *   label: "Account",
 *   type: "lookup",
 *   reference: "accounts",
 *   required: true
 * }
 * 
 * @example Select Field
 * {
 *   name: "status",
 *   label: "Status",
 *   type: "select",
 *   options: [
 *     { label: "Open", value: "open" },
 *     { label: "Closed", value: "closed" }
 *   ],
 *   defaultValue: "open"
 * }
 */
/**
 * Prescriptive rejection for a mis-spelled `unique` scope (ADR-0120
 * §Terminology) **on the FIELD surface**: the error must carry the vocabulary
 * and, for the two predictable near-misses (`'tenant'`, `'org'`), name
 * `'organization'` explicitly — a typo must be a loud, fixable parse error,
 * never a silent scope change. Declared before `UniqueScopeSchema` because
 * `OS_EAGER_SCHEMAS=1` evaluates the factory at module load (TDZ).
 *
 * ⚠️ **Field-surface only — the parenthetical below is FALSE on a declared
 * index, and that is why this map is not shared.** "`'organization'` … the
 * explicit spelling of true" holds here (`FieldSchema.unique`), where bare
 * `true` resolves per-organization. On `IndexSchema.unique` bare `true` was the
 * positional spelling of `'global'` (the #4986 trap) and is REFUSED since
 * protocol 18 (#5082) — so a shared message read at the one moment an author
 * is looking for the accepted spelling prescribed a value that CHANGES
 * materialization on an index that may already exist, which is the
 * unannounced reinterpretation the #8323 ruling (maintainer, 2026-08-13)
 * exists to prevent. `object.zod.ts` therefore carries its own sibling map,
 * `declaredIndexUniqueScopeError`, pinned against this one on accept/reject by
 * `unique-scope-message.test.ts`: the index surface accepts this vocabulary
 * minus bare `true`, and nothing else may differ. Keep the two vocabularies in
 * step; only the parentheticals and the bare-`true` row may differ.
 *
 * ⚠️ **One of the two hand-written `$ZodErrorMap`s in `packages/spec`, and the
 * pair stays a pair.** This docblock used to say "pattern of
 * `strictCapabilitiesError`"; #6805 folded that sibling into the shared
 * `strictObject` template and the pointer would have gone stale, so it is
 * replaced by the reason this map is NOT following it. The fold's channel is
 * `unrecognized_keys` — an unknown KEY, answered from a per-key `guidance`
 * table. This map answers `invalid_union`, a VALUE-level verdict on a key the
 * schema declares, which `strictObject` does not address at any level. Folding
 * it would be a category error, and `alias-integrity.test.ts`'s class pin
 * (`NO module outside the shared helpers writes its own unrecognized_keys
 * map`) is scoped by `issue.code` precisely so this site is out of class by
 * measurement rather than by an exemption — that pin reads this file as a live
 * control, and the index-surface sibling is out of class by the same
 * measurement rather than by an added exemption.
 */
const uniqueScopeError: z.core.$ZodErrorMap = (issue) => {
  if (issue.code !== 'invalid_union') return undefined;
  const input = (issue as { input?: unknown }).input;
  const spelled = typeof input === 'string' ? `'${input}'` : String(input);
  const nearMiss =
    input === 'tenant' || input === 'org'
      ? ` ${spelled} is not accepted and is not an alias — the per-organization scope is spelled 'organization' (ADR-0120: "tenant" is overloaded across deployment topologies, and the platform spells the word out).`
      : '';
  return (
    `Invalid unique scope ${spelled}. Allowed: true/false, 'organization' ` +
    `(one holder per organization — the explicit spelling of true), 'company' ` +
    `(one holder per company, by the company the record itself names), or 'global' ` +
    `(one holder across the whole installation).${nearMiss}`
  );
};

/**
 * Uniqueness scope for a `unique` constraint (#3696, ADR-0120 D1).
 *
 * The vocabulary is `boolean | 'global' | 'organization' | 'company'` — the
 * scope of a unique constraint is *said*, never inferred from where the
 * declaration sits.
 *
 * `unique: true` on an organization-scoped object materializes as a COMPOSITE
 * unique index `(organization key part, field)` — "unique within the
 * organization" — matching how every other tenant-aware subsystem already
 * behaves (reads are RLS-filtered, writes stamp the tenant column, and the
 * autonumber sequence table is keyed by `(object, tenant_id, field, scope)` so
 * each organization counts from 1). A single-column global index contradicted
 * that: two organizations each issuing `PROD-00001` collided on an index
 * neither of them could see, and the resulting UNIQUE violation doubled as a
 * cross-tenant existence oracle (a rejected insert told org B that *somebody
 * else* holds the value).
 *
 * `unique: 'organization'` is the EXPLICIT spelling of that same
 * per-organization scope (ADR-0120 D1) — a synonym of `true` at field level,
 * with identical materialization. Non-normative guidance: official examples,
 * scaffolding, and generators emit `'organization'` in new code so intent is
 * legible without knowing the positional default; bare `true` stays valid
 * indefinitely (it has exactly one documented meaning here and no trap).
 *
 * `unique: 'global'` opts into installation-wide uniqueness for the genuinely
 * platform-wide identifiers where it is correct: an external provider id
 * (`stripe_customer_id`), a DNS hostname, a globally reserved slug, a device
 * identity. Global uniqueness is the special case and has to say so.
 *
 * `unique: 'company'` is one holder per company, by the company the RECORD
 * names in the platform's column `owning_company_id`, never by the writer's
 * (ADR-0120, the note of 2026-12-27 under D1). It is for a number each
 * company's own system issues: two ERPs of one organization that each issue
 * INV-001. The key is `(organization_id, COALESCE(owning_company_id,
 * '__none__'), field)`, so records without a company are one group, and an
 * organization without companies gets what `'organization'` gives. A name, an
 * email address or a tax number belongs to the whole organization and stays
 * `'organization'`. It is refused on an object without that column
 * ({@link companyUniqueWithoutCompany}), because the company part never
 * degrades to another scope.
 *
 * NULL-safety of the per-organization scope (ADR-0120 D3, #5030): SQL UNIQUE
 * is NULL-distinct, so a raw-column composite `(organization_id, field)`
 * enforces nothing between rows whose `organization_id` is NULL — and under
 * 17.x a single-organization stack wrote every row that way. The organization
 * key part therefore materializes NULL-safe as
 * `COALESCE(organization_id, '__global__')` (driver-side, #5030): NULL-org
 * rows collapse into one bucket, unique among themselves; non-NULL rows are
 * untouched. Since ADR-0131 D9 every write on a tenant-column object carries
 * its organization or is refused wherever the organization object is
 * registered, so there a NULL-org row is residue an earlier release wrote,
 * never a new one. On an object with no tenant column at all
 * (`tenancy.enabled: false`) both per-organization spellings degrade to the
 * listed column alone.
 *
 * Rejected words (ADR-0120 §Terminology): `'tenant'` and `'org'` are not
 * accepted and are NOT aliases — "tenant" is overloaded across deployment
 * topologies and the platform spells the noun out (`organization_id`). The
 * parse error names `'organization'` so the fix ships inside the rejection.
 *
 * ⚠️ **This schema is the FIELD surface's.** The vocabulary above is shared
 * with `IndexSchema.unique`, but the *meaning of bare `true`* is not: on a
 * declared index it was the positional spelling of `'global'`, not of
 * `'organization'` (the #4986 trap), and since protocol 18 (#5082) the index
 * surface REFUSES it. The index surface therefore declares its own union with
 * its own rejection text in `object.zod.ts` — this vocabulary minus bare
 * `true`, and otherwise accepting and rejecting exactly what this one does,
 * pinned by `unique-scope-message.test.ts`. Widening or narrowing the member
 * list here is a change to BOTH surfaces: make it in both places or the pin
 * fails.
 */
export const UniqueScopeSchema = lazySchema(() =>
  z.union([z.boolean(), z.literal('global'), z.literal('organization'), z.literal('company')], {
    error: uniqueScopeError,
  }),
);

/** @see UniqueScopeSchema */
export type UniqueScope = boolean | 'global' | 'organization' | 'company';

/**
 * Does this `unique` declaration ask for platform-wide (cross-tenant)
 * uniqueness? Single source of truth for every driver that materializes a
 * unique constraint (SQL DDL, Mongo index sync) so they cannot drift.
 */
export function isGlobalUnique(unique: unknown): boolean {
  return unique === 'global';
}

/**
 * Does this `unique` declaration ask for a unique constraint at all?
 * `true`, `'global'`, `'organization'` and `'company'` do; `false`/absent do
 * not. A word counts from the moment it exists (ADR-0120 D1): a scope the
 * vocabulary accepts but no driver reads would be declarable-but-inert, the
 * exact ADR-0078 class this vocabulary closes.
 */
export function isUniqueDeclared(unique: unknown): boolean {
  return unique === true || unique === 'global' || unique === 'organization' || unique === 'company';
}

/**
 * Is a value of this `unique` held once per COMPANY (ADR-0120, the note of
 * 2026-12-27 under D1)? The same answer on a field and on a declared index:
 * the driver puts the record's `owning_company_id` in the key, NULL-safe.
 *
 * ⚠️ A reader that asks "does this value name one record?" must ask this too:
 * under `'company'` the value alone names one record per company.
 */
export function isCompanyUnique(unique: unknown): boolean {
  return unique === 'company';
}

/**
 * Is this the EXPLICIT `'organization'` spelling (ADR-0120 D1)?
 *
 * Deliberately narrow — it detects the word, not the scope. At field level,
 * bare `true` also means per-organization (the positional default), so a field
 * consumer asks `u === true || isOrganizationUnique(u)`. This helper exists for the DECLARED-index
 * side, where the two spellings differ: `'organization'` asks the driver to
 * prepend the NULL-safe organization key part at registration, while
 * `'global'` stays verbatim (bare `true`, its positional spelling, is refused
 * on a declared index since protocol 18, and stored metadata converts it to
 * `'global'`). Single source of truth so SQL and Mongo index sync cannot drift
 * on the distinction.
 */
export function isOrganizationUnique(unique: unknown): boolean {
  return unique === 'organization';
}

/**
 * Why this shape refuses an unknown key — the `history` its refusals carry.
 * The shape is new, so no stored row ever carried another key here.
 */
const UNIT_CONFIG_HISTORY =
  'This shape was closed from the day it was declared — an unknown key here was never accepted, so a '
  + 'misspelled unit or pointer cannot parse and leave a quantity in no unit.';

/**
 * The codes a `fixed` unit may name: the own keys of the standard unit table
 * (ADR-0158 U1), in exact uppercase. The same set {@link standardUnitOf}
 * answers, so the build-time check and the write-time check cannot drift into
 * two opinions (`field-unit-config.test.ts` pins the equality).
 */
const STANDARD_UNIT_CODE_LIST = Object.keys(STANDARD_UNITS) as [string, ...string[]];

/** The refusal of a `fixed` config with no `unit`, or with a code the standard table does not hold. */
function fixedUnitMessage(input: unknown): string {
  if (input === undefined) {
    return '`unitMode: \'fixed\'` needs `unit`, the field\'s one unit: a standard UN/ECE Recommendation 20 code '
      + 'in exact uppercase (e.g. `unit: \'KGM\'`). Use `unitMode: \'record\'` with `unitField` when each '
      + 'record names its own unit.';
  }
  const shown = typeof input === 'string' ? `'${input}'` : JSON.stringify(input) ?? String(input);
  if (typeof input === 'string' && input !== input.toUpperCase().trim() && standardUnitOf(input.toUpperCase().trim())) {
    return `\`unit: ${shown}\` is not a unit code: codes are exact uppercase with no spaces. `
      + `Write \`unit: '${input.toUpperCase().trim()}'\`.`;
  }
  if (input === 'C62' || input === 'EA') {
    return `\`unit: ${shown}\` is not a standard unit: the piece is \`H87\`, and its near-synonyms \`C62\` and \`EA\` `
      + 'are not admitted (ADR-0158 U2). Write `unit: \'H87\'`.';
  }
  return `\`unit: ${shown}\` is not a standard unit code. A \`fixed\` unit is checked against the standard unit table `
    + '(`STANDARD_UNITS` in `@objectstack/spec/data`), for example `KGM`, `MTR`, `LTR`, `HUR`, `H87` or `XBX`; '
    + 'an organization\'s own unit cannot be a field\'s fixed unit. Use `unitMode: \'record\'` with `unitField` when '
    + 'each record names its unit, an organization unit included.';
}

/** The refusal of a `record` config with no pointer, or an empty one. */
const UNIT_FIELD_REQUIRED =
  '`unitMode: \'record\'` needs `unitField`: name the `text` field on this object that holds each record\'s unit '
  + 'code, conventionally `unit_code`. Use `unitMode: \'fixed\'` with `unit` when the field has one unit.';
const UNIT_FIELD_EMPTY =
  '`unitField` names a field: an empty name points at nothing — name the `text` field on this object that holds '
  + 'each record\'s unit code, conventionally `unit_code`.';

/** One closed dimension restriction (ADR-0158 U4: "An optional dimension restriction is allowed"). */
const unitDimensionSchema = () => z.enum(UNIT_DIMENSIONS, {
  error: (iss) =>
    `\`unitDimension: ${JSON.stringify(iss.input)}\` is not a unit dimension: write one of `
    + `${UNIT_DIMENSIONS.map((d) => `\`${d}\``).join(', ')}.`,
});

/** The guidance every variant gives the key that belongs to another mode. */
const UNIT_FIELD_OFF_MODE =
  '`unitField` is read only under `unitMode: \'record\'`, where it names the sibling `text` field holding each '
  + 'record\'s unit code: set `unitMode: \'record\'`, or delete `unitField`.';
const UNIT_OFF_MODE =
  '`unit` is read only under `unitMode: \'fixed\'`, where it is the field\'s one standard unit: under '
  + '`\'record\'` each record names its own unit in the field `unitField` names, and a `\'code\'` field holds the '
  + 'code itself. Delete `unit`, or use `unitMode: \'fixed\'`.';
const BASE_QUANTITY_OFF_MODE =
  '`baseQuantity` is read only under `unitMode: \'record\'`: only a quantity whose records each name their own unit '
  + 'is converted at write. Set `unitMode: \'record\'` with its `unitField`, or delete `baseQuantity`.';

/**
 * [ADR-0158 U4, L3] A `fixed` quantity: one standard unit for every record,
 * written in metadata and checked at build against the standard table (U1).
 * No `unitDimension`: the standard table already gives the code its dimension.
 */
const FixedUnitConfigSchema = strictObject({
  surface: 'this fixed-unit configuration',
  history: UNIT_CONFIG_HISTORY,
  aliases: { mode: 'unitMode', defaultUnit: 'unit', unitCode: 'unit', code: 'unit', uom: 'unit' },
  guidance: {
    unitField: UNIT_FIELD_OFF_MODE,
    baseQuantity: BASE_QUANTITY_OFF_MODE,
    unitDimension:
      '`unitDimension` is not read under `unitMode: \'fixed\'`: the standard unit table already gives `unit` its '
      + 'dimension (`KGM` is a mass). Delete `unitDimension`.',
  },
}, {
  unitMode: z.literal('fixed').describe('`fixed`: the field has one unit, `unit`, a standard code checked at build.'),
  unit: z.enum(STANDARD_UNIT_CODE_LIST, { error: (iss) => fixedUnitMessage(iss.input) })
    .describe('The field\'s one unit: a standard UN/ECE Recommendation 20 code from `STANDARD_UNITS`, in exact uppercase (e.g. `KGM`, `MTR`, `H87`). Required under `fixed`; checked at build, so an unknown or lowercase code never parses.'),
});

/**
 * [ADR-0158 U4, L3] A `record` quantity: each record names its own unit in a
 * sibling `text` field, the code stored in exact uppercase and never an id.
 * What the pointer names is the object's to judge (object.zod.ts), because
 * only the object holds the field map; a two-segment pointer through a
 * `master_detail` is refused there (L3: reserved, not admitted).
 */
const RecordUnitConfigSchema = strictObject({
  surface: 'this record-unit configuration',
  history: UNIT_CONFIG_HISTORY,
  aliases: { mode: 'unitMode', field: 'unitField', codeField: 'unitField', dimension: 'unitDimension' },
  guidance: { unit: UNIT_OFF_MODE },
}, {
  unitMode: z.literal('record').describe('`record`: each record names its own unit, in the field `unitField` names.'),
  unitField: z.string({ error: UNIT_FIELD_REQUIRED }).min(1, UNIT_FIELD_EMPTY)
    .describe('The name of the `text` field on the same object that holds each record\'s unit code, in exact uppercase (conventionally `unit_code`; the name is a convention, never a contract). One segment: a unit cannot follow a parent through `master_detail` yet. Required under `record`.'),
  unitDimension: unitDimensionSchema().optional()
    .describe('Optional restriction: the dimension every record\'s unit must have (`mass`, `length`, `area`, `volume`, `time`, `count` or `package`). A write naming a unit of another dimension is refused. Absent: any dimension.'),
  // [ADR-0158 U7 R2] Declared in `base-quantity.ts`; what its pointers name is the object's to judge.
  baseQuantity: BaseQuantitySchema.optional()
    .describe('Optional: store this quantity converted into its base unit when it is written (1.5 boxes of 200 pieces as 300 pieces), together with the factor used. Names fields of the same object: `field` for the result, `factorUsedField` for the factor, and `factorField` where the app supplies its own factor.'),
});

/**
 * [ADR-0158 Open item 8, ruled A: 「可以单独声明」] A `text` field that holds a
 * unit code with no quantity beside it — a material's base unit, a pack
 * table's unit column — declares itself a unit field. The write path judges it
 * as it judges a `record` quantity's unit field (U5); the picker and the
 * backfill reach it. A unit marker, not a fourth value domain (U1 keeps
 * `ValueDomainSchema` at three members): the membership it asks is
 * asynchronous and reads the organization's `sys_unit` rows, which no pure
 * value-domain predicate can.
 *
 * Only on a field no quantity points at: a field a `record` quantity's
 * `unitField` names is declared by that pointer (L3, "the pointer is the
 * declaration"), and the object door refuses a second declaration on it.
 */
const CodeUnitConfigSchema = strictObject({
  surface: 'this unit-code field configuration',
  history: UNIT_CONFIG_HISTORY,
  aliases: { mode: 'unitMode', dimension: 'unitDimension' },
  guidance: {
    unit: UNIT_OFF_MODE,
    baseQuantity: BASE_QUANTITY_OFF_MODE,
    unitField:
      '`unitField` is not read under `unitMode: \'code\'`: this field holds the unit code itself and points at '
      + 'nothing. Delete `unitField`.',
  },
}, {
  unitMode: z.literal('code').describe('`code`: this `text` field holds a unit code itself, with no quantity beside it.'),
  unitDimension: unitDimensionSchema().optional()
    .describe('Optional restriction: the dimension every unit this field holds must have. A write naming a unit of another dimension is refused. Absent: any dimension.'),
});

/** The refusal of a `unitConfig` whose `unitMode` is missing or not one of the three. */
function unitModeMessage(input: unknown): string {
  const config = input !== null && typeof input === 'object' ? input as Record<string, unknown> : undefined;
  if (config && config.unitMode === undefined && 'mode' in config) {
    return '`mode` is spelled `unitMode` in a unit configuration: write `unitMode: \'fixed\'`, `\'record\'` or `\'code\'`.';
  }
  const head = config?.unitMode === undefined
    ? '`unitConfig` needs `unitMode`, and it has no default: the platform never guesses a unit.'
    : `\`unitMode: ${JSON.stringify(config.unitMode)}\` is not a unit mode.`;
  return `${head} On a \`number\` field write \`'fixed'\` (one standard unit, \`unit\`) or \`'record'\` (each `
    + 'record\'s code in the `text` field `unitField` names); on a `text` field that holds a unit code itself, '
    + 'write `\'code\'`.';
}

/**
 * Unit Configuration Schema — the unit of a quantity, or the declaration of a
 * unit code field (ADR-0158 U4, settled under its L3; Open item 8 ruled A).
 *
 * The keys mirror `currencyConfig` (ADR-0144): `unitConfig`, `unitMode` and
 * `unitField` are `currencyConfig`, `currencyMode` and `currencyField`, and
 * `fixed` / `record` mean what they mean there. The value of a quantity stays
 * a bare number (ADR-0104 D1); a record stores a unit CODE, never an id, in
 * exact uppercase (U4). Three modes, one per variant, each a closed shape:
 *
 * - `fixed` (on `number`): `unit`, a standard code (U1), checked at build.
 * - `record` (on `number`): `unitField`, the sibling `text` field holding each
 *   record's code, an optional `unitDimension`, and an optional `baseQuantity`
 *   (U7 R2: the quantity converted into its base unit at write).
 * - `code` (on `text`): this field holds a unit code itself (Open item 8), with
 *   an optional `unitDimension`.
 *
 * Where it diverges from `currencyConfig`, and why:
 *
 * - `unitMode` is REQUIRED with no default. `currencyMode` defaults to
 *   `dynamic` because an absent config already means the tenant currency; no
 *   tenant unit exists, and the platform does not guess one (L3).
 * - `unit`, not `defaultUnit`: under `fixed` it is the field's one unit, never a
 *   default (L3; `defaultCurrency` is the recorded misnomer).
 * - `unitDimension`, not `dimension`: the bare word is a group-by axis in the
 *   analytics schemas (L3).
 * - A discriminated union of three closed shapes, not one shape with a
 *   cross-key `superRefine`: the discriminator is required here, so each
 *   mode's keys are its variant's, and the rule reaches the published JSON
 *   Schema (`oneOf`) instead of being enforced only at runtime (the
 *   dropped-refinement ratchet). `currencyConfig` cannot take this form,
 *   because its discriminator has a default.
 *
 * Which field TYPE may carry which mode (`number`: `fixed` / `record`;
 * `text`: `code`; every other type: none, `formula` and `summary` included
 * until a reader exists, U8) is `FieldSchema`'s to judge; what a `record`
 * pointer names, and a `code` field no quantity points at, are the object's
 * (`object.zod.ts`). The write path's reader is the engine's unit membership
 * check (`@objectstack/objectql`, U5).
 */
export const UnitConfigSchema = lazySchema(() => z.discriminatedUnion('unitMode', [
  FixedUnitConfigSchema,
  RecordUnitConfigSchema,
  CodeUnitConfigSchema,
], { error: (iss) => unitModeMessage(iss.input) }));

export type UnitConfig = z.input<typeof UnitConfigSchema>;
/** Post-parse shape of {@link UnitConfig} — defaults applied, transforms run (ADR-0122). */
export type UnitConfigParsed = z.infer<typeof UnitConfigSchema>;

/**
 * The field types that may carry each unit mode (ADR-0158 U4, Open item 8):
 * a quantity is a `number`, and a unit code field is a `text` field. Every
 * other type carries no `unitConfig`: a `currency` amount's unit is its
 * currency, and a `formula` or `summary` has no reader yet (U8).
 */
const UNIT_CONFIG_MODES_BY_FIELD_TYPE: Readonly<Record<string, readonly string[]>> = Object.freeze({
  number: Object.freeze(['fixed', 'record']),
  text: Object.freeze(['code']),
});

/**
 * Partial-masking presets (#8993, maintainer ruling 2026-08-16, Option A).
 *
 * A CLOSED enum, deliberately: free-form format strings are exactly where
 * AI-authored metadata errors hide (an unparseable format silently degrades or
 * silently over-reveals), so the vocabulary is named presets plus one
 * keep-head/keep-tail escape hatch — no per-role rule matrices, no template
 * strings. Each preset is a deterministic, length-preserving transform
 * implemented by `@objectstack/plugin-security`'s `maskFieldValue`
 * (`field-masker.ts` — the single enforcement channel):
 *
 * - `phone`        — keep first 3 + last 4 (`138****5678`)
 * - `id_card`      — keep first 6 + last 4 (`110101********1234`)
 * - `bank_account` — keep last 4 only (`************1234`)
 * - `email`        — keep the local part's first character + the full domain
 *                    (`j***@example.com`)
 * - `name`         — keep the first character (`张**`)
 */
export const FIELD_MASKING_PRESETS = ['phone', 'id_card', 'bank_account', 'email', 'name'] as const;

/** @see FIELD_MASKING_PRESETS */
export type FieldMaskingPreset = (typeof FIELD_MASKING_PRESETS)[number];

/**
 * The keep-head/keep-tail escape hatch for the long tail of business formats
 * the presets do not name (an employee id, a license plate, a policy number).
 * Keeps the first `keepHead` and last `keepTail` characters and masks
 * everything between with `*`; a value too short to keep both ends is masked
 * entirely (the safe direction — degrade toward MORE masking, never less).
 * `{ keepHead: 0, keepTail: 0 }` is legal and masks the whole value.
 */
export const FieldMaskingKeepSchema = lazySchema(() => strictObject({
  surface: 'this masking rule',
  history: FIELD_HISTORY,
  aliases: { head: 'keepHead', prefix: 'keepHead', keepStart: 'keepHead', tail: 'keepTail', suffix: 'keepTail', keepEnd: 'keepTail' },
}, {
  keepHead: z.number().int().min(0).describe('Number of leading characters to leave readable'),
  keepTail: z.number().int().min(0).describe('Number of trailing characters to leave readable'),
}));

/** @see FieldMaskingKeepSchema (ADR-0122: bare alias = the AUTHOR state; input and parsed coincide here — no transform, no defaults) */
export type FieldMaskingKeep = z.input<typeof FieldMaskingKeepSchema>;

/**
 * A field's declared partial-masking rule — a named preset or the
 * keep-head/keep-tail form. See the `maskingRule` key on {@link FieldSchema}
 * for the enforcement contract.
 */
export const FieldMaskingRuleSchema = lazySchema(() => z.union([
  z.enum(FIELD_MASKING_PRESETS),
  FieldMaskingKeepSchema,
]));

/** @see FieldMaskingRuleSchema */
export type FieldMaskingRule = FieldMaskingPreset | { keepHead: number; keepTail: number };

/**
 * The platform ceiling on decimal places — why a spec-valid `scale` may not
 * exceed 100 (#18972, the objectstack half of objectui#9808).
 *
 * Every renderer that turns a declared `scale` into fraction digits reaches one
 * of two platform primitives, and BOTH refuse above 100. Measured first-hand on
 * node v22.22.2:
 *
 *   (1.5).toFixed(100)                                 -> '1.5000...'  (ok)
 *   (1.5).toFixed(101)                                 -> RangeError: toFixed() digits argument must be between 0 and 100
 *   new Intl.NumberFormat(u, { maximumFractionDigits: 100 })  -> ok
 *   new Intl.NumberFormat(u, { maximumFractionDigits: 101 })  -> RangeError: maximumFractionDigits value is out of range.
 *
 * Both readers are live, one per `scale` declaration in this file: objectui's
 * `computeRow` (`packages/fields/src/widgets/GridField.tsx`) rounds a computed
 * grid cell with `Number(v.toFixed(column.scale))`, and its number cell
 * renderer (`packages/fields/src/index.tsx`) passes a FIELD's `scale` straight
 * into `maximumFractionDigits`. So an unbounded declaration published clean
 * here and arrived as a `RangeError` at render time in someone else's
 * repository, with no signal to the author at publish time.
 *
 * The bound is the PLATFORM's, not a policy: it is the largest value every
 * conforming consumer can render. `packages/objectql` records the same 100 from
 * the consumer side in its module-private `MAX_FORMULA_SCALE` (it skips the
 * rounding past it so a display declaration can never fail a read) — this is
 * the producer-side half of that same fact. The two are deliberately not one
 * import: `packages/spec` may not depend on a consumer package.
 *
 * Deliberately module-private — exporting it would widen the published API
 * surface, and nothing outside this file reads the number today.
 */
const MAX_RENDERABLE_SCALE = 100;

/**
 * The refusal text for a `scale` past {@link MAX_RENDERABLE_SCALE}. It names
 * WHY, so an author reads a platform limit they can verify rather than an
 * arbitrary cap somebody chose.
 */
const SCALE_UPPER_BOUND_MESSAGE =
  'Decimal places cannot exceed 100 — the limit is the renderers\', not a policy: every consumer '
  + 'turns `scale` into fraction digits, and both `Number.prototype.toFixed` and '
  + '`Intl.NumberFormat`\'s `maximumFractionDigits` throw a RangeError above 100, so a larger '
  + 'declaration is unrenderable rather than merely large. Declare at most 100 (an IEEE-754 '
  + 'double carries ~17 significant digits, so a meaningful display precision is far below it).';

/**
 * The refusal text for a `precision` below 1. `precision` is the TOTAL digit
 * count, so `0` admits only the value 0 and every other write is refused with
 * `max_precision`; the measured author of `precision: 0` meant zero DECIMAL
 * places. Where decimal places live depends on the type, and the sentence says
 * both: `scale` on `number` / `percent` / `rating` / `slider`, the currency's
 * own on a `currency` field, where `scale` is refused (see the currency `scale`
 * refusal in the superRefine below) — so the author (an AI build agent
 * included) can fix the declaration from the refusal alone on every type the
 * key applies to. A negative value takes the same sentence: it is no more a
 * digit count than 0 is.
 */
const PRECISION_LOWER_BOUND_MESSAGE =
  '`precision` must be a positive integer: it is the total digit count of the value (the `p` of a '
  + 'DECIMAL(p, s), integer and decimal digits together), so `precision: 0` would admit only the value 0 '
  + 'and refuse every other write. Decimal places are not declared with `precision`: on a `number`, '
  + '`percent`, `rating` or `slider` field they are `scale` (a whole number declares `scale: 0`, not '
  + '`precision: 0`); on a `currency` field they are the currency\'s own and `scale` is refused there, so '
  + 'delete `precision`. Declare the total digits (`precision: 10, scale: 2` holds up to 99999999.99; on a '
  + 'currency, `precision: 12`), or omit `precision` for no digit limit.';

/**
 * What `z.array(z.any())` cost on the two explicit column lists below (#9227):
 * every column object validated — right keys, wrong keys, misspelled keys,
 * empty objects — so a mis-keyed column published clean and surfaced only in
 * the browser, as a grid with the right row COUNT and every cell blank
 * (objectui#3951 measured exactly this failure one seam over, in the
 * renderer). A lenient producer schema is where AI-generated metadata errors
 * hide; these shapes close it at publish time.
 */
const INLINE_GRID_COLUMN_HISTORY =
  'Until this shape was closed these parsed as `z.any()` — a mis-keyed column published '
  + 'clean and rendered as blank cells, with nothing naming the wrong key.';

/**
 * #20045 — the refusal of `scale` on a `currency` inline grid column: ruling
 * 5791803339 (#19629, batch #215 item 1, letter B — `scale` retired from the
 * currency FIELD type) carried to this mirror in its own shape, with the
 * remedy ruling 5805782503 words (#19910, batch #218 item 2, letter 乙 — 「a
 * currency's ISO 4217 minor unit decides its display」). Same first sentence
 * as `FieldSchema`'s currency refusal with the subject swapped, same remedy:
 * delete the key, nothing replaces it.
 * `inline-grid-column-currency-scale-refused.test.ts` holds the two refusals
 * to the same first sentence and the same fraction-digits clause, so a rewording
 * of one that leaves the other behind goes red.
 */
const INLINE_GRID_CURRENCY_SCALE_REFUSAL =
  '`scale` is not valid on a `currency` inline grid column — delete the key. A currency '
  + 'amount\'s decimal places are its currency\'s, not a column setting: the currency\'s CLDR '
  + 'fraction digits (2 for USD, 0 for JPY, 3 for KWD) decide how the cell displays the amount and the '
  + 'width a computed amount is rounded to. `scale` stays valid on a `number` column.';

/**
 * One explicit column of the inline master-detail grid (`inlineColumns`).
 *
 * STRICT mirror of the objectui inline-grid renderer's `GridColumn`
 * (`packages/fields/src/widgets/GridField.tsx`, hydration in
 * `packages/plugin-form/src/deriveMasterDetail.ts`) — the objectui#3951
 * `name`-keyed contract. Admits exactly the keys that renderer has a live
 * read for (measured against objectui main, 2026-08-17); an unknown key is a
 * named rejection at publish time, and the retired `field` spelling is
 * refused with a prescription naming `name`.
 *
 * The minimal — and recommended — authored entry is identity-only
 * (`{ name: 'quantity' }`): when a column declares no `type`, objectui's
 * `hydrateColumns` fills `label`, `type`, `options`, the lookup target and
 * conditional rules, and the computed expression from the child object's own
 * field definitions, so the columns cannot drift from the fields they show.
 * Declaring a `type` opts that column out of hydration entirely — supply the
 * extras it needs (options / reference / …) yourself.
 */
export const InlineGridColumnSchema = lazySchema(() => strictObject({
  surface: 'this inline grid column',
  history: INLINE_GRID_COLUMN_HISTORY,
  aliases: {
    // The retired grid spelling: objectui#3951 aligned the widget to `name`
    // (the FORM-layer identity key), with deliberately no tolerant alias in
    // the renderer — the refusal here is the producer-side half of that.
    field: 'name', fieldName: 'name', key: 'name',
    title: 'label', header: 'label',
    size: 'width',
    // The field-level formula key; a grid column's computed cell reads the
    // bare arithmetic `expr` (paired with `computed`), never a CEL envelope.
    expression: 'expr',
    hidden: 'defaultHidden',
  },
}, {
  name: z.string().min(1).describe('Child field this column shows — the key the grid reads and writes on each row object (objectui GridColumn.name). The retired `field` spelling is refused.').meta({ title: 'Name' }),
  label: z.string().optional().describe("Column header; defaults to the child field's label via hydration.").meta({ title: 'Label' }),
  // #36043 — `user` (people), `multiselect`, `tags`, `boolean` (check) and
  // `rating` joined the nine. Each member is spelled as its namesake field
  // type, which the renderer's derivation maps to that same column type.
  type: z.enum(['text', 'number', 'currency', 'date', 'datetime', 'time', 'select', 'lookup', 'file', 'user', 'multiselect', 'tags', 'boolean', 'rating']).optional().describe("Cell control, derived from the child field's type when omitted: `user` is a person picker, `multiselect` a list holding several of the column's options, `tags` a list of free-form tags, `boolean` a checkbox and `rating` a row of stars. Declaring it opts the column out of schema hydration — supply the extras (options / reference / …) yourself.").meta({ title: 'Type' }),
  width: z.number().positive().optional().describe('Fixed column width in px; omitted columns use type-based role sizing (text flexes, numeric/date/select stay fixed).').meta({ title: 'Width' }),
  required: z.boolean().optional().describe('Cell is flagged inline-invalid while empty. Computed columns are never required.').meta({ title: 'Required' }),
  options: z.array(strictObject({
    surface: 'this inline grid column option',
    history: INLINE_GRID_COLUMN_HISTORY,
    aliases: { text: 'label', name: 'label', title: 'label', key: 'value', id: 'value' },
  }, {
    label: z.string().describe('Option label shown in the select cell.'),
    value: z.string().min(1).describe("Stored option value; must match the child select field's option values."),
  })).optional().describe("Options of a `select` or `multiselect` cell, and the words a `boolean` cell reads as (values `true` / `false`); derived from the child field's options when the column declares no `type`. A `tags` cell reads none: it holds free-form tags.").meta({ title: 'Options' }),
  // #20045 — no default symbol: the grid shows the resolved currency's own
  // symbol when this is omitted (objectui GridField `currencyAdornment`,
  // objectui#10355), so the former 「(default '¥')」 described a fallback the
  // renderer no longer has.
  prefix: z.string().optional().describe("Symbol shown in a `currency` cell in place of the resolved currency's own symbol. No default: when omitted, the cell shows the symbol of the currency it resolves. It replaces the symbol only — the amount's decimal places stay the currency's.").meta({ title: 'Prefix' }),
  step: z.number().positive().optional().describe('Input step for numeric cells.').meta({ title: 'Step' }),
  reference: z.string().optional().describe("Referenced object for `type: 'lookup'` cells; derived from the child lookup field when the column declares no `type`.").meta({ title: 'Reference' }),
  displayField: z.string().optional().describe('Label field shown for a picked lookup record.').meta({ title: 'Display Field' }),
  idField: z.string().optional().describe('Id field stored for a picked lookup record.').meta({ title: 'ID Field' }),
  multiple: z.boolean().optional().describe('Multi-value column: multi-record lookup, several people in a `user` cell, or multi-file upload cell.').meta({ title: 'Multiple' }),
  max: z.number().int().positive().optional().describe("Star count of a `rating` cell (default 5); derived from the child field's `max` when the column declares no `type`.").meta({ title: 'Max' }),
  accept: z.array(z.string()).optional().describe("Accepted MIME types / extensions for a `file` cell's picker (e.g. ['image/*', '.pdf']); omit to accept anything.").meta({ title: 'Accept' }),
  defaultHidden: z.boolean().optional().describe("Collapsed into the grid's column chooser by default (not dropped); required columns are never default-hidden.").meta({ title: 'Default Hidden' }),
  computed: z.boolean().optional().describe('Read-only computed column, recomputed live from sibling cells via `expr` and written back into the row.').meta({ title: 'Computed' }),
  expr: z.string().min(1).optional().describe("Arithmetic expression for a computed column — a BARE string over `+ - * / %`, parentheses, numeric literals and field refs (`record.qty` or `qty`), evaluated by the grid's own safe evaluator. Deliberately NOT a CEL Expression envelope; `{ dialect, source }` is refused here.").meta({ title: 'Expression' }),
  // #18972 — the upper bound is the SAME platform ceiling as `FieldSchema.scale`
  // below, reached by a different primitive: this key is the one objectui's
  // `computeRow` hands to `Number(v.toFixed(scale))`, which throws above 100.
  // See {@link MAX_RENDERABLE_SCALE}. #20045 — refused on a column declaring
  // `type: 'currency'` by the `.superRefine` below (ruling B carried to this
  // mirror); the describe names the one type set it still applies to.
  scale: z.number().int().nonnegative().max(MAX_RENDERABLE_SCALE, { message: SCALE_UPPER_BOUND_MESSAGE }).optional()
    .describe('Decimal places to round a computed numeric result to (integer 0-100). REFUSED on a column declaring `type: \'currency\'` — delete it there: the currency\'s CLDR fraction digits decide. The upper bound is the renderer\'s: the grid rounds with `toFixed`, which throws a RangeError above 100.').meta({ title: 'Scale' }),
  autofill: z.boolean().optional().describe("For `lookup` columns: picking a record copies its same-named fields into sibling columns (a product's unit_price/description). On by default; set false to disable. It follows the overwrite rule of the field key `lookupAutofill`: a cell is filled only while it is empty or still holds the value an earlier pick filled in, so a value the user typed, or one the saved line already held, stays — change the product on a saved line and the old price stays. On a line not saved yet, a cell nobody has edited since the line started on its field's default is filled too. An amount of money is copied only into a cell in the same currency: a picked amount in another currency than its cell (its child field's: a `fixed` code, the code the line or its header holds, or the home currency) is not copied, the cell stays empty and the grid says why. Nothing is converted.").meta({ title: 'Autofill' }),
  // #46538 — asked once for the grid, not per row, so it binds `parent` alone;
  // `@objectstack/lint` refuses any other root (`grid-column-condition-reads.ts`).
  visibleWhen: EvaluatedExpressionInputSchema.optional().describe("Predicate (CEL) — the column is in the grid when TRUE (e.g. P`parent.has_shelves == true`). Asked once for the whole table, so it reads the header as `parent` and nothing else: `objectstack validate` refuses a read of any other root, in an object's `formColumns` and in a page's `record:line_items` and `object-master-detail-form`, and a rule about one line belongs on the cell (`readonlyWhen` / `requiredWhen`). Presentation, not a permission: the API still serves the field. It clears nothing and blocks nothing: a line that holds a value keeps the column in view, also when the header changes afterwards, and a column that is away flags no cell as required (the server still holds the child field's own rules). A computed column goes by the predicate alone: a value worked out from the line does not keep it in view. The column shows while the header loads and when the predicate cannot be evaluated. `defaultHidden` keeps its own meaning, whether a column that is there starts in the column chooser; a column that is away is not offered there. The child field's own `visibleWhen` is not read by the grid.").meta({ title: 'Visible When' }),
  readonlyWhen: EvaluatedExpressionInputSchema.optional().describe("Predicate (CEL) — the cell is read-only when TRUE, evaluated per row against the row as `record` plus the header as `parent` (e.g. P`parent.status == 'paid'`).").meta({ title: 'Read-only When' }),
  requiredWhen: EvaluatedExpressionInputSchema.optional().describe('Predicate (CEL) — the cell is required when TRUE. Same `record` + `parent` scope as `readonlyWhen`. PRESENTATION ONLY: this flags the cell inline-invalid in the grid; nothing on the write path reads it. The server-enforced contract is the child FIELD\'s own `requiredWhen` — a transition gate, see `Field.requiredWhen` — which hydration copies onto an identity-only column, so declaring the requirement here alone enforces nothing.').meta({ title: 'Required When' }),
}).superRefine((column, ctx) => {
  // #20045 — ruling B (5791803339) on #19629 retired `scale` from the currency
  // FIELD type; triage read this card as inherited from that ruling and from
  // ruling 乙 (5805782503) on #19910, so the mirror follows the field: an
  // authored `scale` on a column that DECLARES `type: 'currency'` is refused,
  // with the remedy 「delete it; the currency's minor unit decides」. `scale`
  // has no schema default, so `undefined` here always means "not authored" and
  // `parse(parse(x))` stays stable. ⛔ No alias and no grace window (ruling B's
  // own words). Reach, deliberately: only the DECLARED `type` is visible here.
  // An identity-only column takes its type from the child field at render time
  // (objectui `hydrateColumns`), which this schema cannot see. Stored metadata
  // carrying the key is covered by the ADR-0087 semantic entry
  // `inline-grid-column-currency-scale-refused`.
  if (column.type === 'currency' && column.scale !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['scale'], message: INLINE_GRID_CURRENCY_SCALE_REFUSAL });
  }
}));

/**
 * The FLATTENED spellings of the column constraint — `notNull`, `not_null`,
 * `storageNotNull` — answered with one prescription that names the real key.
 *
 * ## Why this is prose and not a rename
 *
 * ADR-0113 split one knob into two axes, and adjudicated the spelling of each:
 * `required` is the write-time contract, and the physical constraint is
 * `storage: { notNull: true }` (Q1, decided 2026-07-30). The target is
 * therefore a NESTED key, and `aliases` renames onto a flat one — the same
 * reason `currency` is answered in prose a few lines below.
 *
 * ## Why it may not rename onto `required` (commit 0ee32edef)
 *
 * It used to: `notNull: 'required'` sat in the alias table beside `isRequired`
 * and `mandatory`, and because `aliases` is consulted only AFTER this channel
 * declines, an author who wrote `notNull` was told to write the one key ADR-0113
 * exists to say is not the column constraint. `required`'s own `.describe()`
 * below states the opposite in the same file: *"NOT a column constraint — the
 * physical NOT NULL is a separate explicit opt-in (`storage.notNull`)"*.
 *
 * The cost of that rename was not a wording nit. The refusal was loud and did
 * its job; its REMEDY produced the wrong end state, and that end state was
 * SILENT — the author complied, got `required: true`, and received a nullable
 * column plus a write gate with nothing downstream to refuse it. The same
 * conflation was withdrawn from the conversion registry on the same reading
 * (`conversions/registry.ts`, maintainer ruling 2026-09-08): *"A conversion
 * cannot be what decides a column constraint — that is the author's explicit
 * act."*
 *
 * ## Why a SET and not three `guidance` rows
 *
 * `guidance` is matched case-sensitively on the exact authored spelling, while
 * `aliases` is indexed by `aliasProbe` (case- and separator-folded). Moving
 * `notNull` from one channel to the other therefore silently narrows what it
 * covers: the single alias row answered `not_null` too, and a lone
 * `guidance.notNull` row would not have. The pattern restores the fold, and
 * fires once per message however many members were written.
 *
 * ## Both halves are named on purpose
 *
 * The prescription states what `required` is as well as what `storage.notNull`
 * is, because the defect being repaired is precisely that the author cannot
 * tell which of the two they are getting — answering only one half would leave
 * the author who meant the write contract to guess in the other direction.
 */
const COLUMN_CONSTRAINT_FLAT_KEYS: KeySetGuidance = {
  name: 'COLUMN_CONSTRAINT_FLAT_KEYS',
  // Anchored, so it claims only the flattened column-constraint spellings and
  // cannot reach a declared key: `required`, `requiredWhen` and `storage`
  // itself are all outside it.
  keys: /^(?:storage[_-]?)?not[_-]?null$/i,
  examples: ['notNull', 'not_null', 'storageNotNull'],
  prescription:
    'physical column constraints live under `storage` — write `storage: { notNull: true }` '
    + '(ADR-0113). There is no flat spelling of it: post-17 a column is NOT NULL because its '
    + 'author wrote that nested key, and for no other reason. It is NOT `required`, which is '
    + 'the WRITE contract (an insert must provide a value; an update may not null it out) and '
    + 'deliberately does NOT imply the column constraint — `required: true` alone leaves the '
    + 'column nullable. Write whichever of the two you meant, or both.',
};

/**
 * [#34009] The six comparisons a `lookupFilters` entry may pair with a
 * `{ $record }` comparand or with `orEmpty: true` — the scalar orderings and
 * equalities. The same six a filter `{ $field }` reference or a `$now` anchor
 * may be the whole comparand of (`filter.zod.ts`), for the same reason: each
 * compares ONE candidate column with ONE value. `contains`, `in` and `notIn`
 * are left out: a list member or a substring has no single value for a
 * record reference to stand for, and "or empty" over a list has no one reading.
 * A `{ $record }` naming a LIST has its own operator,
 * {@link LOOKUP_FILTER_RECORD_LIST_OPERATOR}.
 */
const LOOKUP_FILTER_SCALAR_COMPARISONS: ReadonlySet<string> = new Set(['eq', 'ne', 'gt', 'lt', 'gte', 'lte']);

/**
 * [#42083] The one operator that takes a `{ $record }` naming a LIST: the
 * whole list stands in the reference's place, "none of these".
 *
 * `in` is left out on purpose. A reference whose value is empty leaves its
 * entry out of the query, and only for `notIn` is that the list's own answer:
 * an empty list excludes no one, so no entry and an empty list offer the same
 * candidates. Under `in` an empty list admits no one, and leaving the entry
 * out would offer everyone.
 */
const LOOKUP_FILTER_RECORD_LIST_OPERATOR = 'notIn';

/**
 * [#34009] A `$record` path: a field of the record being edited, or one lookup
 * hop from it (`account.cb_market`) — snake_case machine names, at most one dot.
 */
const LOOKUP_FILTER_RECORD_PATH_RE = /^[a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)?$/;

/**
 * [#34009] A `lookupFilters` comparand that reads the RECORD BEING EDITED —
 * the form's own record, or the line of a line grid — instead of a literal:
 *
 * ```ts
 * // a quote's Price Book picker: only books valid on the quote's date,
 * // in the customer's market or in none (a generic book)
 * lookupFilters: [
 *   { field: 'is_active', operator: 'eq',  value: true },
 *   { field: 'valid_from', operator: 'lte', value: { $record: 'quote_date' }, orEmpty: true },
 *   { field: 'valid_to',   operator: 'gte', value: { $record: 'quote_date' }, orEmpty: true },
 *   { field: 'cb_market',  operator: 'eq',  value: { $record: 'account.cb_market' }, orEmpty: true },
 * ]
 * ```
 *
 * ⭐ `$record` is NOT `$field`. A filter `{ $field: 'col' }` reference
 * (`FieldReferenceSchema`) names a column of the CANDIDATE row — the row the
 * filter is testing — and compiles to a column-to-column comparison. `$record`
 * names a value of the record the user is editing, which the candidate query
 * knows nothing about: it is a placeholder the PICKER replaces with that
 * value before the query leaves the browser, exactly like the `{record_id}`
 * context token (`context-tokens.zod.ts`). The name also matches the flow
 * engine's `$record` — the record the run acts on — which is the same idea.
 *
 * Its rules, each stated in the field's describe:
 *
 * - **Path.** A field of the edited record (`quote_date`), or ONE lookup hop
 *   from it (`account.cb_market`: the `account` lookup on the edited record,
 *   then `cb_market` on the account it points at). Two hops are refused.
 *   [#34378] A path through or to a MULTI-VALUED field (`isMultiValueField`:
 *   one flagged `multiple: true`, or a multiselect, checkboxes or tags field)
 *   has no single value — `accounts.cb_market` through a `multiple: true`
 *   lookup, `tags`, or `account.markets` ending at one — so under a scalar
 *   comparison it is not resolved, and `os lint` refuses it
 *   (`object-field-ref-unknown`). The picker's handling of such a path is
 *   #34389.
 * - **Operator.** The six scalar comparisons
 *   ({@link LOOKUP_FILTER_SCALAR_COMPARISONS}) take a path that names ONE
 *   value; `notIn` ({@link LOOKUP_FILTER_RECORD_LIST_OPERATOR}) takes a path
 *   that ENDS at a list and sends the whole list, "none of these" (#42083).
 *   The two do not mix: a single value under `notIn` is refused by lint and
 *   left out by the picker, as a list under a scalar comparison is, and a hop
 *   THROUGH a multi-valued lookup reads no one row under either. The
 *   reference is the whole value: never a member of an `in` / `notIn` list.
 * - **Where it resolves.** Three hosts, each holding ONE record:
 *   - a record form, whatever its layout (the auto layout, authored or
 *     field-group sections, a modal, drawer, tabbed or wizard form, a
 *     master-detail header form) — the record being edited;
 *   - a line grid that edits child records in place (a master-detail entry
 *     form's lines, a record page's body table in its edit state,
 *     `record:line_items`), in the cell of a lookup field of the child object
 *     — the record being edited is the LINE, the cells not saved yet
 *     included. A path through the line's relationship to its parent reads
 *     the parent as the user has it, changes not saved yet included, on a
 *     saved line and on one started with Add (#45389); any other hop reads
 *     the STORED row. A `record:line_items` whose parent is not the page's
 *     record does not hold that parent: a saved line reads it as stored, and
 *     a line started with Add leaves the entry out. A line started with Add
 *     holds its cells and the child object's static defaults. A copy of a
 *     line holds what its source held, except in a column the user may not
 *     edit;
 *   - an action's parameter dialog opened on one record — from a record
 *     page's header or from a list row — where a param's own `lookupFilters`
 *     (`ActionParamSchema.lookupFilters`) read the row the dialog was opened
 *     on, as the server SERVED it. That row is also where a service's
 *     per-caller read attachment lives (`ObjectSchema.attachedOnRead`), so a
 *     path there may name `<block>.<leaf>` of a declared block the way a hop
 *     names a field of the hop's row: `viewer.reassign_refused_user_id` on an
 *     approval request (maintainer ruling 7722908200 「D 服务端给出「不能转给谁」」:
 *     the server says who may not take the reassignment, and the dialog's
 *     picker filters on that served value). A leaf declared `tags` is a list,
 *     so it pairs with `notIn`: `viewer.reassign_refused_user_ids`, which the
 *     Reassign picker reads.
 *
 *   Every other picker host leaves every `{ $record }` entry out — inline
 *   edit on a record page, a record page's related list, and a picker with no
 *   single record (a bulk action over selected rows, an action dispatched
 *   with no record). A field's own `lookupFilters` resolve in a record form
 *   and in a line grid only: an action param that borrows the field keeps
 *   them, and its dialog leaves their `{ $record }` entries out, since the row
 *   it holds is not a record being edited.
 * - **An empty value.** When the referenced value is empty (null, unset, an
 *   empty string, an empty list, or a hop whose lookup is unset) or cannot be read (the
 *   hop's row or field does not come back, no object is named for the hop,
 *   or the host has no single-row reader), the entry is left out of the
 *   candidate query, so a quote whose account has no market is offered
 *   every book the other entries admit.
 * - **Re-query.** The picker re-queries its candidates whenever a referenced
 *   field changes — the first segment of the path (`quote_date`, `account`).
 *   Those fields are implied by the `$record` paths. Do NOT list them in
 *   `dependsOn` for this: a `dependsOn` entry also scopes the candidate query
 *   by equality (`param = value`, `param` defaulting to the field's own
 *   name), so `dependsOn: ['quote_date']` would add `quote_date = …` to the
 *   query over the referenced object and gate the picker while the date is
 *   unset.
 * - **Unresolved on a server.** No server path knows which record a form is
 *   editing, so a `$record` that reaches a server filter is a picker defect:
 *   it is refused, never read as null and never compared as a literal object.
 *
 * Today's date needs no new comparand: the date placeholders
 * (`date-macros.zod.ts`, e.g. `'{today}'`) and the now-anchored comparand
 * (`{ $now: true, addDays }`) already ride `lookupFilters` values, and the
 * engine resolves both on every read.
 */
export const LookupFilterRecordReferenceSchema = lazySchema(() => strictObject({
  surface: 'this lookupFilters record reference',
  history: 'A new shape, closed from its first release: a misspelt key beside $record would otherwise be sent to the server as part of the filter.',
  guidance: {
    addDays: 'a { $record } reference carries no offset — compare against the referenced value as it is, or use a { "$now": true, "addDays": N } comparand for a date relative to today',
    $field: '{ $field } and { $record } are two different comparands: { $field } names a column of the CANDIDATE row, { $record } a field of the record being edited — write one or the other as the whole value',
  },
}, {
  $record: z.string().regex(LOOKUP_FILTER_RECORD_PATH_RE, {
    error: (issue) => `A { $record } path names a field of the record being edited, or one lookup hop from it ("account.cb_market") — snake_case names, at most one dot; received ${JSON.stringify(issue.input)}.`,
  }).describe('Path of the value on the record being edited: a field name (`quote_date`) or one lookup hop (`account.cb_market`) — at most one dot.'),
})).describe(
  'A lookupFilters comparand read from the record being edited: { $record: "field" } or { $record: "lookup_field.field" } (at most one lookup hop). '
  + 'The picker replaces it with that value before querying; unlike { $field }, which names a column of the candidate row. '
  + 'A path whose first field, or whose leaf behind the hop, holds a list or an object rather than one value has no '
  + 'single value: a multi-valued field (one flagged `multiple: true`, or a multiselect, checkboxes or tags field) '
  + 'or a structured one (json, address, location, repeater and the like). Under eq, ne, gt, lt, gte or lte it is '
  + 'not resolved; in a field\'s own lookupFilters, and in an action param\'s, lint refuses it '
  + '(`object-field-ref-unknown`). Under notIn the path is the other way round: it must end at a multi-valued field '
  + '(or a `tags` leaf of an attachedOnRead block), and the whole list is sent; a single value there is refused by lint.',
);

export type LookupFilterRecordReference = z.input<typeof LookupFilterRecordReferenceSchema>;
export type LookupFilterRecordReferenceParsed = z.infer<typeof LookupFilterRecordReferenceSchema>;

/**
 * [#34009] Is `value` written as a `{ $record }` comparand — a non-array object
 * carrying an own `$record` key? SHAPE only, so a malformed reference is
 * refused by its own sentence instead of passing as an opaque literal.
 */
function isLookupFilterRecordReferenceShape(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.prototype.hasOwnProperty.call(value, '$record');
}

/**
 * [#34009] The cross-key rules of one `lookupFilters` entry: a `{ $record }`
 * value is well formed, pairs with a scalar comparison or with `notIn`
 * (#42083) and is never a list member; `orEmpty` pairs with a scalar
 * comparison. Issues sit at the offending key. Whether the path names one
 * value or a list is not visible here: lint judges that against the object.
 */
function refuseMalformedLookupFilterEntry(
  entry: { operator: string; value?: unknown; orEmpty?: boolean },
  ctx: z.RefinementCtx,
): void {
  if (Array.isArray(entry.value)) {
    entry.value.forEach((member, index) => {
      if (isLookupFilterRecordReferenceShape(member)) {
        ctx.addIssue({
          code: 'custom',
          path: ['value', index],
          message: 'A { $record } reference is the whole value of an entry, never a member of a list. '
            + 'Write it as the value of its own entry: with eq, ne, gt, lt, gte or lte when it names one value, with notIn when it names a list; '
            + 'a written list holds literal values only.',
        });
      }
    });
  }
  if (isLookupFilterRecordReferenceShape(entry.value)) {
    const parsed = LookupFilterRecordReferenceSchema.safeParse(entry.value);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        ctx.addIssue({ code: 'custom', path: ['value', ...issue.path], message: issue.message });
      }
    }
    if (!LOOKUP_FILTER_SCALAR_COMPARISONS.has(entry.operator) && entry.operator !== LOOKUP_FILTER_RECORD_LIST_OPERATOR) {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        message: `A { $record } value pairs only with eq, ne, gt, lt, gte or lte (a path that names one value) or notIn (a path that names a list), not with "${entry.operator}". `
          + 'For a list of literal values write the array itself with operator "in" or "notIn".',
      });
    }
  }
  if (entry.orEmpty !== undefined && !LOOKUP_FILTER_SCALAR_COMPARISONS.has(entry.operator)) {
    ctx.addIssue({
      code: 'custom',
      path: ['orEmpty'],
      message: `orEmpty applies only to eq, ne, gt, lt, gte or lte, not to "${entry.operator}": it also matches a candidate whose column is null, which a substring or list comparison has no single reading for. Remove orEmpty from this entry.`,
    });
  }
}

/**
 * What a `lookupFilters` entry whose `field` is empty or only whitespace meets.
 * The picker sends the entry's `field` as the filtered column, and the server
 * refuses a filter on a column the object does not have (400 `INVALID_FIELD`),
 * so one such entry leaves the picker unable to list anything. Only the blank
 * name is judged here: whether a written name exists on the referenced object
 * is lint's to say (`object-field-ref-unknown`). The issue path carries the
 * holder and the entry's position, so the sentence does not repeat them.
 */
const LOOKUP_FILTER_FIELD_BLANK =
  'This lookup filter names no field: `field` is blank, so every query the record picker sends is refused and nobody can pick a '
  + 'record. Write the name of the column to filter on, a field of the object the picker lists, or delete the entry.';

/**
 * One `lookupFilters` entry: a column of the CANDIDATE record compared with a
 * value. The one shape both pickers that take one declare it in —
 * `FieldSchema.lookupFilters` and an action param's
 * `ActionParamSchema.lookupFilters` — so a rule refused on one is refused on
 * the other ({@link refuseMalformedLookupFilterEntry}).
 */
export const LookupFilterEntrySchema = lazySchema(() => strictObject({
  surface: 'this lookup filter',
  history: FIELD_HISTORY,
  aliases: {
    name: 'field', fieldName: 'field', op: 'operator', comparator: 'operator', condition: 'operator',
    orNull: 'orEmpty', orBlank: 'orEmpty', allowEmpty: 'orEmpty', allowNull: 'orEmpty', includeEmpty: 'orEmpty', includeNull: 'orEmpty',
  },
  guidance: {
    // A filter that silently does nothing on a PICKER is a filter that offers
    // records the author meant to exclude — worth naming the vocabulary.
    $in: "the operator vocabulary here is flat, not Mongo-style — write `{ field, operator: 'in', value: [...] }`",
    values: 'a multi-value filter puts the array in `value` with `operator: \'in\'`',
  },
}, {
  field: z.string().regex(/\S/, LOOKUP_FILTER_FIELD_BLANK).describe(
    'The column of the candidate record to compare: the name of a field of the object the picker lists. Never blank.',
  ),
  operator: z.enum(['eq', 'ne', 'gt', 'lt', 'gte', 'lte', 'contains', 'in', 'notIn']),
  value: z.any().describe(
    'The comparand: a literal (an array for `in` / `notIn`), a date placeholder such as `{today}` or a '
    + '{ $now: true, addDays } comparand for a date relative to today, or a { $record: "path" } reference to the '
    + 'host\'s one record — a field of it, or one lookup hop ("account.cb_market"); a { $record } value pairs '
    + 'with eq, ne, gt, lt, gte or lte when the path names one value, or with notIn when it names a list (the whole '
    + 'list is sent; an empty one leaves the entry out). In a record form, whatever its layout, the picker sends the referenced '
    + 'value of the record being edited in place of the reference, and in a line grid the value of the line being '
    + 'edited; in an action\'s parameter dialog opened on one '
    + 'record, a param\'s own entries read the row the dialog was opened on, as served (a path may also name '
    + '`<block>.<leaf>` of the object\'s `attachedOnRead` block); every other picker host leaves the entry out. A '
    + '{ $record } path whose first field, or whose leaf behind the hop, holds a list or an object rather than one '
    + 'value has no single value: a multi-valued field (one flagged `multiple: true`, or a multiselect, checkboxes '
    + 'or tags field) or a structured one (json, address, location, repeater and the like). Under those six it is not '
    + 'resolved, and under notIn a path that ends at anything but a multi-valued field (or a `tags` leaf of an '
    + 'attachedOnRead block) is not; in a field\'s own lookupFilters, and in an action param\'s, lint refuses both '
    + '(`object-field-ref-unknown`). '
    + 'A { $record } that '
    + 'reaches a server unresolved is refused (INVALID_FILTER), never read as null.',
  ),
  orEmpty: z.boolean().optional().describe(
    'TRUE: the entry also matches a candidate whose column is null — "valid from the quote date, or with no '
    + 'start date". Only with eq, ne, gt, lt, gte or lte. The picker sends the comparison or a null match on the same column.',
  ),
}).superRefine(refuseMalformedLookupFilterEntry));

/** One `lookupFilters` entry, as authored (ADR-0122: the bare name is the author state). */
export type LookupFilterEntry = z.input<typeof LookupFilterEntrySchema>;
/** One `lookupFilters` entry, as parsed. */
export type LookupFilterEntryParsed = z.infer<typeof LookupFilterEntrySchema>;

/**
 * The prescriptions the relationship field's three form-grid keys meet
 * (protocol 19.1, ADR-0049 enforce-or-remove; the layout ruling of #41407,
 * 「子表放在哪里属于布局，不应该定义在字段上」, Q4/Q5 of ruling 7732150933).
 *
 * Where a child's table sits, and how the parent's form edits it, is the
 * PARENT's layout: the field group that places the child
 * (`fieldGroups[].relatedList`) carries its form factor (`inlineEdit`), its
 * entry columns (`formColumns`) and its totals column (`amountField`), #41414.
 * A child no group places is not inlined in the parent's form, so these keys on
 * the relationship had nothing to act on there.
 *
 * Stored and built metadata never meets these refusals: the protocol-19
 * ADR-0087 conversion `field-inline-grid-keys-to-placing-group` moves each value
 * onto the parent's placing group where the stack carries it, and deletes it
 * where no group places the child; it is retired from the authoring funnel, so
 * a live author is refused here and told where the key lives now. Before it,
 * `field-inline-edit-boolean-removed` deleted a boolean `inlineEdit` (19.0.0).
 *
 * ⛔ Runtime text — no tracker numbers (`check:doc-authoring`).
 */
const MIGRATE_SENTENCE =
  'Coming from 18.x, start from 18 instead of 19.0. Run `os migrate meta --from 19.0` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const FIELD_INLINE_EDIT_PLACE =
  '`field.inlineEdit` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — how the parent\'s '
  + 'form edits a child is the parent\'s layout, not the relationship\'s: it is written on the field group of the '
  + 'parent that places the child. ';

const FIELD_INLINE_EDIT_RETIRED =
  FIELD_INLINE_EDIT_PLACE
  + 'Use `inlineEdit` (`\'grid\'` or `\'form\'`) on that group '
  + '(`fieldGroups[].relatedList` names the child); absent is `\'grid\'`. Move the value; it is unchanged. '
  + MIGRATE_SENTENCE;

/**
 * The boolean arm left in 19.0.0, a release before the key: only a source from
 * 18.x still holds one, so its start is 18, which replays the conversion that
 * deletes it (`field-inline-edit-boolean-removed`).
 */
const FIELD_INLINE_EDIT_BOOLEAN_RETIRED =
  FIELD_INLINE_EDIT_PLACE
  + '`true` and `false`, refused since 19.0.0, name no form factor: delete the key. '
  + 'Run `os migrate meta --from 18` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const FIELD_INLINE_COLUMNS_RETIRED =
  '`field.inlineColumns` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — the columns '
  + 'of the grid the parent\'s forms draw for a child are the parent\'s layout, not the relationship\'s. '
  + 'Use `formColumns` on the field group of the parent that places the child (`fieldGroups[].relatedList` '
  + 'names it). Move the value; the column entries are unchanged. '
  + MIGRATE_SENTENCE;

const FIELD_INLINE_AMOUNT_FIELD_RETIRED =
  '`field.inlineAmountField` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — the '
  + 'column a placed child\'s grid totals is the parent\'s layout, not the relationship\'s. Use `amountField` '
  + 'on the field group of the parent that places the child (`fieldGroups[].relatedList` names it). Move the '
  + 'value; the column name is unchanged. '
  + MIGRATE_SENTENCE;

const FIELD_INLINE_TITLE_RETIRED =
  '`field.inlineTitle` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — the heading of '
  + 'the table the parent\'s form draws for a child is the parent\'s layout, not the relationship\'s. Use the '
  + '`label` of the field group of the parent that places the child (`fieldGroups[].relatedList` names it); a '
  + 'group that holds other fields keeps its own label. Translations move to '
  + '`objects.<parent>._sections.<group>.label`. '
  + MIGRATE_SENTENCE;

const FIELD_RELATED_LIST_TITLE_RETIRED =
  '`field.relatedListTitle` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — the title '
  + 'of the parent\'s related list is the parent\'s layout, not the relationship\'s. Use `label` on the '
  + 'parent\'s `relatedLists` entry `{ list, label }` (`list` is the child object, or `<child>.<field>` when the '
  + 'child has several relationships to the parent); add `\'*\'` after it to keep the other lists. Translations '
  + 'move to `objects.<parent>._relatedLists.<list>.label`. '
  + MIGRATE_SENTENCE;

const FIELD_RELATED_LIST_COLUMNS_RETIRED =
  '`field.relatedListColumns` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — the '
  + 'columns of the parent\'s related list are the parent\'s layout, not the relationship\'s. Use `columns` on '
  + 'the parent\'s `relatedLists` entry `{ list, columns }` (`list` is the child object, or `<child>.<field>` when '
  + 'the child has several relationships to the parent; add `\'*\'` after it to keep the other lists), or '
  + '`tableColumns` on the field group of the parent that places the child as a table with no tab. A child '
  + 'another package brings declares them on that package\'s object extension of the parent: '
  + '`place: [{ list, columns }]`. Columns equal to the child\'s `highlightFields`, led by its name field, need no '
  + 'key: the list derives them. Move the value; the field names are unchanged. '
  + MIGRATE_SENTENCE;

/**
 * The prescription a layout value of a relationship's `relatedList` meets
 * (protocol 19, ADR-0049 enforce-or-remove; the layout ruling of #41407,
 * 「子表放在哪里属于布局，不应该定义在字段上」).
 *
 * Where a child's table sits is the PARENT's declaration: a field group of the
 * parent that names the child (`ObjectFieldGroupSchema.relatedList`) draws it
 * as a body table at that group, whatever the FK's type, and every list no
 * group names is a tab. So `'primary'` (a body table with no group) and `true`
 * (a tab no group could place) left the vocabulary; `false` stays, meaning
 * "this relationship derives no related list" (ruling Q1 on #41407).
 *
 * Stored and built metadata never meets this refusal: the protocol-19
 * ADR-0087 conversion `field-related-list-placement-removed` deletes `true`,
 * and turns a `'primary'` into a group of the parent naming the list where it
 * can, on every data-at-rest seam; it is retired from the authoring funnel, so
 * a live author is refused here and told what decides the placement instead.
 *
 * ⛔ Runtime text — no tracker numbers (`check:doc-authoring`).
 */
const RELATED_LIST_PLACEMENT_RETIRED =
  '`field.relatedList: \'primary\'` and `field.relatedList: true` were removed in @objectstack/spec 19.1.0 '
  + '(ADR-0049 enforce-or-remove) — where a child\'s table sits is the parent\'s layout, not the relationship\'s: '
  + 'a field group of the parent that names the child (`fieldGroups[].relatedList`) draws its table there, '
  + 'and every list no group names is a tab of the parent\'s record page. '
  + 'Delete the key; for a table in the record\'s body, add '
  + '`{ key, label, relatedList: \'<child object>.<field>\' }` to the parent\'s `fieldGroups`. '
  + '`relatedList: false` stays: this relationship derives no related list. '
  + 'Coming from 18.x, start from 18 instead of 19.0. Run `os migrate meta --from 19.0` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * The prose answer for a field-level spelling of "track this field's
 * history" that is not a field key: it names the `fieldHistory` model
 * (`resolveFieldHistory`), never `trackHistory`.
 */
function fieldHistorySpellingAnswer(key: string): string {
  return `\`${key}\` is not a field key — a field's old → new values show on the record activity timeline `
    + 'by default. Write `fieldHistory: false` to turn them off for this field (`true` opts a media or '
    + 'structured-JSON field in), or `enable.fieldHistory: false` on the object to turn them off for every field.';
}

export const FieldSchema = lazySchema(() => {
  const base = strictObject({
  surface: 'this field',
  history: FIELD_HISTORY,
  // `FIELD_KEY_GUIDANCE`'s renames and the field's own rows, in
  // `field-key-aliases.ts`: an extension's field patch carries the rows whose
  // target it admits (ADR-0146 D10).
  aliases: fieldSchemaAliases(),
  guidance: {
    ...fieldKeyGuidanceAsStrictOptions().guidance,
    // Entries the lint's table does not carry, because the lint never had to:
    // these are the removals recorded only as comments on this object, and a
    // comment is visible to everyone except the author who got it wrong.
    columnName:
      '`columnName` was removed in the 16.x line — the SQL driver hardcodes the physical '
      + 'column to the field key, so a custom name was ignored. External/federated objects map '
      + 'physical columns with `external.columnMap` (ADR-0062 D7).',
    // `currency` is not, and has never been, a declared FieldSchema key — it is
    // not a retirement, just a natural spelling with no landing key of its own
    // (#8163). Prose rather than an `aliases` rename because the target is a
    // NESTED key: `currencyConfig.defaultCurrency` under `currencyMode: 'fixed'`,
    // which a flat rename cannot express. The spelling is not hypothetical —
    // objectui's `resolveFieldCurrency` reads `field.currency` first from looser
    // grid/column configs, so it circulates in configs an AI author will have
    // seen.
    currency:
      '`currency` is not a field key — a fixed currency is declared as `currencyConfig: '
      + '{ currencyMode: \'fixed\', defaultCurrency: \'JPY\' }`. A field without one uses '
      + 'the tenant default at runtime.',
    referenceFilters:
      '`referenceFilters` (string[]) was removed in the 16.x line — the lookup picker only '
      + 'ever read the structured form. Use `lookupFilters: [{ field, operator, value }]`.',
    // `notNull` / `not_null` / `storageNotNull` are answered by
    // COLUMN_CONSTRAINT_FLAT_KEYS (a `guidanceSets` entry, declared above this
    // schema) rather than by a row here: exact `guidance` is matched
    // CASE-SENSITIVELY on the authored spelling, so a row per spelling is the
    // only way this channel can cover a family, and `not_null` was the spelling
    // it would have missed.
    // `trackChanges` / `feedTracked` (the Salesforce "Track Field History" /
    // "Feed Tracking" spellings) used to RENAME onto `trackHistory`, whose
    // `false` turns nothing off; they take `tracked`'s answer instead, so both
    // stay refused and the author is sent to the switch that works.
    tracked: fieldHistorySpellingAnswer('tracked'),
    trackChanges: fieldHistorySpellingAnswer('trackChanges'),
    feedTracked: fieldHistorySpellingAnswer('feedTracked'),
    // [ADR-0158 L3] The natural spellings of a quantity's unit on the field
    // itself, answered in prose because the targets are NESTED keys of
    // `unitConfig` — the form the `currency` answer above takes. None of them
    // is, or ever was, a field key.
    unit:
      '`unit` is not a field key — a quantity\'s one standard unit is declared as `unitConfig: '
      + '{ unitMode: \'fixed\', unit: \'KGM\' }` on the `number` field; when each record names its own unit, '
      + 'as `unitConfig: { unitMode: \'record\', unitField: \'unit_code\' }`.',
    uom:
      '`uom` is not a field key — a quantity\'s unit is declared in `unitConfig` on the `number` field: '
      + '`{ unitMode: \'fixed\', unit: \'KGM\' }` for one standard unit, or `{ unitMode: \'record\', '
      + 'unitField: \'unit_code\' }` when each record names its own. A `text` field that holds a unit code with no '
      + 'quantity beside it declares `unitConfig: { unitMode: \'code\' }`.',
    unitCode:
      '`unitCode` is not a field key — a `text` field that holds a unit code declares `unitConfig: '
      + '{ unitMode: \'code\' }` (or is named by a quantity\'s `unitConfig.unitField`); a quantity\'s one unit is '
      + '`unitConfig: { unitMode: \'fixed\', unit: \'KGM\' }` on the `number` field.',
    dimension:
      '`dimension` is not a field key — a quantity\'s dimension restriction is `unitConfig.unitDimension` '
      + '(`mass`, `length`, `area`, `volume`, `time`, `count` or `package`). The vector length of an '
      + 'embedding is `dimensions`.',
    // Prose rather than a rename, because this surface declares BOTH forms and
    // the two answers have opposite polarity: renaming onto `visibleWhen` sends
    // `visible: false` to a slot that wants a CEL string, and renaming onto
    // `hidden` silently inverts the value the author already wrote. Naming both
    // is the only answer that cannot be acted on wrongly (#7832 / #7816).
    visible:
      '`visible` is not a field key, and which key you want depends on the form: a static '
      + 'boolean is `hidden` — INVERTED, so `visible: false` is `hidden: true` — while a '
      + 'per-record CEL predicate is `visibleWhen` (shown only when TRUE). Its siblings are '
      + '`readonlyWhen` and `requiredWhen`.',
  },
  guidanceSets: [COLUMN_CONSTRAINT_FLAT_KEYS],
}, {
  /** Identity */
  name: z.string().regex(/^[a-z_][a-z0-9_]*$/).describe('Machine name (snake_case)').optional(),
  label: z.string().optional().describe('Human readable label'),
  type: FieldType.describe('Field Data Type'),
  description: z.string().optional().describe('Tooltip/Help text'),
  format: z.string().optional().describe('Free-form string whose meaning depends on the field type and on the reader. The spec declares NO vocabulary for it and checks nothing but that it is a string, so any string parses on any field type. '
    + 'On an `autonumber` field it is the record-number PATTERN — the shorthand that predates `autonumberFormat`, which wins when both are present: `format: \'INV-{0000}\'` mints `INV-0001` on both the query engine and the SQL driver, while a value carrying no `{...}` token is emitted as literal text with the bare counter appended (`format: \'email\'` mints `email1`). Prefer `autonumberFormat` on a new field. '
    + 'On any other field type the server does not act on it: it picks no column type, coerces no value and runs no check from it. '
    + 'The Studio UI reads it as a display hint, in words and with defaults that its renderers own and declare. For example, the `date` and `datetime` cells read it as a display STYLE, and on a plain-text field the shared cell-renderer resolver reads a small set of words that promote the cell to a richer renderer, such as a link; each of those falls back silently to a default rendering when it does not recognise the word. '
    + 'To constrain a VALUE, use the field `type` (the write-time record validator\'s built-in email, url and phone checks key on `type`, never on this key) or a `format` validation rule, whose own `format` key is the closed set `email` | `url` | `phone` | `json`.'),

  // `columnName` removed in the 16.x line (#2377, ADR-0049): the SQL driver
  // hardcodes the physical column = field key (createColumn never reads it), so
  // a custom column name was silently ignored. External/federated objects map
  // physical columns via `external.columnMap` (ADR-0062 D7 / ADR-0015).

  /**
   * Write contract (ADR-0113 — NOT a column constraint; see `storage.notNull`).
   *
   * On a multi-value lookup (`multiple: true`), `required` means NON-EMPTY
   * array: an emptied required set fails validation loudly — `[]` does not
   * satisfy `required` (#9447, maintainer ruling 2026-08-18; this half stands
   * under ruling A on #29343, record 6591577985). An emptied OPTIONAL
   * multi-value field is stored as `null`, the same as one never set (see
   * `multiple`), so the required check judges emptiness: `null` and `[]` both
   * fail it. The describe is form help in Studio and carries the rule, not the
   * ruling date (#22093).
   */
  required: z.boolean().default(false).describe('Write-time contract (ADR-0113): an insert must provide a non-null value, and an update may not null it out. With the field\'s own `visibleWhen` it is required WHEN SHOWN: a write whose record the predicate hides does not need it, a write that reveals the field empty is refused, and a predicate the server cannot evaluate counts as shown. On a multi-value lookup (`multiple: true`) required means NON-EMPTY array — an emptied required set fails validation loudly; `[]` does not satisfy it. NOT a column constraint — the physical NOT NULL is a separate explicit opt-in (`storage.notNull`), so tightening this on a deployed object is safe: existing null rows stay readable, and editable as long as the write does not touch this field.'),

  /**
   * The parts an `address` value must have filled in (`address` fields only).
   *
   * Judged on the value a write carries, beside `required` and by the same
   * error code. An address with no filled part is `required`'s question alone:
   * an optional address may stay empty. Once any part is filled, every part
   * listed here must be filled too, on an optional address as on a required
   * one. One rule for create, update, import and the public form
   * (`missingRequiredParts`, `@objectstack/core`); an update that leaves the
   * address out is not judged, so a stored row that already lacks a part stays
   * editable (ADR-0113).
   *
   * The members are `AddressSchema`'s parts, less `countryCode` and
   * `formatted`: the address form has no input for those two, so requiring one
   * would leave a form nobody could save. Refused on every other type, and an
   * empty or repeating list is refused, by this schema's superRefine.
   */
  requiredParts: z.array(addressRequiredPartSchema()).min(1, {
    error: '`requiredParts` lists no part, so it requires nothing: name at least one part of the address, or drop the key.',
  }).optional().describe(
    'Parts of the address that must be filled in (`address` fields only): any of `street`, `city`, `state`, '
    + '`postalCode`, `country`. An address with no filled part is still allowed unless the field is `required`; once '
    + 'any part is filled, or when the field is required, every listed part must be filled. A create, an update that '
    + 'sends the address, an import or a public form submission that leaves one blank is refused with the field code '
    + '`required`, naming the part. An update that leaves the address out is not judged. Refused on any other type.'
  ),

  /**
   * Physical storage constraints (ADR-0113). Deliberately separate from the
   * write contract above: `required` governs what a WRITE must provide;
   * `storage` governs what the COLUMN enforces. All four combinations are
   * legitimate — `required` alone is the criteria_json posture (legacy null
   * rows rest), `storage.notNull` alone is the engine-populated column
   * (audit fields, the tenant column). Declaring `notNull` over existing
   * null rows is a destructive migration gated by the schema-drift ceremony
   * (backfill first); a column STRICTER than its declaration is reported as
   * informational, never as actionable drift.
   */
  storage: z.object({
    notNull: z.boolean().optional().describe('Emit a physical NOT NULL on the column (ADR-0113). Absent = the column stays nullable even under `required: true` — the write contract is enforced at the engine, the only sanctioned write path, not by the database. Declaring this over existing null rows is a destructive migration gated by the schema-drift ceremony. Incompatible with `requiredWhen` (a conditional contract cannot be an unconditional column constraint).'),
  }).strict().optional().describe('Physical storage constraints (ADR-0113). Owns the DDL the write contract deliberately does not imply. Absent = no storage-level constraint requested.'),

  /**
   * The field's own search opt-in, read by `resolveSearchFieldResolution`
   * (`search-fields.ts`) on its auto branch only — ruling record 6573569376,
   * letter A: honoured, not retired (ADR-0049). The `$searchFields`
   * ingress allow-list is the same resolved set, so it admits what this key
   * admits.
   */
  searchable: z.boolean().default(false).describe(
    'Search this field when its object declares no `searchableFields`. The set `search` scans, and the '
    + 'set a `$searchFields` override may name, is then the type-based default (the text-like and '
    + 'select columns) plus every field marked `searchable: true`, of any type except '
    + '`secret`, `password` and `vector`, which stay excluded (a virtual `formula` field has no stored '
    + 'column, so it is never scanned either). `false`, the default, does not remove a field the '
    + 'type-based default already scans; to choose the set, declare `searchableFields`. '
    + 'When the object declares `searchableFields`, that list '
    + 'is the whole search set and this flag is not read (ADR-0061).',
  ),
  /**
   * Multi-value empty representation (ruling A on #29343, record 6591577985,
   * amending #9447, maintainer ruling 2026-08-18): a cleared OPTIONAL
   * multi-value field — every type `isMultiValueField` answers true for:
   * multiselect, checkboxes, tags, and select / lookup / user / file / image
   * with `multiple: true` — is stored as `null` by the write door, the same as
   * one never set, unique-covered or not: `[]` and `''` written to it store
   * `null`. This binds the field's empty representation for EVERY writer —
   * cascade repair (`set_null` member removal), form clears, API writes — not
   * as a cascade-only convention. It reverses #9447's "an emptied multi-value
   * lookup reads back as `[]`, never `null`" for optional columns: readers
   * (generated code, formula/filter predicates) meet `null` for an empty set,
   * and read `null` and `[]` alike as empty, since a row stored before the
   * rule can still hold `[]`. The `$empty` table's `multi_value` row
   * (`filter-empty-operator.ts`) is unchanged: `null` and `[]` both read as
   * empty. #9447's other half stands: `required` on a multi-value field means
   * non-empty list (see `required` above).
   *
   * Declarability: `multiple: true` outside the multi-capable types is refused
   * at parse (maintainer ruling 2026-09-13), and on `radio` by the narrower
   * 2026-08-22 ruling. The rulings and their dates live in these comments; the
   * describe is form help in Studio and carries only the rule (#22093).
   */
  multiple: z.boolean().default(false).describe('Allow multiple values (Stores as Array/JSON). Declarable ONLY on the multi-capable types — select, lookup, user, file, image — and redundantly on the inherently-multi option types (multiselect, checkboxes, tags); `multiple: true` on any other type, `radio` included, is REFUSED at parse. A cleared optional multi-value field is stored as `null`, the same as one never set: an empty list `[]` or an empty string written to it stores `null`, and the rule binds every writer (cascade repair, form clears, API writes). Read `null` and `[]` alike as empty, as the `is_empty` filter (`$empty`) does, since a row stored before this rule can still hold `[]`. On a `required` multi-value field the empty list is refused: `required` means a non-empty list.'),
  // `true` = unique WITHIN the tenant on a tenant-scoped object (composite
  // `(tenantField, field)` index); `'global'` = platform-wide single-column
  // unique. See {@link UniqueScopeSchema} for the scope vocabulary (ADR-0120).
  //
  // [#13894] No key-level `.default()` here, on purpose: the default is
  // TYPE-CONDITIONAL — `autonumber` ⇒ `'organization'`, every other type ⇒
  // `false` — and a key-level default can neither see `type` nor tell an
  // omitted key from an authored `false` (the opt-out spelling). It is
  // materialized by the `.overwrite()` tail of this schema, at this shape
  // position, so parse output for every non-autonumber type is byte-identical
  // to the `.default(false)` era. The JSON Schema therefore carries NO
  // `default` annotation (a single value would be wrong for one of the two
  // cases) — the description states the rule.
  unique: UniqueScopeSchema.optional().describe("Unique constraint and its scope (ADR-0120). 'organization' = one holder per organization (NULL-safe composite with the organization key part on organization-scoped objects) — prefer this explicit spelling in new code; true = same per-organization scope (positional synonym, stays valid); 'company' = one holder per company, by the company the record itself names (`owning_company_id`): for a number each company's own system issues, such as an ERP invoice number; records without a company are one group, and the word is refused on an object the platform writes no company on; 'global' = one holder across the whole installation. 'tenant'/'org' are rejected — the word is 'organization'. Omitted ⇒ false, EXCEPT on an `autonumber` field, where omitted ⇒ 'organization' (an auto-number is a business identifier, so the platform makes it unique per organization by default — the same tenant-composite shape an explicit `unique: true` produces). To opt an autonumber field out, write `unique: false` explicitly — legitimate only for a display-only sequence that is not used to identify the record; the platform's duplicate scan (`os migrate duplicates`) still treats every autonumber field as an identifier."),
  defaultValue: z.unknown().optional().describe('Default applied on INSERT when the field is omitted or null (`\'\'` is a real value, not absence). Three legal shapes, discriminated in the engine\'s own order: a CEL Expression envelope `{ dialect: \'cel\', source: \'today()\' }` (accepted structurally; result type is a runtime concern); a runtime TOKEN — `NOW()` on `datetime`/`date`/`time` only, `current_user` on `user` or `lookup` with `reference: \'sys_user\'` only, neither on a multi-value field; or a LITERAL, which must satisfy this field\'s own stored value contract (ADR-0104 D1 `valueSchemaFor`). Anything else is refused at parse time with a prescriptive message.'),
  
  /**
   * Create-time suggestion: the value a record create form suggests for THIS
   * field, computed from another field of the same object through a closed
   * transform, until the person edits it (ruling A on objectstack#39156).
   * Shape, refusals and the ruled terms live in `./field-suggest-from.ts`;
   * the form renderer honours it (renderer fork ruled B, record 7878869573),
   * and the describe names only the create surfaces a test pins (ruled term 4).
   */
  suggestFrom: SuggestFromSchema.optional().describe(
    "Suggests this field's value on a record create form from another field of the same object, through a closed transform — e.g. `suggestFrom: { field: 'label', transform: 'slugify' }` on a `name` field, so typing the label fills the machine name. "
    + 'A suggestion, not a rule: the form stops suggesting once the person edits this field, it never runs when a record is edited, and no server door reads it — an import, an API write or a flow that omits the field gets nothing, and the object\'s own validations still judge the value saved. '
    + 'Valid only on a `text` field a person writes: not `readonly`, not `uiReadonly`, not computed (`formula`, `summary`, `autonumber`, or an `expression`). `field` must name another declared field of the same object. '
    + 'Honoured by the record create form in a page, a dialog or a drawer, in its simple, tabbed or wizard layout (in a wizard the source may be answered on an earlier step than the target). '
    + 'Not honoured by a board (kanban) quick-add, a calendar quick create or a line-item row, which create a record without that form: there the person types the value.',
  ),
  /** Text/String Constraints */
  // #11566 — a character length is a positive integer, so `0`, `-5` and `12.5`
  // are refused at the producer (house pattern: the #8321 `precision`/`scale`
  // refusal below; same "a malformed count has no defined meaning" argument —
  // `maxLength: 0` measurably sent schema-drift planning `varchar(0)` DDL no
  // server accepts, at severity error/destructive, before #11431 taught the
  // consumer to defend itself). Which TYPES may author the key is the
  // superRefine below (BOUNDED_STRING_FIELD_TYPES).
  maxLength: z.number().int().min(1).optional().describe('Max character length (positive integer). Only authorable on types that store a bounded string: text, textarea, email, url, phone, password, markdown, html, richtext, code, signature, qrcode. Checked on the WRITTEN value only (the `min`/`max` transition-gate class): a stored value longer than a bound declared later is never re-read and survives unrelated edits — only a write carrying an over-long value is refused.'),
  // #11949 (maintainer ruling 2026-08-25) — `minLength` converges on the
  // #11566 template above, `maxLength`'s twin defect pair: same shape, same
  // applicability set, same forms convergence. The lower bound is deliberately
  // 1, not 0: "no minimum" is expressed by OMITTING the key, so `minLength: 0`
  // is a permanently-true declaration — exactly the vacuous noise an AI
  // metadata author mass-produces — and is refused loudly at authoring instead
  // of parsing cleanly and asserting nothing.
  minLength: z.number().int().min(1).optional().describe('Min character length (positive integer; `minLength: 0` is refused — express "no minimum" by omitting the key). Only authorable on types that store a bounded string: text, textarea, email, url, phone, password, markdown, html, richtext, code, signature, qrcode. Checked on the WRITTEN value only (the `min`/`max` transition-gate class): a stored value shorter than a bound declared later is never re-read and survives unrelated edits — only a write carrying a too-short value is refused.'),
  // #14168 (maintainer ruling 2026-09-02, option A): a field-level value
  // domain drawn from the SAME closed vocabulary and judged by the SAME
  // membership predicate as `Specifier.valueDomain` (shared/value-domain.zod.ts
  // — `isValueDomainMember`), so a time zone accepted in Settings is the time
  // zone accepted in a field. The vocabulary does not widen here. Which TYPES
  // may author the key is the superRefine below (VALUE_DOMAIN_FIELD_TYPES —
  // `text` only; the docblock on that set records the measurement against the
  // `maxLength` family). The write-path refusal (`value_domain`, ADR-0114
  // catalog member) is the engine's half of the same ruling.
  valueDomain: ValueDomainSchema.optional().describe('Standard value domain the WRITTEN value must be a member of: `iana_time_zone` (an IANA/tzdb zone identifier such as `UTC`, `Asia/Kolkata`, `Europe/Kyiv` — membership is the `Intl.DateTimeFormat` probe, never the `Intl.supportedValuesOf` enumeration, which omits `UTC`), `iso_4217_currency` (an ISO 4217 alphabetic currency code, uppercase, e.g. `CHF`) or `iso_3166_alpha2` (an ISO 3166-1 alpha-2 country code, uppercase, e.g. `CH`). The same closed vocabulary and the same membership predicate as a settings specifier\'s `valueDomain`. Only authorable on `text` — the one type whose stored value is a single plain string naming the member. Checked on the WRITTEN value only (the `min`/`max`/`maxLength` transition-gate class): a stored value outside a domain declared later is never re-read and survives unrelated edits — only a write carrying a non-member is refused, with the field error code `value_domain`. Reach for it precisely where a pattern cannot help: `^[A-Z]{2}$` admits `ZZ`, and `Mars/Olympus` is a shape-valid zone that does not exist.'),

  // objectui#6140 (maintainer ruling 2026-08-25, Option A — verbatim:
  // 「就全部接受，然后继续下一批」): `rows` was consumed-but-undeclared.
  // objectui's `RichTextField` has always read it (`richField?.rows || 8`,
  // behind the `markdown`/`html`/`richtext` registry keys — reached through an
  // `as any` on the metadata carrier) and `TextAreaField` likewise
  // (`textareaField?.rows || 4`), while this strict shape refused the key at
  // publish — the capability worked in the running app and failed for exactly
  // the author who wrote it legally. Declared here for precisely the measured
  // consumption set (MULTILINE_EDITOR_FIELD_TYPES; the superRefine below is
  // the #11566 template). The value shape follows the house count discipline
  // (#8321 / #11566: a row count of 0, -5 or 2.5 has no defined meaning;
  // objectui's `TextareaFieldMetadata` spells `rows?: number` only because a
  // TS interface cannot say more). The ruling's capability expansion STOPS at
  // `rows` — the four inert rich-text editor keys (`toolbar` / `preview` /
  // `minHeight` / `maxHeight`) stay undeclared.
  rows: z.number().int().min(1).optional().describe('Height of the INLINE multiline editor, in text rows (positive integer — the HTML textarea `rows` attribute; fullscreen/dialog editor surfaces size themselves and ignore it). Only authorable on multiline editor types: textarea, markdown, html, richtext. Omit it for the widget default height.'),

  /** Number Constraints */
  // #8321 — `precision`/`scale` are digit COUNTS, so a non-integer or negative
  // declaration has no defined meaning. #7501 made `scale` enforced at write
  // time with a deliberate `Number.isInteger(def.scale) && def.scale >= 0`
  // runtime guard that leaves a malformed declaration UNENFORCED (inventing
  // floor/round semantics in a consumer would be PD #12 guessing) — so
  // `scale: 2.5` silently got no enforcement at all: the declared-but-inert
  // shape that hides AI-authored metadata errors. Refuse it at the producer
  // instead (ADR-0078 declared=enforced; house pattern `z.number().int().min(0)`).
  // ⚠️ `currencyConfig` has NO decimal-places key: its `precision` was removed
  // (#19992) and its `decimals` / `scale` spellings are refused with the same
  // prescription — see CURRENCY_CONFIG_DECIMAL_PLACES_GUIDANCE. Do not
  // conflate this total-digit count with a currency's decimal places.
  // #19992 (triage ENFORCE on the #18900 ④ criterion, SQL DECIMAL(p, s) /
  // Salesforce Length + Decimal Places) — the count is ENFORCED at the
  // write seam: `packages/objectql`'s record validator refuses a value whose
  // digit count exceeds it (`max_precision`), after the `max_scale` branch and
  // on the same stored-value basis. ⛔ Not a column size: every numeric column
  // stays the fixed exact decimal of NUMERIC_COLUMN_REPRESENTATION. The
  // describe states the counting rule because the field reference page is
  // generated from it, and that page is what an author reads.
  // #39173 — the lower bound is 1, not 0: a TOTAL digit count of 0 admits
  // only the value 0, so `precision: 0` published clean and then refused every
  // non-zero write (`max_precision`). Measured: an in-app build agent wrote it
  // meaning zero decimal places, which is `scale: 0`. "No digit limit" is
  // expressed by omitting the key (the `minLength` lower-bound argument above),
  // so the never-usable value is refused at authoring with the prescription
  // ({@link PRECISION_LOWER_BOUND_MESSAGE}).
  precision: z.number().int().min(1, { message: PRECISION_LOWER_BOUND_MESSAGE }).optional().describe('Total digits (positive integer; `precision: 0` is refused — it would admit only the value 0, and zero decimal places is `scale: 0`; omit the key for no digit limit) — the `p` of a DECIMAL(p, s): the digits of the value, integer and fraction together, counted at the field\'s decimal places, so `precision: 5, scale: 2` holds up to 999.99 and refuses 1234.5 (1234.50 is 6 digits). Enforced on writes of `number`, `currency`, `percent`, `rating` and `slider` fields: a value that needs more digits is refused with field code `max_precision`, never rounded. Counted on the STORED value: at the declared `scale` when one applies, else at the value\'s own decimal places (leading zeros never count) — so on a `currency` field, where `scale` is refused, an amount\'s written decimals count toward the total; a fraction-stored `percent` is counted two places further right (`scale + 2`, or 2 with no `scale`), which makes the count that of the percentage-point value as displayed. Not decimal places (that is `scale`; a currency\'s are its CLDR fraction digits) and not a column size: every numeric column keeps the platform\'s fixed exact decimal whatever this declares. Not read on any other field type.'),
  // #18972 — and an UPPER bound, for the same declared=enforced reason one
  // axis over: `scale` is unrenderable above 100 at every consumer, so a
  // larger declaration could only ever crash a reader. See
  // {@link MAX_RENDERABLE_SCALE} for the measurement and why the number is
  // the platform's rather than a policy.
  // #19320 — and on ONE type the declared number is not the stored allowance.
  // Maintainer ruling batch #161 item 3 letter B (2026-09-18): on a `percent`
  // field `scale` counts the decimal places of the PERCENTAGE-POINT value as
  // displayed and entered — the landed objectui#9295 convention — and the
  // storage side DERIVES from the field's storage scale instead of being
  // declared a second time. A fraction-stored percent (`percentScaleOf` =
  // `fraction`) holds the same quantity two places further right, so
  // `packages/objectql`'s `max_scale` branch allows it `scale + 2`; a
  // whole-percent field (`max` above 1) stores the displayed number itself and
  // is allowed exactly `scale`, as are `number`, `rating` and `slider`.
  // ⛔ Both halves belong in the `.describe()` and not only in this comment:
  // the field reference page is generated from the describe, and an author who
  // reads only that page is exactly the author the ruling is about.
  // #19629 — and on ONE type the key is not authorable at all: ruling
  // 5791803339 (batch #215 item 1, letter B) retires `scale` from `currency`,
  // refused in the superRefine below, with the remedy ruling 5805782503
  // (batch #218 item 2, letter 乙) words. The describe names the type set the
  // key still applies to, for the same reason as above.
  scale: z.number().int().min(0).max(MAX_RENDERABLE_SCALE, { message: SCALE_UPPER_BOUND_MESSAGE }).optional()
    .describe('Decimal places (integer 0-100). Applies to `number`, `percent`, `rating` and `slider` fields, where it is enforced on writes, and to a `formula` field, whose computed result is rounded to it — a `formula` whose `returnType` is `percent` counts the places of its displayed percentage, as a `percent` field does, so a fraction result is rounded to `scale + 2` places. REFUSED on a `currency` field — delete it there: a currency amount\'s decimal places are its currency\'s, so the currency\'s CLDR fraction digits decide how the amount displays, and a currency write\'s decimal places stay unconstrained unless `currencyConfig.maxDecimals` is `currency`. OMITTED on a `percent` field ⇒ 0 decimal places, so a stored 0.25 reads `25%` on every face; omitted on any OTHER numeric type declares NO fixed width — the value keeps its natural precision, and a DECLARED `scale: 0` (a year, a fiscal period, an ordinal) stays distinguishable from having declared nothing, so nothing is defaulted there. Consumers resolve the effective width by calling `resolveFieldScale` from `@objectstack/spec/data`, the single source for an absent `scale`: a renderer that spells its own fallback is a width no other face can see, and that is how one stored 0.25 came to read `25%` on the read-only cell and `25.00%` in the edit widget. On a `percent` field this is the number of decimal places of the PERCENTAGE-POINT value as displayed and entered — `scale: 2` means 12.34% — and the STORED precision derives from the field\'s storage scale rather than being declared again: a fraction-stored percent (no `max`, or a `max` at or below 1) stores 12.34% as 0.1234 and is allowed `scale + 2` decimal places at the write seam, while a whole-percent field (`max` above 1) stores the displayed number itself and is allowed exactly `scale`. `number`, `rating` and `slider` are allowed exactly `scale`. The upper bound is the platform\'s, not a policy: renderers turn `scale` into fraction digits through `toFixed` and `Intl.NumberFormat`\'s `maximumFractionDigits`, both of which throw a RangeError above 100 — so a larger declaration is unrenderable by any conforming consumer.'),
  min: z.number().optional().describe('Minimum value. Checked on the WRITTEN value only — the same transition-gate class as `requiredWhen`: an UPDATE validates just the fields the payload carries, so a stored value below a bound declared later is never re-read and survives unrelated edits; only a write that carries an out-of-bound value is refused, and a repairing write is accepted. For an invariant re-checked on every write, declare a `validations[]` `script` rule instead.'),
  max: z.number().optional().describe('Maximum value. Checked on the WRITTEN value only — the same transition-gate class as `min`: a stored value above a bound declared later is never re-read and survives unrelated edits; only a write that carries an out-of-bound value is refused. For an invariant re-checked on every write, declare a `validations[]` `script` rule instead.'),
  /**
   * Presentation hint (#7768): whether a `number` field renders with digit
   * grouping (`Intl.NumberFormat`'s `useGrouping`, e.g. `2,026` vs `2026`).
   * `scale` was the ONLY presentation-adjacent property `number` had, and it
   * governs decimal places, not grouping — console renderers constructed
   * `Intl.NumberFormat` with grouping unconditionally ON, so an
   * ordinal/identifier integer stored as `Field.number({ scale: 0, min: 1900
   * })` (a year) rendered `2,026` everywhere it was shown. Downstream apps hit
   * this three times (hotcrm-heimao#35/#40/#59) and each time converted the
   * field to `Field.text` to escape the comma — trading away numeric
   * semantics (range validation, sort-as-number, arithmetic) for a display
   * detail that had nothing to do with the field's TYPE.
   *
   * Three-valued, and the absent case is deliberately NOT "grouping off":
   *   - **absent** (default state) — the author has not judged whether this
   *     number reads as a quantity or an identifier; the RENDERER decides.
   *     Today that is an interim heuristic (objectui#4033: a declared
   *     `scale: 0` reads as a discrete integer, a year or an ordinal, and
   *     drops grouping, while any other `scale`, or none, keeps it — no
   *     bound is read);
   *     eventually the locale's own default. Neither contract lives here —
   *     this key only carries the author's EXPLICIT override when they have
   *     one, exactly like `min`/`max`/`scale` carry constraints without
   *     asserting what an unconstrained field means.
   *   - **`false`** — the author's explicit opt-out: this integer is an
   *     identifier/ordinal (year, ID, zip code, quantity meant to scan
   *     un-grouped), never grouped regardless of what the renderer's
   *     heuristic would have guessed.
   *   - **`true`** — the author pins grouping ON, overriding the heuristic
   *     the other way (a large monetary-like count that should always read
   *     with separators even if it would otherwise be judged ordinal-shaped).
   *
   * Maps 1:1 onto `Intl.NumberFormat`'s `useGrouping` option; the console
   * number renderers are expected to pass it straight through. No default is
   * declared here on purpose — unlike `autonumberFormat`'s JSON-Schema
   * `default` annotation, there is no single grouping behavior every
   * `number` field should present: the renderer half of this contract has
   * landed (objectui's `shouldGroupDisplayNumber` reads an authored value
   * first) and keeps the interim heuristic for an absent key.
   */
  useGrouping: z.boolean().optional().describe('Digit-grouping presentation hint for `number` fields — maps to `Intl.NumberFormat`\'s `useGrouping`. Absent = renderer decides (interim heuristic today, locale default eventually); `false` = author opts out of grouping (e.g. a year or other ordinal/identifier integer); `true` = author pins grouping on.'),

  /**
   * Presentation hint: how a `percent` value is drawn wherever the field is
   * shown read-only — list-grid cells and the record page alike. The Studio
   * UI's percent face draws a progress bar beside the number for every value,
   * which reads right for progress (a task 60% done) and wrong for a rate or a
   * probability (an opportunity's 25% win probability is not 25% of the way
   * anywhere). `Field.format` cannot carry this — it declares no vocabulary —
   * and `Field.widget` is the form's input override, not the read-only face.
   *
   * Same posture as `useGrouping` above: a flat, optional, per-type display
   * hint with no declared default and no parse-time type restriction.
   *   - **absent** — the renderer's default face, the progress bar today;
   *   - **`'bar'`** — the author pins the progress bar;
   *   - **`'plain'`** — the percentage as text alone (a stored 0.25 reads
   *     `25%`, at the field's `scale`), no bar.
   * Display only: it changes no stored value, no validation and no width.
   *
   * Read by the console's percent face (`PercentCellRenderer` under `ui/`) on
   * every read-only host: list-grid cells, the record page's fields and its
   * header chips. The liveness row is `live` and names the relay sites that
   * carry the key to that renderer.
   */
  percentDisplay: z.enum(['bar', 'plain']).optional().describe('How a `percent` field, or a `formula` whose `returnType` is `percent`, is displayed read-only (list cells, record page). Absent = the renderer default, a progress bar beside the percentage; `bar` = pin the progress bar; `plain` = the percentage as text alone, with no bar, for a rate or a probability rather than progress. Display only: the stored value, its validation and its decimal places (`scale`) are unchanged.'),

  /**
   * The word shown where this field's value is `null`, in place of the dash: a
   * credit limit nobody set reads "Unlimited". It follows
   * `DatasetDimensionSchema.nullLabel` and `GroupingFieldSchema.nullLabel`,
   * the display name of the null bucket, one level down: here it names the
   * null VALUE of a field on one record.
   *
   * Plain text, as `label` and `placeholder` are on a field; the reader's
   * language comes from the field's translation entry
   * (`objects.<object>.fields.<field>.nullLabel`), served on this key.
   *
   * Display only: the value stays `null` in the API, in filters, sorts,
   * reports and exports. Only `null` draws it. A value the answer does not
   * carry at all (a create form, a row read without the column) keeps the
   * dash, because nobody has said it is empty.
   *
   * A formula that cannot be computed also reads `null` (a fault in the
   * expression, or a related record this reader may not read), and no reader
   * can tell the two apart, so the describe tells the author.
   */
  nullLabel: z.string().optional().describe('Word shown where the value is `null`, instead of a dash — e.g. `Unlimited` on a limit nobody set. Valid only on `number`, `currency`, `percent`, `formula` and `summary` fields; drawn in list cells, on the record page and in read-only form fields. Translated by the field\'s translation entry (`nullLabel`). Display only: the value stays `null` in the API, filters, sorting, reports and exports. A formula that cannot be computed also reads `null` (a fault in the expression, or a related record the reader may not read) and shows this word too, so declare it on a formula only where `null` means nothing else.'),

  /**
   * Media Constraints (ADR-0104 D3 wave 2)
   *
   * Apply to the media family — `file`, `image`, `avatar`, `video`, `audio`.
   * Declared here rather than only in the upload widget because the client's
   * check is a convenience, not a control: it can be bypassed by any caller
   * that talks to the API directly. Once the platform owns the file (`sys_file`
   * carries its MIME type and byte size), the server re-checks a record write
   * against these declarations authoritatively.
   *
   * Both were read by the upload widgets long before this — `field.accept`,
   * `field.maxSize` — while `FieldSchema` did not declare them, so an author
   * writing them had them silently stripped at parse and the constraint simply
   * never existed. That is the ADR-0104 failure class (a declaration accepted
   * in source, dropped in the contract, with no feedback); declaring them here
   * and enforcing them server-side is what closes it.
   */
  accept: z.array(z.string()).optional().describe(
    'Permitted upload types for media fields, as MIME types or extensions '
    + '(e.g. ["image/*", ".pdf"]). Offered to the file picker AND enforced on write.',
  ),
  maxSize: z.number().int().positive().optional().describe(
    'Maximum permitted file size in BYTES for media fields. Enforced on write against '
    + 'the stored file size, not just checked in the browser.',
  ),

  /**
   * Selection Options — the field's own inline option list.
   *
   * A `select` / `radio` field needs an option source: a non-empty `options`
   * list here, or a `picklist` reference below. With neither (an empty
   * `options: []` included) it is refused at parse — the form control would
   * offer nothing and server-side value validation would be off. The
   * free-form option types (`multiselect`, `tags`) and `checkboxes` may omit
   * both.
   */
  options: z.array(SelectOptionSchema).optional().describe(
    'Static options for the option types. A `select` / `radio` field needs a non-empty list here or a '
    + '`picklist` — with neither (or `options: []`) it is refused at parse.',
  ),

  /**
   * Reference to a shared option list — a `picklist` item, by name — in place
   * of inline `options` (`data/picklist.zod.ts`).
   *
   * Mutually exclusive with `options`, refused at this door when both are
   * written: the field's options come from exactly one source. Valid only on
   * the option types (`select`, `radio`, `multiselect`, `checkboxes`,
   * `tags`), the types whose value is an option code. A `select` / `radio`
   * must declare one of the two: with neither it is refused at parse.
   *
   * `PicklistServedFieldSchema` declares the served form.
   * Option labels translate under `picklists.<name>.options.<value>`, which
   * every referencing field inherits.
   */
  picklist: SnakeCaseIdentifierSchema.optional().describe(
    'Name of a shared `picklist` whose options this field offers — instead of `options`, never with it. '
    + 'Option types only (select, radio, multiselect, checkboxes, tags). A select / radio declares this or a '
    + 'non-empty `options`; with neither it is refused at parse.',
  ),

  /**
   * Relationship Config
   * 
   * Used by `lookup` and `master_detail` field types to define cross-object references.
   * The `reference` property is **required** for these types — it identifies the target
   * object whose records this field links to, and the superRefine below enforces it:
   * a `lookup` / `master_detail` whose `reference` is missing, empty, or
   * whitespace-only is refused at
   * parse time. The engine uses `reference` during $expand
   * post-processing to resolve foreign key IDs into full related objects via batch queries.
   * 
   * For `master_detail` fields, the parent record controls the lifecycle of child records
   * (e.g., cascade delete). For `lookup` fields, the reference is a soft link.
   *
   * On a `tree` field the key is OPTIONAL and, when present, must name the
   * declaring object itself (#14892): a hierarchy is parent/child within one
   * object, so the value is a redundant self-annotation. This schema cannot
   * judge it — a field does not know which object declares it — so the
   * refusal of any other target lives on `ObjectSchema` / `ObjectExtensionSchema`
   * (`object.zod.ts`, `refuseForeignTreeReference`), where the own name is known.
   * Absent, it is written there too (#23065, `materializeTreeSelfReferences`):
   * the object's parse gives the field its own object's name, and so does the
   * engine's object registry for a definition that reaches it unparsed, so every
   * reader of the target — the delete walk that honours `deleteBehavior`,
   * `$expand`, the write-time reference check — sees an ordinary self-reference.
   *
   * [#24677] A `lookup` / `master_detail` never targets a stored-metadata-body
   * table (`STORED_METADATA_BODY_OBJECTS`: `sys_metadata`,
   * `sys_metadata_history`). Its rows are served only through the metadata
   * protocol's own door, so the engine never hydrates a reference into one
   * (`$expand` keeps the stored id; a master-detail `parent` root stays
   * unbound). The refusal is the authoring rules', beside the refusal of a
   * formula or validation rule reading through such a field
   * (`@objectstack/lint`'s expression rule), so `os validate`, `os build` and
   * the object save door refuse it alike.
   */
  reference: z.string().optional().describe(
    'Target object name (snake_case) for lookup/master_detail fields. '
    + 'Required for relationship types. Used by $expand to resolve foreign key IDs into full objects. '
    + 'Never a stored-metadata table (`sys_metadata`, `sys_metadata_history`): their rows are served only '
    + 'through the metadata API, so the engine never hydrates a reference into one, and `os validate`, '
    + '`os build` and the object save door refuse it. '
    + 'On a `tree` field it is optional and, if given, must be the declaring object\'s own name — '
    + 'the object schema refuses any other target, and writes the own name when it is left out.'
  ),
  /**
   * Polymorphic pointer declaration (ADR-0052 §5 — the ActivityPointer model).
   *
   * Marks this `text` field as the ID HALF of a two-column pointer pair: its
   * value is a record id of the object NAMED BY the sibling field this key
   * points at — `record_id: Field.text({ referenceVia: 'object_name' })` on
   * `sys_activity` is the canonical pair. The target object varies per ROW
   * (read from the sibling column), which is exactly what the static
   * `reference` key cannot express; the two are mutually exclusive.
   *
   * What declaring it ENFORCES today (#11339): seed loading resolves the
   * authored value as a natural key against the object the sibling column
   * names — the same externalId machinery lookup references use — and treats
   * an unresolvable pointer as the loud reference failure it is, instead of
   * storing the literal string as a row that attaches to nothing. It does NOT
   * (yet) add referential integrity, cascade behavior, or $expand support —
   * consumers that do not read this key keep treating the field as plain text.
   */
  referenceVia: z.string().regex(/^[a-z_][a-z0-9_]*$/).optional().describe(
    'Declares this text field as the id half of a polymorphic pointer pair (ADR-0052 §5 ActivityPointer): '
    + 'the value is a record id of the object named by the SIBLING FIELD this key names — e.g. '
    + "`record_id` with `referenceVia: 'object_name'`. The sibling must be a declared field on the same "
    + 'object holding an object machine name. Text fields only; mutually exclusive with `reference` (a '
    + 'static and a per-record target contradict). Enforced today at seed load: the value resolves as a '
    + 'natural key against the object the sibling column names, and an unresolvable pointer is refused '
    + 'loudly instead of stored verbatim. Adds no referential integrity or $expand behavior.'
  ),
  /**
   * Platform-deleted target predicate for a polymorphic pointer (objectui#12489
   * ruling `6203737086`, letter A). Rides beside {@link referenceVia}.
   *
   * Declares that, on a row whose sibling `select` field `field` holds the
   * option value `value`, the record this pointer names was DELETED — by the
   * platform's own assertion, not a guess from a failed read. A renderer draws
   * the tombstone from that option's own label, reads nothing and links
   * nothing. `sys_approval_request.record_id` with
   * `{ field: 'cancel_reason', value: 'record_deleted' }` is the producer the
   * ruling names.
   *
   * Refused at parse unless the declaration is honest:
   * - on a field that declares no `referenceVia` (this schema's superRefine) —
   *   there is no per-row pointer for the predicate to qualify;
   * - when `field` is not a declared single-value `select` with inline
   *   `options` on the same object, or `value` is not one of those options
   *   (`ObjectSchema`'s superRefine — only the object holds the sibling map).
   */
  referenceDeletedWhen: strictObject({
    surface: "this field's `referenceDeletedWhen` predicate",
    history:
      'This shape was closed from the day it was declared — an unknown key here was never accepted, so a '
      + 'misspelled predicate cannot parse and silently never mark a target deleted.',
    aliases: { option: 'value', equals: 'value', sibling: 'field' },
  }, {
    field: z.string().regex(/^[a-z_][a-z0-9_]*$/).describe(
      'The SIBLING `select` field on the same object whose value marks the target as deleted (snake_case).',
    ),
    value: z.string().describe(
      'The option value of that `select` field that means "the referenced record was deleted by the platform".',
    ),
  }).optional().describe(
    'Marks the record a `referenceVia` pointer names as PLATFORM-DELETED on rows where a sibling `select` '
    + "field holds one declared option — e.g. `record_id` with `{ field: 'cancel_reason', value: "
    + "'record_deleted' }`. A renderer then draws a tombstone from that option's own label, reads nothing "
    + 'and links nothing. Valid only beside `referenceVia`; `field` must be a single-value `select` on the '
    + 'same object declaring inline `options`, and `value` one of its option values — any other shape is '
    + 'refused at parse.'
  ),
  // #29171 (director ruling 6574398310, letter B): `referenceNameVisible`.
  // Served by objectql's `$expand` (#29460, `engine-reference-name-visible.ts`);
  // its text-only rendering is the ui lane's card (#29462).
  /**
   * Declared name exposure for a relationship whose target the reader may not
   * be able to read. SERVED on the expanded read (ADR-0049: declared =
   * served): `$expand` on the field answers a target the reader is refused —
   * by the object's read gate or its row scope — as
   * `{ id, name, readRefused: true }`, per element on a `multiple: true`
   * field. An unexpanded read answers the stored id, as it does for every
   * reader (ADR-0104 D1). A dataset split by the field labels its rows with the
   * same name (#48227, service-analytics' `declared-reference-names.ts`, which
   * reads it through `$expand` as the caller).
   *
   * Declared per referencing field by the application author, never on the
   * target object: the application decides whose names its own pages reveal.
   * `true` declares that a principal who can read the record carrying this
   * field MAY see, for the record this field points at, its display name and
   * its id, even when that principal cannot read the target record. The name
   * is the ADR-0079 D4 display name `resolveRecordDisplayName` answers: the
   * target object's `nameField`, else its `displayNameField`, else the derived
   * title field. The served value is `ReferenceNameOnlyValueSchema`
   * (`field-value.zod.ts`). Nothing else of the target:
   * `$expand` on this field MUST return the same name and id only, the field's
   * own `displayField` MUST NOT widen what is shown, and the renderer shows the
   * name as text with no link to the target record. A principal who can read
   * the target is served exactly what it is served without the key.
   *
   * The key lifts the RECORD-level refusal only. A field-level rule on the
   * name field itself still holds, and the engine reads that field only where
   * it computes nothing the security layer owns. The name served is the
   * ADR-0079 floor (`Record #` and the id) in five cases (objectql's
   * `servableNameField`): the reader's field-level security keeps
   * that field from it; the field declares a `maskingRule`; it is a formula
   * reading through another reference; an explicit `nameField` (or
   * `displayNameField`) points at a column that is neither title-typed nor
   * `autonumber`; or no field-level answer can be had for the reader. A
   * target with no resolvable or no non-empty name reads as the same floor,
   * as it does for every reader.
   *
   * Absent or `false` keeps the restricted-reference posture: a lookup whose
   * target the reader cannot read shows no name. Valid on `lookup` and on
   * `user` (the `sys_user` reference, which the same key covers); refused at
   * parse on every other type (this schema's superRefine), `false` included.
   */
  referenceNameVisible: z.boolean().optional().describe(
    'Declared name exposure (`lookup` and `user` fields only). TRUE declares that a principal who can '
    + 'read the record carrying this field may see the referenced record\'s display name (the target '
    + 'object\'s `nameField`, else its `displayNameField`, else the derived title field) and id even when '
    + 'that principal cannot read the referenced record. Served on `$expand`: a target the reader is refused '
    + '(the object\'s read gate or its row scope) answers `{ id, name, readRefused: true }` '
    + '(`ReferenceNameOnlyValueSchema`), per element on a multi-value field; an unexpanded read '
    + 'answers the stored id, as for every reader. A dataset split by this field labels its rows with the '
    + 'same name. Nothing else of the target: `$expand` on this field '
    + 'returns the same name and id only, the field\'s `displayField` does not widen it, and the name '
    + 'renders as text with no link to the target. A field-level rule on the name field still holds, and '
    + 'the name field is read only where nothing the security layer owns must be computed: the name is the '
    + '`Record #` floor with the id when the reader may not read that field, it declares a `maskingRule`, '
    + 'it is a formula reading through another reference, an explicit `nameField` (or its `displayNameField` '
    + 'alias) points at a column that is neither title-typed nor autonumber, or no field-level answer can be '
    + 'had for the reader. A target '
    + 'with no resolvable or no non-empty name reads as the same floor. So does a row of a platform table whose '
    + 'name is served by that table\'s own read alone (the activity stream, comments and their reactions, '
    + 'attachments and their versions, sent and received mail and its links to records, in-app notifications, '
    + 'a person\'s devices and chat-workspace links): '
    + 'the id is served, the name is the floor. A principal who can read the target is '
    + 'served exactly what it is served without the key. Absent or false keeps the restricted-reference '
    + 'posture for a target the reader cannot read. Declared on the referencing field only; there is no '
    + 'target-object switch. Refused on any other type.'
  ),
  /**
   * Inbound mail association — `email` fields only (#22870; ruling
   * `6116489638`, Q1 → A, under the inbound-mail design record on #8998).
   *
   * Marks this email field as identifying a message correspondent. The one
   * closed extension point of inbound mail — "given these participant
   * addresses, which record(s) does this message belong to?" — is answered by
   * this declaration, never by app code:
   *
   * - **Input:** the participant set — the normalised addr-specs of From,
   *   Sender, Reply-To, To and Cc, plus those of a forwarded message the mail
   *   carries, minus the receiving mailbox's own addresses — scoped to the
   *   mailbox's organization.
   * - **Output:** one association per match, naming the object, the record id,
   *   this field and the matched address. An empty set leaves the message in
   *   the mailbox's unassociated pool.
   *
   * The platform learns which fields carry a correspondent's address, the same
   * kind of fact as `searchable`, and never what a contact is: every object
   * that flags a field is treated alike. No resolver contract is published.
   *
   * Declared = enforced (ADR-0049). The parse seam refuses it on every type
   * but `email` (the superRefine below, beside the `referenceVia` checks): no
   * other type stores an address to match. The runtime reader is the mailbox
   * service's ingest and re-match, which lands with the ingest card; until it
   * does, the liveness ledger row is `planned` with `authorWarn`, so an author
   * who sets it is told it takes no effect yet. No default: `undefined` always
   * means "not authored".
   */
  mailAssociation: z.boolean().optional().describe(
    'Inbound mail association (`email` fields only): TRUE marks this field as identifying a correspondent. '
    + 'When a mailbox service ingests a message, it associates the message with every record of this object '
    + "whose value in this field equals one of the message's participant addresses (From, Sender, Reply-To, To "
    + 'and Cc, plus those of a forwarded message it carries; ASCII case-insensitive; the receiving mailbox\'s '
    + "own addresses excluded; only within the mailbox's organization). A message no record matches waits in "
    + "the mailbox's unassociated pool. Refused on any other type. Takes effect only where a mailbox service "
    + 'is composed.'
  ),
  // `referenceFilters` (string[]) removed in the 16.x line (#2377, ADR-0049):
  // the lookup picker reads the structured `lookupFilters` ({field,operator,value}),
  // never this string[] form — as authored it filtered nothing. Use `lookupFilters`.
  /**
   * #9689 (maintainer ruling 2026-08-19, Q1 = A — the #7918 Option A shape) —
   * `.default('set_null')` moved off this property and into the `.overwrite()`
   * below, and this placement is load-bearing. A property-level default
   * materializes AT PARSE, so a refinement over the parsed object cannot tell
   * an authored `deleteBehavior: 'set_null'` from an untouched one — measured:
   * a bare `master_detail` and one explicitly declaring `set_null` parsed to
   * BYTE-IDENTICAL output, so a naive per-type refinement would refuse every
   * bare `master_detail` ever parsed (the permanently-noisy shape the #7918
   * ruling forbids). Declared `.optional()`, the authored-vs-absent
   * distinction survives to the `.superRefine` below — where an AUTHORED
   * `set_null` on a `master_detail` is a named parse-time rejection — and the
   * `.overwrite` then materializes the same `'set_null'` AFTER the check, at
   * its shape position, so parse OUTPUT is byte-identical to the
   * `.default('set_null')` era. The `default` annotation states the contract
   * default to schema consumers without touching parse order — the
   * `autonumberFormat` pattern below.
   *
   * #9784 — the `.overwrite` materializes the default ONLY on the reference
   * types where the key has meaning (`lookup` / `tree`; `master_detail` omits
   * it per the #9689 idempotent-materialization ruling). On every other type
   * the key was inert by construction — the engine's referential delete walk
   * reads it only on a `master_detail`, `lookup` or `tree` field that carries a
   * `reference`, and on a `user` field that declares a `deleteBehavior` (the
   * family predicate `statesDeleteSemantics` in
   * `packages/objectql/src/engine.ts`; a `tree`'s `reference` is its own
   * object, written by the object's parse when the author leaves it out; a
   * `user` field's target is `sys_user`, fixed by the type, and #29253 made its
   * authored value take effect) — yet
   * the materialized value shipped in every built artifact as an apparent
   * explicit declaration (the #4447 shadowing mechanism). A bare `text` /
   * `datetime` / `number` field now parses to output WITHOUT the key; an
   * authored value on any type is preserved verbatim (accept-set unchanged).
   */
  deleteBehavior: z.enum(['set_null', 'cascade', 'restrict']).optional().meta({
    description: 'What happens if referenced record is deleted',
    default: 'set_null',
  }),
  /**
   * [ruling 7000907189 point 4 · #35315] What a Change Owner of the referenced
   * (parent) record does to THIS object's records that point at it — the
   * relationship-level cascade, declared on the child's reference field beside
   * {@link deleteBehavior}, as Dynamics 365's per-relationship Assign cascade.
   *
   * - `'none'` (the default, also when omitted): the child rows keep their owner.
   * - `'cascade'`: the Change Owner dialog offers this relationship as a tick,
   *   and a Change Owner request that names it (`cascade: [{ object, field }]`)
   *   also moves, to the parent's new owner, the child rows that point at the
   *   parent AND are owned by the parent's PREVIOUS owner — no other rows (the
   *   ruled default semantics; there is no filter key). Each cascaded row is an
   *   ordinary update under the caller's own context, so it passes the caller's
   *   own transfer verdict on the child object; a row it does not pass is
   *   reported, never skipped, and one call moves at most the hand-over's row
   *   cap. The reader is `@objectstack/core`'s `change-record-owner.ts`.
   *
   * Refused where it could never act (ADR-0049): on any type but `lookup` and
   * `master_detail` (here), on a reference to a `sys_*` object (no `sys_*`
   * object offers Change Owner), `'cascade'` on a multi-value relationship
   * (`multiple: true`: its targets are one stored list, never one parent), and — on `ObjectSchema`, where the declaring
   * object is known — `'cascade'` on a field of an object that does not offer
   * Change Owner itself: one that is not structurally eligible, a
   * `controlled_by_parent` detail (its access already follows its master, so
   * it is not cascaded for access), or one whose `userActions.transfer` is
   * off.
   */
  transferBehavior: z.enum(['none', 'cascade']).optional().meta({
    description:
      "What a Change Owner of the referenced (parent) record does to this object's records that point at it. "
      + "'none' (default): they keep their owner. 'cascade': the Change Owner dialog offers this relationship, "
      + "and when it is ticked the records here that point at the parent and are owned by the parent's previous "
      + "owner move to the new owner too, each as the caller's own update (a row the caller may not transfer is "
      + 'reported, never skipped; one call moves at most 500 rows). Only on lookup and master_detail fields, not '
      + 'on a reference to a sys_ object, and cascade only on an object that offers Change Owner itself (eligible, '
      + 'not controlled_by_parent, userActions.transfer not off).',
    default: 'none',
  }),
  /**
   * Retired (protocol 19.1, ADR-0049 enforce-or-remove; the layout ruling of
   * #41407, 「子表放在哪里属于布局，不应该定义在字段上」, Q4/Q5 of ruling
   * 7732150933): how a placed child is edited is the PARENT's layout, written
   * on the field group that places it (`ObjectFieldGroupSchema.inlineEdit`,
   * #41414). Refused with {@link FIELD_INLINE_EDIT_RETIRED}, a boolean with
   * {@link FIELD_INLINE_EDIT_BOOLEAN_RETIRED}.
   */
  inlineEdit: retiredKey(FIELD_INLINE_EDIT_RETIRED, (input) =>
    typeof input === 'boolean' ? FIELD_INLINE_EDIT_BOOLEAN_RETIRED : undefined),
  /**
   * Retired (protocol 19.1, as {@link inlineEdit}): the heading of the placed
   * child's table is the placing group's `label`. Refused with
   * {@link FIELD_INLINE_TITLE_RETIRED}.
   */
  inlineTitle: retiredKey(FIELD_INLINE_TITLE_RETIRED),
  /**
   * Retired (protocol 19.1, as {@link inlineEdit}): the parent's form grid
   * columns are the placing group's `formColumns`. Refused with
   * {@link FIELD_INLINE_COLUMNS_RETIRED}.
   */
  inlineColumns: retiredKey(FIELD_INLINE_COLUMNS_RETIRED),
  /**
   * Retired (protocol 19.1, as {@link inlineEdit}): the column the grid totals
   * is the placing group's `amountField`. Refused with
   * {@link FIELD_INLINE_AMOUNT_FIELD_RETIRED}.
   */
  inlineAmountField: retiredKey(FIELD_INLINE_AMOUNT_FIELD_RETIRED),

  /**
   * Detail-page RELATED LIST — whether this relationship derives a related
   * list on the parent's record page at all. On a child's
   * `master_detail`/`lookup` field (whose `reference` is the parent), every
   * relationship derives one by default; `relatedList: false` suppresses it
   * (noisy audit/association links you don't want surfaced). It is not a
   * visibility or permission switch (the read gate is the child's `canRead`):
   * it says "this relationship derives no related list", and it lives on the
   * FK because a parent package cannot name a child another package adds, and
   * the parent's `relatedLists: ['*']` needs a way to exclude one (ruling Q1 on
   * #41407).
   *
   * WHERE the list sits is the PARENT's layout, never this key's (#41407,
   * 「子表放在哪里属于布局，不应该定义在字段上」): a field group of the parent
   * that names the child (`ObjectFieldGroupSchema.relatedList`) draws it as a
   * body table at the group's position, the record page's edit state carries
   * it, and the parent's entry form inlines it at the same place, whatever the
   * FK's type (`inlineEdit` picks the form factor there). A list no group
   * names is a tab; the parent's `ObjectSchema.relatedLists` orders the tabs.
   *
   * The former layout values are retired (protocol 19, #41413):
   * `'primary'` (a body table with no group) and `true` (a tab no group could
   * place) are refused with {@link RELATED_LIST_PLACEMENT_RETIRED}.
   *
   * SORT INHERITANCE (#13294, following #11345's browser-verified acceptance
   * run): a derived related list inherits its row order from the child
   * object's DEFAULT list view `sort` — the `isDefault` expanded view, or the
   * first declared list item when none is marked default (resolver
   * `expandViewContainer`, `ui/view.zod.ts`). On the wire this reaches the
   * server as the REST shorthand `sort=<field>` / `sort=-<field>` (objectui's
   * `serializeOrderBy` lowers `QueryParams.$orderby` to this shape) — never the
   * OData `$orderby` token. Where the child object has no list-view sort,
   * [#46624] the lines of a document (a `master_detail` child) come by their
   * position field, the one the line grid stamps (`deriveInlineGridSortField`),
   * or without one in the order they were created in; a `lookup` child emits no
   * ordering parameter at all, and its rows fall back to record-id order.
   */
  relatedList: z.literal(false, {
    error: (issue) => (issue.input === true || issue.input === 'primary' ? RELATED_LIST_PLACEMENT_RETIRED : undefined),
  }).optional().describe('false = this relationship derives no related list on the parent\'s record page (not a permission switch: the read gate is the child\'s canRead). Absent = a related list: an auxiliary panel of the parent\'s record page, or a body table (a full-width table in the record\'s detail body) where a field group of the parent names this child (fieldGroups[].relatedList); where the list sits is the parent\'s layout, never this key\'s. \'primary\' and true are refused: name the child in a field group of the parent for a body table. The page layout is defined by ADR-0085. A derived related list inherits its row order from the child object\'s DEFAULT list view sort — the isDefault view, or the first declared list item when none is marked default; wire spelling is sort=<field> / sort=-<field>, never $orderby. Where the child object has no list-view sort, the lines of a document (a master_detail child) come by their position field (a number field named `position`, `sort_order`, `sequence`, `line_no`, `line_number` or `sort`: the one the line grid stamps), or without one in the order they were created in; a lookup child emits no ordering parameter, and its rows fall back to record-id order.'),
  /**
   * Retired (protocol 19.1, as {@link inlineEdit}): a related list's title is
   * the `label` of the parent's `relatedLists` entry `{ list, label }`.
   * Refused with {@link FIELD_RELATED_LIST_TITLE_RETIRED}.
   */
  relatedListTitle: retiredKey(FIELD_RELATED_LIST_TITLE_RETIRED),
  /**
   * Retired (protocol 19.1, as {@link inlineEdit}): a related list's columns
   * are the parent's layout — `columns` on the parent's `relatedLists` entry
   * `{ list, columns }`, `tableColumns` on the field group that places a
   * tab-less table, or a list placement's `columns` on the bringing package's
   * object extension (the layout ruling of #41407, #41415). Refused with
   * {@link FIELD_RELATED_LIST_COLUMNS_RETIRED}.
   */
  relatedListColumns: retiredKey(FIELD_RELATED_LIST_COLUMNS_RETIRED),
  /**
   * Declarative default FILTER for the detail-page related list (#8704). The
   * auto-derived related list for this relationship queries the child object
   * with this constraint AND-composed with the parent-relationship condition
   * `{ [referenceField]: parentId }` — the effective predicate is the
   * conjunction, so a child row appears only when it points at the parent AND
   * matches this filter. Two clauses are CONTRACT, binding on every consumer
   * of the derived related-list descriptor (maintainer ruling 2026-08-15 on
   * #8704, 「接受全部建议。」 item 3):
   *
   *   - AUTHORED CONSTRAINT, never a user-editable suggestion — a viewer
   *     cannot remove or relax it from the rendered list.
   *   - BADGE-COUNT PARITY — the related-list tab badge count is computed
   *     over the SAME composed predicate, so the count always matches the
   *     visible rows. A count the filter does not reach ships a silent lie
   *     (rows hidden, count unchanged); parity is part of this key's
   *     semantics, not a consumer nicety.
   *
   * The canonical use is excluding soft-deleted child rows
   * (`{ status: { $ne: 'deleted' } }`) without abandoning the auto-derived
   * record page for a hand-written `record:related_list` page.
   *
   * REUSES the canonical Query-DSL {@link FilterConditionSchema} — the same
   * authoring face as a query `where`, dataset scope filters, and this file's
   * own `summaryOperations.filter` (which ANDs with the parent-FK match in
   * exactly the same way) — deliberately NOT a new dialect, so the FILTER-axis
   * doors apply here automatically: the schema door refuses bare date-range
   * preset comparands in ordering positions at parse (#8793), and the engine
   * doors judge the composed query at run time like any other `where` (a
   * virtual `formula` key is refused with `INVALID_FIELD`, #8296). Like its
   * three siblings above, it is meaningful on a child's
   * `master_detail`/`lookup` field (whose `reference` is the parent).
   */
  relatedListFilter: FilterConditionSchema.optional().describe("Declarative default filter for the detail-page related list: AND-composed with the parent-relationship condition { [referenceField]: parentId } — an authored constraint, never a user-editable suggestion. The related-list tab badge count honors the same composed filter, so counts match the visible rows. Canonical Query-DSL FilterCondition (the same dialect as a query `where`), e.g. { status: { $ne: 'deleted' } } to hide soft-deleted children."),

  /**
   * LOOKUP PICKER (forward) config — how THIS lookup/master_detail field's
   * record picker presents and scopes candidate records when the user selects a
   * related record. Read-side mirror is relatedList* (the PARENT's detail-page
   * list of children); these configure the CHILD-side picker that chooses the
   * parent. All optional: the renderer auto-derives a sensible multi-column
   * result from the referenced object's schema when omitted (objectui
   * packages/fields: LookupField / RecordPickerDialog / deriveLookupColumns).
   *
   * SNAKE_CASE SPELLINGS — measured on the consumer, not assumed. Those
   * readers accept no snake_case alias for any of the seven keys declared
   * below: LookupField.tsx reads `displayField`, `descriptionField`,
   * `lookupColumns`, `lookupPageSize`, `lookupFilters`, `dependsOn` and
   * `allowCreate` camelCase-only. The twins went in three rounds, each with
   * no deprecation window and no dual read: three in objectui#7155's
   * LookupFieldMetadata alias sweep, `dependsOn`'s under ADR-0049
   * enforce-or-remove in objectui#7357, and the last three
   * (`lookup_columns`, `lookup_page_size`, `allow_create`) in
   * objectui#12157. A stored definition that still spells one of these keys
   * in snake_case is folded onto the declared key when the console ingests
   * it (`normalizeSchemaReferenceKeys`, objectui `packages/core`), so it
   * reaches the picker camelCase; one that reaches the picker without that
   * fold arrives as nothing at all. The camelCase key is the only spelling
   * this schema declares.
   *
   * The read points, dated, are recorded in `liveness/field.json`, row
   * `lookupColumns`. It is a reading of a foreign tree and no gate here
   * re-checks it.
   */
  displayField: z.string().optional().describe("Field shown as each candidate's label in the picker/popover (defaults to the referenced object's name/title)."),
  descriptionField: z.string().optional().describe('Secondary field shown under the label in the quick-select popover.'),
  lookupColumns: z.array(z.union([z.string(), strictObject({
    surface: 'this lookup column',
    history: FIELD_HISTORY,
    aliases: { name: 'field', fieldName: 'field', key: 'field', title: 'label', header: 'label', size: 'width' },
  }, {
    field: z.string(),
    label: z.string().optional(),
    width: z.string().optional(),
    type: z.string().optional(),
  })])).optional().describe('Explicit columns for the record-picker table; auto-derived from the referenced object when omitted.'),
  lookupPageSize: z.number().int().positive().optional().describe('Rows per page in the record-picker dialog (default 10).'),
  lookupFilters: z.array(LookupFilterEntrySchema).optional().describe(
    'Base filters restricting which records are selectable (e.g. only active). The structured, picker-honoured lookup filter. '
    + 'Each entry compares a column of the CANDIDATE record (`field`, on the referenced object) with `value`. A value may '
    + 'read the record being edited as { $record: "field" } or { $record: "lookup_field.field" } (at most one lookup '
    + 'hop). In a record form, whatever its layout, the picker sends that value in its place and re-queries whenever a '
    + 'referenced field changes. A line grid that edits child records in place (a master-detail entry form\'s lines, a '
    + 'record page\'s body table in its edit state, `record:line_items`) does the same in a lookup cell: '
    + 'the record it reads is the line being edited, unsaved cell values included. A path through the line\'s '
    + 'relationship to its parent reads the parent as the user has it, unsaved changes included, on a saved line and on '
    + 'one started with Add; any other hop reads the stored row. A `record:line_items` whose parent is not the page\'s '
    + 'record reads that parent as stored on a saved line, and leaves the entry out on one started with Add. A line '
    + 'started with Add holds its cells and the child object\'s static defaults. A copy of a line holds what its '
    + 'source held, except in a column the user may not edit. Every other picker host leaves every '
    + '{ $record } entry out: inline edit on a record page, a record page\'s header or related list, an action\'s parameter dialog (which resolves only a param\'s own '
    + '`lookupFilters`, never the ones it borrows from this field), and a picker with no single record being edited (a '
    + 'bulk action over selected rows). The referenced fields '
    + 'are implied: do not list them in `dependsOn`, which also scopes the candidate query by equality '
    + '(`dependsOn: [\'quote_date\']` adds `quote_date = …` to the query over the referenced object). While the value is '
    + 'empty or cannot be read (the hop\'s row or field does not come back, no object is named for the hop, or the host '
    + 'has no single-row reader), the entry is left out. A { $record } is the whole value, never a member of an `in` / `notIn` list; one that names a list (a multi-valued field) pairs with `notIn` alone. `orEmpty: true` also matches a candidate whose column is null. A { $record } that reaches a '
    + 'server unresolved is refused (INVALID_FILTER), never read as null: by name, naming the field and the path, when '
    + 'it arrives as the eq shorthand on a column other than a date, datetime or time column; any other operator, and '
    + 'eq on a date, datetime or time column, is refused earlier, in generic words. The picker narrows the choice only: '
    + 'a rule the save must enforce belongs on the server too.',
  ),
  dependsOn: z.array(z.union([z.string(), strictObject({
    surface: 'this dependsOn entry',
    history: FIELD_HISTORY,
    aliases: { name: 'field', fieldName: 'field', local: 'field', remote: 'param', remoteField: 'param', key: 'param' },
  }, {
    field: z.string(),
    param: z.string().optional(),
  })])).optional().describe("Declares that this field's available values depend on the value of other field(s) on the same record — the form gates the field until they are set and re-evaluates as they change. For a reference field (`lookup`, `master_detail`, `user`, `tree`) it scopes the candidate query and an import's lookup of the column by equality on the referenced object (string = same local/remote key; {field,param} when the remote filter key differs — the {field,param} form is reference-only), so that key must be a stored field of the referenced object, never one computed on read. For `select`/`multiselect`/`radio` the actual per-option rule lives in each option's `visibleWhen`; list the referenced fields here (string form) so the option list gates and refreshes with the parent."),
  allowCreate: z.boolean().optional().describe('Allow inline quick-create from the record picker: when no match exists the user can create a record from the typed text (optimistic dataSource.create with the display field). Best for simple objects whose only required field is the display field.'),

  /**
   * LOOKUP-PICK AUTOFILL — which fields of the record being edited a pick in
   * this lookup fills, each from a named field of the picked record
   * (`target ← lookup.source`): a quote line's `unit_price` from the picked
   * product's `list_price`.
   *
   * ⭐ The FIELD is its one home, not a form view. A record form draws this
   * field from its definition whichever form is showing it (a declared form
   * view, a `formViews` entry, or the derived form an object without one
   * gets), and the inline line-item grid hydrates its columns from the same
   * child field definitions — so both read one declaration. A form-view key
   * would be invisible to the grid and to every other form of the object.
   *
   * ⭐ The overwrite rule is part of the contract, stated in the describe: a
   * pick never replaces a value somebody wrote unless the pair says
   * `overwrite: true`.
   *
   * ⭐ Relation to the grid column key `autofill` (`InlineGridColumnSchema`):
   * that key governs only the grid's implicit SAME-NAMED copy (on by default,
   * under this key's default overwrite rule; it also fills a cell of an
   * unsaved line nobody edited since the line started on its default). A
   * declared pair applies in the grid too, under this key's own overwrite
   * rule, and takes its target out of the same-named copy, so one target
   * never has two writers on one pick.
   *
   * ⭐ The currency rule binds both copies (maintainer ruling 「B 币种不同就不填并说明」,
   * record 7075336705 on objectstack-ai/objectstack#36249): an amount of money
   * is copied only into a target in the same currency, else the target is left
   * as it is and the form says why. Nothing is converted (ADR-0144 D5 refuses
   * an implied rate of 1). The rule is the client's, like the fill itself: the
   * line's currency is known only at run time, so no build-time door judges it.
   *
   * Three doors judge it: the parse (this field's superRefine — a single-value
   * relationship only), the object's parse (`refuseDishonestLookupAutofill` in
   * `object.zod.ts` — each target a writable field of the same object, named
   * once), and the stack's cross-reference pass (`collectLookupAutofillErrors`
   * in `stack.zod.ts` — each source a readable field of the referenced object
   * whose value the target can hold).
   */
  lookupAutofill: z.array(strictObject({
    surface: 'this lookupAutofill entry',
    history: 'A new shape, closed from its first release: a misspelt key in a pair would otherwise fill nothing and say nothing.',
    aliases: {
      field: 'target', to: 'target', targetField: 'target',
      from: 'source', sourceField: 'source', lookupField: 'source',
      replace: 'overwrite', force: 'overwrite',
    },
  }, {
    target: z.string().regex(/^[a-z_][a-z0-9_]*$/).describe('Field of THIS object the pick fills (snake_case machine name).'),
    source: z.string().regex(/^[a-z_][a-z0-9_]*$/).describe("Field of the picked record — a field of this lookup's `reference` object — whose value is copied (snake_case machine name)."),
    overwrite: z.boolean().optional().describe('TRUE: the pick replaces whatever the target holds, a typed value included. Absent or FALSE: the pick fills the target only while it is empty or still holds the value an earlier pick filled in.'),
  })).min(1).optional().describe(
    "Fields a pick in this lookup fills on the record being edited: each `{ target, source }` pair copies the picked record's `source` field (a field of the `reference` object) into this object's `target` field — e.g. `[{ target: 'unit_price', source: 'list_price' }]` on a quote line's product lookup. Read wherever this field is picked: the record form, and a line-item grid column over it. "
    + "OVERWRITE RULE — the default, `overwrite` absent or false: a pick never replaces a value somebody wrote. The target is filled only while it is empty or still holds the value an earlier pick filled in; a value the user typed, or one the record already stored, stays. Only a pair that declares `overwrite: true` replaces the target on every pick, whatever it holds. "
    + "CURRENCY RULE: an amount of money (a `currency` field, or a `formula` returning `currency`) is copied only into a target in the same currency, both in the home currency or both naming the same ISO 4217 code (a `fixed` code, or the code the record or its `master_detail` parent holds). Otherwise the target is left as it is and the form says why, naming both currencies and the picked amount; nothing is converted. A `number` carries no currency and copies as before. "
    + 'Client-side only: it fills the form, and nothing on the write path reads it — the filled value is saved as an ordinary write, and an import or API write that sets the lookup fills nothing. '
    + "Only on a single-value `lookup` / `master_detail`. Each target is a field of this object other than this one, written by its author — not `readonly`, not computed (`formula`, `summary`, `autonumber`, or an `expression`) — and named once. Each source is a field of the referenced object that the record carries (not `internal`) and whose value the target can hold; `os validate` / `os build` judge the source. In a line-item grid the column key `autofill` still governs only the same-named copy, under the same currency rule; a declared pair takes its target out of that copy.",
  ),

  /**
   * Calculation — CEL formula. Plain string accepted for back-compat; build emits canonical envelope.
   * On a `formula` field it is computed on read and has no column. On any other (stored) field the
   * engine computes it from the row the write stores and stores the result, so a `summary` can roll
   * the column up and a client-sent value never stands: on every insert and every update by id (the
   * stored row merged with the patch), and on a predicate update only when the patch moves one of the
   * expression's inputs — the one value is stored when it is the same on every matched row, and the
   * update is refused when it would differ between rows. On a stored `currency` field the value is
   * rounded once, half away from zero, to its currency's decimal places before it is stored (none
   * known: not rounded), and the field that says the currency is an input too.
   */
  expression: EvaluatedExpressionInputSchema.optional().describe('CEL expression the field\'s value is computed from, e.g. F`record.amount * 0.1`. On a `formula` field: computed on read, no column. On any other (stored) field: computed by the engine from the row the write stores and stored, so a client-sent value never stands and a `summary` can roll the column up — on every insert and every update by id (the stored row merged with the patch), and on a predicate update only when the patch moves an input (one value for every matched row, else the update is refused). On a stored `currency` field the value is rounded to its currency\'s decimal places before it is stored, and the field that says the currency is an input too.'),
  /**
   * The value type a `formula` field computes, declared at authoring (the way
   * Salesforce/Airtable carry a formula's result type). Lets consumers — dataset
   * measures, display formatting, validation — read a declared type instead of
   * re-parsing the expression. Authoring stamps it from the inferred CEL type;
   * absent when the type can't be proven (an ambiguous/`dyn` expression),
   * except that a declared `percent` or `currency` stays (below).
   *
   * `currency` (#22727): the result is an amount of money. It carries its
   * currency exactly the way a `currency` field does — through the formula's
   * OWN `currencyConfig`, the same schema and the same defaults (absent ⇒
   * `dynamic`, the tenant default currency). Nothing is read from the fields the
   * expression references at read time: "taken from the source field" happens
   * at AUTHORING, where `@objectstack/formula`'s `inferFormulaReturn` proves the
   * result is money and answers the source's currency for the stamp to copy.
   * The value itself is a bare number, as a currency field's is. Authoring
   * stamps `currency`, with the currency the source amounts are in, when that
   * verdict proves money, and withdraws a declared `currency` — for `number`,
   * with no `currencyConfig` — when an edit leaves it answering `number`: the
   * expression no longer computes money.
   *
   * `percent` (#35047): the result is a ratio, read exactly as a `percent`
   * field reads its stored value — one convention, never a second one. The
   * value is a FRACTION (`0.25` reads `25%`), unless the formula declares a
   * `max` above 1, the percent field's own whole-percent statement
   * (`percentScaleOf`), when it is percentage points. Its `scale` counts the
   * decimal places of the displayed percentage, as on a `percent` field
   * (absent ⇒ 0), so the engine rounds a fraction to `scale + 2` places and a
   * whole percentage to `scale`. It is DECLARED, never inferred: no CEL type
   * proves a quotient is a percentage, so authoring keeps a declared `percent`
   * under every verdict that proves no other type — where it would stamp
   * `number`, and where the type is unproven (a field-over-field quotient such
   * as `record.spent / record.budget` types `dyn`), which would otherwise
   * clear it. A declared `percent` is kept under a money verdict too: it is
   * never re-stamped `currency`. A declared `currency` is kept under an
   * unproven verdict the same way. A verdict that proves `text`, `boolean` or `date` still stamps.
   */
  returnType: z.enum(['number', 'text', 'boolean', 'date', 'currency', 'percent']).optional()
    .describe('Value type of a formula field (number/text/boolean/date/currency/percent). Authoring stamps `number`, `text`, `boolean` or `date` from the expression\'s inferred type and leaves it absent when none is proven; `percent` is declared by the author, and a verdict that proves no other type (`number`, or none) keeps it, as does a money verdict: a declared `percent` is never re-stamped `currency`. Otherwise `currency` is stamped when the expression provably computes money, and withdrawn for `number` (its `currencyConfig` dropped) when an edit leaves it a plain number; an unproven verdict keeps it. `currency`: an amount of money, in the currency the formula\'s own `currencyConfig` declares, as a currency field declares it (no `currencyConfig`: dynamic, the tenant default currency). `percent`: a ratio, read and displayed as a `percent` field reads its stored value — a fraction (0.25 shows 25%, so the expression divides and does not multiply by 100) unless the formula declares a `max` above 1, then percentage points; its `scale` is the decimal places of the displayed percentage (absent: 0), and its `percentDisplay` picks the bar or the plain face.'),
  summaryOperations: strictObject({
    surface: 'this roll-up summary',
    history: FIELD_HISTORY,
    aliases: {
      child: 'object', childObject: 'object', from: 'object', source: 'object',
      aggregate: 'function', operation: 'function', op: 'function', aggregation: 'function',
      summaryField: 'field', targetField: 'field',
      foreignKey: 'relationshipField', fk: 'relationshipField', via: 'relationshipField', parentField: 'relationshipField',
      where: 'filter', criteria: 'filter', condition: 'filter',
    },
  }, {
    object: z.string().describe('Source child object name for roll-up'),
    // Required for every function but `count` (`summaryFunctionReadsField`):
    // the `.superRefine` at the end of this object refuses its absence there.
    // A `count` may still carry one, and it stays ignored, as it always was.
    field: z.string().optional().describe('Field on the child object to aggregate. Required for sum, min, max and avg; count counts the child rows and reads no field, so a count may omit it (ignored when given).'),
    function: z.enum(['count', 'sum', 'min', 'max', 'avg']).describe('Aggregation function to apply'),
    relationshipField: z.string().optional().describe('FK field on the child pointing back to this parent. Auto-detected from the child\'s lookup/master_detail field referencing this object when omitted; set explicitly only when the child has more than one such reference.'),
    /**
     * Optional predicate that restricts WHICH child rows are aggregated — a
     * FilterCondition (the same object DSL as a query `where`), evaluated against
     * each child row. Omit to aggregate every child. This is what lets several
     * summaries roll up the SAME child object into different totals — e.g.
     * `content_publication.total_signups` = count of engagement rows where
     * `{ type: 'signup' }` vs `total_clicks` where `{ type: 'click' }`, or
     * `procurement_order.received_amount` = sum of receipt lines where
     * `{ status: 'received' }`. The engine ANDs it with the parent-FK match, so
     * a child moving in or out of the predicate (a status change) recomputes the
     * parent on its next write like any other child update.
     */
    filter: FilterConditionSchema.optional().describe("Predicate restricting which child rows are aggregated (a query `where` FilterCondition, e.g. { status: 'received' } or { type: { $in: ['signup','trial'] } }). Omit to aggregate all children. Lets one child object feed multiple filtered roll-ups."),
  }).superRefine(refuseSummaryWithoutField).optional().describe('Roll-up summary definition. The engine recomputes the value when child records are inserted/updated/deleted.'),

  /** Enhanced Field Type Configurations */
  // Pruned 2026-06 — per-type *display* knobs that were dead in both layers (no
  // runtime reader; renderers ignore them). See
  // docs/audits/2026-06-dead-surface-disposition-plan.md (P2 field prune): code
  // theme/lineNumbers, rating allowHalf, location displayMap/allowGeocoding, address
  // addressFormat, color colorFormat/allowAlpha/presetColors, slider showValue/marks,
  // barcode/qr barcodeFormat/qrErrorCorrection/displayValue/allowScanning.
  language: z.string().optional().describe('Programming language for syntax highlighting (e.g., javascript, python, sql)'),
  // `step` is the slider's **UI increment** and deliberately NOT a stored-value constraint —
  // ADR-0049's "ledger" half, ruled 2026-08-08 (#6514). Note it is renderer-LIVE, not dead,
  // which is why it is NOT in the pruned list above and never joins it: objectui's slider
  // widget reads it (`step ?? 1`) and hands it to the Slider, and
  // `packages/spec/liveness/field.json` ledgers it `live` on that evidence (row `step`, which
  // records the read point).
  // What it does not do is BIND the written value: the numeric branch of
  // `packages/objectql/src/validation/record-validator.ts` enforces `min`/`max` for `slider`
  // and reads `step` nowhere. The settings-side ruling (#6199 / PR #6501, which DID enforce a
  // grid) does not transfer: its hook was that schema's own "numeric bounds and step" comment
  // grouping `step` with `min`/`max`, which this declaration does not share — and enforcing a
  // grid here would make already-stored off-grid values start failing on their next edit,
  // because record-validator judges updates to existing rows. Should grid enforcement ever
  // gain real user pull it returns as a feature request in PR #6501's shape: anchor at
  // `min + k * step` (falling back to 0 when no `min` is declared), epsilon-tolerant
  // comparison. See docs/audits/2026-06-dead-surface-disposition-plan.md (P2 field prune).
  step: z.number().optional().describe('Step increment for slider (default: 1)'),

  // Currency config — read for a `currency` field and for a `formula` whose
  // `returnType` is `currency` (#22727): one shape for both, never a second one.
  currencyConfig: CurrencyConfigSchema.optional().describe('Which currency an amount is in: for a currency field, for a formula field whose returnType is currency, and for a summary that rolls up, through a master_detail, child amounts that follow this record\'s currency (`currencyMode: \'record\'` naming this object\'s own code field). A summary that rolls up an amount in the home currency (a child `currency` field in `dynamic` mode, a stored home amount included, or a child `sum`/`min`/`max`/`avg` summary that itself declares `currencyMode: \'dynamic\'`) declares `currencyMode: \'dynamic\'`, with no `defaultCurrency`, and shows in the organization\'s home currency. A summary may otherwise declare only `currencyMode: \'fixed\'`, when every amount it reads is in that one currency; a `count` summary, any other `dynamic` summary and any other `record` roll-up are refused, by `defineStack` and by a single-object save or publish on a running server alike. Absent: dynamic mode, and no currency on a summary.'),
  // [ADR-0158 U4, L3; Open item 8 ruled A] The unit of a quantity (`number`:
  // `fixed` / `record`), or the declaration of a unit code field (`text`:
  // `code`). Which type carries which mode is the superRefine below; what a
  // `record` pointer names is `ObjectSchema`'s. Read at write by the engine's
  // unit membership check (`@objectstack/objectql`, U5): the key ships with
  // its reader (U8).
  unitConfig: UnitConfigSchema.optional().describe('Which unit a quantity is in, or that a text field holds a unit code (units of measure). On a `number` field: `{ unitMode: \'fixed\', unit }`, one standard UN/ECE Recommendation 20 code checked at build (e.g. `KGM`, `MTR`, `H87`), or `{ unitMode: \'record\', unitField, unitDimension?, baseQuantity? }`, where each record names its own unit in the sibling `text` field `unitField` names and `baseQuantity` also stores the quantity in its base unit. On a `text` field that holds a unit code with no quantity pointing at it: `{ unitMode: \'code\', unitDimension? }`. The quantity stays a bare number; a record stores the unit CODE in exact uppercase, never an id. At write, a code must be a standard code or one of the organization\'s own non-retired units (`sys_unit`), of the restricted dimension when one is declared, and a quantity beside a blank code is refused. Refused on every other field type, `formula` and `summary` included. Absent: the number has no unit.'),

  // Vector field — flat dimensionality (the live authoring path).
  // The renderer reads this flat sibling (read point recorded in
  // `liveness/field.json`, row `dimensions`).
  dimensions: z.number().int().min(1).max(10000).optional().describe('Vector dimensionality (e.g., 1536 for OpenAI embeddings)'),

  /**
   * Opt a no-line field into old → new values on the record **activity
   * timeline** (ADR-0052 §5b). Since #36290 values show by default for every
   * field, so `true` matters only for a media or structured-JSON type (image,
   * file, json, …), which shows them only when asked. `false` and absent read
   * the same — values show. ⛔ `false` is NOT an off switch: the field
   * designer wrote it on every save while it meant nothing, so a stored
   * `false` cannot be told from a choice. The off switch is
   * {@link FieldSchema.fieldHistory} `false`.
   *
   * Unlike the pruned `auditTrail` below, this flag HAS a runtime consumer
   * (`@objectstack/plugin-audit` audit-writers), satisfying enforce-or-remove
   * (ADR-0049).
   */
  trackHistory: z.boolean().optional().describe("Opt a media or structured-JSON field into old → new values on the record activity timeline (ADR-0052 §5b). Every other field shows them already, so true changes nothing there. false and absent read the same: values show. false is not an off switch; turn a field's values off with fieldHistory: false."),

  /**
   * [#36290, ruling 7076513167 point 1] This field's off switch for old → new
   * values on the record activity timeline. No default on purpose: a parsed
   * field never carries the key, so only an author who wrote it turns values
   * off. Absent: values show (a media or structured-JSON type only with an
   * explicit `true`). `false`: the change is named by the field's label only.
   * `true`: values show, a no-line type included. Under an object that writes
   * `enable.fieldHistory: false`, values stay off whatever the field says. A
   * credential field never shows values. Who reads a value is the field's read
   * rule.
   */
  fieldHistory: z.boolean().optional().describe("This field's old → new values on the record activity timeline. Absent: they show (a media or structured-JSON type only with true). false: off, the change names the field's label only. true: on, a media or JSON type included. Off whatever this says when the object sets enable.fieldHistory: false; a credential field never shows values. Who reads a value is this field's read rule."),

  // Pruned 2026-06 (dead in both layers — aspirational governance with no runtime
  // consumer; encryption/masking implied at-rest protection that never happened —
  // the real channel is type:'secret'). See
  // docs/audits/2026-06-dead-surface-disposition-plan.md (P0/P2 field prune):
  // encryptionConfig, maskingRule, auditTrail, cached, dataQuality.
  //
  // Two of the five have since RETURNED, each with a runtime consumer landing in
  // the same PR — the enforce side of ADR-0049, exactly as the paragraph below
  // prescribes: `auditTrail`'s concept as `trackHistory` (ADR-0052 §5b,
  // plugin-audit), and `maskingRule` itself (#8993, maintainer ruling
  // 2026-08-16: partial masking enforced by plugin-security's FieldMasker —
  // declared below, near `requiredPermissions`). The 2026-06 prune of the OLD
  // `maskingRule` remains correct history: that key promised protection nothing
  // delivered; the returned key is the runtime capability's authoring surface,
  // not a resurrection of the dead one.
  //
  // Two of the five value schemas outlived their keys by a release — `dataQuality`'s
  // (`DataQualityRulesSchema` + the `DataQualityRules` / `DataQualityRulesInput`
  // types, #3726) and `cached`'s (`ComputedFieldCacheSchema` + `ComputedFieldCache`,
  // #3733). Each key was gone from this object while its schema stayed on the
  // published API surface and in the generated reference docs, so an author could
  // still discover the shape and write it. This object was NOT `.strict()` then
  // (#4001 has since closed it), so that write did not fail loudly: it parsed
  // clean and the key was silently stripped —
  // the same ADR-0104 failure class as the pre-declaration `accept` / `maxSize`
  // above (accepted in source, dropped in the contract, no feedback). Both schemas
  // are removed as of #3733; all five keys are now dead in both layers, as the
  // tombstone above always claimed.
  //
  // If field-level data-quality governance or computed-field caching is ever built
  // for real, re-add the key and its schema TOGETHER, with a consumer — the enforce
  // side of ADR-0049. Do not restore a schema on its own; that middle state is what
  // both issues were filed about.

  /**
   * Layout & Grouping — the OLDER spelling of field-group membership, still
   * read and not scheduled for removal. It names the `key` of one of the
   * object's `fieldGroups`; the field joins that group in field declaration
   * order. New metadata lists a group's members on the group instead
   * (`fieldGroups[].fields`), which also orders them without moving the field.
   * When both speak they must agree: a field one group lists may not name
   * another group here. A field naming a group that lists `fields` without it
   * is placed after the listed members.
   */
  group: z.string().optional().describe('Older spelling of field-group membership, still read: the key of one of the object\'s fieldGroups (e.g. "contact_info"); the field joins that group in field declaration order. New metadata lists members on the group instead (fieldGroups[].fields), which also sets their order. A field a group lists may not name a different group here; a field naming a group whose fields list leaves it out follows the listed ones.'),

  /**
   * Conditional field rules (CEL predicates over `record`). Evaluated on BOTH
   * sides: the client form toggles the field's visibility / read-only / required
   * state live as the record changes (UX), and the server enforces
   * `requiredWhen` and ignores writes to a field whose `readonlyWhen` is TRUE
   * (so the rule can't be bypassed). e.g. `P\`record.status == 'paid'\``.
   *
   * ⛔ `requiredWhen` / `readonlyWhen` read the bound record's OWN columns: the
   * field level is never hydrated, so a read THROUGH a reference field
   * (`record.account.tier`) meets the bare id, faults on every row, and since
   * ADR-0137 D2 refuses the write. `objectstack validate` refuses it (#20078);
   * a `validations[]` `script` rule is the seam that reads one hop through a
   * reference.
   *
   * `visibleWhen` is display only, except on a `required` field: there the
   * write path reads it too (ADR-0113 D1, as amended), and the field is
   * required only on a write whose record the predicate shows: a clean TRUE,
   * as the form reads it, with `formula` fields computed over the record being
   * written. The form computes the same formulas over the record being edited
   * (`planObjectFormulas`, `@object-ui/core`); where it cannot compute one (a
   * hop, `label()`, `can()`, `os`, or no signed-in user) it shows the field,
   * keeps it required, and the server decides.
   */
  visibleWhen: EvaluatedExpressionInputSchema.optional().describe("Predicate (CEL) — field is shown only when TRUE (else hidden). e.g. P`record.type == 'invoice'`. On a `required` field the server reads it on every write: where it is not TRUE (FALSE, or null such as an unset boolean) the field is not required for that write, and a predicate the server cannot evaluate counts as shown, so the field stays required. Reads the record's own columns, with `formula` fields computed over the record being written, as the form computes them over the record being edited; a read THROUGH a reference field, or a formula that reads through one, calls label(), calls can() on a write that picks no permission-gated option, or reads current_user on a system write with no user, cannot be evaluated there."),
  readonlyWhen: EvaluatedExpressionInputSchema.optional().describe("Predicate (CEL) — field is read-only when TRUE. e.g. P`record.status == 'paid'`. Reads the bound record's OWN columns: the field level never reads a related record, so a read THROUGH a reference field (`record.account.tier`) faults on every row and refuses every update that writes the field — `objectstack validate` refuses it. Put such a check in a `validations[]` `script` rule, whose `condition` is read one hop through a reference."),
  /**
   * The CONDITIONAL hand lock (ruling record 7180466652, the two-tier field-lock
   * model): while TRUE no person edits the field of an existing record at the
   * console surfaces that honour `uiReadonly`, and every other write keeps it.
   * The conditional twin of `uiReadonly` — see there for which writes are "by
   * hand". A create is not judged (the create dialog has no record to read).
   * Same scope as `readonlyWhen`: the bound record's OWN columns, e.g.
   * P`record.status != 'draft'`.
   *
   * A predicate that cannot be evaluated (a syntax error, a missing operand)
   * fails CLOSED — the field is locked — because the engine does not judge this key
   * (ADR-0137 D2); the edit dialog also refuses to submit, as it does for a
   * faulted `visibleWhen`. `objectstack validate` checks the predicate.
   *
   * Allowed beside `readonlyWhen` (unlike `uiReadonly` beside `readonly`): the
   * two predicates can differ, and where `readonlyWhen` is TRUE the server lock
   * is the stricter one — it also drops the field from non-system writes.
   *
   * Read by the console and by the AI service's record writes for a person
   * (objectstack-ai/cloud), through the one hand-lock verdict
   * `fieldReadOnlyByHand` (`@objectstack/formula`; `@object-ui/core` re-exports
   * it); the engine never reads it, so a TRUE predicate refuses no API, import,
   * action or flow write.
   */
  uiReadonlyWhen: EvaluatedExpressionInputSchema.optional().describe("Predicate (CEL) — the field is read-only BY HAND on an existing record while TRUE: every console surface that honours `uiReadonly` (the edit dialog, record-page inline edit and the stage path, the highlight-strip chip, grid inline edit and multi-row save, kanban column drag, calendar drag, the Gantt's drag, resize, progress handle, dependency link and in-place edit, the timesheet cell, the line-item grid) does not let a person edit it, while REST, import, action and flow writes keep it, judged by the object's validations — see `uiReadonly`. A create is not judged: the create dialog offers the field whatever the predicate says. A predicate the console cannot evaluate locks the field, and the edit dialog refuses to submit until it is fixed. Same scope as `readonlyWhen`: the bound record's OWN columns, e.g. P`record.status != 'draft'`. Allowed beside `readonlyWhen`, which is the stricter lock: where `readonlyWhen` is TRUE non-system writes are dropped as well. The engine never reads this key."),
  requiredWhen: EvaluatedExpressionInputSchema.optional().describe("Predicate (CEL) — field is required when TRUE. A TRANSITION GATE, not an invariant: the write is refused only when the merged record violates the requirement AND the pre-write record complied — so the write that flips the predicate TRUE, an INSERT born inside the gate, and a write that clears the cell are all refused, while a row that was already missing the value keeps passing unrelated edits and state moves that stay inside the gate (ADR-0113 non-regression: adding the rule to a deployed object never bricks existing rows). Need an invariant every write must satisfy instead ('X may never exceed Y') — declare a `validations[]` `script` rule, which re-checks the merged record with no exemption. Enforced by `evaluateValidationRules`. Reads the bound record's OWN columns: the field level never reads a related record, so a read THROUGH a reference field (`record.account.tier`) faults on every row and refuses every write that reaches it — `objectstack validate` refuses it; put such a check in a `validations[]` `script` rule, whose `condition` is read one hop through a reference. The only slot; the `conditionalRequired` alias was removed in protocol 17."),

  /**
   * Deadline semantic — `date` / `datetime` only (DEADLINE_FIELD_TYPES).
   * objectui#11815, maintainer ruling D: overdue is DECLARED, never guessed.
   *
   * `dueLike` says this date is a deadline, so a renderer may show relative
   * overdue wording and an overdue colour once it has passed; absent means not
   * a deadline, and nothing is inferred from the field's name. `settledWhen`
   * says when the deadline stops mattering for one record — a per-record CEL
   * predicate in the `visibleWhen` / `readonlyWhen` / `requiredWhen` family,
   * judged at authoring by the same field-rule pass in `@objectstack/lint`
   * (`validate-expressions.ts`: it parses, it reads `record.<field>` and never
   * a bare field, and only the roots that family binds). While it holds, no
   * overdue wording or colour applies — "finished" stays local to the deadline
   * that cares. A select option does declare its lifecycle `kind` (`open` /
   * `won` / `lost`, #23809), but overdue is still judged by `settledWhen`
   * alone: nothing reads an option's `kind` to settle a deadline. An author
   * who wants a closed record settled says so in the predicate
   * (P`record.status in ['done', 'cancelled']`), which may later read a
   * declared marker without changing this key's meaning.
   *
   * Declared = enforced (ADR-0049), both halves at this seam: either key on a
   * type outside the set is refused, and `settledWhen` without `dueLike: true`
   * is refused — a settle condition on a field that is no deadline would parse
   * and settle nothing. Neither key has a default, so `undefined` always means
   * "not authored" and a field without them never fires either check.
   *
   * Display only: nothing on the write path reads either key. The consumer is
   * the renderer — objectui's date and datetime cells, where the host
   * evaluates `settledWhen` against the row and hands the cell one boolean.
   */
  dueLike: z.boolean().optional().describe("Deadline semantic (`date` / `datetime` only): TRUE declares this date a deadline, so a renderer may show relative overdue wording (\"Overdue 3d\") and an overdue colour once it has passed. Absent or FALSE: not a deadline — nothing is inferred from the field's name. Pair with `settledWhen` to say when the deadline is settled for a record. Refused on any other type. Display only: nothing on the write path reads it."),
  settledWhen: EvaluatedExpressionInputSchema.optional().describe("Predicate (CEL) — the deadline is SETTLED while TRUE: no overdue wording or colour applies to this record, e.g. P`record.status == 'done'`. Evaluated per record like `visibleWhen`, reading the record's own columns as `record`. Requires `dueLike: true` on a `date` / `datetime` field; refused otherwise. Display only: nothing on the write path reads it."),

  /**
   * Cell formatting rules (#22228) — presentational rules with no semantic,
   * such as an amount below zero in red or a priority cell coloured by its
   * value. The maintainer directed this key on objectui#11815, beside that
   * card's ruling D, which keeps a deadline's overdue state a declaration
   * (`dueLike` / `settledWhen` above).
   *
   * The element is the list view's own rule (`ConditionalFormattingRuleSchema`,
   * declared once in `shared/conditional-formatting.zod.ts`, which
   * `ListViewSchema.conditionalFormatting` mounts too), so there is no second
   * style vocabulary. Ordered: the first rule whose `condition` holds applies
   * its `style` map to THIS FIELD'S CELL, wherever the field renders. A row
   * rule styles the row, and both may apply to one record.
   *
   * The condition's scope is `value` (this field's value on the record) and
   * `record` (the row) — nothing else. `@objectstack/lint`'s
   * `validate-expressions.ts` judges it at `os build` / `os validate` and at
   * the object save door (ADR-0049): it must parse, read `record.<field>`
   * rather than a bare field, name declared fields, and read no root but those
   * two.
   *
   * Display only: nothing on the write path reads it. The consumer is the
   * renderer's cells (objectui), which read it after the spec publishes.
   */
  conditionalFormatting: z.array(ConditionalFormattingRuleSchema).optional().describe("Cell formatting rules for this field — `[{ condition, style }]`, the same rule a list view's `conditionalFormatting` declares. In order, the first rule whose CEL `condition` holds applies its CSS `style` map to THIS FIELD'S CELL wherever the field renders (grid, kanban card, record page, related list, report cell); a list view's row rules style the row, and both may apply. The condition reads `value` (this field's value on the record) and `record` (the row) and no other root, e.g. P`value < 0` with `style: { color: '#b91c1c' }`; `objectstack validate` refuses a condition that does not parse or reads any other root. For presentation only — a semantic state such as a deadline's overdue is declared with `dueLike` / `settledWhen` instead. Display only: nothing on the write path reads it."),

  /**
   * Form widget override. Names a registered field/UI component to render this
   * field with, overriding the default widget derived from `type`. Honored by
   * the generic object form (objectui `ObjectForm`/`form.tsx` resolve
   * `widget || type`, looking the value up as `field:<widget>` in the component
   * registry). Use it when the raw `type` renderer would force a user to type
   * machine data that should be *picked* instead — e.g. an object-name field
   * (`widget: 'object-ref'`), a stored FilterCondition (`widget:
   * 'filter-condition'`), or a recipient reference whose target depends on a
   * sibling field (`widget: 'recipient-picker'`). Unknown/unregistered values
   * fall back to the `type` renderer, so it degrades safely.
   */
  widget: z.string().optional().describe('Form widget override — names a registered field component (resolved as `field:<widget>`) to render this field instead of the `type` default. Degrades to the `type` renderer when unregistered. e.g. "object-ref", "filter-condition", "recipient-picker".'),

  /** Security & Visibility */
  hidden: z.boolean().default(false).describe('Hidden from default UI'),

  /**
   * Whether the field is asked for when a record is created (ADR-0085 §2: a
   * creation-time intent of the field — which fields this business asks for
   * when a record is born, not inferable from the schema — that binds every
   * create surface and names none of them). Absent, as `true`: the field is
   * asked for. `false`: every create surface leaves it out; editing, the
   * record page and lists still show it.
   *
   * A `required: true` field cannot be switched off: a required field is
   * always asked for on create, with or without a `defaultValue`, so the pair
   * is refused here, at every door that parses a field (this schema's
   * superRefine). A
   * `requiredWhen` field is not refused: its gate is a predicate the parse
   * cannot judge, and the write door still refuses a create born inside it.
   * `liveness/field.json` carries its row.
   *
   * `.meta({ default: true })`, not `.default(true)`: the served schema says the
   * switch is on while unset, and a parse writes nothing.
   */
  showOnCreate: z.boolean().optional().meta({ default: true }).describe('Ask for this field when a record is created. Absent or `true`: the field is on every create surface (the create dialog, the full-page create, an action-opened create). `false`: no create surface shows it; editing, the record page and lists still do, so a value is filled in after the record exists. Refused on a `required: true` field, with or without a `defaultValue`: a required field is always asked for on create. Keep the field on create, or drop `required`. A `requiredWhen` field is accepted, and its create is still refused when the predicate holds and the value is empty.'),

  /**
   * Whether a copy of a record takes this field's value, named after the
   * object's own switch for copying (`enable.clone`). Absent, as `true`: it
   * does. `false`: the value is true of the source record alone (when this
   * customer asked, which articles solved it), so the copy holds what a new
   * record holds there, its `defaultValue` or nothing.
   *
   * Every door that copies a record keeps to it: `cloneData`
   * (`POST /data/:object/:id/clone`, whose `overrides` still set the field),
   * the record page's Duplicate, and the line grid's Duplicate row. Nothing is
   * reported as dropped: leaving the value out is what the author declared.
   *
   * Accepted beside `required: true`: the field is then asked for again, as on
   * any new record. `liveness/field.json` carries its row.
   */
  clone: z.boolean().optional().meta({ default: true }).describe('Take this field\'s value along when a record is copied. Absent or `true`: a copy holds the source\'s value. `false`: a copy starts as a new record does there, with the field\'s `defaultValue` or empty, for a value that is true of one record alone. Binds `POST /data/:object/:id/clone`, the record page\'s Duplicate and the line grid\'s Duplicate row. The `overrides` of a clone call still set the field. On a `required: true` field without a `defaultValue` the value has to be given again: Duplicate asks for it, and a clone call without an override for it is refused. To switch copying off for the whole object, use `enable: { clone: false }`.'),

  /**
   * [#7728] "The declared value is never returned on the generic data path."
   *
   * Opt-in, and deliberately NOT a synonym for anything already here. `hidden`
   * is a UI contract ("Hidden from default UI") and has never governed
   * serialization; `readonly` governs the WRITE path; `requiredPermissions`
   * masks per CALLER, so it cannot express "nobody, ever". This flag is the
   * read-side complement: the engine OMITS the key from the rows it hands back
   * — on `find`, `findOne`, the 201 create body and the by-id update body, on
   * the default projection AND when a client names the field in `?select=`.
   *
   * OMIT, not mask (maintainer ruling 2026-08-12). The credential mask exists
   * to signal "a value is set" without leaking it; on a `required` column that
   * signal carries zero bits, while still shipping a value under a field whose
   * declaration promises none. So the property is dropped, not replaced.
   *
   * What it deliberately does NOT do — the flag would be unusable otherwise:
   *  - it does not touch STORAGE or encryption (that is `Field.secret`, which
   *    rewrites the column to a `sys_secret` ref);
   *  - it does not touch FILTERING or indexing, so a server-side verifier can
   *    still match on the column (`where: { key: <sha-256 hash> }`) — the strip
   *    runs on the RESULT ROWS, after the driver has evaluated the predicate;
   *  - it does not touch a purpose-built issue/mint route that returns the
   *    value once at creation off the generic path.
   *
   * This is the read protection for ADR-0100's third credential channel —
   * auth-subsystem one-way hashes on `text` columns, which `secret`/`password`
   * masking cannot reach because `collectMaskedReadFields` collects by TYPE and
   * a `text` column is never collected. ADR-0049: enforced from landing day, at
   * `Engine.maskSecretFields`.
   */
  internal: z.boolean().optional().describe("Never return this field's value on the generic data path — the engine OMITS the key from `find`/`findOne` results, the 201 create body and the by-id update body, on the default projection AND when a client names the field in `?select=`. Storage, filtering and indexing are untouched, so a server-side verifier can still match on the column and a purpose-built mint route can still return the value once at creation. The read protection for ADR-0100's third credential channel (auth-subsystem one-way hashes on `text` columns). Omission, not masking: a mask signals 'a value is set', which carries no information on a `required` column."),

  readonly: z.boolean().default(false).describe('Read-only — never editable in forms, AND server-enforced on BOTH write paths: a non-system write to this field is silently dropped from the payload on UPDATE and on INSERT (a create can no longer directly seed e.g. `approval_status: "approved"`), symmetric with `readonlyWhen`. A stripped INSERT field still falls back to its `defaultValue`. Exempt from the strip on BOTH paths: `isSystem` writes (seed replay, migration). Exempt on the UPDATE path ONLY: an opt-in "historical" import (`preserveAudit`) — which admits a whitelist (the audit/timestamp family plus author-declared business `readonly` fields). On INSERT the exemption does NOT apply: a non-system create that requests `preserveAudit` still has its readonly fields stripped, and is warned loudly that the exemption is UPDATE-only — replaying archival readonly facts on create requires a system context. A normal (non-system) import is NOT system-context and still strips.'),

  /**
   * The HAND lock (ruling record 7180466652, the two-tier field-lock model).
   * `readonly` is the SERVER lock — no client may write the field. This is
   * the lock below it: no PERSON edits the field by hand at the console, and
   * every other write keeps it, judged by the object's validations exactly as
   * an ordinary field (a `state_machine` rule included). It is the shape of a
   * status that moves only through actions — an order confirmed or cancelled
   * by its buttons, never typed.
   *
   * "By hand" = the create and edit dialogs and the payload they submit, the
   * record page's inline edit and stage path, the highlight-strip chip, grid
   * inline edit and its multi-row save, kanban drag between columns grouped by
   * the field (a swimlane board's drag writes the column's field only, never
   * the swimlane's), calendar drag and quick-create, the Gantt's drag,
   * resize, progress handle, dependency link and in-place edit, the timesheet
   * cell, the command palette's create-as prefill, the line-item grid, and the in-app assistant
   * acting for a person. The lock binds people and the in-app assistant
   * acting for a person alike: every console surface and the AI service's
   * record writes judge it with `fieldReadOnlyByHand`. NOT by hand = REST
   * create/update,
   * import (the console import wizard included), declarative and script
   * actions, flows. A console create leaves the field out, so the server
   * applies its `defaultValue` — a `required` field with no `defaultValue`
   * therefore fails every console create; an API, import or action insert may
   * set it, judged by validations (a state machine's `initialStates`).
   *
   * Refused beside `readonly: true` (the superRefine below): the server lock
   * already keeps every client out, so the pair says two things at once.
   * Absent reads as `false`; no default is materialised, so a field that does
   * not author it parses unchanged.
   *
   * Read by the console and by the AI service's record writes for a person
   * (objectstack-ai/cloud), through the one hand-lock verdict
   * `fieldReadOnlyByHand` (`@objectstack/formula`; `@object-ui/core`
   * re-exports it); `describe_object` (MCP) reports it as its own key. The engine never reads it — no write is stripped or
   * reported in `x-objectstack-dropped-fields` for it. Not a security
   * boundary: a caller who may edit the object can write the field through
   * the API; field permissions (`editable` on a permission set) are that.
   */
  uiReadonly: z.boolean().optional().describe("Read-only BY HAND: the console's editing surfaces do not let a person edit the field — the create and edit dialogs (it is left off them and out of their payload), record-page inline edit and the stage path, the highlight-strip chip, grid inline edit and multi-row save, kanban column drag, calendar drag and quick-create, the Gantt's drag, resize, progress handle, dependency link and in-place edit, the timesheet cell, the command palette's create-as prefill and the line-item grid — every console surface, and the in-app assistant acting for a person alike. Every other write KEEPS it — REST create/update, import, declarative and script actions and flows write it, judged by the object's validations exactly as an ordinary field (a `state_machine` rule included). For a field that changes only through actions, e.g. an order `status` moved by Confirm / Cancel buttons. A console create leaves the field out and the server applies its `defaultValue`, so a `required` field needs a `defaultValue`: without one every create from the console fails. An API, import or action insert may set it, judged by validations (a state machine's `initialStates`). Absent = false. Refused beside `readonly: true`, which already keeps every client out: `readonly` when no client may write the field, `uiReadonly` when only people at the console may not. Not a security boundary — field permissions are. The conditional twin is `uiReadonlyWhen`."),

  /**
   * [ADR-0066 D3] Capabilities required to READ/EDIT this field. A field
   * declaring `requiredPermissions` is masked on read and denied on write unless
   * the caller holds ALL listed capabilities — an AND-gate that is strictest-wins
   * over permission-set field grants. Enforced by plugin-security's FieldMasker.
   */
  requiredPermissions: z.array(z.string()).optional().describe('[ADR-0066 D3] Capabilities required to read/edit this field (mask on read, deny on write; AND-gate).'),

  /**
   * [#8993] PARTIAL masking — masked-but-recognisable values (phone last-4,
   * ID middle-8), the normal form of the control in PIPL practice: staff can
   * still verify identity over the phone without seeing the full number.
   *
   * Re-introduces the key pruned 2026-06 (see the prune note above), this time
   * WITH its runtime consumer landing in the same PR (ADR-0049 declare =
   * enforce; the `trackHistory` / `auditTrail` precedent). Enforced by
   * `@objectstack/plugin-security`'s `FieldMasker` — the ONE masking channel,
   * so an API caller and a browser user are masked identically, the CSV/XLSX
   * export path (which reads through the same engine middleware) serves the
   * same masked values as the screen, and the enterprise AI-context
   * interceptor inherits it for free. There is deliberately NO UI-side second
   * channel.
   *
   * The contract, as the maintainer ruled it (2026-08-16, Option A):
   *
   * - **Who sees masked.** A field declaring `maskingRule` is served MASKED to
   *   every non-system caller, UNLESS the field also declares
   *   `requiredPermissions` and the caller holds ALL of them (then the
   *   existing ADR-0066 D3 evaluation unmasks the full value — one permission
   *   evaluation, no parallel rule matrix). On an on-behalf-of read both the
   *   agent AND the delegator must hold them. A permission set that marks the
   *   field non-readable still wins entirely: those callers get the key
   *   DELETED, exactly as before — a masking rule never widens visibility a
   *   permission set explicitly closed.
   * - **Stable output.** Deterministic and length-preserving: the same stored
   *   value always masks to the same string, so list rendering and grouping
   *   stay stable.
   * - **No oracle.** For a caller who sees the field masked, the field is also
   *   non-filterable / non-sortable / non-groupable / non-aggregatable
   *   (rejected loudly, like FLS-hidden fields) — otherwise equality probes
   *   reconstruct the hidden span. And a write that round-trips a masked
   *   placeholder (a value that is a fixed point of its own rule and carries
   *   the mask character) is refused with `400 VALIDATION_ERROR` rather than
   *   silently destroying the stored value.
   */
  maskingRule: FieldMaskingRuleSchema.optional().describe("Partial masking rule enforced by the runtime FieldMasker (single channel — API, UI, export and AI context all see the same masked value). A named preset ('phone' 138****5678, 'id_card' keep 6+4, 'bank_account' keep last 4, 'email' j***@example.com, 'name' keep first char) or { keepHead, keepTail }. Masked for every non-system caller unless the field's `requiredPermissions` are ALL held (that evaluation is the unmask gate); a permission set marking the field non-readable still deletes it entirely. Deterministic, length-preserving output; masked callers cannot filter/sort/group/aggregate on the field."),

  /**
   * [ADR-0100] Author's explicit acknowledgment that a generic (non-auth)
   * `password` field is stored PLAINTEXT at rest and masked to SECRET_MASK on
   * read — it is NOT one-way hashed (that lives only in the auth subsystem).
   * Set `true` to affirm the masking contract is intended; this is the
   * documented way to express "this is intended" and silences the non-fatal
   * `ObjectSchema.create()` author-time warning so a deliberate demo/design
   * starts clean (#3420). No runtime effect beyond the diagnostic; ignored on
   * non-`password` fields.
   */
  ackPlaintextMasking: z.boolean().optional().describe("[ADR-0100] Affirm a generic `password` field's plaintext-at-rest / masked-on-read contract is intended, silencing the author-time warning. No effect on non-password fields."),
  system: z.boolean().optional().describe('Auto-injected system/audit field (e.g. created_at, updated_by, organization_id). Tools that surface system fields separately from author-declared business fields should branch on this flag.'),
  sortable: z.boolean().optional().default(true).describe('Whether field is sortable in list views'),
  inlineHelpText: z.string().optional().describe('Help text displayed below the field in forms'),
  /**
   * In-input placeholder text — the HTML `placeholder` attribute on the empty
   * control, gone the moment a value is typed. Declared 2026-08-16 (#9019,
   * maintainer ruling Option C on objectui#4676): the consumer side shipped
   * first — objectui applies an object-field-level `placeholder` at render time
   * in four packages plus `apps/console` (plugin-form's auto-generated and
   * sectioned forms, plugin-detail's inline edit, app-shell's field-backed
   * action params — whose module header documents the inheritance as intended —
   * and console's FormPage, all feeding the `@object-ui/fields` widgets), while
   * this schema refused the key by name. That was the #7176 doctrine failed
   * from the producer side: measured pull, missing declaration — and the
   * classic preview-renders/save-422s trap for AI authors. The matching
   * translation surface (`FieldTranslation.placeholder`) was already declared.
   *
   * The three hint surfaces are distinct and the distinction is contract:
   * `placeholder` renders INSIDE the empty input, and is the example of the
   * field's column in an import template; `inlineHelpText` renders
   * beside/under the input and stays visible; `description` is the
   * tooltip/developer documentation.
   */
  placeholder: z.string().optional().describe('Placeholder text rendered inside the empty input (the HTML placeholder attribute); disappears once a value is entered. On a text, email, url or phone field it is also the example value of the import template, when the field\'s own length, domain and format rules accept it, so write a value (`2026-W46`) rather than an instruction. Distinct from `inlineHelpText` (always-visible help rendered beside/under the input) and `description` (tooltip/developer documentation).'),
  /**
   * Auto-number display format. Literal text interleaved with `{...}` tokens:
   *
   *   - `{0000}` — the sequence counter, zero-padded to that many digits as a
   *     MINIMUM width (at most one slot; omit it and the bare number is
   *     appended). Past that width the number simply grows — it never wraps.
   *   - `{YYYY} {YY} {MM} {DD} {YYYYMMDD}` — generation date in the request's
   *     business timezone (`ExecutionContext.timezone`, ADR-0053; UTC fallback).
   *   - `{field_name}` — the value of another field on the SAME record
   *     (e.g. `{island_zone}`, `{plan_no}`), interpolated as text.
   *
   * The counter is scoped to whatever renders BEFORE the `{0000}` slot, so the
   * period/group resets fall out automatically — no separate reset config:
   *   - `AD{YYYYMMDD}{0000}`  → `AD202606170032`   (resets each day)
   *   - `{section}{island_zone}{000}` → `JYG1A001`  (per island)
   *   - `{plan_no}{000}`      → `…PROD20260617001001` (per parent record)
   * A fixed-prefix format with no date/field token (e.g. `CASE-{0000}`) keeps a
   * single global counter — fully backward compatible.
   *
   * A `{field}` token must name an EXISTING field that is SET before the record
   * is created (mark it `required: true`). An empty interpolated field would
   * collapse the number into the wrong counter scope, so generation throws
   * instead; `objectstack compile` lints this (unknown field → build error,
   * optional field → warning).
   *
   * ## Omitting it — the contract default (#6555)
   *
   * The key stays optional, and a field that omits it renders with
   * {@link DEFAULT_AUTONUMBER_FORMAT} — `{0000}`, i.e. `0001`, `0002`, … The
   * default belongs to the CONTRACT, not to whoever happens to be generating
   * the number: every consumer resolves it through
   * {@link resolveAutonumberFormat} rather than substituting its own. That is
   * the whole point of the maintainer's 2026-08-08 ruling — the two hand-written
   * fallbacks it replaces disagreed (the SQL driver substituted `{0000}` while
   * the engine's in-memory fallback emitted a bare `1`), so one metadata
   * document minted differently-shaped numbers depending on the driver behind it.
   *
   * Declared here as a JSON-Schema `default` annotation rather than a Zod
   * `.default()`: this key is flat on `FieldSchema`, shared by all ~49 field
   * types, so a parse-time default would materialize `autonumberFormat:
   * '{0000}'` on every `text`, `number` and `lookup` field ever parsed — a
   * format on a field that has no counter. The annotation states the default
   * to schema consumers and AI metadata authors without touching parse output.
   *
   * ## Uniqueness of the minted value — the contract default (#13894)
   *
   * An auto-number is a business identifier (a contract number, a quote
   * number, a case number), and an identifier that may repeat is not one. So
   * an `autonumber` field that omits `unique` is `unique: 'organization'` by
   * contract (maintainer ruling 2026-08-31, hotcrm#1301): one holder per
   * organization, materialized by the driver as the NULL-safe tenant-composite
   * index `(COALESCE(organization_id, '__global__'), <field>)` on an
   * organization-scoped object and as a plain unique index where the object
   * has no organization key — exactly what hotcrm's `crm_case.case_number`
   * declared by hand, now the platform default for the other eight. Every
   * other field type keeps `unique: false` as its default.
   *
   * Two things this default changes on purpose. A counter that re-issues a
   * number after a burned reservation, or two counters minting for one object
   * (the seed/API tenancy split), used to produce a SILENT duplicate; under the
   * default they produce a loud unique-violation refusal at the write. And a
   * table that ALREADY holds duplicate auto-numbers when the default arrives
   * cannot take the index: the SQL driver logs that at `error` naming the index
   * and the remedy, the same boot's drift pass names the conflicting key groups
   * with their row counts, and `os migrate plan` reports the blocked
   * `create_index` with the same groups until the rows are deduplicated —
   * never a silent skip (`syncDeclaredIndexes` in driver-sql; ADR-0120 D4).
   *
   * **Opting out**: write `unique: false` explicitly. That is the whole
   * opt-out surface — no second key. It is legitimate only for a display-only
   * sequence that nothing uses to identify the record (an ordinal shown on a
   * line, say), and note the platform's duplicate scan (`os migrate
   * duplicates`) keeps treating every autonumber field as an identifier
   * regardless.
   *
   * Why this default is a parse-time materialization while `autonumberFormat`
   * above is a JSON-Schema annotation: the two are read at different seams.
   * The format is resolved at MINT time by `resolveAutonumberFormat`, a helper
   * every generator calls, so the declaration can stay absent. The unique
   * scope is read off the DECLARED field by every driver's index sync
   * (`isUniqueScopeDeclared(field.unique)` in driver-sql, the Mongo and memory
   * drivers alike) — value-only reads that never see `type` — so the default
   * has to be present on the parsed field for an index to exist at all. It is
   * therefore materialized in the `.overwrite()` tail of this schema, the
   * type-conditional precedent `deleteBehavior` set (#9689 / #9784), and only
   * on `autonumber`, so no other type's parse output moves.
   */
  autonumberFormat: z.string().optional().meta({
    description: 'Auto-number format: literal text + {0000} counter, {YYYY}/{MM}/{DD}/{YYYYMMDD} date tokens (business tz), and {field_name} interpolation. Counter resets per rendered prefix (e.g. AD{YYYYMMDD}{0000} resets daily). Omitted on an `autonumber` field ⇒ the contract default `{0000}`, which every driver and the engine fallback read, so one field numbers alike on every backend.',
    default: DEFAULT_AUTONUMBER_FORMAT,
  }),
  // `index` (field-level bool) removed in the 16.x line (#2377, ADR-0049): the
  // driver builds indexes from the object's `indexes[]` array; a field-level
  // `index: true` created no index. Declare the index in object `indexes[]`.
  externalId: z.boolean().default(false).describe('Not read: no upsert, import or seed matches on this flag. A seed dataset names its match field in its own `externalId`; an import names it in the mapping\'s `upsertKey`.'),

  /**
   * Package-author rename declaration (epic cloud#3652, ruling D3, verbatim
   * 「写进清单 renamedFrom」, under Q3 「默认拒绝，需显式映射（推荐）」 — this
   * supersedes item 5 of objectstack#24443's ruling A, "No rename spelling is
   * added to the spec"). The earlier key or keys of THIS field, so an upgrade
   * from a version that still has the old key carries that column's data to
   * this field instead of dropping the old column out of the declaration and
   * adding an empty one.
   *
   * Judged at parse, minimally: each entry is a field key (this grammar, here,
   * where one field is all there is to see). The rest — not the field's own
   * key, not a key another field of the same object still declares, not an
   * old key two fields both claim, each entry once — needs the field's key in
   * its object's `fields` map (`name` is optional) or the whole map, and lives
   * in `ObjectSchema`'s superRefine (`refuseDishonestRenamedFrom`), whose
   * refusals name the object, the field and the old key. Type
   * compatibility between the old and the new field is NOT judged here: it
   * depends on the installed version, so the upgrade plan judges it.
   *
   * Read only by the schema sync and the install-local door; no record read,
   * write or query reads it. The SQL driver's sync renames the old column to
   * this key (`carryDeclaredRenames`, before the additive `ADD COLUMN`), so
   * every path that syncs a schema carries it: a boot on the new artifact,
   * `os migrate apply`, and `/marketplace/install-local`, which carries before
   * it registers the new version and puts the column back if that fails. A
   * rename it cannot carry is refused before any write, naming the field, the
   * old key and the reason. `live` in `liveness/field.json`.
   */
  renamedFrom: z.array(
    z.string().regex(/^[a-z_][a-z0-9_]*$/, {
      message: 'Each `renamedFrom` entry is an earlier key of this field, so it must be a field key: lowercase snake_case (e.g. "account_name").',
    }),
  ).optional().describe(
    'Earlier keys of THIS field, written in the field-key grammar (lowercase snake_case), e.g. `renamedFrom: [\'company\']` on a field now keyed `account_name`. '
    + 'On a package upgrade from a version that has one of these keys and not this one, the platform carries that column\'s data to this field instead of adding an empty column. '
    + 'A field renamed twice lists both earlier keys. Each entry once; never this field\'s own key; never a key another field of the same object still declares (that name is still in use); never an old key another field of the same object also claims. '
    + 'Read only by the schema sync and the package upgrade: no record read, write or query reads it, and the type of the old column is judged when the column is carried, not here. '
    + 'The schema sync (boot, `os migrate apply`, `/marketplace/install-local`) renames the old column to this key before it adds any column, and refuses before any write, naming the field, the old key and the reason, when the old key is a platform column, still a live field or claimed by two fields, when both columns or several old columns exist, when the old column would narrow under this type or this field stores no column (a formula), when an index cannot follow, when an object extension names a key its own package never added to the object (install-local), or when the driver renames no column.',
  ),

  // ADR-0010 — runtime protection envelope (internal — set by the loader).
  // `field` is a registered metadata type, so `MetadataPlugin`'s loader stamps
  // `_packageId` / `_provenance` on it. Undeclared, they were dropped on every
  // parse. This was the ONE type the original envelope probe actually checked
  // (see `metadata-type-schemas.test.ts` for how the other 24 took an early
  // return) — so it has been a known gap longer than any of its siblings.
  ...MetadataProtectionFields,
  });
  // #9689 — the shape's declaration order, captured so the `.overwrite()` below
  // can re-insert the materialized `deleteBehavior` at its shape POSITION.
  // Zod builds parse output in shape order; a plain spread would append the
  // key at the tail and break the byte-identity contract above.
  const shapeOrder = Object.keys(base.shape);
  return base.superRefine((field, ctx) => {
  // [ruling A on #39156] `suggestFrom` sits on a field a person writes; the
  // sibling half (the source field) is judged in `ObjectSchema`'s superRefine.
  refuseSuggestFromOnUnwritableField(field, ctx);
  // [ADR-0158 U4, L3; Open item 8] `unitConfig` is read on two types only: a
  // quantity is a `number` (`fixed` / `record`), and a unit code field is a
  // `text` field (`code`). Every other type would parse a declaration nothing
  // reads (ADR-0078): a `currency` amount's unit is its currency, and a
  // `formula` or `summary` has no reader yet (U8), so a roll-up of a quantity
  // shows a bare number until one ships.
  if (field.unitConfig !== undefined) {
    const mode = field.unitConfig.unitMode;
    const admitted = Object.prototype.hasOwnProperty.call(UNIT_CONFIG_MODES_BY_FIELD_TYPE, field.type)
      ? UNIT_CONFIG_MODES_BY_FIELD_TYPE[field.type]!
      : [];
    if (admitted.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['unitConfig'],
        message:
          `\`unitConfig\` is read on a \`number\` field (a quantity) and on a \`text\` field (a unit code) only, and `
          + `this field is \`${field.type}\`: ${field.type === 'currency'
            ? 'a currency amount\'s unit is its currency, declared in `currencyConfig`'
            : field.type === 'formula' || field.type === 'summary'
              ? 'a computed or rolled-up value has no unit reader yet, so the declaration would be inert (ADR-0158 U8)'
              : 'nothing reads a unit on this type'}. Delete \`unitConfig\`, or declare it on the \`number\` field `
          + 'that holds the quantity.',
      });
    } else if (!admitted.includes(mode)) {
      ctx.addIssue({
        code: 'custom',
        path: ['unitConfig', 'unitMode'],
        message: field.type === 'text'
          ? `\`unitMode: '${mode}'\` declares a quantity's unit, and this field is \`text\`: a quantity is a \`number\` `
            + 'field. A `text` field that holds a unit code declares `unitConfig: { unitMode: \'code\' }`; '
            + `put \`unitMode: '${mode}'\` on the \`number\` field holding the quantity.`
          : '`unitMode: \'code\'` declares a `text` field that holds a unit code, and this field is a `number`, '
            + 'a quantity: declare `unitMode: \'fixed\'` with `unit` (one standard unit) or `unitMode: \'record\'` '
            + 'with `unitField` (each record\'s code in a sibling `text` field).',
      });
    } else if (mode === 'code' && field.valueDomain !== undefined) {
      // A unit code field and a value domain are two vocabularies for one
      // column (ADR-0158 U1 keeps the value domains at three, and a unit is
      // not one of them). They are not disjoint — `MMK`, `XDR` and `PR` are in
      // both — so the pair is refused for meaning two things at once, not for
      // admitting nothing. The object door refuses the same pairing reached
      // through a quantity's `unitField` (object.zod.ts).
      ctx.addIssue({
        code: 'custom',
        path: ['unitConfig'],
        message: `\`unitConfig: { unitMode: 'code' }\` declares that this field holds a unit code, and it also declares `
          + `\`valueDomain: '${String(field.valueDomain)}'\`, another vocabulary. One column holds one kind of code: `
          + 'declared as both, every write is judged against two lists, and a value passes only where they happen to '
          + 'share a spelling (`MMK` is both a unit and an ISO 4217 currency code), meaning two things at once. '
          + 'Delete one of the two.',
      });
    }
  }
  // The hand lock beside the server lock (ruling record 7180466652, recorded
  // as ADR-0163 D6, which the message names so the reader can find the model): a
  // `readonly: true` field already keeps every client out, so `uiReadonly`
  // beside it says two things at once — refused at every door that parses a
  // field (`defineStack`, `os validate`, the metadata save). The conditional
  // pair (`uiReadonlyWhen` beside `readonlyWhen`) is allowed: the predicates
  // can differ, and the server lock is the stricter where both hold.
  if (field.uiReadonly === true && field.readonly === true) {
    ctx.addIssue({
      code: 'custom',
      path: ['uiReadonly'],
      message:
        '`uiReadonly: true` locks the field against editing by hand at the console while API, import, action and '
        + 'flow writes keep it, and this field is also `readonly: true`, which keeps every client write out. Keep '
        + 'one: `readonly` when no client may write the field, `uiReadonly` when people at the console may not but '
        + 'actions, imports and the API may (each write judged by the object\'s validations). The two locks and '
        + 'which one to choose: ADR-0163 (D1, D6).',
    });
  }

  // A required field is always asked for when a record is created: the
  // person creating the record sees every value the record must have, so
  // `showOnCreate: false` beside `required: true` is refused (#36425 item 6,
  // which makes no exception). That holds with a `defaultValue` too, which
  // the insert would resolve: the field is still asked for, its default
  // filled in. Refused where the author can fix it, at every door that
  // parses a field (`defineStack`, `os validate`, the metadata save).
  if (field.showOnCreate === false && field.required === true) {
    ctx.addIssue({
      code: 'custom',
      path: ['showOnCreate'],
      message:
        '`showOnCreate: false` would leave this field off every create surface, and it is `required: true`: a '
        + 'required field is always asked for when a record is created, so the person creating it sees every value '
        + 'the record must have. Keep the field on create (delete `showOnCreate`), or drop `required`; a value '
        + 'needed only in some cases can be `requiredWhen` instead. A `defaultValue` makes no exception: the field '
        + 'is still asked for, with its default filled in.',
    });
  }
  // [#11339] `referenceVia` declares the id half of a polymorphic pointer
  // pair (ADR-0052 §5) — semantics only a plain `text` column carries. On a
  // relationship type it contradicts the type's own single static target, and
  // on any other type the stored value could not hold a record id. Refused at
  // the authoring seam, where the fix is one keystroke away.
  if (field.referenceVia !== undefined && field.type !== 'text') {
    ctx.addIssue({
      code: 'custom',
      path: ['referenceVia'],
      message:
        `\`referenceVia\` is only valid on \`type: 'text'\` (this field is \`${field.type}\`): it marks a ` +
        'plain text column as the id half of a polymorphic pointer pair whose target object is named per ' +
        "row by a sibling column (e.g. `record_id` with `referenceVia: 'object_name'`). For a fixed " +
        'target use a `lookup`/`master_detail` field with `reference` instead.',
    });
  }
  if (field.referenceVia !== undefined && field.reference !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['referenceVia'],
      message:
        '`referenceVia` cannot be combined with `reference`: one declares a per-row target read from a ' +
        'sibling column, the other a single static target object — both cannot be honest about where ' +
        'this field points. Keep `referenceVia` for a polymorphic pointer, or `reference` (on a ' +
        'lookup/master_detail field) for a fixed relationship.',
    });
  }
  // [objectui#12489 ruling 6203737086, letter A] `referenceDeletedWhen`
  // qualifies a polymorphic pointer: it says WHEN the record the pointer names
  // was deleted by the platform. Without `referenceVia` there is no pointer to
  // qualify, so the predicate would parse and mark nothing. The sibling half
  // (a declared `select` and one of its options) needs the object's field map
  // and is judged in `ObjectSchema`'s superRefine.
  if (field.referenceDeletedWhen !== undefined && field.referenceVia === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['referenceDeletedWhen'],
      message:
        '`referenceDeletedWhen` is only valid beside `referenceVia`: it marks the record a polymorphic ' +
        `pointer names as platform-deleted when the sibling \`select\` field \`${field.referenceDeletedWhen.field}\` ` +
        `holds \`${field.referenceDeletedWhen.value}\`, and this field declares no pointer. Add ` +
        '`referenceVia` (naming the sibling that holds the target object name) if this field is the id ' +
        'half of a pointer pair, or drop the key.',
    });
  }
  // [#29171, ruling 6574398310 letter B] `referenceNameVisible` exposes the
  // name of the record a relationship points at. Only a `lookup` or a `user`
  // field (the `sys_user` reference the ruling covers) points at one record
  // of a fixed target whose name the engine can read; on any other type the
  // flag would parse and expose nothing. `master_detail` is refused too: the
  // ruling places the key on the referencing lookup. An authored `false`
  // off-type is refused as well, the `mailAssociation` precedent below.
  if (
    field.referenceNameVisible !== undefined
    && field.type !== 'lookup'
    && field.type !== 'user'
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['referenceNameVisible'],
      message:
        "`referenceNameVisible` is only valid on `type: 'lookup'` or `type: 'user'` (this field is " +
        `\`${field.type}\`): it lets a reader of this record see the name of the record a lookup points ` +
        'at when that reader cannot read the target, and only a lookup (or a `user` field, the lookup to ' +
        '`sys_user`) points at such a record. Declare it on the lookup field whose target name should ' +
        'show, or drop the key.',
    });
  }
  // `requiredParts` names parts of an address, and only an `address` value has
  // parts. On any other type the list would parse and require nothing.
  if (field.requiredParts !== undefined && field.type !== 'address') {
    ctx.addIssue({
      code: 'custom',
      path: ['requiredParts'],
      message:
        `\`requiredParts\` is only valid on \`type: 'address'\` (this field is \`${field.type}\`): it lists the ` +
        'parts of an address that must be filled in. To require a value in this field use `required`, or drop the key.',
    });
  }
  field.requiredParts?.forEach((part, at, parts) => {
    if (parts.indexOf(part) === at) return;
    ctx.addIssue({
      code: 'custom',
      path: ['requiredParts', at],
      message: `\`requiredParts\` lists \`${part}\` twice. List each part once.`,
    });
  });
  // [#22870] `mailAssociation` marks a field as holding a correspondent's
  // address, matched against the participant addresses of inbound mail — and
  // only an `email` column stores an address to match. On any other type the
  // flag would parse and match nothing, so it is refused at the authoring
  // seam, in the `referenceVia` refusal's shape (the offending type named, the
  // remedy one keystroke away). An authored `false` off-type is refused too:
  // the key describes nothing on that type.
  if (field.mailAssociation !== undefined && field.type !== 'email') {
    ctx.addIssue({
      code: 'custom',
      path: ['mailAssociation'],
      message:
        `\`mailAssociation\` is only valid on \`type: 'email'\` (this field is \`${field.type}\`): it marks ` +
        "a field as holding a correspondent's address, matched against the participant addresses of " +
        'inbound mail, and only an `email` field stores an address to match. Change the field to ' +
        "`type: 'email'` if it holds an email address, or drop the key.",
    });
  }
  // [ruling 7000907189 point 4 · #35315] `transferBehavior` is the Change Owner
  // cascade of a relationship: only a `lookup` or `master_detail` field points
  // at a parent whose owner can change, and no `sys_*` object offers Change
  // Owner, so on any other type, or on a reference to one, the key would parse
  // and move nothing. An authored `'none'` off-type is refused too: the key
  // describes nothing there (the `mailAssociation` precedent above). The
  // declaring object's own eligibility is judged on `ObjectSchema`
  // (`refuseIneligibleTransferCascades`), where that object is known.
  if (field.transferBehavior !== undefined) {
    if (field.type !== 'lookup' && field.type !== 'master_detail') {
      ctx.addIssue({
        code: 'custom',
        path: ['transferBehavior'],
        message:
          "`transferBehavior` is only valid on `type: 'lookup'` or `type: 'master_detail'` (this field is " +
          `\`${field.type}\`): it says whether a Change Owner of the record this field points at also moves ` +
          "this object's records, and only a lookup or master_detail points at such a parent. Declare it on " +
          'the reference field to the parent, or drop the key.',
      });
    } else if (
      field.transferBehavior === 'cascade'
      && typeof field.reference === 'string'
      && field.reference.startsWith('sys_')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['transferBehavior'],
        message:
          `\`transferBehavior: 'cascade'\` cannot act on a reference to '${field.reference}': no sys_ object ` +
          'offers the Change Owner action, so its owner never changes through it and nothing would cascade. ' +
          "Drop the key, or set it to 'none'.",
      });
    } else if (field.transferBehavior === 'cascade' && field.multiple === true) {
      // A multi-value relationship stores its targets as one JSON array, which
      // the SQL driver refuses to compare by equality: the cascade's child read
      // could never find a row there (the `lookupAutofill` precedent below).
      ctx.addIssue({
        code: 'custom',
        path: ['transferBehavior'],
        message:
          "`transferBehavior: 'cascade'` is not valid on a multi-value relationship (`multiple: true`): a " +
          'record here can point at several parents with different owners, so no single Change Owner decides ' +
          "who it goes to, and its stored list of targets cannot be matched to one parent. Drop the key, set it " +
          "to 'none', or make the field single-value if each record has one parent.",
      });
    }
  }
  // [#27945] `lookupAutofill` copies fields of the ONE record a pick chooses.
  // Off a relationship there is no pick, and on a multi-value relationship a
  // pick chooses several records with no single source to copy from — either
  // way the declaration would parse and fill nothing. The target and source
  // halves need the object's field map and the stack's objects, and are judged
  // in `ObjectSchema`'s superRefine and the stack's cross-reference pass.
  if (field.lookupAutofill !== undefined && field.type !== 'lookup' && field.type !== 'master_detail') {
    ctx.addIssue({
      code: 'custom',
      path: ['lookupAutofill'],
      message:
        "`lookupAutofill` is only valid on `type: 'lookup'` or `type: 'master_detail'` (this field is " +
        `\`${field.type}\`): it fills fields of the record being edited from the record a pick in this ` +
        'field chooses, and only a relationship field has a pick. Declare it on the relationship field ' +
        'whose pick should fill the form, or drop the key.',
    });
  } else if (field.lookupAutofill !== undefined && field.multiple === true) {
    ctx.addIssue({
      code: 'custom',
      path: ['lookupAutofill'],
      message:
        '`lookupAutofill` is not valid on a multi-value relationship (`multiple: true`): a pick there ' +
        'chooses several records, so there is no single record to copy each `source` from. Drop the key, ' +
        'or make the field single-value if one record is picked.',
    });
  }

  // [#13632] (ADR-0049 declared = enforced): the `reference` TSDoc above has
  // always called the key REQUIRED on the relationship types, but the schema
  // accepted a `lookup` / `master_detail` with the key missing or `''` — a
  // relationship that points nowhere. Downstream nothing can act on it (the
  // record picker has no object to query, `$expand` nothing to resolve, and
  // since #13222 driver-mongodb silently skips the lookup index), and lint's
  // `relationship/missing-reference` already calls the same hole an error —
  // the publish seam was the one door left open, exactly where AI-authored
  // metadata that omits the key would otherwise parse cleanly and fail far
  // from the cause. `reference` has no schema default, so `undefined` here
  // always means "not authored"; `''` is the same hole spelled out (both
  // measured as accepted before this check). `Field.lookup()` /
  // `Field.masterDetail()` take the target as their first positional
  // argument, so helper-authored fields cannot miss it.
  //
  // [commit 859ded3ec] The emptiness test is applied to the TRIMMED value, so a
  // whitespace-only `reference` joins `undefined` and `''` under this one
  // issue and this one message. It names no object either: the declared
  // grammar for an object name is `/^[a-z_][a-z0-9_]*$/` (`ObjectSchema`'s
  // own `fields` key schema), so no whitespace-bearing string can ever
  // resolve to one, and all three consequences the message lists hold
  // verbatim for `'   '`. It is also the state a cleared target picker
  // emits: `''` and `'   '` are one authoring gesture that was getting
  // opposite verdicts. The notion of blank is `.trim()` — the same one
  // `EvaluatedExpressionSchema` applies to `source`, not a third one.
  // Trimming is for the TEST only: a value with surrounding whitespace is
  // authored and is still stored as written, and a non-string still
  // answers `invalid_type` from the base schema before this runs.
  if (
    (field.type === 'lookup' || field.type === 'master_detail') &&
    (field.reference === undefined || field.reference.trim() === '')
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['reference'],
      message:
        `A \`${field.type}\` field requires a non-empty \`reference\` naming the target object its ` +
        "records link to (snake_case, e.g. `reference: 'account'`). Without a target the relationship " +
        'is not actionable: the record picker has no object to query, `$expand` has nothing to ' +
        'resolve, and no relationship index can be built. Declare `reference`, or use a ' +
        'non-relationship type if this field does not link records.',
    });
  }

  // [#24952 — #24808 ruled A on #24854; shipped in an 18.x minor under the
  // amended 「甲」 ruling] A `user` field's target is FIXED to `sys_user` by the
  // type (`IMPLICIT_REFERENCE_TARGETS`, `field-value.zod.ts`), so a
  // `reference` naming any other object contradicts the type: every reader
  // that follows the target would link the field to that object, while every
  // reader that branches on the type (the person picker, a `current_user`
  // default, a sharing rule over the users a field holds) takes its values for
  // users. Refused here rather than on `ObjectSchema` (the
  // `refuseForeignTreeReference` precedent needs the declaring object's name;
  // this verdict needs only the field), so every door that parses a field map
  // — objects, object extensions — refuses it alike. Absent, blank and
  // `'sys_user'` are the spellings that name the constant or nothing.
  //
  // No ADR-0087 conversion carries it (the D3 entry
  // `user-field-foreign-reference-refused` says why): rewriting the field to a
  // `lookup` would add it to the referential delete walk with
  // `deleteBehavior: 'set_null'`, while a `user` field that declares no
  // `deleteBehavior` stays out of that walk (#29253: one that declares a value
  // joins it), and `deleteBehavior` has no value meaning "leave it", so the
  // author decides.
  if (
    field.type === 'user'
    && field.reference !== undefined
    && field.reference.trim() !== ''
    && field.reference !== USER_FIELD_TARGET
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['reference'],
      message:
        `A \`user\` field's target is fixed to \`${USER_FIELD_TARGET}\`, but this one names ` +
        `\`reference: '${field.reference}'\`. To link records of \`${field.reference}\`, declare a ` +
        `\`lookup\`: \`{ type: 'lookup', reference: '${field.reference}' }\` (\`Field.lookup('${field.reference}', …)\`), ` +
        "and choose its `deleteBehavior` (a `lookup` defaults to `'set_null'` when the target record is " +
        'deleted; a `user` field has no default and keeps the id unless it declares one). If a person was ' +
        'meant, drop `reference`.',
    });
  }

  // A single-choice field (`select` / `radio`) with NO option source — neither
  // a non-empty `options` list nor a `picklist` reference — is a choice with
  // nothing to choose: the form control offers nothing, and server-side value
  // validation is off (`record-validator.ts` checks membership only against a
  // non-empty allowed list), so any value writes through the API. ADR-0078's
  // author-time gate has always graded this an error
  // (`field/choice-without-options`), and the registry warns on it at boot;
  // this door is one more gate beside those two, not a replacement for either,
  // on the `reference` precedent above (ruling record 5910124148): the
  // publish seam was the one door that let the hole through, exactly where
  // AI-authored metadata that omits the list would otherwise parse cleanly.
  //
  // The predicate is the completeness module's own, applied rather than
  // restated (`checkFieldCompleteness`, its error-severity finding), so the
  // two gates cannot drift apart. That fixes three facts: `options: []` is
  // the same hole spelled out, as `''` is for `reference`; a `picklist`
  // reference IS a source; and the types are exactly `select` / `radio` —
  // `checkboxes` is a warning there (it degrades to free-form) and
  // `multiselect` / `tags` are free-form by design (the module's NON-rule), so
  // all three keep parsing with neither key.
  //
  // A stored row carrying the hole is not rewritten by anything — no migration
  // can invent the options an author meant. It is still read and named
  // (`_diagnostics.valid: false`, `/meta/diagnostics`, the boot log's
  // `field/choice-without-options` line), and a later save of its object is
  // refused here until a source is added.
  if (
    checkFieldCompleteness(field).some(
      (finding) => finding.rule === FIELD_CHOICE_WITHOUT_OPTIONS && finding.severity === 'error',
    )
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['options'],
      message:
        `A \`${field.type}\` field needs its choices: declare a non-empty \`options\` list ` +
        "(e.g. `options: [{ label: 'Open', value: 'open' }]`), or `picklist: '<name>'` to offer a shared " +
        'list. Without either it is a choice with nothing to choose: the form control is empty and ' +
        'server-side value validation is off, so any value writes through. An empty `options: []` is the ' +
        'same gap. Declare `options` or `picklist`, or use a `text` field if any value is meant to be allowed.',
    });
  }

  // A field's options come from exactly ONE source: inline `options`, or the
  // shared list `picklist` names (`data/picklist.zod.ts`). Both is refused —
  // two sources, one of them silently ignored. Neither, on a single-choice
  // type, is refused by the check directly above.
  if (field.picklist !== undefined) {
    if (!SINGLE_OPTION_TYPES.has(field.type) && !MULTI_OPTION_TYPES.has(field.type)) {
      ctx.addIssue({
        code: 'custom',
        path: ['picklist'],
        message:
          `\`picklist\` is only valid on an option type — select, radio, multiselect, checkboxes or ` +
          `tags (this field is \`${field.type}\`): it names the shared list the field's value is ` +
          'chosen from, and this type stores no option code. Change the type, or remove `picklist`.',
      });
    }
    if (field.options !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['options'],
        message:
          '`picklist` and `options` cannot both be declared — a field takes its options from exactly ' +
          "one source. Keep `picklist: '<name>'` and delete `options`: the picklist holds them " +
          '(to offer a new value, add it to the picklist, or through `picklistExtensions` when another ' +
          'package owns it). Or delete `picklist` to keep an inline list of this field\'s own.',
      });
    }
  }

  // An inline option list carries each value once, as a shared `picklist`
  // must (`option-values-distinct.ts` says why, and names the doors).
  if (Array.isArray(field.options)) {
    const repeat = findRepeatedOptionValue(field.options);
    if (repeat) {
      ctx.addIssue({
        code: 'custom',
        path: ['options', repeat.secondIndex, 'value'],
        message: repeatedOptionValueMessage(repeat),
      });
    }
  }

  // [#23809] An option's lifecycle `kind` says where ONE record stands in its
  // life, so it is honest only on a field holding one option code per record:
  // a `select` / `radio` that is not `multiple: true`. On any other field's
  // options (a multi-value choice, a lookup's static options) it would parse
  // and no stage renderer would ever read it (ADR-0049). One located issue per
  // offending option.
  if (Array.isArray(field.options)) {
    const singleValueChoice = SINGLE_OPTION_TYPES.has(field.type) && field.multiple !== true;
    if (!singleValueChoice) {
      field.options.forEach((option, index) => {
        if (option.kind === undefined) return;
        ctx.addIssue({
          code: 'custom',
          path: ['options', index, 'kind'],
          message:
            `Option '${option.value}' declares \`kind: '${option.kind}'\`, but \`kind\` is only valid on the ` +
            'options of a single-value `select` or `radio` field (this field is ' +
            `\`${field.type}\`${field.multiple === true ? ' with `multiple: true`' : ''}): it says where one ` +
            'record stands in its lifecycle, and this field holds no single option code per record. Delete ' +
            '`kind`, or make the field a single-value `select`.',
        });
      });
    }
  }

  // ADR-0113: `storage.notNull` × `requiredWhen` is a contradiction, rejected
  // at the authoring seam — when the condition is FALSE the write contract
  // permits null, but the column would refuse it, so the author has declared
  // two gates that cannot both be honest. An unconditional constraint needs
  // the unconditional contract.
  if (field.storage?.notNull === true && field.requiredWhen !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['storage', 'notNull'],
      message:
        '`storage.notNull` cannot be combined with `requiredWhen` (ADR-0113): when the ' +
        'condition is false the write contract permits null, but the column would refuse ' +
        'it. Use `required: true` + `storage.notNull` for an unconditional constraint, or ' +
        '`requiredWhen` alone for a conditional write contract (the column stays nullable).',
    });
  }

  // [#11437] (maintainer ruling 2026-08-22 on objectui#4015, Option C —
  // reject at the entrance): an authored `radio` + `multiple: true` is
  // refused at the schema/publish seam. The data layer honoured the flag
  // (stored an array, validated as multi, split on import, inferred action
  // -param arity) while the widget rendered a single-value radio group with
  // zero diagnostics — declared multi, rendered single. Per the same ruling,
  // `MULTI_CAPABLE_TYPES` / `isMultiValueField` (field-value.zod.ts) stay
  // UNTOUCHED so at-rest data keeps its read path and no stored-shape
  // migration is paid (why C beat B), and objectql record-validator's
  // select/radio branch stays as a data-safety fallback. `multiple`
  // materializes `.default(false)` above, so `true` here is always AUTHORED —
  // this check can never fire on a defaulted value, and `parse(parse(x))`
  // stays stable (#9689 class; pinned in field.test.ts).
  if (field.type === 'radio' && field.multiple === true) {
    ctx.addIssue({
      code: 'custom',
      path: ['multiple'],
      message:
        `Field "${field.name ?? '<unnamed>'}": \`type: 'radio'\` cannot be combined with \`multiple: true\` — ` +
        'a radio group is single-choice by definition (its widget renders exactly one selected option ' +
        'and has no multi arity), so the declaration would validate and store arrays no radio input can ' +
        'ever produce: declared multi, rendered single. Use a multi-choice type instead: `checkboxes` ' +
        '(all options visible, radio-like layout), `multiselect` (dropdown), or `tags` (free-form ' +
        'values). For a single-choice field, drop `multiple`.',
    });
  }

  // [#17469] (maintainer ruling 2026-09-13, decision batch #128 item 5, option
  // 1′ — the #11437 radio rule GENERALISED): an authored `multiple: true` is
  // refused on every type outside MULTI_DECLARABLE_TYPES
  // (`MULTI_CAPABLE_TYPES` ∪ `MULTI_OPTION_TYPES`).
  //
  // "This cell holds several values at once" has business meaning only on
  // multi-select, multi-record / multi-user and multi-file fields — exactly
  // what the spec already declares. A child record with several masters, a
  // tree node with several parents, or a text box holding several texts has no
  // business meaning on any mainstream platform. Today such a declaration is
  // ACCEPTED silently, the UI renders a single-value control, driver-sql builds
  // a JSON ARRAY column for it (`isJsonField`), and the related list's equality
  // filter then answers the user a 400 — because `isMultiValueField` says "not
  // multi-value" for the same field the storage layer arrayified. One
  // definition of multi-valued, enforced at the entrance; the driver half of
  // the ruling makes storage derive from that same predicate.
  //
  // `MULTI_CAPABLE_TYPES` / `isMultiValueField` (field-value.zod.ts) stay
  // UNTOUCHED, exactly as in #11437: at-rest data keeps its read path and the
  // ADR-0087 semantic entry (`field-multiple-non-capable-type-refused`) carries
  // the hand-migration for any stored field that predates this. `multiple`
  // materializes `.default(false)` above, so `true` here is always AUTHORED —
  // this check can never fire on a defaulted value, and `parse(parse(x))` stays
  // stable (#9689 class; pinned in field.test.ts).
  //
  // `radio` is INSIDE the set and is therefore never refused here — its own
  // narrower #11437 check above owns that pair, so the two never double-fire.
  if (field.multiple === true && !multiDeclarableFieldTypes().has(field.type)) {
    const alternative = REFERENCE_VALUE_TYPES.has(field.type)
      ? 'a `lookup` with `reference` naming the same object (`multiple: true` there stores several related records)'
      : FILE_REFERENCE_TYPES.has(field.type)
        ? 'a `file` or `image` field, both of which take `multiple: true` for several attachments'
        : '`multiselect` (dropdown), `checkboxes` (all options visible) or `tags` (free-form values) for several ' +
          'option codes, or a `lookup` with `multiple: true` for several related records';
    ctx.addIssue({
      code: 'custom',
      path: ['multiple'],
      message:
        `Field "${field.name ?? '<unnamed>'}": \`type: '${field.type}'\` cannot be combined with ` +
        '`multiple: true` — a cell holding several values at once is declared only on ' +
        `${multiDeclarableRemedyTypeList().map((t) => `\`${t}\``).join(', ')}, and \`${field.type}\` is not ` +
        'one of them: the declaration would parse while the widget renders a single value, the SQL ' +
        'driver builds a JSON array column for it, and every `=` filter against that column is then ' +
        `answered 400. Use ${alternative}. For a single value, drop \`multiple\`.`,
    });
  }

  // [#11566] (maintainer ruling 2026-08-24 — 「四维分析一致的，接手你的建议。」):
  // `maxLength` is only authorable on types that store a bounded string.
  // The key sat on the BASE schema, so it was legal on `boolean` / `lookup` /
  // `autonumber` / `formula` — types where it describes nothing that is
  // stored — while the write-time validator has only ever enforced it on
  // exactly the BOUNDED_STRING_FIELD_TYPES members (ten then; `signature` /
  // `qrcode` joined in #11875). Declared converges to enforced
  // (ADR-0078): the inert declaration is refused at the authoring seam, where
  // the fix is one keystroke away, instead of parsing cleanly and doing
  // nothing (the declared-but-inert shape that hides AI-authored metadata
  // errors). `maxLength` has no schema default, so `undefined` here always
  // means "not authored" — a field without the key can never fire this.
  //
  // The message enumerates the set ITSELF rather than a prose copy of it —
  // #11875 found the hand-written enumeration already one revision behind the
  // set it described, which is the #12017 two-copies failure shape.
  if (field.maxLength !== undefined && !BOUNDED_STRING_FIELD_TYPES.has(field.type)) {
    ctx.addIssue({
      code: 'custom',
      path: ['maxLength'],
      message:
        `\`maxLength\` is only valid on field types that store a bounded string — ` +
        `${[...BOUNDED_STRING_FIELD_TYPES].map((t) => `'${t}'`).join(', ')} — ` +
        `and this field is \`${field.type}\`: its stored value has no ` +
        'character length for the bound to constrain, so the declaration would parse and ' +
        'enforce nothing (the write-time validator applies `maxLength` to exactly those ' +
        'types). Drop the key, or use a bounded string type.',
    });
  }

  // [#11949] (maintainer ruling 2026-08-25 — the #11566 template applies in
  // full): `minLength` is only authorable on types that store a bounded
  // string — the same defect pair, the same convergence. The key sat on the
  // BASE schema, so it was legal on `boolean` / `lookup` / `autonumber` —
  // types where nothing bounded is stored — while the write-time validator
  // has only ever applied `min_length` on the BOUNDED_STRING_FIELD_TYPES
  // set. Declared converges to enforced (ADR-0078). `minLength` has no
  // schema default, so `undefined` here always means "not authored" — a
  // field without the key can never fire this. The message enumerates the
  // set ITSELF rather than a prose copy of it — the #11875 lesson the
  // `maxLength` twin above records (#12017 two-copies failure shape).
  if (field.minLength !== undefined && !BOUNDED_STRING_FIELD_TYPES.has(field.type)) {
    ctx.addIssue({
      code: 'custom',
      path: ['minLength'],
      message:
        `\`minLength\` is only valid on field types that store a bounded string — ` +
        `${[...BOUNDED_STRING_FIELD_TYPES].map((t) => `'${t}'`).join(', ')} — ` +
        `and this field is \`${field.type}\`: its stored value has no ` +
        'character length for the bound to constrain, so the declaration would parse and ' +
        'enforce nothing (the write-time validator applies `minLength` to exactly those ' +
        'types). Drop the key, or use a bounded string type.',
    });
  }

  // [#14168] (maintainer ruling 2026-09-02, option A — the #11566 template
  // applies): `valueDomain` is only authorable on the types whose stored value
  // is one plain string naming a member of the standard
  // (VALUE_DOMAIN_FIELD_TYPES — its docblock carries the measurement against
  // the `maxLength` family). On any other type the declaration would parse
  // and constrain nothing that is stored — the declared-but-inert shape
  // ADR-0078 keeps out — so it is refused at the authoring seam, where the fix
  // is one keystroke away. `valueDomain` has no schema default, so `undefined`
  // here always means "not authored" — a field without the key can never fire
  // this. The message enumerates the set ITSELF rather than a prose copy of
  // it (#12017 two-copies failure shape).
  if (field.valueDomain !== undefined && !VALUE_DOMAIN_FIELD_TYPES.has(field.type)) {
    ctx.addIssue({
      code: 'custom',
      path: ['valueDomain'],
      message:
        `\`valueDomain\` is only valid on field types that store a single plain string — ` +
        `${[...VALUE_DOMAIN_FIELD_TYPES].map((t) => `'${t}'`).join(', ')} — ` +
        `and this field is \`${field.type}\`: its stored value is not one identifier ` +
        'for a standard-domain membership test to judge, so the declaration would parse and ' +
        'constrain nothing (the write-time validator applies `valueDomain` to exactly those ' +
        'types). Drop the key, or use a `text` field.',
    });
  }

  // objectui#6140 (maintainer ruling 2026-08-25, Option A): `rows` is only
  // authorable on the multiline editor types whose widget actually reads it
  // (MULTILINE_EDITOR_FIELD_TYPES — see its docblock for the measured
  // consumption set). On any other type the declaration would parse and do
  // nothing — the declared-but-inert shape ADR-0078 keeps out — so it is
  // refused at the authoring seam, where the fix is one keystroke away.
  // `rows` has no schema default, so `undefined` here always means "not
  // authored" — a field without the key can never fire this. The message
  // enumerates the set ITSELF rather than a prose copy of it (#12017
  // two-copies failure shape).
  if (field.rows !== undefined && !MULTILINE_EDITOR_FIELD_TYPES.has(field.type)) {
    ctx.addIssue({
      code: 'custom',
      path: ['rows'],
      message:
        `\`rows\` is only valid on multiline editor field types — ` +
        `${[...MULTILINE_EDITOR_FIELD_TYPES].map((t) => `'${t}'`).join(', ')} — ` +
        `and this field is \`${field.type}\`: its widget renders no rows-sized ` +
        'editor surface, so the declaration would parse and change nothing. ' +
        'Drop the key, or use a multiline editor type.',
    });
  }

  // `nullLabel` is authorable only where a read-only face draws it
  // (NULL_LABEL_FIELD_TYPES): on any other type it would parse and show
  // nothing, the declared-but-inert shape ADR-0078 keeps out. No schema
  // default, so `undefined` always means "not authored".
  if (field.nullLabel !== undefined && !NULL_LABEL_FIELD_TYPES.has(field.type)) {
    ctx.addIssue({
      code: 'custom',
      path: ['nullLabel'],
      message:
        '`nullLabel` is only valid on '
        + `${[...NULL_LABEL_FIELD_TYPES].map((t) => `'${t}'`).join(', ')} fields, and this field is `
        + `\`${field.type}\`: no screen would show the word, so an empty value would still read as a dash. `
        + 'Delete the key. For a choice field, declare an option that carries the word and make it the default.',
    });
  }

  // objectui#11815 (maintainer ruling D — declared-only overdue): the deadline
  // semantic is authorable only on the types whose value can PASS
  // (DEADLINE_FIELD_TYPES — its docblock carries the measured consumer), and
  // `settledWhen` only beside `dueLike: true`. ADR-0049: a declared key is
  // enforced, so each shape that would parse and change nothing is refused at
  // the authoring seam, where the fix is one keystroke away. Neither key has a
  // schema default, so `undefined` here always means "not authored" — a field
  // without them can never fire these. Off-type `settledWhen` gets the TYPE
  // refusal alone: telling that author to add `dueLike: true` would send them
  // straight into the `dueLike` refusal. The messages enumerate the set ITSELF
  // rather than a prose copy of it (#12017 two-copies failure shape).
  const deadlineTypes = [...DEADLINE_FIELD_TYPES].map((t) => `'${t}'`).join(', ');
  if (field.dueLike !== undefined && !DEADLINE_FIELD_TYPES.has(field.type)) {
    ctx.addIssue({
      code: 'custom',
      path: ['dueLike'],
      message:
        `\`dueLike\` is only valid on field types whose value is a calendar date that can pass — ` +
        `${deadlineTypes} — and this field is \`${field.type}\`: it declares the field a deadline ` +
        'whose passing a renderer shows as overdue, and this type holds no date to fall behind, so ' +
        'the declaration would parse and change nothing. Drop the key, or declare the deadline on a ' +
        '`date` / `datetime` field.',
    });
  }
  if (field.settledWhen !== undefined) {
    if (!DEADLINE_FIELD_TYPES.has(field.type)) {
      ctx.addIssue({
        code: 'custom',
        path: ['settledWhen'],
        message:
          `\`settledWhen\` is only valid on field types whose value is a calendar date that can pass — ` +
          `${deadlineTypes} — and this field is \`${field.type}\`: it says when a deadline declared ` +
          'by `dueLike` is settled, and only those types carry one. Drop the key, or move the deadline ' +
          'and its `settledWhen` to a `date` / `datetime` field.',
      });
    } else if (field.dueLike !== true) {
      ctx.addIssue({
        code: 'custom',
        path: ['settledWhen'],
        message:
          `\`settledWhen\` says when this field's deadline is settled, but the field declares no ` +
          `deadline (\`dueLike\` is ${field.dueLike === false ? '`false`' : 'absent'}), so the ` +
          'predicate would parse and settle nothing (ADR-0049: a declared key is enforced). Add ' +
          '`dueLike: true` if this date is a deadline, or delete `settledWhen`.',
      });
    }
  }

  // #19629 (maintainer ruling 5791803339 — batch #215 item 1, letter B,
  // 「215 同意」): `scale` is RETIRED from the `currency` type and refused at
  // this seam. On a currency field the key was three-faced: the field
  // designer offered it, the amount's cell never read it (the cell's fraction
  // digits are the currency's own CLDR fraction-digit count), and
  // `packages/objectql`'s `max_scale` branch still refused writes carrying
  // more decimals — so an author who set it bought a narrower write contract
  // and no visible change. The ruling retires the key rather than aligning the
  // money faces to it. The remedy is worded by ruling 5805782503 (batch #218
  // item 2, letter 乙 — a currency's decimal places are the currency's, not a
  // setting): delete the key; the currency's CLDR fraction digits decide its
  // display, and its write allowance stays unconstrained (today's contract
  // for a currency field that declares no `scale`). ⛔ The remedy names no
  // other key to carry the value: nothing replaces it. ⛔ No alias and no
  // grace window (the first ruling's own words: retirement is immediate), and
  // the write seam drops `currency` from its enforced set in the same change,
  // so no declaration anywhere keeps the old narrowing alive. `scale` has no
  // schema default, so `undefined` here always means "not authored" — a
  // currency field without the key can never fire this, and `parse(parse(x))`
  // stays stable. Stored metadata carrying the key is covered by the ADR-0087
  // semantic entry `field-currency-scale-refused`.
  if (field.type === 'currency' && field.scale !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['scale'],
      message:
        '`scale` is not valid on a `currency` field — delete the key. A currency amount\'s decimal ' +
        'places are its currency\'s, not a field setting: the currency\'s CLDR fraction digits (2 for ' +
        'USD, 0 for JPY, 3 for KWD) decide how the amount displays, and the field\'s write allowance ' +
        'stays unconstrained — a currency write is accepted with the decimals it carries, as it always ' +
        'was on a currency field that declared no `scale`. The key\'s one enforced effect was refusing ' +
        'writes with more decimals, which this field type no longer does by itself: to refuse an amount ' +
        'with more decimals than its currency has, declare `currencyConfig.maxDecimals: \'currency\'`.',
    });
  }

  // #48129 — `maxDecimals` is read where a caller's amount is stored. A roll-up
  // and a formula store or answer what the engine computed, and a stored
  // `expression` is rounded to its currency, so the key would be read by
  // nothing there, `'any'` included (ADR-0078).
  if (field.currencyConfig?.maxDecimals !== undefined && (field.type !== 'currency' || field.expression !== undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: ['currencyConfig', 'maxDecimals'],
      message:
        '`currencyConfig.maxDecimals` is read only on a `currency` field whose amount is written by a person, a client or ' +
        'an automation, and this field is ' +
        (field.type !== 'currency' ? `a \`${field.type}\` field` : 'computed from its `expression` and rounded to its currency') +
        ': delete the key.',
    });
  }

  // #20011 — the FIELD-level `precision` on a `currency` field is NOT compared
  // against the currency's CLDR fraction digits, on purpose. The key is
  // declared "Total digits" — the `p` of a DECIMAL(p, s) amount, so
  // `precision: 18` on a fixed-USD field is DECIMAL(18,2) — and a currency's
  // decimal places are the currency's, not a setting (ruling 5805782503,
  // batch #218 item 2, letter 乙). The #7918 check that stood here (maintainer
  // ruling 2026-08-12, Option A) rested on one premise: objectui's
  // CurrencyField read this key as its display width. objectui#10276 retired
  // that reading, and no face reads the key as decimal places, so the check
  // refused the ruled contract and prescribed a total-digit count of 2.
  // ⛔ Do not reinstate a comparison here, and do not add a total-digit
  // coherence rule for currency alone: no numeric type has one. The
  // `currencyConfig.precision` twin that kept its own copy of the check was
  // removed with it (#19992): a currency's decimal places are declared nowhere.

  // #9689 (maintainer ruling 2026-08-19, Q1 = A): an AUTHORED
  // `deleteBehavior: 'set_null'` on a `master_detail` is a publish-time error.
  // The engine resolves every value except `restrict` on this type to
  // `cascade` (`cascadeDeleteRelations` — measured and pinned in
  // `engine-cascade-delete.test.ts`), so this declaration asks for the child
  // rows to be KEPT and gets them DELETED — data loss relative to the declared
  // intent, silently, at the moment the parent goes away. Honoring it is ruled
  // out (a detail row whose master reference is nulled becomes an unreachable
  // orphan — the outcome commit 75b7c240a (#9138) prevents). `field.deleteBehavior`
  // here is pre-`.overwrite`, so `undefined` means "not authored" — a bare
  // `master_detail` (the overwhelmingly common spelling) never fires this.
  if (field.type === 'master_detail' && field.deleteBehavior === 'set_null') {
    ctx.addIssue({
      code: 'custom',
      path: ['deleteBehavior'],
      message:
        "`deleteBehavior: 'set_null'` is not honored on a `master_detail` field: a detail row "
        + 'cannot outlive its master (a nulled master reference would orphan it), so the engine '
        + "resolves every value except 'restrict' to 'cascade' — the children this declaration "
        + "asks to keep would be DELETED. Declare 'restrict' to refuse deleting a master that "
        + "still has details (no data loss — the closest reading of \"keep my children\"), "
        + "declare 'cascade' (or omit the key) to accept the cascade deliberately, or use a "
        + '`lookup` field if the children must survive the parent.',
    });
  }

  // #7127: an authored `defaultValue` must be one of the key's three legal
  // shapes — CEL envelope / runtime token / literal — and legal for THIS
  // field. The shapes are told apart FIRST (`default-value-shape.ts`, the
  // engine's own discrimination order): running the value contract over the
  // whole key would judge a token's spelling as data, which is right only by
  // accident. Then each branch gets its own verdict:
  //   envelope → structural acceptance ONLY (a CEL result type is unknowable
  //              at parse time; a wrong one is an ADR-0032 runtime concern);
  //   token    → the per-token × per-type table (`defaultValueTokenIssue`);
  //   literal  → the field's own stored value contract, through the SAME
  //              shared core the #6970 action-param gate runs.
  //
  // Presence is the ENGINE's rule (`applyFieldDefaults`): `null`/`undefined`
  // mean "no default", while `''` is a real default — deliberately NOT the
  // action-param rule, whose dispatcher treats blank as absent.
  const dv = field.defaultValue;
  if (dv == null) return;
  const dvText = JSON.stringify(dv) ?? String(dv);
  const shape = discriminateDefaultValueShape(dv);
  if (shape === 'expression') return;
  if (shape === 'token') {
    const message = defaultValueTokenIssue(
      { type: field.type, multiple: field.multiple, options: field.options, name: field.name, reference: field.reference },
      dv,
    );
    if (message !== null) {
      ctx.addIssue({ code: 'custom', path: ['defaultValue'], message });
    }
    return;
  }
  const verdict = checkLiteralDefaultValue(
    { type: field.type, multiple: field.multiple, options: field.options },
    dv,
  );
  if (!verdict.ok) {
    const suggestion = suggestDefaultValueToken(dv);
    const suggestionText = suggestion === undefined
      ? ''
      : ` Did you mean the runtime token \`${suggestion}\`? Near-miss spellings are never accepted as tokens `
        + '(a genuinely-intended literal must stay storable) — write the exact token, or a valid literal.';
    ctx.addIssue({
      code: 'custom',
      path: ['defaultValue'],
      message:
        `Field "${field.name ?? '<unnamed>'}" (${field.type}): the default ${dvText} cannot satisfy this `
        + `field's own stored value contract — ${verdict.detail ?? 'invalid value'}. The engine stores a `
        + 'literal default VERBATIM at insert (applyFieldDefaults), so this would seed data the field type '
        + "cannot hold, surfacing far from the cause. Write the default in the field's stored value shape, "
        + 'or use one of the other legal shapes: a runtime token (`NOW()` on `datetime`/`date`/`time`; '
        + "`current_user` on `user` or `lookup` with `reference: 'sys_user'`) or a CEL Expression envelope "
        + `({ dialect: 'cel', source: '…' }).${suggestionText}`,
    });
  }
  }).overwrite((field) => {
    // The TYPE-CONDITIONAL defaults of this schema — relocated key-level
    // `.default()`s, applied AFTER the checks above. `.overwrite()` rather
    // than `.transform()` per the measured #6926 precedent
    // (view.zod.ts `foldFormGroupsIntoSections`): it keeps this
    // schema a `ZodObject` (a pipe has no `.extend` and answers shape
    // introspection with an empty set), and checks run in attachment order, so
    // the superRefine above always sees the pre-materialized value. Each key
    // is re-inserted at its SHAPE position (Zod emits parse output in shape
    // order), so output is byte-identical to the key-level `.default()` era
    // wherever the value is unchanged. The one accepted cost, same as the
    // #6926 precedent's: the INFERRED output type declares the key optional
    // (`deleteBehavior?`, `unique?`) even though a parsed field carries it
    // (ADR-0122 forbids hand-narrowing the inferred type); the runtime
    // contract is the enforced one.
    const patch: Record<string, unknown> = {};

    // [#13894] `unique` — the relocated `.default(false)`, made type-aware
    // (maintainer ruling 2026-08-31 on hotcrm#1301: an auto-number is a
    // business identifier, so the platform makes it unique per organization
    // by default, the `case_number` template; explicit `unique: false` is the
    // opt-out). A key-level `.default()` can neither see `type` nor tell an
    // omitted key from an authored `false`, which is the one distinction the
    // opt-out rests on — so the key is `.optional()` on the shape and
    // materialized here: `autonumber` ⇒ `'organization'`, every other type ⇒
    // `false`, byte-identical to before. An authored value of any accepted
    // spelling is returned verbatim. Idempotent by construction (#9689 class):
    // `'organization'` is itself an accepted authored spelling, so
    // `parse(parse(x))` is stable, and the drivers — which read the parsed
    // `unique` value-only (`isUniqueScopeDeclared(field.unique)`) — see a
    // declared scope where the author wrote none.
    if (field.unique === undefined) {
      patch.unique = field.type === 'autonumber' ? 'organization' : false;
    }

    // #9689 — the relocated `.default('set_null')`, materialized only on the
    // reference types that still carry it (`lookup` / `tree`) — see the two
    // rulings below for why `master_detail` and every non-reference type omit
    // it instead. An AUTHORED `deleteBehavior` on any type is returned verbatim.
    //
    // #9689 (maintainer ruling 2026-08-24, idempotent materialization —
    // 「四维分析一致的，接手你的建议。」): NEVER materialize a default the
    // schema itself would refuse as authored. The superRefine above rejects an
    // AUTHORED `set_null` on a `master_detail`, and the two spellings are
    // indistinguishable to any later parse BY DESIGN — so baking `set_null`
    // onto a bare `master_detail` made parse output self-rejecting on
    // re-parse, and `ObjectSchema.create()` → `defineStack` re-parses on the
    // MAINLINE app-build path (measured: 4 bare `master_detail` fields red the
    // showcase build; `parse(parse(x))` threw for accepted x). A bare
    // `master_detail` therefore parses to output that OMITS `deleteBehavior`:
    // the engine treats absent exactly as it treated the baked `set_null`
    // (both resolve to `cascade` — measured in the #9689 exhaustion matrix,
    // pinned in `engine-cascade-delete.test.ts`), and built artifacts stop
    // carrying a value the schema itself refuses. Every other type keeps
    // byte-identity. (The #7918 currency `precision` twin of this landmine,
    // #11423, went away with that key in #19992 — nothing left to materialize.)
    //
    // #9784 — materialize the default ONLY on reference types. `deleteBehavior`
    // has no meaning on a non-reference field: the engine's
    // `cascadeDeleteRelations` reaches the key only on `master_detail`,
    // `lookup` and `tree` fields carrying a `reference`
    // (`packages/objectql/src/engine.ts`: the family predicate
    // `statesDeleteSemantics` + the carrier guard; a `tree` with no
    // `reference` carries its own object's name once the object's parse or the
    // engine's object registry has written it, #23065),
    // so on a `text`/`datetime`/`number` field the materialized value was
    // inert by construction — yet it shipped in every built app artifact,
    // where a default materialized at parse becomes an EXPLICIT declaration
    // downstream (the #4447 shadowing mechanism), and where an AI author
    // reading the artifact reasonably concludes the key is meaningful there
    // (ADR-0033 direction). Non-reference fields therefore parse to output
    // that OMITS the key. The accept-set is untouched: an AUTHORED
    // `deleteBehavior` on any type still parses exactly as before (the
    // `=== undefined` guard), so stored artifacts from the materializing era
    // stay legal. `tree` (hierarchical reference) keeps materializing with
    // `lookup`: it is in the relational family, where the key states delete
    // semantics, and the delete walk reads it there (#22957). `user` is
    // stored identically to `lookup` but takes the non-reference side: it
    // joins the delete walk only when its author DECLARES a `deleteBehavior`
    // (#29253, `statesDeleteSemantics`), so a materialized value here would be
    // a delete outcome nobody chose. A bare `user` field therefore parses with
    // no key and keeps the deleted user's id; an authored value round-trips
    // and takes effect.
    if (field.deleteBehavior === undefined && (field.type === 'lookup' || field.type === 'tree')) {
      patch.deleteBehavior = 'set_null';
    }

    if (Object.keys(patch).length === 0) return field;
    const withDefault: Record<string, unknown> = { ...field, ...patch };
    const out: Record<string, unknown> = {};
    for (const key of shapeOrder) {
      if (key in withDefault) out[key] = withDefault[key];
    }
    // A strict object emits no unknown keys; this tail loop is belt-and-braces
    // so a future passthrough key could never be silently dropped here.
    for (const key of Object.keys(withDefault)) {
      if (!(key in out)) out[key] = withDefault[key];
    }
    return out as typeof field;
  });
});

/**
 * Author-facing shape of a field — what `FieldSchema.parse(...)` accepts. Since
 * protocol 17 (#3855) it no longer carries the removed `conditionalRequired`
 * alias — the key is tombstoned, so writing it is a `tsc` error at the authoring
 * site as well as a parse error. Distinct from the `FieldInput` factory-helper
 * type further down, which is `Omit<Partial<Field>, 'type'>`, and from
 * {@link FieldParsed}, which is what a parse returns.
 *
 * Spelled `FieldParseInput` until protocol 17; ADR-0122 phase 2 moved the author
 * state onto the bare name and retired that synonym.
 */
export type Field = z.input<typeof FieldSchema>;
/** Post-parse shape of {@link Field} — defaults applied, transforms run (ADR-0122). */
export type FieldParsed = z.infer<typeof FieldSchema>;
export type SelectOption = z.input<typeof SelectOptionSchema>;
/** Post-parse shape of {@link SelectOption} — defaults applied, transforms run (ADR-0122). */
export type SelectOptionParsed = z.infer<typeof SelectOptionSchema>;
/** The lifecycle category a select option declares (`SelectOption.kind`, #23809). */
export type SelectOptionKind = NonNullable<SelectOptionParsed['kind']>;
/** One authored `inlineColumns` entry (#9227) — the strict, name-keyed inline grid column. */
export type InlineGridColumn = z.input<typeof InlineGridColumnSchema>;
/** Post-parse shape of {@link InlineGridColumn} — bare-string CEL predicates normalized to Expression envelopes (ADR-0122). */
export type InlineGridColumnParsed = z.infer<typeof InlineGridColumnSchema>;
export type LocationCoordinates = z.input<typeof LocationCoordinatesSchema>;
export type Address = z.input<typeof AddressSchema>;
export type CurrencyConfig = z.input<typeof CurrencyConfigSchema>;
/** Post-parse shape of {@link CurrencyConfig} — defaults applied, transforms run (ADR-0122). */
export type CurrencyConfigParsed = z.infer<typeof CurrencyConfigSchema>;

/**
 * Field Factory Helper
 */
export type FieldInput = Omit<Partial<Field>, 'type'>;

/**
 * The `Field.user()` config: {@link FieldInput} with `reference` narrowed to
 * the one value a `user` field can carry. A `user` field's target is a constant
 * of the type (`IMPLICIT_REFERENCE_TARGETS`, `field-value.zod.ts`), and
 * `FieldSchema` refuses any other name (#24952), so the key has nothing to say.
 */
type UserFieldInput = Omit<FieldInput, 'reference'> & {
  /**
   * @deprecated A `user` field always targets `sys_user`; omit this key. To
   * link another object, use `Field.lookup(reference, …)`.
   */
  reference?: 'sys_user';
};

/** `Field.select` with inline options — the array or `{ options }` forms. */
function selectWithOptions(optionsOrConfig: Array<SelectOption | string> | Omit<FieldInput, 'options'> & { options: Array<SelectOption | string> }, config?: FieldInput) {
  // The shorthand's whole transform: lower-case, and whitespace runs → `_`.
  // Every other character stays as written, so a string that is no system
  // identifier (`'no-overlay'`, `'v2-beta'`) reaches `SelectOptionSchema.value`
  // and is refused there, by the same rule an explicit `{ value: 'no-overlay' }`
  // meets — never rewritten into a value the author did not write (#25013).
  const toSnakeCase = (str: string): string => str.toLowerCase().replace(/\s+/g, '_');

  // Support both old and new signatures:
  // Old: Field.select(['a', 'b'], { label: 'X' })
  // New: Field.select({ options: [{label: 'A', value: 'a'}], label: 'X' })
  let options: SelectOption[];
  let finalConfig: FieldInput;
  
  if (Array.isArray(optionsOrConfig)) {
    // Old signature: array as first param
    options = optionsOrConfig.map(o => 
      typeof o === 'string' 
        ? { label: o, value: toSnakeCase(o) }  // Auto-convert string to snake_case
        : { ...o, value: o.value.toLowerCase() }  // Ensure value is lowercase
    );
    finalConfig = config || {};
  } else {
    // New signature: config object with options
    options = (optionsOrConfig.options || []).map(o => 
      typeof o === 'string' 
        ? { label: o, value: toSnakeCase(o) }  // Auto-convert string to snake_case
        : { ...o, value: o.value.toLowerCase() }  // Ensure value is lowercase
    );
    // Remove options from config to avoid confusion
    const { options: _, ...restConfig } = optionsOrConfig;
    finalConfig = restConfig;
  }
  
  return { type: 'select', options, ...finalConfig } as const;
}

/**
 * `Field.select` bound to a shared picklist — no `options` of its own: the
 * picklist supplies them, and `FieldSchema` refuses the two together.
 */
function selectFromPicklist<const C extends FieldInput & { picklist: string; options?: undefined }>(config: C) {
  return { type: 'select', ...config } as const;
}

export const Field = {
  text: (config: FieldInput = {}) => ({ type: 'text', ...config } as const),
  textarea: (config: FieldInput = {}) => ({ type: 'textarea', ...config } as const),
  number: (config: FieldInput = {}) => ({ type: 'number', ...config } as const),
  boolean: (config: FieldInput = {}) => ({ type: 'boolean', ...config } as const),
  date: (config: FieldInput = {}) => ({ type: 'date', ...config } as const),
  datetime: (config: FieldInput = {}) => ({ type: 'datetime', ...config } as const),
  time: (config: FieldInput = {}) => ({ type: 'time', ...config } as const),
  currency: (config: FieldInput = {}) => ({ type: 'currency', ...config } as const),
  percent: (config: FieldInput = {}) => ({ type: 'percent', ...config } as const),
  /**
   * A URL. A bare domain is accepted and stored with `https://`
   * (`acme.example` → `https://acme.example`) — `normalizeUrlFieldValue`.
   */
  url: (config: FieldInput = {}) => ({ type: 'url', ...config } as const),
  email: (config: FieldInput = {}) => ({ type: 'email', ...config } as const),
  phone: (config: FieldInput = {}) => ({ type: 'phone', ...config } as const),
  image: (config: FieldInput = {}) => ({ type: 'image', ...config } as const),
  file: (config: FieldInput = {}) => ({ type: 'file', ...config } as const),
  avatar: (config: FieldInput = {}) => ({ type: 'avatar', ...config } as const),
  formula: (config: FieldInput = {}) => ({ type: 'formula', ...config } as const),
  summary: (config: FieldInput = {}) => ({ type: 'summary', ...config } as const),
  /**
   * Auto-number — a record number the RUNTIME issues from its sequence.
   *
   * The builder injects `readonly: true` (#5628). `readonly` is a TWO-part
   * contract (see `FieldSchema.readonly`): "never editable in forms" AND
   * server-enforced on both write paths. #5503 closed the server half for
   * `autonumber` by type ({@link RUNTIME_OWNED_FIELD_TYPES}), but the FORM half
   * is keyed on the flag — so without it a renderer drew an editable "record
   * number" box whose value the server was already guaranteed to discard: the
   * user types a number, the create succeeds, and the record comes back
   * carrying a different one. Declaring the flag the builder's output already
   * behaves like is the shortest "declared = enforced" path.
   *
   * The injection is UNCONDITIONAL — it is applied after `config`, so it cannot
   * be spread away — and `readonly: false` is a compile error at the authoring
   * site rather than a silent coercion: an autonumber field is runtime-owned by
   * construction, so "editable record number" is not a state the author can
   * ask for. Restating `readonly: true` is allowed (it is merely redundant).
   * A hand-written `{ type: 'autonumber' }` literal is unaffected — it is
   * covered by the by-TYPE server enforcement, which never depended on the flag.
   */
  autonumber: (config: FieldInput & { readonly?: true } = {}) =>
    ({ type: 'autonumber', ...config, readonly: true } as const),
  markdown: (config: FieldInput = {}) => ({ type: 'markdown', ...config } as const),
  html: (config: FieldInput = {}) => ({ type: 'html', ...config } as const),
  password: (config: FieldInput = {}) => ({ type: 'password', ...config } as const),
  /**
   * Secret field — reversible encrypted-at-rest value (DB password, API key,
   * token). Encrypted on write to `sys_secret` via the registered
   * ICryptoProvider; only an opaque ref is persisted on the row; masked on
   * read. Distinct from `password` (one-way hash, owned by the auth subsystem).
   */
  secret: (config: FieldInput = {}) => ({ type: 'secret', ...config } as const),
  
  /**
   * Select field helper with backward-compatible API
   * 
   * Automatically converts option values to lowercase to enforce naming conventions.
   * 
   * @example Old API (array first) - auto-converts to lowercase
   * Field.select(['High', 'Low'], { label: 'Priority' })
   * // Results in: [{ label: 'High', value: 'high' }, { label: 'Low', value: 'low' }]
   * 
   * @example New API (config object) - enforces lowercase
   * Field.select({ options: [{label: 'High', value: 'high'}], label: 'Priority' })
   * 
   * @example Multi-word values - converts to snake_case
   * Field.select(['In Progress', 'Closed Won'], { label: 'Status' })
   * // Results in: [{ label: 'In Progress', value: 'in_progress' }, { label: 'Closed Won', value: 'closed_won' }]
   *
   * Lower-casing and whitespace → `_` are the shorthand's only transforms; any
   * other character is kept, so `Field.select(['no-overlay'])` yields the value
   * `no-overlay`, which `SelectOptionSchema.value` refuses (a system identifier
   * holds letters, digits, `_` and `.`). Write such an option explicitly:
   * `{ label: 'no-overlay', value: 'no_overlay' }`.
   *
   * @example Shared picklist — the options come from the named `picklist` item
   * Field.select({ picklist: 'industry', label: 'Industry' })
   * // Results in: { type: 'select', picklist: 'industry', label: 'Industry' } — no `options`
   */
  select: ((optionsOrConfig: unknown, config?: FieldInput) =>
    !Array.isArray(optionsOrConfig)
      && typeof (optionsOrConfig as { picklist?: unknown }).picklist === 'string'
      && (optionsOrConfig as { options?: unknown }).options === undefined
      ? selectFromPicklist(optionsOrConfig as FieldInput & { picklist: string; options?: undefined })
      : selectWithOptions(optionsOrConfig as Parameters<typeof selectWithOptions>[0], config)
  ) as typeof selectWithOptions & typeof selectFromPicklist,

  
  /**
   * Lookup — a reference to another object's record.
   *
   * Generic over `config` (with a `const` type parameter) so literal values
   * SURVIVE into the returned field definition. A plain `config: FieldInput`
   * widens `multiple: true` to `boolean`, which erases exactly the fact
   * `defineSeed` needs to know: a `multiple: true` lookup is seeded from an
   * ARRAY of natural keys, a single-value one from a lone string
   * (framework#3911). Widening is purely a type-level change — the returned
   * object is identical at runtime.
   */
  lookup: <const C extends FieldInput>(
    reference: string,
    config: C = {} as C,
  ): FieldInput & C & { readonly type: 'lookup'; readonly reference: string } => ({
    type: 'lookup',
    reference,
    ...config,
  } as FieldInput & C & { readonly type: 'lookup'; readonly reference: string }),
  
  masterDetail: (reference: string, config: FieldInput = {}) => ({
    type: 'master_detail',
    reference,
    ...config
  } as const),

  /**
   * User field — a person picker. Semantic specialization of `lookup` with the
   * target fixed to the `sys_user` system object: stored identically (FK string
   * column → sys_user.id; `multiple: true` ⇒ JSON array) and resolved via the same
   * $expand machinery. The distinct `user` type drives the Studio/AI field palette,
   * the user-search picker, and `current_user` defaults — without re-implementing
   * lookup storage.
   *
   * @example Single assignee
   * Field.user({ label: 'Assignee' })
   * @example Collaborators / watchers (multi)
   * Field.user({ label: 'Watchers', multiple: true })
   * @example Auto-fill the acting user on create
   * Field.user({ label: 'Reporter', defaultValue: 'current_user' })
   *
   * [#24952] `config.reference` is deprecated and typed `'sys_user'`: a
   * `user` field naming any other object is refused by `FieldSchema`, and a
   * link to another object is `Field.lookup(reference, …)`. `reference` is
   * written AFTER the spread, so even an untyped caller's foreign value never
   * reaches the output — the parse would refuse it anyway. It keeps its second
   * position (re-assigning an existing key does not move it), so the output's
   * key order is what it always was.
   */
  user: (config: UserFieldInput = {}) => {
    const field = { type: 'user', reference: 'sys_user', ...config } as const;
    return { ...field, reference: 'sys_user' } as const;
  },

  // Enhanced Field Type Helpers
  location: (config: FieldInput = {}) => ({ 
    type: 'location', 
    ...config 
  } as const),
  
  address: (config: FieldInput = {}) => ({ 
    type: 'address', 
    ...config 
  } as const),
  
  richtext: (config: FieldInput = {}) => ({ 
    type: 'richtext', 
    ...config 
  } as const),
  
  code: (language?: string, config: FieldInput = {}) => ({ 
    type: 'code', 
    language,
    ...config 
  } as const),
  
  color: (config: FieldInput = {}) => ({ 
    type: 'color', 
    ...config 
  } as const),
  
  rating: (max: number = 5, config: FieldInput = {}) => ({
    type: 'rating',
    max,
    ...config
  } as const),
  
  signature: (config: FieldInput = {}) => ({ 
    type: 'signature', 
    ...config 
  } as const),
  
  slider: (config: FieldInput = {}) => ({ 
    type: 'slider', 
    ...config 
  } as const),
  
  qrcode: (config: FieldInput = {}) => ({ 
    type: 'qrcode', 
    ...config 
  } as const),
  
  json: (config: FieldInput = {}) => ({ 
    type: 'json', 
    ...config 
  } as const),
  
  vector: (dimensions: number, config: FieldInput = {}) => ({
    type: 'vector',
    dimensions,
    ...config
  } as const),
};
