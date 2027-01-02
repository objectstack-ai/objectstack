// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D6] Access-explanation engine — `explain(principal, object,
 * operation)` as a first-class API.
 *
 * "Explained by construction": every layer below calls the SAME functions the
 * enforcement middleware calls — the shared permission-set resolution, the
 * shared `PermissionEvaluator`, the shared RLS compiler — injected from
 * `SecurityPlugin` so the report can never drift from enforcement. The engine
 * adds no evaluation logic of its own; it only records what each pipeline
 * layer contributed:
 *
 *   principal → required_permissions → object_crud → fls → owd_baseline →
 *   depth → sharing → vama_bypass → rls
 *
 * The dual use (D6): admins ask "why can 张三 PATCH 李四's leave_request?",
 * and the AI-safety story gets its audit substrate — a publish gate can show
 * the SEMANTIC impact of a grant change instead of a JSON diff.
 */

import {
  contextOfUserGrants,
  isGrantActive,
  isGrantExpired,
  derivePosture as deriveAdminPosture,
  catalogEntryAddress,
  holdsPlatformPermissionSet,
  permissionSetSwitchedOff,
  readDisabledCatalogNames,
  resolveUserAuthzGrants,
  securityCatalogReaderOf,
  storedPermissionSetScope,
  vetOrganizationClaim,
} from '@objectstack/core';
import {
  crossFieldClassRefusalCarriedBy,
  findCrossFieldClassRefusal,
  matchesFilterCondition,
  type CrossFieldClassRefusal,
  type MatchesFilterOptions,
} from '@objectstack/formula';
import { ORGANIZATION_ADMIN_GRANTS } from '@objectstack/spec';
import type {
  AuthoredRowWriteOperation,
  AuthoredRowWriteVerdict,
  ControlledByParentWriteDenialLeg,
  ControlledByParentWriteOutcome,
  ControlledByParentWriteUnresolvedReason,
} from '@objectstack/spec/contracts';
import type { FieldMaskingRule } from '@objectstack/spec/data';
import type { CustomSharingModel } from '@objectstack/spec/data';
import {
  controlledByParentMasterOf, controlledByParentWithinRecordCompany, controlledByParentWriteRequiresMasterRead, declaredSharingModel, defaultVisibilityOf,
  isCustomSharingModel, isOwnerAnchorUnprovable,
} from '@objectstack/spec/data';
import type { ObjectAccessScope, PermissionSet } from '@objectstack/spec/security';
import { NO_COMPANY_DEPTH, type CompanyDepthAsker } from './company-depth.js';
import { depthName, describeDepthCompanies, describeDepthUnits, resolveCeilingDepth, resolveRecordDepth, type HierarchyDepthSupport } from './record-depth.js';
import type {
  AuthzPosture,
  ExplainDecision,
  ExplainLayer,
  ExplainMatchedRule,
  ExplainOperation,
  ExplainRecordAttribution,
  TenancyPosture,
} from '@objectstack/spec/security';
import type { PermissionEvaluator, FieldVoteSources } from './permission-evaluator.js';
import { deletesByConditionOf } from './own-delete-admission.js';
import { attributeOwnDelete, explainedOwnDeleteOf, OWN_DELETE_KEY_SENTENCE, type ExplainedOwnDelete } from './explain-own-delete.js';
import { superuserBypassBitForOperation } from './permission-evaluator.js';
import { rlsOperationForVerb } from './lifecycle-verb-rls-operation.js';
import { rowRuleSetNames, rowRuleSetsApply, type RowRuleCollector } from './explain-row-rule-sets.js';
import { rowRulesSkippedForSuperuser } from './superuser-row-rule-skip.js';
import { ExplainObjectNotFoundError } from './errors.js';
import { RLS_DENY_FILTER, compiledObjectDefaultRowScopeOf, compiledPolicyNameOf } from './rls-compiler.js';
import {
  describeMembershipKeyDeclaration,
  membershipKeyOutcomesFor,
  type MembershipKeyOutcome,
} from './object-membership-keys.js';
import { andComposeLayers } from './tenant-layer.js';
import { declaredComparisonColumns } from './declared-comparison-columns.js';
import {
  declaredJsonStoredColumns,
  findJsonColumnCheckRefusal,
  jsonColumnCheckRefusalError,
  type DeclaredJsonStoredColumns,
  type JsonColumnCheckRefusal,
} from './rls-check-stored-form.js';
import {
  unresolvedPostureExplainDetail,
  type UnresolvedPostureCause,
} from './unresolved-posture.js';
import { grantSetNameOf } from './grant-permission-set-name.js';
import { conferringGrantRows, directGrantEnds } from './explain-direct-grant-ends.js';
import { holdsExternalPosition, humanBaselineFor } from './external-baseline.js';
import { askedByAWrite, isAskedByAWrite, isExternalAudienceContext, isUnownedBusinessObject, positionGrantedSets, type ReadableIdsRefusalLog } from '@objectstack/core';
import { externalGrantHolder } from './external-owd-grant-stamp.js';
import { openingShares, type ExplainCompanies, type RecordStory, type ToldStory } from './explain-company.js';
import { unitShareRule, withUnitShareSentences, type UnitShareAnswer, type UnitShareRow } from './explain-unit-shares.js';
import { OWN_COMPANY_NO_TRANSFER, ownCompanyAdmitsSentence, owdBaselineSentence, ROW_RULE_MISSING, rowRuleMissingReading, type OwdReading } from './explain-unowned-rows.js';
// [ADR-0168, epic phase 2] Read-only provenance: an answer the organization's adjustment decides.
import {
  deniedByAdjustment,
  fieldAdjustment,
  fieldsClosedByUnreadableAdjustment,
  objectCellAdjustment,
  objectDefaultVisibilityProvenance,
  readExplainAdjustmentProvenance,
  type ExplainAdjustmentProvenance,
} from '@objectstack/core';
import {
  batchedFixedReadLeafResolver,
  resolveFixedReadLeavesAtRecord,
  type FixedReadLeafRecordResolver,
} from './explain-fixed-read-leaf.js';
import {
  memoizedReadableParentRecordResolver,
  resolvePrimaryRecordArmsAtRecord,
  type ReadableParentRecordResolver,
} from './explain-primary-record-arm.js';

const SYSTEM_CTX = { isSystem: true } as const;

/** Owner field convention — mirrors plugin-sharing's `OWNER_FIELD` (single-owner MVP). */
const OWNER_FIELD = 'owner_id';

/**
 * [C2 / ADR-0095 D1] Which kernel tier a pipeline layer belongs to: the
 * always-first tenant wall (`layer_0_tenant`) vs. everything downstream of it
 * (business RLS / sharing / ownership / the capability gates), all
 * `layer_1_business`. The binary mirrors the enforcement split — Layer 0 has its
 * own code path and is AND-composed BEFORE any business rule.
 */
function kernelTierOf(layer: ExplainLayer['layer']): 'layer_0_tenant' | 'layer_1_business' {
  return layer === 'tenant_isolation' ? 'layer_0_tenant' : 'layer_1_business';
}

const AUTHZ_POSTURES: ReadonlySet<string> = new Set<AuthzPosture>([
  'PLATFORM_ADMIN',
  'TENANT_ADMIN',
  'MEMBER',
  'EXTERNAL',
]);
function isAuthzPosture(v: unknown): v is AuthzPosture {
  return typeof v === 'string' && AUTHZ_POSTURES.has(v);
}

/**
 * [C2 / ADR-0095 D2/D3] Resolve the principal's posture rung, using the SAME
 * evidence enforcement uses so the explain panel's tier can never sit HIGHER
 * than the runtime's (label-drift elimination — security review low-severity).
 *
 * Order of preference:
 *
 *  1. **guest / anonymous → EXTERNAL.** Explain layers one thing on top the
 *     enforcement resolver deliberately does NOT: a guest principal is EXTERNAL
 *     for the debugger. The resolver gives a guest no rung at all (its
 *     EXTERNAL rung is the organization's `external` members — ruling of record
 *     6355206139), so this mapping lives here, and it wins first.
 *  2. **Reuse `ctx.posture` verbatim when present.** A principal resolved through
 *     the full `resolveAuthzContext` already carries the enforcement-derived
 *     rung; consuming it directly makes drift structurally impossible.
 *  3. **Fallback — re-derive from capability-grant evidence.** Reached only by a
 *     HAND-BUILT context (tests, an internal caller assembling `{ userId,
 *     positions, permissions }` itself). Since #6352 the explain API's
 *     `buildContextForUser` resolves through `resolveUserAuthzGrants` and
 *     therefore carries the enforcement-derived `posture`, so it lands on (2) —
 *     structurally, not by agreement. This branch derives from the SAME evidence
 *     `resolveAuthzContext` uses — NOT the previous loose permission-set-NAME
 *     match:
 *       - `PLATFORM_ADMIN` ← the **unscoped `admin_full_access` USER grant**
 *         (`hasPlatformAdminGrant`, which `buildContextForUser` READS OFF the
 *         resolver's own verdict rather than recomputing), and nothing else. A
 *         merely-SCOPED `admin_full_access` grant (name present in
 *         `permissions`, not held unscoped) does not over-label.
 *
 *         ⛔ [#15981] It is NOT ALSO the `platform_admin` built-in POSITION.
 *         That arm rested on the position being "only ever PROJECTED from that
 *         same grant", which stopped being true when `positions[]` became the
 *         security axis: it now carries ADR-0057 D4 `sys_user_position` names,
 *         and that table is `apiEnabled` with unconstrained `position` values,
 *         so a tenant could mint a row spelling the built-in. ⚠️ Reachability
 *         here was NARROWER than at #15981's three sibling sites, and it is
 *         worth stating precisely rather than overclaiming: preference (2)
 *         above returns first for any principal `buildContextForUser` builds,
 *         so the SHIPPING path never reached this line and a D4 row never moved
 *         it. What the name-read did reach was a posture-less HAND-BUILT
 *         context — and there it made the panel REPORT `PLATFORM_ADMIN` for a
 *         principal enforcement treats as a MEMBER. That is a misreport, not an
 *         admission — this engine explains, it does not admit — but it is a
 *         misreport in the tool an administrator opens to check exactly this,
 *         so it answered reassuringly wrong at the worst moment.
 *       - `TENANT_ADMIN` ← the `organization_admin` **capability** grant, exactly
 *         like enforcement (ADR-0095 D3). The better-auth `org_owner`/`org_admin`
 *         role positions are a provisioning source only and are no longer read
 *         as posture evidence — closing the same #2836 dual-track explain-side.
 */
function derivePosture(ql: unknown, context: any): AuthzPosture {
  if (!context?.userId || context?.principalKind === 'guest') return 'EXTERNAL';
  if (isAuthzPosture(context?.posture)) return context.posture;
  return deriveAdminPosture({
    isPlatformAdmin: context?.hasPlatformAdminGrant === true,
    // [ADR-0150 D3] The PLATFORM's organization-administrator set, as the
    // resolver reads the rung: another package's set of that name confers none.
    isTenantAdmin: ORGANIZATION_ADMIN_GRANTS.some((n) => holdsPlatformPermissionSet(ql, context, n)),
    // [Ruling of record 6355206139] The same evidence the resolver reads: the
    // projected `org_external` identity.
    isExternal: holdsExternalPosition(context?.positions),
  });
}

/**
 * The `explain`/sharing zero-rows deny sentinel — the one named in the PUBLISHED
 * `readFilter` contract (`ExplainDecisionSchema.readFilter`,
 * `ExplainRecordAttributionSchema.rowFilter`), produced by plugin-sharing's
 * `buildReadFilter`/`buildWriteFilter` and by this engine's own
 * `computeRlsFilter` catch fallback in §9 below.
 */
const DENY_ALL_SENTINEL_ID = '__deny_all__';

/**
 * True iff `filter` is THAT sentinel specifically — the narrow question, kept
 * apart from {@link isDenyAll} because §9's payload collapse is keyed to this
 * one value and must NOT follow the widened recognition (see below).
 */
function isDenyAllSentinel(filter: unknown): boolean {
  return !!filter && typeof filter === 'object' && (filter as { id?: unknown }).id === DENY_ALL_SENTINEL_ID;
}

/**
 * True iff `filter` is plugin-security's fail-closed RLS sentinel
 * (`RLS_DENY_FILTER`) — an `id` equality against a UUID-shaped string no record
 * can carry, so the SQL layer returns zero rows without raising.
 *
 * Identity is decided on the sentinel's own VALUE, not on its shape — the same
 * rule `isTenantWallDenial` states (ADR-0123 D2), and for the same reason:
 * producers SPREAD the frozen constant (`{ ...RLS_DENY_FILTER }`), so a
 * reference check would answer `false` for every real denial.
 */
function isRlsDenySentinel(filter: unknown): boolean {
  return !!filter && typeof filter === 'object' && (filter as { id?: unknown }).id === RLS_DENY_FILTER.id;
}

/**
 * [#13639] True iff a composed filter denies EVERY row — whichever of the two
 * sentinels the platform composed. ⭐ This is THE question the engine asks, and
 * every deny-recognition site routes through it.
 *
 * It used to recognise `__deny_all__` alone, and the object-level `rls` verdict
 * in §9 compared the same literal a second time, INLINE. So a fail-closed RLS
 * denial — the "no active organization" path, which composes `RLS_DENY_FILTER`
 * and is guaranteed to return zero rows — was reported as verdict `narrows`
 * with `decision.allowed: TRUE`. That is not an imprecise label; it is an
 * affirmatively wrong answer about a request that cannot return a row, handed
 * to the operator debugging exactly "why does this user see nothing?".
 *
 * ⛔ Recognition is deliberately all this widening does. The two sentinels are
 * NOT merged (`__deny_all__` is in the published spec schema and docs;
 * `__rls_deny__` is pinned as a bound SQL parameter by service-analytics and
 * dispatched on by value by `isTenantWallDenial`), and §9's payload
 * replacement is NOT extended to `__rls_deny__` — a deployment that receives
 * `{ id: '__rls_deny__:…' }` in `readFilter` today keeps receiving it. Both of
 * those are deployment-facing changes recorded on #13639 as the maintainer's.
 */
function isDenyAll(filter: unknown): boolean {
  return isDenyAllSentinel(filter) || isRlsDenySentinel(filter);
}

/**
 * [ADR-0155 ② ruled R2] The sharing service's verdict on whether share grants
 * count on `object`, read through the deps bag: a reason, or `undefined` when
 * they count, when the bag carries no reader, or when the reader throws (no
 * answer is never a reason).
 */
function shareGrantsInertReasonOf(deps: Pick<ExplainEngineDeps, 'shareGrantsInertReason'>, object: string): string | undefined {
  if (typeof deps.shareGrantsInertReason !== 'function') return undefined;
  try {
    const reason = deps.shareGrantsInertReason(object);
    return typeof reason === 'string' && reason !== '' ? reason : undefined;
  } catch {
    return undefined;
  }
}

/**
 * [ADR-0155 ② ruled R2] The explainer's sentence: the sharing layer's detail,
 * followed by why the shares attached to the record admit nothing, when share
 * grants do not count on its object.
 */
function withSharesInertSentence(reason: string | undefined, detail: string): string {
  if (reason === undefined) return detail;
  return `${detail} Share grants do not count on this object, so no share attached to the record is consulted: ${reason}.`;
}

/**
 * A dependency call that REJECTED, kept apart from every value it could have
 * resolved to.
 *
 * The engine calls the functions enforcement calls, and enforcement runs them
 * un-caught: when one rejects, the request being explained FAILS. Folding that
 * rejection into an answer — `null` read as "no filter", `undefined` read as
 * "no gate wired", `{ kind: 'none' }` read as "no delegation" — explains a
 * request that fails as one that succeeds. {@link settle} hands back this
 * sentinel instead; each site reports its layer `not_evaluated` and its
 * verdict fail-closed, and never as an admission.
 */
const DEPENDENCY_FAULT: unique symbol = Symbol('explain.dependency-fault');

function settle<T>(call: Promise<T>): Promise<T | typeof DEPENDENCY_FAULT> {
  return call.then((value) => value, () => DEPENDENCY_FAULT);
}

/** Explain-operation → engine-operation (the middleware's vocabulary). */
const EXPLAIN_TO_ENGINE_OP: Record<ExplainOperation, string> = {
  read: 'find',
  create: 'insert',
  update: 'update',
  delete: 'delete',
  transfer: 'transfer',
  restore: 'restore',
  purge: 'purge',
  // [#3544] Not a copy-paste slip: `export` IS its own evaluator operation
  // (`read ∧ the export grant`). It is also the only entry whose data path
  // differs from its gate — see {@link dataOpOf}.
  export: 'export',
};

/**
 * [#3544] The operation every DATA-shaped layer must be computed as.
 *
 * `export` is gated as its own operation but performs an ordinary `find` to
 * fetch its rows, so requiredPermissions, OWD/depth/sharing, RLS and record
 * attribution all have to resolve as a READ. Asking the RLS compiler about an
 * `export` operation would match no policy and report "no RLS applies" for a
 * principal whose rows are in fact filtered — an explanation that contradicts
 * the export it is explaining. Only `object_crud` uses the gate operation,
 * because that is the only layer the axis changes.
 */
function dataOpOf(operation: ExplainOperation, engineOp: string): string {
  return operation === 'export' ? 'find' : engineOp;
}

/**
 * [Ruling of record 6755714726 on #32004] The object grant the `object_crud`
 * layer reports for `engineOp`, asked of one set list.
 *
 * A `transfer` is reported only where the record could be edited AND its
 * owner changed: its door is the by-id update of `owner_id`, which is admitted
 * by the update grant (edit, which implies read) and then by the ownership
 * gate's transfer grant. The evaluator's `transfer` cell is the second half
 * alone — the grant that gate reads on an update and on an insert naming
 * another owner (ADR-0142's create-and-assign), and it stays exactly that — so
 * the composition lives here, in the explanation, and enforcement is unchanged.
 * Both halves are asked of the same set list, as the door asks them: the edit
 * may come from one set and the transfer grant from another. Every other
 * operation is its evaluator cell, unchanged.
 */
function objectGrantOf(
  evaluator: PermissionEvaluator,
  engineOp: string,
  object: string,
  sets: PermissionSet[],
  opts: { isPrivate?: boolean },
): boolean {
  const grant = evaluator.checkObjectPermission(engineOp, object, sets, opts);
  if (engineOp !== 'transfer') return grant;
  return grant && evaluator.checkObjectPermission('update', object, sets, opts);
}

export interface ExplainEngineDeps {
  ql: any;
  /** The middleware's own set resolution (baseline + everyone semantics included). */
  resolveSets: (context: any) => Promise<PermissionSet[]>;
  evaluator: PermissionEvaluator;
  /** [ADR-0117 D6] The `company` depth the middleware asks with. Absent, it adds nothing. */
  companyDepth?: CompanyDepthAsker;
  getObjectSecurityMeta: (object: string) => Promise<{
    isPrivate: boolean;
    /** [#44927] With `isPrivate`, the posture the doors skip a View All holder's row rules on (`posturePermits`). Absent reads as `false`: the rules stay. */
    tenancyDisabled?: boolean;
    isBetterAuthManaged?: boolean;
    requiredPermissions: any;
    fieldRequiredPermissions: Record<string, string[]>;
    /** [#3545] Posture could not be read — the middleware denies (fail-closed). */
    unresolved?: boolean;
    /**
     * [#10401] Which condition that is — an unpublished draft, or a declaration
     * that genuinely cannot be read. Optional: a deps bag wired without it (or a
     * deployment whose probe could not run) explains as `'unknown'`, the wording
     * that covers both. Never an input to the verdict — only to the prose.
     */
    unresolvedCause?: UnresolvedPostureCause;
  }>;
  /** The middleware's requiredPermissions AND-gate resolution for an operation. */
  requiredCaps: (meta: any, engineOperation: string) => string[];
  /**
   * The middleware's RLS filter composition (same inputs, same output). Asked
   * for the operation the door composes the explained verb's row-level
   * security for ({@link rlsOperationForVerb}): a lifecycle verb arrives as its
   * write class, every other verb as itself. `opts` is asked for the explained
   * person's own leg alone, as the read doors ask it (#46586).
   */
  computeRlsFilter: (
    sets: PermissionSet[],
    object: string,
    engineOperation: string,
    context: any,
    opts?: { pendingApproverReads?: boolean },
  ) => Promise<Record<string, unknown> | null | undefined>;
  /**
   * [#42596] The middleware's row-level-security collection (`collectRLSPolicies`)
   * for the explained principal, asked for the same operation as
   * {@link computeRlsFilter}. Names the held sets whose own row rules narrow a
   * read, as the `rls` layer's contributors (`explain-row-rule-sets.ts`).
   * Absent, those contributors stay empty.
   */
  collectRowRules?: RowRuleCollector;
  /** The middleware's merged FLS mask (field requiredPermissions folded in). */
  getFieldMask: (
    sets: PermissionSet[],
    object: string,
    fieldRequiredPermissions: Record<string, string[]>,
  ) => Record<string, { readable?: boolean; editable?: boolean }>;
  /**
   * [#9127] The middleware's EFFECTIVE partial-mask set for this caller — the
   * `partialRules` argument enforcement hands `FieldMasker.maskResults`, after
   * the explicit-deny exclusion. Keyed by field, valued by the rule that will
   * be applied.
   *
   * REQUIRED, deliberately. The field-mask decision has three outcomes
   * (deleted / partially masked / served whole) and the binary
   * {@link getFieldMask} can express only two, so an engine wired without this
   * would report a partially-masked field as fully hidden and a gate-less
   * rule field as fully readable — the exact misreport this dep exists to
   * close. An optional dep would have let a new embedder re-open it silently;
   * a required one makes the omission a compile error.
   *
   * Supply the enforcement composition, never a re-derivation of it: explain's
   * module contract is that it "matches enforcement by construction".
   */
  /**
   * [Ruling of record 6355206139] Does a grant `sets` holds carry an RLS
   * predicate for `object` on the operation class — the question the CRUD
   * middleware answers for the EXTERNAL OWD seam (`external-owd-grant-stamp.ts`)?
   * Asked only for an external principal. Absent → no grant speaks, so the
   * report shows the owner_only floor, the narrow reading.
   */
  externalGrantSpeaks?: (sets: PermissionSet[], object: string, opClass: 'read' | 'write', dataOp: string, context: any) => boolean;
  getPartialMaskRules: (
    sets: PermissionSet[],
    object: string,
    delegatorSets: PermissionSet[] | null,
  ) => Promise<Record<string, FieldMaskingRule>>;
  /**
   * The computed fields the read mask deletes for what they are computed
   * from — a field `mask` withholds or `partialRules` serves masked, read on
   * this record, through another computed field or through a reference —
   * for the principal `context` names: the enforcement composition
   * (`foldComputedFieldReads` over the posture, with
   * `resolveHopWithheldFields`), never a re-derivation. Absent → none are
   * reported, which under-reports and never widens; the plugin's own wiring
   * passes it.
   */
  getComputedFieldsWithheld?: (
    object: string,
    mask: Record<string, { readable?: boolean; editable?: boolean }>,
    partialRules: Record<string, FieldMaskingRule>,
    context: any,
  ) => Promise<Set<string>>;
  /**
   * The computed fields the step 2.5 write gate refuses when a payload names
   * them — the ones the caller is not served WHOLE (withheld for what they
   * read, hidden, or served only through their masking rule):
   * `computedFieldsNotServedWhole` over `computeQueryGuardFieldPerms`, the
   * gate's own composition (`computeForbiddenFieldWrites`), never a
   * re-derivation. The `fls` layer closes their edit channel. Absent → none
   * are closed this way; the plugin's own wiring passes it.
   */
  getComputedFieldsNotServedWhole?: (
    sets: PermissionSet[],
    object: string,
    delegatorSets: PermissionSet[] | null,
    context: any,
  ) => Promise<Set<string>>;
  /**
   * Configured additive baseline set NAMES (default `['member_default']`), for
   * attribution.
   *
   * [#7555] A list, not a name: the baseline is the app-declared set COMPOSED
   * with the platform's `member_default`, so a report that attributed only one
   * of them would label the other "resolved" — the vaguest bucket `viaOf` has,
   * on the grant most likely to be the answer to "why can this member read
   * anything at all".
   *
   * [Ruling of record 6355206139] The CONFIGURED list. An external principal
   * resolves `external_default` in its place, and the report attributes that
   * name instead (`humanBaselineFor`).
   */
  baselinePermissionSets: string[];
  /**
   * [#25107 · ADR-0090 D10] The tenancy posture enforcement runs under, the
   * one the delegated-principal prologue hands {@link delegatedOrganizationRefusal},
   * so an on-behalf-of context whose live organization the delegator's
   * membership does not back is explained as the denial the operation answers.
   *
   * REQUIRED, deliberately, as {@link getPartialMaskRules} is: an engine wired
   * without it would explain such a context as admitted, the misreport this
   * member exists to close, and a required member makes the omission a compile
   * error.
   */
  tenancyPosture: TenancyPosture;
  /**
   * [ADR-0090 D12, ruling of record 6663849489] The one admission the read
   * door makes beside the CRUD grant, for an operation the principal's sets do
   * NOT grant: a delegate reads the business units its admin scopes cover.
   * The middleware's own judgment (`delegatedUnitReadAdmission`), answering the
   * scope `id IN <the covered units>` the read is confined to, or null.
   *
   * Optional: a deps bag wired without it explains such a read as refused —
   * the answer from before the read was ruled, which over-refuses and never
   * widens. The plugin's own wiring passes it.
   */
  delegatedUnitReadScope?: (
    sets: PermissionSet[],
    object: string,
    engineOperation: string,
    context: any,
    delegatorSets: PermissionSet[] | null,
  ) => Promise<Record<string, unknown> | null>;
  /**
   * [#39485 · ruling 7402324742] The second admission the read door makes
   * beside the CRUD grant: the pending approver reads the records a pending
   * step waits on them for. The door's own judgment
   * (`pendingApproverUngrantedRead`): the scope `id IN <the vouched ids>`, or
   * the details directly under them (`detailOf` names the object under review), and
   * the requests that vouch for them, or null.
   *
   * Optional, as {@link delegatedUnitReadScope} is: absent, such a read is
   * explained as refused, which over-refuses and never widens.
   */
  pendingApproverReadScope?: (
    object: string,
    engineOperation: string,
    context: any,
    delegatorSets: PermissionSet[] | null,
  ) => Promise<{ scope: Record<string, unknown>; requestIds: readonly string[]; detailOf?: string } | null>;

  // ── [C2 / ADR-0095] Record-grained deps. All OPTIONAL: absent → the engine
  // stays object-level and byte-compatible. Present → the sharing / rls / owd /
  // tenant_isolation layers gain per-record attribution. Every one reuses an
  // enforcement code path so the row story cannot drift from execution. ──

  /**
   * The middleware's RLS composition, SPLIT into its two independent kernel
   * layers (the same `Layer0(tenant) AND Layer1(business)` the effective filter
   * is built from). Lets the tenant wall (Layer 0) and business RLS (Layer 1) be
   * attributed to a record separately. `undefined` return = engine cannot split.
   * Asked for the same operation as {@link computeRlsFilter} (the explained
   * verb through {@link rlsOperationForVerb}), so a `transfer`'s row story is
   * composed as the update the door composes it as.
   */
  computeLayeredRlsFilter?: (
    sets: PermissionSet[],
    object: string,
    engineOperation: string,
    context: any,
    opts?: { pendingApproverReads?: boolean },
  ) => Promise<{
    layer0: Record<string, unknown> | null;
    layer1: Record<string, unknown> | null;
    rowRulesBesidePendingStep?: Record<string, unknown>;
  }>;
  /** Fetch the one record under a system context (organization_id / owner_id + fields for filter matching). */
  fetchRecord?: (object: string, recordId: string, engineOperation: string) => Promise<Record<string, unknown> | null>;
  /** The sharing service's own read-filter contribution for the object (owner-match OR granted-ids), same as enforcement AND-s in. */
  sharingReadFilter?: (object: string, context: any) => Promise<unknown | null>;
  /**
   * [ADR-0155 D4, Q2 as ruled] Of the record ids the record pass judges, the
   * ones a fixed-read leaf (`SharedRecordIds`) in {@link sharingReadFilter}
   * holds: one indexed read under the leaf's own fixed predicate, keyed by the
   * ids, the read `checkEdit` makes for one. The pass resolves the leaf at the
   * record with it (`explain-fixed-read-leaf.ts`), so the matcher and the
   * published `rowFilter` see the record's id or no share arm, ⛔ never the
   * leaf. Absent, a filter that carries a leaf is refused in ADR-0139 D3's
   * envelope; a rejection is the read filter failing.
   */
  resolveFixedReadLeaf?: FixedReadLeafRecordResolver;
  /**
   * [ADR-0139 D7] Of the records of a parent object a task or note points at,
   * the ones the explained principal can read: one read of the parent object
   * under that principal's context, keyed by the ids. The pass resolves a
   * primary-record arm in {@link sharingReadFilter} at the record with it
   * (`explain-primary-record-arm.ts`). Absent, a filter that carries such an
   * arm is refused; a rejection is the read filter failing.
   */
  resolveReadableParentRecord?: ReadableParentRecordResolver;
  /** [ADR-0155 D4] Where the record pass logs its refusal of a fixed-read leaf, once per log. */
  fixedReadLeafRefusalLog?: ReadableIdsRefusalLog;
  /**
   * [#26188 · ADR-0057] Is a hierarchy resolver mounted (the
   * `hierarchy-scope-resolver` service, which record sharing brings)?
   * Without one the sharing service evaluates a
   * hierarchy read depth as 'own', and the depth layer's record cell says so
   * instead of blaming the depth. Absent → not known, and the cell reads as
   * before.
   */
  hierarchyResolverMounted?: () => boolean;
  /**
   * [ADR-0090 Addendum] How enforcement applies a hierarchy depth: the sharing
   * service's own answer, the one its owner match reads. The depth layer names
   * the units of a depth only as far as it applies them. Absent → not known,
   * and the layer says nothing about units.
   */
  hierarchyDepthSupport?: () => HierarchyDepthSupport | undefined;
  /**
   * The concrete `sys_record_share` rows attached to the record (for `rules[]`
   * attribution).
   *
   * `access_level` stays wider than the authorable `read`/`edit`: explain
   * REPORTS stored rows, and a `full` row written before #3865 retired that
   * level (normalised to `edit` by the sharing plugin's boot backfill) must
   * still be explainable rather than crash the panel.
   */
  listRecordShares?: (
    object: string,
    recordId: string,
    context: any,
  ) => Promise<Array<{ id?: string; recipient_type?: string; recipient_id?: string; access_level?: 'read' | 'edit' | 'full'; source?: string; source_id?: string; rule_name?: string }>>;
  /**
   * [ADR-0170 D4] What each of those rows gives the principal where it names a
   * business unit, in the rows' order, and `null` for a row that names none:
   * plugin-sharing's own answer, by the match its gates enforce. Optional: a
   * deps bag wired without it reports a unit row as evaluated and `neutral`, as
   * before; a throw counts as no answer.
   */
  unitShares?: (object: string, shares: readonly UnitShareRow[], context: any) => Promise<ReadonlyArray<UnitShareAnswer | null>>;
  /**
   * [ADR-0155 ② ruled R2] Why share grants do not count on the object, or
   * `null` when they do: the sharing service's own verdict
   * (`SharingService.shareGrantsInertReason`), the one its read scope, its
   * write gate and its grant doors read. Where it names a reason, every share
   * attached to the record is reported `neutral` and the sharing layer's
   * detail says why. Optional: a deps bag wired without it reports shares as
   * before; a throw counts as no answer.
   */
  shareGrantsInertReason?: (object: string) => string | null | undefined;
  /**
   * [#26180] The pending approval requests that grant the principal READ of
   * the record while their step is pending (`SharingService.listApprovalReadGrants`,
   * the same answer the sharing read filter ORs in). Each is attributed on the
   * sharing layer as a read share "via approval request N". Optional: a deps
   * bag wired without it attributes no approval, as before.
   */
  listApprovalReadGrants?: (object: string, recordId: string, context: any) => Promise<string[]>;
  /**
   * The reason of the answer for one record and [ADR-0117 D7] the companies
   * behind it, from what the record pass found (`explain-company.ts`). Handed
   * over only for a question about one record; without it the report has neither.
   */
  explainStory?: (story: RecordStory) => Promise<ToldStory>;
  /**
   * [ADR-0117 D7] The companies alone, for a deps bag built before
   * `explainStory`: the report then has no `reason` of its own beside them. Not
   * asked where `explainStory` is given, which answers both.
   */
  explainCompanies?: (story: RecordStory) => Promise<ExplainCompanies | undefined>;
  /**
   * [ADR-0168 D3.1] Does the object's default visibility admit the principal to
   * the record for the company it is marked with (`company`), or for everyone
   * where the organization has fewer than two companies (`every`)?
   * plugin-sharing's own answer (`SharingService.ownCompanyDefaultAdmits`), the
   * arm its gates enforce. Optional: a deps object without it names no company.
   */
  ownCompanyDefaultAdmits?: (object: string, recordId: string, context: any, opClass: 'read' | 'write') => Promise<'company' | 'every' | null>;
  /** The sharing service's per-record UPDATE gate (`canEdit`) — the by-construction verdict for update operations. */
  canEditRecord?: (object: string, recordId: string, context: any) => Promise<boolean>;
  /**
   * [ADR-0111 D3] The sharing service's per-record DELETE gate (`canDelete`) —
   * the by-construction verdict for a delete operation. Narrower than
   * `canEditRecord`: an edit-level share opens update but not delete, so the
   * explanation for a `delete` must consult this rather than the update gate.
   */
  canDeleteRecord?: (object: string, recordId: string, context: any) => Promise<boolean>;
  /**
   * [Ruling of record 7288570890, option C] Whether the sharing service is
   * installed, record id or not. Delete on an object that declares
   * `public_read_write` with an owner column follows the record's owner only
   * where it is, so the `owd_baseline` layer reads that delete as
   * owner-scoped only then (`describeOwdFor`). Absent reads as not installed.
   */
  sharingServiceWired?: boolean;
  /**
   * [#5493 / ADR-0105 D3] The by-id write gate's DEFERRAL: whether an
   * APP-AUTHORED row-level policy admits the row for the refusing gate's verb
   * (`ISecurityService.checkAuthoredRowWrite`, reached through the sharing
   * service's own probe). The sharing middleware asks it only after its
   * per-record gate refused the row, and only the literal `admit` lifts that
   * refusal: the row then goes on to the pre-image gate, which is the
   * row-level security this report's `rls` layer explains.
   *
   * Asked on the same condition here: for a by-id `update` or `delete` whose
   * gate above ({@link canEditRecord} / {@link canDeleteRecord}) answered
   * `false`, with that gate's verb and the context being EXPLAINED, and for a
   * `transfer` as an `update` (its door is the by-id update of `owner_id`,
   * which the update gate judges). Every
   * other answer leaves the refusal standing, and so does a rejection: the
   * door's probe catches its own failure and keeps its refusal, so a failing
   * probe is not a failing request and is not reported as one.
   *
   * Optional: a deps bag wired without it reports the gate's refusal as the
   * write verdict, as before.
   */
  probeAuthoredRowWrite?: (
    object: string,
    recordId: string,
    operation: AuthoredRowWriteOperation,
    context: any,
  ) => Promise<AuthoredRowWriteVerdict | string>;
  /**
   * [ADR-0055] The master-detail write check's own answer for a by-id UPDATE
   * of `recordId` by `context`: `ISecurityService.checkControlledByParentWrite`,
   * the composition step 2.8 of the write path runs. On a
   * `controlled_by_parent` record the per-record sharing gates above abstain
   * (the object's effective model is `public`), so they cannot be a write's
   * verdict there: this check is, and the door refuses on every outcome but
   * `allow` and `not_applicable`.
   *
   * Asked for every by-id write step 2.8 runs the check on
   * ({@link MASTER_CHECKED_BY_ID_WRITES}: `update`, `delete`, `transfer`,
   * `restore`, `purge`) of a record that exists, with the context being
   * EXPLAINED. The update's answer is each of those writes' answer: the check
   * judges EDIT access to the master whatever the record's own verb, and reads
   * the verb only to pick its `insert` branch. The member holds the
   * `controlled_by_parent` predicate, so the engine keeps no second copy of it:
   * `not_applicable` leaves the report exactly as it was. A rejection (a
   * context the write path refuses, or a store fault) is a dependency fault,
   * reported fail-closed.
   *
   * Optional: a deps bag wired without it explains each write from the sharing
   * gates alone, as before, and claims nothing about a master.
   */
  checkControlledByParentWrite?: (
    object: string,
    recordId: string,
    context: any,
  ) => Promise<ControlledByParentWriteOutcome>;
  /**
   * [ADR-0142 D3] Is `userId` a member of queue `queue` in `organizationId`?
   * The queue service's holder check — the question the sharing service's
   * queue basis asks of a record that sits in a queue (`owner_id` empty,
   * `queue` set). Optional: absent, a record's queue is not reported.
   */
  queueMember?: (userId: string, queue: string, organizationId: string | null) => Promise<boolean>;
  /**
   * [ADR-0142 D4] The tri-state sharing write verdict for the record, the one
   * the ownership gate reads to admit a CLAIM (an update of an unowned
   * record's `owner_id` to the principal) without the transfer grant: only
   * `allow` admits it. Asked for a `transfer` explanation of an unowned
   * record. Optional: absent, no claim is reported.
   */
  claimVerdict?: (object: string, recordId: string, context: any) => Promise<'allow' | 'deny' | 'abstain' | string>;
  /**
   * [#21771] Enforcement's own read question for an addressed by-id write:
   * would the read door, asked by this principal, NOT return the record?
   * `true` only for absence; a read-time policy refusal answers `false`, and a
   * store fault propagates — exactly as the write path asks it, so the
   * explanation cannot drift from the answer the write gets.
   *
   * [#22571] Asked for every explained verb whose door is a by-id update or
   * delete, read through {@link rlsOperationForVerb}: `update`, `delete`, and
   * the lifecycle verbs that map onto them (`transfer` and `restore` onto
   * update, `purge` onto delete).
   *
   * [ADR-0055] Asked for a record-grained read too, of a
   * `controlled_by_parent` record the rest of the read's row story admits: the
   * read door also scopes such a record by its master, a leg no other
   * dependency here answers, so the door's own answer is what the read verdict
   * takes ({@link applyRecordAttribution}).
   *
   * [#22792] Asked first of the ASKER, for every record-grained
   * self-explanation: whether the explanation may say the record exists is
   * decided by the read access of whoever asked for it, not by the explained
   * principal's (the asker gate in the engine's record pass). [#22851] An
   * asker explaining ANOTHER principal is asked the same caller-context by-id
   * read through the security service's own binding, where a declared refusal
   * counts as "cannot read" too (ruling C); this dependency keeps the write
   * path's notion, which a principal explaining itself is asked when its
   * caller hands no classified read of its own (`ExplainAsker.self`, through
   * which a refused read is answered for every record id alike).
   */
  recordAbsentToCaller?: (object: string, recordId: string, context: any) => Promise<boolean>;
  /**
   * [ruling 6429330267] The same question as the by-id write doors ask it, on
   * the write's behalf (`askedByAWrite`, `@objectstack/core`): a record the
   * principal reads by a right to read alone is absent here, and its write is
   * refused. Asked of a by-id write whose principal does read the record.
   */
  recordAbsentToWrite?: (object: string, recordId: string, context: any) => Promise<boolean>;
}

export interface ExplainInput {
  object: string;
  operation: ExplainOperation;
  /** Execution context of the principal being EXPLAINED (not the caller). */
  context: any;
  /**
   * [C2 / ADR-0095] Optional id of ONE concrete record to explain at row
   * granularity. Omitted → object-level (the report is byte-identical to the
   * pre-C2 engine). Present → the row-scoped layers gain a `record` attribution,
   * the tenant wall surfaces as the `tenant_isolation` Layer 0, every layer is
   * tagged with its `kernelTier`, the principal's `posture` is resolved, and the
   * decision carries a top-level `record` verdict.
   */
  recordId?: string;
}

/** The ADR-0091 `valid_until` of a grant row, as the panel prints it. */
function untilOfGrantRow(r: any): string | undefined {
  const v = r?.valid_until ?? r?.validUntil;
  return v == null || v === '' ? undefined : String(v);
}

/**
 * [commit 42b05af89] One entry of the shared "held but not resolving, because X"
 * vocabulary (the internal counterpart of the spec contract's
 * `contributors[].state`): a grant row the principal HOLDS that the resolver
 * fail-closed DROPPED, with the closed reason enumeration naming why —
 * `expired` (ADR-0091 D2 validity window) or `deactivated` (ADR-0049 / #8613
 * switch, read from the `sys_metadata_activation` ledger). `until` is the window bound, present only for
 * the expired reason. One array, one reason discriminant — deliberately NOT a
 * sibling array per cause (maintainer ruling 2026-08-18).
 */
export interface DroppedGrant {
  kind: 'position' | 'permission_set';
  name: string;
  state: 'expired' | 'deactivated' | 'removed';
  until?: string;
  /** [ADR-0168 D3.2] For `removed`: the held position the organization's adjustment took the set off. */
  position?: string;
}

/**
 * [#6352 / ADR-0091 D2/D3 / commit 42b05af89] The explain-ONLY provenance pass: the
 * annotations the panel prints that the authorization resolver, correctly,
 * throws away.
 *
 * This is presentation, not aggregation. It decides nothing about who is
 * authorized — `resolveUserAuthzGrants` has already decided that, and this pass
 * never feeds `positions` / `permissions` / the `platform_admin` derivation. It
 * only re-reads the same rows to answer questions the resolver's output
 * cannot express, because the resolver's output is by construction the set of
 * grants that DID resolve:
 *
 *  - **expired** — a row whose `valid_until` has passed, so the panel can say
 *    "held until … — expired" instead of silently omitting a grant the admin
 *    knows they granted. This is "why did access DISAPPEAR", and only a dropped
 *    row can answer it.
 *  - **deactivated** (commit 42b05af89) — a row whose position or permission
 *    set is switched off (ADR-0049 / #8613), so the grant stopped resolving
 *    for everyone holding it. The switch is the activation ledger's
 *    (`sys_metadata_activation`, ADR-0126 §3 regime C as ADR-0131 D6 amends
 *    it), asked through the resolver's own read (`readDisabledCatalogNames`),
 *    so explain and enforce cannot disagree; a catalog row's `active` column
 *    is not read. Deactivation is an incident-response control with no date on the
 *    user's own grant row, so without this state the set is simply ABSENT and
 *    explain answers like the grant never existed — the exact silence the
 *    contributor-attribution feature exists to prevent.
 *  - **delegated** — the `delegated_from` provenance of a row that DID resolve,
 *    so a position can be attributed "via delegation from X, until Y".
 *
 * All verdicts come from the SAME shared reads the resolver uses
 * (`isGrantActive` / `isGrantExpired` for the ADR-0091 window,
 * `readDisabledCatalogNames` for the ADR-0049 switch, the security catalog
 * (`securityCatalogReaderOf`) for whether a set exists — all
 * `@objectstack/core`) — one implementation of each rule, consulted twice,
 * never re-derived here.
 *
 * A row that is BOTH expired and deactivated reports `expired`: the window
 * verdict is judged on the user's own grant row, the same order the resolver
 * drops in, and each dropped row carries exactly one reason (closed enum).
 *
 * Boundary (the ruling's cheaper sketch, deliberately): deactivation is
 * re-read for the grants this pass already walks — `sys_user_position` rows
 * and direct `sys_user_permission_set` grants. A deactivated position held via
 * role projection, or a deactivated SET reached only through an active
 * position's `permissionSets`, is not re-derived here — that would replicate
 * the resolver's aggregation, which is the design this pass exists to avoid.
 */
async function collectGrantProvenance(
  ql: any,
  userId: string,
  nowMs: number,
  tenantId?: string,
): Promise<{
  droppedGrants: DroppedGrant[];
  delegatedPositions: Array<{ name: string; from: string; until?: string }>;
  directGrantUntil: Record<string, string | null>;
}> {
  const droppedGrants: DroppedGrant[] = [];
  const delegatedPositions: Array<{ name: string; from: string; until?: string }> = [];
  let directGrantUntil: Record<string, string | null> = {};

  try {
    const rows = await ql.find('sys_user_position', { where: { user_id: userId }, limit: 500, context: SYSTEM_CTX });
    // Window-ACTIVE position names — held now, so the only thing that can
    // still drop them is the catalogue `active` switch, checked below.
    const heldPositionNames = new Set<string>();
    for (const r of Array.isArray(rows) ? rows : []) {
      const p = String((r as any)?.position ?? '');
      if (!p) continue;
      if (isGrantActive(r, nowMs)) {
        heldPositionNames.add(p);
        const from = (r as any)?.delegated_from;
        if (from != null && from !== '') {
          delegatedPositions.push({ name: p, from: String(from), until: untilOfGrantRow(r) });
        }
      } else if (isGrantExpired(r, nowMs)) {
        // Pending (future `valid_from`) rows are inactive but NOT expired — they
        // are not reported, because nothing was lost yet.
        droppedGrants.push({ kind: 'position', name: p, state: 'expired', until: untilOfGrantRow(r) });
      }
    }
    // [commit 42b05af89 / ADR-0049] A held position the activation ledger
    // switched off was dropped by the resolver (step 6a) — report it instead of
    // letting it vanish. The resolver's own ledger read, so a name with no
    // ledger row is in effect here exactly as it is there.
    if (heldPositionNames.size > 0) {
      const disabled = await readDisabledCatalogNames(ql, Array.from(heldPositionNames), []);
      for (const n of heldPositionNames) {
        if (disabled.positions.has(n)) droppedGrants.push({ kind: 'position', name: n, state: 'deactivated' });
      }
      // [ADR-0168 D3.2] Beside it: a set the organization's adjustment took off
      // a held position — the one position function's own `removed` list.
      const catalog = securityCatalogReaderOf(ql);
      for (const n of catalog ? heldPositionNames : []) {
        if (disabled.positions.has(n)) continue;
        const entry = await catalog!.resolve('position', n);
        if (!entry) continue;
        for (const set of (await positionGrantedSets(catalog!, entry)).removed) {
          droppedGrants.push({ kind: 'permission_set', name: set, state: 'removed', position: n });
        }
      }
    }
  } catch { /* table unavailable → no provenance to report */ }

  try {
    const rows = await ql.find('sys_user_permission_set', { where: { user_id: userId }, limit: 500, context: SYSTEM_CTX });
    // [ADR-0131 D4] A grant names its set (`permission_set`); one that names
    // nothing ({@link grantSetNameOf}) reports nothing — it resolves no set.
    const grantRows = (Array.isArray(rows) ? rows : []).filter((g: any) => grantSetNameOf(g) !== undefined);
    const expiredRows = grantRows.filter((g: any) => !isGrantActive(g, nowMs) && isGrantExpired(g, nowMs));
    // Window-ACTIVE direct grants: resolvable unless the SET's catalogue row is
    // deactivated — the one remaining reason the resolver drops them (step 6b).
    const activeRows = grantRows.filter((g: any) => isGrantActive(g, nowMs));
    if (expiredRows.length > 0 || activeRows.length > 0) {
      // [ADR-0131 D3/D4] A grant's set is the security catalog's definition of
      // the name it carries — the one the resolver grants (step 6). A name the
      // catalog does not hold resolves nothing either way, so it is reported
      // neither as expired nor as deactivated: there is no set to lose.
      const catalog = securityCatalogReaderOf(ql);
      // [ADR-0150 D3, D8 R1] Each grant row's set, asked as the resolver asks
      // it: the package the grant names, else no caller
      // (`storedPermissionSetScope`) — keyed by row, since two rows of one
      // name may name two holders.
      const holderOf = new Map<unknown, string | null>();
      for (const g of [...expiredRows, ...activeRows]) {
        const n = grantSetNameOf(g) as string;
        const entry = catalog ? await catalog.resolve('permission', n, storedPermissionSetScope((g as any).permission_set_package)) : undefined;
        if (entry) holderOf.set(g, catalogEntryAddress(entry).packageId);
      }
      for (const g of expiredRows) {
        const n = grantSetNameOf(g) as string;
        if (holderOf.has(g)) droppedGrants.push({ kind: 'permission_set', name: n, state: 'expired', until: untilOfGrantRow(g) });
      }
      // [commit 42b05af89 / ADR-0049] Whether a held set is switched off is the
      // activation ledger's answer, read once for every name a window-active
      // grant carries — the resolver's own read, and [ADR-0150 D4] judged per
      // holder: the one each grant resolved to. Several grant rows can name
      // one deactivated set; the fact is reported once per name.
      const heldActive = activeRows.filter((g: any) => holderOf.has(g));
      const activeNames = [...new Set(heldActive.map((g: any) => grantSetNameOf(g) as string))];
      if (activeNames.length > 0) {
        const disabled = await readDisabledCatalogNames(ql, [], activeNames);
        const reported = new Set<string>();
        for (const g of heldActive) {
          const n = grantSetNameOf(g) as string;
          if (reported.has(n) || !permissionSetSwitchedOff(disabled, holderOf.get(g), n)) continue;
          reported.add(n);
          droppedGrants.push({ kind: 'permission_set', name: n, state: 'deactivated' });
        }
        // [#41642] When each direct grant ends is read only off the rows that
        // CONFER their set, as the resolver counts them (§6b): resolved by the
        // catalog (`holderOf`), not a stale column beside a grant bound to that
        // holder, and not switched off at that holder. A row that confers
        // nothing never lengthens, or opens, the end the dialog shows.
        directGrantUntil = directGrantEnds(conferringGrantRows(activeRows, holderOf, grantRows, disabled), tenantId);
      }
    }
  } catch { /* table unavailable → no provenance to report */ }

  return { droppedGrants, delegatedPositions, directGrantUntil };
}

/**
 * Reconstruct an evaluation context for an arbitrary user, for the explain API's
 * `userId` parameter. The caller-facing authorization for explaining OTHERS
 * lives in the route/service wrapper (`explainAccessForCaller`), not here.
 *
 * [#6352] **The authorization aggregation is not implemented here.** It is
 * `@objectstack/core`'s `resolveUserAuthzGrants` — the userId-driven core of
 * `resolveAuthzContext`, i.e. the exact function every inbound request resolves
 * through, called with the exact arguments (`ql`, `userId`, the ADR-0091 clock).
 * So the positions (`sys_member` role projection + `sys_user_position` + the
 * ADR-0090 D5 `everyone` anchor), the permission-set names (user-bound AND
 * position-bound), the ADR-0091 validity windows, the ADR-0068 D2 `platform_admin`
 * derivation, the ADR-0095 posture rung and the ADR-0105 D2 `accessible_org_ids`
 * are all ONE implementation, not two kept in step by comment.
 *
 * This used to be a hand-written mirror whose only guarantee was two comments
 * saying it matched. It did not: measured over identical rows it dropped the
 * `sys_member` role positions, every position-bound permission set
 * (`sys_position_permission_set`), the `ai_seat` synthesis, `systemPermissions`
 * and the posture rung — so a user whose grants arrive through a POSITION was
 * explained as holding nothing, and the panel reported a deny that enforcement
 * did not make. That is the failure mode the panel exists to prevent, so the
 * mirror is gone rather than pinned.
 *
 * What stays explain-side is presentation only, and additive: the dropped-grant
 * (expired / deactivated) and delegated row annotations
 * ({@link collectGrantProvenance}), and `hasPlatformAdminGrant`, which is now
 * READ OFF the resolver's own posture verdict instead of being recomputed from
 * the grant rows.
 *
 * [#20515] `tenantId` is the organization the user is resolved IN, handed to
 * the resolver exactly as enforcement hands it — the resolver applies an
 * organization-scoped grant only while its organization is the active tenant,
 * and with no tenant only the global grants. There is no "every organization"
 * reading: the explainer used to get one by passing no tenant, which is the
 * very resolution that kept a removed member's grants. Each caller passes the
 * organization it is explaining in — the live principal's for a delegator
 * ({@link resolveDelegatorContext}), the caller's own for the explain API.
 * [#20580] The explain API passes the caller's organization only once
 * `vetOrganizationClaim` (`@objectstack/core`) has let it stand for the
 * explained user, as enforcement does for that user's session claim: this
 * function passes on what it is handed and vets nothing itself.
 * Omitted, the context is the user with NO active organization. The returned
 * context still carries no `tenantId` of its own; a caller that needs one sets
 * it, as {@link resolveDelegatorContext} does, and as the explain API does
 * (#20604) with the organization it resolved the user in.
 */
export async function buildContextForUser(
  ql: any,
  userId: string,
  nowMs: number = Date.now(),
  tenantId?: string,
): Promise<any> {
  // [#11971] ⭐ Ruled bypass of the #11633 leg-B grants cache (maintainer
  // acceptance 2026-08-25): the explainer is the tool an administrator uses to
  // VERIFY that a revocation took effect. An explainer answering from cache
  // would explain a state that no longer exists — and would do it at exactly
  // the moment someone is checking. `explain` therefore takes the force-fresh
  // path unconditionally, whatever `OS_AUTHZ_GRANTS_CACHE_TTL_MS` says.
  const grants = await resolveUserAuthzGrants(ql, userId, { tenantId, nowMs, bypassGrantsCache: true });
  const { droppedGrants, delegatedPositions, directGrantUntil } = await collectGrantProvenance(ql, userId, nowMs, tenantId);
  return {
    ...contextOfUserGrants(userId, grants),
    droppedGrants,
    delegatedPositions,
    directGrantUntil,
    // [ADR-0068 D2] Not a second derivation: `derivePosture` returns
    // PLATFORM_ADMIN if and only if the resolver saw the unscoped
    // `admin_full_access` USER grant, so this reads that one verdict back.
    hasPlatformAdminGrant: grants.posture === 'PLATFORM_ADMIN',
  };
}

/**
 * The evaluation context the resolver's envelope (`resolveUserAuthzGrants`)
 * describes for `userId`: the enforcement half of {@link buildContextForUser},
 * which adds the explain-only annotations to it. Read by the organization
 * wall an app-authored elevation meets, which resolves the delegator it acts
 * for through the resolver's own cache (`app-automation-wall-delegator.ts`).
 * It lives in `@objectstack/core`, beside the resolver, and is re-exported here.
 */
export { contextOfUserGrants };

/**
 * [#26641] The `sys_user` row a user id names, read under the system context,
 * or `null` when no row has that id. The one existence read of a user the
 * explainer makes: {@link resolveDelegatorContext} asks it of a delegator, and
 * the explain API (`explainAccessForCaller`) asks it of the user it was asked
 * to explain. Each needs it for the same reason: {@link buildContextForUser}
 * resolves a principal for ANY id, because the resolver synthesises the
 * baseline anchor and sets for an id no row has.
 *
 * A read that throws is not absence, so this function does not catch: each
 * caller decides what a failed read means. The delegator path fails closed and
 * reads it as `missing`; the explain API lets it propagate as a fault rather
 * than answer that the user does not exist.
 */
export async function readSysUserRow(ql: any, userId: string): Promise<any | null> {
  return (await ql.findOne('sys_user', { where: { id: userId }, context: SYSTEM_CTX })) ?? null;
}

/**
 * [ADR-0090 D10] Result of resolving the delegator behind an on-behalf-of
 * principal. `none` = no delegation link; `missing` = the link names a user that
 * does not exist (the caller must fail CLOSED — see {@link resolveDelegatorContext});
 * `resolved` = the delegator's reconstructed evaluation context.
 */
export type DelegatorResolution =
  | { kind: 'none' }
  | { kind: 'missing'; userId: string }
  | { kind: 'resolved'; context: any };

/**
 * [ADR-0090 D10 — agent intersection] Resolve the evaluation context of the USER
 * behind an agent/service principal that acts `onBehalfOf` them. The effective
 * permission of the delegated principal is the INTERSECTION of its own grants
 * and this delegator's grants (confused-deputy prevention) — never the union —
 * so every enforcement layer combines the two set-lists with AND.
 *
 * Semantics this helper pins down (single-sourced for the middleware AND the
 * explain engine so enforcement and its explanation can never drift):
 *
 *  - **Fail-closed on a dangling link (edge b).** A `missing` delegator must be
 *    reported as such by the caller and denied — NOT resolved to empty sets:
 *    `resolvePermissionSetsForContext` synthesises the additive `member_default`
 *    baseline for ANY `userId`, so a deleted delegator would otherwise still
 *    intersect against baseline-level access. The `sys_user` existence check is
 *    the only correct fail-closed point.
 *  - **Tenant-scoped bags are inherited from the live principal, and the
 *    inheritance still WINS.** The delegated operation runs in the live
 *    principal's organization, so `tenantId` / `org_user_ids` carry over —
 *    delegator-side RLS that substitutes them then compiles faithfully instead
 *    of collapsing to the deny sentinel. [#25107] That the delegator belongs to
 *    that organization is not assumed here: on a walled posture it is the
 *    precondition {@link delegatedOrganizationRefusal} vets, and every reader of
 *    this resolution asks it before it uses the delegator (the operation
 *    prologue refuses the operation, each probe answers that refusal). Since #6352, `buildContextForUser` returns the resolver's
 *    own `org_user_ids`; the live principal's org peer set is the answer the
 *    delegated request runs under, so the assignment below overwrites it
 *    exactly as before. The delegator's GRANTS are the one tenant-scoped thing
 *    resolved rather than copied: since #20515 they are resolved IN the live
 *    principal's organization, so a delegator grant scoped to that organization
 *    applies and one scoped to any other does not.
 *    `accessible_org_ids` (ADR-0105 D2) is the exception: it is resolved from
 *    the DELEGATOR's own memberships by `buildContextForUser`, never inherited,
 *    because inheriting it would widen a delegated read past the organizations
 *    the delegator actually belongs to.
 *  - **Person-specific membership bags (`rlsMembership`) are left unresolved.**
 *    Absent → the RLS compiler's fail-closed substitution NARROWS the
 *    delegator's row set, never widens it — safe by construction. #6352 routed
 *    the delegator through the shared resolver (`resolveUserAuthzGrants`), which
 *    closed the positions / permission-set / posture half of this gap; the
 *    team/territory bags are not part of that envelope on either side, so they
 *    remain a follow-up for the `RlsMembershipResolver` contract rather than for
 *    this function.
 *  - **One hop only (edge a).** The `onBehalfOf` shape carries a single delegator
 *    id with no nested link, so a transitive agent→service→user chain is not
 *    representable in one context. Intersecting against the immediate delegator
 *    is a safe lower bound on the true multi-hop intersection (each hop only
 *    narrows), so this never escalates; true chain-walk is a producer-side
 *    follow-up that collapses the chain to the ultimate human delegator.
 *  - **Trigger is the LINK, not the label (edge d).** A `service` acting for a
 *    user is the identical confused-deputy risk as an `agent`; both intersect.
 *    `principalKind` stays advisory. `human`/`system`/`guest` never carry
 *    `onBehalfOf` in practice, so they are unaffected.
 */
export async function resolveDelegatorContext(
  ql: any,
  context: any,
  nowMs: number = Date.now(),
): Promise<DelegatorResolution> {
  const oboId = context?.onBehalfOf?.userId;
  if (!oboId) return { kind: 'none' };
  let user: any = null;
  try {
    user = await readSysUserRow(ql, oboId);
  } catch {
    user = null;
  }
  if (!user) return { kind: 'missing', userId: String(oboId) };
  // [#20515] The delegator's GRANTS are resolved in the live principal's
  // organization — the organization the delegated request runs in, which this
  // function already hands the delegator's context below. Resolved with no
  // tenant, the delegator leg would hold only global grants (and before the
  // resolver's no-tenant rule, every organization's), never the grants the
  // delegator actually holds where the request runs.
  const liveTenantId = typeof context?.tenantId === 'string' && context.tenantId !== ''
    ? context.tenantId
    : undefined;
  const dctx = await buildContextForUser(ql, oboId, nowMs, liveTenantId);
  // Inherit tenant-scoped substitution bags from the live principal: the
  // organization the operation runs in, which the delegator's membership must
  // back on a walled posture ({@link delegatedOrganizationRefusal}).
  if (context?.tenantId != null) dctx.tenantId = context.tenantId;
  if (context?.org_user_ids != null) dctx.org_user_ids = context.org_user_ids;
  // [ADR-0053 D-D1 item 14] ...with that organization's zone, so the two legs
  // of one delegated read put a bare day of one rule at the same instant.
  if (context?.timezone != null) dctx.timezone = context.timezone;
  // [ADR-0105 D2] The delegator's own org access set is NOT inherited — it is
  // the delegator's membership that bounds a delegated read, and
  // `buildContextForUser` resolves it for them. Inheriting the live principal's
  // set would widen the delegator past their own memberships.
  if (user.email != null && user.email !== '') dctx.email = user.email;
  return { kind: 'resolved', context: dctx };
}

/**
 * [#25063 · ADR-0090 D10] The organization a delegated operation is REFUSED
 * in: the live principal's active organization, answered where the
 * delegator's own membership does not back it on this tenancy posture, and
 * `undefined` where the operation may run there.
 *
 * A delegated operation runs in the live principal's organization and is
 * bounded by the delegator's scope; {@link resolveDelegatorContext} hands the
 * delegator that organization. On a walled posture the bound holds only while
 * the delegator is a member of it, so the delegated-principal prologue
 * (`resolveOperationPrincipals`) refuses every verb where this answers an
 * organization. [#25106 / #25107] Every reader that resolves a delegator on
 * its own asks it too, at the prologue's point (a delegator that resolved,
 * before its sets resolve), and answers that refusal: the raw-SQL read scope
 * the deny sentinel, the admission probes `false`, the field projections no
 * field, the explanation a denial, the narrowing diagnostic nothing.
 *
 * It is {@link vetOrganizationClaim} asked once, with the prologue's inputs:
 * the live organization (`context.tenantId`) and the delegator's OWN
 * memberships (`accessible_org_ids`, never inherited). [ADR-0093 D8.1, as
 * amended] The rule holds under every posture, `single` included — the posture
 * is still passed and no longer decides it. A context with no active
 * organization is not this rule's (ADR-0123 D2). ⛔ Not a second spelling of the membership rule: a
 * reader that needs it calls this, and this calls the one function that
 * spells it.
 */
export function delegatedOrganizationRefusal(
  context: any,
  delegatorContext: any,
  tenancyPosture: TenancyPosture,
): string | undefined {
  const liveOrganization =
    context?.tenantId != null && context.tenantId !== '' ? String(context.tenantId) : undefined;
  if (liveOrganization === undefined) return undefined;
  return vetOrganizationClaim(liveOrganization, delegatorContext?.accessible_org_ids ?? [], tenancyPosture) === undefined
    ? liveOrganization
    : undefined;
}

/** The names of a depth in one row, for a report that shows one. `company` goes by another key than its neighbours. */
const SCOPE_ORDER = ['own', 'own_and_reports', 'unit', 'unit_and_below', 'company', 'org'] as const;

/**
 * [ADR-0090 D10] The NARROWER of two access-depth scopes (min rank). Unknown
 * values clamp to the narrowest (`own`, fail-closed). Used to intersect the
 * agent's and the delegator's effective read/write depth so the stash that
 * flows to plugin-sharing carries the tighter of the two.
 */
export function narrowerScope(a: string, b: string): string {
  const rank = (s: string): number => {
    const i = SCOPE_ORDER.indexOf(s as (typeof SCOPE_ORDER)[number]);
    return i < 0 ? 0 : i;
  };
  return rank(a) <= rank(b) ? a : b;
}

/**
 * [ADR-0090 D10 — maintainer ruling 2026-09-08, option 1] The depth the
 * DELEGATED principal's own leg contributes, and whether that leg is what
 * narrowed the read.
 *
 * **The rule: a ceiling that says nothing subtracts nothing.** `ceilingScope`
 * is `PermissionEvaluator.getDeclaredScope` — `undefined` when every set the
 * delegated principal holds is silent about depth. Silence is "no opinion", so
 * this leg contributes NO owner narrowing (`'org'`) and every row bound comes
 * from the delegator's leg, which plugin-sharing AND-s in beside it. A ceiling
 * that DOES declare a depth contributes exactly that depth, unchanged.
 *
 * ⚠️ This is deliberately NOT `narrowerScope(ceiling, delegator)`. The
 * OWD/sharing owner-match is IDENTITY-scoped: `__readScope` bounds the AGENT
 * identity's owner-match and `__delegatorReadScope` bounds the DELEGATOR's, and
 * the true intersection is the AND of the two filters (`sharing-plugin.ts`).
 * Folding the minimum into this leg would scope the agent identity to the
 * delegator's depth — `owner_id = agentId` at the delegator's depth — hiding
 * the very rows the delegator legitimately owns.
 *
 * Why the rule exists, in one measurement: `mcp_agent_data_read` /
 * `mcp_agent_data_write` are pure CAPABILITY ceilings — `{'*': {allowRead:
 * true, …}}`, no `readScope`, no `viewAllRecords`, and their own doc comment
 * says "NO row-level security … all row/owner/tenant narrowing comes from the
 * delegating user". `getEffectiveScope` nonetheless answered `'own'` for them
 * (its owner-only default for a granting-but-silent set), so this leg imposed
 * an owner-match nobody declared and a `viewAllRecords` sales manager who reads
 * 9 accounts / 23 opportunities / 45 tasks through the Console or a per-user
 * API key read 5 / 0 / 0 through an OAuth MCP client — silently, `total: 0`,
 * with the agent then reporting "there are no opportunities this quarter" as
 * fact.
 *
 * ⛔ This widens VISIBILITY DEPTH only, and only on the SILENT-ceiling input.
 * Every other subtraction is decided elsewhere and is unchanged — see the
 * subtraction table on `MCP_AGENT_PERMISSION_SET_READ` in
 * `objects/default-permission-sets.ts`.
 *
 * `narrowedByCeiling` is the diagnostic half of the same ruling: true iff the
 * ceiling's OWN declared depth is strictly narrower than the delegator's, i.e.
 * the delegated read is answering from a row set THIS leg shrank — and the MCP
 * `query_records` result must then SAY so rather than serve a bare count.
 */
export function intersectDelegatedScope(
  ceilingScope: ObjectAccessScope | undefined,
  delegatorScope: ObjectAccessScope,
): { agentLegScope: ObjectAccessScope; narrowedByCeiling: boolean } {
  if (ceilingScope === undefined) {
    return { agentLegScope: 'org', narrowedByCeiling: false };
  }
  // [ADR-0117 D6] `company` goes by another key than an owner's depth, so it
  // can leave out a record the person reaches by any of them, their own included.
  if (ceilingScope === 'company') return { agentLegScope: 'company', narrowedByCeiling: true };
  return {
    agentLegScope: ceilingScope,
    narrowedByCeiling: narrowerScope(ceilingScope, delegatorScope) !== delegatorScope,
  };
}

/**
 * [ADR-0090 D10 — ruling 2026-09-08, consequence 2] The sentence a delegated
 * read carries when the ceiling narrowed it.
 *
 * ONE spelling, so the explain path (`layer: 'object_crud'` / `depth`) and the
 * MCP tool result cannot describe the same intersection differently. It states
 * the DIRECTION of the error — the row set is a subset, the count is not a fact
 * about the data — because the consumer being corrected is an AI that would
 * otherwise report `total: 0` as an answer.
 */
export function d10NarrowingStatement(input: {
  object: string;
  delegatorId: string;
  effectiveScope: string;
  delegatorScope: string;
}): string {
  return (
    `This result was narrowed by the ADR-0090 D10 intersection: the agent principal acting on behalf of `
    + `${input.delegatorId} is capped at '${input.effectiveScope}' record depth on ${input.object}, while `
    + `${input.delegatorId} alone reaches '${input.delegatorScope}'. Rows outside that depth are ABSENT from `
    + `this result and are NOT absent from the object — do not report this count as a fact about the data. `
    + `Ask ${input.delegatorId} to re-run the question under their own credentials to see the full set.`
  );
}

/**
 * [ADR-0090 D10] Intersect two FLS masks. A field is readable/editable in the
 * result only if it is readable/editable on BOTH sides. A field ABSENT from a
 * side is unconstrained on that side (the FieldMasker leaves unlisted fields
 * fully visible/editable), so an absent side contributes `true` — the AND then
 * lets the OTHER side's constraint win. Net effect: the intersection hides or
 * write-locks every field that EITHER principal hides or write-locks.
 */
export function intersectFieldMasks(
  a: Record<string, { readable?: boolean; editable?: boolean }>,
  b: Record<string, { readable?: boolean; editable?: boolean }>,
): Record<string, { readable: boolean; editable: boolean }> {
  const out: Record<string, { readable: boolean; editable: boolean }> = {};
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const k of keys) {
    const ar = k in a ? a[k]?.readable !== false : true;
    const ae = k in a ? a[k]?.editable !== false : true;
    const br = k in b ? b[k]?.readable !== false : true;
    const be = k in b ? b[k]?.editable !== false : true;
    out[k] = { readable: ar && br, editable: ae && be };
  }
  return out;
}

type FieldChannelEntry = NonNullable<ExplainLayer['fieldChannels']>[number];
/** A `permission_set` contributor's structured source (ruling 「允许加只读字段」). */
type ExplainContributorSource = NonNullable<NonNullable<ExplainLayer['contributors']>[number]['source']>;

/**
 * [Field-axis split, ruling of record 6912661484] The `fls` layer's
 * `fieldChannels`: per field, which channel cast the winning read and edit
 * vote. The DECISION is `mask` (the enforcement mask, field capability gates
 * folded in and, under ADR-0090 D10, intersected with the delegator's),
 * `hidden` (what step 4 deletes) and `partial` (the fields served only through
 * their masking rule, `deps.getPartialMaskRules`); `sources` (the principal's
 * own sets, `PermissionEvaluator.fieldVoteSources`) only names who cast the
 * vote the mask kept. A field the mask closes gets no channel on that axis,
 * and a partially masked field gets no read channel: its value is not served
 * whole, so no vote opened it.
 *
 * The edit axis follows the step 2.5 write gate (`computeForbiddenFieldWrites`),
 * which refuses on two arms. Its edit-bit arm is `mask.editable`: a field
 * capability gate folds to `{ readable: false, editable: false }` and the D10
 * intersection ANDs the delegator's edit bit. Its second arm refuses a payload
 * naming a computed field the caller is not served whole —
 * `computedNotWhole`, the gate's own set (`deps.getComputedFieldsNotServedWhole`):
 * a computed field withheld for what it reads, hidden, or served only through
 * its masking rule. Nothing else in `hidden` blocks a write, so a row's
 * `readable: false` on a stored field closes the read axis only: a write-only
 * row reports an edit channel and no read channel.
 *
 * A row vote outranks the `viewAllFields` vote in the naming (the explicit
 * row is the more specific answer); `other_set_row` is a row vote while
 * another held set's row closes the field. A field the principal's sets do
 * not name is `default`. Fields are listed in the schema's order, then any
 * other field the mask, the sources or `hidden` names, by name.
 */
function fieldChannelsOf(
  sources: Record<string, FieldVoteSources>,
  mask: Record<string, { readable?: boolean; editable?: boolean }>,
  hidden: ReadonlySet<string>,
  partial: ReadonlySet<string>,
  computedNotWhole: ReadonlySet<string>,
  schemaFields: readonly string[],
): FieldChannelEntry[] {
  const names = [
    ...schemaFields,
    ...[...new Set([...Object.keys(mask), ...Object.keys(sources), ...hidden, ...partial])]
      .filter((f) => !schemaFields.includes(f))
      .sort(),
  ];
  return names.map((field) => {
    const src = sources[field];
    const entry: FieldChannelEntry = { field };
    if (mask[field]?.readable !== false && !hidden.has(field) && !partial.has(field)) {
      entry.read = !src
        ? { channel: 'default' }
        : src.readers.length > 0
          ? { channel: src.hiders.length > 0 ? 'other_set_row' : 'own_row', sets: src.readers }
          : { channel: 'view_all_fields', sets: src.viewAllFields };
    }
    if (mask[field]?.editable !== false && !computedNotWhole.has(field)) {
      entry.edit = !src
        ? { channel: 'default' }
        : { channel: src.lockers.length > 0 ? 'other_set_row' : 'own_row', sets: src.editors };
    }
    return entry;
  });
}

/**
 * [#9127] Render a `maskingRule` for the report. PRESENTATION ONLY — it never
 * decides whether the rule applies (that is enforcement's call, arriving via
 * `deps.getPartialMaskRules`); it only names the rule the caller's masked
 * value was produced by, so an admin reading "why is this `138****5678`" gets
 * the preset or the explicit span instead of a bare field name.
 */
function describeMaskingRule(rule: FieldMaskingRule): string {
  return typeof rule === 'string' ? rule : `keepHead ${rule.keepHead}, keepTail ${rule.keepTail}`;
}

/**
 * [Ruling of record 6355206139] The OWD an EXTERNAL principal meets, as
 * plugin-sharing applies it (`owdForAudience`, `@objectstack/core`): the
 * object's own reading for an internal principal, or when a held grant's RLS
 * speaks for the object; otherwise owner_only, whatever the object declares, and
 * on an object without an owner no record at all (`explain-unowned-rows.ts`).
 */
function owdForPrincipal(
  owd: OwdReading,
  context: any,
  grantSpeaks: boolean,
): OwdReading {
  if (owd.unowned && isExternalAudienceContext(context) && !grantSpeaks) return rowRuleMissingReading(owd);
  // A controlled_by_parent detail derives from its master (ADR-0055), whose
  // own model meets the floor — plugin-sharing does not floor the detail.
  if (owd.model === 'controlled_by_parent' || !isExternalAudienceContext(context)) return owd;
  // [ADR-0168 D3.1] "Own company" opens nothing to an external principal.
  const { ownCompany, ...bucket } = owd;
  if (owd.effect === 'private' && ownCompany) return { ...bucket, model: `${owd.model} → owner_only for an external principal` };
  if (owd.effect === 'private' || grantSpeaks) return bucket;
  return {
    model: `${owd.model} → owner_only for an external principal (no held grant's RLS speaks for this object)`,
    declared: owd.declared,
    effect: 'private',
  };
}

