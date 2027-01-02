// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { CUSTOM_SHARING_MODELS } from '../data/field-customization';
import { EXPLAIN_BATCH_MAX_RECORD_IDS } from './explain-batch-limit';
import { ObjectAccessScopeSchema } from './permission.zod';

/**
 * [ADR-0090 D6] Access-explanation contract — `explain(principal, object,
 * operation)` as a first-class API.
 *
 * The explain engine (`@objectstack/plugin-security`) walks the SAME code
 * paths as the enforcement middleware — the same permission-set resolution,
 * the same evaluator, the same RLS compiler — and reports what each layer of
 * the evaluation pipeline contributed to the final decision. "Explained by
 * construction": the report can never drift from enforcement because it IS
 * enforcement, minus the throw.
 *
 * Layer order mirrors the runtime pipeline:
 * tenant_isolation → principal → required_permissions → object_crud → fls →
 * owd_baseline → depth → sharing → vama_bypass → rls.
 *
 * [C2 / ADR-0095] Record-grained explanation. The contract carries an optional
 * `recordId` on the request and, when present, a per-layer `record` attribution
 * plus a top-level `record` verdict on the response — so the sharing / rls / owd
 * layers can report the ROW-LEVEL story for one concrete record (which share
 * admitted it, which filter excluded it, whether the effective row filter
 * matches). Object-level requests (no `recordId`) stay byte-compatible.
 *
 * [ADR-0095 D1/D2] The contract also reserves the kernel-chain vocabulary the
 * β engine + UI will fill: the always-first tenant wall as `tenant_isolation`
 * (Layer 0), a per-layer `kernelTier` marking Layer 0 vs. business RLS
 * (Layer 1), and the monotonic posture ladder
 * (PLATFORM_ADMIN > TENANT_ADMIN > MEMBER > EXTERNAL) on the resolved principal.
 */

/**
 * Operations the explain API accepts (the CRUD + lifecycle classes the
 * evaluator maps, plus the bulk-egress axis).
 *
 * [#3544] `export` is here because it is the one operation whose answer cannot
 * be inferred from `read`: since the axis went opt-in, a principal can be fully
 * able to read an object and still be refused a bulk copy of it. Without an
 * explainable `export`, an admin facing a 403 `EXPORT_NOT_PERMITTED` would have
 * no way to ask WHY — `explain(read)` would come back `allowed`, which is true
 * and useless. It explains as `read ∧ the export grant`: the object_crud layer
 * reports the conjunction, while every data-shaped layer (requiredPermissions,
 * OWD/depth/sharing, RLS, record attribution) is computed as the `find` the
 * export actually performs.
 */
export const ExplainOperationSchema = z.enum([
  'read', 'create', 'update', 'delete', 'transfer', 'restore', 'purge', 'export',
]);
export type ExplainOperation = z.input<typeof ExplainOperationSchema>;

/**
 * [ADR-0095 D2] The monotonic posture ladder resolved once in
 * `resolveAuthzContext`. Each rung maps to exactly one row-visibility injection
 * rule, and visibility is strictly nested down the ladder
 * (PLATFORM_ADMIN ⊇ TENANT_ADMIN ⊇ MEMBER ⊇ EXTERNAL). Explain reports which
 * rung the principal evaluated at so a consumer can answer "was this decided by
 * the tenant-admin tier or ordinary business RLS?". `EXTERNAL` is the rung of
 * the organization's `external` members (ruling of record 6355206139): explicit
 * grants only — shares, sharing rules, and position and permission-set grants
 * with their RLS — never the OWD baseline or the `everyone` default sets.
 */
export const AuthzPostureSchema = z.enum([
  'PLATFORM_ADMIN',
  'TENANT_ADMIN',
  'MEMBER',
  'EXTERNAL',
]).describe(
  'ADR-0095 D2 posture rung — PLATFORM_ADMIN crosses the tenant wall where object posture permits; ' +
  'TENANT_ADMIN sees all rows in the org; MEMBER gets business RLS; EXTERNAL (an external organization member) ' +
  'reaches explicit grants only — shares, sharing rules, and grant RLS — never the OWD baseline.',
);
export type AuthzPosture = z.input<typeof AuthzPostureSchema>;

/**
 * [C2 / ADR-0090 D6] A single concrete rule that governed a SPECIFIC record at
 * one pipeline layer — the row-level analogue of {@link ExplainLayer}'s
 * `contributors`. Populated only for record-grained requests; lets the sharing /
 * rls / owd / tenant layers name the real share, sharing rule, ownership fact,
 * team/territory grant, RLS policy, or Layer 0 tenant filter that admitted or
 * excluded THAT row. The β engine fills these from the same sharing-service /
 * RLS-compiler outputs enforcement uses.
 */
