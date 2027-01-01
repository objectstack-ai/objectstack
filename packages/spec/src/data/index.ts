// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

export * from './query.zod';
export * from './filter.zod';
// The comparand-type door (#7872) — the accepted literal comparand set
// (`string | number | bigint | boolean | null | Date`, the measured superset
// of #7956's divergence matrix), the walk `parseFilterAST` and the engine's
// lowering seam enforce it with, and the sentence the SQL family's refusals
// quote instead of hand-copying. Everything outside the set is refused with
// the `INVALID_FILTER` / 400 envelope at the compile face, so the two drivers
// that carry no comparand-type policy of their own inherit one answer instead
// of crashing (memory × BigInt) or letting the BSON encoder edit the query
// (mongo × undefined → match-all). Why the rule lives at this face rather than
// in each driver is argued in `./filter-comparand-type`.
export * from './filter-comparand-type';
// The comparand-SHAPE door (#5869, moved here by #9228) — the one
// implementation of "a list operator takes a list" (`$in` / `$nin` need an
// array, `$between` needs a [min, max] pair). It ran only at the engine's
// lowering seam, so a caller that compiled a filter with `parseFilterAST` and
// handed it straight to a driver met no gate; `@objectstack/objectql`'s
// `assertListComparandShapes` now delegates here and `parseFilterAST` enforces
// it for every direct driver caller too.
export * from './filter-comparand-shape';
// Which field operators declare a LIST comparand (`$in`, `$nin`, `$between`),
// as a predicate over the split both faces above read, for a consumer that
// judges a comparand by its operator without running a face. The two sets
// themselves stay module-private (the module says why).
export { isListComparandOperator } from './filter-comparand-operators';
// Canonical conformance cases for the filter logical combinators — the shared
// standard the five independent FilterCondition backends are each checked
// against, so they cannot drift apart again (#3774; the fifth — MongoDB's
// `translateFilter` — was enrolled by #4405).
export * from './filter-logic-conformance';
// The boolean identity reduction those cases pin (#5659) — `$and: []` is TRUE,
// `$or: []` is FALSE, `{}` is a TRUE disjunct, `$not: {}` is FALSE. One
// implementation, consumed by driver-sql, driver-mongodb, driver-memory and the
// flow linter, so the scan and the compilers cannot answer with two different
// predicates. Deliberately a sibling of the case table rather than a member of
// it: the table is data every backend is checked against, this is the shared
// answer three of them now compute WITH.
export * from './filter-verdict';
// [#8220, A of #7929] Filter-subtree provenance — the mark the two read-scope
// merge boundaries stamp on each side of `{ $and: [authorWhere, scope] }`, so
// the SQL family's cross-field refusal can restore the author's full
// diagnostic without re-disclosing policy. Fail direction is CLOSED by
// declaration: unmarked or ambiguous withholds, exactly like `'policy'`.
export * from './filter-subtree-provenance';
// [ADR-0139 D1] `ReadableIds` — the one branded comparand value meaning "the
// ids of object X this caller may read", placed as the comparand of `$in`. No
// operator, so no request can spell it; its brand is a `Symbol.for` key on the
// provenance mark's device, so a copy that crossed JSON or a structured clone
// arrives unbranded and the comparand-shape door refuses it as a non-list.
// [ADR-0139 D2] Beside it, the two things the engine's composition reads: the
// RLS deny sentinel (`RLS_DENY_FILTER`, recognised by identity, D2 step 2) and
// the composed leaf `{ object, scope }` (`ReadableIds.compose`,
// `isComposedReadableIds`, D2 step 3).
export * from './readable-ids';
// [ADR-0139 D3] Canonical conformance cases for the composed `ReadableIds` leaf
// — the per-driver case-set a driver compiles (measured) or refuses (recorded).
export * from './readable-ids-conformance';
// [ADR-0155 D1] `SharedRecordIds` — the branded comparand value meaning "the
// ids of object X's records that sys_record_share grants to user U", every
// level (the read form) or the levels it names (the write form). Its own brand
// on ADR-0139 D1's device; no operator, so no request can spell it. Nothing
// writes it until plugin-sharing's switch (ADR-0155 plan step 6).
export * from './shared-record-ids';
// [ADR-0170 D3] `UnitSharedRecordIds` — the second leaf over sys_record_share:
// "the ids of object X's records it grants to one of these business units", by
// one type of unit row. Its own brand; it carries the person the units were read
// for, which the engine seam checks. Nothing writes it yet.
export * from './unit-shared-record-ids';
// [ADR-0155 D4] What the fixed-read leaves share, built once: the fixed inner
// read's description, and the brand dispatch the comparand door's
// `admitFixedReadLeaves` option reads.
export * from './fixed-read-leaf';
// [ADR-0155 D4] One conformance case-set for the fixed-read leaves, a set of
// cases per leaf: what an evaluator answers, and what the engine seam admits.
export * from './fixed-read-leaf-conformance';
// [#8371] The FILTER axis' dotted-path verdict — ONE head-type classification
// consumed by both doors (metadata-protocol's ingress gate and objectql's
// engine seam), so the two cannot drift into answering one spelling two ways.
// Relation / virtual / scalar heads are refused; structured-JSON heads are
// DELIBERATELY unjudged (the ruled carve-out — live on two of three backends).
export * from './filter-dotted-head';
// Canonical conformance cases for the filter TEXT operators — case folding
// (ASCII-only, #4706 Q1), literal comparands (no LIKE wildcards, no regex
// metacharacters), and the refusal of the retired `$regex`/`$options`. A
// sibling of the logic table rather than rows inside it: those two axes are
// explicitly out of that table's scope, and this one needs an `expectRejection`
// discriminant it deliberately never grew (#5701).
export * from './filter-text-conformance';
// [#18113] The text-comparand door those rows declare — the predicate for the
// two REJECTION rows the case-insensitive contains operator carries (a
// non-string comparand, the empty string) and the reason text they are
// refused with, published once by the owner of the rule (objectui#9048
// ruling D). The reason is the CONTRACT half only: no leading capital, no
// trailing period, and no envelope — each face seats it in its own
// (excludes-and-logs, or throws INVALID_FILTER). A sibling of the case table
// rather than rows inside it, and named like `filter-comparand-type` for the
// same reason: this is a door consumers CALL, not data they are checked
// against.
export * from './filter-text-comparand';
// Canonical conformance cases for the comparand-type door (#7872) — each of
// the six accepted types compiles on every driver path, and each refused type
// gets the loud INVALID_FILTER refusal at the door, the two worst measured
// cells (mongo × undefined silent-edit, memory × BigInt crash) included. A
// sibling of the text table for the same reason that table is a sibling of the
// logic table: comparand TYPE is its own axis, out of both of their scopes.
export * from './filter-comparand-type-conformance';
// [#15661] The text-operator DECLARED-TYPE door — the contract half of the
// C-deny ruling: a `$contains`-family operator over a field whose declared
// type can never store a string (the six existing numeric / boolean /
// temporal / structured-JSON classes, by reference) is refused at the engine's
// field-aware seam with INVALID_FILTER 400; string-valued classes pass;
// `formula` is judged by its declared returnType or deferred — a contract
// answer no consumer currently reaches, because the earlier #8296 door refuses
// every formula filter with INVALID_FIELD 400 first (see the module). Named for the
// door it declares, like `filter-comparand-type`, not as a driver case-set:
// drivers sit beneath this door and keep answering FILTER_TEXT_CASES' row.
export * from './filter-text-operator-declared-type';
// Which filter operator fits which declared field type: one row per
// declared-type door that judges an operator class (today the text-operator
// door above, by reference), read through `filterOperatorFieldTypeFit` by every
// door that reports a filter a type change leaves unfit.
export * from './filter-operator-field-type-fit';
// [#20311] The `$empty` expansion — the ruled per-type 「is empty」 table read
// off a field DEFINITION (text-like, multi-value, null only) plus the
// value-level predicate for the faces with no declaration. The operator is
// declared in filter.zod.ts and STAGED out of FILTER_OPERATORS; this module is
// what each compile surface calls when it gains its arm.
export * from './filter-empty-operator';
// [#20347] The cross-field COMPARISON CLASS — which two declared columns a
// field-to-field comparison (`{ a: { $eq: { $field: 'b' } } }` and its five
// sibling operators) may put on either side: six classes over the existing
// value-class sets, three families with none (a list or an object, the file
// family, formula), and a pure verdict over two declared types. Lifted case
// for case from driver-sql's #5222 boundary so every judge — the authoring
// door, driver-sql, the write check — reads one definition.
export * from './filter-cross-field-comparison-class';
// [#20336] The NUMBER-comparand declared-type door — the contract half of the
// triage direction: a non-numeric STRING compared against a field whose
// declared type is numeric (`NUMERIC_VALUE_TYPES`, by reference; `formula` by
// its returnType) is refused at the engine's field-aware seam with
// INVALID_FILTER 400, and a numeric one is narrowed to its number. Also the
// platform's one numeric grammar for a string (a JSON number literal, finite),
// which the record validator's number arm reads on the write side. The engine
// door is its own card; this module is the contract only.
export * from './filter-number-comparand-declared-type';
// [#21333] The BOOLEAN twin of the door above — the contract half of the
// triage ruling: a comparand against a declared boolean field accepts true /
// false, 1 / 0, "1" / "0" and "true" / "false" (the record validator's
// write-side set), each narrowed to its boolean at the engine's field-aware
// seam, and any other string is refused with INVALID_FILTER 400. The engine
// door is objectql's; this module is the contract only.
export * from './filter-boolean-comparand-declared-type';
// [#29486] The STRING-STORED twin of the two doors above — the contract half of
// the maintainer's ruling: a number or boolean comparand against a declared
// text- or option-family field is narrowed to String(value), the form the write
// door stores, at the engine's field-aware seam. It never refuses. The engine
// arm is objectql's; this module is the contract only.
export * from './filter-string-stored-comparand-declared-type';
export * from './temporal-conformance';
// Canonical conformance cases for deterministic paged reads — the standard
// every driver's `find()` is held to whenever `limit`/`offset` slice the result
// set, so neither a sort key that fails to identify a row (#3106) nor the
// absence of one altogether (#4363) can let pages overlap or skip.
export * from './pagination-conformance';
// Canonical conformance cases for the AGGREGATE vocabulary — the values each
// declared `AggregationFunction` must produce over one fixture. Created with
// `count_distinct`'s SQL lowering (#6409), whose emitted shape
// (`count(distinct x)`) is the first in the vocabulary that two faces of one
// driver can get wrong in ways only a row-result comparison sees.
export * from './aggregation-conformance';
// Canonical conformance cases for value storage ROUND-TRIP (#12393) — "what you
// wrote is what you read back", asserted on type as well as value, plus the
// injectivity pairs a per-value check cannot see. The census's nine other
// case-sets are all about WHICH ROWS come back; this is the one about what the
// values in them are, and its absence is why that family (commit 4045b954d, #11535,
// #11782, #10995) kept arriving one card at a time.
export * from './value-roundtrip-conformance';
// Canonical conformance cases for NULL-distinct `unique` (#29377) — two rows
// whose unique key holds a NULL (`null` or absent) in any key part both land,
// while `''` and equal non-null values still collide. driver-mongodb's sparse
// index refused the second `null` until #29339 while every census cell stayed
// green: no case-set asked the question.
export * from './unique-null-distinct-conformance';
export * from './date-macros.zod';
// Dashboard date-range preset names (#4614 single source, re-homed by #8793) —
// declared for the dashboard date-filter positions, REFUSED as bare ordering
// comparands by filter.zod.ts and @objectstack/lint's filter-preset-comparand
// rule (#8690 C half). `ui/dashboard.zod.ts` re-exports the vocabulary.
export * from './date-range-presets';
export * from './calendar-day';
// [ADR-0157 D11, open point 3] The wall-clock → instant primitive (the one
// daylight-saving rule), below `@objectstack/formula` so the working-calendar
// arithmetic there and every other reader convert through one rule;
// `@objectstack/core` re-exports it. Beside it, the working calendar's codes,
// column names and resolved-calendar types (the arithmetic is formula's).
export * from './wall-clock';
// [ADR-0053 D-D1 item 17] Where a calendar day starts in a reference timezone,
// beside the filter lowering that anchors a bare day with it;
// `@objectstack/core` re-exports it.
export * from './day-start';
// The canonical date-bucket keys and the calendar span of each, on the two
// modules above; `@objectstack/core` re-exports them.
export * from './date-bucket';
export * from './work-calendar';
// [ADR-0053 D-D1, amended 2026-09-30 — #5930] The shared `FilterCondition →
// FilterCondition` lowering the seams run once, after the comparand doors and
// after filter-token resolution: the `$between` split, the whole-day upper
// bound in the calendar-string domain, and the NULL-polarity guards. Beside
// `calendar-day` because what a bare day denotes as a bound is protocol, and
// on this subpath only — never the package root entry (the ruling's D3).
export * from './filter-lowering';
// Session-scoped filter placeholders ({current_user_id} / {current_org_id}) —
// the sibling vocabulary to date macros. Presentation scope only; RLS is the
// enforcement boundary. See context-tokens.zod.ts.
export * from './context-tokens.zod';
// `defaultValue` runtime tokens (`NOW()`, `current_user`) — the reserved string
// sentinels that are instructions, not literals. Declared once so the engine's
// insert-time default resolution and every driver's DDL agree on which
// `defaultValue`s may become a physical column DEFAULT (#4560).
export * from './default-value-tokens';
// The shape discriminator over that vocabulary (#7127): literal vs runtime
// token vs Expression envelope, plus the shared literal-vs-value-contract
// check both `defaultValue` authoring gates run (FieldSchema + ActionParam).
export * from './default-value-shape';
export * from './object.zod';
// [#35985] The object colour palette, named once so a renderer draws exactly
// the names the spec accepts. The `icon` / `color` leaves stay unexported.
export { OBJECT_COLORS, type ObjectColor } from './object-colors';
// [#36366] The action layout per scope: the pinned limit, the scopes and their built-ins.
export {
  OBJECT_ACTION_LAYOUT_PINNED_LIMIT,
  OBJECT_ACTION_LAYOUT_SCOPES,
  OBJECT_ACTION_LAYOUT_BUILTINS,
  type ObjectActionLayoutScope,
} from './object-action-layout-vocabulary';
export { type ObjectActionLayout, type ObjectActionLayoutArm } from './object-action-layout';
// API-method derivation — the single source of truth turning an object's
// `enable.apiMethods` whitelist into its effective operation set (#3391).
export * from './api-derivation';
// The managed-object `apiMethods` ⊆ affordances predicate — one table read by
// objectql's registration-time strip AND @objectstack/lint's authoring gate,
// so the two can never drift apart (#7521).
export * from './managed-api-affordance';
export * from './field.zod';
// [ADR-0146 D10] The customer extension rules on a base object's fields: the
// `__c` reservation and the base-field display-property whitelist.
export * from './field-customization';
// [ADR-0168 D3.1] What a stored default visibility says: who reads, who changes.
export * from './default-visibility';
// [ADR-0144 Open item 3] The CLDR fraction digits per currency — the checked-in
// CLDR snapshot whose key set is the `iso_4217_currency` value domain. Its
// digit counts are CLDR's, which differ from ISO 4217's minor units for some
// codes (IQD 0 vs 3; HUF, COP, IDR, PKR 0 vs 2). Exported for its first digit
// reader: objectql's write-time home projection rounds a home amount to the
// home currency's CLDR fraction digits with it, from this one table rather
// than a second copy or a runtime `Intl` probe.
export * from './currency-fraction-digits';
// [ADR-0158 U1, U2; Open item 1] The standard unit table: the closed set of
// UN/ECE Recommendation 20 codes with each one's dimension and its ratio to the
// dimension's base unit, kept apart from the value-domain vocabulary the way
// the CLDR digits table is, and the organization unit code namespace (U3).
export * from './standard-units';
// The credential read mask (ADR-0100) — the ONE string a masked read serves, in
// place of the two byte-identical literals objectql and service-settings each
// declared until #7572. Both now import this one, so the mask a console sees on
// the encrypted-FIELD path cannot desynchronise from the mask it sees on the
// settings REST path.
export * from './secret-mask';
// Which field types are masked on read (ADR-0100) — one per-type rule table,
// `managedBy` exemption included, read through one predicate (#20141). objectql's
// `collectMaskedReadFields` and `ObjectSchema.create()`'s password warning derive
// from it; objectui keeps its interim `MASKED_FIELD_TYPES` copy until its own
// re-bind card lands, and derives from it after that.
export * from './masked-field-types';
// Whether a changed field's old → new values show on the activity timeline, and
// the no-line types that are off by default (#36290, #36482): one predicate for
// plugin-audit's writer and the metadata form's "follow the default" choice.
export * from './field-history-default';
// The plain-text face of a markdown / html / richtext value (#40112, #40138): one
// reading for plugin-audit's activity summary writer and objectui's change line.
export * from './field-plain-text';
// The marks and the words of a comment (#44020): one reading for the Console's
// comment and for the notice plugin-audit writes about it.
export * from './comment-text';
// The unknown-authoring-key lint's CORE — comparator, finding shape, curated
// guidance tables (#3786). Kept frontend-safe: the stack WALKER that imports
// every schema lives in kernel/metadata-authoring-lint.ts, so this subpath's
// bundles don't inherit the whole schema universe.
export * from './authoring-key-lint';
// Field runtime value-shape contract (ADR-0104 D1)
export * from './field-value.zod';
// Zod-free readings of field value shapes (#40029), served on `./browser-safe` too.
export * from './field-value-shapes';
// Zod-free list of `FieldSchema`'s declared keys (#40029), pinned to its shape.
export * from './field-declared-keys';
// Import-coercion vocabulary (#4173): the boolean/reference token tables the
// server's /import coercion and objectui's Import Wizard preview both check.
export * from './import-coercion';
export * from './autonumber-format';
// The `url` field's bare-domain rule (`acme.example` → `https://acme.example`),
// one rule for the server's write doors and the Console's `UrlField`.
export * from './url-value';
// The shape of a `phone` field's value, one pattern for the server and the forms.
export * from './phone-value';
// The branded `$icontains` comparand `$search` writes on a `phone` field: the
// digits, compared without the signs of either spelling.
export * from './phone-digits';
export * from './validation.zod';
export * from './hook.zod';
export * from './hook-body.zod';
// What marks a script that `os push` bundled from a syncable package's `logic/`.
export * from './bundled-script';
export * from './hook-body-doors.zod';
// [#26170] A hook's refusal catalogue: the code spelling, the save-time reading
// of a body's literal throws, and the sentences the schema and the body runner
// both speak.
export * from './hook-refusal-codes';
// [ADR-0148 D5] The recycle bin's spec half: the `sys_recycle_bin` name, the
// host retention resolver hook's contract, the snapshot shape, the restore
// refusal codes, the `restored` event name and the two grant keys.
export * from './recycle-bin.zod';
// [#18163] The TYPED AUTHORING FACE of `HookContext.api` — `HookApi`,
// `HookObjectApi` and the query / count / update / delete option shapes the
// engine actually accepts. `contracts/scoped-context.ts` declares the CHECKED
// IMPLEMENTATION contract the engine's `ScopedContext` carries an `implements`
// clause against, with deliberately loose `Record<string, unknown>` bags; this
// is the other half — the same seam with the engine's own option vocabulary,
// derived from the `Engine*Options` schemas so the two cannot drift, and
// carrying NO `filter` key, so the `where`/`filter` mixing the engine refuses
// on a value disagreement is a compile error instead of a runtime throw.
export * from './hook-api';
// The app's own objects as types: the map `os generate types` extends, the row
// and write types read from it, and `ctx.api` of a body over them.
export type {
  AppAggregateQuery,
  AppCountQuery,
  AppExpandQuery,
  AppFieldName,
  AppFieldOperators,
  AppLinkName,
  AppObjectName,
  AppObjects,
  AppQuery,
  AppRecord,
  AppRecordExpanded,
  AppRecordWrite,
  AppSort,
  AppWhere,
  BodyApi,
  BodyObjectApi,
  BodyObjectName,
} from './app-objects';
export type { BatchHookContext, BatchHookEventType, BatchHookRecord, BodyContext, BodyLog, BodyMailContext, HookBodyContext, HookWriteEventType } from './body-context';
// The bulk-write hook dispatch contract (ADR-0058 Addendum II) — what a
// predicate (`multi: true`) write hands a lifecycle hook in BOTH phases: per-row
// dispatch, per-row `previous`, a batch-scoped payload, and one budget ceiling
// for before and after alike. Stated apart from `hook.zod.ts`'s shape table on
// purpose: that table describes the engine as BUILT (pinned in objectql), this
// one states the contract the engine is being brought to, with a `delivered`
// flag per event so "not yet" can never read as "yes".
export * from './bulk-write-hook-conformance';
export * from './mapping.zod';
// [#32062, ADR-0153 D1–D4] The one judgement of a mapping that names a source, asked by
// `defineStack` and by the metadata door (`@objectstack/lint`).
export * from './sourced-mapping';
export * from './picklist.zod';
export * from './data-engine.zod';
export * from './driver.zod';
export * from './driver-sql.zod';
export * from './driver-nosql.zod';