/**
 * [Ruling 「允许加只读字段」] The object's declared org-wide default as the
 * `owd_baseline` layer's structured `owd.model`: a known value, or
 * `null` when it declares none. Read from the same key
 * {@link describeOwd} reads; it decides nothing.
 */
function owdModelOf(schema: any): CustomSharingModel | 'controlled_by_parent' | null {
  const m = declaredSharingModel(schema);
  return m === 'controlled_by_parent' || isCustomSharingModel(m) ? m : null;
}

/**
 * D1-equivalent OWD reading, from the split plugin-sharing enforces
 * (`defaultVisibilityOf`, `@objectstack/spec/data`). `effect` is the bucket;
 * what "own company" adds beside it is {@link OwdReading.ownCompany}.
 */
export function describeOwd(schema: any): OwdReading {
  const m = declaredSharingModel(schema);
  const { bucket: effect, companyReads, companyWrites } = defaultVisibilityOf(schema);
  if (m === undefined) {
    return effect === 'public'
      ? { model: '(unset, system default: public)', declared: false, effect }
      : { model: "(unset → 'private', ADR-0090 D1 fail-closed default)", declared: false, effect };
  }
  if (owdModelOf(schema) === null) return { model: `${String(m)} (unknown → private, fail-closed)`, declared: true, effect };
  return {
    model: String(m), declared: true, effect,
    ...(companyReads || companyWrites ? { ownCompany: { reads: companyReads, writes: companyWrites } } : {}),
  };
}