export const ExplainMatchedRuleSchema = lazySchema(() => z.object({
  /** What kind of row-visibility source this is at the layer. */
  kind: z.enum([
    'tenant_filter',   // [ADR-0095 D1] the Layer 0 org wall
    'owd_baseline',    // the object's OWD default admitted/excluded the row
    'ownership',       // the principal owns (or does not own) the record
    'record_share',    // a concrete share row targeting this record
    'sharing_rule',    // a criteria sharing rule (SharingRuleType)
    'team',            // team / account-team membership grant
    'territory',       // territory assignment grant
    'rls_policy',      // a business RLS policy predicate
    // [ADR-0142 D3] the record sits in a queue the principal is a member of
    // (`owner_id IS NULL AND queue IN current_user.queues`) — read, update and
    // transfer, never delete.
    'queue_membership',
    // [ADR-0142 D4] the transfer is a claim: the record is unowned, the new
    // owner is the principal, and the sharing model positively admits them.
    'queue_claim',
  ]).describe('The row-visibility source kind evaluated for this record at this layer.'),
  /** Identifier of the concrete rule/share/policy (sharing-rule name, policy id, share row id). */
  name: z.string().describe('Stable identifier of the concrete rule, share, or policy that was evaluated.'),
  /**
   * For sharing sources: the access level this rule grants on the record.
   *
   * Deliberately WIDER than the authorable `SharingLevel` (`read`/`edit`): this
   * is a REPORTING surface over rows that already exist, and a not-yet-migrated
   * `'full'` row (removed as authorable in #3865, normalised to `'edit'` by the
   * sharing plugin's boot backfill) must still be explainable. Reporting a
   * stored value must never throw — an explain panel that crashes on legacy
   * data is worse than one that shows the legacy label. Do NOT copy this
   * widening onto an authoring surface.
   */
  grants: z.enum(['read', 'edit', 'full']).optional()
    .describe('Access level a sharing source grants on the record (authorable: read/edit; `full` appears only for legacy rows pending normalisation).'),
  /** How the rule reached the principal (e.g. `group:sales_team`, `position:approver`, `owner`, `criteria: status == open`). */
  via: z.string().optional()
    .describe('How the rule reached the principal — recipient group/position, ownership, or the matching criteria.'),
  /** The concrete row predicate this rule contributed, when filter-shaped (`null` = unrestricted). */
  predicate: z.unknown().optional()
    .describe('The row predicate this rule contributed, when it is filter-shaped (null = unrestricted).'),
  /**
   * What this rule did to THIS record: `admits` (would make it
   * visible/writable), `excludes` (filters it out), `neutral` (evaluated,
   * no effect on the record).
   */
  effect: z.enum(['admits', 'excludes', 'neutral'])
    .describe('The rule\'s effect on THIS record: admits, excludes, or neutral.'),
}));
export type ExplainMatchedRule = z.input<typeof ExplainMatchedRuleSchema>;

/**
 * [C2 / ADR-0090 D6] A pipeline layer's determination for ONE specific record.
 * Present on {@link ExplainLayer} only when the request carried a `recordId`.
 * Carries the row-level story the object-level `verdict`/`detail` cannot: the
 * effective row filter this layer composed, whether THIS record satisfies it,
 * and the concrete rules that admitted or excluded it — the substrate for the
 * β-phase "layer-by-layer expansion" UI (permission set → position → share →
 * row rule → effective row filter) rendered per record.
 */
export const ExplainRecordAttributionSchema = lazySchema(() => z.object({
  /** Whether this layer admitted the record, excluded it, or did not evaluate it. */
  outcome: z.enum(['admitted', 'excluded', 'not_evaluated'])
    .describe('This layer\'s row-level outcome for the record: admitted, excluded, or not_evaluated (skipped/not row-scoped).'),
  /**
   * The effective row predicate this layer contributed, published exactly as
   * the layer composed it. TWO shapes mean zero rows: `{ id: '__deny_all__' }`,
   * the composed deny-all sentinel, and plugin-security's fail-closed RLS
   * denial — an `id` equality against `__rls_deny__`, a colon, and a
   * UUID-shaped suffix no record can carry. Neither shape is the DECISION:
   * this attribution's `outcome` / `matchesRecord` and the layer's `verdict`
   * are, and they answer correctly for both. A consumer that pattern-matches
   * this payload ALONE to detect "zero rows" must match both shapes.
   * The open pole is unchanged: `null` = unrestricted.
   */
  rowFilter: z.unknown().optional()
    .describe('The effective row predicate this layer contributed for the record set, published as composed (null = unrestricted). Two shapes mean zero rows — `{ id: "__deny_all__" }` and the fail-closed RLS denial (`__rls_deny__` plus a colon and a UUID-shaped suffix) — so a consumer pattern-matching this payload alone must match both; the decision itself is outcome/matchesRecord plus the layer verdict.'),
  /** Whether THIS record satisfies `rowFilter` — the row-level judgement behind `outcome`. */
  matchesRecord: z.boolean().optional()
    .describe('Whether the specific record satisfies rowFilter — the judgement behind outcome.'),
  /** Concrete rules/shares/policies this layer evaluated against the record, in evaluation order. */
  rules: z.array(ExplainMatchedRuleSchema).default([])
    .describe('Concrete rules, shares, or policies this layer evaluated against the record, in evaluation order.'),
  /** Human-readable, record-specific explanation of the outcome. */
  detail: z.string().optional()
    .describe('Human-readable, record-specific explanation of this layer\'s outcome.'),
}));
export type ExplainRecordAttribution = z.input<typeof ExplainRecordAttributionSchema>;
/** Post-parse shape of {@link ExplainRecordAttribution} — defaults applied, transforms run (ADR-0122). */
export type ExplainRecordAttributionParsed = z.infer<typeof ExplainRecordAttributionSchema>;

/**
 * [Field-axis split, ruling of record 6912661484] The source of one winning
 * READ vote, as `ExplainLayer.fieldChannels` reports it. Deliberately NOT
 * exported: consumers hold it as
 * `NonNullable<NonNullable<ExplainLayer['fieldChannels']>[number]['read']>`.
 */
const ExplainFieldReadChannelSchema = lazySchema(() => z.object({
  channel: z.enum(['own_row', 'other_set_row', 'view_all_fields', 'default'])
    .describe('own_row = a set\'s own row opens it and no held set\'s row closes it; other_set_row = a set\'s row opens it while another held set\'s row closes it; view_all_fields = only a set\'s viewAllFields bit opens it; default = no held set names the field.'),
  sets: z.array(z.string()).optional()
    .describe('The permission sets that cast the vote through this channel, in resolution order; absent for default.'),
}));

/**
 * [Field-axis split, ruling of record 6912661484] The source of one winning
 * EDIT vote. `viewAllFields` is read-only, so it is not an edit channel.
 * Deliberately NOT exported, as {@link ExplainFieldReadChannelSchema}.
 */
