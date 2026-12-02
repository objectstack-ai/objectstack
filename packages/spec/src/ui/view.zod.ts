// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * View protocol schemas — the `view` metadata type and its three persisted body spellings.
 *
 * Covers the authoring surfaces (`defineView`, `defineViewItem`), the wire
 * doors Studio and the REST layer write through, and
 * {@link ViewMetadataSchema} — the union every persisted `view` body is judged
 * by.
 *
 * ## Name grammar depends on the body spelling
 *
 * {@link ViewMetadataSchema} is a union over three persisted body shapes, and
 * they do not share one `name` grammar. Which grammar applies is decided by the
 * shape of the body — something an author never names explicitly — so neither
 * failure direction below is discoverable from the key being written:
 *
 * | body spelling | recognised by | `name` is declared as | flat (undotted) name |
 * |:---|:---|:---|:---|
 * | standalone **ViewItem record** | a nested `config` | {@link ViewItemNameSchema} — `QUALIFIED_ITEM_NAME_PATTERN`, dot REQUIRED | **rejected**, located at `["name"]` |
 * | flattened runtime **overlay** | an inline view config; no `config`, no container slot | `z.string().optional()` — no grammar at all | accepted |
 * | `defineView` **container** | a container slot (`list` / `listViews`; a body that names the retired `form` / `formViews` is read as a container too, and refused with their prescription) | `z.string().optional()` on {@link ViewSchema} — no grammar at all | accepted, and normally IS flat |
 *
 * The two permissive rows are deliberate, not gaps left to tighten later:
 *
 * - A container's own name is the **bare object key**. ADR-0017 §3.2's
 *   dual-read loader registers the aggregated container under `<object>` and
 *   each expanded item under `<object>.<viewKey>`, so an object-scoped
 *   container is named `crm_lead` — a name with no dot to carry.
 * - An overlay's name is **stamped by the write path**, not authored:
 *   `normalizeViewMetadata` puts it on every view body at the single write
 *   chokepoint, and a personalization PUT inherits the identity of the entry it
 *   shadows.
 *
 * So both of the readings an author naturally forms are wrong:
 *
 * - *"the dot is mandatory on every view row"* — read off
 *   {@link ViewItemNameSchema} alone. It is not: overlay and container rows
 *   accept flat names, and rows in this repo legitimately use them
 *   (`case_grid`, `cases`, the container row `crm_lead`). Those rows are
 *   correct as written, not defects awaiting a dotted rewrite.
 * - *"flat names are fine generally"* — read off one of those flat-named rows.
 *   It is not: put the same name on a standalone ViewItem record and it is
 *   refused, on the one field the flat-named row told you to fill.
 *
 * This describes what the three shapes already do; it widens and narrows
 * nothing. The one item-name grammar itself lives in
 * `shared/identifiers.zod.ts` — grammar changes belong there, not here.
 */

import { z } from 'zod';
import { ProtectionSchema } from '../shared/protection.zod';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { OverrideDeclarationFields } from '../kernel/override-declaration.zod';
import { closedObject, strictObject, strictObjectError, type StrictObjectOptions } from '../shared/strict-object';
import { SnakeCaseIdentifierSchema, SystemIdentifierSchema, QUALIFIED_ITEM_NAME_PATTERN } from '../shared/identifiers.zod';
import { EvaluatedExpressionInputSchema } from '../shared/expression.zod';
import { ConditionalFormattingRuleSchema } from '../shared/conditional-formatting.zod';
import { VISIBILITY_STRICT_OPTIONS } from '../shared/visibility-strict-options';
import { SELECT_OPTION_EDITABILITY_GUIDANCE, VISIBILITY_ONLY_STRICT_OPTIONS } from '../shared/editability-boundary';
// [#13855] The section → field-group reference form, shared with the
// `record:details` section shape (component.zod.ts) so one mixing rule serves
// both layout escape hatches.
import { SectionGroupKeySchema, sectionGroupReferenceRefinement } from '../shared/section-group-reference';
import { I18nLabelSchema, AriaPropsSchema } from './i18n.zod';
import { ChartTypeSchema } from './chart.zod';
import { SharingConfigSchema } from './sharing.zod';
import { acceptRetiredDefaultResidue, enumWithRetiredValues, retiredKey } from '../shared/retired-key';
// [#19088] The decimal-places ceiling every renderer enforces, and the refusal
// text that explains it. A `src/shared/` leaf that no package entry re-exports,
// so the bound this row applies costs no published export — see that module's
// docblock for the measurement and for the two routes that were not taken.
import { MAX_RENDERABLE_SCALE, SCALE_UPPER_BOUND_MESSAGE } from '../shared/scale-ceiling';
import { FieldType, InlineGridColumnSchema, SelectOptionSchema } from '../data/field.zod';
import { DATE_MACRO_PARAM_RE, DATE_MACRO_TOKENS, isDateMacroToken } from '../data/date-macros.zod';
// [#19514] The text-comparand door the Filter Protocol publishes for the
// case-insensitive contains operator — the discrimination `FILTER_TEXT_CASES`'
// two REJECTION rows are about, and the reason text that answers them. Imported
// rather than restated so this vocabulary and the `$` dialect cannot drift into
// judging two different sets; the module imports nothing, so no cycle.
import { isRefusedTextComparand, textComparandRefusalReason } from '../data/filter-text-comparand';
import { BulkActionDefSchema } from './bulk-action.zod';

/**
 * HTTP Method Enum & HTTP Request Schema
 * Migrated to shared/http.zod.ts. Re-exported here for backward compatibility.
 */
import { HttpMethodSubsetSchema, HttpRequestSchema } from '../shared/http.zod';
import { lazySchema } from '../shared/lazy-schema';
// This file's shared refusal history (#4001), declared outside it since #21229
// so the export options block it shares with the `object-grid` row keeps it.
import { VIEW_HISTORY } from './view-history';
import { anonymousFormObjectName, publicFormSlug } from './anonymous-form-intake';
import { deriveViewContainerObject } from './view-container-object';
// [#21229] The export options block — its format enum, the retired-`'pdf'`
// prescription and the five-member object — declared once, outside the `ui`
// barrel: the `object-grid` page-component row takes the object by identity.
import {
  LIST_VIEW_EXPORT_PDF_RETIRED,
  ListViewExportFormatSchema,
  ListViewExportOptionsSchema,
} from './list-view-export-options';
// [#22611] The audience gate's ONE describe, shared with `DashboardSchema`
// and declared outside the `ui` barrel.
import { AUDIENCE_REQUIRED_PERMISSIONS_DESCRIPTION } from './audience-required-permissions';
// [#23004] The url target grammar of the console's action runner, stated once
// and reached by relative import only: an empty state's `link.url` is judged by
// it, never by a second predicate.
import { navigationTargetRefusal } from './navigation-target';

export { HttpMethodSubsetSchema, HttpRequestSchema };

/**
 * [#4688] `HttpRequest` is RE-EXPORTED from its one declaration in
 * `shared/http.zod.ts` — never re-inferred here.
 *
 * The line this replaces was `export type HttpRequest = z.infer< typeof
 * HttpRequestSchema >` in the alias block at the bottom of this file. It looked
 * single-source: it inferred from the very schema object imported above, so the
 * resolved shape was identical. But it was a SECOND type declaration carrying
 * one name, and symbol identity — not shape — is what
 * `check:dual-source-exports` measures, and what an auto-import or a model
 * completion resolves by. That is how `./shared` and `./ui` came to name two
 * different declarations `HttpRequest` (the #4411 trap). A re-export keeps every
 * existing `import type { HttpRequest } from '@objectstack/spec/ui'` working
 * while leaving exactly one declaration that could ever diverge.
 */
export type { HttpRequest } from '../shared/http.zod';

/**
 * [#4691, renamed at #5832] The type of `HttpMethodSubsetSchema` is
 * `HttpMethodSubset`, RE-EXPORTED from its one declaration in
 * `shared/http.zod.ts`.
 *
 * `./ui` used to export that same 5-value type under the name `HttpMethod`
 * (`export type HttpMethod = z.infer< typeof HttpMethodSchema >`, in the alias
 * block at the bottom of this file). That name is already taken across the
 * package by a DIFFERENT declaration — `shared/http.zod.ts`'s 7-value
 * `z.enum([… 'HEAD', 'OPTIONS'])`, exported by `./shared` and `./api` — so one
 * name resolved to two incompatible types depending on the import path (the
 * #4411 trap; the last row of `dual-source-exports.baseline.json`).
 *
 * Converging by re-exporting `./shared`'s `HttpMethod` here — the fix #4688
 * used for `HttpRequest` — would have been WRONG: it silently widens `./ui`'s
 * type from 5 values to 7 while `HttpRequestSchema.method` still validates
 * against the 5-value subset. `method: 'HEAD'` would type-check and then throw
 * at `.parse()` — the type would start lying about the runtime. So the NAME is
 * dropped from `./ui` instead, and the 5-value type carries a name of its own.
 *
 * #4691 spelled that name `HttpMethodType`, which was merely the name left
 * over once `HttpMethod` was taken. #5832 renamed the whole trio to
 * `HttpMethodSubsetSchema` / `HttpMethodSubset` / `<category>/HttpMethodSubset`
 * because the CONST still collided one layer down: `schemaNameFromExportKey`
 * strips the `Schema` suffix, so `HttpMethodSchema` published as
 * `shared/HttpMethod` and overwrote the 7-value enum's own def.
 *
 * Re-exported here (rather than only left in `./shared`) so the shortest fix
 * for `import type { HttpMethod } from '@objectstack/spec/ui'` is also the
 * CORRECT one: TypeScript's "did you mean" points at `HttpMethodSubset` in the
 * same entry point, instead of tempting a path swap to `./shared`, where the
 * name `HttpMethod` does still exist and means the wider 7-value enum.
 */
export type { HttpMethodSubset } from '../shared/http.zod';

/**
 * Prescription for the retired view-level `api` data source — the
 * `provider: 'api'` arm of {@link ViewDataSchema} (ADR-0049 enforce-or-remove;
 * maintainer ruling 2026-10-12, letter C: retire, not align).
 *
 * The arm carried `read` / `write` request blocks of any `url` and any
 * `headers`, so a credential or a cross-origin call written into a view was
 * stored as metadata, served to every client that read the view and sent by
 * the console as written. The page element's API binding
 * (`ElementApiDataSourceSchema`, `ui/page.zod.ts`) is the governed door for a
 * metadata-declared API call — same-origin, credential-free, read with the
 * console's own signed-in fetch — and one operation with two implementations
 * that behave differently keeps the governed one: the view-level source is
 * re-homed on the page element and removed, not aligned.
 *
 * Like the retired bare-string `sort` clause
 * ({@link LIST_VIEW_SORT_STRING_RETIRED}) this retires a VALUE of the
 * discriminator, not a key: `data` survives, one arm lighter, so there is no
 * `retiredKey()` tombstone to hang the prescription on. The union's own
 * `error` map carries it, keyed on `input.provider === 'api'`, so only the
 * spelling that used to be legal gets the "was removed" message — every other
 * invalid discriminator keeps zod's default report, which lists the live arms.
 *
 * No D2 conversion, deliberately: the replacement lives on a different surface
 * (a page component's `dataSource`), and the only mechanical edit a conversion
 * could make — deleting `data` so the view falls back to its object — would
 * silently change what the view shows. An author or a stored row still carrying
 * the arm is refused at parse with this prescription; the D3 semantic entry
 * `view-data-api-provider-retired` carries the judgement an upgrader owes.
 *
 * A page component whose `data` prop is this schema (`object-grid`,
 * `object-map`, `object-gantt`, `object-tree`) meets this prescription through
 * its `ComponentPropsMap` row: `@objectstack/lint`'s `validateComponentProps`
 * parses the component's `properties` against that row at the CLI doors and at
 * the runtime save door, and raises this union's own issue. The page parse
 * itself leaves `properties` an open record.
 */
const VIEW_DATA_API_PROVIDER_RETIRED =
  "`view.data.provider: 'api'` was removed in @objectstack/spec 18 (ADR-0049 enforce-or-remove) — "
  + 'a view-level API source took any `url` and any `headers`, so a credential or a cross-origin call '
  + 'written there was stored with the view, served to every client that read it and sent by the '
  + "console as written; a metadata-declared API call now has one door, the page element's binding, "
  + 'which is same-origin and credential-free. '
  + "Bind the view to its object — `data: { provider: 'object', object: '<object_name>' }` — or to "
  + "static rows — `data: { provider: 'value', items: [...] }` — and move the API read onto a page "
  + "component: `dataSource: { provider: 'api', read: { url: '/api/...' } }` (with an optional `path` "
  + 'into the response) under a page\'s `regions[].components[]`, which the console reads with its '
  + 'own signed-in fetch.';

/**
 * View Data Source Configuration
 * Supports three modes:
 * 1. 'object': Standard Protocol - Auto-connects to ObjectStack Metadata and Data APIs
 * 2. 'value': Static Data - Hardcoded data array
 * 3. 'schema': Schema-bound - a standalone form shaped by a JSON Schema
 *
 * The former fourth mode, `'api'` (custom API URLs in `read` / `write`
 * request blocks), is RETIRED — refused by name with
 * {@link VIEW_DATA_API_PROVIDER_RETIRED}. A metadata-declared API call is a
 * page element's `dataSource` binding (`ui/page.zod.ts`), never a view's.
 */
export const ViewDataSchema = lazySchema(() => z.discriminatedUnion('provider', [
  strictObject({
    surface: 'this `object` data source',
    history: VIEW_HISTORY,
    // `objectName` is the canonical spelling on the QUERY surface
    // (`data/query.zod.ts`); the view data source names it `object`, and an
    // author moving between the two writes the neighbouring word rather than a
    // typo edit distance could reach.
    // NOT aliased: a bare `name`. It is a real key on the view ITEM
    // (`ViewItemSchema.name`), so an author who wrote it here may have meant
    // the view's name, not the object's — and this campaign's own finding 7 is
    // that a confidently wrong prescription is worse than none.
    aliases: { objectName: 'object' },
  }, {
    provider: z.literal('object'),
    object: z.string().describe('Target object name'),
  }),
  // The `api` arm — `{ provider: 'api', read?: HttpRequest, write?: HttpRequest }`
  // — was REMOVED here; see `VIEW_DATA_API_PROVIDER_RETIRED` above for what
  // replaces it and the union's `error` map below for how an author meets it.
  strictObject({
    surface: 'this `value` data source',
    history: VIEW_HISTORY,
    // `data`/`rows`/`records` are the words the surrounding surfaces use for a
    // row set; on this provider the static array is `items`.
    aliases: { data: 'items', rows: 'items', records: 'items', values: 'items' },
  }, {
    provider: z.literal('value'),
    items: z.array(z.unknown()).describe('Static data array'),
  }),
  /**
   * Schema-bound data source — used by standalone forms whose data is
   * shaped by a JSON Schema (or Zod-derived schema) rather than by an
   * ObjectQL object. Powers the metadata editor, action input dialogs,
   * and any Form that is not bound to a CRUD object.
   */
  strictObject({
    surface: 'this `schema` data source',
    history: VIEW_HISTORY,
    // `schemaId` and `schema` are one key apart in prose but not in edit
    // distance, and the pair is genuinely confusable: one NAMES a schema the
    // server resolves, the other INLINES it.
    aliases: { type: 'schemaId', metadataType: 'schemaId', jsonSchema: 'schema' },
  }, {
    provider: z.literal('schema'),
    /** Schema identifier (e.g. metadata type name "report"). Resolved at runtime against /meta entries. */
    schemaId: z.string().describe('Schema identifier — typically the metadata type name'),
    /** Optional inline JSON Schema; when omitted the runtime resolves schemaId from the server. */
    schema: z.record(z.string(), z.unknown()).optional().describe('Inline JSON Schema (Draft 2020-12). Optional when schemaId is resolvable.'),
  }),
], {
  // The retired `api` arm's prescription, raised at `provider` for exactly the
  // spelling that used to be legal (an `invalid_union` issue, path
  // `[..., 'provider']`). `hasOwnProperty`-free on purpose: the lookup is a
  // literal comparison, so an authored `provider: 'constructor'` meets zod's
  // own report like every other unknown value.
  error: (issue) => {
    const input = issue.input;
    return typeof input === 'object' && input !== null
      && (input as { provider?: unknown }).provider === 'api'
      ? VIEW_DATA_API_PROVIDER_RETIRED
      : undefined;
  },
}));

/**
 * Canonical filter operators for view filter rules.
 *
 * This is the SINGLE authoring vocabulary for `ViewFilterRule.operator`.
 * Exposing it as an enum (rather than a free `z.string()`) lets JSON-Schema
 * consumers — notably ObjectUI's SchemaForm — auto-render an operator
 * dropdown, and rejects genuinely unknown operators at parse time.
 *
 * Unary operators (`is_empty`, `is_not_empty`, `is_null`, `is_not_null`) take
 * no `value`. `before` / `after` are the date-friendly spellings of
 * `less_than` / `greater_than`; `between` expects a two-element `value` array.
 *
 * `icontains` (#8934) is the case-insensitive twin of `contains`: an ASCII-only
 * fold on both sides (#4706 Q1 = A — `café` does NOT match `CAFÉ`), comparand
 * LITERAL (`%`, `_` and regex metacharacters are ordinary characters). It
 * lowers to `$icontains`, which LIKE-escapes the comparand — it is NOT a
 * spelling of `ilike`/`$ilike`, which takes a raw LIKE pattern, and the two
 * must never be aliased onto each other (the #7536 boundary, restated on
 * `AST_OPERATOR_MAP` in `data/filter.zod.ts`). There is deliberately no
 * negative form: the `$` dialect has no `$notIcontains`, and this vocabulary
 * mirrors the executed set rather than widening it.
 *
 * Note: relative-date operators (`this_quarter`, `last_7_days`, …) are NOT
 * filter-rule operators — they are date-range presets and live on dashboard
 * date-range config (`DashboardFilterSchema.defaultRange`), not here.
 */
export const VIEW_FILTER_OPERATORS = [
  'equals', 'not_equals',
  'contains', 'not_contains', 'icontains',
  'starts_with', 'ends_with',
  'greater_than', 'less_than',
  'greater_than_or_equal', 'less_than_or_equal',
  'in', 'not_in',
  'is_empty', 'is_not_empty',
  'is_null', 'is_not_null',
  'before', 'after', 'between',
] as const;

export type ViewFilterOperator = (typeof VIEW_FILTER_OPERATORS)[number];

/**
 * The operators whose `value` is a LIST rather than a scalar (#6227).
 *
 * These are the authoring spellings that lower to `$in` / `$nin`
 * (`AST_OPERATOR_MAP`, `data/filter.zod.ts`), which
 * {@link https://github.com/objectstack-ai/objectstack/issues/5869 | the runtime
 * gate} requires to be arrays. Exported so a producer can ask the question the
 * schema asks instead of hard-coding its own list: `@object-ui`'s filter builder
 * decides `isMultiOperator` from a local `["in", "notIn"]` literal
 * (`components/src/custom/filter-builder.tsx`), a second dialect of exactly this
 * fact that is already one spelling adrift — `notIn` is an alias, not the
 * canonical member. One declared vocabulary, same reasoning as
 * {@link VIEW_FILTER_OPERATOR_ALIASES}.
 */
export const VIEW_FILTER_LIST_VALUE_OPERATORS = [
  'in', 'not_in',
] as const satisfies readonly ViewFilterOperator[];

/**
 * The operators whose `value` is a two-element `[min, max]` array (#6227).
 *
 * Separate from {@link VIEW_FILTER_LIST_VALUE_OPERATORS} because the check is
 * different in kind: membership takes ANY arity (`[]` included), a range takes
 * exactly two bounds.
 */
export const VIEW_FILTER_PAIR_VALUE_OPERATORS = [
  'between',
] as const satisfies readonly ViewFilterOperator[];

/**
 * Legacy operator spellings normalized to the canonical vocabulary above.
 *
 * These are historical shorthand (`eq`, `gt`) and camelCase (`notEquals`,
 * `greaterThan`) forms that older authoring tools and already-stored view
 * metadata may still carry. They are folded to canonical on parse so every
 * downstream consumer sees exactly one vocabulary — one strict contract, not
 * N dialects. Deprecated: new producers MUST emit the canonical forms; these
 * aliases are a migration bridge and may be dropped in a future major.
 *
 * `icontains` (#8934) deliberately has NO rows here: this table bridges
 * spellings that already live in stored metadata, and a canonical operator
 * born after the table has none — inventing "synonyms" for it would widen the
 * authoring surface rather than bridge a legacy one. Single-token canonicals
 * (`contains`, `in`, `between`) carry no camelCase/squashed folds for the same
 * reason: the folds exist per measured legacy spelling, not per operator.
 */
export const VIEW_FILTER_OPERATOR_ALIASES: Record<string, ViewFilterOperator> = {
  eq: 'equals',
  ne: 'not_equals', neq: 'not_equals', notequals: 'not_equals', notEquals: 'not_equals',
  notcontains: 'not_contains', notContains: 'not_contains',
  startswith: 'starts_with', startsWith: 'starts_with',
  endswith: 'ends_with', endsWith: 'ends_with',
  gt: 'greater_than', greaterthan: 'greater_than', greaterThan: 'greater_than',
  lt: 'less_than', lessthan: 'less_than', lessThan: 'less_than',
  gte: 'greater_than_or_equal', greaterorequal: 'greater_than_or_equal',
  greaterOrEqual: 'greater_than_or_equal', greaterThanOrEqual: 'greater_than_or_equal',
  lte: 'less_than_or_equal', lessorequal: 'less_than_or_equal',
  lessOrEqual: 'less_than_or_equal', lessThanOrEqual: 'less_than_or_equal',
  nin: 'not_in', notin: 'not_in', notIn: 'not_in',
  isempty: 'is_empty', isEmpty: 'is_empty',
  isnotempty: 'is_not_empty', isNotEmpty: 'is_not_empty',
  isnull: 'is_null', isNull: 'is_null',
  isnotnull: 'is_not_null', isNotNull: 'is_not_null',
};

/**
 * Fold a legacy operator spelling to its canonical form. Returns canonical
 * operators unchanged, maps known aliases, and returns unknown input verbatim
 * (so the enum's own validation reports it as invalid). Exported so producers
 * and renderers can normalize stored metadata against the SAME canonical map
 * the schema uses, instead of inventing a second dialect.
 */
export function normalizeFilterOperator(op: unknown): string {
  if (typeof op !== 'string') return op as string;
  if ((VIEW_FILTER_OPERATORS as readonly string[]).includes(op)) return op;
  // Own-property guard on BOTH halves. The alias table is a plain object
  // literal, so a bare index resolves `Object.prototype`'s members for an
  // off-vocabulary `op`: `constructor` handed the `Object` FUNCTION, and
  // `toString` / `valueOf` their prototype methods, out of a signature that
  // declares `string`. `op` is uncontrolled here — it arrives from stored
  // metadata and from plain-JS producers, which have no compile-time narrowing
  // at all.
  //
  // This site is the worst member of the family because it indexes the table
  // TWICE, once raw and once lower-cased: the case-folding accident that keeps
  // `toString` / `valueOf` quiet at the sibling sites (`canonicalizeSqlType`,
  // `resolveDiscoveryEnvironment`) does not exist here, so all three prototype
  // methods come back.
  //
  // The refusal value is this function's own declared one — `op` returned
  // verbatim, the trailing `return`, which is exactly what an unknown word like
  // `nope` already gets, so the enum's own validation reports it as invalid.
  // The guard only narrows: every alias that answered before is an own key.
  //
  // ⛔ Not a null-prototype table, for the reason `src/data/type-compat.ts`
  // records: a `__proto__: null` object literal does not type-check against the
  // `Record<…>` annotation at all (TS2353), and the
  // `Object.assign(Object.create(null), …)` spelling that does compile silently
  // COSTS the annotation's VALUE check — `Record<string, ViewFilterOperator>`
  // is an index signature, so it never carried a key-exhaustiveness check to
  // lose. Measured under this package's `tsconfig.json`: a bogus `ne: 'nope'`
  // reports TS2322 as a literal and is silent under `Object.assign`. A quiet
  // failure is worse than a loud one.
  //
  // ⛔ Not a list of prototype member names either — a guard that names words
  // does not survive the next prototype member.
  if (Object.prototype.hasOwnProperty.call(VIEW_FILTER_OPERATOR_ALIASES, op) && VIEW_FILTER_OPERATOR_ALIASES[op]) {
    return VIEW_FILTER_OPERATOR_ALIASES[op];
  }
  const lowered = op.toLowerCase();
  if (
    Object.prototype.hasOwnProperty.call(VIEW_FILTER_OPERATOR_ALIASES, lowered) &&
    VIEW_FILTER_OPERATOR_ALIASES[lowered]
  ) {
    return VIEW_FILTER_OPERATOR_ALIASES[lowered];
  }
  return op;
}

// ───────────────────────────────────────────────────────────────────────────
// Write-time console decorations (#5074) — the mirror of `stripReadDecorations`
// ───────────────────────────────────────────────────────────────────────────
//
// `stripReadDecorations` (`kernel/metadata-read-decorations.ts`) exists because
// the READ path stamps keys onto a served document that were never part of it,
// so a served body is not a valid input to the schema that produced it. The
// console's row builders create the same problem from the other side, and this
// is that function's write-path twin.
//
// The producer is a React list key, not a protocol decision: the console's
// filter builder and sort builder both stamp `id: crypto.randomUUID()` on every
// row they render, and again on a stored row read back into them (read points
// recorded in `liveness/view.json`, rows `list.filter` and `list.sort`), so
// those ids reach the wire. [#20051] They no longer reach the store: `saveMetaItem` stores the
// parsed value of every key a body carries, and the ids are removed before the
// parse.
//
// ⚠️ Why a `.strip()` on the wire member cannot do this job — the #4001 批 18 /
// #5114 finding, and the reason this vocabulary exists at all: **`.strip()` does
// not recurse, any more than `.strict()` does.** Re-opening a union member
// re-opens its TOP level; every nested block is still reached through it at that
// block's own posture. `filter[]` and `sort[]` are nested blocks, so a top-level
// reopen leaves them 422ing the platform's own writes. Removing the decoration
// BEFORE validation is what makes the wire opening recursive-effective, and it
// is the only one of the two routes that does not require the authoring surface
// to declare a UI artifact (批 18 Q1: declaring `id` teaches an AI author to
// emit a UUID for a filter rule — a `??` fallback wearing a schema).
//
// Deliberately NOT solved by a second parallel schema tree: a hand-maintained
// wire twin of every carrier of `ViewFilterRuleSchema` is a second copy of the
// truth (PD#12's fork), and it rots silently the first time someone adds a new
// carrier. One declared vocabulary, applied at the wire door, covers every
// carrier that exists today and every one added later.

/** Keys the console stamps onto builder ROWS, which are therefore never authored. */
export const VIEW_CONSOLE_ROW_DECORATIONS = ['id'] as const;

/**
 * Keys whose array value holds console builder rows. Both are written by a
 * row-per-entry widget that needs a stable React key; neither element shape
 * declares `id`, on any surface, by design.
 */
const VIEW_DECORATED_ROW_CARRIERS: readonly string[] = ['filter', 'sort'];

/** Depth guard — a view body is a bounded document, not a general graph. */
const VIEW_DECORATION_MAX_DEPTH = 12;

/** The prescription an authored `id` gets on a row shape. Shared by both sites. */
const VIEW_CONSOLE_ROW_ID_GUIDANCE =
  '`id` is a console row key (the filter/sort builders stamp a `crypto.randomUUID()` '
  + 'per row for React) — it is not part of the authoring contract, and the write path '
  + 'removes it before validating. Delete it from authored metadata.';

/**
 * [#28020] The one key of an any-of group element of a view filter list
 * ({@link ViewFilterOrGroupSchema}). Its value is an array of builder rows, so
 * the wire door strips row decorations inside it too.
 */
const VIEW_FILTER_OR_GROUP_KEY = 'or' as const;

/** [#28020] What a rule INSIDE an any-of group is told when it carries `or` itself. */
const VIEW_FILTER_NESTED_GROUP_GUIDANCE =
  'an any-of group cannot hold another group — its members are flat rules `{ field, operator, value }`. '
  + 'Move the inner group\'s rules into this group (any of them may match), or write the inner group as its '
  + 'own element of the filter list, where it ANDs with the others.';

/**
 * [#28020] The spellings an author reaching for "OR" writes on a rule — the
 * console builder's `{ logic, conditions }`, the Query-DSL `$or`, and the
 * natural near-misses `any` / `anyOf` — each answered with the one any-of
 * shape this list has. `or` itself is not here: it is the group's real key
 * ({@link VIEW_FILTER_OR_GROUP_KEY}), so an element carrying it is a group, and
 * a rule only meets it inside a group, as a nested group.
 */
const VIEW_FILTER_OR_SPELLING: string =
  'a view filter writes "any of" as `{ or: [rule, ...] }`, its own element of the filter list, whose '
  + 'flat rules `{ field, operator, value }` match when ANY of them does; the list still ANDs its elements. '
  + 'There is no `$or`, `any`, `anyOf`, `logic` or `conditions` key on a filter rule.';
const VIEW_FILTER_OR_SPELLING_GUIDANCE: Readonly<Record<string, string>> = {
  $or: VIEW_FILTER_OR_SPELLING,
  any: VIEW_FILTER_OR_SPELLING,
  anyOf: VIEW_FILTER_OR_SPELLING,
  logic: VIEW_FILTER_OR_SPELLING,
  conditions: VIEW_FILTER_OR_SPELLING,
};

/** [#28020] What an any-of group is told when it carries a rule's own key. */
const VIEW_FILTER_GROUP_STRAY_RULE_KEY_GUIDANCE =
  'an any-of group holds only `or`, the array of its rules — a rule key beside it belongs to a rule. Put '
  + 'the rule inside `or` (any of the group\'s rules may match), or write it as its own element of the '
  + 'filter list, where it ANDs with the group.';

function stripRowDecorations(value: unknown, isRow: boolean, depth: number): unknown {
  if (depth > VIEW_DECORATION_MAX_DEPTH || !value || typeof value !== 'object') return value;

  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((el) => {
      const out = stripRowDecorations(el, isRow, depth + 1);
      if (out !== el) changed = true;
      return out;
    });
    return changed ? next : value;
  }

  const dict = value as Record<string, unknown>;
  let next: Record<string, unknown> | undefined;

  if (isRow) {
    for (const k of VIEW_CONSOLE_ROW_DECORATIONS) {
      if (k in dict) {
        next ??= { ...dict };
        delete next[k];
      }
    }
  }

  for (const [k, v] of Object.entries(next ?? dict)) {
    // [#28020] The rules of an any-of group are builder rows of the same
    // filter, one level down: `or` carries rows only on a row (a group
    // element of `filter[]`), so a key spelled `or` anywhere else in a view
    // body is left alone.
    const carriesRows = VIEW_DECORATED_ROW_CARRIERS.includes(k) || (isRow && k === VIEW_FILTER_OR_GROUP_KEY);
    const out = stripRowDecorations(v, carriesRows, depth + 1);
    if (out !== v) {
      next ??= { ...dict };
      next[k] = out;
    }
  }

  return next ?? value;
}

/**
 * Remove {@link VIEW_CONSOLE_ROW_DECORATIONS} from the builder rows of a `view`
 * body, at every depth they occur — `filter[]` / `sort[]` under a flattened
 * overlay, under a ViewItem's `config`, under `userFilters.tabs[]`, under
 * `tabs[]`, and under any carrier added later.
 *
 * A **silent** removal, for the same reason `stripReadDecorations` is silent:
 * this is our own UI's decoration riding on a document that is otherwise exactly
 * what the author meant, so rejecting it would be hostile. It runs on the WIRE
 * door only ({@link ViewMetadataSchema}) — {@link defineViewItem} and the other
 * authoring doors keep rejecting the key by name, which is the whole point of
 * the split.
 *
 * [#20051] The ids do not reach the store: `saveMetaItem` stores the parsed
 * body, and this runs before the parse. Nothing the console needs is lost, as
 * {@link VIEW_CONSOLE_ROUND_TRIP_KEYS} records: the builders mint a fresh id
 * for a row that has none.
 *
 * Returns the SAME reference when there is nothing to strip, so the common path
 * allocates nothing. Non-object inputs pass through — the schema owns those.
 */
export function stripViewConsoleDecorations(body: unknown): unknown {
  return stripRowDecorations(body, false, 0);
}

/** `string` / `number` / `an array of 3` / `null` … — the word the refusal uses. */
function describeFilterValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'no value';
  if (Array.isArray(value)) return `an array of ${value.length}`;
  return `a ${typeof value}`;
}

/**
 * A short, bounded rendering of the offending value.
 *
 * Bounded for the reason the runtime twin's `shapePreview` is: the value can be
 * arbitrarily large, and the message is for a human reading a refusal, not a
 * dump.
 */
function previewFilterValue(value: unknown): string {
  if (value === undefined) return '(omitted)';
  let text: string;
  try {
    text = JSON.stringify(value) ?? String(value);
  } catch {
    text = String(value);
  }
  return text.length > 40 ? `${text.slice(0, 39)}…` : text;
}

/**
 * The operators that take their direction from their NAME and ignore `value`.
 *
 * Deliberately NOT exported, where {@link VIEW_FILTER_LIST_VALUE_OPERATORS} and
 * {@link VIEW_FILTER_PAIR_VALUE_OPERATORS} are. Those two exist because a
 * PRODUCER has to ask the question the schema asks — `@object-ui`'s filter
 * builder decides `isMultiOperator` and would otherwise keep its own list. This
 * set answers the opposite question ("may I skip the value check?"), which only
 * the check below asks; publishing it would enlarge the package's public face to
 * carry a fact nothing outside this file needs. The vocabulary itself is
 * declared once, in {@link VIEW_FILTER_OPERATORS}, and this is a subset of it.
 */
const VIEW_FILTER_VALUELESS_OPERATORS = [
  'is_empty', 'is_not_empty', 'is_null', 'is_not_null',
] as const satisfies readonly ViewFilterOperator[];

/**
 * The one operator this vocabulary spells for which `FILTER_TEXT_CASES` writes
 * comparand REJECTION rows — the infix twin of the `$` dialect's `$icontains`
 * (the `AST_OPERATOR_MAP` row that made them one capability, not two spellings).
 *
 * A named constant rather than a literal at the comparison, so the coupling
 * between "the operator this door judges" and "the spelling the refusal names"
 * is one declaration. Private for the same reason
 * {@link VIEW_FILTER_VALUELESS_OPERATORS} is.
 */
const VIEW_FILTER_TEXT_COMPARAND_OPERATOR = 'icontains' satisfies ViewFilterOperator;

/**
 * [#6227] `value` must have the shape the rule's OPERATOR can execute.
 *
 * ## The two-stage failure this closes
 *
 * `{ field: 'stage', operator: 'not_in', value: 'won' }` — a set operator with a
 * scalar comparand — was a spec-VALID `ViewFilterRule`: `value` declared
 * `string | number | boolean | null | (string | number)[]` with no coupling to
 * `operator`, so every operator accepted every shape. The view published cleanly
 * and then failed at QUERY time, where #5869 / PR #6209 had already closed the
 * runtime half: `assertListComparandShapes` (`@objectstack/objectql`,
 * `filter-comparand-shape.ts`) refuses the lowered `{ stage: { $nin: 'won' } }`
 * with a named 400 `INVALID_FILTER`. Correct refusal, wrong moment — the author
 * is gone by then, and before #6209 the same shape was a 500. That file's own
 * module docblock names this schema as the reachable authoring source of the
 * defect.
 *
 * ## Why this mirrors the query path's refusals, and refuses to go further
 *
 * The first two checks below are `assertListComparandShapes`' constraints, one
 * for one: `$in`/`$nin` must be an array, `$between` must be a 2-array. The
 * third — a SCALAR operator handed an array — is `driver-sql`'s
 * `assertCompilableComparand` scalar arm. The fourth — a scalar operator handed
 * NO value (#19751) — is `parseFilterAST`'s undefined-comparand refusal: a
 * stored rule without `value` lowers to `[field, operator]`, which lowers in
 * turn to an undefined comparand and is refused for every scalar operator
 * (thirteen at this change, `icontains` among them); the unary four lower to
 * `$null` and never reach it.
 * Nothing beyond those is judged, deliberately — #5685 already ruled on the
 * opposite error, where `FieldOperatorsSchema` declared `$gt` as
 * `number | Date | FieldReference` while every first-party producer put an ISO
 * STRING there; the schema was ruled the wrong side and widened to match the
 * runtime. A publish-time gate refusing
 * more than the query path refuses would re-create that mismatch pointing the
 * other way, and would reject stored metadata that executes correctly today.
 *
 * ⚠️ **The scalar arm REVERSES a reading recorded here at #6227**, which said
 * `equals: ['a','b']` "lowers to a bare `{ field: value }` deep-equality
 * comparand, which every backend answers". **The backends a lowered view rule
 * reaches at this change do not agree** — so
 * each is named rather than generalised, in the present tense:
 *
 * - **The SQL family REFUSES** — `driver-sql`, the `driver-turso` /
 *   `driver-sqlite-wasm` drivers built on it, and turso's `RemoteTransport`. The
 *   lowered `{ tags: ['a'] }` reaches `driver-sql`'s bare `{ field: value }`
 *   loop, which calls `assertCompilableComparand(column, '=', value)`; `'='` is
 *   in that file's `SCALAR_COMPARAND_OPERATORS`, `isBindableComparand(['a'])` is
 *   `false` (an array is none of the six accepted comparand types —
 *   `isAcceptedFilterComparand`, `filter-comparand-type.ts`), and the comparand
 *   is refused with the withheld `INVALID_FILTER` / 400 envelope.
 * - **`driver-memory` REFUSES** the same shape in the same envelope — its query
 *   path's `convertToMongoQuery` runs `assertFilterConditionShape`, whose
 *   implicit-equality arm throws on an array (`filter-refusal.ts`); the reference
 *   matcher's `match()` ran it too until commit `8fec76a2b` retired the matcher. That refusal first shipped in
 *   `@objectstack/driver-memory@17.4.0`; published 17.3.0 returned the row
 *   stored as `['a']` (run in this change's review; which other rows it
 *   selected is NOT MEASURED).
 * - **`driver-mongodb` ANSWERS** — `translateFilter({ tags: ['a'] })` emits
 *   `{"tags":["a"]}` unchanged (the array falls to the implicit-equality arm),
 *   and the engine's shared comparand doors — `normalizeFilterComparandTypes`
 *   and `assertListComparandShapes` — both pass the shape, so the server
 *   applies MongoDB's equality rule for an array operand: a row matches when
 *   its stored array EQUALS `['a']` or HOLDS `['a']` as an element, and a row
 *   storing the scalar `'a'` does not (mingo 7.2.4, over `['a']`, `'a'`,
 *   `['a','b']`, `['b','a']`, `[['a'],'x']`, `[['a']]` and `'b'`, selects
 *   `['a']`, `[['a'],'x']` and `[['a']]`). ⚠️ Read at the driver's compile
 *   face, at those engine doors and through `mingo`; a live `mongod` cell is
 *   NOT MEASURED.
 *
 * Method: `driver-sql` on SQLite, `driver-memory`,
 * `driver-mongodb`'s `translateFilter` and `mingo` were each run on the
 * lowered `{ tags: ['a'] }` beside a scalar and an `$in` control;
 * MySQL, a live Turso server and
 * a live `mongod` are NOT MEASURED, and so is whether any SQL-family release
 * before this change answered the shape.
 *
 * So **none reads the array as the SCALAR the operator
 * declares**: `driver-mongodb` returns
 * rows for a different predicate — array equality, and only on an array-valued
 * field (live `mongod` NOT MEASURED). The ORIGINAL reading was therefore the one that widened the accept
 * set past the query path; this arm pulls it back to what `value`'s own
 * `.describe()` has declared since #6227 — 「every other operator takes a
 * scalar」.
 * Direction set by objectui#9050's ruling C′ (「the differences are the
 * protocol's to close」); prescription registered as the ADR-0087 entry
 * `view-filter-rule-scalar-operator-array-refused`.
 *
 * Specifically NOT refused, because the query path does not refuse them:
 *
 * - **`in: []` / `not_in: []`.** An empty list is a legitimate declared predicate
 *   — "matches nothing" / "matches everything" — and the runtime gate says so in
 *   as many words. Arity is not this check's business for membership; only "is it
 *   a list at all".
 * - **A string operator carrying a number** (`contains: 5`). Lowers to
 *   `$contains: 5`; none of the backends above refuses it (`driver-sql`
 *   on SQLite and `driver-memory` answer it, `driver-mongodb` compiles it to a
 *   `$regex`). `icontains` is the ONE
 *   exception and it is not an analogy — `FILTER_TEXT_CASES` declares that
 *   comparand refused as data, and {@link checkViewFilterRuleTextComparand}
 *   below answers those rows and only those rows.
 * - **A unary operator carrying a value** (`is_empty: ''`, and `is_empty: []`)
 *   **or carrying none.** The null predicates take their direction from the
 *   operator NAME — `convertComparison` maps them to `{ $null: true|false }` and
 *   ignores the value position entirely — and the ObjectUI client deliberately
 *   sends a truthy PLACEHOLDER value for both `isnull` and `isnotnull`. Refusing
 *   it would break a live first-party producer to enforce nothing, which is why
 *   the scalar arm skips them explicitly, BEFORE its absent-value check, rather
 *   than by accident. `value`'s own `.describe()` carves them out in the same
 *   words, and they are the only operators on which an absent value parses.
 *
 * ## Why `superRefine` and not `z.discriminatedUnion` (measured, not assumed)
 *
 * 1. **`z.discriminatedUnion` cannot read this discriminator — it does not
 *    construct.** `operator` is a `z.preprocess` over `normalizeFilterOperator`
 *    — the alias fold that lets a stored `notIn` / `nin` / `gt` parse. Zod 4
 *    extracts a discriminator's literal values from the option's own def, and a
 *    preprocess wrapper hides them: building the union throws
 *    `Invalid discriminated union option at index "0"` before any parse happens.
 *    The alias fold is load-bearing ({@link VIEW_FILTER_OPERATOR_ALIASES} exists
 *    for stored metadata) and is not negotiable to buy a union.
 * 2. **A refinement adds no JSON-Schema structure.** Measured with
 *    `z.toJSONSchema` before and after: byte-identical output. `ui/ViewFilterRule`
 *    is a PUBLISHED def whose authorable key set is a ratchet of exactly three
 *    entries (`authorable-surface/ui.json`). A union fans that one def into N
 *    branches re-declaring the same three keys per branch — the phantom
 *    liveness-worklist inflation #7042 measured and refused for
 *    `ViewContainerWireSchema` one screen down — and ObjectUI's SchemaForm would
 *    stop rendering the single operator dropdown it renders today.
 * 3. **Error quality points at the defect.** A refinement emits ONE issue at path
 *    `['value']` naming the operator, the received shape and the expected one. A
 *    union emits every branch's failure and leads with the discriminator, i.e. it
 *    blames `operator` for a defect that is in `value`.
 *
 * In Zod 4 a refinement lives INSIDE the schema rather than wrapping it in a
 * `ZodEffects`, so `.shape` and the `ZodObject` class survive (measured) and
 * every carrier — `z.array(ViewFilterRuleSchema)` on `ListView.filter`, a tab
 * filter, `Page.filterBy`, a related-list filter and a lookup picker filter —
 * keeps working untouched.
 *
 * ## The wording is the runtime's wording (#5240)
 *
 * The leading sentence is kept verbatim from `nonListComparandError` /
 * `malformedRangeComparandError` so one condition keeps one wording across the
 * two moments it can be reported. The TAIL deliberately differs: the runtime's
 * closing fact is "the filter was NOT applied", which is false here — nothing
 * ran, the metadata is being refused — so this one prescribes the fix instead.
 *
 * The absent-value arm keeps `undefinedComparandRefusal`'s leading sentence,
 * "Filter comparand at PATH is undefined", with the one substitution the list
 * and range arms already make: the location is named in the vocabulary the
 * author wrote — operator and field — because a view rule has no `where.…`
 * path, and the `$` spelling in that path is not one a view author can write.
 * Its prescription is this vocabulary's, not the runtime's: the runtime tells a
 * `$` author to write `{"$eq": null}`, and a view author's equivalent is one of
 * the valueless operators.
 */
function checkViewFilterRuleValueShape(
  rule: { field?: unknown; operator?: unknown; value?: unknown },
  ctx: z.RefinementCtx,
): void {
  // `operator` is read POST-parse, so it is already folded to canonical by
  // `normalizeFilterOperator`: a stored `notIn` is `not_in` here, and this check
  // never has to know the alias table.
  const operator = rule.operator as ViewFilterOperator;
  const value = rule.value;
  const field = typeof rule.field === 'string' ? rule.field : '<field>';

  const isList = (VIEW_FILTER_LIST_VALUE_OPERATORS as readonly string[]).includes(operator);
  const isPair = (VIEW_FILTER_PAIR_VALUE_OPERATORS as readonly string[]).includes(operator);

  if (isList) {
    if (Array.isArray(value)) return;
    ctx.addIssue({
      code: 'custom',
      path: ['value'],
      message:
        `Operator "${operator}" on field "${field}" requires an ARRAY of values. `
        + `Received ${describeFilterValue(value)} (${previewFilterValue(value)}). `
        + `"${operator}" tests membership of a list — write `
        + `${value === undefined ? '["…"]' : previewFilterValue([value])} for a single value, `
        + `or use ${operator === 'in' ? '"equals"' : '"not_equals"'} to compare against it. `
        + `An empty list [] is allowed and is a real predicate. This is refused at authoring `
        + `time because the query path refuses it too (400 INVALID_FILTER).`,
    });
    return;
  }

  if (isPair) {
    if (Array.isArray(value) && value.length === 2) return;
    ctx.addIssue({
      code: 'custom',
      path: ['value'],
      message:
        `Operator "${operator}" on field "${field}" requires a [min, max] value array. `
        + `Received ${describeFilterValue(value)} (${previewFilterValue(value)}). `
        + `A range needs exactly two bounds, in order. This is refused at authoring time `
        + `because the query path refuses it too (400 INVALID_FILTER).`,
    });
    return;
  }

  // Everything left takes a SCALAR — `value`'s own `.describe()` has said so
  // since #6227 and nothing judged it, so the whole class rode through. The one
  // carve-out is the one the query path itself makes: the valueless operators,
  // whose `value` position is discarded by `convertComparison` — so for them
  // anything goes, an absent value included, and they are answered FIRST.
  //
  // [#19751] An ABSENT value is NOT a carve-out on any other operator, though
  // this comment used to name it as one. The key is optional because the unary
  // operators need none; every operator that reaches this line takes one. Both
  // lowerings of a stored rule — the console's and the REST picker route's —
  // emit an absent value as the two-element `[field, operator]` node, and
  // `parseFilterAST` refuses that with its undefined-comparand `INVALID_FILTER`
  // / 400 for every one of these operators (measured over the whole class).
  // Nothing on the way drops the rule first, so one valueless rule failed every
  // query that read its view.
  if ((VIEW_FILTER_VALUELESS_OPERATORS as readonly string[]).includes(operator)) return;
  if (value === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['value'],
      message:
        `Filter comparand for operator "${operator}" on field "${field}" is undefined. `
        + `The rule carries no value, and "${operator}" compares the field against one — write `
        + `the value to compare against, or, if the rule means the field has no value, use an `
        + `operator that takes none ("${VIEW_FILTER_VALUELESS_OPERATORS.join('" / "')}"), which `
        + `reads its direction from its name. This is refused at authoring time because the `
        + `query path refuses it too (400 INVALID_FILTER).`,
    });
    return;
  }
  if (!Array.isArray(value)) return;
  ctx.addIssue({
    code: 'custom',
    path: ['value'],
    message:
      `Operator "${operator}" on field "${field}" requires a SCALAR value. `
      + `Received ${describeFilterValue(value)} (${previewFilterValue(value)}). `
      + `Only "${VIEW_FILTER_LIST_VALUE_OPERATORS.join('" / "')}" take a list and only `
      + `"${VIEW_FILTER_PAIR_VALUE_OPERATORS.join('" / "')}" takes a [min, max] range — write `
      + `${value.length > 0 ? previewFilterValue(value[0]) : 'the value to compare against'} `
      + `to compare against one value, or use "${VIEW_FILTER_LIST_VALUE_OPERATORS[0]}" to test `
      + `membership of the list.`,
  });
}

/**
 * [#19514] `icontains` takes the comparand `FILTER_TEXT_CASES` declares.
 *
 * ## The half this answers, and the half it leaves alone
 *
 * `@objectstack/spec/data` publishes two REJECTION rows for the
 * case-insensitive contains operator — an EMPTY comparand and a NON-STRING one,
 * each `code: 'INVALID_FILTER'`, `mustMention: ['$icontains']` — and publishes
 * the discrimination those rows are about as {@link isRefusedTextComparand},
 * with the author-facing half as {@link textComparandRefusalReason}. Three
 * objectui faces already seat that reason in their own envelopes.
 *
 * ⭐ This arm CALLS the predicate rather than restating it. A hand-written
 * `typeof value !== 'string' || value === ''` here would be a second spelling of
 * a rule the table owns, and the two would drift the first time a row moved —
 * which is the failure the predicate was lifted into spec to end. A row added to
 * the table therefore reaches this door without an edit here.
 *
 * ## Three carve-outs, each the caller's own and none of them a new row
 *
 * 1. **ABSENCE.** `isRefusedTextComparand(undefined)` answers `true`, and its
 *    docblock says in as many words that a vocabulary with an "absent" must test
 *    for it BEFORE asking. A view rule is exactly that vocabulary — `value` is
 *    optional on every rule — so an omitted comparand is left to whatever judges
 *    absence, and the table says nothing about it.
 * 2. **ARRAYS** are {@link checkViewFilterRuleValueShape}'s business. One defect,
 *    one issue: an author who wrote `icontains: ['a']` is told about the SHAPE,
 *    which is what they have to fix first.
 * 3. **THE SIBLING OPERATORS.** `contains` / `starts_with` / `ends_with`
 *    keep the answer they give today. Widening by
 *    analogy is the table's decision to make, never this door's.
 *
 * ## The `$` twin is named here, not in the contract half
 *
 * `textComparandRefusalReason` names the spelling that ARRIVED — `icontains`
 * from this vocabulary — and deliberately does not substitute the `$` dialect's
 * `$icontains` for it, because a view author cannot write that key. Naming the
 * wire operator is the FACE's job, and this tail does it: that is where the
 * refusal the author will hit at query time is spelled, and it is what the
 * published rows' `mustMention` is written in.
 */
function checkViewFilterRuleTextComparand(
  rule: { field?: unknown; operator?: unknown; value?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (rule.operator !== VIEW_FILTER_TEXT_COMPARAND_OPERATOR) return;
  const value = rule.value;
  if (value === undefined) return;
  if (Array.isArray(value)) return;
  if (!isRefusedTextComparand(value)) return;
  const field = typeof rule.field === 'string' ? rule.field : '<field>';
  ctx.addIssue({
    code: 'custom',
    path: ['value'],
    message:
      `The ${textComparandRefusalReason(field, VIEW_FILTER_TEXT_COMPARAND_OPERATOR, value)}. `
      + `This rule lowers to the wire operator "$icontains", where the query path refuses the `
      + `same comparand (400 INVALID_FILTER).`,
  });
}

/**
 * [#20450] The preprocess half of `ViewFilterRule.operator`. Its PARAMETER type
 * is the rule's typed input.
 *
 * Zod types a `z.preprocess`'s INPUT from its function's parameter, so the
 * parameter here is what `ViewFilterRule` (a `z.input`) and every carrier of it
 * (`ListView.filter`, a tab filter, `Page.filterBy`, the component filter doors)
 * publish for `operator`. It is the canonical {@link ViewFilterOperator}, because
 * the alias table's own contract is that new producers emit canonical ids.
 * Before this, the parameter was `normalizeFilterOperator`'s `unknown`, so
 * `{ field: 'status', operator: 42 }` compiled as a rule on every carrier and was
 * refused only at parse time.
 *
 * The RUNTIME is unchanged. The body hands whatever arrived to the exported
 * {@link normalizeFilterOperator}, so a stored `sys_metadata` row or a plain-JS
 * producer that carries an alias still parses and folds, and a non-string still
 * reaches the enum and is refused there. The parameter type is therefore
 * deliberately narrower than what this function receives: ⛔ never narrow its
 * body on it.
 *
 * ⛔ Not an annotation on `normalizeFilterOperator` itself. That export exists
 * so producers and renderers can fold UNTYPED stored metadata, and its callers
 * pass raw strings and `unknown` by design: `@objectstack/lint`'s
 * preset-comparand check and `@objectstack/rest`'s rule lowering pass a stored
 * rule's `operator`, and the conversion registry folds an AST operator and the
 * literal `'eq'`. Narrowing that parameter breaks them, or pushes a cast into
 * each, to change a type only this schema publishes.
 */
function foldAuthoredViewFilterOperator(op: ViewFilterOperator): string {
  return normalizeFilterOperator(op);
}

/**
 * View Filter Rule Schema
 * Standardized filter condition used in list views, tabs, and page-level filters.
 * Uses a declarative array-of-objects format: [{ field, operator, value }].
 *
 * ⚠️ [#5074] CLOSED — this is the authoring shape, and it rejects the console's
 * row `id`. #5114 had reopened it as a provisional hotfix, explicitly pending
 * this split; that hotfix is now retired rather than left standing.
 *
 * **Why the reopen was needed, and why it no longer is.** The filter builder
 * objectui renders stamps `id: crypto.randomUUID()` on every row it creates,
 * and again when a stored filter is read back into the builder (read points
 * recorded in `liveness/view.json`, row `list.filter`). `saveMetaItem`
 * validated the PUT body and then persisted the AUTHORED body verbatim (until
 * #20051), so that `id` was on the wire and in the store. Closed *without* a wire route, this
 * shape turned every filter write carrying one into a 422 — measured on all
 * three paths, including the flattened personalization overlay that is the body
 * the console actually PUTs.
 *
 * The mechanism is the part worth carrying, and it is why a top-level reopen
 * could never have rescued this block: **`.strip()` does not recurse**, any more
 * than `.strict()` does. `ViewMetadataSchema` re-opens its wire members' TOP
 * level only, so a nested block closed here is still reached through those
 * members at full strictness. Same finding as `ListView.sort` at #4001 批 18
 * (#5070), one block over.
 *
 * `id` is still NOT declared here. It is a React list key, not protocol:
 * declaring it would put a UI artifact on the authorable surface and tell an AI
 * author to generate a UUID for a filter rule — a `??` fallback wearing a
 * schema. Instead the WIRE door removes it before validating, via the declared
 * {@link VIEW_CONSOLE_ROW_DECORATIONS} vocabulary and
 * {@link stripViewConsoleDecorations} — the write-path mirror of
 * `stripReadDecorations`, and the piece that makes the wire opening
 * recursive-effective where a `.strip()` cannot reach. So the authoring surface
 * stays exactly three keys and the console's own writes still parse.
 *
 * Recorded in three places: this JSDoc, `view-filter-rule-wire-id.test.ts`, and
 * the `ui/` row of `docs/audits/2026-07-unknown-key-strictness-ledger.md`.
 *
 * @example
 * ```ts
 * filter: [
 *   { field: 'status', operator: 'equals', value: 'active' },
 *   { field: 'close_date', operator: 'after', value: '2024-01-01' },
 *   { field: 'archived_at', operator: 'is_empty' },
 * ]
 * ```
 */
export const ViewFilterRuleSchema = lazySchema(() => strictObject({
  surface: 'this filter rule',
  history: VIEW_HISTORY,
  guidance: {
    id: VIEW_CONSOLE_ROW_ID_GUIDANCE,
    // [#28020] A rule is reached two ways: as a plain element of a filter list,
    // and as a member of an any-of group. An element carrying `or` is routed
    // to the group before it gets here, so this key only ever arrives on a
    // rule INSIDE a group — a nested group, which the one-level shape refuses.
    [VIEW_FILTER_OR_GROUP_KEY]: VIEW_FILTER_NESTED_GROUP_GUIDANCE,
    ...VIEW_FILTER_OR_SPELLING_GUIDANCE,
  },
}, {
  /** Field name to filter on */
  field: z.string().describe('Field name to filter on'),
  /**
   * Filter operator (canonical vocabulary). The TYPED input is the canonical
   * {@link ViewFilterOperator}: a typed author writing an alias or a
   * non-string is refused at compile time. At RUNTIME the legacy
   * shorthand/camelCase spellings (`eq`, `gt`, `isNull`, …) that stored
   * metadata and plain-JS producers carry are still accepted and normalized
   * to canonical on parse — see {@link foldAuthoredViewFilterOperator}.
   */
  operator: z.preprocess(foldAuthoredViewFilterOperator, z.enum(VIEW_FILTER_OPERATORS))
    .describe('Filter operator'),
  /**
   * Filter value (optional for unary operators like is_empty, is_null).
   *
   * The accepted SHAPE is coupled to `operator` by
   * {@link checkViewFilterRuleValueShape} (#6227, scalar arm #19514), and the
   * `icontains` COMPARAND by {@link checkViewFilterRuleTextComparand} (#19514).
   */
  value: z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.union([z.string(), z.number()]))])
    .optional().describe(
      'Filter value. The accepted SHAPE depends on the operator: `in` / `not_in` take an '
      + 'array (any length, including []), `between` takes exactly [min, max], every other '
      + 'operator takes a scalar. The unary operators (is_empty / is_not_empty / is_null / '
      + 'is_not_null) take their direction from the operator name and ignore this key. '
      + 'One operator bounds the VALUE as well as the shape: `icontains` takes a NON-EMPTY '
      + 'STRING, the comparand the Filter Protocol conformance table declares for it — an '
      + 'empty comparand constrains nothing and a non-string one would answer a query nobody '
      + 'wrote, and both are refused at the query path too.',
    ),
}).superRefine((rule, ctx) => {
  // ONE refinement calling two checks, rather than two chained `.superRefine`s:
  // zod runs every check in the chain even after one has added an issue, so a
  // chain would report an `icontains` array TWICE — once for its shape and once
  // for its comparand. The order is the order an author fixes them in.
  checkViewFilterRuleValueShape(rule, ctx);
  checkViewFilterRuleTextComparand(rule, ctx);
}).describe('View filter rule'));

export type ViewFilterRule = z.input<typeof ViewFilterRuleSchema>;
/** Post-parse shape of {@link ViewFilterRule} — defaults applied, transforms run (ADR-0122). */
export type ViewFilterRuleParsed = z.infer<typeof ViewFilterRuleSchema>;

/**
 * [#28020] True when `value` is an any-of group element of a view filter list
 * ({@link ViewFilterOrGroupSchema}): a plain object carrying its own
 * `or` key.
 *
 * It answers WHICH element kind a value is, not whether it is a valid one: the
 * schema routes every element this predicate claims to the group shape, which
 * then judges it (a non-array `or`, an empty one, a stray key). Exported for
 * the readers that walk a stored filter list and must step INTO a group rather
 * than misread it as a rule or a field-keyed condition — the lint filter walks
 * and the view reference diagnostics. ⛔ Never restate the test at a reader:
 * this predicate is the one place the element kinds are told apart.
 */
export function isViewFilterOrGroup(value: unknown): value is { [VIEW_FILTER_OR_GROUP_KEY]: unknown } {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.prototype.hasOwnProperty.call(value, VIEW_FILTER_OR_GROUP_KEY);
}

/**
 * [#28020] View Filter OR Group Schema — one element of a view filter list
 * that holds flat rules of which ANY may match.
 *
 * ## The stored shape, and why it is this one
 *
 * A view filter list (`ListView.filter` and every other carrier of
 * {@link ViewFilterElementSchema}) is an AND list. Until this element, that was
 * all it could say: an "open, or completed in the last 7 days" view had no
 * spelling, although the console's filter builder already offers an OR toggle
 * (it refuses to save one, `viewFilterFold.ts`'s `or_logic`). This element is
 * the one way to say "any of": it sits in the list beside the plain rules, the
 * list still ANDs its elements, and the group matches a record when at least
 * one of its rules does.
 *
 * - **A member of the rule list, not a second filter vocabulary.**
 *   `FilterConditionSchema`'s `$or` is the Query-DSL dialect, and the seven
 *   `filter` doors of the objectui#6206 family converged away from it onto the
 *   rule array (`filter-rule-array.ts`); admitting it here would put two
 *   shapes in storage and make every reader accept both (PD#12). The group's
 *   members ARE {@link ViewFilterRuleSchema}, so the operator vocabulary, the
 *   alias fold, the value-shape coupling and the `icontains` comparand check
 *   apply inside a group exactly as at the top level — by construction, not by
 *   a second copy.
 * - **One level.** A group holds flat rules only; a group inside a group is
 *   refused by name. The console builder edits one logic over flat rows and has
 *   no control that creates a sub-group (`FilterBuilderRowGroup`), so nothing
 *   it can produce needs more.
 * - **`or`, not the builder's `{ logic, conditions }`.** The builder's group
 *   is its whole editing state, and its `logic: 'and'` arm would be a second
 *   spelling of the AND the list already is, leaving `logic` a key with one
 *   legal value. One key named for its meaning is the smaller contract. The
 *   key is `or` by the maintainer's ruling on #28020: it matches the and/or
 *   wording of Notion, monday.com and Dataverse filters, and a nested level
 *   added later would pair with `and`. The builder's spellings, `$or`, `any`
 *   and `anyOf` are answered with this shape when written on a rule
 *   ({@link VIEW_FILTER_OR_SPELLING_GUIDANCE}).
 * - **Not empty.** An any-of over zero rules matches no record — a view that is
 *   permanently empty — so `{ or: [] }` is refused rather than stored.
 *
 * Every filter stored before this element still parses, byte for byte: a plain
 * rule never carries `or`, so it is routed to {@link ViewFilterRuleSchema}
 * exactly as before.
 *
 * ## Applied by the console
 *
 * The query a list view runs is built by the console
 * (`ui/packages/core/src/utils/filter-converter.ts#toFilterNode`), which lowers
 * a group to one `or` node of its rules, a child of the list's AND like any
 * rule, so a group is ANDed with its sibling elements. The console's filter
 * builder edits a filter that is exactly one group as its OR logic, and saves
 * its OR logic over two or more rules as one group; a filter holding a group
 * beside other elements is applied, and shown read-only in the builder rather
 * than flattened on save (`builderRulesOfSpecFilter`).
 *
 * @example
 * ```ts
 * // status is "open", OR completed within the last 7 days — and owned by me
 * filter: [
 *   { or: [
 *     { field: 'status', operator: 'equals', value: 'open' },
 *     { field: 'completed_at', operator: 'after', value: '{7_days_ago}' },
 *   ] },
 *   { field: 'owner', operator: 'equals', value: '{current_user_id}' },
 * ]
 * ```
 */
export const ViewFilterOrGroupSchema = lazySchema(() => strictObject({
  surface: 'this any-of filter group',
  history: VIEW_HISTORY,
  guidance: {
    // The console's group carries a React key too; the wire door removes it
    // from a group element as from a rule (`stripViewConsoleDecorations`).
    id: VIEW_CONSOLE_ROW_ID_GUIDANCE,
    field: VIEW_FILTER_GROUP_STRAY_RULE_KEY_GUIDANCE,
    operator: VIEW_FILTER_GROUP_STRAY_RULE_KEY_GUIDANCE,
    value: VIEW_FILTER_GROUP_STRAY_RULE_KEY_GUIDANCE,
  },
}, {
  /**
   * The rules of which ANY may match — at least one, each a flat
   * {@link ViewFilterRuleSchema}.
   */
  or: z.array(ViewFilterRuleSchema)
    .min(1, {
      error: () =>
        'An any-of group needs at least one rule: `{ or: [] }` is a disjunction of zero rules, which '
        + 'matches no record, so the view would be permanently empty. Write the rules of which any may '
        + 'match, or delete the group.',
    })
    .describe(
      'The rules of which ANY may match: a non-empty array of flat filter rules `{ field, operator, value }`, '
      + 'each judged exactly as a rule at the top level of the filter. A group cannot hold a group.',
    ),
}).describe(
  'An any-of group: `{ or: [rule, ...] }` matches a record when ANY of its '
  + 'rules matches. It sits in the filter list beside plain rules, and the list still ANDs every element, '
  + 'so `[{ or: [{ field: "status", operator: "equals", value: "open" }, { field: "completed_at", '
  + 'operator: "after", value: "{7_days_ago}" }] }]` selects the open records and the ones completed in the '
  + 'last 7 days. One level only: its members are flat rules. The console applies it, ANDed with its '
  + 'sibling elements, and its filter builder edits a filter that is exactly one group.',
));

export type ViewFilterOrGroup = z.input<typeof ViewFilterOrGroupSchema>;
/** Post-parse shape of {@link ViewFilterOrGroup} — defaults applied, transforms run (ADR-0122). */
export type ViewFilterOrGroupParsed = z.infer<typeof ViewFilterOrGroupSchema>;

/**
 * [#28020] Report ONE element kind's verdict, never both.
 *
 * {@link ViewFilterElementSchema} is a union, and a union that fails reports
 * every branch: `invalid_union`, with the per-branch truth nested in `errors[]`
 * at paths relative to the element. On this union that would bury the rule's
 * own refusals — a value-shape issue at `filter.0.value`, an unknown key named
 * with its guidance — one level down, beside a group branch's complaint about
 * a missing `or` that the author never meant to write. (zod returns a branch's
 * issues unwrapped only when exactly one branch failed non-fatally, which an
 * unknown key or a bad operator never is.)
 *
 * The element kind is not a guess: {@link isViewFilterOrGroup} decides it, so
 * the claimed branch's issues replace the union's own issue, flat, and every
 * path and message an author read before the group existed is the one they
 * read now. The same shape {@link focusClaimedBranch} takes on
 * `ViewMetadataSchema`, applied where the branch decision is a single key.
 *
 * It changes no verdict: it only runs when the union already failed, adds no
 * issue of its own, and removes none from the claimed branch.
 */
function reportClaimedFilterElementBranch(): z.core.$ZodCheck<unknown> {
  const check = new z.core.$ZodCheck({ check: 'custom', when: () => true }) as z.core.$ZodCheck<unknown>;
  check._zod.check = (payload) => {
    for (let index = 0; index < payload.issues.length; index += 1) {
      const issue = payload.issues[index] as {
        code?: string;
        path?: readonly PropertyKey[];
        errors?: readonly z.core.$ZodIssue[][];
      };
      if (issue?.code !== 'invalid_union' || !Array.isArray(issue.errors)) continue;
      // Only THIS union's own issue: raised at the element itself, one error
      // list per branch. A nested union's issue carries a path.
      if ((issue.path?.length ?? 0) !== 0 || issue.errors.length !== 2) continue;
      const claimed = issue.errors[isViewFilterOrGroup(payload.value) ? 1 : 0] ?? [];
      payload.issues.splice(index, 1, ...(claimed as unknown as typeof payload.issues));
      return;
    }
  };
  return check;
}

/**
 * [#28020] One element of a view filter list: a flat
 * {@link ViewFilterRuleSchema}, or an any-of {@link ViewFilterOrGroupSchema}.
 *
 * This is what every filter-list carrier holds — `ListView.filter`, a view
 * tab's filter, `Page.filterBy`, an element data source's filter, the
 * related-list and picker filters and the component filter doors — so the
 * group reaches all of them at once and none can drift. The list ANDs its
 * elements; a group ORs its rules.
 *
 * Which branch judges an element is decided by {@link isViewFilterOrGroup}
 * (an own `or` key), and only that branch's issues are reported — see
 * {@link reportClaimedFilterElementBranch}. A stored filter of plain rules is
 * therefore judged, and refused, exactly as before.
 *
 * @example
 * ```ts
 * filter: [
 *   { or: [
 *     { field: 'status', operator: 'equals', value: 'open' },
 *     { field: 'completed_at', operator: 'after', value: '{7_days_ago}' },
 *   ] },
 *   { field: 'archived_at', operator: 'is_empty' },
 * ]
 * ```
 */
export const ViewFilterElementSchema = lazySchema(() =>
  z.union([ViewFilterRuleSchema, ViewFilterOrGroupSchema])
    .check(reportClaimedFilterElementBranch())
    .describe('One view filter element: a flat rule, or an any-of group of flat rules'),
);

export type ViewFilterElement = z.input<typeof ViewFilterElementSchema>;
/** Post-parse shape of {@link ViewFilterElement} — defaults applied, transforms run (ADR-0122). */
export type ViewFilterElementParsed = z.infer<typeof ViewFilterElementSchema>;

/**
 * Column Summary Function Schema
 * Aggregation function for column footer (Airtable-style column summaries)
 *
 * On a GROUPED list view the same declaration is the per-group HEADER summary
 * (#14556, ruling A on objectui#7189: grouping is server-side, so a group's
 * numbers are properties of the query, not of the fetched page). The header
 * is one aggregate query in the query AST's own vocabulary — `AggregationFunction`
 * (`data/query.zod.ts`), the vocabulary datasets already use, one and not two
 * (objectui#4576) — and this enum maps onto it in
 * `view-grouping-query.ts` (`COLUMN_SUMMARY_AGGREGATION`):
 *
 *   * `count` → a fieldless `count` (`COUNT(*)`, every row of the group — the
 *     group count itself), `count_unique` → `count_distinct`, and
 *     `sum` / `avg` / `min` / `max` → the same name; `none` declares nothing.
 *   * `count_filled` / `count_empty` / `percent_filled` / `percent_empty` map
 *     by DERIVATION (seat ruling on fork i, contract review of #14556): one
 *     `{ function: 'count', field }` node — `COUNT(field)`, the non-null count
 *     — rides the header row as `count_<field>`, and the four are computed
 *     from it and the group count by `deriveColumnSummary`: `count_filled` =
 *     `count_<field>`, `count_empty` = `count − count_<field>`,
 *     `percent_filled` = `count_<field> / count` (0 when the count is 0),
 *     `percent_empty` = `1 − percent_filled`. "Empty" is the SERVER's meaning
 *     on every face — the stored value is `null` (`aggregation-conformance`);
 *     the footer's client-side reading, which also treats `''` and `[]` as
 *     empty, is objectui's to converge under "one vocabulary".
 *   * `count_true` / `count_false` — the yes / no counts of a BOOLEAN column
 *     (`boolean`, `toggle`; `COLUMN_SUMMARY_FIELD_TYPES` in
 *     `view-grouping-query.ts`) — map by DERIVATION too, on the same fork-i
 *     ground: booleans aggregate as numbers on every backend (ruling #11152,
 *     `aggregation-conformance`'s `sum(flag)`), so `count_true` = `SUM(field)`
 *     and `count_false` = `COUNT(field) − SUM(field)`. A null cell is neither
 *     — it is `count_empty`'s — so `count_true + count_false = count_filled`.
 *     They are refused over any other field type: a `SUM(field)` over a
 *     number is a total, not a count of true values.
 *
 * ⛔ Adding a member here without deciding its row in
 * `COLUMN_SUMMARY_AGGREGATION` is a type error by construction, so the table
 * cannot widen silently; a member whose row says "no counterpart" is refused
 * loudly by `compileListViewGroupQuery` (`NOT_IMPLEMENTED` / 501, with the
 * path of the summary) — none is in that state today.
 */
export const ColumnSummarySchema = lazySchema(() => z.enum([
  'none',
  'count',
  'count_empty',
  'count_filled',
  'count_unique',
  'percent_empty',
  'percent_filled',
  'count_true',
  'count_false',
  'sum',
  'avg',
  'min',
  'max',
]).describe(
  // The tracking card for the open mapping question is named in the JSDoc
  // above; `.describe()` prose reaches readers who cannot resolve an issue id.
  'Aggregation function for the column footer summary — and, on a grouped list view, the per-group '
  + 'header summary (server-side): count (COUNT(*), the group count), count_unique '
  + '(count_distinct), sum, avg, min, max map onto the query AST\'s AggregationFunction; '
  + 'count_filled, count_empty, percent_filled, percent_empty derive from one COUNT(field) node (the '
  + 'non-null count) and the group count — count_filled = COUNT(field), count_empty = count − COUNT(field), '
  + 'percent_filled = COUNT(field) / count (0 when count is 0), percent_empty = 1 − percent_filled. '
  + 'count_true and count_false are a boolean column\'s yes and no counts, boolean fields only — '
  + 'count_true = SUM(field), count_false = COUNT(field) − SUM(field); a null cell is neither. '
  + 'Server-side "empty" is null on every face; the footer\'s client-side reading of empty strings and '
  + 'empty arrays as empty is the renderer\'s to converge',
));

/**
 * Column Summary Configuration Schema
 *
 * The object form of `ListColumn.summary`. Use it when the footer aggregates a
 * field OTHER than the column's own — e.g. an `amount` column whose footer sums
 * `amount_in_base_currency`. The shorthand (`summary: 'sum'`) stays the common
 * case and always aggregates the column's own `field`.
 *
 * `type` reuses `ColumnSummarySchema`, so both forms share one aggregation
 * vocabulary and cannot drift apart.
 */
export const ColumnSummaryConfigSchema = lazySchema(() => strictObject({
  surface: 'this column summary configuration',
  history: VIEW_HISTORY,
}, {
  type: ColumnSummarySchema.describe('Aggregation function'),
  field: z.string().optional().describe('Field to aggregate (defaults to the column field)'),
}).describe('Column footer summary configuration'));

/**
 * Column Prefix Configuration Schema (Airtable-style compound cells)
 *
 * Renders a second field's value inline before the cell value — e.g. a status
 * badge in front of the record name — so a list can carry two signals in one
 * column without spending a second column on it.
 */
export const ColumnPrefixSchema = lazySchema(() => strictObject({
  surface: 'this column prefix',
  history: VIEW_HISTORY,
}, {
  field: z.string().describe('Field whose value renders before the cell value'),
  type: z.enum(['badge', 'text']).default('text').describe('How the prefix value is rendered'),
}).describe('Compound-cell prefix configuration'));

/**
 * List Column Configuration Schema
 * Detailed configuration for individual list view columns
 */
export const ListColumnSchema = lazySchema(() => strictObject({
  surface: 'this list column',
  history: VIEW_HISTORY,
}, {
  field: z.string().describe('Field name (snake_case)').meta({ title: 'Field' }),
  label: I18nLabelSchema.optional().describe('Display label override').meta({ title: 'Label' }),
  width: z.number().positive().optional().describe('Column width in pixels').meta({ title: 'Width (px)' }),
  align: z.enum(['left', 'center', 'right']).optional().describe('Text alignment').meta({ title: 'Alignment' }),
  hidden: z.boolean().optional().describe('Hide column by default').meta({ title: 'Hidden' }),
  sortable: z.boolean().optional().describe('Allow sorting by this column').meta({ title: 'Sortable' }),
  resizable: z.boolean().optional().describe('Allow resizing this column').meta({ title: 'Resizable' }),
  wrap: z.boolean().optional().describe('Allow text wrapping').meta({ title: 'Wrap Text' }),
  type: z.string().optional().describe('Renderer type override (e.g., "currency", "date")')
    .meta({ title: 'Renderer Type' }),

  /** Pinning (Airtable-style frozen columns) */
  pinned: z.enum(['left', 'right']).optional().describe('Pin/freeze column to left or right side')
    .meta({ title: 'Pinned' }),

  /** Column Footer Summary (Airtable-style aggregation) */
  summary: z.union([ColumnSummarySchema, ColumnSummaryConfigSchema]).optional()
    .describe('Footer aggregation for this column — the function alone, or { type, field } to aggregate another field')
    .meta({ title: 'Summary' }),

  /** Compound cell (Airtable-style): render another field inline before the value */
  prefix: ColumnPrefixSchema.optional().describe('Field rendered inline before this cell value')
    .meta({ title: 'Prefix' }),

  /** Interaction */
  link: z.boolean().optional().describe('Functions as the primary navigation link (triggers View navigation)')
    .meta({ title: 'Primary Link' }),
  action: z.string().optional().describe('Registered Action ID to execute when clicked')
    .meta({ title: 'Click Action' }),
}));

/**
 * List View Selection Configuration
 */
export const SelectionConfigSchema = lazySchema(() => strictObject({
  surface: 'this selection configuration',
  history: VIEW_HISTORY,
}, {
  type: z.enum(['none', 'single', 'multiple']).default('none').describe('Selection mode'),
}));

/**
 * List View Pagination Configuration
 *
 * `pageSize` defaults to 50 — the platform's display page size, set by the
 * maintainer's ruling on objectui#9853 (「9853 默认页大小改为50」). This
 * declaration is the one place that number lives: a renderer reads the spec
 * default, it never keeps a page size of its own.
 */
export const PaginationConfigSchema = lazySchema(() => strictObject({
  surface: 'this pagination configuration',
  history: VIEW_HISTORY,
}, {
  pageSize: z.number().int().positive().default(50).describe(
    'Number of records per page. On a view with no pager (kanban, gallery, timeline) it is the fetch '
    + 'ceiling, and the renderer owes two things: bound its fetch at this number, and, when the filtered '
    + 'set is larger than it, show a visible truncation signal saying what is on screen is not the whole set',
  ),
  pageSizeOptions: z.array(z.number().int().positive()).optional().describe('Available page size options'),
}));

/**
 * Row Height / Density Schema (Airtable-style)
 * Controls the visual density of rows in a list view.
 */
export const RowHeightSchema = lazySchema(() => z.enum([
  'compact',     // Minimal padding, single line
  'short',       // Reduced padding
  'medium',      // Default padding
  'tall',        // Extra padding, multi-line preview
  'extra_tall',  // Maximum padding, rich content preview
]).describe('Row height / density setting for list view'));

/*
 * ---------------------------------------------------------------------------
 * `grouping.fields[].field` — the non-padded name rule (#17360)
 * ---------------------------------------------------------------------------
 */

// The ruling is objectui#7347 ruling C (decision batch #110 item 5), ruled
// 2026-09-10. Internal readers get the ids and the date here; the author-facing
// sentence carries neither — it states the rule and the repair, which is what a
// refused author can act on (#22093).

/**
 * A field-reference name with no leading and no trailing whitespace.
 *
 * Shared by the two axes that carry this rule: `grouping.fields[].field`
 * (#17360) and the three `groupByField` keys (#17499). One spelling for one
 * rule — a second regex saying the same thing is a second thing to drift.
 *
 * Deliberately **not** the snake_case machine-name grammar
 * (`/^[a-z_][a-z0-9_]*$/`) this package spells inline for object, field and
 * tool NAMES: these keys are authored as a field REFERENCE, and a dotted
 * relationship path (`owner.name`) is an in-tree spelling of one, so the
 * machine-name grammar is the wrong vocabulary for them. The ruling asks
 * for a non-padded pattern, and that is exactly what this is — nothing wider,
 * nothing narrower.
 *
 * The empty string still matches, on purpose: a blank grouping name is already
 * refused LOUDLY one layer down (`compileListViewGroupQuery`'s
 * `grouping_field_blank`), and this narrowing exists for the SILENT case only.
 */
const NON_PADDED_FIELD_NAME_PATTERN = /^(?:\S|\S[\s\S]*\S)?$/;

/**
 * Validate one `grouping.fields[].field` name against the ruling. Returns the
 * author-facing refusal, or `undefined` when the value conforms.
 *
 * ⛔ Not a `.trim()`. A trimming schema would make `'  a  '` and `'a'` silently
 * equivalent, which is the consumer-tolerance direction AGENTS.md #0.1 refuses:
 * the padded spelling is a mistake the author should be told about, not a
 * dialect the producer should quietly accept and normalise away.
 */
function checkGroupingFieldName(raw: string): string | undefined {
  if (NON_PADDED_FIELD_NAME_PATTERN.test(raw)) return undefined;

  const trimmed = raw.trim();
  const remedy = trimmed === ''
    ? 'Name the field to group by — this value is nothing but whitespace.'
    : `Write ${JSON.stringify(trimmed)}.`;

  return '`grouping.fields[].field` names the field exactly as it is stored, with no leading or '
    + `trailing whitespace — received ${JSON.stringify(raw)}. The group header query is compiled `
    + 'from this string verbatim (`compileListViewGroupQuery` sends it as a `groupBy` column) and '
    + 'the server answers under the unpadded name, so a padded spelling makes every renderer\'s '
    + 'per-row lookup miss: the grid and the gallery show a single `(empty)` group and the kanban '
    + 'a single `Uncategorized` lane holding every record — a wrong answer that reads as a true '
    + `statement about the data. ${remedy}`;
}

/**
 * The refusal for a padded `grouping.fields[].orderBy` name (#25786): the same
 * non-padded rule as {@link checkGroupingFieldName}, for the same reason — the
 * name is compiled into the group header query verbatim, here as a `min` /
 * `max` operand. Declared as the key's `.regex()` rather than a
 * `.superRefine()`, so the published JSON Schema states the rule as its
 * `pattern` instead of adding an `x-dropped-refinements` site (#18670). The
 * empty string is the key's `min(1)` and the compiler's
 * `grouping_order_by_blank`, not this.
 *
 * Why `field` does not do the same: its refusal has shipped as zod issue code
 * `custom`, and a `.regex()` answers `invalid_format`. Moving it is a change
 * a consumer can see, so it is a card of its own, not a tidy-up here.
 */
function groupingOrderByPaddedRefusal(input: unknown): string {
  const raw = String(input);
  const trimmed = raw.trim();
  const remedy = trimmed === ''
    ? 'Name the field to order the groups by, or remove `orderBy` — this value is nothing but whitespace.'
    : `Write ${JSON.stringify(trimmed)}.`;

  return '`grouping.fields[].orderBy` names the field exactly as it is stored, with no leading or '
    + `trailing whitespace — received ${JSON.stringify(raw)}. The group header query is compiled `
    + 'from this string verbatim (`compileListViewGroupQuery` sends it as the operand of the level\'s '
    + '`min` / `max` node), so a padded spelling names a column no record has: the data door refuses '
    + 'the header query `400 INVALID_FIELD` and the grouped view renders no group. '
    + remedy;
}

/*
 * ---------------------------------------------------------------------------
 * `groupByField` — the same non-padded name rule, three more schemas (#17499)
 * ---------------------------------------------------------------------------
 *
 * `KanbanConfigSchema`, `GanttConfigSchema` and `TimelineConfigSchema` each
 * declare a `groupByField`, and all three were bare `z.string()`. This is the
 * sibling axis #17360 named and scoped OUT by name ("symmetric and is
 * explicitly not this card"), so the shape is the one that card already landed
 * — a refusal, not a `.trim()` — and the only thing re-derived here is what
 * the padded spelling DOES per view type, because that is the sentence an
 * author reads.
 *
 * Three differences from the precedent, all deliberate:
 *
 *   1. `KanbanConfigSchema.groupByField` is REQUIRED. A padded spelling there
 *      cannot be dropped by omitting the key, which is why the whole axis is
 *      worth its own card rather than a footnote on #17360.
 *   2. The refusal is addressed per view type (`kanban.groupByField`,
 *      `gantt.groupByField`, `timeline.groupByField`) rather than to one path,
 *      because these are three keys on three schemas, not one key reached
 *      through an array index.
 *   3. It carries no ruling citation. #17360's ruling C (objectui#7347) is
 *      about `grouping.fields[].field` and explicitly not about this axis, so
 *      quoting its date here would attribute a decision that was never made.
 *
 * What the name is used for, measured in the consumer (read points recorded in
 * `liveness/view.json`, row `list.kanban`): the kanban board resolves its lane as
 * `laneField = groupByField || groupField || detectStatusField(objectDef)`
 * and buckets cards by `card[laneField]`; `ObjectGantt`'s `groupByAccessor`
 * splits the name on `.` and walks the backing record
 * (`resolvePath(task.data, field)`); the timeline groups its rows the same
 * way. Every one of those is a lookup BY THAT NAME on data the server answers
 * under the unpadded name, so a padded spelling reads `undefined` on every row.
 */

/** Per-view-type tail of the refusal: what the padded spelling actually does. */
const GROUP_BY_FIELD_CONSEQUENCE = {
  kanban: 'every card falls into one `Uncategorized` lane instead of the column it belongs to',
  gantt: 'every leaf task falls into one ungrouped bucket instead of the summary row it belongs to',
  timeline: 'every row falls into one ungrouped band instead of the band it belongs to',
} as const;

/** The three schemas that declare a `groupByField`. */
type GroupByFieldView = keyof typeof GROUP_BY_FIELD_CONSEQUENCE;

/**
 * Validate one `groupByField` name. Returns the author-facing refusal, or
 * `undefined` when the value conforms.
 *
 * ⛔ Not a `.trim()`, for the reason {@link checkGroupingFieldName} carries: a
 * trimming schema makes `'  a  '` and `'a'` silently equivalent, which is the
 * consumer-tolerance direction AGENTS.md #0.1 refuses. The padded spelling is
 * a mistake the author should be told about, not a dialect the producer
 * quietly normalises away — and on the kanban key, which is required, the
 * author has no way to withdraw the value instead.
 */
function checkGroupByFieldName(raw: string, view: GroupByFieldView): string | undefined {
  if (NON_PADDED_FIELD_NAME_PATTERN.test(raw)) return undefined;

  const trimmed = raw.trim();
  const remedy = trimmed === ''
    ? 'Name the field to group by — this value is nothing but whitespace.'
    : `Write ${JSON.stringify(trimmed)}.`;

  return `\`${view}.groupByField\` names the field exactly as it is stored, with no leading or `
    + `trailing whitespace — received ${JSON.stringify(raw)}. The renderer reads that name off `
    + 'every row verbatim while the server answers under the unpadded name, so every per-row '
    + `lookup misses and ${GROUP_BY_FIELD_CONSEQUENCE[view]} — a wrong answer that reads as a `
    + `true statement about the data. ${remedy}`;
}

/**
 * The `superRefine` body for one view type's `groupByField`, so each of the
 * three declaration sites keeps its own inline `z.string()….describe()` shape.
 */
const groupByFieldCheck = (view: GroupByFieldView) => (raw: string, ctx: z.RefinementCtx): void => {
  const refusal = checkGroupByFieldName(raw, view);
  if (refusal) ctx.addIssue({ code: 'custom', message: refusal });
};

/**
 * Grouping Field Configuration
 * Defines a single grouping level for record grouping.
 *
 * `field` is one `groupBy` column of the group header query
 * ({@link GroupingConfigSchema}); the header row carries its RAW STORED value
 * under the field's own name — a lookup's group key is the referenced id, the
 * empty group's key is `null`. `order` and `collapsed` are presentation:
 * `EngineAggregateOptions` carries no `orderBy`, so the consumer sorts the
 * header rows (a set the size of the group count) and folds/unfolds them.
 *
 * `orderBy` (#25786) names the field whose value the consumer sorts this
 * level's groups by, when that is not the grouping field itself — a period
 * label grouped in time order by its period start. The sort stays the
 * consumer's; what the header query adds is the VALUE to sort by, which a
 * header row did not carry before: one `min` (for `order: 'asc'`) or `max`
 * (for `'desc'`) node over `orderBy` per ordered level, so each group is
 * placed where its first row would be if the rows were sorted by `orderBy` in
 * `order`. `listViewGroupOrderColumn` (`view-grouping-query.ts`) names the
 * header-row column to sort by. The operand is judged by the aggregate ×
 * field-type table (`AGGREGATE_FIELD_TYPE_COMPATIBILITY`, the `min` / `max`
 * row): a numeric, temporal or boolean field — the table refuses the string
 * classes because two backends order strings by two collations — and
 * `os validate` refuses any other (`list-view-group-order-unorderable`). The
 * name is compiled verbatim, so a padded one is refused here as `field`'s is
 * (#17360's ruling, {@link groupingOrderByPaddedRefusal}). The header set is
 * sorted whole: a `limit` on the header query slices before any sort (the
 * "Header cardinality is unbounded" limit on {@link GroupingConfigSchema}).
 */
export const GroupingFieldSchema = lazySchema(() => strictObject({
  surface: 'this grouping field',
  history: VIEW_HISTORY,
}, {
  field: z.string()
    .superRefine((raw, ctx) => {
      const refusal = checkGroupingFieldName(raw);
      if (refusal) ctx.addIssue({ code: 'custom', message: refusal });
    })
    .describe(
      'Field name to group by — one `groupBy` column of the group header query; the header row '
      + 'carries its raw stored value (null for the empty group). NO leading or trailing '
      + 'whitespace: the name is compiled into the aggregate query verbatim, so a padded spelling '
      + 'buckets every row into one empty group instead of grouping them.',
    ),
  order: z.enum(['asc', 'desc']).default('asc').describe(
    'Group sort order — applied by the consumer over the header rows (the aggregate query itself sorts '
    + 'nothing): by the group key, or by the `orderBy` value each header row carries when `orderBy` is set',
  ),
  orderBy: z.string().min(1)
    .regex(NON_PADDED_FIELD_NAME_PATTERN, { error: (iss) => groupingOrderByPaddedRefusal(iss.input) })
    .optional()
    .describe(
      'Field whose value orders this level\'s groups, when that is not the grouping field — a field of the '
      + 'same object; default: the grouping field itself, so the groups order by their own key. The group '
      + 'header query then carries, per group, the smallest value of this field for `order: asc` and the '
      + 'largest for `desc` (each group sits where its first row would if the rows were sorted by this field), '
      + 'and the consumer sorts the header rows by it; a group with no value here sorts last in both '
      + 'directions, and equal values fall back to the group key in the same direction. NO leading or '
      + 'trailing whitespace (compiled verbatim, as `field` is). A numeric, temporal or boolean field: '
      + 'min/max over a string orders by collation, which differs between backends, so the server refuses it',
    ),
  collapsed: z.boolean().default(false).describe('Collapse groups by default (presentation only)'),
}));

/**
 * Grouping Configuration Schema (Airtable-style)
 * Supports multi-level grouping for grid/gallery views.
 *
 * ## Grouping is SERVER-SIDE (#14556)
 *
 * Maintainer ruling A on objectui#7189 (2026-09-02): *the set of groups and
 * every number in a group header (the count and any per-group aggregation)
 * are properties of the query, not of the fetched page; rows inside a group
 * are paged.* Grouping the rows of one fetched window — what a grouped grid
 * did before this contract — rendered two headers (86, 14) or five
 * (31/31/30/7/1) for the same 186 rows in five units depending on row order,
 * and left the rows past the first window unreachable. That is the interim
 * state, not the contract.
 *
 * What the platform returns for a grouped list view, in the vocabulary the
 * query AST already declares (seat ruling: reuse, no new query shape):
 *
 * 1. **The group keys and every header number — ONE aggregate query**
 *    (`EngineAggregateOptions`, executed by `IDataEngine.aggregate`):
 *    `groupBy` = `fields[].field` in nesting order (multi-level grouping is
 *    a multi-column `groupBy`), `aggregations` = a `count` node (the group's
 *    TOTAL row count, alias `count`) plus the view's declared column
 *    summaries (`ListColumn.summary`, mapped onto `AggregationFunction` — see
 *    {@link ColumnSummarySchema}), `where` = the view's composed filter.
 *    One header row per group, keyed by the grouped fields' own names.
 * 2. **The rows inside a group — the EXISTING paged `find`**
 *    (`EngineQueryOptions`, `IDataEngine.find`) with the group's key
 *    predicate AND-ed into the same view filter, `limit` / `offset` per
 *    group (`$top` / `$skip` on the wire).
 * 3. No new engine verb, no new envelope.
 *
 * The checkable form of this contract is `view-grouping-query.ts` —
 * `compileListViewGroupQuery` (1) and `compileListViewGroupRowsQuery` (2),
 * pinned on the 186-row fixture: 86/61/31/7/1 regardless of row order.
 *
 * ## Known limits of the shape, recorded
 *
 *   * **Group keys are scalar-valued.** A header row carries, under each
 *     grouped field, one stored value — a lookup's referenced id, a select
 *     value, a number, a boolean, `null` for the empty group. A date /
 *     datetime grouping field groups per DISTINCT STORED INSTANT: there is
 *     no `dateGranularity` on a grouping field (the query AST's bucketed
 *     `groupBy` member form is not exposed here), so "by month" is not a
 *     list-view grouping today.
 *   * **Header cardinality is unbounded.** The header query answers one row
 *     per group, and `EngineAggregateOptions` carries neither `orderBy` nor
 *     `limit` — the existing door returns the whole grouped set and slices
 *     `limit` after aggregation. A high-cardinality grouping field therefore
 *     returns as many header rows as it has distinct values; bounding that is
 *     `orderBy` + `limit` on the aggregate verb, an engine-contract card of
 *     its own, never a change to `order`'s meaning.
 *
 * ## The door, and the follow-ons
 *
 * Both queries ride the data endpoint's EXISTING door: `POST
 * /data/:object/query` (`packages/rest/src/rest-server.ts`) → `protocol.findData`
 * (`packages/metadata-protocol/src/protocol.ts`), which routes a body carrying
 * `groupBy` / `aggregations` to `engine.aggregate` and answers `{ object,
 * records, total, hasMore }`; `client.data.query()` posts there and the RPC
 * face declares `method: 'aggregate'`. No new route, no new wire shape.
 * Follow-ons, in order: the platform half of #14556 pins that door on the
 * compiled queries (the 186-row fixture through the route, on driver-sql and
 * on the in-memory tier), then objectui#7189 (`plugin-grid` consumes the
 * header rows and stops grouping the page).
 */
export const GroupingConfigSchema = lazySchema(() => strictObject({
  surface: 'this grouping configuration',
  history: VIEW_HISTORY,
}, {
  fields: z.array(GroupingFieldSchema).min(1).describe('Fields to group by, in nesting order — the first entry is the outermost group and each later entry nests one level deeper (at least one field); the same order as the group header query\'s `groupBy`'),
}).describe(
  'Record grouping configuration — SERVER-SIDE: the set of groups and every number in a group '
  + 'header (the count and the per-column summaries) are properties of the query, not of the fetched page, '
  + 'answered by one aggregate query (`groupBy` = the fields in nesting order, `count` + the mapped column '
  + 'summaries, the view filter); rows inside a group are paged by the existing find with the group key '
  + 'AND-ed into the view filter. Compiled by `compileListViewGroupQuery` / `compileListViewGroupRowsQuery`',
));

/** The per-kind blocks answer `limit` with this; `timeline` is also nested on `object-timeline`. */
const VIEW_ROW_BOUND_GUIDANCE =
  'This block declares no `limit`. Delete the key: the row bound is `pagination.pageSize` on a view, '
  + 'or the flat `limit` on a page component node.';

/**
 * Gallery View Configuration (Airtable-style)
 * Configures card layout for gallery/card views.
 */
export const GalleryConfigSchema = lazySchema(() => strictObject({
  surface: 'this gallery configuration',
  history: VIEW_HISTORY,
  guidance: { limit: VIEW_ROW_BOUND_GUIDANCE },
}, {
  coverField: z.string().optional().describe('Attachment/image field to display as card cover'),
  coverFit: z.enum(['cover', 'contain']).default('cover').describe('Image fit mode for card cover'),
  cardSize: z.enum(['small', 'medium', 'large']).default('medium').describe('Card size in gallery view'),
  titleField: z.string().optional().describe('Field to display as card title'),
  visibleFields: z.array(z.string()).optional().describe('Fields to display on card body'),
}).describe('Gallery/card view configuration'));

/**
 * Timeline View Configuration (Airtable-style)
 * Configures timeline/chronological views.
 */
export const TimelineConfigSchema = lazySchema(() => strictObject({
  surface: 'this timeline configuration',
  history: VIEW_HISTORY,
  guidance: { limit: VIEW_ROW_BOUND_GUIDANCE },
}, {
  startDateField: z.string().describe('Field for timeline item start date'),
  endDateField: z.string().optional().describe('Field for timeline item end date'),
  titleField: z.string().describe('Field to display as timeline item title'),
  groupByField: z.string()
    .superRefine(groupByFieldCheck('timeline'))
    .optional()
    .describe(
      'Field to group timeline rows. NO leading or trailing whitespace: the renderer reads this '
      + 'name off every row verbatim, so a padded spelling drops every row into one ungrouped band.',
    ),
  colorField: z.string().optional().describe('Field to derive each item color from (it names a field, not a color): the option color declared on that field for the record value, else the value itself when it already is a color literal (hex, rgb() or hsl()), else the timeline default marker color'),
  scale: z.enum(['hour', 'day', 'week', 'month', 'quarter', 'year']).default('week').describe('Default timeline scale'),
}).describe('Timeline view configuration'));

// [#29037] `sharing.type` retirement prescription (ADR-0049 enforce-or-remove;
// ruling of record 6570568131 on #28971, letter C). Declared with `//` on
// purpose: a tombstone consumes it, it is no documented surface.
//
// Measured before removal: the one reader in either tree was the console list
// toolbar's read-only badge (`ui/packages/plugin-list/src/ListView.tsx`), which
// drew "Personal view" or "Shared view" from the value. Nothing filtered a view
// by it: both switcher read paths list every view bound to the object, so a
// view marked `personal` was listed for every user who can read the object,
// under a badge that said otherwise. With `personal` refused, the key would
// carry one value that describes every view, so it leaves whole.
const VIEW_SHARING_TYPE_RETIRED =
  '`view.list.sharing.type` was removed in @objectstack/spec 18.3.0 (ADR-0049 enforce-or-remove) — nothing '
  + 'enforced it: a `personal` view was listed for every user who can read the object, and `collaborative` '
  + 'described every view, so the key only ever drew a badge. Delete the key; `sharing.lockedBy` is unchanged. '
  + 'A view is visible to everyone who can read its object; personal named views are a user-owned record, '
  + 'not view metadata (ADR-0017). '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

// [#29037] The default the retired `sharing.type` emitted, captured as a
// literal at retirement (`acceptRetiredDefaultResidue`, the #12840 rule for a
// retired DEFAULTED key). Every view a released toolchain parsed with a
// `sharing` block carries `type: 'collaborative'` written out although no
// author wrote it; that residue is accepted and stripped, and `personal` (the
// value an author did write) keeps the tombstone's refusal.
const VIEW_SHARING_RETIRED_KEY_RESIDUE = { type: 'collaborative' } as const;

/**
 * View Sharing Configuration (Airtable-style).
 *
 * Carries one live key, `lockedBy`. The ownership `type` it used to declare
 * (`personal` | `collaborative`) was retired (#29037, ADR-0049): nothing ever
 * restricted a view to one user, and personal named views are ruled to be a
 * user-owned record, not view metadata (#28971; the ADR-0017 / ADR-0131 D13
 * notes, PR #29321).
 */
export const ViewSharingSchema = lazySchema(() => acceptRetiredDefaultResidue(strictObject({
  surface: 'this view sharing',
  history: VIEW_HISTORY,
}, {
  type: retiredKey(VIEW_SHARING_TYPE_RETIRED),
  lockedBy: z.string().optional().describe('User who locked the view configuration'),
}).describe('View sharing configuration — who locked the view configuration'), VIEW_SHARING_RETIRED_KEY_RESIDUE));

/**
 * Row Color Configuration (Airtable-style)
 * Defines how rows are colored based on field values.
 */
export const RowColorConfigSchema = lazySchema(() => strictObject({
  surface: 'this row color configuration',
  history: VIEW_HISTORY,
}, {
  field: z.string().describe('Field whose value is looked up in the `colors` map below to pick a row colour (typically a select/status field). The map is what does the colouring — with no `colors`, no row is ever coloured, whatever this field holds. Author-time diagnostic `view/row-color-without-colors` reports that combination.'),
  colors: z.record(z.string(), z.string()).optional().describe('Map of field value to row colour. The spellings that actually paint a row are not free-form: objectui `plugin-grid`\'s `useRowColor` hands a value already written as a complete Tailwind background class (`bg-red-200`) straight through, otherwise lower-cases and trims it and resolves it through its own closed vocabulary of colour NAMES (`red`, `blue`, `slate`, … each mapping to `bg-NAME-100`), and returns undefined for anything else. A hex, an `rgb()` or a CSS variable parses here, publishes, and colours no row — Tailwind v4 has no runtime, so no class can be fabricated from one. Author-time diagnostic `view/row-color-unresolvable-value` reports a value that cannot resolve.'),
}).describe('Row color configuration based on field values'));

/**
 * Visualization Type Schema
 * Whitelist of visualization types the user can switch between.
 * Maps to Airtable's "Visualizations" setting in Appearance panel.
 */
export const VisualizationTypeSchema = lazySchema(() => z.enum([
  'grid',
  'kanban',
  'gallery',
  'calendar',
  'timeline',
  'gantt',
  'map',
  'chart',
  'tree',
  'timesheet',
]).describe('Visualization type that users can switch to'));

/**
 * User Actions Configuration Schema (Airtable Interface parity)
 * Controls which interactive actions are available to users in the view toolbar.
 * Each boolean toggles the corresponding toolbar element on/off.
 *
 * `group` / `hideFields` / `rowColor` adopted from objectui's legacy `show*`
 * fold (`SHOW_FLAG_TO_USER_ACTION` in normalize-list-view.ts; ruled Option A on
 * objectui#5435): the ListView toolbar already honoured all three, but no
 * spec-valid document could declare them, so the fold's own output failed the
 * save gate. `group` defaults ON (`ua?.group !== false`) like the other core
 * toolbar controls, and `rowColor` defaults OFF (`=== true`): row colouring is
 * an opt-in affordance.
 *
 * `hideFields` defaults ON by maintainer ruling on #28912
 * (「Fable 评估（核对后） 同意立卡」, confirmed on the card:
 * 「#28911 和 #28912 都保留，按卡上写的做。」): a reader
 * can hide and show the view's columns without the author declaring it, and
 * `hideFields: false` is the opt-out. The old OFF default was copied from the
 * renderer's legacy `=== true` read, not chosen as product; the renderer now
 * reads `ua?.hideFields !== false`. The choice stays the reader's own: stored
 * on their list state on a view that declares `columns` or a saved view,
 * session-only on a system view with no `columns` (objectui#10694). D3 entry:
 * `list-view-hide-fields-default-on` (protocol 18).
 *
 * `editInline` defaults ON by maintainer ruling (2026-10-10, the v18 line:
 * 「乙 v18 把 spec 默认翻成 true,editInline: false 变成关法。」): a list view
 * is editable in place by default under the permission gate that already
 * exists, and `editInline: false` is the opt-out. The renderer reads an absent
 * key as this default; a boolean `inlineEdit` on the view folds into it, and
 * an explicit `editInline` wins (objectui#5144's one-vocabulary rule, whose
 * default value this flip changes and whose fold it leaves alone). D3 entry:
 * `list-view-edit-inline-default-on` (protocol 18).
 *
 * Name-collision note (same key NAME, different shape, on OTHER surfaces —
 * deliberate, each toggle is named after the config it gates): these three are
 * booleans HERE, while `rowColor` on the list view itself is a
 * {@link RowColorConfigSchema} (the colour rules this toggle exposes to users)
 * and `hideFields` on the record-details component is a `string[]` of field
 * names to omit. The describes below say which side of each pair this is.
 *
 * @see Airtable Interface → "User actions" panel
 */
export const UserActionsConfigSchema = lazySchema(() => strictObject({
  surface: 'this user actions configuration',
  history: VIEW_HISTORY,
}, {
  sort: z.boolean().default(true).describe('Allow users to sort records'),
  search: z.boolean().default(true).describe('Allow users to search records'),
  filter: z.boolean().default(true).describe('Allow users to filter records'),
  refresh: z.boolean().default(true).describe('Allow users to reload the view data from the backend without a full page reload. Governs only the wide toolbar\'s Refresh button (`compactToolbar: false`): the default toolbar has no Refresh, so the toggle changes nothing there.'),
  rowHeight: z.boolean().default(true).describe('Allow users to toggle row height/density'),
  group: z.boolean().default(true).describe('Allow users to change record grouping from the toolbar. Toggle only — the grouping itself is configured in the view-level `grouping` block.'),
  addRecordForm: z.boolean().default(false).describe('Add records through a form instead of inline'),
  editInline: z.boolean().default(true).describe('Allow users to edit records inline. On by default: a user who may update the object edits a cell in place with the field\'s type-aware widget (the same control the form uses), under the permission gate that already decides whether the object is editable at all. Declare `editInline: false` to make the list read-only in place.'),
  hideFields: z.boolean().default(true).describe('Allow users to hide/show fields from the toolbar (the affordance behind the view-level `hiddenFields` list). Boolean toggle — distinct from the record-details component\'s `hideFields`, which is an array of field names to omit. On by default: a reader hides and shows columns for themselves; declare `hideFields: false` to withhold the control.'),
  rowColor: z.boolean().default(false).describe('Allow users to configure row colouring from the toolbar. Boolean toggle — the colour rules themselves live in the view-level `rowColor` block. Off by default: row colouring is opt-in.'),
  buttons: z.array(z.string()).optional().describe('Custom action button IDs to show in the toolbar'),
}).describe('User action toggles for the view toolbar'));

/**
 * Appearance Configuration Schema (Airtable Interface parity)
 * Controls visual presentation options for the view.
 *
 * @see Airtable Interface → "Appearance" panel
 */
export const AppearanceConfigSchema = lazySchema(() => strictObject({
  surface: 'this appearance configuration',
  history: VIEW_HISTORY,
}, {
  showDescription: z.boolean().default(true).describe('Show the view description text'),
  allowedVisualizations: z.array(VisualizationTypeSchema).optional()
    .describe('Whitelist of visualization types users can switch between (e.g. ["grid", "gallery", "kanban"])'),
}).describe('Appearance and visualization configuration'));

/**
 * View Tab Schema (Airtable Interface parity)
 * Defines a tab in a multi-tab view interface.
 * Each tab references a named list view and can be ordered, pinned, or set as default.
 *
 * @see Airtable Interface → "Tabs" panel
 */
export const ViewTabSchema = lazySchema(() => strictObject({
  surface: 'this view tab',
  history: VIEW_HISTORY,
}, {
  name: SnakeCaseIdentifierSchema.describe('Tab identifier (snake_case)').meta({ title: 'Name' }),
  label: I18nLabelSchema.optional().describe('Display label').meta({ title: 'Label' }),
  icon: z.string().optional().describe('Tab icon name').meta({ title: 'Icon' }),
  view: z.string().optional().describe('Referenced list view name from listViews').meta({ title: 'List View' }),
  filter: z.array(ViewFilterElementSchema).optional().describe('Tab-specific filter criteria').meta({ title: 'Filter' }),
  order: z.number().int().min(0).optional().describe('Tab display order').meta({ title: 'Display Order' }),
  pinned: z.boolean().default(false).describe('Pin tab (cannot be removed by users)').meta({ title: 'Pinned' }),
  isDefault: z.boolean().default(false).describe('Set as the default active tab').meta({ title: 'Default Tab' }),
  visible: z.boolean().default(true).describe('Tab visibility').meta({ title: 'Visible' }),
}).describe('Tab configuration for multi-tab view interface'));

/**
 * User Filter Field Schema (ADR-0047)
 * One field exposed as a quick-filter control in the end-user filter bar.
 * Rendering details (widget, options) default to inference from the field
 * definition on the source object — authors only override when needed.
 *
 * Each property carries a `.meta({ title })` because `view.metadata-form.ts` enumerates
 * `userFilters.fields` as a repeater: the title is the English column head
 * Studio reads, and the form's declared row `label` repeats it so the i18n
 * extractor emits a catalog key per column (#30267).
 *
 * @see Airtable Interface → "User filters" panel (Dropdowns element)
 */
export const UserFilterFieldSchema = lazySchema(() => strictObject({
  surface: 'this user filter field',
  history: VIEW_HISTORY,
}, {
  field: z.string().describe('Field name on the source object (must exist — checked by reference diagnostics)')
    .meta({ title: 'Field' }),
  label: I18nLabelSchema.optional().describe('Display label override (defaults to the field label)')
    .meta({ title: 'Label' }),
  type: z.enum(['select', 'multi-select', 'boolean', 'date-range', 'text']).optional()
    .describe('Filter control type. Omit to infer from the field definition')
    .meta({ title: 'Type' }),
  options: z.array(strictObject({
    surface: 'this user filter option',
    history: VIEW_HISTORY,
    // Measured against the renderer that consumes these entries
    // (objectui `plugin-list/src/UserFilters.tsx` — `ResolvedOption`): it
    // declares exactly `label` / `value` / `color` plus a `count` it COMPUTES
    // from a data snapshot on every render. `count` is therefore not an
    // authoring key — an authored one is overwritten before it is read, which
    // is why it gets a wrong-layer prescription instead of being declared.
    guidance: {
      count: 'Per-option record counts are computed from the data, not authored. Set `showCount: true` on the filter FIELD to display them.',
    },
  }, {
    value: z.union([z.string(), z.number(), z.boolean()]).describe('Option value'),
    label: I18nLabelSchema.describe('Option label'),
    color: z.string().optional().describe('Option color token/hex'),
  })).optional().describe('Static options. Omit to derive from the field definition (select options / lookup records)')
    .meta({ title: 'Options' }),
  showCount: z.boolean().optional().describe('Show per-option record counts').meta({ title: 'Show Count' }),
  defaultValues: z.array(z.union([z.string(), z.number(), z.boolean()])).optional()
    .describe('Pre-selected values when the view loads')
    .meta({ title: 'Default Values' }),
}).describe('Quick-filter field configuration'));

/**
 * User Filters Schema (ADR-0047, Airtable Interface parity)
 * The end-user-facing quick-filter surface above a list. The author picks the
 * element style and which fields/presets are exposed; end users combine them
 * at runtime (session-scoped — selections never persist as metadata).
 *
 * Distinct from `ListView.filter` (the always-on base criteria) and from the
 * advanced filter builder (`userActions.filter` toggle).
 *
 * @see Airtable Interface → "User filters" panel (Elements: tabs / dropdowns)
 */
/**
 * CLOSED at **#5073** — the last shape #4001 批 18 left open in this file, and
 * the one that needed a protocol decision before strictness could touch it.
 *
 * ## Why it could not just be closed (the 批 18 blocker)
 *
 * objectui's renderer reads `config.allowAddTab` and renders an "add tab"
 * affordance from it (read points recorded in `liveness/view.json`, row
 * `list.userFilters`); its own `UserFiltersSchema` declared the key. The spec's did not —
 * and the difference between the two shapes was *exactly* that one key.
 *
 * That gap was not inert, because the metadata write path did NOT persist
 * `parsed.data` then: `saveMetaItem` validated with `safeParse` and stored the
 * ORIGINAL body verbatim, precisely so Studio-only auxiliary keys survived
 * (a `view` stores its parsed body since #20051). So an authored
 * `allowAddTab` was stripped only from the parse RESULT, which is discarded —
 * the stored document kept it and the renderer read it. **The capability
 * worked.** Closing the shape without declaring the key would have converted a
 * working, shipped config into a 422 whose message named a key the author was
 * right to write — this campaign's finding 7 (the platform's own authority
 * steering an author into deleting something that worked), not the silent-strip
 * defect the campaign exists to kill.
 *
 * ## The resolution: promote, then close (maintainer adjudication, 2026-08-04)
 *
 * `allowAddTab` is DECLARED here (additive), so the capability is discoverable
 * from the contract — JSON Schema, Studio's SchemaForm and an AI author all see
 * it, instead of it living only in one React file. Then the shape closes, in
 * the same change, so there is no intermediate state where the key is declared
 * but neighbours still vanish silently. Rejected alternative: judging it an
 * objectui-only extension (`SANCTIONED_LOCAL`), which would have made
 * `packages/spec` and objectui two sources of truth for one contract — the
 * fork #2231's derive-by-reference unification exists to prevent (PD#12).
 *
 * ⚠️ Scope of the promotion, and its RESOLUTION (#5236 → #6961). At promotion
 * time `allowAddTab` was described as declaring only that the tab bar RENDERS
 * an add-tab affordance: the button objectui rendered carried no click handler,
 * so it was presentational, and the narrower wording was deliberate — a
 * contract promising "end users can add presets" would have advertised a
 * capability the runtime did not deliver (PD#10). The maintainer then ruled
 * **A1 — implement, session-scoped** (#5236, 2026-08-06), objectui#3926
 * delivered it (`packages/plugin-list/src/UserFilters.tsx` — naming popover,
 * snapshot of the applied filters, component state only, remove affordance on
 * the added tab), and the `.describe()` below was upgraded back to the real
 * semantics. The narrowing was the interim state the ruling closed, not the
 * contract: the key now promises the behaviour, and PD#10 is satisfied by the
 * delivery rather than by the hedge.
 *
 * ## What closing flips, and why that flip is wanted (批 6e's question)
 *
 * 批 6e left this open pending "does anything rely on the strip to NARROW a
 * page-shaped block?". It does, and the relier is in this file:
 * {@link ObjectUserFiltersSchema} is `UserFiltersSchema.omit({ tabs,
 * showAllRecords, allowAddTab })`, and `.omit()` inherits the base's posture,
 * so closing this base flips `object-list-view.test.ts`'s pin from "drops the
 * page-only keys" to "rejects" them. That flip is CORRECT and wanted: the CLI
 * lint (`packages/lint/src/validate-list-view-mode.ts`) already reports a
 * `tabs`-carrying `userFilters` on an object view, so the two doors used to
 * disagree — the bespoke guard warning while the schema silently dropped.
 * Closing makes them agree. See {@link ObjectUserFiltersSchema} for why that
 * inheritance is not left bare.
 */
export const UserFiltersSchema = lazySchema(() => strictObject({
  surface: 'these user filters',
  history: VIEW_HISTORY,
}, {
  // `toggle` is DEPRECATED (ADR-0047 §3.4a): it overlaps `tabs` (presets) and
  // `dropdown` (per-field values) without adding expressive power, needs
  // per-field defaultValues to be useful, and authoring tooling no longer
  // offers it (None / Tabs / Dropdown only). Kept in the enum so existing
  // configs keep rendering; do not author new `toggle` filters.
  element: z.enum(['dropdown', 'tabs', 'toggle']).default('dropdown')
    .describe('Filter control style: "dropdown" (per-field value selectors) or "tabs" (named presets). "toggle" is deprecated.'),
  fields: z.array(UserFilterFieldSchema).optional()
    .describe('Fields exposed as quick filters (dropdown/toggle elements)'),
  tabs: z.array(ViewTabSchema).optional()
    .describe('Named filter presets rendered as tabs (tabs element). Reuses ViewTabSchema'),
  showAllRecords: z.boolean().optional()
    .describe('Show an "All records" tab before the presets (tabs element)'),
  allowAddTab: z.boolean().optional()
    .describe('Let end users add their own tab after the presets (tabs element): the affordance asks for a name and snapshots the filters currently applied as a new tab. SESSION-SCOPED — an added tab lives only for the current mount, is never written back as metadata (ADR-0047), and carries a remove control the authored presets do not. Page lists only — object views use `listViews` for named presets'),
}).describe('End-user quick-filter configuration (Airtable "User filters" parity)'));

/**
 * The prescription an author meets on an `addRecord` block that omits
 * `enabled` (#24692, ruling letter B′). The key is REQUIRED with no default:
 * the renderer draws the Add button only for an explicit `enabled: true`, so
 * the old `.default(true)` promised a button that `addRecord: {}` never drew.
 */
const ADD_RECORD_ENABLED_REQUIRED =
  '`addRecord.enabled` is required since @objectstack/spec 18.1.0 (ADR-0049 enforce-or-remove) — an '
  + '`addRecord` block that omits it draws no Add button, so the '
  + 'block must say whether the entry point is on. Write `enabled: true` to show the Add button '
  + '(`position` places it: `top`, the default, `bottom` or `both`), or `enabled: false` to declare '
  + 'it off. Run `os migrate meta --from 17` to list the mechanical edits for existing sources; '
  + '`--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * `addRecord.mode` / `addRecord.formView` — retired (#24692, ADR-0049
 * enforce-or-remove; ruling letter B′). No renderer ever read either key:
 * every Add opens the object's create form, which lays out by the object's
 * `fieldGroups` and leaves out every field marked `showOnCreate: false`
 * (#36425: an internal `formViews.create` or default `form` is no longer
 * loaded). How that form opens stays the renderer's. D2:
 * `add-record-mode-form-view-removed`.
 */
const ADD_RECORD_MODE_RETIRED =
  '`addRecord.mode` was removed in @objectstack/spec 18.1.0 (ADR-0049 enforce-or-remove) — no '
  + 'renderer ever read it: the Add button always opens the create form, never an inline row or a '
  + 'mode of its own choosing. Delete the key; the create form opens the way the object list\'s New '
  + 'opens it. Run `os migrate meta --from 17` to list the mechanical edits for existing sources; '
  + '`--write` applies the ones it can prove, and you apply the rest by hand.';

const ADD_RECORD_FORM_VIEW_RETIRED =
  '`addRecord.formView` was removed in @objectstack/spec 18.1.0 (ADR-0049 enforce-or-remove) — no '
  + 'renderer ever read it: the Add button opens the object\'s create form, never a named form. '
  + 'Delete the key. The create form lays out by the object\'s `fieldGroups`; to leave a field out of '
  + 'it, set `showOnCreate: false` on that field. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` '
  + 'applies the ones it can prove, and you apply the rest by hand.';

/**
 * Add Record Configuration Schema (Airtable Interface parity)
 * Configures the "Add Record" entry point for a list view.
 *
 * [#24692] Ruling letter B′ made this block say what renders: `enabled` is
 * REQUIRED (no default — `addRecord: {}` is refused instead of drawing
 * nothing), `position` defaults to `top` (where the renderer places an absent
 * position), and `mode` / `formView`, which no renderer read, are tombstoned.
 * The create form is the object's own: it lays out by the object's
 * `fieldGroups` and asks for every field not marked `showOnCreate: false`
 * (#36425: an internal `formViews.create`, `form` or `formViews.default` is no
 * longer loaded). The stored-row half of `enabled` is the D2
 * conversion `add-record-enabled-defaulted`, which writes the old default
 * (`true`) onto a block that omits it.
 *
 * @see Airtable Interface → "+ Add record" button
 */
export const AddRecordConfigSchema = lazySchema(() => strictObject({
  surface: 'this add record configuration',
  history: VIEW_HISTORY,
}, {
  enabled: z
    .boolean({ error: (issue) => (issue.input === undefined ? ADD_RECORD_ENABLED_REQUIRED : undefined) })
    .describe('Show the add record entry point — REQUIRED: `true` draws the Add button, `false` declares it off'),
  position: z.enum(['top', 'bottom', 'both']).default('top').describe('Position of the add record button: `top` (the toolbar, the default), `bottom` (under the list) or `both`'),
  mode: retiredKey(ADD_RECORD_MODE_RETIRED),
  formView: retiredKey(ADD_RECORD_FORM_VIEW_RETIRED),
}).describe('Add record entry point configuration'));

/**
 * The one answer an empty state gives to an author reaching for a call to
 * action inside it. Written for EVERY door that carries
 * {@link EmptyStateSchema}, the `VIEW_ROW_BOUND_GUIDANCE` way: the add-record
 * entry point is a list view's own `addRecord` block, and the `object-grid`
 * page block declares no authorable one at all, so a sentence pointing at
 * "this list view" would be a wrong answer on the grid.
 *
 * [#23004] Restated when the empty state gained its one `link`: an author
 * reaching for `action` or `button` is pointed at that link, the one next step
 * an empty state can name, and told that it opens a page or an address and runs
 * nothing. The add-record half is unchanged.
 */
const EMPTY_STATE_ACTION_GUIDANCE =
  'An empty state names its one next step with `link` — `{ label, url }`, a link the user follows to an '
  + 'in-app page or to an `http(s)://` or `mailto:` address, such as a how-to page. It runs no action, flow '
  + 'or script. An "add record" entry point is not part of it: on a list view, configure it in that '
  + 'view\'s own `addRecord` block.';

/** [#23004] The answer to a link target written flat on the empty state rather than inside `link`. */
const EMPTY_STATE_FLAT_LINK_GUIDANCE =
  'An empty state\'s link is one block that holds its text and its target together: '
  + '`link: { label, url }`.';

/** [#23004] The subject every refusal of an empty-state link's target opens with. */
const EMPTY_STATE_LINK_URL_SUBJECT = 'An empty-state link\'s `url`';

/**
 * [#23004] The one link an empty state carries — `{ label, url }`, both
 * required, and nothing else: the "one plain sentence and one action" an empty
 * page owes, as the consumer asked for it (a docs page, a how-to), and a link
 * only. An empty state invokes no action, flow or script.
 *
 * `url` is judged by {@link navigationTargetRefusal} — the ONE grammar for a
 * target the console's action runner opens, the same function a
 * `type: 'url'` action's `target` is judged by — so the door admits exactly
 * what the runner opens at the click. ⛔ No second URL predicate here: a change
 * to the admitted set is a change to `navigation-target.ts` and the runner
 * together. An empty `url` is answered by `.min(1)` alone, which also reaches
 * the published JSON Schema as `minLength`; the grammar itself is a refinement,
 * dropped from the published file and recorded in
 * `dropped-refinements.baseline.json`.
 *
 * Module-private: it is reached only as `EmptyStateSchema.link`, so it adds no
 * export of its own.
 */
const emptyStateLinkSchema = () => strictObject({
  surface: 'this empty-state link',
  history: 'A key an empty-state link does not declare would otherwise be dropped in silence, and the '
    + 'link would be drawn without it.',
  // `href`/`to`/`target` are the target's names in HTML, in the inline action
  // and in the registered action; `text`/`title` the text's names elsewhere.
  aliases: { href: 'url', to: 'url', target: 'url', text: 'label', title: 'label' },
}, {
  label: I18nLabelSchema
    .describe('Text of the link — a string, or an inline locale map resolved against the display locale'),
  url: z.string()
    .min(1, {
      error: `${EMPTY_STATE_LINK_URL_SUBJECT} is empty. Write the in-app path or the address the link `
        + 'opens, such as `/docs/connect` or `https://example.com/how-to`.',
    })
    .superRefine((url, ctx) => {
      // The empty string is `.min(1)`'s to name, once.
      if (url === '') return;
      const refusal = navigationTargetRefusal(url, EMPTY_STATE_LINK_URL_SUBJECT);
      if (refusal !== undefined) ctx.addIssue({ code: 'custom', message: refusal });
    })
    .describe(
      'Where the link goes — a target a `type: \'url\'` action opens: an in-app path that starts with `/` '
      + 'or `./` (such as `/docs/connect`), or an address that opens with `http://`, `https://` or '
      + '`mailto:`. Any other scheme, a protocol-relative `//host`, a bare relative path and a tab, line '
      + 'feed or carriage return are refused at parse; a template that opens with `${…}`, such as '
      + '`${ctx.origin}/docs`, is judged when it is clicked, after interpolation.',
    ),
});

/**
 * Empty State — what a record list draws in place of rows when it has none to
 * show: a heading, a line of text, an icon and, optionally, one link to
 * follow.
 *
 * [#20694] ONE declaration for every door that carries it, taken BY REFERENCE —
 * the list view's `emptyState` below and the `object-grid` page block's
 * (`ComponentPropsMap['object-grid'].emptyState`, `component.zod.ts`), the
 * `GroupingConfigSchema` precedent (#20831). It was an inline shape on the list
 * view until the grid's renderer started reading the same key; a second copy of
 * the shape for the grid would be a second thing to drift, and objectui's own
 * mirror of the grid's key follows this one, not the other way round.
 *
 * The extraction left the list view's accept set unchanged: a 28-value parse
 * corpus over its four doors (`ListViewSchema`, `ObjectListViewSchema`,
 * `ViewSchema.list`, the flattened overlay arm of `ViewMetadataSchema`) reads
 * the same success, parsed data, issue codes and paths before and after. The
 * one deliberate text change is {@link EMPTY_STATE_ACTION_GUIDANCE}, which now
 * reads true on both doors.
 *
 * [#23004] It gained one optional `link` — `{ label, url }`, see
 * {@link emptyStateLinkSchema} — for the maintainer's "one plain sentence and
 * one action" on an empty page, contract first (objectstack-ai/cloud#2776,
 * route letter A on objectstack-ai/cloud#2803). Taken by reference, the link
 * widens EVERY door at once: the list view's `emptyState` and the doors it
 * reaches, the `object-grid` page block's, and a list page's own
 * `interfaceConfig.emptyState` (`page.zod.ts`, #23005). It was declared ahead
 * of its renderer, with the planned marker on its describe. The renderer half,
 * objectstack-ai/objectui#12270 (objectui `b434f5f47`), is inside the console's
 * objectui pin, so the marker is dropped. Measured there (read points recorded
 * in `liveness/view.json`, row `list.emptyState`, and `liveness/page.json`,
 * row `interfaceConfig`): `ListView` hands `ListEmptyState` the `link`, which
 * draws it beside the add-record action in the empty branch of the `grid` and
 * `gallery` visualizations; `ObjectGrid` draws it in `DataEmptyState`'s action
 * slot; and `InterfaceListPage` hands `ListView` the page's own `emptyState`
 * ahead of the source view's. Each draws it through the
 * one shared `EmptyStateLink` (`@object-ui/components`), which follows it as a
 * `type: 'url'` action through the action runner, so a click opens what the
 * runner opens for that target.
 */
export const EmptyStateSchema = lazySchema(() => strictObject({
  surface: 'this empty state',
  history: VIEW_HISTORY,
  // `description`/`text`/`subtitle` are the words the neighbouring empty-state
  // vocabularies use for the secondary line; here it is `message`.
  aliases: { description: 'message', text: 'message', subtitle: 'message', heading: 'title', label: 'title', image: 'icon' },
  // An author wiring a CTA into the empty state is pointed at its one link,
  // and at the add-record entry point, which is a separate block where one
  // exists at all. A target written flat is pointed into the `link` block.
  guidance: {
    action: EMPTY_STATE_ACTION_GUIDANCE,
    button: EMPTY_STATE_ACTION_GUIDANCE,
    url: EMPTY_STATE_FLAT_LINK_GUIDANCE,
    href: EMPTY_STATE_FLAT_LINK_GUIDANCE,
  },
}, {
  title: I18nLabelSchema.optional().describe('Heading of the empty state'),
  message: I18nLabelSchema.optional().describe('Line of text below the heading'),
  icon: z.string().optional()
    .describe('Icon name drawn above the heading; a name that resolves to no icon draws the default empty-state glyph'),
  link: emptyStateLinkSchema().optional()
    .describe(
      'The one next step an empty list names: a link the user follows, `{ label, url }` — for example '
      + 'to the how-to page that explains what belongs here when nobody can add a row. It opens a page or '
      + 'an address and runs no action. The console draws it in a list\'s empty state (the `grid` and '
      + '`gallery` visualizations) and in an `object-grid` block\'s, beside the add-record action where '
      + 'one is offered.',
    ),
}));

/**
 * objectstack#36370 — a board lane's foot statistic (`kanban.summary`).
 *
 * Its own closed set, not the list footer's `ColumnSummaryConfigSchema`.
 * `count` counts the lane's records (the lane's own count, the one its header
 * shows); `sum` totals a number field over every record of the lane, `avg`
 * averages it, and `min` / `max` show its smallest / largest value
 * (`field` required for all four); `none` shows nothing, also over
 * `summarizeField`. objectstack#36520: the four aggregates are computed in the
 * query — one grouped aggregate over the board's filter and search, grouped by
 * the lane field, under the reader's permissions — never added up over the
 * cards a lane has loaded, so a lane longer than its page still shows the
 * whole lane's figure. A field the reader may not read shows no figure.
 *
 * objectstack#36871: the list view hands a board whose lanes it cannot know
 * before the query (lanes over a lookup field) the page of records it fetched
 * AND the query of that page, so that board asks the same read and its four
 * aggregates cover every record of each lane too. objectstack#37327: the same
 * read answers each lane's record count, so its `count` counts the whole lane,
 * as its lane header does, not the page it was handed; only a read that cannot
 * answer (no grouped door, a refusal, a cut answer) leaves the page's count,
 * marked `+`. Only a board handed its cards
 * without their query (records handed in whole) adds up a `sum` over those
 * cards, and draws none of the other three.
 */
export const KanbanLaneSummarySchema = lazySchema(() => z.discriminatedUnion('type', [
  strictObject({
    surface: 'this `none` lane statistic',
    history: VIEW_HISTORY,
  }, {
    type: z.literal('none'),
  }),
  strictObject({
    surface: 'this `count` lane statistic',
    history: VIEW_HISTORY,
  }, {
    type: z.literal('count'),
  }),
  strictObject({
    surface: 'this `sum` lane statistic',
    history: VIEW_HISTORY,
  }, {
    type: z.literal('sum'),
    field: z.string().min(1).describe('The number field the lane totals over all of its records (e.g. amount)'),
  }),
  strictObject({
    surface: 'this `avg` lane statistic',
    history: VIEW_HISTORY,
  }, {
    type: z.literal('avg'),
    field: z.string().min(1).describe('The number field the lane averages over all of its records (e.g. amount)'),
  }),
  strictObject({
    surface: 'this `min` lane statistic',
    history: VIEW_HISTORY,
  }, {
    type: z.literal('min'),
    field: z.string().min(1).describe('The field whose smallest value over all of the lane\'s records the lane shows (e.g. amount)'),
  }),
  strictObject({
    surface: 'this `max` lane statistic',
    history: VIEW_HISTORY,
  }, {
    type: z.literal('max'),
    field: z.string().min(1).describe('The field whose largest value over all of the lane\'s records the lane shows (e.g. amount)'),
  }),
]).describe('Lane foot statistic: none, the count of the lane\'s records, or the sum, average, minimum or maximum of a field over all of the lane\'s records'));

/**
 * Kanban Settings
 */
export const KanbanConfigSchema = lazySchema(() => strictObject({
  surface: 'this kanban configuration',
  history: VIEW_HISTORY,
  guidance: { limit: VIEW_ROW_BOUND_GUIDANCE },
}, {
  groupByField: z.string()
    .superRefine(groupByFieldCheck('kanban'))
    .describe(
      'Field to group columns by (usually status/select). NO leading or trailing whitespace: the '
      + 'board reads this name off every card verbatim, so a padded spelling collapses the whole '
      + 'board into one `Uncategorized` lane.',
    ),
  /**
   * The lanes the board draws, in order: stored option values of the
   * `groupByField` field. Without it a board grouped on a select field draws
   * one lane per declared option, so a lane the view's own `filter` always
   * keeps empty (a task board that filters out completed tasks still drawing
   * its `completed` lane) cannot be left off, and the lanes cannot be put in
   * any order but the options' own.
   *
   * Why an ordered list and not a `hideEmptyLanes` flag: a flag hides a lane
   * whenever its data happens to be empty, so a lane appears and disappears as
   * records move and an empty lane is no longer there to drop a card into; and
   * a flag cannot order. The list is stable, says which lanes and in what
   * order, and answers the measured case on its own.
   *
   * A CHOICE of lanes, ⛔ not a record filter. A record whose value is not in
   * the list lands in the board's `Uncategorized` lane, exactly as a record
   * whose value matches no lane does today, so the board never hides a record
   * the view selects. To keep records off the board, filter the view.
   *
   * Each entry has the grammar of a select option's stored `value`
   * (`SelectOptionSchema.value`), so a display label (`'In Progress'`) is
   * refused here rather than drawing a lane no record can fall into. Whether
   * each entry is an option of `groupByField`, and whether one is listed
   * twice, is judged where `groupByField` itself is judged against the bound
   * object (`validate-list-view-field-refs` in `@objectstack/lint`, which
   * `os validate` and the publish gate run): membership needs the object, and
   * keeping the duplicate check beside it leaves this key with no refinement
   * the published JSON Schema cannot state (`dropped-refinements.baseline.json`).
   *
   * ⛔ No spec-side default: absence keeps every board stored before this key
   * exactly as it was, one lane per option.
   *
   * What the board draws: the listed lanes and no others, in the order the
   * author wrote them; a record whose value is not listed lands in
   * `Uncategorized`. Without the key it draws one lane per option, in the
   * options' own order.
   */
  lanes: z.array(SystemIdentifierSchema)
    .min(1, { message: '`kanban.lanes` lists at least one lane. To draw one lane per option, omit the key.' })
    .optional()
    .describe(
      'The lanes the board draws, in this order: stored option values of the groupByField field '
      + '(the option `value`, not its label). Omit to draw one lane per option in the options\' own '
      + 'order. A record whose value is not listed is not hidden: it lands in the `Uncategorized` '
      + 'lane, as a record whose value matches no lane does. To keep records off the board, filter '
      + 'the view. List each value once.',
    ),
  summarizeField: z.string().optional().describe('Field to sum at top of column (e.g. amount)'),
  /**
   * objectstack#36370 — the statistic each lane shows at its foot
   * ({@link KanbanLaneSummarySchema}): `{ type: 'count' }` counts the lane's
   * records; `{ type: 'sum' | 'avg' | 'min' | 'max', field }` totals, averages,
   * or takes the smallest / largest value of a field over all of the lane's
   * records, computed in the query (objectstack#36520); `{ type: 'none' }`
   * shows nothing, also over a `summarizeField`. Without it a lane shows the
   * sum of `summarizeField` where that is set, as before this key, and nothing
   * otherwise.
   *
   * ⛔ No spec-side default: absence keeps a board stored before this key
   * exactly as it was.
   */
  summary: KanbanLaneSummarySchema.optional().describe(
    'The statistic each lane shows at its foot. `{ type: \'count\' }` counts the lane records; '
    + '`{ type: \'sum\', field: \'amount\' }` totals a number field over all of the lane records, '
    + '`avg` averages it, and `min` / `max` show its smallest / largest value, each computed by the query '
    + '(a field the reader may not read shows no figure); `{ type: \'none\' }` shows nothing. '
    + 'A list view board whose lanes come from a lookup field draws one page of records: its `count`, '
    + '`sum`, `avg`, `min` and `max` still cover every record of each lane (where the source cannot answer '
    + 'that read, `count` counts the page, marked `+`). '
    + 'Only on a board handed its records whole, '
    + 'without their query, does `sum` total the records handed in and `avg`, `min` and `max` show nothing. '
    + 'Takes precedence over summarizeField. Omit to keep summarizeField\'s sum, or no statistic without it.',
  ),
  /**
   * objectstack#36370 — whether a card names each field beside its value.
   * Absent means `true`, the card as boards drew it before this key; `false`
   * leaves the values alone.
   */
  showFieldLabels: z.boolean().optional().describe(
    'Whether each card names its fields beside their values. Omit for true (names shown); false shows the values alone.',
  ),
  /**
   * objectstack#36370 — whether a card leaves out a field that holds nothing.
   * Absent means `true`, the card as boards drew it before this key; `false`
   * keeps the field's row with an empty value, so every card of the lane
   * lines up.
   */
  hideEmptyFields: z.boolean().optional().describe(
    'Whether a card leaves out a field that holds no value. Omit for true (left out); false keeps the field with an empty value.',
  ),
  /**
   * objectstack#36423 — the counts a card shows at its foot. `comments: true`
   * shows how many comment threads of the record are open (top-level and not
   * resolved): the number the record page's comments icon shows, except a
   * reply whose parent was deleted (a thread of its own there) and a comment
   * not yet stamped with the record pair (`os migrate comment-parent-pair
   * --apply`; the record page reads by `thread_id`). `attachments: true`
   * shows how many files are attached to it (an object with `enable.files`).
   * Each is read for the whole board in one grouped read per counted object
   * over the cards it has loaded, never one read per card, under the reader's
   * permissions; where the server cuts that answer to its default page size,
   * one more grouped read over the cards it did not name, up to 20 in all.
   * A count of zero draws nothing. Absent, or a member absent or `false`:
   * that count is neither read nor drawn — the board as it was before this
   * key.
   *
   * An object, so a later foot item is one more member rather than a second
   * key. ⛔ No spec-side default.
   */
  cardFooter: strictObject({
    surface: 'this kanban card footer',
    history: VIEW_HISTORY,
  }, {
    comments: z.boolean().optional().describe(
      'Show how many comment threads of the record are open (not resolved). Omit or false: not shown, and not read.',
    ),
    attachments: z.boolean().optional().describe(
      'Show how many files are attached to the record (objects with enable.files). Omit or false: not shown, and not read.',
    ),
  }).optional().describe(
    'The counts each card shows at its foot, each read for the whole board over its loaded cards in grouped reads, never one per card. Omit to show none.',
  ),
  /**
   * [#16894] The one item-titled view config of the family that omitted this
   * key. `GalleryConfigSchema`, `TimelineConfigSchema`, `CalendarConfigSchema`,
   * `GanttConfigSchema` and `ListMapConfigSchema` all declare `titleField`
   * under the same name and the same `z.string()`; this schema is a
   * `strictObject`, so an author writing the key the board actually reads was
   * refused BY NAME while the renderer honoured it. Declared here under the
   * director seat's decision batch #87 (objectstack-ai/objectui#8367).
   *
   * OPTIONAL, deliberately — the shape `CalendarConfigSchema` already writes
   * down for this exact key. Absence resolves through the ADR-0079 record
   * display-name chain (`titleFormat` -> `displayNameField` -> type-aware
   * derivation -> `'Untitled'`), so requiring it would demand more than the
   * renderer reads, the exact shape the #13748 ruling forbids
   * (「不要求超过渲染器真正需要的」). `TimelineConfigSchema` and
   * `GanttConfigSchema` spell it required; they are the two siblings this
   * declaration does NOT copy.
   */
  titleField: z.string().optional().describe('Field displayed as the card title. Omit to fall back to the record display name (ADR-0079 resolver chain)'),
  columns: z.array(z.string()).describe('Fields to show on cards'),
}));

/**
 * List Chart View Configuration (Airtable-style)
 * Configures aggregate chart visualizations (bar/line/pie/area/scatter)
 * when used as a `type: 'chart'` ListView. Distinct from the full-featured
 * `ChartConfigSchema` in `chart.zod.ts` (which is for embedded reports).
 */
export const ListChartConfigSchema = lazySchema(() => strictObject({
  surface: 'this list chart configuration',
  history: VIEW_HISTORY,
}, {
  /**
   * Narrowed from `ChartTypeSchema` with `.extract()` rather than retyped.
   * Same five members as before — this is a de-duplication, not a widening —
   * but a member renamed in the chart taxonomy now fails here at build time
   * instead of leaving a second list quietly disagreeing with the first.
   */
  chartType: ChartTypeSchema.extract(['bar', 'line', 'pie', 'area', 'scatter'])
    .default('bar').describe('Chart visualisation type'),
  /**
   * ADR-0021 — the semantic-layer `dataset` this chart binds to. Selects
   * dimensions/measures BY NAME so the chart's numbers stay consistent with
   * every other surface using the same dataset. This is the single author-facing
   * shape (the legacy inline `xAxisField` + `yAxisFields` + `aggregation` query
   * was removed in the cutover).
   */
  dataset: SnakeCaseIdentifierSchema.describe('Dataset name to bind (ADR-0021)'),
  /** Dimension names (from the dataset) for X / group / split. */
  dimensions: z.array(z.string()).optional().describe('Dimension names — X/group/split'),
  /** Measure names (from the dataset) for the value axis. */
  values: z.array(z.string()).min(1).describe('Measure names — Y (at least one)'),
}).describe('List chart view configuration'));

/** The record anchors `calendar.initialDate` accepts beside a date-macro token. */
const CALENDAR_INITIAL_DATE_RECORD_ANCHORS = ['first_record', 'next_record'] as const;

/**
 * The accepted set of `calendar.initialDate`, as ONE pattern: a record anchor,
 * or a wrapped (`{…}`, optionally `${…}`), KNOWN date-macro token.
 *
 * ⛔ Not a second grammar. The token half is DERIVED at load from the
 * date-macro vocabulary's own sources — every `DATE_MACRO_TOKENS` member plus
 * the body of `DATE_MACRO_PARAM_RE` — and the wrapping is the one
 * `DATE_MACRO_WRAPPED_RE` accepts, so a token added to the vocabulary is
 * accepted here with no edit. It is spelled as a pattern rather than a
 * `superRefine` around `isDateMacroToken` so the published JSON Schema carries
 * the rule too (`pattern`), instead of a bare `string` that accepts what the
 * parse then refuses. The parity with `DATE_MACRO_WRAPPED_RE` +
 * `isDateMacroToken` is pinned in `calendar-config-initial-date.test.ts`.
 */
const CALENDAR_INITIAL_DATE_RE = new RegExp(
  '^(?:'
    + CALENDAR_INITIAL_DATE_RECORD_ANCHORS.join('|')
    + '|\\$?\\{(?:'
    + DATE_MACRO_TOKENS.join('|')
    + '|' + DATE_MACRO_PARAM_RE.source.replace(/^\^/, '').replace(/\$$/, '')
    + ')\\})$',
);

/**
 * The refusal text for a value outside {@link CALENDAR_INITIAL_DATE_RE}: it
 * names the value, both accepted forms and the vocabulary to read, and tells a
 * bare known token (`today`) the wrapped spelling to write.
 */
function calendarInitialDateRefusal(input: unknown): string {
  const bareToken = typeof input === 'string' && isDateMacroToken(input)
    ? ` \`${input}\` is a date-macro token written without its braces: write \`{${input}}\`.`
    : '';
  return `${JSON.stringify(input)} is not a calendar \`initialDate\`.${bareToken} `
    + 'Write one of two forms: a record anchor, `first_record` or `next_record`; or a wrapped '
    + 'date-macro token such as `{today}`, `{next_month_start}` or `{3_months_from_now}`, '
    + 'resolved each time the calendar opens (the full vocabulary is `DATE_MACRO_TOKENS` in '
    + '`@objectstack/spec/data`). Omit the key to open on today. A fixed date is not accepted: '
    + 'it goes stale as time passes, while a macro does not.';
}

/**
 * Calendar Settings
 *
 * [#13817] `startDateField` is the ONLY required key — measured against the
 * one renderer (objectui `plugin-calendar/src/ObjectCalendar.tsx`): an explicit
 * `titleField` wins when present, and in its absence the event title resolves
 * through the ADR-0079 record display-name chain (`titleFormat` →
 * `displayNameField` → type-aware derivation → `"Untitled"`). Requiring
 * `titleField` here would demand more than the renderer reads — the exact
 * shape the #13748 ruling forbids ("do not require more than the renderer
 * actually needs"). The date has no such fallback: without `startDateField`
 * there is nothing truthful to place events by, which is what
 * {@link checkListViewCalendarVisualization} enforces cross-field.
 */
export const CalendarConfigSchema = lazySchema(() => strictObject({
  surface: 'this calendar configuration',
  history: VIEW_HISTORY,
}, {
  startDateField: z.string().describe('Field providing the event start date/time'),
  endDateField: z.string().optional().describe('Field providing the event end date/time (defaults to a single-day event)'),
  titleField: z.string().optional().describe('Field displayed as the event title. Omit to fall back to the record display name (ADR-0079 resolver chain)'),
  colorField: z.string().optional().describe('Field to derive each event color from (it names a field, not a color): the option color declared on that field for the record value, else the value itself when it already is a color literal (hex, rgb() or hsl()) or a Tailwind color utility class (bg-…, text-…), else the default event color: a value that is no color is never turned into one'),
  /**
   * [#17054] The fifth binding, and the one this schema was missing while two
   * other faces of this same package already published it as a member: the
   * `object-calendar` flat-key prescription names it verbatim
   * (`OBJECT_CALENDAR_FLAT_FIELD_GUIDANCE` in `ui/component.zod.ts`) and that
   * block's `calendar` prop `.describe()` spells the config as
   * `{ startDateField, endDateField?, titleField?, colorField?, allDayField? }`
   * — text that ships to `content/docs/references/ui/component.mdx`. An author
   * who followed the prescription on a STORED VIEW was refused here by name.
   *
   * Declared rather than trimmed because the renderer honours it: at the
   * objectui pin `53ded82b` this repo builds against, `ListView`'s
   * `collectViewFields` reads `calendar.allDayField` into the fetch projection
   * (`plugin-list/src/ListView.tsx`) and its calendar branch forwards the
   * authored block onto the `object-calendar` node, where `getCalendarConfig`
   * resolves it; objectui#8026 then makes it load-bearing in the render itself.
   * It is a FIELD BINDING like its four neighbours, which is what separates it
   * from `defaultView` — the renderer's initial view mode, a UI preference with
   * its own declared home as an `object-calendar` component prop and no
   * business on a field-binding config.
   *
   * ⛔ No default field name. An undeclared `allDayField` leaves the renderer's
   * existing inference untouched (an event with no end date draws as all-day);
   * a DECLARED one is absolute — a record whose flag is absent or false is not
   * all-day, because letting the inference overrule a declared key is this
   * card's own defect inverted.
   */
  allDayField: z.string().optional().describe('Field carrying the all-day flag for each event (names a boolean field, not a value): a record whose flag is true is drawn as an all-day band rather than at a clock time, and one whose flag is absent or false is not all-day. Omit to leave the renderer inference in place — an event with no end date draws as all-day'),
  /**
   * The date the calendar opens on. Without it every calendar opens on the
   * current month, so a calendar whose records all fall months ahead (a
   * renewals calendar) opens on an empty grid and the author has no way to say
   * otherwise.
   *
   * Why it lives on this block and not beside `defaultView` (the initial view
   * MODE, an `object-calendar` component prop): a stored list view has no
   * other authorable home, and the two record anchors are defined in terms of
   * this block's own `startDateField` binding — the anchor is a question about
   * the view's records, not a widget preference.
   *
   * Spelling: no sibling view config (gantt, timeline, map) declares an
   * initial date or range, so there is nothing to mirror; `initialDate` names
   * where the calendar OPENS, and avoids the `default*` prefix, which on this
   * platform also reads as "fallback value" (`defaultValue`). Two console
   * facts were in view: the `calendar-view` node reads an authored, FIXED
   * `currentDate` (`ui/packages/types/src/zod/complex.zod.ts`,
   * `ui/packages/plugin-calendar/src/calendar-view-renderer.tsx#resolveAuthoredCurrentDate`),
   * the one producer of a fixed opening date, deliberately not admitted here because a date
   * stored on a view goes stale; and the same node retired `defaultDate` as
   * inert, which is a second reason not to spell this key `defaultDate`.
   *
   * Read where `ObjectCalendar` seeds its current date
   * (`ui/packages/plugin-calendar/src/initialDate.ts`): a token through the
   * client `resolveDateMacros`, a record anchor by its own one-row read.
   *
   * Two forms, and only two (see {@link CALENDAR_INITIAL_DATE_RE}): a record
   * anchor, or a wrapped, KNOWN date-macro token — the formula vocabulary the
   * platform already resolves in filter values and in a dashboard date
   * filter's `defaultValue` (`DATE_MACRO_TOKENS` / `DATE_MACRO_PARAM_RE`,
   * from which the accepted pattern is derived, so there is no second
   * grammar). ⛔ No fixed calendar date: a date stored on a
   * view goes stale as time passes — the same view opens on an ever older
   * month — while a macro such as `{next_month_start}` is resolved each time
   * the calendar opens, so it says the same thing tomorrow. ⛔ No bare
   * `'today'`: `{today}` is its one spelling, and an omitted key already
   * means today.
   *
   * ⛔ No spec-side `.default()`, for the reason the gantt `viewMode` gives: a
   * materialized default would write the key onto every parsed calendar and
   * read as an author choice. Absence means today, which is what every
   * calendar stored before this key did.
   */
  initialDate: z.string().regex(CALENDAR_INITIAL_DATE_RE, { error: (issue) => calendarInitialDateRefusal(issue.input) }).optional().describe("Where the calendar opens: the month, week or day the active view mode shows that holds this date; omit it to open on today. A record anchor: `first_record` opens on the earliest start date (the startDateField value) among the records the view's filter selects, `next_record` on the earliest on or after the viewer's today (a `date` start field compares as a calendar day), and either opens on today when no record qualifies. Or a wrapped date-macro token, resolved each time the calendar opens: `{today}`, `{next_month_start}`, `{current_quarter_start}`, `{3_months_from_now}` (the full vocabulary is `DATE_MACRO_TOKENS` and the parameterised `DATE_MACRO_PARAM_RE` grammar in `@objectstack/spec/data`); a fixed calendar date is not accepted, because it goes stale as time passes."),
}));

/**
 * Quick filter dimension for the Gantt toolbar.
 */
export const GanttQuickFilterSchema = lazySchema(() => strictObject({
  surface: 'this gantt quick filter',
  history: VIEW_HISTORY,
}, {
  field: z.string().describe('Record field / dot-path the dimension filters on'),
  label: z.string().optional().describe('Trigger label (falls back to the field label)'),
  options: z.array(z.union([
    z.string(),
    strictObject({
      surface: 'this gantt quick-filter option',
      history: VIEW_HISTORY,
      // Sibling contract: the user-filter option entry two blocks up spells the
      // display text `label` and the stored value `value`. Gantt's entry is the
      // same pair minus `color`, so the same near-misses apply.
      aliases: { text: 'label', title: 'label', name: 'label', key: 'value', id: 'value' },
    }, {
      value: z.union([z.string(), z.number()]),
      label: z.string().optional(),
    }),
  ])).optional().describe('Explicit option override for fixed enums'),
}));

/**
 * Gantt Settings
 *
 * Beyond the core timeline fields, the renderer supports a two-level
 * parent/child hierarchy (parentField/typeField), planned-vs-actual baselines,
 * dynamic grouping, a resource/workload view, hover tooltips and quick filters.
 *
 * CLOSED against unknown keys (#15469). This block used to end in
 * `.passthrough()` so renderer-ahead knobs could reach objectui's plugin-gantt
 * without a spec release. That window is shut: a `strictObject` applied and
 * then undone is two contracts on one surface (Prime Directive #12), and a
 * mistyped key (`colourField`) parsed green and rendered an uncoloured bar —
 * the exact silent class the calendar / timeline / map blocks already refuse.
 * The ten members the renderer read through the window
 * (`GANTT_CONFIG_EXTENSION_KEYS` in objectui `plugin-gantt/src/ObjectGantt.tsx`;
 * types from `GanttConfigExtensionFields` in `@object-ui/types/zod`, measured
 * at objectui pin `a472b07`) are declared below under "objectui-lifted
 * members", each at the type the renderer reads. A renderer knob now needs
 * its declaration here FIRST.
 */
export const GanttConfigSchema = lazySchema(() => strictObject({
  surface: 'this gantt configuration',
  history: VIEW_HISTORY,
}, {
  startDateField: z.string().describe('Field providing the task start date'),
  endDateField: z.string().describe('Field providing the task end date'),
  titleField: z.string().describe('Field displayed as the task title'),
  progressField: z.string().optional().describe('Field providing the task completion percentage'),
  dependenciesField: z.string().optional().describe("Field listing the task's predecessor (dependency) record ids"),
  colorField: z.string().optional().describe('Field to derive each bar color from (it names a field, not a color): the option color declared on that field for the record value, else the value itself when it already is a color literal (hex, rgb() or hsl()), else the default bar color: a value that is no color is never turned into one'),
  // Two-level hierarchy: a parent task id (summary bar) and a row type.
  parentField: z.string().optional().describe('Field holding the parent task id (builds the summary → step tree)'),
  typeField: z.string().optional().describe('Field whose value maps to task/summary/milestone'),
  // Planned-vs-actual reference bars.
  baselineStartField: z.string().optional().describe('Baseline (planned) start field'),
  baselineEndField: z.string().optional().describe('Baseline (planned) end field'),
  // Dynamic grouping: bucket leaf tasks under one synthesized summary per value.
  groupByField: z.string()
    .superRefine(groupByFieldCheck('gantt'))
    .optional()
    .describe(
      'Field to group leaf tasks by (synthesized summary rows). NO leading or trailing whitespace: '
      + 'the group accessor reads this name off every task verbatim, so a padded spelling drops '
      + 'every task into one ungrouped bucket.',
    ),
  // Resource / workload view.
  resourceView: z.boolean().optional().describe('Render a per-resource workload histogram instead of the timeline'),
  assigneeField: z.string().optional().describe('Resource field to bucket load by (resource view)'),
  effortField: z.string().optional().describe('Per-task load units (resource view; default 1)'),
  capacity: z.number().optional().describe('Per-resource capacity ceiling; loads above this flag overload'),
  // Hover tooltip + quick filters.
  tooltipFields: z.array(z.union([
    z.string(),
    strictObject({
      surface: 'this gantt tooltip field',
      history: VIEW_HISTORY,
      // This entry is a closed `{ field, label }` pair — exactly the shape
      // objectui's `GanttView` tooltip resolver reads. 批 18 closed it while
      // the PARENT was still `.passthrough()`, because strictness is per
      // object, not per subtree (the nested hole 批 13 found on `responsive`);
      // #15469 closed the parent too, so the whole gantt block is now one
      // posture.
      aliases: { name: 'field', fieldName: 'field', text: 'label', title: 'label' },
    }, { field: z.string(), label: z.string().optional() }),
  ])).optional().describe('Fields to surface in the hover tooltip, in display order'),
  quickFilters: z.array(GanttQuickFilterSchema).optional().describe('Multi-select filter dropdowns rendered above the chart'),
  autoZoomToFilter: z.boolean().optional().describe('When true (default), filtering zooms the range to the filtered tasks'),
  // Timeline granularity. The member list is measured from the renderer
  // (objectui plugin-gantt GanttView.tsx: GanttViewMode / VIEW_MODES), not
  // invented here. No spec-side `.default()` on purpose: the renderer's
  // absence behaviour is not a constant — an omitted `viewMode` lets a
  // persisted layout seed the granularity before falling back to 'day', so a
  // materialized default would read as an explicit author choice and defeat
  // that seeding (same reasoning as the map block's defaultless `zoom`/`center`).
  viewMode: z.enum(['day', 'week', 'month', 'quarter', 'year']).optional().describe("Timeline granularity — one column per day/week/month/quarter/year (also the resource-view column granularity; renderer default 'day')"),
  // ── objectui-lifted members (#15469) ──────────────────────────────────────
  // The ten keys plugin-gantt read through the former `.passthrough()` window,
  // declared at the types objectui's `GanttConfigExtensionFields` carries (pin
  // a472b07) so the two authoring faces derive from ONE vocabulary. All
  // optional; each describe says what the renderer does with the key.
  borderColorField: z.string().optional().describe('Field carrying a per-task alert stroke color — any CSS color or semantic palette name (red, orange, …): the bar keeps its fill and gains an outline plus halo in that color (e.g. red for overdue, orange for due-soon; typically a server-computed alert field). Empty or null means no stroke'),
  lockField: z.string().optional().describe('Field marking a row view-only (truthy means locked): a locked bar cannot be dragged or resized, its progress cannot be dragged, no dependency can be drawn from it and its inline-edit and edit/delete menu entries are hidden — clicking it (open drawer, jump) still works. Independent of the global readOnly; freezes individual levels while siblings stay editable'),
  objectField: z.string().optional().describe("Field carrying the row's OWN object API name, for mixed-object trees (a row set composing parent-object rows with child-object rows): the detail drawer and its full-page link follow each row's real object instead of the view's bound object. Empty or missing falls back to the bound object"),
  summaryExtent: z.enum(['children', 'self']).optional().describe("How a summary bar's span is computed. 'children' (renderer default) rolls the bar up from its children — min start, max end, duration-weighted progress — and ignores the record's own dates; 'self' renders the record's OWN start, end and progress and falls back to rollup only for records without dates (use it when the parent's schedule is authoritative, e.g. a shift plan whose work-order children are locked history)"),
  defaultCollapsedDepth: z.number().int().min(0).optional().describe('Auto-collapse tree nodes at or below this 0-indexed depth on first render (roots are depth 0): every node at that depth or deeper that has children starts folded; the user can still expand them. Omit to start fully expanded'),
  dependencyTypes: z.boolean().optional().describe('Whether the backing store persists dependency link TYPES (fs, ss, ff, sf); renderer default true. Set false when dependencies are bare predecessor ids: the link menu hides the type switcher (a switch would be silently reverted on refetch) and drag-created links are always finish-to-start'),
  timeZone: z.string().optional().describe("Business time zone, an IANA name such as 'Asia/Shanghai': the chart's calendar — shift bands, day columns, snapping, the today line, date labels — renders in this zone's wall time for every viewer instead of the browser's zone; a datetime value is still written as the real instant, and a date value as the calendar day it was dropped on in this zone's calendar (YYYY-MM-DD). An invalid name falls back to the browser zone with a console warning"),
  exportFileName: z.string().optional().describe("Base name for exported PNG and PDF files (e.g. the view's display label — the host's view schema often reaches the renderer stripped of label); falls back to the object schema label, then the object API name. A timestamp suffix is always appended"),
  interactions: strictObject({
    surface: 'this gantt interactions block',
    history: VIEW_HISTORY,
    aliases: { drag: 'move', dependencies: 'link', links: 'link' },
  }, {
    move: z.boolean().optional().describe('Bar and subtree dragging along the timeline (default true)'),
    resize: z.boolean().optional().describe('Edge resize grips that change a duration (default true)'),
    progress: z.boolean().optional().describe('The progress drag handle (default true)'),
    link: z.boolean().optional().describe('Dependency UI — the drag-to-link dots and the create/delete menu entries (default true)'),
  }).optional().describe('Per-interaction switches, each defaulting to true: allow bar moves but pin durations (resize: false), or keep the dependency UI read-only (link: false). They only narrow what readOnly and row locks already allow'),
  timeSegments: strictObject({
    surface: 'this gantt time-segments block',
    history: VIEW_HISTORY,
    aliases: { segments: 'bands', shifts: 'bands' },
  }, {
    dayStart: z.string().optional().describe("Clock time the shift-day begins, 'HH:mm' (24h); the day column starts here and runs 24h. Renderer default '00:00' (calendar day); for an 08:00 handover set '08:00'"),
    bands: z.array(strictObject({
      surface: 'this gantt shift band',
      history: VIEW_HISTORY,
      aliases: { name: 'label', title: 'label', from: 'start', to: 'end' },
    }, {
      key: z.string().optional().describe("Stable band id (e.g. 'day', 'night'); the renderer defaults to band plus the index"),
      label: z.string().describe('Display label for the band header (e.g. Day shift, Night shift)'),
      start: z.string().describe("Band start, 'HH:mm' (24h)"),
      end: z.string().describe("Band end, 'HH:mm'; when end is not after start the band crosses midnight"),
      color: z.string().optional().describe('Accent color (any CSS color) for the column tint'),
    })).describe('Ordered bands covering the 24h shift-day, beginning at dayStart'),
    showMidnight: z.boolean().optional().describe('Draw the dashed calendar-midnight (00:00) cue inside cross-midnight bands; renderer default true'),
  }).optional().describe('Shift segmentation for the day-mode timeline: splits each shift-day (starting at dayStart) into the configured bands — a two-tier header (date over band), per-band tints and drag/resize snapping to band boundaries. No shift concept is hardcoded; bands are pure config. Off when omitted'),
// Closed at #15469 (maintainer ruling A on the card, 2026-09-05): the
// renderer-ahead `.passthrough()` window that used to end this block is shut —
// an undeclared key is refused with the same named error the sibling view
// configs give, and a renderer knob is declared HERE before it is read.
}));

/**
 * Tree (tree-grid) Settings
 *
 * Renders a self-referencing object as an indented, expand/collapse tree-grid.
 * Flat records are nested via a single-parent pointer field (`parentField`).
 * Unlike a fixed-depth `grouping`, a tree handles arbitrary depth (org charts,
 * category trees, BOMs, nested comments). When `parentField` is omitted the
 * renderer auto-detects the object's `tree`/self-reference field.
 */
export const TreeConfigSchema = lazySchema(() => strictObject({
  surface: 'this tree configuration',
  history: VIEW_HISTORY,
}, {
  parentField: z.string().optional().describe('Single-parent pointer field (auto-detected from the object schema when omitted)'),
  labelField: z.string().optional().describe('Field rendered indented in the first column (defaults to "name")'),
  fields: z.array(z.string()).optional().describe('Additional fields rendered as flat columns alongside the label'),
  defaultExpandedDepth: z.number().int().min(0).optional().describe('Initial expansion depth (0 = roots only; omit = expand all)'),
// Closed at #15469 (same ruling as the gantt block above): the renderer-ahead
// `.passthrough()` window is shut. Measured before closing, at objectui pin
// a472b07: plugin-tree's `getTreeConfig` reads exactly the four keys declared
// here from the `tree` block — the undeclared read set was EMPTY, so the close
// declares nothing new and refuses only what no renderer ever read.
}));

/**
 * Timesheet (weekly entry grid) Settings
 *
 * Pivots the view's records into an editable row × weekday grid: one row per
 * distinct `rowFields` value tuple, one column per day of the displayed week,
 * and in each cell the `valueField` of the one record that row and day hold.
 * Typing a value creates or updates that record, clearing the cell deletes it,
 * and every write goes through the ordinary record door, so hooks, validation
 * and permissions judge each cell on its own. Row, day and week totals are
 * always shown. A cell that holds two or more records shows their sum and is
 * read-only, because one typed value could not say which record it changes.
 *
 * The week follows the viewer's locale for its first day; there is no period
 * key, because a week is the only window the renderer draws. Every key is
 * required: an unbound timesheet has nothing to pivot, and the renderer
 * refuses it with a "Timesheet configuration required" screen.
 */
export const TimesheetConfigSchema = lazySchema(() => strictObject({
  surface: 'this timesheet configuration',
  history: VIEW_HISTORY,
}, {
  rowFields: z.array(z.string()).min(1).max(3)
    .describe('One to three fields whose values key a row (e.g. ["project", "task"]); a record\'s values for these fields place it on its row, and a new row\'s values are written onto each record it creates'),
  dateField: z.string()
    .describe('Date field placing a record on a day column; the renderer fetches only the records whose value falls in the displayed week'),
  valueField: z.string()
    .describe('Numeric field (number, currency or percent) a cell shows and edits; row, day and week totals sum it'),
}));

/**
 * Map View Settings
 *
 * Configures the geospatial (`type: 'map'`) list view: which fields provide
 * marker coordinates and text, and the initial camera. The key set mirrors the
 * map renderer's documented config surface (objectui `plugin-map`, read by
 * `getMapConfig` in `ObjectMap.tsx` and documented in
 * `content/docs/plugins/plugin-map.mdx`) — every key here has a live read
 * there, and no renderer knob is admitted without one. Coordinates come from
 * either a `latitudeField`/`longitudeField` pair or a single combined
 * `locationField`; when no camera is declared the renderer fits the camera to
 * the queried records, which is why `zoom`/`center` carry no defaults — a
 * spec-side default would read as a declared camera and defeat that fit.
 *
 * Named `ListMapConfigSchema`, not `MapConfigSchema`: the `map` FLOW-NODE
 * config in `automation/builtin-node-config.zod.ts` already exports that name
 * (same collision, same resolution as `ListChartConfigSchema` vs the
 * `chart.zod.ts` `ChartConfigSchema`).
 *
 * Closed (strict) from the start, and the strictness stands on its own: it does
 * NOT rest on the renderer refusing an undeclared key, because nothing
 * downstream refuses one — measured by EXECUTING the renderer's declarations,
 * not by reading them (the read points are recorded by symbol in
 * `packages/spec/liveness/view.json`, row `list.map`):
 *
 * - **The block this face feeds is FLATTENED, not forwarded.** The list and
 *   object views copy it through a HAND-LISTED whitelist, a total map from
 *   every declared key to its flat spelling (`style` delivered as
 *   `mapStyle`), so all eight keys reach the product. An undeclared key IS
 *   dropped there, but by a whitelist and in SILENCE: no parse, no warning,
 *   no diagnostic of any kind.
 * - **The renderer's own zod schema does not close the set for the author.**
 *   It is closed with `.strict()` (objectui#5157), so its `safeParse` fails on
 *   an undeclared key and the map's config reader `console.warn`s it by name —
 *   but that reader consults the parse only to decide whether to warn, then
 *   returns a spread of the AUTHORED block, undeclared key and all. That
 *   spread is reached by objectui's own component-node `map` prop, never by
 *   this face's flatten product.
 *
 * ⛔ So relaxing this block to `passthrough` would hand the extra key to no
 * checker at all: it dies in the whitelist without a word, and the one schema
 * that could report it is warn-only. And this parse is the only place an
 * author is told ANYWHERE: `map` is not among objectui's list-view local
 * overrides, so objectui's own `ListViewSchema` imports THIS block by
 * reference and the document check on that side is this same schema. The two
 * key sets MIRROR each other, key for key. That parity was one key SHORT until
 * the `style` row below landed: the renderer's own schema declares `style` and
 * the map reads it (`schema.mapStyle || schema.map?.style`) while this block
 * did not declare it, so strictness here refused a style URL the renderer
 * honours — an author could not declare a map style through this face at all
 * (#18406, director decision batch #153 item 4). The two key sets match again,
 * and objectui's own plugin-map documentation lists `style` in the block, so
 * the divergence was against the documented surface, not merely against the
 * code. The gantt / tree blocks
 * above used to be this file's two `.passthrough()` exceptions (renderer-ahead
 * knobs); #15469 closed both, so every view config block here now refuses an
 * unknown key the same way. Strict means a misspelling is a loud parse error
 * instead of a marker silently falling back to default field names.
 */
export const ListMapConfigSchema = lazySchema(() => strictObject({
  surface: 'this map configuration',
  history: VIEW_HISTORY,
}, {
  latitudeField: z.string().optional().describe('Field providing the marker latitude (used with longitudeField)'),
  longitudeField: z.string().optional().describe('Field providing the marker longitude (used with latitudeField)'),
  locationField: z.string().optional().describe('Field providing a combined location — a "lat,lng" string or a { lat, lng } object — as the alternative to the latitudeField/longitudeField pair'),
  titleField: z.string().optional().describe('Field displayed as the marker title (popup heading, mobile record card, and what the map search box matches on)'),
  descriptionField: z.string().optional().describe('Field displayed as the marker description'),
  zoom: z.number().min(1).max(20).optional().describe('Initial zoom level (1-20). Omit to let the renderer fit the camera to the queried records'),
  center: z.tuple([z.number(), z.number()]).optional().describe('Initial camera center as [latitude, longitude]. Omit to let the renderer fit the camera to the queried records'),
  style: z.string().optional().describe('Map style URL — the MapLibre style document the renderer loads in place of the public demo tiles. The component-level `mapStyle` is read FIRST and wins when both are present; this is NOT the inline CSS `style` record a component node carries'),
}).describe('Map view configuration'));

// [#26677] `navigation.mode` retired members — the prescription each one
// answers with at parse (`enumWithRetiredValues`, `../shared/retired-key.ts`).
// Since #35854 the key itself is deprecated, which the FIX says; each member's
// own sentence keeps the history of its removal.
// Declared with `//` on purpose: an enum's error map consumes this, it is no
// documented surface (the `NAVIGATION_VIEW_RETIRED` placement note below).
//
// Maintainer ruling 2026-10-27 (record-page-v2 epic, ruling 1): an object has
// ONE default way to open a record — the drawer, which expands to the full
// page; `page` only for an object that declares it; `modal` retired; split and
// popover become a reader's own preference. The drawer and the full page are
// the same record page at two widths. The `navigation-mode-overlay-values-removed`
// conversion (ADR-0087 D2, `conversions/registry.ts`) strips a retired member
// from existing sources and stored rows, which lands them on the default.
const NAVIGATION_MODE_RETIRED_FIX =
  'Delete the value — an object\'s list opens a record one way for every reader: the record name '
  + 'opens the full page, and the icon beside it while the row is hovered opens the side panel; '
  + '`navigation.mode` itself is deprecated, so omit the key. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const NAVIGATION_MODE_RETIRED = {
  modal:
    "`navigation.mode: 'modal'` was removed in @objectstack/spec 18.3.0 (ADR-0087 D2) — a record opens "
    + 'in the drawer or as its full page, the same record page at two widths, so a centred dialog was '
    + 'a third surface for the same record. '
    + NAVIGATION_MODE_RETIRED_FIX,
  split:
    "`navigation.mode: 'split'` was removed in @objectstack/spec 18.3.0 (ADR-0087 D2) — whether the "
    + 'record opens beside the list is not a mode an author fixes for every reader of the list. '
    + NAVIGATION_MODE_RETIRED_FIX,
  popover:
    "`navigation.mode: 'popover'` was removed in @objectstack/spec 18.3.0 (ADR-0087 D2) — a record opens "
    + 'in the drawer or as its full page, the same record page at two widths, so a popover was a '
    + 'cramped fourth surface for the same record. '
    + NAVIGATION_MODE_RETIRED_FIX,
} as const;

/**
 * Navigation Mode Enum
 * How a page block that carries `navigation` (a list block, the timeline, an
 * embedded view) opens the record a reader clicks. `drawer` is the default:
 * the record opens in the side drawer, which expands to the full page — the
 * same record page at two widths. `page` opens the full page. On an object's
 * list (a list view, an object's `listViews`) the key is deprecated (#35854):
 * there the record's name opens the full page and the hover icon the side
 * panel, and only `none` still counts. `modal`, `split` and `popover` were
 * retired (#26677) and each is refused at parse with its prescription.
 */
export const NavigationModeSchema = lazySchema(() => enumWithRetiredValues([
  'drawer',     // Open the record in the side drawer, which expands to the full page (default); ignored on an object's list
  'page',       // Navigate to the record route; ignored on an object's list
  'new_window', // Open in a new browser tab; ignored on an object's list (write `openNewTab: true`)
  'none',       // No navigation (read-only list), on every surface
], NAVIGATION_MODE_RETIRED));

// [#16885] `navigation.view` retirement prescription — director decision batch
// #126 item 4 (maintainer ruling 2026-09-13, option B: retire). Declared with
// `//` on purpose: build-docs takes a file's first JSDoc per exported symbol,
// and this constant needs no doc page (the `LIST_VIEW_EXPORT_PDF_RETIRED`
// placement note, in `./list-view-export-options.ts` since #21229).
//
// The key promised "the form view to use for details" and nothing from spec to
// console ever resolved a view BY NAME. Its one read in the shipped console put
// the value in the second argument of `onNavigate` — the slot that otherwise
// carries the navigation-MODE token — so an authored name did not select a
// view, it SUBSTITUTED for the mode, and a consumer reading that argument
// against its closed `edit`/`view` vocabulary matched neither branch. Declared,
// consumed, and wrong: the one state that teaches an author something false.
//
// ⛔ No `os migrate meta` sentence: the house sentence is owed only where an
// ADR-0087 conversion covers the surface (`shared/retired-key.ts` module
// docblock). This retirement's ADR-0087 disposition is a D3 SEMANTIC entry
// (`list-view-navigation-view-retired`) — an author who wrote the key wanted a
// named detail layout, and stripping it mechanically would drop that intent
// without telling anyone which list view lost it.
const NAVIGATION_VIEW_RETIRED =
  '`view.list.navigation.view` was removed in @objectstack/spec 17.5.0 (ADR-0049 enforce-or-remove) '
  + '— it named the form view to open for a record detail, and no layer resolved a view by that '
  + 'name: the value was passed straight into the navigation-MODE argument of the console\'s '
  + '`onNavigate`, where anything other than `edit` or `view` matched no branch, so the key '
  + 'selected nothing and could silently deaden the row click. Delete the key; to choose what '
  + 'opens for a record, assign a `record` page to the object and let `isDefault` pick the one '
  + 'that opens — page assignment is the machinery that resolves a detail layout, and a list '
  + 'view\'s navigation block only decides HOW the detail is surfaced (its `size`, and on a page block '
  + 'its `mode`).';

/**
 * Navigation Configuration Schema
 */
export const NavigationConfigSchema = lazySchema(() => strictObject({
  surface: 'this navigation configuration',
  history: VIEW_HISTORY,
}, {
  /**
   * @deprecated [#35854] On an object's list (a list view, an object's
   * `listViews`) no longer picks how a record opens (maintainer ruling
   * 2026-11-20: 「废弃」). The console's object list has one rule for every
   * reader: the record's name opens the full page, and the icon beside the
   * name while the row is hovered opens the side panel. There `drawer`, `page`
   * and `new_window` still parse and change nothing — a list view that
   * declares one behaves as one that declares nothing; `none` still means the
   * rows open nothing (prefer `preventNavigation: true`), and
   * `openNewTab: true` opens the page in a new tab. A page block that carries
   * `navigation` (a list block, the timeline, an embedded view) still honours
   * every value: keep the key there. ADR-0087 D3 semantic entry
   * `navigation-mode-record-open-deprecated`. Kept in the shape so existing
   * metadata loads.
   */
  mode: NavigationModeSchema.default('drawer').describe(
    '[DEPRECATED] On an object\'s list (a list view, an object\'s `listViews`) no longer picks how a '
    + 'record opens: in the console the record name opens the full page and the hover icon beside it '
    + 'opens the side panel, for every reader. There `drawer`, `page` and `new_window` still parse and '
    + 'change nothing, so omit the key; `none` still means rows open nothing — prefer '
    + '`preventNavigation: true`. A page block that carries `navigation` (a list block, the timeline, '
    + 'an embedded view) still honours every value.',
  ),

  /**
   * [#16885] RETIRED — see {@link NAVIGATION_VIEW_RETIRED} above the schema.
   * The tombstone stays in the shape on purpose: `tsc` types the key `never`
   * and a value reaching a parse raises the prescription instead of a bare
   * unrecognized-key report.
   */
  view: retiredKey(NAVIGATION_VIEW_RETIRED),

  /** Interaction Triggers */
  preventNavigation: z.boolean().default(false).describe('Disable standard navigation entirely'),
  openNewTab: z.boolean().default(false).describe('Open the record\'s full page in a new browser tab when it is clicked; rows that open nothing stay that way, and a phone opens the page in place'),
  
  /**
   * [#2578] Width of the record drawer, as a coarse T-shirt bucket. Each
   * explicit bucket is a pixel cap the renderer clamps to the viewport
   * (`min(92vw, CAP)`): sm 480, md 720, lg 960, xl 1200, full 1600.
   *
   * `'auto'` (default) is the host's fixed default width, the same for every
   * object whatever its field count — nothing is derived from the object's
   * fields. The console's record side panel (opened from an object's list, from
   * the bare data page or an interface list page, and the drawer level over a
   * record page) opens at `min(92vw, 460px)`; a page
   * block's drawer opens at that block's own default (`min(960px, 60vw)` for
   * the grid, kanban, calendar, gantt and tree; 42rem for the list, gallery,
   * map and timeline). A width the reader drags is remembered and wins over
   * both `'auto'` and a bucket.
   *
   * The key has no effect where the record opens as a page rather than a
   * drawer (in the console every record opens as a page on a phone), nor on a
   * phone-width screen, where a block's drawer fills the screen.
   */
  size: z.enum(['auto', 'sm', 'md', 'lg', 'xl', 'full']).default('auto')
    .describe("Width bucket for the record drawer: 'auto' (default) keeps the host's fixed default width, the same for every object whatever its field count (the console's record side panel opens at 460px), or a coarse override sm/md/lg/xl/full (a 480/720/960/1200/1600px cap, always clamped to the viewport). A width the reader drags wins over either. Prefer this over the pixel `width`; it has no effect where the record opens as a page (in the console, every record on a phone), nor on a phone-width screen, where the drawer fills it."),

  /**
   * @deprecated [#2578 → `size`] A pixel/percent width cannot be authored blind:
   * the author (often an AI) does not know the client viewport. It is still
   * honoured, and where a renderer reads both keys an authored `width` wins over
   * `size` (the console's record drawer does), so new metadata sets `size` (or
   * omits it for `auto`) and leaves `width` out.
   */
  width: z.union([z.string(), z.number()]).optional().describe('[DEPRECATED → size] Pixel/percent width of the drawer (e.g. "600px"). A pixel width cannot be chosen at authoring time without knowing the client viewport — use the `size` bucket.'),
}));

/**
 * Loud top-level refusal for a retired `'pdf'` anywhere in `exportOptions`
 * (#8010). Without this, the prescription raised inside a union BRANCH is
 * buried in `invalid_union` sub-errors; with it, the union's own message IS
 * the prescription whenever the authored value — either spelling — declares
 * `'pdf'`. Every other union failure keeps zod's default message, with the
 * branch detail nested beneath it.
 */
const exportOptionsPdfUnionError = (issue: { input?: unknown }): string | undefined => {
  const input = issue.input;
  const declaresPdf = Array.isArray(input)
    ? input.includes('pdf')
    : (!!input && typeof input === 'object'
        && Array.isArray((input as { formats?: unknown }).formats)
        && ((input as { formats: unknown[] }).formats).includes('pdf'));
  return declaresPdf ? LIST_VIEW_EXPORT_PDF_RETIRED : undefined;
};

/**
 * [#17063] The retired `type: 'page'` list-view mount — prescriptions only.
 *
 * `page` was one member of the list-view `type` enum and `pageName` was its
 * binding: the view was to render nothing of its own and delegate to the
 * already-published page named by `pageName` (#13216, maintainer ruling
 * 2026-08-29, direction 1). Only the spec half was ever built. No renderer
 * routed the member — objectui's `ListView` switch shares its `default:` arm
 * with `case 'grid'`, and `isListViewVisualization('page')` is false — so a
 * page view drew an empty grid where the page was supposed to be, and the
 * three parse refusals that used to police the binding
 * (`checkListViewPageMount`) policed a mount that never mounted anything.
 *
 * Retired under ADR-0049 enforce-or-remove (maintainer ruling 2026-09-09,
 * decision batch #107 item 1, verbatim 「撤」), on the governing principle
 * 「已发布零消费的能力不因沉没成本获得豁免」. What replaces it: publish the page
 * and reach it from an app NAVIGATION item (`{ type: 'page', pageName }` on
 * `PageNavItemSchema`) — a different key on a different surface, and the page
 * mount that has always rendered.
 *
 * Two prescriptions, because this retirement removes two different KINDS of
 * authorable thing and they travel on different channels:
 *
 *   - {@link LIST_VIEW_PAGE_NAME_RETIRED} — `pageName` is a KEY, so it keeps a
 *     `retiredKey()` tombstone in the shape: `tsc` types it `never` and the
 *     parse raises the prescription instead of a bare unrecognized-key report.
 *   - {@link LIST_VIEW_TYPE_PAGE_RETIRED} — `'page'` was an enum VALUE, and an
 *     enum-value narrowing has no tombstone to hang a prescription on (the def
 *     survives, one value lighter). The enum's own `error` map carries it,
 *     keyed on `issue.input` so only the value that used to be legal gets the
 *     "was removed" message — the {@link LIST_VIEW_EXPORT_PDF_RETIRED}
 *     precedent in this same file, and `HookBodyCapability` /
 *     `object.managedBy: 'system'` before it.
 */
const LIST_VIEW_TYPE_PAGE_RETIRED =
  "'page' was removed from the list-view `type` enum in @objectstack/spec 17.5.0 "
  + '(ADR-0049 enforce-or-remove) — the delegating mount was declared on the spec side and never '
  + 'built, so no renderer ever routed the member: a page view fell through to the grid branch and '
  + 'drew an empty table where the page was supposed to be. Delete the member and pick a view type '
  + 'that draws rows (`grid` and its siblings); to put a published page in front of users, give the '
  + "app a navigation item instead — `{ type: 'page', pageName: '<page_name>' }` under the app's "
  + '`navigation`, which is the page mount that has always rendered. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const LIST_VIEW_PAGE_NAME_RETIRED =
  '`view.pageName` was removed in @objectstack/spec 17.5.0 (ADR-0049 enforce-or-remove) — it named '
  + "the page a `type: 'page'` view was to mount, and that mount was never built: no renderer read "
  + 'the key, so the named page was never reached and the view drew an empty grid. Delete the key; '
  + "to put a published page in front of users, give the app a navigation item — `{ type: 'page', "
  + "pageName: '<page_name>' }` under the app's `navigation` — which is a different key on a "
  + 'different surface and is the page mount that has always rendered. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * [#36496] Prescription for the retired list-view `bulkActions`.
 */
const LIST_VIEW_BULK_ACTIONS_RETIRED =
  '`view.list.bulkActions` was removed in @objectstack/spec 19.0.0 (ADR-0085) — the actions a selection '
  + 'of records offers are the object\'s, not one view\'s: the selection bar a grid shows once two or more '
  + 'rows are selected draws the same actions on every view of the object. Delete the key, and add '
  + "`'selection'` to the `locations` of each action it named; to order the bar, or to choose its buttons, "
  + "write the object's `actionLayout.selection` (`{ pinned, more }`). A view's own `bulkActionDefs` "
  + 'stay on the view: they lead the bar without the arm, and its 「More」 with it. '
  + 'The built-in bulk Delete no longer follows the list: a grid draws it wherever the object allows a '
  + 'delete, on every view with no `bulkActionDefs`, and a view with authored defs draws it only through a '
  + "`{ name: 'delete', operation: 'delete' }` def. "
  + 'Run `os migrate meta --from 18` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * [#17053] Prescription for the retired bare-string `sort` clause on the
 * list-view `sort` union.
 *
 * The seam this closes, and the reason the grade sat on the ASYMMETRY rather
 * than on the string: objectui ruled one sort spelling platform-wide — the
 * array (decision batch #77, 2026-09-07, option B) — and objectui PR #8758
 * executes it, so `convertSortToQueryParams` REFUSES a runtime string and
 * names the array form in its diagnostic. Until this change `ListViewSchema`
 * was the PRODUCER of exactly the documents that consumer refuses: a view
 * authored with `sort: 'created_at desc'` validated here, cleanly, and then
 * failed downstream — the contract minting a shape its consumer rejects, with
 * the author told off by the wrong layer.
 *
 * Like {@link LIST_VIEW_TYPE_PAGE_RETIRED} and
 * {@link LIST_VIEW_EXPORT_PDF_RETIRED}, this retires a VALUE spelling, not a
 * key: `sort` survives, one union arm lighter, so there is no `retiredKey()`
 * tombstone to hang a prescription on. The array member's own `error` map
 * carries it, keyed on `typeof issue.input === 'string'` so only the spelling
 * that used to be legal gets the "was removed" message — every other invalid
 * value keeps zod's default report.
 *
 * ⛔ `RecordRelatedListProps.sort` is deliberately NOT moved with it: that
 * string is the `'field'` / `'-field'` dialect normalised by objectui's own
 * `RelatedList.normalizeSortSpec`, it never reaches
 * `convertSortToQueryParams`, and retiring it was not ruled.
 */
const LIST_VIEW_SORT_STRING_RETIRED =
  'The bare string `sort` clause was removed from `view.sort` in @objectstack/spec 17.5.0 '
  + '(ADR-0049 enforce-or-remove) — the platform converged on ONE sort orthography, the array, '
  + 'and the consumer that lowers a list view\'s sort into a query now refuses a runtime string '
  + 'outright, so a view authored with the clause validated here and then failed at the renderer. '
  + 'Rewrite the clause as the structured array: `sort: \'created_at desc\'` becomes '
  + '`sort: [{ field: \'created_at\', order: \'desc\' }]`, and a bare field name '
  + '`sort: \'created_at\'` meant ascending, so it becomes '
  + '`sort: [{ field: \'created_at\', order: \'asc\' }]` — `order` is required on the entry and '
  + 'is written out rather than omitted; a comma-separated clause becomes one array entry per '
  + 'key, in the same order. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * [#24640] Prescription for the retired `filterableFields` key on the
 * list-view shape (ADR-0049 enforce-or-remove; maintainer ruling C, record
 * 6278975049, pulled into 18.0 by record 6279033298).
 *
 * The key carried two meanings and the declared one was never delivered. This
 * schema described it as the "legacy shorthand for `userFilters.fields`" — the
 * quick-filter bar — and the Studio form offered it as "Field names available
 * for filtering", while its one renderer (objectui's `ListView`, the
 * `filterFields` memo, fed by the app shell's object view) read it as the
 * Filter panel's field WHITELIST: the fields "Add filter" offers, a hidden
 * field included when named. No quick-filter chip ever came of it. The ruling
 * is that the platform carries no per-view Filter-panel whitelist at all, so
 * the key retires rather than being redescribed, and NO key replaces it.
 *
 * What covers the need now, and what the prescription says:
 *   - a curated end-user filter bar is `userFilters` (`userFilters.fields`);
 *   - the Filter panel offers every field the user may read — field read
 *     security decides, and a field the object marks `hidden: true` is not
 *     offered.
 *
 * ⛔ No conversion rewrites the key to `userFilters.fields`: that keeps
 * nothing an author saw (the whitelist goes and quick-filter chips appear).
 * The D2 conversion `view-list-filterable-fields-removed` DROPS it from stored
 * and authored view sources instead; the D3 entry
 * `list-view-filterable-fields-retired` carries the judgement it cannot make.
 */
const LIST_VIEW_FILTERABLE_FIELDS_RETIRED =
  '`view.list.filterableFields` was removed in @objectstack/spec 18 (ADR-0049 enforce-or-remove) — '
  + 'the key was declared as a shorthand for `userFilters.fields` (the quick-filter bar), but the one '
  + 'renderer that read it used it as a whitelist of the fields the Filter panel offers instead, so one '
  + 'key carried two meanings and drew no quick filter. Delete the key; no per-view Filter-panel '
  + 'whitelist replaces it. For a curated end-user filter bar, declare '
  + "`userFilters: { element: 'dropdown', fields: [{ field: '<field_name>' }] }`. The Filter panel "
  + 'offers every field the user may read: field read security decides, and a field the object '
  + 'definition marks `hidden: true` is not offered. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const VIEW_CALENDAR_ALLOWED_NEEDS_START_DATE =
  "`appearance.allowedVisualizations` includes 'calendar', so end users can switch this view to a "
  + 'calendar — but no `calendar:` block says which field supplies the event date. There is no '
  + 'truthful fallback: a date guessed by the renderer lands every record without that field on '
  + '"today", a plausible-looking, fully wrong screen. Declare `calendar: { startDateField: '
  + "'<date_field>' }` — only `startDateField` is required; the event title falls back to the "
  + "record display name (ADR-0079) — or remove 'calendar' from `allowedVisualizations`.";

/**
 * [#13817] The `appearance.allowedVisualizations` ⇄ `calendar` binding check —
 * ruled on #13748 (2026-08-31, option A "fix both halves"; this is the spec
 * half, objectui#7029 is the runtime half).
 *
 * A view declaring `appearance.allowedVisualizations: [... 'calendar']` with no
 * `calendar:` block used to parse clean; the switcher then rendered a clickable
 * calendar toggle, objectui invented `startDateField: 'due_date'`, and every
 * record without that field piled onto "today" (measured on hotcrm pinned at
 * `@objectstack/* 17.1.0` — all 9 leave requests on one cell). The renderer's
 * own refusal screen was unreachable because the synthesized config always
 * looked complete. Loud-over-silent: refuse at parse, naming the missing key.
 *
 * Only the block's `startDateField` is load-bearing — see the measurement note
 * on {@link CalendarConfigSchema} (it is that schema's one required key, so
 * requiring the block IS requiring `calendar.startDateField` and nothing more).
 *
 * ⚠️ Scope: `calendar` only — the measured defect. Whether `timeline` or
 * another visualization has the same shape is a separate finding to measure
 * first, not a rider here (the #13748 ruling says so in those words).
 *
 * ⚠️ [#16577] Scope, the OTHER axis: this check reads
 * `appearance.allowedVisualizations` and NOT `type`. A view that asks for a
 * calendar by BEING one — `type: 'calendar'` with no `calendar:` block —
 * parses CLEAN at all three doors, measured. That is not an unwatched
 * shape: it is the axis `checkViewCompleteness`'s `VIEW_BINDING_BLOCKS`
 * (`../kernel/functional-completeness.ts`) carries, at WARNING, under the
 * same ADR-0078 §1 rubric — refuse what renders NOTHING, warn what
 * degrades. The two axes are covered by two doors with complementary
 * coverage: the completeness check reads `type` only and is blind to
 * `allowedVisualizations`, this check reads `allowedVisualizations` only
 * and is blind to `type`. ⛔ Escalating the `type` axis to a refusal is NOT
 * ruled: it would refuse a shape 17.3.0 accepts, so it is a
 * published-surface narrowing and a separate finding — the same disposition
 * the `timeline` sentence above states. Both halves are pinned in
 * `view.test.ts`, so a change to either is a deliberate edit.
 *
 * ⚠️ [#16577] `viewType` is NOT a second spelling of `type` at any of these
 * doors: the two authoring doors refuse it as an unknown key, and the
 * `.strip()`ed overlay door DROPS it, so the view parses as the defaulted
 * `type: 'grid'` — an author who spells it reaches a grid, never a calendar.
 *
 * Attached with `.superRefine` at all three list-view doors, for the zod-4
 * reason that refinements block `.omit()`/key-overwriting `.extend()` so
 * derived shapes re-attach: the authoring terminal, `objects[].listViews.*`,
 * and the flattened runtime overlay arm — the door a Studio tenant or an
 * MCP/AI author writes through. (#17063 retired the page-mount check that used
 * to ride the same three attachment points; this one is now the only
 * object-level binding check the list-view doors carry.)
 *
 * Exported (#16489, the spec half of objectui#7715): a mirror built from
 * `ListViewSchema.shape` drops this check and re-attaches it with
 * `.superRefine(checkListViewCalendarVisualization)` — the measured 17.3.0
 * gap was exactly this rule, accepted by objectui's authoring door and refused
 * by the spec's publish door. Every spec door attaches this same binding, so
 * the export IS the check the schema runs — pinned in
 * `object-refinement-check-exports.test.ts`.
 */
export function checkListViewCalendarVisualization(
  view: { appearance?: { allowedVisualizations?: unknown } | null; calendar?: unknown },
  ctx: z.RefinementCtx,
): void {
  const allowed = view.appearance?.allowedVisualizations;
  if (!Array.isArray(allowed) || !allowed.includes('calendar')) return;
  if (view.calendar === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['calendar'],
      message: VIEW_CALENDAR_ALLOWED_NEEDS_START_DATE,
    });
  }
}

/** The remedy both chart-binding refusals close with — the top-level block, spelled out. */
const LIST_VIEW_CHART_BINDING_REMEDY =
  "Declare `chart: { dataset: '<dataset_name>', values: ['<measure_name>'] }`: `dataset` names the "
  + 'ADR-0021 dataset to plot, `values` at least one of its measures, and `dimensions` (the X / group '
  + 'axis) is optional. There is no default binding to fall back on: the renderer plots only the names '
  + 'the author wrote.';

/** [#22491] `type: 'chart'` with no binding at all — refused at `chart`. */
const LIST_VIEW_CHART_NEEDS_BINDING =
  "This list view is `type: 'chart'` but declares no `chart` block, so it binds no dataset and there is "
  + `nothing to plot. ${LIST_VIEW_CHART_BINDING_REMEDY} A view that is not meant to be a chart takes another \`type\`.`;

/**
 * [#22491] A `type: 'chart'` list view must bind a dataset — the view's
 * EFFECTIVE chart binding names a `dataset` and at least one measure.
 *
 * The binding is the top-level `chart` block (the read point is recorded in
 * `packages/spec/liveness/view.json`, row `list.chart`). [#25923] The legacy
 * `options.chart` bag this check used to read as the binding when no block
 * was declared is refused at every door now ({@link LIST_OVERLAY_OPTIONS_REFUSED}),
 * and a stored bag is folded onto `chart` before the row is served, so the
 * block is the only binding there is.
 *
 * - No block ⇒ one issue at `chart`.
 * - A declared `chart` block ⇒ nothing here: its own strict schema already
 *   requires `dataset` and `values`, at `chart.dataset` / `chart.values`.
 *
 * What such a view renders is a dead screen either way: before objectui#6152
 * round 15 (objectui `0253416`) the renderer fabricated a binding nobody wrote
 * (an aggregate over `'name'` / `'value'`); since then that floor is retired
 * and `ObjectChart` refuses on screen (`chart-missing-category-axis`).
 * ⛔ Never fabricate a default here either — only the author knows the dataset.
 *
 * Reads `type` as the door hands it: the authoring shapes apply the `grid`
 * default first; the overlay member reads the input side (no default), so a
 * PATCH that names no `type` is not judged — it shadows a view whose own
 * binding decides.
 *
 * ⚠️ Scope: `type: 'chart'` only. A view of another type that merely OFFERS a
 * chart (`appearance.allowedVisualizations`) is not judged: objectui's
 * `availableViews` gate asks the same resolver and never offers an unbound
 * chart, so that view degrades to its own type rather than rendering dead.
 *
 * Attached at the same three list-view doors as
 * {@link checkListViewCalendarVisualization}, and exported for the same
 * reason: a mirror built from `ListViewSchema.shape` re-attaches it.
 */
export function checkListViewChartBinding(
  view: { type?: unknown; chart?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (view.type !== 'chart' || view.chart !== undefined) return;
  ctx.addIssue({ code: 'custom', path: ['chart'], message: LIST_VIEW_CHART_NEEDS_BINDING });
}

/** [#34382] `type: 'timesheet'` with no `timesheet` block — refused at `timesheet`. */
const LIST_VIEW_TIMESHEET_NEEDS_BINDING =
  "This list view is `type: 'timesheet'` but declares no `timesheet` block, so the weekly grid has no "
  + "rows, day or value to pivot. Declare `timesheet: { rowFields: ['<field>'], dateField: '<date_field>', "
  + "valueField: '<number_field>' }`: `rowFields` names the 1 to 3 fields whose distinct values make the "
  + 'rows, `dateField` the date each record falls on, and `valueField` the number each cell edits. There is '
  + 'no default binding to fall back on. A view that is not meant to be a timesheet takes another `type`.';

/**
 * [#34382] A `type: 'timesheet'` list view must bind its grid: a `timesheet`
 * block naming its row fields, date field and value field.
 *
 * - No block ⇒ one issue at `timesheet`.
 * - A declared block ⇒ nothing here: {@link TimesheetConfigSchema} is strict
 *   and requires all three keys, at `timesheet.*`.
 *
 * Without the block the renderer has nothing to fall back on (only the
 * author knows which fields make the rows, the day and the value), so it
 * draws only its "configuration required" screen — the fully inert case
 * ADR-0078 §1 grades an error. The type is new in this release, so refusing
 * the block-less shape here narrows nothing a published version accepted;
 * the six older binding rows in `kernel/functional-completeness.ts` stay
 * warnings because escalating THEM would be that narrowing.
 *
 * Reads `type` as the door hands it, exactly as
 * {@link checkListViewChartBinding} does, and is attached beside it at the
 * same three list-view doors, exported for the same reason: a mirror built
 * from `ListViewSchema.shape` re-attaches it.
 */
export function checkListViewTimesheetBinding(
  view: { type?: unknown; timesheet?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (view.type !== 'timesheet' || view.timesheet !== undefined) return;
  ctx.addIssue({ code: 'custom', path: ['timesheet'], message: LIST_VIEW_TIMESHEET_NEEDS_BINDING });
}

/**
 * [#36403] The list view body's refusal of `columnState`. The key was never
 * declared on this authoring shape; it was a wire key of the stored `view`
 * row (see `VIEW_COLUMN_STATE_RETIRED`, further down, for the retirement and
 * its census). No conversion reaches a list view body, so this text names no
 * migration command — the author deletes the key by hand.
 */
const VIEW_LIST_COLUMN_STATE_RETIRED =
  '`listView.columnState` was removed in @objectstack/spec 19.0.0 (ADR-0049 enforce-or-remove) — it was '
  + 'never a list view key: it held one column order and set of widths the console once stored on a view '
  + 'row, and that layout is no longer applied. Delete the key. To ship a column order, list `columns` in that '
  + 'order (or set `fieldOrder`); to ship a width, set `width` on the column.';

// The refusal for a list view `columns` array that mixes the two spellings.
// Declared with `//` on purpose — the `LIST_VIEW_EXPORT_PDF_RETIRED` placement
// note applies: build-docs takes a file's first JSDoc per exported symbol, and
// this module-local constant needs no doc page.
//
// The two arms of `columns` are EXCLUSIVE and stay so: objectui's grid, its
// column spelling diagnostics and the Studio column inspectors all read the
// whole array in the spelling of its FIRST entry, so a mixed array accepted
// here would have its other-spelling entries dropped or misread downstream.
// What was wrong was the refusal: zod folds a failed union into a bare
// `Invalid input`, and the wire mapper then surfaced one branch's
// `columns.0: expected string, received object` — a sentence that reads as if
// column objects were illegal, which costs an AI author a wasted round. With
// this message the union's own head says what is wrong and how to repair it,
// and the wire mapper keeps a head that carries the schema's own sentence.
const LIST_VIEW_COLUMNS_MIXED =
  '`columns` mixes field-name strings and column objects, and one list takes one spelling: '
  + "either every entry is a field name (`['name', 'amount']`) or every entry is a column object "
  + "(`[{ field: 'name' }, { field: 'amount', width: 120 }]`). To configure some columns, write "
  + "the plain ones as objects too: `'name'` becomes `{ field: 'name' }`.";

/**
 * The `columns` union's own error: {@link LIST_VIEW_COLUMNS_MIXED} when the
 * authored array holds at least one string AND at least one object entry,
 * otherwise `undefined`, so every other failure keeps zod's default message
 * with the branch detail nested beneath it (the same contract as
 * `exportOptionsPdfUnionError`). It names a mix only; it never changes which
 * arrays parse.
 */
const listViewColumnsUnionError = (issue: { input?: unknown }): string | undefined => {
  const input = issue.input;
  if (!Array.isArray(input)) return undefined;
  const hasName = input.some((entry) => typeof entry === 'string');
  const hasObject = input.some((entry) => typeof entry === 'object' && entry !== null && !Array.isArray(entry));
  return hasName && hasObject ? LIST_VIEW_COLUMNS_MIXED : undefined;
};

/**
 * List View Schema (Expanded)
 * Defines how a collection of records is displayed to the user.
 *
 * **NAMING CONVENTION:**
 * View names (when provided) are machine identifiers and must be lowercase snake_case.
 * 
 * @example Standard Grid
 * {
 *   name: "all_active",
 *   label: "All Active",
 *   type: "grid",
 *   columns: ["name", "status", "created_at"],
 *   filter: [["status", "=", "active"]]
 * }
 * 
 * @example Kanban Board
 * {
 *   type: "kanban",
 *   columns: ["name", "amount"],
 *   kanban: {
 *     groupByField: "stage",
 *     summarizeField: "amount",
 *     columns: ["name", "close_date"]
 *   }
 * }
 */
/**
 * The unrefined SHAPE behind {@link ListViewSchema}, module-private.
 *
 * Split out for exactly one reason: zod 4 refuses `.omit()` on an object schema
 * that carries refinements (`".omit() cannot be used on object schemas
 * containing refinements"`, thrown at construction), and
 * {@link ObjectListViewSchema} is built by omitting `userFilters` from this
 * shape. So the shape stays refinement-free and BOTH terminals attach
 * {@link checkListViewCalendarVisualization} and {@link checkListViewChartBinding}
 * themselves — one function per check, attached at each door, no second copy
 * of either rule.
 *
 * ⛔ Not exported, deliberately: a top-level EXPORTED schema binding mints a
 * new protocol def in `json-schema.manifest/` and a full set of ratcheted
 * `authorable-surface/` keys, so publishing this shape would duplicate every
 * `ui/ListView` key under a second name (the same argument
 * {@link VIEW_METADATA_MEMBERS} records for the union's members).
 */
const ListViewShapeSchema = lazySchema(() => strictObject({
  surface: 'this list view',
  history: VIEW_HISTORY,
  guidance: {
    // [#36403] Never declared on this AUTHORING shape, and now retired from
    // the wire members too (`flattenedViewOverlayFields` / `viewItemWireFields`
    // tombstone it); an author who writes it here gets the retirement text.
    columnState: VIEW_LIST_COLUMN_STATE_RETIRED,
  },
}, {
  name: SnakeCaseIdentifierSchema.optional().describe('Internal view name (lowercase snake_case)'),
  label: I18nLabelSchema.optional(), // Display label override (supports i18n)
  // [#17063] `'page'` was REMOVED here (ADR-0049 enforce-or-remove). This is an
  // enum-VALUE narrowing, so there is no `retiredKey()` tombstone to hang the
  // prescription on — the enum's own error map carries it
  // ({@link LIST_VIEW_TYPE_PAGE_RETIRED}), keyed on `issue.input` so only the
  // value which used to be legal gets the "was removed" message. Every other
  // invalid value keeps zod's default message.
  type: z.enum([
    'grid',       // Standard Data Table
    'kanban',     // Board / Columns
    'gallery',    // Card Deck / Masonry
    'calendar',   // Monthly/Weekly/Daily
    'timeline',   // Chronological Stream (Feed)
    'gantt',      // Project Timeline
    'map',        // Geospatial
    'chart',      // Aggregate visualisation
    'tree',       // Self-referencing hierarchy (tree-grid)
    'timesheet'   // Editable row × weekday entry grid
  ], {
    error: (issue) => (issue.input === 'page' ? LIST_VIEW_TYPE_PAGE_RETIRED : undefined),
  }).default('grid'),
  
  /** Data Source Configuration */
  data: ViewDataSchema.optional().describe('Data source configuration (defaults to "object" provider)'),
  
  /**
   * Shared Query Config
   *
   * `columns` is the PROJECTION member of the per-view field composition
   * declared on `hiddenFields` / `fieldOrder` below: it is the candidate set
   * and the baseline order, `hiddenFields` subtracts from it, and `fieldOrder`
   * orders what survives. Neither of those two keys can add a field this list
   * omits. An EMPTY list declares no projection, so neither of them applies
   * (step 1 of the composition docblock below states the boundary).
   */
  columns: z.union([
    z.array(z.string()), // Legacy: simple field names
    z.array(ListColumnSchema), // Enhanced: detailed column config
  ], { error: listViewColumnsUnionError }).describe(
    'Fields to display as columns — the PROJECTION of the per-view field composition '
    + '`columns` x `hiddenFields` x `fieldOrder`: this list is the candidate set AND the '
    + 'baseline order; `hiddenFields` subtracts from it and `fieldOrder` orders what survives. '
    + '`hiddenFields` and `fieldOrder` cannot add a field omitted here. An empty list declares '
    + 'no projection, so neither of them applies: which columns show is then left to the '
    + 'renderer (objectui\'s `ListView` grid derives the object\'s default columns).',
  ),
  filter: z.array(ViewFilterElementSchema).optional().describe('Filter criteria (JSON Rules)'),
  /**
   * Sort order — the structured `{ field, order }[]` array, and only that.
   *
   * [#17053] The bare string clause (`"field desc"`) was REMOVED here. It was
   * carried "only for backward compatibility" pending its own deprecation
   * cycle; objectui#8221's decision batch #77 (2026-09-07, option B — one
   * spelling, the array) IS that cycle, and objectui PR #8758 already refuses
   * the string at the consumer. Leaving the arm declared kept this schema
   * minting documents its own consumer rejects. An enum-VALUE narrowing has no
   * tombstone to hang a prescription on, so the array member's `error` map
   * carries {@link LIST_VIEW_SORT_STRING_RETIRED}, keyed on `issue.input`.
   */
  /**
   * ⚠️ [#5074] CLOSED — the entry is the authoring shape and rejects the
   * console's row `id`. 批 18 closed it, hit a live 422, and reverted (#5070);
   * that revert was explicitly provisional pending this split.
   *
   * The close carries `direction → order`, the #4721 alias for the identical
   * tuple: `{ field, direction: 'desc' }` used to parse to `{ field, order:
   * 'asc' }` — a silently REVERSED sort, which is the reason closing this entry
   * was worth doing at all.
   *
   * What made the first attempt a regression: `view-metadata-schema.test.ts`
   * pins `sort: [{ id, field, order }]` as *"the exact shape
   * normalizeViewMetadata persists on a console column-sort PUT"*, and `id` is
   * a UI row identity objectui's sort builder stamps per row
   * (`crypto.randomUUID()`; read points recorded in `liveness/view.json`, row
   * `list.sort`), persisted verbatim because `saveMetaItem` stored the
   * original body (until #20051). **`.strip()` on a wire member could not rescue it** — it
   * re-opens the TOP level only, and this is a nested block reached through that
   * member. See {@link stripViewConsoleDecorations}, which removes the
   * decoration on the wire door instead, at every depth.
   *
   * `id` is still NOT declared: it is a React list key, and declaring it would
   * put a UI artifact on the authorable surface and teach an AI author to emit
   * one (批 18 Q1, two-axis rejection on record).
   */
  sort: z.array(strictObject({
    surface: 'this sort entry',
    history: VIEW_HISTORY,
    aliases: {
      // #4721: the same tuple under a different word. Edit distance cannot
      // reach it, and getting it wrong reverses the sort silently.
      direction: 'order',
    },
    guidance: {
      id: VIEW_CONSOLE_ROW_ID_GUIDANCE,
    },
  }, {
    // Titles mirror the shared `SortItemSchema` (`shared/enums.zod.ts`): this
    // entry is an INLINE shape, so titling that schema never reached it.
    field: z.string().meta({ title: 'Field' }),
    order: z.enum(['asc', 'desc']).meta({ title: 'Direction' }),
  }), {
    // Only the spelling that used to be legal gets the retirement message; a
    // number, an object, anything else keeps zod's default `invalid_type`.
    // Guarded on the ARRAY's own issue (`invalid_type` at this node) so a
    // string reaching a DESCENDANT — a misspelled `order`, say — is never
    // answered with a prescription about a clause the author did not write.
    error: (issue) => (
      issue.code === 'invalid_type' && typeof issue.input === 'string'
        ? LIST_VIEW_SORT_STRING_RETIRED
        : undefined
    ),
  }).optional(),
  
  /** Search & Filter */
  searchableFields: z.array(z.string()).optional().describe('Fields enabled for search'),
  /**
   * [#24640] REMOVED — described here as the `userFilters.fields` shorthand,
   * read by its one renderer as the Filter panel's field whitelist; ruled
   * retired with no replacement key (see
   * {@link LIST_VIEW_FILTERABLE_FIELDS_RETIRED}). Tombstoned rather than
   * deleted so the removal is audible in both channels an upgrading author
   * hits: `tsc` (the input type is `never`) and the parse (the prescription,
   * not a bare unrecognized-key report). The tombstone reaches every
   * list-view door built from this shape: `ListViewSchema`,
   * `ObjectListViewSchema` (a container's `list` / `listViews`, an object's
   * `listViews`), the flattened overlay arm and a page `list-view` node's
   * `properties`. ⚠️ Not a react page: the react `ListView` block's schema is
   * `ListViewSchema` (its curated `dataProps` never listed this key), but a
   * react page's props live in an opaque `source` string no door parses
   * against it — a boundary, stated rather than left to be discovered.
   */
  filterableFields: retiredKey(LIST_VIEW_FILTERABLE_FIELDS_RETIRED),

  /** User Filters (ADR-0047, Airtable Interface parity) */
  userFilters: UserFiltersSchema.optional()
    .describe('End-user quick-filter bar: dropdown/toggle fields or tab presets. Omit to let the renderer derive filters from select/boolean fields'),

  /** Grid Features */
  resizable: z.boolean().optional().describe('Enable column resizing'),
  compactToolbar: z.boolean().optional().describe('Collapse Group/Color/Density/Hide-fields into a single View settings popover. On by default: omitted or `true`, the renderer draws this compact toolbar; `false` draws the wide toolbar, one button per control. The compact toolbar draws no Refresh button, so `userActions.refresh` governs only the wide toolbar; pull-to-refresh is unaffected by either key.'),

  /** Selection */
  selection: SelectionConfigSchema.optional().describe('Row selection configuration'),

  /** Navigation / Interaction */
  navigation: NavigationConfigSchema.optional().describe('Configuration for item click navigation: the drawer size, and `preventNavigation` for a list whose rows open nothing (`mode` is deprecated — the record name opens the page, the hover icon the side panel)'),

  /** Pagination */
  pagination: PaginationConfigSchema.optional().describe('Pagination configuration'),

  /** Type Specific Config */
  kanban: KanbanConfigSchema.optional().describe('Kanban-board configuration — applies when the view renders as a kanban layout'),
  calendar: CalendarConfigSchema.optional().describe('Calendar configuration — applies when the view renders as a calendar layout'),
  gantt: GanttConfigSchema.optional().describe('Gantt-timeline configuration — applies when the view renders as a gantt layout'),
  gallery: GalleryConfigSchema.optional(),
  timeline: TimelineConfigSchema.optional(),
  chart: ListChartConfigSchema.optional()
    .describe('Chart binding — applies when the view renders as a chart. A `type: \'chart\'` view must bind one: it names the ADR-0021 `dataset` and the measures (`values`) the chart plots, and there is no default binding'),
  map: ListMapConfigSchema.optional().describe('Map configuration — applies when the view renders as a map layout'),
  tree: TreeConfigSchema.optional().describe('Tree/hierarchy configuration — applies when the view renders as a tree layout'),
  timesheet: TimesheetConfigSchema.optional().describe('Timesheet binding — applies when the view renders as a timesheet. A `type: \'timesheet\'` view must bind one: the row fields, the date field and the numeric value field the weekly grid pivots and edits'),

  /**
   * [#17063] REMOVED — the `type: 'page'` mount this key named was never
   * built. Tombstoned rather than deleted so the removal is audible in both
   * channels an upgrading author hits: `tsc` (the input type is `never`) and
   * the parse ({@link LIST_VIEW_PAGE_NAME_RETIRED} instead of a bare
   * unrecognized-key report). The reference itself is not gone from the
   * platform — `PageNavItemSchema.pageName` is the surviving spelling, on the
   * app navigation item, and it is the page mount that has always rendered.
   *
   * The two existence checks this key used to feed went with it: the
   * `validateCrossReferences` branch in `stack.zod.ts` and `validateViewPageRefs`
   * in `@objectstack/lint`. The nav item's own resolution
   * (`validate-nav-target-refs`) is untouched.
   */
  pageName: retiredKey(LIST_VIEW_PAGE_NAME_RETIRED),

  /** View Metadata (Airtable-style view management) */
  description: I18nLabelSchema.optional().describe('View description for documentation/tooltips'),
  sharing: ViewSharingSchema.optional().describe('View sharing configuration: who locked the view configuration'),

  /**
   * [#22611] The audience gate — the platform's one capability key, with the
   * app / navigation-item / action shape and meaning: a list of capabilities,
   * all required (ruling 6095014058, letter A). `sharing` above is ownership
   * and locking, NOT audience, and stays as it is. One describe with
   * `DashboardSchema.requiredPermissions` — see
   * {@link AUDIENCE_REQUIRED_PERMISSIONS_DESCRIPTION} for its clauses, including
   * why it says the gate is not enforced yet. Declared on the SHAPE, so it
   * reaches every list-view door built from it: `ListViewSchema`,
   * `ObjectListViewSchema` (a container's `list` / `listViews`, an object's
   * `listViews`), the view item's `config` and the flattened overlay arm.
   */
  requiredPermissions: z.array(z.string()).optional().describe(AUDIENCE_REQUIRED_PERMISSIONS_DESCRIPTION),

  /** Row Height / Density (Airtable-style) */
  rowHeight: RowHeightSchema.optional().describe('Row height / density setting'),

  /** Record Grouping (Airtable-style) — server-side, see {@link GroupingConfigSchema} (#14556). */
  grouping: GroupingConfigSchema.optional().describe('Group records by one or more fields — server-side: the groups and their header numbers come from an aggregate query over the whole filtered set, rows within a group are paged (see GroupingConfigSchema)'),

  /** Row Color (Airtable-style) */
  rowColor: RowColorConfigSchema.optional().describe('Color rows based on field value'),

  /**
   * Field Visibility & Ordering per View (Airtable-style)
   *
   * ## The composition, declared (#15184 ruling B, 2026-09-11)
   *
   * Three keys on this schema together build one field list, and they
   * COMPOSE — they are not three ways to say the same thing, and none of them
   * is a fallback for another:
   *
   * 1. `columns` is the **projection**: the candidate set and the baseline
   *    order. An EMPTY `columns` declares no projection, so steps 2 and 3 do
   *    not apply: which columns show is left to the renderer (objectui's
   *    `ListView` hands its grid no columns, and the grid derives the
   *    object's default ones).
   * 2. `hiddenFields` **subtracts** from that projection: every name it lists
   *    is removed. A name it lists that `columns` never projected subtracts
   *    nothing.
   * 3. `fieldOrder` **orders what survives**: it sorts the set left after the
   *    subtraction and never adds to it. A surviving column absent from
   *    `fieldOrder` sorts LAST, after every listed one, keeping its
   *    `columns`-relative order among its fellow unlisted columns; a name
   *    `fieldOrder` lists that did not survive orders nothing.
   *
   * ⛔ This is a DECLARATION of the order of application, not a precedence
   * rule between rival spellings: `columns` and `fieldOrder` never contradict
   * each other, because one selects and the other sorts.
   *
   * The composition was ruled into the contract rather than retired to one key
   * because it is the shape objectui's list-view renderer already applies —
   * `packages/plugin-list/src/ListView.tsx`, the `effectiveFields` memo, runs
   * these three steps in this order, with one more between steps 1 and 2: it
   * drops the columns field-level security denies the current user read on.
   * The ledger row
   * (`packages/spec/liveness/view.json`, `/props/list/children/fieldOrder`)
   * carries the measured citation; `view-field-order-composition.pin.test.ts`
   * holds this declaration and the accept set together.
   */
  hiddenFields: z.array(z.string()).optional().describe(
    'Fields to hide in this specific view — the SUBTRACTION of the per-view field composition '
    + '`columns` x `hiddenFields` x `fieldOrder`: each name listed here is removed from the '
    + '`columns` projection before `fieldOrder` orders the remainder. A name `columns` never '
    + 'projected subtracts nothing.',
  ),
  fieldOrder: z.array(z.string()).optional().describe(
    'Explicit field display order for this view — the ORDERING of the per-view field composition '
    + '`columns` x `hiddenFields` x `fieldOrder`: it sorts what survives `columns` minus '
    + '`hiddenFields` and never adds a field. A surviving column absent from `fieldOrder` sorts '
    + 'LAST, after every listed one, keeping its `columns`-relative order; a name listed here '
    + 'that did not survive orders nothing.',
  ),

  /** Row & Bulk Actions */
  rowActions: z.array(z.string()).optional().describe('Actions available for individual row items'),
  /**
   * [#36496] REMOVED in protocol 19 (maintainer rulings on the card: actions
   * are arranged on the object, split by list and record; all three kinds are
   * declared by the action). A selection's actions are the object's: an
   * action placed at `selection` is drawn on the selection bar of every grid
   * view of its object, and the object's `actionLayout.selection` orders the
   * bar. Tombstoned so the removal is audible in both channels (`tsc` and the
   * parse). The conversion `view-bulk-actions-to-action-selection` moves each
   * list onto its actions where the stack holds both; `bulkActionDefs`, a
   * view's inline defs, stay here.
   */
  bulkActions: retiredKey(LIST_VIEW_BULK_ACTIONS_RETIRED),
  bulkActionDefs: z.array(BulkActionDefSchema).optional().describe(
    'Rich bulk action definitions (schema-driven, executed via BulkActionDialog). Use a def for a '
    + "mass data-plane mutation ('update' with a `patch` / 'delete') that no action expresses, or for "
    + "an `operation: 'custom'` + `execution: 'aggregate'` entry that dispatches the "
    + 'action it NAMES once for the whole selection — the renderer injects `params._selectedIds: '
    + 'string[]` (read that on the server, not `recordId`) so a single call can produce one aggregate '
    + 'artifact (zip of QR codes, merged PDF, batch print). A rejection is one outcome for the whole '
    + 'selection; a run that moved some rows and refused others resolves with a `BulkActionResult` '
    + '(`{ succeeded, failed }`), a non-empty `failed` being a legal success answer. Per-row retry is '
    + 'replaced by re-running the action. `batchSize` does not apply (the call is never chunked); set `maxRecords` '
    + "on defs whose server work is expensive. For the PER-RECORD dispatch place the action at `selection` "
    + 'instead — it is promoted with the action\'s own label, params and `visible`; a '
    + "'custom' def without `execution: 'aggregate'` has no dispatcher and is refused at parse time"
    + '. Toolbar url/api actions can also interpolate the current selection via '
    + '`${ctx.selection.ids}` / `${ctx.selection.count}`.',
  ),

  /**
   * Conditional Formatting — the row rule. [#22228] The rule element is
   * declared once, in `shared/conditional-formatting.zod.ts`, because a field
   * definition mounts the same element for its cell rule
   * (`FieldSchema.conditionalFormatting`) and cannot import it from this
   * module. The aliases and the `rowColor` guidance this member carried moved
   * there with it.
   */
  conditionalFormatting: z.array(ConditionalFormattingRuleSchema).optional().describe('Conditional formatting rules for list rows'),

  /** Inline Edit */
  inlineEdit: z.boolean().optional().describe('Allow inline editing of records directly in the list view'),

  /** Export */
  // Object form adopted at #8010 (maintainer ruling 2026-08-12 — option A):
  // the spec published a bare format array while the only renderer (objectui
  // ObjectGrid) read `exportOptions.formats` — no declaration was both
  // type-legal and functional. The object form is now the contract; the legacy
  // bare array stays accepted and LIFTS to `{ formats: [...] }` at parse
  // (z.input keeps both spellings, z.output is the object form only).
  // `'pdf'` left the format enum in the same change (#1301 NOT_PLANNED) — the
  // enum error map and the union error above carry the prescription.
  exportOptions: z.union([
    z.array(ListViewExportFormatSchema).transform((formats) => ({ formats })), // Legacy: bare format array
    ListViewExportOptionsSchema,
  ], { error: exportOptionsPdfUnionError }).optional().describe(
    'Export configuration for the list toolbar export menu: `{ formats?, maxRecords?, includeHeaders?, fileNamePrefix?, streaming? }`. '
    + 'A bare format array is the legacy spelling and lifts to `{ formats: [...] }` at parse.',
  ),

  /** User Actions (Airtable Interface parity) */
  userActions: UserActionsConfigSchema.optional().describe('User action toggles for the view toolbar'),

  /** Appearance (Airtable Interface parity) */
  appearance: AppearanceConfigSchema.optional().describe('Appearance and visualization configuration'),

  /**
   * [#20301] REMOVED — ADR-0049 enforce-or-remove, triage verdict RETIRE by
   * the maintainer's #18900 criterion (mainstream named-view switching is
   * already delivered here, by `listViews`). The key parsed, was stored, and
   * drew nothing: a list view's own `tabs` has no reader, and objectui's
   * `TabBar` — the one component that would draw it — has zero production
   * mounts. The tab strip above an object's records is the saved-view
   * switcher (`ViewTabBar`), which renders one tab per named list view and
   * reads no `tabs` key. (`userFilters.tabs`, a different key of the same
   * element type, IS read and rendered — the page preset bar — and stays.)
   * Measured with lit controls and recorded on the ledger row
   * (`liveness/view.json`, `/props/list/children/tabs`).
   *
   * Tombstoned rather than deleted so the removal is audible in both channels
   * an upgrading author hits — `tsc` (the input type is `never`) and the parse
   * (the prescription, not a bare unrecognized-key report) — the `pageName`
   * precedent above on this same strict shape. The tombstone reaches every
   * list-view door built from this shape: `ListViewSchema`,
   * `ObjectListViewSchema` (a container's `list` / `listViews`, an object's
   * `listViews`) and the flattened overlay arm.
   *
   * ⛔ `ViewTabSchema` itself is NOT retired: `UserFiltersSchema.tabs` — the
   * page-only preset bar — reuses it and renders. D2: `view-list-tabs-removed`.
   */
  tabs: retiredKey(
    '`view.list.tabs` was removed in @objectstack/spec 17.5.0 (ADR-0049 enforce-or-remove) — no '
    + 'renderer ever mounted a tab bar for it, so authoring it drew nothing: the tab strip above an '
    + "object's records is the saved-view switcher (ViewTabBar), which renders one tab per named list "
    + 'view and never read this key. Delete the key, and move each tab you want to a named list view '
    + "under the object's `listViews` instead: the tab's `name` becomes the entry's key, its `label` "
    + "the entry's `label`, and its `filter` rules join the view's own `filter` on that entry (copy the "
    + "view's `columns` too); a tab whose `view` already named a list view needs nothing more. Every "
    + '`listViews` entry renders as a tab in the switcher. '
    + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  ),

  /** Add Record (Airtable Interface parity) */
  addRecord: AddRecordConfigSchema.optional().describe('Add record entry point configuration'),

  /** Record Count Display (Airtable Interface parity) */
  showRecordCount: z.boolean().optional().describe('Show record count at the bottom of the list'),

  /** Advanced: Allow Printing (Airtable Interface parity) */
  allowPrinting: z.boolean().optional().describe('Allow users to print the view'),

  /**
   * Empty State — {@link EmptyStateSchema} by reference (#20694), the same
   * declaration the `object-grid` page block carries.
   */
  emptyState: EmptyStateSchema.optional().describe('Empty state configuration when no records found'),

  /** ARIA accessibility attributes */
  aria: AriaPropsSchema.optional().describe('ARIA accessibility attributes for the list view'),

}));

/**
 * List View Schema (Expanded) — {@link ListViewShapeSchema} plus two binding
 * checks: `allowedVisualizations` ⇄ `calendar`
 * ({@link checkListViewCalendarVisualization}) and `type: 'chart'` ⇄ a dataset
 * binding ({@link checkListViewChartBinding}). See that shape for why shape and
 * checks are separate bindings. (#17063 removed the `type: 'page'` ⇄
 * `pageName` binding check with the mount it policed.)
 */
export const ListViewSchema = lazySchema(() =>
  ListViewShapeSchema
    .superRefine(checkListViewCalendarVisualization)
    .superRefine(checkListViewChartBinding)
    .superRefine(checkListViewTimesheetBinding));

/**
 * How a metadata list cell draws its value. The vocabulary is closed: each value
 * names a renderer the Studio metadata list ships.
 *
 * - `text` (the default): the value as written.
 * - `badge`: a short enum value, as a chip.
 * - `boolean`: a yes/no mark.
 * - `count`: how many entries an array or a keyed record holds.
 * - `list`: the entries of an array, joined; a single value as itself.
 * - `summary`: the scalar members of an object value, joined in key order.
 */
export const MetadataListCellTypeSchema = lazySchema(() => z.enum([
  'text',
  'badge',
  'boolean',
  'count',
  'list',
  'summary',
]).describe('How a metadata list cell draws its value'));

/**
 * One column of a metadata type's list: {@link ListColumnSchema} narrowed to the
 * three members a platform list declares. `field` names a key of the type's own
 * schema (or a dotted path into it), `label` is the English header, and `type`
 * picks the cell renderer from {@link MetadataListCellTypeSchema}.
 *
 * The header is translated through the same slot as the type's form field of
 * that path: `metadataForms.<type>.fields.<field>.label`.
 */
export const MetadataListColumnSchema = lazySchema(() => ListColumnSchema
  .pick({ field: true, label: true, type: true })
  .extend({
    field: z.string().min(1).describe('Key of the metadata type\'s schema: a top-level key, or a dotted path into it'),
    type: MetadataListCellTypeSchema.optional().describe('Cell renderer; `text` when absent'),
  })
  .describe('One column of a metadata type list'));

/**
 * The list layout of a metadata type in Studio: {@link ListViewSchema} narrowed
 * to its data binding and its columns, the list counterpart of a
 * {@link defineMetadataForm} layout. Build one with {@link defineList}.
 */
export const MetadataListViewSchema = lazySchema(() => ListViewShapeSchema
  .pick({ data: true, columns: true })
  .extend({
    columns: z.array(MetadataListColumnSchema).min(1).describe('Columns of the list, in display order'),
  })
  .describe('List layout of a metadata type: its schema binding and its columns'));

/**
 * [commit c459da6bc] Form-view select option — {@link SelectOptionSchema} minus the
 * per-option `default` key (maintainer-ruled narrowing, 2026-08-28, on the
 * objectui#6263 analysis; disposition 甲).
 *
 * `SelectOptionSchema` serves two surfaces, and only ONE of them reads
 * `default`:
 *
 * - **Object-field options** (`Field.select.options`): `default` is ENFORCED —
 *   `applyFieldDefaults` falls back to the option marked `default: true` when
 *   the field declares no `defaultValue` (#7246 ruling, PR #7388; `defaultValue`
 *   wins when both are declared). That face keeps the key, its alias rows
 *   (`isDefault`/`selected` → `default`) and its precedence pin, untouched.
 * - **Form-view options** (this shape): the key parsed clean and nothing read
 *   it — the engine's insert-path fallback consults the OBJECT definition's
 *   options, never a form view's, and no form renderer seeds a value from it
 *   (measured on objectui#6263: all three consuming controls drop it). A second
 *   default contract on the console was explicitly declined in the #7246
 *   ruling's rider, so the ADR-0049 declared-but-unenforced key is narrowed OUT
 *   of this face only.
 *
 * Derived structurally from `SelectOptionSchema.shape` (an Omit, not a copy) so
 * the two faces cannot drift apart key-by-key: every key the object-field
 * option shape gains or loses is gained or lost here too, minus exactly
 * `default` and — since #23809 — `kind`, the object field's lifecycle category,
 * which no form-view reader has. The alias table is the object face's minus the two rows that
 * pointed at the removed key; those spellings move to `guidance`, because an
 * alias row must name a key the shape accepts (`alias-integrity.test.ts`) and
 * suggesting a key the schema refuses is the `triggerPhrases` failure shape
 * `shared/strict-object.ts` documents. The census that gates this narrowing
 * (recorded in commit c459da6bc, part of the ruling) measured ZERO occurrences of
 * `default`/`isDefault`/`selected` inside form-view options across this tree,
 * the example apps and the published `*.metadata-form.ts` corpus, with the instrument's
 * positive control hitting the 40+ enforced object-field usages.
 *
 * The protocol-18 conversion `form-view-option-default-removed` strips the key
 * from stored sources; the guidance below carries the author-facing
 * prescription.
 */
export const FormSelectOptionSchema = lazySchema(() => {
  // An Omit at the SHAPE level: reuse every property schema by reference,
  // drop exactly `default`. (`.omit()` would also work, but building through
  // `strictObject` is what registers this surface's own aliases/guidance with
  // the alias-integrity audit instead of inheriting the object face's.)
  // [#23809] `kind` (the option's lifecycle category) is object-face only as
  // well: the stage renderers read it off the OBJECT field's options, and a
  // form view's option list relabels or subsets that field without owning its
  // lifecycle. It never entered this face, so the guidance below answers it.
  const { default: _objectFaceOnly, kind: _objectLifecycleOnly, ...formOptionShape } = SelectOptionSchema.shape;
  return strictObject({
    surface: 'this form-view select option',
    history:
      'Until the FormView vocabulary got its own option shape these keys were judged by the '
      + 'shared object-field option schema, so `default` parsed clean here while nothing on the '
      + 'form path read it.',
    // The object face's alias table minus the two rows that pointed at
    // `default` — an alias must prescribe a key the shape accepts, and those
    // two spellings are answered by `guidance` below instead.
    aliases: { text: 'label', name: 'label', title: 'label', key: 'value', id: 'value', colour: 'color', visible: 'visibleWhen', showWhen: 'visibleWhen' },
    guidance: {
      default:
        '`options[].default` on a form-view field was removed from the FormView vocabulary in '
        + '@objectstack/spec 17.3.0 (ADR-0049 declared-but-unenforced) — on this surface the key '
        + 'parsed clean and nothing read it: the insert-path default falls back to the OBJECT '
        + "definition's option list, never a form view's, and no form renderer seeds a value "
        + 'from it. Delete the key. Declare the pre-selected choice on the object definition '
        + 'instead — field-level `defaultValue`, or `default: true` on that field\'s own '
        + '`options` entry (both enforced there, with `defaultValue` winning when both are '
        + 'declared). Run `os migrate meta --from 17` to list the mechanical edits for existing '
        + 'sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
      isDefault:
        '`isDefault` is an object-field spelling: an OBJECT field\'s option list answers it with '
        + 'a rename to `default`, which is enforced there. Form-view options accept neither '
        + 'spelling — declare the pre-selected choice on the object definition (field-level '
        + '`defaultValue`, or `default: true` on that field\'s own `options` entry).',
      selected:
        '`selected` is an object-field spelling: an OBJECT field\'s option list answers it with '
        + 'a rename to `default`, which is enforced there. Form-view options accept neither '
        + 'spelling — declare the pre-selected choice on the object definition (field-level '
        + '`defaultValue`, or `default: true` on that field\'s own `options` entry).',
      kind:
        '`kind` is not a form-view option key: an option\'s lifecycle category (`open` / `won` / '
        + '`lost`) belongs to the OBJECT field, where the record path and the other stage renderers '
        + 'read it. Delete it here and declare `kind` on that field\'s own `options` entry.',
    },
    // Same editability boundary as the object face (#8201): an option is
    // offered or withheld, never shown-but-unselectable.
    guidanceSets: [SELECT_OPTION_EDITABILITY_GUIDANCE],
  }, formOptionShape).describe(
    'Form-view select option — the object-field option shape minus the per-option `default` and '
    + '`kind` keys (declare the pre-selected choice on the object definition: field-level '
    + "`defaultValue`, or `default: true` on that field's own `options` entry; declare `kind` there too).",
  );
});

/**
 * Non-recursive half of {@link FormFieldSchema} — every key except the
 * recursive `fields`.
 *
 * Split out so the recursion can be TYPED. `z.lazy()` needs an explicit
 * annotation to break the circular inference, and the `z.ZodType<any>` this
 * schema used to carry made `FormField` resolve to `any` for every consumer
 * (#4171): a precise 30-key contract silently reduced to a type that constrains
 * nothing, with no compile error anywhere to say so. Inferring the base and
 * closing the recursive loop in the type instead keeps the keys derived from the
 * schema — the `QueryAST` pattern in `data/query.zod.ts`.
 *
 * Still `lazySchema`-wrapped: splitting the literal out of the exported schema's
 * factory would otherwise have moved its construction back to module load, which
 * is the allocation `lazySchema` exists to defer.
 */
/**
 * [#4001 批 18] Deliberately still a BARE `z.object` — and the ledger row for
 * this site is a measurement artifact, not open surface.
 *
 * Two reasons were recorded; #6619 retired one of them and left the other
 * standing, which is why the posture here did not move with the fold:
 *
 * 1. **The posture here was never the live one.** This base is module-private
 *    and has exactly ONE consumer, {@link FormFieldSchema}, which applies
 *    `.strict()` after extending it (ADR-0089 D3a). An unknown form-field key
 *    is already rejected at the only door; the ledger reads `strip` because it
 *    counts the BASE, and the base is not a door. Still true — and it is why
 *    this site takes `strictObjectError` rather than `strictObject`: the fold
 *    is a change to what the message can SAY, and closing this shape as a side
 *    effect would have been an acceptance change smuggled in with it.
 * 2. ~~It already carries a bespoke error map.~~ **Retired by #6619.** The
 *    ADR-0089 map that resolves the `visibleWhen` / `visibility` pair is no
 *    longer bespoke: it is `VISIBILITY_STRICT_OPTIONS`, a shared `strictObject`
 *    options fragment whose prescription rides the template's set-keyed
 *    `guidance` channel. `strictObjectError` builds exactly the map
 *    `strictObject` would and registers the surface with
 *    `alias-integrity.test.ts` — the audit this site used to sit outside — with
 *    the shape left open for the extension to close.
 *
 * `extraKeys: ['fields']` is the base/extension boundary the helper documents:
 * the candidate list is read from THIS shape, and `fields` is declared one
 * level up by the extension that also closes it, so naming it here is what
 * keeps `feilds` pointing at `fields` instead of at `field`.
 *
 * Spelled as a literal `z.object(shape, { error: strictObjectError(…) })`
 * rather than through a wrapper on purpose: the strictness ledger's AST reader
 * (`scripts/lib/strictness-ledger.ts`) recognises the `z.object(` idiom and
 * counts this site's OPEN posture — the row `ui/view.zod.ts` carries as its
 * one `authorable` strip site. A wrapper would hide the site from the
 * instrument entirely, which is a gate going quiet, not a posture change.
 *
 * The nested `keyField` block below IS converted: strictness does not recurse,
 * so a closed parent said nothing about it.
 */
/**
 * [#21180] Prescription for the retired `publicPicker` block on a form field
 * (ADR-0087 D2, immediate retirement, no alias window).
 *
 * The block opted a lookup / `master_detail` / `user` field on an ANONYMOUS
 * public form into a record-search picker served by an unauthenticated route
 * (`GET /forms/:slug/lookup/:field`). The maintainer's ruling E on #21079
 * (comment 5933054144) retired the capability outright and reversed the
 * #7467 ruling that had declared the key: anonymous public forms no longer
 * take lookup, `master_detail` or `user` fields at all, and the route is
 * deleted. What survives is the resolve route's strip, now unconditional —
 * those three field types are always left off the anonymous rendering — so a
 * form cannot expose record search to the internet by any declaration.
 *
 * The key stays in the shape as a {@link retiredKey} tombstone so `tsc` types
 * it `never` and the parse refuses it with this text instead of a bare
 * unrecognized-key report; `form-field-public-picker-removed`
 * (`conversions/registry.ts`) strips it from stored sources.
 */
const FORM_FIELD_PUBLIC_PICKER_RETIRED =
  '`view.form.sections[].fields[].publicPicker` was removed in @objectstack/spec 17.6.0 (ADR-0087 D2) '
  + '— an anonymous public form no longer offers record search: lookup, `master_detail` and `user` '
  + 'fields are always left off the anonymous rendering, and the anonymous record-search route '
  + '(`GET /forms/:slug/lookup/:field`) no longer exists. Delete the key (the whole `publicPicker` '
  + 'block). To let a visitor choose from a fixed list, use a `select` field with static `options`; '
  + 'to let them pick an existing record, put the form behind sign-in. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * [#23543 F4] Prescriptions for the retired `visibleOn` key on a form field and
 * on a form section (ADR-0089 D2, retired at 18 by the maintainer's ruling F4 A).
 *
 * `visibleOn` was the form view's first spelling of the conditional-visibility
 * predicate. ADR-0089 unified the predicate under `visibleWhen`, and through 17
 * both shapes declared `visibleOn` as a deprecated alias that a `.transform`
 * folded onto `visibleWhen` at parse — so the old spelling was accepted without
 * a word, and the D2 conversion `view-visibleOn-to-visibleWhen` (protocol 15)
 * that should have expired it could not retire alone. The ruling retired the
 * key: both shapes carry a {@link retiredKey} tombstone, `tsc` types it `never`,
 * the parse refuses it with this text, and the fold is gone. Stored form views
 * keep loading: every stored-row rehydration seam replays the retired
 * conversion, so a `sys_metadata` row written with `visibleOn` reaches this
 * schema as `visibleWhen`. No `os migrate meta` sentence, on purpose: the
 * rename belongs to protocol 15, below `MIGRATION_SUPPORT_FLOOR`, so the tool
 * lists no edit for it.
 */
const FORM_FIELD_VISIBLE_ON_RETIRED =
  '`view.form.sections[].fields[].visibleOn` was removed in @objectstack/spec 18 (ADR-0089 D2) — it was '
  + 'the form view\'s deprecated spelling of the conditional-visibility predicate, which the parse folded '
  + 'into `visibleWhen` until this release. Use `visibleWhen`. Rename the key; the value (a CEL predicate) '
  + 'is unchanged. Where a field writes both, `visibleWhen` is the one that was in effect: delete `visibleOn`.';

/** {@link FORM_FIELD_VISIBLE_ON_RETIRED}'s section counterpart. */
const FORM_SECTION_VISIBLE_ON_RETIRED =
  '`view.form.sections[].visibleOn` was removed in @objectstack/spec 18 (ADR-0089 D2) — it was the form '
  + 'view\'s deprecated spelling of a section\'s conditional-visibility predicate, which the parse folded '
  + 'into `visibleWhen` until this release. Use `visibleWhen`. Rename the key; the value (a CEL predicate, '
  + 'which hides the whole section when false) is unchanged. Where a section writes both, `visibleWhen` is '
  + 'the one that was in effect: delete `visibleOn`.';

// [#27155] `section.pane` retired with the form view `type` `'split'` it
// served (ADR-0050, ruling 6464210455 on #27032, letter A′). `pane` placed a
// section in the primary or secondary pane of a split form; once `type` is
// layout only, no form view draws panes, so the key would be accepted and do
// nothing. The `form-view-presentation-types-removed` conversion (ADR-0087 D2)
// strips it from existing sources and stored rows together with the retired
// `type`. Declared with `//` on purpose, as `NAVIGATION_MODE_RETIRED` is.
const FORM_SECTION_PANE_RETIRED =
  '`view.form.sections[].pane` was removed in @objectstack/spec 18.3.0 (ADR-0050) — it placed a section '
  + 'in one pane of a `type: \'split\'` form, and `split` left the form view `type` in the same release, so '
  + 'no form view draws panes. Delete the key: a `tabbed` form gives each section its own tab, and a '
  + '`simple` form stacks them. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const FormFieldBaseSchema = lazySchema(() => {
  const shape = {
  /** Field name (snake_case) */
  field: z.string().describe('Field name (snake_case)'),
  
  /** Field type — reuses Data.FieldType. When set, widget is auto-inferred (can be overridden). */
  type: FieldType.optional().describe('Field type (auto-infers widget if omitted)'),
  
  /**
   * Select/multiselect options — only needed when type=select/multiselect/radio/checkboxes.
   *
   * [commit c459da6bc] `FormSelectOptionSchema`, not `SelectOptionSchema`: the form-view
   * face refuses the per-option `default` key the object-field face enforces —
   * see the narrowed schema's docblock for the ruling and the census.
   *
   * [#19678] Derive only where a member cannot be spelled (ruling 乙 on
   * #19907, record 5805845085, which narrows item 1 of ruling 不动 + 声明,
   * record 5793380467). An option `value` keeps the system-identifier bound it
   * shares by reference with the object-field face, so an enum member carrying
   * a hyphen or a capital (`system-data`, `new-tab`, `perRecord`) cannot be
   * written as one at all. On a metadata form — schema-bound, built by
   * {@link defineMetadataForm} — an enum-typed row MAY carry an inline `options` list,
   * for human labels or a deliberate subset (the #19331 `object.ownership` /
   * `sharingModel` rows and the master_detail `deleteBehavior` rows are the
   * reference shapes). A row whose members cannot be spelled as option values
   * OMITS `options`: the control derives the members from the served JSON
   * Schema, and their meanings go in `helpText` (the `object.managedBy` /
   * `action.openIn` / `action.execution` rows are the reference shape). The
   * describe below states the rule where an author meets it, and
   * `defineMetadataForm`'s module-load refusal of an unspellable value names the
   * derive path as its remedy.
   */
  options: z.array(FormSelectOptionSchema).optional().describe('Options for select/multiselect/radio/checkboxes fields (per-option `default` is not accepted here — declare the pre-selected choice on the object definition). On a metadata form (schema-bound, built by `defineMetadataForm`), an enum-typed row may list its members here, to give them human labels or to offer a deliberate subset. An option `value` is a lowercase system identifier, so a row whose members cannot be spelled as option values (a hyphen, a capital) omits `options`: the control derives the members from the served JSON Schema, and their meanings go in `helpText`.'),
  
  /** Reference object for lookup/master_detail fields */
  reference: z.string().optional().describe('Target object name for lookup/master_detail fields'),

  /**
   * [#21180] RETIRED — the anonymous public-form record-search picker. See
   * {@link FORM_FIELD_PUBLIC_PICKER_RETIRED}: the parse refuses the key with
   * that prescription, and a public form's lookup / `master_detail` / `user`
   * fields are always left off its anonymous rendering.
   */
  publicPicker: retiredKey(FORM_FIELD_PUBLIC_PICKER_RETIRED),
  
  /** Text constraints */
  // #12174 — the form-field row's constraint keys converge on the value shape
  // #11566/#11949 (lengths) and #8321 (precision/scale) landed on the object
  // field surface: a character length is a positive integer and a digit count
  // a non-negative one, so `maxLength: 0`, `minLength: -5` and `scale: 2.5`
  // are refused at authoring instead of flowing to the renderer (objectui
  // reads every one of these keys off the form row: the spec bridge
  // `form-view.ts` mapField and plugin-form `sectionFields.ts` copy all six
  // onto the runtime field, FormPage merges `override.maxLength` onto the
  // input, and the fields package builds validation rules from them —
  // `maxLength: 0` reached the DOM as an input that accepts nothing).
  // Deliberately NO type-conditional gate here, unlike the object-field
  // superRefine (BOUNDED_STRING_FIELD_TYPES): a form row references an object
  // field by name and usually omits `type`, so the referenced field's type is
  // not visible to this schema at parse time — a gate firing only when the
  // optional presentational `type` override happens to be authored would make
  // strictness depend on an unrelated key. Value shape is checkable here;
  // key placement is the object field's own schema's job.
  maxLength: z.number().int().min(1).optional().describe('Maximum character length (positive integer; for text/textarea/email/url/phone)'),
  minLength: z.number().int().min(1).optional().describe('Minimum character length (positive integer; `minLength: 0` is refused — express "no minimum" by omitting the key)'),

  /** Number constraints */
  min: z.number().optional().describe('Minimum value (for number/currency/percent/slider)'),
  max: z.number().optional().describe('Maximum value'),
  precision: z.number().int().min(0).optional().describe('Total digits (non-negative integer; for number/currency)'),
  // #19088 — the UPPER bound is the SAME platform ceiling #18972 landed on the
  // two `scale` declarations in `data/field.zod.ts`. The route from this row,
  // measured rather than read off the comment above: plugin-form copies the
  // key onto the runtime field and the number cell renderer hands that value
  // to `Intl.NumberFormat` as `maximumFractionDigits`, which throws above 100
  // (the read points are recorded in `packages/spec/liveness/field.json`, row
  // `scale`). So a declaration past the ceiling was spec-valid and
  // unrenderable at once. ⛔ The objectui `form-view.ts` mapField bridge named
  // in the block above is RETIRED — the plugin-form leg carries the premise
  // alone.
  // `precision` deliberately keeps no maximum: it is a TOTAL digit count and
  // reaches neither primitive, so this argument does not carry to it (#18972
  // measured the same and left it alone). See {@link MAX_RENDERABLE_SCALE}.
  scale: z.number().int().min(0).max(MAX_RENDERABLE_SCALE, { message: SCALE_UPPER_BOUND_MESSAGE }).optional()
    .describe('Decimal places (integer 0-100). The upper bound is the platform\'s, not a policy: renderers turn `scale` into fraction digits through `toFixed` and `Intl.NumberFormat`\'s `maximumFractionDigits`, both of which throw a RangeError above 100 — so a larger declaration is unrenderable by any conforming consumer.'),
  
  /** Multi-value flag */
  multiple: z.boolean().optional().describe('Allow multiple values (for select/lookup/file/image)'),
  
  /** UI overrides */
  label: I18nLabelSchema.optional().describe('Display label override'),
  placeholder: I18nLabelSchema.optional().describe('Placeholder text'),
  helpText: I18nLabelSchema.optional().describe('Help/hint text'),
  readonly: z.boolean().optional().describe('Read-only override'),
  immutable: z.boolean().optional().describe('Editable on create, locked once the record exists (e.g. machine names).'),
  required: z.boolean().optional().describe('Required override'),
  hidden: z.boolean().optional().describe('Hidden override'),
  colSpan: z.number().int().min(1).max(4).optional().describe("Absolute column span (1-4). The renderer clamps it to the form grid's current column count, so the cell starts at a real column boundary at every surface width and never overflows (`colSpan: 4` in a 3-column grid renders as 3); a `colSpan` within the column count renders as authored, and `colSpan: 1` emits no span class at all."),
  /**
   * [#2578] Relative field width. 'full' resolves to the form grid's full
   * column count; which container-query tiers receive the span class is the
   * form renderer's, not this key's. The renderer emits one clamped col-span
   * class per multi-column tier — it walks the container class's tiers and
   * emits a class each time a tier can give more cells than the field already
   * holds — so 'full' is the whole row at every multi-column tier. The
   * widest-tier-only under-span this block used to record (#17328: one cell of
   * two at 720px) no longer reproduces since objectui#9244 / objectui#9253.
   * The read points (`resolveColSpan`, the wide-type list, the span ladder)
   * are recorded in `packages/spec/liveness/view.json`, row `form.sections`.
   */
  span: z.enum(['auto', 'full']).default('auto').describe("Relative field width. 'auto' (default — omit it): the renderer sizes the field from its widget type × the current column count — only textarea, markdown, html, richtext and repeater, plus a file or image field whose object field declares `multiple: true`, resolve to the full column count (repeater by its object-field type: the JSON editor it maps to is shared with json, composite and record, which stay one cell); an authored `colSpan` still wins over that default (`colSpan: 1` keeps such a field in one cell). 'full': resolves to the form grid's full column count. How far down the container-query tiers that span is emitted is the renderer's, not this key's: the renderer emits one clamped col-span class per multi-column tier (`@md:col-span-2 @2xl:col-span-3` for a 3-column grid), so the field takes the whole row at every multi-column tier, not just the widest."),

  /** Custom widget override — only needed when auto-inference is insufficient */
  widget: z.string().optional().describe('Custom widget/component name (overrides type-based inference)'),

  /** For `code` fields: source language (e.g. 'javascript', 'sql', 'json', 'typescript', 'expression', 'cel'). Drives syntax highlighting. */
  language: z.string().optional().describe('Code editor language (for type=code)'),

  /**
   * For `record`-typed fields only. Declares how the map key is sourced,
   * displayed, and validated when an admin creates a new entry.
   *
   * The same identifier is also stored as `name` on the inner value (so
   * `record.fields[k].name === k`). Most callers can omit this and accept
   * the defaults: `{ field: 'name', label: 'Name', regex: /^[a-z_][a-z0-9_]*$/, immutable: true }`.
   *
   * See ADR-0007 (record form field type).
   */
  keyField: strictObject({
    surface: 'this record key field',
    history: VIEW_HISTORY,
    // The enclosing form field IS strict (ADR-0089 D3a `.strict()` on
    // `FormFieldSchema`), but strictness does not recurse — this nested block
    // kept dropping keys silently inside a closed parent, the same nested hole
    // 批 13 measured on `responsive`.
    aliases: { key: 'field', name: 'field', pattern: 'regex', placeHolder: 'placeholder', help: 'helpText', hint: 'helpText' },
  }, {
    field: z.string().default('name').describe('Property name that holds the key inside each item (defaults to "name")'),
    label: I18nLabelSchema.optional().describe('Display label for the key column'),
    placeholder: I18nLabelSchema.optional().describe('Placeholder when entering a new key'),
    helpText: I18nLabelSchema.optional().describe('Help text under the key input'),
    /** Validation pattern serialised as a regex source string (no flags). */
    regex: z.string().optional().describe('JS regex source string the key must match (no flags)'),
    /** Renamable after creation? Defaults to false — keys are usually identifiers. */
    immutable: z.boolean().default(true).describe('If true, the key is read-only after creation'),
  }).optional().describe('Key column config for record-typed fields'),

  dependsOn: z.string().optional().describe('Parent field name for cascading'),
  /**
   * Conditional-visibility predicate (CEL) — the field is shown only when TRUE
   * (ADR-0089, canonical `*When` name). Binding root depends on the surface:
   * runtime record forms bind `record` (plus `previous`, the saved record, and
   * `parent` for master-detail line items); metadata-editing forms
   * (`*.metadata-form.ts`) bind the row under edit as `data`.
   *
   * ## `current_user` DOES bind here — client-side, and only under a host that
   * publishes a scope (objectui#6010)
   *
   * The form renderer passes the host shell's predicate scope into
   * `evalFieldPredicate` / `resolveFieldRuleState` (`@object-ui/core`) as their
   * `extra` scope, so a field-level predicate resolves `current_user` and its
   * ADR-0068 D1 aliases (`user`, `ctx.user`, `os.user`) alongside `record` +
   * `previous` + `parent`. The root really was unbound here (#6146) and this
   * block said so for as long as that held; objectui#6010 bound it, and the
   * text above is a re-measurement rather than a relaxation of anything.
   *
   * Two limits the binding does **not** remove — both fail in the direction an
   * author will not notice:
   *
   * 1. ⚠️ **This is a rendering rule, never authorization.** Nothing
   *    server-side evaluates a form-view field `visibleWhen`: the write path
   *    evaluates field `readonlyWhen` / `requiredWhen` and per-option
   *    `visibleWhen`, and that is the whole list. A role test written here
   *    hides a control and protects no data — the record still carries the
   *    value and every other read surface still returns it. To withhold a field
   *    by role, declare field-level security on a permission set, which the
   *    server enforces.
   * 2. ⚠️ **The scope belongs to the HOST, so it is empty wherever no host
   *    publishes one.** The console's public form route (`/f/:slug`) is mounted
   *    outside any provider deliberately — an anonymous visitor has no
   *    principal — so `current_user` is unbound there, the predicate faults,
   *    and visibility's fallback is `true`: the field the test was meant to
   *    hide is shown to everyone. The authed standalone route (`/forms/:name`)
   *    publishes the session principal and binds normally.
   *
   * `current_user` is bound for **per-option** `visibleWhen` as well, through a
   * different evaluator (`resolveCascadingOptions` against the same host scope,
   * ADR-0068 / objectui#2284) — and that surface the rule validator ALSO
   * enforces on write, which is why it stays the destination for a user-gated
   * *choice* rather than a user-gated field.
   *
   * **Inside a repeater, `data` is the ROW, not the whole document** (#6254).
   * A sub-field of a `type: 'record'` / repeater field is rendered with its own
   * activation — the metadata form renderer evaluates each sub-field predicate
   * as `evaluatePredicate(spec.visibleOn, { data: row })` — so `data.type`
   * means *this row's* `type`, which is what a per-entry rule wants. The root
   * is still spelled `data` at every depth: there is no implicit row scope, so
   * a BARE identifier (`type == 'formula'`) is unbound and the predicate faults
   * open, showing the field for every row — the same fail-open direction the
   * `current_user` note above describes, arriving from the other end. Prefix
   * every reference with `data.` whether the field sits at the top level or
   * inside a repeater.
   *
   * ⛔ **No `features.*` on any form-view predicate — refused at parse**
   * (ruled 2026-08-27, objectui#6262). Unlike the two fault-open notes above,
   * this one is ENFORCED: see {@link checkFormViewPredicateFeaturesRoot} for
   * the ruling and the scanner.
   */
  visibleWhen: EvaluatedExpressionInputSchema.optional().describe("Visibility predicate (CEL) — field shown only when TRUE. Root: `record` (+ `previous`, `parent`) in runtime forms, or `data` in metadata forms. `current_user` (and the ADR-0068 aliases `user` / `ctx.user` / `os.user`) resolves here — CLIENT-SIDE only: nothing server-side evaluates a form-view field `visibleWhen`, so a role test here hides the control and protects no data (declare permission-set field-level security for that), and on the public `/f/:slug` route no host publishes a scope, so the root is unbound and the predicate faults open. No `features.*` on ANY form-view predicate — refused at parse: the root is unbound on the standalone form routes (`/forms/:name`, `/f/:slug`) and the predicate would fault open there. Inside a repeater `data` is the ROW, but it is still spelled `data` — a bare identifier is unbound and faults open too. e.g. P`record.priority == 'urgent'`"),
  // `visibleOn` REMOVED at 18 (#23543 F4, ADR-0089 D2): the tombstone carries
  // the prescription; the fold onto `visibleWhen` went with it.
  visibleOn: retiredKey(FORM_FIELD_VISIBLE_ON_RETIRED),
  disclosure: z.enum(['inline', 'popover']).optional().describe('Composite rendering: inline bordered box (default) or a summary line + gear popover (progressive disclosure).'),
  };
  const base = z.object(shape, {
    error: strictObjectError({
      ...VISIBILITY_STRICT_OPTIONS,
      // #8202 — this shape names ITSELF. The shared table's `'this view/page
      // schema'` was harmless while all three of its consumers answered a key
      // the same way; since #7887 they answer `disabled` in two contradictory
      // ways on purpose (the rename below on a field, the boundary
      // prescription on a section / page component), and the contradiction is
      // only coherent if the message says which shape refused the key. A
      // per-shape string is by definition not something a table shared by
      // three shapes can carry, so it is filed here — the same placement rule
      // #8199 drew for the prescription itself.
      surface: 'this form field',
      extraKeys: ['fields'],
      // The one member of the `visibleWhen` family that can answer `disabled`
      // with a key of its own (#7832). `VISIBILITY_STRICT_OPTIONS` is shared
      // with `FormSectionSchema` and `PageComponentSchema`, and neither of those
      // declares a read-only or disabled slot, so this row belongs HERE rather
      // than in the shared table — filed there it would name a key two of its
      // three surfaces do not accept. `visible` / `showWhen` need nothing: they
      // match `VISIBILITY_KEY_PATTERN` and are already answered by the shared
      // ADR-0089 prescription, which consumes the key before the rename channel
      // is consulted, so an alias for either would be dead on arrival.
      //
      // #7887 filed the OTHER half of that split from the same reasoning and in
      // the same direction: the two sibling shapes now carry an editability
      // BOUNDARY prescription (`shared/editability-boundary.ts`), and it is
      // filed on those two rather than shared, because a `disabled`-matching
      // guidanceSet on THIS table would consume the key before the rename below
      // ever runs — killing the one pointer that is correct here, and turning
      // `alias-integrity.test.ts`'s #7889 reachability check red. The two
      // decisions are one rule read from both ends: the shared table may only
      // carry what is true of all three surfaces.
      aliases: { disabled: 'readonly' },
    }, shape),
  });
  // [#19581] Sealed HERE, on the open base, rather than on the `.strict()`
  // extension below. Three instruments read these two declarations and all
  // three keep reading them unchanged this way: the literal `z.object(shape,
  // { error: strictObjectError(…) })` above is still the expression the
  // strictness ledger's AST reader counts as this file's one `authorable`
  // strip site (see this schema's docblock), `FormFieldSchema`'s expression
  // below is still the composition `declaration-map` unwinds to reach
  // `FormFieldBaseSchema`, and `closedObject` reaches the extension anyway —
  // `util.clone()` rebuilds through `_zod.constr`, so `.extend()` and
  // `.strict()` both carry the seal forward. Sealing an OPEN shape is a no-op
  // by itself (it has no unknown key to refuse); the extension is where it
  // bites, and without it that member is the only non-aborted arm of the
  // `z.union([z.string(), FormFieldSchema])` a section's `fields` uses, so zod
  // returns its issues unwrapped instead of the `invalid_union` this door's
  // diagnosis is built on.
  return closedObject(base);
});

/**
 * A parsed form field — the TYPE half of {@link FormFieldSchema}.
 *
 * `visibleOn` is absent by construction: the key is a {@link retiredKey}
 * tombstone (#23543 F4), so no parse ever outputs it, and a reader of parsed
 * output that still reaches for it fails `tsc` here rather than reading an
 * always-absent value.
 */
export type FormField = Omit<z.infer<typeof FormFieldBaseSchema>, 'visibleOn'> & {
  /**
   * Sub-fields for `composite` / `repeater` / `record` types — declares
   * the inner shape of an embedded sub-object (composite), each row of
   * an embedded sub-object array (repeater), or each entry of a name-keyed
   * map (record). Recursive: any of the three can nest.
   *
   * Use `lookup` / `master_detail` instead when the children are independent
   * records with their own IDs in a separate object/table.
   */
  fields?: FormField[];
};

/**
 * The authoring shape of a form field — the INPUT half of
 * {@link FormFieldSchema} (#4195).
 *
 * Differs from {@link FormField} in both directions, which is exactly why it
 * has to be declared: `span` is `.default('auto')` so it is optional here and
 * required there, and the retired `visibleOn` is a tombstone here (typed so
 * that no value is assignable) and absent there.
 *
 * Without this, `z.input<typeof FormFieldSchema>` was `unknown` — so a form
 * section's `fields` were unchecked at every authoring site.
 */
export type FormFieldInput = z.input<typeof FormFieldBaseSchema> & {
  /** Sub-fields for composite/repeater/record types. Recursive. */
  fields?: FormFieldInput[];
};

/**
 * Form Field Configuration Schema
 * Detailed configuration for individual form fields.
 *
 * Reuses Data.FieldType and related constraints from the Data protocol to avoid duplication.
 * The `type` field auto-infers widget rendering; explicit `widget` overrides are only needed
 * for custom components.
 *
 * @example Auto-inferred select widget
 * { field: 'status', type: 'select', options: [{ label: 'Open', value: 'open' }] }
 *
 * @example Lookup field with reference
 * { field: 'account_id', type: 'lookup', reference: 'account', label: 'Account' }
 *
 * @example Custom widget override
 * { field: 'filter', widget: 'filter-builder' }
 */
export const FormFieldSchema: z.ZodType<FormField, FormFieldInput> = lazySchema(() =>
  FormFieldBaseSchema.extend({
    fields: z.array(z.lazy(() => FormFieldSchema)).optional()
      .describe('Sub-fields for composite/repeater/record types'),
  }).strict());

/**
 * Form Layout Section
 *
 * Closed under ADR-0089 D3a, and — since #6619 — closed with the SHARED
 * template rather than a bespoke map. #4001 skipped this shape because
 * converting it meant re-expressing `strictVisibilityError` as `guidance`, and
 * `guidance` could not express a family of keys; #6619 gave the channel a
 * set-keyed form and the conversion became the same one call every other closed
 * shape in this package makes. The `.transform()` that folded the deprecated
 * `visibleOn` onto `visibleWhen` went with the key at 18 (#23543 F4): `visibleOn`
 * is a {@link retiredKey} tombstone.
 *
 * ## A section gates VISIBILITY, not editability (#7887 — boundary, not gap)
 *
 * There is no `disabled`, `readonly` or `readonlyWhen` on a section, and that is
 * a **deliberate boundary** ruled on 2026-08-12, not a slot nobody got round to
 * adding: **editability lives on fields.** A section decides whether its fields
 * are *shown* (`visibleWhen`, plus `collapsible` / `collapsed` for how); whether
 * a shown field can be *edited* is the field's own `readonly` /
 * {@link FormFieldSchema.readonlyWhen}, enforced by the field renderer that owns
 * the input. Nothing in the platform reads a section-level read-only flag, so
 * declaring one would ship the ADR-0049 declared-but-unenforced shape this repo
 * is retiring elsewhere.
 *
 * Writing one anyway stays a loud parse error — unchanged — and since #7887 that
 * error carries `EDITABILITY_BOUNDARY_KEYS`' prescription naming the field-level
 * keys, so the author is redirected instead of merely refused. To make a whole
 * section non-editable, mark its fields `readonly`; to make it conditionally
 * non-editable, give each field a `readonlyWhen` predicate.
 */
export const FormSectionSchema = lazySchema(() => strictObject({
  ...VISIBILITY_ONLY_STRICT_OPTIONS,
  // #8202 — see the note at `FormFieldBaseSchema`'s options: the boundary
  // prescription this table carries tells the author to move an editability
  // key to "the form field(s) inside", and the field's own message tells them
  // to rename it in place. The reader can only tell which answer is theirs if
  // the rejection names the shape, so each of the three shapes names itself.
  surface: 'this form section',
  // [#13855] Both are the author reaching for the field-group reference form
  // with the word a neighbouring surface uses: the object declares
  // `fieldGroups`, and a field points back with `group`. Neither is a typo edit
  // distance reaches. Spread the inherited table first so nothing it carries is
  // dropped by re-declaring the key.
  aliases: {
    ...VISIBILITY_ONLY_STRICT_OPTIONS.aliases,
    fieldGroup: 'group',
    groupKey: 'group',
  },
}, {
  /**
   * Stable identifier for translation lookup. snake_case convention.
   * Translation bundles target this section's `label` and `description` at
   * one of two addresses, decided by what the form edits:
   *
   *  - **An object-bound form view**: `objects.<object>._sections.<name>`,
   *    where `<object>` is the form's own `data.object`, else its view's. The
   *    i18n extractor (`walkObjectSections`) scaffolds this key, the
   *    translation linter (`collectViewRecord`) accepts it and `translateView`
   *    serves it. A section without a `name` has no key there and keeps its
   *    authored text in every locale.
   *  - **A metadata-editing form** (`defineMetadataForm({ schemaId })`):
   *    `metadataForms.<type>.sections.<name>`, read by
   *    `resolveMetadataFormLabels`. A section without a `name` is looked up
   *    there under a slug of its `label`.
   *
   * Optional for backward-compat with sections that only have a `label`.
   */
  name: z.string().optional().describe('Stable section identifier for i18n lookup (snake_case)'),
  label: I18nLabelSchema.optional(),
  description: z.string().optional().describe('Optional description rendered under the section header.'),
  /**
   * ## The collapse pair, declared once for both members
   *
   * Two independent booleans, both `.default(false)`, and the dependency
   * between them is a RENDERER rule rather than anything parse does — so it
   * has to be stated on the declaration or it reaches nobody. `collapsed`
   * IMPLIES `collapsible`: a section that starts closed always carries the
   * disclosure control that reopens it, `collapsed: true` needs no
   * `collapsible` beside it, and it outranks an explicit `collapsible: false`
   * (maintainer ruling 2026-09-18, letter A). Letter B — refusing the
   * combination at the declaration — and letter C — a dev-only warning — were
   * both REFUSED, so ⛔ neither this schema nor a lint rule may grow one:
   * `collapsed: true` alone is a CORRECT spelling of "collapsed by default",
   * which is why the ruling made the renderer widen instead.
   *
   * ⚠️ The pair is NOT normalized at parse, in either direction — measured
   * against the built package: `{ collapsed: true }` parses to
   * `{ collapsible: false, collapsed: true }`, verbatim, and
   * `safeParseAsync` agrees. So a consumer reading the parsed `collapsible`
   * is reading what the author typed, NOT whether a control renders; it
   * applies the implication itself, from the declaration and never from live
   * collapse state (deriving it from the latter deletes the control the
   * moment the reader opens the section). That is the opposite of the
   * `fieldGroups` pair on `ObjectSchema`, which a parse-time mapping folds
   * onto the `collapse` enum — ⛔ do not carry a reading across.
   *
   * Only `true` is refused on a wizard step and beside `group`; `false` is
   * accepted in both, because it declares exactly what those surfaces already
   * deliver (see `trueOnlyDerivedKeys` below and the FormViewSchema wizard
   * refinement).
   */
  collapsible: z.boolean().default(false).describe(
    'Whether the section renders a disclosure control, so a reader can close it and open it again. '
    + 'Default `false`: a section declaring neither collapse key is always open and shows no control. '
    + '⚠️ `collapsed: true` IMPLIES this key — an explicit `collapsible: false` beside it does NOT take '
    + 'the control away. The renderer resolves that from the DECLARATION; parse never '
    + 'rewrites the pair, so a parsed section still reports the `false` that was authored. Only `true` is '
    + 'refused on a wizard step and beside `group`; `false` is accepted in both, because it declares '
    + 'exactly what those surfaces already deliver.',
  ),
  collapsed: z.boolean().default(false).describe(
    'Whether the section starts closed. Default `false`. ⚠️ `collapsed: true` IMPLIES `collapsible` and is '
    + 'sufficient ON ITS OWN — a section that starts closed always carries the disclosure control that '
    + 'reopens it, and it outranks an explicit `collapsible: false`, so writing `collapsed: true` alone is '
    + 'a correct way to say "collapsed by default". The implication is a renderer rule, never a parse-time rewrite: '
    + '`{ collapsed: true }` still parses to `collapsible: false, collapsed: true`, so the parsed '
    + '`collapsible` must never be read as "a control renders". Only `true` is refused on a wizard step (steps do not '
    + 'collapse) and beside `group`, whose field group declares the pair.',
  ),
  /**
   * Conditional-visibility predicate (CEL) — the whole section is shown only
   * when TRUE (ADR-0089, canonical `*When` name). Same per-layer binding root as
   * {@link FormFieldSchema.visibleWhen}: `record` (+ `previous`, `parent`) in
   * runtime forms, `data` in metadata-editing forms.
   *
   * ## `current_user` DOES bind here — client-side, and only under a host that
   * publishes a scope (objectui#6110 + objectui#6111)
   *
   * This block said "no `current_user` at section level" (#6146) for as long as
   * that held, and it held for TWO reasons, both since discharged. The console
   * form renderer now reads the host shell's predicate scope and threads it into
   * `isSectionVisible` (objectui#6110), where it used to pass `undefined`; and
   * the object-view chain no longer drops the key before a renderer sees it —
   * `ObjectForm` / `SplitForm` / `ModalForm` / `DrawerForm` copy the authored
   * `visibleWhen` onto the `section-divider` pseudo-field and the SDUI form
   * renderer evaluates that pseudo-field's predicate with the same scope bound
   * (objectui#6111). So a section predicate resolves `current_user` and its
   * ADR-0068 D1 aliases (`user`, `ctx.user`, `os.user`) alongside `record` +
   * `previous` + `parent`. The text above is a re-measurement of a claim that
   * was true when it was written, not a relaxation of anything.
   *
   * The two limits {@link FormFieldSchema.visibleWhen} records apply here
   * verbatim — both fail in the direction an author will not notice:
   *
   * 1. ⚠️ **This is a rendering rule, never authorization.** Nothing
   *    server-side evaluates a form-view section `visibleWhen` — nor a field
   *    one: the write path evaluates field `readonlyWhen` / `requiredWhen` and
   *    per-option `visibleWhen`, and that is the whole list. A role test written
   *    here hides a group of controls and protects no data — the record still
   *    carries every value in the section and every other read surface still
   *    returns them. To withhold a field by role, declare field-level security
   *    on a permission set, which the server enforces.
   * 2. ⚠️ **The scope belongs to the HOST, so it is empty wherever no host
   *    publishes one.** The console's public form route (`/f/:slug`) is mounted
   *    outside any provider deliberately — an anonymous visitor has no
   *    principal — so `current_user` is unbound there, the predicate faults,
   *    and visibility's fallback is `true`: the section the test was meant to
   *    hide is shown to everyone. The authed standalone route (`/forms/:name`)
   *    publishes the session principal and binds normally.
   *
   * ⛔ No `features.*` either — that one is
   * refused at parse (ruled 2026-08-27, objectui#6262; see
   * {@link checkFormViewPredicateFeaturesRoot}).
   */
  visibleWhen: EvaluatedExpressionInputSchema.optional().describe('Visibility predicate (CEL) — section shown only when TRUE. Root: `record` (+ `previous`, `parent`) in runtime forms, or `data` in metadata forms. `current_user` (and the ADR-0068 aliases `user` / `ctx.user` / `os.user`) resolves here too — CLIENT-SIDE only: nothing server-side evaluates a form-view section `visibleWhen`, so a role test here hides the controls and protects no data (declare permission-set field-level security for that), and on the public `/f/:slug` route no host publishes a scope, so the root is unbound and the predicate faults open. No `features.*` on ANY form-view predicate — refused at parse: unbound on the standalone form routes, where the predicate would fault open.'),
  // `visibleOn` REMOVED at 18 (#23543 F4, ADR-0089 D2) — see
  // FORM_SECTION_VISIBLE_ON_RETIRED.
  visibleOn: retiredKey(FORM_SECTION_VISIBLE_ON_RETIRED),
  /**
   * Section density, two meanings and no default:
   *
   * - **Declared** (`1`–`4`, or the string spellings `'1'`–`'4'`, which parse
   *   to the number): the author's CEILING — at most that many fields per row
   *   where the container is wide enough. A renderer collapses it on narrow
   *   containers, so `columns: 1` is the way to say "always one column".
   * - **Undeclared**: the renderer's choice, by available width. The parse adds
   *   nothing, so a renderer can tell "the author said nothing" apart from "the
   *   author asked for one column" — a `default(1)` here erased exactly that.
   *
   * No pixel or breakpoint value belongs to the protocol: where a container
   * counts as wide is the renderer's. `FormViewSchema.columns` (the form body)
   * is likewise optional with no default.
   */
  columns: z.union([
    z.enum(['1', '2', '3', '4']),
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
  ]).optional()
    .transform(val => (typeof val === 'string' ? parseInt(val, 10) : val) as 1 | 2 | 3 | 4 | undefined)
    .describe("Fields per row, 1–4 ('1'–'4' parse to the number). Declared: the author's ceiling — at most that many per row where the container is wide enough; a renderer collapses it on narrow containers. Undeclared: the renderer's choice by available width — the parse adds no default, so declare `columns: 1` to keep a section single-column."),
  /**
   * [#27155] RETIRED with the form view `type` `'split'` — see
   * {@link FORM_SECTION_PANE_RETIRED} above the schema. The tombstone stays in
   * the shape on purpose: `tsc` types the key `never` and a value reaching a
   * parse raises the prescription instead of a bare unrecognized-key report.
   */
  pane: retiredKey(FORM_SECTION_PANE_RETIRED),
  /**
   * [#13855] Reference a declared field GROUP instead of enumerating members —
   * the delta form ruled 2026-08-31 (maintainer: 「直接处理b」).
   *
   * `{ group: 'contact_info' }` inherits the bound object's `fieldGroups` entry
   * with that key: its members (every visible field whose `Field.group` points
   * at it, in field-declaration order) and its own presentation (label,
   * description, `collapse`, `visibleWhen`, and the drop when the group has no
   * visible members) all come from `deriveFieldGroupLayout` (ADR-0085 §5). The
   * section restates none of it — see {@link sectionGroupReferenceRefinement}
   * for the mixing rule, and for why the keys the group owns are refused beside
   * `group` rather than given a precedence.
   *
   * Existence is NOT a parse question: the key names something on a DIFFERENT
   * schema, so it follows the `UserFilterFieldSchema.field` precedent — parse
   * takes any well-formed key, and `form-section-group-unknown`
   * (`@objectstack/lint`) reports one that resolves to no declared group.
   *
   * ⛔ Not on a wizard step — refused by the {@link FormViewSchema} refinement,
   * for the reason #13704 refused the step keys themselves: a group carries
   * `visibleWhen` and `collapse`, and a wizard step has no slot for either.
   */
  group: SectionGroupKeySchema.optional().describe(
    'Field group key (snake_case) whose members and presentation this section inherits, from the bound object\'s `fieldGroups` (ADR-0085 §5 `deriveFieldGroupLayout`). Mutually exclusive with `fields`, and with every key the group itself declares (`name`, `label`, `description`, `collapsible`, `collapsed`, `visibleWhen`). Not valid on a wizard step. Must name a declared group — checked by reference diagnostics.',
  ),
  /**
   * The section's members, enumerated.
   *
   * Optional since #13855 — and optional ONLY in the sense that `group` is the
   * other way to declare the same fact. A section carrying neither is refused
   * (see {@link sectionGroupReferenceRefinement}), so no section reaches a
   * renderer without a member source, which is what the previously-required key
   * guaranteed.
   */
  fields: z.array(z.union([
    z.string(), // Legacy: simple field name
    FormFieldSchema, // Enhanced: detailed field config
  ])).optional(),
}).superRefine(sectionGroupReferenceRefinement({
  surface: 'this form section',
  // Exactly the keys `deriveFieldGroupLayout` fills from the group. `name` is
  // in the list because the derived section's `key` IS the group key, which is
  // already the object's i18n anchor for that heading
  // (`objects.<object>._sections.<key>`, `deriveFieldGroupLayout`'s `key`)
  // — a second name would give one section two lookup identities. The retired
  // `visibleOn` is not listed: until 18 a `.transform` folded it onto
  // `visibleWhen` AFTER this refinement, so it had to be named here; now its
  // tombstone refuses it at the key, and this refinement never runs on a
  // section that wrote it (#23543 F4, measured: one issue, at `visibleOn`).
  //
  // NOT in the list, deliberately: `columns`. That is how THIS form lays the
  // section out and the group declares nothing about it, so there is no
  // second source to create. (`pane` sat beside it until #27155 retired it
  // with `type: 'split'`; its tombstone refuses it at the key.)
  derivedKeys: ['name', 'label', 'description', 'visibleWhen'],
  // `collapsible` / `collapsed` carry `.default(false)`, so an authored `false`
  // is already indistinguishable from the default by the time this runs — the
  // same asymmetry #13704 records for the wizard step keys, and it costs
  // nothing: `false` declares exactly what a group with `collapse: 'none'`
  // delivers. Only `true` declares presentation the group owns.
  trueOnlyDerivedKeys: ['collapsible', 'collapsed'],
})));

/**
 * A single form action button (submit / cancel): visibility + label.
 * Leaf of the {@link FormViewSchema} `buttons` block (#2998).
 * `.strict()` per ADR-0089 D3a so a typo'd key errors instead of vanishing.
 */
export const FormButtonConfigSchema = lazySchema(() => strictObject({
  surface: 'this form button configuration',
  history: VIEW_HISTORY,
}, {
  show: z.boolean().optional().describe('Whether the button is rendered (renderer default applies when omitted)'),
  label: I18nLabelSchema.optional().describe('Button label (i18n-capable; renderer default when omitted)'),
}).strict());
export type FormButtonConfig = z.input<typeof FormButtonConfigSchema>;

/** An object that may carry the `groups` alias beside canonical `sections`. */
type WithFormSectionAlias = { sections?: unknown; groups?: unknown };

/**
 * Fold the legacy `groups` alias onto the canonical `sections` and drop
 * `groups` from the output (#6926) — the whole-array counterpart of the
 * per-node `visibleOn` / `visibility` → `visibleWhen` fold ADR-0089 ran at
 * the schema boundary through 17.
 *
 * ## What this makes true
 *
 * `groups` was declared with the inline comment *"Legacy support -> alias to
 * sections"* since the schema existed, and nothing in this repo ever performed
 * the fold. The alias was honored exactly ONE boundary downstream, inside the
 * renderer (objectui `spec-bridge/bridges/form-view.ts` `spec.sections ??
 * spec.groups`, and `plugin-form/ObjectForm.tsx`'s full legacy fold, shipped by
 * objectui#2545 because a `groups`-only spec had rendered nothing). Every
 * framework consumer that is NOT that renderer read `sections` only — so the
 * same authored form rendered in the console and degraded on the REST
 * public-form routes. Folding at the producer makes the declared alias true for
 * every consumer of a parsed form at once, instead of teaching each consumer a
 * second key to read (the lenient-consumer shape this package rejects).
 *
 * ## Precedence: `sections` wins
 *
 * Deliberately the renderer's own rule (`spec.sections ?? spec.groups`), so no
 * form that renders today changes what it renders. `??` treats an EMPTY array
 * as present, and so does this: `{ sections: [], groups: [...] }` folds to
 * `sections: []`, matching the renderer rather than inventing a merge.
 *
 * ⚠️ The two objectui folds disagree on exactly that input, and this rule picks
 * the PRIMARY path's answer. `spec-bridge/bridges/form-view.ts` uses `??`, so
 * an empty `sections` wins; `plugin-form/ObjectForm.tsx` gates on
 * `!folded.sections?.length`, so there the alias wins when `sections` is empty.
 * An alias is consulted when the canonical key is ABSENT — a fallback-on-empty
 * is a lenient-consumer accommodation, which is the shape this fold exists to
 * remove. Also note ObjectForm's fold rewrites sub-keys (`title` → `label`,
 * `defaultCollapsed` → `collapsed`): that is a renderer-local shape adaptation,
 * NOT spec semantics. This fold is `FormSectionSchema` → `FormSectionSchema`,
 * verbatim, with no sub-key rewriting.
 *
 * ## Why `.overwrite()` and not `.transform()` (measured, #6926)
 *
 * Both fold identically at parse. `.transform()` returns a `ZodPipe`, and this
 * schema is consumed as an OBJECT in this file in ways a pipe breaks: the
 * `form` item ({@link FormSchema}) is built from its shape, and the flattened
 * form-overlay member (retired in protocol 19, ADR-0159 D7) was built with
 * `FormViewSchema.extend(...)` (a pipe has no `.extend`). Splitting into an object schema plus a
 * piped export would require re-applying the fold on the overlay branch by
 * hand, which is the re-transcription that lets two doors disagree.
 *
 * `.overwrite()` is zod 4's "transform that does not change the type", which is
 * precisely what a `FormSectionSchema[]` → `FormSectionSchema[]` alias fold is.
 * It keeps the schema a `ZodObject`, and `.extend()` INHERITS the check, so the
 * fold reaches every parse door with one declaration: `FormViewSchema` itself
 * and the `form` item built from it (the `view` doors that held a form body
 * were retired in protocol 19, ADR-0159 D7). The cost is that the
 * INFERRED output type still declares `groups?` even though a parsed form never
 * carries it; the runtime contract is the enforced one. (Narrowing the exported
 * `FormViewParsed` by hand is not the fix — ADR-0122's gate requires it to read
 * `z.infer<typeof FormViewSchema>` verbatim.)
 *
 * Deliberately NOT exported: it is an implementation detail of this one schema,
 * and a public fold helper is an invitation to fold a second time somewhere
 * else. Export it if and when a pre-parse door is ruled to need the same fold
 * (see "What this does NOT reach").
 *
 * ## Ordering: the section refinements above still see `groups`
 *
 * Checks run in attachment order, so the `.superRefine` is evaluated BEFORE
 * this fold and keeps reporting a refused section key at the path the author
 * actually wrote (`groups.0.visibleWhen` on a wizard step, not
 * `sections.0.visibleWhen`). Attaching the fold first would have re-pathed that
 * message onto a key the author never typed.
 *
 * ## What this does NOT reach
 *
 * Only PARSED forms. Pre-parse consumers still see the authored key and are
 * right to: `packages/lint`'s view rules walk authored sources
 * (`validate-form-layout.ts`, `validate-visibility-predicates.ts`), and a
 * `sys_metadata` row saved through `saveMetaItem` is persisted VERBATIM (the
 * save validates and then discards `parsed.data` on purpose) and re-read
 * through the ADR-0087 stored-row conversion chain, which is not a zod parse.
 * The alias therefore stays legal at input — this fold narrows output, never
 * acceptance.
 */
function foldFormGroupsIntoSections<T extends WithFormSectionAlias>(
  input: T,
): Omit<T, 'groups'> {
  if (input.groups === undefined) return input as Omit<T, 'groups'>;
  const { groups, ...rest } = input;
  // `sections` wins when present — including when it is an empty array, which
  // is what the renderer's `??` does and therefore what authored forms already
  // render.
  if (rest.sections !== undefined) return rest as Omit<T, 'groups'>;
  return { ...rest, sections: groups } as Omit<T, 'groups'>;
}

/**
 * `submitBehavior: { kind: 'redirect' }` — the ruled shape of `url` (#7496,
 * maintainer ruling of 2026-08-11).
 *
 * ## What was ruled, and why the schema is where it lands
 *
 * History, as it stood when #7496 was ruled: objectui's `FormPage` handed this
 * value, as authored, to a browser-level navigation, and objectui#4190
 * dead-ended asking what the value may be: nothing in this package said
 * whether it was a path, an address, or a template, so the consumer could not
 * be hardened without inventing the contract. This paragraph records why the
 * ruling was needed, not how any renderer behaves today. The ruling picked the
 * narrowest shape with measured pull:
 *
 *  1. **relative paths only** — an absolute URL is refused. This is the
 *     open-redirect face: the post-submit target is authored metadata, and
 *     AI-authored metadata is exactly where an `https://` someone else chose
 *     gets copied in. Refusing the scheme form at the authoring door is a
 *     structural fix; escaping or allowlisting it at the consumer is not.
 *  2. **interpolation only from declared record fields**, every interpolated
 *     value **URL-escaped** when the redirect is built.
 *  3. a **verbatim redirect on the resolved relative path IS the intended
 *     consumption** — the destination is this string with its tokens
 *     substituted, and nothing else.
 *
 * The ruling fixes the destination, not how a renderer travels to it: the
 * navigation mechanism is each consumer's own, so nothing here names one.
 *
 * Widening (e.g. an allowlist of absolute origins) waits for measured demand.
 *
 * ## Why `{{record.<field>}}` and not a fourth dialect
 *
 * The token spelling is not invented here: it is the ADR-0032 §3 double-brace
 * text template, whose variable scope is the CEL scope (`{{record.x}}` — see
 * `shared/expression.zod.ts`, `tmpl`). It is narrowed twice against that
 * dialect, because a redirect target has a much smaller honest scope than a
 * notification body: only the `record.` root is accepted (the record just
 * submitted is all the post-submit moment has), and only a **flat** field
 * segment, spelled with the same grammar `object.fields` keys are declared
 * under (`/^[a-z_][a-z0-9_]*$/`, `data/object.zod.ts`). A token that could
 * never name a field is refused here rather than substituted into a URL.
 *
 * ## What this refine can and cannot decide
 *
 * Parse time knows the *string*; it does not know the *object*. So the shape
 * (relative-only, token grammar, no smuggling) is enforced here, and whether
 * `{{record.foo}}` names a field this form's object actually declares is for
 * the layer that holds both — the reference-integrity family in
 * `@objectstack/lint`, which already resolves field references against object
 * declarations. Enforcing half loudly beats enforcing none.
 */
// The ruling is #7496 on the tracker, ruled 2026-08-11. Internal readers get
// the id and the date here; the customer-facing sentences carry neither — each
// states the rule, why it exists and the repair, which is what a refused author
// can act on (#22093).

/** The ONE interpolation `submitBehavior.url` accepts. Global — used to strip. */
const SUBMIT_REDIRECT_URL_TOKEN_RE = /\{\{record\.[a-z_][a-z0-9_]*\}\}/g;

/**
 * A leading `scheme:` — `https:`, but equally `javascript:` and `data:`, which
 * are the same refusal for a stronger reason.
 */
const URL_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

/**
 * Whitespace and C0/DEL controls. Browsers **strip** leading control characters
 * and whitespace before resolving a URL, so any check that merely looks at
 * `raw[0]` can be walked past by prefixing one; refusing them outright is what
 * makes the leading-`/` rule mean what it reads like.
 */
const URL_SMUGGLE_RE = /[\s\u0000-\u001f\u007f]/;

/**
 * Validate a `submitBehavior: { kind: 'redirect' }` `url` against the ruling.
 * Returns the author-facing refusal, or `undefined` when the value conforms.
 *
 * Ordered most-specific first: an author who wrote `https://example.com/thanks`
 * is told about the open-redirect rule, not that their string lacks a `/`.
 */
function checkSubmitRedirectUrl(raw: string): string | undefined {
  if (raw === '') {
    return 'A `redirect` submit behavior needs a `url` — an empty string is not a destination. '
      + 'Write the in-app path the submitter should land on, e.g. `/thanks`.';
  }

  if (URL_SCHEME_RE.test(raw)) {
    return '`submitBehavior.url` accepts a RELATIVE path only, and this is an absolute URL. '
      + 'A post-submit redirect that can leave the app is an open '
      + 'redirect, so the scheme form is refused at the authoring door rather than sanitized at the '
      + 'renderer. Write the in-app path instead — `/thanks`, not `https://example.com/thanks`. '
      + 'To send the browser OUT of the app deliberately, that is an app navigation item '
      + "(`{ type: 'url', url }`), which is declared for external addresses.";
  }

  if (raw.startsWith('//')) {
    return '`submitBehavior.url` accepts a RELATIVE path only, and a leading `//` is '
      + `protocol-relative — the browser reads \`//example.com/thanks\` as ANOTHER ORIGIN despite `
      + 'the leading slash. Use a single leading slash for an in-app '
      + 'path; for a deliberate external link use an app navigation item (`{ type: \'url\', url }`).';
  }

  if (raw.includes('\\')) {
    return '`submitBehavior.url` must not contain a backslash — browsers normalise `\\` to `/` '
      + 'while resolving, so `/\\example.com` navigates off-origin exactly like `//example.com` '
      + 'and would walk straight past the relative-only rule. '
      + 'Write the path with forward slashes; percent-encode a backslash that is genuinely part of '
      + 'a path segment (`%5C`).';
  }

  if (URL_SMUGGLE_RE.test(raw)) {
    return '`submitBehavior.url` must not contain whitespace or control characters — browsers strip '
      + 'them before resolving, so a leading one hides what the address really starts with and '
      + 'defeats the relative-only rule. Percent-encode a space that '
      + 'belongs in the path (`%20`).';
  }

  // Braces are checked before the leading-`/` rule only in the sense that a
  // malformed token is reported on its own terms; the leading `/` is still
  // required, and a token therefore cannot open the path.
  const withoutTokens = raw.replace(SUBMIT_REDIRECT_URL_TOKEN_RE, '');
  if (withoutTokens.includes('{') || withoutTokens.includes('}')) {
    const offender = withoutTokens.match(/\{\{?[^{}]*\}?\}?/)?.[0] ?? '{';
    return '`submitBehavior.url` interpolates ONLY declared record fields, spelled '
      + `\`{{record.field_name}}\` — \`${offender}\` is not that shape. `
      + 'The record just submitted is the whole scope a post-submit redirect has, and the field '
      + 'segment takes the same lowercase snake_case grammar fields are declared under. Every '
      + 'interpolated value is URL-escaped when the redirect is built, so a token is a value in the '
      + 'path or query — never a way to add path structure.';
  }

  if (!raw.startsWith('/')) {
    return '`submitBehavior.url` must start with `/` — a document-relative path like `thanks` '
      + 'resolves against whichever console route the form happened to be opened from, so one form '
      + 'lands in different places depending on how it was reached. '
      + 'Write the rooted in-app path: `/thanks`.';
  }

  return undefined;
}

/**
 * ## The `thank-you` panel's record slot
 *
 * A public form's visitor often needs a reference once the form is sent — a
 * web-to-case visitor needs the case number. The panel's `title` and `message`
 * therefore take the SAME token the `redirect` member takes,
 * `{{record.field_name}}` ({@link SUBMIT_REDIRECT_URL_TOKEN_RE}): one grammar
 * for "a field of the record just submitted", never a second dialect.
 *
 * What the token may NAME is narrower than for a redirect. The anonymous submit
 * answer echoes nothing the insert stored, because a `beforeInsert` /
 * `afterInsert` hook — an elevated one included — can derive a stored value from
 * records the anonymous form grant may never read. The panel may therefore name
 * only a field whose value the ENGINE generates on insert: a field whose type is
 * in `RUNTIME_OWNED_FIELD_TYPES` (`data/field.zod.ts`, today `autonumber`), the
 * one statement of that set. The submit answer carries `id` plus exactly those
 * named fields (`PublicFormSubmitResponseSchema`, `api/protocol.zod.ts`).
 *
 * Parse time knows the string and not the object, so the schema enforces the
 * token SHAPE only — a malformed token is refused on its own terms, as the
 * redirect refine does. Whether the named field is engine-generated is judged
 * where the form's object is known: `@objectstack/lint`'s
 * `validateThankYouRecordFields`, a gating authoring rule (`os validate` /
 * `os build` / `os lint`, and the runtime publish gate on a `view` or `page`
 * write).
 */
// The ruling is #28005 on the tracker, option B, ruled 2026-10-31 (ruling
// record 6545210989). Internal readers get the id and the date here; the
// customer-facing sentences carry neither (#22093).

/**
 * A `thank-you` panel text in which every brace belongs to a well-formed
 * `{{record.field_name}}` token — the token of {@link SUBMIT_REDIRECT_URL_TOKEN_RE},
 * spelled again only because a `pattern` must be anchored and repeated. The two
 * alternatives start on disjoint characters, so matching is linear.
 */
const THANK_YOU_TEXT_RE = /^(?:[^{}]|\{\{record\.[a-z_][a-z0-9_]*\}\})*$/;

/**
 * Word the refusal for one `thank-you` panel text that fails
 * {@link THANK_YOU_TEXT_RE}. Returns the author-facing refusal, or `undefined`
 * when every brace in it belongs to a well-formed `{{record.field_name}}` token.
 */
function checkThankYouText(raw: string, member: 'title' | 'message'): string | undefined {
  const withoutTokens = raw.replace(SUBMIT_REDIRECT_URL_TOKEN_RE, '');
  if (!withoutTokens.includes('{') && !withoutTokens.includes('}')) return undefined;
  const offender = withoutTokens.match(/\{\{?[^{}]*\}?\}?/)?.[0] ?? '}';
  return `A \`thank-you\` panel's \`${member}\` names a field of the submitted record ONLY as `
    + `\`{{record.field_name}}\` — \`${offender}\` is not that shape. Write the field's name in lowercase `
    + 'snake_case after `record.`, with no spaces inside the braces (`{{record.case_number}}`). Braces '
    + 'belong to that token alone, so reword text that needs a literal brace. Only a field the engine '
    + 'generates on insert (an `autonumber` field) may be named.';
}

/**
 * The field names a `submitBehavior` block's `thank-you` panel interpolates as
 * `{{record.field_name}}`, across `title` then `message`, each named once in
 * order of first appearance. Any other kind, or a panel with no token, answers
 * `[]`.
 *
 * This is the one reading of which fields the panel names: the authoring rule
 * judges exactly these names, and the anonymous submit answer carries exactly
 * these fields (`PublicFormSubmitResponseSchema.fields`). A pure function of the
 * block — no schema, no object — so a server door and a renderer call the same
 * code instead of each re-reading the token.
 */
export function thankYouRecordFieldNames(submitBehavior: unknown): string[] {
  if (!submitBehavior || typeof submitBehavior !== 'object') return [];
  const block = submitBehavior as { kind?: unknown; title?: unknown; message?: unknown };
  if (block.kind !== 'thank-you') return [];
  const names: string[] = [];
  for (const text of [block.title, block.message]) {
    if (typeof text !== 'string') continue;
    for (const token of text.matchAll(SUBMIT_REDIRECT_URL_TOKEN_RE)) {
      // `{{record.` is 9 characters and `}}` is 2: the field segment between.
      const name = token[0].slice(9, -2);
      if (!names.includes(name)) names.push(name);
    }
  }
  return names;
}

/**
 * ## Form-view predicates may not name the `features.*` scope root
 *
 * Ruled 2026-08-27 on objectui#6262 (maintainer, decision-inbox batch 2 —
 * option B, vocabulary narrowing): **form views may not name `features.*` in
 * predicates**, and the exclusion is declared and enforced HERE, at the
 * authoring/publish door, with a loud rejection.
 *
 * ### Why the root is excluded rather than wired up
 *
 * A form view is one authored artifact served on two kinds of route, and
 * `features.*` got two different verdicts from the same predicate text:
 *
 * - inside an app (`/apps/:appName/*`) the `features` scope root resolves
 *   against the real auth-config flags (`GET /api/v1/auth/config`);
 * - on the console's standalone form routes (`/forms/:name`, public
 *   `/f/:slug`) no app context exists, the root is UNBOUND, the predicate
 *   faults — and `visibleWhen`'s fault fallback is `true`, so the field or
 *   section a feature flag was meant to hide is shown to **everyone**.
 *
 * That is a fail-OPEN asymmetry on an access-shaped key. It was measured
 * before being ruled on (objectui#6262, 2026-08-25, re-verified at dispatch):
 * ZERO authored `features.*` form-view predicates exist across
 * apps/examples/content, against an 18-hit positive control on authored
 * `visibleWhen` predicates generally — so the honest fix is to narrow the
 * vocabulary at the door, not to build an auth-config fetch + pre-load
 * semantics on a route with zero consumers.
 *
 * ### Exactly this surface, nothing else
 *
 * The exclusion covers every predicate a FORM VIEW carries: section-level
 * `visibleWhen`, field-level `visibleWhen` (including sub-fields of
 * composite/repeater/record fields at any depth), and per-option
 * `visibleWhen` on options authored inline in the form view. App-context
 * predicate surfaces (`action.visible`, bulk-action `visible`, page/app
 * predicates) keep `features.*` exactly as before — those render only where
 * the root is bound.
 *
 * ### What the scanner can and cannot decide
 *
 * Parse time sees the CEL *source string*. The scanner strips string literals
 * (so `"features"` inside quoted text cannot false-positive) and then looks
 * for `features` in ROOT position — not preceded by `.` or an identifier
 * character — so `record.features_enabled` and `record.features.x` (a record
 * field that happens to be named `features`) stay legal. An AST-only envelope
 * (`{ dialect, ast }`, no `source`) is opaque at this layer and passes — the
 * authoring shape is the source string, and build emits the AST from sources
 * this gate has already accepted.
 */
// The ruling is objectui#6262 on the tracker, ruled 2026-08-27. Internal
// readers get the id and the date here; the customer-facing sentence carries
// neither (#22093).

/** CEL string literals (both quote styles, with escapes) — stripped before the root scan. */
const CEL_STRING_LITERAL_RE = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g;

/**
 * `features` in root position: start-of-source or a non-identifier,
 * non-member-access character before it, and no identifier character after —
 * catches `features.x`, `features['x']`, bare `features` and `has(features.x)`
 * while leaving `record.features` (member access) and `features_enabled`
 * (longer identifier) alone.
 */
const FEATURES_ROOT_RE = /(?:^|[^.\w])features(?![\w])/;

/**
 * Scan one parsed form-view predicate (an {@link Expression} envelope — the
 * bare-string shorthand is already normalized by the time a refinement sees
 * it) for the excluded `features.*` root. Returns the author-facing refusal,
 * or `undefined` when the predicate conforms.
 */
function checkFormViewPredicateFeaturesRoot(predicate: unknown): string | undefined {
  if (predicate === null || typeof predicate !== 'object') return undefined;
  const { dialect, source } = predicate as { dialect?: unknown; source?: unknown };
  if (dialect !== 'cel' || typeof source !== 'string') return undefined;
  if (!FEATURES_ROOT_RE.test(source.replace(CEL_STRING_LITERAL_RE, ''))) return undefined;
  return 'Form-view predicates may not name the `features.*` scope root. '
    + 'A form view also renders on routes with no app context '
    + '(the console\'s standalone `/forms/:name` and the public `/f/:slug`), where `features` is '
    + 'UNBOUND: the predicate faults and `visibleWhen` fails OPEN, so the field or section a '
    + 'feature flag was meant to hide is shown to everyone. Gate by record state instead '
    + '(`record.*`), or put the feature-gated surface on an app page or action — the surfaces '
    + 'where `features.*` stays bound.';
}

/** The subset of a parsed form field the `features.*` root scan reads. */
type FormFieldPredicateCarrier = {
  visibleWhen?: unknown;
  options?: ReadonlyArray<{ visibleWhen?: unknown } | null | undefined>;
  fields?: ReadonlyArray<string | FormFieldPredicateCarrier | null | undefined>;
};

/**
 * Walk one form-view field (and its sub-fields, and its inline options) and
 * report every predicate naming the excluded `features.*` root. Legacy
 * bare-string field entries carry no predicate and are skipped.
 */
function refineFormFieldFeaturesRoot(
  field: string | FormFieldPredicateCarrier | null | undefined,
  path: ReadonlyArray<string | number>,
  ctx: z.RefinementCtx,
): void {
  if (field === null || field === undefined || typeof field === 'string') return;
  const refusal = checkFormViewPredicateFeaturesRoot(field.visibleWhen);
  if (refusal) ctx.addIssue({ code: 'custom', path: [...path, 'visibleWhen'], message: refusal });
  field.options?.forEach((option, optionIndex) => {
    const optionRefusal = checkFormViewPredicateFeaturesRoot(option?.visibleWhen);
    if (optionRefusal) {
      ctx.addIssue({
        code: 'custom',
        path: [...path, 'options', optionIndex, 'visibleWhen'],
        message: optionRefusal,
      });
    }
  });
  field.fields?.forEach((sub, subIndex) => {
    refineFormFieldFeaturesRoot(sub, [...path, 'fields', subIndex], ctx);
  });
}

// [#27155] Form-view `type` retired-value prescriptions — ADR-0050 Accepted by
// ruling 6464210455 on #27032 (letter A′, maintainer 「其他同意」 2026-10-28):
// `type` is the form's LAYOUT only. `drawer` and `modal` named where a form is
// OPENED, which is the caller's concern and modelled there; `split` was a
// list-beside-record view mode, neither a layout nor a container. The ruling's
// own mapping sent `split` to the list's `navigation.mode: 'split'`, which
// #26804 had already retired the day before (a side-by-side pane is a reader's
// preference), so these prescriptions name the live replacements only. The
// `form-view-presentation-types-removed` conversion (ADR-0087 D2) deletes a
// retired member — the form lands on the `simple` default — and strips the
// split-only keys beside it. Declared with `//` on purpose, as below.
const FORM_VIEW_TYPE_RETIRED_FIX =
  'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const FORM_VIEW_TYPE_RETIRED = {
  split:
    "'split' was removed from the form view `type` enum in @objectstack/spec 18.3.0 (ADR-0050) — `type` is "
    + 'the form\'s layout, and a side-by-side split is not one: a record opens from its list in the drawer '
    + 'or as the full page, never beside the list. Write `type: \'tabbed\'` (one '
    + 'tab per section) or delete the value for the `simple` default, and delete each section\'s `pane` and '
    + 'the form\'s `splitDirection` / `splitSize` / `splitResizable`; to edit child records beside the parent, declare '
    + '`subforms`. '
    + FORM_VIEW_TYPE_RETIRED_FIX,
  drawer:
    "'drawer' was removed from the form view `type` enum in @objectstack/spec 18.3.0 (ADR-0050) — `type` is "
    + 'the form\'s layout, and where a form opens is decided by whoever opens it: an object\'s list opens a '
    + 'clicked record\'s full page, or its drawer from the hover icon, and the console\'s New and Edit entries open '
    + 'the record form themselves. Delete the value for the `simple` default, or write the layout you want: '
    + '`simple`, `tabbed` or `wizard`. '
    + FORM_VIEW_TYPE_RETIRED_FIX,
  modal:
    "'modal' was removed from the form view `type` enum in @objectstack/spec 18.3.0 (ADR-0050) — `type` is "
    + 'the form\'s layout, and where a form opens is decided by whoever opens it: the console\'s New and Edit '
    + 'dialogs open the record form themselves (laid out by the object\'s `fieldGroups`), and an action '
    + '`type: \'modal\'` opens the page it targets. Delete the value for the `simple` default, or write the '
    + 'layout you want: `simple`, `tabbed` or `wizard`. '
    + FORM_VIEW_TYPE_RETIRED_FIX,
} as const;

// [#27155] The split-only parameter keys, retired with `type: 'split'`. Each
// was read only by the split form's renderer, behind that type. [#27159]
// `splitDirection` followed once `SplitForm` retired: it had stayed only
// because the React `ObjectForm` block (`react-blocks.ts`) takes its contract
// from this schema, and that tier no longer draws a split form either.
const FORM_VIEW_SPLIT_SIZE_RETIRED =
  '`view.form.splitSize` was removed in @objectstack/spec 18.3.0 (ADR-0050) — it sized the primary pane of '
  + 'a `type: \'split\'` form, and `split` left the form view `type` in the same release, so no form view '
  + 'draws panes. Delete the key. '
  + FORM_VIEW_TYPE_RETIRED_FIX;

const FORM_VIEW_SPLIT_DIRECTION_RETIRED =
  '`view.form.splitDirection` was removed in @objectstack/spec 18.3.0 (ADR-0050) — it set the pane '
  + 'orientation of a split form, and the split form renderer retired in the same release, so no form '
  + 'draws panes. Delete the key. '
  + FORM_VIEW_TYPE_RETIRED_FIX;

const FORM_VIEW_SPLIT_RESIZABLE_RETIRED =
  '`view.form.splitResizable` was removed in @objectstack/spec 18.3.0 (ADR-0050) — it made the panes of a '
  + '`type: \'split\'` form resizable, and `split` left the form view `type` in the same release, so no form '
  + 'view draws panes. Delete the key. '
  + FORM_VIEW_TYPE_RETIRED_FIX;

// [#27153] `buttons.reset` (ADR-0049 enforce-or-remove, seat ruling on the
// card): six form button bars drew submit and cancel and none drew reset, and
// `reset.label` had no reader. The one fold that read `reset.show` mapped it
// onto ObjectForm's clear-after-save flag, so `show: true` emptied the form
// after a save instead of drawing a button. The
// `form-view-buttons-reset-removed` conversion (ADR-0087 D2) strips the key, so
// a converted form stops clearing after a save; the prescription names
// `submitBehavior: { kind: 'continue' }`, the declared spelling of that effect.
const FORM_VIEW_BUTTONS_RESET_RETIRED =
  '`view.form.buttons.reset` was removed in @objectstack/spec 18.3.0 (ADR-0049) — no form ever drew a reset '
  + 'button, and its label was never read. Delete the key: a form has `submit` and `cancel` buttons only, and '
  + 'Cancel leaves the form without saving. `reset.show: true` used to clear the form after each save (the '
  + 'ObjectForm fold that ObjectView and the record form page render); a form converted by this release no '
  + 'longer clears after a save, and a form that should declares `submitBehavior: { kind: \'continue\' }`. '
  + FORM_VIEW_TYPE_RETIRED_FIX;

// [#29012] The drawer keys (ADR-0049 enforce-or-remove, triage ruling: retire).
// `type: 'drawer'` left the form view in #27155, so no form view opens in a
// drawer, and no metadata form-view surface (the console's form page, its New
// / Edit dialogs, the record form page, Studio) reads either key: a stored
// `drawerSide: 'left'` saved, served and changed nothing. The one drawer that
// reads them is the container the React `ObjectForm` block opens with
// `formType='drawer'`, and that block keeps both as props of its own
// (`react-blocks.ts` overlay; the `object-form` page block's
// `ObjectFormPropsSchema` declares them too). The
// `form-view-drawer-keys-removed` conversion (ADR-0087 D2) strips them from
// stored rows and sources.
const FORM_VIEW_DRAWER_SIDE_RETIRED =
  '`view.form.drawerSide` was removed in @objectstack/spec 18.3.0 (ADR-0049) — no form view opens in a '
  + 'drawer, so no form view ever read it. Delete the key: an object\'s list opens a record in its drawer '
  + 'from the hover icon, and the React `ObjectForm` block keeps its own `drawerSide` prop for the drawer it '
  + 'opens with `formType=\'drawer\'`. '
  + FORM_VIEW_TYPE_RETIRED_FIX;

const FORM_VIEW_DRAWER_WIDTH_RETIRED =
  '`view.form.drawerWidth` was removed in @objectstack/spec 18.3.0 (ADR-0049) — no form view opens in a '
  + 'drawer, so no form view ever read it, and a pixel width cannot be chosen without knowing the client '
  + 'viewport. Delete the key: a list\'s record drawer takes its starting width from the `navigation.size` '
  + 'bucket, and the React `ObjectForm` block keeps its own `drawerWidth` prop for the drawer it opens. '
  + FORM_VIEW_TYPE_RETIRED_FIX;

// [#36544] `modalSize` (ADR-0049 enforce-or-remove; seat ruling on the card:
// retire). Its one form-view reader was the console's New / Edit record
// dialog, and since #36425 that dialog loads no form view: it lays the record
// out by the object's field groups and chooses its own size. A named or public
// form opens on a page of its own (`/forms/NAME`), never in a dialog, and no
// server surface reads the key, so a stored `modalSize: 'lg'` saved, served and
// changed nothing. The one modal that reads a `modalSize` is the container the
// React `ObjectForm` block opens with `formType='modal'`, and that block keeps
// the prop as its own (`react-blocks.ts` overlay; the `object-form` page
// block's `ObjectFormPropsSchema` declares it too). The
// `form-view-modal-size-removed` conversion (ADR-0087 D2) strips it from
// stored rows and sources. Declared with `//` on purpose, as above.
const FORM_VIEW_MODAL_SIZE_RETIRED =
  '`view.form.modalSize` was removed in @objectstack/spec 19.0.0 (ADR-0049) — no form view opens in a '
  + 'dialog, so nothing reads it from a form view. Delete the key: the console\'s New and Edit dialogs lay '
  + 'a record out by the object\'s `fieldGroups` and choose their own size, a form opened by name gets a '
  + 'page of its own, and the React `ObjectForm` block keeps its own `modalSize` prop for the modal it '
  + 'opens with `formType=\'modal\'`. '
  + 'Run `os migrate meta --from 18` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

// Form-view `layout` retired-value prescriptions (#20221, ADR-0049
// enforce-or-remove). Declared with `//` on purpose — the
// `LIST_VIEW_EXPORT_PDF_RETIRED` placement note applies here too. An
// enum-VALUE narrowing: the enum's own error map carries the prescription,
// keyed on `issue.input`, so only a value which used to be legal gets the "was
// removed" message. The twin of `OBJECT_FORM_LAYOUT_RETIRED`
// (component.zod.ts), whose renderer measurement is recorded in
// `liveness/page.json`, row `regions`: every form presentation folds 'grid' and 'inline' to
// 'vertical', and multi-column is `columns`, honoured under every arm. The
// ADR-0087 conversion `form-layout-inline-grid-to-vertical` rewrites both to
// 'vertical' in every form payload a view carries (`form`, `formViews.*`, a
// form view item's `config`, a flattened form overlay).
const FORM_VIEW_LAYOUT_RETIRED: ReadonlyMap<string, string> = new Map([
  ['grid', "'grid' was removed from the form view `layout` enum in @objectstack/spec 17.5.0 "
    + '(ADR-0049 enforce-or-remove) — no renderer ever gave it a behaviour of its own: every '
    + "form presentation folds it to 'vertical'. Write 'vertical', or omit `layout` ('vertical' "
    + 'is the renderer default); for a multi-column form set `columns` (e.g. `columns: 2`), which '
    + 'the renderer honours under either layout. '
    + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.'],
  ['inline', "'inline' was removed from the form view `layout` enum in @objectstack/spec 17.5.0 "
    + '(ADR-0049 enforce-or-remove) — no renderer ever gave it a behaviour of its own: every '
    + "form presentation folds it to 'vertical', and a row of inline inputs is a toolbar / "
    + "filter-row pattern, not a record-form layout. Write 'vertical', or omit `layout` "
    + "('vertical' is the renderer default). "
    + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.'],
]);

/**
 * The cross-field rules of a form body: the section, wizard-step and
 * field-predicate checks {@link FormViewSchema} runs. A named function so the
 * `form` metadata type ({@link FormSchema}, ADR-0159 D2), whose body IS a form
 * view's, attaches this same binding instead of a copy.
 */
function checkFormViewBody(view: any, ctx: z.RefinementCtx): void {
  // Section-level checks. `.extend()` keeps this refinement (zod 4 attaches
  // refinements to the schema), so the flattened runtime-overlay variant in
  // ViewMetadataSchema enforces it too. [#27155] The split-only `pane` check
  // that used to open this loop is gone: `pane` is a `retiredKey()` tombstone
  // now, refused on every form type at the section itself.
  //
  // ⚠️ This refinement runs BEFORE the `.overwrite()` fold — see
  // {@link foldFormGroupsIntoSections} — so every check here must keep
  // reading BOTH buckets (`sections` AND the legacy `groups` alias).
  for (const [key, sections] of [['sections', view.sections], ['groups', view.groups]] as const) {
    sections?.forEach((section: any, index: number) => {
      // The `features.*` scope-root exclusion (ruled 2026-08-27, objectui#6262
      // — see {@link checkFormViewPredicateFeaturesRoot}): every predicate
      // this form view carries — section-level, field-level at any depth,
      // per-option — is refused when it names the root that is unbound on the
      // standalone form routes. Runs on every form `type`.
      const sectionRefusal = checkFormViewPredicateFeaturesRoot(section?.visibleWhen);
      if (sectionRefusal) {
        ctx.addIssue({ code: 'custom', path: [key, index, 'visibleWhen'], message: sectionRefusal });
      }
      section?.fields?.forEach((field: any, fieldIndex: number) => {
        refineFormFieldFeaturesRoot(field, [key, index, 'fields', fieldIndex], ctx);
      });
      // [#13704] Wizard steps carry no predicate slot and do not collapse —
      // objectui#6237's ruled `FormSectionConfig` split ("WizardForm steps =
      // No"), upgraded from a renderer fact to a parse refusal (#13622 D2/T2,
      // ruled 2026-08-31). Breadth is ruled NARROW: exactly this step-key
      // family — no per-type presentation-key matrix.
      //
      // Post-parse observability decides the spellings checked here: the
      // retired `visibleOn` never reaches this refinement (its tombstone on
      // `FormSectionSchema` refuses it at the section, #23543 F4), so the
      // canonical key is the one spelling to check. `collapsible` /
      // `collapsed` carry `.default(false)`, so an authored `false` is
      // indistinguishable from the default here — and needs no refusal: it
      // declares exactly the behavior a wizard delivers. Only `true` declares
      // behavior a wizard step does not have.
      if (view.type === 'wizard' && section != null) {
        if (section.visibleWhen != null) {
          ctx.addIssue({
            code: 'custom',
            path: [key, index, 'visibleWhen'],
            message:
              '`visibleWhen` on a wizard step is refused: wizard steps carry no predicate slot '
              + '— steps are entered in array order behind the step gate, '
              + 'never conditionally. Put the predicate on the fields inside the step, or use a '
              + '`simple`/`tabbed` form for section-level visibility.',
          });
        }
        for (const collapseKey of ['collapsible', 'collapsed'] as const) {
          if (section[collapseKey] === true) {
            ctx.addIssue({
              code: 'custom',
              path: [key, index, collapseKey],
              message:
                `\`${collapseKey}\` on a wizard step is refused: wizard steps do not collapse — `
                + 'the wizard shows exactly the current step. Remove the key; collapsible '
                + 'grouping belongs to `simple`/`tabbed` sections.',
            });
          }
        }
        // [#13855] The field-group REFERENCE form is refused on a wizard step
        // for the same reason the two refusals above exist, one layer back: a
        // `fieldGroups` entry carries `visibleWhen` and `collapse`, and
        // `deriveFieldGroupLayout` passes both through to the derived section.
        // Accepting `group` here would hand a wizard step exactly the predicate
        // and collapse state #13704 just finished refusing — reached through
        // the object's declaration instead of the step's own keys, so the
        // refusals above would report clean while the behaviour arrived anyway.
        // The section schema cannot see the group (that is cross-schema), so
        // the honest answer at parse is to refuse the reference on this form
        // type, not to guess what the group declares.
        //
        // Deliberately the CONSERVATIVE direction: a wizard step whose group
        // declares neither key is legal metadata this refuses today, and
        // allowing it later (once the renderer half lands and a ruling covers a
        // derived predicate on a step) is additive.
        if (section.group != null) {
          ctx.addIssue({
            code: 'custom',
            path: [key, index, 'group'],
            message:
              '`group` on a wizard step is refused: a field group carries `visibleWhen` and '
              + '`collapse`, and `deriveFieldGroupLayout` passes both through to the section it '
              + 'derives — neither of which a wizard step has a slot for (steps are entered in '
              + 'array order behind the step gate, and the wizard shows exactly the current step). '
              + 'Enumerate the step with `fields: [...]`, or use a `simple`/`tabbed` form to '
              + 'inherit the group.',
          });
        }
      }
    });
  }
  // [#13704] A wizard must declare its steps (#13622 D7, ruled 2026-08-31).
  // Before this refusal, `type: 'wizard'` with absent/empty `sections`
  // silently fell back to plain simple rendering (objectui RecordFormPage's
  // conditional spread + ObjectForm's `sections?.length` guard) — the
  // accepted-but-ignored shape. ⛔ No "at least 2 steps" floor: a one-step
  // wizard is legal and renders.
  //
  // Scoped to the doors where the body claims to be a COMPLETE authored form:
  // `FormViewSchema` itself and the `form` item built from its shape (until
  // protocol 19 also `ViewSchema.form` / `formViews` and the ViewItem config
  // arm, which now refuse a form whole, ADR-0159 D7). The
  // flattened runtime-overlay member (the retired form overlay, built as
  // `.extend(flattenedViewOverlayFields()).strip()`) is exempt: an overlay is
  // a partial patch over a shadowed registry entry — `{ type: 'wizard' }`
  // beside the required `object`+`viewKind` binding, with `sections` supplied
  // by the base view, is its load-bearing round-trip shape (#7025 pins that
  // membership; moving it needs its own ruling, per #7741's precedent). The
  // extension's required `viewKind` is the structural marker of that door: on
  // THIS strict shape the key can never be present (unknown keys are refused
  // before acceptance), so reading it distinguishes the doors mechanically.
  // The step-KEY refusals above run on every door on purpose — they fire only
  // on a key the author wrote, which is never a partial-overlay artifact.
  if (view.type === 'wizard' && typeof (view as { viewKind?: unknown }).viewKind !== 'string') {
    // Mirror `foldFormGroupsIntoSections`' precedence exactly (`sections`
    // wins even when empty), and report at the bucket the author wrote —
    // canonical `sections` when neither bucket is present.
    const steps = view.sections !== undefined ? view.sections : view.groups;
    if (steps === undefined || steps.length === 0) {
      const authoredKey =
        view.sections !== undefined ? 'sections' : view.groups !== undefined ? 'groups' : 'sections';
      ctx.addIssue({
        code: 'custom',
        path: [authoredKey],
        message:
          "A `type: 'wizard'` form view must declare its steps: `"
          + authoredKey + '` is ' + (steps === undefined ? 'absent' : 'empty')
          + ', and the wizard would silently render as a plain simple form. Declare at least one '
          + 'step — `sections: [{ label, fields: [...] }]`; sections ARE the steps, in array order.',
      });
    }
  }
}

/**
 * Form View Schema
 * Defines the layout for creating or editing a single record.
 *
 * @example Simple Sectioned Form
 * {
 *   type: "simple",
 *   sections: [
 *     {
 *       label: "General Info",
 *       columns: 2,
 *       fields: ["name", "status"]
 *     },
 *     {
 *       label: "Details",
 *       fields: ["description", { field: "priority", widget: "rating" }]
 *     }
 *   ]
 * }
 */
export const FormViewSchema = lazySchema(() => strictObject({
  surface: 'this form view',
  history: VIEW_HISTORY,
  // [#13704] `steps` is the word the wizard's own vocabulary teaches (and the
  // deleted fake tutorial taught) — a guidance-refusal with the ruled spelling
  // (#13622 T1, 2026-08-31: ⛔ never an accepted alias; the `groups` alias is
  // history being paid down, not a precedent). The #5099-family shape: the
  // unknown-key rejection itself carries the prescription.
  guidance: {
    steps: 'A wizard\'s steps are its `sections` — there is no `steps` key. '
      + 'Write `type: \'wizard\'` with `sections: [{ label, fields: [...] }, …]`: '
      + 'each section renders as one gated step, and array order is step order.',
  },
}, {
  /**
   * [#27155] The form's LAYOUT, and nothing else (ADR-0050). Where a form opens
   * — drawer, dialog, full page — is the caller's open mode, and a record beside
   * its list is a reader's preference; `split`, `drawer` and `modal` are refused
   * by name with their prescriptions ({@link FORM_VIEW_TYPE_RETIRED}).
   */
  type: enumWithRetiredValues([
    'simple',  // Single column or sections
    'tabbed',  // Tabs
    'wizard',  // Step by step
  ], FORM_VIEW_TYPE_RETIRED).default('simple')
    .describe("Form layout: 'simple' (stacked sections, the default), 'tabbed' (one tab per section) or 'wizard' (one gated step per section). Where the form opens is the caller's choice, not the form's"),

  // --- Presentation options (per `type` variant). These mirror what the
  // ObjectForm component accepts so the protocol declares them; all optional. ---
  /**
   * Field layout within the form body — `vertical` (the renderer default) or
   * `horizontal`. `inline` and `grid` were retired (#20221, ADR-0049): no
   * renderer ever gave either a behaviour of its own, and multi-column is
   * `columns` below, not a layout value. See `FORM_VIEW_LAYOUT_RETIRED`.
   */
  layout: z.enum(['vertical', 'horizontal'], {
    error: (issue) =>
      typeof issue.input === 'string' ? FORM_VIEW_LAYOUT_RETIRED.get(issue.input) : undefined,
  }).optional()
    .describe("Field layout direction — 'vertical' (the renderer default) or 'horizontal'. Multi-column is not a layout value: set `columns`"),
  /** Number of columns for the form body (multi-column forms), honoured under either `layout`. */
  columns: z.number().int().min(1).optional().describe('Number of columns for the form body'),
  /** Optional form title / description (for embedded or standalone forms). */
  title: z.string().optional().describe('Form title'),
  description: z.string().optional().describe('Form description'),
  /** Tabbed (`type: 'tabbed'`). */
  defaultTab: z.string().optional().describe('Initially active tab (tabbed forms)'),
  tabPosition: z.enum(['top', 'bottom', 'left', 'right']).optional().describe('Tab strip position (tabbed forms)'),
  /**
   * Wizard (`type: 'wizard'`) — the step-sequenced form variant. Ruled contract
   * (#13622 proposal D4–D8, maintainer 2026-08-31 「同意」; renderer semantics
   * measured in that proposal against objectui's WizardForm):
   *
   * - **Sections ARE the steps, and array order IS step order (D8).** There is
   *   no `steps:` key (refused with a prescription — see this surface's
   *   `guidance`) and no `order` key: an integer beside the array would be a
   *   second source of truth that a reordering edit silently contradicts.
   * - **The step gate is the DEFAULT semantics of the type (D4).** With
   *   `allowSkip` absent/false, step N+1 opens only after step N submits and
   *   passes validation; going back, and re-entering completed steps, is always
   *   free. `allowSkip: true` grants **navigation freedom, not a validation
   *   exemption** — the final submit still re-validates every step's declared
   *   fields and returns the author to the first failing step. The gate is a
   *   UI admission rule, **never authorization**: nothing server-side evaluates
   *   it, and the server re-validates the submitted record in both modes.
   * - **Per-step validation binds ONLY the existing field-level vocabulary
   *   (D6)**: `required` / `requiredWhen` / `readonlyWhen` / per-option
   *   `visibleWhen`, evaluated by the same canonical rule engine the plain form
   *   renderer and the server share. There is no step-level `ValidationRule`
   *   binding — cross-field/script rules stay write-time vocabulary the server
   *   enforces at final submit.
   * - **Progress is DERIVED state (D5).** Each step's completed / current /
   *   upcoming / invalid standing derives from the gate; `showStepIndicator`
   *   is the only authorable progress surface — no progress object, no
   *   percentages, no custom step-state text.
   * - **Wizard steps carry no predicate slot and do not collapse (D2).**
   *   `visibleWhen` and
   *   `collapsible` / `collapsed: true` on a wizard section are refused at
   *   parse — see the superRefine below; it is the spec-door upgrade of
   *   objectui#6237's ruled `FormSectionConfig` split ("WizardForm steps =
   *   No"). A wizard with absent/empty `sections` is refused too (D7): it used
   *   to silently render as a plain simple form.
   */
  allowSkip: z.boolean().optional().describe(
    'Wizard step-gate opt-out: allow entering a later step without submitting the one before it. '
    + 'Navigation freedom, NOT a validation exemption — the final submit still re-validates every '
    + 'step and returns to the first failing one. Default (absent/false): steps unlock in array '
    + 'order as each prior step submits validly. UI admission only, never authorization.',
  ),
  showStepIndicator: z.boolean().optional().describe(
    'Show the wizard step indicator (renderer default: shown). Step progress '
    + '(completed/current/upcoming/invalid) is derived from the step gate — this boolean is the '
    + 'only authorable progress surface.',
  ),
  /** [#27159] RETIRED with the split form renderer — {@link FORM_VIEW_SPLIT_DIRECTION_RETIRED}. */
  splitDirection: retiredKey(FORM_VIEW_SPLIT_DIRECTION_RETIRED),
  /** [#27155] RETIRED with `type: 'split'` — {@link FORM_VIEW_SPLIT_SIZE_RETIRED}. */
  splitSize: retiredKey(FORM_VIEW_SPLIT_SIZE_RETIRED),
  /** [#27155] RETIRED with `type: 'split'` — {@link FORM_VIEW_SPLIT_RESIZABLE_RETIRED}. */
  splitResizable: retiredKey(FORM_VIEW_SPLIT_RESIZABLE_RETIRED),
  /**
   * [#29012] RETIRED — {@link FORM_VIEW_DRAWER_SIDE_RETIRED}. Inert on a form
   * view since `type: 'drawer'` left it (#27155); the React `ObjectForm` block
   * declares its own `drawerSide` in its overlay (`react-blocks.ts`).
   */
  drawerSide: retiredKey(FORM_VIEW_DRAWER_SIDE_RETIRED),
  /** [#29012] RETIRED — {@link FORM_VIEW_DRAWER_WIDTH_RETIRED}. */
  drawerWidth: retiredKey(FORM_VIEW_DRAWER_WIDTH_RETIRED),
  /**
   * [#36544] RETIRED — {@link FORM_VIEW_MODAL_SIZE_RETIRED}. Inert on a form
   * view since the console's New / Edit dialog stopped loading one (#36425);
   * the React `ObjectForm` block declares its own `modalSize` in its overlay
   * (`react-blocks.ts`).
   */
  modalSize: retiredKey(FORM_VIEW_MODAL_SIZE_RETIRED),

  /**
   * Data Source Configuration. NOT removed in the #3896 sweep despite the
   * ledger's dead verdict — the removal attempt broke the build and thereby
   * re-verified the entry: `defineMetadataForm` (below) writes
   * `data: { provider: 'schema', schemaId }` onto EVERY metadata form, and
   * `metadata-protocol` serves it to the metadata-admin pipeline. The
   * record-form provider values (`object`/`value`) may still be unread — that
   * is a narrower value-subset audit, not a key removal. The former `api`
   * value is retired on the union itself (`VIEW_DATA_API_PROVIDER_RETIRED`).
   */
  data: ViewDataSchema.optional().describe('Data source configuration (defaults to "object" provider)'),

  sections: z.array(FormSectionSchema).optional(), // For simple layout
  /**
   * Legacy alias of {@link FormViewSchema.sections} — accepted at INPUT, folded
   * onto `sections` at parse (#6926), and therefore never present in a parsed
   * form. See {@link foldFormGroupsIntoSections} for the fold and why it lives
   * here rather than in each consumer.
   */
  groups: z.array(FormSectionSchema).optional().describe(
    '[LEGACY ALIAS → `sections`] Accepted for back-compat and folded onto `sections` at parse; `sections` wins when both are present. Prefer `sections`.',
  ),

  /**
   * Inline child collections (master-detail). When present, the standard
   * create/edit form for this object renders as a master-detail form — the
   * object's own fields on top, an editable grid per child collection below,
   * persisted together in ONE atomic transaction — with no bespoke page. Each
   * entry needs only `childObject`; the relationship FK and grid columns are
   * derived from the child object's metadata (override via
   * `relationshipField` / `columns`).
   */
  subforms: z.array(strictObject({
    surface: 'this subform',
    history: VIEW_HISTORY,
    // `object` is the word every OTHER block on this surface uses for an object
    // name (`ViewDataSchema.object`, `ViewItemSchema.object`), so writing it
    // here is an author being consistent — not making a typo.
    aliases: {
      object: 'childObject', childObjectName: 'childObject', child: 'childObject',
      foreignKey: 'relationshipField', relationField: 'relationshipField', parentField: 'relationshipField',
      fields: 'columns', label: 'title', sumField: 'amountField', rollupField: 'totalField',
    },
  }, {
    childObject: z.string().describe('Child object whose records are entered inline'),
    relationshipField: z.string().optional().describe('FK on the child pointing back to the parent (auto-detected when omitted)'),
    // #20901 — the SAME column contract a relationship field's `inlineColumns`
    // takes, referenced rather than copied: both carriers feed one objectui
    // grid, so the rulings the column carries (`scale` refused on a `currency`
    // column — ruling B on #19629, remedy 乙 on #19910) hold on both. Until
    // this was a reference the carrier was `z.array(z.any())`, so a refused
    // key and a key the grid never reads both published green here. A column
    // that declares no `type` takes it from the child field at render time;
    // `defineStack`'s cross-reference check judges that resolved type.
    columns: z.array(InlineGridColumnSchema).optional().describe("Editable grid columns (derived from the child object when omitted). Each entry is the strict, name-keyed inline grid column a relationship field's `inlineColumns` takes ({ name, label?, type?, … } — objectui GridColumn); identity-only entries ({ name }) hydrate everything else from the child object's fields. Unknown keys and the retired `field` spelling are refused at parse."),
    amountField: z.string().optional().describe('Numeric child column summed for the running total'),
    totalField: z.string().optional().describe('Parent field to receive the rolled-up sum'),
    title: z.string().optional().describe('Section title'),
    addLabel: z.string().optional().describe('Add-row button label'),
    minRows: z.number().optional(),
    maxRows: z.number().optional(),
  })).optional().describe('Inline master-detail child collections'),

  /** Public form sharing configuration */
  sharing: SharingConfigSchema.optional().describe('Public sharing configuration for this form'),

  /**
   * What happens after a successful submit.
   *
   * The default when this is omitted is **mode-aware**, not a single fixed
   * kind (ruled 2026-08-10 on #7245): the public `/_console/f/:slug` path
   * defaults to `thank-you` — there is no record an anonymous submitter is
   * allowed to read back, so a confirmation panel is all there is to show.
   * The internal `/_console/forms/:name` path — where `type: 'form'` actions
   * send operators — defaults to redirecting to the record that was just
   * created, since an operator who just created a record belongs on that
   * record. An explicit `submitBehavior` always wins, in either mode.
   *
   * - `thank-you` — show a confirmation panel
   * - `redirect` — send the browser to a URL
   * - `continue` — reset the form so another response can be entered
   * - `next-record` — advance to the next record (internal queues only)
   */
  // ⚠️ `discriminatedUnion`, not `union` — deliberately, and it is the closing
  // that forces the choice. A plain `z.union` of four STRICT members reports a
  // bad key as `invalid_union` carrying four sub-errors, one per member, and
  // #5014 measured that the renderers flatten those to a bare "Invalid input" —
  // so the prescription this campaign exists to deliver would never reach the
  // author. Discriminating on the `kind` literal that is already there picks
  // the ONE intended member and reports its message verbatim. No input changes
  // shape: every member already required its own `kind` literal.
  submitBehavior: z.discriminatedUnion('kind', [
    strictObject({
      surface: 'this `thank-you` submit behavior',
      history: VIEW_HISTORY,
      aliases: { heading: 'title', text: 'message', body: 'message', description: 'message' },
    }, {
      kind: z.literal('thank-you'),
      // [#28005] `z.string()` stays the type, as on the redirect's `url`: the
      // renderer receives the text the author wrote and fills each token from
      // the submit answer. The shape is a `.regex()`, not a refine, so the
      // published JSON Schema carries it as a `pattern` too; `checkThankYouText`
      // words the refusal, and `thankYouRecordFieldNames` reads which fields a
      // text names.
      title: z.string()
        .regex(THANK_YOU_TEXT_RE, { error: (issue) => checkThankYouText(String(issue.input), 'title') })
        .optional()
        .describe(
          'Heading of the confirmation panel. May name a field of the submitted record as '
          + '`{{record.field_name}}`, and only a field the engine generates on insert (an `autonumber` '
          + 'field, e.g. a case number): a hook-derived value never reaches an anonymous visitor.',
        ),
      message: z.string()
        .regex(THANK_YOU_TEXT_RE, { error: (issue) => checkThankYouText(String(issue.input), 'message') })
        .optional()
        .describe(
          'Body of the confirmation panel. May name a field of the submitted record as '
          + '`{{record.field_name}}`, and only a field the engine generates on insert (an `autonumber` '
          + 'field, e.g. a case number): a hook-derived value never reaches an anonymous visitor.',
        ),
    }),
    strictObject({
      surface: 'this `redirect` submit behavior',
      history: VIEW_HISTORY,
      // `delay` / `delayMS` are one keystroke and one capital from `delayMs`;
      // the unit is in the name, so a bare `delay` is genuinely ambiguous and
      // gets pointed at the spelled-out key rather than silently dropped.
      aliases: { delay: 'delayMs', delayMS: 'delayMs', timeout: 'delayMs', to: 'url', href: 'url', target: 'url' },
    }, {
      kind: z.literal('redirect'),
      // The ruled shape — see `checkSubmitRedirectUrl` above for what each
      // refusal defends and why the refine, not the consumer, is where it
      // lands. `z.string()` stays the type on purpose: the consumption ruled in
      // is a verbatim redirect on the resolved path, so this key must keep
      // arriving at the renderer as the string the author wrote (an
      // `Expression` envelope would change what `FormPage` reads).
      url: z.string()
        .superRefine((raw, ctx) => {
          const refusal = checkSubmitRedirectUrl(raw);
          if (refusal) ctx.addIssue({ code: 'custom', message: refusal });
        })
        .describe(
          'Where the browser goes after a successful submit. '
          + '(1) RELATIVE paths only — it must start with `/`, and absolute or protocol-relative '
          + 'URLs are refused, which is what closes the open-redirect face; '
          + '(2) interpolation ONLY from declared record fields, spelled `{{record.field_name}}`, '
          + 'and every interpolated value is URL-escaped when the redirect is built; '
          + '(3) a verbatim redirect on the resolved relative path is the intended consumption. '
          + "To send the browser OUT of the app, use an app navigation item (`{ type: 'url', url }`) instead.",
        ),
      delayMs: z.number().int().min(0).optional(),
    }),
    strictObject({
      surface: 'this `continue` submit behavior',
      history: VIEW_HISTORY,
      // `continue` resets the form and takes no options; an author configuring
      // confirmation text wanted the `thank-you` kind instead.
      guidance: {
        title: 'The `continue` behavior takes no options — it just resets the form. For a confirmation panel use `{ kind: "thank-you", title, message }`.',
        message: 'The `continue` behavior takes no options — it just resets the form. For a confirmation panel use `{ kind: "thank-you", title, message }`.',
      },
    }, { kind: z.literal('continue') }),
    strictObject({
      surface: 'this `next-record` submit behavior',
      history: VIEW_HISTORY,
      guidance: {
        title: 'The `next-record` behavior takes no options — it advances to the next record. For a confirmation panel use `{ kind: "thank-you", title, message }`.',
        message: 'The `next-record` behavior takes no options — it advances to the next record. For a confirmation panel use `{ kind: "thank-you", title, message }`.',
      },
    }, { kind: z.literal('next-record') }),
  // The `url` describe below carries the rule in full, but it reaches only
  // the generated JSON Schema: the references page renders a union as one type
  // expression, so a member's inner key gets no row of its own. The headline
  // therefore rides HERE, where the reference table does have a row. The
  // ruling is #7496 on the tracker, ruled 2026-08-11. Internal readers get the
  // id and the date here; the author-facing sentence carries neither — it
  // states the rule, which is what an author reading the property help acts
  // on (#22093). This text is projected into the published skill
  // `skills/objectstack-ui/references/react-blocks.md` (`gen:react-blocks`),
  // a governed surface, and into the reference docs (`gen:docs`).
  ]).optional().describe(
    "Post-submit behavior. On the `redirect` arm, `url` is relative-only and interpolates "
    + 'only declared record fields as `{{record.field_name}}`, URL-escaped.',
  ),

  /**
   * Structured action-button config: per-button visibility + label for
   * `submit` / `cancel`. The spec home for the flat renderer-invented keys
   * ObjectUI's `ObjectForm` used to read (`showSubmit`/`submitText`/
   * `showCancel`/`cancelText`) — now consumed: `ObjectForm` folds `buttons.*`
   * down onto those flat props at render (framework#1894, #2998), and every
   * console form entry point draws them (#26843). Authoring `buttons` takes
   * effect; a stale flat key still wins where explicitly set.
   *
   * [#27153] `reset` is a `retiredKey()` tombstone (ADR-0049 enforce-or-remove):
   * no form drew a reset button and its `label` had no reader.
   */
  buttons: z.object({
    submit: FormButtonConfigSchema.optional().describe('Submit button'),
    cancel: FormButtonConfigSchema.optional().describe('Cancel button'),
    /** [#27153] RETIRED — {@link FORM_VIEW_BUTTONS_RESET_RETIRED}. */
    reset: retiredKey(FORM_VIEW_BUTTONS_RESET_RETIRED),
  }).strict().optional()
    .describe('Form action-button visibility & labels; folded onto the flat renderer props by ObjectUI ObjectForm.'),

  /**
   * Initial field values for create-mode forms, keyed by field machine name —
   * the spec home for ObjectUI's renderer-invented `initialValues`. Consumed:
   * `ObjectForm` folds `defaults` into its create-mode initial values at render
   * (framework#1894, #2998); an explicit `initialValues` (e.g. URL prefill)
   * still wins.
   */
  defaults: z.record(z.string(), z.unknown()).optional()
    .describe('Initial field values for create-mode forms (folded into ObjectUI ObjectForm initial values;).'),

}).superRefine(checkFormViewBody).overwrite(foldFormGroupsIntoSections));

/**
 * Object-scoped user filters (ADR-0047 amendment, framework #2679 / objectui #2338).
 *
 * A {@link UserFiltersSchema} restricted to the styles that make sense on an object
 * list view: `dropdown` (per-field value chips — the Airtable "quick filter" pills)
 * and the deprecated `toggle`. The `tabs` element and its two companions
 * (`showAllRecords`, `allowAddTab`) are OMITTED because an object view's saved-view
 * switcher (`ViewTabBar`) already owns the tab-bar role — a `tabs` user-filter would
 * render a second, conflicting tab bar. Need named presets on an object? Use
 * `listViews` (each becomes a segmented tab).
 *
 * ## Why this carries its OWN error map instead of inheriting the base's (#5073)
 *
 * The shape is still DERIVED — `.omit()` off {@link UserFiltersSchema}, so a key
 * added upstream flows in rather than being re-transcribed (#2231). What is not
 * inherited is the unknown-key message, and that is deliberate: `.omit()` keeps the
 * base's `strictObject` error map, whose `knownKeys` were read from the base's shape
 * — which still contains the three omitted keys. Measured before this was written:
 * an author who typed `tab` on an object view got *"Did you mean `tab` → `tabs`?"*,
 * a suggestion to write the one key this surface refuses, and a bare `tabs` was
 * rejected with no prescription at all. Both are the campaign's finding 7 — the fix
 * signposting the way into the failure it exists to kill — and #5073 is the change
 * that turned these keys from silently-dropped into rejected, so the message is this
 * change's own responsibility. Rebuilding the map over the OMITTED shape drops the
 * three keys out of the suggestion pool, and `guidance` gives each the pointer the
 * CLI lint (`packages/lint/src/validate-list-view-mode.ts`) already carries.
 */
export const ObjectUserFiltersSchema = lazySchema(() => strictObject({
  surface: 'these object user filters',
  history: VIEW_HISTORY,
  guidance: {
    tabs: '`tabs` presets are page-only: an object view\'s tab bar is its saved-view switcher (ViewTabBar), and a second one would collide. Define each preset as a named entry under the object\'s `listViews` instead — every one renders as a segmented tab.',
    showAllRecords: '`showAllRecords` configures the page-only `tabs` element. On an object view the default list view already is the "all records" entry; use `listViews` for the named presets beside it.',
    allowAddTab: '`allowAddTab` configures the page-only `tabs` element. An object view\'s tab bar is the saved-view switcher (ViewTabBar), which owns its own add control.',
  },
}, {
  ...UserFiltersSchema.omit({ tabs: true, showAllRecords: true, allowAddTab: true }).shape,
  element: z.enum(['dropdown', 'toggle']).default('dropdown')
    .describe('Filter control style on object views: "dropdown" (per-field value chips). "toggle" is deprecated. "tabs" is page-only — use `listViews` for named presets.'),
}));

/**
 * ADR-0047 "views" mode — an object's default list + named list views.
 *
 * Structurally a {@link ListViewSchema} whose `userFilters` is narrowed to
 * {@link ObjectUserFiltersSchema}: `dropdown` value chips are allowed (ADR-0047
 * amendment, framework #2679), but the page-only `tabs` preset bar is not — that
 * belongs to a page list (`InterfaceListPage`, "filters" mode), because an object
 * view's only tab-bar nav is the `ViewTabBar`. The narrowed schema makes a `tabs`
 * user-filter untypable at author time (tsc); the CLI `validate` list-view-mode rule
 * reports it pre-parse. See objectui #2338.
 */
export const ObjectListViewSchema = lazySchema(() =>
  ListViewShapeSchema.omit({ userFilters: true })
    .extend({ userFilters: ObjectUserFiltersSchema.optional() })
    // Derived from the UNREFINED shape (zod 4 refuses `.omit()` on a refined
    // object), so the binding checks are re-attached here rather than inherited.
    // Dropping either line would leave `objects[].listViews.*` — the ADR-0047
    // authoring surface — as the one door where a calendar-enabled view with
    // no `calendar:` block, or a chart view binding no dataset, parses clean.
    .superRefine(checkListViewCalendarVisualization)
    .superRefine(checkListViewChartBinding)
    .superRefine(checkListViewTimesheetBinding));

/**
 * [#4001/#7741] The wrap remedy, ONE prose source for two doors: the container's
 * unknown-key guidance (the build/authoring door below) and the inline overlay
 * arms' missing-binding refusals (the runtime write door —
 * {@link flattenedViewOverlayFields}). The ruling on #7741 (2026-08-12) requires
 * the write door to reuse the build path's existing guidance — 「写门的拒绝复用
 * build 路径已有的 guidance」 — so the sentence is shared rather than forked into
 * a second copy that would drift on the first rewording.
 */
const VIEW_WRAP_REMEDY =
  'Wrap it: `defineView({ list: { type, data, columns, … } })`, or name it — '
  + '`defineView({ listViews: { my_view: { … } } })`.';

/**
 * [ADR-0159 D7, #37112] The three old form shapes, RETIRED in protocol 19: a
 * form is a `form` item (`forms:`), never a member of a `view`. Each shape
 * answers with its prescription: the container's `form` and `formViews`
 * ({@link ViewSchema}, `retiredKey`) and the `form` member of
 * {@link ViewKindSchema} (a `viewKind: 'form'` item or flattened body).
 *
 * The source conversion `view-forms-to-form-items` moves each form a source
 * authors in `views[]` to `forms[]`; stored rows move only through the
 * deployment's switch (`os migrate protocol --to 19 --apply`). A stored row the
 * switch did not move is still read, never refused at the read: the kept
 * withdrawal reader and rule 11's replacement check read its raw body
 * (`projectViewForms`, ADR-0159 D6 rules 10 and 11). No `form` read serves its
 * form content, and no `view` read serves a form item: a stored `viewKind:
 * 'form'` row answers no item. A stored old-shape container is served by name
 * as stored, its retired members included, and saving that body back through
 * the `view` door is refused (`422 INVALID_METADATA`, located at the retired
 * member): nothing stored changes, so the read-modify-write of a console that
 * fetched it loses no stored state. Pinned in `@objectstack/rest`'s
 * `stored-forms-major19-kept-reader.test.ts` ("a save-back of an old-shape
 * container is refused, so no stored state is lost").
 *
 * Declared ABOVE {@link ViewSchema} on purpose: under `OS_EAGER_SCHEMAS=1`
 * every `lazySchema` factory runs at module init in file order, and a `const`
 * below its first eager reader is a TDZ error.
 */
const VIEW_FORM_RETIRED =
  '`view.form` was removed in @objectstack/spec 19.0.0 (ADR-0159 D7) — a form is its own metadata type, and '
  + 'a `view` holds lists only. Move the form to the stack\'s `forms:` as a `form` item named `OBJECT.form` '
  + '(`defineForm({ name, object, sections, … })`, the body at the top level and bound with `object`); a '
  + 'record\'s New and Edit dialogs lay out by the object\'s `fieldGroups` and read no form, so a create or '
  + 'edit form that nothing else opens is deleted, not moved. '
  + 'Run `os migrate meta --from 18` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const VIEW_FORM_VIEWS_RETIRED =
  '`view.formViews` was removed in @objectstack/spec 19.0.0 (ADR-0159 D7) — a form is its own metadata type, '
  + 'and a `view` holds lists only. Move each entry to the stack\'s `forms:` as a `form` item named '
  + '`OBJECT.KEY` (`defineForm({ name, object, sections, … })`, the body at the top level and bound with '
  + '`object`); the name stays the one it is served under, so a `type: \'form\'` action and a public link keep '
  + 'reaching it. '
  + 'Run `os migrate meta --from 18` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const VIEW_KIND_FORM_RETIRED =
  "`view.viewKind: 'form'` was removed in @objectstack/spec 19.0.0 (ADR-0159 D7) — a form is its own metadata "
  + 'type, and a view item is a list. Save the form as a `form` item (`forms:`, or `PUT /api/v1/meta/form/NAME`) '
  + 'with its `config` body at the top level and `object` naming the object it submits into; the name stays '
  + '`OBJECT.KEY`. '
  + 'Run `os migrate meta --from 18` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * The error a view item's discriminated union answers when no arm matches its
 * `viewKind`: the retired `form` value gets its prescription
 * ({@link VIEW_KIND_FORM_RETIRED}); any other value keeps zod's own message.
 */
function retiredFormViewKindError(issue: { input?: unknown }): string | undefined {
  const input = issue.input;
  return input !== null && typeof input === 'object' && (input as { viewKind?: unknown }).viewKind === 'form'
    ? VIEW_KIND_FORM_RETIRED
    : undefined;
}

/**
 * Master View Schema
 * Can define multiple named views.
 */
/**
 * View Container Schema
 * Aggregates all view definitions for a specific object or context.
 *
 * @example
 * {
 *   list: { type: "grid", columns: ["name"] },
 *   listViews: {
 *     "all": { label: "All", filter: [] },
 *     "my": { label: "Mine", filter: [["owner", "=", "{current_user_id}"]] }
 *   }
 * }
 */
export const ViewSchema = lazySchema(() => strictObject({
  surface: 'this view container',
  history: VIEW_HISTORY,
  // The one mistake this shape actually sees: a FLAT list view written where a
  // CONTAINER goes. `defineView` has guarded it since the container was
  // introduced, with a comment saying why — "`ViewSchema` strips unknown
  // top-level keys, so a flat list view would parse to an empty container".
  // Another bespoke guard built to work around silent stripping, and like every
  // other one this campaign has found, it covered ONE door: `defineView`. The
  // metadata door (Studio, the API, an agent) got the empty container in
  // silence. Closing the shape covers both; the guard stays for the case strict
  // cannot see — `defineView({})`, an empty container with no unknown keys at
  // all, which is still zero views registered.
  //
  // `name`, `label` and `object` are NOT in this list, and the first draft had
  // all three — wrongly. A container carries its own identity and its object
  // binding. Its `name` is written by the metadata door itself: `saveMetaItem`
  // stamps the save name onto a body that has none (`normalizeViewMetadata`)
  // and serves it back, so a read-then-write round trip sends it. That stamp is
  // the only platform writer of the key — artifact-shipped containers carry
  // none, and the validation sweep passes its name as the request name, not in
  // the body. An authored `name` is held to one rule at every door that files a
  // container: when set, it equals the key that door files it under (the object
  // key the source registrars derive from the binding; the save name at
  // `saveMetaItem`), or the door refuses it (`@objectstack/metadata/view-container-name`).
  // And a stack-level `views: [...]` entry needs `object` to say which object it
  // belongs to (this file's own note on `ObjectListViewSchema` calls the
  // container "view definitions for a specific object", and `getViewsByObject()`
  // is what reads that binding). Tombstoning them rejected shapes the platform
  // itself writes.
  //
  // The list below is what survived an EMPIRICAL check rather than a confident
  // one: every container literal in the repo was scanned for these nine keys,
  // and only `name` / `label` / `object` ever appear on one. That check should
  // have come before the guidance, not after three CI failures — a guidance
  // entry is a claim about the schema, and claims need verifying like code.
  guidance: Object.fromEntries(
    ['type', 'columns', 'data', 'viewKind', 'filters', 'sort']
      .map((k) => [k, `\`${k}\` belongs to a single VIEW, not to the container. ${VIEW_WRAP_REMEDY} The container's own keys are \`list\` and \`listViews\`.`]),
  ),
}, {
    // Item identity. The container is a registered metadata item, so the door
    // supplies these — declared for the same reason `translation` needed them
    // (#4001 batch 5): undeclared, they were stripped, and the metadata door
    // quietly discarded an item's own name on the way through.
    // No grammar, and that is the ADR-0017 §3.2 dual-read talking: the
    // container is registered under the BARE object key, so its own name is
    // `crm_lead` — flat by construction, where a standalone ViewItem record
    // must be `crm_lead.<viewKey>`. Stated once in this module's header block.
    name: z.string().optional().describe('Item name — supplied by the metadata door; for an object-scoped container it is the object name.'),
    label: I18nLabelSchema.optional().describe('Human-readable label shown in metadata lists.'),
    object: z.string().optional().describe('Object this container binds to — how a stack-level `views: [...]` entry says which object its views belong to; read by `getViewsByObject()` / `GET /meta/view?object=`.'),
    list: ObjectListViewSchema.optional(), // Default list view (views mode — dropdown userFilters allowed, no tabs; ADR-0047)
    // [ADR-0159 D7] RETIRED in protocol 19 — see {@link VIEW_FORM_RETIRED}.
    form: retiredKey(VIEW_FORM_RETIRED),
    listViews: z.record(z.string(), ObjectListViewSchema).optional().describe('Additional named list views (views mode — dropdown userFilters allowed, no tabs; ADR-0047)'),
    // [ADR-0159 D7] RETIRED in protocol 19 — see {@link VIEW_FORM_VIEWS_RETIRED}.
    formViews: retiredKey(VIEW_FORM_VIEWS_RETIRED),
  /**
   * ADR-0010 §3.7 — Package-level protection envelope. Package
   * authors declare lock policy here, in a code package's source;
   * the loader translates it into the private `_lock` envelope at
   * registration time and strips this block. The metadata API's
   * save door does not translate it and refuses it (`400
   * VALIDATION_ERROR`), so that door never stores it. See
   * `shared/protection.zod.ts`.
   */
  protection: ProtectionSchema.optional().describe(
    'Package author protection block — lock policy for this view.',
  ),

  // ADR-0010 — runtime protection envelope (internal — set by loader).
  ...MetadataProtectionFields,

}));

/**
 * Type-safe factory for creating view definitions.
 *
 * Validates the config at creation time using Zod `.parse()`, and rejects a
 * container that defines no views: `ViewSchema` strips unknown top-level keys,
 * so a *flat* list view (`{ name, label, type, columns, ... }`) would parse to
 * an empty container — zero views register and the Console silently renders
 * nothing. Failing here surfaces that authoring mistake at build time.
 *
 * @example
 * ```ts
 * const taskViews = defineView({
 *   list: {
 *     type: 'grid',
 *     data: { provider: 'object', object: 'task' },
 *     columns: ['subject', 'status', 'priority', 'due_date'],
 *   },
 * });
 * ```
 */
export function defineView(config: z.input<typeof ViewSchema>): ViewParsed {
  const parsed = ViewSchema.parse(config);
  const viewCount =
    (parsed.list ? 1 : 0) +
    Object.keys(parsed.listViews ?? {}).length;
  if (viewCount === 0) {
    throw new Error(
      'defineView: the container defines no views — nothing registers and no view appears in the Console. '
      + 'Declare at least one of `list`, `listViews`. '
      + 'If you passed a flat list view ({ name, label, type, columns, ... }), wrap it: '
      + 'defineView({ list: { type, data, columns, ... } }).'
    );
  }
  return parsed;
}

// ───────────────────────────────────────────────────────────────────────────
// Independent View Item model (Object has-many View)
// ───────────────────────────────────────────────────────────────────────────
//
// The {@link ViewSchema} *container* above aggregates every view of an object
// into one document. That model cannot express runtime-authored views (a user
// adding "My high-value leads" at runtime cannot append to a developer's source
// file), and it forces multiple distinct views into a single designer.
//
// {@link ViewItemSchema} promotes each named view to a first-class, independently
// addressable entity bound to its object by a foreign key. The object↔view
// switcher is then a *query* (`getViewsByObject`) rather than embedded storage —
// mirroring Airtable / Salesforce / Notion, where a table/object has-many views.
//
// `defineView` is retained as authoring sugar: the backend loader expands an
// aggregated document into N ViewItems at registration time, so existing
// `*.view.ts` files and the published spec keep working unchanged.

/**
 * Qualified view-item identity: `<object>.<viewKey>` — dotted snake_case
 * segments, e.g. `crm_lead.pipeline`. Globally unique, and the object can be
 * recovered from the prefix, so the registry key never collides across objects.
 *
 * The dot-REQUIRED arity of the platform's one item-name grammar
 * (`QUALIFIED_ITEM_NAME_PATTERN`, `shared/identifiers.zod.ts` — commit 311433f6b): same
 * segment source as `MetadataItemNameSchema`, which the metadata publish door
 * enforces with the qualifier optional. Grammar changes belong there, not here.
 */
export const ViewItemNameSchema = z
  .string()
  .regex(
    QUALIFIED_ITEM_NAME_PATTERN,
    'View item name must be a dotted snake_case qualified name, e.g. "crm_lead.pipeline".',
  )
  .describe('Globally-unique view id, `<object>.<viewKey>`.');

// [#29037] `scope: 'personal'` retired member — the prescription it answers
// with at parse (`enumWithRetiredValues`, `../shared/retired-key.ts`). Declared
// with `//` on purpose: an enum's error map consumes it, it is no documented
// surface. Declared ABOVE `ViewScopeSchema`, which is built at module init.
// The `view-personal-declarations-removed` conversion (ADR-0087 D2,
// `conversions/registry.ts`) deletes the member from existing sources and
// stored rows.
const VIEW_SCOPE_RETIRED = {
  personal:
    "`view.scope: 'personal'` was removed in @objectstack/spec 18.3.0 (ADR-0049 enforce-or-remove) — nothing "
    + 'ever restricted a `personal` view item to one user: the view switcher lists every item bound to the '
    + 'object, so a view marked personal was listed for every user who can read the object. Delete the value; '
    + 'a view item without `scope` from source is a `package` item, and a runtime-authored one is `shared`. '
    + 'Personal named views are a user-owned record, not a view item (ADR-0017). '
    + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
} as const;

/**
 * Identity layer for a view item — its visibility scope and ownership.
 *
 * - `package`  — shipped from `*.view.ts` source / an installed package.
 *                Not deletable (reinstall restores it); customisable via an
 *                override layer.
 * - `shared`   — authored at runtime, visible org-wide. Creating one is gated
 *                by the `view.manageShared` capability.
 *
 * `personal` was retired (#29037, ADR-0049 enforce-or-remove) and is refused
 * at parse with {@link VIEW_SCOPE_RETIRED}'s prescription. It promised a
 * per-user layer and nothing ever delivered one: the item-level `owner` key
 * that was to name the user was retired with `hidden` (see
 * {@link VIEW_ITEM_OWNER_RETIRED}), and both switcher read paths list every
 * item bound to the object, so a `personal` item was shown to every user who
 * can read the object. Per-user scoping is no longer a parked direction for
 * view items: the maintainer ruled (#28971, letter C) that personal named
 * views are a user-owned record, not a view item, and that they do not reuse
 * this value (the ADR-0017 / ADR-0131 D13 notes, PR #29321).
 *
 * Named `scope` (not `provenance`) to avoid colliding with the loader-set
 * `_provenance` envelope field, which tracks a different axis
 * (package | org | env-forced | platform).
 */
export const ViewScopeSchema = enumWithRetiredValues(['package', 'shared'], VIEW_SCOPE_RETIRED)
  .describe('View identity layer: package | shared.');

/**
 * Discriminator for the kind of view a {@link ViewItemSchema} carries: a list.
 *
 * [ADR-0159 D7] `form` was a member until protocol 19 and is RETIRED: it
 * answers with {@link VIEW_KIND_FORM_RETIRED}'s prescription. A form is a
 * `form` item.
 */
export const ViewKindSchema = enumWithRetiredValues(['list'], { form: VIEW_KIND_FORM_RETIRED })
  .describe('The family of the view: a list (`form` was retired in protocol 19 — a form is a `form` item).');

/**
 * [#20085] Prescriptions for the view item's two retired identity keys —
 * ADR-0049 enforce-or-remove, triage direction 「retire both keys」.
 *
 * Both were declared on {@link viewItemBaseShape}, accepted by the strict
 * authoring door and by the wire member `saveMetaItem` validates, stored
 * verbatim — and read by nothing. Measured before removal, with lit controls:
 * no writer and no reader of either view-item key in this framework, in
 * objectui at its pin and at `main`, or in cloud; both switcher read paths
 * (`GET /meta/view?object=` in `rest-server.ts`, `getViewsByObject` in
 * `metadata-manager.ts`) filter on `viewKind` + `object` and sort on `order`,
 * never on `hidden`, and nothing ever scoped a view by `owner`. So an author —
 * very often an AI — who wrote `hidden: true` or `owner: '…'` got a clean save
 * and no effect, and a view marked as one user's was shown to everyone: the
 * `owner` half is a visibility claim, the security shape ADR-0049 is about.
 *
 * [#20230] The SAME two constants tombstone the flattened overlay's own
 * `owner` / `hidden` ({@link flattenedViewOverlayFields}) — one family, one
 * text, triage direction 「follow #20085's disposition for the same key
 * pair」. The overlay door (a lean personalization PUT with no `config`)
 * declared both names separately, accepted and stored them, and nothing read
 * either. Writer census before removal: none in this framework or its
 * examples, in objectui at its pin and at `main` (the toolbar writes only
 * `rowHeight` / `sort` / `hiddenFields` / `columnState` / `inlineEdit`, the
 * switcher only `label` / `isPinned` / `isDefault` / `sortOrder`), or in the
 * HotCRM app; cloud was not reachable from that census.
 *
 * Declared ABOVE {@link viewItemBaseShape} on purpose: under
 * `OS_EAGER_SCHEMAS=1` every `lazySchema` factory runs at module init in file
 * order, and a `const` below its first eager reader is a TDZ error (the
 * `strict-object.ts` docblock carries the measured incident).
 */
const VIEW_ITEM_OWNER_RETIRED =
  '`view.owner` was removed in @objectstack/spec 17.5.0 (ADR-0049 enforce-or-remove) — it named the '
  + 'user a `personal` view item belonged to, and nothing ever read it: the view switcher '
  + '(`GET /meta/view?object=`) serves every item bound to the object without looking at `owner`, so a '
  + 'view marked as one user\'s was listed for every user who can read the object. Delete the key. '
  + 'Nothing restricts a view item to one user — personal named views are a user-owned record, not a view '
  + 'item (ADR-0017) — so a view item is visible to everyone who can read its object. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const VIEW_ITEM_HIDDEN_RETIRED =
  '`view.hidden` was removed in @objectstack/spec 17.5.0 (ADR-0049 enforce-or-remove) — it promised to '
  + 'hide a view item from the switcher, and nothing ever read it: `GET /meta/view?object=` and the '
  + 'console\'s view switcher list every item bound to the object, `hidden: true` included. Delete the key; '
  + 'to take a view out of the switcher, delete the view item itself (or stop shipping it from source). '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * Fields shared by every independent view item, regardless of kind. Returned
 * as a raw Zod shape so it composes into each discriminated-union member
 * without forcing eager schema construction.
 */
function viewItemBaseShape() {
  return {
    // The dot is REQUIRED here and NOWHERE ELSE in the `view` family — the
    // overlay and container spellings declare an ungrammared `name`. The
    // three-way rule, and both directions it is misread in, are stated once in
    // this module's header block.
    name: ViewItemNameSchema,
    object: z
      .string()
      .describe('Bound object name — the foreign key used to aggregate views.'),
    label: I18nLabelSchema.optional().describe('Display label (supports i18n).'),
    isDefault: z
      .boolean()
      .optional()
      .describe("Whether this is the object's default view in the switcher."),
    order: z
      .number()
      .int()
      .optional()
      .describe("Sort order within the object's view switcher / left rail."),
    scope: ViewScopeSchema.optional().describe(
      'Identity layer (defaults to `package` for source-loaded views).',
    ),
    /**
     * [#20085] RETIRED — see {@link VIEW_ITEM_OWNER_RETIRED} /
     * {@link VIEW_ITEM_HIDDEN_RETIRED} for what was measured.
     *
     * Tombstoned HERE, on the shared shape, rather than deleted with a
     * `guidance` entry on {@link VIEW_ITEM_SURFACE}: this shape feeds TWO doors.
     * The strict authoring door ({@link ViewItemSchema}) would refuse a bare
     * deletion, but the wire member ({@link ViewItemWireSchema}, `.strip()`,
     * member 1 of the union `saveMetaItem` validates) would STRIP it in silence
     * (ADR-0104) — the very no-effect save this retirement exists to end. One
     * `retiredKey()` here reaches both, which is the derive-by-reference rule
     * {@link viewItemArmShape} exists for: `tsc` types the key `never` on
     * `defineViewItem`'s input, and every parse raises the prescription.
     *
     * The flattened-overlay members declare their OWN `owner` / `hidden`
     * (`flattenedViewOverlayFields()`) — a different door, a lean
     * personalization PUT with no `config`. [#20230] They are tombstoned
     * there too, with these same two texts. The D2 conversion
     * `view-item-owner-hidden-removed` stays scoped to the record spelling;
     * `view-overlay-owner-hidden-removed` strips the overlay spelling.
     */
    owner: retiredKey(VIEW_ITEM_OWNER_RETIRED),
    hidden: retiredKey(VIEW_ITEM_HIDDEN_RETIRED),
    /**
     * Package author protection block — same envelope as {@link ViewSchema}:
     * the loader translates it into the private `_lock` envelope, and the
     * metadata API's save door refuses it.
     */
    protection: ProtectionSchema.optional().describe(
      'Package author protection block — lock policy for this view.',
    ),
    // ADR-0010 — runtime protection envelope (internal — set by loader).
    ...MetadataProtectionFields,
    // ADR-0146 D2 — the override declaration (authored; travels with the item).
    ...OverrideDeclarationFields,
  };
}

/**
 * Independent View Item — a single named view bound to one object.
 *
 * Discriminated on `viewKind`: a `list` item carries a {@link ListViewSchema}
 * config (grid / kanban / calendar / …), a `form` item carries a
 * {@link FormViewSchema} config.
 *
 * @example
 * ```ts
 * const pipeline = defineViewItem({
 *   name: 'crm_lead.pipeline',
 *   object: 'crm_lead',
 *   viewKind: 'list',
 *   label: 'Pipeline',
 *   config: {
 *     type: 'kanban',
 *     data: { provider: 'object', object: 'crm_lead' },
 *     columns: ['name', 'stage', 'amount'],
 *   },
 * });
 * ```
 */
/**
 * One arm of the ViewItem discriminated union, as a raw shape.
 *
 * Both postures below are built from THIS function, so the authoring gate and
 * the wire member cannot drift into two transcriptions of one contract (#2231's
 * derive-by-reference; the fork PD#12 exists to prevent). The two differ in
 * exactly two ways, both visible at the call site: the unknown-key posture, and
 * the round-trip keys the wire arm additionally declares.
 *
 * [#19920] `config` is generic, like `viewKind`, so each arm's static type
 * carries its own config schema's type. Typed `z.ZodTypeAny`, it erased
 * `config` to `unknown` on both arms of {@link ViewItem} and
 * {@link ViewItemWire}, and through the `viewItem` member on every union type
 * read off {@link VIEW_METADATA_MEMBERS}: `config: 42` type-checked while both
 * doors refuse it.
 */
function viewItemArmShape<K extends 'list', C extends z.ZodTypeAny>(viewKind: K, config: C) {
  return {
    // [ADR-0159 D7] A list is the one kind; a retired `form` answers with its
    // prescription rather than zod's bare literal mismatch.
    viewKind: z.literal(viewKind, {
      error: (issue) => (issue.input === 'form' ? VIEW_KIND_FORM_RETIRED : undefined),
    }),
    config,
    ...viewItemBaseShape(),
  };
}

/**
 * [#19920] The static shape of one ViewItem arm, read off
 * {@link viewItemArmShape} itself, so it cannot drift from what the arm is
 * built from. It exists for the declaration emitter: {@link ViewItemSchema} and
 * {@link ViewItemWireSchema} are annotated through it with
 * `typeof ListViewSchema` / `typeof FormViewSchema`, which the `.d.ts` then
 * names instead of spelling each config type out in full. Inferred, the two
 * schemas and the `viewItem` member of {@link VIEW_METADATA_MEMBERS} each
 * carried a full copy of both config types (+170 KB of `view.zod.d.ts`,
 * measured); annotated, the file is smaller than when `config` was erased.
 */
type ViewItemArmShape<K extends 'list', C extends z.ZodTypeAny> = ReturnType<typeof viewItemArmShape<K, C>>;

/**
 * [#19920] {@link ViewItemArmShape} plus the wire arm's round-trip keys: the
 * object spread {@link ViewItemWireSchema} builds each arm from, as one mapped
 * object type rather than an intersection, so the annotation is IDENTICAL to
 * the type the spread infers, not merely assignable to it.
 */
type ViewItemWireArmShape<K extends 'list', C extends z.ZodTypeAny> = {
  [P in keyof (ViewItemArmShape<K, C> & ReturnType<typeof viewItemWireFields>)]:
    (ViewItemArmShape<K, C> & ReturnType<typeof viewItemWireFields>)[P];
};

/**
 * [#36403] `columnState` RETIRED — ADR-0049 enforce-or-remove, the spec half
 * of #35955 (maintainer: 「只记在浏览器里」 for column widths, and the
 * server-side per-user list preference layer 「整个退掉」, 2026-11-21).
 *
 * [commit d5552ca13] had admitted it as a runtime-only overlay key: the
 * console grid's column order and widths, PUT onto a stored `view` row (a
 * personalization overlay, or a view item record through `updateView`) and
 * applied on read. The writer is gone. The overlay writer retired with
 * objectui#12504, and since #35955 a column drag goes to the list's draft
 * (saved into the view's own `columns` / `fieldOrder`) while column widths
 * live only in the reader's browser. Writer census before removal, at `main`
 * 97b9d1e6: none in this framework, its examples or its console
 * (`ui/packages/**`), none in the HotCRM app or the gallery; cloud was not
 * reachable. The reader was not gone: until this release the console
 * applied a stored layout (a record's key rode `listViews()`, an overlay's
 * survived its narrowing, and the list renderer seeded the grid from it for a
 * reader with no layout of their own in the browser). The D2 conversion
 * strips the key on every read, so from this release no stored layout is
 * applied and every reader sees the view's own column order and widths — the
 * maintainer's ruling that a stored layout is not migrated (#35955).
 *
 * Tombstoned on BOTH wire doors that declared it ({@link viewItemWireFields}
 * and {@link flattenedViewOverlayFields}), never deleted: a bare deletion on
 * a closed member reports only "unrecognized key", and the prescription is
 * the payload. The authoring doors never declared it; their `guidance`
 * entries carry the same retirement text. Stored rows and sources are
 * stripped by the D2 conversion `view-column-state-removed`.
 *
 * Declared ABOVE the ViewItem section on purpose: `viewItemWireFields()` reads
 * it, and under `OS_EAGER_SCHEMAS=1` every `lazySchema` factory runs at module
 * init in file order — a `const` declared below its first eager reader is a
 * TDZ `ReferenceError` at import time (the `strict-object.ts` docblock carries
 * the measured incident).
 */
const VIEW_COLUMN_STATE_RETIRED =
  '`view.columnState` was removed in @objectstack/spec 19.0.0 (ADR-0049 enforce-or-remove) — it held one '
  + 'column order and set of widths on a shared view row; nothing writes it any more, and a stored layout is '
  + 'no longer applied, so every reader sees the view\'s own column order and widths. The console keeps '
  + 'column widths in each reader\'s browser and saves a column order into the view itself. '
  + 'Delete the key. To ship a column order, list `columns` in that order (or set `fieldOrder`); to ship a '
  + 'width, set `width` on the column. '
  + 'Run `os migrate meta --from 18` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/** The authoring surface `defineViewItem` and Studio's create form are judged by. */
const VIEW_ITEM_SURFACE = {
  surface: 'this view item',
  history: VIEW_HISTORY,
  guidance: {
    // The failure this close exists for (#5074): one letter, and the author got
    // a ViewItem with NO view configuration that parsed clean.
    confg: 'Did you mean `config`? A ViewItem carries its whole view definition under `config`.',
    // Wire keys, named so the rejection tells an author where they belong
    // instead of leaving them to guess.
    isPinned: 'Pinning is per-user Studio state, not authored metadata — the console writes it through the `view` metadata API. Remove it from authored metadata.',
    sortOrder: 'Switcher position is per-user Studio state, not authored metadata — use `order` for the authored default. Remove it from authored metadata.',
    // [#36403] Retired — tombstoned on the wire members; an author gets the
    // same prescription here ({@link VIEW_COLUMN_STATE_RETIRED}).
    columnState: VIEW_COLUMN_STATE_RETIRED,
    // [#20456] Declared on the wire members with the switcher's other row
    // state; named here so an author who reaches for it as access control is
    // told what it is.
    visibility: '`visibility` is the view switcher\'s display grouping (private / team / organization / public), which the console keeps on the stored row — it is not authored metadata and it restricts nobody: every user who can read the object can list and open the view. Remove it from authored metadata.',
  },
} as const;

/**
 * [#5074] The AUTHORING gate — strict. Split from the wire member it used to be.
 *
 * Until #5074 one schema wore two contracts. It is what {@link defineViewItem}
 * parses and what objectui's view-create form validates `createBuildBody`'s
 * output against (`app-shell/src/views/metadata-admin/view-create-body.test.ts`)
 * — an authoring door that genuinely wants strict. It was ALSO the first member
 * of {@link ViewMetadataSchema}, the union `saveMetaItem` validates every
 * persisted `view` body against — a wire role that genuinely needs Studio's
 * round-trip keys through.
 *
 * Traced end to end rather than inferred, and the trace is why the split was
 * necessary rather than cosmetic. objectui's "pin this view" control calls
 * `dataSource.updateView(object, id, { isPinned })`
 * (`app-shell/src/views/ObjectView.tsx:882`), and `updateView`
 * (`data-objectstack/src/index.ts:2801`) GETs the stored item and PUTs
 * `{ ...current, ...partial }`. For a standalone ViewItem record `current`
 * carries `viewKind` AND `config`, so the merged body matches member 1 — the
 * flattened-overlay members are excluded by their `config: z.undefined()` guard
 * — and it arrives carrying `isPinned`, which the authoring shape does not
 * declare. That body is now judged by {@link ViewItemWireSchema} instead.
 *
 * What closing this buys, in the words of the ruling that ordered it:
 * `defineViewItem({ name, object, viewKind, confg: {…} })` — one letter wrong —
 * used to strip the typo and hand back a ViewItem with **no view configuration
 * at all**, parsed clean. That is #1535's `workflows: [...]` replayed on the
 * surface with the highest author density in the file.
 */
export const ViewItemSchema: z.ZodDiscriminatedUnion<[
  z.ZodObject<ViewItemArmShape<'list', typeof ListViewSchema>, z.core.$strict>,
], 'viewKind'> = lazySchema(() =>
  // [ADR-0159 D7] One arm: a view item is a list. The `form` arm was retired in
  // protocol 19 (a form is a `form` item), and `viewKind: 'form'` answers with
  // its prescription ({@link VIEW_KIND_FORM_RETIRED}). The arm stays inside the
  // discriminated union a view item always was, so every walker that reads it
  // as a union of arms, and the published JSON Schema, keep their shape.
  z.discriminatedUnion(
    'viewKind',
    [strictObject(VIEW_ITEM_SURFACE, viewItemArmShape('list', ListViewSchema.describe('List-family view configuration.')))],
    { error: retiredFormViewKindError },
  ),
);

/**
 * [#20456] The switcher groups the console files a view's tab under, by
 * `visibility`. Read off the console's own group order (private, team,
 * organization, public). Declared ABOVE {@link viewItemWireFields} on purpose:
 * under `OS_EAGER_SCHEMAS=1` every `lazySchema` factory runs at module init in
 * file order, and a `const` below its first eager reader is a TDZ error.
 */
const VIEW_SWITCHER_VISIBILITY_GROUPS = ['private', 'team', 'organization', 'public'] as const;

/**
 * [#20456] The switcher's row state: the keys the console writes onto a STORED
 * `view` row and reads back to draw the view switcher. One declaration, spread
 * into every wire member that judges a row the console writes them on: the
 * ViewItem record ({@link viewItemWireFields}) and the flattened LIST overlay
 * ({@link listOverlayRoundTripFields}). The form overlay is not one of them: the
 * switcher lists list-family views only, so no console write puts these keys on
 * a form row.
 *
 * Measured, not recalled: the census on objectstack#20456 walked objectui's
 * stored-view readers at the `.objectui-sha` pin and ran the console's write
 * bodies through {@link ViewMetadataSchema}. Before this declaration the list
 * overlay's `.strip()` dropped `isPinned` and `sortOrder` from the parse, and
 * both members dropped `visibility`: `saveMetaItem` stored the request body
 * verbatim then (ADR-0005 appendix (c)), so the keys lived in the store and nowhere
 * in the contract.
 *
 * None of the three is per-user. A stored `view` row is environment metadata
 * with no per-user scope (ADR-0017, amended: personal named views are a
 * user-owned record, not view metadata — #28971, letter C), so a pin, a
 * position or a group applies to everyone who reads the view.
 *
 * ⛔ Not authorable. The authoring doors ({@link ViewItemSchema},
 * `ListViewSchema`) do not declare them and refuse them by name.
 */
function viewSwitcherRowStateFields() {
  return {
    isPinned: z.boolean().optional()
      .describe(
        'Console round-trip: the view is pinned in the object\'s view switcher. Written by the '
        + 'console\'s pin toggle through the `view` metadata API and read back to draw the pinned group. '
        + 'Stored on the view\'s row, which has no per-user scope. Not authored.',
      ),
    sortOrder: z.number().int().optional()
      .describe(
        'Console round-trip: the view\'s position among the object\'s saved views in the switcher, '
        + '0-based and counted over saved views only (a code-defined view carries none). Written by '
        + 'the console\'s drag-reorder and read back to order the tabs. Not authored: `order` is the '
        + 'authored default position.',
      ),
    visibility: z.enum(VIEW_SWITCHER_VISIBILITY_GROUPS).optional()
      .describe(
        'Console round-trip: the group the switcher files this view\'s tab under (private, team, '
        + 'organization or public). Display grouping only, NOT access control: nothing restricts who '
        + 'can list or open the view by this value. No console control sets it; the console carries '
        + 'a stored value forward when it re-saves the row. Not authored.',
      ),
  };
}

/**
 * [#20051] The refusal the ViewItem wire member gives a top-level `options` bag.
 *
 * A record's view body lives under `config`, and `config` declares each
 * per-kind block (`kanban`, `calendar`, `timeline`, …) itself, so `config.KIND`
 * is the record's one spelling. The legacy `options.KIND` bag belongs to the
 * FLATTENED list overlay, where it is judged key by key and objectui pins it;
 * on a record the member's top-level `.strip()` used to drop it from the parse
 * unread while the save stored it, and one console reader (the interface page)
 * rendered it while the object page did not. No console write puts it on a
 * record. Declared ABOVE {@link viewItemWireFields}, its first reader, for the
 * `OS_EAGER_SCHEMAS=1` TDZ reason given on {@link VIEW_SWITCHER_VISIBILITY_GROUPS}.
 */
const VIEW_ITEM_OPTIONS_REFUSED =
  'A view item record carries no top-level `options` bag: its view body lives under `config`, and `config` '
  + 'declares each per-kind block itself. Move each `options.KIND` block to `config.KIND` (for example '
  + '`options.kanban` to `config.kanban`), or remove `options`.';

/**
 * Auxiliary Studio round-trip keys, given an explicit DECLARED home on the wire
 * variant (#5074) instead of living implicitly on "the member nobody closed".
 *
 * The console writes them through the `view` metadata API and reads them back;
 * [#20051] the save stores the parsed value of every key a body carries, so a
 * key is kept in the store only because it is declared here. They are
 * deliberately declared HERE and not on {@link ViewItemSchema}:
 * an author who writes `isPinned` in a `*.view.ts` gets a named rejection
 * pointing at `order`, while the console's own PUT parses. [#20456] The
 * switcher's three keys come from {@link viewSwitcherRowStateFields}, the one
 * declaration the list overlay shares.
 */
function viewItemWireFields() {
  return {
    ...viewSwitcherRowStateFields(),
    // [#36403] RETIRED — see {@link VIEW_COLUMN_STATE_RETIRED}. `updateView`
    // PUT `{ ...current, ...partial }`, so on a standalone ViewItem record the
    // key arrived at THIS member's top level; a stored record is stripped by
    // the D2 conversion `view-column-state-removed`.
    columnState: retiredKey(VIEW_COLUMN_STATE_RETIRED),
    // [#20051] Pinned ABSENT, refused by name — see
    // {@link VIEW_ITEM_OPTIONS_REFUSED}. `z.never()` rather than the form
    // overlay's former `z.undefined()` (retired in protocol 19): this
    // member is published on its own as `ViewItemWire.json`, and `never` has a
    // JSON Schema form (`not: {}`) where `undefined` has none.
    options: z.never({ error: () => VIEW_ITEM_OPTIONS_REFUSED }).optional()
      .describe(
        'Refused: a view item record carries no top-level `options` bag. Its per-kind blocks live under '
        + '`config` (`config.kanban`, `config.timeline`, …); the legacy `options.KIND` bag belongs to the '
        + 'flattened list overlay only.',
      ),
  };
}

/**
 * [#26711] What the write door's three wire members said about an unknown
 * top-level key before they were closed: nothing. The save answered success
 * and stored the parsed body, without the key.
 */
const VIEW_WIRE_HISTORY =
  'Until the `view` write door closed this shape an unknown top-level key was dropped silently — '
  + 'the save answered success and the key was not stored.';

/**
 * [#26711] The alias spellings the #20456 census found on stored `view` rows,
 * each mapped to the declared key it means. Undeclared on purpose (see
 * {@link VIEW_CONSOLE_ROUND_TRIP_KEYS}); named here so the refusal points at
 * the declared spelling instead of leaving the author to guess.
 */
const VIEW_WIRE_ALIASES = { objectName: 'object', id: 'name' } as const;

/** [#26711] The unknown-key refusal of member 1, the ViewItem record. */
const VIEW_ITEM_WIRE_SURFACE: StrictObjectOptions = {
  surface: 'this view item record',
  history: VIEW_WIRE_HISTORY,
  aliases: VIEW_WIRE_ALIASES,
};

/** [#26711] The unknown-key refusal of member 3, the flattened list overlay. */
const LIST_OVERLAY_WIRE_SURFACE: StrictObjectOptions = {
  surface: 'this inline list view',
  history: VIEW_WIRE_HISTORY,
  aliases: VIEW_WIRE_ALIASES,
};


/**
 * [#26711] Close a wire member's TOP level, with its own unknown-key refusal.
 *
 * The flattened overlays are built by extending an authoring shape, and an
 * extension inherits that shape's refusal: the surface named in it, and the
 * candidate list a typo is pointed at, which would miss every key the overlay
 * adds (`isPinned`, `sortOrder`, …). So the member is closed with a refusal
 * built from its OWN shape — the same `strictObjectError` map
 * {@link strictObject} attaches — and re-declared as a `closedObject`, so the
 * refusal is terminal on this surface and the union keeps its envelope.
 *
 * Nested blocks keep their own posture, as before: closing the top level does
 * not recurse any more than `.strip()` did, and the console's row ids are
 * still removed before the parse by {@link stripViewConsoleDecorations}.
 */
function closeWireMember<Shape extends z.core.$ZodShape, Config extends z.core.$ZodObjectConfig>(
  member: z.ZodObject<Shape, Config>,
  options: StrictObjectOptions,
): z.ZodObject<Shape, z.core.$strict> {
  const strict = member.strict();
  const def = strict._zod.def;
  return closedObject(strict.clone({ ...def, error: strictObjectError(options, def.shape) }));
}

/**
 * [#5074] The WIRE variant of {@link ViewItemSchema} — member 1 of
 * {@link ViewMetadataSchema}.
 *
 * `z.discriminatedUnion` cannot be `.extend()`ed, so the two postures share
 * {@link viewItemArmShape} rather than a `.extend()` chain — derive-by-reference
 * either way, one shape, two doors. The wire variant adds the console's
 * round-trip keys ({@link viewItemWireFields}) and nothing else.
 *
 * [#26711] Closed, like the authoring schema: an unknown top-level key is
 * refused by name. Until then this member `.strip()`ped it, and because the
 * save stores the parsed body (#20051) a misspelt key answered success and was
 * not stored. Nested console decorations (`config.filter[].id`,
 * `config.sort[].id`) are still removed before the parse by
 * {@link stripViewConsoleDecorations} on the wire door.
 */
export const ViewItemWireSchema: z.ZodDiscriminatedUnion<[
  z.ZodObject<ViewItemWireArmShape<'list', typeof ListViewSchema>, z.core.$strict>,
], 'viewKind'> = lazySchema(() =>
  // [ADR-0159 D7] One arm, as {@link ViewItemSchema}: the `form` arm was retired.
  z.discriminatedUnion(
    'viewKind',
    [
      strictObject(VIEW_ITEM_WIRE_SURFACE, {
        ...viewItemArmShape('list', ListViewSchema.describe('List-family view configuration.')),
        ...viewItemWireFields(),
      }),
    ],
    { error: retiredFormViewKindError },
  ),
);

/**
 * Type-safe factory for an independent {@link ViewItem}.
 *
 * Validates the config at creation time using Zod `.parse()`.
 *
 * @example
 * ```ts
 * const allLeads = defineViewItem({
 *   name: 'crm_lead.all',
 *   object: 'crm_lead',
 *   viewKind: 'list',
 *   isDefault: true,
 *   config: { type: 'grid', data: { provider: 'object', object: 'crm_lead' }, columns: ['name'] },
 * });
 * ```
 */
export function defineViewItem(config: z.input<typeof ViewItemSchema>): ViewItem {
  return ViewItemSchema.parse(config);
}

// ───────────────────────────────────────────────────────────────────────────
// The `form` metadata type (ADR-0159)
// ───────────────────────────────────────────────────────────────────────────

/**
 * [ADR-0159 D2] The prescription a `data` key on a `form` item answers with. A
 * `form` item's object binding has ONE rung, its `object`; the rung
 * resolution of a stored old-shape form ({@link anonymousFormObjectName}) lives
 * only inside {@link projectViewForms}. A form bound to a JSON Schema
 * (`data.provider: 'schema'`) is a Studio metadata form
 * ({@link defineMetadataForm}), not a `form` item.
 */
const FORM_ITEM_DATA_REFUSED =
  'A form item is bound with `object`, never with `data` (ADR-0159 D2): remove `data` and set `object` to the '
  + 'object the form submits into; the name\'s prefix is that object (`OBJECT.KEY`). A form bound to a JSON '
  + 'Schema is a Studio metadata form (`defineMetadataForm`), not a `form` item.';

/** [ADR-0159 D2] The view-item keys a `form` item does not carry, each with what to do instead. */
const FORM_ITEM_GUIDANCE = {
  data: FORM_ITEM_DATA_REFUSED,
  viewKind: 'A form item has no `viewKind`: the `form` type is the discriminator (ADR-0159 D2). Remove the key.',
  config: 'A form item carries its body at the top level, not under `config` (ADR-0159 D2, question 5): move '
    + 'the keys of `config` up beside `name` and `object`.',
  isDefault: 'A form item has no `isDefault`: the object\'s record create and edit form is its `fieldGroups`, '
    + 'never a `form` item (ADR-0159 D1). Remove the key.',
  order: 'A form item has no `order`: forms are not in the view switcher (ADR-0159 D2). Remove the key.',
  scope: 'A form item has no `scope`: the registry\'s provenance already says package or runtime (ADR-0159 D2). '
    + 'Remove the key.',
} as const;

/**
 * [ADR-0159 D3] The part of a `form` item's name before its last segment must
 * equal its `object`: `crm_lead.web_to_lead` is a form of `crm_lead`. The view
 * item never enforced it; the `form` type does from its first release. Applied
 * to AUTHORED items only: a form the projection reads out of an old shape
 * ({@link projectViewForms}) is served under the name it is served under today
 * and is never parsed by {@link FormSchema} (ADR-0159 D5).
 */
export function checkFormItemNamePrefix(
  form: { name?: unknown; object?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (typeof form.name !== 'string' || typeof form.object !== 'string') return;
  const cut = form.name.lastIndexOf('.');
  if (cut <= 0) return; // the name grammar refuses a name with no dot
  const prefix = form.name.slice(0, cut);
  if (prefix === form.object) return;
  ctx.addIssue({
    code: 'custom',
    path: ['name'],
    message:
      `The form name '${form.name}' names the object '${prefix}', but the form is bound to '${form.object}' `
      + '(ADR-0159 D3): a form is named `OBJECT.KEY` after the object it submits into. Rename it '
      + `'${form.object}.${form.name.slice(cut + 1)}', or bind it to '${prefix}'.`,
  });
}

/**
 * [ADR-0159 D2] The body keys of a `form` item: every key of
 * {@link FormViewSchema}'s shape BY REFERENCE (never transcribed), less
 * `data`, which a `form` item does not author (the object binding is
 * `object`).
 */
function formItemBodyShape() {
  const { data: _data, ...body } = FormViewSchema.shape;
  return body;
}

/**
 * [ADR-0159 D2] A `form` metadata item: a named form with a consumer — a public
 * form (it declares `sharing.publicLink`) or a form an action of
 * `type: 'form'` opens. Its name is `OBJECT.KEY`, the name the form is served
 * under (D3); it is bound to one object by `object`; and its body is a form
 * view's, at the top level (ruled question 5: no `config` wrapper).
 *
 * - One Zod source: the body keys are {@link FormViewSchema}'s shape, by
 *   reference, and its cross-field rules are the same binding
 *   (`checkFormViewBody`, then the `groups` fold).
 * - Not carried over from the view item: `viewKind`, `config`, `isDefault`,
 *   `order` and `scope` — each refused by name with its prescription.
 * - `data` is refused by name: bind the form with `object`.
 * - `object` must name an object the package can reference; that is judged
 *   where a view's object is judged (`os validate`, publish), not here.
 *
 * A record create or edit form is NOT a `form` item (ADR-0159 D1): it is the
 * object's `fieldGroups`.
 */
export const FormSchema = lazySchema(() => strictObject({
  surface: 'this form',
  history: VIEW_HISTORY,
  guidance: FORM_ITEM_GUIDANCE,
}, {
  name: ViewItemNameSchema.describe('The form\'s name, `OBJECT.KEY` (ADR-0159 D3): the name it is served under, the target of an action of `type: \'form\'`, and the key a declared override names. The part before the last segment is the form\'s `object`.'),
  object: SnakeCaseIdentifierSchema.describe('The object the form submits into — its one binding (ADR-0159 D2). It must name an object the package can reference.'),
  label: I18nLabelSchema.optional().describe('The form\'s name in lists (Setup, Studio). When absent a surface shows `title`, then the name.'),
  ...formItemBodyShape(),
  protection: ProtectionSchema.optional().describe('Package author protection block — lock policy for this form.'),
  // ADR-0010 — runtime protection envelope (internal — set by the loader).
  ...MetadataProtectionFields,
  // ADR-0146 D2 / ADR-0159 D4 — the override declaration (authored; travels with the item).
  ...OverrideDeclarationFields,
})
  .superRefine(checkFormViewBody)
  .superRefine(checkFormItemNamePrefix)
  .overwrite(foldFormGroupsIntoSections));

/** A `form` metadata item as authored (ADR-0159). */
export type Form = z.input<typeof FormSchema>;
/** Post-parse shape of {@link Form} — defaults applied, the `groups` alias folded. */
export type FormParsed = z.infer<typeof FormSchema>;

/**
 * Type-safe factory for a `form` metadata item (ADR-0159, ruled question 1 = A):
 * the item a stack lists under `forms: [...]`, one per `*.form.ts` module.
 * Validates at authoring time.
 *
 * @example
 * ```ts
 * export const webToLead = defineForm({
 *   name: 'crm_lead.web_to_lead',
 *   object: 'crm_lead',
 *   label: 'Web to lead',
 *   title: 'Contact us',
 *   sections: [{ fields: [{ field: 'name' }, { field: 'email' }] }],
 *   sharing: { enabled: true, allowAnonymous: true, publicLink: '/forms/contact-us' },
 * });
 * ```
 */
export function defineForm(config: z.input<typeof FormSchema>): FormParsed {
  return FormSchema.parse(config);
}

// ───────────────────────────────────────────────────────────────────────────
// Canonical persisted-`view`-body schema (the runtime metadata-type schema)
// ───────────────────────────────────────────────────────────────────────────
//
// #3095 — the `view` metadata type maps to THIS schema in
// `metadata-type-schemas.ts` (both the save-time 422 validator and the
// read-time `computeMetadataDiagnostics` badge consult it). A single
// container schema ({@link ViewSchema}) is a NO-OP for two of the three shapes
// a `view` body actually carries at runtime: Zod strips unknown keys, so a
// standalone {@link ViewItemSchema} record ({ name, object, viewKind, config })
// and a console personalization overlay (raw view config + inherited identity)
// both parse to `{}` — silently "valid" while their `config` is never checked.
//
// The three legitimate runtime shapes, each validated GENUINELY here. A view is
// a list since protocol 19 (ADR-0159 D7): the form family of each shape (a
// container's `form` / `formViews`, a `viewKind: 'form'` record or flattened
// body) is refused with its prescription, never validated as a view:
//
//   1. `defineView` aggregate **container** — at least one of
//      `list`/`listViews`. An empty container is rejected
//      (it registers zero views; mirrors the {@link defineView} guard).
//   2. Standalone **ViewItem record** — `{ viewKind, config, … }`; the nested
//      `config` is validated against ListView.
//   3. **Flattened runtime overlay** — a raw ListView config at the
//      top level plus optional identity fields (`viewKind`/`object`/`label`,
//      inherited from the shadowed registry entry by `normalizeViewMetadata`;
//      see #2555). This is what a personalization PUT (column sort, inline
//      edit, …) sends. Discriminated from a record by the ABSENCE of a nested
//      `config`, and from a container by the ABSENCE of container slots — the
//      structural guards below make those exclusions explicit so a malformed
//      record/container can never be rescued by this lenient branch.
//
// Auxiliary Studio round-trip keys (`isPinned`, `sortOrder`, …) ride along on
// the shapes Studio actually round-trips, DECLARED there, because the save
// stores the parsed value of every key a body carries and nothing else
// ([#20051]; it stored the original item until then). ⚠️ [#5074] The line that used to stand here said "all four members
// strip-parse (no `.strict()`)". It was true when written, then half-false and
// half-load-bearing (批 18 measured it), and is now replaced by the split. As
// it stands, measured:
//
//   • member 1 is `ViewItemWireSchema` — the `.strip()` WIRE variant of
//     `ViewItemSchema`. The authoring schema of the same shape is strict and
//     lives at its own name; this is the body `updateView` PUTs for a
//     standalone ViewItem record, and `isPinned`/`sortOrder` are DECLARED on it
//     rather than surviving because nobody closed the member.
//   • member 2 (the container) IS strict. `ViewSchema` was closed by an earlier
//     batch, so `{ list: …, isPinned: true }` 422s. Not a regression: nothing
//     sends it. `updateView` unwraps a container to its inner list config
//     (`if (current?.list) current = current.list`) before merging, so a
//     container body never reaches this union carrying an aux key.
//   • members 3 and 4 are the flattened overlays, `.strip()` and saying so.
//
// ⚠️ All three `.strip()`s re-open the TOP level ONLY — `.strip()` no more
// recurses than `.strict()` does. The nested console decorations
// (`filter[].id`, `sort[].id`) are removed by `stripViewConsoleDecorations`
// BEFORE the union runs, which is what makes the wire opening
// recursive-effective and what let `ViewFilterRuleSchema` / `ListView.sort`
// close for authoring. Anyone closing a member here must re-run that trace,
// not re-read this comment.
//
// [#5599] …and the cost of that opening, before the identity precondition
// below existed: member 4 both `.strip()`s AND declares no required key
// (`FormViewSchema.type` even carries a `'simple'` default), so it matched
// ANY object. `{ nope: 1 }` did not merely pass — it passed as a *view*,
// reduced to `{ type: 'simple' }`, and `saveMetaItem` (which then persisted the
// ORIGINAL body, not the parse output) wrote `{"nope":1,"name":"…"}` into
// `sys_metadata` as an ACTIVE view overlay. The read path then re-parsed the
// same body through the same schema and badged it `_diagnostics.valid: true`
// (#5598), so Studio agreed. `view` was the one common overlay type whose
// declared write-path spec gate (ADR-0005 appendix (c)) could be bypassed by
// an arbitrary body — Prime Directive #10's "declared ≠ enforced", one layer
// above the object schemas #4001 closed: at union-MEMBER SELECTION, not at
// any single member. The fix is a precondition, NOT a strictness flip on the
// members — see {@link assertViewIdentity} and {@link viewMetadataVocabulary}.
//
// [#7741] The residue that precondition deliberately let through — a body that
// DOES speak view vocabulary (`{ type: 'grid', columns: […] }`) but names no
// object to attach to — was the same defect one layer further in: accepted,
// persisted, badged valid, served by nothing. Closed at the members this time
// (ruled direction B, 2026-08-12): the two flattened overlay arms now REQUIRE
// `object` + `viewKind` — the exact pair the object-bound read paths filter on
// — with located refusals that reuse the container door's wrap guidance. The
// precondition's bar (speaks the vocabulary at all) and the members' bar
// (bound enough to be servable) are different questions and stay in their own
// stages; a baseline-shadowing personalization PUT arrives here already bound
// because `normalizeViewMetadata` inherits identity before validation (#2555).

/**
 * [#7741] The located refusals the two inline overlay arms give a body that
 * arrives at the runtime write door without its object binding.
 *
 * Why these are REQUIRED rather than optional (maintainer ruling, 2026-08-12,
 * direction B): every object-bound read path matches a stored view row on
 * `object` AND `viewKind` — `GET /meta/view?object=` (rest-server.ts) and
 * `getViewsByObject()` (metadata-manager.ts) both filter
 * `v.viewKind && v.object === obj` — so an inline config missing either is
 * stored, badged `valid: true`, and then served by nothing: `expandViewContainer`
 * never sees it (it is not a container) and the switcher never lists it. The
 * ruling: 「一个无法展开、无法被任何读路径服务的行,不允许被存储并盖上
 * `valid:true`」. Both fields, not `object` alone, because the pair is what the
 * measured serving filter requires — a row bound by `object` but missing
 * `viewKind` is exactly as invisible to the switcher as the card's repro.
 *
 * The platform's own personalization writes are unaffected: `saveMetaItem`
 * normalizes before it validates, and `viewIdentityPatch`
 * (`@objectstack/metadata-protocol`, #2555) inherits `viewKind`/`object`/`label`
 * from the registry entry the overlay shadows — an expanded ViewItem always
 * carries both — so a console pin/sort/hide PUT on a REAL view reaches this
 * schema already bound. The body that arrives unbound is the one with no entry
 * to inherit from: a new name authored inline, i.e. the dead row this closes.
 *
 * Draft and active alike, by the same ruling — the schema is mode-agnostic on
 * purpose: 「draft 与 active 同样适用 …… 现在没有这个证据,不预留」.
 */
const INLINE_VIEW_OBJECT_REQUIRED =
  'This inline view config names no `object`, so the saved row could never be served: '
  + '`GET /meta/view?object=…` and the view switcher match stored views on `object` + `viewKind`, '
  + 'and a row missing them is registered yet renders nowhere. '
  + 'Bind it — add `object: "<object_name>"` and `viewKind: "list" | "form"` — or save a ViewItem '
  + 'record (`{ name, object, viewKind, config: { … } }`), or make it a container. '
  + VIEW_WRAP_REMEDY;

const INLINE_VIEW_KIND_REQUIRED =
  'This inline view config names no `viewKind`, so the saved row could never be served: '
  + '`GET /meta/view?object=…` and the view switcher match stored views on `object` + `viewKind`, '
  + 'and a row missing them is registered yet renders nowhere. '
  + 'Bind it — add `viewKind: "list" | "form"` alongside `object` — or save a ViewItem record '
  + '(`{ name, object, viewKind, config: { … } }`), or make it a container. '
  + VIEW_WRAP_REMEDY;

/**
 * Identity + structural-guard fields layered onto the two "flattened runtime
 * overlay" members. The `config`/`list`/`form`/`listViews`/`formViews` guards
 * pin those keys to `undefined`: a body carrying any of them is a record or a
 * container, not a flattened overlay, so it must be validated by the dedicated
 * member instead of slipping through here with its real payload stripped away.
 *
 * [#7741] `object` and `viewKind` are REQUIRED on these two members — see the
 * refusal constants above for the measured reason and the ruling. The rest of
 * the identity fields stay optional: they are display/round-trip state, not
 * what any read path filters on.
 *
 * [#20186] `viewKind` is PER ARM: the list member admits `'list'` only and the
 * form member `'form'` only, so a flattened body is judged by the arm its
 * `viewKind` names and by no other. The two arms used to share one
 * `list | form` enum, and the form member — which requires no list key and
 * `.strip()`s every one — then accepted any `viewKind: 'list'` body the list
 * member refused, storing its `sort` / `searchableFields` / `timeline`
 * unjudged; the list member likewise accepted a `viewKind: 'form'` body that
 * carried list `columns`. The conversions walk (`mapViewPayloads`) already
 * picked an overlay's family from `viewKind`; now the parse does too.
 *
 * [#19920] …and so does the static type: generic in `K`, so `z.enum([kind])`
 * keeps the arm's literal. With a `'list' | 'form'` parameter it widened to
 * that union on both members, and a list-shaped body naming
 * `viewKind: 'form'` type-checked, through the list member, as every union
 * type read off {@link VIEW_METADATA_MEMBERS}, while both doors refuse it.
 */
function flattenedViewOverlayFields<K extends 'list'>(kind: K) {
  return {
    // No grammar, deliberately: the write path stamps this name rather than an
    // author writing it, so a flat overlay name is legal here while the SAME
    // string is refused by `viewItemBaseShape()`'s `ViewItemNameSchema`. The
    // per-spelling rule is stated once in this module's header block.
    name: z.string().optional().describe('Save name / qualified view id (stamped by the write path).'),
    object: z
      .string({ error: (issue) => (issue.input === undefined ? INLINE_VIEW_OBJECT_REQUIRED : undefined) })
      .describe(
        'Bound object name — REQUIRED on an inline view config: the object-bound read paths '
        + '(`GET /meta/view?object=`, the view switcher) match on `object` + `viewKind`, so an unbound '
        + 'row can never be served. Inherited from the shadowed entry on personalization PUTs.',
      ),
    viewKind: z
      .enum([kind], {
        error: (issue) => {
          if (issue.input === undefined) return INLINE_VIEW_KIND_REQUIRED;
          // [ADR-0159 D7] The retired form family answers with its prescription.
          return issue.input === 'form' ? VIEW_KIND_FORM_RETIRED : undefined;
        },
      })
      .describe(
        'View family — REQUIRED on an inline view config: half of the `object` + `viewKind` '
        + 'pair the object-bound read paths match on. Inherited from the shadowed entry on '
        + 'personalization PUTs.',
      ),
    label: I18nLabelSchema.optional().describe('Display label (inherited from the shadowed entry —).'),
    // [#36403] RETIRED — see {@link VIEW_COLUMN_STATE_RETIRED}. It was the
    // overlay's per-user column order and widths; no writer is left, and a
    // stored overlay row is stripped by the D2 conversion
    // `view-column-state-removed`.
    columnState: retiredKey(VIEW_COLUMN_STATE_RETIRED),
    // [#20456] A console round-trip key (the switcher's set-default writes it
    // and reads it back), declared here since before that census; now it
    // carries its meaning too.
    isDefault: z.boolean().optional()
      .describe('Whether this is the object\'s default view in the switcher. The console\'s set-default writes it, and the console opens the default view when the URL names none.'),
    order: z.number().int().optional(),
    scope: ViewScopeSchema.optional(),
    // [#20230] RETIRED — ADR-0049 enforce-or-remove, the view item's pair
    // (#20085) on this door. Declared here, accepted by the write door, stored
    // verbatim, and read by nothing: both switcher read paths filter on
    // `viewKind` + `object` and sort on `order`, so `hidden: true` hid no
    // view and `owner` scoped none. Tombstoned, never deleted: both members
    // `.strip()`, so a bare deletion would drop the key in silence (ADR-0104)
    // — the no-effect save this retirement ends. The texts are the view
    // item's own ({@link VIEW_ITEM_OWNER_RETIRED} /
    // {@link VIEW_ITEM_HIDDEN_RETIRED}); stored overlay rows are stripped by
    // the D2 conversion `view-overlay-owner-hidden-removed`.
    owner: retiredKey(VIEW_ITEM_OWNER_RETIRED),
    hidden: retiredKey(VIEW_ITEM_HIDDEN_RETIRED),
    protection: ProtectionSchema.optional(),
    ...MetadataProtectionFields,
    // ADR-0146 D2 — the override declaration (authored; travels with the item).
    ...OverrideDeclarationFields,
    // Structural guards — a flattened overlay is neither a record nor a container.
    config: z.undefined().optional(),
    list: z.undefined().optional(),
    form: z.undefined().optional(),
    listViews: z.undefined().optional(),
    formViews: z.undefined().optional(),
  };
}

/**
 * True when a `view` container defines at least one view. The bare
 * {@link ViewSchema} accepts `{}` (every slot optional), which would let an
 * empty overlay pass validation and register nothing — the same footgun
 * {@link defineView} rejects at authoring time.
 */
function containerHasAView(v: unknown): boolean {
  if (!v || typeof v !== 'object') return false;
  const c = v as Record<string, unknown>;
  return Boolean(
    c.list ||
    c.form ||
    (c.listViews && typeof c.listViews === 'object' && Object.keys(c.listViews).length > 0) ||
    (c.formViews && typeof c.formViews === 'object' && Object.keys(c.formViews).length > 0),
  );
}

/**
 * [#5599] The keys the WRITE PATH itself puts on a `view` body, which therefore
 * cannot be evidence that the author sent a view.
 *
 * `saveMetaItem` normalizes before it validates. `normalizeViewMetadata`
 * (`@objectstack/metadata-protocol`) stamps `name` onto **every** view body at
 * the single write chokepoint — it exists precisely to guarantee one — and, when
 * the overlay shadows a registry entry, `viewIdentityPatch` inherits `viewKind`,
 * `object` and `label` from it (#2555). A key present on 100% of the bodies
 * reaching the gate has zero discriminating power: counting `name` as evidence
 * would leave this precondition unable to reject anything on the write path at
 * all — which is the one path #5599 is about, since `{ nope: 1 }` arrives at the
 * schema as `{ nope: 1, name: 'garbage_view' }`, exactly the body the issue
 * reports as persisted.
 *
 * So the bar is *shape*, not identity — which is how the ruling worded it too.
 * A body may be very lean, but it must say something about what the view IS; a
 * body of these keys alone says only which view it is attached to.
 *
 * Exported so the producer side can be pinned against it: `normalizeViewMetadata`
 * must never stamp a key that is not listed here, or that key silently becomes
 * evidence again and re-opens this hole. That pin lives with the producer, in
 * `metadata-protocol`'s `view-write-path-identity.test.ts`.
 */
export const VIEW_WRITE_PATH_IDENTITY_KEYS: ReadonlySet<string> = new Set([
  'name',
  'viewKind',
  'object',
  'label',
]);

/**
 * [#5599] Every top-level key ANY member of {@link ViewMetadataSchema} declares,
 * MINUS {@link VIEW_WRITE_PATH_IDENTITY_KEYS} — the vocabulary the identity
 * precondition judges "is this a `view` at all?" against.
 *
 * **Derived from the members, never hand-listed.** A literal array here would be
 * a second declaration of the union's own surface, and the two would drift on
 * the first member that grows a key — the precondition would then reject a body
 * the union accepts, which is a 422 on a shape the platform itself writes. So it
 * walks the members' Zod defs instead: objects contribute their `shape` keys,
 * unions recurse into their options (member 1 is a discriminated union of two
 * arms), and wrappers (`.refine()`, `.strip()`, pipes) are unwrapped. Adding a
 * key to any arm widens this set in the same edit, with no bookkeeping.
 *
 * Computed once, on first parse rather than at schema-construction time: the
 * members are {@link lazySchema} proxies whose factories run on first `_zod`
 * touch, and deriving eagerly would force every view schema in the file to
 * materialise as a side effect of this module loading (ADR-0089 D3a).
 */
function collectDeclaredTopLevelKeys(schema: unknown, into: Set<string>, depth = 0): void {
  const def = (schema as { _zod?: { def?: Record<string, unknown> } } | undefined)?._zod?.def;
  if (!def || depth > 6) return;
  if (def.type === 'object') {
    for (const key of Object.keys((def.shape ?? {}) as object)) into.add(key);
    return;
  }
  if (def.type === 'union') {
    for (const option of (def.options ?? []) as unknown[]) collectDeclaredTopLevelKeys(option, into, depth + 1);
    return;
  }
  // `.refine()` keeps the object def; these cover pipes / wrappers defensively.
  for (const hop of ['innerType', 'in', 'out', 'schema'] as const) {
    if (def[hop]) collectDeclaredTopLevelKeys(def[hop], into, depth + 1);
  }
}

/**
 * [#5599] The precondition's predicate half, extracted (#6391) so
 * {@link diagnoseViewMetadata} can ask the SAME question the parse path asks
 * without having to recognise the issue text the other half writes.
 *
 * True for anything this precondition does not judge (non-objects, arrays —
 * left to the union, which already rejects them) and for any object carrying at
 * least one key some member declares that the write path did not stamp itself.
 */
function speaksViewVocabulary(body: unknown): boolean {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return true;
  const vocabulary = viewMetadataVocabulary();
  return Object.keys(body as Record<string, unknown>).some((key) => vocabulary.has(key));
}

/**
 * [#5599] The minimal identity precondition, run BEFORE the four-arm union.
 *
 * A `view` body must speak the `view` vocabulary — carry at least one key some
 * member declares that the write path did not stamp itself
 * ({@link VIEW_WRITE_PATH_IDENTITY_KEYS}). That is the whole bar, deliberately:
 * it rejects bodies that are **not a view at all** (`{ nope: 1 }`, `{}`,
 * `{ id: 'x' }`, and identity with no content) while making no judgement about
 * whether the view is *complete* — which is what keeps it compatible with every
 * lean shape the platform round-trips. A pin PUT (`{ isPinned: true }`), a
 * reorder (`{ sortOrder: 3 }`) and a column-sort PUT all carry declared
 * non-identity keys and are unaffected *by this precondition* ([#7741] the
 * UNION may still refuse the baseline-less ones — an overlay with no shadowed
 * entry to inherit `object`/`viewKind` from now fails the members' binding
 * requirement, which is the ruled behaviour, and the refusal is the members'
 * located guidance rather than this precondition's). [#20230] A hide body
 * (`{ hidden: true }`) is no longer a platform write: `hidden` is a retired
 * key, still in the vocabulary as a tombstone, so it passes this precondition
 * and the members refuse it with the retirement prescription.
 *
 * "Complete" is deliberately NOT the bar, and the distinction is the whole
 * reason this is safe: `{ isPinned: true }` is not a renderable view either, but
 * it is unambiguously a *view operation*, and 422-ing the platform's own writes
 * would be a worse defect than the one being fixed.
 *
 * **Why a precondition and not a required floor on member 4.** Giving the form
 * arm a required key (the other candidate fix) would 422 the flattened overlays
 * Studio writes, whose required-ness nobody has measured; the ruling on #5599
 * took this route and deferred that one explicitly. This route also left every
 * arm's `.strip()` untouched — the round-trip capability #5074 traced and
 * documented was load-bearing then, while the save stored the ORIGINAL body.
 * What was broken is that an arm which strips AND requires nothing is a
 * wildcard for the whole union, so the fix belonged one level up, at the
 * union's door. [#26711] The arms are closed now: #20051 made the save store
 * the parsed body and #20456 declared every round-trip key, so the strip no
 * longer carried anything — it only dropped a misspelt key in silence.
 *
 * **Why it lives in the existing `z.preprocess` stage.** `/api/v1/meta/types/view`
 * serves `z.toJSONSchema()` of this schema to Studio's SchemaForm, and both pins
 * (`view-metadata-schema.test.ts`, `view-authoring-wire-split.test.ts`) require a
 * four-member `anyOf` in the OUTPUT *and* INPUT directions. Adding a stage to the
 * pipe (`z.unknown().superRefine(…).pipe(union)`) satisfies the output direction
 * and silently degrades the input one to `{}` — the form would render nothing.
 * Reporting through the preprocess's own `ctx` changes no types, so the emitted
 * `anyOf` is byte-identical. It also short-circuits: `z.NEVER` aborts the pipe,
 * so a rejected body yields ONE named issue instead of that issue plus four
 * `invalid_union` branches for arms that were never the point.
 */
function assertViewIdentity(body: unknown, ctx: z.RefinementCtx): boolean {
  // Non-objects and arrays are left to the union, which already rejects them —
  // this precondition answers "which object is not a view", nothing else.
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return true;
  if (speaksViewVocabulary(body)) return true;
  const keys = Object.keys(body as Record<string, unknown>);
  // Report the two halves separately. Lumping them together would call `name`
  // "unrecognized", which is false and would send an author to fix the wrong
  // key: `name` is declared, it is just discounted as evidence.
  const identity = keys.filter((key) => VIEW_WRITE_PATH_IDENTITY_KEYS.has(key));
  const unknown = keys.filter((key) => !VIEW_WRITE_PATH_IDENTITY_KEYS.has(key));
  const quote = (list: string[], cap = 5) =>
    `${list.slice(0, cap).map((k) => `\`${k}\``).join(', ')}${list.length > cap ? ', …' : ''}`;
  ctx.addIssue({
    code: 'custom',
    path: [],
    message:
      'Not a `view` body: no recognized `view` key. Expected at least one of a container slot ' +
      '(`list` / `listViews`), a ViewItem record (`viewKind` + `config`), ' +
      'or an inline view config (`type`, `columns`, `filter`, `sort`, …). ' +
      (keys.length === 0 ? 'Received `{}`.' : 'Received ') +
      (unknown.length > 0 ? `unrecognized ${unknown.length === 1 ? 'key' : 'keys'} ${quote(unknown)}` : '') +
      (unknown.length > 0 && identity.length > 0 ? ', and ' : '') +
      (identity.length > 0
        ? `only identity fields (${quote(identity)}) — these say which view this attaches to, ` +
          'not what the view is, and the write path stamps them itself'
        : '') +
      (keys.length === 0 ? '' : '.'),
  });
  return false;
}

// ───────────────────────────────────────────────────────────────────────────
// [#6391] The union's members, named and published
// ───────────────────────────────────────────────────────────────────────────
//
// Measured from the consumer side (objectui#3606 / PR objectui#3624, against
// `@objectstack/spec` 17.0.0-rc.5): a consumer that has to turn a
// `ViewMetadataSchema` failure back into per-field diagnostics had exactly two
// routes, and both couple to spec internals. It could index the nested
// `invalid_union` `errors[]` BY MEMBER POSITION — position is an internal
// detail nobody promised, so objectui pinned it with a CANARY test that rings
// on every reorder — or it could re-declare each member itself, which is a
// deeper coupling still and was measured and rejected there.
//
// The cause was never the union: member 1 was already the exported
// `ViewItemWireSchema`, and a consumer could reference THAT contractually. The
// other three were inline expressions with no name, so member 2 was merely
// "shaped like `ViewSchema`" — key-for-key identical, behaviourally identical,
// and NOT the same object, which is precisely the difference between a contract
// and a resemblance.
//
// So the members get names, the union is built FROM those names (the identity
// is guaranteed by construction, not maintained by hand), and a branch-naming
// diagnostic entry point sits beside them so a consumer never has to know the
// order at all — {@link diagnoseViewMetadata}.
//
// The names are published as ONE export — {@link VIEW_METADATA_MEMBERS}, keyed
// by branch — rather than as three individual `…Schema` consts, and that is a
// decision rather than a style: a top-level exported schema binding mints a new
// protocol def (`ui/ViewContainerWire`, …) in `json-schema.manifest/` and, for
// anything with a derivable object shape, a full set of keys in the ratcheted
// `authorable-surface/`. The container member's 15 keys ARE `ui/View`'s 15
// keys — duplicating them there would add 15 phantom authorable properties to
// the ADR-0049 liveness worklist for a wire door nobody authors against. The
// record gives a consumer the same contractual handle
// (`VIEW_METADATA_MEMBERS.container`) with none of that.
//
// ⛔ What this deliberately does NOT do: convert the union to
// `z.discriminatedUnion`. That was the filer's other option, and it would move
// the ACCEPTANCE face — a discriminated union refuses an unknown discriminant
// outright where this union falls through all four members, and several of
// these shapes have no discriminant key at all (a flattened overlay may carry
// nothing but `columns`). The dispatch below is therefore a DIAGNOSTIC
// dispatch: it names the branch a failure belongs to, and decides nothing about
// whether the body is accepted. `ViewMetadataSchema` remains the only judge.

/**
 * [#6391] Member 2 of {@link ViewMetadataSchema} — a non-empty `defineView`
 * container. Published as `VIEW_METADATA_MEMBERS.container`.
 *
 * `ViewSchema` itself accepts `{}` (every slot optional), which would register
 * zero views; the refinement is what makes this member "a container that
 * actually defines a view" — see {@link containerHasAView}. It is published
 * because that refinement, not `ViewSchema`, is what the union holds: a
 * consumer selecting "the container branch" needs the object the union is
 * actually going to run, or its diagnosis diverges from the platform's on
 * exactly the empty-container case.
 */
const ViewContainerWireSchema = lazySchema(() =>
  ViewSchema.refine(containerHasAView, {
    message:
      'A view container must define at least one of `list` or `listViews`.',
  }),
);

/**
 * [#25923] The refusal the flattened LIST overlay gives a top-level `options`
 * bag. The bag is closed: the per-kind blocks are top-level keys of the view
 * itself (`kanban`, `calendar`, `gantt`, `timeline`, `map`, `gallery`, `chart`,
 * `tree`), and that is their one spelling (Prime Directive #12).
 *
 * ⛔ This supersedes ruling direction A on objectui#10380, which kept the bag
 * as a judged underlay (each `options.KIND` checked key by key by its kind's
 * own schema, the top-level block winning per key). That ruling refused only
 * to close the bag WHOLE, and its stated reason was objectui's pinned legacy
 * `options.map` read. #25923 retires that read and every other reader of the
 * bag, so the reason no longer holds, and the door refuses the bag by name.
 *
 * Nothing that already worked is lost. Stored view rows that carry a bag are
 * folded onto the top-level blocks by the ADR-0087 D2 conversion
 * `list-view-options-bag-folded` (`conversions/registry.ts`), which every
 * stored-row read replays: `options.KIND` moves to `KIND`, and where both set a
 * key the top-level block wins, the precedence the bag was declared with. The
 * D3 entry of the same family (`ui-list-view-options-bag-folded`) carries what
 * the fold cannot decide for the author. `migrate meta` lists the edit for
 * source files.
 *
 * Declared on the list overlay member only. The form overlay pins the bag
 * absent with its own text (until it was retired in protocol 19), and the
 * view item record with {@link VIEW_ITEM_OPTIONS_REFUSED}.
 */
const LIST_OVERLAY_OPTIONS_REFUSED =
  "A list view's `options` bag was removed in @objectstack/spec 18.3.0 (ADR-0087 D2) — each per-kind "
  + 'block is a top-level key of the view itself, its one spelling. Move each `options.KIND` block to '
  + '`KIND` (for example `options.kanban` to `kanban`), keeping the top-level value where both set the '
  + 'same key, or remove `options`. A grid has no per-kind block: its settings (`columns`, `sort`, '
  + '`filter`, …) are top-level keys of the view. Stored views are folded on read. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/** [#20186] The list type a flattened list overlay that names none parses to. */
const LIST_OVERLAY_DEFAULT_TYPE = 'grid';

/**
 * [#20186] The refusal a column-less flattened list overlay gets when it names
 * a `type`.
 */
const LIST_OVERLAY_TYPE_NEEDS_COLUMNS =
  'This list view overlay sets `type` but lists no `columns`. A body that sets `type` is a full inline list '
  + 'config, and a full config lists its columns: add `columns: ["field_a", "field_b"]`. A patch on the view '
  + 'it shadows (`sort`, `hiddenFields`, `rowHeight`, `inlineEdit`, …) sets no `type` and needs no `columns`: '
  + 'remove `type` to save this body as a patch on the view it shadows.';

/**
 * [#20186] The two keys the flattened LIST overlay member declares differently
 * from the authoring {@link ListViewSchema}: `columns` optional, and `type`
 * without its default.
 *
 * `columns` — a flattened list overlay is either a full inline config or a
 * PATCH on the view it shadows. The patch is the ruled storage shape of every
 * console toolbar save: objectui's `persistViewPatch` stores the patch and
 * nothing else (maintainer ruling on #7494, comment `5261754173`:
 * 「`persistViewPatch` 只存 patch,不存 merged base」), so a `sort` click
 * arrives as `{ sort, viewKind: 'list', object, name }` with no `columns`.
 * Requiring `columns` here refused that write on this member, and the body was
 * then ACCEPTED by the form member with every list key stripped unjudged. The
 * authoring {@link ListViewSchema} keeps `columns` required: an authored list
 * view is a full config, never a patch.
 *
 * `type` — declared WITHOUT the authoring shape's `.default('grid')`, so the
 * member's checks see whether the body NAMED a type. That is the line between
 * the two readings: a patch names no type, a full config does, and a full
 * config without `columns` is refused ({@link checkListOverlayTypeNeedsColumns}).
 * The default is re-applied after the checks ({@link applyListOverlayTypeDefault}),
 * so the parse output still carries a list type. Both are CHECKS on the same
 * object schema, not a pipe: a pipe would serve its input side to
 * `/api/v1/meta/types/view`, which is `{}` for a transform — the degradation
 * {@link assertViewIdentity} records for the union's own door.
 */
function listOverlayPatchFields() {
  // [#19920] Read off the shape as typed, not through a cast to a record of
  // `z.ZodTypeAny`: that cast erased both keys to `unknown` on this member, so
  // `{ object, viewKind: 'list', columns: 42 }` type-checked as every union
  // type read off {@link VIEW_METADATA_MEMBERS} while this member refuses it.
  // The schemas are the same objects either way; only their static types move.
  const shape = ListViewShapeSchema.shape;
  return {
    columns: shape.columns.optional(),
    // `.meta({ default })` keeps the served JSON Schema's `default: 'grid'`
    // byte-identical: the default is real, applied by the overwrite below.
    type: shape.type.unwrap().optional().meta({ default: LIST_OVERLAY_DEFAULT_TYPE }),
  };
}

/**
 * [#20456] The console's round-trip keys on a flattened LIST overlay row: the
 * switcher's row state ({@link viewSwitcherRowStateFields}, shared with the
 * ViewItem record) plus the settings-overlay marker, which only this row shape
 * carries.
 *
 * `_isOverride` is the discriminant objectui's adapter stamps on the row it
 * writes for a toolbar change to a CODE-DEFINED view (density, sort, hidden
 * fields, column widths, inline edit), and the only thing that classifies a
 * stored row as that view's settings overlay rather than a saved view of its
 * own: the console's view list excludes a marked row from the switcher, and
 * the merge over the source view takes only the overlay's own keys from it.
 * The parse used to strip it. Were the parsed body ever the stored one, a
 * toolbar change would come back as a saved view of its own (listed in the
 * switcher, with rename and delete), and the merge over its source view would
 * no longer be narrowed to the overlay's own keys. Spelled
 * as the console writes it, with the leading underscore of the other
 * platform-stamped keys (`_lock`, `_lockReason`); only `true` is ever written,
 * and only `true` is declared.
 */
function listOverlayRoundTripFields() {
  return {
    ...viewSwitcherRowStateFields(),
    _isOverride: z.literal(true).optional()
      .describe(
        'Console round-trip: `true` marks this row as the console\'s settings overlay for the '
        + 'code-defined view it is saved under (a toolbar change: density, sort, hidden fields, '
        + 'column widths, inline edit), not a saved view of its own. The console leaves a marked row '
        + 'out of the view switcher and merges only the overlay\'s own keys over the source view. '
        + 'Stamped by the console; not authored.',
      ),
  };
}

/**
 * [#20186] A column-less flattened list overlay that NAMES a `type` is a full
 * inline config missing its columns — refused at `columns`. Reads the input
 * side: `type` carries no default on this member (see
 * {@link listOverlayPatchFields}), so `undefined` here means the body named none.
 */
function checkListOverlayTypeNeedsColumns(
  view: { type?: unknown; columns?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (view.type !== undefined && view.columns === undefined) {
    // `continue: false` — an ABORTING issue, like the field-level refusal
    // (`columns` required) it replaces on this body. A non-aborting one would
    // leave this member the union's only non-aborted branch, and zod then
    // returns that branch's issues UNWRAPPED (`handleUnionResults`): the
    // envelope's top-level code would move from `invalid_union` to `custom`
    // on a body whose verdict did not move.
    ctx.addIssue({ code: 'custom', path: ['columns'], message: LIST_OVERLAY_TYPE_NEEDS_COLUMNS, continue: false });
  }
}

/**
 * [#20186] Re-apply the list `type` default the member declares without, in
 * the key position the default would have taken, so the parse output of a
 * patch is a list (`type: 'grid'`) and every body that names its type parses
 * byte-identically to before.
 */
function applyListOverlayTypeDefault<T extends { type?: unknown }>(view: T): T {
  if (view.type !== undefined) return view;
  const shape = (ListViewShapeSchema as unknown as { shape: Record<string, unknown> }).shape;
  const out: Record<string, unknown> = {};
  let placed = false;
  for (const key of Object.keys(shape)) {
    if (key === 'type') {
      out.type = LIST_OVERLAY_DEFAULT_TYPE;
      placed = true;
    } else if (key in view) {
      out[key] = (view as Record<string, unknown>)[key];
    }
  }
  for (const key of Object.keys(view)) if (!(key in out)) out[key] = (view as Record<string, unknown>)[key];
  if (!placed) out.type = LIST_OVERLAY_DEFAULT_TYPE;
  return out as T;
}

/**
 * [#6391] Member 3 of {@link ViewMetadataSchema} — a flattened runtime LIST
 * overlay: an inline `ListView` config at the top level plus the optional
 * identity/round-trip fields a personalization PUT carries. Published as
 * `VIEW_METADATA_MEMBERS.listOverlay`.
 *
 * [#26711] Closed at the top level, with its own refusal
 * ({@link closeWireMember}). It used to `.strip()`: `.extend()` inherits
 * strictness, so closing `ListViewSchema` for authoring (#4001) made this
 * overlay strict too while Studio's round-trip keys (`isPinned`, `sortOrder`,
 * …) were still undeclared, and strict would have been a 422 on a shape the
 * platform itself writes. #20456 declared every one of them
 * ({@link VIEW_CONSOLE_ROUND_TRIP_KEYS}), and #20051 made the save store the
 * parsed body, so the strip had become a silent loss: a misspelt key answered
 * success and was not stored. An undeclared key the console writes is now a
 * refusal that names it — declare it here, with its meaning, as #20456 did.
 *
 * [#7741] `object` + `viewKind` are required on this arm (and its form
 * sibling) — see {@link flattenedViewOverlayFields} for the ruling and the
 * measured serving filter that decides exactly this pair.
 *
 * [#20051] …and `options` is DECLARED here. [#25923] It is declared to be
 * refused by name ({@link LIST_OVERLAY_OPTIONS_REFUSED}): the per-kind blocks
 * are top-level keys, and a stored bag is folded onto them by the
 * `list-view-options-bag-folded` conversion before a row is served.
 *
 * [#20186] This member judges `viewKind: 'list'` only (the form sibling
 * `'form'` only), and it judges a column-less PATCH as well as a full inline
 * config — see {@link listOverlayPatchFields}. A column-less body that names a
 * `type` is a full config missing its columns and is refused at `columns`
 * ({@link checkListOverlayTypeNeedsColumns}). The attached checks run in
 * order: that refusal reads the input side, the calendar check is unchanged,
 * the chart-binding check ({@link checkListViewChartBinding}, #22491) reads the
 * input side too, and {@link applyListOverlayTypeDefault} restores the `grid`
 * default last.
 */
const ListViewOverlayWireSchema = lazySchema(() =>
  // [#13216] Built from {@link ListViewShapeSchema}, not {@link ListViewSchema}:
  // `flattenedViewOverlayFields()` re-declares `name` and `label`, and zod 4
  // refuses to overwrite a key on an object that carries refinements. So the
  // binding check is re-attached AFTER the close instead of inherited — this
  // is the runtime write door (`PUT /api/v1/meta/view`), the one an MCP/AI
  // author reaches, so it is the last place the refusals may go missing.
  // `viewDoorsCarryingObjectLevelChecks` in `view.test.ts` fails if any of the
  // three attachment points is dropped.
  closeWireMember(ListViewShapeSchema.extend({
    ...flattenedViewOverlayFields('list'),
    // [#25923] The bag is retired: a tombstone that refuses it by name.
    options: retiredKey(LIST_OVERLAY_OPTIONS_REFUSED),
    ...listOverlayPatchFields(),
    // [#20456] The console's round-trip keys on this row shape, declared so
    // the parse keeps them.
    ...listOverlayRoundTripFields(),
  }), LIST_OVERLAY_WIRE_SURFACE)
    .superRefine(checkListOverlayTypeNeedsColumns)
    .superRefine(checkListViewCalendarVisualization)
    .superRefine(checkListViewChartBinding)
    .superRefine(checkListViewTimesheetBinding)
    .overwrite(applyListOverlayTypeDefault),
);

// [ADR-0159 D7] Member 4, the flattened FORM overlay (`viewKind: 'form'` at the
// top level), was retired in protocol 19 with the `form` member of
// {@link ViewKindSchema}: a form is a `form` item. A flattened body that names
// `viewKind: 'form'` is judged by the list overlay member, which answers with
// {@link VIEW_KIND_FORM_RETIRED}'s prescription.

/**
 * [#6391] The branch names of {@link ViewMetadataSchema}'s union, in
 * declaration order.
 *
 * The order is still the union's evaluation order — that has not changed and is
 * observable — but a consumer no longer has to *encode* it: it can ask for a
 * branch by name via {@link VIEW_METADATA_MEMBERS}, or let
 * {@link diagnoseViewMetadata} name the branch for it.
 */
export const VIEW_METADATA_BRANCHES = ['viewItem', 'container', 'listOverlay'] as const;

/** [#6391] One branch of {@link ViewMetadataSchema}'s union, by name. */
export type ViewMetadataBranch = (typeof VIEW_METADATA_BRANCHES)[number];

/**
 * [#6391] Branch name → the schema {@link ViewMetadataSchema}'s union actually
 * holds for that branch.
 *
 * This record IS the union's member list: the schema below is built by mapping
 * {@link VIEW_METADATA_BRANCHES} over it, so "member N is the published schema"
 * is guaranteed by construction rather than by two declarations agreeing. Add a
 * member here and it is in the union, named, in one edit.
 *
 * The values are {@link lazySchema} proxies, so naming them costs no eager
 * materialisation (ADR-0089 D3a) — reading this record does not build a single
 * view schema.
 */
export const VIEW_METADATA_MEMBERS = {
  // 1. Standalone ViewItem record — nested config validated genuinely, and the
  //    WIRE variant, so Studio's round-trip keys have a declared home.
  // [#19920] The assertion changes no type (it is the schema's own); it makes
  // the declaration emitter write `typeof ViewItemWireSchema` here instead of a
  // third full copy of both config types (see {@link ViewItemArmShape}).
  viewItem: ViewItemWireSchema as typeof ViewItemWireSchema,
  // 2. Non-empty defineView container.
  container: ViewContainerWireSchema,
  // 3. Flattened runtime overlay — inline ListView config + identity (#20186).
  //    [ADR-0159 D7] Its form twin was retired in protocol 19.
  listOverlay: ListViewOverlayWireSchema,
} as const satisfies Record<ViewMetadataBranch, z.ZodTypeAny>;

/**
 * [#20456] The console's round-trip keys on a stored `view` row: every
 * top-level key objectui's console WRITES onto a stored row and READS BACK,
 * mapped to the {@link VIEW_METADATA_MEMBERS} branches whose rows the console
 * writes it on. Each is declared, with its meaning, on each of those members,
 * so a parse of the row keeps it. This is the spec symbol the ADR-0005
 * appendix (c) amendment cites: "every round-trip key is declared" means this
 * record, closed by `view-console-round-trip-keys.test.ts`.
 *
 * Measured on objectstack#20456 against objectui at the `.objectui-sha` pin:
 * a syntax walk of property reads in the console's stored-view readers,
 * crossed with the console's write bodies run through
 * {@link ViewMetadataSchema}. Keys that census found and deliberately left
 * OFF this record, with the declared spelling each one maps to:
 *
 * - `objectName` / `object_name` → `object` (declared, required on both
 *   overlays). The console stamps `objectName` onto rows it has read, and a
 *   saved view's toolbar save writes it back; every reader already falls back
 *   to `object`.
 * - a top-level `id` / `_id` → `name`. The console reads them only when a row
 *   has no `name`, and the write path stamps `name` on every row.
 * - `filter[].id` / `sort[].id` → {@link VIEW_CONSOLE_ROW_DECORATIONS}, removed
 *   before the parse by {@link stripViewConsoleDecorations}. The builders mint
 *   a fresh id for a row that has none, so a parsed row loses nothing the
 *   console shows.
 * - a bare-array `exportOptions` → the object form, which the parse already
 *   lifts it to and the export menu reads (`exportOptions.formats`).
 * - `_draft` / `_diagnostics` → `METADATA_READ_DECORATIONS`
 *   (`kernel/metadata-read-decorations.ts`): stamped on the read, stripped
 *   before the write, never stored.
 *
 * ⛔ Not a registry to grow by hand. A new entry is a new console write that
 * the census measured, declared on its members in the same change.
 */
export const VIEW_CONSOLE_ROUND_TRIP_KEYS = {
  isDefault: ['viewItem', 'listOverlay'],
  isPinned: ['viewItem', 'listOverlay'],
  sortOrder: ['viewItem', 'listOverlay'],
  visibility: ['viewItem', 'listOverlay'],
  _isOverride: ['listOverlay'],
} as const satisfies Record<string, readonly ViewMetadataBranch[]>;

/**
 * [#5599] The `view` vocabulary, derived once from the members on first use.
 *
 * Hoisted out of {@link ViewMetadataSchema}'s factory closure (#6391) so
 * {@link diagnoseViewMetadata} can consult the SAME derivation the parse path
 * consults. Two copies of this rule would be two answers to "is this a view
 * body at all?", and the diagnostic one would be the wrong one.
 *
 * Still computed on first call rather than at module load: the members are
 * {@link lazySchema} proxies whose factories run on first `_zod` touch, and
 * deriving eagerly would force every view schema in the file to materialise as
 * a side effect of this module loading (ADR-0089 D3a).
 */
let viewVocabularyCache: Set<string> | undefined;
function viewMetadataVocabulary(): Set<string> {
  if (!viewVocabularyCache) {
    const vocabulary = new Set<string>();
    for (const branch of VIEW_METADATA_BRANCHES) {
      collectDeclaredTopLevelKeys(VIEW_METADATA_MEMBERS[branch], vocabulary);
    }
    // Identity the write path supplies is not evidence of shape — see
    // `VIEW_WRITE_PATH_IDENTITY_KEYS` for why this subtraction is the
    // difference between closing #5599 and only appearing to.
    for (const key of VIEW_WRITE_PATH_IDENTITY_KEYS) vocabulary.delete(key);
    viewVocabularyCache = vocabulary;
  }
  return viewVocabularyCache;
}

/**
 * [#6391] The `type` values that tell the two flattened overlay branches apart.
 *
 * `ListViewSchema.type` and `FormViewSchema.type` are disjoint enums, so a
 * body that names no `viewKind` (which both overlay members refuse) can still
 * be told apart for diagnosis by its `type`; a body that names one is settled
 * by it first, exactly as the members judge it (#20186). Read off the schemas
 * rather than re-listed, so a new view type cannot make the dispatch disagree
 * with the members.
 */
function overlayTypeValues(schema: z.ZodTypeAny): ReadonlySet<string> {
  const shape = (schema as unknown as { _zod?: { def?: { shape?: Record<string, unknown> } } })
    ._zod?.def?.shape;
  const values = (shape?.type as { _zod?: { values?: Set<unknown> } } | undefined)?._zod?.values;
  return new Set([...(values ?? [])].filter((v): v is string => typeof v === 'string'));
}

/**
 * [#6391] Which branch of {@link ViewMetadataSchema} a body CLAIMS to be, by
 * its structural discriminants — or `null` when nothing in the body settles it.
 *
 * This is the "select the member by body" entry the filer asked for, and it
 * encodes exactly the discriminants the members themselves already declare:
 *
 * - a nested `config` means a ViewItem record — both overlay members pin
 *   `config: z.undefined()` precisely to exclude that shape;
 * - a container slot (`list` / `form` / `listViews` / `formViews`) means a
 *   container — both overlay members pin those `undefined` too;
 * - otherwise the body is a flattened overlay, and `viewKind` (when the write
 *   path inherited one — #2555) or the disjoint `type` enums say which family.
 *
 * ⚠️ A `null` answer is not a rejection and a non-`null` one is not an
 * acceptance. This function decides which branch is worth EXPLAINING; whether
 * the body parses is `ViewMetadataSchema`'s answer and only its answer.
 */
export function selectViewMetadataBranch(body: unknown): ViewMetadataBranch | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (b.config !== undefined) return 'viewItem';
  if (b.list !== undefined || b.form !== undefined || b.listViews !== undefined || b.formViews !== undefined) {
    return 'container';
  }
  // [ADR-0159 D7] A flattened `viewKind: 'form'` body is claimed by the list
  // overlay, whose `viewKind` answers it with the retirement's prescription.
  if (b.viewKind === 'list' || b.viewKind === 'form') return 'listOverlay';
  if (typeof b.type === 'string' && overlayTypeValues(ListViewSchema).has(b.type)) return 'listOverlay';
  return null;
}

/**
 * [#7510] What a branch reports once {@link focusClaimedBranch} has taken its
 * own complaint off the table.
 *
 * The shape is chosen, not decorative: `code: 'invalid_type'` at path `[]` is
 * exactly the "this branch only says the value is the wrong KIND" shape that
 * every consumer of a failed union in this repo already drops before ranking —
 * `isKindMismatchOnly` in `shared/error-map.zod.ts`, in `metadata-protocol`'s
 * `zodIssuesToMetadataIssues`, and in `rest`'s `zodIssuesToFields`, one
 * predicate written three times. So a muted branch does not become a quieter
 * competitor for the reader's attention; it leaves the competition, and the
 * branch the body actually claims is what remains to be rendered.
 *
 * The message still has to be true if some future consumer prints it anyway,
 * so it says what happened (this is not the branch the body claims) and where
 * the diagnosis is (the branch that is).
 */
function unclaimedBranchIssue(
  branch: ViewMetadataBranch,
  claimed: ViewMetadataBranch,
  input: unknown,
): z.core.$ZodIssue {
  return {
    code: 'invalid_type',
    expected: 'object',
    input,
    path: [],
    message:
      `Not the \`${branch}\` branch — this body reads as \`${claimed}\`, `
      + `so that branch carries the diagnosis.`,
  } as z.core.$ZodIssue;
}

/**
 * [#17299] The prescription a RETIREMENT tombstone raises, if the branch raised
 * one — the FAMILY-WIDE half of {@link exportOptionsPdfUnionError}.
 *
 * ## The shape this reads, and why it is the family rather than a heuristic
 *
 * `retiredKey()` (`../shared/retired-key.ts`) is `z.never({ error: () =>
 * guidance }).optional()`, so a tombstone that is written to raises exactly one
 * issue shape: `code: 'invalid_type'`, `expected: 'never'`, and a `message`
 * that IS the upgrade prescription. That pair is not a guess about this file —
 * it is the retirement channel's declared issue shape, named as such where the
 * same shape is produced one grain wider (`ui/component.zod.ts`'s
 * `retiredComponentProps`: *"`expected: 'never'` / `code: 'invalid_type'` is
 * the same issue shape a key tombstone raises"*).
 *
 * ## Why the discriminant does not over-reach — measured, with a lit control
 *
 * `strictObject()` closes a shape with a `z.never()` CATCHALL, so the union's
 * four members reach 67 `never` leaves in total and only 8 of them are
 * tombstones. The other 59 are those catchalls — and they never produce this
 * issue shape, because zod's object parser folds a rejecting `never` catchall
 * into `code: 'unrecognized_keys'` instead (measured on the built artifact:
 * a bogus key under `pagination` reports `unrecognized_keys`, never
 * `expected: 'never'`). The control is lit by construction: those 59 ARE
 * `z.never()` in the schema graph, so a discriminant that read the graph
 * would have caught all 67; reading the raised ISSUE catches exactly the 8.
 *
 * So this is not "lift anything that looks like guidance". It lifts one
 * declared issue shape, whose `message` is a prescription by the definition of
 * the helper that produced it.
 *
 * ## Per case or family-wide
 *
 * {@link exportOptionsPdfUnionError} solved the same burial for ONE retired
 * enum VALUE by re-reading `issue.input` structurally — the right shape there,
 * because an enum-value narrowing leaves no tombstone to key on. A KEY
 * retirement does leave one, and there are eight on this union's surface today
 * reachable at four different depths (`virtualScroll`, `config.virtualScroll`,
 * `list.virtualScroll`, `listViews.<key>.virtualScroll`), which a structural
 * input-reader would have to re-implement the whole nesting to find. Reading
 * the issue the tombstone already raised is depth-independent, and it means the
 * NEXT retirement on this shape — there are 592 `retiredKey()` call sites in
 * this package — is surfaced without anyone remembering to wire it.
 *
 * ## What it deliberately does not do
 *
 * The prescription is lifted **verbatim**: no prefix, no count, no decoration.
 * The string is the migration document (`../shared/retired-key.ts`) and its
 * wording is pinned class-wide by `retired-key-migrate-sentence.test.ts`;
 * a message this function composed would be a second spelling of it. When a
 * body writes more than one retired key the FIRST is lifted and the rest stay
 * exactly where they were, reachable in the same nested `errors` as before —
 * the top-level message is a pointer to the prescription, never a replacement
 * for the issue list.
 */
function retirementPrescription(issues: readonly z.core.$ZodIssue[]): string | undefined {
  for (const issue of issues) {
    const candidate = issue as { code?: string; expected?: string; message?: unknown };
    if (candidate.code === 'invalid_type' && candidate.expected === 'never'
      && typeof candidate.message === 'string' && candidate.message.length > 0) {
      return candidate.message;
    }
  }
  return undefined;
}

/**
 * [#7510] Focus a FAILED `ViewMetadataSchema` union on the branch the body
 * claims, so the branch that got furthest is the one whose prescription the
 * author reads.
 *
 * ## The defect this closes
 *
 * Measured through the real write path (`saveMetaItem` → this union) on
 * `origin/main` @ `9051802`: a form ViewItem whose field carries an unknown
 * `publicPicker` subkey is correctly refused, and the message the author gets
 * is the CONTAINER branch's —
 *
 * ```
 * <root>: Unrecognized key(s) on this view container: `viewKind`, `config`.
 *   • `viewKind` belongs to a single VIEW, not to the container. Wrap it: …
 * ```
 *
 * — a confident, detailed prescription to restructure a container that was
 * correct all along, with the word the author actually mistyped appearing
 * nowhere. Not a `publicPicker` quirk: any ViewItem-branch failure whose
 * top-level issue is not itself an `unrecognized_keys` reproduces it (#7510
 * measured four — a picker subkey, an unknown form-field key, a bad field enum,
 * a typo'd column summary — all four surfaced the container text).
 *
 * The cause is a tie the shared ranking cannot break on content it can see. It
 * ranks a branch by `[issue count, carries an unrecognized_keys]`, and on such
 * a body the container branch reports exactly ONE root `unrecognized_keys`
 * (`viewKind`, `config` are not container keys) while the ViewItem branch
 * reports exactly ONE nested `invalid_union` — the real key sits one level
 * further down, inside it, where the tiebreak does not look. One issue each,
 * and the unknown-key bonus hands it to the branch that understood the body
 * least.
 *
 * ## Why the fix is here and not in the ranking
 *
 * The ranking is shared by every union in the repo and is right about unions in
 * general; what it lacks is what only this file knows — which branch this body
 * IS. That answer already exists here, as {@link selectViewMetadataBranch}, and
 * {@link diagnoseViewMetadata} has been giving objectui the branch-correct
 * reading from it since #6391. The union's own error path was the one door that
 * did not consult it, which is why Studio's 422 and `diagnoseViewMetadata`
 * could describe the same body two different ways. Now they cannot: one rule,
 * one source, both doors.
 *
 * ## What it does and does not touch
 *
 * ⛔ **Not a gate.** A `$ZodCheck` runs after the union has already reached its
 * verdict, and this one only ever REPLACES entries inside an existing
 * `invalid_union` issue's `errors` — it never adds an issue, never removes one,
 * and returns without touching anything when the parse succeeded. The
 * accept/reject verdict of every input is therefore the union's, byte for byte,
 * by construction rather than by test (and pinned anyway, over the 42-body
 * corpus in `view-union-diagnostics.test.ts`).
 *
 * `when: () => true` is what lets it run at all: a check is skipped by default
 * once parsing has produced aborting issues, which is precisely the state this
 * one exists to describe. It is a declared field of `$ZodCheckDef`, not a
 * reach into zod's internals.
 *
 * Three things deliberately stay exactly as they were:
 *
 * - **The `errors` array keeps its length and its ORDER.** A muted branch is
 *   replaced in place, not filtered out, so a positional consumer (objectui's
 *   canary read `errors[2]`) still finds branch 2 where branch 2 was.
 * - **The wrapper's SHAPE is untouched.** Whether zod emits the
 *   `invalid_union` wrapper or returns a lone non-aborted branch's issues
 *   verbatim is decided in `handleUnionResults` before any check runs, so
 *   nothing about the envelope's shape or issue codes moves. Its `message` is
 *   the one field #17299 may rewrite, and only to a prescription the claimed
 *   branch already raised — see {@link retirementPrescription}; every other
 *   failure keeps zod's `Invalid input` byte for byte.
 * - **An unclaimed body is left alone.** When no discriminant settles the claim
 *   (`selectViewMetadataBranch` → `null`) the ranking keeps the case, exactly as
 *   {@link diagnoseViewMetadata} keeps it (`candidates = claimed ? [claimed] :
 *   all`). A genuinely bad CONTAINER claims `container`, so the #4001 guidance
 *   text that made this defect visible is also what a real container failure
 *   still gets.
 */
function focusClaimedBranch(): z.core.$ZodCheck<unknown> {
  const check = new z.core.$ZodCheck({ check: 'custom', when: () => true }) as z.core.$ZodCheck<unknown>;
  check._zod.check = (payload) => {
    if (payload.issues.length === 0) return;
    const claimed = selectViewMetadataBranch(payload.value);
    if (claimed === null) return;

    for (let index = 0; index < payload.issues.length; index += 1) {
      const issue = payload.issues[index] as { code?: string; errors?: readonly z.core.$ZodIssue[][] };
      if (issue?.code !== 'invalid_union' || !Array.isArray(issue.errors)) continue;
      // Defensive: the branch↔position mapping below is only meaningful for
      // THIS union's own issue. A nested union that bubbled up unwrapped would
      // have a different arity, and renaming its branches would be a lie.
      if (issue.errors.length !== VIEW_METADATA_BRANCHES.length) continue;

      const claimedIssues = issue.errors[VIEW_METADATA_BRANCHES.indexOf(claimed)] ?? [];
      // [#17299] A retirement prescription raised inside the claimed branch
      // becomes the UNION's own message. Without this the top-level message is
      // zod's bare `Invalid input` and the prescription sits at
      // `issues[0].errors[k][j].message` — invisible at `PUT /api/v1/meta/view`,
      // the door an MCP/AI author reaches. `undefined` leaves the message
      // exactly as zod wrote it, which is every non-retirement failure.
      const prescription = retirementPrescription(claimedIssues);

      payload.issues[index] = {
        ...(payload.issues[index] as object),
        ...(prescription === undefined ? {} : { message: prescription }),
        errors: issue.errors.map((branchIssues, position) => {
          const branch = VIEW_METADATA_BRANCHES[position]!;
          return branch === claimed
            ? branchIssues
            : [unclaimedBranchIssue(branch, claimed, payload.value)];
        }),
      } as typeof payload.issues[number];
    }
  };
  return check;
}

/** [#6391] The result of {@link diagnoseViewMetadata}. */
export type ViewMetadataDiagnosis =
  | { success: true; branch: ViewMetadataBranch; data: ViewMetadataParsed }
  | { success: false; branch: ViewMetadataBranch | null; issues: readonly z.core.$ZodIssue[] };

/**
 * [#6391] Explain a `view` body the way a consumer needs it explained: with the
 * failing BRANCH named and that branch's own per-field issues, flat.
 *
 * The problem this closes, measured in objectui#3624: `ViewMetadataSchema`
 * failing produces ONE root `invalid_union` issue with the per-field truth
 * buried in nested `errors[]`, addressable only by member position. Here the
 * position never appears — the caller gets `branch: 'listOverlay'` and the list
 * overlay's own issues, with real field paths.
 *
 * Three outcomes, and the middle one is the one worth reading twice:
 *
 * 1. **The body parses.** `ViewMetadataSchema` accepted it; the branch reported
 *    is the first member that accepts it.
 * 2. **The body is not a `view` at all** (#5599's identity precondition —
 *    `{ nope: 1 }`, `{}`, identity keys only). `branch` is `null` and the
 *    issues are the precondition's own. Naming a branch here would be a lie:
 *    the union never ran, and pointing the author at "the form overlay" would
 *    send them to fix a shape they were not writing.
 * 3. **The body claims a branch and that branch rejects it.** `branch` names
 *    it, `issues` are that member's, resolved against the body's own paths.
 *    When no discriminant settles the claim, every member is tried and the one
 *    complaining LEAST is reported — the same "fewest issues wins" ranking
 *    `selectUnionBranches` (`shared/error-map.zod.ts`) already uses for this
 *    family, so one mistake gets one prescription across every surface.
 *
 * ⛔ **Acceptance is not decided here.** This function delegates the verdict to
 * `ViewMetadataSchema` and only ever explains a verdict it did not make: if the
 * schema accepts, this reports success no matter what the branch dispatch
 * thinks. Pinned in `view-union-diagnostics.test.ts`.
 */
export function diagnoseViewMetadata(body: unknown): ViewMetadataDiagnosis {
  const parsed = ViewMetadataSchema.safeParse(body);
  const stripped = stripViewConsoleDecorations(body);

  if (parsed.success) {
    const accepting = VIEW_METADATA_BRANCHES.find(
      (branch) => VIEW_METADATA_MEMBERS[branch].safeParse(stripped).success,
    );
    // The union accepted, so some member did; `selectViewMetadataBranch` is the
    // fallback only for the impossible case, never the primary answer.
    //
    // [#19920] `parsed.data` is typed `unknown` only because the union's members
    // are cast to `z.ZodTypeAny` where `ViewMetadataSchema` builds it; at runtime
    // it IS one member's output, which is what `ViewMetadataParsed` names. The
    // assertion restores the type that cast erased and changes no value.
    return {
      success: true,
      branch: accepting ?? selectViewMetadataBranch(stripped) ?? 'viewItem',
      data: parsed.data as ViewMetadataParsed,
    };
  }

  // (2) The identity precondition short-circuited the pipe with `z.NEVER`, so
  // the union never ran and there is no branch to name. Detected by re-running
  // the precondition's own predicate rather than by pattern-matching its issue
  // text — same rule, one source.
  if (!speaksViewVocabulary(body)) {
    return { success: false, branch: null, issues: parsed.error.issues };
  }

  const claimed = selectViewMetadataBranch(stripped);
  const candidates = claimed ? [claimed] : [...VIEW_METADATA_BRANCHES];
  let best: { branch: ViewMetadataBranch; issues: readonly z.core.$ZodIssue[] } | undefined;
  for (const branch of candidates) {
    const result = VIEW_METADATA_MEMBERS[branch].safeParse(stripped);
    // A member that accepts what the union rejected cannot happen (the union is
    // exactly these members), but if it ever did, reporting zero issues under a
    // `success: false` would be the worst possible answer — so skip it.
    if (result.success) continue;
    if (!best || result.error.issues.length < best.issues.length) {
      best = { branch, issues: result.error.issues };
    }
  }
  return best
    ? { success: false, branch: best.branch, issues: best.issues }
    : { success: false, branch: claimed, issues: parsed.error.issues };
}

/**
 * Canonical schema for ANY persisted `view` metadata body — the schema the
 * `view` type registers in `metadata-type-schemas.ts`. A union over the three
 * runtime shapes (see the block comment above), so save-time validation and
 * read-time diagnostics finally see through `ViewItem`/personalization bodies
 * instead of stripping them to `{}` (#3095).
 *
 * `z.toJSONSchema()` emits this as an `anyOf` of the four members, which the
 * `/api/v1/meta/types/view` endpoint serves to Studio's SchemaForm. That still
 * holds through the #5074 `z.preprocess` wrapper — a pipe converts to its
 * output side, so the top level is still an `anyOf` of four. Pinned in
 * `view-metadata-schema.test.ts` and `view-authoring-wire-split.test.ts`,
 * because the endpoint is what feeds every generated view form.
 *
 * [#5074] The `z.preprocess` is the WIRE door's decoration strip — see
 * {@link stripViewConsoleDecorations}. It runs once, ahead of every member, so
 * the openness this union needs reaches nested blocks that a member-level
 * `.strip()` can never reach.
 *
 * [#5599] That same stage now also carries the identity precondition — see
 * {@link assertViewIdentity} for why the check has to live here rather than as
 * an extra pipe stage, and why it is a precondition rather than a required floor
 * on member 4.
 */
export const ViewMetadataSchema = lazySchema(() => {
  // [#6391] The members ARE {@link VIEW_METADATA_MEMBERS}, read in
  // {@link VIEW_METADATA_BRANCHES} order. Built by mapping rather than
  // re-listed, so "the published schema is the member the union runs" cannot
  // drift into "the published schema resembles it" — the exact gap objectui had
  // to bridge with a canary test.
  const members = VIEW_METADATA_BRANCHES.map((branch) => VIEW_METADATA_MEMBERS[branch]);

  return z.preprocess(
    (body, ctx) => (assertViewIdentity(body, ctx) ? stripViewConsoleDecorations(body) : z.NEVER),
    // [#7510] The `.check()` rides the UNION rather than the pipe, so the body
    // it reads is the stripped one the members were actually judged against —
    // the same input `diagnoseViewMetadata` claims a branch from. It changes no
    // verdict; see {@link focusClaimedBranch}.
    z.union(members as unknown as readonly [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]])
      .check(focusClaimedBranch()),
  );
});

// ───────────────────────────────────────────────────────────────────────────
// defineView container → ViewItem expansion (shared by every loader)
//
// `defineView({ list, form, listViews, formViews })` aggregates an object's
// views into one document. Each registration path that ingests such a
// container (the ObjectQL engine boot loop AND the metadata HMR plugin) must
// expand it into N independent ViewItems registered under `<object>.<viewKey>`,
// so each view is individually addressable and `getViewsByObject()` can rebuild
// the switcher. The original container is ALSO kept under the bare `<object>`
// key for backward-compatible reads. This logic lives in `@objectstack/spec`
// (depended on by both objectql and metadata) so the two loaders cannot drift.

/** A ViewItem materialised from an aggregated container (always `package`). */
export interface ExpandedViewItem {
  name: string;
  object: string;
  viewKind: 'list' | 'form';
  label?: unknown;
  config: any;
  isDefault?: boolean;
  order: number;
  scope: 'package';
  /** Non-blocking expansion diagnostics (MetadataValidationResult wire shape).
   *  Present only when the item's name had to be rewritten to avoid a
   *  collision — loaders surface `warnings` in their boot/HMR logs and
   *  Studio can badge the view. */
  _diagnostics?: { valid: boolean; warnings: Array<{ path: string; message: string }> };
}

/** True when a raw view artifact still uses the aggregated container shape
 *  (and is not already an independent ViewItem, which carries `viewKind`). */
export function isAggregatedViewContainer(item: any): boolean {
  if (!item || typeof item !== 'object') return false;
  if (item.viewKind) return false; // already an independent ViewItem
  return Boolean(item.list || item.form || item.listViews || item.formViews);
}

/** The whole body of a list view, serialised with its keys sorted at every
 *  depth, so a `listViews` entry that restates the container's default `list`
 *  key for key (the "default == listViews.all" authoring pattern) is found
 *  whatever order its keys were written in. A restatement is the WHOLE body:
 *  two lists that differ in anything (a filter, a sort, a kanban setting) are
 *  two views, never one. The view's own `name` is its identity, not its body,
 *  and is left out. `undefined` when the body cannot be serialised; such a body
 *  restates nothing. */
function listViewBody(v: any): string | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const body = { ...v };
  delete body.name;
  try {
    return JSON.stringify(body, (_key, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, value[k]]))
        : value,
    );
  } catch {
    return undefined;
  }
}

/** Allocate a collision-free `<object>.<key>` name within one expansion. */
function uniqueViewName(base: string, used: Set<string>): string {
  let name = base;
  let i = 2;
  while (used.has(name)) name = `${base}_${i++}`;
  used.add(name);
  return name;
}

/** Stamp a rename warning on an expanded item whose `<object>.<key>` name was
 *  already taken (e.g. `formViews.default` vs the implicit default `list`).
 *  The rename itself is kept for backward compatibility — this makes it LOUD:
 *  loaders log the warning and Studio can render it, so authors discover that
 *  references to the requested name (form action `target`s, navigation
 *  `viewName`s) resolve to a DIFFERENT view. */
function stampRenameWarning(item: ExpandedViewItem, requestedName: string): void {
  if (item.name === requestedName) return;
  item._diagnostics = {
    valid: true,
    warnings: [{
      path: 'name',
      message:
        `View key collision: '${requestedName}' is already registered by another view in this `
        + `defineView container (list and form views share one '<object>.<key>' namespace, and the `
        + `default 'list' implicitly claims '<object>.default'). This ${item.viewKind} view was `
        + `renamed to '${item.name}'. References targeting '${requestedName}' — form action `
        + `targets, navigation viewNames — will resolve to the OTHER view. Rename the view key `
        + `to something unique to remove this warning.`,
    }],
  };
}

function cloneViewConfig(v: any): any {
  try {
    return structuredClone(v);
  } catch {
    return JSON.parse(JSON.stringify(v));
  }
}

/**
 * A view-key collision detected while expanding one `defineView` container.
 *
 * The list views of a container share a single `<object>.<key>` namespace
 * during expansion (see {@link expandViewContainer}), and the default `list`
 * implicitly claims `<object>.default`. A view holds lists only since
 * protocol 19 (ADR-0159 D7): a form is a `form` item under `forms:`, keyed by
 * its own `name`, and takes no part in this namespace. Only a container stored
 * before protocol 19 still carries form members; the form family is expanded
 * after the list family, so such a member never takes a list's name, and a
 * `view` read serves none of them ({@link expandServedViewContainer}).
 * When a later view competes for a name
 * already taken, it is renamed (`<object>.<key>` → `<object>.<key>_2`) to keep
 * the runtime registry key unique. That rename is a silent footgun: references
 * to the requested name (form action `target`s, navigation `viewName`s) resolve
 * to the OTHER view. The build-time view-ref lint turns each collision into a
 * hard error so the author fixes the key instead of shipping a broken reference.
 */
export interface ViewKeyCollision {
  /** The `<object>.<key>` name that was already registered by an earlier view. */
  requested: string;
  /** The disambiguated name the colliding view was renamed to (e.g. `…_2`). */
  renamedTo: string;
  /** Which family the renamed (losing) view belongs to. */
  viewKind: 'list' | 'form';
  /** The raw author-supplied key that collided. */
  key: string;
}

/** Result of {@link expandViewContainerWithDiagnostics}. */
export interface ExpandViewResult {
  items: ExpandedViewItem[];
  collisions: ViewKeyCollision[];
}

/**
 * Expand an aggregated view container into independent ViewItems, ALSO reporting
 * every name collision that forced a rename.
 *
 * List family: `listViews` entries first (keys taken from the author), then the
 * default `list`. A `listViews` entry whose whole body restates `list` key for
 * key (its own `name` aside) collapses with it into that one named item; a named
 * list that differs from `list` in anything else is its own view, and `list` is
 * then served as its own item.
 * The item carrying the declared default list is flagged `isDefault`; with no
 * `list`, the first named list is.
 *
 * Form family, present only in a container stored before protocol 19 (a view
 * holds lists only since; `ViewSchema` refuses both members): `formViews`
 * entries, then the default `form`. Protocol 18's `ViewSchema` made
 * `form` the container's default form and `formViews` additional named forms, so
 * `form` is always expanded as its own item (`<object>.form`) and is the only
 * form item flagged `isDefault` — a named form never stands in for it, even one
 * whose body equals it. A container with no `form` declares no default form:
 * none of its named forms is flagged. No `view` read serves a form item
 * ({@link expandServedViewContainer}).
 *
 * Collisions are captured at the exact points the shared `used` set forces a
 * rename, so the diagnostic can never drift from the expansion it describes.
 */
export function expandViewContainerWithDiagnostics(object: string, container: any): ExpandViewResult {
  const out: ExpandedViewItem[] = [];
  const collisions: ViewKeyCollision[] = [];
  const used = new Set<string>();
  let order = 0;

  // ---- list family ----
  const listBodyToName = new Map<string, string>();
  const listViews =
    container.listViews && typeof container.listViews === 'object' ? container.listViews : {};
  for (const [k, v] of Object.entries<any>(listViews)) {
    if (!v || typeof v !== 'object') continue;
    const requested = `${object}.${k}`;
    const name = uniqueViewName(requested, used);
    if (name !== requested) collisions.push({ requested, renamedTo: name, viewKind: 'list', key: k });
    const body = listViewBody(v);
    if (body !== undefined) listBodyToName.set(body, name);
    const item: ExpandedViewItem = { name, object, viewKind: 'list', label: v.label, config: cloneViewConfig(v), order: order++, scope: 'package' };
    stampRenameWarning(item, requested);
    out.push(item);
  }
  const defaultList = container.list;
  let defaultListName: string | undefined;
  if (defaultList && typeof defaultList === 'object') {
    const body = listViewBody(defaultList);
    const dup = body === undefined ? undefined : listBodyToName.get(body);
    if (dup) {
      defaultListName = dup; // already represented by a named listViews entry
    } else {
      const key = typeof defaultList.name === 'string' && defaultList.name ? defaultList.name : 'default';
      const requested = `${object}.${key}`;
      const name = uniqueViewName(requested, used);
      if (name !== requested) collisions.push({ requested, renamedTo: name, viewKind: 'list', key });
      const item: ExpandedViewItem = { name, object, viewKind: 'list', label: defaultList.label, config: cloneViewConfig(defaultList), order: order++, scope: 'package' };
      stampRenameWarning(item, requested);
      out.push(item);
      defaultListName = name;
    }
  }
  if (!defaultListName && out.length) defaultListName = out[0].name;
  for (const item of out) {
    if (item.viewKind === 'list' && item.name === defaultListName) item.isDefault = true;
  }

  // ---- form family ----
  // `form` is the default form and `formViews` are additional named forms
  // (`ViewSchema`): every named form is served by its own name and is never the
  // default; `form` is always served as its own item and is the one default.
  // Nothing here compares a named form with `form`, and nothing promotes a named
  // form when `form` is absent — a container with no `form` declares no default.
  const formViews =
    container.formViews && typeof container.formViews === 'object' ? container.formViews : {};
  for (const [k, v] of Object.entries<any>(formViews)) {
    if (!v || typeof v !== 'object') continue;
    const requested = `${object}.${k}`;
    const name = uniqueViewName(requested, used);
    if (name !== requested) collisions.push({ requested, renamedTo: name, viewKind: 'form', key: k });
    const item: ExpandedViewItem = { name, object, viewKind: 'form', label: v.label, config: cloneViewConfig(v), order: order++, scope: 'package' };
    stampRenameWarning(item, requested);
    out.push(item);
  }
  const defaultForm = container.form;
  if (defaultForm && typeof defaultForm === 'object') {
    const key = typeof defaultForm.name === 'string' && defaultForm.name ? defaultForm.name : 'form';
    const requested = `${object}.${key}`;
    const name = uniqueViewName(requested, used);
    if (name !== requested) collisions.push({ requested, renamedTo: name, viewKind: 'form', key });
    const item: ExpandedViewItem = { name, object, viewKind: 'form', label: defaultForm.label, config: cloneViewConfig(defaultForm), order: order++, scope: 'package' };
    stampRenameWarning(item, requested);
    item.isDefault = true;
    out.push(item);
  }

  return { items: out, collisions };
}

/**
 * Expand an aggregated view container into independent ViewItems.
 *
 * Thin wrapper over {@link expandViewContainerWithDiagnostics} that discards the
 * collision diagnostics — the shape every runtime loader consumes. Behaviour is
 * unchanged: colliding names are still renamed so the registry key stays unique.
 *
 * [ADR-0159 D7] This is the RAW expansion: a stored old-shape container still
 * expands its `form` and `formViews` members here, because the readers that
 * must still see a stored old-shape form read through it: the stored-row
 * holdings the replacement check and the stored-form ceremony read
 * (ADR-0159 D6 rule 11, D7), and the projection the kept withdrawal reader
 * reads (rule 10). What a `view` read SERVES is lists only:
 * {@link expandServedViewContainer}.
 */
export function expandViewContainer(object: string, container: any): ExpandedViewItem[] {
  return expandViewContainerWithDiagnostics(object, container).items;
}

/** A served view item: a list (ADR-0159 D7). */
export type ServedViewItem = ExpandedViewItem & { viewKind: 'list' };

/**
 * Whether an expanded or stored view body is one a `view` read serves
 * (ADR-0159 D7): everything except a `viewKind: 'form'` item. A list passes,
 * and so does a stored old-shape container, which carries no `viewKind` and is
 * served by name as stored.
 */
export function isServedViewItem(item: unknown): boolean {
  return !!item && typeof item === 'object' && (item as { viewKind?: unknown }).viewKind !== 'form';
}

/**
 * [ADR-0159 D7] The ViewItems a `view` read serves from an aggregated
 * container: {@link expandViewContainer}, lists only. A view serves lists only
 * since @objectstack/spec 19, so the form members of a stored old-shape
 * container (`form`, `formViews`) are not served: they are dropped here, never
 * refused, and the stored row is not rewritten. The form family is expanded
 * after the list family, so dropping it renames no list.
 */
export function expandServedViewContainer(object: string, container: any): ServedViewItem[] {
  return expandViewContainer(object, container).filter(
    (item): item is ServedViewItem => item.viewKind === 'list',
  );
}

// ───────────────────────────────────────────────────────────────────────────
// [ADR-0159 D5] The projection of the three old form shapes into `form` items
// ───────────────────────────────────────────────────────────────────────────

/**
 * The read-envelope mark of a `form` item the projection read out of an old
 * shape ({@link projectViewForms}): a surface can say "defined in a view" and
 * offer the move (ADR-0159 D5). It names the shape: `'view'`.
 */
export const PROJECTED_FORM_SOURCE_KEY = '_formDefinedIn' as const;

/** One `form` item a `view` body carries (ADR-0159 D5). */
export interface ProjectedFormItem {
  /** The name the form is served under today: a stored item's own `name`, or the name `expandViewContainer` gives a container's form. */
  name: string;
  /** The object the form submits into, by the old shapes' rung resolution ({@link anonymousFormObjectName}). */
  object: string;
  /** The form body, unchanged, at the top level (ruled question 5), plus the item's own `label`, `overrides` and envelope. */
  [key: string]: unknown;
}

/** What one `view` body carries, as the `form` type reads it (ADR-0159 D5, D6 rule 7). */
export interface ViewFormProjection {
  /** The form items the body carries, under the names they are served as today, in scan order. */
  forms: ProjectedFormItem[];
  /** The names the body writes a LIST at — an item, or a container's expansion. A list is not a form (D3). */
  lists: string[];
  /**
   * Set when the body carries form content the projection cannot turn into
   * items (D6 rule 7): a `form` or `formViews` that is not an object, a
   * `formViews` entry that is not one, a `viewKind: 'form'` item with no
   * `config` object, or a container whose expansion throws. `links` are the
   * `sharing.publicLink` values the content names, normalised to slugs: a
   * reader treats each as withdrawn.
   */
  unreadable?: { reason: string; links: string[] };
}

/** The `view`-item keys that travel onto a projected `form` item beside its body. */
const PROJECTED_ITEM_KEYS = ['label', 'overrides', 'protection', '_lock', '_lockReason', '_lockSource', '_packageId', '_packageVersion', '_provenance'] as const;

/** Every `sharing.publicLink` slug a value names, at any depth (rule 7's "the links it names"). */
function namedPublicLinks(value: unknown, out: Set<string> = new Set(), depth = 0): string[] {
  if (depth > 12 || value === null || typeof value !== 'object') return [...out];
  if (Array.isArray(value)) {
    for (const v of value) namedPublicLinks(v, out, depth + 1);
    return [...out];
  }
  const rec = value as Record<string, unknown>;
  const sharing = rec.sharing;
  if (sharing && typeof sharing === 'object' && typeof (sharing as Record<string, unknown>).publicLink === 'string') {
    const link = (sharing as Record<string, unknown>).publicLink as string;
    if (link) out.add(publicFormSlug(link));
  }
  for (const [k, v] of Object.entries(rec)) if (k !== 'sharing') namedPublicLinks(v, out, depth + 1);
  return [...out];
}

function projectedItem(
  name: string,
  object: string,
  body: Record<string, unknown>,
  carrier: Record<string, unknown>,
): ProjectedFormItem {
  const item: ProjectedFormItem = { ...body, name, object };
  for (const key of PROJECTED_ITEM_KEYS) {
    if (carrier[key] !== undefined && item[key] === undefined) item[key] = carrier[key];
  }
  // A view item's own audience gate travels with it: a caller refused the
  // form at `/meta/view/NAME` is refused it at `/meta/form/NAME` (card ② item 2).
  const own = Array.isArray(carrier.requiredPermissions) ? carrier.requiredPermissions : [];
  if (own.length > 0) {
    const inner = Array.isArray(body.requiredPermissions) ? body.requiredPermissions : [];
    item.requiredPermissions = [...new Set([...own, ...inner])];
  }
  item[PROJECTED_FORM_SOURCE_KEY] = 'view';
  return item;
}

/**
 * [ADR-0159 D5] THE projection: turn one `view` body into the `form` items it
 * carries — the container's `form`, each `formViews` entry, and a
 * `viewKind: 'form'` item's `config` — and the names it writes a list at.
 *
 * It is the ONLY reader of the old shapes for form content: the loader, the
 * stored-row read, the anonymous doors, the withdrawal judgement and the lint
 * call it, and none re-reads `formViews` by hand.
 *
 * - A projected item takes the name it is served under today (a stored item's
 *   own `name`; for a container, the name {@link expandViewContainerWithDiagnostics}
 *   gives it), `object` from the old shapes' rung resolution
 *   ({@link anonymousFormObjectName}), and its body UNCHANGED, lifted to the top
 *   level (ruled question 5). It is marked {@link PROJECTED_FORM_SOURCE_KEY}.
 * - ⛔ A projected item is never parsed by {@link FormSchema}: the authored-only
 *   refusals (`data` by name, the name's prefix equal to `object`) are not
 *   applied to it, because the view item never enforced them (D3) and nothing an
 *   author wrote stops loading.
 * - A body it cannot turn into items at all is `unreadable` (D6 rule 7), with
 *   the links it names; never an item that fails an authored-`form` refusal.
 *
 * Pure: no I/O, no registry, no module-load work.
 */
export function projectViewForms(body: unknown, options: { object?: string } = {}): ViewFormProjection {
  const out: ViewFormProjection = { forms: [], lists: [] };
  if (!body || typeof body !== 'object' || Array.isArray(body)) return out;
  const v = body as Record<string, any>;
  const unreadable = (reason: string, content: unknown): ViewFormProjection => ({
    forms: [],
    lists: out.lists,
    unreadable: { reason, links: namedPublicLinks(content) },
  });
  if (isAggregatedViewContainer(v)) {
    if (v.form !== undefined && v.form !== null && (typeof v.form !== 'object' || Array.isArray(v.form))) {
      return unreadable('the container\'s `form` is not an object', { form: v.form, formViews: v.formViews });
    }
    if (v.formViews !== undefined && v.formViews !== null) {
      if (typeof v.formViews !== 'object' || Array.isArray(v.formViews)) {
        return unreadable('the container\'s `formViews` is not an object', { form: v.form, formViews: v.formViews });
      }
      for (const [key, entry] of Object.entries(v.formViews)) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          return unreadable(`the container's \`formViews.${key}\` is not an object`, { form: v.form, formViews: v.formViews });
        }
      }
    }
    // The object the loaders and the runtime door expand the container under
    // (`deriveViewContainerObject`), so the projected names are the served ones.
    const object = deriveViewContainerObject(v) ?? options.object;
    if (object === undefined) return unreadable('the container names no object', { form: v.form, formViews: v.formViews });
    let expanded: ExpandedViewItem[];
    try {
      expanded = expandViewContainerWithDiagnostics(object, v).items;
    } catch (err) {
      return unreadable(`the container cannot be expanded (${err instanceof Error ? err.message : String(err)})`, { form: v.form, formViews: v.formViews });
    }
    for (const item of expanded) {
      if (item.viewKind !== 'form') {
        out.lists.push(item.name);
        continue;
      }
      const config = (item.config ?? {}) as Record<string, unknown>;
      const carrier: Record<string, unknown> = { ...v, label: item.label };
      // The doors read a container's forms as the items it expands to, so the
      // rungs are asked of the expanded item: the form's own
      // `data.object`, else the object the container expands under.
      out.forms.push(projectedItem(item.name, anonymousFormObjectName({ object: item.object }, config) ?? item.object, config, carrier));
    }
    return out;
  }
  const name = typeof v.name === 'string' && v.name ? v.name : undefined;
  if (v.viewKind === 'form') {
    if (!v.config || typeof v.config !== 'object' || Array.isArray(v.config)) {
      return unreadable('a `viewKind: \'form\'` item carries no `config` object', v);
    }
    if (name === undefined) return unreadable('a `viewKind: \'form\'` item names no `name`', v.config);
    const object = anonymousFormObjectName(v, v.config);
    if (typeof object !== 'string' || !object) return unreadable('a `viewKind: \'form\'` item names no object', v.config);
    out.forms.push(projectedItem(name, object, v.config as Record<string, unknown>, v));
    return out;
  }
  if (name !== undefined) out.lists.push(name);
  return out;
}

/**
 * [ADR-0159 D5] Every `form` item a set of `view` bodies carries, one per name
 * in scan order (the first body that projects a name keeps it): the source
 * half of the `form` read for one package's old shapes. A container comes
 * before the items it expands, so the resolved `object` is the container's.
 */
export function projectedFormsOf(bodies: ReadonlyArray<unknown>): ProjectedFormItem[] {
  const seen = new Set<string>();
  const out: ProjectedFormItem[] = [];
  const ordered = [...bodies].sort((a, b) => Number(!isAggregatedViewContainer(a)) - Number(!isAggregatedViewContainer(b)));
  for (const body of ordered) {
    for (const form of projectViewForms(body).forms) {
      if (seen.has(form.name)) continue;
      seen.add(form.name);
      out.push(form);
    }
  }
  return out;
}

/**
 * Type-safe factory for a standalone {@link FormView} bound to a JSON Schema
 * rather than to an ObjectQL object.
 *
 * Use this for forms that edit **metadata** (e.g. `report.metadata-form.ts`,
 * `dashboard.metadata-form.ts`), **action inputs**, or **flow screens** — anywhere the
 * data shape is described by a Zod-derived JSON Schema instead of an Object
 * field set.
 *
 * Named `defineForm` until ADR-0159 (question 1, ruled A): that name belongs to
 * the `form` metadata type's factory, so this Studio helper is
 * `defineMetadataForm` and its modules are `*.metadata-form.ts`, after the
 * `metadataForms` translation family they feed.
 *
 * The returned FormView is validated at definition time; the runtime form
 * renderer (`@object-ui/plugin-form`) inspects `data.provider === 'schema'`
 * and pulls field metadata from the resolved JSON Schema instead of from
 * ObjectQL.
 *
 * An enum-typed row may carry an inline `options` list, for human labels or a
 * deliberate subset. A row whose members cannot be spelled as option values
 * omits `options` — the control derives the members from that JSON Schema,
 * and their meanings go in `helpText`. An inline option `value` that fails
 * the system-identifier grammar is refused here, at module load, and the
 * refusal names that path as its remedy.
 *
 * @example
 * ```ts
 * export const reportForm = defineMetadataForm({
 *   schemaId: 'report',
 *   type: 'tabbed',
 *   sections: [
 *     { label: 'Basics', columns: 2, fields: [
 *       { field: 'name' },
 *       { field: 'label' },
 *       { field: 'objectName', widget: 'ref:object' },
 *       { field: 'type' },
 *     ]},
 *     { label: 'Columns', fields: [{ field: 'columns', widget: 'master-detail' }] },
 *     { label: 'Advanced', collapsible: true, collapsed: true, fields: [
 *       { field: 'filter', widget: 'filter-builder' },
 *       { field: 'chart', widget: 'chart-config' },
 *     ]},
 *   ],
 * });
 * ```
 */
export function defineMetadataForm(
  config: Omit<z.input<typeof FormViewSchema>, 'data'> & { schemaId: string },
): FormViewParsed {
  const { schemaId, ...rest } = config;
  const parsed = FormViewSchema.safeParse({
    ...rest,
    data: { provider: 'schema', schemaId },
  });
  if (parsed.success) return parsed.data;
  // The refusal stays an `Error` with a stack, so an uncaught module-load throw
  // prints its issues and the remedy, with the author's `defineMetadataForm(...)` call
  // as the first frame. Two traps, both measured on zod 4.6.1: `new z.ZodError`
  // builds a plain object (no `Error` parent, no `stack`), which node prints as
  // `ZodError { name, message: [Getter/Setter] }`; and zod builds every
  // `ZodRealError` with `Error.stackTraceLimit = 0`, capturing a trace only in
  // `parse`, so `parsed.error` or a bare `new z.ZodRealError` carries no frame.
  // The error is built from issues that already carry the remedy, so its
  // lazily computed `message` holds it whenever it is first read.
  const refusal = new z.ZodRealError(withOptionValueDeriveRemedy(parsed.error.issues));
  z.core.util.captureStackTrace(refusal, defineMetadataForm);
  throw refusal;
}

/**
 * Type-safe factory for a metadata type's Studio list layout — the list
 * counterpart of {@link defineMetadataForm}. It binds the columns to the type's JSON
 * Schema (`data.provider === 'schema'`) and validates them against
 * {@link MetadataListViewSchema} at definition time, so a malformed column
 * fails at module load.
 *
 * @example
 * ```ts
 * export const hookList = defineList({
 *   schemaId: 'hook',
 *   columns: [
 *     { field: 'name', label: 'Name' },
 *     { field: 'object', label: 'Object', type: 'list' },
 *     { field: 'events', label: 'Events', type: 'list' },
 *   ],
 * });
 * ```
 */
export function defineList(
  config: Omit<z.input<typeof MetadataListViewSchema>, 'data'> & { schemaId: string },
): MetadataListViewParsed {
  const { schemaId, ...rest } = config;
  const parsed = MetadataListViewSchema.safeParse({
    ...rest,
    data: { provider: 'schema', schemaId },
  });
  if (parsed.success) return parsed.data;
  const refusal = new z.ZodRealError(parsed.error.issues);
  z.core.util.captureStackTrace(refusal, defineList);
  throw refusal;
}

/**
 * [#19678] The remedy {@link defineMetadataForm}'s refusal of an unspellable inline
 * option `value` carries — ruling 乙 (record 5805845085, narrowing ruling
 * 不动 + 声明): the bound stays, an enum-typed row may still list spellable
 * members inline, and the wall names the derive path for a row whose members
 * cannot be spelled.
 *
 * The refusal itself is the option-value grammar message
 * (`SelectOptionValueSchema`, `data/field.zod.ts`), reached through `SelectOptionSchema.value`,
 * which the form face reuses BY REFERENCE (pinned in
 * `form-select-option.test.ts`). That message cannot carry this remedy where it
 * is declared: the same grammar bounds object-field options and picklist
 * items, and "derive the members from the served JSON Schema"
 * is true only on a schema-bound form. `defineMetadataForm` is exactly that door — it
 * stamps `data.provider: 'schema'` on every form it builds — so the remedy is
 * appended here, to the issue that door raises, and nowhere else.
 */
const FORM_OPTION_VALUE_DERIVE_REMEDY =
  'An enum member carrying a hyphen or a capital cannot be a form option '
  + '`value`, which is a lowercase system identifier. When this row edits a spec enum whose '
  + 'members cannot be spelled as option values, omit `options`: the control derives the '
  + 'members from the served JSON Schema, and their meanings go in `helpText`.';

/**
 * The two issue codes the option-value grammar raises on a string: the
 * pattern (`invalid_format`) and the empty-value floor (`too_small`).
 */
const OPTION_VALUE_GRAMMAR_CODES: ReadonlySet<string> = new Set(['invalid_format', 'too_small']);

/** `…options.<index>.value` — an inline option's `value` on a form field row. */
function isInlineOptionValuePath(path: readonly PropertyKey[]): boolean {
  const n = path.length;
  return n >= 3 && path[n - 1] === 'value' && typeof path[n - 2] === 'number' && path[n - 3] === 'options';
}

/**
 * [#19678] Append {@link FORM_OPTION_VALUE_DERIVE_REMEDY} to every grammar
 * refusal of an inline option `value` in a failed `FormViewSchema` parse.
 *
 * A field row is a union (bare field name | row object), so the option's issue
 * usually sits inside an `invalid_union` issue's `errors`, with a path relative
 * to the union's — the walk carries the prefix down so the full path is judged.
 * Nothing is added, removed or re-coded: the verdict and the issue list are the
 * parse's own, and only the matching messages grow the remedy sentence.
 */
function withOptionValueDeriveRemedy(
  issues: readonly z.core.$ZodIssue[],
  at: readonly PropertyKey[] = [],
): z.core.$ZodIssue[] {
  return issues.map((issue) => {
    const path = [...at, ...issue.path];
    // Spread copies keep every field the parse raised; the casts restore the
    // discriminated union the spread widens (`errors` on the no-match and
    // multiple-match variants of `invalid_union` are typed apart).
    if (issue.code === 'invalid_union') {
      return {
        ...issue,
        errors: issue.errors.map((branch) => withOptionValueDeriveRemedy(branch, path)),
      } as z.core.$ZodIssue;
    }
    if (OPTION_VALUE_GRAMMAR_CODES.has(issue.code) && isInlineOptionValuePath(path)) {
      return { ...issue, message: `${issue.message}. ${FORM_OPTION_VALUE_DERIVE_REMEDY}` } as z.core.$ZodIssue;
    }
    return issue;
  });
}

export type View = z.input<typeof ViewSchema>;
/** Post-parse shape of {@link View} — defaults applied, transforms run (ADR-0122). */
export type ViewParsed = z.infer<typeof ViewSchema>;
export type ViewItem = z.input<typeof ViewItemSchema>;
/** Post-parse shape of {@link ViewItem} — defaults applied, transforms run (ADR-0122). */
export type ViewItemParsed = z.infer<typeof ViewItemSchema>;
/** A ViewItem record as it travels the WIRE — the authoring shape plus Studio's round-trip keys (#5074). */
export type ViewItemWire = z.input<typeof ViewItemWireSchema>;
/** Post-parse shape of {@link ViewItemWire} — defaults applied, transforms run (ADR-0122). */
export type ViewItemWireParsed = z.infer<typeof ViewItemWireSchema>;
/**
 * Any persisted `view` metadata body: container | ViewItem record | flattened overlay (#3095) —
 * the union of the INPUT types of the members {@link ViewMetadataSchema}'s union runs, read off
 * {@link VIEW_METADATA_MEMBERS} (the union's member list by construction).
 *
 * [#19871] Deliberately NOT `z.input<typeof ViewMetadataSchema>`. That schema is a `z.preprocess`,
 * whose input type is `unknown`, and its union's members are cast to `z.ZodTypeAny` where the
 * union is built — so every type derived from the schema itself is `unknown`, and this name used to
 * type-check any body at all. `view-metadata-type.test.ts` pins that `unknown` and an undeclared
 * key are refused here, and that a body of each member still type-checks.
 *
 * A static type, not the door's verdict, in both directions: the door accepts bodies this type
 * refuses (the preprocess removes the console's row `id`s, and three members strip undeclared
 * top-level keys), and refuses bodies it admits — the identity precondition, the members'
 * refinements, and a body that mixes keys of different members, because TypeScript checks an
 * object literal's keys against the union as a whole and the container member's keys are all
 * optional. `ViewMetadataSchema` remains the only judge.
 */
export type ViewMetadata = z.input<(typeof VIEW_METADATA_MEMBERS)[ViewMetadataBranch]>;
/**
 * Post-parse shape of {@link ViewMetadata} — defaults applied, transforms run (ADR-0122): the union
 * of the OUTPUT types of the members {@link ViewMetadataSchema}'s union runs, read off
 * {@link VIEW_METADATA_MEMBERS} exactly as {@link ViewMetadata} reads their input types.
 *
 * [#19920] Deliberately NOT `z.infer<typeof ViewMetadataSchema>`, for the reason
 * {@link ViewMetadata} gives: the union's members are cast to `z.ZodTypeAny` where the union is
 * built, so the schema's own output type is `unknown` and this name used to type-check any value.
 * A successful parse returns the output of the one member that accepted the stripped body (the
 * union's `.check()` transforms nothing), so every parse result is a value of this type.
 * `view-metadata-type.test.ts` pins that `unknown` is refused here and that a parsed body of each
 * member type-checks.
 *
 * [#19920] One default is applied by the parse but absent from this type. The flattened list
 * overlay member (`VIEW_METADATA_MEMBERS.listOverlay`) declares `type` without the list shape's
 * `.default('grid')`, so its checks can tell a column-less patch from a full config, and
 * re-applies the default in `.overwrite(applyListOverlayTypeDefault)`. An `.overwrite()` returns
 * the member's own output type, so on that member `type` stays optional here (typed as the list
 * shape's `type` enum), while every body that member parses comes back with `type` set: `'grid'`
 * when the body named none.
 */
export type ViewMetadataParsed = z.infer<(typeof VIEW_METADATA_MEMBERS)[ViewMetadataBranch]>;
export type ViewScope = z.input<typeof ViewScopeSchema>;
export type ViewKind = z.input<typeof ViewKindSchema>;
export type ListView = z.input<typeof ListViewSchema>;
/** Post-parse shape of {@link ListView} — defaults applied, transforms run (ADR-0122). */
export type ListViewParsed = z.infer<typeof ListViewSchema>;
export type FormView = z.input<typeof FormViewSchema>;
/** Post-parse shape of {@link FormView} — defaults applied, transforms run (ADR-0122). */
export type FormViewParsed = z.infer<typeof FormViewSchema>;
export type FormSection = z.input<typeof FormSectionSchema>;
/** Post-parse shape of {@link FormSection} — defaults applied, transforms run (ADR-0122). */
export type FormSectionParsed = z.infer<typeof FormSectionSchema>;
/** Authoring shape of {@link FormSelectOptionSchema} — the object-field option minus `default` (commit c459da6bc). */
export type FormSelectOption = z.input<typeof FormSelectOptionSchema>;
/** Post-parse shape of {@link FormSelectOption} — defaults applied, transforms run (ADR-0122). */
export type FormSelectOptionParsed = z.infer<typeof FormSelectOptionSchema>;
export type ListColumn = z.input<typeof ListColumnSchema>;
/** Post-parse shape of {@link ListColumn} — defaults applied, transforms run (ADR-0122). */
export type ListColumnParsed = z.infer<typeof ListColumnSchema>;
export type MetadataListCellType = z.input<typeof MetadataListCellTypeSchema>;
/** Post-parse shape of {@link MetadataListCellType} (ADR-0122). */
export type MetadataListCellTypeParsed = z.infer<typeof MetadataListCellTypeSchema>;
export type MetadataListColumn = z.input<typeof MetadataListColumnSchema>;
/** Post-parse shape of {@link MetadataListColumn} — defaults applied, transforms run (ADR-0122). */
export type MetadataListColumnParsed = z.infer<typeof MetadataListColumnSchema>;
export type MetadataListView = z.input<typeof MetadataListViewSchema>;
/** Post-parse shape of {@link MetadataListView} — defaults applied, transforms run (ADR-0122). */
export type MetadataListViewParsed = z.infer<typeof MetadataListViewSchema>;
// `FormField` is declared next to FormFieldSchema — it IS that schema's
// annotation, so it cannot be inferred back out of it (#4171).
export type SelectionConfig = z.input<typeof SelectionConfigSchema>;
/** Post-parse shape of {@link SelectionConfig} — defaults applied, transforms run (ADR-0122). */
export type SelectionConfigParsed = z.infer<typeof SelectionConfigSchema>;
export type NavigationConfig = z.input<typeof NavigationConfigSchema>;
/** Post-parse shape of {@link NavigationConfig} — defaults applied, transforms run (ADR-0122). */
export type NavigationConfigParsed = z.infer<typeof NavigationConfigSchema>;
export type PaginationConfig = z.input<typeof PaginationConfigSchema>;
/** Post-parse shape of {@link PaginationConfig} — defaults applied, transforms run (ADR-0122). */
export type PaginationConfigParsed = z.infer<typeof PaginationConfigSchema>;
export type ViewData = z.input<typeof ViewDataSchema>;
/** Post-parse shape of {@link ViewData} — defaults applied, transforms run (ADR-0122). */
export type ViewDataParsed = z.infer<typeof ViewDataSchema>;
// `HttpRequest` is NOT inferred here — it is re-exported from its single
// declaration in `shared/http.zod.ts` next to the schema re-export at the top of
// this file (#4688). Re-adding `= z.infer<typeof HttpRequestSchema>` below would
// re-create the dual-source row this change removed, even though the inferred
// shape is identical.
//
// `HttpMethod` is not declared here either — and is no longer exported from
// `./ui` at all (#4691). It used to be `= z.infer<typeof HttpMethodSchema>`,
// the 5-value UI subset, while `./shared` and `./api` export a DIFFERENT,
// 7-value declaration under that same name. Re-exporting theirs would widen
// this entry's type past what `HttpRequestSchema.method` actually validates, so
// the name was dropped instead; the 5-value type is re-exported as
// `HttpMethodSubset` at the top of this file (`HttpMethodType` until #5832),
// where the full rationale lives.
export type ColumnSummary = z.input<typeof ColumnSummarySchema>;
export type ColumnSummaryConfig = z.input<typeof ColumnSummaryConfigSchema>;
export type ColumnPrefix = z.input<typeof ColumnPrefixSchema>;
/** Post-parse shape of {@link ColumnPrefix} — defaults applied, transforms run (ADR-0122). */
export type ColumnPrefixParsed = z.infer<typeof ColumnPrefixSchema>;
export type RowHeight = z.input<typeof RowHeightSchema>;
export type GroupingConfig = z.input<typeof GroupingConfigSchema>;
/** Post-parse shape of {@link GroupingConfig} — defaults applied, transforms run (ADR-0122). */
export type GroupingConfigParsed = z.infer<typeof GroupingConfigSchema>;
/**
 * Authoring shape of {@link EmptyStateSchema} — no default or transform in its
 * tree, so it has no `EmptyStateParsed` (ADR-0122; pinned isomorphic in
 * `type-alias-convention.pin.test.ts`).
 */
export type EmptyState = z.input<typeof EmptyStateSchema>;
export type GalleryConfig = z.input<typeof GalleryConfigSchema>;
/** Post-parse shape of {@link GalleryConfig} — defaults applied, transforms run (ADR-0122). */
export type GalleryConfigParsed = z.infer<typeof GalleryConfigSchema>;
export type TimelineConfig = z.input<typeof TimelineConfigSchema>;
/** Post-parse shape of {@link TimelineConfig} — defaults applied, transforms run (ADR-0122). */
export type TimelineConfigParsed = z.infer<typeof TimelineConfigSchema>;
export type ListChartConfig = z.input<typeof ListChartConfigSchema>;
/** Post-parse shape of {@link ListChartConfig} — defaults applied, transforms run (ADR-0122). */
export type ListChartConfigParsed = z.infer<typeof ListChartConfigSchema>;
export type ViewSharing = z.input<typeof ViewSharingSchema>;
/** Post-parse shape of {@link ViewSharing} — defaults applied, transforms run (ADR-0122). */
export type ViewSharingParsed = z.infer<typeof ViewSharingSchema>;
export type RowColorConfig = z.input<typeof RowColorConfigSchema>;
export type VisualizationType = z.input<typeof VisualizationTypeSchema>;
export type UserActionsConfig = z.input<typeof UserActionsConfigSchema>;
/** Post-parse shape of {@link UserActionsConfig} — defaults applied, transforms run (ADR-0122). */
export type UserActionsConfigParsed = z.infer<typeof UserActionsConfigSchema>;
export type AppearanceConfig = z.input<typeof AppearanceConfigSchema>;
/** Post-parse shape of {@link AppearanceConfig} — defaults applied, transforms run (ADR-0122). */
export type AppearanceConfigParsed = z.infer<typeof AppearanceConfigSchema>;
export type ViewTab = z.input<typeof ViewTabSchema>;
/** Post-parse shape of {@link ViewTab} — defaults applied, transforms run (ADR-0122). */
export type ViewTabParsed = z.infer<typeof ViewTabSchema>;
export type UserFilterField = z.input<typeof UserFilterFieldSchema>;
export type UserFilters = z.input<typeof UserFiltersSchema>;
/** Post-parse shape of {@link UserFilters} — defaults applied, transforms run (ADR-0122). */
export type UserFiltersParsed = z.infer<typeof UserFiltersSchema>;
export type AddRecordConfig = z.input<typeof AddRecordConfigSchema>;
/** Post-parse shape of {@link AddRecordConfig} — defaults applied, transforms run (ADR-0122). */
export type AddRecordConfigParsed = z.infer<typeof AddRecordConfigSchema>;
export type CalendarConfig = z.input<typeof CalendarConfigSchema>;
export type GanttConfig = z.input<typeof GanttConfigSchema>;
export type GanttQuickFilter = z.input<typeof GanttQuickFilterSchema>;
export type KanbanConfig = z.input<typeof KanbanConfigSchema>;
export type KanbanLaneSummary = z.input<typeof KanbanLaneSummarySchema>;
export type KanbanLaneSummaryParsed = z.infer<typeof KanbanLaneSummarySchema>;
export type ListMapConfig = z.input<typeof ListMapConfigSchema>;
export type NavigationMode = z.input<typeof NavigationModeSchema>;
export type TreeConfig = z.input<typeof TreeConfigSchema>;
export type TimesheetConfig = z.input<typeof TimesheetConfigSchema>;
export type ViewItemName = z.input<typeof ViewItemNameSchema>;