/**
 * [Ruling of record 7288570890, option C] The OWD reading for one RLS
 * operation: {@link describeOwd}, except that a DELETE on an object that
 * DECLARES `public_read_write` and carries the owner column meets the
 * owner-writes baseline — plugin-sharing answers that delete by ownership,
 * write depth and Modify All, exactly as on `public_read` (its
 * `ownershipDecidesDeleteOnOpenWrites`). Edit on the same object stays open.
 *
 * Only where that answer exists: `sharingDecidesDelete` is whether the
 * sharing service is installed. Without plugin-sharing no door reads
 * the owner for that delete, so the report keeps the declared baseline and
 * cannot claim a refusal the request would not meet.
 */
function describeOwdFor(schema: any, rlsOp: string, sharingDecidesDelete: boolean): OwdReading {
  const owd = describeOwd(schema);
  if (!sharingDecidesDelete) return owd;
  const open = owd.declared && owd.effect === 'public' && owd.model !== 'controlled_by_parent';
  // A federated object whose `owner_id` is only the injected anchor carries no
  // owner column: plugin-sharing leaves its delete to the floor, so does this.
  const owned = Boolean(schema?.fields && 'owner_id' in schema.fields) && !isOwnerAnchorUnprovable(schema);
  if (rlsOp !== 'delete' || !open || !owned) return owd;
  return { model: `${owd.model} (delete follows the record owner)`, declared: true, effect: 'read' };
}

/** [ADR-0055] What each refusing leg of the master-detail write check means, for the report's prose. */
const MASTER_DENIAL_LEG_DETAIL: Record<ControlledByParentWriteDenialLeg, string> = {
  object_permission: 'the principal holds no object-level update grant on a master',
  row_level_security: "a master row is outside the principal's write row-level security on that master",
  record_sharing:
    'record sharing does not let the principal edit a master row, and no app-authored update policy on that ' +
    'master admits it',
  master_chain: 'the controlled_by_parent chain cannot be walked to a master that governs its own rows',
};

/**
 * [ADR-0055 §3 as amended for #33250 · ruling A+] {@link MASTER_DENIAL_LEG_DETAIL}
 * for a record whose chain asks READ of a master somewhere: a hop whose detail
 * declares `sharing.controlledByParent.writeRequiresMasterRead` asks the read
 * door instead of the edit legs, and a refusal there is reported on the
 * `object_permission` leg (the read is refused) or the `row_level_security`
 * leg (the master row is not readable). The served member reports the leg
 * alone, so the prose states both questions a leg can answer in such a chain,
 * never only the edit one. {@link chainAsksMasterRead} decides which map.
 */
const MASTER_DENIAL_LEG_DETAIL_WITH_READ: Record<ControlledByParentWriteDenialLeg, string> = {
  object_permission:
    'the principal holds no object-level grant on a master that the check asks of it (update; read, for a ' +
    'master whose detail declares writeRequiresMasterRead)',
  row_level_security:
    "a master row is outside the principal's row scope on that master (its write row-level security; its " +
    'read scope, for a master whose detail declares writeRequiresMasterRead)',
  record_sharing: MASTER_DENIAL_LEG_DETAIL.record_sharing,
  master_chain: MASTER_DENIAL_LEG_DETAIL.master_chain,
};

/**
 * [ADR-0055 §3 as amended for #33250] Does the master-detail write check ask
 * READ of any master on `object`'s chain? True when `object`, or a
 * `controlled_by_parent` master above it, declares
 * `sharing.controlledByParent.writeRequiresMasterRead` (read through the
 * spec's one reader). Walked over the registry's schemas with the spec's own
 * master resolver, bounded and cycle-guarded; an unreadable schema ends the
 * walk with what it found. It picks report prose only, never a verdict.
 */
function chainAsksMasterRead(deps: Pick<ExplainEngineDeps, 'ql'>, object: string): boolean {
  const visited = new Set<string>();
  let current: string | undefined = object;
  while (current !== undefined && !visited.has(current) && visited.size < 16) {
    visited.add(current);
    let schema: any;
    try { schema = deps.ql?.getSchema?.(current) ?? null; } catch { schema = null; }
    if (!schema || schema.sharingModel !== 'controlled_by_parent') return false;
    if (controlledByParentWriteRequiresMasterRead(schema)) return true;
    const master = controlledByParentMasterOf(schema.fields);
    const reference = master ? schema.fields?.[master.field]?.reference : undefined;
    current = typeof reference === 'string' ? reference : undefined;
  }
  return false;
}

/**
 * [ADR-0055] Why the master-detail write check reached no verdict, and what the
 * write answers instead. The answer is the same for every by-id write the check
 * runs on: each condition throws one error class whatever the verb.
 */
const MASTER_UNRESOLVED_DETAIL: Record<ControlledByParentWriteUnresolvedReason, { condition: string; answer: string }> = {
  master_detail_relation_missing: {
    condition:
      'the object declares controlled_by_parent without one master_detail field to derive access from (exactly ' +
      'one declared required: true, or, with none, its only master_detail declared required: false)',
    answer: '422 INVALID_METADATA',
  },
  record_not_found: { condition: 'the record does not exist', answer: '404 RECORD_NOT_FOUND' },
  master_reference_missing: { condition: "the record's master reference is empty", answer: '422 MISSING_REQUIRED_FIELD' },
};

const MASTER_DERIVED = 'Write access to this record derives from its master (controlled_by_parent, ADR-0055)';
const MASTER_READ_DERIVED = 'Read access to this record derives from its master (controlled_by_parent, ADR-0055)';

/**
 * [ADR-0055 §1 and §2 as amended · #30905 ruling A] The master reference key
 * of `record` when `object`'s master is OPTIONAL and that reference is empty —
 * the record the read leaf's null-master arm reads — else `undefined`. The
 * master is judged on the registry's schema by the spec's own resolver
 * (`controlledByParentMasterOf`), the one the security plugin's relation
 * resolver picks an optional master with. Empty is `null` or absent, what the
 * arm's `{ fk: null }` matches.
 */
function nullMasterReferenceOf(
  deps: Pick<ExplainEngineDeps, 'ql'>,
  object: string,
  record: Record<string, unknown> | null | undefined,
): string | undefined {
  if (record == null) return undefined;
  let schema: any;
  try { schema = deps.ql?.getSchema?.(object) ?? null; } catch { schema = null; }
  const master = controlledByParentMasterOf(schema?.fields);
  if (!master?.optional) return undefined;
  return record[master.field] == null ? master.field : undefined;
}

/**
 * [#48183] The object and id of the record `record` follows, where `object`
 * holds its rows to their own company beside that (`withinRecordCompany`);
 * `undefined` for any other object, and for a record that names no master.
 */
function masterOfCompanyHeld(
  deps: Pick<ExplainEngineDeps, 'ql'>,
  object: string,
  record: Record<string, unknown> | null | undefined,
): { object: string; id: string } | undefined {
  if (record == null) return undefined;
  let schema: any;
  try { schema = deps.ql?.getSchema?.(object) ?? null; } catch { schema = null; }
  if (!controlledByParentWithinRecordCompany(schema)) return undefined;
  const master = controlledByParentMasterOf(schema?.fields);
  const reference = master && schema.fields[master.field]?.reference;
  const id = master && record[master.field];
  return typeof reference === 'string' && id != null ? { object: reference, id: String(id) } : undefined;
}

/**
 * [ADR-0055] The record-grained writes whose verdict on a `controlled_by_parent`
 * record the master-detail write check decides: every write step 2.8 of the
 * write path runs that check on (the guard of step 2.8 in `security-plugin.ts`)
 * that addresses one existing record by id.
 *
 * `insert` is the one verb step 2.8 runs on that is not here. Its master is read
 * off the request BODY, which an explanation does not carry, and it addresses
 * no existing record, so a record-grained `create` has no master check to ask.
 *
 * One answer serves every verb here. Whatever the record's own verb, the check
 * judges EDIT access to the master (the object-level `update` grant, the
 * master's write row-level security and record sharing, on every hop up the
 * chain) and reads the verb only to pick its `insert` branch. [ADR-0055 §3 as
 * amended for #33250] On a hop whose detail declares
 * `writeRequiresMasterRead` it judges READ on that master instead, for every
 * verb alike, so the one answer still serves them all.
 * `masterGateCoversOperation` states the same fact for the ownership floor's
 * hand-over: deleting a child does not delete its master. So the answer the
 * served member computes for an update is the answer step 2.8 gives each of
 * these writes, and the engine asks it for each.
 *
 * `restore` and `purge` are listed because step 2.8 lists them. [#30237] Their
 * object gate reads the recycle bin's grants (`allowRestoreOwnDeleted`,
 * `manageRecycleBin`); the by-id `purge` (the permanent delete) is the one of
 * them that addresses a row.
 */
const MASTER_CHECKED_BY_ID_WRITES: ReadonlySet<string> = new Set(['update', 'delete', 'transfer', 'restore', 'purge']);

/**
 * [ADR-0055] The sharing layer's record attribution for a by-id write the
 * master-detail write check REFUSES — the check that decides such a write of a
 * `controlled_by_parent` record — or `undefined` where it does not refuse.
 * `verb` is the write being explained (one of
 * {@link MASTER_CHECKED_BY_ID_WRITES}), named in the prose.
 *
 * The mapping is the door's: the write proceeds on `allow` and on
 * `not_applicable`, and is refused on every other outcome, one outside the
 * vocabulary included (fail closed). A proceeding outcome leaves the report
 * exactly as the rest of the pipeline computes it. ⛔ It does not name the
 * master on `allow`: the member answers `allow` for a system context on ANY
 * object (the write path's first exit), so `allow` is not evidence that the
 * record's access derives from a master at all.
 */