const ExplainFieldEditChannelSchema = lazySchema(() => z.object({
  channel: z.enum(['own_row', 'other_set_row', 'default'])
    .describe('own_row = a set\'s own row opens the edit and no held set\'s row closes it; other_set_row = a set\'s row opens it while another held set\'s row closes it; default = no held set names the field.'),
  sets: z.array(z.string()).optional()
    .describe('The permission sets that cast the vote through this channel, in resolution order; absent for default.'),
}));

/**
 * [ADR-0168, epic phase 2] Read-only OUTPUT (maintainer ruling 「允许加只读字段」):
 * where an answer comes from the organization's own adjustment of an installed
 * app's access, beside the value the app ships. Read from the composed catalog
 * the enforcement reads (the per-cell source of a permission set's
 * adjustment, and a position's customer-composed set list); it decides
 * nothing.
 *
 *  - `cell_adjusted` — the deciding cell of `permissionSet` is the
 *    organization's value; `appValue` is the app's;
 *  - `row_added` — the organization added the entry the cell sits in (the app
 *    has no such cell);
 *  - `set_added_to_position` — `position` distributes `permissionSet` because
 *    the organization added it;
 *  - `set_removed_from_position` — the organization took `permissionSet` off
 *    `position`, so holding the position no longer gives it.
 */
export const ExplainAdjustmentSchema = lazySchema(() => z.object({
  kind: z.enum(['cell_adjusted', 'row_added', 'set_added_to_position', 'set_removed_from_position']),
  permissionSet: z.string().optional().describe('The permission set whose cell or distribution is adjusted'),
  position: z.string().optional().describe('set_added_to_position / set_removed_from_position: the position'),
  cell: z.string().optional().describe('cell_adjusted / row_added: the deciding cell, e.g. `allowExport` or `readable`'),
  appValue: z.unknown().optional().describe('cell_adjusted: the app\'s value of the deciding cell'),
}).describe('Where an answer comes from this organization\'s adjustment of an installed app\'s access, and the app\'s value'));
export type ExplainAdjustment = z.input<typeof ExplainAdjustmentSchema>;
/** Post-parse shape of {@link ExplainAdjustment} (ADR-0122). */
export type ExplainAdjustmentParsed = z.infer<typeof ExplainAdjustmentSchema>;