// [#25761] The one `create` / `always` vocabulary of a column's apply-on
// policy, shared by the seed dataset column (`seed.zod`) and the import
// mapping entry (`api/export.zod`), so neither door spells it twice.
export * from './column-apply-on.zod';
// [#25779] A file the package ships, written into a file field by a seed:
// `seedFile(path)`, and the bytes `os build` bundles under `Seed.files`.
export * from './seed-file.zod';
export * from './seed.zod';

// Form Layouts
export { objectForm } from './object.metadata-form';
export { fieldForm } from './field.metadata-form';
export { hookForm } from './hook.metadata-form';

// Seed Loader Protocol (Relationship Resolution & Dependency Ordering)
export * from './seed-loader.zod';

// document.zod (DocumentTemplateSchema / DocumentSchema / ESignatureConfigSchema /
// DocumentVersionSchema + every type alias) was REMOVED (#22158) under ADR-0049
// enforce-or-remove, by the ruling of record on #8346 (letter B′, 2026-10-08):
// "The zero-reader `DocumentTemplateSchema`, `DocumentSchema` and
// `ESignatureConfigSchema` retire in v18 under ADR-0049 with ADR-0087 entries,
// so that 'template' means one thing." A printable document is a page that
// declares `print` (`ui/page.zod.ts`, `PagePrintSchema`) — no second template
// vocabulary. The module declared a docx template with placeholders, a
// document with versioning and access control, and an e-signature workflow,
// and nothing anywhere consumed any of it: no metadata-type binding, no stack
// collection, no reader outside `packages/spec` in this repository, objectui
// or hotcrm. `DocumentVersionSchema` had one carrier, `DocumentSchema.versioning`,
// and left with it (the orphan-value-schema rule). See the D3 record
// `document-schemas-retired`.