function masterWriteCheckRefusal(
  outcome: ControlledByParentWriteOutcome,
  verb: string,
  /**
   * [ADR-0055 §3 as amended · #30905 ruling A] The record's master reference
   * key when its OPTIONAL master is empty ({@link nullMasterReferenceOf}):
   * the check then judged the record by its owner rule, not by a master, and
   * its `master_chain` refusal is narrated as that rule.
   */
  nullMasterFk?: string,
  /**
   * [ADR-0055 §3 as amended for #33250] The record's chain asks READ of a
   * master somewhere ({@link chainAsksMasterRead}): a `deny` leg is narrated
   * with {@link MASTER_DENIAL_LEG_DETAIL_WITH_READ}.
   */
  asksMasterRead = false,
): { outcome: ExplainRecordAttribution['outcome']; detail: string } | undefined {
  switch (outcome?.outcome) {
    case 'allow':
    case 'not_applicable':
      return undefined;
    case 'deny':
      if (nullMasterFk !== undefined && outcome.leg === 'master_chain') {
        return {
          outcome: 'excluded',
          detail: `${MASTER_DERIVED} when it names one, and it names none: its master reference '${nullMasterFk}' is ` +
            `empty, so the master-detail write check the by-id ${verb} runs admits only its owner and a holder of ` +
            `Modify All on the object, and refuses this ${verb} on its 'master_chain' leg. ` +
            `The ${verb} answers 403 PERMISSION_DENIED.`,
        };
      }
      return {
        outcome: 'excluded',
        detail: `${MASTER_DERIVED}: the master-detail write check the by-id ${verb} runs refuses this ${verb} on its ` +
          `'${outcome.leg}' leg — ${(asksMasterRead ? MASTER_DENIAL_LEG_DETAIL_WITH_READ : MASTER_DENIAL_LEG_DETAIL)[outcome.leg] ?? 'a leg this report does not describe'}. ` +
          `The ${verb} answers 403 PERMISSION_DENIED.`,
      };
    case 'unresolvable': {
      const unresolved = MASTER_UNRESOLVED_DETAIL[outcome.reason];
      return {
        outcome: 'not_evaluated',
        detail: `${MASTER_DERIVED}, and the master-detail write check reaches no verdict ('${outcome.reason}'): ` +
          `${unresolved ? `${unresolved.condition}, and the ${verb} answers ${unresolved.answer}` : 'a reason this report does not describe'}. ` +
          'The record is reported NOT writable (fail closed), never admitted.',
      };
    }
    default:
      return {
        outcome: 'not_evaluated',
        detail: `${MASTER_DERIVED}, and the master-detail write check answered an outcome this report does not ` +
          'recognise. The record is reported NOT writable (fail closed), never admitted.',
      };
  }
}

/**
 * [#20431] The object's declared columns, handed to the record matcher so it
 * applies the spec's cross-field comparison class (`crossFieldComparisonVerdict`)
 * — the rule driver-sql applies when it compiles the find this report explains,
 * and the rule the RLS write check applies to the same policy (`options.fields`
 * of `matchesFilterCondition`, #20355).
 *
 * Read off `ql.getSchema`, the schema the engine already reads for the OWD: the
 * ObjectQL registry is the declaration the find's driver compiles against. A
 * schema that cannot be read hands over no columns, and the matcher then judges
 * values only, as it did before — a missing schema never manufactures a refusal.
 *
 * [#20604] What the declaration says about each column is
 * {@link declaredComparisonColumns}, the reading the RLS write check hands the
 * same matcher, so the two judges of one policy cannot read one declaration
 * two ways.
 */
function declaredColumnsOf(schema: any): MatchesFilterOptions | undefined {
  return declaredComparisonColumns(schema);
}

/**
 * The members of a composed row filter that can each be one policy's compiled
 * filter: a `$or` of policies (Layer 1 with several applicable policies), and
 * the `$and` that puts the tenant wall, or a delegator's filter, beside it.
 * A node `compiledPolicyNameOf` recognises is a member however it is shaped.
 */
function policyMembersOf(node: unknown): unknown[] {
  if (node === null || typeof node !== 'object' || compiledPolicyNameOf(node) !== undefined) return [node];
  const keys = Object.keys(node as Record<string, unknown>);
  const list = keys.length === 1 && (keys[0] === '$and' || keys[0] === '$or')
    ? (node as Record<string, unknown>)[keys[0]]
    : undefined;
  return Array.isArray(list) ? list.flatMap(policyMembersOf) : [node];
}

/**
 * [#24164 ruling E′] The object default row scopes a composed row filter
 * applies: each member {@link policyMembersOf} finds whose compiled filter the
 * compiler recorded as an object's declared default, once per policy name.
 * Empty when every member came from a held permission set (the default only
 * ever applies to an empty collection, so a filter is one or the other).
 */
function objectDefaultRowScopesOf(filters: readonly unknown[]): Array<{ name?: string; label?: string; description?: string }> {
  const out = new Map<string, { name?: string; label?: string; description?: string }>();
  for (const filter of filters) {
    for (const member of policyMembersOf(filter)) {
      const scope = compiledObjectDefaultRowScopeOf(member);
      if (scope && !out.has(scope.name ?? '')) out.set(scope.name ?? '', scope);
    }
  }
  return [...out.values()];
}

/**
 * [#24164 ruling E′] The sentence explain adds where an object's default row
 * scope is the row-level predicate: the source is the object's declaration,
 * named with the label and description it declares, never a permission set.
 */
function objectDefaultRowScopeSource(
  object: string,
  scopes: ReadonlyArray<{ name?: string; label?: string; description?: string }>,
): string {
  const named = scopes
    .map((scope) => {
      const about = [scope.label, scope.description].filter(
        (text): text is string => typeof text === 'string' && text.trim() !== '',
      );
      return `'${scope.name ?? '(unnamed)'}'${about.length > 0 ? ` (${about.join(' — ')})` : ''}`;
    })
    .join(', ');
  return (
    ` Source: the object default row scope ${named} declared on '${object}', not a permission set — ` +
    'no permission set held carries a row policy for this object and operation.'
  );
}

/**
 * [ADR-0131 D3/D4; #24757] For each permission set a held position's
 * DEFINITION names in `permissionSets`, the first such position in held order —
 * the one channel a position grants through. `undefined` when the security
 * catalog cannot be read: the attribution then says it cannot tell a
 * position's set from a direct grant, rather than guessing either.
 */
async function positionBindingsOf(deps: ExplainEngineDeps, positions: readonly string[]): Promise<Map<string, string> | undefined> {
  try {
    const catalog = securityCatalogReaderOf(deps.ql);
    if (!catalog) return undefined;
    const boundBy = new Map<string, string>();
    for (const position of positions) {
      const entry = await catalog.resolve('position', position);
      if (!entry) continue;
      // [ADR-0168 D3.2] The EFFECTIVE sets — the customer's adjustment
      // composed beside the app's declaration by the one function every reader
      // calls; an unreadable adjustment distributes none (D4.7).
      for (const { name } of (await positionGrantedSets(catalog, entry)).sets) {
        if (!boundBy.has(name)) boundBy.set(name, position);
      }
    }
    return boundBy;
  } catch {
    return undefined;
  }
}

/**
 * [ADR-0168, epic phase 2] The principal's adjustment provenance
 * (`readExplainAdjustmentProvenance`), or `undefined` when the catalog cannot
 * be read — the adjustment fields are then left out, never guessed.
 */
async function adjustmentProvenanceOf(
  deps: ExplainEngineDeps,
  positions: readonly string[],
  setNames: readonly string[],
  addresses: unknown,
): Promise<ExplainAdjustmentProvenance | undefined> {
  try {
    const catalog = securityCatalogReaderOf(deps.ql);
    if (!catalog) return undefined;
    const held = Array.isArray(addresses)
      ? addresses.filter((a): a is { packageId: string | null; name: string } => typeof a?.name === 'string')
      : [];
    return await readExplainAdjustmentProvenance(catalog, positions, setNames, held);
  } catch {
    return undefined;
  }
}

/**
 * [#25234 ruling A, rider 3] The permission sets that let their holders create
 * or edit rows of the roster object `object`: whoever can write a roster row
 * can grant the membership key it defines. Read from the security catalog, the
 * definitions the resolver grants, and judged by the evaluator the object gate
 * asks. `undefined` when the catalog cannot be read: the sentence then names
 * the object alone.
 */
async function rosterWriteHolders(deps: ExplainEngineDeps, object: string): Promise<string[] | undefined> {
  try {
    const catalog = securityCatalogReaderOf(deps.ql);
    if (!catalog) return undefined;
    const meta = await deps.getObjectSecurityMeta(object);
    const holders = new Set<string>();
    for (const entry of await catalog.list('permission')) {
      const set = entry.definition as unknown as PermissionSet;
      const name = (set as { name?: unknown }).name;
      if (typeof name !== 'string') continue;
      const writes = ['insert', 'update'].some((op) =>
        deps.evaluator.checkObjectPermission(op, object, [set], { isPrivate: meta.isPrivate }),
      );
      if (writes) holders.add(name);
    }
    return [...holders].sort();
  } catch {
    return undefined;
  }
}

/**
 * [#25234 ruling A] The sentences explain adds where the applicable policies
 * read a declared membership key: per key, its declaration (the roster object
 * X, `valueField`, `userField`, the filter), what it resolved to for this
 * principal or why it did not, and who can grant it (rider 3). Empty when no
 * policy read one, so every other report is unchanged.
 */
async function membershipKeySource(deps: ExplainEngineDeps, outcomes: readonly MembershipKeyOutcome[]): Promise<string> {
  let out = '';
  for (const o of outcomes) {
    out += ` Membership key ${describeMembershipKeyDeclaration(o)}: ` + (o.status === 'resolved'
      ? `resolved to ${o.values.length} value(s) for this principal` +
        (o.values.length === 0 ? ', so every policy reading it matches no rows.' : '.')
      : `did not resolve (${o.reason}: ${o.detail}), so every policy reading it matches no rows.`);
    if (o.object) {
      const holders = await rosterWriteHolders(deps, o.object);
      out += ` Whoever can write '${o.object}' can grant this key` +
        (holders === undefined ? '.' : holders.length > 0 ? `: holders of [${holders.join(', ')}].` : ': no permission set grants that write.');
    }
  }
  return out;
}

/**
 * [#25234 ruling A] The roster row that links this record to a resolved key:
 * the first of the record's values that the key's set holds, and the roster
 * row the staging read found it on. "Alice reads PO-42 because her
 * `srm_supplier_contact` row C-17 links her to supplier S-1."
 */
function membershipKeyLinkOf(
  record: Record<string, unknown>,
  outcomes: readonly MembershipKeyOutcome[],
): { key: string; sentence: string } | undefined {
  for (const o of outcomes) {
    if (o.status !== 'resolved') continue;
    for (const [field, raw] of Object.entries(record)) {
      for (const value of Array.isArray(raw) ? raw : [raw]) {
        if (typeof value !== 'string' || !o.rosterRowOf.has(value)) continue;
        const row = o.rosterRowOf.get(value);
        return {
          key: o.key,
          sentence:
            ` Membership key '${o.key}': the principal's '${o.object}' row${row ? ` '${row}'` : ''} links them to ` +
            `'${value}' (its '${o.valueField}'), which this record's '${field}' holds.`,
        };
      }
    }
  }
  return undefined;
}

/**
 * [#20431] The names of the policies in a compiled row filter whose own filter
 * `refuses` — the attribution the RLS write check logs for the same refusal.
 * The composed filter is one policy's filter, `{ $or: [...] }` of them, or (the
 * object-level pass, #20604) either one `$and`-composed beside the tenant wall
 * or a delegator's filter; `compiledPolicyNameOf` recognises each policy by
 * identity ({@link policyMembersOf}).
 *
 * [#21319] `refuses` is the rule of the refusal being answered: the spec's
 * comparison-class rule for a field-to-field comparison, the JSON-column rule
 * for an operator the read refuses on a declared JSON-stored column.
 */
function refusedPolicyNamesOf(
  filter: Record<string, unknown>,
  refuses: (member: Record<string, unknown>) => boolean,
): string[] {
  const names = policyMembersOf(filter)
    .filter((m) => refuses(m as Record<string, unknown>))
    .map((m) => compiledPolicyNameOf(m) ?? '(unnamed)');
  return [...new Set(names)];
}

/**
 * [#20431] Who carries a refused filter, as explain's refusal names it: the
 * policies {@link refusedPolicyNamesOf} found, or the filter itself when it
 * found none.
 */
function refusalSubjectOf(object: string, policies: readonly string[]): string {
  return policies.length === 0
    ? `A row-level filter on '${object}'`
    : `The row-level security ${policies.length === 1 ? 'policy' : 'policies'} ` +
      `${policies.map((p) => `'${p}'`).join(', ')} on '${object}'`;
}

/**
 * [#20431] Why explain answers with a refusal and no verdict. The last sentence
 * of every refusal explain gives, so it is the part a long subject may cut.
 */
const EXPLAIN_ANSWERS_THE_REFUSAL =
  'Enforcement refuses every request this filter scopes (the find answers INVALID_FILTER / 400), so explain answers ' +
  'with the same refusal and reports no verdict.';

/**
 * [#21319] How explain's JSON-column refusal names the filters it judged in
 * the refusal's `path` ({@link findJsonColumnCheckRefusal}): the row filters a
 * read runs under, which the report calls `rowFilter`.
 */
const ROW_FILTER_ROOT = 'rowFilter';

/**
 * [#20431] What explain answers when the record matcher refuses a
 * field-to-field comparison: enforcement's own refusal. The code and status
 * are the matcher's (`INVALID_FILTER` / 400, the envelope the find answers),
 * and the matcher's error rides as `cause`.
 *
 * The message names the policy and both columns, where the matcher's own
 * message withholds them. The matcher withholds them because the caller of a
 * refused find or write is usually not the policy's author. Explain is the tool
 * that shows a principal the policy it runs under, and the report it gives the
 * same caller for the same object publishes the same predicate: `readFilter`
 * without a `recordId`, the `rls` layer's `rowFilter` with one. So naming the
 * policy and its two columns here discloses nothing that report does not.
 *
 * The remedy leads, BEFORE the subject. The REST door bounds a 4xx message
 * (`CLIENT_MESSAGE_MAX` in `@objectstack/rest`: 500 characters or more is cut
 * to 499 plus an ellipsis), and the subject and the diagnostic have no length
 * bound: object, field and policy names declare no maximum, and the subject
 * lists every refused policy. So no subject-first order can keep a trailing
 * remedy on the wire for every policy; at index 0 it survives any length. The
 * reason comes last and is the part a long subject may cut.
 */
function crossFieldRefusalForExplain(
  cause: unknown,
  refusal: CrossFieldClassRefusal,
  object: string,
  filter: unknown,
  fields: NonNullable<MatchesFilterOptions['fields']>,
): Error {
  const policies = filter !== null && typeof filter === 'object'
    ? refusedPolicyNamesOf(filter as Record<string, unknown>, (m) => findCrossFieldClassRefusal(m, fields) !== null)
    : [];
  const err = new Error(
    'Compare a field only with a field of the same class, or fix the declaration of the one that is ' +
      `declared with the wrong type. ${refusalSubjectOf(object, policies)} cannot be evaluated: ` +
      `${refusal.diagnostic}. ${EXPLAIN_ANSWERS_THE_REFUSAL}`,
  );
  const { code, status } = cause as { code?: string; status?: number };
  return Object.assign(err, { code, status, cause });
}

/**
 * [#21319] What explain answers when a row filter aims an operator the read
 * refuses at a column the object declares JSON-stored: the read's refusal.
 *
 * The read a policy scopes is compiled by the driver, which refuses
 * `@objectstack/core`'s `JSON_COLUMN_INCOMPATIBLE_OPERATORS`, and implicit
 * equality, on such a column with `INVALID_FILTER` / 400 whatever the rows; the
 * RLS write check refuses the same operators since #21254. The record matcher
 * would evaluate them instead, so explain answered `visible: true`, decided by
 * the policy, for a record whose find was refused. The rule is the write
 * check's, imported ({@link findJsonColumnCheckRefusal}): one operator set and
 * one traversal for the three judges of one policy, and ⛔ no copy of either.
 *
 * The shape is {@link crossFieldRefusalForExplain}'s, so explain gives one
 * answer shape for every refusal: a thrown error with no decision, carrying
 * the refusal as its `cause` and taking its code and status from it. The
 * cause is the error the write check throws for the same refusal (core's
 * message, the read's envelope), so the envelope has one constructor here.
 *
 * The message is core's diagnostic (`jsonColumnOperatorRefusalText`), which
 * names the field and the operator, then the policy that carries it, for the
 * reason the cross-class refusal names its columns: explain publishes the
 * same predicate to the same caller. Core's own message withholds both and
 * points to the server log; explain logs nothing, so that sentence would be
 * false here. The diagnostic leads because it holds the remedy: its length
 * grows only with the field's name, while the subject lists every refusing
 * policy, so under the REST door's bound a subject-first order would cut the
 * remedy for long policy names. The subject and the reason come last.
 */
function jsonColumnRefusalForExplain(
  refusal: JsonColumnCheckRefusal,
  object: string,
  filter: Record<string, unknown>,
  jsonStored: DeclaredJsonStoredColumns,
): Error {
  const cause = jsonColumnCheckRefusalError(refusal);
  const policies = refusedPolicyNamesOf(
    filter,
    (m) => findJsonColumnCheckRefusal([m], jsonStored, ROW_FILTER_ROOT) !== null,
  );
  const err = new Error(
    `${refusal.diagnostic} ${refusalSubjectOf(object, policies)} cannot be evaluated. ${EXPLAIN_ANSWERS_THE_REFUSAL}`,
  );
  const { code, status } = cause as { code?: string; status?: number };
  return Object.assign(err, { code, status, cause });
}

/**
 * [#20431] The record matcher, handed the object's declared columns, with its
 * refusal answered the way explain answers it: a field-to-field comparison of
 * no shared comparison class becomes {@link crossFieldRefusalForExplain}, and
 * any other refusal of the matcher's propagates as the matcher raised it.
 *
 * [#21319] Before the matcher reads the record, the filter is judged by the
 * JSON-column rule the read and the write check apply: an operator in
 * `JSON_COLUMN_INCOMPATIBLE_OPERATORS`, or implicit equality, aimed at a column
 * the object declares JSON-stored becomes {@link jsonColumnRefusalForExplain}.
 * It reads the declaration, never the record, so it refuses for every record
 * or for none. What still answers on such a column is unchanged: the
 * membership pair (`$contains` / `$notContains`) and the presence predicates.
 * No declared columns → no JSON-stored column → no judgement, as before.
 */
function matchUnderDeclaredColumns(
  record: Record<string, unknown>,
  filter: unknown,
  object: string,
  declaredColumns: MatchesFilterOptions | undefined,
): boolean {
  if (filter !== null && typeof filter === 'object') {
    const node = filter as Record<string, unknown>;
    const jsonStored = declaredJsonStoredColumns(declaredColumns);
    const jsonRefusal = findJsonColumnCheckRefusal([node], jsonStored, ROW_FILTER_ROOT);
    if (jsonRefusal) throw jsonColumnRefusalForExplain(jsonRefusal, object, node, jsonStored);
  }
  try {
    return matchesFilterCondition(record, filter as any, declaredColumns);
  } catch (e) {
    const refusal = crossFieldClassRefusalCarriedBy(e);
    if (refusal && declaredColumns?.fields) {
      throw crossFieldRefusalForExplain(e, refusal, object, filter, declaredColumns.fields);
    }
    throw e;
  }
}

/**
 * [#20604] Refuse, as enforcement does, a composed row filter the find cannot
 * run — before any verdict is computed from it.
 *
 * The object-level pass used to publish the composed filter as a fact: `rls`
 * `narrows`, the predicate as `readFilter`, `allowed: true`. For a filter
 * comparing two columns of no shared comparison class, enforcement runs no
 * such request: driver-sql refuses to compile the read, so the find answers
 * `INVALID_FILTER` / 400 whatever the rows, a by-id write whose pre-image read
 * is that filter fails closed (403), and an insert whose check judges it is
 * refused (400). Measured on the real stack: the report said `allowed: true`
 * for every operation, for both orderings of one pair, and a record id no row
 * carries was reported `visible: false` with no decider, because the record
 * matcher never ran.
 *
 * The judgement is the record matcher's own, not a second rule: the matcher
 * judges the declared columns before it reads a record ("refused for every
 * record or for none"), so it is asked with no row, and its refusal is
 * answered by {@link matchUnderDeclaredColumns}, exactly as the record-grained
 * pass answers it. ⛔ No second refusal dialect: the envelope, the message and
 * the `cause` are the record-grained pass's. It is asked only when the spec's
 * classification finds a refused comparison, so no filter the find runs is
 * evaluated here. No declared columns → no judgement, as before.
 *
 * [#21319] The same holds for an operator the read refuses on a declared
 * JSON-stored column, measured the same way: the object-level report said
 * `allowed: true` with `rls` `narrows` for every operation, and a record id no
 * row carries was reported `visible: false`, while the find answered 400. So
 * the JSON-column rule ({@link findJsonColumnCheckRefusal}) is the second
 * classification that asks {@link matchUnderDeclaredColumns}, which answers it.
 */
function refuseWhatTheMatcherRefuses(
  filter: unknown,
  object: string,
  declaredColumns: MatchesFilterOptions | undefined,
): void {
  const fields = declaredColumns?.fields;
  if (!fields || filter === null || typeof filter !== 'object') return;
  const node = filter as Record<string, unknown>;
  if (
    findCrossFieldClassRefusal(node, fields) === null &&
    findJsonColumnCheckRefusal([node], declaredJsonStoredColumns(declaredColumns), ROW_FILTER_ROOT) === null
  ) return;
  matchUnderDeclaredColumns({}, filter, object, declaredColumns);
}

/** What a record pass itself finds; the object-level pass knows the rest of a {@link RecordStory}. */
type RowStory = Omit<RecordStory, 'object' | 'opClass' | 'context' | 'sets' | 'isPrivate'>;

/**
 * [C2 / ADR-0095] Inputs the record-grained augmentation needs from the already
 * computed object-level pass — the row story is decomposed FROM the same facts,
 * never re-judged.
 */
interface RecordAttributionContext {
  deps: ExplainEngineDeps;
  object: string;
  recordId: string;
  engineOp: string;
  /**
   * [#22550] The operation the record's row-level security is composed for:
   * `engineOp` through {@link rlsOperationForVerb}, as the by-id write
   * pre-image gate (step 2.7) maps it. Only the RLS composition reads it; every
   * other row judgement (the write gate, the master-detail check, the prose)
   * keeps the verb as asked.
   */
  rlsOp: string;
  context: any;
  sets: PermissionSet[];
  layers: ExplainLayer[];
  owd: OwdReading;
  capsDeny: boolean;
  crudAllowed: boolean;
  /**
   * [#4647] Whether the object-level pass found the View/Modify All Data bypass
   * EFFECTIVE for this operation (already D10-intersected, already
   * operation-scoped to the right bit). The row story consumes the verdict the
   * `vama_bypass` layer published — it never re-derives it — so the layer, the
   * record attribution and the write gate stay one answer.
   */
  vamaEffective: boolean;
  /** [#4647] The sets that carry the bypass, for the row-level detail text. */
  vamaSets: string[];
  /** [#20431] The object's declared columns ({@link declaredColumnsOf}); absent → values only. */
  declaredColumns: MatchesFilterOptions | undefined;
  /**
   * The effective depth the object-level `depth` layer published for this
   * operation (ADR-0057 D1, already D10-intersected). The row story reads the
   * layer's own value, never a second evaluator call, so the depth layer's
   * object-level detail and its record block name one depth.
   */
  depthScope: string;
  /**
   * [#24646 / ADR-0090 D10] The delegator behind an on-behalf-of principal —
   * its resolved sets and its context, as the object-level pass resolved them
   * — or `undefined` on the ordinary path. A by-id write's pre-image re-read
   * (step 2.7) ANDs the delegator's own write filter beside the principal's,
   * so the record verdict of an `update` or a `delete` composes it too.
   */
  delegator?: { sets: PermissionSet[]; context: any };
  /**
   * [ADR-0090 D12] The delegated business-unit read's confinement, when the
   * object-level pass admitted the read through it and no set's grant: the
   * read door ANDs `id IN <the covered units>` into the find, so a unit
   * outside it is a unit the principal does not read.
   */
  delegatedUnitScope?: Record<string, unknown>;
  /**
   * [#39485] The pending approver's read's confinement, when the object-level
   * pass admitted the read through it and no set's grant: `id IN <the vouched
   * ids>`, so a record outside it is a record the principal does not read.
   */
  pendingApproverScope?: Record<string, unknown>;
}

/**
 * [ADR-0090 D10] The delegator's write filter an on-behalf-of by-id write's
 * pre-image re-read (step 2.7) ANDs beside the principal's, as the door
 * composes it: what the delegator's OWN direct by-id write of the record is
 * held to (`by-id-write-composition.ts`).
 *
 * {@link ExplainEngineDeps.computeLayeredRlsFilter}, asked with the
 * delegator's sets and context, is that composition: the one the delegator's
 * own explanation of this record is judged on, carrying the floor decision and
 * the coverage vouch the delegator's own write gets. So this half of an
 * on-behalf-of verdict is the delegator's own record write verdict, no wider
 * and no narrower. An engine that cannot split the layers composes
 * {@link ExplainEngineDeps.computeRlsFilter} instead, whose floor stands, as
 * its record story does for every principal.
 */
async function delegatorRecordWriteFilter(
  deps: ExplainEngineDeps,
  delegator: { sets: PermissionSet[]; context: any },
  object: string,
  rlsOp: string,
): Promise<Record<string, unknown> | null> {
  if (!deps.computeLayeredRlsFilter) return (await deps.computeRlsFilter(delegator.sets, object, rlsOp, delegator.context)) ?? null;
  const own = await deps.computeLayeredRlsFilter(delegator.sets, object, rlsOp, delegator.context);
  return andComposeLayers(own.layer0, own.layer1);
}

/**
 * [C2 / ADR-0095] Fill the per-record row story onto the pipeline. Prepends the
 * `tenant_isolation` Layer 0, tags every layer with its `kernelTier`, attaches a
 * `record` attribution to the row-scoped layers (tenant / owd / depth / sharing /
 * vama_bypass / rls), and returns the top-level `record` verdict. Every row-level judgement is
 * evaluated with the SAME artifacts enforcement produces:
 *   - Layer 0 / Layer 1 filters come from `computeLayeredRlsFilter` (the middleware's
 *     own `Layer0(tenant) AND Layer1(business)` split);
 *   - "does THIS record satisfy the filter?" is `matchesFilterCondition` — the
 *     third canonical backend for the same FilterCondition shape the query runs —
 *     handed the object's declared columns, so it refuses what the query refuses;
 *   - the write verdict is the sharing service's own `canEdit`.
 * So the record story is explained by construction, exactly like the object-level pass.
 */