/** One evaluation-pipeline layer's contribution to the decision. */
export const ExplainLayerSchema = lazySchema(() => z.object({
  /** Pipeline layer id, in evaluation order. */
  layer: z.enum([
    // [ADR-0095 D1] Layer 0 — the always-first tenant wall, its own code path,
    // AND-composed before any business RLS. Reserved for the β engine.
    'tenant_isolation',
    'principal',
    'required_permissions',
    'object_crud',
    'fls',
    'owd_baseline',
    'depth',
    'sharing',
    'vama_bypass',
    'rls',
  ]),
  /**
   * [ADR-0095 D1] Which kernel layer this pipeline step belongs to: the
   * always-first tenant wall (`layer_0_tenant`) vs. business row-level security
   * (`layer_1_business`). Lets a consumer answer "was this the tenant wall or a
   * business RLS rule?" without hard-coding layer ids. Omitted on reports from
   * engines that predate the kernel-chain split; the β engine sets it.
   */
  kernelTier: z.enum(['layer_0_tenant', 'layer_1_business']).optional()
    .describe('ADR-0095 kernel layer: layer_0_tenant = the always-first org wall; layer_1_business = business RLS/sharing/ownership.'),
  /**
   * What the layer did to the request:
   * `grants` (supplied the permission), `denies` (blocked it), `narrows`
   * (restricted the row/field set), `widens` (expanded it), `neutral`
   * (evaluated, changed nothing), `not_applicable` (skipped by posture).
   */
  verdict: z.enum(['grants', 'denies', 'narrows', 'widens', 'neutral', 'not_applicable']),
  /** Human-readable explanation of the layer's outcome. */
  detail: z.string(),
  /** Which grants contributed (permission sets, positions, system posture). */
  contributors: z.array(z.object({
    kind: z.enum(['permission_set', 'position', 'system']),
    name: z.string(),
    /** How the contributor reached the principal (e.g. `position:sales_rep`, `baseline`, `everyone`). */
    via: z.string().optional(),
    /**
     * Grant-lifecycle state — ONE shared "held but not resolving, because X"
     * vocabulary for every lifecycle control that can silently take a held
     * grant out of resolution (commit 42b05af89). Omitted/`active` = contributing
     * normally; the other members mean the row EXISTS but contributed
     * NOTHING, and name why, so "why did access disappear" is self-answering:
     *
     *  - `expired` — [ADR-0091 D2] the grant row is OUTSIDE its
     *    `[valid_from, valid_until)` window ("held until … — expired").
     *  - `deactivated` — [ADR-0049 / #8613] the catalogue row itself
     *    (`sys_permission_set.active` / `sys_position.active`) is switched
     *    off, so the grant stopped resolving for EVERYONE holding it.
     *  - `removed` — [ADR-0168 D3.2] the organization's adjustment of a held
     *    position takes the set off it, so the position no longer gives it
     *    (`adjustment.kind` is `set_removed_from_position`).
     *
     * This is a CLOSED enumeration of reasons, extended only deliberately
     * (maintainer ruling 2026-08-18) — a new lifecycle control joins this
     * enum rather than growing a second per-cause shape or a sibling array.
     */
    state: z.enum(['active', 'expired', 'deactivated', 'removed']).optional(),
    /**
     * Read-only OUTPUT (maintainer ruling 「允许加只读字段」): the channel
     * `via` names, as structure, for a `permission_set` contributor of the
     * `object_crud` and `vama_bypass` layers — the sets that granted the
     * operation — so a consumer can say where a granting set came from
     * without parsing `via`:
     *
     *  - `position` — a held position's definition names the set; `position`
     *    is that position.
     *  - `direct` — the user's own grant row names the set (a personal
     *    exception); `position`, when present, is a held position whose
     *    definition ALSO names it, so revoking either leaves the other.
     *  - `baseline` — the additive member baseline every member holds.
     *  - `external_baseline` — the baseline an external member holds instead.
     *
     * Present only where the engine established the channel, so every
     * emitted `source` is true without reading `via`: `direct` needs the
     * resolver's split of the user's own grants to name the set, and
     * `position` needs that split read and NOT naming it. Omitted otherwise:
     * when the user's direct grants could not be read (`via` then says so),
     * when the context carries no split at all (an agent, guest or system
     * explaining itself), when the position definitions could not be read,
     * and when no channel the engine reads names the set (`via` is the bare
     * `resolved`, or the set was conferred another way). Also omitted on
     * every other layer and contributor kind (the `principal` layer's list
     * of held sets keeps `via` alone), and by engines that predate it.
     * Reports only what the engine already resolved: it never changes a
     * verdict.
     *
     * `until` (#41642, same ruling), `direct` only: when the user's own grant
     * window closes — the ADR-0091 `valid_until` (the exclusive bound), as an
     * ISO-8601 instant, of the user's window-active grant rows that confer the
     * set in the organization explained. `null` = no end date: at least one
     * such row is open-ended. Several rows ending at different times report
     * the latest. Omitted when the engine did not read those rows (a principal
     * explaining itself, whose context carries no rows), could not read a
     * bound from them, or holds the set through no row of that organization
     * (the Default Organization's platform-standing anchor), on every other
     * `kind`, and by engines that predate it.
     */
    source: z.object({
      kind: z.enum(['position', 'direct', 'baseline', 'external_baseline']),
      position: z.string().optional(),
      until: z.string().nullable().optional()
        .describe('direct only: the exclusive end (ADR-0091 valid_until, as an ISO-8601 instant) of the user\'s own grant window for the set in the organization explained, over the rows that confer it; null = no end date (a conferring row is open-ended); the latest end when several rows confer it. Omitted when the rows were not read (a principal explaining itself), no bound could be read, or no row of that organization confers it (the platform-standing anchor), and on every other kind.'),
    }).optional()
      .describe('permission_set contributors of the object_crud and vama_bypass layers only: where the granting set came from, as structure beside the `via` prose — position (a held position\'s definition names it; `position` names that position), direct (the user\'s own grant row; `position` set when a held position\'s definition also names it), baseline (the member baseline) or external_baseline. Present only where the channel was established: omitted when the user\'s direct grants were not read (unreadable, or a context with no split such as an agent, guest or system caller), when the position definitions could not be read, and when no channel the engine reads names the set (via is the bare resolved, or the set was conferred another way). For direct, `until` says when the user\'s own grant ends (null = no end date).'),
    /**
     * [ADR-0168, epic phase 2] Read-only OUTPUT: on a `permission_set`
     * contributor of the `object_crud` layer, where the deciding cell or the
     * set's distribution comes from this organization's adjustment
     * ({@link ExplainAdjustmentSchema}); on the `principal` layer, the set an
     * adjustment took off a held position (`state: 'removed'`). Omitted where
     * the answer is the app's own, and by engines that predate it.
     */
    adjustment: ExplainAdjustmentSchema.optional()
      .describe('Where the deciding cell or the set\'s distribution comes from this organization\'s adjustment, with the app\'s value; omitted where the answer is the app\'s own.'),
  })).default([]),
  /**
   * Read-only OUTPUT (maintainer ruling 「允许加只读字段」), `depth` layer
   * only: the effective record depth the layer's `detail` names, as a value.
   * Present when the depth axis applies (the record baseline is not already
   * org-wide) and the depth is one of the canonical values; it answers
   * which records the operation reaches when
   * `allowed` is true and means nothing otherwise. `company` stands for that
   * depth and whatever other one the person holds beside it. Omitted on
   * every other layer, and by engines that predate it.
   */
  scope: ObjectAccessScopeSchema.optional()
    .describe('depth layer only: the effective record depth (own, own_and_reports, unit, unit_and_below, company, org) the detail names; present when the depth axis applies, meaningful only when the operation is allowed.'),
  /**
   * Read-only OUTPUT (maintainer ruling 「允许加只读字段」), `owd_baseline`
   * layer only: the record baseline the layer's `detail` names, as values.
   * `model` is the object's declared org-wide default, `null` when it declares
   * no known one (the engine then applies the system default or
   * fails closed, as `effect` says). `effect` is the baseline THIS principal
   * meets for THIS operation: `private` (no row opened by itself), `read` (all rows
   * readable, writes not opened by itself) or `public` (org-shared). The two can
   * differ: an external principal meets `private` on a `public_read` object.
   * What a default with "own company" in it opens beside `effect` is said by
   * `model` and the layer's `detail`.
   */
  owd: z.object({
    model: z.enum([...CUSTOM_SHARING_MODELS, 'controlled_by_parent']).nullable(),
    effect: z.enum(['private', 'read', 'public']),
    adjusted: z.literal(true).optional()
      .describe('Present when the declared default visibility is this organization\'s adjustment of the installed app\'s object.'),
    appDefault: z.enum([...CUSTOM_SHARING_MODELS, 'controlled_by_parent']).optional()
      .describe('With adjusted: the default visibility the app ships.'),
  }).optional()
    .describe('owd_baseline layer only: the declared org-wide default (null when no known one is declared) and the baseline effect this principal meets for this operation — private, read or public.'),
  /**
   * [Field-axis split, ruling of record 6912661484] `fls` layer only: for each
   * field of the object, the channel that cast the winning READ vote and the
   * one that cast the winning EDIT vote — so "which permission set opened this
   * field, and why" is answered by the report, not by reading the merge code.
   * Omitted on every other layer, and by engines that predate it.
   *
   * The channels are the field merge's four vote sources:
   *  - `own_row` — a set's own field row votes it open, and no held set's row
   *    closes it;
   *  - `other_set_row` — a set's row votes it open while ANOTHER held set's row
   *    closes it: the union re-opened a field that set hides;
   *  - `view_all_fields` — no row votes it open, and a set's `viewAllFields`
   *    bit casts the read vote (never an edit vote: the bit is read-only);
   *  - `default` — no held set names the field, so it follows the object grant.
   *
   * View All and Modify All are not channels: they widen which records the
   * caller reaches and cast no field vote. `sets` names the sets that cast the
   * vote through the channel, in resolution order; it is absent for `default`.
   * `read` / `edit` is present when the field merge kept that vote open, and
   * absent when it did not. `read` is absent when a row hides the field, a
   * field capability gate closes it, the field is withheld for what it is
   * computed from, the delegator closes it (ADR-0090 D10: the channel names
   * the principal's own sets), or it is served only through its masking rule
   * (the PARTIALLY masked fields of `detail`). `edit` is absent when a row
   * locks the field, a field capability gate closes it, the delegator
   * closes it, or it is a computed field the caller is not served whole
   * (withheld for what it reads, hidden, or served only through its masking
   * rule), which the write gate refuses in a payload; a stored field a row
   * hides but leaves editable (a write-only row) keeps its `edit` entry with
   * no `read`.
   * Whether the object grant allows the operation at all is the
   * `object_crud` layer's answer, not this list's.
   */
  fieldChannels: z.array(z.object({
    field: z.string().describe('The field name, without the object prefix.'),
    read: ExplainFieldReadChannelSchema.optional()
      .describe('The channel that cast the winning read vote; present when the field merge kept the read vote open and the value is served whole, absent otherwise. The object grant is the object_crud layer\'s answer.'),
    edit: ExplainFieldEditChannelSchema.optional()
      .describe('The channel that cast the winning edit vote; present when the field merge kept the edit vote open, absent otherwise. The object grant is the object_crud layer\'s answer.'),
    adjustment: ExplainAdjustmentSchema.optional()
      .describe('Present when a held set\'s entry for the field is this organization\'s adjustment (cell_adjusted, with the app\'s value) or addition (row_added).'),
  })).optional()
    .describe('fls layer only: per field, the channel that cast the winning read and edit vote — own_row, other_set_row (re-opens a field another held set hides), view_all_fields (read axis only) or default (no held set names the field) — with the voting set names.'),
  /**
   * [C2] Per-record attribution — present only when the request carried a
   * `recordId`. The row-level analogue of `contributors`: what this layer did to
   * the one concrete record (effective row filter, whether it matched, which
   * shares/rules/policies admitted or excluded it). Absent on object-level
   * requests, so the existing shape is unchanged.
   */
  record: ExplainRecordAttributionSchema.optional()
    .describe('Row-level determination for the specific record under explanation; set only for record-grained requests.'),
}));
export type ExplainLayer = z.input<typeof ExplainLayerSchema>;
/** Post-parse shape of {@link ExplainLayer} — defaults applied, transforms run (ADR-0122). */
export type ExplainLayerParsed = z.infer<typeof ExplainLayerSchema>;

