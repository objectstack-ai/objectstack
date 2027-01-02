// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { FieldSchema, FieldType, InlineGridColumnSchema, SelectOptionSchema, VALUE_DOMAIN_FIELD_TYPES } from './field.zod';
import {
  BASE_FIELD_DISPLAY_WHITELIST,
  CUSTOM_SHARING_MODELS,
  isExtensionFieldName,
  isPlatformObjectSchema,
  type BaseFieldDisplayProperty,
  type BaseFieldOptionDisplayProperty,
} from './field-customization';
import { refuseCompanyDefaultVisibilityWithoutCompany, refuseDetailCompanyMisplaced } from './default-visibility';
import { fieldSchemaAliases, SELECT_OPTION_ALIASES } from './field-key-aliases';
import { ValidationRuleSchema } from './validation.zod';
import { ActionSchema, type ActionParam } from '../ui/action.zod';
import { ObjectListViewSchema } from '../ui/view.zod';

/**
 * API Operations Enum
 */
import { EvaluatedExpressionInputSchema, TemplateExpressionInputSchema } from '../shared/expression.zod';
import { lazySchema } from '../shared/lazy-schema';
import { PUBLIC_AUTH_FEATURE_NAMES, lowerRequiresFeature } from '../kernel/public-auth-features';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { closedObject, strictObject } from '../shared/strict-object';
import { ProtectionSchema } from '../shared/protection.zod';
import { retiredKey } from '../shared/retired-key';
import { retiredValueLoadedAtRest } from '../shared/retired-value-at-rest';
import { OBJECT_OWNERSHIP_BUSINESS_UNIT_RULE_ID } from '../automation/at-rest-tolerance';
import { suggestRename } from '../shared/rename-guess';
import { refuseRecordProtoKey } from '../shared/record-proto-key-guard';
import { NON_BLANK_STRING, bannedKeys } from '../shared/refinement-projection';
import { FIELD_GROUP_KEY_PATTERN } from './field-group-layout';
import { RECORD_PAGE_BUILTIN_TABS, RELATED_LISTS_REMAINDER, isRelatedListsRemainder, relatedListEntryHidden, relatedListEntryName, relatedListNameCovers } from './related-list-entry';
// [#23809] The stage-field option-kind rule, in its own module so the AI
// blueprint object (`ai/solution-blueprint.zod.ts`) runs this same refinement.
import { RELATED_LIST_RECORD_LINK_DESCRIPTION, RelatedListRecordLinkSchema } from './related-list-record-link.zod';
import { refuseStageFieldWithoutKinds } from './stage-field-kinds';
import { refuseDishonestClosedStates } from './closed-states';
import {
  EXTENSION_OWNING_COMPANY_SCHEMA,
  OBJECT_OWNING_COMPANY_SCHEMA,
  refuseCompanyUniqueWithoutCompany,
  refuseDishonestExtensionInheritFrom,
  refuseDishonestInheritFrom,
  refuseOwnOwningCompanyColumn,
} from './owning-company';
import { refuseDishonestSuggestFrom } from './field-suggest-from';
import { refuseDishonestBaseQuantity } from './base-quantity';
import { resultNotAdded } from './extension-result';
import { homeAmountRateFromAmountError, homeAmountRateFromLookupError, homeAmountRateFromOf } from './record-currency-path';
// [#32763] The `icon` leaf, shared with the AI blueprint object.
import { OBJECT_COLOR_SCHEMA, OBJECT_ICON_SCHEMA } from './object-icon';
// [#36366] The action arrangement per scope (pinned, more), shared with the object extension.
import { OBJECT_ACTION_LAYOUT_SCHEMA } from './object-action-layout';
// The masked-on-read declaration (#20141); `warnGenericPasswordFields` reads its
// `password` exemption rather than restating it. No runtime cycle: that module's
// only imports are type-only.
import { isMaskedOnReadFieldType } from './masked-field-types';
// The one-master predicate, shared with the v18 stored-row listing
// (`conversions/refused-shapes.ts`) so the parse and the upgrade's preview
// refuse one set. Public: re-exported from `@objectstack/spec/data`, with the
// field predicate `isControlledByParentMasterField` it counts and the
// resolver `controlledByParentMasterOf` it judges the one master with.
import {
  CONTROLLED_BY_PARENT_MASTER_INVALID,
  controlledByParentMasterRefusal,
  type ControlledByParentMasterIssueParams,
} from './controlled-by-parent-master';
// The ADR-0015 §4.2 binding predicate, shared with `defineStack`'s
// cross-reference pass and the v18 stored-row listing. Internal to the spec.
import { externalBindingDatasourceRefusal } from './external-binding-datasource';
// The one-name-per-action predicate, shared with the v18 stored-row listing.
// Internal to the spec.
import { duplicateActionNames } from './duplicate-action-names';
import { FieldNameKeySchema } from './field-name-key';
// The read-only AI exposure refusal (`enable.aiReadable`). Public, with its one
// reading `isAiReadExposed`: re-exported from `@objectstack/spec/data`.
import { aiReadExposureRefusal } from './ai-read-exposure';
// The object's default row scope (the RLS policy shape without `object`) and the
// roster object's declarative membership keys. No cycle: `security/rls.zod`
// imports only zod, `shared/` and the resolver contract's constants.
import { DefaultRowScopeSchema, MembershipKeysSchema } from '../security/rls.zod';
// [ADR-0154 D10] The registry's injected-column plan, read by the
// `lifecycle.seal.chainField` refusal. It imports nothing from here:
// `isTenancyDisabled`, the one name both read, is in the zod-free
// `./tenancy-disabled`.
import { resolveInjectedSystemColumns } from './injected-system-columns';
// [ADR-0154 D10] The injected columns' definitions, so a chain column the
// registry injects is judged by its type as a declared one is.
import { injectedSystemColumnDefs } from './injected-system-column-provenance';
// [ruling 7000907189 point 1] Change Owner's structural test, read by the
// `userActions.transfer` refusal.
import { transferCascadeIneligibilityReason, transferIneligibilityReason } from './user-action-transfer';
import { LEGACY_API_METHODS, type LegacyApiMethod } from './api-operation-vocabulary';
import { MANAGED_BY_WRITE_LOCKED_BUCKETS, resolveCrudAffordances } from './crud-affordances';
import {
  BOOLEAN_VALUE_TYPES,
  CALENDAR_DATE_TYPES,
  INSTANT_TYPES,
  NUMERIC_VALUE_TYPES,
  STRUCTURED_JSON_TYPES,
  isMultiValueField,
} from './field-value.zod';
export const ApiMethod = z.enum([
  'get', 'list',                // Read
  'create', 'update', 'delete', // Write
  'bulk',                       // Batch operations
]);
export type ApiMethod = z.input<typeof ApiMethod>;

/**
 * Tombstones for the retired legacy values — same doctrine as
 * `CAPABILITIES_RETIRED_KEY_GUIDANCE` below: the strip warning must carry the
 * FROM → TO prescription, because it is the one channel a consumer whose
 * metadata still declares a legacy value is guaranteed to hit.
 */
export const LEGACY_API_METHOD_GUIDANCE: Record<LegacyApiMethod, string> = {
  upsert: "declare ['create','update'] — `upsert` derives from create ∧ update",
  aggregate: "declare ['list'] — `aggregate` derives from list",
  history: "declare ['get'] with `enable.trackHistory: true` — `history` derives from get ∧ trackHistory",
  search: "declare ['list'] (with `searchable` not false) — `search` derives from list ∧ searchable",
  restore: "declare ['delete'] — `restore` derives from delete: it is the recycle bin's restore door (ADR-0148), served on a business object only, because a platform object (`sys_`, `cloud_`, `ai_`) has no bin",
  purge: "declare ['delete'] — `purge` derives from delete: it is the recycle bin's purge door (ADR-0148), served on a business object only, because a platform object (`sys_`, `cloud_`, `ai_`) has no bin",
  import: "declare ['create'] and/or ['update'] — `import` derives from create ∨ update (writeMode-precise at the gate)",
  export: "declare ['list'] — `export` derives from list",
};

// [#40029] The effective operation vocabulary and the retired values, declared in
// the zod-free `./api-operation-vocabulary`, so a browser reads the derivation
// (`./api-derivation`) without the object schema.
export { API_OPERATION_ORDER, LEGACY_API_METHODS, type ApiOperation, type LegacyApiMethod } from './api-operation-vocabulary';

// [#42813] In a module of its own, so the permission schemas, which read only this
// schema from here, do not carry the object schema graph with them.
export { ApiOperationSchema } from './api-operation.zod';

const LEGACY_API_METHOD_SET: ReadonlySet<string> = new Set(LEGACY_API_METHODS);

/** Distinct legacy combinations already warned about (bounded; parse is hot). */
const warnedLegacyApiMethods = new Set<string>();

/**
 * Strip retired legacy values from an `apiMethods` whitelist before enum
 * validation (#3543). Non-arrays pass through untouched (the schema reports
 * them). Emits a single warning per distinct legacy combination — parse runs
 * on hot paths and carries no object-name context; the registration-time
 * diagnostic in objectql `registry.ts` adds the per-object view.
 *
 * The one behavioral cliff is called out loudly: a whitelist that becomes
 * EMPTY after stripping is `[]` = deny-all under the three-state contract,
 * so a pure-legacy whitelist (e.g. `['upsert']`) now closes the object's API
 * entirely instead of widening it.
 */
export function stripLegacyApiMethods(
  raw: unknown,
  opts?: { warn?: (msg: string) => void },
): unknown {
  if (!Array.isArray(raw)) return raw;
  const legacy = [...new Set(raw.filter(
    (v): v is LegacyApiMethod => typeof v === 'string' && LEGACY_API_METHOD_SET.has(v),
  ))];
  if (legacy.length === 0) return raw;
  const kept = raw.filter((v) => !(typeof v === 'string' && LEGACY_API_METHOD_SET.has(v)));
  const key = `${[...legacy].sort().join(',')}${kept.length === 0 ? '|deny-all' : ''}`;
  if (!warnedLegacyApiMethods.has(key)) {
    warnedLegacyApiMethods.add(key);
    const warn = opts?.warn ?? ((msg: string) => console.warn(msg));
    warn(
      `[spec] enable.apiMethods declares retired legacy value(s) [${legacy.join(', ')}] — ` +
        `the ApiMethod enum is the six primitives get/list/create/update/delete/bulk. ` +
        `Legacy values are stripped at parse; their semantics are DERIVED from the primitives:\n` +
        legacy.map((v) => `  • \`${v}\`: ${LEGACY_API_METHOD_GUIDANCE[v]}`).join('\n') +
        (kept.length === 0
          ? `\n  ⚠ After stripping, this whitelist is EMPTY — \`[]\` means DENY-ALL (fully closed ` +
            `API). Declare the underlying primitives if the object should stay reachable.`
          : '') +
        `\nCodemod: node scripts/codemod/apimethods-legacy-to-primitives.mjs`,
    );
  }
  return kept;
}

/**
 * Where a retired key that promised history sends the author for FIELD
 * history — the `enable.trash` and `versioning` tombstones share it, so the
 * two prescriptions cannot drift apart. It states the model
 * `resolveFieldHistory` (`field-history-default.ts`) enforces: values show by
 * default except for the `FIELD_HISTORY_DEFAULT_OFF_TYPES` (media and
 * structured JSON), which opt in with `fieldHistory: true`; the object's off
 * switch is `enable.fieldHistory: false`, a field's is its own
 * `fieldHistory: false`. ⛔ Never `trackHistory` here: on a field it
 * only opts a media or structured-JSON type in, and `false` is not an off
 * switch; on the object it opens the history ledger, not the values.
 */
const FIELD_HISTORY_PRESCRIPTION =
  'Field history is on by default: a changed field\'s old → new values show on the record ' +
  'activity timeline, except a media or structured-JSON field, which opts in with ' +
  '`fieldHistory: true`. `enable.fieldHistory: false` turns them off for the object, and a ' +
  'field opts out with its own `fieldHistory: false`.';

/**
 * Tombstones for RETIRED capability flags — same doctrine as the tenancy
 * block and the top-level `UNKNOWN_KEY_GUIDANCE` map below: a retired
 * key's rejection must carry the upgrade prescription, because the parse
 * error is the one channel every consumer bumping `@objectstack/spec` is
 * guaranteed to hit. Removed in the 16.x line (#2377, ADR-0049
 * enforce-or-remove).
 */
const CAPABILITIES_RETIRED_KEY_GUIDANCE: Record<string, string> = {
  trash:
    '`enable.trash` was removed from @objectstack/spec in the 16.x line (' +
    'ADR-0049) — it never had a runtime consumer: every delete was then a hard ' +
    'delete, and a default-true flag promising a recycle bin was a false ' +
    'affordance (authors wrote `trash: false` believing they were opting out of a ' +
    'soft-delete that never ran). Delete the key. The recycle bin that shipped ' +
    'later (ADR-0148) has no flag: it takes every by-id delete of a business ' +
    'object, and none of a platform object (`sys_`, `cloud_`, `ai_`), whose ' +
    'deletes stay permanent. ' + FIELD_HISTORY_PRESCRIPTION + ' For retention, ' +
    'a `lifecycle` policy. ' +
    'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.',
  mru:
    '`enable.mru` was removed from @objectstack/spec in the 16.x line (' +
    'ADR-0049) — Most-Recently-Used tracking was never implemented; no reader ' +
    'existed, so the flag changed nothing. Delete the key. If MRU tracking is ' +
    'built it returns as a live enforced flag (ADR-0049 prune-or-build). ' +
    'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.',
};

/**
 * The standing history sentence for the `enable` block, emitted LAST on every
 * rejection — the shared template's `history` slot.
 *
 * ## Why the slot, and why the fold waited for it (#6805)
 *
 * This block was the LAST hand-written `unrecognized_keys` map in this file.
 * #6619 folded its sibling `strictTenancyError` into the shared `strictObject`
 * template and left this one out for a reason it stated precisely: the map
 * emitted NO trailing sentence while `strictUnknownKeyError` appends its
 * `history` unconditionally (`${message} ${history}`). Measured again at #6805,
 * that is a statement about the TEXT and not about the template — `enable` has
 * a real history, it had simply never been written down. Writing it is the
 * whole of what the fold needed.
 *
 * The reading of the slot is #6619's, unchanged: what it encodes is *position*
 * — the one standing sentence that follows both fix channels (#5955 / #6416) —
 * so the surface decides what belongs there, and background is as legitimate as
 * literal history.
 *
 * The rejection itself is unchanged in kind: an unknown key — a retired
 * `trash`/`mru` or a typo like `feedEnabled` — is a loud, *fixable* parse error
 * instead of a silent strip (#1535), a retired key's error carries its upgrade
 * prescription, and every other issue code defers to zod's default. What the
 * fold changes is the *other* key: `searchible` now resolves to `searchable`
 * through the template's rename channel instead of being told only that it "is
 * not an `enable` capability flag", which named the problem and never the fix.
 * And it is what puts this table under `alias-integrity.test.ts`, which no
 * hand-rolled map has ever been judged by.
 *
 * ⚠️ `scripts/strictness-ledger.test.ts` used the `ObjectCapabilities` site
 * below as its `z.object(…).strict()` fixture. #6805 moved it to
 * `PerOperationRequiredPermissionsSchema` in this same file rather than
 * deleting the assertion, exactly as that test's own note instructs.
 */
/**
 * [ruling A on the read half of #32442] `enable.aiReadable` is READ-ONLY, and
 * has no write arm: an agent writes to a system object only through an action
 * the object declares with `ai.exposed` (ADR-0011). These are the names an
 * author reaches for when they want the write arm, or when they carry an
 * action's `ai.exposed` over to the object; each is refused with that
 * prescription rather than renamed, because none of them means what
 * `aiReadable` means. Declared above `ObjectCapabilities` for the order reason
 * its docblock gives.
 */
const AI_READ_EXPOSURE_WRITE_ARM =
  'AI exposure of an object is read-only: `enable.aiReadable: true`, on a system (`sys_`) object, opens '
  + 'its records to the AI read tools (query, get one, aggregate, describe, list) and never to a write. '
  + 'An agent writes only through an action the object declares with `ai: { exposed: true, description }` '
  + '(ADR-0011), which carries its own permissions and confirmation.';

const CAPABILITIES_AI_WRITE_ARM_GUIDANCE: Record<string, string> = {
  aiExposed: AI_READ_EXPOSURE_WRITE_ARM,
  aiWritable: AI_READ_EXPOSURE_WRITE_ARM,
  aiWrite: AI_READ_EXPOSURE_WRITE_ARM,
  aiEditable: AI_READ_EXPOSURE_WRITE_ARM,
  ai: AI_READ_EXPOSURE_WRITE_ARM,
};

const CAPABILITIES_HISTORY =
  'Until this shape was closed an unknown flag was dropped without a word — the object '
  + 'shipped as if the author had never written it; `enable` is a closed vocabulary '
  + 'in which every flag carries an enforcement contract.';

/**
 * Capability Flags
 * Defines what system features are enabled for this object.
 *
 * Modeled on industry standards (Salesforce "Allow Activities"/"Track Field
 * History"/"Enable Feed Tracking", Dataverse table options). Each flag has a
 * defined enforcement contract (#2707); a flag with no runtime consumer is a
 * bug, not a reservation — see `@objectstack/spec/liveness/object.json`.
 *
 * Opt-out flags (`feeds`, `activities`, `clone`, `searchable`, `apiEnabled`)
 * default to `true`: absent block/flag = enabled, and consumers gate on
 * explicit `false` only. Opt-in flags (`trackHistory`, `files`,
 * `approvalsVisibleToReaders`) default to `false`.
 *
 * `.strict()`: unknown keys (incl. the retired `trash` / `mru`, #2377) are
 * rejected with guidance, not stripped (#1535).
 *
 * Closed with the shared `strictObject` template since #6805 — see
 * {@link CAPABILITIES_HISTORY} for why the fold waited on one sentence, and
 * what changes (and does not) about the message.
 *
 * ⚠️ ORDER IS LOAD-BEARING here for the same reason it is at
 * `ObjectSchemaBase` (#5593, ~1000 lines below): `strictObject` evaluates its
 * options object at CONSTRUCTION — that is what lets `alias-integrity.test.ts`
 * judge the table against the real `.shape` — so both
 * `CAPABILITIES_RETIRED_KEY_GUIDANCE` and `CAPABILITIES_HISTORY` must be
 * declared ABOVE this site. Moving either below it reintroduces the temporal
 * dead zone as a module-init crash under `OS_EAGER_SCHEMAS=1` (how
 * `build-schemas.ts` runs), which the test suite does not reach because tests
 * import lazily.
 *
 * @example
 * {
 *   trackHistory: true,
 *   searchable: true,
 *   apiEnabled: true,
 *   activities: false
 * }
 */
export const ObjectCapabilities = strictObject({
  surface: '`enable`',
  history: CAPABILITIES_HISTORY,
  aliases: { aiRead: 'aiReadable', aiReadEnabled: 'aiReadable', aiReadExposed: 'aiReadable', mcpReadable: 'aiReadable' },
  guidance: { ...CAPABILITIES_RETIRED_KEY_GUIDANCE, ...CAPABILITIES_AI_WRITE_ARM_GUIDANCE },
}, {
  /**
   * History tracking (Audit Trail) master switch — opt-in.
   *
   * Contract: `true` surfaces the record's field changes (audit-trail UI) in
   * the console. On the synthesized record page they join the record's one
   * timeline stream, beside its discussion and activity, under the stream's
   * Changes filter; that page has no separate History tab. A page an author
   * assigns is drawn as authored: a `record:history` or `record:activity`
   * block placed there shows the record's field changes from its own activity
   * (`sys_activity`), and neither reads this flag. Whether the activity
   * stream shows a changed field's old → new values is not this flag's
   * question: it is {@link fieldHistory}'s, and the field's own
   * `trackHistory` (ADR-0052 §5b, #36290). Audit *capture* into `sys_audit_log` is
   * a compliance ledger and stays on regardless of this flag; retention is
   * governed by data lifecycle (ADR-0057), not by hiding the UI.
   *
   * [#48394] `true` also offers the `history` operation to every reader of a
   * record of the object who may read the activity stream: its changes as far
   * back as the ledger is kept online, field by field as that reader may read
   * them (`GET /data/{object}/{id}/history`, `RecordHistoryResponseSchema`),
   * with no right to the ledger itself. {@link activities} does not turn that
   * read off. An object the platform ships does not offer it.
   */
  trackHistory: z.boolean().default(false).describe('Show the record\'s field changes (audit-trail UI): on the default record page they join the record\'s one timeline stream, under its Changes filter. On an authored page, a record:history or record:activity block shows the record\'s field changes from its own activity, and neither reads this flag. Whether the activity stream shows a changed field\'s old → new values is enable.fieldHistory\'s question, not this flag\'s; audit capture itself is always on for compliance. true also lets everyone who can read a record and the activity stream read that record\'s whole history by API (GET /data/{object}/{id}/history), including changes older than the activity stream keeps and made before the flag was set, each field as that reader may read it; activities: false does not turn that off. To keep changes from members, leave trackHistory off'),

  /**
   * Field-change values on the record's activity stream — on unless turned off
   * (#36290, ruling 7076513167, reversing ADR-0052 §5b.1's opt-in default).
   *
   * Absent: every changed field's old → new values show on the record's
   * activity stream (`sys_activity`); a field turns its own off with its
   * own `fieldHistory: false`. `false`: off for the object — a change names
   * its fields, never their values, whatever a field says. Deliberately no `.default()`: a parsed body
   * that materialized a default would persist it into every built artifact
   * and stored definition, where it could not be told from an authored value.
   *
   * Independent of {@link trackHistory}, which keeps its meaning (the ledger
   * view on the record page and the derived `history` API verb): an object
   * writing `trackHistory: false` alone shows values. Who reads a value is the
   * field's read rule, per reader; a credential field never shows one.
   */
  fieldHistory: z.boolean().optional().describe('Field-change values on the record activity stream. Absent: each changed field\'s old → new values show (a field opts out with its own fieldHistory: false). false: off for this object, a change names its fields only, whatever a field says. Independent of trackHistory, which does not turn values off. Who reads a value is the field\'s read rule; a credential field never shows one'),

  /** Enable global search indexing */
  searchable: z.boolean().default(true).describe('Index records for global search'),

  /** Enable REST/MCP API access */
  apiEnabled: z.boolean().default(true).describe('Expose object via automatic APIs'),

  /**
   * API Supported Operations
   * Granular control over API exposure — a whitelist over the SIX PRIMITIVES
   * (#3391/#3543): `undefined` = unrestricted, `[]` = deny-all, a subset = the
   * derived closure (see `api-derivation.ts`). Retired legacy values are
   * stripped at parse by {@link stripLegacyApiMethods} (permanent tolerance
   * for stored metadata); the cast below keeps the AUTHORING type at the six
   * primitives so TS authors get the compile-time migration signal instead of
   * the `unknown` input a raw `z.preprocess` would infer.
   */
  apiMethods: (z.preprocess((raw) => stripLegacyApiMethods(raw), z.array(ApiMethod))
    .optional() as unknown as z.ZodOptional<z.ZodType<ApiMethod[], ApiMethod[]>>)
    .describe('Whitelist of allowed API operations (six primitives; undefined = all, [] = none)'),

  /**
   * Per-object, READ-ONLY AI exposure of a system object — opt-in, absent by
   * default (ruling A on the read half of #32442). The read counterpart of an
   * action's `ai.exposed` (ADR-0011), declared by the system object's own
   * author.
   *
   * Contract: the AI read tools (query, get one, aggregate, describe, list)
   * refuse every `sys_*` object by name, fail closed; `true` lets them reach
   * this one, with every gate after admission unchanged — the caller's
   * permissions, row-level security, field masking and this block's API
   * exposure. It never opens a write: a write stays on the object's actions,
   * each opened by its own `ai.exposed`. No deployment switch opens a system
   * object instead of this declaration.
   *
   * Refused at parse ({@link aiReadExposureRefusal}, `ai-read-exposure.ts`,
   * judged in `ObjectSchema`'s refinement): on any object that is not a
   * `sys_*` object, where the AI read tools already read records as the
   * caller and the key would change nothing; and on the stored-metadata family
   * (`STORED_METADATA_BODY_OBJECTS`), judged before the key is read, which no
   * declaration opens. The one reading is {@link isAiReadExposed}.
   */
  aiReadable: z.boolean().optional().describe('Read-only AI exposure of a system (sys_) object, opt-in: true lets the AI read tools (query, get one, aggregate, describe, list) reach its records, under the caller\'s permissions and row-level security as before. Never opens a write: writes stay on actions declared with ai.exposed. Refused on any object whose name does not start with sys_, and on the stored-metadata family (sys_metadata, sys_metadata_history)'),

  /**
   * Generic Attachments panel (Salesforce "Notes & Attachments" parity) —
   * opt-in.
   *
   * Contract (#2727): `true` surfaces the record Attachments panel in the
   * console (upload/list/download/delete over `sys_attachment` join rows)
   * and permits `sys_attachment` rows to target this object; anything else
   * rejects new attachments server-side (403 FILES_DISABLED, enforced at
   * the engine hook seam by plugin-audit — opt-in means explicit).
   * `Field.file` / `Field.image` column attachments are independent of
   * this flag.
   */
  files: z.boolean().default(false).describe('Generic record Attachments panel (sys_attachment). Opt-in: true surfaces the panel and permits attachments to target this object; otherwise any write that makes an attachment target it is rejected (403 FILES_DISABLED) — a create and an update that re-points an existing attachment alike. Field.file/Field.image are independent'),

  /**
   * Social collaboration (Comments, Mentions, Feeds) — opt-out.
   *
   * Contract: default on. An explicit `false` hides the record feed UI and
   * rejects new `sys_comment` rows targeting this object (403
   * FEEDS_DISABLED, enforced at the engine hook seam by plugin-audit).
   */
  feeds: z.boolean().default(true).describe('Record comments/collaboration feed. Default on; explicit false hides the feed UI and rejects any write that makes a comment target this object (403 FEEDS_DISABLED) — a new comment and an update that re-threads an existing one alike'),

  /**
   * Activity timeline (sys_activity mirror of create/update/delete) — opt-out.
   *
   * Contract: default on. An explicit `false` stops plugin-audit from
   * mirroring this object's CRUD into `sys_activity` (the record timeline)
   * and hides the timeline merge in the console. The off-switch is also the
   * per-object lever for activity-row growth (ADR-0057).
   */
  activities: z.boolean().default(true).describe('Record activity timeline (sys_activity mirror of CRUD). Default on; explicit false stops mirroring and hides the timeline. It does not hide the record\'s history: with trackHistory: true, readers of a record still get its changes by API (GET /data/{object}/{id}/history)'),

  /** Allow cloning records */
  clone: z.boolean().default(true).describe('Allow record deep cloning'),

  /**
   * Record-reader approval visibility — opt-in, default OFF (#8652).
   *
   * Contract: `true` lets a caller who can READ a record of this object see
   * that record's approval requests and their full action history, READ-ONLY.
   * Readability is the object's own CRUD, sharing and RLS, asked as the
   * caller; no new permission is granted. It holds on the approvals API and on
   * the generic data API alike (`sys_approval_request`, `sys_approval_action`
   * and `sys_approval_approver` answer by one visibility rule), and only on a
   * read that names the record — the inbox is not widened. No approval action
   * is offered: approve, reject, reassign, recall and comment keep authorizing
   * on the pending approver slate, the submitter, or administrator override.
   * What becomes visible: the request row (with its snapshot of the record at
   * submission) and each action's actor, decision, time, comment text and
   * attachments.
   *
   * Read by `@objectstack/plugin-approvals` on every such read, from the
   * object's live registered definition: an object registered or edited after
   * boot takes effect, and removing the flag turns the tier off, with no
   * restart. A host that builds the plugin itself may also name objects in
   * `ApprovalsPluginOptions.recordReaderVisibleObjects`; either source turns
   * the tier on for an object.
   */
  approvalsVisibleToReaders: z.boolean().default(false).describe('Opt-in: true lets a caller who can read a record of this object see that record\'s approval requests and full action history (comments and attachments included), read-only, on the approvals API and the generic data API alike, on a read that names the record. No approval action is offered. Default false: only the request\'s participants (submitter, approvers, past actors) and administrators see it'),
});

/**
 * Schema for database indexes.
 *
 * The declaration surface is exactly what the driver materializes:
 * `name` / `fields` / `unique` (ADR-0120 scope). Nothing else — see the
 * retirement note below.
 *
 * @example
 * {
 *   name: "idx_account_name",
 *   fields: ["name"],
 *   unique: true
 * }
 *
 * ## `type` / `partial` were RETIRED at protocol 17 (#5248, #4943, ADR-0049)
 *
 * Both were authorable and had **zero** DDL consumers.
 * `SqlDriver.syncDeclaredIndexes` builds every declared index through knex's
 * `table.unique(fields, { indexName })` / `table.index(fields, name)`, and the
 * differ's `DeclaredIndexInput` (`driver-sql/src/schema-drift.ts`) carries
 * `name` / `fields` / `unique` / `nullSafeColumns` — neither key ever reached
 * a `CREATE INDEX`. `type` was the louder of the two because it also carried
 * `.default('btree')`, so it appeared in *every* parse output: a knob that had
 * never influenced a single statement, rendered as live configuration. That is
 * the exact shape ADR-0078 (no-silently-inert-metadata) and ADR-0049
 * (enforce-or-remove) exist to delete.
 *
 * The maintainer chose **remove** over **enforce** (2026-08-06, #5248):
 * enforcing would mean per-dialect algorithm mapping (`gin`/`gist` Postgres-only,
 * `fulltext` MySQL-only), raw-SQL `CREATE INDEX … WHERE` (MySQL has no partial
 * index at all), and a redesign of how `isSyncReproducibleIndex` excludes
 * partial indexes from incremental sync — real design cost for a capability
 * nothing has asked for. If a genuine need appears, it comes back enforce-first.
 *
 * Replacements: an index **method** is the driver/dialect's choice, not a
 * declaration-surface concern. A **partial** index is built at the database
 * layer (a runtime migration issuing `CREATE UNIQUE INDEX … WHERE`, the way
 * `metadata-protocol`'s `ensureOverlayIndex` does for `sys_metadata`); drift
 * detection's exemption for DB-authored partial indexes is unaffected —
 * `isSyncReproducibleIndex` reads a boolean parsed out of the database's OWN
 * DDL (`parseIndexDdl`), which never had anything to do with this string.
 *
 * ⚠️ The tombstones sit at the BOTTOM of the shape deliberately (#5606): the
 * docs renderer prints only the first `INLINE_KEY_LIMIT` keys of an inline
 * shape and has no `z.never()` branch, so a tombstone high in the shape prints
 * as `any` and reads as a free-form slot.
 *
 * ## Closed at #4001 批 20 site 14 — the batch's held site, after its producer converged
 *
 * This shape was 批 20's ONE deliberately-open site. The console's embedded
 * index editor (`objectui` → `metadata-admin/EmbeddedItemEditor.tsx`,
 * `FALLBACK_SCHEMAS.index`) ships its own hand-copied JSON-Schema for this
 * shape — the framework publishes none, because `index` is an embedded-only
 * sub-type with no metadata type of its own — and that copy had drifted: it
 * offered **`where`** for the partial predicate and **`brin`** in the
 * algorithm enum, spliced its form output into `object.indexes[]`, and PUT
 * the WHOLE object. Closing the shape while those controls rendered would
 * have turned an admin's clean save into a 422 on a control the console
 * itself drew (the #5114 class), so the strip was held until the producer
 * was fixed (contract-first: the drift was in the copy, not here).
 *
 * objectui#4772 (#5247's fix) deleted both drifted controls — the fallback
 * now offers exactly `name` / `fields` / `unique`, converged to this schema —
 * so the hold's evidence is spent and the shape is `strictObject` like its
 * thirteen siblings. `where` keeps a curated `guidance` entry rather than a
 * rename suggestion: the predicate never reached any DDL under EITHER
 * spelling (`syncDeclaredIndexes` consumes `name`/`fields`/`unique` only),
 * and the replacement is a database-layer migration, not another key — a
 * rename onto the retired `partial` tombstone would be the campaign's
 * finding 7 (a suggestion pointing into a second rejection).
 */
/**
 * The refusal of a bare `unique: true` on a DECLARED INDEX (ADR-0120 D1 / D5a,
 * retired at protocol 18 per D7).
 *
 * Bare `true` was the one spelling on this key whose scope was encoded by
 * POSITION: on a declared index it set neither driver flag and materialized
 * over exactly `fields` — installation-wide — while reading like "unique per
 * organization" to anyone who knew the field-level meaning (the #4986 trap).
 * 17.x warned (lint `unique/unscoped-declared-index`); protocol 18 refuses it,
 * so the scope is always STATED. Field-level `unique: true` is untouched — it
 * has one documented meaning there and stays valid (D1).
 *
 * Stored and built metadata never meets this refusal: the protocol-18 ADR-0087
 * conversion `declared-index-unique-scope` rewrites a declared index's bare
 * `true` to `'global'` — byte-identical physical index, zero drift — on every
 * data-at-rest seam (`applyConversionsToStoredItem`, the artifact door inside
 * its declared-floor window, `os migrate meta`). It is retired from the
 * authoring funnel, so a live author is refused here and taught the explicit
 * spelling instead of being converted silently.
 *
 * ⛔ Runtime text — no tracker numbers (`check:doc-authoring`).
 */
const DECLARED_INDEX_BARE_TRUE_RETIRED =
  '`indexes[].unique: true` was retired at protocol 18 (ADR-0120 D1) — on a declared index '
  + 'bare `true` never stated a scope: it built the index over exactly `fields`, one holder '
  + 'across the whole installation, while reading like "unique per organization". State the '
  + "scope: `unique: 'global'` (installation-wide — the exact index bare `true` built, so "
  + "nothing on disk changes) or `unique: 'organization'` (one holder per organization — the "
  + 'driver prepends the NULL-safe organization key part to `fields` at registration). '
  + 'Field-level `unique: true` is unaffected. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * Prescriptive rejection for a mis-spelled `unique` scope **on a DECLARED
 * INDEX** — the sibling of `field.zod.ts`'s `uniqueScopeError`, and the reason
 * the two are not one map.
 *
 * Same near-miss table, same `invalid_union` channel. The two surfaces differ
 * on exactly one member, and it is the one an author acts on: **bare `true`.**
 * At field level `true` resolves per-organization, so naming `'organization'`
 * "the explicit spelling of true" is a true and useful hint. On this surface
 * `true` used to set neither driver flag and materialize over exactly
 * `fields` — i.e. `'global'` is what it spelled — and since protocol 18 it is
 * REFUSED here with {@link DECLARED_INDEX_BARE_TRUE_RETIRED}, which names both
 * replacements and which one keeps the index it built. Telling an author who
 * had just been refused on this key to write `'organization'` for what they
 * already had would ask the driver to prepend the NULL-safe organization key
 * part at registration — a materialization change, silently, on an index that
 * may already exist on deployed databases: the unannounced index
 * reinterpretation the #8323 ruling (maintainer, 2026-08-13) rejects.
 *
 * ⛔ The accepted set is `UniqueScopeSchema`'s MINUS bare `true`, and nothing
 * else may differ — `unique-scope-message.test.ts` pins both surfaces against
 * one value table whose only split row is `true`, so a member added or dropped
 * on either side fails there rather than diverging quietly.
 *
 * Declared before `IndexSchema` because `OS_EAGER_SCHEMAS=1` evaluates the
 * factory at module load (TDZ) — same constraint as the field-surface map.
 */
const declaredIndexUniqueScopeError: z.core.$ZodErrorMap = (issue) => {
  if (issue.code !== 'invalid_union') return undefined;
  const input = (issue as { input?: unknown }).input;
  if (input === true) return DECLARED_INDEX_BARE_TRUE_RETIRED;
  const spelled = typeof input === 'string' ? `'${input}'` : String(input);
  const nearMiss =
    input === 'tenant' || input === 'org'
      ? ` ${spelled} is not accepted and is not an alias — the per-organization scope is spelled 'organization' (ADR-0120: "tenant" is overloaded across deployment topologies, and the platform spells the word out).`
      : '';
  return (
    `Invalid unique scope ${spelled}. Allowed: false, 'organization' ` +
    `(one holder per organization — the driver prepends the NULL-safe ` +
    `organization key part to \`fields\` at registration), 'company' ` +
    `(one holder per company, by the company the record itself names), or 'global' ` +
    `(one holder across the whole installation — materialized over exactly ` +
    `\`fields\`). Bare true is not accepted on a declared index: state the ` +
    `scope.${nearMiss}`
  );
};

/**
 * `UniqueScopeSchema`'s declared-index twin: the same vocabulary minus bare
 * `true` (retired at protocol 18 — see {@link DECLARED_INDEX_BARE_TRUE_RETIRED}),
 * refused in the index surface's own words. See `declaredIndexUniqueScopeError`
 * above for why the message cannot be shared, and `field.zod.ts`'s
 * `UniqueScopeSchema` for the scope vocabulary itself (ADR-0120 D1) — the
 * member list is written out deliberately and pinned against the field's,
 * never re-derived.
 *
 * `false` stays a member: "not unique" states no scope and needs none, and it
 * is the key's default.
 */
const DeclaredIndexUniqueScopeSchema = lazySchema(() =>
  z.union([z.literal(false), z.literal('global'), z.literal('organization'), z.literal('company')], {
    error: declaredIndexUniqueScopeError,
  }),
);

export const IndexSchema = lazySchema(() => strictObject({
  surface: 'this index',
  history:
    'Until this site was closed (held back until the console\'s drifted index ' +
    'editor converged), an unknown key here was dropped ' +
    'silently: the index still parsed and registered, minus whatever the author ' +
    'believed the key did.',
  guidance: {
    where:
      '`where` has never been an index key in this protocol — it was the console ' +
      "fallback editor's drifted spelling for a partial-index predicate (since " +
      'removed), and no driver ever emitted a predicate under either ' +
      'spelling. Delete the key. A partial index is built at the database layer, not ' +
      'the declaration surface: issue `CREATE [UNIQUE] INDEX … WHERE <predicate>` from ' +
      "a runtime migration (what `metadata-protocol`'s `ensureOverlayIndex` already " +
      'does for `sys_metadata`).',
  },
}, {
  name: z.string().optional().describe('Index name (auto-generated if not provided)').meta({ title: 'Name' }),
  fields: z.array(z.string()).describe('Fields included in the index').meta({ title: 'Fields' }),
  // Unique scope on a DECLARED index (ADR-0120 D1, amending #3696):
  //
  //   - `'global'` — the VERBATIM contract: materialized over exactly the
  //     columns listed in `fields`, no organization column injected. Correct
  //     for genuinely installation-wide reservations (a DNS hostname, a
  //     reserved slug, an external provider id, every engine dedup key).
  //   - `'organization'` — one holder per organization: the driver prepends
  //     the organization key part to the listed columns at REGISTRATION,
  //     where tenancy is known (authoring-time inference is impossible —
  //     `organization_id` is kernel-injected, not authored). The key part is
  //     NULL-safe — `COALESCE(organization_id, '__global__')` (ADR-0120 D3,
  //     #5030): NULL-organization rows form one platform bucket instead of
  //     escaping the constraint under SQL's NULL-distinct semantics.
  //     Materialization lands with #5030's driver PR. On an object with no
  //     organization column it degrades to the listed columns alone,
  //     mirroring field-level behavior.
  //   - `'company'` — one holder per company, by the company the record names
  //     (`owning_company_id`): the driver prepends the organization key part
  //     and `COALESCE(owning_company_id, '__none__')`. An index that lists
  //     `owning_company_id` itself keeps its place in the key, folded the same
  //     way. Never degrades: refused on an object the platform writes no
  //     company on.
  //   - bare `true` — REFUSED since protocol 18 (#5082, ADR-0120 D7). It
  //     was the positional spelling of `'global'`, the one spelling whose
  //     meaning was encoded by position (the #4986 trap): 17.x warned
  //     through lint `unique/unscoped-declared-index`, and the parse now
  //     refuses it with a prescription naming both words. Stored and built
  //     metadata converts to `'global'` instead (the ADR-0087 conversion
  //     `declared-index-unique-scope`, byte-identical physical index). State
  //     the scope.
  //   - `false` (or omitted) — not unique; states no scope and needs none.
  //
  // The old advice "spell a per-tenant index as
  // `fields: ['organization_id', 'code']`" survives as valid legacy input,
  // but new code says `unique: 'organization'` — the hand-written composite
  // is NOT NULL-safe (#5030).
  unique: DeclaredIndexUniqueScopeSchema.optional().default(false).describe("Whether the index enforces uniqueness, and at which scope (ADR-0120). 'global' = materialized over exactly `fields`, no organization column injected — one holder across the whole installation; 'organization' = the driver prepends the NULL-safe organization key part (COALESCE(organization_id, '__global__')) at registration — one holder per organization; 'company' = one holder per company, by the company the record itself names: the driver also prepends COALESCE(owning_company_id, '__none__'), so records without a company are one group (refused on an object the platform writes no company on); false/omitted = not unique. Bare true is refused (retired at protocol 18 — it was the positional spelling of 'global'): state the scope. 'tenant'/'org' are rejected — the word is 'organization'").meta({ title: 'Unique' }),

}));

/**
 * Tombstones for RETIRED tenancy keys — same doctrine as the top-level
 * `UNKNOWN_KEY_GUIDANCE` map below: a retired key's rejection must carry the
 * upgrade prescription, because the parse error is the one channel every
 * consumer bumping `@objectstack/spec` is guaranteed to hit. Removed after
 * spec 15.0 by owner decision #2763 (enforce-or-remove, ADR-0049; precedent
 * ADR-0056 D8 — compliance-grade config must never merely look live).
 */
const TENANCY_RETIRED_KEY_GUIDANCE: Record<string, string> = {
  strategy:
    '`tenancy.strategy` was removed from @objectstack/spec after v15.0 — it ' +
    'never had a consumer. The platform has exactly two tenancy modes and neither is ' +
    'object-level config: database-per-tenant isolation is an environment/deployment ' +
    'choice (each environment carries its own database URL), and row-level isolation ' +
    'is `tenancy.enabled` + `tenancy.tenantField`. Delete the key.',
  crossTenantAccess:
    '`tenancy.crossTenantAccess` was removed from @objectstack/spec after v15.0 — it ' +
    'never had a consumer; setting it granted nothing. Cross-tenant visibility is ' +
    'governed by sharing rules / OWD (ADR-0056), explicit shares, and the object ' +
    'access posture. Delete the key.',
  organizationField:
    '`tenancy.organizationField` was removed in @objectstack/spec 17 (ADR-0049) — it ' +
    'named the column a platform row is stamped from, and exactly one table in the ' +
    'whole protocol ever needed one: the better-auth credential table, whose rows are ' +
    'about the organization a key authenticates into while the table itself must stay ' +
    'unwalled. That is a fact about a platform table, not a knob an application ' +
    'declares, and on an ordinary object the stamp column and the tenant column are ' +
    'the same column — so every declaration outside the platform either restated the ' +
    'default or asked for a divergence no sanctioned consumer would honour. Delete ' +
    'the key. Stamping now reads a platform-internal table in ' +
    '`@objectstack/metadata-core`; an object whose tenant column genuinely is not ' +
    '`organization_id` declares `tenancy.tenantField`, which both walls it and stamps ' +
    'its platform rows. ' +
    'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
};

/**
 * The standing two-modes explainer, emitted LAST on every `tenancy` rejection.
 *
 * It occupies the template's `history` slot, which is the slot for exactly this
 * — the one sentence of standing background that follows both fix channels
 * (#5955 / #6416). It is background rather than history in the literal sense,
 * and that is fine: the contract the slot encodes is *position*, and this
 * sentence is the thing that must not sit in front of a key's own prescription.
 * On the single-line renders several consumers use (`os validate`'s
 * `• where: message`, CI logs) it used to bury each bullet behind ~160
 * characters.
 */
const TENANCY_MODES_EXPLAINER =
  'The two supported tenancy modes are: database-per-tenant = environment-level '
  + 'deployment (no object config); row-level isolation = `tenancy.enabled` + '
  + '`tenancy.tenantField`.';

/**
 * Multi-Tenancy Configuration Schema
 * Row-level tenant isolation for shared-database SaaS applications: the
 * tenant field is injected on write and enforced on read (RLS predicate).
 * Platform objects declare `enabled: false` to opt out of org row-scoping
 * (environment-level objects). Database-per-tenant isolation is NOT object
 * metadata — it is an environment/deployment choice.
 *
 * `.strict()`: unknown keys (incl. the retired `strategy` /
 * `crossTenantAccess`, #2763) are rejected with guidance, not stripped (#1535).
 *
 * Closed with the shared `strictObject` template since #6619. The tombstone
 * bullets and the trailing explainer are byte-for-byte what the hand-written
 * `strictTenancyError` emitted; what the fold changes is the *other* key — a
 * near-miss like `tenantfield` now resolves to `tenantField` through the
 * template's rename channel instead of being told only that it "is not a
 * `tenancy` key", which named the problem and never the fix. Folding it in is
 * also what puts this table under `alias-integrity.test.ts`, which no
 * hand-rolled map has ever been judged by.
 *
 * `tenantField` carries **no default** (#5315). It used to default to
 * `'tenant_id'`, which no consumer could act on: the platform's tenant column
 * is `organization_id` (kernel-injected; the same column `tenantPolicy()` in
 * `security/rls.zod.ts` and the RLS predicates assume), and the SQL driver's
 * `computeTenantField` honours a declared name only when the object actually
 * has that field — so the materialized `'tenant_id'` merely sent it looking for
 * a column that did not exist before falling back to `organization_id` anyway.
 * A declaration nobody reads is exactly what ADR-0078 prohibits, and `tenant`
 * is a word ADR-0120 §Terminology refuses for the authorable vocabulary
 * (`organization` is the product's noun). Undeclared now stays `undefined` and
 * the driver's fallback is the single source of truth.
 *
 * `organizationField` is RETIRED from this shape (protocol 18, ADR-0049;
 * maintainer ruling 2026-09-18, verbatim and untranslated:
 * 「organizationField 撤出可授权面 同意你的建议」). It answered "which column says
 * who this row is ABOUT" while `tenantField` answers "what is this object
 * WALLED by", and on an ordinary object the two are the same column — the
 * former prose in this docblock said so in as many words ("for ordinary
 * objects the two coincide and `organizationField` is never needed"). Exactly
 * ONE table in the protocol ever diverged, and it is a table the platform
 * itself ships: `sys_api_key` records the organization a key authenticates
 * into under `active_organization_id` precisely so the credential table does
 * NOT become org-walled (#8287). A fact about one platform table is not a knob
 * an application declares — an authorable key here made every future piece of
 * organization logic ask "what if somebody set this?" for a divergence no
 * sanctioned consumer would have honoured anyway.
 *
 * The divergence itself is unchanged and still shipped: stamping resolves it
 * from a platform-internal table in `@objectstack/metadata-core`
 * (`PLATFORM_STAMP_ORGANIZATION_COLUMNS`, read by the STAMP face alone), so
 * the three sanctioned platform-row writers — audit stamping, the
 * approval-row writer in `plugin-approvals`, and the automation-run recorder
 * in `service-automation` — keep the behaviour they had, byte for byte, with
 * no authorable input. The WALL face
 * (`resolveRecordWallOrganizationField`, #18378) never read the key and is
 * untouched.
 *
 * ⛔ What does NOT come back with a new spelling: an application-declared
 * "stamp column" of any name. The retirement is the ADR-0049 answer to a key
 * whose only real declaration was ours; re-opening it needs its own maintainer
 * ruling, exactly as the original scope-pin required of a fourth consumer.
 *
 * @example Shared database, platform-default tenant column (organization_id)
 * {
 *   enabled: true
 * }
 *
 * @example An object whose tenant column is genuinely not organization_id
 * {
 *   enabled: true,
 *   tenantField: 'workspace_id'
 * }
 *
 * @example An object that opts out of org row-scoping entirely (ADR-0066)
 * {
 *   enabled: false
 * }
 */
export const TenancyConfigSchema = lazySchema(() => strictObject({
  surface: '`tenancy`',
  history: TENANCY_MODES_EXPLAINER,
  guidance: TENANCY_RETIRED_KEY_GUIDANCE,
}, {
  enabled: z.boolean().describe('Enable multi-tenancy for this object'),
  tenantField: z.string().optional().describe(
    'Column this object is tenant-scoped by. Omit it unless the tenant column ' +
    "genuinely is not the platform's: when undeclared the driver falls back to " +
    '`organization_id`, the kernel-injected column the RLS predicates and ' +
    '`tenantPolicy()` also assume. A declared name is honoured only when the ' +
    'object really has that field — otherwise the same `organization_id` ' +
    'fallback applies. No default is materialized here on purpose.',
  ),
  // `organizationField` was REMOVED here in protocol 18 (ADR-0049) — see the
  // docblock above. This shape is `.strict()`, so the key is rejected with its
  // prescription from `TENANCY_RETIRED_KEY_GUIDANCE` rather than stripped, and
  // the D2 conversion `object-tenancy-organization-field-removed` deletes it
  // from older sources and stored rows. The `sys_api_key` divergence it used to
  // carry now lives in `@objectstack/metadata-core`'s
  // `PLATFORM_STAMP_ORGANIZATION_COLUMNS`, which no author writes.
}));

// [#40029] Declared in the zod-free `./tenancy-disabled`, so the injected-column plan
// reads it without this schema.
export { isTenancyDisabled } from './tenancy-disabled';

/**
 * [ADR-0066 D2] Secure-by-default object posture.
 *
 * Declares whether the object participates in blanket wildcard permission
 * grants — a data-model posture like {@link TenancyConfigSchema}, NOT an
 * assignment (it names no principal).
 *
 * - `public` (default) — covered by a permission set's `'*'` wildcard object
 *   grant; today's allow-by-default behaviour.
 * - `private` — NOT covered by the `'*'` wildcard grant; access requires an
 *   EXPLICIT per-object grant (Salesforce "new object = no access until
 *   granted"). A `private` object is ALSO exempt from wildcard RLS
 *   (`tenant_isolation`, owner scoping): the posture-gated superuser bypass
 *   (`viewAllRecords`/`modifyAllRecords`) short-circuits RLS, so a platform
 *   admin — incl. one who is also an org admin whose `tenant_isolation` would
 *   otherwise narrow the result — sees all rows, while non-admins without an
 *   explicit grant see none.
 *
 * Pair with the object's `requiredPermissions` (D3) to additionally gate access
 * on holding a capability.
 */
export const ObjectAccessConfigSchema = lazySchema(() => strictObject({
  surface: "this object's `access` block",
  history:
    'Until this shape was closed, these were dropped silently — the block still parsed, so an object the ' +
    'author declared `private` shipped `public`: covered by every `\'*\'` wildcard grant, ' +
    'with no signal that the posture had been discarded.',
  aliases: {
    visibility: 'default',
    posture: 'default',
    defaultAccess: 'default',
  },
  guidance: {
    // Wrong-layer, not typos: both are real TOP-LEVEL object keys, and both
    // are the neighbouring half of the same access story — so edit distance
    // would never reach them and a bare rejection would read as "no such
    // concept" when the concept exists one level up.
    sharingModel:
      '`sharingModel` is the object-wide default record visibility (OWD) and is a ' +
      'TOP-LEVEL object key, not an `access` key — write it beside `access`, not inside ' +
      'it. `access.default` decides wildcard-GRANT coverage; `sharingModel` decides ' +
      'record visibility between users (ADR-0090).',
    requiredPermissions:
      '`requiredPermissions` is a TOP-LEVEL object key (ADR-0066 D3) — it gates access on ' +
      'the caller HOLDING a capability, which is a different axis from `access.default` ' +
      '(whether a wildcard grant covers this object at all). Pair them, side by side.',
  },
}, {
  default: z.enum(['public', 'private']).default('public')
    .describe('Default exposure posture: public (covered by wildcard grants) | private (needs explicit grant; exempt from wildcard RLS).'),
}));

/**
 * [ADR-0066 ⑤] Per-operation capability requirements for an object. Each key
 * lists the capabilities a caller must hold for that operation CLASS; an absent
 * key means that operation carries no capability gate. Lets an object be
 * "read-open / write-gated" (Salesforce & Dataverse separate capability by
 * operation) instead of the flat all-CRUD gate the `string[]` form applies.
 * Operation→class mapping mirrors the CRUD permission bits: `transfer`/`restore`
 * fold into `update`, `purge` into `delete`. `.strict()` so a mistyped key
 * (e.g. `reads`) is rejected at author time rather than silently ignored.
 *
 * ⚠️ This site is `scripts/strictness-ledger.test.ts`'s fixture for the OLDER
 * `z.object(…).strict()` spelling — the reading the ledger's AST walker has to
 * keep making, and `packages/spec` is not the only tree it reads. The fixture
 * has moved twice as the campaign converted its predecessors
 * (`security/permission.zod.ts` → `TenancyConfigSchema` at #5593 →
 * `ObjectCapabilities` at #6619 → here at #6805). If THIS one is ever
 * converted, move the fixture again rather than deleting the assertion.
 */
export const PerOperationRequiredPermissionsSchema = z.object({
  read: z.array(z.string()).optional().describe('Capabilities required to read (find/findOne/count/aggregate).'),
  create: z.array(z.string()).optional().describe('Capabilities required to create (insert).'),
  update: z.array(z.string()).optional().describe('Capabilities required to update (update/transfer/restore).'),
  delete: z.array(z.string()).optional().describe('Capabilities required to delete (delete/purge).'),
}).strict();

/**
 * [ADR-0066 D3/⑤] Object capability contract — either capabilities required for
 * ALL operations (`string[]`, the original shape) or a per-operation map
 * (narrows the gate by operation). See the field doc on `Object.requiredPermissions`.
 */
export const ObjectRequiredPermissionsSchema = z.union([
  z.array(z.string()),
  PerOperationRequiredPermissionsSchema,
]);
export type PerOperationRequiredPermissions = z.input<typeof PerOperationRequiredPermissionsSchema>;
export type ObjectRequiredPermissions = z.input<typeof ObjectRequiredPermissionsSchema>;

/**
 * Data Lifecycle (ADR-0057)
 *
 * Declares how long an object's data lives and how its space is reclaimed —
 * the axis validation/permissions never covered. Enforced at runtime by the
 * platform-owned LifecycleService (`@objectstack/objectql`): Reaper (TTL/age
 * batch delete), Rotator (time-shard + DROP oldest on SQLite, an age-based
 * reap of the same window elsewhere), Archiver (cold-store
 * copy then delete). A declared policy with no runtime consumer is a spec
 * defect (ADR-0049 enforce-or-remove); the liveness gate requires every
 * non-`record` class to declare `retention`, `ttl`, or rotation `storage`.
 */

/**
 * Lifecycle class — what persistence contract the object's data carries.
 *
 * | class       | contract                                        |
 * |-------------|-------------------------------------------------|
 * | `record`    | business truth — permanent, recoverable          |
 * | `audit`     | compliance ledger — retain → archive → delete    |
 * | `telemetry` | high-frequency log — rotation, short retention   |
 * | `transient` | ephemeral state — TTL auto-expire                |
 * | `event`     | event-bus messages — very short TTL              |
 *
 * `record` is the back-compat default: an object with no `lifecycle` block
 * behaves exactly as today (immortal data).
 */
export const LifecycleClassSchema = z.enum(['record', 'audit', 'telemetry', 'transient', 'event']);

/**
 * Duration literal: `<n><unit>` where unit is h(ours), d(ays), w(eeks) or
 * y(ears) — e.g. `'6h'`, `'14d'`, `'12w'`, `'7y'`. Parsed by
 * `@objectstack/objectql` `parseLifecycleDuration`.
 */
export const LIFECYCLE_DURATION_REGEX = /^\d+(h|d|w|y)$/;
const lifecycleDuration = (what: string) =>
  z.string().regex(LIFECYCLE_DURATION_REGEX, `${what} must be a duration literal like '6h', '14d', '12w' or '7y'`);

/**
 * [commit 801296050] The `onlyWhen` row-filter value union, shared by
 * `retention.onlyWhen` and `ttl.onlyWhen` — ONE shape on purpose: the two
 * blocks are mirrors (maintainer ruling 2026-08-20, option A: give `ttl` an
 * `onlyWhen` mirroring `retention`'s), and the runtime enforces them through
 * one code path (`LifecycleService.reap` spreads the filter into the
 * candidate-read `where` identically for both policies), so two copied unions
 * here could only ever drift apart.
 *
 * Members: per-field equality (string/number/boolean), `{$in: [...]}`
 * (non-empty), and the platform's canonical null predicate `{$null: boolean}`
 * — `$null` is declared `z.boolean()` to match `FieldOperatorsSchema`'s
 * first-class query-layer declaration exactly, never a `true`-only literal
 * that would mint a third dialect of the predicate. The absence member exists
 * because interleaved terminal rows are often supersets of live rows (a
 * `sys_session` tombstone stamps `revoked_at` and clears nothing), so the
 * only property that distinguishes a live row is a value's ABSENCE.
 * Dialect compile coverage: `driver-sql`'s
 * `sql-driver-ttl-onlywhen-null-dialects.test.ts` (SQLite live, pg + mysql2
 * compiled SQL).
 */
const lifecycleOnlyWhenSchema = z.record(
  z.string(),
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    // [#19581] `closedObject` — not `strictObject` — because the curated
    // message these two arms render is pinned as written
    // (`union-author-message-pins.test.ts`, "class B: bare `.strict()`"), and
    // routing them through the `strictObject` error map would reword it. All
    // the wrapper does is make the unknown-key refusal terminal for the arm
    // that raised it, which is what keeps this union reporting `invalid_union`
    // instead of collapsing onto whichever arm zod judged closest.
    closedObject(z.object({ $in: z.array(z.union([z.string(), z.number()])).min(1) }).strict()),
    closedObject(z.object({ $null: z.boolean() }).strict()),
  ]),
);

export const LifecycleSchema = lazySchema(() => strictObject({
  surface: "this object's `lifecycle` block",
  history:
    'Until this shape was closed, these were dropped silently — the block still parsed, so a bounding ' +
    'policy written one level too high left the object with NO policy at all. ADR-0057 ' +
    "§3.5's own refine then passed, because the key it looks for was never there.",
  aliases: { rotation: 'storage' },
  guidance: {
    // The dominant failure on this block is FLATTENING: every one of these is a
    // real key of a real sub-block, written one level too high. Edit distance
    // cannot help — the key is spelled correctly, it is just in the wrong
    // object — and the §3.5 refine makes the mistake worse than inert: a
    // flattened `maxAge` leaves `retention` absent, so a non-`record` class is
    // then rejected as unbounded and the author is told about the wrong key.
    maxAge:
      '`maxAge` belongs to the retention block, one level down: ' +
      "`retention: { maxAge: '30d' }`. Written here it is not read, and a non-`record` " +
      'class with no `retention`/`ttl`/`storage` is rejected as unbounded (ADR-0057 §3.5).',
    expireAfter:
      '`expireAfter` belongs to the TTL block, one level down: ' +
      "`ttl: { field: 'expires_at', expireAfter: '1d' }`.",
    field:
      '`field` belongs to the TTL block, one level down — it names the timestamp the TTL ' +
      "is measured from: `ttl: { field: 'expires_at', expireAfter: '1d' }`.",
    after:
      '`after` belongs to the archive block, one level down: ' +
      "`archive: { after: '7y', to: 'cold_store' }` — and ADR-0057 requires it to EQUAL " +
      '`retention.maxAge`.',
    to:
      '`to` belongs to the archive block, one level down — it names the cold-storage ' +
      "datasource: `archive: { after: '7y', to: 'cold_store' }`.",
    keep:
      '`keep` belongs to the archive block, one level down — it is how long COLD rows are ' +
      'kept. The HOT window is `retention.maxAge`.',
    strategy:
      '`strategy` belongs to the storage block, one level down: ' +
      "`storage: { strategy: 'rotation', shards: 7, unit: 'day' }`.",
    shards:
      '`shards` belongs to the storage block, one level down: ' +
      "`storage: { strategy: 'rotation', shards: 7, unit: 'day' }`.",
    unit:
      '`unit` belongs to the storage block, one level down: ' +
      "`storage: { strategy: 'rotation', shards: 7, unit: 'day' }`.",
  },
}, {
  class: LifecycleClassSchema.describe(
    'Persistence contract: record (business truth, permanent) | audit (compliance ledger) | telemetry (high-freq log) | transient (ephemeral state) | event (bus messages).',
  ),
  retention: strictObject({
    surface: "this object's `lifecycle.retention` block",
    history:
      'Until this shape was closed, these were dropped silently — the retention window still parsed, so a ' +
      'row filter written under the wrong key reaped rows the author had meant to exempt.',
    aliases: { filter: 'onlyWhen', where: 'onlyWhen', when: 'onlyWhen', age: 'maxAge' },
    guidance: {
      expireAfter:
        '`expireAfter` is a `ttl` key, not a retention key. Retention reaps by AGE from ' +
        '`created_at` (`maxAge`); TTL expires each row relative to a timestamp field you ' +
        'name (`ttl.field`). Pick the one that matches how the rows die.',
      keep:
        '`keep` is an `archive` key — how long COLD rows survive. The hot window is ' +
        '`retention.maxAge`.',
    },
  }, {
    maxAge: lifecycleDuration('retention.maxAge').describe('Rows older than this (by created_at) are deleted by the Reaper — or archived first when `archive` is set.'),
    onlyWhen: lifecycleOnlyWhenSchema.optional().describe(
      'Row filter the retention applies to — per-field equality, {$in: [...]} or the null predicate {$null: true|false} (e.g. { status: { $in: ["completed", "failed"] } }). Rows OUTSIDE the filter are retained regardless of age: for tables that interleave live workflow state with terminal history (sys_automation_run). Incompatible with rotation storage and archive, which act on whole shards / age alone.',
    ),
  }).optional().describe('Age-based retention window enforced by the LifecycleService Reaper.'),
  ttl: strictObject({
    surface: "this object's `lifecycle.ttl` block",
    history:
      'Until this shape was closed, these were dropped silently — the TTL block still parsed, so rows the ' +
      'author expected to auto-expire lived forever.',
    aliases: { expiresAfter: 'expireAfter', after: 'expireAfter', timestampField: 'field', on: 'field', filter: 'onlyWhen', where: 'onlyWhen', when: 'onlyWhen' },
    guidance: {
      maxAge:
        '`maxAge` is a `retention` key, not a TTL key. TTL measures from the timestamp ' +
        'field named in `ttl.field`; retention measures AGE from `created_at`. For ' +
        "age-based reaping write `retention: { maxAge: '30d' }` instead.",
    },
  }, {
    field: z.string().describe('Timestamp field the TTL is measured from (e.g. created_at, expires_at).'),
    expireAfter: lifecycleDuration('ttl.expireAfter').describe('Rows expire this long after `field` and are deleted by the Reaper.'),
    onlyWhen: lifecycleOnlyWhenSchema.optional().describe(
      'Row filter the TTL reap applies to — per-field equality, {$in: [...]} or the null predicate {$null: true|false} (e.g. { revoked_at: { $null: true } }). Rows OUTSIDE the filter are retained regardless of expiry: for tables that interleave live rows with terminal history a TTL keyed on the same timestamp would otherwise destroy (a sys_session audit tombstone backdates expires_at, so a naive TTL reaps tombstones first). Incompatible with rotation storage, which DROPs whole shards, and with archive, which selects rows by the ttl cutoff alone and does not apply this filter.',
    ),
  }).optional().describe('Per-row TTL auto-expiry (transient/event classes).'),
  storage: strictObject({
    surface: "this object's `lifecycle.storage` block",
    history:
      'Until this shape was closed, these were dropped silently — the rotation block still parsed, so a ' +
      'telemetry table declared as rotating kept every shard it ever cut.',
    aliases: { count: 'shards', interval: 'unit', period: 'unit', granularity: 'unit' },
    guidance: {
      maxAge:
        '`maxAge` is a `retention` key. Rotation takes its window from `shards` × `unit`, ' +
        'not from an age you name — reclaimed by DROPping the oldest shard whole on SQLite, ' +
        'by an equivalent age-based reap elsewhere. Set the window ' +
        'with `shards`/`unit`, or use `retention` instead of rotation.',
    },
  }, {
    strategy: z.literal('rotation').describe(
      'Time-shard the table. The retained window (`shards` × `unit`) is the same on every ' +
      'dialect; the reclamation is not — SQLite DROPs the oldest shard whole (O(1) reclaim), ' +
      'other dialects reap that same window by age from `created_at`.',
    ),
    shards: z.number().int().min(2).describe('Number of shards retained; total window = shards × unit.'),
    unit: z.enum(['day', 'week', 'month']).describe('Time width of one shard.'),
  }).optional().describe('Physical storage strategy for high-frequency telemetry (LifecycleService Rotator).'),
  archive: strictObject({
    surface: "this object's `lifecycle.archive` block",
    history:
      'Until this shape was closed, these were dropped silently — the archive block still parsed, so audit ' +
      'rows were reaped hot with no cold copy ever written.',
    aliases: { datasource: 'to', target: 'to', destination: 'to', retain: 'keep' },
    guidance: {
      maxAge:
        '`maxAge` is a `retention` key. The archive boundary is `archive.after`, and ' +
        'ADR-0057 requires the two to be EQUAL — the hot window ends exactly where the ' +
        'archive begins, so declare `retention.maxAge` and `archive.after` with the same value.',
    },
  }, {
    after: lifecycleDuration('archive.after').describe('Rows older than this are copied to the archive datasource before hot deletion.'),
    to: z.string().describe('Target datasource name for cold storage. When it is not registered, the Archiver skips (audit rows are then retained, never dropped unarchived).'),
    keep: lifecycleDuration('archive.keep').optional().describe('How long archived rows are kept in cold storage (undefined = forever).'),
  }).optional().describe('Cold-store archival (LifecycleService Archiver) — audit-class hot→cold hand-off.'),
  // [ADR-0154 D10] Tamper evidence. Read by `@objectstack/plugin-audit`'s
  // sealer, which signs each window of rows into a per-organization checkpoint.
  seal: strictObject({
    surface: "this object's `lifecycle.seal` block",
    history: 'Closed from its first release (ADR-0154): no key here was ever dropped silently.',
  }, {
    valueFields: z.array(z.string()).describe(
      'Columns that enter each sealed row as salted commitments instead of in clear, so a checkpoint never ' +
      'carries their values; every other declared column enters in clear. Each must name a declared field ' +
      'other than `id` and `created_at`, which order the leaves.',
    ),
    chainField: z.string().optional().describe(
      'The column whose value names the organization chain each sealed row joins (default `tenant_id`); a row ' +
      'whose value is empty seals into the deployment chain. It must name a declared field or a column the ' +
      'platform injects, such as the tenant column `organization_id`, whose value is one text on every store ' +
      '(not a number, boolean, date, datetime, JSON or multi-value column); not `id` or `created_at`, which ' +
      'order the leaves; and not a `valueFields` member. Absent, the default `tenant_id` is held to the same ' +
      'rules, and the registry does not inject it: a seal that names no chain column needs a declared text or ' +
      'lookup `tenant_id` field. Fixed once the object has checkpoints.',
    ),
  }).optional().describe(
    'Seals the rows into signed, chained checkpoints (ADR-0154), so a change, insert or delete made outside ' +
    "the platform shows. Only `class: 'audit'` may declare it, and not beside a `retention` or `ttl` " +
    "`onlyWhen`, a `ttl` on another field than `created_at`, or rotation `storage`. Signed expiry covers " +
    'objects whose lifecycle is declared in packaged metadata: their sealed rows past their `retention`, `ttl` ' +
    'or `archive.keep` window leave only by whole checkpoints, after a signed expiry amendment names them, so ' +
    'the verifier reads them as expired rather than missing, and on such an object with no `archive` a ' +
    'retention override cannot shorten the declared window. On an object created at runtime the retention ' +
    'sweeper still deletes sealed rows at their row cutoff, which then read as missing. A tenant-scoped window is set on `organization_id`, so it applies to ' +
    "that organization's chain only where `chainField` is `organization_id`; every other chain (the chain of " +
    'rows about no organization, and every chain of an object chained by another column) keeps its rows to ' +
    'the longest window set. The window is counted to the start of a ' +
    'UTC day and at most 10,000 rows leave per sweep, so a row can stay past it: a day, or longer while a ' +
    'backlog drains. While no sealer is running, the sweeper keeps them. A deployment with no crypto ' +
    'provider seals nothing and reports that at error.',
  ),
  reclaim: z.boolean().optional().describe('Run driver space reclamation (SQLite incremental_vacuum) after sweeping this object. Default true for non-record classes.'),
}).superRefine((lc, ctx) => {
  // ADR-0057 §3.5: a non-`record` lifecycle class with no bounding policy is a
  // false surface — the object would still grow forever. Enforce-or-remove.
  if (lc.class !== 'record' && !lc.retention && !lc.ttl && !lc.storage) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `lifecycle.class '${lc.class}' requires at least one bounding policy: retention, ttl, or storage (rotation) — ADR-0057 §3.5`,
    });
  }
  if (lc.class === 'record' && (lc.retention || lc.ttl || lc.storage || lc.archive)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `lifecycle.class 'record' is permanent business truth — retention/ttl/storage/archive policies are not allowed on it (ADR-0057 §3.1)`,
    });
  }
  if (lc.archive && lc.retention && lc.archive.after !== lc.retention.maxAge) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `lifecycle.archive.after ('${lc.archive.after}') must equal retention.maxAge ('${lc.retention.maxAge}') — the hot window ends where the archive begins`,
    });
  }
  // [commit 5649efbf9] The retention + ttl + archive triple — the alignment above, one
  // policy wider. Since [commit 530c1df65] the Archiver selects the rows it moves by the
  // ttl cutoff (`ttl.field` older than `ttl.expireAfter`) whenever `ttl` is
  // declared, and by `created_at`/`archive.after` only when it is not — so on
  // this triple the age bound (`retention.maxAge`, pinned equal to
  // `archive.after` above) no longer separately bounds the hot store: a row
  // whose `ttl.field` sits in the future stays hot past `retention.maxAge`,
  // silently. One declared bound nothing enforces is exactly the class this
  // block refuses loudly (ADR-0049 declared ≠ enforced), so the triple parses
  // only when the ttl restates the age bound — same clock (`created_at`), same
  // window — and any divergence is refused here, at authoring time, rather
  // than resolved by whichever column the sweep happens to read.
  if (lc.retention && lc.ttl && lc.archive
      && (lc.ttl.field !== 'created_at' || lc.ttl.expireAfter !== lc.retention.maxAge)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `lifecycle.ttl ('${lc.ttl.expireAfter}' after '${lc.ttl.field}') must restate retention.maxAge ('${lc.retention.maxAge}' after created_at) when retention, ttl and archive are all declared — the Archiver moves rows by the ttl cutoff when ttl is declared, so a diverging age bound no longer bounds the hot store; align ttl to { field: 'created_at', expireAfter: '${lc.retention.maxAge}' } or drop retention or ttl`,
    });
  }
  if (lc.retention?.onlyWhen && lc.storage?.strategy === 'rotation') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'lifecycle.retention.onlyWhen cannot be combined with rotation storage — the Rotator DROPs whole shards and would destroy rows the filter protects',
    });
  }
  if (lc.retention?.onlyWhen && lc.archive) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'lifecycle.retention.onlyWhen cannot be combined with archive — the Archiver moves rows by age alone and would archive rows the filter protects',
    });
  }
  // [commit 801296050] ttl.onlyWhen mirrors both of retention.onlyWhen's conflicts, from
  // the Reaper's actual semantics rather than by symmetry alone:
  // - rotation: the Rotator DROPs whole physical shards; a shard is dropped by
  //   age with no row read, so rows the filter protects go down with it.
  // - archive: `reapObject` returns into `archiveObject` before the ttl reap
  //   ever runs, so with `archive` declared the filter guards a code path that
  //   is never executed (declared ≠ enforced). Since [commit 530c1df65] the Archiver does
  //   apply the declared ttl window itself — it selects candidates by
  //   `ttl.field` past `ttl.expireAfter` instead of `created_at` past
  //   `archive.after` — but its candidate read is that cutoff and nothing else
  //   (`where: { [ttl.field]: { $lt: cutoff } }`, no `onlyWhen` spread the way
  //   `reap()` spreads it into its scope), so every due row is copied and
  //   hot-deleted whether or not the filter names it. That is the whole of what
  //   [commit 530c1df65] changed here: the WINDOW an author declares now carries over to
  //   the Archiver, the FILTER still does not — so the refusal stands, on a
  //   narrower reason than the "moves rows by age alone" this bullet used to
  //   give. Whether `onlyWhen` should become meaningful under `archive` (the
  //   Archiver would have to spread it into the `find` above) is a separate,
  //   un-taken decision — it widens the accept-set and is not this text's to
  //   make.
  if (lc.ttl?.onlyWhen && lc.storage?.strategy === 'rotation') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'lifecycle.ttl.onlyWhen cannot be combined with rotation storage — the Rotator DROPs whole shards and would destroy rows the filter protects',
    });
  }
  if (lc.ttl?.onlyWhen && lc.archive) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'lifecycle.ttl.onlyWhen cannot be combined with archive — archive takes over the whole reap (the ttl sweep never runs), and while the Archiver does move rows by the declared ttl cutoff it selects them by that cutoff alone and would archive rows the filter protects',
    });
  }
  // [ADR-0154 D10] What `seal` refuses beside it. A sealed chain expires only by
  // whole windows from its front (D8), so each policy below would delete part of
  // a sealed window and make an honest expiry read as `missing`.
  if (lc.seal) {
    const refuse = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: `${message} (ADR-0154 D10)` });
    if (lc.class !== 'audit') {
      refuse(['seal'], `lifecycle.seal is for the compliance ledger: only class 'audit' may declare it, not '${lc.class}'`);
    }
    if (lc.retention?.onlyWhen) {
      refuse(['retention', 'onlyWhen'], 'lifecycle.retention.onlyWhen cannot be combined with seal — it deletes part of a sealed window');
    }
    if (lc.ttl?.onlyWhen) {
      refuse(['ttl', 'onlyWhen'], 'lifecycle.ttl.onlyWhen cannot be combined with seal — it deletes part of a sealed window');
    }
    if (lc.ttl && lc.ttl.field !== 'created_at') {
      refuse(['ttl', 'field'], `lifecycle.ttl on '${lc.ttl.field}' cannot be combined with seal — its cutoff is not a created_at window; measure the ttl from created_at`);
    }
    if (lc.storage?.strategy === 'rotation') {
      refuse(['storage'], 'rotation storage cannot be combined with seal — the Rotator drops whole shards, not whole sealed windows');
    }
  }
}));

/**
 * [#27069] One inbound relationship, as `relatedLists` entries and a field
 * group's `relatedList` name it: a child object name, or `object.field` for one
 * FK of a child that points here through several. Both halves are the
 * snake_case machine-name grammar objects and fields already declare.
 */
const RELATED_LIST_ENTRY_PATTERN = /^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/;

/**
 * The object form's `list`: any entry name but a built-in tab's
 * (`RECORD_PAGE_BUILTIN_TABS`), which is written only bare. A pattern rather
 * than a refinement, so the published JSON Schema refuses it too.
 */
const RELATED_LIST_OBJECT_ENTRY_NAME_PATTERN = new RegExp(`^(?!(?:${RECORD_PAGE_BUILTIN_TABS.join('|')})$)`);

const RELATED_LIST_ENTRY_NAME_MESSAGE =
  'A relatedLists entry is a child object name (e.g. "task") or object.field (e.g. "event.related_to"), in snake_case';

/**
 * [#41411] The refusal of the remainder entry `'*'` where one list is named:
 * a field group's `relatedList`, an object form's `list`, an extension's
 * `place` and its `relatedLists`. `'*'` is a bare entry of an object's own
 * `relatedLists` only.
 */
const RELATED_LISTS_REMAINDER_ELSEWHERE_MESSAGE =
  `'${RELATED_LISTS_REMAINDER}' (the remaining lists, in default order) is written only as a bare entry of an object's own ` +
  'relatedLists, at most once. Here one list is named: a child object name or object.field.';

/** The error of an entry-name pattern: the remainder refusal for `'*'`, else `message`. */
function relatedListNameError(message: string) {
  return (issue: { input?: unknown }): string =>
    isRelatedListsRemainder(issue.input) ? RELATED_LISTS_REMAINDER_ELSEWHERE_MESSAGE : message;
}

/**
 * [#35899] The OBJECT form of one `ObjectSchema.relatedLists` entry: the
 * relationship it names (`list`, spelled as the bare entry is), and that
 * list's own title and columns, declared on the PARENT so an author arranging
 * the account page need not edit the task object.
 *
 *  - `label` — the tab's title and the table's heading; absent, the child
 *    object's plural label. (The child FK's `relatedListTitle` retired in
 *    19.1 and converts to this key.)
 *  - `columns` — child FIELD NAMES. Win over the child object's derived
 *    columns (`highlightFields`, then the field walk). (The child FK's
 *    `relatedListColumns` retired in 19.1 and converts to this key,
 *    #41415.) They serve every place this list is drawn: its tab, and the
 *    body table a field group places, unless that group declares its own
 *    `tableColumns` (#41414). A name that is no field of the child is
 *    refused where the child's fields are known
 *    (`@objectstack/lint` `validate-related-list-refs`, the CLI and the runtime
 *    metadata write door).
 *  - `recordLink` — [#46178] the child lookup whose record a row leads to, in
 *    place of the row's own (`RelatedListRecordLinkSchema`). It holds for the
 *    tab and for the body table alike, and is judged with `columns`.
 *
 * The record page's three built-in tabs (`sys_attachment`,
 * `sys_approval_request`, `sys_activity`, `RECORD_PAGE_BUILTIN_TABS`) are
 * written only as their bare names: an object entry naming one is refused,
 * since their renderers read no title or columns from here.
 *
 * No filter, width, totals or row order here: the FK's `relatedListFilter`
 * keeps the list's scope, and rows keep the child's default list-view sort.
 */
export const RelatedListEntryObjectSchema = lazySchema(() => strictObject({
  surface: 'this relatedLists entry',
  history:
    'An unknown key here would be dropped silently: the tab would still draw, with the title and columns ' +
    'the child declares, so the author would believe the setting they wrote had been applied.',
  aliases: {
    name: 'list',
    object: 'list',
    objectName: 'list',
    relationship: 'list',
    title: 'label',
    fields: 'columns',
  },
  guidance: {
    filter:
      '`filter` is not a relatedLists entry key: a related list\'s scope is the child FK\'s `relatedListFilter`.',
    sort:
      '`sort` is not a relatedLists entry key: a related list orders its rows the way the child object\'s default list view sorts.',
    // [ADR-0146 D10] Hiding by name is the environment's word, written in the
    // paired `.custom` package's arrangement; an object hides by leaving out.
    hidden:
      '`hidden` is not a relatedLists entry key on an object: an object hides a tab by leaving its list out of ' +
      '`relatedLists`. Only the object extension of a base\'s paired `.custom` package writes ' +
      '`{ list, hidden: true }`, in its own `relatedLists` (ADR-0146 D10).',
  },
}, {
  list: z.string().regex(RELATED_LIST_ENTRY_PATTERN, { error: relatedListNameError(RELATED_LIST_ENTRY_NAME_MESSAGE) })
    .regex(RELATED_LIST_OBJECT_ENTRY_NAME_PATTERN, {
      message:
        `${RECORD_PAGE_BUILTIN_TABS.map((n) => `'${n}'`).join(', ')} are built-in record-page tabs, drawn by their own ` +
        'renderers: write one as its bare name (e.g. \'sys_attachment\'), never as { list }. A built-in tab takes no label, columns or recordLink.',
    })
    .describe('The relationship this entry names: a child object name (e.g. "quote_line"), or object.field when that child has more than one relationship to this object.'),
  label: z.string().min(1).optional()
    .describe("This list's title on the record page (its tab and its table heading). Absent = the child object's plural label (the child FK's relatedListTitle retired in 19.1 and converts to this key)."),
  columns: z.array(z.string({
    error: (issue) => issue.code === 'invalid_type'
      ? "A relatedLists entry's columns are child FIELD-NAME strings (e.g. ['product', 'amount']): labels, cell types and formatting come from the child object's field definitions."
      : undefined,
  }).min(1)).min(1).optional()
    .describe("This list's columns, as field names of the child object (e.g. ['product', 'quantity', 'amount']). Absent = the child object's derived columns (the child FK's relatedListColumns retired in 19.1 and converts to this key). Used wherever this list is drawn: its tab, and the body table a field group places unless that group declares its own tableColumns. A name that is no field of the child is refused where the child is known."),
  // [#46178] Where a row leads: its own record (absent), or the one a lookup of the row holds.
  recordLink: RelatedListRecordLinkSchema.optional().describe(`${RELATED_LIST_RECORD_LINK_DESCRIPTION} Used wherever this list is drawn: its tab, and the body table a field group places.`),
}));

/**
 * [#27069 · #35897 · #35899] One `ObjectSchema.relatedLists` entry: the bare
 * name (`'task'`, `'event.related_to'`, or a built-in tab such as
 * `'sys_attachment'`), or {@link RelatedListEntryObjectSchema}'s object form
 * carrying the list's own title and columns. The two mix freely.
 */
export const RelatedListEntrySchema = lazySchema(() => z.union([
  z.literal(RELATED_LISTS_REMAINDER),
  z.string().regex(RELATED_LIST_ENTRY_PATTERN, { error: relatedListNameError(RELATED_LIST_ENTRY_NAME_MESSAGE) }),
  RelatedListEntryObjectSchema,
]));
/** One `relatedLists` entry as an author writes it. */
export type RelatedListEntry = z.input<typeof RelatedListEntrySchema>;
/** One `relatedLists` entry after parse. */
export type RelatedListEntryParsed = z.infer<typeof RelatedListEntrySchema>;

/**
 * [#41414] The field-group keys that describe the table a group places
 * (`relatedList`), refused on a group without one. `initialRows` (#41374)
 * keeps its own refusal, worded for its starting lines.
 */
const PLACED_LIST_ONLY_GROUP_KEYS = ['tableColumns', 'formColumns', 'inlineEdit', 'amountField'] as const;

/**
 * [#48061] The two sentences an acknowledged approval-lock gap is refused with.
 * Module-private, like the roll-up acknowledgement's pair (`permission.zod.ts`).
 */
const DETAIL_EDITABLE_REASON_BLANK =
  'A blank `detailEditableWhilePendingReason` acknowledges nothing: write why the rows of the table this group places '
  + 'need no lock of the approval while the record waits for approval, or remove the key so `os lint` keeps reporting '
  + 'the `approval-detail-editable-while-pending` warning.';

const detailEditableReasonWithoutList = (groupKey: string): string =>
  `Field group '${groupKey}' places no related list (it has no \`relatedList\`), so it has no table whose rows an `
  + 'approval could leave editable: `detailEditableWhilePendingReason` has nothing to acknowledge. Remove '
  + '`detailEditableWhilePendingReason`, or set it on the group whose `relatedList` places the child.';

/**
 * Object Field Group Schema — MVP (data-layer protocol)
 * 
 * Declares the set of logical field groups for an object. A group bundles
 * related fields together for presentation in forms, detail pages, and
 * editors (e.g., "Contact Info", "Billing", "System").
 * 
 * Design rules:
 * - Group **order** is the declaration order of this array — no `order` property.
 * - A group lists its own members, in display order, in `fields`. A group that
 *   writes no `fields` keeps the older rule: its members are the fields whose
 *   `Field.group` names its `key`, in the traversal order of
 *   `ObjectSchema.fields`. So an object written before `fields` existed
 *   renders exactly as it did.
 * - A field whose `group` names a group that lists `fields`, but that the list
 *   does not name (a field another package added later, say), follows the
 *   listed members in field declaration order: it is never dropped.
 * - Fields no group lists and whose `group` is unset (or references an
 *   undeclared key) are ungrouped and render in a default bucket after the
 *   declared groups, preserving their field declaration order.
 * - Two spellings of one membership must agree: the object parse refuses a
 *   field one group lists while its own `group` names another, a field two
 *   groups list, a name one list repeats, and `fields` on a group that places
 *   a related list. A listed name the object does not declare is skipped (the
 *   layout places only declared fields), so removing a field never makes the
 *   object unparseable.
 *
 * Migration operations supported:
 *   - add / rename / delete / reorder groups (via the array)
 *   - assign a field to a group and order it inside the group (via `fields`;
 *     `Field.group` is the older spelling, still read)
 *
 * Deferred:
 *   - nested groups / sub-groups
 *
 * Group-level visibility (`visibleWhen`) closed the ADR-0049 enforce-or-remove
 * loop in BOTH directions: a predicate slot existed here briefly with no
 * consumer on any surface and was REMOVED per ADR-0085 / ADR-0049; it is
 * re-declared now that the form renderer's section-gating contract actually
 * evaluates a section predicate (the whole group — header included — hides
 * when it is FALSE), so declared = enforced held on day one both times.
 *
 * Derivation semantics (declared order, empty groups dropped, ungrouped
 * trailing bucket, collapse + visibleWhen passthrough) are single-sourced in
 * `deriveFieldGroupLayout` (field-group-layout.ts, ADR-0085 §5) — UI
 * renderers consume that helper instead of re-implementing the rules.
 *
 * @example
 * ```ts
 * fieldGroups: [
 *   { key: 'contact_info', label: 'Contact Information', icon: 'user', fields: ['email', 'phone'] },
 *   { key: 'billing',      label: 'Billing',             collapse: 'collapsed', fields: ['billing_address'] },
 *   { key: 'system',       label: 'System' },
 * ]
 * ```
 */
export const ObjectFieldGroupSchema = lazySchema(() => strictObject({
  surface: 'this field group',
  history:
    'Until this shape was closed, these were dropped silently — the group still parsed AND still rendered, ' +
    'which is the worst version of the failure: the section appeared, so the author had ' +
    'every reason to believe the setting they wrote had been applied.',
  aliases: {
    title: 'label',
    name: 'key',
    id: 'key',
    help: 'description',
    helpText: 'description',
  },
  guidance: {
    order:
      '`order` is not a group key — ARRAY ORDER is display order. `fieldGroups: [...]` ' +
      'renders top to bottom, so move the entry rather than numbering it.',
    expanded:
      '`expanded` is not a group key — use the `collapse` enum: ' +
      "`collapse: 'expanded'` (collapsible, starts open), `'collapsed'` (starts closed), " +
      "or `'none'` (always open, no toggle; the default record page still lets the reader fold it).",
    visibleOn:
      '`visibleOn` is not a field-group key — the section predicate slot is `visibleWhen` ' +
      '(ADR-0089 canonical spelling; re-added with its enforcement under ADR-0085 §5). ' +
      'Write `visibleWhen: <CEL>` — FALSE hides the whole group, header included.',
  },
}, {
  /**
   * Group key — referenced by `Field.group` to assign a field to this group,
   * and (since #13855) by a layout section's `group` to inherit the whole
   * group. Must be snake_case; the grammar is single-sourced as
   * `FIELD_GROUP_KEY_PATTERN` beside the derivation it belongs to, so the
   * declaring surface and the referencing surfaces cannot drift apart.
   */
  key: z.string().regex(FIELD_GROUP_KEY_PATTERN, {
    message: 'Field group key must be lowercase snake_case (e.g., "contact_info", "billing", "system")',
  }).describe('Group machine key (snake_case). Referenced by Field.group, and by a layout section\'s `group`.').meta({ title: 'Key' }),

  /** Human-readable label displayed as the group header. */
  label: z.string().describe('Group display label').meta({ title: 'Label' }),

  /**
   * The group's members, in display order: field names of this object. Written,
   * it decides which fields the group shows and in what order, on every surface
   * that renders the group (record page, create and edit forms, drawer); the
   * object's `fields` declaration order then no longer decides the order inside
   * the group, so the group can be reordered without moving any field.
   *
   * Absent, the group keeps the older rule: its members are the fields whose
   * `Field.group` names this group's `key`, in field declaration order. That
   * spelling is still read; new metadata lists members here.
   *
   * A field whose `group` names this group but that this list does not name is
   * appended after the listed members, in field declaration order, never
   * dropped. The object parse refuses a field this list names while its own
   * `group` names another group, a field two groups list, and a name this list
   * repeats. A name the object declares no field for is skipped. A group that
   * places a related list (`relatedList`) holds no fields, so it may not write
   * `fields`. Derivation: `deriveFieldGroupLayout` (field-group-layout.ts,
   * ADR-0085 §5).
   */
  fields: z.array(z.string().regex(/^[a-z_][a-z0-9_]*$/, {
    message: 'A field group\'s fields entry is a field name of this object, in snake_case (e.g. "account")',
  })).optional().describe('The group\'s members in display order (field names of this object). Written, it decides which fields the group shows and their order on the record page and the forms, without changing the order of the object\'s fields. Absent, members are the fields whose `group` names this group, in field declaration order (the older spelling, still read). A field whose `group` names this group but that the list does not name follows the listed ones. Refused: a listed field whose own `group` names another group, a field two groups list, a repeated name, and `fields` on a group with `relatedList`. A name the object does not declare is skipped.').meta({ title: 'Fields' }),

  /** Optional Lucide/Material icon name for the group header. */
  icon: z.string().optional().describe('Icon name (Lucide/Material) for the group header').meta({ title: 'Icon' }),

  /** Optional description / help text shown under the group header. */
  description: z.string().optional().describe('Optional description shown under the group header').meta({ title: 'Description' }),

  /**
   * [#39711] How many columns the group lays its fields out in on the record
   * page's details: `1` (one field a row) or `2`. The name and the meaning are
   * the page-level section's (`record:details` `sections[].columns`, the form
   * view section's `columns`): a declared value is the author's CEILING, so a
   * narrow container (a drawer, a phone) still draws one column, and a wide
   * field (long text, rich text, a repeater, a multi-file field) takes the whole
   * row of a two-column group.
   *
   * Absent, the record page keeps its own choice, as it did before the key
   * existed: there is no default, so a renderer can tell "the author said
   * nothing" apart from "the author asked for one column". A page section that
   * references the group (`{ group, columns }`) writes its own `columns`, which
   * wins on that page. Read by the record page and the field-layout designer's
   * canvas; the create and edit forms keep their own width. A group that places
   * a related list (`relatedList`) draws a table, not fields, so it may not
   * write `columns`.
   *
   * An int range rather than a union of literals, for the reason
   * `record:details` `sections[].columns` gives: the docs generator renders
   * numeric literals as quoted strings.
   */
  columns: z.number().int().min(1).max(2).optional().describe('How many columns the group lays its fields out in on the record page: 1 (one field a row) or 2. A ceiling: a narrow container (a drawer, a phone) still draws one column, and a wide field (long text, rich text, a repeater, a multi-file field) takes the whole row of a two-column group. Absent, the record page keeps its own choice (no default). A page section referencing the group with its own columns wins on that page. The create and edit forms keep their own width. Refused on a group with relatedList, which draws a table.').meta({ title: 'Columns' }),

  /**
   * [#27069] Makes this entry stand for a BODY TABLE instead of a section of
   * fields: it names one inbound relationship, the way an `ObjectSchema.relatedLists`
   * entry does (a child object, or `object.field`), and places that related
   * list's table at this position in the details column, so a quote's line
   * items can sit under its basic information with its terms after them.
   *
   * Such a group carries no fields: a field whose `group` names it is refused
   * at parse, and so is a `fields` list on it. Its name is judged exactly as a `relatedLists` entry's is (see
   * there): a child in the stack with no inbound relationship is refused
   * everywhere; a child that exists nowhere is refused at `defineStack` (save a
   * platform-prefixed name, left to the runtime) and by a metadata write that
   * names no package, and a write into a package stores it, placing nothing.
   * It names a list a group may place (`isGroupPlaceableRelationship`,
   * #27478, as amended by #35889 and #41413): any inbound `lookup` or
   * `master_detail` FK that does not declare `relatedList: false`. The group
   * makes it a body table at this position in the record page and its edit
   * state, and the parent's entry form inlines it at the same position (a
   * form whose sections name no field group keeps it below its fields,
   * #35889). Where a child's table sits is the parent's declaration, never
   * the FK's (#41407). A group naming a list its FK suppresses with
   * `relatedList: false` draws nothing at the group, so it is refused
   * wherever the child's fields are known: at `defineStack` and at the
   * runtime metadata write door (`related-list-group-not-body`), naming each
   * FK and the remedy (remove `relatedList: false` from it, name only a
   * placeable list as `object.field`, or remove the group's `relatedList`).
   * A list no group places is a tab.
   */
  relatedList: z.string().regex(RELATED_LIST_ENTRY_PATTERN, {
    error: relatedListNameError('A field group\'s relatedList is a child object name (e.g. "task") or object.field (e.g. "event.related_to"), in snake_case'),
  }).optional().describe('Places a related list\'s body table at this position in the record\'s details column instead of a section of fields: names one inbound relationship, as a relatedLists entry does (child object, or object.field when that child has more than one relationship to this object). A group with relatedList holds no fields: a field that names it as its group is refused, and so is a fields list on it. The name is judged as a relatedLists entry is: refused when its child is in the stack with no inbound lookup / master_detail field, or exists nowhere (by os validate / os build, which leave a sys_ / cloud_ / ai_ name to the runtime, and by a metadata write that names no package); a write into a package stores it, and the record page places nothing for it. Any lookup or master_detail list may be placed, and placed it is a body table: drawn here, and the parent\'s entry form inlines it here too, or below its fields when the form\'s sections name no field group; a list no group places is a tab. Where a child\'s table sits is the parent\'s declaration, never the FK\'s. A group naming a list its FK suppresses with relatedList: false draws nothing, so it is refused where the child\'s fields are known (os validate / os build and the metadata write door), naming the FK and the remedy (remove relatedList: false from it, name only a placeable list as object.field when a bare child name also names a suppressed one, or remove the group\'s relatedList).').meta({ title: 'Related List' }),

  /**
   * [#41374] How many blank lines the related list this group places starts
   * with on the parent's CREATE form: a sales order whose every order needs a
   * line opens with one ready to fill, instead of "No items yet" and an Add
   * click. Each line starts on the child's static defaults, as a line Add
   * starts (#35940), and stays an untouched line until the user edits a cell
   * of it: an untouched line is neither saved nor flagged for an empty
   * required cell, so a starting line the user leaves alone costs nothing.
   *
   * The edit form shows the stored lines and adds none, and the record page's
   * edit state is an edit. A form that draws the lines as a list with a
   * per-row form (`inlineEdit: 'form'`) starts empty: its lines open in the
   * row editor, which a blank list row cannot.
   *
   * On the placing group, not on the child's relationship field: the group is
   * what inlines the child in the form (ADR-0035 as amended 2026-11-20), and
   * how a form opens a placed grid is form layout, which sits with the
   * placement (the maintainer, 2026-12-15, #41075: 「子表放在哪里属于布局，
   * 不应该定义在字段上」). A group without `relatedList` places no lines, so
   * it may not write `initialRows`.
   */
  initialRows: z.number().int().min(1).optional().describe('How many blank lines the related list this group places (relatedList) starts with on the parent\'s create form, e.g. 1 for a sales order whose every order needs a line. Each starts on the child\'s defaults and is neither saved nor flagged until the user edits a cell of it. Create form only: the edit form shows the stored lines and adds none, and a collection drawn as a list with a per-row form (inlineEdit: \'form\') starts empty. Absent: no starting lines. Refused on a group without relatedList.').meta({ title: 'Initial Rows' }),

  /**
   * [#41414] The READ columns of the body table this group places: the child's
   * field names, in order, as the record page draws the table in the details
   * column (and in a field tab that takes the group, #41075). Labels, cell
   * types and formatting come from the child's field definitions, as a
   * `relatedLists` entry's `columns` do.
   *
   * On the placing group, not on the child's relationship field and not on the
   * `relatedLists` entry: a table is placed by the group, and naming a
   * group-placed child in `relatedLists` gives it a tab as well, so a table
   * kept deliberately tab-less (a quote's lines) had no other home for its
   * columns (ruling 7732150933, Q4: two column sets, both on the parent where
   * the table is placed; the name is the seat's naming record 7833254308,
   * since `columns` already counts a field group's layout columns). The tab
   * the list keeps reads `relatedLists[].columns`.
   *
   * Wins over the naming `relatedLists` entry's `columns` for the body
   * table; absent, the table reads those, else the child's derived columns.
   * (A tab-less table's FK `relatedListColumns`, retired in 19.1, converts
   * to this key, #41415.) A group without `relatedList` draws no table, so it may not write
   * `tableColumns`.
   */
  tableColumns: z.array(z.string({
    error: (issue) => issue.code === 'invalid_type'
      ? "A field group's tableColumns are child FIELD-NAME strings (e.g. ['product', 'amount']): labels, cell types and formatting come from the child object's field definitions."
      : undefined,
  }).min(1)).min(1).optional().describe('The columns of the table this group places (relatedList) on the record page, as field names of the child object, in order (e.g. [\'product\', \'quantity\', \'amount\']). Labels and formats come from the child\'s fields. Wins over the relatedLists entry\'s columns for this table; the list\'s tab keeps the relatedLists entry\'s columns. Absent: those, else the child\'s derived columns. Refused on a group without relatedList.').meta({ title: 'Table Columns' }),

  /**
   * [#41414] The ENTRY columns of the grid the parent's create and edit forms
   * draw for the child this group places: strict, name-keyed grid columns
   * ({@link InlineGridColumnSchema}, the shape the child FK's `inlineColumns`
   * took until #41414 retired it), so an order, quote or invoice line can be entered with other
   * columns than it is read with (ruling 7732150933, Q4: two sets).
   *
   * The only place the entry columns are written (the child FK's
   * `inlineColumns` was retired in 19.1.0 and the ADR-0087 conversion
   * `field-inline-grid-keys-to-placing-group` moves it here); absent, the grid
   * derives its columns from the child's fields. A group
   * without `relatedList` places no grid, so it may not write `formColumns`.
   */
  formColumns: z.array(InlineGridColumnSchema).min(1).optional().describe("The entry grid's columns for the child this group places (relatedList), on the parent's create and edit forms. Each entry is a strict, name-keyed column ({ name, label?, type?, … }); an identity-only entry ({ name }) takes everything else from the child's field. Absent: columns derived from the child's fields. Refused on a group without relatedList.").meta({ title: 'Form Columns' }),

  /**
   * [#41414] The FORM FACTOR of the child this group places, on the parent's
   * forms: `'grid'`, an editable line grid, or `'form'`, a list whose rows
   * open the child's full form. The form factor is form layout and sits with
   * the placement (ruling 7732150933, Q5), as `initialRows` does.
   *
   * The only place the form factor is written (the child FK's `inlineEdit`
   * was retired in 19.1.0 and moved here by the same conversion); absent, the
   * grid is drawn (#41410, Q2): the form factor is never picked from the
   * child's shape. A group without `relatedList` places nothing to
   * edit, so it may not write `inlineEdit`.
   */
  inlineEdit: z.enum(['grid', 'form']).optional().describe("How the parent's forms edit the child this group places (relatedList): 'grid' = an editable line grid, 'form' = a list whose rows open the child's full form. Absent: 'grid'. Refused on a group without relatedList.").meta({ title: 'Inline Edit' }),

  /**
   * [#41414] The child column the grid of this group's child totals: the
   * running total under the parent's form grid and the record page's edit
   * state, drawn only where declared (ruling 7720512413). The totals column
   * is the placement's, beside its columns (ruling 7732150933, Q5).
   *
   * The only place the totals column is written (the child FK's
   * `inlineAmountField` was retired in 19.1.0 and moved here by the same
   * conversion); absent, no total. A group without `relatedList` places no grid, so it may not write
   * `amountField`.
   */
  amountField: z.string().min(1).optional().describe("The child field (a number or currency field) the grid of the child this group places (relatedList) totals, on the parent's forms and the record page's edit state. Absent: no total. Refused on a group without relatedList.").meta({ title: 'Amount Field' }),

  /**
   * [#48061] Why the rows of the table this group places may stay editable
   * while an approval locks the record. A locking approval covers the record
   * and its `master_detail` children only; a `lookup` child the group draws in
   * the record body is outside the lock, which `os lint` reports as
   * `approval-detail-editable-while-pending`. Where that is meant (a hook locks
   * the rows, or they may change), this key acknowledges it: that finding, for
   * the table this group places, becomes an `info` note quoting the reason.
   *
   * Read at AUTHORING time only, as `rollupSourceUnreadableReason` is (#34664):
   * the runtime reads no part of it and it locks nothing. On the placing group
   * because the placement is what makes the rows part of the record body, and
   * one entry answers for every approval of the object. It acknowledges nothing
   * where no locking approval runs on the object or the child is a
   * `master_detail`; that is silent, since the flow may live in another package.
   */
  detailEditableWhilePendingReason: z.string()
    .refine(NON_BLANK_STRING, { message: DETAIL_EDITABLE_REASON_BLANK })
    .optional()
    .describe(
      'Authoring-time acknowledgement, read only by `os lint` and the other authoring checks (the runtime does not '
      + 'read it, and it locks nothing): why the rows of the table this group places (relatedList) need no lock of the '
      + 'approval while the record waits for approval (e.g. \'A hook on the expense refuses changes while its report '
      + 'waits\'). It turns the `approval-detail-editable-while-pending` warning for this table into an `info` note '
      + 'quoting the reason, so `os lint --strict` passes; every other finding is unchanged. It is served with the '
      + 'object\'s definition, so write nothing confidential. A blank reason is refused, and so is a reason on a group '
      + 'without relatedList.',
    ).meta({ title: 'Editable While Pending Reason' }),

  /**
   * [ADR-0085 §5] Section visibility predicate — CEL, the ADR-0089 canonical
   * spelling shared with field/action predicates. Evaluated by the form
   * renderer's section-gating contract against the record in scope: FALSE (or
   * a faulting predicate — fail-closed) hides the WHOLE group, header
   * included; TRUE (or absent) shows it. `deriveFieldGroupLayout` passes it
   * through to the derived section verbatim.
   *
   * History (ADR-0049 enforce-or-remove, both directions): the slot was
   * removed while nothing on any surface evaluated it, and re-declared
   * together with its enforcement once the section-gating consumer shipped —
   * declared = enforced on day one, both times.
   */
  visibleWhen: EvaluatedExpressionInputSchema.optional().describe(
    "Section visibility predicate (CEL) — the whole group (header included) is shown only when TRUE, else hidden (fail-closed). e.g. P`record.type == 'invoice'`",
  ).meta({ title: 'Visible When' }),

  /**
   * Declarative capability gate — the field-group twin of the action-level
   * `requiresFeature` (`ui/action.zod.ts`). Names a deployment feature flag of
   * `PUBLIC_AUTH_FEATURES` (`@objectstack/spec/kernel`), the same vocabulary
   * actions use, so a flag outside it is refused at parse. Lowered at parse
   * time into this group's `visibleWhen` by `lowerRequiresFeature` — the same
   * gate an action gets (`features.multiOrgEnabled != false` for a default-on
   * flag, `== true` for an opt-in one) — and stripped from the output, so a
   * consumer only ever sees the canonical `visibleWhen`.
   *
   * Composition with an authored `visibleWhen`: AND, the author's predicate
   * first and the gate last — `(<author predicate>) && <gate>` — so the group
   * shows only where both hold. A non-CEL `visibleWhen` refuses the pair;
   * write the combined predicate by hand.
   *
   * Both renderers bind the host's `features` root when they evaluate a
   * group's `visibleWhen` (the form's section gate and the record page's
   * `record:details`), so the lowered gate is enforced on both. Like every
   * field-group predicate it is presentation only: the fields stay readable
   * through the API.
   *
   * Fault direction: this slot is fail-closed, an action's `visible` is
   * fail-soft. A `features` scope that does not carry the flag (the console's
   * `{}` until `/auth/config` resolves, or for good if that fetch fails) makes
   * the gate fault rather than answer, so the group is HIDDEN there even for a
   * default-on flag, where the same gate on an action would show it. The group
   * appears once the host publishes the flag.
   */
  requiresFeature: z.enum(PUBLIC_AUTH_FEATURE_NAMES).optional().describe(
    "Deployment feature flag gating this group, from the same set an action's `requiresFeature` names (e.g. 'multiOrgEnabled'). Lowered at parse time into the group's `visibleWhen` (AND-composed after an authored `visibleWhen`) and stripped from the output; the whole group is hidden where the flag is off. Presentation only: the fields stay readable through the API.",
  ).meta({ title: 'Requires Feature' }),

  /**
   * [ADR-0085] Collapse behaviour of the group's rendered section. Forms, the
   * designer preview and authored record pages honour all three states as
   * written, and a print page draws every group open; the synthesized
   * (default) record page lets the reader fold every titled group, so there
   * only the first state is read (`'collapsed'` closed, `'none'` and
   * `'expanded'` open). One enum, three valid states — replaces
   * the old `defaultExpanded` flag AND the UI-dialect `collapsible`/`collapsed`
   * boolean pair, which could express contradictions and had drifted between
   * spec and renderer (spec declared a key no renderer read; renderers read
   * keys the spec rejected).
   */
  collapse: z.enum(['none', 'expanded', 'collapsed']).optional().default('none')
    .describe("[ADR-0085] Section collapse behaviour: 'none' (always open, no toggle), 'expanded' (collapsible, starts open), 'collapsed' (collapsible, starts closed). On the synthesized (default) record page the reader can fold every titled group, so there 'none' and 'expanded' both start open and only 'collapsed' starts closed.").meta({ title: 'Collapse' }),

  /**
   * @deprecated [ADR-0085 → `collapse`] Accepted as a parse-time alias:
   * `defaultExpanded: false` maps to `collapse: 'collapsed'`, `true` to
   * `'expanded'`, when `collapse` is absent. New metadata sets `collapse`.
   */
  defaultExpanded: z.boolean().optional().describe("[DEPRECATED → collapse] true → 'expanded', false → 'collapsed'.").meta({ title: 'Default Expanded' }),
  /** @deprecated [ADR-0085 → `collapse`] UI-dialect alias (pair with `collapsed`); mapped onto `collapse` at parse. */
  collapsible: z.boolean().optional().describe("[DEPRECATED → collapse] Boolean pair with `collapsed`; use the `collapse` enum.").meta({ title: 'Collapsible' }),
  /** @deprecated [ADR-0085 → `collapse`] UI-dialect alias (pair with `collapsible`); mapped onto `collapse` at parse. */
  collapsed: z.boolean().optional().describe("[DEPRECATED → collapse] true → 'collapsed' (collapsible, starts closed) on its own — it needs no `collapsible` and outranks `collapsible: false`; false → 'none', or 'expanded' beside `collapsible: true`. Use the `collapse` enum.").meta({ title: 'Collapsed' }),
  // `requiresFeature` → `visibleWhen`, the action precedent's lowering with the
  // group's slot name; the key never reaches the output.
}).transform((group, ctx) => {
  // [#39711] A table group draws no fields, so a column count on it would be
  // stored and read by nothing.
  if (group.relatedList !== undefined && group.columns !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['columns'],
      message:
        `Field group '${group.key}' places the related list '${group.relatedList}' (its \`relatedList\`), so it draws `
        + 'a table and no fields: `columns` has nothing to lay out. Remove `columns`, or set it on a group of fields. '
        + 'The table\'s own columns are `tableColumns` (field names of the child).',
    });
  }
  // [#41374] Starting lines belong to a placed related list; a group of fields
  // has none to start, so the count would be stored and read by nothing.
  if (group.relatedList === undefined && group.initialRows !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['initialRows'],
      message:
        `Field group '${group.key}' places no related list (it has no \`relatedList\`), so it has no lines to start: `
        + '`initialRows` has nothing to seed. Remove `initialRows`, or set it on the group whose `relatedList` places the child.',
    });
  }
  // [#41414] The table's columns, its form factor and its totals column belong
  // to a placed related list; a group of fields places none, so each would be
  // stored and read by nothing.
  if (group.relatedList === undefined) {
    for (const key of PLACED_LIST_ONLY_GROUP_KEYS) {
      if (group[key] === undefined) continue;
      ctx.addIssue({
        code: 'custom',
        path: [key],
        message:
          `Field group '${group.key}' places no related list (it has no \`relatedList\`), so it has no table: `
          + `\`${key}\` has nothing to apply to. Remove \`${key}\`, or set it on the group whose \`relatedList\` places the child.`,
      });
    }
  }
  // [#48061] The acknowledgement is about a placed table's rows.
  if (group.relatedList === undefined && group.detailEditableWhilePendingReason !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['detailEditableWhilePendingReason'],
      message: detailEditableReasonWithoutList(group.key),
    });
  }
  return lowerRequiresFeature(group, ctx, 'visibleWhen');
}));

/**
 * [ADR-0085, Note of 2026-11-27] One `ObjectSchema.fieldTabs` entry: a tab of
 * the standard record page holding some of this object's field groups.
 *
 * Deliberately not the form-level `FormSchema.fieldTabs` entry
 * (`@object-ui/types`), which shares the key name and claims FIELD names:
 * a record-page field tab claims GROUPS, so a field keeps its group on every
 * surface and only where the group is drawn changes. Each shape's refusal
 * names the other key. No `label` or `icon` (v1): the tab's title and icon
 * are its first group's, whose `label` is already translated.
 */
export const ObjectFieldTabSchema = lazySchema(() => strictObject({
  surface: 'this fieldTabs entry',
  history:
    'An unknown key here would be dropped silently: the tab would still draw, so the author would believe ' +
    'the setting they wrote had been applied.',
  aliases: {
    name: 'key',
    id: 'key',
    fieldGroups: 'groups',
  },
  guidance: {
    fields:
      '`fields` is the form-level `FormSchema.fieldTabs` shape (`@object-ui/types`), which claims field names. ' +
      'An object\'s `fieldTabs` entry (`ObjectSchema.fieldTabs`, the record page\'s field tabs) names field ' +
      'GROUPS: write `groups: [<fieldGroups key>, …]`, and put the fields in those groups.',
    label:
      '`label` is not a fieldTabs entry key: a record-page field tab takes its title from its first group\'s ' +
      '`label`. Order `groups` so the group whose label should title the tab comes first.',
    icon:
      '`icon` is not a fieldTabs entry key: a record-page field tab takes its icon from its first group\'s `icon`.',
    visibleWhen:
      '`visibleWhen` is not a fieldTabs entry key: a field tab is drawn when at least one of its groups is, so ' +
      'gate the groups (`fieldGroups[].visibleWhen`).',
  },
}, {
  key: z.string().regex(FIELD_GROUP_KEY_PATTERN, {
    message: 'A fieldTabs key must be lowercase snake_case (e.g., "content", "terms")',
  }).describe('The tab\'s key (snake_case). The record page addresses the tab as fields:<key>.').meta({ title: 'Key' }),
  groups: z.array(z.string().regex(FIELD_GROUP_KEY_PATTERN, {
    message: 'A fieldTabs groups entry is a fieldGroups key of this object, in snake_case (e.g., "content")',
  })).min(1, {
    message: 'A fieldTabs entry names at least one field group in `groups`',
  }).describe('The field groups this tab holds: keys of this object\'s fieldGroups, in the order the tab draws them. The first one\'s label and icon title the tab.').meta({ title: 'Groups' }),
}));

export type ObjectFieldGroup = z.input<typeof ObjectFieldGroupSchema>;
/** Post-parse shape of {@link ObjectFieldGroup} — defaults applied, transforms run (ADR-0122). */
export type ObjectFieldGroupParsed = z.infer<typeof ObjectFieldGroupSchema>;
/** One `ObjectSchema.fieldTabs` entry (objectstack#37802): a record-page field tab, `{ key, groups }`. */
export type ObjectFieldTab = z.input<typeof ObjectFieldTabSchema>;
/** Post-parse shape of {@link ObjectFieldTab} (ADR-0122). */
export type ObjectFieldTabParsed = z.infer<typeof ObjectFieldTabSchema>;

/**
 * Base Object Schema Definition
 * 
 * The Blueprint of a Business Object.
 * Represents a table, a collection, or a virtual entity.
 * 
 * @example
 * ```yaml
 * name: project_task
 * label: Project Task
 * icon: task
 * fields:
 *   project:
 *     type: lookup
 *     reference: project
 *   status:
 *     type: select
 *     options: [todo, in_progress, done]
 * enable:
 *   trackHistory: true
 *   files: true
 * ```
 */

/**
 * External Binding (ADR-0015)
 *
 * Optional per-object descriptor that binds this object to a remote table
 * on a federated datasource (one whose `schemaMode !== 'managed'`). When
 * present, the object is "external": DDL is forbidden, the table is
 * validated against the remote schema at boot, and writes require a double
 * opt-in (`datasource.external.allowWrites` **and** this `writable`).
 *
 * The cross-field invariant ("`external` only when the object's datasource
 * has `schemaMode !== 'managed'`") is not judged by THIS schema, because the
 * datasource may live in another artefact. It is judged where each half is
 * visible: the object's refinement refuses a binding whose object `datasource`
 * is the managed primary (`'default'`, also the omitted value), and
 * `defineStack` refuses one on a managed datasource the same stack declares
 * (`external-binding-datasource.ts`).
 */
export const ObjectExternalBindingSchema = strictObject({
  surface: "this object's `external` binding (ADR-0015)",
  history:
    'Until this shape was closed, these were dropped silently — the binding still parsed, so a federated ' +
    'object bound to the wrong remote table, or shipped read-only after the author had ' +
    'explicitly asked for writes.',
  aliases: {
    table: 'remoteName',
    tableName: 'remoteName',
    remoteTable: 'remoteName',
    schema: 'remoteSchema',
    columns: 'columnMap',
    skipColumns: 'ignoreColumns',
    excludeColumns: 'ignoreColumns',
  },
  guidance: {
    // The mirror image of `datasource.zod.ts`'s own `writable → allowWrites`
    // alias. ADR-0015 makes writes a DOUBLE opt-in, so the two spellings are
    // both correct — each on the other layer — and an author who learned one
    // will write it here. Getting this wrong fails open-looking: the object
    // stays read-only and nothing says why.
    allowWrites:
      '`allowWrites` is the DATASOURCE-level gate (`datasource.external.allowWrites`). ' +
      'The per-object opt-in is spelled `writable: true`. ADR-0015 requires BOTH — set ' +
      '`writable` here and `allowWrites` on the datasource; either one alone leaves the ' +
      'object read-only.',
    schemaMode:
      '`schemaMode` is a DATASOURCE key, not an object key — an object becomes external ' +
      "by being routed to a datasource whose `schemaMode !== 'managed'`. This block only " +
      'describes the remote binding once that is true.',
  },
}, {
  remoteName: z.string().optional()
    .describe('Remote table/view name. Defaults to object.name.'),
  remoteSchema: z.string().optional()
    .describe('Remote schema/database qualifier.'),
  writable: z.boolean().default(false)
    .describe('Per-object write opt-in (also requires datasource.external.allowWrites).'),
  columnMap: z.record(z.string(), z.string()).optional()
    .describe('Remote column name → local field name.'),
  introspectedAt: z.string().datetime().optional()
    .describe('Set by `os datasource introspect`; informational.'),
  ignoreColumns: z.array(z.string()).optional()
    .describe('Remote columns to skip during validation (dev convenience).'),
}).describe('External datasource binding (ADR-0015)');

export type ObjectExternalBinding = z.input<typeof ObjectExternalBindingSchema>;
/** Post-parse shape of {@link ObjectExternalBinding} — defaults applied, transforms run (ADR-0122). */
export type ObjectExternalBindingParsed = z.infer<typeof ObjectExternalBindingSchema>;

/**
 * Object form of a `userActions` CRUD override — extends the plain boolean
 * with CEL predicates so a built-in affordance can be hidden or disabled
 * against record state rather than only per object
 * (objectstack-ai/objectui#2614).
 *
 * Semantics (mirrors custom actions' `visible` / `disabled`):
 * - `enabled`      — object-level on/off, same meaning as the bare boolean.
 *                    Omitted → the `managedBy` bucket default.
 * - `visibleWhen`  — CEL over `record.*`; evaluates **false** → the button
 *                    is not rendered. Fail-closed (a faulting predicate
 *                    hides, and warns once).
 * - `disabledWhen` — CEL over `record.*`; evaluates **true** → the button
 *                    renders greyed / non-clickable. Fail-soft (a faulting
 *                    predicate leaves the button enabled).
 *
 * The predicates are advisory UI gating only — server-side enforcement
 * stays with permissions / hooks (e.g. `beforeUpdate` rejecting frozen
 * rows). Evaluation happens on the canonical CEL engine, with the record
 * bound as `record.*` (and bare fields) — the same machinery custom actions
 * already use, so authoring is identical.
 *
 * **What `record.*` binds to depends on where the affordance renders, and
 * the two cases are not the same fact** (#7692):
 * - Row affordances (`edit`, `delete`) evaluate **per row**, against that
 *   row's own record. This is the original #2614 case and the reason for
 *   the `RowCrud` name, kept for export compatibility.
 * - Toolbar affordances (`create`, `import`) have no row to bind — the
 *   record they gate does not exist yet. They evaluate **once per toolbar**
 *   against the record in scope where the toolbar renders: on a record
 *   page's related list that is the **host (parent) record**. On a
 *   standalone object list there is no record in scope, so a predicate
 *   reading `record.*` has nothing to bind and — per the fail-closed rule
 *   above — hides the button. Gate a toolbar action on parent state only
 *   where a parent is actually in scope; anything else the child row must
 *   carry itself (the denormalised parent-status snapshot pattern that
 *   `edit`/`delete` already use).
 */
export const RowCrudActionOverrideSchema = strictObject({
  surface: 'this row CRUD override',
  // Closed from birth (objectui#2614), so nothing was ever silently stripped
  // here — but the rejection was zod's own bare `Unrecognized key: "visible"`,
  // which names neither the surface nor a key to write instead. #7832.
  history:
    'This shape has been closed, so the key was never silently dropped — '
    + 'until this shape was closed, the rejection just could not tell you which key to write instead.',
  aliases: {
    // `showWhen` carries no boolean reading: whatever surface an author borrowed
    // it from, they meant a predicate, and the predicate slot here is
    // `visibleWhen`. The two keys that DO have both readings are answered by
    // `guidance` below rather than renamed, because a rename has to pick one.
    showWhen: 'visibleWhen',
  },
  guidance: {
    // The near-misses on this surface all arrive from custom row actions
    // (`actions[].visible` / `.disabled`), where ONE key takes either a boolean
    // or a CEL string. This shape splits that pair in two — `enabled` for the
    // object-level switch, `*When` for the per-record predicate — so a rename
    // cannot answer either key without guessing which form the author meant,
    // and guessing wrong just relocates the confusion (#7816's own note: point
    // the boolean reading at `enabled`, not at `visibleWhen`).
    visible:
      '`visible` is the CUSTOM row-action spelling (`actions[].visible`), where one key takes '
      + 'either form. This override splits them: write `enabled: false` for the object-level '
      + 'on/off, or `visibleWhen: <CEL over record.*>` for a per-record predicate (FALSE hides '
      + 'that row\'s button).',
    disabled:
      '`disabled` is the CUSTOM row-action spelling (`actions[].disabled`). The per-record form '
      + 'here is `disabledWhen: <CEL over record.*>` (TRUE renders that row\'s button disabled); '
      + 'there is no boolean `disabled` — switch the affordance off with `enabled: false`.',
  },
}, {
  enabled: z.boolean().optional().describe(
    'Object-level on/off for the generic affordance; same meaning as the bare boolean form. Omitted → managedBy bucket default.',
  ),
  visibleWhen: EvaluatedExpressionInputSchema.optional().describe(
    'CEL predicate over the record in scope (row record for edit/delete, host record for a related-list create/import toolbar); false → hide the button. Fail-closed.',
  ),
  disabledWhen: EvaluatedExpressionInputSchema.optional().describe(
    'CEL predicate over the record in scope (row record for edit/delete, host record for a related-list create/import toolbar); true → render the button disabled. Fail-soft.',
  ),
}).describe('Boolean-or-predicates override for a built-in CRUD affordance.');
export type RowCrudActionOverride = z.input<typeof RowCrudActionOverrideSchema>;
/** Post-parse shape of {@link RowCrudActionOverride} — defaults applied, transforms run (ADR-0122). */
export type RowCrudActionOverrideParsed = z.infer<typeof RowCrudActionOverrideSchema>;

/*
 * ── Unknown-key strictness (#4001 registered-types line) ────────────────────
 *
 * `.strict()` HERE, not only in `create()`. #1535 built the unknown-key guard
 * as a hand-rolled check inside the `create()` factory, on the reasoning that
 * "authored `*.object.ts` modules call `create()`". They do — but they are not
 * the only producer, and they are not the path most instances travel:
 * `defineStack({ objects })`, `/api/v1/meta/types/object` and the Studio form
 * all reach this schema through `parse()` / `safeParse()`, which stripped
 * unknown keys in silence for the whole time #1535 was considered fixed. The
 * founding example of #4001 — object-level `workflows: [...]` believed to wire
 * up automation, silently discarded — was still reproducible on `parse()`.
 *
 * `create()` is unaffected: its own check runs BEFORE parsing and throws a
 * richer located Error, so its message still wins where it applies.
 *
 * Safe on the read path for the same reason the other closed registered types
 * are: the ADR-0010 envelope is declared below, and `stripReadDecorations`
 * removes `_diagnostics` / `_draft` before any strict re-parse (cloud#971).
 * Verified empirically rather than assumed — every `ObjectSchema.create()` call
 * across `platform-objects` and the three example apps uses only declared
 * top-level keys.
 */
/**
 * Prescription for the retired `managedBy: 'system'` bucket (#3355, the v17
 * close-out of ADR-0103's v16 split).
 *
 * ADR-0103 split the overloaded `system` bucket ADDITIVELY: the 20 engine-owned
 * objects moved to the new explicit `engine-owned`, and the 8 admin/user-writable
 * ones stayed behind on `system`. That left the name pointing at the half it no
 * longer described — "system" on precisely the objects a user writes — which is
 * the kind of residual overload an author (especially a model author) resolves by
 * guessing. v17 finishes the split by renaming the residue to `system-data` and
 * retiring the bare value.
 *
 * Because v16 already drained the engine side, `system` → `system-data` is a
 * ONE-TO-ONE mechanical replacement: there is no judgement call in the upgrade,
 * which is why the message can prescribe a single answer.
 */
const MANAGED_BY_SYSTEM_RETIRED =
  "`object.managedBy: 'system'` was removed in @objectstack/spec 17 (ADR-0103 v17 "
  + 'addendum) — v16 moved every engine-owned object to `engine-owned`, leaving `system` '
  + 'labelling admin/user-writable platform DATA under a name that says the opposite. '
  + "Use `managedBy: 'system-data'` (platform-defined schema, admin/user-writable data; "
  + 'authz stays the DelegatedAdminGate / RLS / permission sets). Rename the value; nothing '
  + 'else about the object changes. Note `system-data` defaults to WRITABLE affordances — '
  + 'create, edit, delete and exportCsv (the old `system` default was locked) — so a '
  + '`userActions` block that existed only to re-open create/edit/delete is now redundant '
  + 'and can be deleted; keep it only to NARROW. CSV `import` is deliberately NOT in that '
  + 'default: it stays opt-in per object via `userActions: { import: true }`, which '
  + 'is what a v16 `system` object already resolved to. '
  + 'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.';

/**
 * Known-confusable schema keys → precise authoring guidance.
 *
 * ADR-0032's "no silent failure" principle applied to metadata *shape*: an
 * unknown top-level key on `ObjectSchema.create()` used to be discarded by
 * Zod's default `.strip()`, so a misauthored schema key vanished with no
 * error, no warning, and a green `tsc` — shipping dead metadata the author
 * believed they had wired up (issue #1535, object-level `workflows: [...]`).
 *
 * These entries turn the most likely mistakes into a fixable error that points
 * at the *supported* mechanism rather than a generic "unknown key".
 */
/**
 * The prescription for the retired `externalSharingModel` (#23268). The D3
 * record `object-external-sharing-model-retired` carries what the upgrading
 * author still owes.
 */
const OBJECT_EXTERNAL_SHARING_MODEL_REMOVED =
  '`object.externalSharingModel` was removed in @objectstack/spec 18 (ADR-0049 enforce-or-remove) — '
  + 'it never had an effect: no request resolves an external principal, and the external rung of the '
  + 'authorization kernel (ADR-0095) admits explicitly shared rows only, never an org-wide default, so '
  + 'the value changed no answer for anyone. Delete the key. `sharingModel` is the one org-wide '
  + 'default; a principal reaches a row it does not own through an explicit share, and an anonymous '
  + 'reader through a share link (`publicSharing`). '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` '
  + 'applies the ones it can prove, and you apply the rest by hand.';

const UNKNOWN_KEY_GUIDANCE: Record<string, string> = {
  workflows:
    '`workflows` is not an ObjectSchema field. Object-level, record-triggered ' +
    'automation is authored as a lifecycle hook (`src/objects/<name>.hook.ts`, ' +
    'wrapped in `defineHook()` from `@objectstack/spec/data`) or as a top-level ' +
    '`record_change` flow — not as `workflows[]` on the object schema.',
  workflow:
    '`workflow` is not an ObjectSchema field. Record-triggered automation is ' +
    'authored as a lifecycle hook (`src/objects/<name>.hook.ts`) or a top-level ' +
    '`record_change` flow.',
  hooks:
    '`hooks` is not an ObjectSchema field. Lifecycle hooks live in their own ' +
    '`src/objects/<name>.hook.ts` module, wrapped in `defineHook()` from ' +
    '`@objectstack/spec/data`.',
  triggers:
    '`triggers` is not an ObjectSchema field. Use a lifecycle hook ' +
    '(`src/objects/<name>.hook.ts`) or a top-level `record_change` flow.',

  // ── Tombstones for RETIRED keys (upgrade prescriptions) ────────────────
  // A retired key's error must carry the fix: the compile/validation error is
  // the one upgrade channel every consumer is guaranteed to hit — an agent
  // bumping @objectstack/spec sees THIS message, not our docs site. Each entry
  // names what replaced the key and the version/decision that removed it.
  // Tombstones age out too: drop an entry one major after the removal (#25767;
  // by then it's archaeology, not an upgrade — the protocol upgrade guide and
  // CHANGELOG.md carry the history, and the strict refusal links the guide).
  namespace:
    '`namespace` was retired (ADR-0129 D3) — the object `name` IS the canonical id ' +
    'everywhere (API, ObjectQL, REST, SDK, DB table), so there is no separate namespace ' +
    'to declare. Embed the module prefix in the name instead: `namespace: "sys", ' +
    'name: "user"` becomes `name: "sys_user"`. Until this shape was closed on the ' +
    'parse path it was stripped in silence, so an object declaring one shipped under ' +
    'the unprefixed name its author did not intend.',
  compactLayout:
    '`compactLayout` was renamed to `highlightFields` in @objectstack/spec 11.7.0 ' +
    '(ADR-0085 semantic roles) and the alias was retired in 11.9.1. ' +
    'Rename the key — the value shape (ordered field-name list) is unchanged.',
  detail:
    'The `detail` UI-hints block was removed by ADR-0085 (spec 11.7.0). Its ' +
    'jobs moved to top-level semantic roles: `detail.stageField` → `stageField` ' +
    '(string | false), `detail.highlightFields` → `highlightFields`, section ' +
    'layout → `fieldGroups` + `Field.group`. Whole-page customization is done ' +
    'by assigning a custom Page schema instead of per-page hint keys.',
  views:
    '`views` is not an ObjectSchema field: the object-level `views.form/*` and ' +
    '`views.detail/*` UI-hint dialect was never part of the spec and its ' +
    'renderer support was removed (ADR-0085). Use the semantic roles ' +
    '(`highlightFields`, `stageField`, `fieldGroups`) for hints and `listViews` ' +
    'for named list views.',
  defaultDetailForm:
    '`defaultDetailForm` was never implemented and was removed from the spec' +
    '. Curate the record page by assigning a custom Page schema; form ' +
    'layout derives from `fieldGroups` + `Field.group`.',
  softDelete:
    '`softDelete` was removed from the spec in 16.0 (ADR-0049 ' +
    'enforce-or-remove) — no soft-delete runtime read it then, so it stored ' +
    'nothing and implied restore semantics that did not exist. Remove the key: ' +
    'the recycle bin that shipped later (ADR-0148) has no per-object switch. It ' +
    'takes every by-id delete of a business object, which can then be restored ' +
    'or purged; a platform object (`sys_`, `cloud_`, `ai_`) has no bin, so its ' +
    'deletes are permanent.',
  versioning:
    '`versioning` was removed from the spec in 16.0 (ADR-0049) — no ' +
    'record-versioning engine ever read it (it snapshotted no history). ' +
    FIELD_HISTORY_PRESCRIPTION + ' For retention, use a data lifecycle ' +
    'policy (`lifecycle`).',
  search:
    '`search` (the SearchConfig block) was removed from the spec in 16.0 ' +
    '(ADR-0049) — no search-engine config was consumed. Declare the ' +
    'indexed fields with `searchableFields` (ADR-0061); records stay queryable ' +
    'via the normal data API regardless.',
  recordName:
    '`recordName` was removed from the spec in 16.0 (ADR-0049) — it was ' +
    'never read. Auto-naming is modelled as a `Field` of type \'autonumber\' ' +
    '(with `autonumberFormat`) designated as the object\'s `nameField`.',
  keyPrefix:
    '`keyPrefix` was removed from the spec in 16.0 (ADR-0049) — record ' +
    'ids are not prefixed from it (no Salesforce-style key-prefix runtime). ' +
    'Remove the key; it had no effect.',
  tags:
    '`tags` (object-level categorization) was removed from the spec (' +
    'ADR-0049) — it had no runtime reader. Remove the key; use `managedBy` for ' +
    'lifecycle bucketing or a real field for per-record tagging.',
  active:
    '`active` was removed from the spec (ADR-0049) — no runtime reader ' +
    'gated on it, so an "inactive" object was still fully queryable and usable. ' +
    'Remove the key; gate availability with permissions/sharing instead.',
  abstract:
    '`abstract` was removed from the spec (ADR-0049) — object ' +
    'inheritance/abstraction is not implemented, so an abstract object still ' +
    'got a table and was instantiable. Remove the key.',
};

/**
 * [#14892 — maintainer ruling 2026-09-05, option A] A `tree` field's
 * `reference`, when present, must name the object that declares it.
 *
 * A hierarchy is parent/child WITHIN one object, and that is what every reader
 * of the type assumes: the tree renderer's parent-pointer auto-detection takes
 * the first `type: 'tree'` field as this object's own parent column, and
 * `deleteBehavior` materialises on `tree` beside `lookup` because a
 * self-referential hierarchy is a relation whose cascade is exactly the
 * intended semantics. `reference` stays OPTIONAL on a `tree` — under this rule
 * it is a redundant self-annotation — so absence is accepted; a value naming
 * any OTHER object is refused here, where the declaring object's name is known
 * (`FieldSchema` never sees it), rather than parsing green and rendering as a
 * parent pointer into a table it does not point at. A link to a different
 * object is a `lookup`. Applied at both doors that carry a field map —
 * `ObjectSchema` (own name = `name`) and `ObjectExtensionSchema` (own name =
 * `extend`) — so an extension cannot merge the shape the object refuses.
 * Pinned in `tree-reference-self-only.test.ts`; the kernel predicate that
 * reads the same rule is `hasDetectableParentField`
 * (`kernel/functional-completeness.ts`).
 */
function refuseForeignTreeReference(ownName: unknown, fields: unknown, ctx: z.RefinementCtx): void {
  if (typeof ownName !== 'string' || fields === null || typeof fields !== 'object') return;
  for (const [fieldName, def] of Object.entries(fields as Record<string, unknown>)) {
    if (def === null || typeof def !== 'object') continue;
    const { type, reference } = def as { type?: unknown; reference?: unknown };
    if (type !== 'tree' || reference === undefined || reference === ownName) continue;
    ctx.addIssue({
      code: 'custom',
      path: ['fields', fieldName, 'reference'],
      message:
        `tree field \`${fieldName}\` on object \`${ownName}\` references \`${String(reference)}\`, `
        + 'but a `tree` field\'s `reference` must name the declaring object itself — a hierarchy is '
        + 'parent/child within one object. Drop `reference` (it is optional on a `tree`), set it to '
        + `'${ownName}', or declare a \`lookup\` if a link to a different object was meant.`,
    });
  }
}

/**
 * [#23065] The field map with every `tree` field that names no `reference`
 * given the declaring object's name as its `reference` — the self-reference the
 * contract already reads it as, written down.
 *
 * A `tree` is parent/child WITHIN one object ({@link refuseForeignTreeReference}),
 * so its target is a fact of the field's POSITION, not of the field: `FieldSchema`
 * sees one field and cannot supply it, and neither can `referenceTargetOf`
 * (`field-value.zod.ts`), which reads a field alone. Left absent, every reader of
 * the target answered "no target" for a declaration the contract accepts and
 * whose refusal tells authors to write (`Drop \`reference\``): the referential
 * delete walk skipped it, so the materialized `deleteBehavior` was inert and a
 * parent delete left its children holding the deleted id; the write-time
 * reference check, `expand` and nested relation conditions treated it as
 * targetless. So the target is materialized where the declaring object's name
 * IS known, and every reader then sees an ordinary self-reference — one reading,
 * no reader-side fallback:
 *
 *  - `ObjectSchema` and `ObjectExtensionSchema` run it as an `.overwrite` after
 *    their refinements (own name = `name` / `extend`), so every parsed object —
 *    `defineStack`, `ObjectSchema.create()`, a built artifact — carries it;
 *  - the engine's object registry runs it at registration, because a metadata
 *    save stores the authored body verbatim and a raw registration is never
 *    parsed, and both reach the registry without the parse's output.
 *
 * Absence is the two spellings a contract admits for "names no target":
 * `undefined` (what `FieldSchema`'s `.optional()` admits) and `null` (what the
 * blueprint's `StrictField` admits). Every other value is returned untouched,
 * so the two doors cannot disagree about it:
 *
 *  - `''` is NOT absence here. The parse refuses it on a `tree` as a foreign
 *    target (`refuseForeignTreeReference` passes only an absent key or the own
 *    name), so the registry leaves it as written rather than repairing,
 *    unparsed, a value the contract refuses; the carrier reader then reads it
 *    as naming nothing, exactly as before this helper existed;
 *  - a foreign name is `refuseForeignTreeReference`'s to refuse, and a
 *    non-string value is the carrier reader's to refuse loudly.
 *
 * The key lands at its `FieldSchema` shape position,
 * so a parsed referenceless `tree` is byte-identical to one that wrote its own
 * name, and a re-parse is a no-op.
 *
 * Returns `fields` itself when no field needs it, so the common case allocates
 * nothing; otherwise a shallow copy with copies of the fields it stamped.
 *
 * @param ownName The declaring object's name (an extension's `extend`).
 * @param fields  The object's field map, keyed by field name.
 */
export function materializeTreeSelfReferences<F>(ownName: unknown, fields: F): F {
  if (typeof ownName !== 'string' || ownName === '') return fields;
  if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) return fields;
  let stamped: Record<string, unknown> | undefined;
  for (const [fieldName, def] of Object.entries(fields as Record<string, unknown>)) {
    if (def === null || typeof def !== 'object') continue;
    const { type, reference } = def as { type?: unknown; reference?: unknown };
    if (type !== 'tree' || !(reference === undefined || reference === null)) continue;
    stamped ??= { ...(fields as Record<string, unknown>) };
    stamped[fieldName] = withReferenceAtShapePosition(def as Record<string, unknown>, ownName);
  }
  return (stamped ?? fields) as F;
}

/**
 * `def` with `reference: target` inserted where `FieldSchema`'s shape declares
 * the key: before the first key the shape declares after it. Parse output is in
 * shape order, so the result is the parse output of the same field with
 * `reference` written.
 */
function withReferenceAtShapePosition(def: Record<string, unknown>, target: string): Record<string, unknown> {
  const order = Object.keys((FieldSchema as unknown as { shape: Record<string, unknown> }).shape);
  const declaredAfter = new Set(order.slice(order.indexOf('reference') + 1));
  const out: Record<string, unknown> = {};
  let placed = false;
  for (const [key, value] of Object.entries(def)) {
    if (key === 'reference') continue;
    if (!placed && declaredAfter.has(key)) {
      out.reference = target;
      placed = true;
    }
    out[key] = value;
  }
  if (!placed) out.reference = target;
  return out;
}

/**
 * The field types an object's `imageField` may name: the two whose stored
 * value IS a picture. One list, read by the refusal below and spelled into its
 * prescription, so the accepted set and the text that names it cannot drift.
 */
const IMAGE_FIELD_TYPES: readonly FieldType[] = ['image', 'avatar'];

/**
 * [#21182 — ruling A on objectstack-ai/hotcrm#1199] `imageField`, when
 * present, must name a field THIS object declares whose type is `image` or
 * `avatar`.
 *
 * Judged here for the reason {@link refuseForeignTreeReference} is: only the
 * object holds the field map the pointer resolves against, and every authoring
 * door parses through this schema — `defineStack({ objects })` binds it
 * element-wise (`ObjectSchema.create()` runs the same parse), `os validate`
 * parses the stack through `ObjectStackDefinitionSchema`, and the metadata
 * save door resolves the `object` type to this schema
 * (`getMetadataTypeSchema('object')`). So a bad pointer is refused loudly at
 * authoring and at publish alike, and no reader of the key ever needs a
 * tolerance for one (Prime Directive #12).
 *
 * Two refusals, each one located issue at `['imageField']`:
 *
 *  - the name is not a key of `fields` — a pointer into nothing;
 *  - the name resolves, and the field is any type but `image` / `avatar` — a
 *    `text` URL column or a `file` attachment is not a declared picture, and a
 *    renderer that guessed it was would be the consumer-side tolerance this
 *    rule exists to make unnecessary.
 *
 * Judged against the AUTHORED field map only. No registry-injected system
 * column is an `image` or `avatar` field, so widening the existence half to
 * the injected set (the #5378 move the semantic-role lints make) could only
 * turn "not declared" into "wrong type" for the same refused value. Not judged
 * on `ObjectExtensionSchema`: an extension cannot declare `imageField` (its
 * strict shape refuses the key), so the pointer is only ever the owning
 * object's own. Pinned in `object-image-field.test.ts`.
 */
function refuseNonPictureImageField(
  ownName: unknown,
  imageField: unknown,
  fields: unknown,
  ctx: z.RefinementCtx,
): void {
  if (typeof imageField !== 'string') return;
  const objectName = typeof ownName === 'string' ? ownName : '<unnamed>';
  const accepted = IMAGE_FIELD_TYPES.map((t) => `\`${t}\``).join(' or ');
  const prescription =
    `\`imageField\` must name a field of this object whose type is ${accepted} — point it at one `
    + '(declare one with `Field.image()` or `Field.avatar()` if the object has none), or remove `imageField`.';
  const declared = fields !== null && typeof fields === 'object'
    && Object.prototype.hasOwnProperty.call(fields, imageField);
  if (!declared) {
    ctx.addIssue({
      code: 'custom',
      path: ['imageField'],
      message:
        `\`imageField\` names \`${imageField}\`, but object \`${objectName}\` declares no field `
        + `\`${imageField}\`. ${prescription}`,
    });
    return;
  }
  const type = ((fields as Record<string, unknown>)[imageField] as { type?: unknown } | null)?.type;
  if (typeof type === 'string' && (IMAGE_FIELD_TYPES as readonly string[]).includes(type)) return;
  ctx.addIssue({
    code: 'custom',
    path: ['imageField'],
    message:
      `\`imageField\` names \`${imageField}\`, a \`${String(type)}\` field on object \`${objectName}\`, `
      + `which is not a picture. ${prescription}`,
  });
}

/**
 * [ADR-0144 D2] A `record`-mode amount's `currencyConfig.currencyField` names
 * the field THIS object declares that holds each record's currency: a `text`
 * field carrying `valueDomain: 'iso_4217_currency'`. The amount stays a bare
 * number (ADR-0104 D1); the code field is the only place its currency lives,
 * so a pointer into nothing, into a non-text field or into an unconstrained
 * text field would parse and give the amount a currency no write ever checks.
 *
 * `CurrencyConfigSchema` sees one config at a time and refuses the half it
 * can see (a `record` config with no pointer, a pointer under another mode);
 * what the pointer names is judged here, beside
 * {@link refuseNonPictureImageField}, for the same reason: only the object
 * holds the field map. Judged for every field whose config is `record`, so a
 * `formula` declaring `returnType: 'currency'` meets it in the same shape.
 *
 * Three refusals, one located issue per offending field at
 * `['fields', <field>, 'currencyConfig', 'currencyField']`, each carrying the
 * prescription and the object's candidate fields:
 *
 *  - the name is not a declared field (or is the amount itself);
 *  - the field's type is not one that may declare a value domain
 *    (`VALUE_DOMAIN_FIELD_TYPES`, field.zod.ts — `text` alone today; the ADR's
 *    "text field" rests on that set, so this door reads it rather than
 *    repeating the literal);
 *  - the field is of such a type without `valueDomain: 'iso_4217_currency'`.
 *
 * Amended 2026-11-09 (#31743, ruling A): a two-segment pointer
 * `PARENT_FIELD.CODE_FIELD` follows the parent's code instead, and is judged
 * by {@link refuseDishonestRecordCurrencyPath}; the three refusals above are
 * for the one-segment pointer.
 *
 * Judged against the AUTHORED field map. Not judged on
 * `ObjectExtensionSchema`: an extension's fields merge into an object it does
 * not hold, so its pointer may name a field only the owner declares.
 */
function refuseDishonestRecordCurrencyField(
  ownName: unknown,
  fields: unknown,
  ctx: z.RefinementCtx,
): void {
  if (fields === null || typeof fields !== 'object') return;
  const objectName = typeof ownName === 'string' ? ownName : '<unnamed>';
  const map = fields as Record<string, { type?: unknown; valueDomain?: unknown; currencyConfig?: unknown } | null>;
  const isCodeType = (type: unknown): boolean => typeof type === 'string' && VALUE_DOMAIN_FIELD_TYPES.has(type);
  const codeTypes = [...VALUE_DOMAIN_FIELD_TYPES].map((t) => `\`${t}\``).join(' or ');
  const isCodeField = (f: (typeof map)[string]): boolean =>
    isCodeType(f?.type) && f?.valueDomain === 'iso_4217_currency';
  for (const [name, field] of Object.entries(map)) {
    const config = field?.currencyConfig as { currencyMode?: unknown; currencyField?: unknown } | undefined;
    if (config?.currencyMode !== 'record' || typeof config.currencyField !== 'string') continue;
    // A `count` roll-up may carry no currency at all, so its pointer is not
    // worth judging: {@link refuseUnadmittedSummaryCurrency} refuses the whole
    // config, once.
    if (summaryRollupOf(field)?.function === 'count') continue;
    const target = config.currencyField;
    const candidates = Object.keys(map).filter((k) => k !== name && isCodeField(map[k]!));
    const prescription =
      `\`currencyField\` must name a ${codeTypes} field of this object declaring \`valueDomain: 'iso_4217_currency'\` — `
      + (candidates.length > 0
        ? `candidates: ${candidates.map((c) => `\`${c}\``).join(', ')}.`
        : 'the object has none; declare one, conventionally `currency_code: Field.text({ valueDomain: \'iso_4217_currency\' })`.');
    const path = ['fields', name, 'currencyConfig', 'currencyField'];
    if (target.includes('.')) {
      refuseDishonestRecordCurrencyPath(objectName, name, field, target, map, path, ctx);
      continue;
    }
    const declared = target !== name && Object.prototype.hasOwnProperty.call(map, target);
    if (!declared) {
      ctx.addIssue({
        code: 'custom',
        path,
        message: `\`${name}.currencyConfig.currencyField\` names \`${target}\`, but object \`${objectName}\` declares no `
          + `other field \`${target}\`. ${prescription}`,
      });
      continue;
    }
    const type = map[target]?.type;
    if (!isCodeType(type)) {
      ctx.addIssue({
        code: 'custom',
        path,
        message: `\`${name}.currencyConfig.currencyField\` names \`${target}\`, a \`${String(type)}\` field on object `
          + `\`${objectName}\`; a record currency is an ISO 4217 code in a ${codeTypes} field. ${prescription}`,
      });
      continue;
    }
    if (!isCodeField(map[target]!)) {
      ctx.addIssue({
        code: 'custom',
        path,
        message: `\`${name}.currencyConfig.currencyField\` names \`${target}\`, a \`${String(type)}\` field on object \`${objectName}\` `
          + `that does not declare \`valueDomain: 'iso_4217_currency'\`, so a write could store any string as the `
          + `currency. Add \`valueDomain: 'iso_4217_currency'\` to \`${target}\`, or point at another field. ${prescription}`,
      });
    }
  }
}

/**
 * [ADR-0158 U4, L3; Open item 8, ruled A] A `record`-mode quantity's
 * `unitConfig.unitField` names the field THIS object declares that holds each
 * row's unit code: a `text` field. The quantity stays a bare number (ADR-0104
 * D1); the code field is the only place its unit lives, so a pointer into
 * nothing or into a non-text field would parse and give the quantity a unit
 * no write ever checks.
 *
 * `UnitConfigSchema` (field.zod.ts) sees one config at a time and refuses the
 * half it can see; what the pointer names is judged here, beside
 * {@link refuseDishonestRecordCurrencyField}, for the same reason: only the
 * object holds the field map. One located issue per offending field at
 * `['fields', <field>, 'unitConfig', <key>]`:
 *
 *  - a two-segment pointer: following a parent's unit through `master_detail`
 *    is reserved, not admitted (L3: "a child cannot follow its parent's unit
 *    yet");
 *  - the name is not a declared field (or is the quantity itself);
 *  - the field is not a `text` field;
 *  - the field declares `unitConfig` itself. L3: "That field carries no
 *    marker … the pointer is the declaration". Open item 8's marker
 *    (`unitMode: 'code'`) is for a code field no quantity points at, so one
 *    field never carries two declarations of what it holds;
 *  - the field declares a `valueDomain`: a second vocabulary for the same
 *    column, the pairing `FieldSchema` refuses beside the `code` marker;
 *  - two quantities sharing one unit field declare different `unitDimension`
 *    values (L3, the check {@link refuseDishonestHomeAmount} makes for amounts
 *    sharing a rate field): one column holds one code per row, so it cannot
 *    satisfy two dimensions.
 *
 * Judged against the AUTHORED field map. Not judged on
 * `ObjectExtensionSchema`, for the reason
 * {@link refuseDishonestRecordCurrencyField} gives.
 */
function refuseDishonestRecordUnitField(
  ownName: unknown,
  fields: unknown,
  ctx: z.RefinementCtx,
): void {
  if (fields === null || typeof fields !== 'object') return;
  const objectName = typeof ownName === 'string' ? ownName : '<unnamed>';
  type UnitConfigView = { unitMode?: unknown; unitField?: unknown; unitDimension?: unknown };
  const map = fields as Record<string, { type?: unknown; unitConfig?: UnitConfigView; valueDomain?: unknown } | null>;
  const isText = (name: string): boolean => map[name]?.type === 'text';
  const dimensionOwner = new Map<string, { quantity: string; dimension: string }>();
  for (const [name, field] of Object.entries(map)) {
    const config = field?.unitConfig;
    if (config?.unitMode !== 'record' || typeof config.unitField !== 'string') continue;
    const target = config.unitField;
    const path = ['fields', name, 'unitConfig', 'unitField'];
    const at = `\`${name}.unitConfig.unitField\` names \`${target}\``;
    const candidates = Object.keys(map).filter(
      (k) => k !== name && isText(k) && map[k]?.unitConfig === undefined && map[k]?.valueDomain === undefined,
    );
    const prescription =
      '`unitField` must name a `text` field of this object that holds each record\'s unit code — '
      + (candidates.length > 0
        ? `candidates: ${candidates.map((c) => `\`${c}\``).join(', ')}.`
        : 'the object has none; declare one, conventionally `unit_code: Field.text()`.');
    if (target.includes('.')) {
      ctx.addIssue({
        code: 'custom',
        path,
        message: `${at}, a path, and a child cannot follow its parent's unit yet: \`unitField\` names one field of `
          + 'this object. Give this object its own unit code field and point at it. The form '
          + '`PARENT_FIELD.UNIT_FIELD` is reserved until an amendment of ADR-0158 admits it.',
      });
      continue;
    }
    if (target === name || !Object.prototype.hasOwnProperty.call(map, target)) {
      ctx.addIssue({
        code: 'custom',
        path,
        message: `${at}, but object \`${objectName}\` declares no other field \`${target}\`. ${prescription}`,
      });
      continue;
    }
    if (!isText(target)) {
      ctx.addIssue({
        code: 'custom',
        path,
        message: `${at}, a \`${String(map[target]?.type)}\` field on object \`${objectName}\`; a unit is stored as its `
          + `code (for example 'KGM'), never as a record id, in a \`text\` field. ${prescription}`,
      });
      continue;
    }
    if (map[target]?.unitConfig !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path,
        message: `${at}, a field that declares \`unitConfig\` itself. The pointer is the declaration: a field a `
          + `quantity points at holds that quantity's unit and carries no marker of its own. Delete \`unitConfig\` `
          + `from \`${target}\`, and declare any \`unitDimension\` on \`${name}\`.`,
      });
      continue;
    }
    // The same pairing FieldSchema refuses on a `code` marker, reached through
    // the pointer: a unit field and a value domain are two vocabularies for
    // one column (L3: the field a quantity points at carries no marker).
    if (map[target]?.valueDomain !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path,
        message: `${at}, a \`text\` field that declares \`valueDomain: '${String(map[target]?.valueDomain)}'\`, another `
          + 'vocabulary. One column holds one kind of code: as this quantity\'s unit field it would be judged against two '
          + 'lists, and a value would pass only where they happen to share a spelling (`MMK` is both a unit and an ISO '
          + '4217 currency code), meaning two things at once. A field a quantity points at carries no marker of its '
          + `own: delete \`valueDomain\` from \`${target}\`, or point \`${name}\` at another field. ${prescription}`,
      });
      continue;
    }
    if (typeof config.unitDimension !== 'string') continue;
    const holder = dimensionOwner.get(target);
    if (holder === undefined) {
      dimensionOwner.set(target, { quantity: name, dimension: config.unitDimension });
    } else if (holder.dimension !== config.unitDimension) {
      ctx.addIssue({
        code: 'custom',
        path: ['fields', name, 'unitConfig', 'unitDimension'],
        message: `\`${name}.unitConfig.unitDimension\` is \`'${config.unitDimension}'\`, but \`${holder.quantity}\` shares `
          + `its unit field \`${target}\` and declares \`'${holder.dimension}'\`. One column holds one code per record, `
          + `so it cannot be a unit of both. Declare the same \`unitDimension\` on both, or give \`${name}\` its own `
          + 'unit field.',
      });
    }
  }
}

/** A field's machine name, the grammar each segment of a two-segment `currencyField` is held to. */
const RECORD_CURRENCY_PATH_SEGMENT = /^[a-z_][a-z0-9_]*$/;

/**
 * [ADR-0144 D2, amended 2026-11-09 by #31743] The half of a two-segment
 * `currencyField` (`PARENT_FIELD.CODE_FIELD`) that the amount's own object can
 * see. Ruling A, recorded in 6739066323: "`currencyField` may name
 * `<master_detail field>.<parent code field>`, so a child follows its
 * parent's currency by construction". The amended D2 note: "The two-segment
 * form is admitted only when its first segment is a `master_detail` field of
 * the amount's own object and its second names, on that field's target
 * object, a code field of the kind the first bullet requires. The ruling
 * names `master_detail` only, so a path through a `lookup` stays refused."
 *
 * Refused here, at the pointer, each with its remedy:
 *
 *  - a spelling other than two field machine names joined by one dot (three
 *    or more segments, or an empty or non-snake_case one). Judged at this
 *    door alone, never on `CurrencyConfigSchema`, so the surfaces that see
 *    one config (a standalone `field`, the exported config schema, an
 *    extension's fields) parse a dotted pointer as they did before;
 *  - a `summary` naming a path. The roll-up sits on the parent and is in the
 *    parent's currency (D6, amended), whose code field is the roll-up's own
 *    sibling, so it names that field in one segment;
 *  - segment 1 is no declared field of this object;
 *  - segment 1 is a `lookup` (the ruling names `master_detail` only) or any
 *    other non-`master_detail` field.
 *
 * Segment 2 lives on the object segment 1 references, which this object does
 * not hold: `defineStack`'s cross-reference pass judges it where the stack
 * holds both (`collectRecordCurrencyPathErrors`, stack.zod.ts), and the
 * engine registry judges it, in the same words (`record-currency-path.ts`), at
 * a single metadata save or publish after the cold boot
 * (`record-currency-aggregate-door.ts`, `@objectstack/objectql`).
 */
function refuseDishonestRecordCurrencyPath(
  objectName: string,
  name: string,
  field: { type?: unknown } | null,
  target: string,
  map: Record<string, { type?: unknown; reference?: unknown } | null>,
  path: (string | number)[],
  ctx: z.RefinementCtx,
): void {
  const segments = target.split('.');
  const at = `\`${name}.currencyConfig.currencyField\` names \`${target}\``;
  // The spelling: exactly two field machine names. Judged here and not on
  // `CurrencyConfigSchema`, so a standalone field, the exported config schema
  // and an extension's fields accept a dotted pointer exactly as before the
  // amendment, and this card refuses nothing they parsed (a widening only).
  const shape =
    'A `currencyField` path is `PARENT_FIELD.CODE_FIELD`: a `master_detail` field of this object, one dot, and the '
    + 'code field on the parent object it references. It names one hop, so a child follows its own parent and no '
    + 'further; to read a grandparent\'s code, give the parent its own code field and follow that.';
  if (segments.length > 2) {
    ctx.addIssue({
      code: 'custom',
      path,
      message: `${at}, a path of ${segments.length} segments, and a path is two. ${shape}`,
    });
    return;
  }
  const bad = segments.filter((s) => !RECORD_CURRENCY_PATH_SEGMENT.test(s));
  if (bad.length > 0) {
    ctx.addIssue({
      code: 'custom',
      path,
      message: `${at}, and `
        + (bad.includes('') ? 'one of its two segments is empty' : `\`${bad[0]}\` is not a field's machine name (snake_case)`)
        + `. ${shape}`,
    });
    return;
  }
  const [via, code] = segments as [string, string];
  if (field?.type === 'summary') {
    ctx.addIssue({
      code: 'custom',
      path,
      message: `${at}, a path, on a \`summary\` field of object \`${objectName}\`. A roll-up through a \`master_detail\` `
        + 'totals children that follow THIS record\'s currency, so it is in the currency this object\'s own code field '
        + `holds: name that field in one segment (\`currencyField: '${code}'\` if it is this object's code field).`,
    });
    return;
  }
  const masters = Object.keys(map).filter((k) => k !== name && (map[k] as { type?: unknown } | null)?.type === 'master_detail');
  const candidates = masters.length > 0
    ? `candidates: ${masters.map((m) => `\`${m}.${code}\``).join(', ')}.`
    : 'the object has none; a child follows a parent only through a `master_detail` field.';
  const remedy = 'A `currencyField` path starts at a `master_detail` field of this object, whose parent holds the code — '
    + candidates;
  const viaField = Object.prototype.hasOwnProperty.call(map, via) && via !== name ? map[via] : undefined;
  if (viaField === undefined) {
    ctx.addIssue({
      code: 'custom',
      path,
      message: `${at}, but object \`${objectName}\` declares no other field \`${via}\`. ${remedy}`,
    });
    return;
  }
  if (viaField?.type !== 'master_detail') {
    ctx.addIssue({
      code: 'custom',
      path,
      message: `${at}, and \`${via}\` is a \`${String(viaField?.type)}\` field on object \`${objectName}\`. `
        + (viaField?.type === 'lookup'
          ? 'Only a `master_detail` carries a child to its parent\'s currency: a lookup may be blank, and the amount '
            + `would then have no currency. Make \`${via}\` a \`master_detail\` field, or give \`${objectName}\` its own `
            + 'code field. '
          : '')
        + remedy,
    });
  }
}

/** A `summary` field's `summaryOperations`, or `undefined` for any other field (or a roll-up with none). */
function summaryRollupOf(field: unknown): { function?: unknown; object?: unknown; field?: unknown } | undefined {
  if (field === null || typeof field !== 'object' || (field as { type?: unknown }).type !== 'summary') return undefined;
  const ops = (field as { summaryOperations?: unknown }).summaryOperations;
  return ops !== null && typeof ops === 'object' ? (ops as { function?: unknown; object?: unknown; field?: unknown }) : undefined;
}

/**
 * [ADR-0144 D6, amended 2026-11-09 by #31743] The half of "a `summary` carries
 * a currency only where one is admitted" that the summary's own object can
 * see. Ruling A admits one roll-up in the parent's currency: "A `summary`
 * rolled up through that same master_detail is single-currency by
 * construction, and is admitted in the parent's currency"; every other
 * roll-up keeps D6's first bullet. The refusal set is the spec seat's claim
 * amend 1 on #31958 (record 6746006322), after measuring which modes a reader
 * consumes on a summary:
 *
 *  - a `count` roll-up refuses every mode, `fixed` included. A count is a
 *    number of rows, never an amount, so a currency on it is wrong whichever
 *    reader sees it (the analytics layer relays both a `fixed` code and a
 *    `record` pointer for any field type);
 *  - `dynamic` is admitted on a `sum` / `min` / `max` / `avg` roll-up of an
 *    amount in the home currency only: a child `currency` field in `dynamic`
 *    mode (#33659 admitted a stored home amount, "a `dynamic`-mode currency
 *    field" by ADR-0144 D8 rule 5; seat ruling record 7000258793 admits every
 *    such field), or a child `sum` / `min` / `max` / `avg` summary that itself
 *    declares `dynamic` (#39070, seat word 7606566574; its own roll-up is
 *    judged the same way, and a chain that returns to itself is refused). Every row of it is in the organization's
 *    home currency (`localization.currency`), so its total is too, and the Console's roll-up
 *    faces draw a `dynamic` summary in that currency, as a metric tile over the
 *    same field does. Whether the child field is such an amount needs the
 *    child object, so this door lets a
 *    `dynamic` roll-up through only when its `summaryOperations` names a child
 *    object and field, and `defineStack`'s cross-reference pass judges the
 *    rest (`collectRecordCurrencyPathErrors`, stack.zod.ts). A `dynamic`
 *    summary that names no child amount, or carries a `defaultCurrency` (which
 *    `dynamic` never reads, and which would name the home currency in
 *    metadata), is refused here. An absent `currencyMode` parses as
 *    `dynamic`, so `{}` meets the same rule;
 *  - `record` on a roll-up that reads no child amount (no `summaryOperations`)
 *    is refused: it is not the admitted roll-up, whatever it names.
 *
 * `fixed` stays accepted on a `sum` / `min` / `max` / `avg` roll-up: the
 * analytics layer reads its code (`assertMeasureCurrenciesCoherent` refuses a
 * measure labelling it another currency), and a fixed roll-up over amounts in
 * that one currency is honest. Whether a `record` or a `dynamic` roll-up is
 * the admitted one needs the child object, so `defineStack`'s
 * cross-reference pass judges it (`collectRecordCurrencyPathErrors`,
 * stack.zod.ts).
 *
 * Judged on the authored object only, as the other currency doors are: a
 * standalone `FieldSchema`, `CurrencyConfigSchema` and an extension's fields
 * parse what they parsed before.
 */
function refuseUnadmittedSummaryCurrency(
  ownName: unknown,
  fields: unknown,
  ctx: z.RefinementCtx,
): void {
  if (fields === null || typeof fields !== 'object') return;
  const objectName = typeof ownName === 'string' ? ownName : '<unnamed>';
  for (const [name, field] of Object.entries(fields as Record<string, unknown>)) {
    if (field === null || typeof field !== 'object' || (field as { type?: unknown }).type !== 'summary') continue;
    const config = (field as { currencyConfig?: unknown }).currencyConfig;
    if (config === null || typeof config !== 'object') continue;
    const mode = (config as { currencyMode?: unknown }).currencyMode ?? 'dynamic';
    const ops = summaryRollupOf(field);
    const at = `\`${name}\` is a \`summary\` field of object \`${objectName}\``;
    const path = ['fields', name, 'currencyConfig'];
    const admitted =
      'A roll-up carries a currency in three cases only: `currencyMode: \'fixed\'` when every amount it reads is in that '
      + 'one currency; `currencyMode: \'record\'` naming this object\'s own code field when it rolls up, through a '
      + '`master_detail`, child amounts whose `currencyField` follows this record through that very field '
      + '(`MASTER_DETAIL_FIELD.CODE_FIELD`); and `currencyMode: \'dynamic\'` (no `defaultCurrency`) when it rolls up an '
      + 'amount in the organization\'s home currency, a child `currency` field in `dynamic` mode (a stored home amount '
      + 'included) or a child `sum` / `min` / `max` / `avg` summary that itself declares `currencyMode: \'dynamic\'`.';
    if (ops?.function === 'count') {
      ctx.addIssue({
        code: 'custom',
        path,
        message: `${at} that counts child rows (\`function: 'count'\`) and declares \`currencyMode: '${String(mode)}'\`. `
          + 'A count is a number of rows, never an amount, so it has no currency: delete `currencyConfig`. '
          + admitted,
      });
      continue;
    }
    if (mode === 'dynamic') {
      const namesChild = ops !== undefined && typeof ops.object === 'string' && typeof ops.field === 'string';
      const named = (config as { defaultCurrency?: unknown }).defaultCurrency;
      // [#33659] The admitted `dynamic` roll-up reads an amount in the home
      // currency; the child object says whether it does, so the stack pass
      // judges that half.
      if (namesChild && named === undefined) continue;
      ctx.addIssue({
        code: 'custom',
        path,
        message: `${at} declaring \`currencyMode: 'dynamic'\` (an absent \`currencyMode\` is \`dynamic\`)`
          + (named !== undefined
            ? ` with \`defaultCurrency: '${String(named)}'\`. \`dynamic\` reads no \`defaultCurrency\`, and metadata never `
              + 'names the home currency: delete `defaultCurrency`, or declare `currencyMode: \'fixed\'` if every amount '
              + 'it reads is in that one currency. '
            : ' with no `summaryOperations` naming a child field, so it rolls up no amount in the organization\'s home '
              + 'currency that would put it there: delete `currencyConfig`, or declare the roll-up. ')
          + admitted,
      });
      continue;
    }
    if (mode === 'record' && (ops === undefined || typeof ops.object !== 'string' || typeof ops.field !== 'string')) {
      ctx.addIssue({
        code: 'custom',
        path,
        message: `${at} declaring \`currencyMode: 'record'\` with no \`summaryOperations\` naming a child amount, so it `
          + 'rolls up no amount that could follow this record\'s currency: delete `currencyConfig`, or declare the '
          + 'roll-up. ' + admitted,
      });
    }
  }
}

/** The field types a `homeAmount.rateDate` pointer may name: a calendar date, with or without a time. */
const HOME_AMOUNT_RATE_DATE_TYPES: ReadonlySet<string> = new Set(['date', 'datetime']);

/**
 * The decimal places an exchange rate carries: twelve digits after the point
 * (ruling 6469382727, "scale 12 — twelve digits after the decimal
 * point, total precision 24"). It is the `scale` platform-objects declares on
 * `sys_exchange_rate.rate` (`EXCHANGE_RATE_SCALE`); the spec cannot import
 * that package, so the number is restated here and the ruling is the one
 * source both cite.
 *
 * The floor a `homeAmount.rateField` may declare. The engine stores the rate
 * row's own value in the rate field, never rounded, and every numeric column
 * is the same exact decimal, so a declared `scale` there constrains no write
 * (a `readonly` value is judged for its shape only) and reaches the display
 * alone: a rate field at `scale: 4` would show 0.1389 for a stored
 * 0.138912345678, and the shown rate would no longer reproduce the stored
 * home amount. An UNDECLARED `scale` is not refused: on a `number` field it
 * declares no fixed width (`resolveFieldScale` answers `undefined`), so the
 * rate shows the digits it was stored with, all twelve.
 */
const HOME_AMOUNT_RATE_SCALE = 12;

/**
 * [ADR-0144 D5] A `record`-mode amount's `currencyConfig.homeAmount` names
 * three fields THIS object declares: `field`, where the engine stores the
 * amount converted into the home currency; `rateDate`, the document date whose
 * rate it converts at; and `rateField`, where it stores the rate it used
 * (ruling 6465431966 D1, "STORED with the rate used"; D8 rule 2, every
 * currency-related field "declared by the app author and referenced by
 * pointer"). `CurrencyConfigSchema` sees one config and refuses the half it can
 * see (`homeAmount` outside `record`, a missing or empty pointer); what the
 * pointers name is judged here, beside
 * {@link refuseDishonestRecordCurrencyField}, because only the object holds
 * the field map.
 *
 * One located issue per offending pointer, at
 * `['fields', <amount>, 'currencyConfig', 'homeAmount', <pointer>]`, each with
 * its remedy and the object's candidate fields:
 *
 *  - the amount is not a stored `currency` field — a `formula` computes on
 *    read and is never written, so nothing converts it at write (at
 *    `homeAmount` itself; the pointers are not judged further);
 *  - `field` is not another declared field, is not a stored `currency` field,
 *    or is one whose mode is not `dynamic` (D8 rule 5: "the home field is a
 *    `dynamic`-mode currency field", so metadata never names the home
 *    currency), or is already another amount's home field (one column, two
 *    writers);
 *  - `rateDate` is not a declared `date` / `datetime` field;
 *  - `rateFrom`, when written, does not start at a single-value `lookup`
 *    declaring `deleteBehavior: 'restrict'`, or, where that lookup references
 *    this object, names no amount with its own `homeAmount`. An amount on
 *    another object is judged where both are held (`defineStack` and the
 *    engine registry), in the same words (`record-currency-path.ts`);
 *  - `rateField` is not a declared `number` field, or is shared with an amount
 *    that names another code field, another document date or another `rateFrom`
 *    lookup (the two would store two different rates into one column), or declares a `scale` below
 *    the rate's twelve decimals ({@link HOME_AMOUNT_RATE_SCALE}; an undeclared
 *    `scale` is accepted, since it shows every stored digit);
 *  - the home field or the rate field is not marked platform-written. The
 *    engine writes both, so each declares `readonly: true` — the existing mark
 *    that drops every non-system write of the field from the payload — and no
 *    `expression`, which would make the engine store a second, CEL-computed
 *    value in the same column.
 *
 * Judged against the AUTHORED (parsed) field map, so a field an extension or
 * the registry adds is not a candidate. `ObjectExtensionSchema` calls it too,
 * with `extension`: `field` and `rateField` are results, which the extension
 * adds itself (one column, one writer), so both are judged in full there.
 * `rateDate` is only read and may name a field of the extended object, which
 * the extension does not hold: one it does not add is left to the engine. So
 * is the lookup of `rateFrom`, to the engine registry.
 */
function refuseDishonestHomeAmount(
  ownName: unknown,
  fields: unknown,
  ctx: z.RefinementCtx,
  { extension = false }: { extension?: boolean } = {},
): void {
  if (fields === null || typeof fields !== 'object') return;
  const objectName = typeof ownName === 'string' ? ownName : '<unnamed>';
  type HomeAmount = { field?: unknown; rateDate?: unknown; rateField?: unknown; rateFrom?: unknown };
  type CurrencyConfigView = { currencyMode?: unknown; currencyField?: unknown; homeAmount?: HomeAmount };
  type FieldView = { type?: unknown; readonly?: unknown; expression?: unknown; scale?: unknown; currencyConfig?: CurrencyConfigView } | null;
  const map = fields as Record<string, FieldView>;
  const has = (name: string): boolean => Object.prototype.hasOwnProperty.call(map, name);
  const modeOf = (f: FieldView): unknown => f?.currencyConfig?.currencyMode ?? 'dynamic';
  const isHomeCandidate = (f: FieldView): boolean => f?.type === 'currency' && modeOf(f) === 'dynamic';
  const list = (names: string[], none: string): string =>
    names.length > 0 ? `candidates: ${names.map((c) => `\`${c}\``).join(', ')}.` : `the object has none; ${none}.`;
  // The amounts that declare a home amount, in declaration order: the first
  // claimant of a home field keeps it, a later one is told who holds it.
  const declaring = Object.entries(map).filter(([, f]) => {
    const config = f?.currencyConfig;
    return config?.currencyMode === 'record' && config.homeAmount !== null && typeof config.homeAmount === 'object';
  });
  const homeOwner = new Map<string, string>();
  const rateOwner = new Map<string, { amount: string; currencyField: unknown; rateDate: unknown; rateFromVia: unknown }>();

  for (const [name, f] of declaring) {
    const config = f!.currencyConfig!;
    const home = config.homeAmount!;
    const base = ['fields', name, 'currencyConfig', 'homeAmount'];
    const at = `\`${name}.currencyConfig.homeAmount`;
    if (f?.type !== 'currency') {
      ctx.addIssue({
        code: 'custom',
        path: base,
        message: `${at}\` is declared on a \`${String(f?.type)}\` field of object \`${objectName}\`, `
          + (f?.type === 'formula'
            ? 'which computes its value on read and is never written, so nothing converts it at write. '
              + 'Declare `homeAmount` on the stored `currency` amount the formula reads, or delete it.'
            : 'and only a stored `currency` amount is converted at write. Declare `homeAmount` on a `currency` '
              + 'field, or delete it.'),
      });
      continue;
    }
    // A field the engine writes, and nobody else: `readonly: true` drops every
    // non-system write of it, and no `expression` competes with the engine.
    const refuseUnlessPlatformWritten = (key: 'field' | 'rateField', target: string, what: string): void => {
      const t = map[target];
      const writable = t?.readonly !== true;
      const computed = t?.expression !== undefined;
      if (!writable && !computed) return;
      // Both faults on one field are named in one issue, so the author fixes
      // the field once instead of meeting the second fault on the next parse.
      const writableFault = 'does not declare `readonly: true`, so a client write could overwrite what the engine stored';
      const computedFault = 'declares an `expression`, so the engine would store a second, computed value in the same column';
      ctx.addIssue({
        code: 'custom',
        path: [...base, key],
        message: `${at}.${key}\` names \`${target}\`, ${what} only the engine writes, but it `
          + (writable && computed
            ? `${writableFault}, and it ${computedFault}. Add \`readonly: true\` to \`${target}\` and delete its \`expression\`.`
            : writable
              ? `${writableFault}. Add \`readonly: true\` to \`${target}\`.`
              : `${computedFault}. Delete \`expression\` from \`${target}\`.`),
      });
    };

    // On an extension, a result it does not add: refused here, and the pointer is not judged further.
    const refuseNotAdded = (key: 'field' | 'rateField', target: string, example: string): boolean => {
      if (!extension || target === name || has(target)) return false;
      ctx.addIssue({
        code: 'custom',
        path: [...base, key],
        message: `${at}.${key}\` names \`${target}\`, ${resultNotAdded(objectName, name, target, 'an amount', example)}`,
      });
      return true;
    };

    // `field` — a stored `dynamic`-mode `currency` sibling, claimed by this amount alone.
    if (typeof home.field === 'string' && !refuseNotAdded('field', home.field, `${name}_home: Field.currency({ readonly: true })`)) {
      const target = home.field;
      const candidates = Object.keys(map).filter((k) => k !== name && isHomeCandidate(map[k]!) && !homeOwner.has(k));
      const remedy = `\`homeAmount.field\` must name a stored \`currency\` field of this object in \`dynamic\` mode — `
        + list(candidates, `declare one, conventionally \`${name}_home: Field.currency({ readonly: true })\``);
      const t = map[target];
      if (target === name || !has(target)) {
        ctx.addIssue({
          code: 'custom',
          path: [...base, 'field'],
          message: `${at}.field\` names \`${target}\`, but object \`${objectName}\` declares no other field \`${target}\`. ${remedy}`,
        });
      } else if (t?.type !== 'currency') {
        ctx.addIssue({
          code: 'custom',
          path: [...base, 'field'],
          message: `${at}.field\` names \`${target}\`, a \`${String(t?.type)}\` field on object \`${objectName}\`; the `
            + `home amount is stored, as an amount of money, in a \`currency\` field. ${remedy}`,
        });
      } else if (modeOf(t) !== 'dynamic') {
        ctx.addIssue({
          code: 'custom',
          path: [...base, 'field'],
          message: `${at}.field\` names \`${target}\`, a \`${String(modeOf(t))}\`-mode currency field on object `
            + `\`${objectName}\`; the home field is in \`dynamic\` mode, so it displays in the home currency `
            + `(\`localization.currency\`) and metadata never names that currency. Give \`${target}\` `
            + `\`currencyMode: 'dynamic'\` (or no \`currencyConfig\`), or point at another field. ${remedy}`,
        });
      } else if (homeOwner.has(target)) {
        ctx.addIssue({
          code: 'custom',
          path: [...base, 'field'],
          message: `${at}.field\` names \`${target}\`, which is already the home field of \`${homeOwner.get(target)}\`; `
            + `one column cannot store two converted amounts. ${remedy}`,
        });
      } else {
        homeOwner.set(target, name);
        refuseUnlessPlatformWritten('field', target, 'the home field');
      }
    }

    // `rateDate` — a declared `date` / `datetime` sibling.
    if (typeof home.rateDate === 'string' && (!extension || has(home.rateDate))) {
      const target = home.rateDate;
      const t = map[target];
      if (!has(target) || typeof t?.type !== 'string' || !HOME_AMOUNT_RATE_DATE_TYPES.has(t.type)) {
        const candidates = Object.keys(map).filter((k) => typeof map[k]?.type === 'string'
          && HOME_AMOUNT_RATE_DATE_TYPES.has(map[k]!.type as string));
        ctx.addIssue({
          code: 'custom',
          path: [...base, 'rateDate'],
          message: `${at}.rateDate\` names \`${target}\`, `
            + (has(target)
              ? `a \`${String(t?.type)}\` field on object \`${objectName}\`; the document date is a \`date\` or \`datetime\` field.`
              : `but object \`${objectName}\` declares no field \`${target}\`.`)
            + ' `homeAmount.rateDate` must name the record\'s document date, whose rate the amount converts at — '
            + list(candidates, 'declare one, e.g. `invoice_date: Field.date()`; nothing defaults to `created_at`'),
        });
      }
    }

    // `rateFrom` — optional; its spelling is the schema's, so an unreadable one is refused already.
    const rateFrom = homeAmountRateFromOf(f);
    if (rateFrom !== undefined && (!extension || has(rateFrom.via))) {
      const pointer = { object: objectName, field: name, ...rateFrom };
      const refusal = homeAmountRateFromLookupError(pointer, map)
        ?? (!extension && (map[rateFrom.via] as { reference?: unknown }).reference === ownName
          ? homeAmountRateFromAmountError(pointer, map, objectName, map)
          : undefined);
      if (refusal !== undefined) ctx.addIssue({ code: 'custom', path: [...base, 'rateFrom'], message: refusal });
    }

    // `rateField` — a declared `number` sibling, shared only by amounts that store the same rate.
    // Two amounts store the same rate when they convert from the same code on the same date, and a
    // `currencyField` names its code by its spelling: a path `PARENT_FIELD.CODE_FIELD` (ADR-0144 D2,
    // amended 2026-11-09) names the parent's code through that one `master_detail`, so it equals
    // another pointer exactly when the spellings are equal. A path and a one-segment sibling never
    // share (the child's own code and its parent's are two values), nor do two paths through two
    // different `master_detail` fields (two parent rows).
    if (typeof home.rateField === 'string' && !refuseNotAdded('rateField', home.rateField, `${name}_rate: Field.number({ readonly: true })`)) {
      const target = home.rateField;
      const t = map[target];
      const holder = rateOwner.get(target);
      if (!has(target) || t?.type !== 'number') {
        const candidates = Object.keys(map).filter((k) => map[k]?.type === 'number');
        ctx.addIssue({
          code: 'custom',
          path: [...base, 'rateField'],
          message: `${at}.rateField\` names \`${target}\`, `
            + (has(target)
              ? `a \`${String(t?.type)}\` field on object \`${objectName}\`; the rate used is stored in a \`number\` field.`
              : `but object \`${objectName}\` declares no field \`${target}\`.`)
            + ' `homeAmount.rateField` must name the field that stores the exchange rate the conversion used — '
            + list(candidates, `declare one, conventionally \`${name}_rate: Field.number({ readonly: true })\``),
        });
      } else if (holder !== undefined && (
        holder.currencyField !== config.currencyField || holder.rateDate !== home.rateDate || holder.rateFromVia !== rateFrom?.via
      )) {
        ctx.addIssue({
          code: 'custom',
          path: [...base, 'rateField'],
          message: `${at}.rateField\` names \`${target}\`, which already stores the rate of \`${holder.amount}\`, an `
            + 'amount with another code field, another document date or another `rateFrom` lookup, so the two rates can '
            + `differ and one column cannot store both. Give \`${name}\` its own \`number\` rate field, or the same `
            + '`currencyField`, `rateDate` and `rateFrom` lookup as the amount it shares with.',
        });
      } else if (holder === undefined) {
        // The first holder is judged for the platform-written mark; a consistent
        // sharer stores the same rate into the same, already judged, column.
        rateOwner.set(target, { amount: name, currencyField: config.currencyField, rateDate: home.rateDate, rateFromVia: rateFrom?.via });
        refuseUnlessPlatformWritten('rateField', target, 'the rate field');
        // The rate is stored at twelve decimals whatever the field declares, so
        // a narrower `scale` only rounds the rate a reader is shown (ruling
        // 6469382727). Judged once per column, like the mark above.
        const scale = t?.scale;
        if (typeof scale === 'number' && scale < HOME_AMOUNT_RATE_SCALE) {
          ctx.addIssue({
            code: 'custom',
            path: [...base, 'rateField'],
            message: `${at}.rateField\` names \`${target}\`, a \`number\` field declaring \`scale: ${scale}\`, below the `
              + `${HOME_AMOUNT_RATE_SCALE} decimal places an exchange rate carries. The engine stores the rate it used `
              + `with all ${HOME_AMOUNT_RATE_SCALE} decimals, so \`${target}\` would show it rounded to ${scale} and the `
              + 'shown rate would not reproduce the stored home amount. Declare '
              + `\`scale: ${HOME_AMOUNT_RATE_SCALE}\` (or more) on \`${target}\`, or delete its \`scale\` so the rate `
              + 'shows every digit it was stored with.',
          });
        }
      }
    }
  }
}

/**
 * [objectui#12489 ruling 6203737086, letter A] A field's
 * `referenceDeletedWhen: { field, value }` names a SIBLING `select` field on
 * this object and one of that field's declared option values — the row state
 * in which the record the field's `referenceVia` pointer names was deleted by
 * the platform. A renderer draws the tombstone from that option's own label,
 * so a predicate that names a missing field, a non-`select` field, or a value
 * the field cannot hold would parse and never mark anything (ADR-0049
 * declared = enforced).
 *
 * Refused, one located issue per offending field at
 * `['fields', <field>, 'referenceDeletedWhen', 'field' | 'value']`, when:
 *
 *  - `field` names the declaring field itself, or no declared field;
 *  - the sibling is not a `select`, or is a `multiple: true` select (its row
 *    value is an array, so "holds that value" has no single reading);
 *  - the sibling declares no inline `options` (a `picklist`-backed select's
 *    values live outside this object, so the option cannot be checked here);
 *  - `value` is not one of the sibling's option values.
 *
 * Judged here, in the object's `superRefine` beside
 * {@link refuseNonPictureImageField}: `FieldSchema` sees one field at a time
 * and refuses only the half it can see (the predicate without a
 * `referenceVia`). Judged at parse, not only in `create()`, so every door —
 * `defineStack`, a raw `.parse()`, the save door — refuses it; the key is new,
 * so no metadata at rest carries it. Judged against the AUTHORED field map.
 */
function refuseDishonestReferenceDeletedWhen(
  ownName: unknown,
  fields: unknown,
  ctx: z.RefinementCtx,
): void {
  if (fields === null || typeof fields !== 'object') return;
  const objectName = typeof ownName === 'string' ? ownName : '<unnamed>';
  const fieldMap = fields as Record<string, unknown>;
  for (const [fieldName, fieldDef] of Object.entries(fieldMap)) {
    const predicate = (fieldDef as { referenceDeletedWhen?: unknown } | null)?.referenceDeletedWhen as
      | { field?: unknown; value?: unknown }
      | undefined;
    if (predicate === null || typeof predicate !== 'object') continue;
    const sibling = predicate.field;
    const value = predicate.value;
    if (typeof sibling !== 'string' || typeof value !== 'string') continue;
    const at = (leaf: 'field' | 'value') => ['fields', fieldName, 'referenceDeletedWhen', leaf];
    const prescription =
      '`referenceDeletedWhen.field` must name a single-value `select` field of this object that declares '
      + 'inline `options`, and `referenceDeletedWhen.value` one of its option values (e.g. `{ field: '
      + "'cancel_reason', value: 'record_deleted' }`).";
    if (sibling === fieldName) {
      ctx.addIssue({
        code: 'custom',
        path: at('field'),
        message:
          `Field \`${fieldName}\` on object \`${objectName}\` declares \`referenceDeletedWhen.field: `
          + `'${sibling}'\` — itself. The predicate reads a SIBLING \`select\` field. ${prescription}`,
      });
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(fieldMap, sibling)) {
      ctx.addIssue({
        code: 'custom',
        path: at('field'),
        message:
          `Field \`${fieldName}\` on object \`${objectName}\` declares \`referenceDeletedWhen.field: `
          + `'${sibling}'\`, but the object declares no field \`${sibling}\`. ${prescription}`,
      });
      continue;
    }
    const siblingDef = fieldMap[sibling] as
      | { type?: unknown; multiple?: unknown; options?: unknown }
      | null
      | undefined;
    const siblingType = siblingDef?.type;
    if (siblingType !== 'select' || siblingDef?.multiple === true) {
      const what = siblingType === 'select' ? 'a `multiple: true` `select`' : `a \`${String(siblingType)}\` field`;
      ctx.addIssue({
        code: 'custom',
        path: at('field'),
        message:
          `Field \`${fieldName}\` on object \`${objectName}\` declares \`referenceDeletedWhen.field: `
          + `'${sibling}'\`, which is ${what}, not a single-value \`select\`. ${prescription}`,
      });
      continue;
    }
    const options = Array.isArray(siblingDef?.options) ? (siblingDef.options as Array<{ value?: unknown }>) : [];
    if (options.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: at('field'),
        message:
          `Field \`${fieldName}\` on object \`${objectName}\` declares \`referenceDeletedWhen.field: `
          + `'${sibling}'\`, a \`select\` that declares no inline \`options\` (a \`picklist\`-backed select's `
          + `values are not declared on this object, so \`'${value}'\` cannot be checked). ${prescription}`,
      });
      continue;
    }
    const declared = options.map((o) => o?.value).filter((v): v is string => typeof v === 'string');
    if (!declared.includes(value)) {
      ctx.addIssue({
        code: 'custom',
        path: at('value'),
        message:
          `Field \`${fieldName}\` on object \`${objectName}\` declares \`referenceDeletedWhen.value: `
          + `'${value}'\`, but \`select\` field \`${sibling}\` declares no option \`${value}\`. Its option `
          + `values: ${declared.map((v) => `\`${v}\``).join(', ')}. ${prescription}`,
      });
    }
  }
}

/** Field types whose stored value the engine computes, so a filled value never stands. */
const LOOKUP_AUTOFILL_COMPUTED_TYPES: ReadonlySet<string> = new Set(['formula', 'summary', 'autonumber']);

/**
 * [#27945] Each `lookupAutofill` pair's `target` names a field of THIS object
 * that an author writes: a pick fills it on the form, and the form saves it as
 * an ordinary write. A target the write path drops or recomputes would show a
 * value the save then loses, and a target named twice would have two writers
 * on one pick — each parses and fills nothing that lasts (ADR-0049 declared =
 * enforced).
 *
 * Refused, one located issue per offending pair at
 * `['fields', <field>, 'lookupAutofill', <i>, 'target']`, when the target:
 *
 *  - is the declaring lookup itself (a pick already writes it);
 *  - names no declared field of this object;
 *  - is `readonly: true` (a non-system write drops it from the payload);
 *  - is computed — `formula`, `summary`, `autonumber`, or a stored field with
 *    an `expression` (the engine writes it, so a client value never stands);
 *  - is named by an earlier pair of the same field.
 *
 * Judged here, in the object's `superRefine` beside
 * {@link refuseDishonestReferenceDeletedWhen}: `FieldSchema` sees one field at
 * a time and refuses only the half it can see (the key off a single-value
 * relationship). The SOURCE half needs the referenced object, which only the
 * stack holds — `collectLookupAutofillErrors` in `stack.zod.ts`. Judged at
 * parse, so every door — `defineStack`, a raw `.parse()`, the save door —
 * refuses it; the key is new, so no metadata at rest carries it.
 */
function refuseDishonestLookupAutofill(
  ownName: unknown,
  fields: unknown,
  ctx: z.RefinementCtx,
): void {
  if (fields === null || typeof fields !== 'object') return;
  const objectName = typeof ownName === 'string' ? ownName : '<unnamed>';
  const fieldMap = fields as Record<string, unknown>;
  for (const [fieldName, fieldDef] of Object.entries(fieldMap)) {
    const pairs = (fieldDef as { lookupAutofill?: unknown } | null)?.lookupAutofill;
    if (!Array.isArray(pairs)) continue;
    const seen = new Set<string>();
    pairs.forEach((pair: unknown, i: number) => {
      const target = (pair as { target?: unknown } | null)?.target;
      if (typeof target !== 'string') return;
      const path = ['fields', fieldName, 'lookupAutofill', i, 'target'];
      const where = `Field \`${fieldName}\` on object \`${objectName}\` declares \`lookupAutofill[${i}].target: '${target}'\``;
      const prescription =
        '`lookupAutofill[].target` must name a field of this object, other than the lookup itself, that an '
        + 'author writes — not `readonly`, not computed — and each target once.';
      const refuse = (reason: string): void => {
        ctx.addIssue({ code: 'custom', path, message: `${where}, ${reason} ${prescription}` });
      };
      if (target === fieldName) {
        refuse('which is the lookup itself: a pick already writes the picked id there.');
        return;
      }
      if (!Object.prototype.hasOwnProperty.call(fieldMap, target)) {
        refuse(`but the object declares no field \`${target}\`.`);
        return;
      }
      const targetDef = fieldMap[target] as
        | { type?: unknown; readonly?: unknown; expression?: unknown }
        | null
        | undefined;
      if (typeof targetDef?.type === 'string' && LOOKUP_AUTOFILL_COMPUTED_TYPES.has(targetDef.type)) {
        refuse(`a \`${targetDef.type}\` field: the engine computes its value, so a filled value never stands.`);
        return;
      }
      if (targetDef?.expression !== undefined) {
        refuse('a field computed from its `expression` on every write, so a filled value never stands.');
        return;
      }
      if (targetDef?.readonly === true) {
        refuse('a `readonly` field: a non-system write drops it from the payload, so the filled value is never saved.');
        return;
      }
      if (seen.has(target)) {
        refuse('a target an earlier pair of this field already fills: one pick would write it twice.');
        return;
      }
      seen.add(target);
    });
  }
}

/** The field-key grammar (`FieldSchema.name`, `FieldNameKeySchema`). */
const FIELD_KEY_GRAMMAR = /^[a-z_][a-z0-9_]*$/;

/**
 * [epic cloud#3652 ruling D3 「写进清单 renamedFrom」, under Q3
 * 「默认拒绝，需显式映射（推荐）」] A field's `renamedFrom` lists the earlier
 * keys of THAT field, so a package upgrade can carry the old column's data to
 * it. Each entry must say one unambiguous thing about this object's history,
 * which only the whole `fields` map can judge. Refused, one located issue per
 * offending entry at `['fields', <field>, 'renamedFrom', <i>]`, naming the
 * object, the field and the old key, when the entry:
 *
 *  - is the field's own key (a field is not renamed from itself);
 *  - repeats an earlier entry of the same list;
 *  - is a key another field of this object still declares (the old name is
 *    still in use, so it cannot have been renamed away);
 *  - is an old key an earlier field of this object already claims (two fields
 *    cannot both inherit one column) — reported on the later claimant, naming
 *    the first.
 *
 * Deliberately minimal (the card's list): the field-key grammar is judged by
 * `FieldSchema` itself, and entries failing it are skipped here; whether the
 * old column's type converts to the new field's type depends on the INSTALLED
 * version, so the upgrade plan judges it, never this parse. Judged at parse,
 * beside {@link refuseStageFieldWithoutKinds}, so every door — `defineStack`, a
 * raw `.parse()`, the metadata save door — refuses it; the key is new, so no
 * metadata at rest carries it.
 */
function refuseDishonestRenamedFrom(
  ownName: unknown,
  fields: unknown,
  ctx: z.RefinementCtx,
): void {
  if (fields === null || typeof fields !== 'object') return;
  const objectName = typeof ownName === 'string' ? ownName : '<unnamed>';
  const fieldMap = fields as Record<string, unknown>;
  const claimedBy = new Map<string, string>();
  const prescription =
    '`renamedFrom` lists the keys this field had in earlier versions of the package: each once, never the '
    + "field's own key, never a key another field of this object still declares, and never an old key another "
    + 'field of this object also claims.';
  for (const [fieldName, fieldDef] of Object.entries(fieldMap)) {
    const list = (fieldDef as { renamedFrom?: unknown } | null)?.renamedFrom;
    if (!Array.isArray(list)) continue;
    const seen = new Set<string>();
    list.forEach((entry: unknown, i: number) => {
      if (typeof entry !== 'string' || !FIELD_KEY_GRAMMAR.test(entry)) return;
      const refuse = (reason: string): void => {
        ctx.addIssue({
          code: 'custom',
          path: ['fields', fieldName, 'renamedFrom', i],
          message:
            `Field \`${fieldName}\` on object \`${objectName}\` declares \`renamedFrom\` entry '${entry}', `
            + `${reason} ${prescription}`,
        });
      };
      if (entry === fieldName) {
        refuse("which is the field's own key: a field is not renamed from itself.");
        return;
      }
      if (seen.has(entry)) {
        refuse('which an earlier entry of the same list already names.');
        return;
      }
      seen.add(entry);
      if (Object.prototype.hasOwnProperty.call(fieldMap, entry)) {
        refuse(`but object \`${objectName}\` still declares a field \`${entry}\`: that name is still in use, so no field was renamed away from it.`);
        return;
      }
      const firstClaimant = claimedBy.get(entry);
      if (firstClaimant !== undefined) {
        refuse(`which field \`${firstClaimant}\` of the same object already claims: one old column cannot be carried to two fields.`);
        return;
      }
      claimedBy.set(entry, fieldName);
    });
  }
}

/**
 * The machine-name grammar an attached block and its leaves share with field
 * names — they are keys on the same served row (`record.<block>.<leaf>`).
 */
const ATTACHED_ON_READ_NAME = /^[a-z_][a-z0-9_]*$/;

/**
 * [#22211 ruling A] `ObjectSchema.attachedOnRead` — the blocks a service
 * attaches to the rows it serves, computed per caller on read and never stored.
 *
 * The worked case is plugin-approvals: `ApprovalService.attachViewers` sets
 * `viewer: { can_act, is_submitter, can_override, can_override_approve }` on
 * every `sys_approval_request` row it reads, from the CALLER's identity, and
 * the object's own action predicates gate on those leaves: `can_act` for an
 * approver's actions, `is_submitter` for the submitter's, and an override arm
 * that reads `can_override_approve` on Approve and `can_override` on Reject,
 * Reassign and Recall. Before this key nothing could declare such a block in
 * a shape the build validator reads, so those predicates were refused as
 * naming an undeclared field.
 *
 * ## Shape — a strict record of strict records
 *
 * Block name → (leaf key → value type). Both key levels take the field-name
 * grammar, and a leaf's type is one of the value types a row value can carry
 * when it is computed rather than stored — the four `Field.returnType`
 * declares for a formula, and `tags` (#42083), a list of text values — taken
 * from {@link FieldType} so the vocabulary cannot drift from the field types
 * the validator already knows. A `tags` leaf is always a list, an empty one
 * when it names nothing: plugin-approvals serves the people a reassign would
 * refuse as `viewer.reassign_refused_user_ids`, and a picker's `lookupFilters`
 * reads it under `notIn`.
 * Anything else — a nested block, a field definition, a type outside the five —
 * is refused at parse, located at the offending key.
 *
 * ## What it is NOT
 *
 * Not a field. It provisions no column, and no driver, form, list view, export,
 * write path or translation bundle reads it — a block exists only on a row a
 * service has served, never on the row a write carries. For the same reason a
 * block may not reuse a declared field name, and a block names at least one
 * leaf — both refused by {@link refuseAttachedBlockConflicts}.
 *
 * ## Its reader (ADR-0049 enforce-or-remove)
 *
 * The shared BUILD validator — `@objectstack/lint`'s expression rule over
 * `@objectstack/formula`, the pair `os build` / `os validate` run, and no other
 * field-existence check. A block is on `record` only where `record` is a row
 * the declaring service SERVED, so the validator reads this key only at those
 * sites: an action's `visible`, `disabled` and `pressed` predicates
 * (`SERVED_ROW_SITES` in `@objectstack/lint`). There each declared block name joins the names
 * `record.<x>` may resolve to, and `@objectstack/formula`'s field-existence
 * pass judges the SECOND segment of `record.<block>.<leaf>` against the
 * block's declared leaves, under its existing `unknown-field` refusal — so
 * `record.viewer.can_actt` is refused and the refusal names the leaves
 * `viewer` declares. Every other site binds the STORED row, which never
 * carries a block — a flow's conditions, a validation rule, a field's rule
 * slots and formula, an option's `visibleWhen`, a sharing rule, a hook — and
 * there `record.<block>` is refused as an unknown field, which is the fault it
 * is at run time. An object without this key keeps exactly the verdicts it
 * had. Two other doors build their own `record.*` field set from `fields`
 * alone and do not read this key — the MCP expression tool (`packages/mcp`)
 * and flow registration's schema resolver (`service-automation`); a flow binds
 * the stored row, so the resolver's columns-only answer is this reading's own.
 *
 * The collision refusal reads the AUTHORED field map only. A block named like
 * an injected system column (`id`, `organization_id`, the audit family, the
 * ownership anchors) is not refused here: the per-object derivation,
 * `resolveInjectedSystemColumns`, lives in a module that imports this one, and
 * its column-name constants are module-private, so this file cannot reach
 * them without an import cycle or a new export.
 *
 * The expression validator judges names only. The leaf TYPES have two readers.
 * `@objectstack/lint`'s `object-field-ref-unknown` asks whether a leaf is a
 * list (`isMultiValueField`) where an action param's `lookupFilters` compares
 * with it. The declaring package's conformance test reads every type: it pins that the keys its service emits,
 * and the runtime type of each emitted value, equal this declaration
 * (plugin-approvals' `viewer`, #22387).
 */
const AttachedOnReadSchema = z.record(
  z.string().regex(ATTACHED_ON_READ_NAME, {
    message: 'Attached block names must be lowercase snake_case (e.g. "viewer"), like field names.',
  }),
  z.record(
    z.string().regex(ATTACHED_ON_READ_NAME, {
      message: 'Attached leaf keys must be lowercase snake_case (e.g. "can_act"), like field names.',
    }),
    FieldType.extract(['number', 'text', 'boolean', 'date', 'tags']),
  ),
);

/**
 * [#22211 ruling A] The two `attachedOnRead` refusals that need more than the
 * record's own grammar — see {@link AttachedOnReadSchema}. One located issue
 * per offending block, at `['attachedOnRead', <block>]`:
 *
 *  - a block that names NO leaf — it would make every `record.<block>.<leaf>`
 *    a refusal while claiming the service attaches something;
 *  - a block that reuses the name of a field this object declares — one name
 *    cannot be both a stored column and a per-caller block.
 *
 * Judged here, in the object's `superRefine` beside
 * {@link refuseNonPictureImageField}, rather than as a refinement on the record
 * itself: the field half needs the object's own field map, and keeping both
 * halves in the existing callback adds no check node the JSON Schema
 * projection would have to drop. Collisions are judged against the AUTHORED
 * field map.
 */
function refuseAttachedBlockConflicts(attachedOnRead: unknown, fields: unknown, ctx: z.RefinementCtx): void {
  if (attachedOnRead === null || typeof attachedOnRead !== 'object') return;
  for (const [block, leaves] of Object.entries(attachedOnRead)) {
    if (leaves !== null && typeof leaves === 'object' && Object.keys(leaves).length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['attachedOnRead', block],
        message:
          `\`attachedOnRead\` declares the block \`${block}\` with no leaves. A block names the leaf keys its `
          + `service attaches and their value types (e.g. \`${block}: { can_act: 'boolean' }\`); declare them, `
          + 'or remove the block.',
      });
    }
    if (fields !== null && typeof fields === 'object' && Object.prototype.hasOwnProperty.call(fields, block)) {
      ctx.addIssue({
        code: 'custom',
        path: ['attachedOnRead', block],
        message:
          `\`attachedOnRead\` declares a block \`${block}\`, but \`${block}\` is also a declared field of this object. `
          + 'A read attachment is computed per caller and never stored, so it cannot share a name with a stored '
          + 'column — rename the block, or remove it if the field is what the expression should read.',
      });
    }
  }
}

/**
 * [ADR-0154 D1, D10] The columns that order each sealed leaf (`id`, then
 * `created_at`) and so enter every leaf in clear. Neither may be committed
 * (`valueFields`) nor name the chain (`chainField`): the one predicate both
 * refusals read.
 */
function isSealLeafOrderColumn(name: unknown): boolean {
  return name === 'id' || name === 'created_at';
}

/**
 * [ADR-0154 D10, note on `chainField`] The value classes whose stored value is
 * not one text on every store, from the field-value contract (ADR-0104 D1):
 * numbers and booleans never are; a `date` or `datetime` is a `Date` on one
 * driver and text on another; a JSON payload is parsed on one and text on
 * another. A field declared multi-value stores a list
 * ({@link isMultiValueField}). The sealer reads a row's chain as a non-empty
 * string only (`chainValueOf`), so a chain column of one of these would put
 * some or all rows into the deployment chain, with no report. Every other
 * class reads as text — its canonical rule in the sealer is `text`.
 */
function isNonTextChainValueType(type: string): boolean {
  // Read at parse time, never at module evaluation: `field-value.zod` sits in
  // the `field.zod` evaluation cycle, so its sets are not read from here.
  return NUMERIC_VALUE_TYPES.has(type) || BOOLEAN_VALUE_TYPES.has(type) || CALENDAR_DATE_TYPES.has(type)
    || INSTANT_TYPES.has(type) || STRUCTURED_JSON_TYPES.has(type);
}

/** The declared type of a non-text chain column, or `null` when its value reads as text. */
function nonTextChainColumnType(def: unknown): string | null {
  if (def === null || typeof def !== 'object') return null;
  const { type, multiple } = def as { type?: unknown; multiple?: unknown };
  if (typeof type !== 'string') return null;
  if (isNonTextChainValueType(type)) return type;
  // An inherently multi-value type (`multiselect`, `checkboxes`, `tags`) is named as it is; a
  // multi-capable one is named for the `multiple: true` that makes it store a list.
  if (isMultiValueField({ type, multiple: false })) return type;
  return isMultiValueField({ type, multiple: multiple === true }) ? `${type} (multi-value)` : null;
}

/**
 * [ADR-0154 D10] Each `lifecycle.seal.valueFields` name is a field this object
 * declares: a sealed checkpoint commits that column's value instead of carrying
 * it, and a name that matches no column would commit nothing while the author
 * believes the column is kept out of the checkpoint. `id` and `created_at`
 * order each leaf, so neither can be committed. One located issue per refused
 * name, at `['lifecycle', 'seal', 'valueFields', <index>]`.
 *
 * Judged here, in the object's `superRefine` beside
 * {@link refuseAttachedBlockConflicts}, for the reason given there: only the
 * object holds both the lifecycle block and the field map. Names are judged
 * against the AUTHORED field map.
 */
function refuseUndeclaredSealValueFields(lifecycle: unknown, fields: unknown, ctx: z.RefinementCtx): void {
  if (lifecycle === null || typeof lifecycle !== 'object') return;
  const seal = (lifecycle as { seal?: { valueFields?: unknown } }).seal;
  if (!seal || !Array.isArray(seal.valueFields)) return;
  const declared = fields !== null && typeof fields === 'object' ? fields : {};
  seal.valueFields.forEach((name, index) => {
    if (isSealLeafOrderColumn(name)) {
      ctx.addIssue({ code: 'custom', path: ['lifecycle', 'seal', 'valueFields', index], message: `lifecycle.seal.valueFields cannot name '${name}': it orders each sealed leaf, so it enters in clear (ADR-0154 D10).` });
      return;
    }
    if (typeof name !== 'string' || Object.prototype.hasOwnProperty.call(declared, name)) return;
    ctx.addIssue({
      code: 'custom',
      path: ['lifecycle', 'seal', 'valueFields', index],
      message:
        `\`lifecycle.seal.valueFields\` names \`${name}\`, which is not a declared field of this object. `
        + 'A value field enters each sealed row as a salted commitment instead of in clear, so it must name a '
        + 'column the object stores; declare the field, or remove the name (ADR-0154 D10).',
    });
  });
}

/**
 * [ADR-0154 D10, note on `chainField`] The chain column a seal that names no
 * `chainField` reads: the sealer's default (`AUDIT_SEAL_DEFAULT_CHAIN_FIELD`
 * in `@objectstack/plugin-audit`).
 */
const SEAL_DEFAULT_CHAIN_FIELD = 'tenant_id';

/** Why a column cannot be a sealed object's chain column ({@link sealChainColumnFaults}). */
type SealChainColumnFault =
  | { kind: 'not-a-field' }
  | { kind: 'leaf-order' }
  | { kind: 'value-field' }
  | { kind: 'non-text'; type: string };

/**
 * The faults that keep `name` from being this sealed object's chain column, in
 * the order they are judged; empty when it can be. One judgement for a named
 * `chainField` and for the default `tenant_id`
 * ({@link refuseUnknownSealChainField}): a column the object does not have
 * stops the judgement, and so does a leaf-order column; a `valueFields` member
 * and a column whose value is not one text on every store are each a fault.
 *
 * "Has" means the AUTHORED field map plus the injected plan, as the
 * `valueFields` check reads it. A column contributed only by an
 * `objectExtensions` entry is not counted, so a sealed object whose chain
 * column (named, or the default `tenant_id`) reaches it only that way is
 * refused here, although the sealer, which reads the registry's folded field
 * map, would seal it. That false refusal is accepted: the fix is to declare
 * the column on the object itself.
 */
function sealChainColumnFaults(
  object: { fields?: unknown },
  seal: { valueFields?: unknown },
  name: string,
): SealChainColumnFault[] {
  const declared = (object.fields !== null && typeof object.fields === 'object' ? object.fields : {}) as Record<string, unknown>;
  const isDeclared = Object.prototype.hasOwnProperty.call(declared, name);
  if (!isDeclared && !resolveInjectedSystemColumns(object).names.has(name)) return [{ kind: 'not-a-field' }];
  if (isSealLeafOrderColumn(name)) return [{ kind: 'leaf-order' }];
  const faults: SealChainColumnFault[] = [];
  if (Array.isArray(seal.valueFields) && seal.valueFields.includes(name)) faults.push({ kind: 'value-field' });
  const nonText = nonTextChainColumnType(isDeclared ? declared[name] : injectedSystemColumnDefs(object)[name]);
  if (nonText !== null) faults.push({ kind: 'non-text', type: nonText });
  return faults;
}

/** The message of a refused NAMED `chainField`. */
function namedSealChainFieldMessage(name: string, fault: SealChainColumnFault): string {
  switch (fault.kind) {
    case 'not-a-field':
      return `\`lifecycle.seal.chainField\` names \`${name}\`, which is not a field of this object. `
        + 'The sealer chains each row by that column\'s value, one chain per organization, so it must name a '
        + 'declared field or a column the platform injects (the tenant column is `organization_id`); declare '
        + 'the field, name another, or remove the key to chain by `tenant_id` (ADR-0154 D10).';
    case 'leaf-order':
      return `\`lifecycle.seal.chainField\` cannot name \`${name}\`: it orders each sealed leaf, and it names no `
        + 'organization. Name the column that holds the organization id of each row, such as `organization_id` '
        + '(ADR-0154 D10).';
    case 'value-field':
      return `\`lifecycle.seal.chainField\` names \`${name}\`, which \`lifecycle.seal.valueFields\` also lists. `
        + 'A value field enters each sealed leaf as a salted commitment so a checkpoint never carries it, but '
        + 'the chain value travels in clear in every checkpoint and proof bundle of its chain; remove it from '
        + '`valueFields`, or name another chain column (ADR-0154 D1, D9, D10).';
    case 'non-text':
      return `\`lifecycle.seal.chainField\` names \`${name}\`, a \`${fault.type}\` column, whose value is not one text on `
        + 'every store. The sealer reads a row\'s chain as a non-empty text only, so the rows would seal into '
        + 'the deployment chain with no report; name a text or lookup column that holds the organization id, '
        + 'such as `organization_id` (ADR-0154 D10).';
  }
}

/**
 * The message of a refused DEFAULT chain column. `fix` names the chain column
 * to name instead: the injected tenant column where the registry injects it,
 * otherwise a declared column — on an object that opts out of the tenant
 * column, `organization_id` would itself be refused.
 */
function defaultSealChainColumnMessage(fault: SealChainColumnFault, injectsTenantColumn: boolean): string {
  const name = SEAL_DEFAULT_CHAIN_FIELD;
  const lead = `\`lifecycle.seal\` names no \`chainField\`, so the sealer chains each row by the default chain column \`${name}\``;
  const other = injectsTenantColumn
    ? 'name the chain column with `chainField`, such as `organization_id`, the tenant column the platform injects'
    : 'name a declared text or lookup column that holds it with `chainField`';
  switch (fault.kind) {
    case 'not-a-field':
    case 'leaf-order': // never for `tenant_id`; judged alike so the switch stays total
      return `${lead}, which is not a field of this object. The sealer cannot chain the rows per organization `
        + 'without that column, so it would seal none of them and only report the object at run time; '
        + `declare a \`${name}\` text or lookup field that holds each row's organization id, or ${other} `
        + '(ADR-0154 D10).';
    case 'value-field':
      return `${lead}, which \`lifecycle.seal.valueFields\` also lists. A value field enters each sealed leaf as a `
        + 'salted commitment so a checkpoint never carries it, but the chain value travels in clear in every '
        + `checkpoint and proof bundle of its chain; remove \`${name}\` from \`valueFields\`, or ${other} `
        + '(ADR-0154 D1, D9, D10).';
    case 'non-text':
      return `${lead}, a \`${fault.type}\` column, whose value is not one text on every store. The sealer reads a `
        + 'row\'s chain as a non-empty text only, so the rows would seal into the deployment chain with no report; '
        + `declare \`${name}\` as a text or lookup field that holds the organization id, or ${other} (ADR-0154 D10).`;
  }
}

/**
 * [ADR-0154 D10, note on `chainField`] A `lifecycle.seal.chainField` the
 * author names is a field the object has: one it declares, or a column the
 * registry injects into it ({@link resolveInjectedSystemColumns} — above all
 * ADR-0131's tenant column `organization_id`). The sealer chains each row by
 * that column's value, so a name the object does not have would put every
 * row into the deployment chain, where no organization's check finds it.
 *
 * A column the object has is refused too when it cannot name an organization
 * chain: a leaf-order column ({@link isSealLeafOrderColumn}, the predicate
 * `valueFields` reads); a `valueFields` member, whose value the leaf commits
 * while the chain carries it in clear (D1, D9); and a column whose value is not
 * one text on every store ({@link nonTextChainColumnType}), judged by the
 * declared field or, for an injected column, by the definition the registry
 * injects ({@link injectedSystemColumnDefs}). Each is one located issue at
 * `['lifecycle', 'seal', 'chainField']`.
 *
 * An object that names NO chain column chains by its default, `tenant_id`, and
 * that column is held to the same rules ({@link sealChainColumnFaults}, one
 * judgement for both): it must be a field of the object, its value one text on
 * every store, and not a `valueFields` member. The registry injects no
 * `tenant_id` (its tenant column is `organization_id`), so in practice the
 * default must be declared. Each refusal of the default is one located issue at
 * `['lifecycle', 'seal']`, the block the author wrote: there is no
 * `chainField` to point at, and naming one is half of every fix. Before this
 * rule such an object parsed and the sealer reported it at `error` and sealed
 * none of its rows, which it still does for a definition that skips the parse.
 * The injected plan is read with no deployment, as every author-time caller
 * reads it; a deployment that declares the object platform-global withholds
 * the tenant column, and the sealer reports that object the same way.
 */
function refuseUnknownSealChainField(object: { lifecycle?: unknown; fields?: unknown }, ctx: z.RefinementCtx): void {
  const lifecycle = object.lifecycle;
  if (lifecycle === null || typeof lifecycle !== 'object') return;
  const seal = (lifecycle as { seal?: { chainField?: unknown; valueFields?: unknown } }).seal;
  if (!seal || typeof seal !== 'object') return;
  if (typeof seal.chainField === 'string') {
    const name = seal.chainField;
    for (const fault of sealChainColumnFaults(object, seal, name)) {
      ctx.addIssue({ code: 'custom', path: ['lifecycle', 'seal', 'chainField'], message: namedSealChainFieldMessage(name, fault) });
    }
    return;
  }
  // A `chainField` of another type is the key's own type refusal; only an absent one reads the default.
  if (seal.chainField !== undefined) return;
  const faults = sealChainColumnFaults(object, seal, SEAL_DEFAULT_CHAIN_FIELD);
  if (faults.length === 0) return;
  const injectsTenantColumn = resolveInjectedSystemColumns(object).tenant;
  for (const fault of faults) {
    ctx.addIssue({ code: 'custom', path: ['lifecycle', 'seal'], message: defaultSealChainColumnMessage(fault, injectsTenantColumn) });
  }
}

/**
 * [#41411] The remainder entry `'*'` is written at most once in an object's
 * `relatedLists`: a second one would place the same lists twice. Each repeat
 * is refused at its own index, naming the first.
 */
function refuseRepeatedRelatedListsRemainder(relatedLists: unknown, ctx: z.RefinementCtx): void {
  if (!Array.isArray(relatedLists)) return;
  const first = relatedLists.findIndex(isRelatedListsRemainder);
  if (first === -1) return;
  relatedLists.forEach((entry: unknown, index: number) => {
    if (index === first || !isRelatedListsRemainder(entry)) return;
    ctx.addIssue({
      code: 'custom',
      path: ['relatedLists', index],
      message:
        `relatedLists[${index}] repeats '${RELATED_LISTS_REMAINDER}' (already at relatedLists[${first}]): ` +
        `'${RELATED_LISTS_REMAINDER}' places every remaining list once, so it is written at most once. Remove this entry.`,
    });
  });
}

/**
 * [#27069] A field group that carries `relatedList` stands for a body table,
 * not a section of fields, so no field may join it. One located issue per
 * field whose `group` names such a group, at `['fields', <name>, 'group']`.
 *
 * Judged here, in the object's `superRefine` beside
 * {@link refuseAttachedBlockConflicts}, for the reason given there: only the
 * object holds both the groups and the field map, and the existing callback
 * adds no check node the JSON Schema projection would have to drop. Whether the
 * named relationship exists is a cross-object question, judged at
 * `defineStack` (`validateCrossReferences`, `stack.zod.ts`).
 */
function refuseFieldsInRelatedListGroups(fieldGroups: unknown, fields: unknown, ctx: z.RefinementCtx): void {
  if (!Array.isArray(fieldGroups) || fields === null || typeof fields !== 'object') return;
  const tableGroups = new Map<string, string>();
  for (const group of fieldGroups) {
    if (group !== null && typeof group === 'object' && typeof group.key === 'string' && typeof group.relatedList === 'string') {
      tableGroups.set(group.key, group.relatedList);
    }
  }
  if (tableGroups.size === 0) return;
  for (const [name, field] of Object.entries(fields)) {
    const group = field !== null && typeof field === 'object' ? (field as { group?: unknown }).group : undefined;
    if (typeof group !== 'string' || !tableGroups.has(group)) continue;
    ctx.addIssue({
      code: 'custom',
      path: ['fields', name, 'group'],
      message:
        `Field '${name}' names the field group '${group}', but that group places the related list `
        + `'${tableGroups.get(group)}' (its \`relatedList\`), so it holds no fields. Put the field in another `
        + 'group, or declare a group of fields beside the table and name that one.',
    });
  }
}

/**
 * [ADR-0085, Note of 2026-11-27] Each `fieldTabs` entry names field groups this
 * object declares, each group at most once across the tabs. One located issue
 * per offending `groups` entry, at `['fieldTabs', i, 'groups', j]`:
 *
 * - a key `fieldGroups` does not declare (an object with no `fieldGroups`
 *   declares none);
 * - a group an earlier tab (or an earlier position of the same tab) already
 *   names, naming where it was first named.
 *
 * A group carrying `relatedList` is accepted (#41075, ruling 7725445217): the
 * record page draws the child's table in that tab instead of the overview,
 * while the parent's forms still inline it at the group.
 *
 * Judged here, in the object's `superRefine`, for the reason
 * {@link refuseFieldsInRelatedListGroups} gives: only the object holds both
 * lists. A repeated tab `key` is refused here too, at the second entry's `key`
 * (`['fieldTabs', i, 'key']`): one place judges the whole list, and a
 * refinement on the array itself would be one more rule the published JSON
 * Schema drops.
 */
function refuseDishonestFieldTabs(fieldTabs: unknown, fieldGroups: unknown, ctx: z.RefinementCtx): void {
  if (!Array.isArray(fieldTabs)) return;
  const declared = new Set<string>();
  if (Array.isArray(fieldGroups)) {
    for (const group of fieldGroups) {
      if (group !== null && typeof group === 'object' && typeof (group as { key?: unknown }).key === 'string') {
        declared.add((group as { key: string }).key);
      }
    }
  }
  const namedBy = new Map<string, string>();
  const tabKeys = new Set<string>();
  fieldTabs.forEach((tab: unknown, index: number) => {
    if (tab === null || typeof tab !== 'object') return;
    const { key, groups } = tab as { key?: unknown; groups?: unknown };
    if (typeof key === 'string') {
      if (tabKeys.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['fieldTabs', index, 'key'],
          message: `fieldTabs[].key must be unique within an object: '${key}' is already a field tab's key, and each record-page field tab has its own`,
        });
      }
      tabKeys.add(key);
    }
    if (!Array.isArray(groups)) return;
    const tabName = typeof key === 'string' ? `'${key}'` : `#${index + 1}`;
    groups.forEach((group: unknown, at: number) => {
      if (typeof group !== 'string') return;
      const path = ['fieldTabs', index, 'groups', at];
      if (!declared.has(group)) {
        ctx.addIssue({
          code: 'custom',
          path,
          message:
            `Field tab ${tabName} names the field group '${group}', which this object's \`fieldGroups\` does not declare. `
            + 'A fieldTabs entry (`ObjectSchema.fieldTabs`) names keys of the object\'s own `fieldGroups`: declare the '
            + 'group, or name a declared one. (A form\'s tabbed field layout lists field names; that is the form-level '
            + '`FormSchema.fieldTabs`.)',
        });
        return;
      }
      const first = namedBy.get(group);
      if (first !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path,
          message:
            `The field group '${group}' is named by two field tabs, ${first} and ${tabName}. A group is drawn in one `
            + 'place: remove it from one of the two `groups` lists.',
        });
        return;
      }
      namedBy.set(group, tabName);
    });
  });
}

/**
 * A field group's `fields` list and a field's own `group` are two spellings of
 * one membership (`ObjectFieldGroupSchema.fields`), so where both speak they
 * must agree. One located issue per disagreement:
 *
 * - `fields` on a group that places a related list (`relatedList`): such a
 *   group holds no fields — at `['fieldGroups', i, 'fields']`;
 * - a name one list repeats — at the repeat;
 * - a field two groups list — at the second listing, naming the first group;
 * - a listed field whose own `group` names a different DECLARED group — at
 *   the listing AND at `['fields', <name>, 'group']`, each naming the other,
 *   so the author sees both places to fix. A `group` naming no declared key
 *   is not another group (it means ungrouped, and lint reports it as
 *   `field-group-undeclared`), so the list wins and nothing is refused —
 *   renaming a group's key never makes its listed members unparseable.
 *
 * A listed name the object declares no field for is NOT judged: the layout
 * skips it, and refusing it would make the object unparseable the moment any
 * door removes a field without editing every list. A field whose `group` names
 * a listing group the list leaves out is not a conflict either: it is placed
 * after the listed members (`deriveFieldGroupLayout`).
 *
 * Judged in the object's `superRefine` for the reason
 * {@link refuseFieldsInRelatedListGroups} gives: only the object holds both the
 * groups and the field map.
 */
function refuseFieldGroupMembershipConflicts(fieldGroups: unknown, fields: unknown, ctx: z.RefinementCtx): void {
  if (!Array.isArray(fieldGroups)) return;
  const fieldMap = fields !== null && typeof fields === 'object' ? (fields as Record<string, unknown>) : {};
  const listedIn = new Map<string, string>();
  // Only a `group` naming ANOTHER DECLARED group disagrees with a list: one
  // naming no declared key means ungrouped (lint reports it as
  // `field-group-undeclared`), so the list simply wins.
  const declaredKeys = new Set(
    fieldGroups
      .map((g: unknown) => (g !== null && typeof g === 'object' ? (g as { key?: unknown }).key : undefined))
      .filter((k): k is string => typeof k === 'string'),
  );
  fieldGroups.forEach((group: unknown, index: number) => {
    if (group === null || typeof group !== 'object') return;
    const { key, relatedList, fields: members } = group as { key?: unknown; relatedList?: unknown; fields?: unknown };
    if (!Array.isArray(members) || typeof key !== 'string') return;
    if (typeof relatedList === 'string') {
      ctx.addIssue({
        code: 'custom',
        path: ['fieldGroups', index, 'fields'],
        message:
          `Field group '${key}' places the related list '${relatedList}' (its \`relatedList\`), so it holds no `
          + 'fields and may not list any. Move these fields into a group of fields beside the table.',
      });
      return;
    }
    const seen = new Set<string>();
    members.forEach((name: unknown, at: number) => {
      if (typeof name !== 'string') return;
      const path = ['fieldGroups', index, 'fields', at];
      if (seen.has(name)) {
        ctx.addIssue({ code: 'custom', path, message: `Field group '${key}' lists the field '${name}' twice. List each field once.` });
        return;
      }
      seen.add(name);
      const first = listedIn.get(name);
      if (first !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path,
          message:
            `Field '${name}' is listed by two field groups, '${first}' and '${key}'. A field belongs to one group: `
            + 'remove it from one of the two lists.',
        });
        return;
      }
      listedIn.set(name, key);
      const field = fieldMap[name];
      const own = field !== null && typeof field === 'object' ? (field as { group?: unknown }).group : undefined;
      if (typeof own !== 'string' || own === key || !declaredKeys.has(own)) return;
      const message =
        `Field '${name}' is listed by the field group '${key}' (its \`fields\`), but its own \`group\` names `
        + `'${own}'. The two say different things: keep the field in '${key}'s list and drop its \`group\` `
        + `(the list is the current spelling), or remove it from the list.`;
      ctx.addIssue({ code: 'custom', path, message });
      ctx.addIssue({ code: 'custom', path: ['fields', name, 'group'], message });
    });
  });
}

/**
 * [ADR-0055 §1 · #23100, maintainer ruling B] A `controlled_by_parent` object
 * derives its master from EXACTLY ONE `master_detail` field declared
 * `required: true`. The parse refuses the object otherwise — zero such fields,
 * or two or more — naming the object and the rule, at
 *
 * ⚠️ Amended by ruling A of #30905 (ADR-0055 §1 as amended): with no required
 * one, the object's ONLY `master_detail`, declared `required: false`, is its
 * master too, an OPTIONAL one — a detail row may name no master, and such a
 * row is read by its owner and by View All on the detail. On the parsed map an
 * omitted `required` is `false` (see below), so this refinement admits it as
 * the optional master as well: the parse cannot tell the two spellings apart.
 * The omission is caught where it is visible — `ObjectSchema.create()` forces
 * it to `true`, the stored-row seams convert it to `true`, and `os lint`'s
 * `relationship/master-detail-required` reports it at `error`. The rest of
 * this docblock records the rule as first landed and reads with that change:
 * `['sharingModel']` (nothing to derive from) or `['fields']` (more than one
 * candidate), the same two locations `os lint` reports
 * `security-controlled-by-parent-no-relation` /
 * `security-controlled-by-parent-ambiguous-relation` at.
 *
 * Why the parse and not only the builder: the shapes this refuses were
 * reachable through every door that does not run `ObjectSchema.create()` — a
 * plain object literal handed to `defineStack`, a raw `.parse()`, a stored
 * `sys_metadata` row — and the security runtime used to derive a master from
 * them anyway, through two fallbacks ADR-0055 §1 never recorded: ANY
 * `master_detail` (required or not), then a required `lookup`. Both retired
 * with this rule (ADR-0049 enforce-or-remove; the step-18 semantic migration
 * `cbp-master-relation-tiers-retired`), so the runtime now derives a master
 * from exactly the field this rule accepts and from nothing else, and an
 * object this rule refuses is denied every read and refused every write by the
 * runtime too. The parse says so where an author is present to act.
 *
 * [#25092, ruling 6328204856 route A] The one master must also be WRITABLE:
 * a required `master_detail` declared `readonly: true` or `system: true` is
 * refused at `['fields']` (shape `master-not-writable`). ADR-0055 §1 derives
 * the master from a reference every write of a detail supplies, and a field
 * carrying either flag is not one an author's write supplies. Unlike the shapes above, the runtime still
 * resolves this one (the flags do not change which field is the master), so
 * this half of the rule lives at the parse alone, the authoring contract, and
 * the runtime is not changed by it. `os lint`'s
 * `relationship/master-detail-required` reports the same flags at `error` on
 * every `master_detail` of the object; it is the advisory sweep, this is the
 * refusal every door that parses meets.
 *
 * Read on the PARSED field map: `required` is `z.boolean().default(false)`, so
 * an omitted `required` here is `false` — and is refused. ⚠️ Since ruling A of
 * #30905, `false` on the object's only `master_detail` is the optional master,
 * so an omitted one is admitted as that (see above). That is the builder's
 * own contract seen from the other side: `ObjectSchema.create()` forces an
 * omitted `required` to `true` on every `master_detail` under this sharing
 * model ({@link forceCbpMasterDetailRequired}), so an object authored through
 * the builder with one `master_detail` always passes, and one authored with two
 * always has two required ones and is refused. A field's `reference` needs no
 * test here: `FieldSchema` already refuses a `master_detail` without one.
 *
 * Metadata at rest still LOADS. The stored-row seams first replay the ADR-0087
 * D2 conversion `cbp-master-detail-required-defaulted`, which gives an OMITTED
 * `required` on an object's one `master_detail` the builder's own `true`. That
 * is the one lossless shape, and objectui's Studio writes it. An object that
 * still fails this parse registers anyway, under a `[metadata_spec_invalid]`
 * diagnostic carrying this message (ADR-0087's 2026-07-31 addendum, "reads
 * diagnose, never drop"), and the save door refuses it with 422. The other
 * shapes are not converted:
 *   - an explicit `required: false` — the builder refuses it, too (⚠️ until
 *     ruling A of #30905; on the object's only `master_detail` it is the
 *     optional master now, accepted as stored);
 *   - two masters — choosing one is the pick §1 refuses;
 *   - a required `lookup` — turning it into a `master_detail` changes what
 *     deleting the master does to every row, and whether the object should
 *     rather leave `controlled_by_parent` is the author's decision.
 * The conversion is retired from the authoring load path, so a live author
 * still meets this refusal.
 *
 * The predicate and the message live in `controlled-by-parent-master.ts`
 * ({@link controlledByParentMasterRefusal}), which the v18 upgrade's stored-row
 * listing reads too: `os migrate meta --stored` lists each stored object this
 * refinement refuses, by object, with the fate of its shape (#23270).
 *
 * The issue carries `params: { code: CONTROLLED_BY_PARENT_MASTER_INVALID, shape }`
 * ({@link CONTROLLED_BY_PARENT_MASTER_INVALID}), so a surface that shows the
 * refusal in the author's language selects its wording by the shape instead of
 * reading the English `message`.
 */
function refuseControlledByParentWithoutOneMaster(
  objectName: unknown,
  sharingModel: unknown,
  fields: unknown,
  ctx: z.RefinementCtx,
): void {
  const refusal = controlledByParentMasterRefusal(objectName, sharingModel, fields);
  if (refusal === undefined) return;
  const params: ControlledByParentMasterIssueParams = {
    code: CONTROLLED_BY_PARENT_MASTER_INVALID,
    shape: refusal.shape,
  };
  ctx.addIssue({ code: 'custom', path: [refusal.path], message: refusal.message, params });
}

/**
 * [ADR-0055 §3 amendment · ruling 6398566164] `sharing.controlledByParent.ownerMayEdit: true`
 * is read by exactly one door — the master-write gate of a
 * `sharingModel: 'controlled_by_parent'` detail — so on any other object it is
 * a declared capability the runtime never delivers (ADR-0049). Refused here,
 * at the object's own door, with the path of the key and the fix: a
 * `private` / `public_read` / `public_read_write` object already lets its
 * owner write under its own model, so the key is deleted; an object meant to
 * be a detail sets `sharingModel: 'controlled_by_parent'` and declares its
 * one required `master_detail` (judged beside this, by
 * {@link refuseControlledByParentWithoutOneMaster}).
 *
 * Only the sharing-model half is judged at parse. Whether the object carries
 * the `owner_id` column the opt-in reads is the injected-column plan's
 * question (`resolveInjectedSystemColumns`, which imports this module — the
 * same cycle the attached-block refusal above stops at); the gate reads the
 * stored row's `owner_id` and admits nobody when it is absent, and the
 * relation resolver reports the inert opt-in once per object.
 */
function refuseControlledByParentOwnerMayEditOffDetail(
  objectName: unknown,
  sharingModel: unknown,
  sharing: unknown,
  ctx: z.RefinementCtx,
): void {
  if (!controlledByParentOwnerMayEdit({ sharing })) return;
  if (sharingModel === 'controlled_by_parent') return;
  const name = typeof objectName === 'string' && objectName.length > 0 ? objectName : '<unnamed>';
  const model = typeof sharingModel === 'string' ? `'${sharingModel}'` : 'no sharingModel';
  ctx.addIssue({
    code: 'custom',
    path: ['sharing', 'controlledByParent', 'ownerMayEdit'],
    message:
      `Object "${name}" declares sharing.controlledByParent.ownerMayEdit: true under ${model}. ` +
      "The opt-in is read only on a sharingModel: 'controlled_by_parent' detail (ADR-0055 §3): it lets the " +
      "row's owner update the row with read access to the master. Under any other sharing model the owner " +
      'already writes under that model, and nothing reads this key. Delete the key, or make this object a ' +
      "detail: sharingModel: 'controlled_by_parent' plus one required master_detail field.",
  });
}

/**
 * [ADR-0055 §3 as amended for #33250 · ruling A+] `sharing.controlledByParent.writeRequiresMasterRead: true`
 * is read by exactly one door, the master-write gate of a
 * `sharingModel: 'controlled_by_parent'` detail, so on any other object it is a
 * declared capability the runtime never delivers (ADR-0049), refused exactly as
 * {@link refuseControlledByParentOwnerMayEditOffDetail} refuses its sibling.
 *
 * On a detail, declaring it beside `ownerMayEdit: true` is refused too: with
 * read on the master as the master question for every write, the owner leg can
 * admit nobody the gate does not already admit, so the second key is a
 * declaration that changes nothing. The fix names the key to delete. No
 * shipped object can carry the pair: the key is new in this release.
 */
function refuseControlledByParentWriteRequiresMasterReadMisplaced(
  objectName: unknown,
  sharingModel: unknown,
  sharing: unknown,
  ctx: z.RefinementCtx,
): void {
  if (!controlledByParentWriteRequiresMasterRead({ sharing })) return;
  const name = typeof objectName === 'string' && objectName.length > 0 ? objectName : '<unnamed>';
  if (sharingModel !== 'controlled_by_parent') {
    const model = typeof sharingModel === 'string' ? `'${sharingModel}'` : 'no sharingModel';
    ctx.addIssue({
      code: 'custom',
      path: ['sharing', 'controlledByParent', 'writeRequiresMasterRead'],
      message:
        `Object "${name}" declares sharing.controlledByParent.writeRequiresMasterRead: true under ${model}. ` +
        "The opt-in is read only on a sharingModel: 'controlled_by_parent' detail (ADR-0055 §3): it lets anyone " +
        "who can read the master insert, update and delete the detail under the detail's own permissions. Under " +
        'any other sharing model the master gate does not run, and nothing reads this key. Delete the key, or ' +
        "make this object a detail: sharingModel: 'controlled_by_parent' plus one required master_detail field.",
    });
    return;
  }
  if (controlledByParentOwnerMayEdit({ sharing })) {
    ctx.addIssue({
      code: 'custom',
      path: ['sharing', 'controlledByParent', 'ownerMayEdit'],
      message:
        `Object "${name}" declares both sharing.controlledByParent.writeRequiresMasterRead: true and ` +
        'ownerMayEdit: true. With writeRequiresMasterRead the master gate asks only read access to the master ' +
        "for every write, the owner's included, so ownerMayEdit admits no one more. Delete ownerMayEdit; " +
        'writeRequiresMasterRead already admits the owner.',
    });
  }
}

/**
 * [ADR-0015 §4.2 · #25168] An `external` binding names, in the object's own
 * `datasource`, a datasource that is not the platform's managed primary.
 *
 * The half of the rule that needs nothing but the object: `'default'` (also
 * the parsed value of an omitted `datasource`) is the host's primary
 * datasource, which is managed by construction, so an `external` binding on it
 * is refused wherever an object is parsed — `ObjectSchema.create` at module
 * load, `defineStack`, `os validate`, and the object save door with `422
 * INVALID_METADATA`. The half that needs the named datasource's definition is
 * `defineStack`'s, for a datasource the same stack declares. Predicate and
 * message: `external-binding-datasource.ts`
 * ({@link externalBindingDatasourceRefusal}), which the v18 stored-row listing
 * reads too, so `os migrate meta --stored` lists each stored object this
 * refuses.
 *
 * Metadata at rest still LOADS: a stored object this refuses registers under a
 * `[metadata_spec_invalid]` diagnostic carrying this message, and its next
 * save is refused.
 */
function refuseExternalBindingOnPrimaryDatasource(
  objectName: unknown,
  external: unknown,
  datasource: unknown,
  ctx: z.RefinementCtx,
): void {
  const refusal = externalBindingDatasourceRefusal(objectName, external, datasource);
  if (refusal === undefined) return;
  ctx.addIssue({ code: 'custom', path: [refusal.path], message: refusal.message });
}

/**
 * [ADR-0153 D4] On a write-locked bucket (`synced`,
 * {@link MANAGED_BY_WRITE_LOCKED_BUCKETS}) `userActions` may not open a write
 * verb — a named exception to ADR-0103 D1. One located issue per opened verb,
 * at `['userActions', <verb>]`: a bare `true`, or the object form with
 * `enabled: true`. Closing a verb (`false`) restates the default and is
 * accepted, as is any `exportCsv`, which is not a write.
 *
 * Refused at parse on every door, not only at `create()`: the bucket is new,
 * so no stored object carries the shape. {@link resolveCrudAffordances}
 * keeps the four verbs closed on the bucket anyway, so a document that reached
 * a reader without this parse still offers no member write.
 *
 * Kept in the existing callback beside {@link refuseExternalBindingOnPrimaryDatasource}
 * so it adds no check node the JSON Schema projection would have to drop.
 */
function refuseWriteLockedUserActions(
  objectName: unknown,
  managedBy: unknown,
  userActions: unknown,
  ctx: z.RefinementCtx,
): void {
  if (typeof managedBy !== 'string' || !MANAGED_BY_WRITE_LOCKED_BUCKETS.has(managedBy)) return;
  if (userActions === null || typeof userActions !== 'object') return;
  const name = typeof objectName === 'string' && objectName.length > 0 ? objectName : 'this object';
  for (const verb of ['create', 'import', 'edit', 'delete'] as const) {
    const flag = (userActions as Record<string, unknown>)[verb];
    const opens = flag === true
      || (flag !== null && typeof flag === 'object' && (flag as { enabled?: unknown }).enabled === true);
    if (!opens) continue;
    ctx.addIssue({
      code: 'custom',
      path: ['userActions', verb],
      message:
        `Object '${name}' is managedBy: '${managedBy}', whose rows a pull copies from their source, and ` +
        `userActions.${verb} may not open a write on it: a member's edit would be kept or overwritten by the ` +
        'next pull with no word. Remove the entry. A change to the data belongs in the source, through a ' +
        'declared action that calls it; the next pull brings the change home.',
    });
  }
}

/**
 * [ruling 7000907189 point 1 · ADR-0049] `userActions.transfer` may open the
 * Change Owner action only on an object that is structurally eligible for it
 * (`transferIneligibilityReason`, `user-action-transfer.ts`): the platform
 * injects its reassignable `owner_id`, an owner is provable for it (an
 * ADR-0015 `external` object declares `owner_id` or maps a remote column onto
 * it), and the object does not declare that field read-only. One located issue
 * at `['userActions', 'transfer']` for a bare `true`, or the object form with
 * `enabled: true`, on any other object — the structure keeps the action off
 * there whatever the switch says, so the entry would be a key nothing honours.
 * The reason clause carries its own arm's prescription where one exists (drop
 * `readonly`, set `ownership`, declare or map the external owner); the message
 * ends with the one every arm shares, removing the entry or setting it to
 * false. Closing it (`false`) restates the structure and is accepted, as is a
 * predicate-only object form, which opens nothing.
 *
 * Refused at parse on every door, not only at `create()`: the key is new, so no
 * stored object carries it. Kept in the existing callback beside
 * {@link refuseWriteLockedUserActions} so it adds no check node the JSON Schema
 * projection would have to drop.
 */
function refuseIneligibleUserActionTransfer(
  object: { name?: unknown; userActions?: unknown },
  ctx: z.RefinementCtx,
): void {
  const userActions = object.userActions;
  if (userActions === null || typeof userActions !== 'object') return;
  const flag = (userActions as Record<string, unknown>).transfer;
  const opens = flag === true
    || (flag !== null && typeof flag === 'object' && (flag as { enabled?: unknown }).enabled === true);
  if (!opens) return;
  const reason = transferIneligibilityReason(object);
  if (reason === undefined) return;
  const name = typeof object.name === 'string' && object.name.length > 0 ? object.name : 'this object';
  ctx.addIssue({
    code: 'custom',
    path: ['userActions', 'transfer'],
    message:
      `Object '${name}' cannot offer the Change Owner action: ${reason}. ` +
      'userActions.transfer turns the action on or off only on an object whose records have a reassignable ' +
      'owner (the injected owner_id, on an object with ownership user or omitted, no managedBy and not a sys_ ' +
      'name, provable on an external object, and not declared readonly), so true here is a switch nothing ' +
      'honours. Otherwise remove the entry, or set it to false.',
  });
}

/**
 * [ruling 7000907189 point 4 · ADR-0049] `transferBehavior: 'cascade'` on a
 * reference field asks a Change Owner of the parent to move THIS object's rows
 * too, by the same action — so this object must offer Change Owner itself
 * (`transferCascadeIneligibilityReason`, `user-action-transfer.ts`):
 * structurally eligible, not a `controlled_by_parent` detail (its access
 * follows its master, so it is not cascaded for access), and its
 * `userActions.transfer` not off. One located issue at
 * `['fields', <name>, 'transferBehavior']` per such field anywhere else — the
 * endpoint would never run the cascade, so the declaration would be a key
 * nothing honours. `'none'` is accepted everywhere the field's own type
 * admits the key (the type half is `FieldSchema`'s).
 *
 * Refused at parse on every door: the key is new, so no stored object carries
 * it. Kept in the existing callback so it adds no check node the JSON Schema
 * projection would have to drop.
 */
function refuseIneligibleTransferCascades(
  object: { name?: unknown; fields?: unknown },
  ctx: z.RefinementCtx,
): void {
  const fields = object.fields;
  if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) return;
  let reason: string | undefined | null = null;
  for (const [fieldName, field] of Object.entries(fields as Record<string, unknown>)) {
    if ((field as { transferBehavior?: unknown } | null)?.transferBehavior !== 'cascade') continue;
    if (reason === null) reason = transferCascadeIneligibilityReason(object);
    if (reason === undefined) return;
    const name = typeof object.name === 'string' && object.name.length > 0 ? object.name : 'this object';
    ctx.addIssue({
      code: 'custom',
      path: ['fields', fieldName, 'transferBehavior'],
      message:
        `Field '${fieldName}' declares transferBehavior: 'cascade', but object '${name}' cannot take a Change ` +
        `Owner cascade: ${reason}. A cascade moves this object's records by the Change Owner action, so it ` +
        "acts only on an object that offers that action itself. Set transferBehavior to 'none' or remove it.",
    });
  }
}

/**
 * [ruling A on the read half of #32442] `enable.aiReadable` is declared only
 * where it has a reader: a `sys_*` object outside the stored-metadata family.
 * One located issue at `['enable', 'aiReadable']`; the family is judged before
 * the key is read, and any declared value is judged, `false` included.
 *
 * Refused at parse on every door, not only at `create()`: the key is new, so
 * no stored object carries it. Kept in the existing callback beside
 * {@link refuseExternalBindingOnPrimaryDatasource} so it adds no check node the
 * JSON Schema projection would have to drop. Predicate and message:
 * `ai-read-exposure.ts` ({@link aiReadExposureRefusal}).
 */
function refuseMisplacedAiReadExposure(objectName: unknown, enable: unknown, ctx: z.RefinementCtx): void {
  const refusal = aiReadExposureRefusal(objectName, enable);
  if (refusal === undefined) return;
  ctx.addIssue({ code: 'custom', path: [...refusal.path], message: refusal.message });
}

/**
 * [#26725] An object's `actions` array declares each action name once. One
 * located issue per repeated name, at `['actions', <index>]` of its SECOND
 * declaration, naming the name and every index. Before this, the object save
 * door saved and published two actions under one name, and which one ran was
 * undefined; `defineStack`'s duplicate action-key check refused the same pair
 * only for a stack.
 *
 * Kept in the existing callback beside {@link refuseExternalBindingOnPrimaryDatasource}
 * so it adds no check node the JSON Schema projection would have to drop.
 * Predicate and message: `duplicate-action-names.ts`
 * ({@link duplicateActionNames}), which the v18 stored-row listing reads too,
 * so `os migrate meta --stored` lists each stored object this refuses.
 *
 * Metadata at rest still LOADS: a stored object this refuses registers under a
 * `[metadata_spec_invalid]` diagnostic carrying this message, and its next
 * save is refused.
 */
function refuseDuplicateActionNames(objectName: unknown, actions: unknown, ctx: z.RefinementCtx): void {
  for (const duplicate of duplicateActionNames(objectName, actions)) {
    ctx.addIssue({ code: 'custom', path: ['actions', duplicate.indexes[1]!], message: duplicate.message });
  }
}

/**
 * [ADR-0153 D4] The field-name prefix reserved for the platform's sync-in
 * provenance columns (`_sync_source`, `_sync_external_id`, `_sync_pulled_at`,
 * `_sync_run_id`, `_sync_deleted_at`, `_sync_source_package`), which the pull
 * stamps on a `synced` object. An author field may not take it, on any object: field keys may
 * start with `_`, and an author's own `_sync_…` column would collide with
 * the platform's or be read as one. The underscore keeps the platform's
 * columns apart from an author's `synced_at` or `external_id`.
 */
const SYNC_RESERVED_FIELD_PREFIX_REFUSED =
  'Field names starting with "_sync_" are reserved for the platform\'s sync-in provenance columns, which a '
  + 'pull stamps on a synced object; no author field may take the prefix. Rename the field (e.g. "synced_at", '
  + '"external_id").';

/**
 * The key grammar of a field an AUTHOR declares: {@link FieldNameKeySchema},
 * minus the reserved `_sync_` prefix. Read by the two records that declare
 * fields (`ObjectSchema.fields`, `ObjectExtensionSchema.fields`); a display
 * patch (`fieldPatches`) declares no field and keeps the plain grammar. A
 * second `.regex()`, so the published JSON Schema states the reservation too
 * (an `allOf` of the two patterns), not only the parse.
 */
const AuthorFieldNameKeySchema = FieldNameKeySchema.regex(/^(?!_sync_)/, {
  message: SYNC_RESERVED_FIELD_PREFIX_REFUSED,
});

// `ownership: 'business_unit'` (ADR-0117 D1). Refused at every save, publish and
// `os validate`, and kept only on a body already stored or installed
// (`retiredValueLoadedAtRest`): the `object-ownership-business-unit-to-org`
// conversion (ADR-0087 D2) rewrites the objects whose readers it cannot change
// and leaves a private one, or one with an `owner_id` of its own, for its author.
const OWNERSHIP_BUSINESS_UNIT_RETIRED =
  "`object.ownership: 'business_unit'` was removed in @objectstack/spec 19.1.0 (ADR-0117 D1) — the platform never "
  + "read which unit owned a record, so the value did what `'org'` does: no `owner_id`, no owner. Use `'org'` on an "
  + 'object whose `sharingModel` is `public_read`, `public_read_write` or `controlled_by_parent`; who reads and '
  + "writes its records does not change. On a private object (also one with no `sharingModel`) choose `'user'`, so "
  + "each record has a person as its owner, or `'org'` with one of those three models. An object that declares an `owner_id` field of its own: `'user'` if "
  + "that field is the owner of a record, `'org'` if nobody is. To record which unit a "
  + 'record belongs to, declare a lookup field to `sys_business_unit`. Coming from 18.x, start from 18 instead of '
  + '19.0. Run `os migrate meta --from 19.0` to list the mechanical edits for the non-private case; `--write` '
  + 'applies the ones it can prove, and a private object, or one with its own `owner_id`, is listed for you to decide.';

// ⚠️ ORDER IS LOAD-BEARING (#5593). This map used to live ~700 lines BELOW
// `ObjectSchemaBase`, and the error map that reads it was built lazily
// (`objectUnknownKeyErrorImpl ??= …`) purely to step around the temporal dead
// zone that created. `strictObject` evaluates its options object at
// CONSTRUCTION — that is what lets the audit in `alias-integrity.test.ts` judge
// the table against the real `.shape` — so the deferral had to go, and the
// declaration order is what replaces it. Keep this block above
// `ObjectSchemaBase`; moving it back reintroduces the TDZ as a module-init
// crash under `OS_EAGER_SCHEMAS=1` (how `build-schemas.ts` runs), which the
// test suite does not reach because tests import lazily.
const ObjectSchemaBase = strictObject(
  {
    surface: 'this object',
    // The same semantic renames the WARNING layer already knew
    // (`OBJECT_KEY_GUIDANCE`). Graduating a surface from warn to reject must
    // not cost the author a prescription: `capabilities` → `enable` is a
    // different word for the same intent, so edit distance cannot reach it and
    // only an explicit entry can.
    aliases: { capabilities: 'enable', features: 'enable' },
    guidance: UNKNOWN_KEY_GUIDANCE,
    history:
      'Until this shape was closed these were dropped silently on the PARSE path — '
      + '`ObjectSchema.create()` has rejected them, but `defineStack({ objects })`, '
      + '`/api/v1/meta/types/object` and the App Studio form all go through `parse()`, which did not.',
  },
  {
  /**
   * Identity & Metadata
   */
  name: z.string().regex(/^[a-z_][a-z0-9_]*$/).describe('Machine unique key (snake_case). Immutable.'),
  label: z.string().optional().describe('Human readable singular label (e.g. "Account")'),
  pluralLabel: z.string().optional().describe('Human readable plural label (e.g. "Accounts")'),
  description: z.string().optional().describe('Developer documentation / description'),
  icon: OBJECT_ICON_SCHEMA,
  // [#35985] The colour of the square the icon is drawn on, from a closed palette.
  color: OBJECT_COLOR_SCHEMA,
  // [#36366] The order of the object's actions and which are buttons, per scope (list, record).
  actionLayout: OBJECT_ACTION_LAYOUT_SCHEMA,

  /**
   * Taxonomy & Organization
   */
  // `tags`, `active`, `abstract` removed in the 16.x line (#2377, ADR-0049):
  // no runtime reader (an "inactive"/"abstract" object still got a table and was
  // fully usable; tags were never consumed). `isSystem` STAYS — it is live:
  // plugin-sharing effectiveSharingModel defaults a no-sharingModel isSystem
  // object to public, and the security-posture lint exempts system objects.
  isSystem: z.boolean().optional().default(false).describe('Is system object (protected from deletion; defaults its org-wide sharing to public when no sharingModel is set — plugin-sharing)'),

  /**
   * Managed-by hint — declares which lifecycle bucket the object belongs
   * to so UI clients render the appropriate set of CRUD affordances and
   * the security layer can enforce matching defaults. Modelled after the
   * way Salesforce / ServiceNow / Workday segregate user-owned business
   * data from admin-authored configuration, system-driven runtime rows,
   * and append-only audit trails.
   *
   * - `platform`     — **Default.** User-owned business data. Generic
   *   New / Import / Edit / Delete affordances are all shown. Example:
   *   the user's own `sys_attachment`, `sys_comment`.
   * - `config`       — Admin-authored metadata / configuration. Generic
   *   New / Edit / Delete shown (admins author via wizard or form), but
   *   CSV Import is suppressed (config rows have nested JSON envelopes
   *   that don't round-trip through a flat sheet; clients should offer a
   *   purpose-built "Import definition (JSON)" action instead). Example:
   *   `sys_sharing_rule`, `sys_position`, `sys_permission_set`, `sys_view`,
   *   `sys_app`.
   * - `system-data`  — Platform-defined schema that holds **admin/user-writable
   *   DATA**: the RBAC link tables (`sys_user_position`,
   *   `sys_user_permission_set`, `sys_position_permission_set`, governed by
   *   the `DelegatedAdminGate`), `sys_user_preference`, the messaging config
   *   grids (`sys_notification_template`, `_preference`). Two
   *   boundaries define it: the SCHEMA is the platform's (versioned with the
   *   release, not tenant-modelled — that is `platform`), while the DATA is the
   *   admin's or the user's, written through a governed path (not the engine's —
   *   that is `engine-owned`). The bucket DEFAULT is therefore WRITABLE (full
   *   CRUD); narrow it with {@link userActions} where an object takes less. The
   *   affordance is a declaration only — the real authz stays the
   *   delegated-admin gate / RLS / permission sets.
   *   (Renamed from the residual `system` in v17 — #3355. `system` named the
   *   bucket after the half of the overload v16 had already moved out to
   *   `engine-owned`, so it read as "the engine owns this" on precisely the
   *   objects users write.)
   * - `engine-owned` — Runtime rows whose lifecycle a platform service owns
   *   end to end (the approval engine, the sharing engine, the job runner, the
   *   metadata store, …), written only via `isSystem` / a service `SYSTEM_CTX` /
   *   a context-less engine call. No user writes, ever. Generic CRUD is hidden —
   *   users interact via *domain actions* on the source record (e.g. "Submit
   *   for Approval" creates a `sys_approval_request`). Example:
   *   `sys_approval_request`, `sys_record_share`, `sys_notification`,
   *   `sys_automation_run`, `sys_job`, `sys_metadata`, `sys_secret`. (ADR-0103;
   *   the explicit successor to the old engine-owned-DEFAULT overload of
   *   `system`. `append-only` objects granting no resolved write are also
   *   treated as engine-owned by the write guard, so the split is a
   *   self-documenting relabel, not an enforcement change.)
   * - `append-only`  — Immutable audit log. No New / Import / Edit /
   *   Delete; only View and Export. Example: `sys_approval_action`,
   *   `sys_audit_log`, `sys_activity`, `sys_email`, `sys_presence`.
   * - `synced`       — An ordinary business object whose rows are COPIED by a
   *   pull (ADR-0153 D4): a `mapping` carrying a `connectorSource` or a
   *   `datasourceSource` fills it on a `job`'s schedule, as the system. Read
   *   like any object (permissions, RLS, reports, flows), read-only to members:
   *   the default row is `engine-owned`'s, and — the one bucket where this is
   *   so, a named exception to ADR-0103 D1 — `userActions` may not open a
   *   write verb on it (refused at parse). A change to the source data goes
   *   through a declared action that calls the source; the next pull brings it
   *   home. Unlike `engine-owned`, its rows are the organization's business
   *   data, and its `sharingModel` is authored like any custom object's.
   * - `better-auth`  — Identity tables owned by the better-auth driver
   *   (sys_user, sys_session, sys_account, sys_member, sys_organization,
   *   sys_api_key, sys_jwks, sys_verification, sys_two_factor,
   *   sys_oauth_*, sys_device_code). Mutations must flow through the
   *   better-auth API so password hashing, token signing, email
   *   verification, and invitation flows fire correctly. Generic CRUD
   *   suppressed; replaced by purpose-built actions
   *   (Invite User, Reset Password, Revoke Session, Rotate Key, …).
   *
   * The flag supplies the DEFAULT affordance row; the enforced write policy
   * is {@link resolveCrudAffordances} (bucket default + `userActions`).
   * Enforcement happens in three places:
   *   1. Default permission sets ({@link packages/platform-objects/src/security/default-permission-sets.ts})
   *      deny direct CRUD for `engine-owned` / `append-only` / `better-auth`.
   *   2. UI clients honour {@link resolveCrudAffordances} to gate the
   *      New / Import / Edit / Delete / Export buttons accordingly.
   *   3. Engine write guards fail-closed on user-context generic writes to a
   *      managed object whose resolved affordances forbid the verb —
   *      `better-auth` via plugin-auth's identity write guard (ADR-0092),
   *      `engine-owned` / `append-only` / `synced` via plugin-security's
   *      engine-owned write guard (ADR-0103, ADR-0153 D4). `isSystem` /
   *      context-less engine writes bypass — which is how a pull writes.
   *      `system-data` — like `platform` / `config` — is writable by default and
   *      carries no such guard; its writes are adjudicated by the delegated-admin
   *      gate / RLS / permission sets.
   *
   * Use {@link userActions} to override the default matrix for a single
   * field (e.g. an "append-only" table that should still allow Export).
   */
  managedBy: z.enum(['platform', 'config', 'system-data', 'engine-owned', 'append-only', 'synced', 'better-auth'], {
    // Only the value that USED to be legal gets the retirement prescription —
    // telling the author of `managedBy: 'sytem'` that their value "was removed"
    // would misinform. Everything else keeps zod's own enum message, which
    // already lists the legal values.
    error: (issue) => (issue.input === 'system' ? MANAGED_BY_SYSTEM_RETIRED : undefined),
  }).optional().describe(
    'Lifecycle bucket — platform (user CRUD) | config (admin authored) | system-data (platform-defined schema, admin/user-writable data) | engine-owned (engine owns the lifecycle, no user writes) | append-only (audit) | synced (rows copied by a pull from a connector or federated source; read-only to members, and userActions cannot open a write) | better-auth (identity). UI clients honour the resolved affordance matrix.',
  ),

  /**
   * Record-ownership model — who a *record* belongs to. Drives the registry's
   * `owner_id` auto-provisioning (`packages/objectql/src/registry.ts` →
   * `applySystemFields`):
   *
   *   - `user` (default) — per-record owner: injects the reassignable `owner_id`
   *     lookup, engaging owner-scoped RLS, "My" views, owner reports and
   *     first-admin bootstrap. Also carries `owning_company_id` and `queue`.
   *   - `org` / `none` — no per-record owner (stock, equipment ledgers,
   *     Dataverse-style catalog / junction tables); no `owner_id` is injected.
   *     An object that records which unit a row belongs to declares that field
   *     itself. [ADR-0117] Not with `sharingModel: 'private'`: a private object
   *     needs an owner the platform can read, so a save or publish refuses the
   *     pair (`private-object-owner.ts`), unless the object declares an
   *     `owner_id` field of its own. An external member (a portal customer, a
   *     partner) reads a record without an owner only by a row rule in a
   *     permission set they hold. (Platform-managed
   *     tables — `managedBy` set, or the `sys_` namespace — skip ownership
   *     injection regardless.)
   *
   * `business_unit` was a fourth value until 19.0.0 and is retired
   * ({@link OWNERSHIP_BUSINESS_UNIT_RETIRED}). A stored or installed
   * object that is private, or declares its own `owner_id`, can still carry it:
   * it is loaded with a finding, and every reader
   * of `ownership` keeps answering "no owner" for it.
   *
   * The per-tier authority is `resolveInjectedSystemColumns`
   * (`@objectstack/spec/data`) — its table, not this prose, is what
   * `applySystemFields` and author-time lint both read.
   *
   * NOTE: this is the RECORD-ownership model, DISTINCT from the package
   * *contribution* kind (`own` | `extend` | `overlay`,
   * {@link ObjectOwnershipEnum}) that lives on the registry's contributor
   * record and is set via `registerObject` — do not conflate the two despite
   * the shared word.
   */
  ownership: retiredValueLoadedAtRest(z.enum(['user', 'org', 'none'], {
    error:
      "`ownership` is the record-ownership model — one of 'user' (default) | 'org' | 'none'. " +
      "The package-contribution kind 'own'/'extend' is set via registerObject, not on the object schema.",
  }), {
    value: 'business_unit',
    ruleId: OBJECT_OWNERSHIP_BUSINESS_UNIT_RULE_ID,
    prescription: OWNERSHIP_BUSINESS_UNIT_RETIRED,
  }).optional().describe(
    "Record-ownership model: user (default — injects reassignable owner_id plus owning_company_id and queue) | org | none (no per-record owner, no owner_id). Distinct from the package own/extend contribution kind.",
  ),

  /**
   * [ADR-0117] Which related records give a record of this object its
   * company, the value of the platform's `owning_company_id` column:
   * `owningCompany: { inheritFrom: ['sales_order', 'contract'] }`. At
   * insert the listed lookups are asked in order, and the first one that is
   * filled and whose record has a company answers; where none does, the company
   * of the record's owner is taken. An object that declares the list never takes
   * the company of its `master_detail` master; a detail that declares none does.
   * With or without the list, a record that a flow or hook creates as the system
   * takes the company of the record that set it off before that of its owner.
   * A company the write names itself always wins.
   *
   * Read at insert, and again when an update gives an owner to a record that
   * has no company ([#47830]). Changing a listed lookup leaves a record's
   * company as it is. The record scope `company`, a `sharingModel` that
   * says "own company", a sharing rule with `sharedWith.withinRecordCompany`, and a
   * row rule or a sharing rule whose condition names the column decide access by
   * the company. Each name is a single-value `lookup` of this object (`refuseDishonestInheritFrom`,
   * `./owning-company.ts`); an object extension adds lookups of its own
   * through its own `owningCompany`.
   */
  owningCompany: OBJECT_OWNING_COMPANY_SCHEMA.optional().describe(
    'Which related records give a record its company (the platform column `owning_company_id`): '
    + '{ inheritFrom: [\'sales_order\', \'contract\'] } asks these lookups of this object in order, and the first one '
    + 'that is filled and whose record has a company answers; else the company of the record\'s owner is taken. '
    + 'For documents made from another document (an invoice from an order). Without it, a master_detail detail '
    + 'takes its master\'s company and any other record its owner\'s; an object that declares it never asks its master. '
    + 'With or without it, a record that a flow or hook creates as the system takes the company of the record that set it off before that of its owner. '
    + 'A company the write names wins. Read at create, and again when an update gives an owner to a record that has no company. The record scope company, a sharingModel that says own company, a sharing rule with withinRecordCompany, and a row rule or a sharing rule whose condition names the column decide access by the company.',
  ),

  /**
   * Per-object override of the generic CRUD affordances that the UI
   * surfaces. Each flag overrides the default derived from
   * {@link managedBy} via {@link resolveCrudAffordances}. Useful for the
   * handful of objects whose lifecycle doesn't cleanly fit a single
   * bucket — e.g. a `platform` table whose records the console should not
   * offer for download (`exportCsv: false`), or a `config` table that
   * admins legitimately want to bulk import via CSV.
   *
   * Omitting the block (or leaving individual flags `undefined`) keeps
   * the {@link managedBy}-derived default.
   *
   * Every CRUD flag except `exportCsv` also accepts the object form
   * {@link RowCrudActionOverrideSchema} — `{ enabled?, visibleWhen?,
   * disabledWhen? }` — which gates the affordance on record state instead
   * of only per object. `edit`/`delete` evaluate it per row (objectui#2614);
   * `create`/`import` evaluate it once per toolbar against the record in
   * scope (#7692). Read that schema's docblock for what `record.*` binds to
   * in each position — they are different records.
   *
   * `transfer` is the Change Owner switch (ruling 7000907189 point 1), and it
   * sits outside the {@link managedBy} matrix: it takes the same union as the
   * four CRUD flags, but its default derives from `sharingModel` (on, except
   * off on a `controlled_by_parent` detail), and it can open the action only
   * on an object that is structurally eligible for it — see
   * `user-action-transfer.ts` (`isTransferEligible`,
   * `resolveUserActionTransfer`). The server's Change Owner endpoint reads it
   * (card #35402); the console action is card #35403.
   */
  userActions: strictObject({
    surface: "this object's `userActions` block",
    history:
      'Until this shape was closed, these were dropped silently — the block still parsed, so an affordance ' +
      'the author meant to hide stayed on the toolbar, and the `managedBy`-derived ' +
      'default silently won.',
    aliases: {
      export: 'exportCsv',
      csvExport: 'exportCsv',
      exportcsv: 'exportCsv',
      new: 'create',
      add: 'create',
      insert: 'create',
      update: 'edit',
      remove: 'delete',
      destroy: 'delete',
      changeOwner: 'transfer',
      reassign: 'transfer',
    },
    guidance: {
      // Wrong-LAYER, and the trap is that the key name is right somewhere else.
      // `ui/view.zod.ts` declares its own `userActions` with a completely
      // disjoint vocabulary (sort/search/filter/refresh/rowHeight/group/
      // addRecordForm/editInline/hideFields/rowColor/buttons — the last three
      // adopted by commit b37231883), so an author who learned that block writes these
      // here. `group`/`hideFields`/`rowColor` were refused by name but without
      // a curated pointer until #11459 gave them one too, mirroring the other
      // four.
      sort:
        '`sort` is a VIEW `userActions` key, not an object one — the two blocks share a ' +
        'name and nothing else. The object block governs CRUD affordances ' +
        '(create/import/edit/delete/exportCsv) and the Change Owner action (transfer); toolbar controls ' +
        '(sort/search/filter/refresh/rowHeight/editInline) live on the view.',
      search:
        '`search` is a VIEW `userActions` key. This object block governs CRUD affordances ' +
        'and the Change Owner action (transfer) only — put toolbar controls on the view that renders the records.',
      filter:
        '`filter` is a VIEW `userActions` key. This object block governs CRUD affordances ' +
        'and the Change Owner action (transfer) only — put toolbar controls on the view that renders the records.',
      editInline:
        '`editInline` is a VIEW `userActions` key. The object-level `edit` flag decides ' +
        'whether editing is offered AT ALL; how it is offered (inline vs form) is the ' +
        "view's call.",
      group:
        '`group` is a VIEW `userActions` key. This object block governs CRUD affordances ' +
        'and the Change Owner action (transfer) only — put toolbar controls on the view that renders the records.',
      hideFields:
        '`hideFields` is a VIEW `userActions` key. This object block governs CRUD ' +
        'affordances and the Change Owner action (transfer) only — put toolbar controls on the view that renders the records.',
      rowColor:
        '`rowColor` is a VIEW `userActions` key. This object block governs CRUD ' +
        'affordances and the Change Owner action (transfer) only — put toolbar controls on the view that renders the records.',
      clone:
        '`clone` is a CAPABILITY, not a user action — write `enable: { clone: false }`. ' +
        'The `enable` block (ObjectCapabilities) is where record deep-cloning is governed.',
      read:
        '`userActions` toggles the write affordances and the data Export entry; there is no read toggle. Read ' +
        'access is governed by permissions (`requiredPermissions`) and `access.default`.',
      view:
        '`userActions` toggles the write affordances and the data Export entry; there is no view toggle. ' +
        'Visibility is governed by permissions (`requiredPermissions`) and `access.default`.',
    },
  }, {
    create: z.union([z.boolean(), RowCrudActionOverrideSchema]).optional().describe(
      'Show generic "New" button. Boolean, or an object adding visibleWhen/disabledWhen CEL predicates evaluated once per toolbar against the record in scope (the host record on a related list).',
    ),
    import: z.union([z.boolean(), RowCrudActionOverrideSchema]).optional().describe(
      'Show CSV import wizard entry. Boolean, or an object adding visibleWhen/disabledWhen CEL predicates evaluated once per toolbar against the record in scope (the host record on a related list).',
    ),
    edit: z.union([z.boolean(), RowCrudActionOverrideSchema]).optional().describe(
      'Allow inline / form edit of existing rows. Boolean, or an object adding per-record visibleWhen/disabledWhen CEL predicates.',
    ),
    delete: z.union([z.boolean(), RowCrudActionOverrideSchema]).optional().describe(
      'Show row-level delete + bulk delete. Boolean, or an object adding per-record visibleWhen/disabledWhen CEL predicates.',
    ),
    exportCsv: z.boolean().optional().meta({ default: true }).describe(
      "Show the Export entry that downloads this object's data as CSV, XLSX or JSON: the grid's Export menu and its table CSV button, the list view's Export, and a dataset report's Export over this object; false hides it. A view's export of the picture it draws (the Gantt chart's PNG / PDF) is not covered. Omitted: shown, in every managedBy bucket. It hides the entry and refuses no export request: who may export is the permission set's allowExport.",
    ),
    transfer: z.union([z.boolean(), RowCrudActionOverrideSchema]).optional().describe(
      'Offer the Change Owner action (single and bulk) on records of this object. Boolean, or an object adding per-record visibleWhen/disabledWhen CEL predicates. Omitted: on, except off on a controlled_by_parent detail. Offered only where the platform injects a reassignable owner_id that is provable and not declared readonly (ownership user or omitted, no managedBy, not a sys_ object; an external object declares owner_id or maps a remote column onto it); enabled: true elsewhere is refused. On those objects it also decides whether the offboarding hand-over of a user\'s assigned work moves owner_id: off, those records are counted as held and keep their owner (the hand-over reads only on or off, not the predicates). An owner_id the platform does not provide is handed over like any other user field. Gates the action and the hand-over\'s owner_id, not a plain owner_id write. Resolved by resolveUserActionTransfer.',
    ),
  }).optional().describe('Per-object override of the resolved CRUD affordance matrix, plus the Change Owner switch (transfer).'),

  /**
   * System-field auto-injection control.
   *
   * The `SchemaRegistry` augments every user object with a small set of
   * implicit system fields at registration time so authors don't have to
   * declare them per-object (Salesforce-style). Currently injected
   * (`packages/objectql/src/registry.ts` → `applySystemFields`):
   *
   *   - `organization_id` — `lookup → sys_organization`. The COLUMN is
   *     provisioned unconditionally (subject to the opt-outs below); only its
   *     DB index is gated on multi-tenant mode. Org-scoping stamps it on
   *     insert (`@objectstack/organizations`, the `org-scoping` service, in
   *     multi-tenant mode; under `single` with the Default Organization), and
   *     it is never NULL (ADR-0131 D1).
   *   - Audit columns — `created_at`, `created_by`, `updated_at`, `updated_by`
   *     (`readonly` + `system`). Gated by `audit` below.
   *   - `owner_id` — `lookup → sys_user`, auto-provisioned on user-authored
   *     business objects (auto-stamped to the creating user on insert;
   *     reassignable). Governed by the object-level `ownership` property
   *     (`'user' | 'org' | 'none'`), NOT by `owner` below.
   *     Injected under `'user'` and when `ownership` is omitted; withheld under
   *     `'org' | 'none'`.
   *   - `owning_company_id` — `lookup → sys_business_unit`, the company the
   *     record belongs to. [ADR-0117] Injected exactly where `owner_id` is.
   *     The engine writes it when a record is created, and when an update gives
   *     an owner to a record that has none (see the `owningCompany` key); a create may name one, an update by a caller may not. An author's
   *     own field under this name is refused on such an object.
   *
   * The authority on which of these an object actually carries is
   * `resolveInjectedSystemColumns` (`@objectstack/spec/data`): `applySystemFields`
   * consumes it, and author-time lint reads the same derivation rather than
   * re-deriving the conditions from this prose.
   *
   * Author-declared fields with the same name always win over injection
   * (no overwrite), except `queue` and `owning_company_id`, which an author
   * cannot declare where the platform adds them. Objects with `managedBy` set (and the `sys_*` namespace)
   * are skipped for ownership; `managedBy: 'better-auth'` is skipped entirely —
   * better-auth's own migrations own that column layout.
   *
   * Set `systemFields: false` to opt the object out completely. Pass an
   * options object to selectively disable individual injections (`tenant`,
   * `audit`).
   *
   * @default undefined (= injection enabled)
   */
  systemFields: z
    .union([
      z.literal(false),
      strictObject({
        surface: "this object's `systemFields` block",
        history:
          'Until this shape was closed, these were dropped silently — the block still parsed, so an ' +
          'opt-out the author wrote had no effect and the registry injected the column ' +
          'anyway.',
        aliases: {
          organization: 'tenant',
          org: 'tenant',
          tenancy: 'tenant',
          organizationId: 'tenant',
          auditFields: 'audit',
          timestamps: 'audit',
        },
        guidance: {
          // The field doc above this block names `owner` while the shape has
          // never declared it — so an author following the prose lands exactly
          // here. `ownership` is the real, enforced lever.
          owner:
            '`owner` is not a `systemFields` key — `owner_id` injection is governed by the ' +
            "object-level `ownership` property: `'user'` (or omitted) injects it, while " +
            "`'org'` and `'none'` BOTH skip it and no `owner_id` is injected at all — " +
            "`'org'` for an org-wide catalog (Dataverse-style), `'none'` for a junction/link " +
            'table. ' +
            '`systemFields` controls only `tenant` (organization_id) and `audit` ' +
            '(created_at/created_by/updated_at/updated_by).',
          ownership:
            '`ownership` is a TOP-LEVEL object key, not a `systemFields` key — write it ' +
            'beside `systemFields`. It, not this block, decides whether `owner_id`, ' +
            '`owning_company_id` and `queue` are injected.',
        },
      }, {
        tenant: z.boolean().optional().describe('Inject the organization_id column. Default true (the column is always provisioned; the multi-tenant flag governs only its index).'),
        audit: z.boolean().optional().describe('Inject the audit columns (created_at/created_by/updated_at/updated_by). Default true.'),
      }),
    ])
    .optional()
    .describe('Opt out of, or selectively disable, registry-level system-field auto-injection.'),

  /** 
   * Storage & Virtualization 
   */
  datasource: z.string().optional().default('default').describe('Target Datasource ID. "default" is the primary DB.'),

  /**
   * External Binding (ADR-0015)
   * Present only for federated objects whose own `datasource` names a
   * datasource with `schemaMode !== 'managed'`; refused on `'default'` and on a
   * managed datasource the stack declares (ADR-0015 §4.2). Describes the
   * remote table binding and per-object writability. See
   * {@link ObjectExternalBindingSchema}.
   */
  external: ObjectExternalBindingSchema.optional()
    .describe('Remote table binding for federated (external) objects.'),

  /**
   * Data Model
   */
  fields: refuseRecordProtoKey(
    // [#17852, #19346] The three JS-prototype names are refused by
    // TWO mechanisms, because zod reaches them at two different depths:
    //
    //   - `__proto__` reaches NO schema at all — zod's record parser skips it
    //     with an unconditional `continue` ABOVE the key schema — so it is
    //     refused on the RAW input by `refuseRecordProtoKey` around this.
    //   - `constructor` and `prototype` DO reach the parse (ordinary
    //     lowercase words the snake_case regex below already admits) and are
    //     refused HERE, on the RECORD, through the closed projection list's
    //     `banned-keys` arm.
    //
    // ⭐ The arm — and not the key-schema `.refine()` it replaces (#19147) —
    // is what carries the refusal into `packages/spec/json-schema/**`.
    // `z.toJSONSchema()` has no arm for a `custom` check, so a rule written
    // on the KEY schema was enforced by the runtime and ABSENT from the
    // published file: nine `fields.out.keyType` rows in
    // `dropped-refinements.baseline.json`, one per embedding schema, and a
    // validator reading the published contract answered PASS on a document
    // the platform refuses by name. Declared through `bannedKeys`, the same
    // rule is published as `propertyNames` + `not` and those nine rows leave
    // the ledger (#19346, closing a piece of #18670). The accept set is
    // unchanged in both directions — `bannedKeys` reads OWN properties, which
    // is exactly what the key schema judged.
    //
    // ⭐ [#20997] ONE refine PER NAME, each located AT its key
    // (`fields.constructor`, `fields.prototype`) — the path the `__proto__`
    // guard and the key grammar's `invalid_key` already report at, and the one
    // `saveMetaItem`'s structured issues need for a Studio form to highlight
    // the offending field. `.refine()`'s `path` is STATIC, so a single
    // two-name predicate could only ever name the slot; one single-name
    // predicate per name makes the path a constant again, and the name is ONE
    // string read twice — into the ban and into the path — so the two cannot
    // drift. ⛔ Not a `.superRefine()` with a computed path: that check holds
    // no readable predicate, so the generator could not project it and the
    // published file would go wide again (the nine rows above would return).
    // The published keywords are the same rule, conjoined one clause per name
    // (`not enum [a, b]` ≡ `not enum [a]` ∧ `not enum [b]`), and the message
    // and `custom` code are byte-identical to the one-refine spelling.
    (['constructor', 'prototype'] as const).reduce(
      (record, reserved) =>
        record.refine(bannedKeys([reserved]), {
          message: 'Field names must not be "constructor" or "prototype" (reserved JavaScript prototype property names).',
          path: [reserved],
        }),
      z.record(AuthorFieldNameKeySchema, FieldSchema, {
        // [ADR-0153 D4] A grammatical key under the reserved prefix gets the
        // reservation's own sentence, not zod's generic "Invalid key in
        // record"; every other key keeps the message it had.
        error: (issue) =>
          issue.code === 'invalid_key' && /^_sync_[a-z0-9_]*$/.test(String(issue.input))
            ? SYNC_RESERVED_FIELD_PREFIX_REFUSED
            : undefined,
      }),
    ),
    'fields',
  ).describe('Field definitions map. Keys must be snake_case identifiers; "__proto__", "constructor" and "prototype" are refused, and so is the "_sync_" prefix, reserved for the platform\'s sync-in columns.'),

  /**
   * Read attachments — the blocks a service attaches to the rows it serves,
   * computed per caller and never stored (#22211, ruling A). See
   * {@link AttachedOnReadSchema} for the shape, the reader and what it is not.
   */
  attachedOnRead: AttachedOnReadSchema.optional().describe(
    'Blocks a service attaches to each row it serves, computed per caller on read and never stored: '
    + 'block name → { leaf key → value type (number | text | boolean | date, or tags for a list of text values) }. NOT a field — no column, '
    + 'form, list view, export, write path or translation bundle reads it, and a block name may not repeat '
    + 'a declared field name. Its reader is the shared build validator (`@objectstack/lint` over '
    + '`@objectstack/formula`, as `os build` / `os validate` run it), and only where `record` is a row the '
    + 'service served: in an action\'s `visible` and `disabled` predicates `record.<block>` resolves, and '
    + '`record.<block>.<leaf>` resolves only to a leaf the block declares. Every other expression site binds '
    + 'the stored row, which never carries a block — a flow condition, a validation rule, a field rule or '
    + 'formula, an option `visibleWhen`, a sharing rule, a hook — and refuses `record.<block>` as an unknown field.',
  ),
  indexes: z.array(IndexSchema).optional().describe('Database performance indexes'),

  /**
   * Field Groups (MVP)
   * 
   * Declares logical groups for presenting fields in forms and detail
   * pages. The **array order is the group display order**. Each field's
   * `Field.group` references an entry's `key` to assign it to a group;
   * within a group, fields are displayed in their `ObjectSchema.fields`
   * declaration order.
   * 
   * See {@link ObjectFieldGroupSchema} for the full MVP contract and
   * deferred features.
   */
  fieldGroups: z.array(ObjectFieldGroupSchema).refine(
    (groups) => new Set(groups.map(g => g.key)).size === groups.length,
    { message: 'fieldGroups[].key must be unique within an object' },
  ).optional().describe('Ordered list of field groups (array order = display order). See ObjectFieldGroupSchema.'),
  
  /**
   * Advanced Data Management
   */
  
  // Multi-tenancy configuration
  tenancy: TenancyConfigSchema.optional().describe('Multi-tenancy configuration for SaaS applications'),

  /**
   * [ADR-0066 D2] Secure-by-default object posture. `access.default: 'private'`
   * opts the object OUT of blanket wildcard (`'*'`) permission grants (access
   * then needs an explicit per-object grant) and exempts it from wildcard RLS
   * via the posture-gated superuser bypass. Absent ⇒ `public` (today's
   * allow-by-default behaviour; no migration for existing objects).
   */
  access: ObjectAccessConfigSchema.optional().describe('[ADR-0066 D2] Object exposure posture (public-by-default vs private secure-by-default).'),

  /**
   * [ADR-0066 D3/⑤] Capability contract — capability name(s) (permission-set
   * `systemPermissions`; D1 records) a caller MUST hold to access this object.
   * Mirrors `App.requiredPermissions`. Enforced by plugin-security as an
   * AND-gate: checked IN ADDITION to permission-set CRUD grants — a caller
   * missing any required capability is denied regardless of grants.
   *
   * Two shapes:
   *  - `string[]` — required for ALL operations (read/create/update/delete).
   *  - `{ read?, create?, update?, delete? }` (⑤) — required only for the listed
   *    operation class, so an object can be read-open but write-gated.
   * Absent/empty ⇒ no capability gate.
   */
  requiredPermissions: ObjectRequiredPermissionsSchema.optional().describe('[ADR-0066 D3/⑤] Capabilities required to access this object (AND-gate) — `string[]` gates all CRUD, or a `{read,create,update,delete}` map gates per operation.'),

  // Data lifecycle (ADR-0057) — retention / rotation / archival contract,
  // enforced by the LifecycleService. Absent = `record` (today's behavior).
  lifecycle: LifecycleSchema.optional().describe('Data lifecycle contract (ADR-0057): class + retention/ttl/rotation/archive policies enforced by the platform LifecycleService.'),

  /**
   * Who answers "may this caller read a file owned by this object's media
   * fields?" (ADR-0104 D3 wave 2) — its bytes at the download door, and its
   * metadata in a record read by a reader who may not read `sys_file`.
   *
   * By default the storage service asks the question directly — can the caller
   * READ the owning row? That is right for ordinary business objects, where
   * row readability *is* the access rule. It is wrong for an object whose
   * access is **mediated by a service** rather than by row permissions: a
   * system audit table like `sys_approval_action` is deliberately unreadable
   * to ordinary positions, yet a legitimate approver must still be able to
   * open a decision attachment. Testing raw readability there asks the wrong
   * authority and denies the very people the record is for.
   *
   * Naming a kernel service here delegates the question to it. The service
   * must implement `authorizeFileRead(recordId, context) => boolean` (see
   * `IFileAccessDelegate`). Its verdict is asked on two paths:
   *
   *  - **Download.** The download door asks it for the record that owns the
   *    file (the file's `ref_object` / `ref_id`), unless the caller uploaded
   *    the file.
   *  - **Record read.** When a reader's own `sys_file` read is refused, the
   *    engine asks it once per record in the result that owns a file the
   *    result holds, on every such read. A file the verdict allows is served
   *    as a `sys_file` reader sees it (`name`, `size`, `mimeType`, `url`); a
   *    file it refuses keeps the refused marker `{ id, metadataRefused: true }`
   *    (`FileRefusedValueSchema`). A reader who may read `sys_file` never
   *    reaches the delegate on this path.
   *
   * Fails CLOSED on both paths: a declared service that is missing, does not
   * implement the method, or throws denies the download and keeps the refused
   * marker, rather than falling back to the raw read.
   */
  fileAccessDelegate: z.string().optional().describe(
    'Kernel service that authorizes downloads of files owned by this object\'s media fields, '
    + 'and decides whether a reader who may not read sys_file sees their name, size and type '
    + 'in a record read of this object (asked once per owning record on each such read), '
    + 'instead of testing whether the caller can read the owning row. For objects whose access '
    + 'is mediated by a service (e.g. sys_approval_action → approvals). Fails closed.',
  ),

  /**
   * Who else may see this object's DEFINITION on the metadata API (ADR-0106,
   * as amended by ruling record 6787890900, exception by maintainer decision
   * 6840464379).
   *
   * A caller the object read check refuses is answered as if the object did
   * not exist, on every schema-serving outlet: absent from every list, and a
   * read by name answered as for a name that names no object. That is right
   * for an object whose rows reach callers through the data door. It is wrong
   * for an object whose rows reach callers only through a service's own door:
   * `sys_approval_request` is deliberately closed on the data side, yet the
   * approver the approvals door serves a request to needs the object's
   * definition to render that request.
   *
   * Naming a kernel service here lets that service answer for the callers its
   * own door admits. The service must implement
   * `authorizeSchemaRead(objectName, context) => boolean` (see
   * `ObjectSchemaReadDelegate` in `@objectstack/metadata-core`), and is asked
   * only after the object read check has refused the caller. A `true` verdict
   * serves the definition exactly as a reader of the object is served it:
   * projected by the caller's own field-level security. It opens no row: the
   * data door still refuses the caller, and the service's door stays the only
   * way to the rows.
   *
   * Fails CLOSED: a declared service that is missing or does not implement
   * the method leaves the object absent for that caller; a service that
   * throws is a fault the outlet answers as 5xx, never as a false absence.
   */
  schemaReadDelegate: z.string().optional().describe(
    'Kernel service that decides whether a caller who may not read this object is still served its '
    + 'definition on the metadata API, projected by that caller\'s field-level security. For objects whose '
    + 'rows reach callers only through a service\'s own door (e.g. sys_approval_request → approvals); it '
    + 'opens no row. Fails closed.',
  ),

  /**
   * Logic & Validation (Co-located)
   * Best Practice: Define rules close to data.
   */
  validations: z.array(ValidationRuleSchema).optional().describe('Object-level validation rules'),

  /**
   * Declarative semantic activity milestones (ADR-0052 §5b.2). When a watched
   * field transitions INTO `value`, the platform emits a templated activity-row
   * on the record timeline — no `*.hook.ts` / `*.flow.ts`. Complements the
   * field-change rows (raw "Field: old → new", shown by default; off with
   * `enable.fieldHistory: false` or a field's `fieldHistory: false`): use milestones for
   * business-meaningful events ("Deal won", "Task completed"). `summary` supports
   * `{field}` tokens interpolated from the record; the milestone summary takes
   * precedence over the field-change summary for the same update. Consumed by
   * `@objectstack/plugin-audit` audit-writers (enforce-or-remove, ADR-0049).
   */
  activityMilestones: z.array(strictObject({
    surface: 'this activity milestone',
    history:
      'Until this shape was closed, these were dropped silently — the milestone still parsed, so a ' +
      'mis-keyed template shipped a timeline row with the wrong text, or the milestone ' +
      'never fired at all.',
    aliases: {
      message: 'summary',
      template: 'summary',
      text: 'summary',
      title: 'summary',
      to: 'value',
      watch: 'field',
      activityType: 'type',
    },
    guidance: {
      from:
        '`from` is not a milestone key — a milestone fires on transition INTO `value`, ' +
        'whatever the previous value was. There is no from-state filter here; when the ' +
        'TRANSITION itself must be constrained, declare a `state_machine` rule in ' +
        '`validations` (ADR-0020), which is where the legal transition table lives.',
      when:
        '`when` is not a milestone key — the trigger is structural: `field` transitions ' +
        'INTO `value`. For a conditional timeline row, gate it with a `state_machine` ' +
        'rule in `validations` or a hook.',
    },
  }, {
    field: z.string().describe('Field to watch (typically a status/stage select).').meta({ title: 'Field' }),
    value: z.string().describe('The value the field must transition INTO to fire the milestone.').meta({ title: 'Value' }),
    summary: z.string().describe('Activity summary template; {field} tokens interpolate the record value. e.g. "Deal won: {name}".').meta({ title: 'Summary' }),
    type: z.string().optional().describe('Activity type for the emitted row — left unset, it keeps the update row\'s kind, "updated" (a milestone only fires on an update).').meta({ title: 'Type' }),
  })).optional().describe('Declarative semantic activity milestones — emit a templated timeline row when a field transitions into a value, no hook code (ADR-0052 §5b.2).'),

  // ADR-0020: record state machines are not a separate `stateMachines` map —
  // each lifecycle is a `state_machine` rule in `validations` above (one rule
  // per state field). Parallel lifecycles = multiple rules. The write path
  // enforces the transition table; UIs read the legal next states via the
  // `/meta/objects/:name/state/:field?from=` introspection endpoint.

  /**
   * The WHOLE-RECORD hand lock (ruling on the two-tier field-lock model, the
   * object level of `Field.uiReadonlyWhen`): while TRUE no person edits any
   * field of an existing record at the console — the same surfaces a field's
   * own `uiReadonlyWhen` locks — and every other write keeps them. For a
   * record that changes only through actions once it reaches a state, e.g. a
   * confirmed order: P`record.status in ['confirmed', 'done']`.
   *
   * It is a DEFAULT for every field: a field that declares a hand lock of its
   * own — `uiReadonly: true` or a `uiReadonlyWhen` — is judged by that instead,
   * so `uiReadonlyWhen: P\`false\`` on a field keeps it editable inside a
   * locked record (notes, internal tags). `uiReadonly: false` is NOT such a
   * declaration: it is that key's default, and the field follows the object lock. The server lock of a field (`readonly`,
   * `readonlyWhen`) is not a hand-lock declaration and still locks on its own.
   * A create is not judged, as at the field level.
   *
   * Same scope and fault direction as the field key: the bound record's OWN
   * columns; a predicate the console cannot evaluate fails CLOSED (every field
   * that inherits it locks) because the engine does not judge this key (ADR-0137 D2).
   * `objectstack validate` checks the predicate.
   *
   * Read by the console and by the AI service's record writes for a person
   * (objectstack-ai/cloud), through the one hand-lock verdict
   * `fieldReadOnlyByHand` (`@objectstack/formula`; `@object-ui/core` re-exports
   * it); `describe_object` (MCP) reports it. The engine never reads it: a TRUE predicate refuses no REST,
   * import, action or flow write, and drops nothing from one.
   */
  uiReadonlyWhen: EvaluatedExpressionInputSchema.optional().describe("Predicate (CEL) — every field of an existing record is read-only BY HAND while TRUE: the console surfaces a field's own `uiReadonlyWhen` locks (the edit dialog, record-page inline edit and the stage path, the highlight-strip chip, grid inline edit and multi-row save, kanban column drag, calendar drag, the Gantt, the timesheet cell, the line-item grid) do not let a person edit the record, while REST, import, action and flow writes keep every field, judged by the object's validations. e.g. P`record.status in ['confirmed', 'done']` on an order moved by Confirm / Cancel actions. A default for every field: a field that declares `uiReadonly: true` or its own `uiReadonlyWhen` is judged by that instead, so a field whose own `uiReadonlyWhen` is P`false` stays editable inside a locked record; `uiReadonly: false` is not such a declaration and the field follows the object lock. A create is not judged. A predicate the console cannot evaluate locks every field that inherits it. Same scope as a field's `readonlyWhen`: the record's OWN columns. The engine never reads this key."),

  /**
   * [ADR-0162 D1] The states in which a record of this object is CLOSED: a map
   * from a field of this object to the list of that field's values that close
   * the record. A record is closed when ANY listed field holds one of its
   * listed values, read off the stored row (D2): nothing is stored for it.
   * Two fields are the ordinary case — an approval mirrors its outcome into
   * one field, the business status lives in another:
   * `{ status: ['paid', 'void'], approval_status: ['approved'] }`.
   *
   * In a closed state the record and its direct `master_detail` lines are
   * closed to change for every caller that is not a system context (D3–D5):
   * no update or delete of the record, no line created, updated, deleted or
   * moved. The line object declares nothing to be closed with its master, and
   * may declare its own `closedStates` for a line that closes on its own.
   *
   * Each key names a stored, single-value `select` field of this object with
   * inline `options`; each listed value is one of them; a list is not empty
   * and repeats nothing. A declaration that breaks one of those rules is
   * refused at parse and publish, and so is removing or retyping a field, or
   * removing an option, that a declaration still names
   * (`refuseDishonestClosedStates`, `./closed-states.ts`). Optional: an object
   * without the key behaves exactly as before. No tie to a `state_machine`
   * rule in either direction.
   */
  closedStates: refuseRecordProtoKey(
    z.record(FieldNameKeySchema, z.array(z.string())),
    'closedStates',
  ).optional().describe(
    'States in which a record is CLOSED: a map from a stored, single-value `select` field of this object to '
    + 'the list of that field\'s option values that close the record, e.g. { status: [\'paid\', \'void\'], '
    + 'approval_status: [\'approved\'] }. A record is closed when ANY listed field holds one of its listed '
    + 'values, read off the stored row. While closed, the record and its direct master_detail lines are '
    + 'closed to change for every caller that is not a system context: the record is not updated or '
    + 'deleted, and no line is created, updated, deleted or moved. The field must declare inline options; '
    + 'each listed value is one of them; a list is not empty and repeats nothing. A field or option a '
    + 'declaration names cannot be removed or retyped while it names it. A line object declares nothing to '
    + 'be closed with its master, and may declare its own. Independent of any state_machine rule on the field.',
  ),

  /**
   * Display & UI Hints (Data-Layer)
   */
  /**
   * [ADR-0079] Canonical pointer to the object's PRIMARY title field — the one
   * real stored field (text / autonumber / formula→text) that is a record's
   * human name. Optional at the schema level for now (a hard required-refine is
   * staged so existing title-less metadata still parses). Resolve / derive via
   * `resolveDisplayField` from `@objectstack/spec/data` (display-name.ts), which
   * falls back to the deprecated `displayNameField` alias and then a derivation.
   * Auto-naming (system-generated record names) is modelled as a `Field` of
   * type 'autonumber' with `autonumberFormat`, designated as the `nameField`.
   */
  nameField: z.string().optional().describe('[ADR-0079] Canonical primary title field — the stored field used as the record display name (e.g. "name", "title").'),
  /**
   * @deprecated [ADR-0079] Renamed to `nameField`. Still ACCEPTED as an alias:
   * the schema copies `displayNameField` onto `nameField` on parse when
   * `nameField` is absent (both are preserved on the parsed output for
   * cross-repo back-compat). New metadata should set `nameField`.
   */
  displayNameField: z.string().optional().describe('[DEPRECATED → nameField] Field to use as the record display name (e.g., "name", "title"). Accepted as an alias for nameField.'),
  titleFormat: TemplateExpressionInputSchema.optional().describe('[DEPRECATED → nameField (ADR-0079)] Render-only title template; the server cannot return or query it, and an explicit nameField now takes precedence. An object definition that declares it is refused at the metadata save gate and by os validate; a stored object that carries it still parses and reads. Migrate a single-field title to nameField; a composite title that import, sort or search must match to a stored computed field (a non-formula field with an expression, computed and stored on every write) designated as nameField — a text formula designated as nameField stays legal for a title shown for display only. Placeholders may be written {{field}} or {field} — the title renderers treat the two as equivalent, normalizing {{field}} to {field} before substituting; neither spelling is judged at parse time.'),
  /**
   * [#21182 — ruling A on objectstack-ai/hotcrm#1199] The record's PICTURE:
   * names the field whose value the record page header — the record chrome
   * every record detail page shares — draws beside the title. A sibling of
   * `nameField`: `nameField` says which field is the record's name, this says
   * which is its picture. One object-level declaration that every detail page
   * reads, deliberately NOT a `page:header` prop (that header's own identity
   * is drawn by the record chrome, which is why its `icon` was retired).
   *
   * - Must name a field of this object whose type is `image` or `avatar`;
   *   anything else — an undeclared name, a `text` URL column, a `file` — is
   *   refused at parse by `refuseNonPictureImageField`, so at every authoring
   *   and publish door.
   * - A record whose field is empty shows no picture. The reader draws nothing
   *   in its place — no initials, no placeholder avatar.
   *
   * The reader is objectui's record chrome (`PageHeaderRenderer` in
   * `packages/components/src/renderers/layout/containers.tsx`): it resolves the
   * record's value of the named field and draws it in the record chip's icon
   * slot beside the title, an `avatar` round and cropped, an `image` whole. The
   * liveness ledger row `object.imageField` cites that reader at the objectui
   * pin it was read at.
   */
  imageField: z.string().optional().describe('The record\'s picture: names the field the record page header (record chrome) draws beside the title — one object-level declaration every record detail page reads, not a per-page header prop. Must name a field of this object whose type is `image` or `avatar`; any other name is refused. A record whose field is empty shows no picture (no initials or placeholder).'),
  /**
   * [ADR-0085] Semantic role: the object's most important fields, in priority
   * order (the first entry wins wherever only one field fits, e.g. child-record
   * previews). Cross-surface by definition — drives default list/grid columns,
   * the cards of a list or board that names no fields of its own, hover/lookup
   * previews, a related list's default columns and the record picker's columns.
   * The default record page draws no key-field strip from it and leaves these
   * fields in their groups; a page that places a `record:highlights` block draws
   * them there. Renamed from `compactLayout` (the value is an ordered field
   * list, not a layout); Salesforce compact-layout semantics.
   */
  highlightFields: z.array(z.string()).optional().describe('[ADR-0085] Ordered most-important fields; first entry wins where only one fits. Drives default list and related-list columns, the phone cards of a list that declares no columns (a list that declares columns draws its card from those) and of a related list whose relationship names none, the cards of a board whose view names neither card fields nor columns, hover cards, previews and the record picker; the default record page draws no strip from it. Renamed from compactLayout.'),
  // `compactLayout` (the pre-ADR-0085 spelling of `highlightFields`) was an
  // accepted parse-time alias for one deprecation window and is now RETIRED
  // (framework#2536): authoring it is rejected by `create()` like any unknown
  // key. All first-party consumers read `highlightFields` since objectui#2168.
  /**
   * [#27069 · #35897 · #35899] This object's record-page TABS beside its
   * overview: which related lists show, in what order, with what title and
   * columns, and where the three built-in tabs sit — what `highlightFields`
   * is to fields, for child relationships.
   *
   * Absent (or empty): every inbound relationship shows, the lists a field
   * group of this object places first, then the rest, each part in
   * REGISTRATION order (#41409: the child objects in stack package order,
   * then each package's `objects` order, an object created at runtime after the
   * packaged ones; and each child's `lookup` / `master_detail` fields in
   * field order, whatever their type), then the attachments, approvals and
   * activity-stream tabs.
   *
   * Declared: ONLY the lists it names show, in its order; removing an entry
   * removes that tab — unless it holds the bare entry `'*'` ([#41411],
   * `RELATED_LISTS_REMAINDER`): every list the absent key would show that no
   * other entry names is drawn at `'*'`, in the order and the way it is
   * drawn with the key absent (a group-placed table keeps its tab; a list
   * another package brings and does not place lands there), and a built-in
   * tab no entry names keeps its absent-key place. So `['*']` is the page an
   * absent key draws (except a list another package places with its
   * extension's `place` entry: placement applies only to a declared
   * `relatedLists`, so under `['*']` that list is placed, right before `'*'`
   * when it has no anchor, with the entry's `label` / `columns`), and `[{ list: 'a', label: 'X' }, '*']` titles `a` and
   * puts it first without hiding any other list, also one a child adds
   * later. `'*'` is written once, bare, and only here (a field group's
   * `relatedList`, an extension's `place` and the paired `.custom` package's
   * `relatedLists` refuse it); a record pointer list still needs its own
   * entry. Each entry names one inbound relationship — the child
   * object (`'task'`, every list of that child), or `object.field` when that
   * child points here through more than one FK (`'event.related_to'`) — or a
   * built-in tab by the platform object it draws (`RECORD_PAGE_BUILTIN_TABS`):
   *
   *  - `'sys_attachment'` — attachments; still drawn only when the object
   *    enables files (`enable.files`), and not drawn when unlisted;
   *  - `'sys_approval_request'` — approvals; still drawn only when the record
   *    has approval requests. Unlisted, it follows the listed tabs: an
   *    approval is never hidden by leaving it out;
   *  - `'sys_activity'` — the one activity stream (activities, discussion and
   *    field changes, each still switched by the object's own keys). Unlisted,
   *    it closes the strip.
   *
   * `sys_comment` and `sys_audit_log` are parts of that stream, not tabs;
   * `@objectstack/lint` warns on them and prescribes `'sys_activity'`.
   *
   * An entry is the bare name, or the object form
   * {@link RelatedListEntryObjectSchema} (`{ list, label?, columns?, recordLink? }`) giving
   * that list its own title and columns on the parent; the two forms mix. A
   * built-in takes only the bare name.
   *
   * [#40888] A child's record pointer (a `text` field declaring `referenceVia`,
   * `isRecordPointerRelationship`) names a record of any object, so it is an
   * inbound relationship of every object: `'sys_task'` and `'sys_note'` (or
   * `'child.field'` when a child holds more than one pointer) list that
   * child's rows whose pair names this record, read through the ordinary data
   * path, with the child's derived columns and its default list view's sort.
   * Such a list is drawn ONLY where an entry names it: an absent
   * `relatedLists` shows none, and leaving it out hides it. A bare name of a
   * child that also has a lookup / master_detail field to this object keeps
   * naming those FK lists alone; its pointer list is `'child.field'`. "New"
   * from it opens the child's form with the pair prefilled to this record. It
   * is never a body table, so a field group cannot place it. The built-in
   * names keep their meaning.
   *
   * [#35901] A child list another package brings is the exception: this
   * list does not hide it. That package places it with its object
   * extension's `place` (`{ list, after | before }`), which the registry merge
   * splices into this list; an unplaced one shows after the listed tabs
   * (before unlisted approvals and the stream). This object may also name it
   * (`defineStack` accepts that name only when the package is in the stack),
   * and then this object's position wins. A child of THIS object's package,
   * or one no package owns, still shows only when an entry names it.
   *
   * The FK's `relatedList: false` still hides a list whatever this says. Body
   * tables a field group places in the overview (`fieldGroups[].relatedList`)
   * are the field groups' to place and are not hidden by this list; it orders
   * the body tables it names, and its `label` / `columns` apply wherever the
   * list is drawn.
   *
   * Names are judged where the children are known (the shape alone is judged
   * at parse), and each refusal names the entry and the inbound relationships
   * that exist:
   *
   *  - a child that IS in the stack but has no inbound `lookup` /
   *    `master_detail` field to this object and no record pointer is refused everywhere: at
   *    `defineStack` (`os validate`, `os build`) and at the runtime metadata
   *    write door;
   *  - a child that exists nowhere is refused at `defineStack` and by a
   *    metadata write that names no package (judged against the whole
   *    collection the host serves). `defineStack` leaves a name carrying a
   *    platform prefix (`sys_`, `cloud_`, `ai_`; `hasPlatformObjectPrefix`)
   *    unjudged, since a platform or third-party package may provide it; the
   *    runtime door, which sees the registry, judges it. A write into a package judges only that
   *    package's closure, and a child outside it may be a downstream
   *    package's object that points in, so the entry is stored, and the
   *    record page places nothing for it. The boundary is deliberate: the
   *    `validate-related-list-refs` rule's header in `@objectstack/lint`
   *    carries the reasoning;
   *  - the three built-in names are never judged as children.
   *
   * Reader: objectui's record page, through `deriveRelatedLists`
   * (`ui/packages/app-shell/src/utils/deriveRelatedLists.ts`) and the
   * synthesized page's tab list (`buildDefaultTabs`).
   */
  relatedLists: z.array(RelatedListEntrySchema).optional().describe('The record page\'s tabs beside the overview, in order. Absent: every related list shows, the ones a field group of this object places first, then the rest, each part in registration order (the child objects in stack package order, then each package\'s objects order, an object created at runtime after the packaged ones; then each child\'s lookup / master_detail fields in field order, whatever their type), then attachments, approvals and the activity stream. Declared: only the lists named here show, in this order; leaving one out hides its tab, unless the list holds the bare entry "*" (written once): every list the absent key would show that no other entry names is drawn at "*", in the order and the way it is drawn with the key absent, and an unnamed built-in tab keeps its absent-key place, so ["*"] draws the page an absent key draws (except a list another package places with its object extension place entry: placement applies only to a declared relatedLists, so under ["*"] that list is placed, before "*" when it has no anchor, with the entry label and columns) and [{ list: "a", label: "X" }, "*"] puts a first, titled X, without hiding any other list (a record pointer list still needs its own entry). A child list another package brings is not hidden by it: that package places the list with its object extension\'s place entry (an { list, after | before } entry), and an unplaced one shows at "*" when the list holds it, else at the end of the tabs, before approvals and the activity stream; this object may also name it, which a build accepts only when that package is in the stack, and then its own position wins, as do its own label and columns: where its entry names that list by the same name, a label or columns the entry leaves out come from that package\'s place entry (an entry that only covers it, the bare child for child.field or one relationship for the bare child, keeps its display as written). Each entry is a child object name (e.g. "task"), object.field when that child has more than one relationship to this object (e.g. "event.related_to"), or a built-in tab: "sys_attachment" (attachments, still only when enable.files is on; not shown when unlisted), "sys_approval_request" (approvals, still only when the record has requests; when unlisted it follows the listed tabs), "sys_activity" (the activity stream of activities, discussion and changes; when unlisted it comes last). An entry may instead be { list, label?, columns?, recordLink? } to give that list its own title and child-field columns, and with recordLink the record its rows lead to: { recordId: "<lookup field of the child>" } opens the record that lookup holds in place of the row\'s own (the title and the columns are the list\'s only authored title and columns; used wherever the list is drawn); a built-in tab is written only as its bare name. A child\'s record pointer (a text field declaring referenceVia, as on sys_task and sys_note) is an inbound relationship of every object: naming the child (or child.field) lists its rows whose pointer names this record, with the child\'s own columns and default sort, and New prefills the pointer to this record; such a list shows only where an entry names it, never when relatedLists is absent; a bare name of a child that also has a lookup / master_detail field to this object still names only those FK lists, so name its pointer as child.field. relatedList: false on the FK still hides a list; body tables placed by fieldGroups are not hidden by this list. A name whose child is in the stack but has no inbound lookup / master_detail field to this object and no record pointer is refused everywhere; one whose child exists nowhere is refused by os validate / os build (which leave a sys_ / cloud_ / ai_ name to the runtime) and by a metadata write that names no package; a write into a package stores it and the record page places nothing for it. A columns name that resolves to no field of the child (a dotted name is walked through the child\'s relationships) is refused.'),
  /**
   * [ADR-0085, Note of 2026-11-27, a ruled exception] Whether the desktop
   * full standard record page pins the overview (the 概览 tab: the record's
   * own fields) to a left column beside its other tabs.
   *
   * Absent or `true`: the pin is derived, exactly as before this key existed
   * (`recordPagePinsDetails` in `@object-ui/plugin-detail`): a full page
   * wide enough for both columns, with another tab to put beside the
   * overview and no related table placed among the fields, pins. `false`: the
   * desktop full page never pins, at any width; the overview is its first
   * tab, open by default, and its fields lay out by the page's width in up to
   * three columns, as on a page whose overview is its only tab — a page whose
   * overview holds a related table, and a narrow window, included.
   *
   * Read by the desktop full standard (synthesized) record page alone. The
   * side preview and a phone draw the same with or without it (they never
   * pin, and keep their one-column field list); print pages and authored
   * `kind: 'full' | 'html' | 'react'` pages do not read it. Not an object-extension key: on an installed
   * object it is the base package's to write.
   */
  pinOverview: z.boolean().optional().meta({ default: true }).describe('Whether the desktop full standard record page pins the overview (the record\'s own fields) to a left column beside its other tabs. Absent or true: derived as before (a full page wide enough for both columns, with another tab and no related table among the fields, pins). false: the desktop full page never pins, at any width; the overview is its first tab, open by default, and its fields lay out by width in up to three columns, also when the overview holds a related table. Read by the desktop full standard record page alone: the side preview and a phone draw the same either way, and print pages and authored kind: full | html | react pages do not read it. Not accepted on an object extension.'),
  /**
   * [ADR-0085, Note of 2026-11-27, a ruled exception] Field groups the
   * standard record page draws as tabs of their own instead of in the
   * overview. Each entry names one tab (`key`, the `fields:<key>` tab id in
   * the page address) and the field groups it holds (`groups`, keys of this
   * object's `fieldGroups`, drawn in that order).
   *
   * The tabs come right after the overview, in declared order, before every
   * related-list and built-in tab; the reader cannot move or hide them. A tab
   * takes its title and icon from its first group. The overview keeps every
   * group no tab names, the ungrouped fields, the approval band and the
   * record's meta line. On a pinned page (`pinOverview`) the first field tab
   * is the tab open beside the overview.
   *
   * A group that places a child (`relatedList`, #41075) draws the child's
   * table in the tab, at its position among the tab's groups, instead of the
   * overview; the parent's forms still inline the child at the group, and the
   * child's own related-list tab merges into this one. Whether the wide page
   * pins the overview is judged on the overview after the move.
   *
   * Refused at parse: a group this object does not declare, a group two tabs
   * name, and a repeated `key`. Absent: the page is unchanged.
   * Read by the standard record page alone: the entry form, print pages and
   * authored `kind: 'full' | 'html' | 'react'` pages lay out every group as
   * before. Not an object-extension key, and not the form-level
   * `FormSchema.fieldTabs` (`@object-ui/types`), which lists field names.
   */
  fieldTabs: z.array(ObjectFieldTabSchema).optional().describe('Field groups the standard record page draws as tabs of their own, right after the overview and before the related-list tabs, in this order. Each entry is { key, groups }: key names the tab (snake_case; its page address is fields:<key>), groups lists keys of this object\'s fieldGroups, drawn in that order and taken out of the overview. The tab\'s title and icon are its first group\'s. The reader cannot move or hide these tabs. A group with relatedList draws its child table in the tab instead of the overview (the forms still inline it at the group), and the related-list tab of that child merges into this one. Refused: a group the object does not declare, a group two tabs name, a repeated key. Absent: unchanged. The entry form, print pages and authored kind: full | html | react pages are not affected. Not accepted on an object extension. Not the form-level FormSchema.fieldTabs, which lists field names.'),
  /**
   * [ADR-0085] Semantic role: the field that represents the record's LINEAR
   * lifecycle (an ordered pipeline / stage progression). A string names the
   * field; `false` declares the object's status-like field NON-linear (an
   * unordered state set such as active/suspended/void) and suppresses every
   * consumer's stage heuristics. Absent = consumers may heuristically detect
   * a stage field (status/stage/state/phase). Consumed by the record page
   * header today, whose status tag shows the stage and moves it (the default
   * record page draws no stage path; an authored `record:path` block still
   * reads it); kanban default grouping, list badges and report bucketing are
   * natural future consumers.
   *
   * [#23809] When the named field carries options, it must be a single-value
   * `select` / `radio` whose inline options EACH declare their lifecycle `kind`
   * (`open` / `won` / `lost`), so those consumers tell the steps from the two
   * ends by declaration, not by the value's spelling. The parse refuses such a
   * field with an option lacking `kind`, a `picklist`-backed one, and a
   * multi-value one (see `refuseStageFieldWithoutKinds`). Not judged here:
   * `false`, a name that resolves to no declared field (the lint
   * `semantic-roles` rule reports it), and a field with no options at all.
   */
  stageField: z.union([z.string(), z.literal(false)]).optional().describe("[ADR-0085] Lifecycle stage field (linear/ordered), or false to declare the status field non-linear and suppress stage heuristics. Absent = heuristic detection allowed. When the named field carries options, it must be a single-value `select` / `radio` with inline `options`, each declaring its `kind` ('open' / 'won' / 'lost'); a picklist-backed or multi-value stage field is refused. A name that resolves to no declared field, or a field with no options, is not judged at parse."),

  /**
   * Cross-renderer EDIT-INTERACTION intent: whether a record of this object is
   * edited in a modal dialog over the current view (`'modal'`) or on a
   * dedicated full-page edit route (`'page'`). Like the other hints in this
   * block it is an intent about the record, not pixel styling — any renderer
   * can honour it. Absent = the renderer chooses its own default (objectui's
   * shipped runtime treats anything but `'page'` as modal:
   * `recordFormNavigation.ts` branches on `editMode !== 'page'`, and
   * `AppContent`'s `handleEdit` dispatcher routes on it).
   *
   * Declared here by commit f11fc61c5's maintainer ruling (the measured residue of the
   * #10144 declare-or-rule-out census): objectui had published the key to
   * authors (CHANGELOG + live runtime read) while this strict parse rejected
   * it. objectui's `ObjectSchemaClientExtensions.editMode` mirror retires in a
   * release-gated follow-up and the spec derivation carries it from then on.
   */
  editMode: z.enum(['modal', 'page']).optional().describe("Edit-interaction intent for records of this object: 'modal' opens the edit form as a dialog over the current view; 'page' navigates to a dedicated full-page edit route. Absent = the renderer picks its own default (objectui defaults to modal). Cross-renderer intent, not pixel styling (family)."),

  /**
   * Built-in List Views
   *
   * Curated, platform-shipped list views (grid / kanban / calendar / …)
   * keyed by view name. Rendered as segmented tabs in the console list page
   * **before** any user-saved `sys_view` rows. Use this for system objects
   * (audit, runtime, config) where the default "All records" grid lacks
   * business context — e.g. an approval-request list should ship with
   * "My pending", "I submitted", "Completed" tabs out of the box.
   *
   * Each value is an `ObjectListViewSchema` (a `ListViewSchema` whose `userFilters`
   * is narrowed to dropdown value chips — ADR-0047 "views" mode, where the
   * `ViewTabBar` owns the tab-bar role so `tabs` presets stay page-only) so authors
   * get the full filter/sort/grouping vocabulary plus quick-filter dropdowns.
   *
   * @example
   * ```ts
   * listViews: {
   *   my_pending: {
   *     type: 'grid',
   *     label: 'My Pending',
   *     filter: [{ field: 'pending_approvers', operator: 'contains', value: '{current_user_id}' }],
   *     sort: [{ field: 'updated_at', order: 'desc' }],
   *   },
   * }
   * ```
   */
  listViews: z.record(z.string(), ObjectListViewSchema).optional().describe('Built-in named list views (segmented tabs) shipped with the object schema — "views" mode, dropdown userFilters allowed, no page-only tabs (ADR-0047)'),

  /**
   * Search Engine Config 
   */
  searchableFields: z.array(z.string()).optional().describe('Fields the `$search` query matches against (ADR-0061). Canonical default for the record picker, list quick-search and global search; views may narrow it. When unset, search auto-defaults to the name/title field plus short-text fields. Entries must name a STORED column: a virtual `formula` field is computed on read and materializes no column, so searching it can never match and it is refused — mirror the value onto a stored text field and declare that.'),

  /**
   * System Capabilities
   */
  enable: ObjectCapabilities.optional().describe('Enabled system features modules'),

  /**
   * Sharing Model (org-wide default).
   *
   * `controlled_by_parent` (ADR-0055) makes this a DETAIL object in a
   * master-detail relationship: its access is *derived* from the master record
   * — a user sees/edits a detail only if they can see/edit its master. The
   * object must declare exactly one required `master_detail` field identifying
   * the master — or, with none, exactly one `master_detail` declared
   * `required: false`, an optional master: a detail row that names no master is
   * read by its owner (`owner_id`) and by View All on the detail (ADR-0055 §1
   * and §2 as amended); the security layer auto-injects `masterFK IN (accessible master
   * ids)` on reads and requires master edit-access on by-id writes. No RLS policy
   * is authored — the inheritance is derived from the relationship.
   *
   * [ADR-0168 D3.1] Every other value is two answers, who reads and who
   * changes; `default-visibility.ts` is the one place that splits a value.
   */
  sharingModel: z.enum([...CUSTOM_SHARING_MODELS, 'controlled_by_parent']).optional().describe('Org-Wide Default record visibility (OWD) for INTERNAL users: who reads a record and who changes it. private (owner-only) | company_read (the people of the record\'s company read, owner writes) | company_read_write (the people of the record\'s company read+write) | public_read (everyone reads, owner writes) | public_read_company_write (everyone reads, the people of the record\'s company write) | public_read_write (everyone reads+writes) | controlled_by_parent (derived from the master record). The three company values need records that name a company (ownership: user on a table the platform stores) and read as everyone while the organization has fewer than two companies. Legacy aliases removed (ADR-0090 D4). A CUSTOM object that omits this resolves to private at runtime (ADR-0090 D1).'),

  /**
   * Per-object sharing opt-ins that REFINE the org-wide default
   * {@link sharingModel} declares — never replace it. One block today:
   *
   * - `controlledByParent` — read only under
   *   `sharingModel: 'controlled_by_parent'` (ADR-0055 §3, as amended for
   *   ruling 6398566164). `ownerMayEdit: true` lets the owner of a DETAIL row
   *   — the principal its injected `owner_id` names — pass the master-write
   *   gate on a by-id `update` of that row with READ access to the master,
   *   where every other caller still needs EDIT access to the master. The
   *   default (the key absent or `false`) is unchanged: editing a detail
   *   requires edit on its master. The opt-in widens nothing else: an
   *   `insert`, a `delete`, a predicate (`multi: true`) update and an
   *   on-behalf-of write keep the master-edit rule, and the detail's own
   *   row-level policies still compose (AND) on the admitted write, so an
   *   owner-keyed `update` policy on the detail decides as authored.
   *   `writeRequiresMasterRead: true` (ADR-0055 §3 as amended for #33250,
   *   ruling A+) makes READ access to the master the master question for
   *   EVERY write of the detail — insert (single or batch), by-id and
   *   predicate update and delete, a re-point, and each hop of a chain whose
   *   detail declares it — so whoever reads the master writes the detail as
   *   the detail's own object grants, row-level policies and field-level
   *   security admit. Absent or `false`: master edit, as before.
   *   `withinRecordCompany: true` (#48183) narrows who READS a detail row, and
   *   so who writes it, to its own company among those who read the master.
   *   It is refused by `refuseDetailCompanyMisplaced` (`default-visibility.ts`)
   *   and read through {@link controlledByParentWithinRecordCompany}.
   *
   * The parse refuses either opt-in on an object whose `sharingModel` is not
   * `controlled_by_parent` ({@link refuseControlledByParentOwnerMayEditOffDetail},
   * {@link refuseControlledByParentWriteRequiresMasterReadMisplaced}): a
   * declaration no door reads is a capability the runtime never delivers. It
   * refuses the two together as well: with read as the master question the
   * owner leg admits no one more. The runtime reads the block through
   * {@link controlledByParentOwnerMayEdit} and
   * {@link controlledByParentWriteRequiresMasterRead}, exported beside this
   * declaration, so the gate and the lint
   * (`security-controlled-by-parent-owner-policy-without-opt-in`) ask one
   * question one way.
   */
  sharing: strictObject({
    surface: "this object's `sharing` block",
    history:
      'Closed from its first release: an opt-in that widens who may write a detail row must be ' +
      'spelled exactly, so a misspelt key is refused rather than dropped into a silent default.',
    guidance: {
      sharingModel:
        '`sharingModel` is the org-wide default record visibility and is a TOP-LEVEL object key, not a ' +
        '`sharing` key. `sharing` carries the per-object opt-ins that refine it.',
      publicSharing:
        '`publicSharing` (the share-link policy) is a TOP-LEVEL object key, not a `sharing` key.',
      ownerMayEdit:
        '`ownerMayEdit` lives one level down, under `sharing.controlledByParent`, because it is read ' +
        "only on a `sharingModel: 'controlled_by_parent'` detail.",
      writeRequiresMasterRead:
        '`writeRequiresMasterRead` lives one level down, under `sharing.controlledByParent`, because it is ' +
        "read only on a `sharingModel: 'controlled_by_parent'` detail.",
      withinRecordCompany:
        '`withinRecordCompany` lives one level down, under `sharing.controlledByParent`, because it is ' +
        "read only on a `sharingModel: 'controlled_by_parent'` detail.",
    },
  }, {
    controlledByParent: strictObject({
      surface: "this object's `sharing.controlledByParent` block",
      history:
        'Closed from its first release: a key here changes who may read or write a detail row, so an unknown ' +
        'spelling is refused with its prescription rather than dropped into the default.',
    }, {
      ownerMayEdit: z.boolean().optional().describe(
        "Opt-in on a sharingModel: 'controlled_by_parent' detail (ADR-0055 §3 amendment): true lets the " +
        'owner of a detail row (its owner_id) update that row by id with READ access to the master; ' +
        'everyone else, and every insert, delete, predicate update and on-behalf-of write, still needs EDIT ' +
        'access to the master. Absent or false: the default, master edit for every write. Refused on an ' +
        'object whose sharingModel is not controlled_by_parent.',
      ),
      writeRequiresMasterRead: z.boolean().optional().describe(
        "Opt-in on a sharingModel: 'controlled_by_parent' detail (ADR-0055 §3 as amended): true makes READ " +
        'access to the master enough for every write of the detail. Anyone who can read the master may ' +
        "insert, update and delete detail rows as the detail's own object permissions, row-level security " +
        'and field-level security allow, by id or by predicate, single or batch, on behalf of another user ' +
        'when both can read the master. Absent or false: the default, master edit for every write. Refused ' +
        'on an object whose sharingModel is not controlled_by_parent, and beside ownerMayEdit: true, which ' +
        'it already covers.',
      ),
      withinRecordCompany: z.boolean().optional().describe(
        "Opt-in on a sharingModel: 'controlled_by_parent' detail: true holds each detail row to its own " +
        'company. A row is read when its master is readable AND its company (owning_company_id) is one the ' +
        'posts that give the reader the read of this object cover, or the reader owns the row. A right held ' +
        'without a post counts at every unit the person belongs to. View All, Modify All or the record scope ' +
        'org on the detail lifts it; a pending approver still reads the record they decide on. A row that ' +
        'cannot be read cannot be edited or deleted. It changes nothing while the organization has fewer than ' +
        'two companies. Absent or false: whoever reads the master reads every detail row. Refused on an object ' +
        'whose sharingModel is not controlled_by_parent, and on one whose records name no company.',
      ),
    }).optional().describe(
      "Opt-ins read only under sharingModel: 'controlled_by_parent' (ADR-0055 §3): ownerMayEdit, " +
      'writeRequiresMasterRead, withinRecordCompany.',
    ),
  }).optional().describe(
    'Per-object sharing opt-ins that refine the org-wide default sharingModel declares. ' +
    "controlledByParent.ownerMayEdit: on a controlled_by_parent detail, the row's owner may update it with " +
    'read access to the master (ADR-0055 §3 amendment). controlledByParent.writeRequiresMasterRead: anyone ' +
    "who reads the master may write the detail under the detail's own permissions. " +
    'controlledByParent.withinRecordCompany: in a group of companies, a detail row is read by the people of ' +
    'its own company and its owner, among those who read the master.',
  ),

  /**
   * The object's default row scope (#24164 ruling E′, item 1): one row-level
   * security policy, the permission-set `rowLevelSecurity` entry shape without
   * `object` ({@link DefaultRowScopeSchema}). Layer 1 silence on an object, no
   * held set carrying a row policy for it, means this policy rather than no
   * filter.
   *
   * Its one reader is plugin-security's `collectRLSPolicies` (#24340, ruling
   * item 2), the collection every read, write and explain door composes from.
   * When the held sets' collection for this object and the operation is empty
   * — the collection's own emptiness, so a held `'*'` policy counts and a held
   * policy for another operation, switched off or outside the caller's
   * positions does not — the reader collects this policy in its place, for the
   * declaring object, and judges it with the same applicability filter and the
   * same compiler as a held policy. An authored set policy is used as
   * authored, with the default not added; a superuser-bypass principal never
   * reaches the collection (the bypass is decided before it); an object with no
   * default collects exactly what it collected before.
   *
   * A `using` the row-filter compiler cannot lower is dropped with the
   * compiler's WARN and fails closed to zero rows, exactly as an authored
   * policy's does. The CLI authoring lint judges this key as it judges a
   * permission set's policy (`RLS_PREDICATE_UNENFORCEABLE` and its sibling
   * ids, #24452); the runtime publish gate runs that rule on `permission`
   * writes only, so an `object` save is not judged there. Explain names an applied
   * default as the object's own declaration, with its `label` and
   * `description`. The writers are to be the platform identity objects
   * (#24341); no object in this tree declares the key yet.
   */
  defaultRowScope: DefaultRowScopeSchema.optional().describe(
    "The object's default row scope: one row-level security policy, written like a permission set's "
    + '`rowLevelSecurity` entry without `object` (the declaring object is implied; writing `object` is '
    + 'refused). The security plugin\'s row-policy collection, the one step every read, write and explain '
    + 'passes through, applies it when no permission set the caller holds carries a row policy for this '
    + 'object and the operation: a held policy for every object (`\'*\'`) counts, while one for another '
    + 'operation, switched off, or outside the caller\'s positions does not. A policy an authored set carries '
    + 'for the object is used as authored, with this default not added to it; a principal whose superuser '
    + 'bypass skips row policies is unaffected; an object that declares none keeps the behaviour it has '
    + 'without the key. The default is judged like a held policy: its `operation`, `positions` and `enabled` '
    + 'decide where it applies, and a `using` the row-filter compiler cannot lower makes every read it '
    + 'governs return no rows, with one warning in the server log. `os validate`, `os build` and `os lint` '
    + 'judge this predicate as they judge a permission set\'s policy and report one that cannot lower; saving '
    + 'the object through the server does not run that check, so keep it inside the lowerable subset. Explain '
    + 'names an applied default as the object\'s own, not a permission set\'s.',
  ),

  /**
   * Declarative membership keys (ADR-0105 D11's metadata twin, #25234 ruling
   * A): the `current_user.KEY` sets this ROSTER object defines, by name
   * ({@link MembershipKeysSchema}). `current_user.KEY` is the distinct non-null
   * values of `valueField` on this object's rows whose `userField` is the
   * caller and on which `filter` holds, so a permission set's policy can read
   * `supplier in current_user.portal_supplier_ids` with no stamp on every
   * record.
   *
   * The describe states the CONTRACT the reader meets (Prime Directive #10):
   * the one reader is plugin-security's request staging
   * (`stageRlsMembership`, beside the registered code resolver), resolving a
   * key lazily, once per request, as the platform's own system read inside
   * the caller's organization wall and never through the caller's audience,
   * posture or row policies; at most `MEMBERSHIP_KEY_MAX_VALUES` (1,000) values,
   * and a larger set, a failed read or an unstaged key fails closed. Keys are
   * audience-neutral. A key the registered resolver also owns resolves from
   * neither. The liveness row is `live` (#25234 PR 2).
   *
   * One key on two objects is refused by `defineStack` and `composeStacks`;
   * the field-type, filter and policy-comparison refusals are the authoring
   * rules' (a later card), judged on the merged object.
   */
  membershipKeys: MembershipKeysSchema.optional().describe(
    'Membership keys this object defines, by name: each makes `current_user.KEY` the set of `valueField` '
    + 'values on this object\'s rows whose `userField` is the signed-in user and on which the optional `filter` '
    + 'holds, for a row-level security policy to read with `in` (e.g. `supplier in '
    + 'current_user.portal_supplier_ids`, declared on a supplier-contact object as `portal_supplier_ids: { '
    + 'userField: \'user\', valueField: \'supplier\', filter: \'active == true\' }`). Declare a key on the '
    + 'one object whose rows define it; a key name is one request-wide name, so declaring it on two objects is '
    + 'refused, and the kernel\'s own names (`id`, `organization_id`, `positions`, `org_user_ids`, '
    + '`accessible_org_ids`, `email`, `queues`) are refused. The set is read once per request, only when a policy reads '
    + 'the key, as a system read inside the caller\'s organization and regardless of what the caller may read on '
    + 'this object, so the caller needs no read on it; it holds at most 1,000 values, and a larger set, a failed '
    + 'read, a `filter` that does not compile for this object, or a key a registered membership resolver also '
    + 'owns makes every policy reading it match no rows. Whoever can write this object\'s rows can grant the key.',
  ),

  /**
   * RETIRED (#23268, ADR-0049 enforce-or-remove; ruling of record 6159300530,
   * letter A). ADR-0090 D11 declared a second, external org-wide default for
   * portal / partner principals. Nothing ever read it on the row path: no
   * transport resolves `audience: 'external'`, and the authorization kernel's
   * `EXTERNAL` rung (ADR-0095 / ADR-0099) is explicitly shared rows only,
   * never OWD-derived. The only readers were authoring checks of its own
   * ordering against `sharingModel`. Tombstoned so the refusal carries the
   * prescription (and `tsc` fails first); D2 conversion
   * `object-external-sharing-model-removed` strips it from existing sources
   * and stored rows.
   */
  externalSharingModel: retiredKey(OBJECT_EXTERNAL_SHARING_MODEL_REMOVED),

  /**
   * Public Share-Link Policy
   *
   * Opt-in declaration that records of this object MAY be published via
   * an opaque capability token (Notion / Google Docs / Figma "anyone with
   * the link" style). When omitted or `enabled:false`, the platform
   * refuses to create share-link rows for this object AND refuses to
   * resolve any that already exist — a STANDING policy held at every
   * redemption, not a mint-time check (#14033), so links minted while the
   * block was on stop serving the moment it is turned off, those minted
   * through the system-context / `permissive` mint bypass included. Both
   * halves are independent of any permission the caller holds; see
   * `enabled` below for the whole statement.
   *
   * Distinct from {@link sharingModel}, which governs *principal-based*
   * sharing (share with specific users / teams / roles). A single object
   * can opt into both: principals get full edit, link recipients get
   * read-only with redaction.
   *
   * Defaults are conservative: when `enabled:true` and no other field is
   * provided, the plugin allows `link_only` audience + `view` permission
   * (the safest combination — caller still needs the URL to access).
   *
   * @see {@link isPublicSharingEnabled} — the ONE reading of `enabled`,
   *      exported below beside this declaration.
   * @see packages/plugins/plugin-sharing/src/share-link-service.ts
   */
  publicSharing: strictObject({
    surface: "this object's `publicSharing` policy",
    history:
      'Until this shape was closed, these were dropped silently — the policy still parsed, so a redaction ' +
      'list or an expiry cap the author wrote was never applied to the links the platform ' +
      'went on to issue. On a policy whose whole job is to be restrictive, a silently ' +
      'dropped key fails OPEN.',
    aliases: {
      audiences: 'allowedAudiences',
      permissions: 'allowedPermissions',
      redact: 'redactFields',
      redacted: 'redactFields',
      maxExpiry: 'maxExpiryDays',
      expiryDays: 'maxExpiryDays',
      condition: 'eligibility',
    },
    guidance: {
      sharingModel:
        '`sharingModel` governs PRINCIPAL-based sharing (specific users / teams / roles) ' +
        'and is a TOP-LEVEL object key, not a `publicSharing` key. `publicSharing` is the ' +
        'separate opt-in for opaque share LINKS — an object may declare both, and they ' +
        'do not constrain each other.',
      externalSharingModel:
        '`externalSharingModel` is not a `publicSharing` key, and it is no longer an object ' +
        'key either: it was removed in @objectstack/spec 18 (ADR-0049) because no principal ' +
        'ever read it. Delete the key. Link sharing is this block; a principal reaches a ' +
        'row it does not own through an explicit share.',
    },
  }, {
    /**
     * Master switch — a STANDING policy held at every redemption, not a
     * mint-time check (#14033; the same shape as the `eligibility` predicate
     * below, commit fc9ba76a5).
     *
     * When false (default), no share links can be issued for this object AND
     * no share link on it resolves: `resolveToken` re-reads this switch on
     * every redemption, so links minted while it was on stop serving the
     * moment it is turned off — links minted through the system-context /
     * `permissive` mint bypass included (redemption is an anonymous act; how
     * the row got there buys it nothing). Not a revocation: no row moves, and
     * re-enabling the block serves them again. Off ⇒ nothing inside this block
     * is evaluated; on ⇒ the sibling keys apply at redemption. The refusal is
     * the undifferentiated `null` documented on `IShareLinkService.resolveToken`
     * (`contracts/share-link-service.ts`).
     */
    enabled: z.boolean().default(false).describe('Allow records of this object to be published via share link'),
    /**
     * Audiences the platform will accept when issuing a link.
     * - `public`       — search engines may index; no token check (rare)
     * - `link_only`    — anyone holding the token (default)
     * - `signed_in`    — token + an authenticated session of any tenant user
     * - `email`        — token + recipient's email matches an allowlist
     */
    allowedAudiences: z.array(z.enum(['public', 'link_only', 'signed_in', 'email'])).optional().describe('Audiences callers may select when creating a link'),
    /** Permission levels callers may grant via a link. Defaults to `['view']`. */
    allowedPermissions: z.array(z.enum(['view', 'comment', 'edit'])).optional().describe('Permission levels selectable on the share dialog'),
    /** Hard cap on requested expiry, in days. Links with `expires_at` further out are rejected. */
    maxExpiryDays: z.number().int().positive().optional().describe('Reject links with expiry beyond this many days'),
    /**
     * Fields stripped from every response served via a share token,
     * regardless of audience. Use for prompts, raw model output,
     * internal metadata, PII, etc. The owner's normal API access is
     * unaffected — redaction is applied only when the request principal
     * is `kind:'share-link'`.
     */
    redactFields: z.array(z.string()).optional().describe('Field names removed from records served via a share token'),
    /**
     * Optional CEL predicate over the candidate record. It is a STANDING
     * policy about which records may be reached anonymously, and the platform
     * holds it at BOTH points in a link's life (commit fc9ba76a5):
     *
     *   - **at mint** — `createLink` refuses with 422 when the predicate is
     *     false (e.g. "draft records cannot be shared") and writes no link row;
     *   - **at redemption** — every `resolveToken` re-evaluates it against the
     *     record it is about to serve. A record that STOPS qualifying (an
     *     `audience` flipped to internal, a `status` reverted to draft) stops
     *     being served through links minted while it did qualify.
     *
     * ⚠️ Tightening this policy therefore cuts off already-minted links, on
     * purpose — no revocation step, no grace period. That is the point of a
     * standing policy, and it is a behaviour change for deployments that
     * shipped before commit fc9ba76a5.
     *
     * Fail-CLOSED at both points: a predicate that does not compile, that
     * faults on the record, or that answers anything other than `true` refuses
     * rather than assuming consent. The redemption refusal is deliberately
     * INDISTINGUISHABLE from a revoked, expired or unknown token — an
     * anonymous holder is told nothing about why a link died; that reason goes
     * to the server-side log.
     *
     * Evaluator is the same one used by sharing rules.
     */
    eligibility: z.string().optional().describe('CEL expression that must evaluate to true on the target record. Enforced at BOTH points in a link\'s life: when the link is minted, and again on every redemption — a record that stops qualifying stops being served through links already minted for it. Fail-closed: a predicate that will not compile, or that faults on the record, refuses.'),
  }).optional().describe('Public share-link policy (Notion/Figma-style link sharing)'),

  // [ADR-0085] The former `detail: { … }.passthrough()` UI-hints block is
  // REMOVED. Presentation intent lives in the cross-surface semantic roles
  // above (nameField / highlightFields / stageField / fieldGroups); per-page
  // control is an assigned Page. The passthrough block bred silently-inert
  // keys (9 read by renderers vs 3 typed; the typed `hideReferenceRail` was
  // itself a no-op for spec authors) — see the ADR for the full inventory.
  // `renderViaSchema` — the block's last-surviving key, kept only as the
  // legacy monolith detail renderer's kill-switch — retired with that
  // renderer in objectui#2546 (ADR-0085 PR4).

  /**
   * Object Actions
   * 
   * Actions associated with this object. Populated automatically by `defineStack()`
   * when top-level actions specify `objectName` matching this object.
   * Can also be defined directly on the object.
   * 
   * Aligns with Salesforce/ServiceNow patterns where actions are part of the
   * object schema, so API responses (e.g., `/api/v1/meta/objects/:name`)
   * include the action list without requiring downstream merge.
   */
  actions: z.array(ActionSchema).optional().describe('Actions associated with this object (auto-populated from top-level actions via objectName)'),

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
    'Package author protection block — lock policy for this object.',
  ),

  // ADR-0010 — runtime protection envelope (internal — set by loader).
  ...MetadataProtectionFields,
}).superRefine((object, ctx) => {
  // [#14892] A `tree` field's `reference`, when present, must be this object's
  // own name — judged here because only the object knows its name. `.superRefine`
  // keeps this a `ZodObject` (zod 4 attaches checks in place), so `.shape` and
  // `create()`'s unknown-key walk are untouched; see the helper's docblock.
  refuseForeignTreeReference(object.name, object.fields, ctx);
  // [#21182] `imageField` names a declared `image` / `avatar` field of THIS
  // object — the same door, for the same reason: only the object holds the
  // field map the pointer resolves against.
  refuseNonPictureImageField(object.name, object.imageField, object.fields, ctx);
  // [ADR-0144 D2] A `record`-mode amount's `currencyField` names a declared
  // ISO 4217 `text` sibling — the same door: only the object holds the map.
  refuseDishonestRecordCurrencyField(object.name, object.fields, ctx);
  // [ADR-0158 U4, L3] A `record`-mode quantity's `unitField` names a declared
  // `text` sibling with no marker of its own — the same door: only the object
  // holds the map.
  refuseDishonestRecordUnitField(object.name, object.fields, ctx);
  // [ADR-0158 U7 R2] Its `baseQuantity` names a readonly base quantity field
  // with a unit and a scale, a readonly factor field and an optional app
  // factor — the same door: only the object holds the map.
  refuseDishonestBaseQuantity(object.name, object.fields, ctx);
  // [ADR-0144 D6, amended] A `summary` carries a currency only where one is
  // admitted; the half its own object can see — same door.
  refuseUnadmittedSummaryCurrency(object.name, object.fields, ctx);
  // [ADR-0144 D5] Its `homeAmount` names a `dynamic` currency home field, a
  // date and a number rate field, the two written ones `readonly` — same door.
  refuseDishonestHomeAmount(object.name, object.fields, ctx);
  // [objectui#12489 ruling 6203737086, letter A] A `referenceDeletedWhen`
  // predicate names a declared single-value `select` sibling and one of its
  // options — the same door: only the object holds the sibling map.
  refuseDishonestReferenceDeletedWhen(object.name, object.fields, ctx);
  // [#27945] Each `lookupAutofill` target is a writable field of this object,
  // named once — the same door: only the object holds the field map.
  refuseDishonestLookupAutofill(object.name, object.fields, ctx);
  // [ruling A on #39156] Each `suggestFrom.field` names another declared field
  // of this object — the same door: only the object holds the field map.
  refuseDishonestSuggestFrom(object.name, object.fields, ctx);
  // [#23809] Every option of the field `stageField` names declares its
  // lifecycle `kind` — the same door: only the object knows which field is
  // its stage.
  refuseStageFieldWithoutKinds(object.name, object.stageField, object.fields, ctx);
  // [ADR-0162 D1] Each `closedStates` key names a single-value `select` of
  // THIS object with inline options, and each listed value one of them — the
  // same door: only the object holds the field map. See the helper's docblock.
  refuseDishonestClosedStates(object.name, object.closedStates, object.fields, ctx);
  // [ADR-0117] Each `owningCompany.inheritFrom` name is a single-value
  // lookup of THIS object, and no field of its own takes the name of the
  // column the platform writes the company in.
  refuseDishonestInheritFrom(object, ctx);
  refuseOwnOwningCompanyColumn(object, ctx);
  // [ADR-0120, note of 2026-12-27] …and `unique: 'company'` asks for that
  // column, on a field or on a declared index.
  refuseCompanyUniqueWithoutCompany(object, ctx);
  // [ADR-0168 D3.1, note of 2026-12-27] …and so does a default visibility that
  // opens records to "own company".
  refuseCompanyDefaultVisibilityWithoutCompany(object, ctx);
  // [cloud#3652 ruling D3] Each `renamedFrom` entry names one earlier key of
  // its field — not its own, not a live sibling's, not one another field
  // claims, once — the same door: only the object holds the field map.
  refuseDishonestRenamedFrom(object.name, object.fields, ctx);
  // [#22211 ruling A] A read attachment names at least one leaf, and is not a
  // field: its block names may not repeat a declared field name.
  refuseAttachedBlockConflicts(object.attachedOnRead, object.fields, ctx);
  // [#27069] A field group carrying `relatedList` is a body table: no field
  // joins it. See the helper's docblock.
  refuseFieldsInRelatedListGroups(object.fieldGroups, object.fields, ctx);
  // [#41411] `'*'` (the remaining lists) at most once.
  refuseRepeatedRelatedListsRemainder(object.relatedLists, ctx);
  // A group's `fields` list and a field's own `group` agree where both speak.
  // See the helper's docblock.
  refuseFieldGroupMembershipConflicts(object.fieldGroups, object.fields, ctx);
  // [ADR-0085, Note of 2026-11-27] Each field tab names declared groups of
  // fields, each once. See the helper's docblock.
  refuseDishonestFieldTabs(object.fieldTabs, object.fieldGroups, ctx);
  // [ADR-0055 §1 · #23100 ruling B, as amended by #30905 ruling A] Exactly one
  // master `master_detail` under `controlled_by_parent` (the required one, or
  // the only one declared `required: false`) — the one master relation the
  // runtime derives access from. See the helper's docblock.
  refuseControlledByParentWithoutOneMaster(object.name, object.sharingModel, object.fields, ctx);
  // [ADR-0055 §3 amendment · ruling 6398566164] `sharing.controlledByParent.ownerMayEdit`
  // is read only on a `controlled_by_parent` detail. See the helper's docblock.
  refuseControlledByParentOwnerMayEditOffDetail(object.name, object.sharingModel, object.sharing, ctx);
  // [ADR-0055 §3 as amended for #33250 · ruling A+] `writeRequiresMasterRead` is
  // read only on a `controlled_by_parent` detail, and not beside `ownerMayEdit`.
  // See the helper's docblock.
  refuseControlledByParentWriteRequiresMasterReadMisplaced(object.name, object.sharingModel, object.sharing, ctx);
  // [#48183] `withinRecordCompany` is read only on such a detail, and only
  // where the platform writes a company on its records.
  refuseDetailCompanyMisplaced(object, controlledByParentWithinRecordCompany(object), ctx);
  // [ADR-0015 §4.2 · #25168] An `external` binding is not on the platform's
  // managed primary datasource. See the helper's docblock.
  refuseExternalBindingOnPrimaryDatasource(object.name, object.external, object.datasource, ctx);
  // [#26725] Each action name once in this object's `actions` — the name is the
  // key the action runs under. See the helper's docblock.
  refuseDuplicateActionNames(object.name, object.actions, ctx);
  // [ADR-0153 D4] `userActions` opens no write verb on a `synced` object. See
  // the helper's docblock.
  refuseWriteLockedUserActions(object.name, object.managedBy, object.userActions, ctx);
  // [ruling 7000907189 point 1 · ADR-0049] `userActions.transfer` opens Change
  // Owner only on a structurally eligible object. See the helper's docblock.
  refuseIneligibleUserActionTransfer(object, ctx);
  // [ruling 7000907189 point 4 · ADR-0049] `transferBehavior: 'cascade'` only on
  // a field of an object that offers Change Owner itself. See the helper's docblock.
  refuseIneligibleTransferCascades(object, ctx);
  // [ADR-0154 D10] Each `lifecycle.seal.valueFields` name is a declared field.
  // See the helper's docblock.
  refuseUndeclaredSealValueFields(object.lifecycle, object.fields, ctx);
  // [ADR-0154 D10, note on `chainField`] A named chain column is a field the
  // object has, injected ones included. See the helper's docblock.
  refuseUnknownSealChainField(object, ctx);
  // [ruling A on the read half of #32442] `enable.aiReadable` only on a `sys_*`
  // object, never on the stored-metadata family — the same door: only the
  // object knows its name. See the helper's docblock.
  refuseMisplacedAiReadExposure(object.name, object.enable, ctx);
}).overwrite((object) => {
  // [#23065] A `tree` that names no `reference` references this object, and the
  // parse writes that down after the refinements above judged what the author
  // wrote. `.overwrite` keeps this a `ZodObject`, as `.superRefine` does. See
  // {@link materializeTreeSelfReferences}.
  const fields = materializeTreeSelfReferences(object.name, object.fields);
  return fields === object.fields ? object : { ...object, fields };
});

/**
 * [#14935] Is `publicSharing` switched ON for this object schema?
 *
 * The ONE reading of the standing switch declared in the `publicSharing` block
 * above, exported here beside the declaration so that every surface gating on
 * it asks the same question. Two packages read it today — the share-link
 * service and the route probe above it (`@objectstack/plugin-sharing`), and the
 * `/share-links` dispatcher domain (`@objectstack/runtime`) — and the second
 * carried a documented copy of this expression, because the plugin is only a
 * DEV dependency of the runtime. That copy was never structurally forced: both
 * packages already depend on THIS one, so the shared home existed all along.
 * One policy read spelled twice, held equal by a comment and by two pins, is a
 * contract defect even while the two spellings agree.
 *
 * Fail-CLOSED, and the three unreadable cases are ONE answer, `false`: an absent
 * `publicSharing` block, an absent schema, and an engine that cannot answer
 * `getSchema` at all. `enabled` defaults to off, so a surface that cannot read
 * the policy must refuse rather than answer from the share-link row — a
 * distinguishable "sharing is off for this object" is an existence oracle for a
 * caller holding nothing but a token. Only the boolean `true` enables: the
 * strict comparison is deliberate, so a truthy `'true'` or `1` that never went
 * through this schema does not publish records.
 *
 * The same shape as {@link isTenancyDisabled} — an object posture the spec owns
 * precisely because more than one package must not re-derive it independently.
 */
export function isPublicSharingEnabled(schema: unknown): boolean {
  return (schema as { publicSharing?: { enabled?: unknown } } | null | undefined)
    ?.publicSharing?.enabled === true;
}

/**
 * [ADR-0055 §3 amendment · ruling 6398566164] Has this object opted its detail
 * rows' owners into writing with READ on the master —
 * `sharing.controlledByParent.ownerMayEdit: true`?
 *
 * The ONE reading of the opt-in declared in the `sharing` block above,
 * exported beside it so every surface that asks the question asks it one way:
 * the master-write gate (`@objectstack/plugin-security`, through the
 * relation it resolves per object), the parse refusal above
 * (`refuseControlledByParentOwnerMayEditOffDetail`) and the security-posture
 * lint (`@objectstack/lint`). The same shape as {@link isPublicSharingEnabled}.
 *
 * Fail-CLOSED: an absent block, an absent schema and an unreadable schema are
 * one answer, `false`. Only the boolean `true` opts in — a truthy `'true'` or
 * `1` that never went through this schema widens nothing. It does NOT read
 * `sharingModel`: whether the object is a detail at all is the caller's
 * question (the parse refuses the opt-in elsewhere; the gate asks it only of an
 * object whose relation resolved).
 */
export function controlledByParentOwnerMayEdit(schema: unknown): boolean {
  return (schema as { sharing?: { controlledByParent?: { ownerMayEdit?: unknown } } } | null | undefined)
    ?.sharing?.controlledByParent?.ownerMayEdit === true;
}

/**
 * [ADR-0055 §3 as amended for #33250 · ruling A+] Has this object opted in to
 * READ on the master being the master question for every write of its rows —
 * `sharing.controlledByParent.writeRequiresMasterRead: true`?
 *
 * The ONE reading of the opt-in, exported beside the declaration so every
 * surface asks it one way: the master-write gate
 * (`@objectstack/plugin-security`, through the relation it resolves per
 * object), the parse refusal above
 * (`refuseControlledByParentWriteRequiresMasterReadMisplaced`), explain and
 * the security-posture lint (`@objectstack/lint`). The same shape as
 * {@link controlledByParentOwnerMayEdit}.
 *
 * Fail-CLOSED: an absent block, an absent schema and an unreadable schema are
 * one answer, `false`. Only the boolean `true` opts in. It does NOT read
 * `sharingModel`: whether the object is a detail is the caller's question.
 */
export function controlledByParentWriteRequiresMasterRead(schema: unknown): boolean {
  return (schema as { sharing?: { controlledByParent?: { writeRequiresMasterRead?: unknown } } } | null | undefined)
    ?.sharing?.controlledByParent?.writeRequiresMasterRead === true;
}

/**
 * [#48183] Does this object hold its detail rows to their own company beside
 * their master: `sharing.controlledByParent.withinRecordCompany: true`?
 *
 * The ONE reading of the key, for the parse refusal and for
 * `@objectstack/plugin-security`. Only the boolean `true` declares it. It does
 * not read `sharingModel`, as its two siblings above do not.
 */
export function controlledByParentWithinRecordCompany(schema: unknown): boolean {
  return (schema as { sharing?: { controlledByParent?: { withinRecordCompany?: unknown } } } | null | undefined)
    ?.sharing?.controlledByParent?.withinRecordCompany === true;
}

/**
 * Converts a snake_case name to a human-readable Title Case label.
 * @example snakeCaseToLabel('project_task') → 'Project Task'
 */
function snakeCaseToLabel(name: string): string {
  return name
    .split('_')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * Builds a precise, fixable error for unknown top-level keys on
 * `ObjectSchema.create()` — the metadata-shape analogue of ADR-0032's "no
 * silent failure" (issue #1535). Because authored `*.object.ts` modules call
 * `create()`, this surfaces as a located build error instead of a silently
 * stripped field.
 */
function unknownKeyError(objectName: unknown, unknownKeys: string[], knownKeys: string[]): Error {
  const name = typeof objectName === 'string' && objectName.length > 0 ? objectName : '<unnamed>';
  const lines = unknownKeys.map((key) => {
    const guidance = UNKNOWN_KEY_GUIDANCE[key];
    if (guidance) return `  • ${guidance}`;
    // The package's one rename rule (`shared/rename-guess.ts`): the same budget
    // and short-key screen every `strictObject` refusal answers with, so a
    // short key is never offered an unrelated one here either.
    const suggestion = suggestRename(key, knownKeys);
    return suggestion
      ? `  • \`${key}\` is not an ObjectSchema field — did you mean \`${suggestion}\`?`
      : `  • \`${key}\` is not an ObjectSchema field.`;
  });
  return new Error(
    `ObjectSchema.create('${name}'): unknown key(s) — ${unknownKeys.join(', ')}.\n` +
    'These keys would previously have been stripped silently at build, shipping ' +
    'dead metadata with no diagnostic (ADR-0032 "no silent failure").\n\n' +
    `${lines.join('\n')}\n\n` +
    'Remove the unknown key(s), fix the typo, or move the logic to a supported mechanism.',
  );
}

/**
 * Rejects excess top-level keys at compile time: any key of `T` that is not a
 * key of the ObjectSchema input shape is constrained to `never`, turning the
 * silent strip into a `tsc` error at the authoring site as well as at build.
 */
type NoExcessObjectKeys<T> = T &
  Record<Exclude<keyof T, keyof z.input<typeof ObjectSchemaBase>>, never> &
  NoExcessNestedActionParams<T>;

/**
 * [#12615] Extends the compile-time excess-key rejection one level DOWN, to the
 * action-param literals nested inside `actions[].params[]`.
 *
 * Why the top-level trick alone does not reach them: `create()` infers `T`
 * from the argument itself, so the argument always matches `T` exactly and
 * TypeScript's excess-property (freshness) checking never fires — at any
 * depth. {@link NoExcessObjectKeys} compensates at the top level by mapping
 * every non-schema key to `never`; nested literals had no such map, so a
 * typo'd param key (measured 2026-08-26: `carryOverX` on
 * `sys-permission-set.object.ts`) sailed through `tsc` and was caught only by
 * `ActionParamSchema`'s strict parse at module load. This mirrors the same
 * map over each element of each action's `params` array, turning the typo
 * into a located compile error at the authoring site.
 *
 * Compile-layer signal only — the strict parse at module load remains the
 * enforcement of record; nothing here changes what parses or when.
 */
type NoExcessNestedActionParams<T> =
  T extends { actions: infer As extends readonly unknown[] }
    ? { actions: { [I in keyof As]: NoExcessActionParams<As[I]> } }
    : unknown;

/** Maps one action literal: constrain each of its `params` entries, if any. */
type NoExcessActionParams<A> =
  A extends { params: infer Ps extends readonly unknown[] }
    ? A & { params: { [I in keyof Ps]: NoExcessActionParamKeys<Ps[I]> } }
    : A;

/** One action-param literal: every key outside `ActionParam` becomes `never`. */
type NoExcessActionParamKeys<P> = P &
  Record<Exclude<keyof P, keyof ActionParam>, never>;

/** Object names already warned about a generic `password` field (dedup per name). */
const warnedPasswordObjects = new Set<string>();

/**
 * Non-fatal author-time diagnostic (ADR-0100): a `password`-typed field on a
 * generic (non-`better-auth`) object gets defined-but-surprising semantics —
 * masked-on-read but **plaintext at rest**, with no one-way hashing (that lives
 * only in the auth subsystem). Steer authors to `secret` for reversible machine
 * credentials, or to the auth subsystem for real login credentials.
 *
 * A warning, not an error: `password` now has a defined generic-path contract,
 * and the field-zoo example intentionally exercises every field type — a hard
 * error would be self-inflicted breakage. Deduped per object name so a schema
 * imported many times warns once. Objects whose `managedBy` exempts `password`
 * from the read mask are exempt (today `better-auth`), as are fields that opt in
 * with `ackPlaintextMasking: true` — the author's explicit "this is intended"
 * acknowledgment (#3420), which lets a deliberate demo/design (e.g. the showcase
 * field-zoo) start with zero warnings.
 *
 * [#20141] The exemption is READ from the masked-on-read declaration
 * (`MASKED_ON_READ_FIELD_TYPES`, via `isMaskedOnReadFieldType`), never restated:
 * the warning describes a `password` that is masked on read yet plaintext at
 * rest, so it fires exactly where the read mask applies to `password`. If that
 * declaration's `exemptManagedBy` changes, this warning follows it. ⛔ Not
 * widened to `secret` — a `secret` is encrypted at rest, which is the whole
 * point of steering authors to it.
 */
function warnGenericPasswordFields(
  objectName: unknown,
  fields: unknown,
  managedBy: unknown,
): void {
  if (!isMaskedOnReadFieldType('password', managedBy)) return;
  if (!fields || typeof fields !== 'object') return;
  const passwordFields = Object.entries(
    fields as Record<string, { type?: string; ackPlaintextMasking?: boolean }>,
  )
    .filter(([, def]) => def && def.type === 'password' && def.ackPlaintextMasking !== true)
    .map(([fieldName]) => fieldName);
  if (passwordFields.length === 0) return;
  const name = typeof objectName === 'string' && objectName.length > 0 ? objectName : '<unnamed>';
  if (warnedPasswordObjects.has(name)) return;
  warnedPasswordObjects.add(name);
  console.warn(
    `ObjectSchema.create('${name}'): field(s) ${passwordFields.map((f) => `\`${f}\``).join(', ')} ` +
    "use type 'password' on a non-auth object. The generic CRUD path stores a " +
    'password field as plaintext at rest and masks it to •••••••• on read (ADR-0100) — ' +
    'it is NOT one-way hashed (that is owned by the auth subsystem, for its identity ' +
    "tables only). Use `Field.secret(...)` for reversible machine credentials, or model " +
    'login credentials on the auth user object. If this is intended, the masking contract ' +
    'applies — affirm it with `ackPlaintextMasking: true` on the field to silence this warning.',
  );
}

/**
 * [#3355] Authoring-time refusal for the ONE way `system-data` can be
 * mis-assigned: declaring it on an object that grants no user write at all.
 *
 * The v17 rename fixed a name that lied. This keeps it from lying again. The two
 * halves of `system-data` are "platform-defined SCHEMA" and "admin/user-writable
 * DATA"; an object whose resolved affordances forbid create AND edit AND delete
 * satisfies the first half and contradicts the second, and the value it is
 * actually describing is `engine-owned` (or `append-only` for an audit log).
 * That contradiction is fully computable from the declaration alone — no call
 * graph needed — so it is refused rather than reviewed.
 *
 * This matters more under the v17 defaults than it would have under v16. `system`
 * defaulted LOCKED, so a mislabelled engine-owned object inherited a harmless
 * read-only matrix; `system-data` defaults WRITABLE, so the same mistake now
 * hands a table generic CRUD affordances it should never advertise. The write
 * guard does not cover `system-data` (nothing to fail closed on when the default
 * grants the write), so authoring time is the only place this can be caught —
 * hence a throw, not a `console.warn`.
 *
 * Threshold is "no write verb at all", not "any narrowing": `system-data` +
 * `userActions: { create: false, delete: false }` (an editable-only config grid)
 * is a legitimate NARROW and passes. Only the all-writes-false shape is a
 * contradiction, and it has no honest reading.
 *
 * Lives at `create()` — the authoring surface (ADR-0077) — alongside
 * {@link warnGenericPasswordFields}, rather than in raw `.parse()`: stored rows
 * arriving through the protocol-17 conversion are a 1:1 rename of values that
 * were already writable, and failing a LOAD on metadata already at rest would
 * turn an authoring defect into an outage.
 */
function assertSystemDataIsWritable(
  objectName: unknown,
  managedBy: unknown,
  userActions: unknown,
): void {
  if (managedBy !== 'system-data') return;
  const aff = resolveCrudAffordances({ managedBy, userActions } as never);
  if (aff.create || aff.edit || aff.delete) return;
  const name = typeof objectName === 'string' && objectName.length > 0 ? objectName : '<unnamed>';
  throw new Error(
    `ObjectSchema.create('${name}'): \`managedBy: 'system-data'\` declares "platform-defined `
    + 'schema, admin/user-writable DATA", but this object\'s resolved affordances grant no '
    + 'create, edit or delete — so nothing about it is user-writable and the bucket name is '
    + 'false. Use `managedBy: \'engine-owned\'` for rows a platform service owns end to end '
    + '(written via `isSystem` / a service SYSTEM_CTX), or `append-only` for an immutable '
    + 'audit log. If the object IS user-writable, drop the `userActions` entries closing '
    + 'create/edit/delete — the `system-data` default already grants create, edit, delete and '
    + 'exportCsv, so `userActions` is for NARROWING those. The one verb it does not '
    + 'grant is CSV `import`, which is opt-in per object.',
  );
}

/**
 * [#11339] A field's `referenceVia` must name a DECLARED sibling field —
 * the type half of a polymorphic pointer pair (ADR-0052 §5; `record_id` with
 * `referenceVia: 'object_name'` on `sys_activity` is the canonical pair).
 *
 * Why here: `FieldSchema` sees one field at a time, so "the sibling exists"
 * is only checkable at the object level. A pointer whose declared sibling is
 * missing can never resolve — every seed row would fail at load time with a
 * per-row error, far from the one-line declaration mistake that caused it.
 * Refusing at `create()` puts the error where the fix is.
 *
 * Lives at `create()` — the authoring surface (ADR-0077) — beside
 * {@link assertSystemDataIsWritable}, and deliberately NOT in raw
 * `.parse()`/`.safeParse()`: metadata already at rest must keep loading; the
 * seed loader independently reports an un-addressable pointer per row.
 */
function assertReferenceViaSiblingDeclared(objectName: unknown, fields: unknown): void {
  if (fields === null || typeof fields !== 'object') return;
  const name = typeof objectName === 'string' && objectName.length > 0 ? objectName : '<unnamed>';
  const fieldMap = fields as Record<string, { referenceVia?: unknown } | undefined>;
  for (const [fieldName, fieldDef] of Object.entries(fieldMap)) {
    const via = fieldDef?.referenceVia;
    if (typeof via !== 'string') continue;
    if (via === fieldName) {
      throw new Error(
        `ObjectSchema.create('${name}'): field "${fieldName}" declares \`referenceVia: '${via}'\` — `
        + 'pointing at ITSELF. `referenceVia` names the sibling field that holds the target OBJECT '
        + "machine name (the type half of the pointer pair), e.g. `record_id` with `referenceVia: "
        + "'object_name'`; a field cannot be both halves.",
      );
    }
    if (!Object.prototype.hasOwnProperty.call(fieldMap, via)) {
      throw new Error(
        `ObjectSchema.create('${name}'): field "${fieldName}" declares \`referenceVia: '${via}'\`, but `
        + `this object declares no field named "${via}". \`referenceVia\` names the sibling field that `
        + 'holds the target object machine name per row (ADR-0052 §5 pointer pair) — declare that '
        + `sibling, or fix the spelling. Declared fields: ${Object.keys(fieldMap).join(', ')}.`,
      );
    }
  }
}

/**
 * [#9138 — commit 75b7c240a, maintainer ruling Direction 2 / ADR-0055] Under
 * `sharingModel: 'controlled_by_parent'` the builder FORCES `required: true`
 * on every `master_detail` reference that OMITS `required`, and keeps an
 * explicit `required: true` as written.
 *
 * ⚠️ Amended by ruling A of #30905 (ADR-0055 §1 as amended): an explicit
 * `required: false` on the object's ONLY `master_detail` is no longer refused
 * here (one beside another still is). It declares the OPTIONAL master
 * — a detail row may name none, and such a row is read by its owner and by
 * View All on the detail ({@link refuseControlledByParentWithoutOneMaster}
 * judges whether it is the object's one master). The text below, down to the
 * second bullet, records the rule as first landed; the force itself is
 * unchanged: an omitted `required` still means required.
 *
 * Why: a `controlled_by_parent` detail's access is *derived* from its master
 * through that reference (the `sharingModel` docblock above already states
 * "exactly one required `master_detail` field"). A non-required master
 * reference arms the worst measured failure shape: an insert may omit the
 * master FK, the row lands with a null FK, the derived read filter
 * `masterFK IN (accessible master ids)` can never match null — the row is
 * invisible to everyone — and every later by-id write answers
 * `422 MISSING_REQUIRED_FIELD`. Before commit 75b7c240a only the security
 * gate (`assertControlledByParentWrite`) closed that shape, by refusing the
 * insert at runtime, and that commit records that the declaration and the
 * enforcement disagreed. Since protocol 18 the parse refuses the declaration
 * itself: {@link refuseControlledByParentWithoutOneMaster} refuses a
 * `controlled_by_parent` object none of whose `master_detail` fields declares
 * `required: true`. The builder makes the unsafe shape impossible to NEWLY
 * declare:
 *
 * - omitted `required` → forced to `true` (the lint rule
 *   `relationship/master-detail-required` already computes exactly this fix);
 * - explicit `required: false` → refused with a located error — the author
 *   wrote a contradiction, and silently flipping an explicitly authored value
 *   would hide it (ADR-0032 "no silent failure"). ⚠️ Retired by ruling A of
 *   #30905 on the object's ONLY `master_detail`: it is the optional master
 *   now, passed to the parse as written. Beside another `master_detail` it
 *   is still refused here, with the message naming the other.
 *
 * `readonly` / `system` are not read here: the builder forces nothing about
 * them, and the parse it ends in refuses a one master carrying either
 * ({@link refuseControlledByParentWithoutOneMaster}, shape
 * `master-not-writable`), so `create()` refuses them through that one rule
 * rather than a second copy of it.
 *
 * Lives at `create()` — the authoring surface (ADR-0077) — beside
 * {@link assertSystemDataIsWritable}, and deliberately NOT in raw
 * `.parse()`/`.safeParse()`: a parse must not rewrite what it reads. The force
 * is the builder's convenience, not the rule: the RULE — exactly one required
 * `master_detail` under this sharing model, or (ADR-0055 §1 as amended,
 * #30905 ruling A) its only `master_detail` as the optional master — is judged
 * on the parse itself by {@link refuseControlledByParentWithoutOneMaster}
 * (#23100, maintainer ruling B), so a raw parse is never forced (it reads an
 * omitted `required` after its `false` default), and the security gate's
 * fallbacks this paragraph used to call "runtime tolerance" (any
 * `master_detail`, then a required `lookup`) are retired.
 *
 * Alias spellings (`isRequired` / `mandatory` / `notNull`) need no handling
 * here: `FieldSchema` is a `strictObject`, so those keys are refused at parse
 * with a rename suggestion — they can never land a `required: false` this
 * check would miss. A non-boolean `required` is left for Zod to report as the
 * real type error.
 */
function forceCbpMasterDetailRequired(
  objectName: unknown,
  sharingModel: unknown,
  fields: unknown,
): unknown {
  if (sharingModel !== 'controlled_by_parent') return fields;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return fields;
  let out: Record<string, unknown> | undefined;
  const masterDetails = Object.entries(fields as Record<string, unknown>).filter(
    ([, def]) =>
      !!def && typeof def === 'object' && !Array.isArray(def)
      && (def as Record<string, unknown>).type === 'master_detail',
  );
  for (const [fieldName, def] of masterDetails) {
    const field = def as Record<string, unknown>;
    if (field.required === true) continue;
    // [ADR-0055 §1 as amended · #30905 ruling A] An explicit `required: false`
    // on the object's ONLY `master_detail` is the optional master, kept as
    // written. Beside another `master_detail` it is still the contradiction
    // this builder refused before the ruling: that field is not the master
    // (§1 keeps one), so it is a second parent, which §1 declares a `lookup`.
    if (field.required === false) {
      if (masterDetails.length === 1) continue;
      const name = typeof objectName === 'string' && objectName.length > 0 ? objectName : '<unnamed>';
      const others = masterDetails.filter(([other]) => other !== fieldName).map(([other]) => `\`${other}\``);
      throw new Error(
        `ObjectSchema.create('${name}'): field \`${fieldName}\` declares \`required: false\` on a `
        + "`master_detail` reference under `sharingModel: 'controlled_by_parent'`, beside another "
        + `\`master_detail\` (${others.join(', ')}). Only an object's ONLY \`master_detail\` may be `
        + 'declared `required: false`, an optional master (ADR-0055 §1): beside another it names a '
        + 'second parent, and a controlled-by-parent detail derives its access from one master. '
        + 'Declare every parent other than the master as a `lookup`, or if this object is not a '
        + 'master-detail child, change its `sharingModel`.',
      );
    }
    if (field.required !== undefined) continue;
    out ??= { ...(fields as Record<string, unknown>) };
    out[fieldName] = { ...field, required: true };
  }
  return out ?? fields;
}

/**
 * [ADR-0079] Back-compat alias normalization: an object authored with the
 * deprecated `displayNameField` key still parses by mapping it onto the
 * canonical `nameField` when `nameField` is absent. `displayNameField` is
 * PRESERVED on the output (cross-repo consumers / older tests still read it).
 * Non-object inputs pass through untouched (Zod raises the real type error).
 */
function normalizeNameFieldAlias(input: unknown): unknown {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
  const obj = input as Record<string, unknown>;
  if (obj.nameField == null && typeof obj.displayNameField === 'string') {
    return { ...obj, nameField: obj.displayNameField };
  }
  return input;
}

/**
 * [ADR-0085] Parse-time alias normalization for the semantic-role renames
 * (same pattern as `normalizeNameFieldAlias`; deprecated keys are PRESERVED
 * on output for cross-repo back-compat):
 *
 * - (`compactLayout` ⇄ `highlightFields` mirrored here during the ADR-0085
 *   deprecation window; RETIRED by framework#2536 once objectui#2168 shipped.)
 * - `fieldGroups[].collapse` derived from the deprecated flags when absent:
 *   the UI-dialect `collapsible`/`collapsed` pair wins over the old
 *   `defaultExpanded` (it is what designer-authored metadata actually
 *   carries); mapping: collapsed:true → 'collapsed'; collapsible:true →
 *   'expanded'; collapsible:false → 'none'; defaultExpanded:false →
 *   'collapsed'; defaultExpanded:true → 'expanded'.
 */
function normalizeSemanticRoleAliases(input: unknown): unknown {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
  const obj = input as Record<string, unknown>;
  let out = obj;

  if (Array.isArray(obj.fieldGroups)) {
    let changed = false;
    const groups = (obj.fieldGroups as unknown[]).map((g) => {
      if (!g || typeof g !== 'object' || Array.isArray(g)) return g;
      const grp = g as Record<string, unknown>;
      if (grp.collapse != null) return g;
      let collapse: string | undefined;
      if (typeof grp.collapsible === 'boolean' || typeof grp.collapsed === 'boolean') {
        collapse = grp.collapsed === true ? 'collapsed' : grp.collapsible === true ? 'expanded' : 'none';
      } else if (typeof grp.defaultExpanded === 'boolean') {
        collapse = grp.defaultExpanded ? 'expanded' : 'collapsed';
      }
      if (collapse === undefined) return g;
      changed = true;
      return { ...grp, collapse };
    });
    if (changed) out = { ...out, fieldGroups: groups };
  }

  return out;
}

/**
 * Enhanced ObjectSchema with Factory
 */
export const ObjectSchema = lazySchema(() => {
  // Capture the ORIGINAL ZodObject parse/safeParse before `Object.assign`
  // mutates `ObjectSchemaBase` in place (assign returns the same object, so
  // overriding `.parse` on the result would otherwise recurse into itself).
  const baseParse = ObjectSchemaBase.parse.bind(ObjectSchemaBase);
  const baseSafeParse = ObjectSchemaBase.safeParse.bind(ObjectSchemaBase);
  return Object.assign(ObjectSchemaBase, {
  /**
   * [ADR-0079] Parse with deprecated-`displayNameField`→`nameField` alias
   * normalization applied first. Wraps the captured original ZodObject parse,
   * so `.shape` / `.create()`'s internal `ObjectSchemaBase.parse` keep working.
   */
  parse(data: unknown, params?: Parameters<typeof ObjectSchemaBase.parse>[1]) {
    return baseParse(normalizeSemanticRoleAliases(normalizeNameFieldAlias(data)), params);
  },
  safeParse(data: unknown, params?: Parameters<typeof ObjectSchemaBase.safeParse>[1]) {
    return baseSafeParse(normalizeSemanticRoleAliases(normalizeNameFieldAlias(data)), params);
  },
  /**
   * Type-safe factory for creating business object definitions.
   * 
   * Enhancements over raw schema:
   * - **Auto-label**: Generates `label` from `name` if not provided (snake_case → Title Case).
   * - **Validation**: Runs Zod `.parse()` to validate the config at creation time.
   * - **No silent strip** (ADR-0032 / #1535): unknown top-level keys (e.g. a
   *   typo'd `validation`, or an object-level `workflows[]`) are rejected with a
   *   precise, fixable error instead of being discarded by Zod's `.strip()`.
   *
   * @example
   * ```ts
   * const Task = ObjectSchema.create({
   *   name: 'project_task',
   *   // label auto-generated as 'Project Task'
   *   fields: {
   *     subject: { type: 'text', label: 'Subject', required: true },
   *   },
   * });
   * ```
   */
  create: <const T extends z.input<typeof ObjectSchemaBase>>(config: NoExcessObjectKeys<T>): Omit<ServiceObject, 'fields'> & Pick<T, 'fields'> => {
    // ADR-0032 "no silent failure" for schema shape (issue #1535): an unknown
    // top-level key here used to be discarded silently by Zod's `.strip()`. We
    // reject it with a located, fixable message *before* parsing so authors get
    // a build error instead of vanished metadata.
    const cfg = config as T & Record<string, unknown>;
    const knownKeys = Object.keys(ObjectSchemaBase.shape);
    const unknownKeys = Object.keys(cfg).filter((k) => !knownKeys.includes(k));
    if (unknownKeys.length > 0) {
      throw unknownKeyError(cfg.name, unknownKeys, knownKeys);
    }
    // ADR-0100: warn (non-fatally) when a `password` field is declared on a
    // generic, non-better-auth object — it is masked-on-read but plaintext at
    // rest, not hashed. `create()` is the authoring surface (ADR-0077), so the
    // steer lives here rather than in raw `.parse()`.
    warnGenericPasswordFields(cfg.name, cfg.fields, cfg.managedBy);
    // [#3355] `system-data` on an object that grants no user write is a
    // contradiction with no honest reading — refuse it here, where it is cheap
    // to fix, rather than shipping a bucket whose name lies again.
    assertSystemDataIsWritable(cfg.name, cfg.managedBy, cfg.userActions);
    // [#11339] A `referenceVia` pointer pair whose type-half sibling is not
    // declared can never resolve — refuse at the authoring seam, beside its
    // sibling assertions, rather than one error per seeded row at load time.
    assertReferenceViaSiblingDeclared(cfg.name, cfg.fields);
    // [#9138 — commit 75b7c240a, ruling Direction 2] A `controlled_by_parent` object's
    // `master_detail` reference that omits `required` is forced `required: true`;
    // an explicit `required: false` on its only `master_detail` is kept, the
    // optional master (ruling A of #30905), and refused beside another. Raw `.parse()`/`.safeParse()` do not force it — they judge the
    // object's one master instead (#23100 ruling B) — see the function's docblock.
    const forcedFields = forceCbpMasterDetailRequired(cfg.name, cfg.sharingModel, cfg.fields);
    const withDefaults = {
      ...cfg,
      ...(forcedFields === cfg.fields ? {} : { fields: forcedFields }),
      label: cfg.label ?? snakeCaseToLabel(cfg.name as string),
    };
    // [ADR-0079] `ObjectSchemaBase.parse` here is the alias-normalizing override
    // assigned just below (Object.assign mutates the base in place), so the
    // deprecated `displayNameField`→`nameField` mapping is applied for create()
    // too — no need to normalize again at this call site.
    return ObjectSchemaBase.parse(withDefaults) as Omit<ServiceObject, 'fields'> & Pick<T, 'fields'>;
  },
  });
});

export type ServiceObject = z.input<typeof ObjectSchemaBase>;
/** Post-parse shape of {@link ServiceObject} — defaults applied, transforms run (ADR-0122). */
export type ServiceObjectParsed = z.infer<typeof ObjectSchemaBase>;
export type ObjectCapabilities = z.input<typeof ObjectCapabilities>;
/** Post-parse shape of {@link ObjectCapabilities} — defaults applied, transforms run (ADR-0122). */
export type ObjectCapabilitiesParsed = z.infer<typeof ObjectCapabilities>;
export type ObjectIndex = z.input<typeof IndexSchema>;
/** Post-parse shape of {@link ObjectIndex} — defaults applied, transforms run (ADR-0122). */
export type ObjectIndexParsed = z.infer<typeof IndexSchema>;
export type TenancyConfig = z.input<typeof TenancyConfigSchema>;
export type ObjectAccessConfig = z.input<typeof ObjectAccessConfigSchema>;
/** Post-parse shape of {@link ObjectAccessConfig} — defaults applied, transforms run (ADR-0122). */
export type ObjectAccessConfigParsed = z.infer<typeof ObjectAccessConfigSchema>;
export type LifecycleClass = z.input<typeof LifecycleClassSchema>;
export type Lifecycle = z.input<typeof LifecycleSchema>;

// The CRUD affordance matrix (`CrudAffordances`, `resolveCrudAffordances`,
// `MANAGED_BY_WRITE_LOCKED_BUCKETS`) is declared in the zod-free
// `./crud-affordances` and re-exported here, so a browser's first load can
// read it from `@objectstack/spec/browser-safe` without this schema graph
// (#40029).
export { MANAGED_BY_WRITE_LOCKED_BUCKETS, resolveCrudAffordances } from './crud-affordances';
export type { CrudAffordances, RowCrudPredicates } from './crud-affordances';

// =================================================================
// Object Ownership Model
// =================================================================

/**
 * How a contribution relates to the object it targets — the registry's
 * CONTRIBUTOR-kind vocabulary.
 * 
 * - `own`: This package is the original author/owner of the object.
 *   Only one package may own a given object name. The owner defines
 *   the base schema (table name, primary key, core fields).
 * 
 * - `overlay`: [ADR-0029 D9.1] A TENANT customization layer over the owner's
 *   definition, hydrated from a `sys_metadata` row. It REPLACES the base layer
 *   at resolution time (`base = overlay ?? own`) while owning nothing — no
 *   namespace claim, no package membership, no table — so the single-owner
 *   invariant keeps counting exactly one `own` per object name with no
 *   exemption clause.
 * 
 * - `extend`: This package adds fields, views, or actions to an
 *   existing object owned by another package. Multiple packages
 *   may extend the same object. Extensions are merged at boot time.
 * 
 * ## LOADER-FACING, NEVER AUTHOR-FACING
 * 
 * No author ever writes one of these values. A package author declares
 * `objectExtensions: [{ extend: '…' }]` and the LOADER picks `extend`; the
 * package loader picks `own`; ADR-0029 D9.1 binds `overlay` to the two
 * `sys_metadata` hydration seams and to nothing else. This enum is the shared
 * vocabulary those loaders name their choice with — not an authoring surface —
 * and D9.1 binds it to stay that way, because a new kind that no hand-written
 * or AI-written metadata can reach for adds no way to get metadata wrong.
 * 
 * NOTE: this is the package-CONTRIBUTION kind, DISTINCT from the RECORD
 * -ownership model (`user` | `org` | `none`) that lives on the object schema's
 * own `ownership` property — do not conflate the two despite the shared word.
 * 
 * Follows Salesforce/ServiceNow patterns:
 *   object name = database table name, globally unique, no namespace prefix.
 */
export const ObjectOwnershipEnum = z.enum(['own', 'extend', 'overlay']);
export type ObjectOwnership = z.input<typeof ObjectOwnershipEnum>;

// =================================================================
// Per-field display patch (ADR-0146 D10, second rule)
// =================================================================

/** The members of a key list, each in backticks, joined for a sentence. */
function backtickList(keys: readonly string[]): string {
  return keys.map((key) => `\`${key}\``).join(', ');
}

/**
 * The prescription a refused key on a field patch carries — one sentence of
 * D6, with the admitted keys READ FROM {@link BASE_FIELD_DISPLAY_WHITELIST}
 * rather than written here, so a widened whitelist widens the sentence too.
 */
function fieldPatchStructuralPrescription(): string {
  return (
    'A field patch changes display properties only: ' +
    `${backtickList(BASE_FIELD_DISPLAY_WHITELIST.field)} on the field, and ` +
    `${backtickList(BASE_FIELD_DISPLAY_WHITELIST.option)} on an option under \`options\` ` +
    '(`BASE_FIELD_DISPLAY_WHITELIST`). The type, requiredness, uniqueness, reference target, default, ' +
    'formula, option membership and every other property of a base field stay the vendor\'s (ADR-0146 D6), ' +
    'so the vendor\'s next version still applies. To hide the field, use views and permissions; for a field ' +
    'that behaves differently, declare your own `__c` field in `fields`.'
  );
}

/**
 * The value schema of every whitelisted key, taken BY KEY from the shape that
 * declares it (`FieldSchema`, or one entry of a field's `options`) and made
 * optional — a patch names only what it changes.
 *
 * Throws at construction when the whitelist names a key the source shape no
 * longer declares: a patch slot that silently lost a member would accept less
 * than the whitelist promises. `field-customization.test.ts` pins the same
 * membership from the constant's side.
 */
function whitelistedPatchShape(
  source: z.ZodRawShape,
  keys: readonly string[],
  sourceName: string,
): Record<string, z.ZodOptional<z.ZodTypeAny>> {
  const shape: Record<string, z.ZodOptional<z.ZodTypeAny>> = {};
  for (const key of keys) {
    const declared = source[key] as z.ZodTypeAny | undefined;
    if (!declared) {
      throw new Error(
        `BASE_FIELD_DISPLAY_WHITELIST names \`${key}\`, which ${sourceName} does not declare — ` +
        'the field patch slot cannot carry it.',
      );
    }
    shape[key] = declared.optional();
  }
  return shape;
}

/**
 * The keys of `source` a patch refuses: everything the shape declares that the
 * whitelist does not admit, minus the keys the patch answers some other way.
 * Derived, never listed — a key the vendor's schema grows is refused with the
 * D6 prescription the day it lands.
 */
function structuralKeysOf(
  source: z.ZodRawShape,
  admitted: readonly string[],
  answeredElsewhere: readonly string[],
): string[] {
  return Object.keys(source).filter((key) => !admitted.includes(key) && !answeredElsewhere.includes(key));
}

/**
 * The rows of the source shape's rename table whose TARGET the whitelist
 * admits — the table itself read from `field-key-aliases.ts`, the one copy
 * `FieldSchema` and `SelectOptionSchema` read too. Derived by filter, never
 * listed, so `helpText` on a patch is answered with the rename onto
 * `inlineHelpText` exactly as on the field it patches, and a rename either
 * table gains reaches the patch the day it lands. A row whose target the patch
 * refuses (`isRequired` → `required`) is left out: an alias may only name a
 * key the shape accepts.
 */
function whitelistedAliases(
  aliases: Readonly<Record<string, string>>,
  admitted: readonly string[],
): Record<string, string> {
  return Object.fromEntries(Object.entries(aliases).filter(([, target]) => admitted.includes(target)));
}

/** The closed shape of one option patch: {@link BASE_FIELD_DISPLAY_WHITELIST}`.option`'s keys. */
type FieldOptionDisplayPatchShape = {
  [K in BaseFieldOptionDisplayProperty]: z.ZodOptional<(typeof SelectOptionSchema)['shape'][K]>;
};

/**
 * One entry of a field patch's `options` map: the display properties of ONE
 * base option, the option addressed by its stored `value` (the map key).
 */
const FieldOptionDisplayPatchSchema = lazySchema(() => {
  const optionShape = SelectOptionSchema.shape as z.ZodRawShape;
  const admitted = BASE_FIELD_DISPLAY_WHITELIST.option;
  return strictObject({
    surface: 'this option patch',
    history:
      'An option patch changes the display text of one vendor option; a key outside the whitelist ' +
      'has nowhere to go, and dropping it would accept a change that is never made.',
    aliases: whitelistedAliases(SELECT_OPTION_ALIASES, admitted),
    guidance: {
      value:
        'An option is addressed by its stored value — the key it sits under in `options` — and that value ' +
        'stays the vendor\'s (ADR-0146 D6): stored rows hold it, so an extension cannot rename it. Patch ' +
        `the option's ${backtickList(admitted)} only.`,
    },
    guidanceSets: [{
      name: 'STRUCTURAL_OPTION_KEYS',
      keys: structuralKeysOf(optionShape, admitted, ['value']),
      prescription: fieldPatchStructuralPrescription(),
    }],
  }, whitelistedPatchShape(optionShape, admitted, 'a select option') as unknown as FieldOptionDisplayPatchShape);
});

/** The closed shape of one field patch: {@link BASE_FIELD_DISPLAY_WHITELIST}`.field`'s keys, plus `options`. */
type FieldDisplayPatchShape = {
  [K in BaseFieldDisplayProperty]: z.ZodOptional<(typeof FieldSchema)['shape'][K]>;
} & {
  options: z.ZodOptional<z.ZodRecord<(typeof SelectOptionSchema)['shape']['value'], typeof FieldOptionDisplayPatchSchema>>;
};

/**
 * The patch of ONE base field: the display properties
 * {@link BASE_FIELD_DISPLAY_WHITELIST} admits, plus `options`, a map from an
 * option's stored `value` to that option's patch.
 *
 * Both key sets are DERIVED from the constant — widening the whitelist widens
 * this shape, and `field-patches-derived.test.ts` proves it — and every other
 * `FieldSchema` key is refused by name with the D6 prescription.
 */
const FieldDisplayPatchSchema = lazySchema(() => {
  const fieldShape = FieldSchema.shape as z.ZodRawShape;
  const optionShape = SelectOptionSchema.shape;
  const admitted = BASE_FIELD_DISPLAY_WHITELIST.field;
  return strictObject({
    surface: 'this field patch',
    history:
      'A field patch changes the display properties of one vendor field; a key outside the whitelist ' +
      'has nowhere to go, and dropping it would accept a change that is never made.',
    aliases: whitelistedAliases(fieldSchemaAliases(), admitted),
    guidanceSets: [{
      name: 'STRUCTURAL_FIELD_KEYS',
      keys: structuralKeysOf(fieldShape, admitted, ['options']),
      prescription: fieldPatchStructuralPrescription(),
    }],
  }, {
    ...whitelistedPatchShape(fieldShape, admitted, 'FieldSchema'),
    // The key is an option's stored `value`, judged by the very schema that
    // declares it (`SelectOptionSchema.shape.value`), so a key no option can
    // carry — a label such as `Tech Sector` — is refused rather than accepted
    // as a patch that can never land. `__proto__` never reaches a key schema
    // (zod skips it), so the raw input is guarded as `ObjectSchema.fields` is.
    options: refuseRecordProtoKey(z.record(optionShape.value as (typeof SelectOptionSchema)['shape']['value'], FieldOptionDisplayPatchSchema, {
      error: (issue) => {
        if (issue.code === 'invalid_type' && Array.isArray(issue.input)) {
          return 'A field patch\'s `options` is a map keyed by each option\'s stored value — ' +
            '`options: { technology: { label: \'Tech\' } }` — not the field\'s option list: which options ' +
            'exist stays the vendor\'s (ADR-0146 D6).';
        }
        if (issue.code === 'invalid_key') {
          return `\`${String(issue.input)}\` cannot be an option's stored value, so no option sits under it: ` +
            'a field patch\'s `options` is keyed by each option\'s `value` (a lowercase identifier such as ' +
            '`technology`), never by its label.';
        }
        return undefined;
      },
    }), 'options').optional().describe(
      'Display patches of the base field\'s options, keyed by each option\'s stored `value` (which stays ' +
      'the vendor\'s); each entry takes the option display keys of BASE_FIELD_DISPLAY_WHITELIST.',
    ),
  } as unknown as FieldDisplayPatchShape);
});

/**
 * Refuse a `fieldPatches` key spelled as a customer extension field.
 *
 * A name ending in `__c` is the customer's own field (ADR-0146 D10, first
 * rule), declared whole in `fields`; there is no vendor field under it to
 * patch. Located at the key (`fieldPatches.region__c`). Judged on the
 * extension's root refinement, where `ObjectExtensionSchema` already carries
 * one, so the published JSON Schema gains no dropped-refinement site.
 */
function refuseExtensionFieldPatchKeys(fieldPatches: unknown, ctx: z.RefinementCtx): void {
  if (!fieldPatches || typeof fieldPatches !== 'object') return;
  for (const name of Object.keys(fieldPatches)) {
    if (!isExtensionFieldName(name)) continue;
    ctx.addIssue({
      code: 'custom',
      path: ['fieldPatches', name],
      message:
        `\`${name}\` is spelled as an extension field (\`__c\`), so there is no vendor field to patch: ` +
        'declare it in `fields`; it is your own field, and its label and help text are yours to set there.',
    });
  }
}

/**
 * Refuse a field one extension both replaces in `fields` and patches in
 * `fieldPatches` (ADR-0146 D10).
 *
 * The two are opposite answers to one question. `fields` takes the vendor's
 * field over whole (its type, options and rules become the extension's, and
 * the vendor's next version no longer reaches it); a patch exists so the
 * vendor's field stays the vendor's. Written together, the merge lands the
 * patch on the replacement and the author gets neither. Located at the patch
 * (`fieldPatches.industry`). A `__c` key is left to
 * {@link refuseExtensionFieldPatchKeys}, whose prescription already names
 * `fields` as its home.
 */
function refuseFieldPatchOfReplacedField(fields: unknown, fieldPatches: unknown, ctx: z.RefinementCtx): void {
  if (!fields || typeof fields !== 'object' || !fieldPatches || typeof fieldPatches !== 'object') return;
  for (const name of Object.keys(fieldPatches)) {
    if (isExtensionFieldName(name) || !Object.prototype.hasOwnProperty.call(fields, name)) continue;
    ctx.addIssue({
      code: 'custom',
      path: ['fieldPatches', name],
      message:
        `\`${name}\` is both replaced in \`fields\` and patched in \`fieldPatches\`: patch the vendor's ` +
        'field or declare your own, not both. Keep the patch to change its display only (the vendor\'s type, ' +
        'values and upgrades still apply), or keep the `fields` entry to take the field over and set its ' +
        'display properties there.',
    });
  }
}

/** [ADR-0146 D10] The `fieldPatches` description, its member list read from {@link BASE_FIELD_DISPLAY_WHITELIST}. */
function fieldPatchesDescription(): string {
  return (
    'Display patches of the target object\'s own fields, keyed by field name (lowercase snake_case, the ' +
    'key grammar of an object\'s `fields`): change a vendor field\'s ' +
    `display properties (BASE_FIELD_DISPLAY_WHITELIST: ${backtickList(BASE_FIELD_DISPLAY_WHITELIST.field)} ` +
    `on the field, ${backtickList(BASE_FIELD_DISPLAY_WHITELIST.option)} on an option under \`options\`, ` +
    'keyed by its stored value) without taking the field over, so its type, values and rules stay the ' +
    'vendor\'s and its upgrades still apply (ADR-0146 D10). Applied by the registry merge ' +
    '(`mergeObjectDefinitions`) after the additive merges, on every object read: a tenant\'s own text keeps ' +
    'winning, and between two extensions the higher `priority` wins. A patch naming a field or option value ' +
    'the target does not have is refused at install and by `os validate`; a field the same extension ' +
    'replaces in `fields` is refused here. An option of a field bound to a shared `picklist` is never ' +
    'patchable: its labels are the picklist\'s, so only a field declaring its own `options` takes an option ' +
    'patch. Example: `fieldPatches: { industry: { label: \'Sector\', inlineHelpText: \'The market the ' +
    'account sells into\' }, type: { options: { customer: { label: \'Client\' } } } }`.'
  );
}

// =================================================================
// Extension placement (#35901, epic #35896)
// =================================================================

/**
 * [#35901] Place ONE field this extension adds (a key of its own `fields`)
 * into a field group of the extended object, after or before another member
 * of that group. The group may be the target's own (`basic`) or one this
 * extension adds with a group placement.
 */
export const ObjectExtensionFieldPlacementSchema = lazySchema(() => strictObject({
  surface: 'this field placement',
  history:
    'A placement key nobody reads would be dropped silently: the field would still arrive, at the end of ' +
    'its group, and the author would believe the position they wrote had been applied.',
  aliases: { name: 'field', fieldName: 'field', section: 'group', fieldGroup: 'group', below: 'after', above: 'before' },
}, {
  field: FieldNameKeySchema.describe('A field this extension adds: a key of its own `fields`. An extension places only what it brings.'),
  group: z.string().regex(FIELD_GROUP_KEY_PATTERN, {
    message: 'A field placement\'s group is a field group key of the extended object (snake_case, e.g. "basic")',
  }).describe('The field group it joins: a group key of the extended object, or of a group this extension adds.'),
  after: FieldNameKeySchema.optional().describe('Place it right after this member of the group (any field of the group, whoever declares it).'),
  before: FieldNameKeySchema.optional().describe('Place it right before this member of the group. Write `after` or `before`, not both.'),
}));

/**
 * [#35901] Add ONE field group of this extension's own to the extended
 * object, after or before one of its groups. The group is a whole
 * {@link ObjectFieldGroupSchema}: its `fields` may name only fields this
 * extension adds, and its `relatedList` only a child list this extension's
 * package brings (judged where the package's objects are known).
 */
export const ObjectExtensionGroupPlacementSchema = lazySchema(() => strictObject({
  surface: 'this group placement',
  history:
    'A placement key nobody reads would be dropped silently: the group would still arrive, last, and the ' +
    'author would believe the position they wrote had been applied.',
  aliases: { fieldGroup: 'group', section: 'group', below: 'after', above: 'before' },
}, {
  group: ObjectFieldGroupSchema.describe('The field group this extension adds (key, label, and optionally fields or relatedList).'),
  after: z.string().regex(FIELD_GROUP_KEY_PATTERN).optional().describe('Place it right after this group of the extended object (a group key).'),
  before: z.string().regex(FIELD_GROUP_KEY_PATTERN).optional().describe('Place it right before this group. Write `after` or `before`, not both.'),
}));

/**
 * [#35901] Place ONE child list this extension's package brings (a child
 * object of the package that points at the extended object, or
 * `object.field` for one of its relationships; #41412: also `child.field`
 * where this package's own extension of another package's child adds that
 * lookup) among the extended object's record-page tabs, after or before one
 * of them, with that list's own title and columns as a `relatedLists` entry
 * carries them. Where the extended object names the list itself, by the same
 * name, its entry's own position, label and columns win, and a key it leaves
 * out comes from here (#41412); an entry that only covers it (the bare child
 * for `child.field`, or one relationship for the bare child) keeps its
 * position and display, and this label, these columns and this `recordLink`
 * are not applied;
 * where it declares no `relatedLists`, none of it applies.
 */
export const ObjectExtensionListPlacementSchema = lazySchema(() => strictObject({
  surface: 'this list placement',
  history:
    'A placement key nobody reads would be dropped silently: the list would still show, in the automatic ' +
    'order, and the author would believe the position they wrote had been applied.',
  aliases: { name: 'list', object: 'list', relationship: 'list', title: 'label', fields: 'columns', below: 'after', above: 'before' },
}, {
  list: z.string().regex(RELATED_LIST_ENTRY_PATTERN, { error: relatedListNameError(RELATED_LIST_ENTRY_NAME_MESSAGE) })
    .regex(RELATED_LIST_OBJECT_ENTRY_NAME_PATTERN, {
      message:
        `${RECORD_PAGE_BUILTIN_TABS.map((n) => `'${n}'`).join(', ')} are the record page's built-in tabs, placed by ` +
        'the extended object itself: a list placement names a child list this package brings.',
    })
    .describe('The child list this package brings: a child object of this package that points at the extended object, or object.field for one of its relationships, or for a lookup this package\'s own extension of another package\'s child adds.'),
  after: z.string().regex(RELATED_LIST_ENTRY_PATTERN, { error: relatedListNameError(RELATED_LIST_ENTRY_NAME_MESSAGE) }).optional()
    .describe('Place it right after this tab: a relatedLists entry name of the extended object (a child object, object.field, or a built-in tab).'),
  before: z.string().regex(RELATED_LIST_ENTRY_PATTERN, { error: relatedListNameError(RELATED_LIST_ENTRY_NAME_MESSAGE) }).optional()
    .describe('Place it right before this tab. Write `after` or `before`, not both.'),
  label: z.string().min(1).optional().describe("This list's title on the record page, as a relatedLists entry's label. Where the extended object's relatedLists names the list itself, by the same name, its entry's own label wins; an entry that only covers it (the bare child for child.field, or one relationship for the bare child) keeps its own display and this label is not applied."),
  columns: z.array(z.string().min(1)).min(1).optional()
    .describe("This list's columns, as field names of the child object, as a relatedLists entry's columns. Where the extended object's relatedLists names the list itself, by the same name, its entry's own columns win; an entry that only covers it (the bare child for child.field, or one relationship for the bare child) keeps its own display and these columns are not applied."),
  recordLink: RelatedListRecordLinkSchema.optional()
    .describe(`As a relatedLists entry's recordLink. ${RELATED_LIST_RECORD_LINK_DESCRIPTION} Applied under the same rule as this placement's label and columns: the extended object's own entry of the same name wins, and takes this one where it writes none.`),
}));

/**
 * [#35901] One `place` entry of an object extension: a field, a group or a
 * child list this extension brings, and where it goes. Told apart by its
 * subject key: `field`, `list`, or `group` (an object).
 */
export const ObjectExtensionPlacementSchema = lazySchema(() => z.union([
  ObjectExtensionFieldPlacementSchema,
  ObjectExtensionListPlacementSchema,
  ObjectExtensionGroupPlacementSchema,
]));
/** A field placement as an author writes it. */
export type ObjectExtensionFieldPlacement = z.input<typeof ObjectExtensionFieldPlacementSchema>;
/** A group placement as an author writes it. */
export type ObjectExtensionGroupPlacement = z.input<typeof ObjectExtensionGroupPlacementSchema>;
/** A group placement after parse (its group carries `ObjectFieldGroupSchema`'s parsed shape). */
export type ObjectExtensionGroupPlacementParsed = z.infer<typeof ObjectExtensionGroupPlacementSchema>;
/** A list placement as an author writes it. */
export type ObjectExtensionListPlacement = z.input<typeof ObjectExtensionListPlacementSchema>;
/** One `place` entry as an author writes it. */
export type ObjectExtensionPlacement = z.input<typeof ObjectExtensionPlacementSchema>;
/** One `place` entry after parse. */
export type ObjectExtensionPlacementParsed = z.infer<typeof ObjectExtensionPlacementSchema>;

/** A plain (non-array) object, as a placement entry or a field map is read before the root refinement. */
function isPlacementRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * [#35901] The `place` description: what each entry form says, where an item
 * lands when its anchor is missing, how several items at one anchor order,
 * what applies when the extended object declares no arrangement of its own,
 * and the one rule that an extension arranges only what it brings.
 */
function objectExtensionPlaceDescription(): string {
  return (
    'Where the fields, groups and child lists this extension brings go on the extended object. Each entry ' +
    'is one of: `{ field, group, after | before }` — a field of this extension\'s own `fields`, into a field ' +
    'group (the extended object\'s, or one this extension adds), right after or before a member of that group; ' +
    '`{ group: { key, label, … }, after | before }` — a field group of this extension\'s own (its `fields` may ' +
    'name only fields this extension adds, its `relatedList` only a child list of this package), right after ' +
    'or before a group of the extended object; `{ list, after | before, label?, columns? }` — a child list of ' +
    'this package (a child object of the same package that points at the extended object, or object.field; ' +
    'also child.field where this package\'s own extension of another package\'s child adds that lookup), ' +
    'right after or before a tab of the extended object (a relatedLists entry name, a built-in tab included), ' +
    'with that tab\'s own title and columns (each column a field of the child, judged as a relatedLists ' +
    'entry\'s columns are; where the extended object\'s `relatedLists` names the list itself, by the same name, its own position, ' +
    'label and columns win, and a `label` or `columns` its entry leaves out comes from this entry; an entry that ' +
    'only covers it, the bare child for child.field or one relationship for the bare child, keeps its position ' +
    'and display, and this entry\'s `label` and `columns` are not applied). Write `after` or `before`, or neither for the end. An anchor may be an item another ' +
    'placement brings, whatever order the two are written or registered in. An anchor nobody has puts the ' +
    'item at the end of its group, of the groups, or of the tabs (before the approvals ' +
    'and activity-stream tabs). Where the extended object\'s `relatedLists` holds the bare entry "*" (the ' +
    'remaining lists), a list placed with neither anchor, or at an anchor nobody has, goes right before "*", ' +
    'first among the remaining lists, instead of at the end of the tabs; an anchor that is a list drawn only ' +
    'through "*" is one nobody has. A group that does not exist puts the field among the ungrouped fields. Nothing ' +
    'is dropped. Several items at one anchor follow ascending `priority`, then package name, so every build ' +
    'gives the same order. Placement arranges what the extended object declares: list placements apply when it ' +
    'declares `relatedLists`, group and field placements when it declares `fieldGroups`. Where it declares ' +
    'none, its automatic arrangement stays as it is and the item still shows there: the list in the automatic ' +
    'tab order, with this entry\'s `label` and `columns` not applied either (both apply, with the position, ' +
    'once the extended object declares `relatedLists`: `["*"]` keeps every other list in the automatic order ' +
    'and places this one first among them), and the field ' +
    'among the fields in declaration order, its `after` / `before` not applied. The boot log names each ' +
    'placement that did not apply, with the object and the package; `os validate` names it too when the ' +
    'extended object is in the same stack. A child list another package brings shows even when the extended object\'s `relatedLists` ' +
    'does not name it: placed, at its place; unplaced, at "*" when that list holds it, else at the end of the ' +
    'tabs. An extension places only its own ' +
    'items: a field outside its own `fields` is refused here; a field the extended object declares (an owner ' +
    'field this extension redeclares for its display is still the owner\'s), a group key the extended object ' +
    'declares, and a list (or a group\'s `relatedList`) that is not a child object of its package (nor, for a ' +
    'list, child.field for a lookup its own extension adds) are refused ' +
    'at `defineStack` where the objects are known; the merge skips each of them too, with a warning naming ' +
    'whose item it is. A ' +
    'group key another package\'s extension already adds is not refused: the merge adds it once and names the ' +
    'second. Applied ' +
    'once, by the registry merge, so the record page, the forms and App Studio show one arrangement; uninstalling ' +
    'the package removes its items and leaves the extended object\'s own order as it was. Example: ' +
    '`place: [{ field: \'tax_id\', group: \'basic\', after: \'industry\' }, { list: \'contract\', after: ' +
    '\'opportunity\', columns: [\'name\', \'amount\'] }]`.'
  );
}

/**
 * [#35901] Refuse a placement this extension may not write, located at the
 * entry: one naming a field outside the extension's own `fields` (an
 * extension places only what it brings; a field of the extended object or of
 * another package's extension is its owner's to arrange), a group whose
 * `fields` names such a field, an entry writing both `after` and `before`, an
 * item placed twice (a field by two entries, or by an entry and its group's
 * `fields`), an item anchored at itself, and a field whose own `group` names
 * another group than its placement (two answers to one question, the rule the
 * object parse holds for a group's `fields`).
 *
 * Shape only: whether a group key is already the extended object's, and
 * whether a list is a child of this package, are judged where the other
 * objects are known (`defineStack`; the registry merge for every door).
 * Judged on the extension's root refinement, where `ObjectExtensionSchema`
 * already carries one, so the published JSON Schema gains no
 * dropped-refinement site.
 */
function refuseForeignPlacements(fields: unknown, place: unknown, ctx: z.RefinementCtx): void {
  if (!Array.isArray(place)) return;
  const own = isPlacementRecord(fields) ? fields : {};
  const isOwn = (name: string): boolean => Object.prototype.hasOwnProperty.call(own, name);
  const placedField = new Set<string>();
  const placedGroup = new Set<string>();
  const placedList = new Set<string>();
  const foreignField = (name: string): string =>
    `\`${name}\` is not a field this extension adds, so it cannot place it: an extension places only what it ` +
    'brings (a key of its own `fields`). A field of the extended object, or of another package\'s extension, is ' +
    'arranged by its owner. Add the field to this extension\'s `fields`, or remove the placement.';
  const twice = (what: string): string =>
    `${what} is placed twice: place each item this extension brings once.`;
  place.forEach((entry: unknown, i: number) => {
    if (!isPlacementRecord(entry)) return;
    if (entry.after !== undefined && entry.before !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['place', i, 'before'],
        message: 'A placement writes `after` or `before`, not both: name the one item it sits next to.',
      });
    }
    const anchoredAtItself = (name: string): boolean => entry.after === name || entry.before === name;
    if (typeof entry.field === 'string') {
      const name = entry.field;
      if (!isOwn(name)) {
        ctx.addIssue({ code: 'custom', path: ['place', i, 'field'], message: foreignField(name) });
        return;
      }
      if (placedField.has(name)) {
        ctx.addIssue({ code: 'custom', path: ['place', i, 'field'], message: twice(`Field \`${name}\``) });
      }
      placedField.add(name);
      if (anchoredAtItself(name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['place', i, entry.after === name ? 'after' : 'before'],
          message: `Field \`${name}\` is placed next to itself: name another member of the group, or leave the anchor out for the end.`,
        });
      }
      const declared = own[name];
      const ownGroup = isPlacementRecord(declared) && typeof declared.group === 'string' ? declared.group : undefined;
      if (ownGroup !== undefined && typeof entry.group === 'string' && ownGroup !== entry.group) {
        ctx.addIssue({
          code: 'custom',
          path: ['place', i, 'group'],
          message:
            `Field \`${name}\` declares \`group: '${ownGroup}'\` and this placement puts it in \`${entry.group}\`: ` +
            'write its group once, in the placement, and drop the field\'s own `group`.',
        });
      }
      return;
    }
    if (typeof entry.list === 'string') {
      const name = entry.list;
      if (placedList.has(name)) {
        ctx.addIssue({ code: 'custom', path: ['place', i, 'list'], message: twice(`List \`${name}\``) });
      }
      placedList.add(name);
      if (anchoredAtItself(name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['place', i, entry.after === name ? 'after' : 'before'],
          message: `List \`${name}\` is placed next to itself: name another tab, or leave the anchor out for the end.`,
        });
      }
      return;
    }
    if (isPlacementRecord(entry.group)) {
      const key = typeof entry.group.key === 'string' ? entry.group.key : undefined;
      if (key !== undefined) {
        if (placedGroup.has(key)) {
          ctx.addIssue({ code: 'custom', path: ['place', i, 'group', 'key'], message: twice(`Group \`${key}\``) });
        }
        placedGroup.add(key);
        if (anchoredAtItself(key)) {
          ctx.addIssue({
            code: 'custom',
            path: ['place', i, entry.after === key ? 'after' : 'before'],
            message: `Group \`${key}\` is placed next to itself: name another group, or leave the anchor out for the end.`,
          });
        }
      }
      const members = Array.isArray(entry.group.fields) ? entry.group.fields : [];
      members.forEach((member: unknown, j: number) => {
        if (typeof member !== 'string') return;
        if (!isOwn(member)) {
          ctx.addIssue({ code: 'custom', path: ['place', i, 'group', 'fields', j], message: foreignField(member) });
          return;
        }
        if (placedField.has(member)) {
          ctx.addIssue({ code: 'custom', path: ['place', i, 'group', 'fields', j], message: twice(`Field \`${member}\``) });
        }
        placedField.add(member);
      });
    }
  });
}

// =================================================================
// The paired `.custom` package's arrangement (ADR-0146 D10)
// =================================================================

/**
 * [ADR-0146 D10] The OBJECT form of one entry of the paired `.custom`
 * package's `ObjectExtensionSchema.relatedLists`: an object's own entry
 * ({@link RelatedListEntryObjectSchema}: `list`, `label`, `columns`, `recordLink`) plus
 * `hidden`. The environment's tab list shows a tab it does not name (after
 * the listed ones), so hiding one is written: `{ list: 'task', hidden: true }`.
 * `hidden` is accepted here and nowhere else: an object's own `relatedLists`
 * refuses it by name.
 */
export const ObjectExtensionRelatedListEntryObjectSchema = lazySchema(() => strictObject({
  surface: 'this relatedLists entry of an object extension',
  history:
    'An unknown key here would be dropped silently: the tab would still draw, as the arrangement before this ' +
    'one had it, so the author would believe the setting they wrote had been applied.',
  aliases: {
    name: 'list',
    object: 'list',
    objectName: 'list',
    relationship: 'list',
    title: 'label',
    fields: 'columns',
    hide: 'hidden',
  },
  guidance: {
    filter:
      '`filter` is not a relatedLists entry key: a related list\'s scope is the child FK\'s `relatedListFilter`.',
    sort:
      '`sort` is not a relatedLists entry key: a related list orders its rows the way the child object\'s default list view sorts.',
    visible:
      '`visible` is not a relatedLists entry key: a listed tab is shown. Write `hidden: true` to hide it.',
  },
}, {
  ...RelatedListEntryObjectSchema.shape,
  hidden: z.boolean().optional()
    .describe("true = this list's tab is not shown on the record page (and a reader's own arrangement cannot bring it back); absent or false = shown at this entry's position. The one way the paired `.custom` arrangement hides a tab: a tab it does not name still shows, after the listed ones. A built-in tab is written only as its bare name and is not hidden here."),
}));

/**
 * [ADR-0146 D10] One entry of the paired `.custom` package's
 * `ObjectExtensionSchema.relatedLists`: the bare name (a child object,
 * `object.field`, or a built-in tab), or
 * {@link ObjectExtensionRelatedListEntryObjectSchema}'s object form.
 */
export const ObjectExtensionRelatedListEntrySchema = lazySchema(() => z.union([
  z.string().regex(RELATED_LIST_ENTRY_PATTERN, { error: relatedListNameError(RELATED_LIST_ENTRY_NAME_MESSAGE) }),
  ObjectExtensionRelatedListEntryObjectSchema,
]));
/** One entry of the paired `.custom` package's `relatedLists`, as an author writes it. */
export type ObjectExtensionRelatedListEntry = z.input<typeof ObjectExtensionRelatedListEntrySchema>;
/** One entry of the paired `.custom` package's `relatedLists`, after parse. */
export type ObjectExtensionRelatedListEntryParsed = z.infer<typeof ObjectExtensionRelatedListEntrySchema>;

/**
 * [ADR-0146 D10] A `.custom` arrangement's group keys are unique, as an
 * object's are. Judged here, in the extension's own refinement, and not as a
 * `.refine()` on the `fieldGroups` array: that would be a new position at
 * which a rule reaches the runtime and not the published JSON Schema
 * (`dropped-refinements.baseline.json`), where this refinement is already
 * one recorded position for the whole extension.
 */
function refuseDuplicateExtensionFieldGroupKeys(fieldGroups: unknown, ctx: z.RefinementCtx): void {
  if (!Array.isArray(fieldGroups)) return;
  const keys = fieldGroups.map((group) => (group as { key?: unknown } | null | undefined)?.key);
  if (new Set(keys).size === keys.length) return;
  ctx.addIssue({
    code: 'custom',
    path: ['fieldGroups'],
    message: 'fieldGroups[].key must be unique within an object extension',
  });
}

/**
 * [ADR-0146 D10] Refuse a `.custom` tab list that says two things about one
 * list: an entry that shows a list another entry hides. The hiding entry
 * hides every list it names (a bare child name, all of that child's lists),
 * so a shown entry naming the same list, or one relationship of a child the
 * list hides whole, would draw nothing. Located at the later of the two.
 * `'task'` shown beside `{ list: 'task.account', hidden: true }` is not a
 * contradiction: every list of the child shows but the one hidden.
 *
 * Judged on the extension's root refinement, where `ObjectExtensionSchema`
 * already carries one, so the published JSON Schema gains no
 * dropped-refinement site.
 */
function refuseContradictoryRelatedListEntries(relatedLists: unknown, ctx: z.RefinementCtx): void {
  if (!Array.isArray(relatedLists)) return;
  const entries = relatedLists.map((entry: unknown, index: number) => ({
    index,
    name: relatedListEntryName(entry),
    hidden: relatedListEntryHidden(entry),
  })).filter((entry): entry is { index: number; name: string; hidden: boolean } => entry.name !== undefined);
  for (const shown of entries) {
    if (shown.hidden) continue;
    const hiding = entries.find((entry) => entry.hidden && relatedListNameCovers(entry.name, shown.name));
    if (hiding === undefined) continue;
    const at = Math.max(shown.index, hiding.index);
    ctx.addIssue({
      code: 'custom',
      path: at === shown.index ? ['relatedLists', at] : ['relatedLists', at, 'hidden'],
      message:
        `List '${shown.name}' is listed (relatedLists[${shown.index}]) and hidden ` +
        `(relatedLists[${hiding.index}]${hiding.name === shown.name ? '' : `, which hides every list of '${hiding.name}'`}): ` +
        'a hidden list is not shown wherever it is listed. Keep one of the two entries.',
    });
  }
}

/**
 * [ADR-0146 D10] Refuse a `place` entry beside the arrangement key that
 * replaces it, in one extension: `fieldGroups` is the whole field
 * arrangement, so a `{ field }` or `{ group }` placement written beside it
 * would be applied and then replaced; `relatedLists` is the whole tab list,
 * so a `{ list }` placement beside it would be. Located at the entry, naming
 * where the item is written instead. An extension that writes only one of
 * the two keys keeps the placements of the other kind.
 */
function refusePlacementsTheArrangementReplaces(
  extension: { place?: unknown; fieldGroups?: unknown; relatedLists?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (!Array.isArray(extension.place)) return;
  const groupsWritten = Array.isArray(extension.fieldGroups);
  const tabsWritten = Array.isArray(extension.relatedLists);
  if (!groupsWritten && !tabsWritten) return;
  extension.place.forEach((entry: unknown, index: number) => {
    if (entry === null || typeof entry !== 'object') return;
    const { field, group, list } = entry as { field?: unknown; group?: unknown; list?: unknown };
    if (groupsWritten && typeof field === 'string') {
      ctx.addIssue({
        code: 'custom',
        path: ['place', index],
        message:
          `This extension writes \`fieldGroups\`, the whole field arrangement, so the placement of the field ` +
          `'${field}' would be replaced by it. List '${field}' in a group's \`fields\` there and remove this entry.`,
      });
    } else if (groupsWritten && group !== null && typeof group === 'object') {
      const key = (group as { key?: unknown }).key;
      ctx.addIssue({
        code: 'custom',
        path: ['place', index],
        message:
          `This extension writes \`fieldGroups\`, the whole field arrangement, so the placement of the group ` +
          `${typeof key === 'string' ? `'${key}' ` : ''}would be replaced by it. Declare the group in \`fieldGroups\`, ` +
          'at its position, and remove this entry.',
      });
    } else if (tabsWritten && typeof list === 'string') {
      ctx.addIssue({
        code: 'custom',
        path: ['place', index],
        message:
          `This extension writes \`relatedLists\`, the whole tab list, so the placement of the list '${list}' ` +
          `would be replaced by it. Name '${list}' in \`relatedLists\`, at its position, and remove this entry.`,
      });
    }
  });
}

/** [ADR-0146 D10] The words every key of the paired `.custom` arrangement shares: who may write it, and what refuses anyone else. */
const CUSTOM_ARRANGEMENT_WRITER =
  'Written only by the object extension of the paired `.custom` package of the App the object belongs to ' +
  '(ADR-0146 D10). An extension in a package that is not a `.custom` package is refused at publish, by ' +
  '`os validate` / `os build` and at install, with the prescription to place what it brings with `place`. A ' +
  '`.custom` package that is not this object\'s pair is refused at publish (and so at a package duplicate) and ' +
  'at install, the refusal naming the object\'s pair; `os validate` / `os build` cannot read the installed ' +
  'packages and judge it by suffix alone. What reaches the registry past these doors is not applied, alone or ' +
  'beside the pair, and the boot log names it.';

/** [#36366, ADR-0146 D10] The extension's `actionLayout` description. */
function objectExtensionActionLayoutDescription(): string {
  return (
    'The arrangement of the extended object\'s actions, per scope (`list`, `record`), in the object\'s own shape. ' +
    'Written only by the object extension of the paired `.custom` package of the App the object belongs to ' +
    '(ADR-0146 D10). An extension in a package that is not a `.custom` package is refused at publish, by ' +
    '`os validate` / `os build` and at install, and the registry merge skips it with a warning; an action that ' +
    'package brings is placed by its own `locations` and `order`. A `.custom` package that is not this object\'s ' +
    'pair is refused at publish (and so at a package duplicate) and at install, the refusal naming the pair, and ' +
    'is not applied where it reaches the registry past them. Each arm written replaces the arm the object serves for that scope, whole, after ' +
    'every other layer; an arm not written stays as the object gives it, and removing the key, or uninstalling ' +
    'or disabling the package, restores it.'
  );
}

/** [ADR-0146 D10] The extension's `fieldGroups` description. */
function objectExtensionFieldGroupsDescription(): string {
  return (
    'The whole field arrangement of the extended object on the record page, the forms and the preview: an ' +
    'object\'s `fieldGroups`, in the same shape. ' + CUSTOM_ARRANGEMENT_WRITER + ' A group may list any field the ' +
    'object has, whoever declares it (its owner, another package\'s extension, or this extension\'s own `__c` ' +
    'fields), and a group\'s `relatedList` may place any body table. Written, it replaces the groups the owner ' +
    'declares and the other extensions\' `place` entries add, whole: no group, member or order of that ' +
    'arrangement is kept unless written here, and nothing is merged entry by entry. A group that lists `fields` ' +
    'shows exactly its list. A field no group here lists is never dropped: it shows after the last group, ' +
    'whatever group its owner or another extension had put it in. That covers a field a later version of the ' +
    'base adds and a field another package\'s extension brings. A group that lists no `fields` keeps the ' +
    'object\'s older rule (the fields whose `group` names it), and a field this extension adds keeps the ' +
    '`group` it declares. Not written, the arrangement stays as ' +
    'the owner and the `place` entries give it, and removing this key, or uninstalling or disabling the package, ' +
    'restores that. To keep a field off the record page and the forms, list it in a group whose `visibleWhen` ' +
    'is false: `hidden` is not a display property a `fieldPatches` entry may set, because it also changes what ' +
    'search indexes and what a form requires. Such a group is presentation only, not access control: the field ' +
    'stays readable and writable through the API. Do not use it for a `required` field that has no default: ' +
    'the create form no longer shows the field while the save still requires it, so the form cannot be ' +
    'submitted. Example: `fieldGroups: [{ key: \'contact\', label: \'Contact\', ' +
    'fields: [\'email\', \'phone\', \'region__c\'] }, { key: \'basic\', label: \'Basics\', fields: [\'name\', ' +
    '\'company\'] }]`.'
  );
}

/** [ADR-0146 D10] The extension's `relatedLists` description. */
function objectExtensionRelatedListsDescription(): string {
  return (
    'The whole tab list of the extended object\'s record page, in order: an object\'s `relatedLists`, in the same ' +
    'shape, whose object form also takes `hidden`. ' + CUSTOM_ARRANGEMENT_WRITER + ' An entry may name any list ' +
    'the object has, whoever brings it (a child object, object.field, or a built-in tab; `{ list, label?, ' +
    'columns?, hidden? }` gives the list its own title and columns, or hides it). Written, it replaces the tab ' +
    'list the owner declares and the other extensions\' `place` entries add to, whole, and nothing is merged ' +
    'entry by entry but one field: an entry that shows a list and has no `label` of its own keeps the label the ' +
    'replaced entry for that exact list had. A tab this list does not name is not hidden, the reverse of an object\'s own `relatedLists`: ' +
    'where the object had a declared tab list, each of its tabs not named here follows the listed ones (before ' +
    'a trailing approvals / activity-stream run), with the title and columns it had; where the object declared ' +
    'none (every list shows), every list not named here follows the listed ones, and so does the attachments ' +
    'tab. That covers a tab a later version of the base adds and a child list a package installed later brings. ' +
    'Hiding is written: `{ list: \'task\', hidden: true }` hides that list\'s tab, whoever brings the list, and ' +
    'a bare child name hides every list of that child. A list the object\'s own `relatedLists` hides by leaving ' +
    'it out stays hidden until this list names it. A built-in tab is written only as its bare name, keeps its ' +
    'own rule (approvals and the activity stream follow the listed tabs when unlisted) and cannot be hidden ' +
    'here. `relatedList: false` on the child\'s field still hides a list whatever this says, and body tables a ' +
    'field group places are the groups\' to place. A reader\'s own tab order and hidden tabs (kept per user) ' +
    'are laid over this list, as over an object\'s. Not written, the tabs stay as the owner and the `place` ' +
    'entries give them, and removing this key, or uninstalling or disabling the package, restores that. ' +
    'Example: `relatedLists: [\'opportunity\', { list: \'contact\', label: \'People\' }, { list: \'task\', ' +
    'hidden: true }]`.'
  );
}

/**
 * [ADR-0168 D5 rows 2–4] Why an object takes no default visibility from an
 * adjustment, or `undefined` when it takes one. Asked of the object as its
 * app declares it (the owner's definition, or the object served), by the
 * judge at save, by the registry fold (which leaves the key unapplied there,
 * whatever it holds, ADR-0168 D4.7) and by the Setup door:
 *
 *  - `platform_object` — a platform object: `isSystem`, or a `sys_` name
 *    ({@link isPlatformObjectSchema}, the sharing service's own reading);
 *  - `controlled_by_parent` — the app declares the object a detail, whose
 *    access follows its master;
 *  - `no_owner_field` — the object carries no `owner_id` column, declared or
 *    injected (`ownership: 'org' | 'none'`), so the sharing service scopes no
 *    member of the organization on it and a stored value would change nothing.
 */
export type ObjectDefaultVisibilityUnavailability = 'platform_object' | 'controlled_by_parent' | 'no_owner_field';

/** See {@link ObjectDefaultVisibilityUnavailability}. Tolerant of an unparsed definition. */
export function objectDefaultVisibilityUnavailability(object: unknown): ObjectDefaultVisibilityUnavailability | undefined {
  if (typeof object !== 'object' || object === null || Array.isArray(object)) return undefined;
  const def = object as Record<string, unknown>;
  if (isPlatformObjectSchema(def)) return 'platform_object';
  if (def.sharingModel === 'controlled_by_parent') return 'controlled_by_parent';
  const fields = def.fields;
  // The owner anchor is the injected-column plan's `owner_id`, or one the object declares itself.
  const declaresOwner = typeof fields === 'object' && fields !== null && Object.prototype.hasOwnProperty.call(fields, 'owner_id');
  if (!declaresOwner && !resolveInjectedSystemColumns(def).owner) return 'no_owner_field';
  return undefined;
}

/**
 * [ADR-0168 D5 rows 2–4] The sentence for an object that takes no default
 * visibility from an adjustment: what the object is, why, and what to do. The
 * ONE sentence: the item save (`objectExtensionItemRefusal`, `@objectstack/metadata-protocol`)
 * and the Setup door (`@objectstack/runtime`) both answer it. A
 * `controlled_by_parent` detail's sentence names its master
 * ({@link detailMasterOf}), with the master object's label where `labelOf`
 * answers one.
 */
export function objectDefaultVisibilityUnavailableMessage(
  object: string,
  reason: ObjectDefaultVisibilityUnavailability,
  definition?: unknown,
  labelOf?: (object: string) => string | undefined,
): string {
  if (reason === 'platform_object') {
    return `Object '${object}' is a platform object: its default visibility is the platform's and takes no ` +
      'adjustment (ADR-0168 D5). Grant or restrict access to it with permission sets instead.';
  }
  if (reason === 'controlled_by_parent') {
    const master = detailMasterOf(definition);
    const label = master === undefined ? undefined : labelOf?.(master);
    const named = master === undefined
      ? 'its master record'
      : `its master '${label ?? master}'${label !== undefined && label !== master ? ` (${master})` : ''}`;
    return `Object '${object}' follows ${named}: who sees one of its records is decided by who sees that master ` +
      'record, so it has no default visibility of its own to adjust (ADR-0168 D5). ' +
      `Adjust ${master === undefined ? 'the master object' : `'${master}'`} instead.`;
  }
  return `Object '${object}' has no owner field, so its records have no owner to restrict to and its default ` +
    'visibility changes nothing (ADR-0168 D5). Restrict access to it with permission sets instead.';
}

/** The master a `controlled_by_parent` detail names: its first `master_detail` field's `reference`. */
export function detailMasterOf(definition: unknown): string | undefined {
  const fields = typeof definition === 'object' && definition !== null && !Array.isArray(definition)
    ? (definition as { fields?: unknown }).fields
    : undefined;
  if (typeof fields !== 'object' || fields === null) return undefined;
  for (const field of Object.values(fields as Record<string, { type?: unknown; reference?: unknown } | null>)) {
    if (field !== null && typeof field === 'object' && field.type === 'master_detail' &&
      typeof field.reference === 'string' && field.reference !== '') {
      return field.reference;
    }
  }
  return undefined;
}

/** [ADR-0168 D3.1] The extension's `sharingModel` description. */
function objectExtensionSharingModelDescription(): string {
  return (
    'The default record visibility (OWD) of the extended object for internal members, as the customer sets ' +
    'it: `private` (owner-only), `public_read` (everyone reads, the owner writes) or `public_read_write`, or one ' +
    'that opens records to the people of each record\'s own company: `company_read` (they read, the owner writes), ' +
    '`company_read_write` (they read and write) or `public_read_company_write` (everyone reads, they write). ' +
    'Tighter or wider than the app\'s value alike, it wins and is never compared with the app\'s (ADR-0168 ' +
    'D2). Written only by the object extension of the paired `.custom` package of the App the object belongs ' +
    'to, normally through Setup, which writes this key alone (with its `basedOn`, the app\'s version at the write) and drops a value equal to the app\'s. Any other ' +
    'package is refused at publish, by `os validate` / `os build` and at install, and what reaches the ' +
    'registry past those doors is not applied and is named in the boot log. Refused, and never applied, on a ' +
    'platform object, on an object the app declares `controlled_by_parent`, and on an object with no owner ' +
    'field. `controlled_by_parent` is not a value of it. The three company values are refused on an object whose records name no company. A stored value that is not one of the six serves ' +
    'the object `private` until the row is repaired or deleted (ADR-0168 D4.7). Removing the key, or ' +
    'disabling the package, serves the app\'s value again.'
  );
}

/**
 * Object Extension Entry — used in `objectExtensions` array.
 * Declares fields/config to merge into an existing object owned by another package.
 * 
 * @example
 * ```ts
 * objectExtensions: [{
 *   extend: 'contact',               // target object FQN
 *   fields: { sales_stage: Field.select([...]) },
 *   // A base field's display properties only (ADR-0146 D10), applied by the
 *   // registry merge (`mergeObjectDefinitions`) — see `fieldPatches`.
 *   // Where `industry` is picklist-bound, as on HotCRM's `crm_account`, its options are not
 *   // patchable (its display keys are); an option patch goes on a field declaring its own options.
 *   fieldPatches: { industry: { label: 'Sector' }, type: { options: { customer: { label: 'Client' } } } },
 * }]
 * ```
 */
export const ObjectExtensionSchema = lazySchema(() => strictObject({
  surface: 'this object extension',
  history:
    'Until this shape was closed, these were dropped silently — the extension still parsed and still ' +
    'registered, so fields or rules an author meant to merge into someone else\'s object ' +
    'simply never arrived, on a surface where the target is owned by another package and ' +
    'the absence is easy to blame on precedence.',
  aliases: {
    object: 'extend',
    objectName: 'extend',
    target: 'extend',
    name: 'extend',
    extends: 'extend',
    order: 'priority',
  },
  guidance: {
    // The merge in `objectql/src/engine.ts` copies EXACTLY the declared keys
    // (extend / fields / fieldPatches / label / pluralLabel / description /
    // validations / indexes / priority, and the paired `.custom` package's
    // fieldGroups / relatedLists / actionLayout / [ADR-0168 D3.1] sharingModel)
    // onto the extension def.
    // Anything else is not "unsupported yet" — there is no slot for it to
    // arrive through.
    actions:
      '`actions` cannot be contributed through an object extension — the merge carries ' +
      '`fields`, `label`, `pluralLabel`, `description`, `validations` and `indexes`, and ' +
      'applies `fieldPatches`; only the base\'s paired `.custom` package also writes ' +
      '`fieldGroups`, `relatedLists` and `actionLayout` (the order of the object\'s actions, ' +
      'never a new one); nothing else. ' +
      "Declare a top-level action with `objectName: '<target>'` in the same stack: " +
      '`defineStack()` accepts it because the stack extends the target, keeps it in the ' +
      'top-level `actions`, and the engine\'s schema registry attaches it to the target ' +
      'object wherever the object is served, whichever package registers first. A target no ' +
      'loaded package registers fails the boot.',
    // `hooks` and `listViews` name only what `defineStack()` measurably does.
    // Its cross-reference check (`validateCrossReferences` in `stack.zod.ts`)
    // judges a top-level hook's `object`, and the data source of a top-level
    // view's `list`, against the objects the stack itself defines — an extended
    // target is not one of them, and neither is a platform object. It judges
    // neither in a stack that defines no object. For hooks that refusal is a recorded
    // decision, ADR-0130 §1.5: "the split must follow hook ownership".
    hooks:
      '`hooks` cannot be contributed through an object extension — the merge does not carry ' +
      'them. A hook follows the ownership of its object: declare it as a top-level hook in ' +
      'the stack that defines the object. `defineStack()` refuses a top-level hook bound to ' +
      'an object the stack does not define, an extended one and a `sys_` one included. It does ' +
      'not check a stack that defines no object of its own.',
    listViews:
      '`listViews` cannot be contributed through an object extension — the merge does not ' +
      'carry them. Declare the views as a top-level `view` in the stack that defines the ' +
      'target object. `defineStack()` refuses a top-level `view` whose `list` reads an object ' +
      'the stack does not define, an extended one and a `sys_` one included. It does not check ' +
      'a stack that defines no object of its own. To list another owner\'s object in your app, ' +
      'declare a page of type `list`: its source may be any object.',
    // [#35901, #36366, ADR-0146 D10] `fieldGroups`, `relatedLists` and
    // `actionLayout` are KEYS of this schema, not guidance: the paired
    // `.custom` package's extension writes them, and which package an extension belongs to is not in its body, so
    // the refusal of any other writer is the server's (`CUSTOM_ARRANGEMENT_KEYS`
    // and its judge, at publish, `os validate` / `os build` and install).
    // A membership key belongs to the package that owns the roster object, so a
    // key cannot reach into another package's object (the ruled refusal 10).
    // [ADR-0085, Note of 2026-11-27] The record-page layout switch is the
    // object's own: no extension slot carries it, the paired `.custom`
    // package's included (it is not in `CUSTOM_ARRANGEMENT_KEYS`).
    pinOverview:
      '`pinOverview` cannot be contributed through an object extension: whether the record page pins ' +
      'the overview is declared on the object itself (`ObjectSchema.pinOverview`) by the package that ' +
      'defines it.',
    // [ADR-0085, Note of 2026-11-27] The record page's field tabs are the
    // object's own, like `pinOverview`: not in `CUSTOM_ARRANGEMENT_KEYS`.
    fieldTabs:
      '`fieldTabs` cannot be contributed through an object extension: which field groups the record page ' +
      'draws as tabs is declared on the object itself (`ObjectSchema.fieldTabs`) by the package that ' +
      'defines it. (A form\'s tabbed field layout is a different key, the form-level `FormSchema.fieldTabs`.)',
    membershipKeys:
      '`membershipKeys` cannot be contributed through an object extension: a membership key is ' +
      'declared by the package that owns the roster object whose rows define it. Declare the key on ' +
      'an object your own stack defines, or ask the owning package to declare it.',
  },
}, {
  /** The target object name (FQN) to extend */
  extend: z.string().describe('Target object name (FQN) to extend'),
  
  /**
   * Fields to merge into the target object (additive). Each record key is a
   * field name, judged by the field map's own key grammar
   * ({@link FieldNameKeySchema}, as `ObjectSchema.fields`): the fields land in
   * the target's field map, so a key that map would refuse is refused here,
   * where it is written. `__proto__` is refused on the raw input, as on
   * `ObjectSchema.fields`: zod's record parser skips it, so the save door
   * would store a key the registered extension lacks.
   */
  fields: refuseRecordProtoKey(z.record(AuthorFieldNameKeySchema, FieldSchema, {
    // [#29523] Keyed by the field map's own key grammar: a key no field name
    // can be (`Region Code`, `region-code`) is refused here, where it is
    // written, instead of parsing and being merged into the target's map.
    error: (issue) => {
      // [ADR-0153 D4] A grammatical key under the reserved prefix gets the
      // reservation's own sentence, not the grammar's.
      if (issue.code === 'invalid_key' && /^_sync_[a-z0-9_]*$/.test(String(issue.input))) {
        return SYNC_RESERVED_FIELD_PREFIX_REFUSED;
      }
      if (issue.code === 'invalid_key') {
        return `\`${String(issue.input)}\` cannot be a field name: an extension's \`fields\` is keyed by the ` +
          'name of each field it adds to the extended object, lowercase snake_case such as `region_code` ' +
          '(`region_code__c` in a customization package), the key grammar of an object\'s own `fields`, ' +
          'never by its label.';
      }
      return undefined;
    },
  }), 'fields')
    .optional()
    .describe(
      'Fields to add/override, keyed by field name (lowercase snake_case, the key grammar of an object\'s ' +
      '`fields`).',
    ),

  /**
   * [ADR-0146 D10, second rule] Per-field display patch of the target's own
   * fields. Each record key is a field name, judged by the field map's own
   * key grammar ({@link FieldNameKeySchema}, as `ObjectSchema.fields`). A
   * patch's keys are DERIVED from `BASE_FIELD_DISPLAY_WHITELIST`; structural
   * keys are refused by name with the D6 prescription; an `__c` key, and a
   * field the same extension replaces in `fields`, are refused by the root
   * refinement below; `__proto__` is refused on the raw input. Pure shape: whether the target has the field
   * or the option is the server's — `@objectstack/metadata-core`'s
   * `fieldPatchTargetMisses`, refused at the marketplace install door and at
   * `os validate`, named in the boot log — and the merge that applies the patch
   * is `@objectstack/objectql`'s `mergeObjectDefinitions`.
   */
  fieldPatches: refuseRecordProtoKey(z.record(FieldNameKeySchema, FieldDisplayPatchSchema, {
    // [#29366] Keyed by the field map's own key grammar: a key no field name
    // can be (`Industry`, `Annual Revenue`) is refused here, where it is
    // written, instead of parsing and reaching only the target judge.
    error: (issue) => {
      if (issue.code === 'invalid_key') {
        return `\`${String(issue.input)}\` cannot be a field name, so no field sits under it: \`fieldPatches\` is ` +
          'keyed by the name of a field the extended object declares, lowercase snake_case such as ' +
          '`industry` or `annual_revenue` (the key of its `fields` entry), never by its label.';
      }
      return undefined;
    },
  }), 'fieldPatches')
    .optional()
    .describe(fieldPatchesDescription()),

  /** Override label */
  label: z.string().optional().describe('Override label for the extended object'),
  
  /** Override plural label */
  pluralLabel: z.string().optional().describe('Override plural label for the extended object'),
  
  /** Override description */
  description: z.string().optional().describe('Override description for the extended object'),

  /**
   * [#36366, ADR-0146 D10] The arrangement of the extended object's actions,
   * as on the object itself (`ObjectSchema.actionLayout`), written by the
   * object extension of the base's paired `.custom` package and by no other
   * (`CUSTOM_ARRANGEMENT_KEYS`). Applied by role, last, arm by arm: each arm
   * it writes replaces the arm the object serves for that scope, whole; an
   * arm it leaves out stays. Refused for any other writer where `fieldGroups`
   * is. See {@link objectExtensionActionLayoutDescription}.
   */
  actionLayout: OBJECT_ACTION_LAYOUT_SCHEMA.describe(objectExtensionActionLayoutDescription()),
  
  /** Additional validation rules to add */
  validations: z.array(ValidationRuleSchema).optional().describe('Additional validation rules to merge into the target object'),
  
  /** Additional indexes to add */
  indexes: z.array(IndexSchema).optional().describe('Additional indexes to merge into the target object'),
  
  /**
   * [#35901] Where the fields, groups and child lists this extension brings go
   * on the extended object's record page and forms: each entry names ONE item
   * of this extension's own and an anchor (`after` or `before`). An extension
   * places only what it brings — a field of its own `fields`, a group it adds,
   * a child list of its own package — and never moves or hides the extended
   * object's items or another package's (refused here, at `defineStack`, and
   * skipped with a warning by the registry merge). Applied once, by the
   * registry merge (`foldExtendersOntoDefinition` in `@objectstack/objectql`),
   * so every reader of the object gets one arrangement. See
   * {@link objectExtensionPlaceDescription} for the rules.
   */
  place: z.array(ObjectExtensionPlacementSchema).optional().describe(objectExtensionPlaceDescription()),

  /**
   * [ADR-0117] Lookups this extension adds to the extended object's
   * `owningCompany.inheritFrom`, each at a place in the order, in `place`'s
   * words: `{ inheritFrom: [{ field: 'quote', before: 'contract' }] }`. Applied
   * by the registry merge; on an object that declares no list, the entries start
   * one. An anchor nobody lists puts the entry last, and the log names it.
   */
  owningCompany: EXTENSION_OWNING_COMPANY_SCHEMA.optional().describe(
    'Lookups this extension adds to the extended object\'s `owningCompany.inheritFrom` (which related records '
    + 'give a record its company), each at a place in the order: '
    + '{ inheritFrom: [{ field: \'quote\', before: \'contract\' }] }. `field` is a single-value lookup of this extension\'s own '
    + '`fields`; write `after` or `before` (a lookup of the list), or neither to be asked last. On an object that '
    + 'declares no list, the entries start one, and the object then no longer takes its master\'s company. An anchor '
    + 'nobody lists puts the entry last, named in the boot log.',
  ),

  /**
   * [ADR-0146 D10] The whole field arrangement of the extended object, written
   * by the object extension of the base's paired `.custom` package and by no
   * other: an object's `fieldGroups` ({@link ObjectFieldGroupSchema}), in the
   * same shape. Written, it replaces the arrangement the owner declares and
   * the other extensions' `place` entries add to, whole; the registry fold
   * applies it last (`applyCustomArrangement` in `@objectstack/objectql`).
   * Pure shape: which package the extension belongs to is not in its body, so
   * any other writer is refused by the server (`judgeExtensionArrangement` in
   * `@objectstack/metadata-protocol`, at publish, `os validate` / `os build`
   * and install). See {@link objectExtensionFieldGroupsDescription}.
   */
  fieldGroups: z.array(ObjectFieldGroupSchema).optional().describe(objectExtensionFieldGroupsDescription()),

  /**
   * [ADR-0146 D10] The whole tab list of the extended object's record page,
   * written by the object extension of the base's paired `.custom` package
   * and by no other: an object's `relatedLists`, whose object form also takes
   * `hidden` ({@link ObjectExtensionRelatedListEntrySchema}). Written, it
   * replaces the tab list the owner declares and the other extensions'
   * `place` entries add to, whole; a tab it does not name still shows, after
   * the listed ones. Applied and refused where `fieldGroups` is. See
   * {@link objectExtensionRelatedListsDescription}.
   */
  relatedLists: z.array(ObjectExtensionRelatedListEntrySchema).optional().describe(objectExtensionRelatedListsDescription()),

  /**
   * [ADR-0168 D3.1] The extended object's default record visibility as the
   * customer sets it, written by the object extension of the base's paired
   * `.custom` package and by no other (`CUSTOM_ACCESS_KEYS`). Applied by role
   * at the registry fold (`applyCustomSharingModel` in `@objectstack/objectql`),
   * never as a scalar of the priority merge; refused for any other writer where
   * `fieldGroups` is. `controlled_by_parent` is not a value of it. See
   * {@link objectExtensionSharingModelDescription}.
   */
  sharingModel: z.enum(CUSTOM_SHARING_MODELS, {
    error: (issue) => (issue.code === 'invalid_value'
      ? `An object extension's \`sharingModel\` is one of ${CUSTOM_SHARING_MODELS.map((m) => `'${m}'`).join(', ')}: ` +
        `${JSON.stringify(issue.input)} is not. \`controlled_by_parent\` is not a default visibility an ` +
        'adjustment sets: a detail\'s access follows its master, and an object the app declares a detail takes ' +
        'no adjustment (ADR-0168 D3.1).'
      : undefined),
  }).optional().describe(objectExtensionSharingModelDescription()),

  /**
   * [ADR-0168 D3] The app's version when `sharingModel` was last written or
   * kept, as on a position or permission-set adjustment
   * (`PositionExtensionSchema.basedOn`, `PermissionExtensionSchema.basedOn`):
   * advice for the upgrade notice only, gating nothing (ADR-0146 D2). The
   * Setup default-visibility door stamps it on every write of the key and
   * takes it off with the key; it is not content, so a row left with only its
   * target and this key is deleted. Not an access key: the fold never applies
   * it to the object.
   */
  basedOn: z.string().min(1).optional().describe(
    'The app\'s version when the default visibility (`sharingModel`) was last written or kept — advice for the ' +
    'upgrade notice only. Setup writes it beside the key; authored anywhere else, or without `sharingModel`, it ' +
    'does nothing',
  ),

  /** Merge priority. Higher number applied later (wins on conflict). Default: 200 */
  priority: z.number().int().min(0).max(999).default(200).describe('Merge priority (higher = applied later)'),
}).superRefine((extension, ctx) => {
  // [#14892] The same rule as on `ObjectSchema`: the fields merge into
  // `extend`, so that is the object a `tree` field's `reference` must name.
  refuseForeignTreeReference(extension.extend, extension.fields, ctx);
  // [ADR-0158 U7 R2] The object's rule, over the fields this extension adds:
  // a base quantity and its factor are stored in fields of its own.
  refuseDishonestBaseQuantity(extension.extend, extension.fields, ctx, { extension: true });
  // [ADR-0144 D5] …and so are a home amount and its rate.
  refuseDishonestHomeAmount(extension.extend, extension.fields, ctx, { extension: true });
  // [ADR-0146 D10] A `__c` name is the customer's own field, not a patch target…
  refuseExtensionFieldPatchKeys(extension.fieldPatches, ctx);
  // …and a field the extension takes over in `fields` is not one either.
  refuseFieldPatchOfReplacedField(extension.fields, extension.fieldPatches, ctx);
  // [#35901] An extension places only what it brings, each item once, with one anchor.
  refuseForeignPlacements(extension.fields, extension.place, ctx);
  // [ADR-0117] …and adds only its own lookups to the list a new record's company is read from.
  refuseDishonestExtensionInheritFrom(extension, ctx);
  // [ADR-0146 D10] The `.custom` arrangement: the object's own two membership
  // rules, over the fields this extension adds (a base field's `group` is
  // not in this body; the registry fold lets the list win over it)…
  refuseDuplicateExtensionFieldGroupKeys(extension.fieldGroups, ctx);
  refuseFieldsInRelatedListGroups(extension.fieldGroups, extension.fields, ctx);
  refuseFieldGroupMembershipConflicts(extension.fieldGroups, extension.fields, ctx);
  // …one statement per list…
  refuseContradictoryRelatedListEntries(extension.relatedLists, ctx);
  // …and no `place` entry the extension's own arrangement replaces.
  refusePlacementsTheArrangementReplaces(extension, ctx);
}).overwrite((extension) => {
  // [#23065] …and the object a referenceless `tree` field references. See
  // {@link materializeTreeSelfReferences}.
  const fields = materializeTreeSelfReferences(extension.extend, extension.fields);
  return fields === extension.fields ? extension : { ...extension, fields };
}));

export type ObjectExtension = z.input<typeof ObjectExtensionSchema>;
/** Post-parse shape of {@link ObjectExtension} — defaults applied, transforms run (ADR-0122). */
export type ObjectExtensionParsed = z.infer<typeof ObjectExtensionSchema>;

/**
 * Type-safe factory for an extension to an object owned by another package. Validates at authoring time via
 * `.parse()` and accepts input-shape config (optional defaults, CEL
 * shorthand) — preferred over a bare `: ObjectExtension` literal.
 */
export function defineObjectExtension(config: z.input<typeof ObjectExtensionSchema>): ObjectExtensionParsed {
  return ObjectExtensionSchema.parse(config);
}