async function applyRecordAttribution(
  ra: RecordAttributionContext,
): Promise<{ record: NonNullable<ExplainDecision['record']>; posture: AuthzPosture; story?: RowStory }> {
  const {
    deps, object, recordId, engineOp, rlsOp, context, sets, layers, owd, capsDeny, crudAllowed, vamaEffective, vamaSets,
    declaredColumns, depthScope, delegator, delegatedUnitScope, pendingApproverScope,
  } = ra;
  const isRead = engineOp === 'find';
  const posture = derivePosture(deps.ql, context);

  const record = deps.fetchRecord
    ? await deps.fetchRecord(object, recordId, engineOp).catch(() => null)
    : null;
  const recordExists = record != null;
  // [#20431] Given the declared columns, the matcher REFUSES a field-to-field
  // comparison between two columns of no shared comparison class, with
  // `INVALID_FILTER` / 400, for every record or for none. That is the
  // comparison the find's driver refuses to compile. Without the columns, the
  // matcher compared the two raw values, so the report answered `visible` true
  // or false, depending on how they happened to compare, for a request
  // enforcement refuses outright. Explain now answers with the refusal, the way
  // it already answers the matcher's other `INVALID_FILTER` refusals: the
  // explanation fails with the envelope the find fails with, and no record
  // verdict is reported.
  // [#21319] The same answer, by the same seam, for an operator the read
  // refuses on a column the object declares JSON-stored (a multi-valued field,
  // or a structured-JSON type): `matchUnderDeclaredColumns` judges it before
  // the matcher reads the record.
  const matches = (filter: unknown): boolean | undefined => {
    if (!recordExists) return undefined;
    if (filter == null) return true;
    return matchUnderDeclaredColumns(record as Record<string, unknown>, filter, object, declaredColumns);
  };

  // The composition enforcement runs before the query: when it throws, neither
  // layer answered, so neither may read as "contributes nothing".
  // [#22550] Composed for `rlsOp`, the door's operation for this verb. Composed
  // for the raw verb, a `transfer` reached the RLS compiler as a READ
  // (`mapOperationToRLS` sends an unlisted verb to `select`), so no
  // update-class policy and no ownership floor reached its verdict: a row an
  // update policy excludes was reported writable beside the door's 403.
  const layeredOrFault = deps.computeLayeredRlsFilter
    ? await settle(deps.computeLayeredRlsFilter(sets, object, rlsOp, context, { pendingApproverReads: !delegator }))
    : undefined;
  const layeredFault = layeredOrFault === DEPENDENCY_FAULT;
  const layered = layeredOrFault === DEPENDENCY_FAULT ? undefined : layeredOrFault;
  const layer0 = layered?.layer0;
  const layer1 = layered?.layer1;
  // [#24646 / ADR-0090 D10] An on-behalf-of by-id write may only touch a row the
  // delegator could touch: step 2.7 composes the DELEGATOR's write filter (its
  // own sets, its own context) and ANDs it into the same pre-image re-read as
  // the principal's — {@link delegatorRecordWriteFilter} is that composition,
  // for the verbs step 2.7 judges, judged on the `rls` layer with the
  // principal's Layer 1. A rejection fails the write, so it is reported fail
  // closed, as a rejection of the principal's own composition is.
  const delegatorWriteOrFault = delegator && recordExists && (rlsOp === 'update' || rlsOp === 'delete')
    ? await settle(delegatorRecordWriteFilter(deps, delegator, object, rlsOp))
    : undefined;
  const delegatorWriteFault = delegatorWriteOrFault === DEPENDENCY_FAULT;
  const delegatorWriteFilter = delegatorWriteOrFault === DEPENDENCY_FAULT ? undefined : (delegatorWriteOrFault ?? undefined);
  /** The business row filter this record's verdict is judged on: the principal's Layer 1, and the delegator's write filter beside it. */
  const recordLayer1 = delegatorWriteFilter
    ? (layer1 != null ? { $and: [layer1, delegatorWriteFilter] } : delegatorWriteFilter)
    : layer1;
  const rlsFault = layeredFault || delegatorWriteFault;
  const layeredFaultDetail = (layerName: string): string =>
    `${layerName} could not be evaluated: the row-level security composition threw, and enforcement ` +
    'fails the request on the same call — so the record is reported NOT visible (fail closed), never admitted.';

  // ── Layer 0: tenant_isolation (prepended as the always-first layer) ──────
  let tenantRecord: ExplainRecordAttribution;
  if (!recordExists) {
    tenantRecord = { outcome: 'not_evaluated', rules: [], detail: 'Record not found under a system read — filtered, deleted, or never existed.' };
  } else if (layeredFault) {
    tenantRecord = { outcome: 'not_evaluated', rules: [], detail: layeredFaultDetail('Layer 0 (the tenant wall)') };
  } else if (layered === undefined) {
    tenantRecord = { outcome: 'not_evaluated', rules: [], detail: 'Tenant layer split is unavailable on this engine build.' };
  } else if (layer0 == null) {
    tenantRecord = {
      outcome: 'not_evaluated', rowFilter: null, rules: [],
      detail: 'Layer 0 contributes nothing here — single-tenant mode, a non-tenant object, or a platform-admin crossing the wall (ADR-0095 D1).',
    };
  } else {
    const deny = isDenyAll(layer0);
    const m = matches(layer0);
    const excluded = deny || m === false;
    tenantRecord = {
      outcome: excluded ? 'excluded' : 'admitted',
      rowFilter: layer0,
      matchesRecord: deny ? false : m,
      rules: [{
        kind: 'tenant_filter',
        name: 'organization_isolation',
        predicate: layer0,
        via: context?.tenantId ? `organization ${context.tenantId}` : 'organization wall',
        effect: excluded ? 'excludes' : 'admits',
      }],
      detail: deny
        ? 'No active organization on the context — the tenant wall denies all rows (fail closed).'
        : excluded
          ? `Record's organization does not match the caller's active organization (${context?.tenantId ?? 'none'}).`
          : `Record is inside the caller's active organization (${context?.tenantId ?? 'none'}).`,
    };
  }
  layers.unshift({
    layer: 'tenant_isolation',
    kernelTier: 'layer_0_tenant',
    verdict: tenantRecord.outcome === 'excluded' ? 'denies' : layer0 ? 'narrows' : 'not_applicable',
    detail: 'Layer 0 tenant isolation — the always-first org wall, AND-composed before any business RLS (ADR-0095 D1).',
    contributors: [],
    record: tenantRecord,
  });

  // ── owd_baseline: ownership + the record baseline's own contribution ─────
  const ownerRaw = recordExists ? (record as Record<string, unknown>)[OWNER_FIELD] : undefined;
  const hasOwnerField = recordExists && OWNER_FIELD in (record as Record<string, unknown>);
  const ownerIsMe = ownerRaw != null && context?.userId != null && String(ownerRaw) === String(context.userId);
  const owdLayer = layers.find((l) => l.layer === 'owd_baseline');
  // [ADR-0168 D3.1] The half of the default this operation asks: an update is
  // opened to own company, a delete is not. A failure to tell names nothing.
  const companyHalf = isRead ? owd.ownCompany?.reads : rlsOperationForVerb(engineOp) === 'update' && owd.ownCompany?.writes;
  const viaOwnCompany = companyHalf && recordExists && deps.ownCompanyDefaultAdmits
    ? await deps.ownCompanyDefaultAdmits(object, recordId, context, isRead ? 'read' : 'write').catch(() => null)
    : null;
  if (owdLayer) {
    const owdRules: ExplainMatchedRule[] = [{
      kind: 'owd_baseline',
      name: owd.model,
      effect: owd.effect === 'private' ? (ownerIsMe || viaOwnCompany ? 'admits' : 'excludes') : 'admits',
      via: `OWD ${owd.model}`,
    }];
    if (hasOwnerField) {
      owdRules.push({
        kind: 'ownership',
        name: OWNER_FIELD,
        via: ownerIsMe ? 'owner' : `owned by ${ownerRaw ?? 'nobody'}`,
        effect: ownerIsMe ? 'admits' : 'neutral',
      });
    }
    owdLayer.record = !recordExists
      ? { outcome: 'not_evaluated', rules: [], detail: 'Record not found; baseline not evaluated.' }
      : {
          outcome: owd.effect === 'private' ? (ownerIsMe || viaOwnCompany ? 'admitted' : 'excluded') : 'admitted',
          matchesRecord: owd.effect === 'private' ? ownerIsMe || viaOwnCompany !== null : true,
          rules: owdRules,
          detail: viaOwnCompany && !ownerIsMe
            ? ownCompanyAdmitsSentence(owd.model, viaOwnCompany, isRead)
            : owd.effect === 'private'
            ? (ownerIsMe
                ? 'Caller owns the record — the private baseline admits it.'
                : owd.rowRuleMissing ? ROW_RULE_MISSING.owd_baseline
                : engineOp === 'transfer' && owd.ownCompany?.writes
                  ? `Baseline ${owd.model} admits only the owner to a change of owner; a share or sharing rule may still widen access (see the sharing layer).`
                : companyHalf
                  ? `Baseline ${owd.model} admits the owner and the people of the record's company, and the caller is neither; a share ` +
                    'or sharing rule may still widen access (see the sharing layer).'
                : 'Private baseline admits only the owner; a share or sharing rule may still widen access (see the sharing layer).')
            : `Baseline ${owd.model} admits the record at the row level; capability and field layers still apply.`,
        };
  }

  // ── sharing: the concrete shares + the sharing service's filter/gate ─────
  const shares = deps.listRecordShares && recordExists
    ? await deps.listRecordShares(object, recordId, context).catch(() => [])
    : [];
  // [ADR-0155 ② ruled R2] On an object whose storage does not evaluate the
  // share arm, no share row is consulted: each is evaluated and `neutral`, and
  // the layer's detail carries the sentence below.
  const sharesInertReason = (shares ?? []).length > 0 ? shareGrantsInertReasonOf(deps, object) : undefined;
  // [ADR-0170 D4] Whom a row that names a business unit reaches is asked of the
  // service that enforces it, for this principal, and told by `explain-unit-shares.ts`.
  // Not where share grants do not count: no unit row is consulted there either.
  const unitAnswers = deps.unitShares && (shares ?? []).length > 0 && sharesInertReason === undefined
    ? await deps.unitShares(object, shares, context).catch(() => [])
    : [];
  const shareRules: ExplainMatchedRule[] = (shares ?? []).map((s, index) => {
    const recipMatchesUser = sharesInertReason === undefined
      && s.recipient_type === 'user' && s.recipient_id != null && String(s.recipient_id) === String(context?.userId);
    const kind: ExplainMatchedRule['kind'] =
      s.source === 'rule' ? 'sharing_rule' : s.source === 'team' ? 'team' : 'record_share';
    return {
      kind,
      name: String(s.rule_name || s.source_id || s.id || 'share'),
      grants: s.access_level,
      via: `${s.recipient_type ?? 'user'}:${s.recipient_id ?? '?'}`,
      // A group or position recipient can't be confirmed against the principal
      // without expansion → reported `neutral` (evaluated, effect unknown here).
      effect: recipMatchesUser ? 'admits' : 'neutral',
      ...unitShareRule(s, unitAnswers[index]),
    };
  });
  // [#26180] A pending approval step the principal is on grants READ of the
  // one record it is about, while it is pending: named as the read share it is
  // ("via approval request N"). It admits a read and nothing else: on a write
  // it is evaluated and neutral, as the write gates never read it.
  const approvalRequests = deps.listApprovalReadGrants && recordExists
    ? await deps.listApprovalReadGrants(object, recordId, context).catch(() => [] as string[])
    : [];
  for (const requestId of approvalRequests ?? []) {
    shareRules.push({
      kind: 'record_share',
      name: String(requestId),
      grants: 'read',
      via: `approval request ${requestId}`,
      effect: isRead ? 'admits' : 'neutral',
    });
  }
  // [ADR-0142 D3/D4] The queue story, attributed on this layer beside the
  // shares, because the sharing service decides it: a record that SITS in a
  // queue (`owner_id` empty, `queue` set) is read and edited by the queue's
  // members — never deleted, so a delete explanation reports nothing — and a
  // `transfer` of an unowned record by the principal is a CLAIM when the
  // sharing model positively admits them, which needs no transfer grant.
  if (recordExists && rlsOperationForVerb(engineOp) !== 'delete' && hasOwnerField && (ownerRaw == null || ownerRaw === '') && context?.userId != null) {
    const row = record as Record<string, unknown>;
    const sittingIn = typeof row.queue === 'string' && row.queue !== '' ? row.queue : null;
    if (sittingIn && deps.queueMember) {
      const organizationId = row.organization_id != null && row.organization_id !== ''
        ? String(row.organization_id)
        : (context?.tenantId != null ? String(context.tenantId) : null);
      const member = await deps.queueMember(String(context.userId), sittingIn, organizationId).catch(() => false);
      shareRules.push({
        kind: 'queue_membership',
        name: sittingIn,
        via: member ? 'member of the queue the record sits in' : 'not a member of the queue the record sits in',
        effect: member ? 'admits' : 'neutral',
      });
    }
    if (engineOp === 'transfer' && deps.claimVerdict) {
      const verdict = await deps.claimVerdict(object, recordId, context).catch(() => 'deny');
      shareRules.push({
        kind: 'queue_claim',
        name: sittingIn ?? OWNER_FIELD,
        via: verdict === 'allow'
          ? 'a claim: the record is unowned and the sharing model admits the principal, so taking it needs no transfer grant'
          : 'not a claim: the sharing model does not positively admit the principal to this unowned record',
        effect: verdict === 'allow' ? 'admits' : 'neutral',
      });
    }
  }
  // A rejected read filter is not a `null` one: the matcher reads `null` as
  // "no filter" and admits the row, while the find it explains fails.
  const sharingFilterRead = deps.sharingReadFilter && recordExists
    ? await settle(deps.sharingReadFilter(object, context))
    : undefined;
  // [ADR-0155 D4, Q2 as ruled] A share-grant leaf in the filter is resolved at
  // this record before anything matches or publishes it: the record's id when
  // a grant admits it, no share arm otherwise. A leaf the pass does not
  // resolve throws D4's refusal here; the read's rejection is the filter's.
  // [ADR-0139 D7] A primary-record arm is resolved at this record first: the
  // pointed-at record's id when the principal reads it, no arm otherwise. The
  // same two failures: a leaf the pass does not resolve throws, a failed read
  // of the parent is the filter failing.
  const armsResolvedOrFault = sharingFilterRead === undefined || sharingFilterRead === DEPENDENCY_FAULT
    ? sharingFilterRead
    : await settle(resolvePrimaryRecordArmsAtRecord(
        sharingFilterRead, object, record as Record<string, unknown>, context,
        deps.resolveReadableParentRecord, deps.fixedReadLeafRefusalLog,
      ));
  const sharingFilterOrFault = armsResolvedOrFault === undefined || armsResolvedOrFault === DEPENDENCY_FAULT
    ? armsResolvedOrFault
    : await settle(resolveFixedReadLeavesAtRecord(
        armsResolvedOrFault, object, recordId, deps.resolveFixedReadLeaf, deps.fixedReadLeafRefusalLog,
      ));
  const readFilterFault = sharingFilterOrFault === DEPENDENCY_FAULT;
  const sharingFilter = sharingFilterOrFault === DEPENDENCY_FAULT ? undefined : sharingFilterOrFault;
  const sharingMatches = sharingFilter === undefined ? undefined : matches(sharingFilter);
  // Write ops: the by-construction verdict is the sharing service's own gate.
  // [ADR-0111 D3] delete has its own narrower gate (an edit share does not
  // confer delete), so a `delete` explanation consults canDelete, not canEdit.
  // [#30237] The gate is picked by the write CLASS, as the sharing middleware
  // picks it (`rlsOperationForVerb`): a `purge` is explained against canDelete.
  const writeClass = rlsOperationForVerb(engineOp);
  const writeGate = writeClass === 'delete' ? deps.canDeleteRecord : deps.canEditRecord;
  // A rejected gate is not an absent one: "no gate wired" hands the verdict to
  // ownership and read shares, while the by-id write it explains fails.
  const canEditOrFault = !isRead && writeGate && recordExists
    ? await settle(writeGate(object, recordId, context))
    : undefined;
  const writeGateFault = canEditOrFault === DEPENDENCY_FAULT;
  const canEdit = canEditOrFault === DEPENDENCY_FAULT ? undefined : canEditOrFault;
  // [#5493 / ADR-0105 D3] The by-id write gate DEFERS before it refuses: when
  // its per-record gate refuses an `update` or a `delete`, the sharing
  // middleware asks whether an app-authored row-level policy admits the row
  // for that verb, and only `admit` lifts the refusal, handing the row to the
  // pre-image gate (the `rls` layer below). Asked on that condition alone, so
  // a row the gate admits, abstains on or faulted on is explained as before;
  // every answer but `admit`, and a rejection, keeps the refusal, as at the door.
  // The verb deferred is the write CLASS (`rlsOperationForVerb`), as at the
  // middleware: a transfer's door is the by-id update of `owner_id`, so it is
  // deferred as an update, and the permanent delete's by-id `purge` [#30237]
  // as the delete it is. A `restore` addresses no live row (its record is in
  // the recycle bin, so `recordExists` is false and nothing reaches here).
  const authoredDeferralVerb: AuthoredRowWriteOperation | undefined =
    writeClass === 'update' || writeClass === 'delete' ? writeClass : undefined;
  const authoredRowWriteAdmits = canEdit === false && authoredDeferralVerb && deps.probeAuthoredRowWrite
    ? (await deps.probeAuthoredRowWrite(object, recordId, authoredDeferralVerb, context).catch(() => 'abstain')) === 'admit'
    : false;
  // [ADR-0055] A by-id write of a `controlled_by_parent` record (an update, a
  // delete, a transfer: {@link MASTER_CHECKED_BY_ID_WRITES}) is judged by the
  // master-detail write check (step 2.8), which the sharing gate above cannot
  // stand in for: it abstains on such a record, and its abstention reads as
  // `true`. So the check is asked for every such write of a record that exists,
  // with the explained context, and it decides whether it applies: `allow` and
  // `not_applicable` change nothing, every other outcome refuses
  // ({@link masterWriteCheckRefusal}). A rejection is the request failing,
  // exactly as for the gate.
  const masterOrFault = MASTER_CHECKED_BY_ID_WRITES.has(engineOp) && recordExists && deps.checkControlledByParentWrite
    ? await settle(deps.checkControlledByParentWrite(object, recordId, context))
    : undefined;
  const masterFault = masterOrFault === DEPENDENCY_FAULT;
  const masterRefusal = masterOrFault === undefined || masterOrFault === DEPENDENCY_FAULT
    ? undefined
    : masterWriteCheckRefusal(
        masterOrFault,
        engineOp,
        nullMasterReferenceOf(deps, object, record as Record<string, unknown>),
        chainAsksMasterRead(deps, object),
      );
  // [ADR-0055] A record-grained read of a `controlled_by_parent` record meets
  // a master leg too: the read door ANDs the record's master-derived read scope
  // (the master ids the principal can read, the chain included) into the find,
  // beside the row-level security above, and the sharing service imposes
  // nothing of its own on such an object (its effective model is `public`).
  // No other dependency answers that leg, so the read door's own by-id read is
  // asked (`recordAbsentToCaller`, the question the by-id writes ask), with the
  // explained context, and only where every leg this report models admits the
  // record: there the master leg is the one left that withholds it. A record
  // the door withholds is reported NOT visible, as the door answers, on the
  // sharing layer, the layer the write verbs' master check names. A rejection
  // fails the find, so it is reported fail-closed.
  const readStoryAdmits = isRead && recordExists && owd.model === 'controlled_by_parent'
    && !capsDeny && crudAllowed && !layeredFault && !readFilterFault
    && tenantRecord.outcome !== 'excluded'
    && !(layer1 != null && (isDenyAll(layer1) || matches(layer1) === false));
  const masterReadOrFault = readStoryAdmits && deps.recordAbsentToCaller
    ? await settle(deps.recordAbsentToCaller(object, recordId, context))
    : undefined;
  const masterReadFault = masterReadOrFault === DEPENDENCY_FAULT;
  // [ADR-0055 §2 as amended · #30905 ruling A] A record of an OPTIONAL master
  // whose master reference is empty names no master: the read door reads it
  // through the null-master arm (its owner, or View All on the object), never
  // through a master. Read off the registry by the spec's own resolver, the
  // one the door's relation resolver picks an optional master with, so the
  // narration names the arm the door answered on; the verdict is still the
  // door's own read above.
  const nullMasterFk = masterReadOrFault === true || masterReadOrFault === false
    ? nullMasterReferenceOf(deps, object, record as Record<string, unknown>)
    : undefined;
  const delegatorComposed = context?.onBehalfOf?.userId != null
    ? " (on this on-behalf-of read, the delegator's read scope is composed in as well)"
    : '';
  // [#48183] The door withholds the record from a principal who reads the one
  // it follows: what keeps it is the company. Asked of the same door, for the
  // master, and only where the object declares that rule. Acting on somebody's
  // behalf two principals are asked at once, and no one cause is named.
  const withheld = masterReadOrFault === true
    || (masterOrFault !== undefined && masterOrFault !== DEPENDENCY_FAULT && masterOrFault.outcome === 'unresolvable' && masterOrFault.reason === 'record_not_found');
  const companyHeldUnder = withheld && context?.onBehalfOf?.userId == null
    ? masterOfCompanyHeld(deps, object, record as Record<string, unknown>)
    : undefined;
  const otherCompany = companyHeldUnder !== undefined && deps.recordAbsentToCaller !== undefined
    && (await settle(deps.recordAbsentToCaller(companyHeldUnder.object, companyHeldUnder.id, context))) === false;
  const otherCompanyRefusal = otherCompany
    ? {
        outcome: 'excluded' as const,
        detail: `${isRead ? MASTER_READ_DERIVED : MASTER_DERIVED}, and the object holds its records to their own company ` +
          "(sharing.controlledByParent.withinRecordCompany): the principal reads the master, and the record's company is not one " +
          'reached by the posts that give them the read of this object, nor do they own the record. ' +
          (isRead ? 'The record is reported NOT visible, as the read door answers.' : 'The write answers as for an id that names no record.'),
      }
    : undefined;
  const masterReadRefusal: { outcome: ExplainRecordAttribution['outcome']; detail: string } | undefined =
    masterReadOrFault === true
      ? otherCompanyRefusal ?? {
          outcome: 'excluded',
          detail: nullMasterFk !== undefined
            ? `${MASTER_READ_DERIVED} when it names one, and it names none: its master reference '${nullMasterFk}' ` +
              'is empty, so it is read only by its owner and by a holder of View All on the object. The read door, ' +
              'asked by this principal, does not return it, though every row-level layer above admits it' +
              (record != null && (record as Record<string, unknown>)[OWNER_FIELD] == null
                ? ': it has no owner (a queue row), so View All alone reads it'
                : '') +
              delegatorComposed +
              '. The record is reported NOT visible, as the read door answers.'
            : `${MASTER_READ_DERIVED}: the read door, asked by this principal, does not return the record, though ` +
              "every row-level layer above admits it, so its master is outside the principal's read scope" +
              delegatorComposed +
              '. The record is reported NOT visible, as the read door answers.',
        }
      : undefined;
  // The same arm, when the door DOES return such a record: which half of the
  // null-master arm admitted it. Narration only; the layer's outcome is the
  // one the rest of this pass computes.
  const masterReadNullArmAdmits: string | undefined = masterReadOrFault === false && nullMasterFk !== undefined
    ? `${MASTER_READ_DERIVED} when it names one, and it names none: its master reference '${nullMasterFk}' is ` +
      'empty, and the read door returns it to this principal through the null-master arm — ' +
      (vamaEffective
        ? `View All on the object [${vamaSets.join(', ')}]`
        : ownerIsMe
          ? 'the principal owns it'
          : 'its owner or View All on the object') +
      delegatorComposed +
      '. No master is consulted for it.'
    : undefined;
  // [#44501] The read door returns it, and a pending approval step waits on the
  // principal for it: that alone admits it, whether or not they can read its
  // master. Narration only, as the arm above is.
  const masterReadApprovalAdmits: string | undefined = masterReadOrFault === false && approvalRequests.length > 0
    ? `Read is granted via approval request ${approvalRequests.join(', ')}, whether or not the principal can read the ` +
      "record's master: the principal is on its pending step's slate or holds the override, and the grant ends when the step resolves."
    : undefined;
  // One master leg per verb: the write check for a by-id write, the read
  // door's master scope for a read. At most one of the two is ever asked.
  const masterLegRefusal = (masterRefusal && otherCompanyRefusal) ?? masterRefusal ?? masterReadRefusal;
  // The sharing call THIS operation's row verdict rests on: the read filter for
  // a read (the sharing middleware ANDs it into every find), the per-record gate
  // for a write (the middleware gates every by-id write on it). Either one
  // rejecting fails the request whatever the OWD, so it is judged before the
  // baseline is.
  const sharingFaultDetail = isRead
    ? (readFilterFault
        ? "The sharing service's read filter could not be evaluated: it threw, and the find fails on the same " +
          'call — so the record is reported NOT visible (fail closed), never admitted.'
        : masterReadFault
          ? `${MASTER_READ_DERIVED}, and the read door's own by-id read of it could not be evaluated: it threw, and ` +
            'the find fails on the same call — so the record is reported NOT visible (fail closed), never admitted.'
          : undefined)
    : (writeGateFault
        ? `The sharing service's per-record ${writeClass === 'delete' ? 'delete' : 'update'} gate could not be ` +
          'evaluated: it threw, and the by-id write fails on the same call — so the record is reported NOT ' +
          'writable (fail closed), never admitted.'
        : masterFault
          ? 'The master-detail write check (controlled_by_parent, ADR-0055) could not be evaluated: it rejected — ' +
            `a refusal of the context or a store fault — and the by-id ${engineOp} fails on the same call, so the ` +
            'record is reported NOT writable (fail closed), never admitted.'
          : undefined);
  const anyShareAdmits = shareRules.some((r) => r.effect === 'admits');
  // ── read depth: did the depth-widened owner-match admit THIS row? ────────
  // The sharing read filter is ONE predicate carrying two grants: the
  // owner-match, which the read depth widens (own → [me], unit → my unit's
  // owners, org → no owner-match at all, ADR-0057 D1), OR-ed with the ids of the
  // caller's own shares. So "the filter admits the row" does not say WHICH half
  // admitted it. Read off facts this pass already holds: a filter match on a row
  // the caller neither owns nor holds a share on came from the owner-match
  // beyond the caller, which only a depth wider than `own` can reach.
  //   - An on-behalf-of read hands plugin-sharing the delegated context with no
  //     depth stamped, so its owner-match never widens there.
  //   - Below `org`, a `null` filter means the sharing service imposes no
  //     owner-match on this object at all (no owner column, a bypass object),
  //     which no depth produced.
  const delegatedRead = context?.onBehalfOf?.userId != null;
  const depthWidens = depthScope !== 'own';
  const depthAdmitsRow = isRead && recordExists && !sharingFaultDetail && owd.effect === 'private'
    && !delegatedRead && depthWidens
    && sharingMatches === true && !ownerIsMe && !anyShareAdmits && !viaOwnCompany
    && (depthScope === 'org' || sharingFilter !== null);
  let sharingOutcome: ExplainRecordAttribution['outcome'];
  if (!recordExists) {
    sharingOutcome = 'not_evaluated';
  } else if (sharingFaultDetail) {
    sharingOutcome = 'not_evaluated';
  } else if (masterLegRefusal) {
    sharingOutcome = masterLegRefusal.outcome;
  } else if (owd.effect !== 'private') {
    sharingOutcome = 'not_evaluated'; // baseline already grants the rows sharing would add
  } else if (canEdit !== undefined) {
    sharingOutcome = canEdit ? 'admitted' : 'excluded';
  } else if (viaOwnCompany && !ownerIsMe && !anyShareAdmits) {
    sharingOutcome = 'not_evaluated'; // the baseline's own-company half already admits the row
  } else if (depthAdmitsRow) {
    sharingOutcome = 'not_evaluated'; // read depth already admits the row sharing would add
  } else if (ownerIsMe || anyShareAdmits || sharingMatches === true) {
    sharingOutcome = 'admitted';
  } else if (sharingFilter === undefined && shares.length === 0) {
    sharingOutcome = 'not_evaluated';
  } else {
    sharingOutcome = 'excluded';
  }
  // [ADR-0170 D4] The unit rows, told in the detail where the layer judged the
  // record: as the reason it is admitted only at a level that opens the
  // explained verb, and no share opens a delete (ADR-0111 D3).
  const unitSharesTold = (detail: string): string => {
    if (sharingOutcome !== 'admitted' && sharingOutcome !== 'excluded') return detail;
    const answered = (shares ?? []).map((share, index) => ({ share, answer: unitAnswers[index] }));
    const opens = answered.filter(({ share }) => isRead || (writeClass === 'update' && share.access_level !== 'read'));
    return withUnitShareSentences(sharingOutcome === 'admitted' ? opens : [], answered, detail);
  };
  const sharingLayer = layers.find((l) => l.layer === 'sharing');
  if (sharingLayer) {
    sharingLayer.record = {
      outcome: sharingOutcome,
      // A faulted layer publishes no predicate and no match: neither is the
      // judgement behind a `not_evaluated` outcome.
      rowFilter: sharingFaultDetail || sharingFilter === undefined ? undefined : sharingFilter,
      matchesRecord: sharingFaultDetail ? undefined : sharingMatches,
      rules: shareRules,
      // A fault is only ever recorded against an existing record, and the
      // master leg [ADR-0055] is only ever asked of one.
      detail: withSharesInertSentence(sharesInertReason, unitSharesTold(sharingFaultDetail ?? masterLegRefusal?.detail ?? masterReadApprovalAdmits ?? masterReadNullArmAdmits ?? (!recordExists
        ? 'Record not found; sharing not evaluated.'
        : owd.effect !== 'private'
          ? 'Baseline is not private — sharing adds nothing beyond it for this record.'
          : canEdit !== undefined
            ? (canEdit
                // [#4647] Name the REAL reason the gate admitted the row. The
                // write gate consults the Modify All Data bypass after
                // ownership and shares, so "the sharing service grants write"
                // would be a false attribution for a bypass holder — precisely
                // the mis-reporting this issue was filed on, inverted.
                ? (!ownerIsMe && !anyShareAdmits && !viaOwnCompany && vamaEffective
                    ? `The write gate admits this record via the Modify All Data bypass [${vamaSets.join(', ')}], ` +
                      'not ownership or a share (see the vama_bypass layer).'
                    : viaOwnCompany && !ownerIsMe && !anyShareAdmits
                      ? ownCompanyAdmitsSentence(owd.model, viaOwnCompany, false)
                      : 'The sharing service grants write on this record (ownership or an edit/full share).')
                : (owd.rowRuleMissing ? ROW_RULE_MISSING.sharing : 'No ownership and no edit/full share grants write on this record.') +
                  (authoredRowWriteAdmits
                    ? ` The by-id ${engineOp} does not stop at that refusal: an app-authored row-level ${authoredDeferralVerb} ` +
                      'policy admits this record, so the write gate defers to row-level security (see the rls layer).'
                    : ''))
            : viaOwnCompany && !ownerIsMe && !anyShareAdmits
              ? `${shareRules.length} share(s) attached; none grants the caller access to this record, and the default ` +
                'visibility already admits it (see the owd_baseline layer).'
            : depthAdmitsRow
              ? `${shareRules.length} share(s) attached; none grants the caller access to this record — read depth ` +
                `'${depthScope}' already admits it, so sharing adds nothing here (see the depth layer).`
              : sharingOutcome === 'admitted'
                // A grant is named only where one exists: a share naming the
                // caller. A filter that admits the row without one says which
                // part of the sharing service let it through instead.
                ? (ownerIsMe
                    ? 'Caller owns the record — visible without a share.'
                    : anyShareAdmits
                      ? (isRead && approvalRequests.length > 0
                          ? `Read is granted via approval request ${approvalRequests.join(', ')}: the principal is on ` +
                            "its pending step's slate or holds the override, and the grant ends when the step resolves."
                          : `${shareRules.length} share(s) attached; access is granted for this record.`)
                      : sharingFilter === null
                        ? `${shareRules.length} share(s) attached; none grants the caller access, but the sharing ` +
                          'service imposes no owner-match on this object (rowFilter null), so the record is admitted without one.'
                        : `The sharing service's read filter admits this record (see rowFilter), but none of the ` +
                          `${shareRules.length} share(s) attached names the caller directly.`)
                : (owd.rowRuleMissing ? ROW_RULE_MISSING.sharing : `${shareRules.length} share(s) attached; none grants the caller access to this record.`) +
                  (vamaEffective
                    ? ` Superseded by the View/Modify All Data bypass [${vamaSets.join(', ')}] — see the vama_bypass layer.`
                    : '')))),
    };
  }

  // ── depth: what the read depth did to THIS row ───────────────────────────
  // Judged from the facts above (`depthAdmitsRow`), never from a second filter.
  // A row a share admits as well keeps `sharing` as its decider, the last layer
  // to admit it in pipeline order (`decidedBy`'s published contract); below
  // `org`, the one predicate cannot say whether the depth reached its owner
  // too, so that cell says so rather than guess.
  const depthLayer = layers.find((l) => l.layer === 'depth');
  if (depthLayer) {
    const ownerLabel = String(ownerRaw ?? 'nobody');
    const depthRecord = (outcome: ExplainRecordAttribution['outcome'], detail: string): ExplainRecordAttribution =>
      ({ outcome, rules: [], detail });
    depthLayer.record = !recordExists
      ? depthRecord('not_evaluated', 'Record not found; read depth not evaluated.')
      : !isRead
        ? depthRecord('not_evaluated',
            'The write depth is judged inside the sharing service\'s per-record write gate, together with ownership ' +
            'and shares; this report does not separate it from them (see the sharing layer).')
        : sharingFaultDetail
          ? depthRecord('not_evaluated',
              "Read depth widens the sharing service's owner-match, whose read filter could not be evaluated " +
              '(see the sharing layer).')
          : owd.effect !== 'private'
            ? depthRecord('not_evaluated', 'Baseline is not private — read depth adds nothing beyond it for this record.')
            : owd.rowRuleMissing && depthScope !== 'org'
            ? depthRecord('not_evaluated', ROW_RULE_MISSING.depth)
            : delegatedRead
              ? depthRecord('not_evaluated',
                  'On an on-behalf-of read the sharing filter is asked with the delegated context as it stands, so ' +
                  'read depth is not separated from it for this record (see the sharing layer).')
              : !depthWidens
                ? depthRecord('not_evaluated',
                    "Effective read depth is 'own' — it reaches no owner beyond the caller, so it adds nothing to " +
                    'the baseline for this record (see owd_baseline).')
                : sharingFilter === undefined
                  ? depthRecord('not_evaluated',
                      "Read depth widens the sharing service's owner-match, which is unavailable on this deployment.")
                  : ownerIsMe
                    ? depthRecord('admitted',
                        `Caller owns the record — inside every read depth, including '${depthScope}'; the baseline ` +
                        'already admits it (see owd_baseline).')
                    : viaOwnCompany
                      ? depthRecord('not_evaluated',
                          'The default visibility already admits this record, so read depth adds nothing to it (see owd_baseline).')
                    : depthAdmitsRow
                      ? depthRecord('admitted', depthScope === 'org'
                          ? "Effective read depth 'org' admits this record without a share: at org depth the sharing " +
                            'service imposes no owner-match (ADR-0057 D1).'
                          : `The record's owner (${ownerLabel}) is inside the caller's '${depthScope}' read depth — ` +
                            "the sharing service's owner-match admits it without a share (ADR-0057 D1).")
                      // [#26188] Ahead of the depth verdict below: with no
                      // hierarchy resolver the sharing service evaluates a
                      // hierarchy depth as 'own', so the owner is outside it for
                      // that reason, not because they are outside the caller's
                      // unit. Below 'org' and above 'own' every depth is a
                      // hierarchy one. A row the depth did admit is reported
                      // above as admitted, never as this.
                      : depthScope !== 'org' && deps.hierarchyResolverMounted?.() === false
                        ? depthRecord(sharingMatches === false ? 'excluded' : 'not_evaluated',
                            "Hierarchy resolver absent; depth evaluated as 'own'. The caller's " +
                            `'${depthScope}' read depth reaches no owner beyond the caller on this deployment` +
                            (sharingMatches === false
                              ? `, and the record's owner (${ownerLabel}) is not the caller; a share may still widen ` +
                                'access (see the sharing layer).'
                              : '; a share admits this record (see the sharing layer).'))
                      : sharingMatches === false
                        ? depthRecord('excluded',
                            `The record's owner (${ownerLabel}) is outside the caller's '${depthScope}' read depth; ` +
                            'a share may still widen access (see the sharing layer).')
                        : depthScope === 'org'
                          ? depthRecord('admitted',
                              "Effective read depth 'org' admits this record (no owner-match at org depth); a share " +
                              'admits it as well (see the sharing layer).')
                          : sharingFilter === null
                            ? depthRecord('not_evaluated',
                                'The sharing service imposes no owner-match on this object, so read depth has ' +
                                'nothing to widen for this record (see the sharing layer).')
                            : depthRecord('not_evaluated',
                                `A share admits this record (see the sharing layer); whether the caller's ` +
                                `'${depthScope}' read depth also reaches its owner is not separated from that share here.`);
  }

  // ── vama_bypass: what the bypass did to THIS row ─────────────────────────
  // [#4647] The layer that claims "ownership and sharing checks are skipped"
  // now says so at row granularity too, and says it from the same verdict the
  // write gate consults.
  const vamaLayer = layers.find((l) => l.layer === 'vama_bypass');
  if (vamaLayer) {
    vamaLayer.record = !recordExists
      ? { outcome: 'not_evaluated', rules: [], detail: 'Record not found; the bypass was not evaluated.' }
      : vamaEffective
        ? {
            outcome: 'admitted',
            rowFilter: null,
            rules: [],
            detail: `View/Modify All Data via [${vamaSets.join(', ')}] admits this record regardless of ownership — ` +
              'the same bypass the write path consults.',
          }
        : { outcome: 'not_evaluated', rules: [], detail: 'No View/Modify All Data bypass applies to this record.' };
  }

  // ── rls: the business (Layer 1) predicate for this record ────────────────
  const rlsLayer = layers.find((l) => l.layer === 'rls');
  if (rlsLayer) {
    if (!recordExists) {
      rlsLayer.record = { outcome: 'not_evaluated', rules: [], detail: 'Record not found; business RLS not evaluated.' };
    } else if (rlsFault) {
      rlsLayer.record = {
        outcome: 'not_evaluated',
        rules: [],
        detail: layeredFault
          ? layeredFaultDetail('Business RLS')
          : layeredFaultDetail("The delegator's write filter (ADR-0090 D10)"),
      };
    } else if (layered === undefined && !delegatorWriteFilter) {
      rlsLayer.record = { outcome: 'not_evaluated', rules: [], detail: 'Business RLS split is unavailable on this engine build.' };
    } else if (recordLayer1 == null) {
      rlsLayer.record = { outcome: 'not_evaluated', rowFilter: null, rules: [], detail: 'No business RLS policy applies to this record.' };
    } else {
      const deny = isDenyAll(recordLayer1);
      const m = matches(recordLayer1);
      const excluded = deny || m === false;
      // [#24164 ruling E′] An object's default row scope is named as itself,
      // reached through the object's declaration rather than a held set.
      const [objectDefault] = objectDefaultRowScopesOf([layer1, delegatorWriteFilter].filter(Boolean) as Record<string, unknown>[]);
      // [#25234 ruling A] A predicate that reads a declared membership key is
      // reached through the key: `via: 'membership:KEY'`, and the detail names
      // the roster row that links this record to the principal.
      const membershipKeys = await membershipKeyOutcomesFor(context, object);
      const membershipLink = !excluded ? membershipKeyLinkOf(record as Record<string, unknown>, membershipKeys) : undefined;
      const membershipVia = membershipLink?.key ?? membershipKeys[0]?.key;
      // [#46586] A record the row rules leave out and a pending step opens: the
      // rule is reported as it answers, and the request as what admits.
      const besideStep = layered?.rowRulesBesidePendingStep;
      const rulePredicate = besideStep ?? recordLayer1;
      const rulesDenyAll = isDenyAll(rulePredicate);
      const onlyTheStep = !excluded && besideStep !== undefined && (rulesDenyAll || matches(besideStep) === false);
      const ruleEffect = excluded || onlyTheStep ? 'excludes' as const : 'admits' as const;
      rlsLayer.record = {
        outcome: excluded ? 'excluded' : 'admitted',
        rowFilter: recordLayer1,
        matchesRecord: deny ? false : m,
        rules: [
          objectDefault
            ? {
                kind: 'rls_policy',
                name: objectDefault.name ?? '(unnamed)',
                via: 'object_default',
                predicate: rulePredicate,
                effect: ruleEffect,
              }
            : {
                kind: 'rls_policy',
                name: 'business_rls',
                ...(membershipVia ? { via: `membership:${membershipVia}` } : {}),
                predicate: rulePredicate,
                effect: ruleEffect,
              },
          ...(onlyTheStep
            ? approvalRequests.map((id) => ({
                kind: 'record_share' as const, name: id, grants: 'read' as const, via: `approval request ${id}`, effect: 'admits' as const,
              }))
            : []),
        ],
        detail: (rulesDenyAll
          ? 'Business RLS composes to DENY ALL for this principal.'
          : excluded || onlyTheStep
            ? 'The record does not satisfy the business row-level predicate.'
            : 'The record satisfies the business row-level predicate.') +
          (onlyTheStep
            ? ` Read is granted via ${approvalRequests.length > 0 ? `approval request ${approvalRequests.join(', ')}` : 'a pending approval step'}, ` +
              'whatever row rules the principal holds, until the step resolves.'
            : '') +
          (delegatorWriteFilter
            ? ` On this on-behalf-of ${engineOp}, the predicate is the principal's business RLS AND the delegator's ` +
              'own write filter, as the by-id write composes them (ADR-0090 D10).'
            : '') +
          (objectDefault ? objectDefaultRowScopeSource(object, [objectDefault]) : '') +
          (membershipLink?.sentence ?? ''),
      };
    }
  }

  // ── kernelTier on every layer + posture resolution ───────────────────────
  for (const l of layers) {
    if (!l.kernelTier) l.kernelTier = kernelTierOf(l.layer);
  }

  // ── decision.record: bottom line + decisive layer ────────────────────────
  const tenantExcluded = tenantRecord.outcome === 'excluded';
  const rlsExcluded = rlsLayer?.record?.outcome === 'excluded';
  // [#4647] The bypass admits any row of this object for this principal — the
  // row-level meaning of the `vama_bypass` layer's own claim. On the WRITE
  // branch the gate (`canEdit`/`canDelete`) is still the authority when it is
  // available, because the gate is what the request will actually hit and it
  // now consults this same bypass; the disjunction below only carries the
  // bypass where no gate answered (a deployment without plugin-sharing) and on
  // the read branch, whose row filter the bypass short-circuits identically.
  const vamaAdmitsRow = vamaEffective && recordExists;
  // `depthAdmitsRow` is the part of the sharing filter's match the sharing
  // layer no longer claims, so the disjunction is the one it always was.
  const businessRowAdmits = isRead
    ? owd.effect !== 'private' || ownerIsMe || sharingOutcome === 'admitted' || depthAdmitsRow || vamaAdmitsRow
      || (viaOwnCompany !== null && sharingMatches !== false)
    : canEdit !== undefined
      ? canEdit || authoredRowWriteAdmits
      : owd.effect === 'public' || ownerIsMe || sharingOutcome === 'admitted' || vamaAdmitsRow;

  // [#4647] Was the bypass DECISIVE? Only where the baseline and the concrete
  // shares would otherwise have excluded the row — an owner or a shared-to
  // principal is admitted with or without it, and reporting `vama_bypass` there
  // would over-credit the grant.
  const baselineAdmitsRow = viaOwnCompany !== null || (isRead ? owd.effect !== 'private' : owd.effect === 'public');
  const bypassWasDecisive = vamaAdmitsRow && !baselineAdmitsRow && !ownerIsMe && !anyShareAdmits;

  let visible: boolean;
  let decidedBy: NonNullable<ExplainDecision['record']>['decidedBy'];
  if (capsDeny) { visible = false; decidedBy = 'required_permissions'; }
  else if (!crudAllowed) { visible = false; decidedBy = 'object_crud'; }
  else if (!recordExists) { visible = false; decidedBy = undefined; }
  // [ADR-0090 D12] A read the object grant admitted only as the delegated
  // business-unit read reaches the covered units alone: the door's find
  // answers no other, so the layer that admitted it is the one that withholds it.
  else if (delegatedUnitScope && matches(delegatedUnitScope) === false) { visible = false; decidedBy = 'object_crud'; }
  // [#39485] So does one it admitted only as the pending approver's read: the
  // vouched records alone.
  else if (pendingApproverScope && matches(pendingApproverScope) === false) { visible = false; decidedBy = 'object_crud'; }
  else if (tenantExcluded) { visible = false; decidedBy = 'tenant_isolation'; }
  else if (rlsExcluded) { visible = false; decidedBy = 'rls'; }
  // A dependency that threw decides by failing the request, in the order the
  // pipeline calls it: the RLS composition runs before the sharing middleware.
  else if (rlsFault) { visible = false; decidedBy = 'rls'; }
  else if (sharingFaultDetail) { visible = false; decidedBy = 'sharing'; }
  // [ADR-0055] The master check refuses after the record's own row-level
  // security (step 2.8 runs below the pre-image gate), and names its leg on
  // the sharing layer, the record's write gate. A read's master leg is asked
  // only where the record's own row-level security admits it, and is named on
  // the same layer.
  else if (masterLegRefusal) { visible = false; decidedBy = 'sharing'; }
  else if (!businessRowAdmits) { visible = false; decidedBy = owd.effect === 'private' && !owd.rowRuleMissing ? 'sharing' : 'owd_baseline'; }
  // [#5493 / ADR-0105 D3] A row the write gate refused and its deferral
  // admitted was last admitted by the app-authored row-level policy.
  else if (authoredRowWriteAdmits) { visible = true; decidedBy = 'rls'; }
  else {
    visible = true;
    // `depth` ranks with `sharing`, the other layer that widens a private
    // baseline past its owner: a row no share and no ownership admits, but the
    // read depth does, is the depth layer's admission.
    decidedBy = bypassWasDecisive
      ? 'vama_bypass'
      : viaOwnCompany && !ownerIsMe && !anyShareAdmits
        ? 'owd_baseline'
      : (owd.effect === 'private' && !ownerIsMe && sharingOutcome === 'admitted')
        ? 'sharing'
        : depthAdmitsRow
          ? 'depth'
          : recordLayer1 != null
            ? 'rls'
            : owd.effect === 'private' && ownerIsMe
              ? 'owd_baseline'
              : layer0 != null
                ? 'tenant_isolation'
                : 'object_crud';
  }

  // The row-level security layer decides a write nothing opens as well: the
  // platform's ownership floor stands there. So a refusal is read off the ways
  // that could have admitted the row, never off the layer's name alone.
  const refusedAtRow = !visible && !rlsFault && !sharingFaultDetail && ['sharing', 'owd_baseline', 'rls'].includes(decidedBy ?? '');
  const followsParent = owd.model === 'controlled_by_parent';
  return {
    record: { recordId, visible, ...(decidedBy ? { decidedBy } : {}) },
    posture,
    ...(recordExists ? { story: {
      record: record as Record<string, unknown>,
      visible,
      decided: refusedAtRow && masterLegRefusal ? 'parent' : (refusedAtRow ? !businessRowAdmits : visible && !authoredRowWriteAdmits) ? 'row' : 'other',
      followsParent: followsParent && nullMasterReferenceOf(deps, object, record as Record<string, unknown>) === undefined,
      otherCompany,
      owns: ownerIsMe,
      byDefault: viaOwnCompany === 'company' ? 'own_company' : baselineAdmitsRow && !followsParent ? 'everyone' : null,
      rowRule: recordLayer1 != null,
      shares: openingShares(shareRules, shares ?? [], isRead ? 'read' : writeClass),
      bypassSets: vamaEffective ? vamaSets : [],
      depthReached: isRead ? depthAdmitsRow : canEdit === true && hasOwnerField,
    } } : {}),
  };
}