// [#40029] Declared in the zod-free `./explain-batch-limit`, so a browser splits its
// requests by the number without this schema.
export { EXPLAIN_BATCH_MAX_RECORD_IDS } from './explain-batch-limit';

/** Request shape for the explain API. */
export const ExplainRequestSchema = lazySchema(() => z.object({
  /** Object (entity) name the access question is about. */
  object: z.string(),
  operation: ExplainOperationSchema,
  /**
   * [C2 / ADR-0090 D6] Optional id of ONE concrete record to explain at row
   * granularity ("why can user X do OP on record Y?"). When supplied, the
   * sharing / rls / owd / tenant_isolation layers add per-record `record`
   * attribution and the decision carries a top-level `record` verdict. Omitted =
   * an object-level question (the pre-C2 contract), answered identically.
   * Mutually exclusive with `recordIds`.
   */
  recordId: z.string().optional()
    .describe('Optional id of one concrete record to explain at row granularity; omitted = object-level (pre-C2) request. Mutually exclusive with recordIds.'),
  /**
   * [#8326] Batch form of the record-grained question: the SAME evaluation as
   * `recordId`, amortized over one round trip for one `(object, operation)`
   * pair. Each id is evaluated through the singular pipeline (same layering
   * semantics — the batch answer for a record is defined as identical to the
   * singular answer for that record), and the decision carries a top-level
   * `records` array of per-record verdicts.
   *
   * Contract details:
   * - **Ordering**: `decision.records[i]` answers `recordIds[i]` — same order,
   *   same length, duplicates answered per position.
   * - **Cap**: at most {@link EXPLAIN_BATCH_MAX_RECORD_IDS} (200) ids; more is
   *   refused at validation (HTTP 400), never silently truncated. Empty arrays
   *   are refused too — send at least one id or omit the field.
   * - **Missing records**: an id that does not resolve to a readable row under
   *   a system read (filtered, deleted, or never existed), and an id the ASKER
   *   (the caller of explain) cannot read, gets `{ recordId, visible: false }`
   *   with `decidedBy` omitted — the same fail-closed answer the singular form
   *   gives for that id. An asker explaining another principal cannot read an
   *   id its own by-id read finds no row for or refuses (a declared 4xx); a
   *   principal explaining itself cannot read an id its own by-id read finds no
   *   row for or refuses. A principal whose own read of the object is refused
   *   gets the same verdict for every id, the stored and the missing alike:
   *   `visible: false`, with `decidedBy` naming the layer that refused the
   *   read (omitted when no layer names it). This is the security service's
   *   explain; the plugin-security engine export `explainAccess(deps, input)`,
   *   handed no asker, keeps answering a refused read by its own read
   *   question, as before.
   * - **Mutually exclusive** with `recordId`: a request carrying both is
   *   refused loudly rather than silently preferring either spelling.
   * - Batch responses carry the per-layer trace at OBJECT level only (no
   *   per-layer `record` attribution); ask the singular form for one record's
   *   full row-level story.
   */
  recordIds: z.array(z.string()).min(1).max(EXPLAIN_BATCH_MAX_RECORD_IDS).optional()
    .describe('Batch of record ids (1–200) to answer at row granularity in one round trip; records[i] answers recordIds[i]. Mutually exclusive with recordId.'),
  /**
   * User to explain FOR. Omitted = the calling principal. Explaining another
   * user requires the `manage_users` capability (or system context) — the
   * engine reconstructs that user's positions/direct grants from
   * `sys_user_position` / `sys_user_permission_set` with the same semantics
   * as the runtime resolver (everyone anchor, additive baseline).
   */
  userId: z.string().optional(),
}).superRefine((req, ctx) => {
  // [#8326] recordId and recordIds are one question in two spellings — a
  // request carrying both is ambiguous, and an ambiguous authorization
  // question must fail loudly, never resolve by silent precedence.
  if (req.recordId !== undefined && req.recordIds !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['recordIds'],
      message: 'recordId and recordIds are mutually exclusive — send one record as recordId, or the batch as recordIds, never both.',
    });
  }
}));
export type ExplainRequest = z.input<typeof ExplainRequestSchema>;