// external-lookup.zod (ExternalDataSourceSchema / ExternalFieldMappingSchema /
// ExternalLookupSchema + every type alias) was REMOVED per ADR-0049
// enforce-or-remove (#8075). The module declared a real-time external-data
// lookup protocol — a per-field external data source with an
// `authentication.config` record whose own docblock example wrote an inline
// `clientSecret` — and nothing anywhere consumed it: no metadata-type binding,
// no stack collection, no object/field embedding (`object.external` binds
// `ObjectExternalBindingSchema`, which carries no credentials), and zero
// imports outside this package in objectstack. An exported schema with no
// consumer reads as a capability to whoever finds it (#3950) — here it read as
// an invitation to put OAuth client secrets in cleartext metadata.
//
// The live mechanism external data actually goes through: `object.external`
// (`ObjectExternalBindingSchema` in object.zod.ts, ADR-0015/0062) names a
// datasource by reference, and connection credentials live in the datasource
// config (`datasource.zod.ts` / `driver/`), never inline in object metadata.
// `external-catalog.zod.ts` below is that federated path's catalog surface and
// is NOT part of this retirement. Real-time per-field lookup, if ever built,
// returns via the enforce route of ADR-0049 through a new ADR — the executor
// first, the vocabulary second. See the D3 record
// `external-lookup-message-queue-families-retired`.
export * from './datasource.zod';