/**
 * Explain `input.context`'s access, asked by that same principal: a
 * self-explanation. Whether the explanation may say a record exists is decided
 * by the asker's read, and here the asker is the explained principal itself.
 */
export async function explainAccess(deps: ExplainEngineDeps, input: ExplainInput): Promise<ExplainDecision> {
  return explainAccessForAsker(deps, input, undefined);
}

/**
 * [#22792] The principal that asked for an explanation. Module-internal, as
 * {@link explainAccessForAsker} is.
 */
export interface ExplainAsker {
  /** The asking principal's context; `undefined` or the explained context itself is a self-explanation. */
  context: any;
  /**
   * [#22851, ruling C] The asker's own caller-context by-id read, classified
   * for an asker who is NOT the explained principal: `true` when the read
   * leaves the asker without the row, by returning none OR by refusing (a
   * declared 4xx); a store fault rejects. Asked only for such an asker: a
   * principal explaining itself is asked {@link ExplainAsker.self} when the
   * caller hands it, and otherwise the write path's question
   * (`recordAbsentToCaller`: absent means no row).
   */
  cannotRead: (object: string, recordId: string) => Promise<boolean>;
  /**
   * Present exactly when the asker IS the explained principal: a
   * self-explanation, however its context was copied on the way here. `readOf`
   * is the asker's own caller-context by-id read, classified three ways: a
   * row, no row, or `refused` (a declared 4xx, such as no read grant on the
   * object); a store fault rejects.
   *
   * [Ruling of record 6787890900] A principal whose read of the object is
   * refused gets the same explanation for every record id: the answer an id no
   * row carries gets, with the read's refusal named as the decider
   * ({@link explainRecordOnPass}). Nothing in it tells a stored record from a
   * missing one.
   */
  self?: { readOf: (object: string, recordId: string) => Promise<ExplainAskerRead> };
}

/** The asker's own by-id read, classified ({@link ExplainAsker.self}). */
export type ExplainAskerRead = 'row' | 'no_row' | 'refused';

/** The asker for one explanation, each of its read questions answered once per record. */
function askedOncePerRecord(asker: ExplainAsker | undefined): ExplainAsker | undefined {
  if (!asker) return undefined;
  const self = asker.self;
  return {
    context: asker.context,
    cannotRead: oncePerRecord(asker.cannotRead),
    ...(self ? { self: { readOf: oncePerRecord(self.readOf) } } : {}),
  };
}

/**
 * [#22792] Explain `input.context`'s access, asked by `asker`: the principal
 * that requested the explanation, which is not the principal being explained
 * when an administrator explains another user (ADR-0090 D6/D12). `undefined`
 * means the explained principal asks for itself.
 *
 * Ruling A of the explain-asker decision: whether an explanation may disclose
 * that a record exists is decided by the ASKER's read access, never by the
 * explained principal's. An asker who cannot read the record gets, for every
 * operation, exactly what an id no row carries gets: the record verdict and
 * every layer's per-record attribution. An asker who can read it learns
 * nothing new about its existence, and gets the full record story.
 *
 * [#22851] Ruling C settles what "cannot read" means for an asker explaining
 * ANOTHER principal, on the one caller-context by-id read: no row or a
 * declared refusal (`asker.cannotRead`).
 *
 * [Ruling of record 6787890900] A principal explaining itself cannot read an
 * id its own by-id read finds no row for, and one its read of the object
 * refuses. The refused read is answered for every id alike: the missing
 * record's answer, with the refusal of the read as its decider
 * ({@link ExplainAsker.self}).
 *
 * Module-internal on purpose: the package publishes {@link explainAccess},
 * whose signature and self-explanation answer this leaves as they are. The
 * security service's caller-authorized explain (`explainAccessForCaller`)
 * is the one caller that knows a different asker.
 */
export async function explainAccessForAsker(
  deps: ExplainEngineDeps,
  input: ExplainInput,
  asker: ExplainAsker | undefined,
): Promise<ExplainDecision> {
  // One explanation asks the read question of at most two principals (the
  // asker and the explained), from up to three places (the asker gate, the
  // by-id write guard, the master leg of a read), and the principal's READ
  // pass below asks it again: each (principal, record) pair is read once.
  const askerOnce = askedOncePerRecord(asker);
  return explainOnce({
    ...deps,
    recordAbsentToCaller: askedOnce(deps.recordAbsentToCaller),
    recordAbsentToWrite: askedOnce(deps.recordAbsentToWrite),
  }, input, askerOnce);
}

/**
 * [#29112] Explain one principal's access to MANY records of one object for one
 * operation: the batch form of `security/explain` (`recordIds`, #8326).
 *
 * The answer is the object-level decision — the one an explanation with no
 * `recordId` gives — plus `records`, where `records[i]` is the `record` verdict
 * the singular explanation of `recordIds[i]` gives: same order, same length,
 * a duplicated id answered at each of its positions.
 *
 * What makes the batch cheap is what makes it equal to N singular answers. The
 * object-level pass ({@link explainObjectPass}) reads no record id, so it runs
 * ONCE, and each distinct id then runs only the record pass
 * ({@link explainRecordOnPass}) over its own copy of that pass's layers, with
 * the asker gate and the per-explanation read memos {@link explainAccessForAsker}
 * sets up for one explanation set up afresh for it. Before this, the door ran a
 * whole singular explanation per id, the object-level pass included.
 *
 * `depsForRecord(id)` is the deps bag the singular explanation of `id` is
 * handed (a host may close a record's own questions over its id); `deps` is the
 * bag for the object-level pass, which reads only members no record id
 * reaches. Distinct ids are judged one at a time, in first-occurrence order,
 * as the door asked them; the first refusal fails the batch, as it failed it.
 */
export async function explainRecordsForAsker(
  deps: ExplainEngineDeps,
  depsForRecord: (recordId: string) => ExplainEngineDeps,
  input: Omit<ExplainInput, 'recordId'>,
  recordIds: readonly string[],
  asker: ExplainAsker | undefined,
): Promise<ExplainDecision> {
  const objectInput: ExplainInput = { object: input.object, operation: input.operation, context: input.context };
  const pass = await explainObjectPass(deps, objectInput, asker);
  // The object-level answer is taken before any record pass writes onto layers.
  const decision = decisionOf({ ...pass, layers: structuredClone(pass.layers) }, undefined);
  // The sharing read filter is the principal's, for the object: no record id
  // reaches it, so it is asked once per (object, context) for the batch, as
  // one explanation asks it once. A write's own question (`askedByAWrite`) is
  // another question, and so are the two reads memoised below.
  const readFilters = new Map<unknown, Map<string, Promise<unknown | null>>>();
  const sharedReadFilter = (ask: NonNullable<ExplainEngineDeps['sharingReadFilter']>) =>
    (object: string, context: any): Promise<unknown | null> => {
      let byObject = readFilters.get(context);
      if (!byObject) readFilters.set(context, (byObject = new Map()));
      const key = `${isAskedByAWrite()}\u0000${object}`;
      let answer = byObject.get(key);
      if (!answer) byObject.set(key, (answer = ask(object, context)));
      return answer;
    };
  const verdictById = new Map<string, NonNullable<ExplainDecision['record']>>();
  // [ADR-0155 D4] …and so a share-grant leaf in it is the same leaf for every
  // record of the batch: it is read once, keyed by every id the batch judges.
  const batchedLeafRead = batchedFixedReadLeafResolver(recordIds);
  const parentRecordRead = memoizedReadableParentRecordResolver();
  for (const recordId of new Set(recordIds)) {
    const recordDeps = depsForRecord(recordId);
    const askerOnce = askedOncePerRecord(asker);
    const out = await explainRecordOnPass(
      {
        ...recordDeps,
        recordAbsentToCaller: askedOnce(recordDeps.recordAbsentToCaller),
        recordAbsentToWrite: askedOnce(recordDeps.recordAbsentToWrite),
        ...(recordDeps.sharingReadFilter ? { sharingReadFilter: sharedReadFilter(recordDeps.sharingReadFilter) } : {}),
        ...(recordDeps.resolveFixedReadLeaf ? { resolveFixedReadLeaf: batchedLeafRead(recordDeps.resolveFixedReadLeaf) } : {}),
        ...(recordDeps.resolveReadableParentRecord
          ? { resolveReadableParentRecord: parentRecordRead(recordDeps.resolveReadableParentRecord) }
          : {}),
      },
      { ...pass, layers: structuredClone(pass.layers) },
      recordId,
      askerOnce,
    );
    verdictById.set(recordId, out.record);
  }
  return { ...decision, records: recordIds.map((id) => verdictById.get(id)!) };
}

/** One answer per (object, record) for the length of one explanation; a rejection stays the rejection it was. */
function oncePerRecord<T>(
  question: (object: string, recordId: string) => Promise<T>,
): (object: string, recordId: string) => Promise<T> {
  const asked = new Map<string, Promise<T>>();
  return (object, recordId) => {
    const key = JSON.stringify([object, recordId]);
    let answer = asked.get(key);
    if (!answer) {
      answer = question(object, recordId);
      asked.set(key, answer);
    }
    return answer;
  };
}

/**
 * The read question, memoized per (context, object, record) for the length of
 * one explanation. The answer to a question is the same however often it is
 * asked within one request; a rejection stays the rejection it was.
 */
function askedOnce(
  question: ExplainEngineDeps['recordAbsentToCaller'],
): ExplainEngineDeps['recordAbsentToCaller'] {
  if (question === undefined) return undefined;
  const byContext = new Map<unknown, (object: string, recordId: string) => Promise<boolean>>();
  return (object, recordId, context) => {
    let ask = byContext.get(context);
    if (!ask) {
      ask = oncePerRecord((o, r) => question(o, r, context));
      byContext.set(context, ask);
    }
    return ask(object, recordId);
  };
}

/**
 * [#22792] The preface every per-record attribution carries when a by-id write
 * is explained to an asker who can read a record the explained principal
 * cannot: the write never gets past that read, so the attribution shown is the
 * read's, and it says so.
 */
function principalReadPreface(operation: ExplainOperation, readsForItself: boolean): string {
  if (readsForItself) {
    return `The principal reads this record by a right to read alone, which decides no write, so its by-id ${operation} ` +
      'is refused. This attribution is of the read without that right: ';
  }
  return `The principal cannot read this record, so its by-id ${operation} answers 404 RECORD_NOT_FOUND, as an id ` +
    'no row carries does. This attribution is of that read: ';
}

/**
 * [#22792] Carry the explained principal's READ attribution onto a by-id write
 * explanation, layer by layer: each row-scoped layer's `record` becomes the
 * read's (prefaced), and the tenant layer's verdict, which its record decides,
 * follows it. The object-level fields stay the write's own.
 */
function attributeThePrincipalsRead(layers: ExplainLayer[], read: ExplainDecision, operation: ExplainOperation, readsForItself: boolean): void {
  const readLayers = new Map(read.layers.map((l) => [l.layer, l]));
  for (const layer of layers) {
    const readLayer = readLayers.get(layer.layer);
    if (!layer.record || !readLayer?.record) continue;
    layer.record = { ...readLayer.record, detail: principalReadPreface(operation, readsForItself) + (readLayer.record.detail ?? '') };
    if (layer.layer === 'tenant_isolation') layer.verdict = readLayer.verdict;
  }
}

/**
 * [Ruling of record 6787890900] Name a refused read on every per-record
 * attribution of a self-explanation whose principal's read of the object is
 * refused. Each attribution is already the one an id no row carries gets; the
 * preface says why, and names the layer that refused the read when the read
 * pass names one. It reads no record, so every id gets the same words.
 */
function attributeTheRefusedRead(layers: ExplainLayer[], decider: string | undefined): void {
  const preface = `The principal's own read of this object is refused${decider ? ` (the ${decider} layer)` : ''}, ` +
    'so this explanation is the same for every record id: ';
  for (const layer of layers) {
    if (!layer.record) continue;
    layer.record = { ...layer.record, detail: preface + (layer.record.detail ?? '') };
  }
}