/**
 * [C2 / #8326] The record-grained bottom line for ONE record — the shape of
 * the singular `decision.record` verdict AND of each `decision.records[]`
 * entry (the batch form reuses the schema so the two can never drift).
 * Deliberately NOT exported: consumers hold it as
 * `NonNullable<ExplainDecision['record']>`; the per-layer trace behind it
 * lives in {@link ExplainRecordAttributionSchema}.
 */
const ExplainRecordVerdictSchema = lazySchema(() => z.object({
  /** The record this verdict is about (echoes the request `recordId` / `recordIds[i]`). */
  recordId: z.string().describe('The concrete record id this verdict is about (echoes the request recordId or recordIds[i]).'),
  /** Whether the operation is permitted on THIS specific record. */
  visible: z.boolean().describe('Whether the operation is permitted on this specific record after all layers.'),
  /**
   * The pipeline layer that decided the outcome (excluded the record, or last
   * admitted it). Omitted when no layer answered — notably for a missing
   * record, whose fail-closed verdict is `visible: false` with no decider. For
   * a principal explaining itself whose own read of the object is refused, it
   * is the layer that refused that read, for every record id alike, and it is
   * omitted, for every id alike, when no read layer names the refusal.
   */
  decidedBy: z.enum([
    'tenant_isolation',
    'principal',
    'required_permissions',
    'object_crud',
    'fls',
    'owd_baseline',
    'depth',
    'sharing',
    'vama_bypass',
    'rls',
  ]).optional().describe('The pipeline layer that decided the record-level outcome (excluded it, or last admitted it); omitted for a missing record. For a principal explaining itself whose own read of the object is refused, the layer that refused that read, for every record id alike; omitted for every id when no read layer names the refusal.'),
}));

/** A company as the explain report names it. `name` is `null` where the person asking may not read the unit. */
const ExplainCompanySchema = lazySchema(() => z.object({
  id: z.string().describe('Id of the business unit.'),
  name: z.string().nullable().describe('Its name, or null where the person asking may not read the unit.'),
}));

/**
 * The one reason the row rules came to for ONE record. Used twice: as the
 * decision's `reason`, and as `companies.reason`, which is the same answer
 * beside the companies. A fact beside the verdict, never an input to it.
 *
 * Output only. Not exported: consumers hold it as
 * `NonNullable<ExplainDecision['reason']>`.
 */
const ExplainReasonSchema = lazySchema(() => z.object({
  kind: z.enum([
    'owner', 'default_everyone', 'default_own_company', 'scope', 'view_all',
    'share', 'sharing_rule', 'approval', 'queue', 'parent', 'other_company', 'read_missing', 'none',
  ]).describe(
    "What the row rules came to, about the record alone: an export or a transfer also takes a right of its own, which the 'object_crud' layer reports. 'owner': the person owns the record. 'default_everyone' and 'default_own_company': the object's default visibility opens it, to everyone or to the people of the record's company. " +
    "'scope': the record scope of a permission set. 'view_all': View All, or Modify All for a write. 'share': a share made by hand or for a team. 'sharing_rule': a sharing rule. " +
    "'approval': a pending approval step waits on the person. 'queue': the person is a member of the queue the record sits in. 'parent': the record follows another record, and that one decides, whether it lets the person do it or refuses. " +
    "'other_company': refused, although the person can read the record it follows: the object keeps such records to their own company (sharing.controlledByParent.withinRecordCompany), the posts that give the person the read of the object do not reach this one's, and the person does not own it. " +
    "'read_missing': refused, although one of these ways to write covers the record: the person cannot read it, and a write takes both. 'none': none of these lets the person do it.",
  ),
  permissionSets: z.array(z.string()).optional()
    .describe("For 'scope' and 'view_all': the permission sets that give it. For 'read_missing': the sets whose record scope covers the record for the write. With 'oneOf', one of them does and the report does not tell which."),
  oneOf: z.literal(true).optional()
    .describe("Present where the person holds record scopes at several places (units, or the people who report to them), at least one of which reaches the record, and the report does not tell which: 'permissionSets' then lists every set in question. Absent: every set listed reaches it."),
  scope: z.enum(['company', 'own_and_reports', 'unit', 'unit_and_below', 'org']).optional()
    .describe("For 'scope' and 'read_missing': which record scope. Absent where the sets bring several and the report does not tell which one reached the record."),
  rule: z.object({
    name: z.string().describe('The name of the rule.'),
    label: z.string().optional().describe('Its label, where it has one and the person asking may read the rule.'),
    withinRecordCompany: z.literal(true).optional().describe("Present where the rule shares within the record's company only and the person asking may read the rule."),
  }).optional().describe("For 'sharing_rule': the rule."),
}));