// Per-driver `datasource.config` contracts (#4410) — the enforcement half of
// the `config` escape hatch DatasourceSchema leaves open at the top level.
// Exported because they are now load-bearing; nothing could import them while
// they were merely the shapes authors were TOLD to write against.
export * from './driver/index';

// The ONE definition of "what is a credential key" in a driver config, derived
// from the contracts above, plus the read-path redaction built on it (#8300 —
// moved here from service-datasource so the datasource-admin read path and the
// metadata read path's per-type redaction hook share a single security list).
export * from './datasource-credential-redaction';

// ADR-0015 §4.2's one predicate — `object.external` only on a datasource whose
// `schemaMode` is not 'managed' (#25168). Exported for the metadata save doors
// (#25211), which resolve the datasource a saved object names and the objects
// a saved datasource is named by, and judge the pair here rather than copy it.
export * from './external-binding-datasource';

// [ruling A on the read half of #32442] The read-only AI exposure declaration
// `enable.aiReadable`: its one reading (`isAiReadExposed`, for the surfaces
// that admit an object to the AI read tools) and its parse refusal.
export * from './ai-read-exposure';

// External Datasource Federation — SQL↔field type compatibility (ADR-0015)
export * from './type-compat';
export * from './external-catalog.zod';

// Analytics Protocol (Semantic Layer)
export * from './analytics.zod';