/**
 * [#23157] The person a user id names, for the principal layer's prose: the
 * display name and email first and the id secondary — `Ada Lovelace
 * (ada@example.com; id usr_1)` — the way the explain panel's own Principal
 * line shows that person.
 *
 * The user row is read through the ASKER's door: `ql.findOne` under the
 * asker's context, every data middleware included, so the sentence carries
 * only what the asker could read of that user anyway, row-level and
 * field-level security both. An asker the read returns no row to, or a row
 * with neither a name nor an email, gets the bare id the sentence always
 * carried, and nothing more. So does a read that cannot run or that throws:
 * the label is presentation, never an input to a verdict, and the id it falls
 * back to is the fact the context already states.
 */
async function personOf(ql: any, askerContext: any, userId: string): Promise<string> {
  if (!userId || typeof ql?.findOne !== 'function') return userId;
  let row: any;
  try {
    row = await ql.findOne('sys_user', { where: { id: userId }, context: askerContext });
  } catch {
    return userId;
  }
  const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const name = text(row?.name);
  const email = text(row?.email);
  if (name && email && name !== email) return `${name} (${email}; id ${userId})`;
  if (name || email) return `${name || email} (id ${userId})`;
  return userId;
}

/**
 * [#29112] What the object-level pass settles, for the record-grained pass to
 * read. Everything in it is a function of the principal, the object and the
 * operation, never of a record id: the record pass decomposes the row story
 * FROM these facts and never re-judges them. So one pass answers every record
 * id of a batch exactly as it answers the one id of a singular explanation
 * ({@link explainRecordsForAsker}).
 */
interface ObjectPass {
  object: string;
  operation: ExplainOperation;
  context: any;
  dataOp: string;
  rlsOp: string;
  layers: ExplainLayer[];
  sets: PermissionSet[];
  setNames: string[];
  positions: string[];
  owd: OwdReading;
  capsDeny: boolean;
  crudAllowed: boolean;
  vamaEffective: boolean;
  vamaSets: string[];
  isPrivate: boolean;
  declaredColumns: MatchesFilterOptions | undefined;
  scope: string;
  delegatorSets: PermissionSet[] | null;
  delegatorContextForRls: any;
  readFilter: Record<string, unknown> | null | undefined;
  allowed: boolean;
  /** [ADR-0090 D12] The delegated business-unit read's confinement, when the object grant admitted the read through it. */
  delegatedUnitScope: Record<string, unknown> | null;
  /** [#39485] The pending approver's read's confinement, when the object grant admitted the read through it. */
  pendingApproverScope: Record<string, unknown> | null;
  /** [ADR-0148 D2] The grant to delete one's own record, where no other grant admits the delete. */
  ownDelete: ExplainedOwnDelete | null;
  /** `allowed`, had the object grant admitted the operation. */
  allowedPastGrant: boolean;
}

async function explainOnce(deps: ExplainEngineDeps, input: ExplainInput, asker: ExplainAsker | undefined): Promise<ExplainDecision> {
  const pass = await explainObjectPass(deps, input, asker);
  // Object-level (no recordId) is left BYTE-IDENTICAL: no tenant_isolation
  // layer, no kernelTier, no posture, no per-layer/decision `record`.
  const recordPart = input.recordId ? await explainRecordOnPass(deps, pass, input.recordId, asker) : undefined;
  return decisionOf(recordPart?.admittedByOwnDelete ? { ...pass, allowed: pass.allowedPastGrant } : pass, recordPart);
}

/** [#29112] The object-level pass of {@link explainOnce}: the nine layers, and the facts the record pass reads. */
async function explainObjectPass(deps: ExplainEngineDeps, input: ExplainInput, asker: ExplainAsker | undefined): Promise<ObjectPass> {
  const { object, operation, context } = input;
  const engineOp = EXPLAIN_TO_ENGINE_OP[operation];
  // [#3544] The gate operation (`engineOp`) and the data operation may differ —
  // today only for `export`, which is gated as itself but reads as a `find`.
  const dataOp = dataOpOf(operation, engineOp);
  // [#22550] ...and the row-level security operation may differ from both: a
  // lifecycle verb is composed as its nearest write class (transfer and restore
  // as update, purge as delete), the mapping the by-id write pre-image gate
  // (step 2.7) reads. Both RLS compositions below are asked for it.
  const rlsOp = rlsOperationForVerb(dataOp);
  const layers: ExplainLayer[] = [];

  // ── 1. principal ──────────────────────────────────────────────────────
  const sets = await deps.resolveSets(context).catch(() => [] as PermissionSet[]);
  const setNames = sets.map((s: any) => String(s.name ?? '?'));
  // [ADR-0090 D10] Agent/service intersection. When the principal acts on
  // behalf of a user, every layer below reports the INTERSECTION verdict —
  // the narrower of the agent's own grants and the delegator's. `delegatorSets`
  // stays null on the ordinary path, so each fold is a no-op and the report is
  // byte-identical to a non-delegated principal.
  let delegatorSets: PermissionSet[] | null = null;
  let delegatorContextForRls: any = null;
  let delegatorMissing = false;
  // The delegator's grants could not be READ — the resolution threw. The
  // middleware resolves the delegator un-caught, so the request fails: a
  // fail-closed denial like a missing delegator, never "no delegation", which
  // would let the agent's own grants decide alone.
  let delegatorUnresolved = false;
  // [#25107 · ADR-0090 D10] The organization the operation runs in, when the
  // delegator's own membership does not back it on a walled posture: the
  // prologue refuses every verb there, so this report is that denial, made
  // like a missing delegator's before any delegator set resolves.
  let delegatorOutsideOrganization: string | undefined;
  let delegatorNames: string[] = [];
  if (context?.onBehalfOf?.userId) {
    const del = await settle(resolveDelegatorContext(deps.ql, context));
    if (del === DEPENDENCY_FAULT) {
      delegatorUnresolved = true;
    } else if (del.kind === 'missing') {
      delegatorMissing = true;
    } else if (del.kind === 'resolved') {
      delegatorOutsideOrganization = delegatedOrganizationRefusal(context, del.context, deps.tenancyPosture);
      if (delegatorOutsideOrganization === undefined) {
        delegatorContextForRls = del.context;
        delegatorSets = await deps.resolveSets(del.context).catch(() => [] as PermissionSet[]);
        delegatorNames = delegatorSets.map((s: any) => String(s.name ?? '?'));
      }
    }
  }
  const delegatorRefused = delegatorMissing || delegatorUnresolved || delegatorOutsideOrganization !== undefined;
  const positions: string[] = context?.positions ?? [];
  // [Ruling of record 6355206139] The baseline THIS principal resolves: an
  // external's is `external_default`, never the configured member baseline,
  // and it is attributed by that name (`external-baseline.ts`).
  const baselineNames = humanBaselineFor(positions, deps.baselinePermissionSets);
  const externalBaseline = holdsExternalPosition(positions);
  // [ADR-0131 D3/D4; #24757] A set reaches a principal through a position only
  // when that position's DEFINITION names it — never by sharing the position's
  // name, a channel the resolver no longer has. Both definition-bound and
  // directly assigned sets arrive as `context.permissions`, so which one a set
  // is gets read from the held positions' definitions.
  //
  // [#25799] A set can arrive through both channels: the user's own grant row
  // AND a held position's definition. The resolver's own split of the two
  // (`directPermissions`, `resolveUserAuthzGrants` §6) says which, so such a
  // set names both, and revoking the position is not read as removing it. A
  // context the resolver did not build carries no split, and a set a held
  // definition names is then attributed to that position alone — unless the
  // caller marked the split as one it tried and could not read
  // (`directPermissionsUnread`), which is said rather than guessed.
  const boundBy = await positionBindingsOf(deps, positions);
  const direct: readonly string[] = Array.isArray(context?.directPermissions) ? context.directPermissions : [];
  const directUnread = context?.directPermissionsUnread === true;
  const viaOf = (name: string): string => {
    if (baselineNames.includes(name)) {
      return externalBaseline ? 'external baseline (org_external)' : 'additive baseline (ADR-0090 D5)';
    }
    const position = boundBy?.get(name);
    if (position !== undefined) {
      if (direct.includes(name)) return `direct grant + position:${position}`;
      return directUnread ? `position:${position} (whether a direct grant also names it could not be read)` : `position:${position}`;
    }
    if ((context?.permissions ?? []).includes(name)) {
      return boundBy ? 'direct grant' : 'direct grant or position definition (the position definitions could not be read)';
    }
    return 'resolved';
  };
  // [Ruling 「允许加只读字段」] `viaOf`'s channel as structure, read from the
  // same facts, and emitted only where those facts establish it. `direct`
  // needs the resolver's split to name the set; `position` alone needs the
  // split read and NOT naming it. So no source when the split was tried and
  // could not be read (`directUnread`), when the context carries none (an
  // agent, guest or system self-explanation), when the position definitions
  // could not be read, or when no channel the engine reads names the set
  // (`viaOf`'s bare 'resolved', or a set conferred some other way).
  const splitRead = Array.isArray(context?.directPermissions) && !directUnread;
  const directUntil: Record<string, string | null> =
    context?.directGrantUntil && typeof context.directGrantUntil === 'object' ? context.directGrantUntil : {};
  // [ADR-0168, epic phase 2] Where an answer comes from the organization's
  // adjustment, read from the composed catalog the enforcement reads. Output
  // only: an unreadable catalog leaves every adjustment field out.
  const provenance = await adjustmentProvenanceOf(deps, positions, setNames, context?.permissionSetAddresses);
  const sourceOf = (name: string): ExplainContributorSource | undefined => {
    if (baselineNames.includes(name)) return { kind: externalBaseline ? 'external_baseline' : 'baseline' };
    if (!boundBy || !splitRead) return undefined;
    const position = boundBy.get(name);
    if (direct.includes(name)) {
      // [#41642] When the user's own grant ends, where the rows were read.
      const until = Object.prototype.hasOwnProperty.call(directUntil, name) ? { until: directUntil[name] } : {};
      return position !== undefined ? { kind: 'direct', position, ...until } : { kind: 'direct', ...until };
    }
    return position !== undefined ? { kind: 'position', position } : undefined;
  };
  const setContributor = (n: string) => {
    const source = sourceOf(n);
    return { kind: 'permission_set' as const, name: n, via: viaOf(n), ...(source ? { source } : {}) };
  };
  // [ADR-0091 D2 / ADR-0049 / commit 42b05af89] Held-but-dropped grant rows (populated by
  // buildContextForUser when explaining by userId): present, but contributing
  // nothing, each carrying the closed reason enumeration (`expired` |
  // `deactivated`) — reported so "why did access disappear" is self-answering
  // for BOTH lifecycle controls, in ONE shared vocabulary.
  const droppedGrants: DroppedGrant[] =
    Array.isArray(context?.droppedGrants) ? context.droppedGrants : [];
  const expiredGrants = droppedGrants.filter((g) => g.state === 'expired');
  const deactivatedGrants = droppedGrants.filter((g) => g.state === 'deactivated');
  // [ADR-0091 D3] Positions held via delegation — attributed "via delegation
  // from X, until Y" so a delegated hat is visible in the report.
  const delegatedPositions: Array<{ name: string; from: string; until?: string }> =
    Array.isArray(context?.delegatedPositions) ? context.delegatedPositions : [];
  const delegationOf = (name: string): { from: string; until?: string } | undefined =>
    delegatedPositions.find((d) => d.name === name);
  // [#23157] The principal and its delegator are named as people, read
  // through the asker's door ({@link personOf}); a self-explanation's asker is
  // the explained principal.
  const askerContext = asker?.context ?? context;
  const principalPerson = context?.userId != null
    ? await personOf(deps.ql, askerContext, String(context.userId))
    : '(anonymous)';
  const delegatorPerson = context?.onBehalfOf?.userId
    ? await personOf(deps.ql, askerContext, String(context.onBehalfOf.userId))
    : '';
  // ...and so is the user each ADR-0091 D3 delegated position came from, once
  // per distinct user, in the clause and in the position's attribution alike.
  const positionDelegators = new Map<string, string>();
  for (const from of new Set(delegatedPositions.map((d) => d.from))) {
    positionDelegators.set(from, await personOf(deps.ql, askerContext, from));
  }
  const delegatorOf = (from: string): string => positionDelegators.get(from) ?? from;
  layers.push({
    layer: 'principal',
    verdict: delegatorRefused ? 'denies' : 'neutral',
    detail:
      `Principal ${principalPerson} holds position(s) [${positions.join(', ') || 'none'}] ` +
      `resolving to permission set(s) [${setNames.join(', ') || 'none'}] (union-merged, most-permissive).` +
      (context?.onBehalfOf?.userId
        ? delegatorMissing
          ? ` Acting on behalf of ${delegatorPerson}, who no longer exists — D10 fails CLOSED (access denied).`
          : delegatorUnresolved
            ? ` Acting on behalf of ${delegatorPerson}, whose grants could not be resolved (the lookup threw) — D10 fails CLOSED (access denied).`
            : delegatorOutsideOrganization !== undefined
              ? ` Acting on behalf of ${delegatorPerson}, who is not a member of organization '${delegatorOutsideOrganization}', ` +
                `the one this request runs in — D10 fails CLOSED (access denied).`
              : ` Acting on behalf of ${delegatorPerson} — effective access is the D10 INTERSECTION with the delegator's set(s) [${delegatorNames.join(', ') || 'none'}].`
        : '') +
      (delegatedPositions.length > 0
        ? ` ${delegatedPositions.length} position(s) held via delegation (ADR-0091 D3): [${delegatedPositions
            .map((d) => `${d.name} from ${delegatorOf(d.from)}${d.until ? ` until ${d.until}` : ''}`)
            .join(', ')}].`
        : '') +
      (expiredGrants.length > 0
        ? ` ${expiredGrants.length} grant(s) present but EXPIRED (ADR-0091): [${expiredGrants
            .map((g) => `${g.name}${g.until ? ` until ${g.until}` : ''}`)
            .join(', ')}] — contributing nothing.`
        : '') +
      (deactivatedGrants.length > 0
        ? ` ${deactivatedGrants.length} grant(s) present but DEACTIVATED (ADR-0049): [${deactivatedGrants
            .map((g) => g.name)
            .join(', ')}] — the catalogue row is switched off, contributing nothing until re-activated.`
        : ''),
    contributors: [
      ...positions.map((p) => {
        const d = delegationOf(p);
        return d
          ? { kind: 'position' as const, name: p, via: `delegation from ${delegatorOf(d.from)}${d.until ? ` until ${d.until}` : ''}` }
          : { kind: 'position' as const, name: p };
      }),
      ...setNames.map((n) => ({ kind: 'permission_set' as const, name: n, via: viaOf(n) })),
      // [commit 42b05af89] One shared "held but not resolving, because X" vocabulary for
      // every dropped row — the state member IS the reason, closed enum.
      ...droppedGrants.map((g) => ({
        kind: g.kind,
        name: g.name,
        via: g.state === 'expired'
          ? (g.until ? `held until ${g.until} — expired` : 'expired')
          : g.state === 'removed'
            ? `position:${g.position} — removed by this organization's adjustment`
            : 'held — deactivated',
        state: g.state,
        // [ADR-0168, epic phase 2] Read-only provenance of the removed case.
        ...(g.state === 'removed' && g.position
          ? { adjustment: { kind: 'set_removed_from_position' as const, permissionSet: g.name, position: g.position } }
          : {}),
      })),
    ],
  });

  // ── posture shared by later layers ────────────────────────────────────
  const secMeta = await deps.getObjectSecurityMeta(object);
  // [#18253] A name nobody declared is not a verdict — REFUSE instead of
  // walking nine layers and reporting `denies`.
  //
  // Every machine-readable channel of the report (`allowed: false`,
  // `object_crud: 'denies'`, HTTP 200) was byte-identical to a genuine
  // permission denial, so a misspelled API name reached the administrator as a
  // permission decision about a record that does not exist. Only the layer
  // PROSE differed (#10401/#10424), and no client branches on prose. The
  // maintainer ruling of 2026-09-17 (letter B): "a typo must not look like a
  // permission decision".
  //
  // ⚠️ The condition is the `'unknown'` CAUSE, not `unresolved` alone. The
  // other two causes are not absent objects and must keep the explanation they
  // have: an `'unpublished_draft'` declaration EXISTS (its remedy is "publish
  // it"), and `'metadata_unavailable'` is a read that did not answer, where
  // claiming absence would state as fact the half the outage made unknowable.
  // An absent `unresolvedCause` defaults to `'unknown'` — the same reading the
  // prose path has always given it (`unresolvedPostureExplainDetail`), so a
  // deps bag wired before #10401 is not silently exempted from the fix.
  //
  // This lives in the ENGINE rather than at the REST door so every caller of
  // `ISecurityService.explain` gets the same refusal: the door owns the
  // transport mapping (404 `OBJECT_NOT_FOUND`), never the judgement.
  if (secMeta.unresolved === true && (secMeta.unresolvedCause ?? 'unknown') === 'unknown') {
    throw new ExplainObjectNotFoundError(object, operation);
  }
  let schema: any = null;
  try { schema = deps.ql?.getSchema?.(object) ?? null; } catch { schema = null; }
  const declaredColumns = declaredColumnsOf(schema);

  // ── 2. required_permissions AND-gate ──────────────────────────────────
  const required = deps.requiredCaps(secMeta.requiredPermissions, dataOp);
  let capsDeny = false;
  if (required.length > 0) {
    const held = deps.evaluator.getSystemPermissions(sets);
    const missing = required.filter((c) => !held.has(c));
    // [ADR-0090 D10] Both principals must hold every required capability.
    const heldDel = delegatorSets ? deps.evaluator.getSystemPermissions(delegatorSets) : null;
    const missingDel = heldDel ? required.filter((c) => !heldDel.has(c)) : [];
    capsDeny = missing.length > 0 || missingDel.length > 0;
    layers.push({
      layer: 'required_permissions',
      verdict: capsDeny ? 'denies' : 'neutral',
      detail: capsDeny
        ? `'${object}' requires capability [${required.join(', ')}] for ${operation} — missing ` +
          `[${[...new Set([...missing, ...missingDel])].join(', ')}]` +
          (missingDel.length > 0 && missing.length === 0
            ? ' (the DELEGATOR lacks it — D10 intersection)'
            : '') +
          ` (checked BEFORE the CRUD grant, ADR-0066 ⑤).`
        : `Capability prerequisite [${required.join(', ')}] satisfied` +
          (delegatorSets ? ' by BOTH the agent and the delegator (D10)' : '') + '.',
      contributors: [],
    });
  } else {
    layers.push({
      layer: 'required_permissions',
      verdict: 'not_applicable',
      detail: `'${object}' declares no requiredPermissions for ${operation}.`,
      contributors: [],
    });
  }

  // ── 3. object_crud — the core grant, with per-set attribution ─────────
  // [Ruling of record 6755714726 on #32004] A `transfer` is the grant of edit
  // AND of the transfer grant ({@link objectGrantOf}); every other operation
  // is its evaluator cell.
  const agentCrud = objectGrantOf(deps.evaluator, engineOp, object, sets, { isPrivate: secMeta.isPrivate });
  // [ADR-0090 D10] Both principals must grant the CRUD op; the agent may not
  // act beyond the delegator's own reach (and vice-versa).
  const delegatorCrud = delegatorSets
    ? objectGrantOf(deps.evaluator, engineOp, object, delegatorSets, { isPrivate: secMeta.isPrivate })
    : true;
  // [#3545] An UNRESOLVED posture is a denial in the middleware, so it must read
  // as one here too — explain and enforcement disagreeing on a security surface
  // is the same `declared ≠ enforced` gap this engine exists to expose. Reported
  // on the existing `object_crud` layer (no new layer kind): the posture is what
  // that layer's grant is computed FROM, and reporting the real cause beats a
  // misleading "no set grants it" when the sets were never the problem.
  const postureUnresolved = secMeta.unresolved === true;
  // [ADR-0090 D12, ruling of record 6663849489] The one admission the read
  // door makes beside the grant, asked as the door asks it: only for an
  // operation the principal's sets do not grant, and through the door's own
  // judgment ({@link ExplainEngineDeps.delegatedUnitReadScope}). A delegated
  // (on-behalf-of) principal is never admitted by it.
  const delegatedUnitScope = !agentCrud && !postureUnresolved && !delegatorRefused && deps.delegatedUnitReadScope
    ? await deps.delegatedUnitReadScope(sets, object, engineOp, context, delegatorSets).catch(() => null)
    : null;
  // [#39485 · ruling 7402324742] …and the second, asked the same way where the
  // first admits nothing: the pending approver's read of the vouched records.
  const pendingApprover = !agentCrud && delegatedUnitScope === null && !postureUnresolved && !delegatorRefused
    && deps.pendingApproverReadScope
    ? await deps.pendingApproverReadScope(object, engineOp, context, delegatorSets).catch(() => null)
    : null;
  const pendingApproverScope = pendingApprover?.scope ?? null;
  const crudAllowed = (agentCrud || delegatedUnitScope !== null || pendingApproverScope !== null)
    && delegatorCrud && !delegatorRefused && !postureUnresolved;
  // [ADR-0148 D2] What `allowDeleteOwn` adds to a delete no grant admits: one
  // owned record at a time. The object's answer stays the grant's own, and
  // names the key; whether it admits a record is that record's answer
  // ({@link explainRecordOnPass}).
  const ownDelete = engineOp === 'delete' && !(agentCrud && delegatorCrud) && !postureUnresolved && !delegatorRefused
    ? explainedOwnDeleteOf(deps.evaluator, {
      object,
      schemaOf: (name) => (typeof deps.ql?.getSchema === 'function' ? deps.ql.getSchema(name) : undefined),
      deletesByCondition: deletesByConditionOf(deps.ql),
      isPrivate: secMeta.isPrivate,
      caller: { userId: context?.userId, permissionSets: sets },
      ...(delegatorSets ? { delegator: { userId: delegatorContextForRls?.userId, permissionSets: delegatorSets } } : {}),
    }, setContributor)
    : null;
  const setsGranting = (op: string): string[] => sets
    .filter((s) => deps.evaluator.checkObjectPermission(op, object, [s], { isPrivate: secMeta.isPrivate }))
    .map((s: any) => String(s.name ?? '?'));
  // [Ruling of record 6755714726 on #32004] A transfer's two halves may come
  // from two sets, so each half names its own: the sets granting edit, and the
  // sets holding the transfer grant. A set is attributed only where the
  // composition holds: the transfer grant without edit grants no transfer.
  const transferHalves = engineOp === 'transfer' && !postureUnresolved
    ? { edit: setsGranting('update'), grant: setsGranting('transfer') }
    : undefined;
  const granting = postureUnresolved
    ? []
    : transferHalves
      ? agentCrud
        ? sets.map((s: any) => String(s.name ?? '?')).filter((n) => transferHalves.edit.includes(n) || transferHalves.grant.includes(n))
        : []
      : setsGranting(engineOp);
  // Read only where the agent's own sets hold the transfer grant and grant no edit.
  const transferGrantWithoutEdit = transferHalves !== undefined
    && deps.evaluator.checkObjectPermission('transfer', object, sets, { isPrivate: secMeta.isPrivate })
    && !deps.evaluator.checkObjectPermission('update', object, sets, { isPrivate: secMeta.isPrivate });
  layers.push({
    layer: 'object_crud',
    verdict: crudAllowed ? 'grants' : 'denies',
    detail: crudAllowed
      ? delegatedUnitScope !== null
        ? `No resolved permission set grants ${operation} on '${object}'; the business units the principal's ` +
          `delegated admin scope covers are read as delegated administration (ADR-0090 D12), and no other ` +
          `(see readFilter).`
        // [#39709] A granting verdict's sentence opens with what grants it: the
        // pending approval's read, then why no permission set is named.
        : pendingApprover !== null
        ? `${operation} on '${object}' is granted via approval request ${pendingApprover.requestIds.join(', ')}: ` +
          `the principal may read, as a pending approver, the records the request's pending step waits on ` +
          `them for${pendingApprover.detailOf ? ` and the '${object}' records directly under such a '${pendingApprover.detailOf}' record` : ''}` +
          `, and no other, until the step resolves (see readFilter). No resolved permission set ` +
          `grants ${operation} on '${object}'.`
        : (transferHalves
          ? `${operation} on '${object}' is granted: edit by [${transferHalves.edit.join(', ')}] and the transfer ` +
            `grant by [${transferHalves.grant.join(', ')}]`
          : `${operation} on '${object}' is granted by [${granting.join(', ')}]`) +
          (delegatorSets ? ' AND by the delegator (D10 intersection).' : '.')
      : (postureUnresolved
        // [#10401] One wording, shared with the middleware's own throw, so
        // explanation and enforcement cannot drift into telling a reader two
        // different things about one refusal. See `unresolved-posture.ts`.
        ? unresolvedPostureExplainDetail(object, secMeta.unresolvedCause ?? 'unknown')
        : delegatorMissing
          ? `Delegator no longer exists — D10 fails closed (access denied).`
          : delegatorUnresolved
            ? `The delegator's grants could not be resolved — D10 fails closed (access denied).`
            : delegatorOutsideOrganization !== undefined
              ? `The delegator is not a member of organization '${delegatorOutsideOrganization}', the one this request ` +
                `runs in — D10 fails closed (access denied).`
              : agentCrud && !delegatorCrud
                ? `The agent grants ${operation} on '${object}' but the DELEGATOR does not — D10 intersection denies (an agent may not exceed the user it acts for).`
                : transferGrantWithoutEdit
                  ? `No resolved permission set grants edit on '${object}'. A transfer is an update of the record's ` +
                    `owner, so it needs edit beside the transfer grant: the transfer grant alone transfers no record.`
                  : `No resolved permission set grants ${operation} on '${object}'` +
                  (secMeta.isPrivate ? " (object is 'private' posture — non-superuser '*' wildcards are excluded, ADR-0066 D2)." : '.')) +
        (ownDelete ? ` ${OWN_DELETE_KEY_SENTENCE}` : ''),
    contributors: [
      ...granting.map((n) => {
        const adjustment = provenance ? objectCellAdjustment(provenance, n, object, operation) : undefined;
        return adjustment ? { ...setContributor(n), adjustment } : setContributor(n);
      }),
      // [ADR-0168, epic phase 2] A plain denial the app's own set would have
      // granted: the held set whose deciding cell this organization turned off.
      ...(!crudAllowed && provenance && !postureUnresolved && !delegatorRefused && !agentCrud
        ? deniedByAdjustment(provenance, setNames, object, operation).map(({ set, adjustment }) => ({ ...setContributor(set), adjustment }))
        : []),
    ],
  });

  // ── 4. fls ─────────────────────────────────────────────────────────────
  const agentMask = deps.getFieldMask(sets, object, secMeta.fieldRequiredPermissions);
  // [ADR-0090 D10] Intersect the two masks — a field is readable only if BOTH
  // principals can read it.
  const mask = delegatorSets
    ? intersectFieldMasks(agentMask, deps.getFieldMask(delegatorSets, object, secMeta.fieldRequiredPermissions))
    : agentMask;
  // [#9127] The field-mask decision has THREE outcomes, not two — hidden
  // (key deleted), PARTIALLY masked (key served, value replaced by the
  // field's `maskingRule`), and readable. `deps.getPartialMaskRules` is the
  // enforcement composition verbatim, never a second derivation of it: the
  // binary mask below cannot express the middle state, and reading it alone
  // is what made this layer call a partially-masked field fully hidden and a
  // gate-less rule field fully readable.
  //
  // The hidden/partial split is `FieldMasker.maskResults`' own: it deletes a
  // field when the binary mask denies it AND no rule applies, so a rule that
  // survived the explicit-deny exclusion always demotes `hidden` to `partial`
  // — including the capability-gated case, where the mask says `readable:
  // false` precisely because the unmask gate is what the rule softens.
  const partialRules = await deps.getPartialMaskRules(sets, object, delegatorSets);
  // Field-level security covers what a value is computed from: a computed
  // field the read mask deletes for what it reads is reported hidden, whole,
  // whatever masking rule of its own it carries — as step 4 deletes it.
  const computedWithheld = deps.getComputedFieldsWithheld
    ? await deps.getComputedFieldsWithheld(object, mask, partialRules, context)
    : new Set<string>();
  const partial = Object.keys(partialRules).filter((f) => !computedWithheld.has(f));
  const hidden = [
    ...Object.entries(mask)
      .filter(([f, p]) => p?.readable === false && !(f in partialRules) && !computedWithheld.has(f))
      .map(([f]) => f),
    ...computedWithheld,
  ];
  const listFields = (fields: string[], label: (f: string) => string): string =>
    `[${fields.slice(0, 25).map(label).join(', ')}${fields.length > 25 ? ', …' : ''}]`;
  const maskNarrows = hidden.length > 0 || partial.length > 0;
  const computedNotWhole = deps.getComputedFieldsNotServedWhole
    ? await deps.getComputedFieldsNotServedWhole(sets, object, delegatorSets, context)
    : new Set<string>();
  const fieldChannels = fieldChannelsOf(
    deps.evaluator.fieldVoteSources(object, sets),
    mask,
    new Set(hidden),
    new Set(partial),
    computedNotWhole,
    Object.keys(schema?.fields ?? {}),
  );
  const reopened = fieldChannels.filter(
    (e) => e.read?.channel === 'other_set_row' || e.read?.channel === 'view_all_fields',
  );
  const reopenedSentence =
    reopened.length > 0
      ? ` ${reopened.length} field(s) one held set's row hides are readable through another set: ` +
        `${listFields(reopened.map((e) => `${e.field} (${e.read!.channel === 'view_all_fields' ? 'viewAllFields' : 'row'} of ` +
          `${e.read!.sets!.map((s) => `"${s}"`).join(', ')})`), (f) => f)}.`
      : '';
  // [#25866 / ruling of record 6408558941] An entry that carries a `when` is
  // judged per ROW by the write gate (the incoming row of an insert, the
  // stored row before an update); this report holds no row, so each such entry
  // is reported AS a row-conditioned lock — which is also how every row-blind
  // reader applies it — rather than folded silently into the mask above. No
  // object-wide bit supersedes such a lock: Modify All casts no field vote and
  // `viewAllFields` votes no edit (the field-axis split, ruling of record
  // 6912661484). Each principal's entries are listed from its own sets: under
  // D10 the masks intersect, so a delegator's lock binds the agent too.
  const conditioned = [
    ...deps.evaluator.conditionedFieldEntries(object, sets),
    ...(delegatorSets ? deps.evaluator.conditionedFieldEntries(object, delegatorSets) : []),
  ];
  const describeConditioned = (e: (typeof conditioned)[number]): string =>
    `${e.field} (${e.editable ? 'editable' : 'locked'} when ${e.when}, set "${e.set}")`;
  const conditionedSentence =
    conditioned.length > 0
      ? ` ${conditioned.length} field permission(s) carry a row condition — judged per row by the write gate, ` +
        `applied as the lock everywhere else: ${listFields(conditioned.map(describeConditioned), (f) => f)}.`
      : '';
  // [ADR-0168 D4.7] A held set served closed because this organization's
  // adjustment of it cannot be read keeps its fields closed: name that as the
  // cause, for the fields the merge above did not re-open on both axes.
  const unreadableSentence = (provenance ? fieldsClosedByUnreadableAdjustment(provenance, setNames, object) : [])
    .map((c) => ({ ...c, fields: c.fields.filter((f) => mask[f]?.readable === false || mask[f]?.editable === false) }))
    .filter((c) => c.fields.length > 0)
    .map((c) => ` ${c.fields.length} field(s) are kept closed by permission set "${c.set}" because this organization's ` +
      `adjustment of it (in '${c.packageId}') cannot be read: ${listFields(c.fields, (f) => f)}. Adjust the set again, or ` +
      `restore the app's default, in Setup → Permission sets.`)
    .join('');
  layers.push({
    layer: 'fls',
    verdict: maskNarrows ? 'narrows' : 'not_applicable',
    detail:
      (maskNarrows
        ? [
            hidden.length > 0
              ? `${hidden.length} field(s) masked from responses: ${listFields(hidden, (f) => f)}`
              : null,
            partial.length > 0
              ? `${partial.length} field(s) PARTIALLY masked — the key is still served, its value ` +
                `replaced: ${listFields(partial, (f) => `${f} (${describeMaskingRule(partialRules[f])})`)}`
              : null,
          ]
            .filter((s): s is string => s !== null)
            .join('; ') +
          (delegatorSets ? ' (intersection of agent + delegator masks, D10).' : '.')
        : 'No field-level masking applies.') + reopenedSentence + conditionedSentence + unreadableSentence,
    contributors: [],
    fieldChannels: provenance
      ? fieldChannels.map((e) => {
          const adjustment = fieldAdjustment(provenance, setNames, object, e.field);
          return adjustment ? { ...e, adjustment } : e;
        })
      : fieldChannels,
  });

  // ── 5. owd_baseline ────────────────────────────────────────────────────
  // [Ruling of record 6355206139] An external principal meets the owner_only
  // floor unless a held grant's RLS speaks — the same answer the middleware
  // stamps for plugin-sharing, so the report and the query cannot disagree.
  const owdOpClass: 'read' | 'write' = dataOp === 'find' ? 'read' : 'write';
  const unowned = isUnownedBusinessObject(schema);
  const ruleHolder = externalGrantHolder(
    { unownedBusinessObject: unowned }, { sets, context }, delegatorSets && { sets: delegatorSets, context: delegatorContextForRls },
  );
  const owd = owdForPrincipal(
    { ...describeOwdFor(schema, rlsOp, deps.sharingServiceWired === true), unowned },
    context,
    isExternalAudienceContext(context) && deps.externalGrantSpeaks?.(ruleHolder.sets, object, owdOpClass, dataOp, ruleHolder.context) === true,
  );
  layers.push({
    layer: 'owd_baseline',
    verdict: owd.effect === 'public' ? 'neutral' : 'narrows',
    detail:
      `Record baseline (OWD) is ${owd.model}: ` + owdBaselineSentence(owd)
      + (engineOp === 'transfer' && owd.ownCompany?.writes ? OWN_COMPANY_NO_TRANSFER : ''),
    contributors: [],
    owd: { model: owdModelOf(schema), effect: owd.effect, ...objectDefaultVisibilityProvenance(deps.ql?.registry, object) },
  });

  // ── 6. depth ───────────────────────────────────────────────────────────
  const opClass = dataOp === 'find' ? 'read' : 'write';
  const depthHost = { permissionEvaluator: deps.evaluator, ql: deps.ql, companyDepth: deps.companyDepth ?? NO_COMPANY_DEPTH };
  const agentDepth = await (delegatorSets ? resolveCeilingDepth : resolveRecordDepth)(
    depthHost, opClass, object, context, sets, { isPrivate: secMeta.isPrivate },
  );
  // [ADR-0090 D10 — ruling 2026-09-08] The delegated row set is the AND of the
  // two identity legs, so the depth a reader of this report cares about is the
  // narrower of them — and a ceiling that DECLARES no depth contributes no
  // narrowing at all (`intersectDelegatedScope`). The agent leg here is the
  // SAME value the middleware stashes as `__readScope` (`security-plugin.ts`
  // step 2.6), computed by the SAME function (`resolveCeilingDepth`),
  // so a report saying "narrowed to 'own'" can never sit beside a query that
  // was not narrowed.
  const delegatorDepth = delegatorSets
    ? await resolveRecordDepth(
        depthHost, opClass, object, delegatorContextForRls, delegatorSets, { isPrivate: secMeta.isPrivate },
      )
    : null;
  const delegatorScope = delegatorDepth ? depthName(delegatorDepth) : null;
  const delegated = delegatorSets
    ? intersectDelegatedScope(depthName(agentDepth), delegatorScope!)
    : null;
  const scope = delegated ? narrowerScope(delegated.agentLegScope, delegatorScope!) : depthName(agentDepth);
  const depthApplies = owd.effect !== 'public';
  // The scope as the `depth` layer's structured `scope` (ruling 「允许加只读字段」):
  // the same value `detail` names, published only as one of the canonical depths.
  const reportedScope = SCOPE_ORDER.find((s) => s === scope);
  const depthSupport = deps.hierarchyDepthSupport?.();
  layers.push({
    layer: 'depth',
    verdict: !depthApplies ? 'not_applicable' : scope === 'own' || (owd.rowRuleMissing && scope !== 'org') ? 'neutral' : 'widens',
    detail: !depthApplies
      ? 'Depth axis does not apply (baseline already org-wide).'
      : `Effective ${opClass} depth: '${scope}' (ADR-0057 D1 — widest across granting sets; ` +
        (delegated
          ? delegated.narrowedByCeiling
            ? `narrowed from the delegator's '${delegatorScope}' to the agent ceiling's '${delegated.agentLegScope}' by the D10 intersection; `
            : `the agent ceiling declares no depth, so the delegator's '${delegatorScope}' stands under the D10 intersection; `
          : '') +
        // With no resolver no unit is read at all, so nothing narrows one.
        `${depthSupport === 'none' ? '' : "assignment BU anchors narrow which unit 'unit*' means, "}ADR-0090 Addendum).` +
        // The units of the person whose posts the depth comes from: the
        // delegator's on an on-behalf-of ask, whose own leg is a ceiling.
        await describeDepthUnits(deps.ql, delegatorDepth ?? agentDepth, depthSupport) +
        await describeDepthCompanies(deps.ql, delegatorDepth ?? agentDepth),
    contributors: [],
    ...(depthApplies && reportedScope ? { scope: reportedScope } : {}),
  });

  // ── 7. sharing ─────────────────────────────────────────────────────────
  layers.push({
    layer: 'sharing',
    verdict: owd.effect === 'private' && !owd.rowRuleMissing ? 'widens' : 'not_applicable',
    detail: owd.rowRuleMissing ? ROW_RULE_MISSING.sharingLayer : owd.effect === 'private'
      ? 'Record shares, sharing rules and team grants OR-in additional rows at query time (record-level; evaluate per record via the sharing service).'
      : 'Baseline already grants the rows sharing would add.',
    contributors: [],
  });

  // ── 8. vama_bypass ─────────────────────────────────────────────────────
  // [#4647] Resolved through `PermissionEvaluator.superuserBypassSets` — the
  // ONE bypass predicate. `ISecurityService.hasWriteBypass` folds through the
  // same function, and that is what plugin-sharing's `canEdit`/`canDelete`
  // (hence the `sys_attachment` `canEdit(parent)` gate) consult on the write
  // path. explain and enforcement ask the same question of the same code, so
  // they can no longer answer it differently for one (principal, record,
  // operation) triple.
  //
  // The bit is OPERATION-scoped: a write asks for `modifyAllRecords` exactly as
  // the write gate does, because "View All Data" is a read power and must not
  // widen a write. Reading either bit here (the pre-#4647 behaviour) would have
  // re-created the same contradiction one bit down.
  const vamaBit = superuserBypassBitForOperation(dataOp);
  const vamaOf = (list: PermissionSet[]): string[] =>
    deps.evaluator.superuserBypassSets(object, list, { isPrivate: secMeta.isPrivate, bit: vamaBit });
  const agentVama = vamaOf(sets);
  const delegatorVama = delegatorSets ? vamaOf(delegatorSets) : null;
  // [ADR-0090 D10] The bypass only survives the intersection when BOTH sides
  // hold it — an agent's own View-All must never let it see rows its delegator
  // cannot (the grant-ceiling makes agent VAMA impossible anyway; this is the
  // belt-and-braces at evaluation time).
  const vamaEffective = agentVama.length > 0 && (delegatorVama === null || delegatorVama.length > 0);
  const vamaSets = agentVama;
  // [#4647] A write question whose answer is "no bypass" still owes the admin
  // WHICH bit is missing: holding View All Data and being refused an update is
  // exactly the case this layer is read for.
  const viewOnlySets = vamaBit === 'modify' && agentVama.length === 0
    ? deps.evaluator.superuserBypassSets(object, sets, { isPrivate: secMeta.isPrivate, bit: 'view' })
    : [];
  layers.push({
    layer: 'vama_bypass',
    verdict: vamaEffective ? 'widens' : 'not_applicable',
    detail: vamaEffective
      ? `View/Modify All Data bypass held via [${vamaSets.join(', ')}]` +
        (delegatorVama ? ` AND by the delegator [${delegatorVama.join(', ')}]` : '') +
        ` — ownership and sharing checks are skipped` +
        (vamaBit === 'modify'
          ? ` (Modify All Data: the write path consults this SAME bypass).`
          : `.`)
      : agentVama.length > 0 && delegatorVama !== null && delegatorVama.length === 0
        ? `Agent holds View/Modify All Data via [${agentVama.join(', ')}] but the DELEGATOR does not — D10 intersection strips the bypass.`
        : viewOnlySets.length > 0
          ? `View All Data held via [${viewOnlySets.join(', ')}] does NOT bypass ownership for ${operation} — ` +
            `a write bypass requires Modify All Data (modifyAllRecords), so ownership and sharing still decide.`
          : 'No View/Modify All Data bypass.',
    contributors: vamaEffective ? vamaSets.map(setContributor) : [],
  });

  // ── 9. rls — the composed machine artifact ─────────────────────────────
  let agentFilter: Record<string, unknown> | null | undefined;
  try {
    agentFilter = await deps.computeRlsFilter(sets, object, rlsOp, context, { pendingApproverReads: !delegatorSets });
  } catch {
    agentFilter = { id: DENY_ALL_SENTINEL_ID };
  }
  // [ADR-0090 D10] AND the delegator's read filter into the composite — the
  // delegated principal sees only rows BOTH principals may see.
  let delegatorFilter: Record<string, unknown> | null | undefined;
  if (delegatorSets && delegatorContextForRls) {
    try {
      delegatorFilter = await deps.computeRlsFilter(delegatorSets, object, rlsOp, delegatorContextForRls);
    } catch {
      delegatorFilter = { id: DENY_ALL_SENTINEL_ID };
    }
  }
  // [ADR-0090 D12] The delegated business-unit read is confined as the door
  // confines it: `id IN <the covered units>`, ANDed beside the row-level
  // security at step 3.
  // [#39485] So is the pending approver's read: `id IN <the vouched ids>`.
  const filterParts = [agentFilter, delegatorFilter, delegatedUnitScope, pendingApproverScope].filter(Boolean) as Record<string, unknown>[];
  // [#20604] A composed filter the find cannot run is refused here, as
  // enforcement refuses it, and never published as the filter a read runs
  // under. Before the record-grained pass, so a record id no row carries is
  // refused too, as its find is. Only for a request that reaches the filter:
  // one the capability or CRUD gate denies is refused there first, by
  // enforcement and by this report alike.
  if (!capsDeny && crudAllowed) {
    for (const part of filterParts) refuseWhatTheMatcherRefuses(part, object, declaredColumns);
  }
  let readFilter: Record<string, unknown> | null | undefined =
    filterParts.length === 0 ? undefined : filterParts.length === 1 ? filterParts[0] : { $and: filterParts };
  const denyAll = filterParts.some(isDenyAll);
  // [#13639] The verdict above is value-agnostic; this payload collapse is NOT.
  // It rewrites the published `readFilter` into the documented `__deny_all__`
  // shape, so it stays keyed to the sentinel that shape already names. An
  // `__rls_deny__` denial is now reported as `denies` while `readFilter` keeps
  // reporting the predicate that was ACTUALLY composed.
  if (filterParts.some(isDenyAllSentinel)) readFilter = { id: DENY_ALL_SENTINEL_ID };
  // [#24164 ruling E′] Where the narrowing is an object's declared default row
  // scope, say so: its source is the object, not a set the principal holds.
  const objectDefaults = objectDefaultRowScopesOf(filterParts);
  // [#25234 ruling A] The declared membership keys this object's policies read,
  // as the composition above staged them on this context.
  const membershipKeys = await membershipKeyOutcomesFor(context, object);
  // [#42596] The held sets whose own row rules narrow this read, so a reader
  // can name them: the verdict alone also reads `narrows` for the tenant wall.
  // A collection that throws names no set; the filter above already decided.
  // [#44927] The door's own decision, not the bit alone: beside View All the
  // rules stay on every object whose posture does not permit skipping them.
  // Asked of the sets the collection is asked of, as the door asks each leg of
  // an on-behalf-of read.
  let rowRuleSets: string[] = [];
  if (readFilter && !denyAll && rowRuleSetsApply(operation) && deps.collectRowRules) {
    try {
      rowRuleSets = rowRulesSkippedForSuperuser(deps.evaluator, secMeta, object, rlsOp, sets)
        ? []
        : rowRuleSetNames(sets, deps.collectRowRules(sets, object, rlsOp, context));
    } catch {
      rowRuleSets = [];
    }
  }
  layers.push({
    layer: 'rls',
    verdict: denyAll ? 'denies' : readFilter ? 'narrows' : 'not_applicable',
    detail: (denyAll
      ? 'Row-level security composes to DENY ALL for this principal.'
      : readFilter
        ? 'Row-level security narrows the row set (see readFilter for the composed predicate)' +
          (delegatorFilter ? ' — intersection of agent + delegator filters (D10).' : '.') +
          (delegatedUnitScope ? ' The delegated business-unit read is confined to the units the delegated admin scope covers (ADR-0090 D12).' : '') +
          (pendingApproverScope ? ' The pending approver\'s read is confined to the records the pending approval requests are about' +
            (pendingApprover?.detailOf ? ', and those directly under them.' : '.') : '') +
          (objectDefaults.length > 0 ? objectDefaultRowScopeSource(object, objectDefaults) : '')
        : 'No RLS policy applies.') +
      (membershipKeys.length > 0 ? await membershipKeySource(deps, membershipKeys) : ''),
    // Name and channel only: the contract carries `source` on the object_crud
    // and vama_bypass layers alone (ExplainLayerSchema, `source`).
    contributors: rowRuleSets.map((n) => ({ kind: 'permission_set' as const, name: n, via: viaOf(n) })),
  });

  // [ADR-0148 D2] What stands in the way beside the object grant: the record
  // pass answers `allowed` again for a record the key admits.
  const allowedPastGrant = !capsDeny && !denyAll && !delegatorMissing;
  const allowed = allowedPastGrant && crudAllowed;

  return {
    object, operation, context, dataOp, rlsOp, layers, sets, setNames, positions, owd, capsDeny, crudAllowed,
    vamaEffective, vamaSets, isPrivate: secMeta.isPrivate, declaredColumns, scope, delegatorSets, delegatorContextForRls, readFilter, allowed,
    delegatedUnitScope, pendingApproverScope, ownDelete, allowedPastGrant,
  };
}