/**
 * [ADR-0117 D6/D7] The companies behind ONE record's answer: the record's own,
 * those that count for the person explained and why each does, and the reason
 * the row rules came to. Facts beside the verdict, never an input to it.
 *
 * Output only. Not exported: consumers hold it as
 * `NonNullable<ExplainDecision['companies']>`.
 */
const ExplainCompaniesSchema = lazySchema(() => z.object({
  record: ExplainCompanySchema.nullable()
    .describe('The company the record is marked with (owning_company_id). A mark that names a group is every company of that group. Null: the record names no company.'),
  counted: z.array(z.object({
    through: z.enum(['membership', 'scope'])
      .describe("Why these companies count: 'membership', the person's own companies; 'scope', a post held with the record scope 'company'."),
    permissionSets: z.array(z.string()).optional()
      .describe("For 'scope': the permission sets held through the post that carry the scope 'company' for this operation."),
    position: z.string().optional()
      .describe("For 'scope': the position the post is held in. Absent for a direct grant."),
    companies: z.array(ExplainCompanySchema)
      .describe('The companies this way covers. Empty: it covers none.'),
    coversRecord: z.boolean()
      .describe("Whether the record's company mark is among what this way covers. Whether that admits the record is the verdict's to say."),
  })).describe("The ways a company counts for the person: one entry for membership, then one for each post with the record scope 'company'."),
  reason: ExplainReasonSchema.optional().describe(
    "Why the record's ownership, default visibility, record scopes and shares, or the record it follows, let the person do it or refuse it. record.decidedBy names the layer the answer stopped at, which can be 'rls' beside a reason: the ownership floor of a write stands there. " +
    'Absent where something else decided: a row-level security rule of the app, the wall between organizations, an object right, or a check that failed.',
  ),
}));

/** The full decision report. */
export const ExplainDecisionSchema = lazySchema(() => z.object({
  /** The bottom line — would the middleware allow this operation? */
  allowed: z.boolean(),
  object: z.string(),
  operation: ExplainOperationSchema,
  /** Who was evaluated (post-resolution). */
  principal: z.object({
    userId: z.string().nullable(),
    positions: z.array(z.string()).default([]),
    /** Resolved permission-set names, in resolution order. */
    permissionSets: z.array(z.string()).default([]),
    /** [ADR-0090 D10] Principal taxonomy, when the context carries it. */
    principalKind: z.enum(['human', 'agent', 'service', 'guest', 'system']).optional(),
    /** [ADR-0090 D10] Dual attribution: who the principal acts for. */
    onBehalfOf: z.object({ userId: z.string() }).optional(),
    /**
     * [ADR-0095 D2] The posture rung the principal evaluated at, when the
     * context carries it. Resolved once; each rung maps to one row-visibility
     * rule, strictly nested down the ladder. Optional until the β engine
     * resolves posture; absent = pre-ladder report.
     */
    posture: AuthzPostureSchema.optional(),
  }),
  /** Per-layer breakdown, in pipeline order. */
  layers: z.array(ExplainLayerSchema),
  /**
   * For `read` and `export` (#3544): the composed row filter the caller would
   * be served with — the machine artifact behind the prose. TWO shapes mean
   * zero rows: `{ id: '__deny_all__' }`, the composed deny-all sentinel, and
   * plugin-security's fail-closed RLS denial — an `id` equality against
   * `__rls_deny__`, a colon, and a UUID-shaped suffix no record can carry.
   * Only the first is rewritten to the deny-all spelling when it is composed
   * in; the RLS denial is published as composed, so it can also ride inside an
   * `$and` composite. Neither shape is the DECISION: `allowed` and the `rls`
   * layer's `verdict` are, and they answer correctly for both. A consumer that
   * pattern-matches this payload ALONE to detect "zero rows" must match both.
   * The open pole is unchanged: `null` = unrestricted.
   */
  readFilter: z.unknown().optional()
    .describe('The composed row filter the caller would be served with — the machine artifact behind the prose (null = unrestricted). Two shapes mean zero rows — `{ id: "__deny_all__" }` and the fail-closed RLS denial (`__rls_deny__` plus a colon and a UUID-shaped suffix, which can also ride inside an $and composite) — so a consumer pattern-matching this payload alone must match both; the decision itself is allowed plus the rls layer verdict.'),
  /**
   * [C2 / ADR-0090 D6] Record-grained verdict — present only when the request
   * carried a `recordId`. The row-level bottom line for the one concrete record:
   * whether it is visible/actionable, and which pipeline layer was decisive
   * (the layer whose `record.outcome` excluded it, or the last one to admit it).
   * The per-layer `record` attributions above carry the full trace; this is the
   * summary a UI pins next to the record.
   *
   * An id the ASKER cannot read answers as a missing record, alongside a
   * filtered, deleted or never-existed id: `visible: false` with `decidedBy`
   * omitted, and every layer's `record` attribution the one an id no row
   * carries gets. The asker is the caller of explain, not the principal
   * explained. An asker explaining another principal cannot read an id its own
   * by-id read finds no row for or refuses (a declared 4xx, such as no read
   * grant on the object). A principal explaining itself cannot read an id its
   * own by-id read finds no row for or refuses. A principal whose own read of
   * the object is refused gets the same explanation for every record id: it
   * never tells a stored record from a missing one, and it names the read's
   * refusal, with `decidedBy` the layer that refused the read (omitted when no
   * layer names it). This is the security service's explain; the
   * plugin-security engine export `explainAccess(deps, input)`, handed no
   * asker, keeps answering a refused read by its own read question, as before.
   */
  record: ExplainRecordVerdictSchema.optional()
    .describe('Row-level verdict for the specific record; set only for singular record-grained requests. An id the asker (the caller of explain) cannot read answers as missing, like a filtered, deleted or never-existed id: visible false, decidedBy omitted. Explaining another principal, the asker cannot read an id its own by-id read finds no row for or refuses; a principal explaining itself cannot read an id its own read finds no row for. A principal explaining itself whose own read of the object is refused gets the same explanation for every id, stored or missing: visible false, decidedBy the layer that refused the read, omitted when no read layer names the refusal. The engine export explainAccess(deps, input), handed no asker, keeps its own read question for a refused read.'),
  /**
   * [#8326] Batch record-grained verdicts — present only when the request
   * carried `recordIds`. `records[i]` answers `recordIds[i]` (same order, same
   * length, duplicates answered per position); each entry is the SAME verdict
   * the singular form returns for that id (a missing record fail-closes to
   * `visible: false` with `decidedBy` omitted). The `layers` of a batch
   * response are the object-level trace; per-layer `record` attribution is the
   * singular form's job.
   */
  records: z.array(ExplainRecordVerdictSchema).optional()
    .describe('Per-record verdicts for a batch request — records[i] answers recordIds[i]; set only when the request carried recordIds.'),
  /**
   * The one reason of the record's answer: what of the record's ownership,
   * default visibility, record scopes and shares, or the record it follows,
   * lets the person do it or refuses it. Read-only output, in every
   * organization and for a person who explains themselves too: it names no
   * company. Present only when the request carried a `recordId` and the person
   * asking reads the record. Where `companies` is present its `reason` is this
   * one, but for a default visibility that a row rule narrows: the companies
   * name the default, and here another layer decided.
   *
   * Absent where something else decided (see the description), where the record
   * scope that reached the record could not be told because posts, units or
   * memberships could not be read, where the report cannot name one way, and for
   * a principal that names no user or acts for one.
   */
  reason: ExplainReasonSchema.optional()
    .describe("Why the record's ownership, default visibility, record scopes and shares, or the record it follows, let the person do it or refuse it. Set for a singular record request whose record the asker reads, in every organization, a person who explains themselves included; never for a batch. record.decidedBy names the layer the answer stopped at, which can be 'rls' beside a reason: the ownership floor of a write stands there, and so does a row-level security rule that admits a record the person owns. " +
      'Absent where something else decided: a row-level security rule (one that narrows the default visibility included), the wall between organizations, an object right, or a check that failed; where the posts, units or memberships behind a record scope could not be read; where the report cannot name one way; and for a principal that names no user or acts for one.'),
  /**
   * [ADR-0117 D6/D7] The companies behind the record's answer. Read-only
   * output, present only when all of this holds: the request carried a
   * `recordId`; it explains ANOTHER person; the organization keeps at least two
   * companies; and the person asking reads the record, its company included. A
   * person who explains themselves gets the report without it. It is also left
   * out for a record of another organization than the person's posts apply in,
   * for an agent that acts for a person, and where the posts, units or
   * memberships could not be read.
   */
  companies: ExplainCompaniesSchema.optional()
    .describe("The companies behind the record's answer: the record's company, the companies that count for the person and why, and the reason. Set only for a singular record request that explains another person, in an organization with at least two companies, where the asker reads the record and its company. Never set when a person explains themselves, for a record of another organization than the person's posts apply in, for an agent that acts for a person, or where the posts, units or memberships could not be read."),
}));
export type ExplainDecision = z.input<typeof ExplainDecisionSchema>;
/** Post-parse shape of {@link ExplainDecision} — defaults applied, transforms run (ADR-0122). */
export type ExplainDecisionParsed = z.infer<typeof ExplainDecisionSchema>;