// Field → aggregation semantics (rates AVG, amounts SUM) — shared by authoring
// and build-time coherence validation.
export * from './aggregation-policy';

// Aggregate × field-type compatibility (#16353) — which `AggregationFunction`
// a `DatasetMeasure` may apply to a field of which `FieldType`; the one table
// the dataset compiler and the lint rule both refuse against.
export * from './aggregate-field-type-compatibility';

// Percent storage scale (0–1 fraction vs whole percentage points) — resolved
// from field metadata so renderers never guess it from the value's magnitude.
export * from './percent-scale';

// What an ABSENT `scale` means, per field type — the one resolver every face
// reads instead of spelling its own fallback, so a percent field that declares
// no width cannot render two magnitudes on two faces.
export * from './field-scale';

// The NUMERIC column family's physical representation (#16318) — the single
// per-field-type table `SqlDriver.createColumn` and both `os generate
// migration` formats read, so one declaration cannot produce three different
// columns.
export * from './numeric-column-representation';

// Record display-name contract (ADR-0079) — title eligibility, primary-field
// resolution/derivation, record display-name rendering, primary provisioning,
// and title-completeness classification. Shared by authoring, display
// enrichment, search field resolution, and lint.
export * from './display-name';

// `$search` field resolution (ADR-0061) — which columns a search scans.
// Shared by the objectql engine (search expansion) and the metadata-protocol
// ingress gate (#4254) so the two cannot drift.
export * from './search-fields';