/**
 * [C2 / ADR-0095] Record-grained augmentation of an object-level pass: the
 * per-layer `record` attributions written onto `pass.layers`, and the record
 * verdict with the posture it was judged under.
 */
async function explainRecordOnPass(
  deps: ExplainEngineDeps,
  pass: ObjectPass,
  recordId: string,
  asker: ExplainAsker | undefined,
): Promise<{ record: NonNullable<ExplainDecision['record']>; posture: AuthzPosture; admittedByOwnDelete: boolean; told?: ToldStory }> {
  const {
    object, operation, context, dataOp, rlsOp, layers, sets, owd, capsDeny, vamaEffective, vamaSets,
    declaredColumns, scope, delegatorSets, delegatorContextForRls, delegatedUnitScope, pendingApproverScope,
  } = pass;
  let recordVerdict: NonNullable<ExplainDecision['record']>;
  const readQuestion = deps.recordAbsentToCaller;
  // [#22792] Ruling A of the explain-asker decision: the ASKER's read decides
  // whether this explanation may say the record exists. An asker the read
  // door does not return the record to gets, for every operation, the whole
  // answer an id no row carries gets: the record verdict and every layer's
  // `record`, all from the one missing-record path below. The read is the
  // read door's own caller-context by-id read, asked with the asker's
  // context, and no exemption sits beside it: a system asker is asked too,
  // and the door returns it every row.
  //
  // [#22851] Ruling C: an asker explaining ANOTHER principal is asked
  // `asker.cannotRead`, where a declared refusal of its read counts as
  // "cannot read" too.
  //
  // [Ruling of record 6787890900] A principal explaining itself is asked its
  // own read, classified three ways (`asker.self`): no row and a refusal are
  // both "cannot read", and a refusal is answered for every record id alike,
  // with the read's refusal as the decider (below). Without that question (the
  // published `explainAccess`), the write path's (`recordAbsentToCaller`:
  // absent means no row). A store fault fails the explanation either way.
  const askerContext = asker?.context ?? context;
  const askerIsPrincipal = asker?.self !== undefined || askerContext === context;
  const askerRead = asker?.self ? await asker.self.readOf(object, recordId) : undefined;
  const askerReadRefused = askerRead === 'refused';
  const askerCannotRead = askerRead !== undefined
    ? askerRead !== 'row'
    : askerIsPrincipal
      ? readQuestion !== undefined && (await readQuestion(object, recordId, context))
      : await asker!.cannotRead(object, recordId);
  // [ADR-0148 D2] The delete of a record the principal owns, where the key is
  // what admits it. Asked only past the asker's read: whose record it is, is
  // nothing an asker who cannot read it may learn, so they get the object's
  // answer, as they do for an id no row carries.
  const admittedByOwnDelete = pass.ownDelete !== null && !askerCannotRead
    && await attributeOwnDelete(pass.ownDelete, layers, recordId, deps.fetchRecord);
  const crudAllowed = pass.crudAllowed || admittedByOwnDelete;
  // [#21771] Ruling A on the write doors: a row the principal cannot READ is
  // a row that does not exist, so an update or delete of it answers what a
  // nonexistent id answers, wherever enforcement reaches that question: past
  // the capability and object CRUD gates (which answer first, as they do
  // here), for a principal with an identity. (A system principal reads every
  // row, so the question cannot change its answer.)
  //
  // [#22571] The door asks that question of the by-id `update` and `delete`
  // the caller addresses (`addressedByIdWriteId` in `security-plugin.ts`),
  // and a lifecycle verb reaches it as the operation its door is: a transfer
  // is the PATCH that writes `owner_id`, an update. So the guard reads the
  // explained verb through the one mapping step 2.7 reads, `rlsOp`
  // ({@link rlsOperationForVerb}), never the verb as asked: keyed on the raw
  // verb, a transfer of a row the caller cannot read was reported visible
  // beside the transfer door's 404. `restore` and `purge` map the same way
  // ([#30237] the by-id `purge`, the permanent delete, is a delete of the
  // addressed row).
  //
  // [#22761] The WHOLE record story answers it, not the record verdict
  // alone. The question is asked before the row story is written.
  //
  // [#22792] Who learns that the row exists is the asker's question, above.
  // When the asker is the explained principal, its answer is this one, and
  // a row the principal cannot read is attributed exactly as an id no row
  // carries. When the asker is someone else who CAN read the row, the
  // principal's write still answers what a nonexistent id answers, so the
  // verdict stays `visible: false`; but nothing about the row's existence is
  // withheld from that asker, so the verdict carries the decider of the
  // principal's READ, and each row-scoped layer carries that read's
  // attribution: the read is where the write stops, so it is the story of
  // the write. A second, read-operation pass yields it: no write-operation
  // pass composes the read's row-level security, read filter, read depth or
  // view bypass.
  const addressedByIdWrite =
    !askerCannotRead &&
    (rlsOp === 'update' || rlsOp === 'delete') &&
    !capsDeny &&
    crudAllowed &&
    Boolean(context?.userId);
  const principalCannotRead =
    addressedByIdWrite &&
    !askerIsPrincipal &&
    readQuestion !== undefined &&
    (await readQuestion(object, recordId, context));
  // [ruling 6429330267] The door decides on the read asked on the write's
  // behalf. A principal who reads the record and is not returned it there, the
  // asker itself included, reads it by a right to read alone, and the write
  // stops at that read as it does at the other.
  const writeQuestion = deps.recordAbsentToWrite;
  const readsForItself =
    addressedByIdWrite &&
    !principalCannotRead &&
    writeQuestion !== undefined &&
    (await writeQuestion(object, recordId, context));
  const attribution = {
    object, recordId, engineOp: dataOp, rlsOp, context, sets, layers, owd, capsDeny, crudAllowed,
    vamaEffective, vamaSets, declaredColumns, depthScope: scope,
    ...(delegatorSets && delegatorContextForRls ? { delegator: { sets: delegatorSets, context: delegatorContextForRls } } : {}),
    ...(delegatedUnitScope ? { delegatedUnitScope } : {}),
    ...(pendingApproverScope ? { pendingApproverScope } : {}),
  };
  const out = await applyRecordAttribution({
    ...attribution,
    deps: askerCannotRead || principalCannotRead || readsForItself ? { ...deps, fetchRecord: async () => null } : deps,
  });
  recordVerdict = out.record;
  const tell = async (row: RowStory | undefined, unread?: RecordStory['unread']): Promise<ToldStory | undefined> => {
    if (!row) return undefined;
    const story: RecordStory = { ...row, object, opClass: dataOp === 'find' ? 'read' : 'write', context, sets, isPrivate: pass.isPrivate, ...(unread ? { unread } : {}) };
    if (deps.explainStory) return deps.explainStory(story);
    const companies = await deps.explainCompanies?.(story);
    return companies && { companies };
  };
  let told = await tell(out.story);
  if (principalCannotRead || readsForItself) {
    const readPass = { object, operation: 'read', context, recordId } as const;
    const read = readsForItself
      ? await askedByAWrite(() => explainOnce({ ...deps, recordAbsentToCaller: writeQuestion }, readPass, asker))
      : await explainOnce(deps, readPass, asker);
    attributeThePrincipalsRead(layers, read, operation, readsForItself);
    // [ADR-0117 D7] Which ways to write cover the record is another question
    // than the read the write stops at, so the write's own story is taken, on
    // layers of its own: the report's keep the read's. A story that cannot be
    // told leaves the reason and the companies out, and never fails the report.
    if (deps.explainStory || deps.explainCompanies) {
      const write = await applyRecordAttribution({ ...attribution, deps, layers: layers.map((layer) => ({ ...layer })) }).catch(() => undefined);
      const refusedByRow = principalCannotRead && (read.reason ?? read.companies?.reason)?.kind === 'none';
      told = await tell(write?.story, refusedByRow ? 'row' : 'other');
    }
    // A read story that reaches no refusal names no decider: the door's
    // answer stands, `visible: false`, and no layer is credited with it.
    const readDecider = read.record && read.record.visible === false ? read.record.decidedBy : undefined;
    recordVerdict = { recordId, visible: false, ...(readDecider ? { decidedBy: readDecider } : {}) };
  }
  if (askerReadRefused) {
    // [Ruling of record 6787890900] A principal whose own read of the object
    // is refused is told, for every record id, the missing record's story
    // (written above) and the refusal of that read as its decider. The decider
    // is the read-operation pass's own: for a read, this pass; for any other
    // verb, a read pass of the same record, whose asker is refused the same
    // read, so it too reads no row. The refusal is a fact of the object, never
    // of a record, so no stored row reaches either. A read pass that names no
    // refusing layer leaves the decider out, for every id alike.
    const read = operation === 'read'
      ? recordVerdict
      : (await explainOnce(deps, { object, operation: 'read', context, recordId }, asker)).record;
    const readDecider = read && read.visible === false ? read.decidedBy : undefined;
    attributeTheRefusedRead(layers, readDecider);
    recordVerdict = { recordId, visible: false, ...(readDecider ? { decidedBy: readDecider } : {}) };
  }
  return { record: recordVerdict, posture: out.posture, admittedByOwnDelete, ...(told ? { told } : {}) };
}

/** [#29112] The decision {@link explainOnce} answers: the object-level pass, with its record part when one was asked. */
function decisionOf(
  pass: ObjectPass,
  recordPart: { record: NonNullable<ExplainDecision['record']>; posture: AuthzPosture; told?: ToldStory } | undefined,
): ExplainDecision {
  const { allowed, object, operation, context, positions, setNames, layers, readFilter } = pass;
  const recordVerdict = recordPart?.record;
  const posture = recordPart?.posture;
  const decision: ExplainDecision = {
    allowed,
    object,
    operation,
    principal: {
      userId: context?.userId ?? null,
      positions,
      permissionSets: setNames,
      ...(context?.principalKind ? { principalKind: context.principalKind } : {}),
      ...(context?.onBehalfOf?.userId ? { onBehalfOf: { userId: context.onBehalfOf.userId } } : {}),
      ...(posture ? { posture } : {}),
    },
    layers,
    // [#3544] `export` surfaces the read filter too — it streams the same
    // rows through the same filter, so omitting it would hide the very
    // narrowing that explains a short export.
    ...(operation === 'read' || operation === 'export' ? { readFilter: readFilter ?? null } : {}),
    // [#4647] `allowed` answers the OBJECT question and `record` the ROW one;
    // what they may never do is contradict each other about the same row. The
    // pre-#4647 payload could carry `allowed: true` beside
    // `record: { visible: false, decidedBy: 'sharing' }` for a Modify All Data
    // holder — the row verdict denying what the bypass layer above it said was
    // skipped. They agree now because the row verdict comes from the write gate
    // that consults the same bypass `allowed`'s RLS composition short-circuits.
    ...(recordVerdict ? { record: recordVerdict } : {}),
    ...recordPart?.told,
  };
  return decision;
}