/**
 * [ADR-0090 D6] Access-matrix snapshot — the authoring-time companion to the
 * runtime explain API. One row per (permission set × object) declared in a
 * stack; built PURELY from metadata by `@objectstack/lint`'s
 * `buildAccessMatrix`, snapshotted to `access-matrix.json`, and diffed on
 * every compile: an unchanged matrix auto-passes, a changed one fails the
 * build until the snapshot is updated — making every capability change a
 * REVIEWABLE, semantic diff ("`crm_admin` gains delete on `crm_lead`").
 */
export const AccessMatrixEntrySchema = lazySchema(() => z.object({
  permissionSet: z.string(),
  object: z.string(),
  create: z.boolean(),
  read: z.boolean(),
  edit: z.boolean(),
  delete: z.boolean(),
  viewAllRecords: z.boolean(),
  modifyAllRecords: z.boolean(),
  /**
   * The set's raw `viewAllFields` bit on the entry (the read vote on every
   * field). Emitted only when `true`, so the snapshot of a stack that does not
   * author the bit is byte-identical to the one built before the bit existed.
   */
  viewAllFields: z.boolean().optional(),
  /**
   * The set's raw `allowDeleteOwn` bit on the entry: delete a record the
   * holder owns, with its own lines, whether or not `delete` is granted beside
   * it. Emitted only when `true`, as `viewAllFields` is.
   */
  deleteOwn: z.boolean().optional(),
  readScope: z.string().optional(),
  writeScope: z.string().optional(),
  /** The object's declared OWD (record baseline) for context. */
  sharingModel: z.string().optional(),
}));
export type AccessMatrixEntry = z.input<typeof AccessMatrixEntrySchema>;

export const AccessMatrixSchema = lazySchema(() => z.object({
  /** Snapshot format version. */
  version: z.literal(1).default(1),
  /** Sorted (permissionSet, object) entries — stable for diffing. */
  entries: z.array(AccessMatrixEntrySchema).default([]),
}));
export type AccessMatrix = z.input<typeof AccessMatrixSchema>;
/** Post-parse shape of {@link AccessMatrix} — defaults applied, transforms run (ADR-0122). */
export type AccessMatrixParsed = z.infer<typeof AccessMatrixSchema>;