// fieldGroups layout derivation (ADR-0085 §5) — the single source of the
// grouping semantics every renderer (form, detail, drawer, designer) applies.
export * from './field-group-layout';

// Default inline-grid columns — the single source of which child fields an
// inline master-detail grid draws when its author listed none, and of which
// fields its per-row expand form draws (and when that form is offered).
// Consumed by the renderer and credited by lint's `field-no-consumers`, so the
// two agree.
export * from './inline-grid-columns';

// record-surface derivation (ADR-0085 §5) — the single source for how a record's
// create/edit/detail opens by default (full page vs drawer/modal overlay).
export * from './record-surface';

// injected-system-column derivation (#5378) — the single source for WHICH system
// columns an object carries without declaring them. Consumed by the registry's
// `applySystemFields` and by author-time tooling that must resolve a reference
// to one but cannot load a runtime.
export * from './injected-system-columns';

// [ruling 7000907189 point 1] Which objects offer the Change Owner action: the
// structural test (`isTransferEligible`) and the switch `userActions.transfer`
// resolved onto its sharingModel default (`resolveUserActionTransfer`) — the one
// answer the server's Change Owner endpoint (#35402) and the console's action
// (#35403) will read; neither exists yet.
export * from './user-action-transfer';

// [ADR-0117 D1] A private object needs an owner the platform can read: the one
// test the author-time refusal (`@objectstack/lint`) and the load finding
// (`@objectstack/plugin-sharing`) both ask.
export * from './private-object-owner';

// injected-system-column DEFINITIONS + the #7865 provenance marker (#8116) —
// WHAT each injected column looks like, and whether storage actually backs it
// on a given object (`external` objects register anchors the platform never
// provisions). Moved here from `@objectstack/metadata-core` (which re-exports
// it) so `@objectstack/lint` — spec-only by contract — can warn at author time.
export * from './injected-system-column-provenance';

// The child field a roll-up that names no `relationshipField` reads through
// (#44748): one answer for the engine, the publish check and the Console.
export * from './summary-relation';

// controlled_by_parent master predicate (ADR-0055 §1, #23272) — the single
// source for "does this object satisfy the exactly-one-master rule" and "does
// this field count as its master". Read by `ObjectSchema`'s refinement, the
// v18 stored-row listing and `@objectstack/lint`, and exported so a producer
// that writes `controlled_by_parent` asks the spec instead of restating it.
export * from './controlled-by-parent-master';

// [ADR-0055 §1 as amended · ruling A] `defineStack`'s record that an author
// omitted `required` on a `controlled_by_parent` object's `master_detail` —
// the parse has already written `false` there. Only the reader is published;
// `@objectstack/lint` reads it to report the omitted spelling.
export { masterDetailRequiredOmitted } from './master-detail-required-omission';

// record-currency path refusals (ADR-0144 D2/D6, amended) — the one wording of
// "segment 2 of a `PARENT_FIELD.CODE_FIELD` path names no code field" and of a
// `record` roll-up over a child amount that follows no parent. Read by
// `defineStack` and the `@objectstack/objectql` registry, so a stack author and a
// single-object author read the same words.
export * from './record-currency-path';

// related-list body-table predicate (#27478, ruling B on #27055) — the single
// source for "is this inbound relationship a body table of its parent's record
// page", and the refusal a field group's `relatedList` earns for naming one that
// is not. Read by `defineStack`, `@objectstack/lint` and the objectui record page
// and Studio, so the four cannot drift.
export * from './related-list-body-table';
export * from './related-list-entry';
export * from './related-list-record-link.zod';

// Feed & Activity Protocol — retains only the UI activity-timeline config enums
// (FeedItemType / FeedFilterMode); the feed backend contracts were retired (ADR-0052 §5).
export * from './feed.zod';

// The one reading of an object's resolvable query-field set — shared by the
// data door's field-existence checks and the engine's read-path undeclared-name
// refusal, so the two decide a query name the one way.
export * from './declared-field-set';
