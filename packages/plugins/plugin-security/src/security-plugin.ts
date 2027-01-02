// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { AdjustedBaselineBodies } from './adjusted-permission-set-reads.js';
import { measureServerTiming } from '@objectstack/observability';
import { permissionSetHoldersByName } from './adjusted-permission-set-reads.js';
import { describePermissionSetAdjustment } from '@objectstack/core';
import { declaredHttpStatus } from '@objectstack/types';
import { Plugin, PluginContext, POSTURE_LADDER, ReleasableAsyncLocalStorage, buildEffectiveObjectPermissions, engineExternalWriteForbidden, registryObjectPackageDisabled } from '@objectstack/core';
import type { EffectiveObjectPermission, PermissionSet, RowLevelSecurityPolicy, TenantLayer0Verdict } from '@objectstack/spec/security';
import { describeHighPrivilegeBits } from '@objectstack/spec/security';
import type { AnchorBindingContext } from '@objectstack/spec/security';
// [#21829] `MAX_BULK_PER_ROW_HOOK_ROWS`: the platform's row ceiling for one
// predicate write, which also bounds the id list a predicate write's read
// question composes (see PREDICATE_WRITE_READABLE_ID_CAP).
import { FieldMaskingRuleSchema, MAX_BULK_PER_ROW_HOOK_ROWS, type FieldMaskingRule } from '@objectstack/spec/data';
import { StandardErrorCode } from '@objectstack/spec/api';
import type { NumberComparandDoorFieldMeta } from '@objectstack/spec/data';
import {
  localWriteEpochSource,
  resolveWriteEpochSource,
  type WriteEpochSource,
} from './write-epoch-source.js';
import { detailCompanyPart, detailWithheldFromWriter, heldToADetailCompany, type DetailCompanyHost } from './detail-company.js';
import { CompanyDepth, type CompanyDepthHost } from './company-depth.js';
import { PermissionEvaluator, crudBucketForOperation, type CatalogSetLoader } from './permission-evaluator.js';
import { composeHumanBaselinePermissionSets, PLATFORM_BASELINE_PERMISSION_SET } from './app-default-permission-set.js';
import { DelegatedAdminGate } from './delegated-admin-gate.js';
import {
  controlledByParentReadFilter,
  pendingApproverReadAdmission,
  pendingApproverUngrantedRead,
  recordReadBasis,
  type ControlledByParentReadHost,
  type PendingApproverReadAdmission,
  type PendingApproverUngrantedReadHost,
  type RecordReadBasisHost,
} from './pending-approver-read-admission.js';
import {
  INVITATION_PLACEMENT_SERVICE,
  createInvitationPlacementService,
} from './invitation-placement.js';
import {
  unregisterGrantPermissionSetNameHooks,
} from './grant-permission-set-name.js';
import { unregisterPermissionSetPackageStamp } from './stored-permission-set-package-stamp.js';
import { unregisterPackagelessGrantSetNameHooks } from './packageless-grant-set-names.js';
import {
  SHARING_RULES_SERVICE,
  type DeclaredSharingRuleReader,
} from './access-upgrade-report.js';
import { ACCESS_UPGRADE_CHECK_SERVICE, createAccessUpgradeCheck } from './access-upgrade-check.js';
import type { ExplainDecision } from '@objectstack/spec/security';
import type { II18nService, IMetadataService, IObjectQLEngine, RecordDepth } from '@objectstack/spec/contracts';

import {
  readAcceptedDefaultPermissionSetsOption,
  refuseAcceptedDefaultsWithoutWall,
  type DeploymentAcceptance,
} from './suggested-audience-bindings.js';
import { refuseAgentCeilingInBaselineOptions } from './agent-ceiling-grant-refusal.js';
import { refuseSecurityWithoutSharing, refuseWithheldBootPhaseHooks } from './sharing-floor.js';
import { RLSCompiler, RLS_DENY_FILTER, policyDeclaresClause } from './rls-compiler.js';
import {
  andComposeLayers,
} from './tenant-layer.js';
import {
  isVerifiedPlatformOwnerRow,
} from './platform-owner-wall-bypass.js';
import { isConfiguredPlatformAdminEmail, createSecurityCatalogReader, bindSecurityCatalogReader, securityCatalogReaderOf, readPositionGrantsInForce, countPositionHolders, describePermissionSetReach, resolveCatalogReference, positionGrantedSetsByName } from '@objectstack/core';
// [#25223 cut 1] The leaf readers (policy collection, unresolved-posture
// probes, field masks, field-name tables); the methods of the same names below
// hand each body the members it reads (`ObjectInputsHost`).
import {
  admitCollectedPolicy,
  collectRLSPolicies,
  computeForbiddenFieldWrites,
  computePartialMaskRules,
  computeQueryGuardFieldPerms,
  computeReadPartialMaskRules,
  extractTargetField,
  foldFieldRequiredPermissions,
  getObjectFieldNames,
  loadObjectFieldNames,
  maskOperationResult,
  postureHasComputedHops,
  probeMetadataOutage,
  resolveHopWithheldFields,
  probeUnpublishedDraft,
  resolveUnresolvedCause,
  warnAuthoredTenantPolicyOnce,
  writeCheckFieldOptions,
  type HopTarget,
  type ObjectInputsHost,
  type FieldWriteRow,
} from './security-plugin-object-inputs.js';
// [#25223 cut 2] The controlled-by-parent master relation (ADR-0055 §1) and its
// two reports; the methods of the same names below hand each body the members
// it reads (`CbpRelationHost`).
import {
  reportCbpMasterUnresolved,
  reportOwnerMayEditWithoutOwnerColumn,
  reportRejectedReferenceAlias,
  resolveCbpRelation,
  type CbpRelationHost,
} from './security-plugin-cbp-relation.js';
// [#25223 cut 3] The controlled-by-parent write gate (ADR-0055 §3, step 2.8):
// the served check, the gate, its chain walk, the predicate-write master set
// and the master-row edit verdict; the methods of the same names below hand
// each body the members it reads (`CbpWriteGateHost`).
import {
  assertControlledByParentChainEditable,
  assertControlledByParentWrite,
  assertMasterRowEditable,
  checkControlledByParentWrite,
  controlledByParentPredicateWriteMasters,
  type CbpPredicateWriteSelection,
  type CbpWriteGateHost,
  type MasterGateDenial,
} from './security-plugin-cbp-write-gate.js';
// [#25223 cut 4] The controlled-by-parent read leaf (ADR-0055 §2, ADR-0139 D6)
// and its chain refusal; the methods of the same names below hand each body
// the members it reads (`CbpReadFilterHost`).
import {
  computeControlledByParentFilter,
  controlledByParentChainRefusal,
  type CbpReadFilterHost,
} from './security-plugin-cbp-read-filter.js';
// [#25223 cuts 5 and 6] Step 3.7's Layer 0 tenant write wall, composed once per
// write (ADR-0123 D2, ADR-0095 D1), its no-active-organization pre-test and its
// verdict for the write preview; the methods of the same names below hand each
// body the members it reads (`WriteTenantWallHost`).
import {
  composeWriteTenantWall,
  organizationWallRefusal,
  scopeRefusalOfAddressedUpdate,
  writeWallVerdict,
  type WriteTenantWallHost,
} from './security-plugin-write-tenant-wall.js';
// [#44848] The field-write check's verdict for the write preview, handed over with the wall's.
import { fieldWriteVerdict } from './security-plugin-field-write-verdict.js';
import { companyNamingVerdict } from './company-naming-gate.js';
// [#25223 cut 6] The context prologue of the engine middleware (ADR-0096 D5,
// ADR-0090 D10) and its guest organization refusal (ADR-0138 D4); the methods
// of the same names below hand each body the members it reads
// (`OperationPrincipalsHost`). `principalLessDenial`, the strict-mode refusal
// only the prologue throws, moved with it; it is imported type-only so that
// `isPrincipalLessContext`'s docblock still links to it.
import {
  refuseGuestWithoutOrganization,
  resolveOperationPrincipals,
  resolveVettedDelegator,
  type OperationPrincipalsHost,
  type principalLessDenial,
} from './security-plugin-operation-principals.js';
// [#25223 cut 7] The RLS filter layers (ADR-0095 D1): the layered Layer 0 /
// Layer 1 computation, the verified platform-owner probe its read wall asks,
// the write `check` compile (ADR-0058 D4) and the membership staging both
// compiles ask (ADR-0105 D11); the methods of the same names below hand each
// body the members it reads (`RlsFilterHost`).
import {
  computeLayeredRlsFilter,
  computeTenantLayer0Only,
  computeWriteCheckFilter,
  isVerifiedPlatformOwnerSession,
  stageRlsMembership,
  type RlsFilterHost,
} from './security-plugin-rls-filter.js';
import { resolverCollisionMessage, resolverCollisionsOf } from './object-membership-keys.js';
// [#25223 cut 8] The permission-set resolution for an execution context: the
// resolution itself, the namesake-set report and the memo's key; the methods
// of the same names below hand each body the members it reads
// (`PermissionSetsHost`).
import {
  permissionSetMemoKey,
  reportUngrantedNamesakeSets,
  resolvePermissionSetsForContextUnmemoized,
  warmPermissionSetLookups,
  type PermissionSetsHost,
} from './security-plugin-permission-sets.js';
// [#25223 cut 8] The addressed-write readers: the by-id and predicate write
// the caller addressed, the read question a predicate write is narrowed by,
// the single id of a write and the by-id row read the provenance and
// pre-image gates share; the methods of the same names below hand each body
// the member it reads (`AddressedWritesHost`).
import {
  addressedByIdWriteId,
  addressedPredicateWrite,
  extractSingleId,
  readableRowsScopeForPredicateWrite,
  readRowById,
  refusalOfUnreadableRow,
  type AddressedWritesHost,
} from './security-plugin-addressed-writes.js';
// [#25223 cut 9] The row-level read scope: the scope the service serves to
// the doors that compile their own statement, and the same scope for an
// on-behalf-of caller; the methods of the same names below hand each body the
// members it reads (`ReadFilterHost`).
import {
  computeDelegatedReadFilter,
  getReadFilter,
  type ReadFilterHost,
} from './security-plugin-read-filter.js';
// [#25223 cut 9] The field readers: the derivation every field projection
// shares, the readable projection and the posture a caller's gates read; the
// methods of the same names below hand each body the members it reads
// (`FieldReadersHost`).
import {
  computeReadableFields,
  resolveCallerPosture,
  resolveProjectionFieldMask,
  type FieldReadersHost,
} from './security-plugin-field-readers.js';
// [#34901] The metadata-plane answer for a disabled package's withheld fields
// (`WithheldFieldReadersHost`).
import { computeMetadataReadableWithheldFields, type WithheldFieldReadersHost } from './security-plugin-withheld-field-readers.js';
// [#25223 cut 9] The object-level admissions: read, read over resolved sets,
// write and export; the methods of the same names below hand each body the
// members it reads (`ObjectAdmissionHost`).
import {
  canExport,
  canReadObject,
  canWriteObject,
  objectReadAdmission,
  type ObjectAdmissionHost,
} from './security-plugin-object-admission.js';
import { canReadEveryRecord, type EveryRecordHost } from './security-plugin-every-record.js';
// The ADR-0090 D10 delegator resolution the two object-schema read sites ask
// through {@link SecurityPlugin.resolveDelegatorForContext}.
import { resolveDelegatorContext, type DelegatorResolution } from './explain-engine.js';
// [#25223 cut 10] The `everyone` anchor's declarations: the anchor's
// definition a started kernel derives, and the built-in positions `init()`
// declares; the methods of the same names below hand each body the members it
// reads (`EveryoneAnchorHost`).
import {
  declareBuiltinPositions,
  declareEveryone,
  type EveryoneAnchorHost,
} from './security-plugin-everyone-anchor.js';
// [#25223 cut 10] The `security/explain` answer for a caller; the method of
// the same name below hands the body the members it reads
// (`ExplainAccessHost`).
import {
  explainAccessForCaller,
  explainOperationsForCaller,
  type ExplainAccessHost,
} from './security-plugin-explain-access.js';
// [ADR-0090 D6/D12] One user's effective permission sets with their origins;
// the method of the same name below hands the body the members it reads.
import {
  describeEffectiveAccess,
  type EffectiveAccessHost,
} from './security-plugin-effective-access.js';
// [ADR-0117 D6] Which companies the posts of the organization cover, for the screens that assign them.
import { describeCompanyCoverage } from './security-plugin-company-coverage.js';
// [#41279, #41282 ruling ①] What a position grants, per object — one
// computation for the position page and the access overview.
import {
  describeAccessOverview,
  describeObjectAccess,
  describePositionObjectAccess,
  type PositionAccessHost,
} from './security-plugin-position-access.js';
// [#25223 cut 10] The record-sharing verdicts: the read filter, the edit gate,
// the write-depth stash, the tri-state write verdict, the pre-image floor
// decision and the delegator's own floor knobs; the methods of the same names
// below hand each body the members it reads (`SharingVerdictsHost`).
import {
  delegatorOwnWriteFloorOptions,
  resolvePreImageFloorDrop,
  resolveSharingCanEdit,
  resolveSharingReadFilter,
  resolveSharingWriteVerdict,
  resolveWriteScopeForSharing,
  type SharingVerdictsHost,
} from './security-plugin-sharing-verdicts.js';
// [#25223 cut 10] The authored-row write verdict and its probe scope; the
// method of the same name below hands the body the members it reads
// (`AuthoredRowWriteHost`).
import {
  checkAuthoredRowWrite,
  getAuthoredRowWriteFilter,
  type AuthoredRowWriteHost,
} from './security-plugin-authored-row-write.js';
// [#25223 cut 11] The `security` service registration `start()` runs; the
// block in `start()` that calls it hands it the members it reads
// (`SecurityServiceHost`).
import {
  registerSecurityService,
  type SecurityServiceHost,
} from './security-plugin-security-service.js';
// [#25223 cut 11] The seed-ownership claim on `app:seeded`; the method of the
// same name below hands the claim the members it reads (`SeedClaimHost`). The
// two `seed-settlement` readers it shares with the promotion-time pass are
// imported where that pass now runs ([#25223 cut 13],
// `security-plugin-start-hooks.ts`); `readSeededRecordIds` is imported
// type-only so that the claim's docblock still links to it.
import {
  claimSeedOwnershipOnSettle,
  type readSeededRecordIds,
  type SeedClaimHost,
} from './security-plugin-seed-claim.js';
// [#25223 cut 12] The authorization middleware `start()` registers on the
// engine; the block in `start()` that calls it hands it the members it reads
// (`AuthzMiddlewareHost`). `WriteImageCheckSeam`, the write `check` seam only
// the middleware installs, moved with it; it is imported type-only so that
// `WriteWallRowVerdict`'s docblock still links to it.
import {
  registerAuthzMiddleware,
  type AuthzMiddlewareHost,
  type WriteImageCheckSeam,
} from './security-plugin-authz-middleware.js';
// [#27175] The record field-access answer's `writable`: the registered
// middleware, run over a synthetic by-id update.
import { probeRecordRowWrite, type AuthzMiddlewareFn } from './record-row-write-probe.js';
// [#25223 cut 13] What `start()` registers after the authorization middleware;
// the block at the end of `start()` that calls it hands it the members it reads
// and the one it writes (`StartHooksHost`).
import { registerStartHooks, type StartHooksHost } from './security-plugin-start-hooks.js';
import {
  isPlatformOwnershipFloorPolicy,
  masterGateCoversOperation,
  masterGovernsRowWrites,
  owdDeclaresOpenRowWrites,
  owdOpenWritesCoversOperation,
} from './platform-ownership-policies.js';
import { platformRulesRowsOf } from './platform-row-rules.js';
import { OwnershipFloorAlternates } from './ownership-floor-alternates.js';
import { PlatformBaselineSets, readPlatformBaselineOverridesOption, type PlatformBaselineOverrides } from './platform-baseline-sets.js';
import {
  refuseUndeclaredExternalObjectScope,
  registeredObjectsOf,
  undeclaredExternalScopeDenialWarning,
} from './external-organization-scope.js';
import {
  type UnresolvedPostureCause,
} from './unresolved-posture.js';
import {
  normalizeTenancyPosture,
  postureEnforcesWall,
  type TenancyPosture,
} from '@objectstack/spec/security';
import {
  RLS_MEMBERSHIP_RESOLVER_SERVICE,
  OWNERSHIP_QUEUE_SERVICE,
  type IOwnershipQueueService,
  type IRlsMembershipResolver,
  type SharingWriteVerdict,
  type AuthoredRowWriteVerdict,
  type AuthoredRowWriteOperation,
  type ControlledByParentWriteDenialLeg,
  type ControlledByParentWriteOutcome,
  type PositionGrantSummary,
  type AccessOverview,
  type ObjectAccess,
  type PositionObjectAccess,
  type PermissionSetUsageSummary,
  type ExplainAccessRequest,
  type ExplainOperationsRequest,
  type EffectiveAccess,
  type CompanyCoverageAnswer,
} from '@objectstack/spec/contracts';
import type { CompanyCoverageRequest } from '@objectstack/spec/security';
import {
  type MatchesFilterOptions,
} from '@objectstack/formula';
import { FieldMasker, computedFieldsNotServedWhole, computedHopTargetsOf, readComputedFieldInputs, type ComputedFieldInputs } from './field-masker.js';
import {
  PermissionDeniedError,
} from './errors.js';
import { createPlatformAdminService } from './platform-admin-service.js';
import {
  readDeploymentOrgScopingEntitlement,
  type DeploymentOrgScopingEntitlementReading,
} from '@objectstack/core';
// [ADR-0015 §10] The one reading of an external object's organization scope and
// the provenance test it composes: `@objectstack/core`'s, which this plugin's
// `external-organization-scope.ts` and `federated-phantom-anchors.ts` re-export.
import { askedByAWrite, externalOrganizationScopeIsUndeclared, hasPhantomTenantAnchor, isUnownedBusinessObject } from '@objectstack/core';
import {
  securityObjects,
  securityDefaultPermissionSets,
  securityPluginManifestHeader,
  SECURITY_PLUGIN_ID,
} from './manifest.js';
import { registerBuiltinCapabilities } from './builtin-capabilities.js';
import { humanBaselineFor } from './external-baseline.js';
import { subscribeMetadataChangeInvalidation } from './metadata-change-invalidation.js';

/**
 * [ADR-0138 D9, D1] Whether `context` is the GUEST envelope — the anonymous
 * principal the explicit guest entry assembles: `principalKind: 'guest'` and no
 * `userId`. The one reading of that fact in this file: the set resolution (D3),
 * the organization refusal (D4) and the owner-anchor stamp's guest branch (D1)
 * all ask it here.
 */
export function isGuestEnvelope(context: unknown): boolean {
  const c = context as { principalKind?: unknown; userId?: unknown } | null | undefined;
  return c?.principalKind === 'guest' && !c?.userId;
}

/**
 * [ADR-0095 D3 / Finding 2 / #2937] Platform-admin-EXCLUSIVE capabilities — the
 * platform-scoped `systemPermissions` that `admin_full_access` carries and
 * `organization_admin` DELIBERATELY withholds (see `default-permission-sets.ts`:
 * org admin is granted only `manage_org_users`/`setup.access`/`setup.write`).
 *
 * Holding ANY of these is the enforcement stand-in for the `PLATFORM_ADMIN`
 * posture rung (ADR-0095 D3): it is what distinguishes a true PLATFORM operator
 * from a TENANT org admin. Both hold `viewAllRecords`/`modifyAllRecords` via
 * their `'*'` wildcard grant, so the superuser-bypass bit ALONE cannot tell them
 * apart — which is exactly why an org admin used to cross the Layer 0 tenant wall
 * on private/platform-global/better-auth objects (Finding 2). `setup.access`/
 * `setup.write` are EXCLUDED on purpose: org admins hold them (they are the Setup
 * app shell + tenant-settings-write caps, not platform powers).
 *
 * [ADR-0099 D1 / P1] Since #2956 the resolver-derived `PLATFORM_ADMIN` rung
 * rides the ExecutionContext (`ctx.posture`), so the Layer 0 exemption gate now
 * reads the CARRIED rung as authoritative (see {@link isCarriedPosture} at the
 * decision site in `computeLayeredRlsFilter`). This capability probe DEMOTES to
 * a fallback: it applies only to contexts that never passed the shared resolver
 * (delegated-admin bridge, sharing service, `getReadFilter` consumers — the
 * hand-built-context population ADR-0096 D3 is eliminating). The probe stays a
 * strict subset of the carried rung's derivation (the unscoped `admin_full_access`
 * grant carries every capability below), so a disagreement can only NARROW the
 * exemption, never widen it (fail-safe; ADR-0099 I3).
 */
const PLATFORM_ADMIN_ONLY_CAPABILITIES: readonly string[] = [
  'manage_metadata',
  'manage_platform_settings',
  'studio.access',
  'manage_users',
];

/**
 * [ADR-0099 D1] Is `v` a carried posture rung (one of the ladder's values)?
 * Present ⇒ the value is authoritative for the Layer 0 tier decision; absent ⇒
 * fall back to the capability probe. Sourced from core's `POSTURE_LADDER` so the
 * enforcement gate and the resolver's derivation can never drift on the enum.
 */
export function isCarriedPosture(v: unknown): boolean {
  return typeof v === 'string' && (POSTURE_LADDER as readonly string[]).includes(v);
}

/**
 * [ADR-0099 P0] Pure form of the platform-admin capability probe: does the held
 * capability set contain any platform-EXCLUSIVE capability? Exported so the
 * authz matrix gate (`authz-matrix-gate.test.ts`) can assert probe-vs-carried-rung
 * equivalence against the EXACT predicate enforcement runs — the P0 gate the
 * ADR-0099 P1 flip lands behind.
 */
export function hasPlatformAdminCapability(held: ReadonlySet<string>): boolean {
  for (const cap of PLATFORM_ADMIN_ONLY_CAPABILITIES) {
    if (held.has(cap)) return true;
  }
  return false;
}

/**
 * [#25062] One refusal of the Layer 0 tenant write wall (step 3.7), held as a
 * VALUE: the error the write throws, the warn line it logs first, and which
 * value the wall refused (`organization_id`, a value the row carries, or
 * `_record`, the caller's own state). Built by the judgements of
 * {@link SecurityPlugin.composeWriteTenantWall} and nowhere else. The
 * middleware logs and throws it; the write preview answers it as a row's
 * verdict ({@link SecurityPlugin.writeWallVerdict}).
 */
interface WriteWallRefusal {
  readonly field: 'organization_id' | '_record';
  readonly warning: string;
  readonly error: PermissionDeniedError;
}

/**
 * [#25062] Step 3.7's Layer 0 tenant write wall, composed ONCE for one write by
 * {@link SecurityPlugin.composeWriteTenantWall}. Every judgement below reads
 * the same parts, computed once with this request's caller and delegator
 * contexts, so the payload half, the stored-image half and the write preview
 * hold a row to one wall.
 */
interface WriteTenantWall {
  /** [ADR-0123 D2] The scope pre-test's refusal of the whole write, or `null`. */
  readonly preTest: WriteWallRefusal | null;
  /**
   * The payload half: the rows as the caller SENT them. Every supplied
   * organization must clear the wall, and on an update none may be emptied.
   */
  judgePayload(rows: readonly Record<string, unknown>[]): WriteWallRefusal | null;
  /** The stored-image half, or `null` where the wall installs no seam. */
  readonly storedImage: {
    /** [#24784 · #24821] An insert row with nowhere to land, judged before any other. */
    judgeLanding(rows: readonly Record<string, unknown>[]): WriteWallRefusal | null;
    /** One stored row: its organization against the wall, and on an update not emptied. */
    judgeRow(row: Record<string, unknown>): WriteWallRefusal | null;
    /** [#24822] The value `PostHookWriteImageCheck.judgesOrganization` is set from. */
    readonly judgesOrganization: boolean;
  } | null;
}

/**
 * [#25062] The wall's answer for ONE row of a write preview, as the engine's
 * `registerWriteWallVerdict` takes it: admitted (and whether the wall judges
 * the row's organization), or refused with the write's own code and message.
 *
 * Structurally identical to `WriteWallRowVerdict` in `@objectstack/objectql`,
 * and declared here for the reason {@link WriteImageCheckSeam} is: the engine
 * is a devDependency of this package. The two spellings are welded by tests
 * that run both packages (`validate-preview-wall-verdict.test.ts` in
 * `@objectstack/organizations`, `import-dryrun-tenant-wall-parity.test.ts` in
 * `@objectstack/rest`).
 */
type WriteWallRowVerdict =
  | { readonly admitted: true; readonly judgesOrganization: boolean }
  | {
      readonly admitted: false;
      readonly field: string;
      readonly code: string;
      readonly message: string;
    };

/**
 * [ADR-0066 D3/⑤] Object `requiredPermissions` normalized into per-CRUD buckets.
 * `all` holds capabilities required for EVERY operation (the `string[]` form);
 * the per-op buckets hold capabilities from the `{read,create,update,delete}`
 * map form. The effective requirement for an operation is `all ∪ <bucket>`.
 */
interface NormalizedRequiredPermissions {
  all: string[];
  read: string[];
  create: string[];
  update: string[];
  delete: string[];
}

/** Per-object security posture resolved once and cached (see getObjectSecurityMeta). */
interface ObjectSecurityMeta {
  isPrivate: boolean;
  tenancyDisabled: boolean;
  isBetterAuthManaged: boolean;
  /**
   * [#7835] The object is FEDERATED (ADR-0015 `external`) and its
   * `organization_id` is the anchor the REGISTRY injected, not a column the
   * author declared — so the column exists in the registered schema and in no
   * backing store, because `syncObjectSchema` issues no DDL for a federated
   * object. Layer 0 reads this to answer "is this a tenant object?" truthfully;
   * see `federated-phantom-anchors.ts` for the provenance test and for why the
   * question is provenance rather than `isFederatedObject`.
   *
   * `false` on every local object and on a federated object that declares a
   * real remote `organization_id` — both keep the tenant wall exactly as it is.
   */
  tenantAnchorIsPhantom: boolean;
  /**
   * [ADR-0015 §10] The object is FEDERATED and states no organization scope the
   * wall can enforce: neither its own `organization_id`, nor
   * `tenancy.enabled: false`, nor `systemFields.tenant: false` — or it names a
   * `tenancy.tenantField` other than `organization_id`. Under a walled posture
   * Layer 0 DENIES such an object (`external-organization-scope.ts`); the boot
   * refuses one registered before `kernel:ready` by name, so this is reached by
   * an object registered after the boot. `false` on every local object and on
   * a federated object that declared its scope.
   */
  externalOrganizationScopeUndeclared: boolean;
  /**
   * [#8023] The object DECLARES `sharingModel: 'public_read_write'` — the one
   * OWD that states row-level writes are open org-wide. Read from the author's
   * declaration, never from `plugin-sharing`'s effective bucket; see
   * `owdDeclaresOpenRowWrites` in `platform-ownership-policies.ts` for why the
   * two must not be confused here.
   *
   * `false` when the schema does not resolve, so the floor stays (fail closed)
   * — and `unresolved` meta is never cached, so a transient boot miss is
   * retried rather than frozen into an over-strict answer.
   */
  owdOpensRowWrites: boolean;
  /**
   * The object is a business object without an owner column, where an external
   * member reaches a record only by a row rule (`isUnownedBusinessObject`,
   * `@objectstack/core`). Read by the row-rule stamp and by explain; the sharing
   * service makes its own reading of the same test. `false` when the schema does
   * not resolve, which every access decision refuses on its own.
   */
  unownedBusinessObject: boolean;
  /** [#46586] The platform's own rules decide this object's rows (`platformRulesRowsOf`): no approval step sets them aside. */
  platformRulesRows: boolean;
  requiredPermissions: NormalizedRequiredPermissions;
  fieldRequiredPermissions: Record<string, string[]>;
  /**
   * [#8993] Per-field partial-masking rules: { fieldName -> FieldMaskingRule }.
   * Collected from `field.maskingRule` and VALIDATED against the spec schema at
   * collection — an unparseable declared rule degrades to a full mask
   * (`{keepHead: 0, keepTail: 0}`), never to the unmasked value (fail closed on
   * an access-narrowing declaration, the #3545 stance one axis over).
   */
  fieldMaskingRules: Record<string, FieldMaskingRule>;
  /**
   * What each computed field of this object (a `formula`, a stored field
   * declaring an `expression`, or a stored home amount or base quantity) is
   * computed from ({@link readComputedFieldInputs}).
   * Field-level security covers what a value is computed from: every reader
   * of the field map — the result masker, the query guard, the read
   * projection and the explain `fls` layer — withholds a computed field from
   * a caller who may not read a field it reads, directly or through another
   * computed field (`foldComputedFieldReads`).
   */
  computedFieldInputs: ComputedFieldInputs;
  /**
   * The object each reference field a computed field reads through points
   * at, by reference field name: where the fields a computed field reads on
   * the referenced record are judged ({@link resolveHopWithheldFields}).
   */
  computedHopTargets: Record<string, string>;
  /**
   * [#3545] The object's posture could NOT be resolved — neither the live
   * ObjectQL schema nor the metadata service returned it. Every other field is
   * then a DEFAULT, not the author's declaration, and each default happens to be
   * the permissive end of its axis (`isPrivate: false` is covered by a plain
   * `'*'` wildcard; empty `requiredPermissions` skips the capability AND-gate).
   * Consumers that turn this into an ACCESS DECISION must fail closed on it —
   * see the call sites in the middleware, {@link canExport} and
   * {@link getReadableFields}. Consumers that only widen scoping from it (the
   * RLS posture exemption in {@link computeLayeredRlsFilter}) are already safe:
   * the permissive default withholds the exemption.
   */
  unresolved: boolean;
  /**
   * [#10401 / #10424] WHICH of the conditions behind
   * {@link ObjectSecurityMeta.unresolved} this is — the object exists only as an
   * unpublished draft, the metadata STORE could not answer, or its declaration
   * genuinely cannot be read. Meaningful only when `unresolved` is `true`; absent
   * (and therefore `'unknown'`) on every resolved posture.
   *
   * ⛔ Explanation only. Nothing may branch an ACCESS DECISION on it: every cause
   * denies, identically and fail-closed, and the probes that produce it are
   * best-effort by design (see {@link SecurityPlugin.resolveUnresolvedCause}).
   * Its whole job is to stop the refusal naming a remedy — "change a sharing
   * rule", or "go fix your declaration" mid-outage — that cannot fix the
   * condition at hand.
   */
  unresolvedCause?: UnresolvedPostureCause;
}

/**
 * [#20995] A context that carries NO principal: no position, no named
 * permission set and no user id.
 *
 * [#21908] ADR-0096 D5 — STRICT MODE. A non-system context of this class is
 * REFUSED, at every layer that used to hand it through: the engine middleware
 * throws {@link principalLessDenial} before it resolves anything, the
 * object-admission probes (`canReadObject` / `canWriteObject` / `canExport`)
 * answer `false`, and its row scope is the deny sentinel (`getReadFilter`).
 * Every one of them reads THIS predicate, so they cannot disagree about who is
 * refused. It used to be the hand-off (ADR-0096 E1) — the one exception an
 * empty set list had — and the published contract sentence it contradicted
 * (`ChatWithToolsOptions.toolExecutionContext`: an empty context is
 * "unauthenticated (RLS-on, sees-nothing)") is the one it now keeps.
 *
 * The two ways to reach the engine are explicit, never a missing field: carry
 * the caller's principal, or — for platform plumbing whose own door already
 * authorized the caller — the explicit system opt-in (`isSystem: true`), which
 * short-circuits every layer ahead of this predicate.
 *
 * Every other non-system context reaches the gates, including one whose
 * positions or named sets resolve to nothing: that caller resolves no
 * permission set, holds no capability, and is the one
 * {@link SecurityPlugin.resolveCallerPosture} gives the object's masking rules
 * and [#21063] its per-field capability contract.
 *
 * [#21079] ADR-0056 D2 — THE DENY BASELINE. For such a caller an empty set list
 * grants nothing: it is asked the same grant questions as any caller, over the
 * empty list, and every one answers no. Object admission refuses it (the
 * middleware's step 2 CRUD gate, and `canReadObject` / `canWriteObject` /
 * `canExport`), and its row scope is the deny sentinel (`getReadFilter`). With
 * strict mode the empty list has NO exception left. ⛔ No door, probe or layer
 * carries a spelling of "no sets means no restriction".
 */
export function isPrincipalLessContext(context: any): boolean {
  const positions = context?.positions ?? [];
  const explicitPermissionSets = context?.permissions ?? [];
  return positions.length === 0 && explicitPermissionSets.length === 0 && !context?.userId;
}

/**
 * [#5492] Knobs on the layered RLS computation. Both are COMPOSITION
 * instructions rather than policy switches: the caller has already consulted an
 * authority that owns a write-widening mechanism, and is telling this layer
 * whose answer wins.
 */
interface RlsFilterOptions {
  /**
   * [#46586 · ruling 8183297368] Join to Layer 1 the records a pending approval
   * step waits on the caller for: no row rule takes such a record from them.
   * Set by the composers of a person's OWN read. ⛔ A caller that leaves it out
   * reads less, never more.
   */
  pendingApproverReads?: boolean;
  /**
   * Drop the PLATFORM's own row-level write ownership floor
   * (`owner_only_writes` / `owner_only_deletes` — see
   * `platform-ownership-policies.ts`) from Layer 1 where it is the OR's last term; beside an authored `using` term it stays one (#35917).
   *
   * Set only when `ISharingService.checkEdit` / `checkDelete` answered `allow`
   * for the row this filter is about to be enforced against — a positive basis
   * (ownership at write DEPTH, an `edit`-level `sys_record_share`, or the
   * `modifyAllRecords` bypass). `abstain` and `deny` both leave it in place, so
   * a row record sharing does not enforce on keeps the floor as its only
   * row-level write gate.
   *
   * [commit 498f4e884] TWO call sites set it, and that is the point rather than a
   * duplication: the by-id write pre-image gate (step 2.7) asks about the row
   * being written, and ADR-0055's master gate
   * ({@link SecurityPlugin.assertControlledByParentWrite}, step 2.8, leg 1) asks
   * the identical question about the MASTER row whose editability a detail write
   * derives from. Leg 1 used to compute the master's write filter with the floor
   * left standing, so one principal, one master row and one `update` got two
   * answers — permitted asked directly, `403 … (row-level security)` asked on
   * behalf of a child. Maintainer ruling 2026-08-15: one ownership composition,
   * both paths.
   *
   * Never affects Layer 0 (the tenant wall) or any app-authored policy.
   */
  dropPlatformOwnershipFloor?: boolean;
  /**
   * [ruling record 8033782226] The post-image check of the engine's own
   * referential write (`isBareReferentialWrite`): only a DECLARED `check`
   * judges it. A policy's `using`, standing in for a `check` it does not
   * declare, asks what the caller may reach, which this write is not asked.
   */
  declaredCheckOnly?: boolean;
  /**
   * [#40216] For a Modify All holder whose by-id `update` had its floor
   * replaced ({@link dropPlatformOwnershipFloor}): the declared write
   * authority, asked again with the bypass withheld and at the holder's own
   * depth, answered `allow` for this row, so record access alone (the owner,
   * an `edit` share, the record's queue) admits it. Beside an authored update
   * policy the row is then admitted whole, as a member without the bit is
   * admitted on the same basis (ruling of record 7403226966, B), and its
   * defaulted post-image check is inert likewise. For a row the holder owns
   * only the post-image check is handed it ([#40217]): the owner term admits
   * the pre-image. Read only for a holder; the
   * bypass itself stays out (ADR-0066 ①). See `modify-all-holder-record-access.ts`.
   */
  modifyAllRecordAccess?: boolean;
  /**
   * [commit 6feac910b] The caller VOUCHES that ADR-0055's master gate
   * ({@link SecurityPlugin.assertControlledByParentWrite}, step 2.8) runs on
   * this exact operation, for this exact principal, after this filter is
   * enforced — so a `controlled_by_parent` object's platform ownership floor
   * may be handed over to it.
   *
   * ## Why this is a caller's claim and not a posture read
   *
   * The object's posture is only half the licence (see
   * `masterGovernsRowWrites`). The maintainer ruling that removes this floor
   * removes it "only where the master gate demonstrably covers the same
   * operation; otherwise the change is a bare widening" — and coverage is a
   * property of the CALL SITE, not of the object. [ADR-0090 D10] Each site that
   * sets it does so for the half of a principal who acts for nobody else: the
   * caller's, or on an on-behalf-of write the delegator's. The half of a caller
   * who acts for someone keeps the floor its own sets carry:
   *
   *   • the by-id write pre-image gate (step 2.7) sets it, because step 2.8
   *     sits directly below it on the same middleware pass, guarded by a
   *     SUPERSET of step 2.7's own condition (same `permissionSets`/`userId`/
   *     `ql` triple, same single target id, one extra operation — `insert`);
   *   • [#23093] the chain walk's master-edit leg
   *     ({@link SecurityPlugin.assertMasterRowEditable}) sets it on a hop whose
   *     master is itself `controlled_by_parent`. Why
   *     the walk covers that master's write is stated once, at that call site's
   *     `masterGateCoversThisWrite` bullet — not restated here;
   *   • [ADR-0055 §3 as amended 2026-11-22 · ruling record 7073030861] the
   *     addressed PREDICATE write (`multi: true` update or delete) sets it
   *     once step 2.8 has judged the write and refused nothing, on the
   *     caller's pass and on an on-behalf-of write on the delegator's too:
   *     with no single id, `assertControlledByParentWrite` judges every master of the
   *     rows the write selects, and each selected row that names none by the
   *     owner rule, and refuses the write whole on the first it may not write
   *     under. The vouch is the gate's own record of the rows it judged
   *     (`predicateWriteRowIdsJudgedByMasterGate`), those both passes judged
   *     where there are two, and the write is scoped to
   *     those rows, so the floor is handed over for no row whose master went
   *     unjudged. The ruling applies the precondition quoted above to this
   *     path; it replaces an earlier bullet here that kept the floor on it
   *     as "a separate decision". A write the gate did not judge (a shape the
   *     engine does not route down its predicate path, a nested or
   *     referential write) carries no record and keeps the
   *     floor: the posture alone still drops nothing;
   *   • `getReadFilter` and `checkAuthoredRowWrite` do not, and need not: the
   *     floor is `update`/`delete`-only so the read path never carries it, and
   *     the authored-write probe already removes it by provenance;
   *   • `security/explain`'s record-grained UPDATE and DELETE verdicts set it
   *     on step 2.7's condition, because explain asks the master gate for
   *     every by-id write it explains
   *     ({@link SecurityPlugin.checkControlledByParentWrite}) and refuses on
   *     its refusal.
   *
   * `false`/absent leaves the floor exactly where it is. Never affects Layer 0
   * (the tenant wall) or any app-authored policy.
   */
  masterGateCoversThisWrite?: boolean;
  /**
   * [ruling of record 7403479935, B] The caller asks about the app-AUTHORED
   * terms alone (`checkAuthoredRowWrite` and its filter twin), so the
   * `public_read_write` model's edit grant, which is record access and never
   * an authored admission, is not composed beside them
   * (`record-access-beside-authored-update.ts`).
   */
  authoredTermsOnly?: boolean;
}

/**
 * A `controlled_by_parent` object's resolved master relation — the FK field key,
 * the master object it points at, and whether required-field validation covers
 * the FK's omission. Produced once per object by
 * {@link SecurityPlugin.resolveCbpRelation} and cached.
 */
/**
 * [ADR-0055 amendment] How many `controlled_by_parent` hops the read derivation's
 * chain walk and the master-write gate will walk before they fail CLOSED.
 *
 * ⚠️ This is a COST ceiling, not a semantic rule, and it is deliberately not a
 * "supported chain length". Termination is already guaranteed without it — both
 * walks carry the set of objects already visited on the branch and refuse to
 * re-enter one, over a finite schema registry. What the bound caps is WORK. On
 * the write side, one master-row probe per hop. On the read side the
 * derivation answers the engine's `ReadableIds` leaf (ADR-0139 D6), which the
 * engine composes into ONE statement with one nested subquery per hop; the
 * engine refuses a chain past its own `READABLE_IDS_MAX_CHAIN_DEPTH` by name
 * (INTERNAL_ERROR / 500), and this bound is the SAME cut, judged here first
 * over the registry alone, so a chain the engine would refuse answers zero
 * rows from this plugin and the engine never meets it. ⛔ The two values must
 * stay equal: a plugin bound above the engine's turns an over-depth chain from
 * zero rows into the engine's 500; one below it is over-denial.
 *
 * HOW THE VALUE WAS CHOSEN — no value is derivable from the tree, so the
 * derivation is stated rather than implied. Measured on this repo: every
 * authored `controlled_by_parent` object has a chain of exactly **one** hop
 * (`showcase_invoice_line` → `showcase_invoice`, `showcase_expense_line` →
 * `showcase_expense_report`, `crm_opportunity_line_item` → `crm_opportunity`)
 * — in each case the master's own model is `public_read_write` or `private`,
 * never derived. The consumer that motivated the ADR-0055 amendment needs **two**
 * (`crm_quote_line_item` → `crm_quote` → `crm_account`). 8 is four times the
 * deepest chain any consumer has asked for, so it cannot be reached by
 * authoring that means anything, and it still caps the walk at 8 hops.
 *
 * AT THE BOUND: the read derivation answers the EMPTY master set (`$in: []`)
 * and the write gate DENIES, each logging the chain it refused. ⛔ Never "no
 * restriction" — that is precisely the failure the ADR-0055 amendment closed,
 * and a bound that widened on overflow would reintroduce it at depth 9
 * instead of depth 2.
 */
export const CBP_MAX_CHAIN_DEPTH = 8;

interface CbpRelation {
  /** The detail's master reference field key. */
  fk: string;
  /** The master object the FK points at. */
  master: string;
  /**
   * [#8688] Will `validateRecord` refuse an insert that omits {@link fk}?
   *
   * This is the licence for the master gate's insert leg to STAND DOWN and let
   * the platform's ordinary missing-required-field answer (`400
   * VALIDATION_FAILED` with `fields[]`) be the one the caller sees. It is
   * `true` only for the shape the maintainer ruling of 2026-08-15 covers:
   * `master_detail` + `required: true`, and NOT `readonly`/`system`.
   *
   * For every other declarable shape it is `false` and the gate keeps
   * answering, because validation does not cover the same ground there — see
   * the stand-down site for what a bare hand-over would mint.
   *
   * ⛔ [#9137] Do not widen this predicate to `true` for `readonly`/`system`, or
   * to drop the `master_detail`+`required` condition, until the ramp commit 8abada3ba records
   * completes (#9138 builder-force + #9139 lint-at-v18). See the freeze note at
   * the stand-down site (below, in {@link SecurityPlugin.assertControlledByParentWrite})
   * for why.
   */
  omissionRefusedByValidation: boolean;
  /**
   * [ADR-0055 §1 · #25095] The relation's one master reference is not
   * writable: its field def carries `readonly: true` or `system: true`, the
   * declaration the parse refuses as `master-not-writable`. Then this is the
   * parse's own sentence for it, else `null`.
   *
   * Read from the SAME field def the relation came from, like
   * {@link CbpRelation.omissionRefusedByValidation}, and the relation still
   * resolves, on purpose: the read leg, the cache and the unresolved report do
   * not change, so the rows already stored keep the master their reads derive
   * from. What it changes is the write gate's answer
   * ({@link MasterReferenceNotWritableError}): every insert, and every update
   * whose body carries the reference key, is refused before anything is
   * written. The engine does not take a caller's value in a field the
   * declaration keeps from the author as an ordinary master reference, so such
   * a write could mint or re-point a detail outside the master its access
   * derives from. One rule for both flags, with one prescription.
   */
  masterNotWritable: string | null;
  /**
   * [ADR-0055 §3 amendment · ruling 6398566164] The object opted its detail
   * rows' owners into writing with READ on the master —
   * `sharing.controlledByParent.ownerMayEdit: true`, read through the spec's
   * one reader (`controlledByParentOwnerMayEdit`, `@objectstack/spec/data`) —
   * AND the registry's schema carries the `owner_id` column the gate compares
   * the caller against. Both, or `false`: an opt-in on an object with no owner
   * column names nobody, so it is inert here (reported once per object by
   * {@link SecurityPlugin.reportOwnerMayEditWithoutOwnerColumn}) rather than
   * a widening the stored rows cannot honour.
   *
   * Read by the by-id `update` leg of
   * {@link SecurityPlugin.assertControlledByParentWrite} and by nothing else:
   * an insert, a delete, a predicate write and a delegated write keep the
   * master-edit rule whatever this says, and so does an update whose body
   * empties an {@link optional} master (#30905 ruling A: detaching a row from
   * its master is that master's question).
   */
  ownerMayEdit: boolean;
  /**
   * [ADR-0055 §3 as amended for #33250 · ruling A+] The object opted in to READ
   * on the master being the master question for every write of its rows —
   * `sharing.controlledByParent.writeRequiresMasterRead: true`, read through
   * the spec's one reader (`controlledByParentWriteRequiresMasterRead`,
   * `@objectstack/spec/data`). Unlike {@link ownerMayEdit} it names no column,
   * so it is the declaration alone.
   *
   * Read by the chain walk of
   * {@link SecurityPlugin.assertControlledByParentWrite} and by nothing else:
   * on a hop whose relation carries it, the walk asks whether the principal can
   * READ the master row, asked of the read door under the principal's own
   * context, instead of the three edit legs, and ends there (the read door
   * composes whatever chain stands above that master). Every shape of write the
   * gate judges reaches the master through that walk — an insert single or
   * batch, a by-id or predicate update or delete, a body that re-points or
   * empties the reference — so each follows. `false`: the edit legs, as before.
   */
  writeRequiresMasterRead: boolean;
  /**
   * [#48183] The object holds its rows to their own company beside their master:
   * `sharing.controlledByParent.withinRecordCompany: true`, read through the
   * spec's one reader (`controlledByParentWithinRecordCompany`). What it adds,
   * and for whom, is `detail-company.ts`'s answer, asked by the read derivation,
   * the master-write gate and {@link SecurityPlugin.canReadEveryRecord}.
   */
  withinRecordCompany: boolean;
  /**
   * [ADR-0055 §1 and §2 as amended · #30905 ruling A] The master is OPTIONAL:
   * the object declares no required `master_detail`, and its only one is
   * declared `required: false` (read `=== false`, as the spec's
   * `controlledByParentMasterOf` reads it — an omitted `required` on an object
   * that reached the registry without the parse is not it). A detail row whose
   * {@link fk} is empty then belongs to no master, and the read leaf
   * ({@link SecurityPlugin.computeControlledByParentFilter}) admits it through
   * the owner arm alone. The write gate
   * ({@link SecurityPlugin.assertControlledByParentWrite}, ADR-0055 §3 as
   * amended) judges such a row by its owner rule — its owner, or Modify All on
   * the object — on a by-id write, on each row a predicate write selects and on
   * a hop of the chain walk; it admits an insert that names no master, and an
   * update that empties the reference asks edit on the master it leaves.
   * `false` for a required master: its rows are read and written through the
   * master and nothing else, exactly as before.
   */
  optional: boolean;
  /**
   * The registry's schema carries the `owner_id` column — the injected
   * per-record owner under `ownership: 'user'` (the default), or an author's
   * own field of that name. The owner arm of an {@link optional} master
   * compares the caller against it; without it a row with an empty master is
   * read through View All on the detail alone. Resolved from the same schema
   * as {@link ownerMayEdit}, which reads it too.
   */
  ownerColumn: boolean;
}

/**
 * [#21771] Ruling A's read question, judged on the answer of a caller-context
 * by-id read: is the row ABSENT to this caller?
 *
 * Three outcomes of the read, and only one is absence (the #7505 rule):
 *
 *  - no row — absent: the row does not exist, or the read door hides it from
 *    this caller (row-level security, record sharing, a data middleware's
 *    visibility). Those two are the same answer by ruling, so they are one
 *    `true` here;
 *  - a declared 4xx refusal — the read itself was REFUSED (the object's read
 *    grant withheld, a predicate the driver will not compile). Not a hidden
 *    row, so `false`: the write keeps the answer it has today;
 *  - anything else — a store fault, which propagates as raised: an outage is
 *    neither absence nor a refusal, and reporting it as either would relabel it.
 *
 * Shared by the write path (step 2.7) and `security/explain`, so the two ask
 * one question one way. The three-way classification itself is
 * {@link readUnlessRefused}, which the predicate write's read question asks too.
 */
export async function absentUnderCallerRead(read: () => Promise<unknown>): Promise<boolean> {
  const answer = await readUnlessRefused(read);
  return !answer.refused && answer.value == null;
}

/**
 * [#22851, ruling C] The same caller-context by-id read, classified for an
 * explain asker who is NOT the principal being explained: does the read leave
 * this caller without the row? No row, and a declared 4xx refusal (the
 * object's read grant withheld, a predicate the driver will not compile), are
 * both "cannot read": neither gives the caller the record, so neither may let
 * an explanation say it exists. A store fault propagates, as in
 * {@link absentUnderCallerRead}. Only the classification of a refusal differs
 * from that predicate. [Ruling of record 6787890900] A principal explaining
 * itself is asked the same read through {@link readUnlessRefused}, three ways,
 * so a refused read is "cannot read" for it too and is answered for every
 * record id alike, with the refusal as its decider.
 */
export async function unreadableUnderCallerRead(read: () => Promise<unknown>): Promise<boolean> {
  const answer = await readUnlessRefused(read);
  return answer.refused || answer.value == null;
}

/**
 * [#21771 / #21829] The one classification of a caller-context read that the
 * write doors ask the read door's question with — the read's answer, or
 * `refused`:
 *
 *  - an answer: whatever the read door returned (no row, a row, a row set);
 *  - `refused`: a declared 4xx — the read itself was refused (the object's read
 *    grant withheld, a predicate the driver will not compile). Not a hidden
 *    row: a write door that asks this question throws it, carried in `error`,
 *    and the write is refused;
 *  - anything else is a store fault and propagates as raised (#7505): an outage
 *    is neither an answer nor a refusal, and reporting it as either would
 *    relabel it.
 */
export async function readUnlessRefused<T>(
  read: () => Promise<T>,
): Promise<{ refused: true; error: unknown } | { refused: false; value: T }> {
  try {
    return { refused: false, value: await read() };
  } catch (e) {
    const status = declaredHttpStatus(e);
    if (status !== undefined && status < 500) return { refused: true, error: e };
    throw e;
  }
}

/**
 * [#21829] The most rows a predicate write's read question may name: the read
 * door's answer is composed onto the write as an id list, and this bounds it.
 *
 * The value is the platform's existing row ceiling for ONE predicate write,
 * `MAX_BULK_PER_ROW_HOOK_ROWS` (`@objectstack/spec/data`), not a second
 * literal: an object with per-row write hooks already refuses a predicate write
 * matching more rows than that, so a narrowed write never needs a longer list.
 * It also keeps the list well inside the bind-parameter limits of the SQL
 * dialects the drivers serve.
 *
 * ABOVE IT, the write is REFUSED (`INVALID_FILTER`, 400), before anything runs
 * — the rule the engine's own nested-relation lowering follows for the same
 * shape (an id list read under the caller's context, `cap + 1`, refused when
 * over). ⛔ Never a cut-off list, which would silently write fewer rows than
 * the caller can reach; ⛔ never "do not narrow", which would hand back the
 * existence signal to any predicate padded past the cap. The count it judges
 * is of rows the caller CAN read, so the refusal discloses nothing the read
 * door does not.
 */
export const PREDICATE_WRITE_READABLE_ID_CAP = MAX_BULK_PER_ROW_HOOK_ROWS;

/** [#21829] The refusal above {@link PREDICATE_WRITE_READABLE_ID_CAP}. */
export function predicateWriteReadableCapError(object: string, operation: string): Error {
  const err = new Error(
    `Refusing the predicate ${operation} on '${object}': its predicate matches more than ` +
      `${PREDICATE_WRITE_READABLE_ID_CAP} records you can read, and a predicate write is narrowed to the ` +
      `records you can read by id, at most ${PREDICATE_WRITE_READABLE_ID_CAP} per write. Nothing was written. ` +
      `Narrow the predicate so the write matches fewer records, and write in batches.`,
  ) as Error & { code?: string; status?: number; httpStatus?: number };
  err.code = StandardErrorCode.enum.INVALID_FILTER;
  err.status = 400;
  err.httpStatus = 400;
  return err;
}

/**
 * [#21829] A copy of the caller's predicate for the read question, so nothing
 * the read pipeline does to its own query can reach the predicate the write
 * runs with. A predicate that cannot be copied is asked as it stands — it is
 * the same predicate either way.
 */
export function copyOfCallerPredicate(where: unknown): unknown {
  try {
    return structuredClone(where);
  } catch {
    return where;
  }
}

/**
 * [ADR-0123 D2] Is this Layer 0 filter the fail-closed DENY sentinel — i.e. "a
 * walled posture on a tenant object, and the context carries no organization
 * scope to enforce with"?
 *
 * [ADR-0139 D2 step 2] Decided BY IDENTITY, the way the engine's composition
 * decides it: the wall's `deny` returns `RLS_DENY_FILTER` itself — the spec's
 * frozen object, never a spread copy (`tenantLayer0FilterOf`) — so the
 * reference is the whole test, and no value or shape is compared. Every other
 * Layer 0 return is a real tenant predicate (`organization_id = …` /
 * `organization_id $in […]`) or `null`, which no reference check can confuse
 * with it.
 */
export function isTenantWallDenial(filter: Record<string, unknown> | null | undefined): boolean {
  return filter === RLS_DENY_FILTER;
}

/** Normalize a raw object `requiredPermissions` (string[] | per-op map) into buckets. */
function normalizeRequiredPermissions(raw: unknown): NormalizedRequiredPermissions {
  if (Array.isArray(raw)) {
    return { all: raw.map(String), read: [], create: [], update: [], delete: [] };
  }
  if (raw && typeof raw === 'object') {
    const m = raw as Record<string, unknown>;
    const bucket = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
    return {
      all: [],
      read: bucket(m.read),
      create: bucket(m.create),
      update: bucket(m.update),
      delete: bucket(m.delete),
    };
  }
  return { all: [], read: [], create: [], update: [], delete: [] };
}

/**
 * [ADR-0066 ⑤] Capabilities required for `operation` = the `all` bucket UNION the
 * operation's CRUD bucket. The array form (only `all` populated) thus gates EVERY
 * operation exactly as before; the map form gates only the mapped CRUD classes and
 * leaves an unmapped custom op ungated. De-duplicated for a clean error message.
 */
export function requiredCapsForOperation(
  spec: NormalizedRequiredPermissions,
  operation: string,
): string[] {
  const bucket = crudBucketForOperation(operation);
  const caps = bucket ? [...spec.all, ...spec[bucket]] : spec.all;
  return caps.length > 0 ? [...new Set(caps)] : [];
}

/**
 * The plugin's OWN report sink — the channel its fail-closed refusals reach an
 * operator through, distinct from `ctx.logger`, which exists only once a host
 * has driven this plugin's lifecycle.
 *
 * ## `warn` is NON-optional, and the default below is what stops that being a lie
 *
 * #9754: a sink declaring an optional `error` must declare a NON-optional
 * `warn`, so a durability report always has somewhere to land. This field could
 * not satisfy that by dropping a `?` while it was initialised `= {}` — a
 * required member on an empty object literal is a type that lies, and every
 * report site here is spelled `this.logger.warn?.(…)`, so an unbound sink is
 * not a state any caller can notice. It reports nothing, quietly. #10556
 * escalated the question rather than answering it to make a checker green, and
 * the maintainer ruled (2026-08-24): the DEFAULT becomes a console-backed sink,
 * loud until a host injects one; silent-by-declaration is REJECTED.
 *
 * `error` stays OPTIONAL, deliberately, by the same ruling that created the
 * rule (#9754 option C, falsified): hosts do inject reduced sinks, so requiring
 * `error` forecloses the legitimate `{ warn }`-only host. What changed is that
 * its ABSENCE now has a guaranteed destination.
 */
interface SecurityReportSink {
  info?: (...a: any[]) => void;
  /**
   * The GUARANTEED fallback channel (#9754). A durability report degrades to
   * `warn` and no further — `info` is the level AGENTS.md → "Degradation log
   * levels" calls the reassuring half-truth — so this is the one member every
   * value of this type must carry.
   */
  warn: (...a: any[]) => void;
  error?: (...a: any[]) => void;
}

/**
 * The default {@link SecurityReportSink}: console-backed, so a plugin nobody
 * injected a sink into still REPORTS (#10556 limb (a), maintainer ruling
 * 2026-08-24).
 *
 * ## What it carries, and what it deliberately does not
 *
 * The two REPORT channels only. `info` is left undefined: it carries no
 * durability report, so a host-less boot spraying routine chatter at stdout
 * would be noise bought with nothing. `info` being optional in the type above
 * is the same statement from the other side.
 *
 * ## Why one shared frozen value
 *
 * It holds no state and closes over no instance, so a fresh object per plugin
 * would differ only in identity; `Object.freeze` records that the plugin does
 * not mutate its own default. Nothing here replaces a host sink — `start()`
 * ASSIGNS `ctx.logger` over this field, above both of its early bail-outs
 * (#10706), so a degraded boot reports through the host too.
 */
/**
 * [#13419 执行要点 3 and 5; #24757] The stable event name stamped on every
 * report of a permission set that shares a held position's name and is NOT
 * granted through it — the structured half of
 * {@link SecurityPlugin.reportUngrantedNamesakeSets}, so an operator can grep
 * one token for every such pair.
 *
 * ## The fold is retired; the event is its loud half
 *
 * The resolver used to fold each held position's NAME into the permission-set
 * request, so a set sharing a position's name was granted to its holders
 * though nothing declared it. #13419's ruling B retired that channel (ADR-0131:
 * "the binding is written, not inferred"), and 「甲」 as amended (ruling record
 * 6303865025 on #6015) ships the narrowing in 18.x. Its 要点 5 requires that a
 * behaviour difference shows only as a refusal or a loud warning, never as a
 * silent change of resolution: this event is that warning. The token is the
 * one the deprecation half shipped under (17.3.0, re-pointed in 18.x), so a
 * consumer already grepping it keeps finding the pair; the payload keeps
 * `event`, `position` and `permissionSet`, and carries `granted: false`.
 *
 * Deliberately NOT exported from this package. Its pin asserts the literal
 * rather than importing it, which is what makes a silent rename fail.
 *
 * snake_case per the precedent beside it (`platform_owner_wall_bypass`): this
 * is a data value, not an error code (ADR-0112 governs those).
 */
export const POSITION_NAME_FOLD_EVENT = 'position_name_fold_grant';

const CONSOLE_SECURITY_SINK: SecurityReportSink = Object.freeze({
  warn: (...a: any[]) => { console.warn(...a); },
  error: (...a: any[]) => { console.error(...a); },
});

export interface SecurityPluginOptions {
  /**
   * Additional permission sets to register with the metadata service on
   * plugin start. Defaults to {@link securityDefaultPermissionSets}
   * (admin_full_access / member_default / viewer_readonly).
   */
  defaultPermissionSets?: PermissionSet[];
  /**
   * Permission set name applied as an implicit ADDITIVE baseline on every
   * authenticated human request (ADR-0090 D5: `baseline ∪ explicit, always`).
   * This guarantees baseline tenant/owner RLS for every logged-in user even
   * before an admin assigns explicit profiles.
   *
   * [#7555] Naming a set here ADDS it to the baseline; it does not REPLACE the
   * platform baseline (`member_default`), which composes in alongside it — see
   * {@link composeHumanBaselinePermissionSets}. An app declaring `isDefault`
   * therefore keeps the built-in Account destinations working for its members
   * instead of silently costing them the whole platform floor.
   *
   * Set to `null` to disable the baseline entirely — the platform one included.
   *
   * @default 'member_default'
   */
  fallbackPermissionSet?: string | null;
  /**
   * [ADR-0131 D5] The package defaults this deployment accepts for the
   * `everyone` anchor, declared as host configuration — read ONLY under a
   * walled posture (`group` / `isolated`, `postureEnforcesWall`).
   *
   * Under a wall, platform standing is configuration, and no reserved
   * organization owns deployment-level rows (ADR-0131 §1.5). So a walled host
   * names here the `isDefault: true` permission sets every signed-in member
   * holds beside the baseline. Declared, this list IS the deployment-level
   * acceptance: the `everyone` definition derives from the baseline plus these
   * sets, the `sys_audience_binding_suggestion` record is neither read nor
   * written, and its list / accept / dismiss doors answer 409
   * `SUGGESTION_STATE` naming this option. `[]` declares that nothing beyond
   * the baseline is accepted.
   *
   * Each name passes the same checks an accepted suggestion does, on every
   * derivation: the security catalog serves it under some package, it declares
   * `isDefault: true`, and it carries no bit the `everyone` anchor forbids
   * (ADR-0090 D7). A name failing one is not granted and is reported — at
   * `error` for a forbidden bit.
   *
   * Omitted (the default), the acceptance is the record, owned by the Default
   * Organization, as before. Declared under the `single` posture it is refused
   * at `start()`: there the record is the acceptance (ADR-0131 D5's
   * Default-Organization row), and a declaration nothing reads would only
   * look enforced.
   */
  acceptedDefaultPermissionSets?: readonly string[];
  /**
   * [#33132] Narrow what an always-on platform service contributes to the
   * member baseline (`ISecurityService.contributePlatformBaselineSet`), by
   * contributed set name and object:
   *
   * - `'read'`: members keep the object's read, and its create is withheld;
   * - `'decline'`: the object's grant is withheld entirely.
   *
   * For example, a host on which an organization administrator must not
   * create attachments declares
   * `{ storage_attachment_member: { sys_attachment: 'read' } }`.
   *
   * Applied where the contribution is admitted, so the data plane, the
   * explainer, the effective-access read and the `everyone` anchor all read
   * the narrowed set. It only narrows: a contribution is first held to the
   * seam's own rules, and an override never adds a bit. A set left granting
   * nothing joins no baseline. An entry that no contribution matched by the
   * end of boot is logged at `warn`, so a renamed set or object is said, not
   * silently left in force. A malformed entry is refused at construction.
   *
   * Omitted (the default), every contribution is admitted as contributed.
   */
  platformBaselineOverrides?: PlatformBaselineOverrides;
}

/**
 * SecurityPlugin
 *
 * Provides RBAC, Row-Level Security, and Field-Level Security runtime.
 * Registers as an engine middleware on the ObjectQL engine.
 *
 * This plugin is fully optional — without it, the system operates
 * without permission checks (same as current behavior).
 *
 * **Multi-tenant Organization scoping is provided by the separate
 * `@objectstack/organizations` package** (auto-stamps
 * `organization_id` on insert, per-org seed replay, default-org
 * bootstrap). When that plugin is installed, SecurityPlugin detects
 * it via `getService('org-scoping')` and keeps the tenant-scoped RLS
 * policies that ship with the default permission sets. Without it,
 * *those shipped policies* are stripped so single-tenant deployments
 * don't pay the field-existence safety-net cost on every find —
 * app-authored policies are never stripped (ADR-0105 D3; they are
 * retained and fail closed at compile time, see
 * `platform-tenant-policies.ts`).
 *
 * Dependencies:
 * - objectql service (ObjectQL engine with middleware support)
 * - metadata service (MetadataFacade for reading permission sets and RLS policies)
 */
/**
 * [ADR-0090 D5/D9] Anchor-safety predicates moved to `@objectstack/spec/security`
 * (P3) so the authoring linter (`validateSecurityPosture`) and this runtime
 * gate share ONE definition. Re-exported here for existing consumers.
 */
export { describeHighPrivilegeBits } from '@objectstack/spec/security';

/**
 * [ADR-0058 D4] The policies whose predicate the write post-image check
 * compiles, out of the policies that apply to this principal, object and write
 * operation (`insert` / `update`, `all` included).
 *
 * The published contract is `RowLevelSecurityPolicySchema.check`, which states
 * the per-operation composition below; read it there rather than from a quote
 * here. Its starting point is PostgreSQL's rule: a policy without `WITH CHECK`
 * holds new rows to its `USING`. Before this selector the
 * runtime compiled only policies that declared `check`, so a USING-only policy
 * never gated an INSERT or an UPDATE's new row. An author writing
 * `record.status != 'closed'` could store a closed row they could then not see.
 *
 * The composition, stated exactly:
 *
 * 1. **Some applicable policy declares `check`** → only those policies take
 *    part, OR-combined by `compileFilter`. That is today's result, byte for
 *    byte. A USING-only sibling in the same set does NOT add its `using` to
 *    the OR. Under PostgreSQL's permissive-OR composition it would, and that
 *    could only WIDEN the check. A grant spelled `id != null` would then erase
 *    every declared `check` beside it. Taking the narrower of the two readings
 *    is the fail-closed choice: a declared check never admits more than it did.
 * 2. **No applicable policy declares `check`** → every applicable policy with a
 *    `using` takes part, its `using` compiled as its check (`compileFilter`
 *    with `clause: 'check'` reads `using` for a policy that declares no
 *    `check`), OR-combined. This is the half that changed: those writes were
 *    unchecked, and a row outside every applicable `using` is now refused.
 * 3. **The platform's ownership floor takes part in case 2 unless a declared
 *    write authority replaced it** (`owner_only_writes`, recognised by
 *    provenance through {@link isPlatformOwnershipFloorPolicy};
 *    `keepOwnershipFloor`). A `public_read_write` OWD or a covering
 *    controlled-by-parent master gate replaces it outright. An `allow` from
 *    the sharing service replaces it only where no applicable app-authored
 *    policy carries a `using` (#35917): beside one, the floor stays an OR term
 *    in the check as it does at the pre-image. A replaced floor stays out,
 *    because each of those writes may target a row whose `created_by` is
 *    someone else, and the floor's `using` on the post-image would refuse it
 *    again one step later. The check asks the applicable policies before the
 *    pre-image's field-existence pass 1, so the two can part where that pass
 *    sets an authored policy aside without counting it (an `organization_id`
 *    policy on a tenancy-disabled object): there the pre-image drops the floor
 *    and the check keeps it, and a non-creator the row gate admits is refused
 *    by the check, as on main.
 *    Where the floor stays in: an app-authored USING-only
 *    update policy is a WIDENER OR-ed with the floor at the pre-image
 *    (`stage == 'prospecting'`: anyone may edit an open deal), and leaving
 *    the floor out of the check would turn that widener into a restriction on
 *    the creator's own rows. With the floor in, the check is the pre-image's
 *    write-class OR applied to the new row — PostgreSQL's reading. An
 *    app-authored policy with the floor's predicate is not the floor; it
 *    always takes part.
 *
 * Layers compose as before: this is one principal's check. The delegator's
 * check (ADR-0090 D10) and the Layer 0 tenant post-image check are AND-ed with
 * it by the caller. The `modifyAllRecords` bypass on private / platform-global
 * objects still returns before this selector runs.
 */
export function writeCheckPolicies(
  applicable: RowLevelSecurityPolicy[],
  opts: { keepOwnershipFloor: boolean; declaredCheckOnly?: boolean },
): RowLevelSecurityPolicy[] {
  const declared = applicable.filter((p) => policyDeclaresClause(p, 'check'));
  if (declared.length > 0 || opts.declaredCheckOnly) return declared;
  return applicable.filter(
    (p) => policyDeclaresClause(p, 'using') && (opts.keepOwnershipFloor || !isPlatformOwnershipFloorPolicy(p)),
  );
}

/**
 * The identity objects this plugin's authorization store READS — declared here,
 * enforced at boot by {@link refuseMissingAuthzIdentityObjects}, and ⛔ never
 * registered by this plugin: they belong to `@objectstack/plugin-auth`.
 *
 * Measured from the reads, not guessed: permission resolution runs through
 * `@objectstack/core`'s `resolveUserAuthzGrants` (per request, and for this
 * plugin's explain engine and scoped-invitation placement). Its reads are
 * `sys_user` and `sys_member`, which plugin-auth registers, plus
 * `sys_user_position`, `sys_user_permission_set`, `sys_position`,
 * `sys_position_permission_set` and `sys_permission_set`, which are this
 * plugin's own `securityObjects`, registered in `init()`. The engine refuses a
 * read of a name its registry does not hold (`OBJECT_NOT_FOUND`), and that
 * resolver reports the refusal as `AuthzStoreUnavailableError` (503) on every
 * authenticated request: a missing dependency that reads as an outage.
 */
const AUTHZ_STORE_IDENTITY_OBJECTS: readonly string[] = ['sys_user', 'sys_member'];

/**
 * The boot refusal for a kernel that mounts this plugin without the identity
 * objects its authorization store reads. `missingObjects` names exactly the
 * ones absent from the engine's registry.
 */
export class AuthzIdentityObjectsMissingError extends Error {
  readonly missingObjects: readonly string[];

  constructor(missingObjects: readonly string[]) {
    super(
      `SecurityPlugin cannot boot: its authorization store reads ${AUTHZ_STORE_IDENTITY_OBJECTS.join(', ')}, `
        + `and this kernel does not register ${missingObjects.join(', ')}. Without them every `
        + 'authenticated request fails its permission read with AuthzStoreUnavailableError (503), '
        + 'which reads as an outage. @objectstack/plugin-auth registers these objects: mount '
        + 'AuthPlugin, or, on a kernel without authentication such as a test kit, mount '
        + 'createIdentityObjectsPlugin() from @objectstack/plugin-auth.',
    );
    this.name = 'AuthzIdentityObjectsMissingError';
    this.missingObjects = [...missingObjects];
  }
}

/**
 * Run from a `kernel:ready` handler: every plugin's `init()` and `start()` has
 * registered its manifests by then, and a throw there fails `bootstrap()` on
 * both kernels. That is the boot-gate moment the kernel documents; during
 * `init()` the registry is still filling. The question asked is the one the
 * read itself will ask: does the engine's registry resolve the name.
 */
function refuseMissingAuthzIdentityObjects(ctx: PluginContext): void {
  const ql = ctx.getService<IObjectQLEngine>('objectql');
  const missing = AUTHZ_STORE_IDENTITY_OBJECTS.filter((name) => !ql.getSchema(name));
  if (missing.length > 0) throw new AuthzIdentityObjectsMissingError(missing);
}

export class SecurityPlugin implements Plugin {
  name = 'com.objectstack.security';
  /**
   * Services init() registers on every path (ADR-0116, #4131) — lets the
   * kernel name this plugin when a consumer requires one before it inits.
   */
  providesServices = ['security.permissions', 'security.rls', 'security.fieldMasker', 'security.bootstrapPermissionSets', 'security.fallbackPermissionSet', 'security.baselinePermissionSets'];
  type = 'standard' as const;
  version = '1.0.0';
  dependencies = ['com.objectstack.engine.objectql'];

  private permissionEvaluator = new PermissionEvaluator((object) => this.ql?.getSchema?.(object));
  private rlsCompiler = new RLSCompiler();
  private fieldMasker = new FieldMasker();
  private readonly bootstrapPermissionSets: PermissionSet[];
  private readonly fallbackPermissionSet: string | null;
  /** [ADR-0131 D5] {@link SecurityPluginOptions.acceptedDefaultPermissionSets}, frozen. */
  private readonly acceptedDefaultPermissionSets: readonly string[] | undefined;
  /**
   * [#7555, ADR-0090 D5] The HUMAN baseline, as the list of set names it is:
   * {@link fallbackPermissionSet} COMPOSED WITH the platform baseline
   * (`member_default`), deduped — `[]` when the baseline is disabled (`null`).
   *
   * `fallbackPermissionSet` stays the single name the app/deployment DECLARED
   * (that is what the `security.fallbackPermissionSet` service means, and what
   * consumers key attribution on); this is what actually RESOLVES per request.
   * Agents never see it — ADR-0090 D10 gives them a restricted ceiling instead.
   */
  private readonly baselinePermissionSets: string[];
  /**
   * Runtime probe — set in `start()` from
   * `ctx.getService('org-scoping')`. When `false`, the PLATFORM's own
   * tenant-scoped RLS policies are stripped from the per-request
   * policy set (saves the field-existence safety net cost on every
   * find in single-tenant deployments); app-authored policies are
   * retained and fail closed (ADR-0105 D3). When `true`, every policy
   * applies normally.
   */
  private tenancyPosture: TenancyPosture = 'single';
  /**
   * [ADR-0105 D11] The registered membership resolver, probed at `start()`.
   * `null` when none is installed — the overwhelmingly common case, and the
   * reason {@link stageRlsMembership} costs nothing when unused.
   */
  private rlsMembershipResolver: IRlsMembershipResolver | null = null;
  /**
   * [ADR-0105 D1] Back-compat view of {@link tenancyPosture}: "is an
   * organization wall enforced at all?" — the exact question the pre-spectrum
   * boolean answered. Layer 0 reads the posture itself; this stays for the
   * strip decision and the boot log, which only care wall / no wall.
   */
  private get orgScopingEnabled(): boolean {
    return postureEnforcesWall(this.tenancyPosture);
  }
  /**
   * [#12699] `problem` strings already warned about, so a junk
   * `OrgScopingEntitlement` key is explained once per boot rather than on
   * every read (the `warnedAuthoredTenantPolicies` pattern).
   */
  private readonly warnedEntitlementRefusals = new Set<string>();
  /**
   * [#12699] The deployment's `suppressUnboundedOrgAdminGrant` declaration,
   * read LIVE off the mounted `org-scoping` service — the same read pattern as
   * the seam's existing consumer (plugin-auth's `probeEntitledPostures`):
   * resolve the service per call, fail closed to "absent" on any miss.
   * Validation is memoized per service instance inside the reader; refusals
   * of the key this plugin consumes are warned once per boot here.
   *
   * [ADR-0131 D7] `platformGlobalObjects` is NOT consumed here any more, and
   * nothing in this plugin stands Layer 0 down for a declared object. The
   * declaration is the injected-columns plan's input, read by the engine's
   * schema registry (`@objectstack/objectql`): a declared object is
   * registered with no `organization_id` and declaring
   * `systemFields.tenant: false`, so the object's own two clauses in
   * {@link getObjectSecurityMeta} answer for it, and Layer 0 and the driver
   * agree by having nothing to scope. The engine warns for a junk
   * `platformGlobalObjects`; this plugin warns only for the key it reads.
   */
  private deploymentOrgScopingEntitlement(): DeploymentOrgScopingEntitlementReading {
    const reading = readDeploymentOrgScopingEntitlement(
      this.resolveKernelService?.('org-scoping'),
    );
    for (const refusal of reading.refused) {
      if (refusal.key !== 'suppressUnboundedOrgAdminGrant') continue;
      if (this.warnedEntitlementRefusals.has(refusal.problem)) continue;
      this.warnedEntitlementRefusals.add(refusal.problem);
      this.logger?.warn?.(
        `[security] org-scoping entitlement key '${refusal.key}' REFUSED — ${refusal.problem}`,
        { key: refusal.key, declared: refusal.value },
      );
    }
    return reading;
  }
  /**
   * [ADR-0105 D3] `object|policy` keys already reported by
   * {@link warnAuthoredTenantPolicyOnce}, so a retained authored tenant policy
   * is explained once per boot instead of on every find.
   */
  private readonly warnedAuthoredTenantPolicies = new Set<string>();
  /**
   * Per-object field-name cache. Populated lazily from the metadata
   * service / ObjectQL registry on first access per object, and dropped with
   * every other metadata-derived cache when metadata changes at runtime
   * ({@link invalidateMetadataDerivedCaches}).
   */
  private readonly fieldNamesCache = new Map<string, Set<string> | null>();
  /**
   * [ADR-0053 D-D1 item 7 — #5930] Each object's declared `datetime` columns,
   * read in the SAME pass as {@link fieldNamesCache} (`loadObjectFieldNames`)
   * and invalidated with it. Handed to the RLS compile seam as
   * `RlsFieldGuard.datetime`, so the shared lowering's whole-day rule rewrites
   * a policy's `datetime` columns only — the scope every driver holds.
   */
  private readonly datetimeFieldNamesCache = new Map<string, ReadonlySet<string>>();
  /**
   * [#21242] Each object's declared columns as the spec's number-comparand
   * verdict reads them (`type`, and a `formula`'s `returnType`), read in the
   * SAME pass as {@link fieldNamesCache} and invalidated with it. Handed to the
   * RLS compile seam as `RlsFieldGuard.number`, so a policy comparand a
   * numeric column cannot be compared with is refused there, as the engine's
   * `where` door refuses it.
   */
  private readonly numberComparandFieldsCache = new Map<string, ReadonlyMap<string, NumberComparandDoorFieldMeta>>();
  /**
   * Per-object cache of tenancy opt-out. `true` means the schema
   * explicitly disabled multi-tenancy (`tenancy.enabled === false` or
   * `systemFields.tenant === false`). Wildcard policies that target
   * the conventional tenant column (`organization_id`) are treated as
   * *not applicable* on these tables instead of triggering the
   * field-missing deny sentinel — without this, every read of a
   * cross-org catalog (e.g. `sys_package`, the Marketplace) returns
   * zero rows.
   */
  private readonly tenancyDisabledCache = new Map<string, boolean>();
  /**
   * Service handles captured in `start()` so the request-time RLS resolution
   * (used by BOTH the engine middleware and the public {@link getReadFilter}
   * service method) shares one code path. `null` until `start()` wires them.
   */
  private metadata: any = null;
  private ql: any = null;
  /**
   * Who the seed-ownership claim hands rows to, as THIS boot's bootstrap
   * answered it — the admin the last pass promoted, or the one it found
   * already holding the unscoped grant. `undefined` until a bootstrap pass
   * names one, and only ever overwritten with a real answer.
   *
   * Kept because the claim is not a single pass (see
   * {@link claimSeedOwnershipOnSettle}). When a seed settles before any pass
   * has named a target — an in-budget seed settles before `kernel:ready` —
   * the claim asks `findExistingPlatformAdmin`, the same rule the bootstrap's
   * `already_have_admin` guard runs, rather than growing a second copy of that
   * scan here.
   */
  private claimTargetAdminUserId: string | undefined = undefined;
  /** [ADR-0090 D12] Delegated-admin write gate — wired in start() once `ql` exists. */
  private delegatedAdminGate: DelegatedAdminGate | null = null;
  /**
   * [C2 / ADR-0095] Lazy kernel-service resolver, captured in start(). Used by the
   * record-grained explain path to reach the optional `sharing` service (a
   * deployment without plugin-sharing simply resolves `undefined`). Late-bound so
   * plugin load order does not matter.
   */
  private resolveKernelService: ((name: string) => any) | null = null;
  /**
   * [#26596, #26698] Disposers for the metadata-change subscriptions `start()`
   * installs (`subscribeMetadataChangeInvalidation`), released by `destroy()`.
   */
  private metadataChangeUnsubscribes: Array<() => void> = [];
  /** ADR-0055: cache the resolved master-detail relation per controlled_by_parent object. */
  private cbpRelCache = new Map<string, CbpRelation | null>();
  /**
   * [ADR-0066 D2/D3] Per-object security posture cache: `private` flag
   * (access.default), platform-global flag (tenancy disabled), and the object's
   * `requiredPermissions` capability contract. Populated lazily from the schema;
   * cleared on metadata change alongside the other schema-derived caches.
   */
  private readonly objectSecurityMetaCache = new Map<string, ObjectSecurityMeta>();
  /**
   * [ADR-0131 D3/D4, ADR-0150 D3] The permission-set loader: the security
   * catalog's definition of each requested set, resolved by the catalog's one
   * rule. Environment-level — the catalog takes no organization — so one
   * loader serves every caller. See where it is built.
   */
  private catalogSetLoader?: CatalogSetLoader;
  /**
   * [ADR-0150 D3] Each refused request the catalog loader met, said once per
   * plugin instance: a name with two or more holders and no address to tell
   * them apart grants nothing, every request, until it is bound.
   */
  private readonly refusedSetRequestsSaid = new Set<string>();

  /**
   * The permission-set loader for ONE caller. `undefined` when no engine is
   * wired, so `resolvePermissionSets` keeps its "no third source" branch. The
   * caller does not choose the answer: the catalog is environment-level.
   */
  private dbLoaderForContext(_context: any): CatalogSetLoader | undefined {
    // [ADR-0150 D3] Only over a bound catalog: without one the evaluator's
    // by-name arm answers, as `resolvePermissionSets` documents.
    return this.ql && securityCatalogReaderOf(this.ql) ? this.catalogSetLoader : undefined;
  }
  /**
   * [#10757] Per-EXECUTION-CONTEXT memo for
   * {@link SecurityPlugin.resolvePermissionSetsForContext}.
   *
   * ## The duplicate it removes
   *
   * `findData` (`@objectstack/metadata-protocol`) answers a paginated list with
   * TWO engine operations — `find` for the page, then `count` for the total —
   * and this middleware runs on both. Each pass re-resolved the same permission
   * sets for the same context, so one `GET /data/:object?$top=1` issued
   * `select * from sys_permission_set where name in (...)` TWICE, back to back,
   * with identical bindings (measured on a real stack: queries 21 and 23 of 24).
   * On a database a network hop away that is a full round trip spent asking a
   * question already answered microseconds earlier.
   *
   * ## Why keying on the context object is the request scope
   *
   * The execution context is built ONCE per request and threaded unchanged
   * through every operation of that request — `@objectstack/rest` memoizes it
   * per `req` (`RestServer.execCtxMemo`), and the runtime/MCP dispatchers each
   * assemble one per dispatch. Keying a `WeakMap` on that object therefore
   * scopes the memo to exactly the resolution the context represents, and the
   * entry is collected with it: no TTL, no module-level table keyed by user id,
   * nothing that outlives the caller it was resolved for.
   *
   * ## Why a write epoch, and not object identity alone
   *
   * Object identity alone would be a staleness window rather than a
   * de-duplication: a context that performs a WRITE and then reads again is
   * entitled to see the write. A permission change lands as a write to
   * `sys_permission_set` / `sys_user_permission_set` / `sys_position_*` through
   * this very engine, so {@link SecurityPlugin.epoch} is bumped on every write
   * operation the engine seam sees -- before the `isSystem` bypass, so a
   * seeder, a package publish or the auto-org-admin grant invalidates too -- and
   * an entry is reused only while the epoch it was resolved at still stands.
   * Any write, by ANY context in this process, retires every entry.
   *
   * [#11968] That bump now happens in the ENGINE, ahead of the whole middleware
   * chain, rather than at the head of this plugin's middleware. The covered set
   * is unchanged -- it is the same seam -- but it is now covered BY
   * CONSTRUCTION rather than by two files agreeing on which operations count.
   *
   * What that leaves is exactly one thing: two reads by one context with no
   * intervening write, which is the find/count pair above and is the definition
   * of a duplicate question. It is NOT a cache -- nothing here survives a write,
   * and nothing here survives its context.
   */
  private readonly permissionSetMemo = new WeakMap<
    object,
    { epoch: number; key: string; sets: Promise<PermissionSet[]> }
  >();
  /**
   * [#10757, extracted #11968] Monotonic counter read by
   * {@link SecurityPlugin.permissionSetMemo}; see its doc for why the guard
   * exists and what it is guarding against.
   *
   * The counter itself is no longer this plugin's. #11633 §10.3 hoisted the
   * mechanism into the engine (`ObjectQL.writeEpoch`), so every consumer of
   * "something authorization-relevant changed" shares ONE signal instead of
   * each watching its own subset of writes. {@link resolveWriteEpochSource}
   * binds to the engine's seam when the wired engine exposes it and falls back
   * to a private counter when it does not — the pre-`start()` value here is
   * that fallback, so the memo is never keyed on `undefined`.
   */
  private epoch: WriteEpochSource = localWriteEpochSource();
  /**
   * [ADR-0117 D6] The `company` depth every record depth is asked with
   * (`company-depth.ts`). It reads this plugin's members when it is asked, so
   * the services `start()` binds later are the ones it sees.
   */
  private readonly companyDepth = new CompanyDepth(this.companyDepthHost());

  private companyDepthHost(): CompanyDepthHost {
    const readQl = () => this.ql;
    const readLogger = () => this.logger;
    const readEpoch = () => this.epoch;
    const readResolveKernelService = () => this.resolveKernelService;
    return {
      get ql() { return readQl(); },
      get logger() { return readLogger(); },
      get epoch() { return readEpoch(); },
      get resolveKernelService() { return readResolveKernelService(); },
    };
  }
  /**
   * [#21771] The engine operations in flight through this plugin's middleware,
   * as an async scope: the middleware runs the rest of the chain (the engine's
   * hooks and driver call included) inside it, so an operation that starts
   * while another is still in that chain reads `true` here.
   *
   * That is the line ruling A draws between the by-id write a caller ADDRESSED
   * at a door and the by-id writes the platform issues on the caller's behalf
   * under the caller's context: the engine's cascade delete of each dependent
   * row, and a hook's `ctx.api` write. Only the addressed write is asked the
   * read question ({@link addressedByIdWriteId}; [#21829] for a predicate
   * write, {@link addressedPredicateWrite}). A nested one keeps today's
   * behaviour exactly: its target is a row the caller never named, so a
   * not-found answer would carry an id the caller never supplied and misstate
   * what happened to the write they did address.
   *
   * Owned here rather than stamped on the context: a context is shared by
   * reference and copied by spread across those very sub-writes (the cascade's
   * transaction context is a spread), so a stamp would leak in both directions.
   * An async scope cannot outlive the chain it wraps.
   */
  private readonly engineOperationScope = new ReleasableAsyncLocalStorage<true>();
  /**
   * [#27175] The authorization middleware `start()` registered on the engine,
   * kept so {@link getRecordFieldAccess} can run the very handler a write
   * meets over a synthetic by-id update (`record-row-write-probe.ts`). `null`
   * until then, and on a boot with no engine — where no write is admitted.
   */
  private authzMiddleware: AuthzMiddlewareFn | null = null;
  /**
   * This plugin's report sink. Console-backed until a host injects one — see
   * {@link SecurityReportSink} and {@link CONSOLE_SECURITY_SINK} for the ruling
   * and for why `warn` is the member that is guaranteed (#9754 / #10556 (a)).
   */
  private logger: SecurityReportSink = CONSOLE_SECURITY_SINK;

  /**
   * [#13419 执行要点 5; #24757] Position names already reported by
   * {@link reportUngrantedNamesakeSets}, so the warning is LOUD ONCE rather than
   * once per request.
   *
   * Deduplication is what keeps it loud. This resolution runs on every request
   * whose context misses {@link permissionSetMemo}, so an undeduplicated warn
   * emits per request forever; that is the volume operators build a filter for,
   * and a filtered warning is a silent one. The set is per plugin INSTANCE, so
   * a restart re-reports — the condition is a deployment fact, and a fact worth
   * saying is worth saying again on the next boot.
   */
  private readonly nameFoldWarned = new Set<string>();

  /**
   * [ADR-0138 D4] The refusal reasons {@link refuseGuestWithoutOrganization}
   * has already reported to the operator — once per reason per instance, for
   * the reason {@link nameFoldWarned} gives: the condition is a deployment
   * fact, and a per-request line is a filtered one.
   */
  private readonly guestOrganizationRefusalWarned = new Set<string>();

  /**
   * [#21729] Alternate matches other plugins contributed to the platform's
   * ownership floor, keyed by contributing plugin — read on every
   * {@link collectRLSPolicies} call, never copied into a resolved set, so a
   * contribution landing at `kernel:ready` is in force for the first request
   * and no memo can hold a set composed without it. The seam and its rules:
   * `ownership-floor-alternates.ts`.
   */
  private readonly ownershipFloorAlternates = new OwnershipFloorAlternates();

  /**
   * The permission sets always-on platform services contributed to the member
   * baseline at boot, beside the row gates they install — joined into
   * {@link baselinePermissionSets} in place, so every reader of the baseline
   * reads them, and closed to contributions at `kernel:bootstrapped`. The
   * seam and its rules: `platform-baseline-sets.ts`.
   */
  private readonly platformBaselineSets: PlatformBaselineSets;

  constructor(options: SecurityPluginOptions = {}) {
    this.bootstrapPermissionSets =
      options.defaultPermissionSets ?? securityDefaultPermissionSets;
    this.fallbackPermissionSet =
      options.fallbackPermissionSet === undefined
        // ADR-0056 D7: an app may declare its default profile via `isDefault: true`
        // on a permission set; it becomes the fallback for users with no explicit
        // grants. Falls back to the built-in `member_default` when none is declared.
        ? (this.bootstrapPermissionSets.find((p) => (p as { isDefault?: boolean }).isDefault)?.name ?? PLATFORM_BASELINE_PERMISSION_SET)
        : options.fallbackPermissionSet;
    // [#7555] …and the baseline that actually resolves is that name COMPOSED
    // with the platform's own, never one displacing the other (ADR-0090 D5).
    this.baselinePermissionSets = composeHumanBaselinePermissionSets(this.fallbackPermissionSet);
    this.acceptedDefaultPermissionSets = readAcceptedDefaultPermissionSetsOption(options.acceptedDefaultPermissionSets);
    this.platformBaselineSets = new PlatformBaselineSets(readPlatformBaselineOverridesOption(options.platformBaselineOverrides));
    // [ADR-0090 D10] The baseline is held by every signed-in person, so an
    // agent ceiling set is never part of it, however it was named.
    refuseAgentCeilingInBaselineOptions(this.fallbackPermissionSet, this.acceptedDefaultPermissionSets);
  }

  /**
   * [ADR-0131 D5] Where the deployment-level acceptance lives: the posture this
   * plugin resolved, and the host's declaration (read only under a wall).
   */
  private deploymentAcceptance(): DeploymentAcceptance {
    return { posture: this.tenancyPosture, acceptedDefaultPermissionSets: this.acceptedDefaultPermissionSets };
  }

  async init(ctx: PluginContext): Promise<void> {
    ctx.logger.info('Initializing Security Plugin...');

    // A kernel that composes this plugin boots only if it dispatches its
    // boot-phase hooks: the sharing floor is judged in one of them, and the
    // sharing service installs in another (`sharing-floor.ts`). Refused here,
    // before anything is registered: a throw from `init()` fails the boot
    // whatever the kernel's other options are.
    refuseWithheldBootPhaseHooks(ctx);

    // Register security services
    ctx.registerService('security.permissions', this.permissionEvaluator);
    ctx.registerService('security.rls', this.rlsCompiler);
    ctx.registerService('security.fieldMasker', this.fieldMasker);
    // Bootstrap permission sets (admin_full_access, member_default,
    // viewer_readonly by default) — exposed as a service so other
    // plugins (e.g. plugin-hono-server's /me/permissions endpoint)
    // can pass them as the fallback list to
    // `PermissionEvaluator.resolvePermissionSets` without re-importing
    // the platform-objects package directly.
    ctx.registerService('security.bootstrapPermissionSets', this.bootstrapPermissionSets);
    ctx.registerService('security.fallbackPermissionSet', this.fallbackPermissionSet);
    // [#7555] The baseline as it actually RESOLVES — the declared name composed
    // with the platform's own (ADR-0090 D5). `security.fallbackPermissionSet`
    // above keeps meaning "the single name this deployment declared", so
    // existing consumers keep their `string | null` contract; a consumer that
    // wants the effective baseline (`/auth/me/permissions`, REST) reads THIS
    // one and falls back to `[fallbackPermissionSet]` on a stack too old to
    // register it.
    ctx.registerService('security.baselinePermissionSets', this.baselinePermissionSets);
    // [#11974 / #11663 L4, pin #3] The read-only platform-admin AUDIT surface.
    // Under walled postures no grant row is minted any more, so "who
    // administers this deployment?" loses its row-based answer; this service
    // serves the config-derived one (`OS_PLATFORM_OWNER_EMAIL` through the ONE
    // parser, plus per-entry sys_user standing) for Setup / discovery /
    // health. Registered beside the other security services; deliberately has
    // no writable member — there is no runtime path that changes who a
    // platform administrator is (#11663 Choice 3A). The engine is resolved
    // lazily so registration does not depend on objectql's start order.
    ctx.registerService(
      'platformAdmin',
      createPlatformAdminService(() => {
        try {
          return ctx.getService('objectql');
        } catch {
          return undefined;
        }
      }),
    );

    // [ADR-0126 §6 wall 3] The access upgrade check the marketplace door asks
    // before it replaces an installed package: the boot report's comparison,
    // run over the registry and over its projection with the incoming
    // manifest, answering only what the upgrade would create. Reached as a
    // service, so the door takes no dependency on this plugin. Its sources are
    // resolved at every call: the engine and the metadata service are bound in
    // `start()`. See `access-upgrade-check.ts`.
    ctx.registerService(
      ACCESS_UPGRADE_CHECK_SERVICE,
      createAccessUpgradeCheck({
        engine: () => this.ql as any,
        metadata: () => this.metadata,
        sharingRules: () => {
          try {
            const service = ctx.getService<Partial<DeclaredSharingRuleReader>>(SHARING_RULES_SERVICE);
            return typeof service?.listDeclaredRules === 'function' ? (service as DeclaredSharingRuleReader) : undefined;
          } catch {
            return undefined;
          }
        },
        i18n: () => {
          try {
            return ctx.getService<II18nService>('i18n');
          } catch {
            return undefined; // Optional: the check then says items by their authored labels.
          }
        },
      }),
    );

    ctx.getService<{ register(m: any): void }>('manifest').register({
      ...securityPluginManifestHeader,
      objects: securityObjects,
      // Permission sets ride along on the manifest so the metadata service
      // can resolve them by name when SecurityPlugin middleware queries
      // `metadata.list('permissions')`.
      permissions: this.bootstrapPermissionSets,
      // [ADR-0146 D1] No catalog entries: Setup carries no metadata catalog
      // contributed from here. Positions and permission sets are Setup's own
      // pages below the access directory, whose entries `@objectstack/
      // platform-objects` contributes; capabilities are listed in Studio's
      // "All metadata" area (`/studio/~all/metadata`) and on a permission set's
      // system-functions tab.
      //
      // [objectstack#41584] No assignment entries either. The two ADR-0146 D7
      // pages — who holds a position (`security:position-holders`), which
      // users carry a permission set (`security:permission-set-assignment`) —
      // left the navigation for everyone: who holds a position is that
      // position's Members tab, and who carries a set is the set's Usage tab,
      // where a personal grant asks for an expiry and a reason. The console
      // keeps both refs bound, so a stored link still opens and is sent on to
      // the tab, carrying its selection.
    });

    // [ADR-0131 D2, ADR-0090 D5] The six built-in positions and the `everyone`
    // anchor's deployment baseline are declarations, so they are made here, in
    // the kernel contract's declaration phase — where a boot that composes this
    // plugin for its declarations only reaches them too. See
    // {@link declareBuiltinPositions}.
    this.declareBuiltinPositions(ctx);

    // ADR-0029 D8 — contribute this plugin's object translations to the i18n
    // service on kernel:ready (the i18n plugin may register after this one).
    if (typeof (ctx as any).hook === 'function') {
      (ctx as any).hook('kernel:ready', async () => {
        try {
          const i18n = ctx.getService<II18nService>('i18n');
          if (i18n && typeof i18n.loadTranslations === 'function') {
            const { SecurityTranslations } = await import('./translations/index.js');
            for (const [locale, data] of Object.entries(SecurityTranslations)) {
              i18n.loadTranslations(locale, data as Record<string, unknown>);
            }
          }
        } catch { /* i18n optional */ }
      });
    }

    // The seed-ownership claim runs whenever a seed settles, on every boot —
    // see {@link claimSeedOwnershipOnSettle}. Subscribed in `init()`, before ANY
    // plugin's `start()`: an in-budget seed fires `app:seeded` from inside
    // `AppPlugin.start()`, and the kernel orders starts by registration among
    // plugins with no edge between them (ADR-0116), so a subscription made in
    // this plugin's own `start()` misses that signal on every composition that
    // registers the app first. Nothing here resolves a service: the handler
    // reads the engine when it runs.
    if (typeof (ctx as any).hook === 'function') {
      (ctx as any).hook('app:seeded', (payload?: { appId?: string; overBudget?: boolean }) =>
        this.claimSeedOwnershipOnSettle(ctx, payload),
      );
    }

    ctx.logger.info('Security Plugin initialized', {
      defaultPermissionSets: this.bootstrapPermissionSets.map((p) => p.name),
    });
  }

  /**
   * The seed-ownership CLAIM, run on `app:seeded` — whenever a seed settles, on
   * every boot, the first one and every later one.
   *
   * ## Why a settle signal, and not the promotion alone
   *
   * The claim used to run exactly once per database lifetime, inside the one
   * pass that promotes the first admin — and that instant is not the moment the
   * seed is done. `AppPlugin` races its inline seed against
   * `OS_INLINE_SEED_BUDGET_MS` (default 8 s) and continues an over-budget bundle
   * in the BACKGROUND rather than block kernel start, so for any non-trivial app
   * the seeder is still writing while the claim walks the registry. Registry
   * order and seed order are unrelated: every object whose rows land after its
   * walk stayed `owner_id IS NULL` forever. Measured on a CRM bundle: 73 rows
   * across six objects, the same loser set on two independent boots.
   *
   * ⛔ The fix is NOT to widen `shouldReplayBootstrapFor`. A replayed bootstrap
   * short-circuits on `already_have_admin` and RETURNS before it ever reaches
   * the claim, so a wider trigger re-runs a pass that cannot do the thing that
   * was missed. What runs here is the claim itself.
   *
   * ## Why the target is resolved HERE when the bootstrap has not named it
   *
   * A later boot replays its seed into a database whose admin already exists,
   * and an in-budget replay settles inside `AppPlugin.start()` — BEFORE
   * `kernel:ready` runs the bootstrap that would name the target. Reading only
   * {@link claimTargetAdminUserId} there returned with nobody to claim to, and
   * the bootstrap that followed found the admin, promoted nobody and never
   * reached the claim: every row that replay inserted stayed ownerless for good.
   * So when no pass of this boot has named a target, this asks
   * `findExistingPlatformAdmin` — the bootstrap's own `already_have_admin`
   * rule, the same function, ⛔ never a second selection rule and never a
   * second claim path. On a first boot nobody holds the grant yet, the answer is
   * `undefined`, and the promotion that follows does its own claim.
   *
   * `app:seeded` fires once per app bundle, so the first fire is not
   * necessarily the last; the runtime settles the source BEFORE it triggers, so
   * this handler sees its own signal already reflected in the tally — and the
   * rows that source landed on, which it publishes before it settles. The claim
   * is idempotent (only seeded NULL-owned and `usr_system`-owned rows match) and every pass
   * reports whether its own reading was final, so running on each fire costs a
   * no-op walk and buys the guarantee.
   *
   * ⚠️ Scope: the predicates and the object filter are the promotion-time
   * pass's own, unchanged. A row a human already owns is not matched by either
   * predicate and cannot be touched here. A NULL-owner row is matched only when
   * the seed reported landing on it ({@link readSeededRecordIds}): a guest's or
   * a public form's unowned row keeps no owner on every boot (ADR-0138 D1).
   */
  private claimSeedOwnershipOnSettle(
    ctx: PluginContext,
    payload?: { appId?: string; overBudget?: boolean },
  ): Promise<void> {
    // [#25223 cut 11] The body moved to `security-plugin-seed-claim.ts` (see `SeedClaimHost`).
    const readClaimTargetAdminUserId = () => this.claimTargetAdminUserId;
    const host: Pick<SeedClaimHost, 'bootstrapPermissionSets' | 'claimTargetAdminUserId'> = {
      bootstrapPermissionSets: this.bootstrapPermissionSets,
      get claimTargetAdminUserId() { return readClaimTargetAdminUserId(); },
    };
    return claimSeedOwnershipOnSettle.call(host, ctx, payload);
  }

  async start(ctx: PluginContext): Promise<void> {
    ctx.logger.info('Starting Security Plugin...');

    // The identity objects the authorization store reads must be registered by
    // the time the boot completes: a kernel without them is refused at
    // `kernel:ready`, by name, instead of at its first permission read.
    // Subscribed at the head of `start()`, so it runs ahead of this plugin's own
    // `kernel:ready` bootstraps, and above both bail-outs below. A boot that
    // composes this plugin for its declarations only (`os migrate`, which
    // suppresses `start()`) arms nothing that reads the store, and is not refused.
    if (typeof (ctx as any).hook === 'function') {
      (ctx as any).hook('kernel:ready', () => refuseMissingAuthzIdentityObjects(ctx));
      // A kernel that composes this plugin boots only with an enforcing
      // record-sharing service — judged once every `kernel:ready` handler has
      // installed what it installs (`sharing-floor.ts`).
      (ctx as any).hook('kernel:bootstrapped', () => refuseSecurityWithoutSharing(ctx));
    }

    // [#10706] Bind the report sink FIRST — above the two bail-outs below.
    // Both of them `return` before the "capture handles" block, so binding the
    // sink there left `this.logger` at its `= {}` construction default for the
    // whole LIFETIME of the instance on a degraded boot: every report site is
    // written `this.logger.warn?.(...)`, so an unbound sink is not a state any
    // caller can notice — it silently reports nothing. Assigning here is
    // correct under every option on #10556's open default-sink question, so it
    // does not wait on that ruling; the `= {}` default itself is #10556's.
    this.logger = ctx.logger;

    // Get required services
    let ql: IObjectQLEngine | undefined;
    let metadata: IMetadataService | undefined;

    try {
      ql = ctx.getService<IObjectQLEngine>('objectql');
      metadata = ctx.getService<IMetadataService>('metadata');
    } catch (e) {
      ctx.logger.warn('ObjectQL or metadata service not available, security middleware not registered');
      return;
    }

    if (!ql || typeof ql.registerMiddleware !== 'function') {
      ctx.logger.warn('ObjectQL engine does not support middleware, security middleware not registered');
      return;
    }

    // Capture handles so the request-time RLS resolution is shared by the
    // engine middleware AND the public getReadFilter service method.
    this.metadata = metadata;
    this.ql = ql;

    // [ADR-0131 D2] The six built-in positions, and `everyone`'s deployment
    // baseline as the fail-closed reading gives it, were declared in `init()`
    // ({@link declareBuiltinPositions}).
    // [ADR-0090 D5, ADR-0131 D3/D4] Here `everyone` is derived again with what
    // only a started kernel has: the high-privilege check against the stack's
    // declared capabilities (#18535), which are all in by `kernel:ready`, plus
    // every package default a `manage_metadata` holder accepted (#22801 → A),
    // which is a database read. Derived again on every accept, revoke,
    // uninstall and package publish (`declareEveryone`).
    if (typeof (ctx as any).hook === 'function') {
      (ctx as any).hook('kernel:ready', () => {
        this.platformBaselineSets.noteAnchorDerived();
        return this.declareEveryone(ctx.logger);
      });
      // The platform baseline seam's boot window closes once every plugin's
      // `kernel:ready` handler — where a platform service installs its gates
      // and contributes its set — has run. A set that joined the baseline
      // after the derivation above began is not yet named by the anchor's
      // definition, so the anchor is derived again before anything serves.
      (ctx as any).hook('kernel:bootstrapped', async () => {
        const owed = this.platformBaselineSets.close();
        // [#33132] An override nothing matched withheld nothing: say so.
        for (const entry of this.platformBaselineSets.unmatchedOverrides()) {
          ctx.logger.warn(
            `[security] platformBaselineOverrides names '${entry}', which no platform service contributed during boot, ` +
              'so it withheld nothing. A renamed set or object leaves its grant in force: check the name against the ' +
              "'[security] platform baseline set' lines of this boot.",
            { override: entry },
          );
        }
        if (owed) await this.declareEveryone(ctx.logger);
      });
    }

    // [ADR-0131 D3/D4] Bind the security catalog read to this engine: every
    // authorization resolution over it (`resolveUserAuthzGrants`, core) reads
    // positions, the sets they name and the set bodies through this reader.
    // An engine with no reader bound resolves an empty catalog — no position
    // distributes a set and no set grants — so a failure here is said at once.
    try {
      bindSecurityCatalogReader(ql, createSecurityCatalogReader({ registry: (ql as any).registry, metadata: metadata as any, logger: ctx.logger }));
    } catch (e) {
      ctx.logger.warn(
        '[security] the security catalog read was NOT bound to the ObjectQL engine: '
          + `${(e as Error).message} Every permission set and every position-bound set resolves to nothing `
          + 'until the engine exposes its registry and the metadata service is registered.',
      );
    }

    // [ADR-0131 D3, ADR-0066 D1] The curated capabilities are declared metadata
    // of THIS plugin too, by the same item seam and for the same reason: the
    // manifest's package door refuses a built-in name, and the curated names
    // are the built-in capability names (`builtin-capabilities.ts`). Sourced
    // from `PLATFORM_CAPABILITIES`, the list the curated seeding pass reads;
    // nothing here writes a `sys_capability` row.
    if (registerBuiltinCapabilities((ql as { registry?: unknown }).registry, SECURITY_PLUGIN_ID) === 0) {
      ctx.logger.warn(
        '[security] the curated platform capabilities were NOT declared as capability metadata: the ObjectQL '
          + 'engine exposes no registry that can register them. Their sys_capability rows still seed and no grant '
          + 'changes, but the security catalog read and GET /api/v1/meta/capability will not list them.',
      );
    }

    // [#18682] Answer the engine's create/update gate question for `validate()`.
    //
    // `validate()` runs no middleware for its target object, so without this the
    // dry run would answer for callers the write path refuses. Same evaluator
    // and same permission sets the CRUD gate itself uses — ⛔ not a second
    // decision about who may write.
    //
    // The PAYLOAD is passed straight through, because the write decision is not
    // object-level: the middleware's field-level write gate (step 2.5 below)
    // refuses a caller who holds the CRUD grant but may not edit a field the
    // payload names, before any rule runs. A probe that dropped the payload
    // would answer the preview for exactly that caller.
    //
    // Fails CLOSED: any resolution error denies, and the engine treats a denial
    // as "resolve nothing", which makes a traversing rule refuse in preview.
    if (typeof (ql as any).registerWriteGateProbe === 'function') {
      (ql as any).registerWriteGateProbe(
        (object: string, operation: 'insert' | 'update', context: any, data: unknown): Promise<boolean> =>
          this.canWriteObject(object, operation, context, data),
      );
    } else {
      // Absence must be loud. This engine takes middleware — so its write path
      // IS gated — but exposes no seam for the preview to ask the same
      // question, which means `validate()` there answers a traversing rule for
      // callers the write path would refuse. Functional degradation, not
      // durability: the deployment is visibly older than this plugin, and the
      // remedy is the version bump.
      ctx.logger.warn(
        '[security] this ObjectQL exposes no write-gate seam (registerWriteGateProbe), so the '
        + 'write PREVIEW (validate() / the dryRun import) cannot ask whether the caller could '
        + 'perform the write. A validation rule that reads through a reference field will be '
        + 'answered there for callers the real write path refuses. Upgrade @objectstack/objectql '
        + 'to a version that offers the seam.',
      );
    }

    // [#25062] Hand the engine the Layer 0 tenant write wall's verdict PER ROW,
    // so the write preview answers a row's organization as the write does: a
    // value the wall admits is not reported dropped where the write stores it,
    // and a value it refuses is answered `PERMISSION_DENIED`, not valid. The
    // probe above answers a caller class and is not this question; see
    // {@link writeWallVerdict}, which answers from the method step 3.7 calls.
    //
    // [#44848] The same seam carries the field-write check's verdict on the
    // rows as the caller sent them ({@link fieldWriteVerdict}), first, as step
    // 2.5 runs before step 3.7: a row that names a field its writer may not
    // write is refused in the preview as the write refuses it.
    if (typeof (ql as any).registerWriteWallVerdict === 'function') {
      (ql as any).registerWriteWallVerdict(
        async (
          object: string,
          operation: 'insert' | 'update',
          context: any,
          rows: readonly Record<string, unknown>[],
          submitted?: readonly Record<string, unknown>[],
        ): Promise<WriteWallRowVerdict[] | null> => {
          const fields = submitted ? await this.fieldWriteVerdict(ctx, ql, object, operation, context, submitted) : null;
          // [#46272] …then the company a row names, as step 3.5 judges it.
          const companies = submitted ? await companyNamingVerdict(this.companyNamingHost(), ctx, object, operation, context, submitted) : null;
          const wall = await this.writeWallVerdict(object, operation, context, rows);
          return fields || companies
            ? rows.map((_, i) => fields?.[i] ?? companies?.[i] ?? wall?.[i] ?? { admitted: true, judgesOrganization: false })
            : wall;
        },
      );
    } else {
      // Absence must be loud, for the probe's reason: the write is walled
      // here and its preview cannot ask the wall.
      ctx.logger.warn(
        '[security] this ObjectQL exposes no write-wall verdict seam (registerWriteWallVerdict), so '
        + 'the write PREVIEW (validate() / the dryRun import) cannot ask the Layer 0 tenant wall about '
        + 'a row: it reports a caller-supplied organization_id as dropped where the write stores it, '
        + 'and answers valid where the write refuses it. Upgrade @objectstack/objectql to a version '
        + 'that offers the seam.',
      );
    }

    // [#18783] Hand the engine the subject's EFFECTIVE object permissions, so
    // `current_user.can(object, verb)` in an option's `visibleWhen` is answered
    // on the write path instead of failing open. The same method the
    // registered `security` literal exposes as `getEffectiveObjectPermissions`
    // (below) — one map, one producer. The engine asks it at most once per
    // write, and only for a write that picks an option whose predicate calls
    // `can`; a throw fails that write CLOSED there.
    if (typeof (ql as any).registerEffectiveObjectPermissionsResolver === 'function') {
      (ql as any).registerEffectiveObjectPermissionsResolver(
        (context: unknown, options?: { readonly grantsOnly?: boolean }): Promise<Readonly<Record<string, EffectiveObjectPermission>>> =>
          this.getEffectiveObjectPermissions(context, options),
      );
    } else {
      // Absence must be loud, and it is functional, not durability: the engine
      // is older than this plugin, so an option gated on `current_user.can(…)`
      // stays unevaluable there (admitted, one warn per write) exactly as it
      // was before the seam existed. The remedy is the version bump.
      ctx.logger.warn(
        '[security] this ObjectQL exposes no effective-permission seam '
        + '(registerEffectiveObjectPermissionsResolver), so an option visibleWhen that calls '
        + 'current_user.can(object, verb) cannot be answered on the write path and is admitted '
        + 'unenforced. Upgrade @objectstack/objectql to a version that offers the seam.',
      );
    }

    // [#11968] Bind the invalidation epoch to the ENGINE's seam when the wired
    // engine exposes one. Resolved here, once, rather than probed per request:
    // the plugin DI graph is static after start, and a per-request probe would
    // let the memo key on one counter and the invalidation land on another.
    this.epoch = resolveWriteEpochSource(ql);
    this.rlsCompiler.setLogger?.(ctx.logger);
    // [C2 / ADR-0095] Late-bound resolver for the optional `sharing` service.
    this.resolveKernelService = (name: string) => {
      try { return ctx.getService(name); } catch { return undefined; }
    };

    // [#26596, #26698] Invalidate the metadata-derived caches when metadata
    // changes at runtime (Studio / AI authoring / package publish / artifact
    // reload), on every node of a cluster. Which signals carry a change, and
    // why those, is `metadata-change-invalidation.ts`'s header.
    this.metadataChangeUnsubscribes = subscribeMetadataChangeInvalidation(ctx, () =>
      this.invalidateMetadataDerivedCaches(),
    );

    // Resolve the tenancy POSTURE once at start time (the plugin DI graph is
    // static after start); Layer 0 and `collectRLSPolicies` consult it on every
    // request.
    //
    // ADR-0093 D4 / ADR-0105 D1 — prefer the `tenancy` service, the single
    // source of truth for which of `single` | `group` | `isolated` is in force
    // (a requested-but-unenforceable wall already resolves to `single` there).
    // Fall back to probing `org-scoping` directly when the tenancy service
    // isn't wired (e.g. an embedding without plugin-auth): its presence means
    // the historical `isolated` posture, preserving prior behavior exactly.
    try {
      const tenancy = ctx.getService<{ posture?: TenancyPosture; isolationActive?: boolean }>('tenancy');
      this.tenancyPosture =
        normalizeTenancyPosture(tenancy?.posture) ?? (tenancy?.isolationActive ? 'isolated' : 'single');
    } catch {
      try {
        this.tenancyPosture = ctx.getService('org-scoping') ? 'isolated' : 'single';
      } catch {
        this.tenancyPosture = 'single';
      }
    }
    // [ADR-0105 / #3623] Hand the engine a posture accessor, so its
    // driver-level tenant scoping follows the posture this layer enforces.
    try {
      const engineSvc = ctx.getService<{ setTenancyPostureProvider?: (p: () => string | undefined) => void }>('objectql');
      engineSvc?.setTenancyPostureProvider?.(() => this.tenancyPosture);
    } catch {
      /* engine absent — nothing to hand it to */
    }
    // [ADR-0131 D5] The host's accepted package defaults are read only under a
    // wall; declared under `single` they are refused here, the first moment the
    // posture is known, rather than left looking enforced.
    refuseAcceptedDefaultsWithoutWall(this.tenancyPosture, this.acceptedDefaultPermissionSets);
    // [ADR-0015 §10] Under a walled posture every external object states its
    // organization scope; one stating none is refused BY NAME when the boot
    // completes. Judged at `kernel:ready` — every plugin has registered its
    // objects by then, while here the registry is still filling (the moment the
    // identity objects are judged above, for the same reason) — and the
    // refusal fails `bootstrap()` on both kernels. A context without hooks
    // judges now, over what is registered. The `single` posture reads nothing.
    const refuseUndeclaredExternalObjects = () =>
      refuseUndeclaredExternalObjectScope(this.tenancyPosture, registeredObjectsOf(this.ql));
    if (typeof (ctx as any).hook === 'function') (ctx as any).hook('kernel:ready', refuseUndeclaredExternalObjects);
    else refuseUndeclaredExternalObjects();
    // [ADR-0105 D11] Optional app/plugin membership resolver for the §7.3.1
    // `IN (current_user.<key>)` sets. Absent is the norm — probe once.
    try {
      this.rlsMembershipResolver =
        ctx.getService<IRlsMembershipResolver>(RLS_MEMBERSHIP_RESOLVER_SERVICE) ?? null;
    } catch {
      this.rlsMembershipResolver = null;
    }
    if (this.rlsMembershipResolver) {
      ctx.logger.info('[security] rls-membership-resolver registered', {
        keys: this.rlsMembershipResolver.keys,
      });
      // [#25234 ruling A] One namespace: a key the resolver owns that an object
      // also declares (`membershipKeys`) resolves from neither source. Said at
      // boot, naming both owners, for the objects registered by now; a request
      // that meets a collision registered later says it again.
      for (const { key, objects } of resolverCollisionsOf(this.ql, this.rlsMembershipResolver)) {
        ctx.logger.error(resolverCollisionMessage(key, objects));
      }
    }

    if (this.orgScopingEnabled) {
      ctx.logger.info(
        `[security] tenancy posture '${this.tenancyPosture}' — the Layer 0 organization wall is ACTIVE ` +
          '(organization_id = active organization)',
      );
      // [#12699] Surface the deployment's grant-shaping declaration at arming
      // time: it is a security-relevant deployment fact, and this is also the
      // boot-time seam where a junk declaration gets its warn-once (the
      // accessor validates as a side effect), instead of surfacing on the
      // first request. [ADR-0131 D7] The platform-global list is announced by
      // the engine, which plans the columns from it — not here.
      const entitlement = this.deploymentOrgScopingEntitlement();
      if (entitlement.suppressUnboundedOrgAdminGrant) {
        ctx.logger.info(
          '[security] deployment suppresses the unbounded organization_admin auto-grant — ' +
            'membership-driven grants hand out organization_admin_no_bypass under this walled posture',
        );
      }
    } else {
      ctx.logger.info(
        "[security] tenancy posture 'single' — Layer 0 is inert; the platform's own tenant-scoped RLS policies are stripped (app-authored ones are retained and fail closed, ADR-0105 D3)",
      );
    }

    // [ADR-0131 D3/D4] The one source `resolvePermissionSets` asks: the
    // security catalog's definition of each name (`securityCatalogReaderOf`,
    // the reader `bindSecurityCatalogReader` attached to this engine in
    // `start()`) — the environment registry, where every package manifest's
    // sets and every environment-authored set hydrated from `sys_metadata`
    // live. It is the same read the authorization resolver takes a set's body
    // from, so enforcement and resolution read one source.
    //
    // ⛔ No `sys_permission_set` row is read. A set that exists only as a row
    // (an organization's Setup-authored set under a wall, a row whose
    // definition was never saved) has no registry home, and the resolver
    // already grants nothing through it (#15196 Q3 = A); a row fallback here
    // would grant its object map anyway — a second source the cutover retires
    // (#22601 → B).
    //
    // ⛔ No `catch` either. A catalog read that did not happen throws the
    // reader's own `AuthzStoreUnavailableError`, and `resolvePermissionSets`
    // catches it one frame up: the unresolved sets grant nothing (fail closed)
    // and the failure is named in its warn (#2565). Swallowing it here would
    // report "no such set" for a read that never answered.
    //
    // Whether a set is switched off is not this loader's question: the names
    // it is asked for arrive already judged by the resolver's ledger read.
    //
    // [ADR-0150 D3] Each request is resolved by the catalog's one rule
    // (`resolvePermissionScoped`): at the holder its address names when the
    // context carried one, else with no caller. One definition per HOLDER is
    // answered, so two packages' sets of one name are both granted when both
    // were; a name two holders answer with no address is refused, said once,
    // and grants nothing — never the first of the two.
    this.catalogSetLoader = async (requests) => {
      const catalog = securityCatalogReaderOf(ql);
      if (!catalog) return [];
      const out: PermissionSet[] = [];
      const taken = new Set<string>();
      for (const request of requests) {
        const answer = await resolveCatalogReference(
          catalog,
          'permission',
          request.name,
          request.packageId ? { packageId: request.packageId } : undefined,
        );
        if (answer.status === 'refused') {
          const said = `${request.name}\u0000${answer.candidates.join(',')}`;
          if (!this.refusedSetRequestsSaid.has(said)) {
            this.refusedSetRequestsSaid.add(said);
            this.logger?.warn?.(
              `[security] permission set "${request.name}" grants nothing: ${answer.message}`,
              { permissionSet: request.name, candidates: [...answer.candidates], reason: answer.reason },
            );
          }
          continue;
        }
        if (answer.status !== 'resolved') continue;
        const holder = `${answer.entry.packageId ?? ''}\u0000${answer.entry.name}`;
        if (taken.has(holder)) continue;
        taken.add(holder);
        out.push(answer.entry.definition as unknown as PermissionSet);
      }
      return out;
    };
    // [#39224] The names every human request asks the catalog about, asked once at `kernel:ready` (`warmPermissionSetLookups`).
    if (typeof (ctx as any).hook === 'function') (ctx as any).hook('kernel:ready', () => warmPermissionSetLookups(this.dbLoaderForContext(undefined), this.baselinePermissionSets, ctx.logger));

    // [ADR-0090 D12] Delegated-admin gate shares the SAME permission-set
    // resolution as the CRUD middleware, so a delegate's authority and their
    // ordinary grants can never drift. (`ql` is guaranteed non-null here —
    // start() bailed out above without a middleware-capable engine.) Its
    // caller-context read of an addressed row is THIS operation's pre-image
    // read ({@link getCallerPreImage}), so the gate and the write gates after
    // it read the row once between them.
    this.delegatedAdminGate = new DelegatedAdminGate({
      ql,
      resolveSets: (context: any) => this.resolvePermissionSetsForContext(context),
      readAsCaller: (opCtx: any, id: string | number) => this.getCallerPreImage(opCtx, id),
      logger: ctx.logger,
    });

    // [ADR-0105 D8] Scoped-invitation placement. Registered HERE because the
    // authority it enforces is this plugin's: issuance dry-runs the very same
    // DelegatedAdminGate above against the `sys_user_position` rows the
    // acceptance would write, so an invitation can never place what its issuer
    // could not have assigned directly. plugin-auth consumes the service and
    // REFUSES placement intent when it is missing — no gate, no placement.
    ctx.registerService(
      INVITATION_PLACEMENT_SERVICE,
      createInvitationPlacementService({
        ql,
        gate: this.delegatedAdminGate,
        logger: ctx.logger,
      }),
    );

    // ADR-0021 D-C — expose the per-request READ scope as a reusable service.
    // The analytics raw-SQL path (which bypasses this engine middleware)
    // auto-bridges to `getService('security').getReadFilter(object, context)`
    // to enforce tenant/RLS on every base + joined object. We register the
    // service only once the metadata/ql/dbLoader handles are wired (above), so
    // a degraded start never exposes a half-initialised resolver.
    // [#25223 cut 11] The registration moved to `security-plugin-security-service.ts` (see `SecurityServiceHost`).
    {
      const readDelegatedAdminGate = () => this.delegatedAdminGate;
      const readLogger = () => this.logger;
      const readPermissionEvaluator = () => this.permissionEvaluator;
      const readQl = () => this.ql;
      const readTenancyPosture = () => this.tenancyPosture;
      const readEpoch = () => this.epoch;
      const host: Pick<SecurityServiceHost, 'companyDepth' | 'acceptedDefaultPermissionSets' | 'baselinePermissionSets' | 'bootstrapPermissionSets' | 'canExport' | 'canReadEveryRecord' | 'canReadObject' | 'canWriteObject' | 'checkAuthoredRowWrite' | 'checkControlledByParentWrite' | 'declareEveryone' | 'delegatedAdminGate' | 'describeAccessOverview' | 'describeCompanyCoverage' | 'describeObjectAccess' | 'describeEffectiveAccess' | 'describePermissionSetUsage' | 'describePositionGrants' | 'describePositionObjectAccess' | 'epoch' | 'explainAccessForCaller' | 'explainOperationsForCaller' | 'getAuthoredRowWriteFilter' | 'getEffectiveObjectPermissions' | 'getMetadataReadableFields' | 'getMetadataReadableWithheldFields' | 'getObjectSecurityMeta' | 'getQueryableFields' | 'getReadFilter' | 'getReadableFields' | 'getRecordFieldAccess' | 'getRecordReadBasis' | 'getWritableFields' | 'logger' | 'ownershipFloorAlternates' | 'permissionEvaluator' | 'platformBaselineSets' | 'ql' | 'resolvePermissionSetsForContext' | 'tenancyPosture'> = {
        companyDepth: this.companyDepth,
        acceptedDefaultPermissionSets: this.acceptedDefaultPermissionSets,
        baselinePermissionSets: this.baselinePermissionSets,
        bootstrapPermissionSets: this.bootstrapPermissionSets,
        canExport: (...a) => this.canExport(...a),
        canReadEveryRecord: (...a) => this.canReadEveryRecord(...a),
        canReadObject: (...a) => this.canReadObject(...a),
        canWriteObject: (...a) => this.canWriteObject(...a),
        checkAuthoredRowWrite: (...a) => this.checkAuthoredRowWrite(...a),
        checkControlledByParentWrite: (...a) => this.checkControlledByParentWrite(...a),
        declareEveryone: (...a) => this.declareEveryone(...a),
        get delegatedAdminGate() { return readDelegatedAdminGate(); },
        describeEffectiveAccess: (...a) => this.describeEffectiveAccess(...a),
        describeCompanyCoverage: (...a) => this.describeCompanyCoverage(...a),
        describePositionGrants: (...a) => this.describePositionGrants(...a),
        describeAccessOverview: (...a) => this.describeAccessOverview(...a),
        describeObjectAccess: (...a) => this.describeObjectAccess(...a),
        describePositionObjectAccess: (...a) => this.describePositionObjectAccess(...a),
        describePermissionSetUsage: (...a) => this.describePermissionSetUsage(...a),
        get epoch() { return readEpoch(); },
        explainAccessForCaller: (...a) => this.explainAccessForCaller(...a),
        explainOperationsForCaller: (...a) => this.explainOperationsForCaller(...a),
        getAuthoredRowWriteFilter: (...a) => this.getAuthoredRowWriteFilter(...a),
        getEffectiveObjectPermissions: (...a) => this.getEffectiveObjectPermissions(...a),
        getMetadataReadableFields: (...a) => this.getMetadataReadableFields(...a),
        getMetadataReadableWithheldFields: (...a) => this.getMetadataReadableWithheldFields(...a),
        getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
        getQueryableFields: (...a) => this.getQueryableFields(...a),
        getReadFilter: (...a) => this.getReadFilter(...a),
        getReadableFields: (...a) => this.getReadableFields(...a),
        getRecordFieldAccess: (...a) => this.getRecordFieldAccess(...a),
        getRecordReadBasis: (...a) => this.getRecordReadBasis(...a),
        getWritableFields: (...a) => this.getWritableFields(...a),
        get logger() { return readLogger(); },
        ownershipFloorAlternates: this.ownershipFloorAlternates,
        get permissionEvaluator() { return readPermissionEvaluator(); },
        platformBaselineSets: this.platformBaselineSets,
        get ql() { return readQl(); },
        resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
        get tenancyPosture() { return readTenancyPosture(); },
      };
      registerSecurityService.call(host, ctx, ql, metadata);
    }

    // Register security middleware
    // [#25223 cut 12] The middleware registration moved to `security-plugin-authz-middleware.ts` (see `AuthzMiddlewareHost`).
    {
      const readDelegatedAdminGate = () => this.delegatedAdminGate;
      const readEpoch = () => this.epoch;
      const readFieldMasker = () => this.fieldMasker;
      const readLogger = () => this.logger;
      const readPermissionEvaluator = () => this.permissionEvaluator;
      const readQl = () => this.ql;
      const readResolveKernelService = () => this.resolveKernelService;
      const readTenancyPosture = () => this.tenancyPosture;
      const host: Pick<AuthzMiddlewareHost, 'companyDepth' | 'addressedByIdWriteId' | 'addressedPredicateWrite' | 'assertControlledByParentWrite' | 'callerCannotReadAddressedRow' | 'collectRLSPolicies' | 'composeWriteTenantWall' | 'computeControlledByParentFilter' | 'computeForbiddenFieldWrites' | 'computeLayeredRlsFilter' | 'computePartialMaskRules' | 'computeQueryGuardFieldPerms' | 'computeRlsFilter' | 'computeTenantLayer0Only' | 'computeWriteCheckFilter' | 'controlledByParentReadFilter' | 'delegatedAdminGate' | 'delegatorOwnWriteFloorOptions' | 'detailWithheldFromWriter' | 'engineOperationScope' | 'epoch' | 'extractSingleId' | 'fieldMasker' | 'getCallerPreImage' | 'getObjectFieldNames' | 'getObjectSecurityMeta' | 'heldToADetailCompany' | 'isRecordRowWritable' | 'logger' | 'maskOperationResult' | 'ownershipQueues' | 'pendingApproverUngrantedRead' | 'permissionEvaluator' | 'ql' | 'raiseWriteWallRefusal' | 'readableRowsScopeForPredicateWrite' | 'refusalOfUnreadableRow' | 'resolveCallerPosture' | 'resolveHopWithheldFields' | 'resolveKernelService' | 'resolveOperationPrincipals' | 'resolvePermissionSetsForContext' | 'resolvePreImageFloorDrop' | 'resolveSharingWriteVerdict' | 'resolveVettedDelegator' | 'resolveWriteScopeForSharing' | 'writeCheckFieldOptions' | 'tenancyPosture'> = {
        companyDepth: this.companyDepth,
        addressedByIdWriteId: (...a) => this.addressedByIdWriteId(...a),
        addressedPredicateWrite: (...a) => this.addressedPredicateWrite(...a),
        assertControlledByParentWrite: (...a) => this.assertControlledByParentWrite(...a),
        callerCannotReadAddressedRow: (...a) => this.callerCannotReadAddressedRow(...a),
        collectRLSPolicies: (...a) => this.collectRLSPolicies(...a),
        composeWriteTenantWall: (...a) => this.composeWriteTenantWall(...a),
        computeControlledByParentFilter: (...a) => this.computeControlledByParentFilter(...a),
        computeForbiddenFieldWrites: (...a) => this.computeForbiddenFieldWrites(...a),
        computeLayeredRlsFilter: (...a) => this.computeLayeredRlsFilter(...a),
        computeTenantLayer0Only: (...a) => this.computeTenantLayer0Only(...a),
        computePartialMaskRules: (...a) => this.computePartialMaskRules(...a),
        computeQueryGuardFieldPerms: (...a) => this.computeQueryGuardFieldPerms(...a),
        computeRlsFilter: (...a) => this.computeRlsFilter(...a),
        computeWriteCheckFilter: (...a) => this.computeWriteCheckFilter(...a),
        controlledByParentReadFilter: (...a) => this.controlledByParentReadFilter(...a),
        detailWithheldFromWriter: (...a) => this.detailWithheldFromWriter(...a),
        heldToADetailCompany: (...a) => this.heldToADetailCompany(...a),
        get delegatedAdminGate() { return readDelegatedAdminGate(); },
        delegatorOwnWriteFloorOptions: (...a) => this.delegatorOwnWriteFloorOptions(...a),
        engineOperationScope: this.engineOperationScope,
        get epoch() { return readEpoch(); },
        extractSingleId: (...a) => this.extractSingleId(...a),
        get fieldMasker() { return readFieldMasker(); },
        getCallerPreImage: (...a) => this.getCallerPreImage(...a),
        getObjectFieldNames: (...a) => this.getObjectFieldNames(...a),
        getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
        isRecordRowWritable: (...a) => this.isRecordRowWritable(...a),
        get logger() { return readLogger(); },
        maskOperationResult: (...a) => this.maskOperationResult(...a),
        ownershipQueues: (...a) => this.ownershipQueues(...a),
        pendingApproverUngrantedRead: (...a) => this.pendingApproverUngrantedRead(...a),
        get permissionEvaluator() { return readPermissionEvaluator(); },
        get ql() { return readQl(); },
        raiseWriteWallRefusal: (...a) => this.raiseWriteWallRefusal(...a),
        readableRowsScopeForPredicateWrite: (...a) => this.readableRowsScopeForPredicateWrite(...a),
        refusalOfUnreadableRow: (...a) => this.refusalOfUnreadableRow(...a),
        resolveCallerPosture: (...a) => this.resolveCallerPosture(...a),
        resolveOperationPrincipals: (...a) => this.resolveOperationPrincipals(...a),
        resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
        resolveHopWithheldFields: (...a) => this.resolveHopWithheldFields(...a),
        get resolveKernelService() { return readResolveKernelService(); },
        resolvePreImageFloorDrop: (...a) => this.resolvePreImageFloorDrop(...a),
        resolveSharingWriteVerdict: (...a) => this.resolveSharingWriteVerdict(...a),
        resolveVettedDelegator: (...a) => this.resolveVettedDelegator(...a),
        resolveWriteScopeForSharing: (...a) => this.resolveWriteScopeForSharing(...a),
        get tenancyPosture() { return readTenancyPosture(); },
        writeCheckFieldOptions: (...a) => this.writeCheckFieldOptions(...a),
      };
      this.authzMiddleware = registerAuthzMiddleware.call(host, ctx, ql, metadata);
    }

    ctx.logger.info('Security middleware registered on ObjectQL engine');

    // [#25223 cut 13] The registrations that follow the security middleware moved to `security-plugin-start-hooks.ts` (see `StartHooksHost`).
    {
      const readClaimTargetAdminUserId = () => this.claimTargetAdminUserId;
      const writeClaimTargetAdminUserId = (v: SecurityPlugin['claimTargetAdminUserId']) => { this.claimTargetAdminUserId = v; };
      const readMetadata = () => this.metadata;
      const readTenancyPosture = () => this.tenancyPosture;
      const readPermissionEvaluator = () => this.permissionEvaluator;
      const host: StartHooksHost = {
        bootstrapPermissionSets: this.bootstrapPermissionSets,
        get claimTargetAdminUserId() { return readClaimTargetAdminUserId(); },
        set claimTargetAdminUserId(v) { writeClaimTargetAdminUserId(v); },
        declareEveryone: (...a) => this.declareEveryone(...a),
        deploymentAcceptance: (...a) => this.deploymentAcceptance(...a),
        deploymentOrgScopingEntitlement: (...a) => this.deploymentOrgScopingEntitlement(...a),
        get metadata() { return readMetadata(); },
        get tenancyPosture() { return readTenancyPosture(); },
        get permissionEvaluator() { return readPermissionEvaluator(); },
        collectRLSPolicies: (...a) => this.collectRLSPolicies(...a),
        getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
        resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
        resolveSharingReadFilter: (...a) => this.resolveSharingReadFilter(...a),
      };
      registerStartHooks.call(host, ctx, ql);
    }

    // Per-organization seed DATA replay on `sys_organization` insert (business
    // records) lives in `@objectstack/organizations`. Install that plugin for
    // multi-tenant deployments. The RBAC catalog needs no such replay: this
    // plugin writes no catalog row, and every organization reads the same
    // registry (ADR-0131 D3).
  }

  /**
   * [ADR-0090 D5/D7, ADR-0131 D3, #22801 → A] Declare the `everyone` anchor's
   * definition: the deployment's baseline (minus any set with high-privilege
   * bits) plus every package default a `manage_metadata` holder accepted, as
   * the derivation reads them (`readAcceptedEveryoneSets`). This plugin is the
   * definition's only declarer, and no caller writes it: an acceptance changes
   * the derivation's input, and this re-declares the result.
   *
   * Never silent. A withheld acceptance is reported with its reason — at
   * `error` when the set now carries a bit the anchor forbids, since the record
   * then says "accepted" while nothing is granted — and a derivation that
   * could not read the record keeps the baseline alone and says so at `error`.
   * The grants caches retire on the metadata epoch, as for any declaration.
   */
  private declareEveryone(logger: PluginContext['logger']): Promise<void> {
    // [#25223 cut 10] The body moved to `security-plugin-everyone-anchor.ts` (see `EveryoneAnchorHost`).
    const readEpoch = () => this.epoch;
    const readMetadata = () => this.metadata;
    const readQl = () => this.ql;
    const host: Pick<EveryoneAnchorHost, 'deploymentAcceptance' | 'epoch' | 'everyoneBaseline' | 'metadata' | 'ql'> = {
      deploymentAcceptance: (...a) => this.deploymentAcceptance(...a),
      get epoch() { return readEpoch(); },
      everyoneBaseline: (...a) => this.everyoneBaseline(...a),
      get metadata() { return readMetadata(); },
      get ql() { return readQl(); },
    };
    return declareEveryone.call(host, logger);
  }

  /**
   * [ADR-0090 D5] The deployment's baseline as `everyone` names it: the
   * declared baseline minus every shipped set carrying a high-privilege bit,
   * judged against `context` — the stack's declared capabilities. Pure: the
   * one derivation {@link declareBuiltinPositions} and {@link declareEveryone}
   * share. `onWithheld` hears each set it leaves out.
   */
  private everyoneBaseline(
    context: AnchorBindingContext | undefined,
    onWithheld?: (set: string, offending: string) => void,
    adjusted?: AdjustedBaselineBodies,
  ): string[] {
    return this.baselinePermissionSets.filter((name) => {
      // [ADR-0168 D3.3] A platform body first (never adjustable); else the
      // composed body of a set its app pair adjusted (`null`: unreadable).
      const boot = this.bootstrapPermissionSets.find((p) => p.name === name) ?? this.platformBaselineSets.body(name)
        ?? adjusted?.get(name);
      const offending = boot === null
        ? 'an adjustment the security catalog could not read (ADR-0168 D4.7)'
        : boot ? describeHighPrivilegeBits(boot, context) : null;
      if (offending) onWithheld?.(name, offending);
      return !offending;
    });
  }

  /**
   * [ADR-0131 D2, ADR-0090 D5] Declare the six built-in positions, with
   * `everyone` naming the deployment's baseline, to the engine registry — from
   * `init()`, the kernel contract's declaration phase.
   *
   * They are metadata of THIS plugin, as its permission sets are, and their one
   * home: no boot step writes a `sys_position` row for them. Not through the
   * manifest registration: a manifest `positions` key reaches no registry (see
   * `builtin-positions.ts`), so they go to the engine registry by its own seam,
   * under this plugin's package id. Registry writes only — nothing here reads or
   * writes the database.
   *
   * Why `init()`: a boot that composes this plugin for its declarations only
   * runs `init()` and no `start()` and no hook — `os migrate
   * organization-ownership --apply` resolves position bindings against this
   * catalog, and declared from `start()` and `kernel:ready` neither the
   * built-ins nor the baseline reached it.
   *
   * The baseline here is the fail-closed reading: no declared-capability
   * context, because the stack's declarations are still arriving while plugins
   * initialize, and a verdict read off a still-filling registry is one the boot
   * can contradict. With no context a token is never excused, so this list is
   * never wider than the one {@link declareEveryone} derives at `kernel:ready`,
   * which replaces it on a started kernel and adds the accepted package
   * defaults (a database read, which stays there). Nothing is reported here:
   * {@link declareEveryone} reports what it withholds.
   */
  private declareBuiltinPositions(ctx: PluginContext): void {
    // [#25223 cut 10] The body moved to `security-plugin-everyone-anchor.ts` (see `EveryoneAnchorHost`).
    const host: Pick<EveryoneAnchorHost, 'everyoneBaseline'> = {
      everyoneBaseline: (...a) => this.everyoneBaseline(...a),
    };
    declareBuiltinPositions.call(host, ctx);
  }

  /**
   * [#26596, #26698] Drop every cache derived from an object's declaration —
   * the one body every metadata-change signal runs
   * (`subscribeMetadataChangeInvalidation`). Each cache refills from the
   * engine registry on its next miss.
   */
  private invalidateMetadataDerivedCaches(): void {
    this.fieldNamesCache.clear();
    this.datetimeFieldNamesCache.clear();
    this.numberComparandFieldsCache.clear();
    this.tenancyDisabledCache.clear();
    this.cbpRelCache.clear();
    this.objectSecurityMetaCache.clear();
    // [#10757] A permission set can be DECLARED in metadata, so a metadata
    // change is a permission change even when no row was written. Retiring
    // the per-context memo here keeps it on the same invalidation footing
    // as every other metadata-derived cache above, rather than being the
    // one that survives a Studio edit.
    //
    // [#11968] This bump stays here whichever side owns the epoch: it is
    // precisely the invalidation the ENGINE seam cannot see, because no row
    // is written. The engine covers writes; this covers declarations.
    this.epoch.bump('metadata');
  }

  async destroy(): Promise<void> {
    for (const unsubscribe of this.metadataChangeUnsubscribes.splice(0)) unsubscribe();
    unregisterGrantPermissionSetNameHooks(this.ql);
    unregisterPackagelessGrantSetNameHooks(this.ql);
    unregisterPermissionSetPackageStamp(this.ql);
    // An operation still in the chain keeps reading `true`: the storage goes when
    // the last one settles.
    this.engineOperationScope.release();
  }

  /**
   * ADR-0021 D-C — resolve the per-request READ scope (tenant + RLS predicate)
   * for one object as a canonical `FilterCondition`, WITHOUT touching the
   * ObjectQL engine. This is the seam the analytics raw-SQL path bridges to so
   * it enforces the SAME row scoping the engine middleware applies on `find`.
   *
   * Returns:
   *   - `undefined` → no scope applies (a system context). [#21908] A context
   *     with no userId/positions/permissions is not this case: ADR-0096 D5
   *     strict mode answers it the `RLS_DENY_FILTER` sentinel below.
   *   - a `FilterCondition` → AND it into the object's scan (the join's `ON`/
   *     `WHERE` for analytics; the where clause for a plain find).
   *   - the `RLS_DENY_FILTER` sentinel → policies applied but none compiled, or
   *     resolution failed — fail-closed to zero rows. NEVER returns "allow all"
   *     on error, so a degraded permission subsystem cannot leak cross-tenant
   *     rows through analytics.
   *
   * Async because permission-set resolution can hit the database; the analytics
   * service pre-resolves these per request (base + every joined object) before
   * the synchronous SQL builder runs.
   */
  /**
   * [ADR-0090 D6] Explain access for a caller. `request.userId` (explaining
   * someone else) requires the caller to hold `manage_users`, be system, be
   * the organization administrator of an organization the target is a member
   * of (D12 as amended 2026-10-17), or —
   * [D12] — hold a delegated `adminScope` whose BU subtree covers the target
   * user (an access report is itself sensitive data, but an admin who can
   * already rewire a user's grants may read why they resolve as they do).
   * The evaluation delegates to the explain engine with the SAME internals
   * the middleware uses.
   *
   * [#22792] ...and with the CALLER as the asker. Whether the explanation may
   * say a record exists is decided by the caller's read of it, never by the
   * explained user's: a caller the read door does not return the record to is
   * answered exactly as for an id no row carries. [#22851, ruling C] A caller
   * explaining ANOTHER user whose read of the record is refused (a declared
   * 4xx) is answered so too. [Ruling of record 6787890900] A caller explaining
   * itself whose read of the object is refused gets the same explanation for
   * every record id: the missing record's, with the layer that refused the
   * read as its decider (omitted when no read layer names the refusal). A
   * self-explanation is told by the request (no other user named), whatever
   * kind of principal the caller is.
   *
   * The request is the contract's `ExplainAccessRequest` itself, so the
   * method's declared type carries every member the body honours, the batch
   * form `recordIds` included, and cannot drift from the published selector.
   */
  explainAccessForCaller(
    request: ExplainAccessRequest,
    callerContext?: any,
  ): Promise<ExplainDecision> {
    return explainAccessForCaller.call(this.explainCallerHost(), request, callerContext);
  }

  /**
   * [#42434] {@link explainAccessForCaller} for several operations of one
   * object (and one record) in one call — the security service's
   * `explainOperations` (`ExplainOperationsRequest`). The caller and the
   * explained context are settled once, as fresh as the singular call settles
   * them; `answers[i]` answers `operations[i]`.
   */
  explainOperationsForCaller(
    request: ExplainOperationsRequest,
    callerContext?: any,
  ): Promise<PromiseSettledResult<ExplainDecision>[]> {
    return explainOperationsForCaller.call(
      this.explainCallerHost(),
      { ...request, operations: request.operations.map((op) => String(op)) },
      callerContext,
    );
  }

  /** The members of this plugin the explain answer reads, read live. */
  private explainCallerHost() {
    // [#25223 cut 10] The body moved to `security-plugin-explain-access.ts` (see `ExplainAccessHost`).
    const readDelegatedAdminGate = () => this.delegatedAdminGate;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const readResolveKernelService = () => this.resolveKernelService;
    const readTenancyPosture = () => this.tenancyPosture;
    const readLogger = () => this.logger;
    const host: Pick<ExplainAccessHost, 'companyDepth' | 'baselinePermissionSets' | 'canReadObject' | 'checkControlledByParentWrite' | 'collectRLSPolicies' | 'computeLayeredRlsFilter' | 'computeQueryGuardFieldPerms' | 'computeReadPartialMaskRules' | 'computeRlsFilter' | 'delegatedAdminGate' | 'foldFieldRequiredPermissions' | 'getObjectSecurityMeta' | 'logger' | 'pendingApproverUngrantedRead' | 'permissionEvaluator' | 'ql' | 'readRowById' | 'resolveHopWithheldFields' | 'resolveKernelService' | 'resolvePermissionSetsForContext' | 'resolvePreImageFloorDrop' | 'resolveSharingReadFilter' | 'resolveSharingWriteVerdict' | 'resolveWriteScopeForSharing' | 'tenancyPosture'> = {
      companyDepth: this.companyDepth,
      baselinePermissionSets: this.baselinePermissionSets,
      canReadObject: (...a) => this.canReadObject(...a),
      checkControlledByParentWrite: (...a) => this.checkControlledByParentWrite(...a),
      collectRLSPolicies: (...a) => this.collectRLSPolicies(...a),
      computeLayeredRlsFilter: (...a) => this.computeLayeredRlsFilter(...a),
      computeQueryGuardFieldPerms: (...a) => this.computeQueryGuardFieldPerms(...a),
      computeReadPartialMaskRules: (...a) => this.computeReadPartialMaskRules(...a),
      computeRlsFilter: (...a) => this.computeRlsFilter(...a),
      get delegatedAdminGate() { return readDelegatedAdminGate(); },
      foldFieldRequiredPermissions: (...a) => this.foldFieldRequiredPermissions(...a),
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      get logger() { return readLogger(); },
      get permissionEvaluator() { return readPermissionEvaluator(); },
      get ql() { return readQl(); },
      pendingApproverUngrantedRead: (...a) => this.pendingApproverUngrantedRead(...a),
      readRowById: (...a) => this.readRowById(...a),
      resolveHopWithheldFields: (...a) => this.resolveHopWithheldFields(...a),
      get resolveKernelService() { return readResolveKernelService(); },
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
      resolvePreImageFloorDrop: (...a) => this.resolvePreImageFloorDrop(...a),
      resolveSharingReadFilter: (...a) => this.resolveSharingReadFilter(...a),
      resolveSharingWriteVerdict: (...a) => this.resolveSharingWriteVerdict(...a),
      resolveWriteScopeForSharing: (...a) => this.resolveWriteScopeForSharing(...a),
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return host;
  }

  /**
   * [ADR-0090 D6/D12] `ISecurityService.describeEffectiveAccess` — `userId`'s
   * effective permission sets in the caller's organization, each with every
   * origin it arrives through (default binding, held position, direct grant,
   * or a name derived from the user's standing). Gated by explain's caller
   * gate; an id no user has is refused exactly as one the caller may not
   * manage, for every caller, which is where it departs from explain's `404`.
   * The spec member's docblock is the contract.
   */
  describeEffectiveAccess(userId: string, callerContext?: any): Promise<EffectiveAccess> {
    // The body lives in `security-plugin-effective-access.ts` (see `EffectiveAccessHost`).
    const readDelegatedAdminGate = () => this.delegatedAdminGate;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: EffectiveAccessHost = {
      baselinePermissionSets: this.baselinePermissionSets,
      get delegatedAdminGate() { return readDelegatedAdminGate(); },
      get permissionEvaluator() { return readPermissionEvaluator(); },
      get ql() { return readQl(); },
      get tenancyPosture() { return readTenancyPosture(); },
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
    };
    return describeEffectiveAccess.call(host, userId, callerContext);
  }

  /**
   * [ADR-0117 D6] `ISecurityService.describeCompanyCoverage`: which companies
   * the posts of the caller's organization cover, by unit and by person. The
   * spec member's docblock is the contract.
   */
  describeCompanyCoverage(request: CompanyCoverageRequest, callerContext?: any): Promise<CompanyCoverageAnswer> {
    // The body lives in `security-plugin-company-coverage.ts` (see `CompanyCoverageHost`).
    return describeCompanyCoverage.call({
      delegatedAdminGate: this.delegatedAdminGate,
      permissionEvaluator: this.permissionEvaluator,
      ql: this.ql,
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
    }, request, callerContext);
  }

  /**
   * [#4467] The OWD / record-sharing half of the read scope — plugin-sharing's
   * `buildReadFilter` for `object` under `context`, resolved through the
   * late-bound `sharing` service.
   *
   * `getReadFilter` promises "the same filter the engine middleware AND-s into
   * every find". That chain is TWO sibling middlewares: this plugin's RLS
   * injection and plugin-sharing's owner/share visibility filter. Only the RLS
   * half was ever computed here, so the analytics raw-SQL path — which bypasses
   * the engine and has no other source of scope — ran with no owner predicate at
   * all: a member could `COUNT(*)` an owner-private object they hold no share on,
   * and `GROUP BY title` read the values themselves out of rows `/data` correctly
   * refused them.
   *
   * The DEPTH the owner-match widens to (ADR-0057 D1) is stashed on the context
   * by the middleware as `__readScope` before plugin-sharing reads it; no
   * middleware runs on this path, so it is computed here from the SAME evaluator
   * call the middleware makes. Without it a caller granted `unit`/`org` read
   * depth would be scoped to `own` — safe, but a silent disagreement between
   * `/data` and `/analytics` in the other direction.
   *
   * Returns `null` when the sharing layer imposes nothing (no plugin-sharing, a
   * public object, an object with no owner field, a bypass object). THROWS on a
   * resolution failure so the caller can fail closed — a dropped sharing
   * predicate is exactly the leak this fixes.
   */
  private resolveSharingReadFilter(
    object: string,
    context: any,
    resolvedSets?: PermissionSet[],
    /**
     * [ADR-0090 D10] The depth to stamp instead of the one `resolveRecordDepth`
     * answers for `resolvedSets` — what step 2.6 stamps on a DELEGATED read,
     * where the agent leg carries the intersected depth and the delegator leg
     * its own ({@link computeDelegatedReadFilter}). Absent on every
     * non-delegated call, which resolves the depth here as before.
     */
    depth?: RecordDepth,
  ): Promise<Record<string, unknown> | null> {
    // [#25223 cut 10] The body moved to `security-plugin-sharing-verdicts.ts` (see `SharingVerdictsHost`).
    const readLogger = () => this.logger;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const readResolveKernelService = () => this.resolveKernelService;
    const host: Pick<SharingVerdictsHost, 'companyDepth' | 'collectRLSPolicies' | 'getObjectSecurityMeta' | 'logger' | 'permissionEvaluator' | 'ql' | 'resolveKernelService' | 'resolvePermissionSetsForContext'> = {
      companyDepth: this.companyDepth,
      collectRLSPolicies: (...a) => this.collectRLSPolicies(...a),
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      get logger() { return readLogger(); },
      get permissionEvaluator() { return readPermissionEvaluator(); },
      get ql() { return readQl(); },
      get resolveKernelService() { return readResolveKernelService(); },
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
    };
    return resolveSharingReadFilter.call(host, object, context, resolvedSets, depth);
  }

  /**
   * [#5386] The OWD / record-sharing half of a SINGLE-RECORD write gate — the
   * write analogue of {@link resolveSharingReadFilter}.
   *
   * plugin-sharing's own middleware gates a by-id `update` on `canEdit(object,
   * id, ctx)` (ownership widened by write DEPTH, an `edit`-level
   * `sys_record_share` grant, or the `modifyAllRecords` bypass). This resolves
   * exactly that gate through the late-bound `sharing` service, so a derived
   * check ("may this caller edit the MASTER?") answers with the same predicate a
   * direct write of the master would face, instead of a hand-rolled copy that
   * drifts.
   *
   * Returns `true` when the sharing layer imposes nothing — no plugin-sharing in
   * the deployment, a bypass/public object, an object with no owner field.
   * `canEdit` answers all of those itself. FAILS CLOSED (`false`) when the probe
   * throws: a dropped record-share gate is the leak, not the denial.
   */
  private resolveSharingCanEdit(
    object: string,
    recordId: string,
    context: any,
    resolvedSets?: PermissionSet[],
  ): Promise<boolean> {
    // [#25223 cut 10] The body moved to `security-plugin-sharing-verdicts.ts` (see `SharingVerdictsHost`).
    const readLogger = () => this.logger;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const readResolveKernelService = () => this.resolveKernelService;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: Pick<SharingVerdictsHost, 'companyDepth' | 'collectRLSPolicies' | 'getObjectSecurityMeta' | 'logger' | 'permissionEvaluator' | 'ql' | 'resolveKernelService' | 'resolvePermissionSetsForContext' | 'resolveWriteScopeForSharing' | 'tenancyPosture'> = {
      companyDepth: this.companyDepth,
      collectRLSPolicies: (...a) => this.collectRLSPolicies(...a),
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      get logger() { return readLogger(); },
      get permissionEvaluator() { return readPermissionEvaluator(); },
      get ql() { return readQl(); },
      get resolveKernelService() { return readResolveKernelService(); },
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
      resolveWriteScopeForSharing: (...a) => this.resolveWriteScopeForSharing(...a),
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return resolveSharingCanEdit.call(host, object, recordId, context, resolvedSets);
  }

  /**
   * [ADR-0057 D1] The write-DEPTH stash both sharing write probes hand the
   * service, resolved for THIS object.
   *
   * The context may still carry another object's `__writeScope` from the
   * middleware (the DETAIL's, when the caller is deriving a verdict about the
   * MASTER), and it is the probed object's own grant that widens the probed
   * object's owner-match. Always returned (even as `undefined`) so the caller
   * can write the key unconditionally and a stale value can never leak in
   * through a spread.
   *
   * Depth is a WIDENING input, so an unresolved one leaves the owner-match at
   * its narrowest (`own`) — the safe direction — and the gate still runs.
   *
   * Extracted so {@link resolveSharingCanEdit} and
   * {@link resolveSharingWriteVerdict} cannot drift on it: they are two forms of
   * one question and must feed the service the same depth.
   */
  private resolveWriteScopeForSharing(
    object: string,
    context: any,
    resolvedSets?: PermissionSet[],
  ): Promise<RecordDepth | undefined> {
    // [#25223 cut 10] The body moved to `security-plugin-sharing-verdicts.ts` (see `SharingVerdictsHost`).
    const readLogger = () => this.logger;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const host: Pick<SharingVerdictsHost, 'companyDepth' | 'getObjectSecurityMeta' | 'logger' | 'permissionEvaluator' | 'ql' | 'resolvePermissionSetsForContext'> = {
      companyDepth: this.companyDepth,
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      get logger() { return readLogger(); },
      get permissionEvaluator() { return readPermissionEvaluator(); },
      get ql() { return readQl(); },
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
    };
    return resolveWriteScopeForSharing.call(host, object, context, resolvedSets);
  }

  /**
   * [#5492 / #6428] The TRI-STATE write verdict for a single row — the form the
   * by-id write pre-image gate composes with, and the reason it does not need a
   * second implementation of ownership.
   *
   * `ISharingService` is the one authority that reads all three declared
   * write-widening mechanisms (ownership at write DEPTH, an `edit`-level
   * `sys_record_share`, the `modifyAllRecords` bypass). Asking it here — rather
   * than recomputing owner / depth / share / bypass on this side — is what keeps
   * the ADR-0111 D3 verb boundary INHERITED: `update` asks `checkEdit`, `delete`
   * asks `checkDelete`, and the fact that an `edit` share widens update but not
   * delete lives in exactly one place.
   *
   * Why the tri-state and not `canEdit()`'s boolean: that projection collapses
   * `allow` and `abstain` into one `true`, which is correct for a caller that
   * only ADDS a gate and a **measured fail-open** for one that lets the answer
   * override another authority's floor — #5492's E2 experiment turned an
   * ordinary member's cross-creator UPDATE on an `owner_id`-less object from 403
   * into 200 that way.
   *
   * Fail-closed shape:
   *  - no plugin-sharing / no tri-state method → `abstain`. Nothing has been
   *    consulted, so nothing may replace the floor; behaviour is unchanged from
   *    a deployment without the sharing plugin.
   *  - an unrecognised answer (an older two-state implementation registered
   *    under this name) → `abstain`, for the same reason.
   *  - a probe that THROWS → `deny` (logged). The service itself already denies
   *    on an unresolvable lookup (#6428); this covers the call failing outright.
   *    Both leave the floor standing, which is the non-widening direction.
   */
  private resolveSharingWriteVerdict(
    rlsOperation: string,
    object: string,
    recordId: string,
    context: any,
    resolvedSets?: PermissionSet[],
  ): Promise<SharingWriteVerdict> {
    // [#25223 cut 10] The body moved to `security-plugin-sharing-verdicts.ts` (see `SharingVerdictsHost`).
    const readLogger = () => this.logger;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const readResolveKernelService = () => this.resolveKernelService;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: Pick<SharingVerdictsHost, 'companyDepth' | 'collectRLSPolicies' | 'getObjectSecurityMeta' | 'logger' | 'permissionEvaluator' | 'ql' | 'resolveKernelService' | 'resolvePermissionSetsForContext' | 'resolveWriteScopeForSharing' | 'tenancyPosture'> = {
      companyDepth: this.companyDepth,
      collectRLSPolicies: (...a) => this.collectRLSPolicies(...a),
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      get logger() { return readLogger(); },
      get permissionEvaluator() { return readPermissionEvaluator(); },
      get ql() { return readQl(); },
      get resolveKernelService() { return readResolveKernelService(); },
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
      resolveWriteScopeForSharing: (...a) => this.resolveWriteScopeForSharing(...a),
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return resolveSharingWriteVerdict.call(host, rlsOperation, object, recordId, context, resolvedSets);
  }

  /**
   * [#5492] The by-id write pre-image gate's floor decision (step 2.7): does
   * the platform ownership floor yield to the declared write authority for
   * THIS principal, row and write class? It is the value of
   * {@link RlsFilterOptions.dropPlatformOwnershipFloor} on that path.
   *
   * One method, two readers: the gate, and `security/explain`'s record-grained
   * Layer 1 for `update` / `delete` (#19963). Explain used to compose Layer 1
   * with the floor always standing, so it answered `record.visible: false`
   * (`decidedBy: 'rls'`) on every row the caller did not CREATE, while the gate
   * dropped the floor and the by-id PATCH admitted the same row.
   *
   *  - The write authority is asked ONLY when the floor is actually in play for
   *    this (principal, object, operation): no floor, nothing to replace, and
   *    no reason to spend a sharing probe.
   *  - `allow` alone drops it; `abstain` and `deny` leave it standing
   *    ({@link resolveSharingWriteVerdict} has the reasons).
   *  - [ADR-0090 D10] The half of a caller who acts for someone (`delegated`)
   *    is deliberately EXCLUDED. The bypass predicate the verdict folds through
   *    already fails closed for a delegated context (`hasWriteBypass`: "no D10
   *    delegator intersection on this path", ADR-0111 D2), so composing here
   *    could only produce a verdict resolved against the wrong identity. That
   *    half keeps the floor its own sets carry (an OAuth ceiling carries none).
   *    [#46791] The delegator's half is asked here AS the delegator, not
   *    delegated ({@link delegatorOwnWriteFloorOptions}), so their floor comes
   *    off where it comes off their own write.
   */
  private resolvePreImageFloorDrop(
    rlsOperation: string,
    object: string,
    recordId: string,
    context: any,
    permissionSets: PermissionSet[],
    delegated: boolean,
    onVerdict?: (verdict: SharingWriteVerdict) => void,
  ): Promise<boolean> {
    // [#25223 cut 10] The body moved to `security-plugin-sharing-verdicts.ts` (see `SharingVerdictsHost`).
    const host: Pick<SharingVerdictsHost, 'collectRLSPolicies' | 'resolveSharingWriteVerdict'> = {
      collectRLSPolicies: (...a) => this.collectRLSPolicies(...a),
      resolveSharingWriteVerdict: (...a) => this.resolveSharingWriteVerdict(...a),
    };
    return resolvePreImageFloorDrop.call(host, rlsOperation, object, recordId, context, permissionSets, delegated, onVerdict);
  }

  /**
   * [ADR-0142 D3/D4] The ownership-queue service (`plugin-sharing`), resolved
   * at use — or `null` when no plugin registers it. The ownership gate reads
   * it to resolve a supplied `queue` and to test a member; with none, every
   * supplied queue resolves nowhere (`QUEUE_NOT_FOUND`), the fail-closed
   * answer. A stack that DECLARES queues cannot boot without it (the engine's
   * `kernel:ready` refusal), so `null` here means no queue was ever declared.
   */
  private ownershipQueues(): Pick<IOwnershipQueueService, 'resolveQueue' | 'isMember'> | null {
    const svc = this.resolveKernelService?.(OWNERSHIP_QUEUE_SERVICE) as
      | Pick<IOwnershipQueueService, 'resolveQueue' | 'isMember'>
      | undefined;
    return svc && typeof svc.resolveQueue === 'function' && typeof svc.isMember === 'function' ? svc : null;
  }

  /**
   * [ADR-0142 D3] The same ownership-queue service, for the caller's queue set
   * (`queuesOf`) — the one producer of `current_user.queues`
   * (`kernel-queue-membership.ts`). `null` with no service, and the key then
   * stays unresolved: every policy reading it fails closed.
   */
  private ownershipQueueMembership(): Pick<IOwnershipQueueService, 'queuesOf'> | null {
    const svc = this.resolveKernelService?.(OWNERSHIP_QUEUE_SERVICE) as
      | Pick<IOwnershipQueueService, 'queuesOf'>
      | undefined;
    return svc && typeof svc.queuesOf === 'function' ? svc : null;
  }

  /**
   * [ADR-0090 D10] The composition knobs the DELEGATOR's own direct by-id
   * write of `recordId` would get: its floor decision
   * ({@link resolvePreImageFloorDrop}, asked as the delegator — its own sets,
   * its own context, not delegated) and the coverage vouch the caller makes
   * for that write.
   *
   * An on-behalf-of principal never exceeds its delegator, and [#46791, on
   * ruling of record 5578140650] what the ceiling takes away beside that is
   * written down. So the delegator's half of the by-id pre-image (step 2.7),
   * and of its post-image check (step 3.6), is composed with THESE options and
   * no others: it admits what the delegator's own write of the row admits, no
   * more and no less, and is ANDed beside the caller's half. It used to be
   * ANDed with a second composition whose floor always stood, which refused
   * rows the delegator may write. The master gate's delegator pass
   * ({@link assertMasterRowEditable}) makes the same decision for the master
   * row itself, from the context of that pass.
   *
   * `masterGateCoversThisWrite` is the vouch the caller's own direct
   * composition makes, passed rather than assumed, because coverage is a fact
   * about the call site ({@link RlsFilterOptions.masterGateCoversThisWrite}).
   */
  private delegatorOwnWriteFloorOptions(
    rlsOperation: string,
    object: string,
    recordId: string,
    delegatorContext: any,
    delegatorSets: PermissionSet[],
    masterGateCoversThisWrite: boolean,
  ): Promise<RlsFilterOptions> {
    // [#25223 cut 10] The body moved to `security-plugin-sharing-verdicts.ts` (see `SharingVerdictsHost`).
    const host: Pick<SharingVerdictsHost, 'resolvePreImageFloorDrop'> = {
      resolvePreImageFloorDrop: (...a) => this.resolvePreImageFloorDrop(...a),
    };
    return delegatorOwnWriteFloorOptions.call(host, rlsOperation, object, recordId, delegatorContext, delegatorSets, masterGateCoversThisWrite);
  }

  /**
   * [#5493 / ADR-0105 D3] `ISecurityService.checkAuthoredRowWrite` — does an
   * APP-AUTHORED row-level policy admit this row for this write operation, on
   * its own, with the platform's ownership floor taken out?
   *
   * The question exists because the composed RLS answer cannot stand in for it.
   * `member_default` — the additive baseline every authenticated member
   * resolves — ships `owner_only_writes` / `owner_only_deletes`
   * (`created_by == current_user.id`, see `platform-ownership-policies.ts`), so
   * "the composed RLS admits this row" is true for the row's CREATOR whether or
   * not any app policy mentions it. #5493's probe E-A measured the gap: a
   * creator who is no longer the owner (a record transferred away) is admitted
   * by the floor and refused by sharing with a byte-identical envelope, so a
   * deferral keyed on the composed answer would hand transferred records back
   * to their former creators. Provenance is the only thing that separates the
   * two, and it is private to this package by design.
   *
   * **No second RLS evaluator.** The verdict is read off the SAME
   * {@link computeLayeredRlsFilter} the middleware enforces with. The floor is
   * removed by provenance from the permission SETS before the call (since
   * #35917 the `dropPlatformOwnershipFloor` knob keeps the floor beside an
   * authored term, which is the case this probe exists for); everything else
   * compiles exactly as it would on the enforcement path. Two consequences
   * worth naming, because both are load-bearing:
   *
   *  - `layer1 == null` is read as `abstain`, never as "admitted". Layer 1 is
   *    null precisely when no authored predicate is actually gating this write:
   *    the applicable set was empty, or the ADR-0066 ① posture-gated superuser
   *    short-circuit skipped business RLS wholesale. A superuser bypass is not
   *    an authored admission, and reporting it as one would re-open E-A from
   *    the other side. (The field-existence net's deny sentinel is NOT null, so
   *    it flows through the probe and matches nothing — also `abstain`.)
   *  - Layer 0 (the tenant wall) stays AND-ed in. A row in another tenant is
   *    admitted by nothing, and dropping the wall here would make this the one
   *    surface in the plugin that answers across it.
   *
   * **Fail-closed in the `abstain` direction** — the caller uses `admit` to
   * WIDEN, so every failure must be the answer that changes nothing. No throw
   * ever escapes: a principal-less context, an on-behalf-of context (ADR-0090
   * D10 — the delegator intersection is not computed on this path, exactly as
   * {@link hasWriteBypass} and {@link resolveWriteScope} fail closed on it), an
   * unresolvable probe and a thrown lookup all return `abstain`.
   *
   * **[#7281] The probe read is ELEVATED, and that is the whole of the fix
   * this method received.** It used to run under the CALLER's own context,
   * which re-entered the middleware chain and picked up `plugin-sharing`'s
   * READ filter: on a `private`-OWD object that scopes every read to
   * owner-match OR shares, so a cross-owner row was invisible and the verdict
   * was `abstain` for a row the declaration names — measured on the real stack
   * across two objects identical but for their OWD (#7281: `public_read` →
   * `admit`, `private` → `abstain`, same widener, same principal, same row
   * shape). That made the by-id widener structurally dead on exactly the
   * posture #5493 built it for, and it did so by folding a READ decision into
   * a question about a declaration. The maintainer ruled it (2026-08-10,
   * reading 2): this method answers the declaration; the write decision stays
   * with the pre-image gate.
   *
   * Nothing about the ANSWER widens with the scope: `{id} AND layer0 AND
   * layer1` is still the entire predicate, both layers still compile from the
   * caller's own permission sets and tenant, and `admit` is still evidence
   * rather than authorization — the by-id write pre-image gate re-resolves the
   * write under the caller's own context and refuses on its own terms.
   * ⚠️ One consequence, measured and deliberately NOT papered over: because
   * that gate performs the same caller-scoped `findOne`, a `private`-OWD
   * cross-owner by-id write is still refused end-to-end after this fix, now by
   * the row-level gate rather than by the sharing middleware. The verdict is
   * correct; reviving the by-id widener on `private` end-to-end is a separate
   * contract question about the pre-image gate's own read scope.
   */
  checkAuthoredRowWrite(
    object: string,
    recordId: string,
    operation: AuthoredRowWriteOperation,
    context?: any,
  ): Promise<AuthoredRowWriteVerdict> {
    // [#25223 cut 10] The body moved to `security-plugin-authored-row-write.ts` (see `AuthoredRowWriteHost`).
    const readLogger = () => this.logger;
    const readQl = () => this.ql;
    const host: Pick<AuthoredRowWriteHost, 'collectRLSPolicies' | 'computeLayeredRlsFilter' | 'logger' | 'ql' | 'resolvePermissionSetsForContext'> = {
      collectRLSPolicies: (...a) => this.collectRLSPolicies(...a),
      computeLayeredRlsFilter: (...a) => this.computeLayeredRlsFilter(...a),
      get logger() { return readLogger(); },
      get ql() { return readQl(); },
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
    };
    return checkAuthoredRowWrite.call(host, object, recordId, operation, context);
  }

  /**
   * [#37535, ruling record 7190344023 (2a)] `ISecurityService.getAuthoredRowWriteFilter`
   * — the filter-shaped twin of {@link checkAuthoredRowWrite}, for a predicate
   * write that names no row: the authored policies' own scope for `(object,
   * operation)` under the caller, the platform ownership floor taken out by
   * provenance and the tenant wall (Layer 0) AND-ed beside it. It is compiled
   * by the SAME resolution the verdict reads (`authoredRowWriteLayers`), so a
   * row matches it iff the verdict admits that row.
   *
   * The record sharing middleware ORs it into its bulk write scope, verb for
   * verb, so a predicate update or delete reaches the rows the by-id write of
   * each reaches through the verdict's deferral. Evidence, never
   * authorization, exactly as the verdict: this plugin's own layers (the
   * tenant wall, floor OR authored policies, the caller's readable rows) still
   * decide the write. `undefined` — the answer that widens nothing — on every
   * abstention the verdict takes (no principal, on-behalf-of, no authored
   * `using` policy, a null Layer 1) and on any failure.
   */
  getAuthoredRowWriteFilter(
    object: string,
    operation: AuthoredRowWriteOperation,
    context?: any,
  ): Promise<Record<string, unknown> | undefined> {
    const readLogger = () => this.logger;
    const host: Pick<AuthoredRowWriteHost, 'collectRLSPolicies' | 'computeLayeredRlsFilter' | 'logger' | 'resolvePermissionSetsForContext'> = {
      collectRLSPolicies: (...a) => this.collectRLSPolicies(...a),
      computeLayeredRlsFilter: (...a) => this.computeLayeredRlsFilter(...a),
      get logger() { return readLogger(); },
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
    };
    return getAuthoredRowWriteFilter.call(host, object, operation, context);
  }

  /**
   * The read scope for `object` under `context` — the filter the analytics /
   * raw-SQL path ANDs into its query, being the one surface that bypasses the
   * engine and so has no other source of scope.
   *
   * Its contract is agreement: this must be **the same filter the engine
   * middleware ANDs into every find**. That chain injects THREE things, and
   * this method composes the same three:
   *
   *   1. {@link computeRlsFilter} — tenant Layer 0 + RLS policies;
   *   2. {@link computeControlledByParentFilter} — ADR-0055, `masterFK IN
   *      (<the master ids this caller may read>)`, spelled as the engine's
   *      `ReadableIds` leaf over the master (ADR-0139 D6): the engine composes
   *      it from this service's own answers about the master before any
   *      driver sees it, and the analytics faces hand it to the engine or
   *      decline it (`NativeSQLStrategy.canHandle`), never compile it;
   *   3. {@link resolveSharingReadFilter} — plugin-sharing's OWD / record-share
   *      visibility filter, contributed by the sibling middleware.
   *
   * [ADR-0090 D10] On a DELEGATED (on-behalf-of) context the chain composes
   * each of the three twice — once for the delegated principal's leg, once for
   * the delegator's — and so does this method ({@link computeDelegatedReadFilter}):
   * the delegated read is scoped to the intersection, exactly as a delegated
   * `find` is. ADR-0139 D5.1 named that intersection reaching this method as
   * the condition under which the engine composes its `ReadableIds` leaf for a
   * delegated caller; it does, so the engine does.
   *
   * Each layer has been missing here at some point, and each absence had the
   * same shape: a caller who cannot read a row through `/data` could still
   * `COUNT(*)` / `GROUP BY` it through `/analytics`. Layer 3 was #4467; layer 2
   * was #5815 — for a `controlled_by_parent` object, halves 1 and 3 BOTH
   * commonly return `null` by design (such an object carries no authored RLS,
   * and maps to `public` in plugin-sharing's `effectiveSharingModel`), so the
   * composed scope was `undefined` — no predicate at all over what are usually
   * line-item rows.
   *
   * Fails CLOSED on any resolution failure: a dropped predicate here is the
   * leak, so an unresolvable layer denies (zero rows) rather than widening.
   *
   * [#21079] And it answers the deny sentinel, not a composed scope, for a
   * non-system caller who carries a principal and resolves NO permission set —
   * the ADR-0056 D2 deny baseline, which the middleware enforces by refusing
   * that caller at object admission. [#21908] So does a principal-less one
   * ({@link isPrincipalLessContext}, ADR-0096 D5 strict mode), which the
   * middleware refuses before it resolves anything: it no longer keeps the
   * sharing predicate alone.
   *
   * [ADR-0139 D2 step 2] Every deny this method answers is `RLS_DENY_FILTER`
   * ITSELF — `@objectstack/spec/data`'s frozen object, by reference — whether
   * it is returned here or comes up unchanged from a layer (the tenant wall's
   * deny, the RLS compiler's, the dropped-policy and unresolvable-master
   * denies below): the engine's composition recognises it by identity and
   * answers `$in: []`. ⛔ Never return a spread copy; a copy still matches zero
   * rows, but it is no longer the sentinel.
   */
  getReadFilter(
    object: string,
    context?: any,
  ): Promise<Record<string, unknown> | undefined> {
    // [#25223 cut 9] The body moved to `security-plugin-read-filter.ts` (see `ReadFilterHost`).
    const readDelegatedAdminGate = () => this.delegatedAdminGate;
    const readLogger = () => this.logger;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const host: Pick<ReadFilterHost, 'computeDelegatedReadFilter' | 'computeRlsFilter' | 'controlledByParentReadFilter' | 'delegatedAdminGate' | 'getObjectSecurityMeta' | 'logger' | 'pendingApproverUngrantedRead' | 'permissionEvaluator' | 'resolvePermissionSetsForContext' | 'resolveSharingReadFilter'> = {
      computeDelegatedReadFilter: (...a) => this.computeDelegatedReadFilter(...a),
      computeRlsFilter: (...a) => this.computeRlsFilter(...a),
      controlledByParentReadFilter: (...a) => this.controlledByParentReadFilter(...a),
      get delegatedAdminGate() { return readDelegatedAdminGate(); },
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      get logger() { return readLogger(); },
      pendingApproverUngrantedRead: (...a) => this.pendingApproverUngrantedRead(...a),
      get permissionEvaluator() { return readPermissionEvaluator(); },
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
      resolveSharingReadFilter: (...a) => this.resolveSharingReadFilter(...a),
    };
    return getReadFilter.call(host, object, context);
  }

  /**
   * [ADR-0090 D10 / ADR-0139 D5.1 as amended] The read scope of a DELEGATED
   * (on-behalf-of) principal: the INTERSECTION of the principal's own leg and
   * the delegator's — never the union — composed here exactly as the engine
   * middleware chain composes a delegated `find` of `object`, layer for layer:
   *
   *   1. {@link computeRlsFilter} over the principal's sets, with the delegated
   *      context AS IT STANDS — {@link collectRLSPolicies} reads that context as
   *      the delegated principal's own leg (`isDelegatedPrincipalLeg`), so the
   *      ceiling's silence contributes no object default row scope;
   *   2. {@link computeControlledByParentFilter} for the principal;
   *   3. {@link computeRlsFilter} over the DELEGATOR's sets, with the context
   *      {@link resolveDelegatorContext} rebuilds for them (the middleware's
   *      D10 half, step 3);
   *   4. {@link computeControlledByParentFilter} for the delegator;
   *   5. plugin-sharing's visibility filter for the principal's identity, at
   *      the agent-leg depth step 2.6 stamps as `__readScope`
   *      (`intersectDelegatedScope` of the ceiling's DECLARED depth and the
   *      delegator's effective one);
   *   6. the same filter re-run under the DELEGATOR's identity at the
   *      delegator's own depth — plugin-sharing's second call, with `userId`
   *      swapped to the delegator and no delegation link.
   *
   * Fails CLOSED where the chain refuses, with the deny sentinel by identity:
   * a principal that resolves no set (ADR-0056 D2); a delegator the link names
   * who does not exist (the chain's `PERMISSION_DENIED`; `canReadObject`'s
   * `false`); [#25106] on a walled posture, a live active organization the
   * delegator's own membership does not back (the prologue's
   * `PERMISSION_DENIED`, asked of `vetOrganizationClaim` with the prologue's
   * inputs); a delegator who resolves no set (object admission refuses them);
   * a sharing scope that cannot be resolved. A throw anywhere propagates to the
   * caller's catch, which denies.
   *
   * ⛔ Not a second intersection rule: every leg is the primitive the
   * middleware calls, in the middleware's spelling, and the delegator's context
   * comes from the one resolver the middleware and `canReadObject` share.
   */
  private computeDelegatedReadFilter(
    object: string,
    context: any,
  ): Promise<Record<string, unknown> | undefined> {
    // [#25223 cut 9] The body moved to `security-plugin-read-filter.ts` (see `ReadFilterHost`).
    const readLogger = () => this.logger;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: Pick<ReadFilterHost, 'companyDepth' | 'computeControlledByParentFilter' | 'computeRlsFilter' | 'getObjectSecurityMeta' | 'logger' | 'permissionEvaluator' | 'ql' | 'resolvePermissionSetsForContext' | 'resolveSharingReadFilter' | 'tenancyPosture'> = {
      companyDepth: this.companyDepth,
      computeControlledByParentFilter: (...a) => this.computeControlledByParentFilter(...a),
      computeRlsFilter: (...a) => this.computeRlsFilter(...a),
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      get logger() { return readLogger(); },
      get permissionEvaluator() { return readPermissionEvaluator(); },
      get ql() { return readQl(); },
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
      resolveSharingReadFilter: (...a) => this.resolveSharingReadFilter(...a),
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return computeDelegatedReadFilter.call(host, object, context);
  }

  /**
   * [#3547] Query surface: the field names the caller MAY READ on `object`
   * under `context`. This is the authoritative column projection for a
   * read-derived export (`export ⊆ list`, #3391) — the REST export route
   * consumes it to project columns directly, instead of inferring readability
   * from already-masked data rows (which loses an all-readable-but-all-null
   * column and falls back to the full schema on an empty result set, #3498).
   *
   * Same-source-as-read-middleware, so it can never drift from data-plane FLS:
   * it resolves the caller's permission sets via
   * {@link resolvePermissionSetsForContext}, builds the field-permission map
   * with the SAME evaluator + `requiredPermissions` fold the read mask uses,
   * intersects the on-behalf-of delegator's mask (ADR-0090 D10, fail-closed on
   * a dangling delegator), folds in every computed field the read mask
   * deletes for what it is computed from (`foldComputedFieldReads`, with
   * {@link resolveHopWithheldFields} — the fold step 4 takes), then returns
   * every schema field NOT marked non-readable — the exact complement of what
   * {@link FieldMasker.maskResults} deletes (fields without an explicit
   * permission entry pass through).
   *
   * Returns `undefined` when the object schema can't be resolved, so the caller
   * falls back to its own projection. A system context (`context.isSystem`)
   * bypasses FLS and returns the full field set, mirroring the middleware's
   * `isSystem` skip.
   */
  async getReadableFields(object: string, context?: any): Promise<string[] | undefined> {
    return this.computeReadableFields(object, context, { fallbackOnEmptySets: false });
  }

  /**
   * [ADR-0106 D7] The METADATA-PLANE variant of {@link getReadableFields}.
   *
   * Identical in every respect but one: a caller that resolves to **zero**
   * permission sets goes through the same fallback-set resolution
   * `/auth/me/permissions` uses ({@link fallbackPermissionSet}, default
   * `member_default`) instead of falling open to the full field set.
   *
   * Why the two differ rather than converge. `getReadableFields` keeps the
   * answer it gave when the engine middleware skipped its grant-based gates for
   * a caller with no permission sets — reporting a narrowing the data path did
   * not enforce was its own kind of drift, so on the DATA plane falling open was
   * the drift-free answer. The middleware no longer serves that caller: object
   * admission refuses it (ADR-0056 D2's deny baseline) and a principal-less one
   * is refused outright (ADR-0096 D5), so no data-plane read reaches the fields
   * named here. What reaches that caller is the object's posture
   * ({@link resolveCallerPosture}): [#20995] its masking rules, and a masked
   * field is a served column, so it stays; [#21063] its per-field capability
   * contract, and a capability-gated field is not served, so it leaves. The
   * answer is the full set minus those fields. The metadata plane has no such
   * symmetry to preserve: the
   * question there is disclosure, and ADR-0106 D7 rules that a public/guest
   * deployment's schema exposure must be a deliberate permission-set decision
   * rather than an accidental everything-default. Anonymous callers on a
   * `requireAuth` deployment are blocked before any of this.
   *
   * Still falls open when the fallback set itself resolves to nothing (no
   * `member_default` in the deployment at all) — that is the "no FLS posture
   * here" tier, not a restricted caller — to the data plane's answer for a
   * caller with no set: [#21063] the full set minus every capability-gated
   * field, which no grant reaches.
   */
  async getMetadataReadableFields(object: string, context?: any): Promise<string[] | undefined> {
    return this.computeReadableFields(object, context, { fallbackOnEmptySets: true });
  }

  /**
   * [ADR-0106 D1/D7, #34901] The metadata-plane answer {@link getMetadataReadableFields}
   * cannot give: which of the fields a disabled package withholds from
   * `object`'s served schema may be disclosed to `context`, judged against
   * each field's STORAGE definition by the same evaluator, sets, fallback,
   * capability fold and delegator intersection. The object-schema projection
   * drops every `_withheldFields` entry not named here. The body and its
   * derivation are in `security-plugin-withheld-field-readers.ts`.
   */
  async getMetadataReadableWithheldFields(object: string, context?: any): Promise<string[] | undefined> {
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: Pick<WithheldFieldReadersHost, 'foldFieldRequiredPermissions' | 'permissionEvaluator' | 'ql' | 'resolveCallerPosture' | 'resolveDelegatorForContext' | 'resolveFallbackPermissionSets' | 'resolveHopWithheldFields' | 'resolvePermissionSetsForContext' | 'tenancyPosture'> = {
      foldFieldRequiredPermissions: (...a) => this.foldFieldRequiredPermissions(...a),
      get permissionEvaluator() { return readPermissionEvaluator(); },
      get ql() { return readQl(); },
      resolveCallerPosture: (...a) => this.resolveCallerPosture(...a),
      resolveDelegatorForContext: (...a) => this.resolveDelegatorForContext(...a),
      resolveFallbackPermissionSets: (...a) => this.resolveFallbackPermissionSets(...a),
      resolveHopWithheldFields: (...a) => this.resolveHopWithheldFields(...a),
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return computeMetadataReadableWithheldFields.call(host, object, context);
  }

  private computeReadableFields(
    object: string,
    context: any,
    options: { fallbackOnEmptySets: boolean },
  ): Promise<string[] | undefined> {
    // [#25223 cut 9] The body moved to `security-plugin-field-readers.ts` (see `FieldReadersHost`).
    const host: Pick<FieldReadersHost, 'resolveProjectionFieldMask'> = {
      resolveProjectionFieldMask: (...a) => this.resolveProjectionFieldMask(...a),
    };
    return computeReadableFields.call(host, object, context, options);
  }

  /**
   * [#18386] Query surface: the field names field-level security lets the
   * caller WRITE on `object` under `context` (a field's own rules, such as
   * `readonly`, are not asked) — the write-side twin of {@link getReadableFields}.
   *
   * Same derivation as the read projection ({@link resolveProjectionFieldMask}),
   * which is the one the middleware's step 2.5 write gate takes, and the answer
   * is the complement of that gate's own primitive,
   * `FieldMasker.getNonEditableFields` — so a field is here iff a payload
   * naming it passes step 2.5. [#21063] A caller who resolves no permission
   * set gets the full set minus every capability-gated field: step 2.5 judges
   * it over the posture's per-field capability contract
   * ({@link resolveCallerPosture}), and its evaluator map is empty. [#21079]
   * Like every answer here, that one is field-level only: such a caller who
   * carries a principal is refused the write itself at object admission (the
   * ADR-0056 D2 deny baseline), ahead of step 2.5.
   */
  async getWritableFields(object: string, context?: any): Promise<string[] | undefined> {
    const mask = await this.resolveProjectionFieldMask(object, context, { fallbackOnEmptySets: false });
    if (mask.kind === 'answer') return mask.fields;
    const nonEditable = new Set(this.fieldMasker.getNonEditableFields(mask.fieldPerms));
    // Field-level security covers what a value is computed from: a computed
    // field this caller is not served whole is refused by the write gate when a
    // payload names it (computeForbiddenFieldWrites), by the same predicate.
    const notWhole = computedFieldsNotServedWhole(mask.computedFieldInputs, mask.readQueryGuardPerms(await mask.readHopWithheld()));
    return mask.allFields.filter((f) => !nonEditable.has(f) && !notWhole.has(f));
  }

  /**
   * [#26594 / ruling of record 6457467702] Query surface: the field projection
   * of ONE record — which fields the caller may read on `object`, and which it
   * may write on the stored row `recordId`. The record-scoped twin of
   * {@link getReadableFields} and {@link getWritableFields}, for the one reader
   * that holds a row: a record's edit form.
   *
   * One judge. `editable` is the step 2.5 write gate's own verdict
   * ({@link computeForbiddenFieldWrites}) on an update by id of that row
   * naming every field, over the same sets, posture and delegator
   * intersection the gate takes ({@link resolveProjectionFieldMask}), with the
   * row read as the CALLER reads it — the reader the gate's own pre-image is
   * read by ({@link getCallerPreImage} → {@link readRowById}). So a
   * row-conditioned entry (`FieldPermissionSchema.when`) locks a field only on
   * the rows its condition names, and a field is in `editable` iff a by-id
   * update of that row naming it passes step 2.5. No second evaluator of
   * `when` exists for this answer to drift from.
   *
   * `readable` is {@link getReadableFields}' answer from the same mask: reads
   * are judged row-blind.
   *
   * [#27175] `writable` is the row's own write verdict, from the gates
   * themselves: {@link isRecordRowWritable} runs the registered middleware
   * over a by-id update of the row. `editable` stays field-level; a form
   * offers an edit only where both say so.
   *
   * Never wider than the read path: `null` for a row that is absent or that the
   * caller cannot read — the same no-row read, deliberately indistinguishable
   * — and a read the middleware refuses outright (no read grant) rejects as it
   * does there. `undefined` when the schema cannot be resolved, as on the
   * object-wide projections. A system context reads every field.
   */
  async getRecordFieldAccess(
    object: string,
    recordId: string,
    context?: any,
  ): Promise<{ object: string; recordId: string; readable: string[]; editable: string[]; writable: boolean } | null | undefined> {
    const objectName = String(object ?? '');
    const id = String(recordId ?? '');
    const mask = await this.resolveProjectionFieldMask(objectName, context, { fallbackOnEmptySets: false });
    if (mask.kind === 'answer' && mask.fields === undefined) return undefined;
    if (!id) return null;
    const row = await this.readRowById(objectName, id, context);
    if (!row) return null;
    // The read half from the SAME mask, through the read projection's own body.
    const readable = await computeReadableFields.call(
      { resolveProjectionFieldMask: async () => mask },
      objectName, context, { fallbackOnEmptySets: false },
    );
    const writable = await this.isRecordRowWritable(objectName, id, context);
    if (mask.kind === 'answer') {
      return { object: objectName, recordId: id, readable: readable ?? [], editable: mask.fields ?? [], writable };
    }
    const forbidden = new Set(await mask.readRowForbiddenWrites(row));
    return {
      object: objectName,
      recordId: id,
      readable: readable ?? [],
      editable: mask.allFields.filter((f) => !forbidden.has(f)),
      writable,
    };
  }

  /**
   * [#27175] Would a by-id update of the stored row `recordId` pass the
   * row-level write gates for `context`? — {@link getRecordFieldAccess}'s
   * `writable`. Not a second evaluator: it runs the middleware `start()`
   * registered ({@link authzMiddleware}) over a synthetic by-id update with
   * an empty payload, and at the chain's end asks plugin-sharing's by-id
   * gate (`SharingService.admitsByIdWrite`, the method its middleware refuses
   * on) with the context as that middleware stamped it. The probe, what it
   * covers and why it writes nothing: `record-row-write-probe.ts`.
   *
   * The sharing leg answers as the chain does: no sharing service, or one
   * whose middleware is not installed, imposes nothing; a
   * service without the method, or a throw, refuses (fail closed).
   */
  private isRecordRowWritable(object: string, recordId: string, context: any): Promise<boolean> {
    return probeRecordRowWrite(this.authzMiddleware, object, recordId, context, async (stamped) => {
      const sharing = this.resolveKernelService?.('sharing') as
        | {
          byIdWriteGateInstalled?: boolean;
          admitsByIdWrite?: (o: string, id: string, verb: 'update', c: any) => Promise<boolean>;
        }
        | undefined;
      if (!sharing || sharing.byIdWriteGateInstalled !== true) return true;
      if (typeof sharing.admitsByIdWrite !== 'function') return false;
      try {
        return (await sharing.admitsByIdWrite(object, recordId, 'update', stamped)) === true;
      } catch {
        return false;
      }
    });
  }

  /**
   * [#20935] Query surface: the field names the caller may QUERY ON in
   * `object` — filter, sort, group or aggregate by — the query-side twin of
   * {@link getReadableFields}, for the doors that compile their own statement
   * and so never reach this middleware's field guards.
   *
   * It is not a second reading of masking: the answer is every schema field
   * the ONE query-guard derivation ({@link computeQueryGuardFieldPerms}) does
   * not mark non-queryable — the same map the predicate guard (step 2.9) and
   * the aggregate-input guard (step 2.5b) refuse from, so a field is here iff
   * a query naming it passes both. It differs from {@link getReadableFields}
   * by exactly the fields this caller is served MASKED: a masked field is a
   * served column (readable) that no predicate, group key or aggregate may name.
   *
   * The settled answers are the projection's ({@link resolveProjectionFieldMask}):
   * `undefined` when the schema cannot be resolved; the full set for a system
   * context (the middleware hands it straight through); `[]` on an
   * unresolvable posture or a dangling delegator (fail closed). [#20995] A
   * caller who resolves NO permission set — [#21908] a principal-less one
   * included — is not settled early: it holds no capability, so every masking
   * rule reaches it and its
   * masked fields are not queryable, as both guards refuse them
   * ({@link resolveCallerPosture}); [#21063] nor are its capability-gated
   * fields, which it is not served at all.
   */
  async getQueryableFields(object: string, context?: any): Promise<string[] | undefined> {
    return this.computeQueryableFields(object, context, { fallbackOnEmptySets: false });
  }

  /**
   * The body of {@link getQueryableFields}: every schema field the query-guard
   * derivation does not mark non-queryable — the fields this caller is served
   * WHOLE (readable, and not masked).
   */
  private async computeQueryableFields(
    object: string,
    context: any,
    options: { fallbackOnEmptySets: boolean },
  ): Promise<string[] | undefined> {
    const mask = await this.resolveProjectionFieldMask(object, context, { fallbackOnEmptySets: options.fallbackOnEmptySets });
    if (mask.kind === 'answer') return mask.fields;
    const queryGuard = mask.readQueryGuardPerms(await mask.readHopWithheld());
    return mask.allFields.filter((f) => queryGuard[f]?.readable !== false);
  }

  /**
   * The derivation both field projections share: the schema's field universe,
   * the caller's permission sets, the posture its gates read
   * ({@link resolveCallerPosture}), the evaluator's field map with the ADR-0066
   * D3 `requiredPermissions` fold, and the ADR-0090 D10 delegator intersection
   * — the steps, in order, that the middleware's read mask and its step 2.5
   * write gate each take. A case that settles the answer before any mask
   * exists comes back as `answer`.
   */
  private resolveProjectionFieldMask(
    object: string,
    context: any,
    options: { fallbackOnEmptySets: boolean },
  ): Promise<
    | { kind: 'answer'; fields: string[] | undefined }
    | {
      kind: 'mask';
      allFields: string[];
      fieldPerms: Record<string, { readable: boolean; editable: boolean }>;
      readPartialMaskRules: () => Record<string, FieldMaskingRule>;
      /** [#20935] The middleware's query-guard map for these sets (computeQueryGuardFieldPerms). */
      readQueryGuardPerms: (hopWithheld?: Iterable<string>) => Record<string, { readable: boolean; editable: boolean }>;
      /** [#26594] The write gate's verdict on an update of `row` naming every field (computeForbiddenFieldWrites). */
      readRowForbiddenWrites: (row: Record<string, unknown>) => Promise<string[]>;
      /** What each computed field of the object is computed from (the posture's `computedFieldInputs`). */
      computedFieldInputs: ComputedFieldInputs;
      /** The object each reference a computed field reads through points at (the posture's `computedHopTargets`). */
      computedHopTargets: Record<string, string>;
      /** The computed fields withheld for what they read through a reference ({@link resolveHopWithheldFields}). */
      readHopWithheld: () => Promise<Set<string>>;
    }
  > {
    // [#25223 cut 9] The body moved to `security-plugin-field-readers.ts` (see `FieldReadersHost`).
    const readMetadata = () => this.metadata;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: Pick<FieldReadersHost, 'computeForbiddenFieldWrites' | 'computeQueryGuardFieldPerms' | 'computeReadPartialMaskRules' | 'foldFieldRequiredPermissions' | 'getObjectFieldNames' | 'metadata' | 'permissionEvaluator' | 'ql' | 'resolveCallerPosture' | 'resolveDelegatorForContext' | 'resolveFallbackPermissionSets' | 'resolveHopWithheldFields' | 'resolvePermissionSetsForContext' | 'tenancyPosture'> = {
      computeForbiddenFieldWrites: (...a) => this.computeForbiddenFieldWrites(...a),
      resolveHopWithheldFields: (...a) => this.resolveHopWithheldFields(...a),
      computeQueryGuardFieldPerms: (...a) => this.computeQueryGuardFieldPerms(...a),
      computeReadPartialMaskRules: (...a) => this.computeReadPartialMaskRules(...a),
      foldFieldRequiredPermissions: (...a) => this.foldFieldRequiredPermissions(...a),
      getObjectFieldNames: (...a) => this.getObjectFieldNames(...a),
      get metadata() { return readMetadata(); },
      get permissionEvaluator() { return readPermissionEvaluator(); },
      get ql() { return readQl(); },
      resolveCallerPosture: (...a) => this.resolveCallerPosture(...a),
      resolveDelegatorForContext: (...a) => this.resolveDelegatorForContext(...a),
      resolveFallbackPermissionSets: (...a) => this.resolveFallbackPermissionSets(...a),
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return resolveProjectionFieldMask.call(host, object, context, options);
  }

  /**
   * [#20995] The object posture a caller's gates read — ONE place, read by the
   * engine middleware and by {@link resolveProjectionFieldMask} alike, so the
   * result masker, the two query guards, the masked-echo refusal and the
   * published field projections cannot answer one caller two ways.
   *
   * A caller who resolved at least one permission set reads the posture as it
   * is ({@link getObjectSecurityMeta}). A caller who resolved NONE — whether
   * it carries a principal or, [#21908] read only by the field projections
   * since the middleware refuses it first, none at all
   * ({@link isPrincipalLessContext}) — reads a stand-in: every grant-based narrowing at
   * rest (no object capability contract, `isPrivate` and the tenancy flags
   * `false`), EXCEPT three things carried from the posture:
   *
   *  - **The masking rules.** `maskingRule` applies to "every non-system caller
   *    unless the field's `requiredPermissions` are ALL held", and this caller
   *    holds nothing, so {@link computePartialMaskRules} applies every rule to
   *    it: the field is served masked and is not queryable. The stand-in used
   *    to carry no rule at all, so every reader answered "stored and
   *    queryable" for this caller.
   *  - **[#21063] The per-field capability contract.** A field's
   *    `requiredPermissions` declares "mask on read, deny on write" (ADR-0066
   *    D3) unless the caller holds ALL of them, and this caller holds none, so
   *    {@link foldFieldRequiredPermissions} — the fold every reader already
   *    takes — marks each such field neither readable nor editable for it: not
   *    served (masked instead where a masking rule softens it), not queryable,
   *    and refused in a write payload (step 2.5). The explain engine reads the
   *    posture itself and has always reported the field hidden for this caller;
   *    the stand-in used to carry no field contract, so every enforcing reader
   *    served the stored value.
   *  - **Whether the posture resolved.** The rules and the field contract come
   *    from it, so an unreadable posture leaves them unknown and fails closed
   *    for this caller exactly as for any other (#3545).
   *
   * ⛔ Deliberately NOT carried: the object's capability contract
   * (`requiredPermissions` on the object). It is an OBJECT-level admission
   * gate, and this caller's object admission is not decided here: [#21079]
   * the middleware's CRUD gate refuses it over its empty set list (the
   * ADR-0056 D2 deny baseline), ahead of every field gate. Its field answers
   * are decided here, and are still read: by the public-form grant's result
   * masker, which admits ahead of that gate, and by the published projections,
   * whose answer for this caller is the full field set minus every field it is
   * not served, as the service contract states.
   */
  private resolveCallerPosture(
    object: string,
    permissionSets: PermissionSet[],
  ): Promise<ObjectSecurityMeta> {
    // [#25223 cut 9] The body moved to `security-plugin-field-readers.ts` (see `FieldReadersHost`).
    const host: Pick<FieldReadersHost, 'getObjectSecurityMeta'> = {
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
    };
    return resolveCallerPosture.call(host, object, permissionSets);
  }

  /**
   * Whether `context` may READ `object` at all — the OBJECT-level admission,
   * exposed for the read doors that bypass the engine middleware.
   *
   * The middleware answers this before it composes any row filter; a door that
   * compiles its own statement (the analytics native-SQL strategy is the one in
   * the tree) never reaches the middleware and so never asked. `getReadFilter`
   * is not a substitute: it answers "which ROWS", and its `undefined` means "no
   * row restriction" — the same answer a caller with NO grant on the object
   * gets. So a door holding only the filter reads an ungranted principal as an
   * unrestricted one, and answers `200 {"rows":[{"cnt":24}]}` where
   * `GET /data/<object>` answers `403 PERMISSION_DENIED` for the same principal
   * on the same deployment.
   *
   * ## The arms, in the middleware's own order
   *
   * Every one of them is the SAME primitive the middleware calls, not a second
   * reading of the same declaration — which is what makes "the two doors reach
   * one verdict" a property of the code rather than a promise:
   *
   *   1. `isSystem` → admit (the middleware's total bypass);
   *   2. [#21908] a principal-less context ({@link isPrincipalLessContext}) →
   *      DENY: ADR-0096 D5 strict mode, the middleware's refusal before any
   *      gate; then [#21079] no permission sets resolved → the ADR-0056 D2
   *      deny baseline: DENY, as the middleware's CRUD gate answers an empty
   *      list;
   *   3. `secMeta.unresolved` → DENY (#3545 — `isPrivate` would default to
   *      `false`, which is exactly what lets a plain `'*'` wildcard reach an
   *      object ADR-0066 D2 says it must not);
   *   4. ADR-0066 D3/⑤ `requiredPermissions` capability AND-gate for the read
   *      CRUD class, checked BEFORE the grant, for the caller AND (D10) the
   *      delegator;
   *   5. the `allowRead` CRUD grant ({@link PermissionEvaluator.checkObjectPermission}
   *      on `find`) — or, where no set grants it, the one admission the
   *      middleware makes beside it: [ADR-0090 D12, ruling of record
   *      6663849489] a delegate reads the business units its admin scopes
   *      cover (`delegatedUnitReadAdmission`, the middleware's own judgment).
   *      That read is of SOME units, so `true` here comes with
   *      {@link getReadFilter} confining it to them, as every row-restricted
   *      read does. [#39485] And the second, of the same shape: the pending
   *      approver reads the records a pending step waits on them for
   *      ({@link pendingApproverUngrantedRead}), confined the same way;
   *   6. ADR-0090 D10 — the delegator must independently hold the same grant;
   *      a dangling delegator denies.
   *
   * `find` is the operation asked for, not `aggregate`, and the two are the same
   * question: `OPERATION_PERMISSION_MAP` maps `find`, `findOne`, `count` and
   * `aggregate` all onto `allowRead`. Asking `find` keeps the answer readable as
   * "may this caller read this object", which is what every consuming door needs.
   *
   * Fails CLOSED (an access-narrowing answer): a throw anywhere inside denies,
   * and callers must treat a throw as a denial too.
   *
   * ⛔ Object-level ONLY. `true` never means "unrestricted" — the row scope is
   * still {@link getReadFilter}'s and it is still mandatory. Nothing here may be
   * used to widen. A caller that applies no row scope asks `byGrant`: the two
   * admissions beside the grant at arm 5 then answer nothing.
   */
  canReadObject(object: string, context?: any, question?: { readonly byGrant?: boolean }): Promise<boolean> {
    // [#25223 cut 9] The body moved to `security-plugin-object-admission.ts` (see `ObjectAdmissionHost`).
    const readDelegatedAdminGate = () => this.delegatedAdminGate;
    const readLogger = () => this.logger;
    const readQl = () => this.ql;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: Pick<ObjectAdmissionHost, 'delegatedAdminGate' | 'logger' | 'objectReadAdmission' | 'pendingApproverUngrantedRead' | 'ql' | 'resolveDelegatorForContext' | 'resolvePermissionSetsForContext' | 'tenancyPosture'> = {
      get delegatedAdminGate() { return readDelegatedAdminGate(); },
      get logger() { return readLogger(); },
      objectReadAdmission: (...a) => this.objectReadAdmission(...a),
      pendingApproverUngrantedRead: (...a) => this.pendingApproverUngrantedRead(...a),
      get ql() { return readQl(); },
      resolveDelegatorForContext: (...a) => this.resolveDelegatorForContext(...a),
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return canReadObject.call(host, object, context, question);
  }

  /**
   * `ISecurityService.canReadEveryRecord`: the caller reads every record of
   * `object` the organization wall leaves them. Answered from the layers
   * {@link getReadFilter} composes, one by one (`security-plugin-every-record.ts`).
   * Fails CLOSED: every unknown is `false`, and nothing is thrown.
   */
  canReadEveryRecord(object: string, context?: any): Promise<boolean> {
    const readLogger = () => this.logger;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: EveryRecordHost = {
      companyDepth: this.companyDepth,
      get logger() { return readLogger(); },
      get permissionEvaluator() { return readPermissionEvaluator(); },
      get ql() { return readQl(); },
      canReadEveryRecord: (...a) => this.canReadEveryRecord(...a),
      canReadObject: (...a) => this.canReadObject(...a),
      computeLayeredRlsFilter: (...a) => this.computeLayeredRlsFilter(...a),
      controlledByParentChainRefusal: (...a) => this.controlledByParentChainRefusal(...a),
      declaresControlledByParent: (...a) => this.declaresControlledByParent(...a),
      detailCompanyPart: (...a) => this.detailCompanyPart(...a),
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      resolveCbpRelation: (...a) => this.resolveCbpRelation(...a),
      resolveDelegatorForContext: (...a) => this.resolveDelegatorForContext(...a),
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
      resolveSharingReadFilter: (...a) => this.resolveSharingReadFilter(...a),
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return canReadEveryRecord.call(host, object, context);
  }

  /**
   * Arms 3–6 of {@link canReadObject} — the OBJECT-level read admission over
   * permission sets the caller has ALREADY resolved: the posture arm, the
   * ADR-0066 D3/⑤ capability AND-gate, the `allowRead` CRUD grant, and the
   * ADR-0090 D10 delegator's same two questions when `delegatorSets` is given.
   * Each is the primitive the middleware's own read gate calls (steps 1, 1.5
   * and 2), in that order.
   *
   * Two askers, one rule:
   *
   *   - {@link canReadObject}, which resolves the context first (system bypass,
   *     principal-less refusal, sets, delegator) and then asks this;
   *   - [ADR-0055 §3] {@link computeControlledByParentFilter}, which asks it of
   *     the MASTER for the principal whose sets it was handed — the caller's on
   *     the caller half, the delegator's on the D10 half — before it scopes the
   *     master's rows. "Reading a detail requires read access to its master",
   *     and the object-level admission is the first half of that access.
   *
   * ⛔ There is no second copy of this rule: a reader that needs the object-level
   * read answer for sets it already holds asks this, and one that holds only a
   * context asks {@link canReadObject}.
   *
   *   - [#21079] An empty list grants nothing (ADR-0056 D2).
   *   - 3. [#3545] An unresolvable posture denies.
   *   - 4. The capabilities the object requires for a read, held by the caller
   *     and (D10) by a delegator who resolved any set.
   *   - 5. The caller's `find` grant, with the posture's `isPrivate` (ADR-0066 D2),
   *     or `ungrantedRead` where the asker hands it — the read door's admission
   *     beside the grant (`canReadObject` hands the ADR-0090 D12 delegated unit
   *     read; the ADR-0055 master-derived scope hands none).
   *   - 6. [ADR-0090 D10] The delegator's `find` grant, asked over its list
   *     whatever its length, as the middleware asks it: a delegator who resolves
   *     NO set grants nothing, the deny baseline for the second principal too.
   *
   * ⛔ Object-level ONLY, like {@link canReadObject}: `true` never means
   * "unrestricted". A throw propagates; each asker fails closed on it.
   */
  /**
   * [#39485 · ruling 7402324742] The records of `object` a pending approval
   * step waits on the caller for: the one judgment (`pending-approver-read-admission.ts`,
   * where every condition is), asked of the `approvals` service this plugin
   * resolves late, as it resolves `sharing`. Null admits nothing. Asked by
   * {@link pendingApproverUngrantedRead} for an operation no set grants, and by
   * {@link controlledByParentReadFilter} whatever they grant.
   */
  private pendingApproverReadAdmission(
    object: string,
    operation: string,
    context: any,
    delegatorSets: PermissionSet[] | null,
  ): Promise<PendingApproverReadAdmission | null> {
    return pendingApproverReadAdmission(this.resolveKernelService, object, operation, context, delegatorSets);
  }

  /**
   * [#44501 · ruling 8067048813] The pending approver's read of an object no set
   * grants: {@link pendingApproverReadAdmission}'s records, and the details
   * directly under such a record. The read door, {@link canReadObject},
   * {@link getReadFilter} and `security/explain` all ask this, so they agree.
   * The rule and its bounds are in `pending-approver-read-admission.ts`.
   */
  private pendingApproverUngrantedRead(
    object: string,
    operation: string,
    context: any,
    delegatorSets: PermissionSet[] | null,
  ): Promise<PendingApproverReadAdmission | null> {
    const host: PendingApproverUngrantedReadHost = {
      declaresControlledByParent: (...a) => this.declaresControlledByParent(...a),
      pendingApproverReadAdmission: (...a) => this.pendingApproverReadAdmission(...a),
      resolveCbpRelation: (...a) => this.resolveCbpRelation(...a),
    };
    return pendingApproverUngrantedRead.call(host, object, operation, context, delegatorSets);
  }

  /**
   * [#46763] What lets the caller read a record they read: a right of their own,
   * or only the pending approval step that waits on them. The rule, its cost and
   * its bounds are in `pending-approver-read-admission.ts` ({@link recordReadBasis}).
   */
  async getRecordReadBasis(object: string, recordId: string, context?: any): Promise<'own' | 'approval_step'> {
    const host: RecordReadBasisHost = {
      declaresControlledByParent: (...a) => this.declaresControlledByParent(...a),
      pendingApproverReadAdmission: (...a) => this.pendingApproverReadAdmission(...a),
      readRowById: (...a) => this.readRowById(...a),
      resolveCbpRelation: (...a) => this.resolveCbpRelation(...a),
    };
    return recordReadBasis.call(host, String(object ?? ''), String(recordId ?? ''), context);
  }

  /**
   * [#44501] The controlled-by-parent layer of a READ, as every read door
   * composes it: {@link computeControlledByParentFilter}, OR-ed with the
   * records a pending approval step waits on the caller for, whatever sets the
   * caller holds. For any other object, a write verb, a caller no step waits on
   * and a delegated read it is {@link computeControlledByParentFilter}'s answer
   * unchanged. The rule and its bounds are in `pending-approver-read-admission.ts`.
   */
  private controlledByParentReadFilter(
    object: string,
    operation: string,
    context: any,
    permissionSets: PermissionSet[],
    delegatorSets: PermissionSet[] | null,
  ): Promise<Record<string, unknown> | null> {
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const host: ControlledByParentReadHost = {
      canReadObject: (...a) => this.canReadObject(...a),
      computeControlledByParentFilter: (...a) => this.computeControlledByParentFilter(...a),
      declaresControlledByParent: (...a) => this.declaresControlledByParent(...a),
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      getReadFilter: (...a) => this.getReadFilter(...a),
      pendingApproverReadAdmission: (...a) => this.pendingApproverReadAdmission(...a),
      get permissionEvaluator() { return readPermissionEvaluator(); },
      resolveCbpRelation: (...a) => this.resolveCbpRelation(...a),
    };
    return controlledByParentReadFilter.call(host, object, operation, context, permissionSets, delegatorSets);
  }

  private objectReadAdmission(
    objectName: string,
    permissionSets: PermissionSet[],
    delegatorSets: PermissionSet[] | null,
    ungrantedRead?: () => Promise<boolean>,
  ): Promise<boolean> {
    // [#25223 cut 9] The body moved to `security-plugin-object-admission.ts` (see `ObjectAdmissionHost`).
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const host: Pick<ObjectAdmissionHost, 'getObjectSecurityMeta' | 'permissionEvaluator'> = {
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      get permissionEvaluator() { return readPermissionEvaluator(); },
    };
    return objectReadAdmission.call(host, objectName, permissionSets, delegatorSets, ungrantedRead);
  }

  /**
   * [#18682] Whether `context` may CREATE or UPDATE `object` under the arms
   * enumerated below — the WRITE admission the preview asks for, and the
   * exact sibling of {@link canReadObject}.
   *
   * ## Why it exists
   *
   * `ObjectQL.validate()` is a write PREVIEW that runs no middleware for its
   * target object, by design. A validation rule that reads
   * one hop through a reference field is evaluated there against a related row
   * fetched under SYSTEM authority, and the accepted cost of that elevation is
   * an inference channel — so the preview asks this before it reads. What this
   * method restores is the arms enumerated below and nothing beyond them — the
   * closing paragraph names the refusals that stay ahead of it.
   *
   * ## The arms, in the middleware's own order — ⛔ the CRUD grant is not the gate
   *
   * A probe that checked only `isSystem`, a principal and the CRUD grant admits
   * classes the write path refuses: a caller holding `allowCreate` but not a D3
   * `requiredPermissions` capability; an `onBehalfOf` context naming a delegator
   * that does not exist; and — earlier than either, before anything resolves —
   * a caller asking about an object whose writes a platform service owns, or
   * about an RBAC link table on the strength of a plain CRUD grant. All were
   * measured reaching the preview while `insert()` refused them. So the arms
   * are the middleware's, in its order:
   *
   *   1. `isSystem` → admit (the total bypass);
   *   2. ADR-0103 `assertEngineOwnedWriteAllowed` over the registered schema —
   *      the middleware's own primitive, ⛔ never a second reading of
   *      `resolveCrudAffordances`: a user-context write to an `engine-owned` /
   *      `append-only` object whose `userActions` do not open the verb DENIES,
   *      ahead of the principal-less refusal below and of every resolution;
   *   3. ADR-0090 D12 `delegatedAdminGate.assert` — the same gate object the
   *      middleware calls, handed `object`, `operation`, `context` and the rows
   *      of `data`. A plain-CRUD holder on an RBAC link table DENIES; a tenant
   *      admin passes to the arms below;
   *   4. [#21908] a principal-less context ({@link isPrincipalLessContext}) →
   *      DENY: ADR-0096 D5 strict mode, the middleware's refusal at this point
   *      in its order; then [#21079] no permission sets resolved → the
   *      ADR-0056 D2 deny baseline: DENY, as the middleware's CRUD gate
   *      answers an empty list;
   *   5. `secMeta.unresolved` → DENY (#3545);
   *   6. ADR-0066 D3/⑤ `requiredPermissions` capability AND-gate for the WRITE
   *      CRUD class, checked BEFORE the grant, for the caller AND (D10) the
   *      delegator;
   *   7. the `allowCreate` / `allowEdit` CRUD grant for the operation asked;
   *   8. ADR-0090 D10 — the delegator must independently hold the same grant;
   *      a dangling delegator denies.
   *
   * Arms 2 and 3 refuse a CALLER CLASS: the same caller cannot reach the write
   * by omitting a value or by naming a different row, so a preview that
   * answered them would hand the elevated read to someone who cannot write the
   * object at all, for that verb, under any payload. Arms 6 and 8 were added on
   * that same ground one gate later.
   *
   * ## …and the arm that needs the PAYLOAD
   *
   * The arms above are not the whole write decision either. The middleware
   * also refuses payload-dependent writes, and the first of them is the
   * field-level-security write gate (step 2.5): a caller holding the object's
   * CRUD grant but not `editable` on a field the payload names is refused
   * `PERMISSION_DENIED` there. A probe carrying no payload cannot ask it — so
   * an editor of the child object who is FLS-locked out of the lookup column
   * was refused by `insert()` and answered by the preview, the same divergence
   * arms 6 and 8 close one gate earlier.
   *
   *   9. step 2.5's own primitives over `data`, in the middleware's order —
   *      `getFieldPermissions` folded through `foldFieldRequiredPermissions`
   *      (ADR-0066 D3), intersected under D10 with the delegator's mask via
   *      `intersectFieldMasks`, then `detectForbiddenWrites`. Skipped when no
   *      payload is supplied, exactly as the middleware skips it on `!opCtx.data`.
   *
   * `data` is the caller's RAW payload — one row or an array, the shape
   * `detectForbiddenWrites` already normalises and the shape `opCtx.data`
   * carries. ⛔ Not a post-default image: a key the runtime filled is not a
   * field the caller wrote.
   *
   * ## …and the organization wall
   *
   *  10. ADR-0123 D2 `organizationWallRefusal` — the method the middleware's
   *      step 3.7 throws on, asked under that step's guard (a payload is
   *      supplied, the context names a user) at that step's point, after arm
   *      9. It is handed no row — the payload decides only whether it is
   *      asked — so it refuses a CALLER CLASS, as arms 2 and 3 do. [#25062]
   *      The wall's judgement of a ROW (the forge guard, an emptied
   *      organization, an insert with nowhere to land) is not asked here: the
   *      preview asks it per row through {@link writeWallVerdict}.
   *
   * `can-write-object-admission.test.ts` pins this method's answer equal to the
   * registered middleware's on its equivalence block's cases, and pins one
   * arm-3 UPDATE case as a direction: this method `false`, the middleware `true`.
   *
   * Fails CLOSED: a throw anywhere denies, and callers must treat a throw as a
   * denial too.
   *
   * ⭐ What it answers, POSITIVELY — stated by NAMING WHAT IT RUNS, ⛔ never by
   * naming a category of the write decision: a `true` here means this caller
   * passed the ADR-0103 engine-owned affordance gate and the ADR-0090 D12
   * delegated-admin gate (arms 2 and 3, the middleware's own primitives, at the
   * middleware's own point in its order), the fail-closed postures (#3545's
   * unresolvable posture and the D10 dangling delegator), the ADR-0066 D3
   * capability AND-gate for both principals, the `allowCreate`/`allowEdit` CRUD
   * grant, the D10 delegator's independent grant, the step 2.5 FLS write gate
   * over the keys THIS payload names, and the ADR-0123 D2 organization wall. It
   * means nothing about any refusal not in that list.
   *
   * ⛔ `true` never means "this write will succeed", and ⛔ what follows is not
   * an enumeration of the distance to success: the middleware refuses both
   * before and after `next()` for reasons this method is never asked. The
   * families nearest to hand, named so the arms above are not read as the whole
   * write decision:
   *
   *  - **The remaining PRE-RESOLUTION gates, which run beside arms 2 and 3 and
   *    are not asked here.** Two judge a row's PROVENANCE, which a preview
   *    holds no row to carry: the ADR-0086/0094 package-managed write gate and
   *    the ADR-0066 system-row write gate. One judges a payload VALUE: the
   *    ADR-0066 D1 curated-capability-name refusal. (The ADR-0090 D5/D9
   *    audience-anchor binding guard is gone: it judged `sys_position_permission_set`
   *    writes, an object C3 stage 8 retired.) And the ADR-0056 `publicFormGrant` scope,
   *    which admits create plus read-back on exactly the granted object and
   *    refuses everything else pre-resolution — not asked because no wire
   *    caller and no constructor in the tree presents the grant here (it is
   *    constructed only by the public form-submit route, whose context goes to
   *    the real write, and the key is not in the inbound
   *    `ENTRY_EXECUTION_CONTEXT_FIELDS` set) and because it has no
   *    extracted primitive, so an arm would be a SECOND SPELLING of its scope —
   *    the drift this method exists to avoid.
   *  - **Row-level and post-image refusals — the preview names no stored row.**
   *    The step 2.7 `using` pre-image, the ADR-0055 controlled-by-parent master
   *    edit (2.8), the RLS `check` post-image (3.6) and the Layer 0 tenant
   *    post-image (3.7) — none of which this method can judge because it is
   *    asked about no ROW.
   *  - **Payload-VALUE refusals the same caller passes by not sending the
   *    value** — the masked echo (2.5a) and the `owner_id` forge (3.5), which
   *    therefore widen the caller class by nothing.
   *  - **The caller's own PREDICATE** — the anti-filter-oracle guard (2.9),
   *    which this method is handed none of.
   *  - **After `next()`** — the fail-closed assertion that the engine honoured
   *    `OperationContext.postHookWriteImageCheck`, i.e. that the insert `check`
   *    seam really ran, which judges an executed write.
   *  - **Outside the middleware entirely** — `readonlyWhen`, the static
   *    `readonly` strip and the validation rules themselves.
   *
   * Nothing here may be used to widen.
   */
  canWriteObject(
    object: string,
    operation: 'insert' | 'update',
    context?: any,
    data?: unknown,
  ): Promise<boolean> {
    // [#25223 cut 9] The body moved to `security-plugin-object-admission.ts` (see `ObjectAdmissionHost`).
    const readDelegatedAdminGate = () => this.delegatedAdminGate;
    const readLogger = () => this.logger;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: Pick<ObjectAdmissionHost, 'computeForbiddenFieldWrites' | 'delegatedAdminGate' | 'getObjectSecurityMeta' | 'logger' | 'organizationWallRefusal' | 'permissionEvaluator' | 'ql' | 'resolvePermissionSetsForContext' | 'tenancyPosture'> = {
      computeForbiddenFieldWrites: (...a) => this.computeForbiddenFieldWrites(...a),
      get delegatedAdminGate() { return readDelegatedAdminGate(); },
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      get logger() { return readLogger(); },
      organizationWallRefusal: (...a) => this.organizationWallRefusal(...a),
      get permissionEvaluator() { return readPermissionEvaluator(); },
      get ql() { return readQl(); },
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return canWriteObject.call(host, object, operation, context, data);
  }

  /**
   * [#3544] Whether `context` may EXPORT `object` — the user-level export axis.
   *
   * Export is READ-DERIVED (`export ⊆ list`), so a bulk export reaches the
   * engine middleware as an ordinary `find` and is gated by `allowRead` alone.
   * The `allowExport` bit is therefore invisible to the middleware, and a door
   * that streams a whole table out (the REST `GET /data/:object/export` route)
   * has to ask this question itself, BEFORE it reads. Same resolution as the
   * middleware — {@link resolvePermissionSetsForContext} → the evaluator's
   * `export` branch — so the axis cannot drift from data-plane enforcement.
   *
   * Fails CLOSED (an access-narrowing answer): a dangling on-behalf-of delegator
   * denies, and callers must treat a throw as a denial. `isSystem` bypasses.
   * [#21079] An empty set resolution is the ADR-0056 D2 deny baseline — `false`,
   * as the middleware's CRUD gate refuses the read an export is — and [#21908]
   * a principal-less context is `false` before anything resolves (ADR-0096 D5
   * strict mode, {@link isPrincipalLessContext}), as the middleware refuses it.
   */
  canExport(object: string, context?: any): Promise<boolean> {
    // [#25223 cut 9] The body moved to `security-plugin-object-admission.ts` (see `ObjectAdmissionHost`).
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: Pick<ObjectAdmissionHost, 'getObjectSecurityMeta' | 'permissionEvaluator' | 'ql' | 'resolvePermissionSetsForContext' | 'tenancyPosture'> = {
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      get permissionEvaluator() { return readPermissionEvaluator(); },
      get ql() { return readQl(); },
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return canExport.call(host, object, context);
  }

  /**
   * [#10757] The memo key: every field of the execution context this resolution
   * reads. Two contexts that agree on all of them get the same answer, and a
   * context whose grants were rewritten in place (rather than replaced) gets a
   * different key and is re-resolved.
   *
   * Spelled out rather than derived from the object, deliberately: a
   * `JSON.stringify(context)` would fold in fields the resolution never reads
   * (making the memo miss for no reason) and would silently start keying on any
   * field added later — including one that should NOT participate. The list is
   * short because the inputs are: {@link resolvePermissionSetsForContext} reads
   * `positions`, `permissions`, `principalKind` and the PRESENCE of `userId`,
   * and nothing else off the context.
   */
  private permissionSetMemoKey(context: any): string {
    // [#25223 cut 8] The body moved to `security-plugin-permission-sets.ts` (see `PermissionSetsHost`).
    return permissionSetMemoKey(context);
  }

  /**
   * The ADR-0090 D10 delegator resolutions {@link resolveDelegatorForContext}
   * has made, per live execution context — the {@link permissionSetMemo}
   * discipline, for the second question an on-behalf-of read asks.
   */
  private readonly delegatorMemo = new WeakMap<
    object,
    { epoch: number; key: string; resolution: Promise<DelegatorResolution> }
  >();

  /**
   * [ADR-0090 D10] The delegator behind an on-behalf-of `context`
   * ({@link resolveDelegatorContext}), resolved once per context while no
   * write intervenes. Asked by the two object-schema read questions —
   * {@link canReadObject} and the field projection
   * ({@link resolveProjectionFieldMask}) — which a schema-serving door asks
   * once PER OBJECT: `/meta` lists and MCP `list_objects` ask both of every
   * object in the environment.
   *
   * ## The duplicate it removes
   *
   * Each ask re-read the delegator (`sys_user`, memberships, grants,
   * positions) and handed back a context object nobody had seen, so the
   * delegator's sets missed {@link permissionSetMemo} too: one OAuth client's
   * `list_objects` issued 22 statements per object (two questions x 11) for
   * one unchanged answer, measured on a real kernel. Against a database a
   * network hop away that is the listing's whole latency.
   *
   * ## Why it is not a cache
   *
   * Exactly the {@link permissionSetMemo} argument, unchanged: keyed on the
   * context OBJECT, which a door builds once per request (the `/mcp` door,
   * REST's per-`req` memo), so nothing outlives the caller it was resolved
   * for; reused only while {@link epoch} stands, so any write in this process
   * — a grant revoked, a membership removed — retires it; and keyed on the
   * three members the resolution reads off the context (`onBehalfOf.userId`,
   * `tenantId`, `org_user_ids`), so a context edited in place resolves again.
   * Every kind is kept (`none`, `missing`, `resolved`); a rejection is not.
   *
   * One consequence, stated: `resolveDelegatorContext`'s clock is read at the
   * first resolution, so one request judges the delegator's time-limited
   * grants (ADR-0091) at one instant rather than at each object's — which
   * makes one listing coherent, and moves no answer except one whose grant
   * window closes inside the request.
   *
   * The resolved context is FROZEN (shallowly, with its arrays): every asker
   * shares it, and the two sites only read it — the organization check
   * ({@link delegatedOrganizationRefusal}, still asked at each site, every
   * call) and the delegator's sets. ⛔ Not for a site that carries the
   * delegator context onward into a filter or a write (the read filter, the
   * operation prologue, explain): those keep resolving their own.
   */
  private resolveDelegatorForContext(context: any): Promise<DelegatorResolution> {
    // A primitive/absent context has no identity to key on: resolved, not kept.
    const keyed = !!context && typeof context === 'object';
    const key = keyed
      ? JSON.stringify([context.onBehalfOf?.userId ?? null, context.tenantId ?? null, context.org_user_ids ?? null])
      : '';
    const hit = keyed ? this.delegatorMemo.get(context) : undefined;
    if (hit && hit.epoch === this.epoch.current && hit.key === key) return hit.resolution;
    const resolution = resolveDelegatorContext(this.ql, context).then((resolved) => {
      if (resolved.kind !== 'resolved') return Object.freeze(resolved);
      for (const value of Object.values(resolved.context)) if (Array.isArray(value)) Object.freeze(value);
      return Object.freeze({ kind: 'resolved' as const, context: Object.freeze(resolved.context) });
    });
    if (!keyed) return resolution;
    const entry = { epoch: this.epoch.current, key, resolution };
    this.delegatorMemo.set(context, entry);
    resolution.catch(() => {
      if (this.delegatorMemo.get(context) === entry) this.delegatorMemo.delete(context);
    });
    return resolution;
  }

  /**
   * [#18783] `ISecurityService.getEffectiveObjectPermissions` — the subject's
   * EFFECTIVE object-permission map, object name -> `EffectiveObjectPermission`.
   *
   * It is `buildEffectiveObjectPermissions` (`@objectstack/core`) over
   * {@link resolvePermissionSetsForContext}'s answer and this plugin's engine:
   * the ONE function `/auth/me/permissions` builds its `objects` slot with, so
   * the endpoint and this method are the same answer for the same sets rather
   * than two merges that agree today. Every clause of the contract member:
   *
   *  - **The WHOLE map** — no object parameter; every object the resolution
   *    mentions plus the entries the super-user seed adds.
   *  - **Throws on resolution failure, never `{}`** — the throw is the set
   *    resolution's own, propagated untouched, so whatever it carries (a code,
   *    a status) reaches the caller intact. An empty map comes back only when
   *    the subject really holds nothing.
   *  - **Request-scoped** — computed per call and never cached here. The set
   *    resolution under it is the plugin's existing per-context memo (keyed on
   *    the request's context object and retired by the write epoch), so a
   *    second ask within one request pays no second resolution, and a new
   *    request — a new context — never sees an old grant.
   *
   * Frozen at the top level: the map is pinned data for its consumers
   * (`toEvalPermissions` copies it again on the way into a predicate), and no
   * entry aliases a permission set.
   *
   * `grantsOnly` answers what the sets grant, before an object's own
   * `requiredPermissions` are applied.
   */
  private async getEffectiveObjectPermissions(
    context?: any,
    options?: { readonly grantsOnly?: boolean },
  ): Promise<Readonly<Record<string, EffectiveObjectPermission>>> {
    const sets = await this.resolvePermissionSetsForContext(context);
    if (options?.grantsOnly === true) {
      return Object.freeze(buildEffectiveObjectPermissions(sets, this.effectiveObjectPermissionsSource()));
    }
    return Object.freeze(buildEffectiveObjectPermissions(sets, {
      ...this.effectiveObjectPermissionsSource(),
      // [ADR-0066 D3/⑤] The union the door's own AND-gate asks. Not part of the
      // shared source: a position's description is not one person's holdings.
      heldCapabilities: this.permissionEvaluator.getSystemPermissions(sets),
    }));
  }

  /**
   * The schema source this plugin hands `buildEffectiveObjectPermissions` —
   * ONE literal for {@link getEffectiveObjectPermissions} and
   * {@link describePositionObjectAccess} (#41279), so a position's described
   * access is merged against the same registry, the same disabled packages and
   * the same write gate as a holder's own map.
   */
  private effectiveObjectPermissionsSource(): Parameters<typeof buildEffectiveObjectPermissions>[1] {
    const ql = this.ql;
    return {
      // The registry view is engine-local (`unknown[]` on the contract); the
      // seed reads only `name` / `enable` off each entry.
      allSchemas: () => ql?.registry?.getAllObjects?.(),
      schemaOf: (name: string) => ql?.getSchema?.(name),
      // [#28877] The data plane's own predicate, as `/auth/me/permissions` hands
      // it: a disabled package's objects leave the map `can()` reads.
      isObjectPackageDisabled: registryObjectPackageDisabled(ql?.registry),
      // [#30370] The write gate's own verdict, as `/auth/me/permissions` hands
      // it: a read-only external object grants no write `can()` reads.
      isExternalWriteForbidden: engineExternalWriteForbidden(ql),
      logger: this.logger,
    };
  }

  /**
   * [#41279, #41282 ruling ①] `ISecurityService.describePositionObjectAccess` —
   * what a holder of `position` alone is granted, per object.
   * The body lives in `security-plugin-position-access.ts` (see `PositionAccessHost`).
   */
  private describePositionObjectAccess(
    position: string,
    options?: { includeEveryone?: boolean },
    context?: any,
  ): Promise<PositionObjectAccess> {
    return describePositionObjectAccess.call(this.positionAccessHost(), position, options, context);
  }

  /**
   * [#41282 ruling ①] `ISecurityService.describeAccessOverview` — per object,
   * which positions read it and how many others read it through their own
   * grants, on {@link describePositionObjectAccess}'s computation.
   * The body lives in `security-plugin-position-access.ts` (see `PositionAccessHost`).
   */
  private describeAccessOverview(context?: any): Promise<AccessOverview> {
    return describeAccessOverview.call(this.positionAccessHost(), context);
  }

  /**
   * `ISecurityService.describeObjectAccess` — per permission set and per
   * position, what each grants on ONE object, on
   * {@link describePositionObjectAccess}'s computation.
   * The body lives in `security-plugin-position-access.ts` (see `PositionAccessHost`).
   */
  private describeObjectAccess(object: string, context?: any): Promise<ObjectAccess> {
    return describeObjectAccess.call(this.positionAccessHost(), object, context);
  }

  /** The members `security-plugin-position-access.ts` reads, read live. */
  private positionAccessHost(): PositionAccessHost {
    const readLogger = () => this.logger;
    const readMetadata = () => this.metadata;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const readResolveKernelService = () => this.resolveKernelService;
    const readTenancyPosture = () => this.tenancyPosture;
    return {
      baselinePermissionSets: this.baselinePermissionSets,
      bootstrapPermissionSets: this.bootstrapPermissionSets,
      get logger() { return readLogger(); },
      get metadata() { return readMetadata(); },
      get permissionEvaluator() { return readPermissionEvaluator(); },
      get ql() { return readQl(); },
      get resolveKernelService() { return readResolveKernelService(); },
      get tenancyPosture() { return readTenancyPosture(); },
      canReadObject: (...a) => this.canReadObject(...a),
      dbLoaderForContext: (...a) => this.dbLoaderForContext(...a),
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      effectiveObjectPermissionsSource: () => this.effectiveObjectPermissionsSource(),
    };
  }

  /**
   * Resolve the effective permission sets for an execution context — positions +
   * explicit permission sets, with the configured baseline applied both as an
   * implicit request (when none were named) and as a post-resolution fallback
   * (when named ones resolved to nothing). Shared by the engine middleware and
   * {@link getReadFilter} so both enforce identical RLS. May throw if the
   * underlying metadata/db resolution fails (callers fail-closed).
   *
   * [#10757] Memoized per execution context and retired by any write — see
   * {@link permissionSetMemo} for the duplicate this removes, why the context
   * object IS the request scope, and why the write epoch is what makes reuse a
   * de-duplication rather than a staleness window. A REJECTION is never
   * retained: the entry is dropped so the next caller re-resolves (callers
   * fail closed on a throw, so a memoized failure would deny for the rest of
   * the context's life on a fault that may already be over).
   */
  private async resolvePermissionSetsForContext(
    context: any,
  ): Promise<PermissionSet[]> {
    // A primitive/absent context has no identity to key on — and no grants to
    // resolve either. Straight through.
    if (!context || typeof context !== 'object') {
      return this.resolvePermissionSetsForContextUnmemoized(context);
    }
    const key = this.permissionSetMemoKey(context);
    const hit = this.permissionSetMemo.get(context);
    // Every caller gets its OWN array, exactly as before this memo existed —
    // a shared array would be a new aliasing hazard on top of a query saving,
    // and no caller should have to know which of the two it holds. (The
    // PermissionSet objects inside were already shared instances: they come
    // from the metadata/bootstrap registries, not from this call.)
    if (hit && hit.epoch === this.epoch.current && hit.key === key) {
      return hit.sets.then((s) => [...s]);
    }
    const sets = this.resolvePermissionSetsForContextUnmemoized(context);
    const entry = { epoch: this.epoch.current, key, sets };
    this.permissionSetMemo.set(context, entry);
    sets.catch(() => {
      if (this.permissionSetMemo.get(context) === entry) {
        this.permissionSetMemo.delete(context);
      }
    });
    return sets.then((s) => [...s]);
  }

  /** The actual resolution — see {@link resolvePermissionSetsForContext}. */
  private resolvePermissionSetsForContextUnmemoized(
    context: any,
  ): Promise<PermissionSet[]> {
    // [#25223 cut 8] The body moved to `security-plugin-permission-sets.ts` (see `PermissionSetsHost`).
    const readLogger = () => this.logger;
    const readMetadata = () => this.metadata;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const host: Pick<PermissionSetsHost, 'baselinePermissionSets' | 'bootstrapPermissionSets' | 'dbLoaderForContext' | 'logger' | 'metadata' | 'permissionEvaluator' | 'reportUngrantedNamesakeSets'> = {
      baselinePermissionSets: this.baselinePermissionSets,
      bootstrapPermissionSets: this.bootstrapPermissionSets,
      dbLoaderForContext: (...a) => this.dbLoaderForContext(...a),
      get logger() { return readLogger(); },
      get metadata() { return readMetadata(); },
      get permissionEvaluator() { return readPermissionEvaluator(); },
      reportUngrantedNamesakeSets: (...a) => this.reportUngrantedNamesakeSets(...a),
    };
    return resolvePermissionSetsForContextUnmemoized.call(host, context);
  }

  /**
   * [ADR-0131 D3/D4] `ISecurityService.describePositionGrants` — each position
   * as the resolver enforces it for a holder, for the position catalog's list.
   *
   * ## The sets, from the enforcement path
   *
   * A holder of position P is granted, through P, exactly the sets P's
   * DEFINITION names, in force — `@objectstack/core`'s
   * `readPositionGrantsInForce`, the reading §6a/§6b of
   * `resolveUserAuthzGrants` takes (a switched-off position grants nothing; a
   * switched-off set, or a name the catalog holds no set for, is not granted).
   * These arrive at the resolver as a context's `permissions`, and are resolved
   * here by the same evaluator call — ⛔ never a second copy of the rule. A set
   * that merely shares P's NAME is not granted (#24757 retired the
   * position-name fold), so it is not listed.
   *
   * So each position's sets are this resolver's request for a holder of that
   * position ALONE: the baseline and every other grant left out, and nothing
   * reported ({@link reportUngrantedNamesakeSets} is the request path's, and an
   * admin reading the list is not a holder resolving). Every set is `via:
   * 'definition'`; the contract's `'name'` member is no longer served.
   *
   * ## The holders
   *
   * `countPositionHolders` in `@objectstack/core`, over the caller's active
   * organization, by the rule the resolver projects a caller's positions by.
   * The count discloses who holds what in the organization, so it is served only
   * to a caller who may read the assignment rows themselves
   * ({@link canReadObject} on `sys_user_position`, the read the position page's
   * holder list makes, asked `byGrant` because a count applies no row scope);
   * anyone else is told `null`, never `0`.
   *
   * A read that fails throws: the caller serves no description, never an
   * invented one.
   */
  private async describePositionGrants(
    positions: readonly string[],
    context?: any,
  ): Promise<PositionGrantSummary[]> {
    const names = positions.filter((n): n is string => typeof n === 'string' && n !== '');
    const { inForce, addresses, disabledPositions } = await readPositionGrantsInForce(this.ql, names);
    const tenantId = typeof context?.tenantId === 'string' && context.tenantId !== '' ? context.tenantId : undefined;
    const holders = tenantId && await this.canReadObject('sys_user_position', context, { byGrant: true })
      ? await countPositionHolders(this.ql, tenantId, names)
      : new Map<string, number>();
    const summaries: PositionGrantSummary[] = [];
    for (const position of names) {
      const permissionSets: PositionGrantSummary['permissionSets'] = [];
      if (!disabledPositions.has(position)) {
        const declared = inForce.get(position) ?? [];
        // [ADR-0150 D3, D7] At the holders the position's package resolved them to.
        const resolved = await this.permissionEvaluator.resolvePermissionSets(
          declared,
          this.metadata,
          this.bootstrapPermissionSets,
          undefined,
          { catalogLoader: this.dbLoaderForContext(context), logger: this.logger, addresses: addresses.get(position) },
        );
        for (const set of resolved) {
          const name = (set as any)?.name;
          if (typeof name !== 'string' || permissionSets.some((p) => p.name === name)) continue;
          permissionSets.push({ name, via: 'definition' });
        }
      }
      // [ADR-0168 D3.2] The customer's difference beside the app's own list,
      // read by the one function the resolver reads the sets through.
      const catalog = securityCatalogReaderOf(this.ql);
      const read = catalog ? await positionGrantedSetsByName(catalog, position) : undefined;
      const adjustment: PositionGrantSummary['adjustment'] = read
        ? {
          status: read.granted.adjustment,
          adjusted: read.granted.adjustment !== 'none',
          addedSets: read.granted.added.map((entry) => ({ ...entry })),
          removedSets: [...read.granted.removed],
          appPermissionSets: [...read.granted.declared],
        }
        : undefined;
      summaries.push({ position, holderCount: holders.get(position) ?? null, permissionSets, ...(adjustment ? { adjustment } : {}) });
    }
    return summaries;
  }

  /**
   * [objectstack#41280] `ISecurityService.describePermissionSetUsage` — each
   * permission set by whom it reaches, for Setup's permission-set list.
   *
   * The positions and the people are `@objectstack/core`'s
   * `describePermissionSetReach`, which reads them with the resolver's own
   * rules (the sets a position grants in force, who holds a position, which
   * direct grants apply) — ⛔ never a second copy. The people counts disclose
   * who holds what in the organization, so they are served only to a caller
   * who may read both kinds of assignment row by a grant ({@link canReadObject}
   * on `sys_user_position` and `sys_user_permission_set`); anyone else is told
   * `null`, never `0`. The positions are the catalog's, served to every caller
   * who may read the list.
   *
   * A read that fails throws: the caller serves no description, never an
   * invented one.
   */
  private async describePermissionSetUsage(
    permissionSets: readonly string[],
    context?: any,
  ): Promise<PermissionSetUsageSummary[]> {
    const names = permissionSets.filter((n): n is string => typeof n === 'string' && n !== '');
    const tenantId = typeof context?.tenantId === 'string' && context.tenantId !== '' ? context.tenantId : undefined;
    const mayCount = tenantId !== undefined
      && await this.canReadObject('sys_user_position', context, { byGrant: true })
      && await this.canReadObject('sys_user_permission_set', context, { byGrant: true });
    // [#42697] One `Server-Timing` member per step, as the access overview records its own.
    const reach = await measureServerTiming(
      'usage-reach',
      () => describePermissionSetReach(this.ql, mayCount ? tenantId : undefined),
      'Permission-set usage: positions and people each set reaches',
    );
    // [ADR-0168 D3.3 scope 5] The set in force beside the app's original, cell
    // by cell — read off the catalog's own composed entry. A name with no one
    // holder is not described (the list is name-keyed, as the reach is).
    const holders = await measureServerTiming(
      'usage-adjustments',
      () => permissionSetHoldersByName(this.ql, names),
      'Permission-set usage: sets in force beside the app originals',
    );
    return names.map((name) => {
      const entries = holders.get(name) ?? [];
      return {
        permissionSet: name,
        positions: [...(reach.positionsBySet.get(name) ?? [])],
        holderCount: reach.holders ? reach.holders.get(name) ?? 0 : null,
        directHolderCount: reach.directHolders ? reach.directHolders.get(name) ?? 0 : null,
        ...(entries.length === 1 ? { adjustment: describePermissionSetAdjustment(entries[0]) } : {}),
      };
    });
  }

  /**
   * [#13419 ruling B, 执行要点 5; #24757] Report a permission set that shares a
   * held position's NAME and is NOT granted to that position's holders,
   * because the position's definition does not name it.
   *
   * ## Why there is anything to report
   *
   * The resolver used to fold each held position's name into the permission-set
   * request, so position `sales_rep` granted a set called `sales_rep` that its
   * definition never named. That channel is retired (#13419's ruling B;
   * ADR-0131 D3/D4: a position grants only the sets its definition names in
   * `permissionSets`; `position.zod.ts`, `positions.mdx`), in 18.x under 「甲」
   * as amended (ruling record 6303865025 on #6015). An author who relied on it
   * — or who names a set after a position expecting that to bind them — now
   * gets nothing from the shared name, and 要点 5 of the ruling forbids that
   * difference being silent: 「任何行为差异只能表现为拒绝/告警,永不静默改变解析结果」.
   * This warning is that loud half. It says the set is NOT granted, why, and
   * the fix (`permissionSets: ['P']` on position `P`, or a rename). Its text
   * carries no tracker id: an operator reading the log can resolve neither a
   * ruling record nor `#NNNN`.
   *
   * ## When it fires
   *
   * A position name `P` held by the caller is reported when ALL of:
   *
   *   1. `P` is not already in the request — not named by a held position's
   *      definition, not directly assigned, not a baseline name. Those grant
   *      set `P` through the governed channel, so there is nothing to say;
   *   2. a permission set named `P` exists, asked of the same three sources the
   *      resolution reads (the metadata list, the bootstrap sets, the catalog
   *      loader). A position whose name matches no set has nothing ungranted,
   *      which keeps built-in identities (`platform_admin`, `org_owner`, …)
   *      silent. What the probe returns is never granted.
   *
   * Lazily, on a resolution whose holder carries `P`; once per position NAME
   * per plugin instance ({@link nameFoldWarned}), and a restart reports again.
   * The name alone is the right key: the catalog the probe reads is
   * environment-level, as is the position's definition, so the pair is a
   * deployment fact, not an organization's. A name already reported is not
   * probed again; an unreported one is probed on each unmemoized resolution
   * that carries it — the reads the fold itself made on every such resolution.
   * Never for `guest`: the guest envelope judges no position.
   */
  private reportUngrantedNamesakeSets(
    positions: unknown,
    requested: readonly string[],
    context: any,
  ): Promise<void> {
    // [#25223 cut 8] The body moved to `security-plugin-permission-sets.ts` (see `PermissionSetsHost`).
    const readLogger = () => this.logger;
    const readMetadata = () => this.metadata;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const host: Pick<PermissionSetsHost, 'bootstrapPermissionSets' | 'dbLoaderForContext' | 'logger' | 'metadata' | 'nameFoldWarned' | 'permissionEvaluator'> = {
      bootstrapPermissionSets: this.bootstrapPermissionSets,
      dbLoaderForContext: (...a) => this.dbLoaderForContext(...a),
      get logger() { return readLogger(); },
      get metadata() { return readMetadata(); },
      nameFoldWarned: this.nameFoldWarned,
      get permissionEvaluator() { return readPermissionEvaluator(); },
    };
    return reportUngrantedNamesakeSets.call(host, positions, requested, context);
  }

  /**
   * [ADR-0106 D7] Resolve the configured baseline permission set(s) on their
   * own — the deployment's answer to "what does a caller with NO resolved sets
   * of their own see".
   *
   * [#7616] This used to describe itself as "the second step
   * `/auth/me/permissions` takes when a caller's own names resolve to nothing
   * (`resolved.length === 0 && fallbackName`)". That step no longer exists:
   * PR #7615 (#7608, ADR-0090 D5) deleted it, because the `resolved.length === 0`
   * guard WAS the fallback cliff D5 abolishes — a member's first explicit grant
   * silently cost them the entire baseline. That endpoint now folds the
   * baseline into the FIRST resolution, additively and unconditionally, so a
   * second call over a subset of the same names could add nothing. Only the
   * cross-reference was stale; this method's own behaviour never depended on it.
   *
   * Distinct from the post-resolution fallback inside
   * {@link resolvePermissionSetsForContext}, which is gated on `context.userId`
   * (it exists to close an RLS fail-open for AUTHENTICATED callers whose
   * positions map to no set). D7 needs the same resolution for a caller with no
   * principal at all, so that a guest-facing deployment's metadata exposure is
   * a permission-set decision rather than an accidental everything-default.
   *
   * [#7555] Reads the COMPOSED baseline, deliberately — D7 warrants it. This
   * method exists to answer "what does this deployment's baseline disclose",
   * and its whole justification is being *the same* baseline resolution the
   * data plane performs (the composed `security.baselinePermissionSets`); one
   * plane composing while the other displaced would put the two planes in
   * disagreement about what the baseline even is, which is the drift D7 is
   * written to avoid. On every deployment that declares no app baseline the
   * list is exactly `['member_default']` and nothing changes; on one that does,
   * exposure becomes platform ∪ app — both deliberate permission-set decisions,
   * which is the bar D7 sets, rather than an app declaration silently NARROWING
   * a guest's schema view relative to a deployment that declared nothing.
   *
   * Returns `[]` when no baseline is configured or none of it resolves.
   *
   * [Ruling of record 6355206139] …and an EXTERNAL caller (`org_external`) is
   * judged against `external_default`, the baseline the data plane resolves for
   * it, never the member baseline: the same helper names both
   * (`external-baseline.ts`).
   */
  private async resolveFallbackPermissionSets(context?: any): Promise<PermissionSet[]> {
    const fallback = humanBaselineFor(context?.positions, this.baselinePermissionSets);
    if (fallback.length === 0) return [];
    return this.permissionEvaluator.resolvePermissionSets(
      fallback,
      this.metadata,
      this.bootstrapPermissionSets,
      undefined,
      // Scoped like every other resolution: a guest of one organization must
      // resolve THAT organization's baseline set, not whichever copy of the
      // name the driver ordered first.
      { catalogLoader: this.dbLoaderForContext(context), logger: this.logger },
    );
  }

  /**
   * Resolve a single scalar primary-key id from an update/delete operation
   * context, mirroring the engine's "single-id vs predicate" rule
   * (`engine.ts` update/delete): only a scalar `data.id` or `where.id`
   * identifies one row. An operator object (`{ $in: [...] }`, …) is a
   * multi-row predicate and returns `null` (multi-row writes route through the
   * `*Many` paths, out of scope for the by-id pre-image check).
   */
  /**
   * [commit 6feac910b] Does this object declare that its access — writes included — derives
   * from a master record (ADR-0055 `controlled_by_parent`)?
   *
   * ## One read point, deliberately, and this is the whole reason it exists
   *
   * Two sites now depend on this answer and they depend on it in OPPOSITE
   * directions: {@link computeLayeredRlsFilter} removes the platform ownership
   * floor when it is `true`, and {@link assertControlledByParentWrite} installs
   * the replacement gate when it is `true`. A disagreement between them in the
   * `true`/`false` order — floor dropped, master gate skipped — is precisely the
   * bare widening the maintainer's precondition exists to prevent, and it would
   * be silent: the write would simply succeed.
   *
   * That disagreement is REACHABLE if each site resolves the schema its own way.
   * `getObjectSecurityMeta` falls back to the metadata service when the live
   * ObjectQL schema is missing and CACHES the result; the master gate reads only
   * `ql.getSchema`. A boot window where one resolves and the other does not is
   * enough. So the posture is read here, from the master gate's own source, and
   * both sites call this — there is no second resolution to drift.
   *
   * Fail-closed by construction: an unresolvable schema is `false`, which keeps
   * the floor on (the narrow direction) and makes the master gate a no-op on an
   * object that never declared it (unchanged behaviour).
   */
  private declaresControlledByParent(object: string): boolean {
    const schema = typeof this.ql?.getSchema === 'function' ? this.ql.getSchema(object) : null;
    return masterGovernsRowWrites(schema);
  }

  /**
   * [#21771] The id of the row a by-id UPDATE or DELETE writes, when that write
   * is the one the caller addressed — else `undefined`, and ruling A's read
   * question is not asked.
   *
   * Three exclusions, each a measured constraint of the ruling's execution:
   *
   *  - **a nested write** ({@link engineOperationScope}): a cascade or a hook
   *    issued it under the caller's context, so the caller addressed nothing;
   *  - **the referential FK clear** (`OperationContext.referentialClear`,
   *    update only): the engine's own integrity write on a row the caller never
   *    named — the same carve-out step 2 makes for it;
   *  - **anything the engine does not route by id.** By-id versus predicate is
   *    the ENGINE's decision, read from its own dispatch predicates
   *    (`resolveEngineUpdateDispatch` / `resolveEngineDeleteDispatch`) and never
   *    re-derived: a falsy payload id is no row address to the engine, which
   *    then writes the row `where.id` names — or, with no `where.id`, takes the
   *    predicate path, where there is no single row to answer about at all.
   *
   * Update and delete only — the two verbs the ruling names. The lifecycle
   * verbs keep the pre-image check exactly as it was.
   */
  private addressedByIdWriteId(opCtx: any, nested: boolean, referentialFieldClear: boolean): unknown {
    // [#25223 cut 8] The body moved to `security-plugin-addressed-writes.ts` (see `AddressedWritesHost`).
    return addressedByIdWriteId(opCtx, nested, referentialFieldClear);
  }

  /**
   * [#21771] Ruling A's read question for the addressed row: would the read
   * door, asked by this caller, return it? Asked through the caller-context
   * pre-image read the later gates already share ({@link getCallerPreImage}),
   * so it is the read door's own question — every data middleware's read
   * visibility included — and never a second visibility evaluator.
   *
   * Only ABSENCE is "cannot read". A read-time policy refusal (a declared 4xx
   * envelope: the object's read grant withheld, a capability the object
   * requires for a read and not for a write) is not a hidden row: it is the
   * read door's answer to this caller for ANY id, so it is THROWN, and the
   * addressed by-id write is answered that refusal whether its id names a row
   * or none — a caller the read door refuses gets one answer from the write
   * door too. A store fault is neither and propagates as raised (#7505).
   */
  private async callerCannotReadAddressedRow(opCtx: any, id: unknown): Promise<boolean> {
    const answer = await readUnlessRefused(() => this.getCallerPreImage(opCtx, id));
    if (answer.refused) throw answer.error;
    // [#47409] Asked only of a write no row matched. An update the wall refuses
    // for the session itself is told that, not "no such record" or "no access".
    const host: ThisParameterType<typeof scopeRefusalOfAddressedUpdate> = {
      composeWriteTenantWall: (...a) => this.composeWriteTenantWall(...a),
      resolveOperationPrincipals: (...a) => this.resolveOperationPrincipals(...a),
    };
    const scopeRefusal = await scopeRefusalOfAddressedUpdate.call(host, opCtx);
    if (scopeRefusal) this.raiseWriteWallRefusal(scopeRefusal);
    return answer.value == null;
  }

  /** The contract is the docblock of the body, in `security-plugin-addressed-writes.ts`. */
  private refusalOfUnreadableRow(opCtx: any, id: unknown, refusal: unknown): Promise<unknown> {
    return refusalOfUnreadableRow(() => this.readRowById(opCtx.object, id, opCtx.context), opCtx, id, refusal);
  }

  /**
   * [#21829] Is this the PREDICATE update or delete the caller addressed — the
   * write whose matched set is narrowed to what the caller can read?
   *
   * The twin of {@link addressedByIdWriteId}, with the same exclusions, for the
   * same reasons:
   *
   *  - **a nested write** ({@link engineOperationScope}): a cascade or a hook's
   *    own predicate write, issued under the caller's context on rows the
   *    caller never addressed, keeps today's behaviour;
   *  - **the referential FK clear** (`OperationContext.referentialClear`):
   *    the engine's own integrity write;
   *  - **anything the engine does not route down its predicate path.** By-id
   *    versus predicate is the ENGINE's decision, read from its own dispatch
   *    predicates (`resolveEngineUpdateDispatch` /
   *    `resolveEngineDeleteDispatch`): only their `multi` verdict seeds the AST
   *    the predicate path reads its matched rows from.
   */
  private addressedPredicateWrite(opCtx: any, nested: boolean, referentialFieldClear: boolean): boolean {
    // [#25223 cut 8] The body moved to `security-plugin-addressed-writes.ts` (see `AddressedWritesHost`).
    return addressedPredicateWrite(opCtx, nested, referentialFieldClear);
  }

  /**
   * [#21829] The read door's answer for the caller's own predicate, as the
   * scope a predicate write's matched set is narrowed to: `id IN (the rows the
   * read returned)`.
   *
   * The question is asked through the engine under the caller's context —
   * the read door itself, so every data middleware's and every kit's read
   * visibility applies — never through a second visibility evaluator. It is
   * asked of the caller's VERBATIM predicate (`options.where`, as step 2.9
   * guards it), never of the composed write AST: that AST carries write scopes
   * the read guard would judge as the caller's own filter.
   *
   * Three outcomes, classified by {@link readUnlessRefused}:
   *
   *  - an answer: the scope to compose. An empty answer composes the empty id
   *    list, so a predicate that matches only rows the caller cannot read
   *    matches nothing at all;
   *  - `refused` (a declared 4xx — a capability the object requires for a read
   *    and not for a write, a predicate the driver will not compile): that
   *    refusal is THROWN, so the write is answered the read door's own refusal
   *    before it runs and changes nothing ([#21829] ruling B). A caller the
   *    read door refuses writes none of the object's records, whatever its
   *    predicate addresses; the by-id leg refuses the same caller too (step
   *    2.7);
   *  - a store fault propagates as raised.
   *
   * The id list is bounded by {@link PREDICATE_WRITE_READABLE_ID_CAP}; see
   * there for what happens above it.
   */
  private readableRowsScopeForPredicateWrite(opCtx: any): Promise<Record<string, unknown>> {
    // [#25223 cut 8] The body moved to `security-plugin-addressed-writes.ts` (see `AddressedWritesHost`).
    const readQl = () => this.ql;
    const host: Pick<AddressedWritesHost, 'ql'> = {
      get ql() { return readQl(); },
    };
    return readableRowsScopeForPredicateWrite.call(host, opCtx);
  }

  private extractSingleId(opCtx: any): string | number | bigint | null {
    // [#25223 cut 8] The body moved to `security-plugin-addressed-writes.ts` (see `AddressedWritesHost`).
    return extractSingleId(opCtx);
  }

  /**
   * By-id row read shared by every provenance / pre-image gate. Centralising
   * the read SHAPE keeps a future change (soft-delete filter, field
   * projection) from drifting across the ~5 call sites that used to inline it
   * (#3018 review — Reuse).
   *
   * ## `null` means ABSENT, and only absent (#7505)
   *
   * This probe used to answer `null` for three different facts — the row does
   * not exist, the engine threw (driver down, table missing, timeout), and no
   * engine is wired — and every caller read all three as "no such row". Its
   * own contract note claimed a `null` "always DENIES downstream"; that was
   * true of one caller and false of the other three, in two opposite ways:
   *
   *   - `assertControlledByParentWrite` answered `404 RECORD_NOT_FOUND` — an
   *     SDK treats that as TERMINAL (drop the id, do not retry) when the
   *     truthful answer was a transient outage it should have backed off on;
   *   - the two admin-door provenance gates on the catalog row objects
   *     (retired with those objects, ADR-0131 D3) read `null` as "this row is
   *     not package/platform-managed" and let the write THROUGH — fail-OPEN,
   *     the whole guard silently stood down for the duration of a store fault.
   *
   * Maintainer ruling of 2026-08-11 on #7505: FAIL-CLOSED. An engine fault
   * PROPAGATES out of this probe instead of being flattened, so the write is
   * refused and the caller is told what actually happened. The error is
   * re-thrown exactly as thrown — objectql's `DatasourceUnavailableError`
   * keeps its `ERR_DATASOURCE_UNAVAILABLE` code and both transports map that
   * to `503` (`rest-server.ts`'s `mapDataError`) — because this gate is not
   * the producer of that condition and has nothing to add to it. Wrapping it
   * in a security code would relabel a dependency outage as an authorization
   * event and would register a second spelling of an existing ADR-0112 ledger
   * entry under a package that does not own it.
   *
   * Every call site therefore sees exactly two outcomes: a row, or `null` for
   * a row that is genuinely absent. Steady-state behaviour is unchanged
   * everywhere; only the fault path moved.
   *
   * The probe reads under whatever context the caller passes — `isSystem` for
   * the provenance / existence gates, the CALLER's context for the pre-image —
   * and that choice is the caller's, not this method's.
   */
  private readRowById(object: string, id: unknown, context: any): Promise<Record<string, unknown> | null> {
    // [#25223 cut 8] The body moved to `security-plugin-addressed-writes.ts` (see `AddressedWritesHost`).
    const readQl = () => this.ql;
    const host: Pick<AddressedWritesHost, 'ql'> = {
      get ql() { return readQl(); },
    };
    return readRowById.call(host, object, id, context);
  }

  /**
   * The single-id write PRE-IMAGE read under the CALLER's context, memoized per
   * operation. The owner-anchor echo check (step 3.5) and the RLS `check`
   * post-image (step 3.6) read the IDENTICAL `(object, id, caller-context)` row;
   * this collapses the two reads into one. Safe: no write to the row happens
   * between the gates (the driver write runs after the whole middleware pass),
   * so the pre-image is stable within the operation.
   *
   * [#7505] `null` here means the row is absent OR invisible to the caller —
   * both of which DENY at every consumer, and are deliberately
   * indistinguishable (the owner-enumeration oracle). A store fault is neither:
   * it propagates. Nothing is memoized on the fault path, so a retry within the
   * same operation re-probes rather than caching an outage as a verdict.
   *
   * [ruling 6429330267] The read decides the write, so it is asked on the
   * write's behalf (`askedByAWrite`, `@objectstack/core`): a read granted for
   * reading alone does not return the row here. The memo holds this answer
   * only; {@link refusalOfUnreadableRow} asks the plain read and keeps nothing.
   */
  private async getCallerPreImage(opCtx: any, id: unknown): Promise<Record<string, unknown> | null> {
    if (id == null) return null;
    if (opCtx.__preImage && opCtx.__preImage.id === id) return opCtx.__preImage.row;
    const row = await askedByAWrite(() => this.readRowById(opCtx.object, id, opCtx.context));
    opCtx.__preImage = { id, row };
    return row;
  }

  /**
   * Does the object's own write model replace the platform ownership floor
   * for this operation? True for a `public_read_write` OWD on `update` (#8023)
   * and for a `controlled_by_parent` detail whose master gate the caller
   * vouches covers this write. That ruling landed in commit 6feac910b6
   * ("the master gate is the sole row-write authority for a
   * controlled_by_parent detail"); the card number cited for it elsewhere in
   * this file no longer resolves on the board, and that commit is the live
   * record. The reasons are recorded where {@link computeLayeredRlsFilter}
   * applies the drop.
   *
   * One predicate, two readers: the pre-image Layer 1 composition and the
   * post-image check's floor decision (`computeWriteCheckFilter`). Keeping it
   * in one place keeps the two from disagreeing about when the floor applies.
   */
  private platformFloorYieldsToObjectWriteModel(
    meta: { owdOpensRowWrites?: boolean },
    object: string,
    operation: string,
    opts?: RlsFilterOptions,
  ): boolean {
    if (meta.owdOpensRowWrites && owdOpenWritesCoversOperation(operation)) return true;
    return (
      !!opts?.masterGateCoversThisWrite &&
      masterGateCoversOperation(operation) &&
      this.declaresControlledByParent(object)
    );
  }

  /**
   * [ADR-0095 D1] Compute the effective row filter for (object, operation) as
   * `Layer0(tenant) AND Layer1(business RLS)`.
   *
   * - **Layer 0** (tenant isolation) is computed by {@link computeTenantLayer0Filter}
   *   from the tenancy mode + the object's field set/posture — independent of the
   *   RLS compiler, always first, unconditionally AND-composed.
   * - **Layer 1** (business RLS) is the applicable per-policy compile (ownership,
   *   depth, sharing, `_self` carve-outs), with the field-existence safety net and
   *   the posture-gated superuser bypass — which now governs BUSINESS RLS only.
   *
   * Shared by the engine middleware (read + by-id write pre-image) and
   * {@link getReadFilter}. Returns `null` when neither layer contributes.
   */
  private async computeRlsFilter(
    permissionSets: PermissionSet[],
    object: string,
    operation: string,
    context: any,
    opts?: RlsFilterOptions,
  ): Promise<Record<string, unknown> | null> {
    const { layer0, layer1 } = await this.computeLayeredRlsFilter(permissionSets, object, operation, context, opts);
    return andComposeLayers(layer0, layer1);
  }

  /**
   * [C2 / ADR-0095 D1] The layered RLS split — `{ layer0, layer1 }` BEFORE the
   * AND-compose. `computeRlsFilter` is the thin wrapper that composes them; the
   * explain engine consumes the split directly so it can attribute the tenant
   * wall (Layer 0) and business RLS (Layer 1) to a record SEPARATELY. Single code
   * path → the record story cannot drift from the effective filter enforcement uses.
   */
  /**
   * [Finding 2 / ADR-0095 D3] Does the caller resolve to the `PLATFORM_ADMIN`
   * posture rung? True iff the resolved permission sets grant any
   * platform-EXCLUSIVE capability ({@link PLATFORM_ADMIN_ONLY_CAPABILITIES}) — the
   * caps `admin_full_access` carries and `organization_admin` deliberately
   * withholds. This is what separates a platform operator from a tenant org admin
   * (both hold the `viewAllRecords`/`modifyAllRecords` superuser bit), and it is
   * the ONLY signal permitted to cross the Layer 0 tenant wall.
   */
  private hasPlatformAdminPosture(permissionSets: PermissionSet[]): boolean {
    return hasPlatformAdminCapability(this.permissionEvaluator.getSystemPermissions(permissionSets));
  }

  private computeLayeredRlsFilter(
    permissionSets: PermissionSet[],
    object: string,
    operation: string,
    context: any,
    opts?: RlsFilterOptions,
  ): Promise<{
    layer0: Record<string, unknown> | null;
    layer1: Record<string, unknown> | null;
    /**
     * [#15813] What Layer 0 DECIDED — `layer0` is this verdict's projection
     * (`tenantLayer0FilterOf`), never a sibling computation. The engine
     * middleware records it on the operation context so a producer downstream
     * reads the wall's decision instead of re-deriving the wall.
     */
    tenantLayer0Verdict: TenantLayer0Verdict;
    /**
     * [ADR-0095 D3 · #24821] True only when a true `PLATFORM_ADMIN` crossing on
     * a posture-permitting object is what made {@link tenantLayer0Verdict}
     * `none` — the wall stands for every other caller on this object.
     */
    crossedByPlatformAdmin: boolean;
    /** The caller half of the wall's exemption: the caller is a true `PLATFORM_ADMIN`, whether or not this object lets one cross. */
    callerIsPlatformAdmin: boolean;
    /** [#46586] The row rules without the records of a pending step that joined `layer1`; absent where none did. */
    rowRulesBesidePendingStep?: Record<string, unknown>;
  }> {
    // [#25223 cut 7] The body moved to `security-plugin-rls-filter.ts` (see `RlsFilterHost`).
    const readLogger = () => this.logger;
    const readMetadata = () => this.metadata;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const readRlsCompiler = () => this.rlsCompiler;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: Pick<RlsFilterHost, 'collectRLSPolicies' | 'datetimeFieldNamesCache' | 'extractTargetField' | 'getObjectFieldNames' | 'getObjectSecurityMeta' | 'hasPlatformAdminPosture' | 'isVerifiedPlatformOwnerSession' | 'logger' | 'metadata' | 'numberComparandFieldsCache' | 'pendingApproverReadAdmission' | 'permissionEvaluator' | 'platformFloorYieldsToObjectWriteModel' | 'ql' | 'rlsCompiler' | 'stageRlsMembership' | 'tenancyDisabledCache' | 'tenancyPosture'> = {
      collectRLSPolicies: (...a) => this.collectRLSPolicies(...a),
      datetimeFieldNamesCache: this.datetimeFieldNamesCache,
      extractTargetField: (...a) => this.extractTargetField(...a),
      getObjectFieldNames: (...a) => this.getObjectFieldNames(...a),
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      hasPlatformAdminPosture: (...a) => this.hasPlatformAdminPosture(...a),
      isVerifiedPlatformOwnerSession: (...a) => this.isVerifiedPlatformOwnerSession(...a),
      get logger() { return readLogger(); },
      get metadata() { return readMetadata(); },
      numberComparandFieldsCache: this.numberComparandFieldsCache,
      pendingApproverReadAdmission: (...a) => this.pendingApproverReadAdmission(...a),
      get permissionEvaluator() { return readPermissionEvaluator(); },
      platformFloorYieldsToObjectWriteModel: (...a) => this.platformFloorYieldsToObjectWriteModel(...a),
      get ql() { return readQl(); },
      get rlsCompiler() { return readRlsCompiler(); },
      stageRlsMembership: (...a) => this.stageRlsMembership(...a),
      tenancyDisabledCache: this.tenancyDisabledCache,
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return computeLayeredRlsFilter.call(host, permissionSets, object, operation, context, opts);
  }

  /**
   * The caller's Layer 0 alone — {@link computeLayeredRlsFilter}'s Layer 0
   * half, with the permission sets loaded only where they decide an
   * operator's crossing. Read by the organization wall an app-authored
   * elevation meets (`app-automation-organization-wall.ts`).
   */
  private computeTenantLayer0Only(
    loadPermissionSets: () => Promise<PermissionSet[]>,
    object: string,
    operation: string,
    context: any,
  ): ReturnType<typeof computeTenantLayer0Only> {
    // The body lives in `security-plugin-rls-filter.ts` (see `RlsFilterHost`).
    const readLogger = () => this.logger;
    const readMetadata = () => this.metadata;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: Pick<RlsFilterHost, 'getObjectFieldNames' | 'getObjectSecurityMeta' | 'hasPlatformAdminPosture' | 'isVerifiedPlatformOwnerSession' | 'logger' | 'metadata' | 'permissionEvaluator' | 'ql' | 'tenancyDisabledCache' | 'tenancyPosture'> = {
      getObjectFieldNames: (...a) => this.getObjectFieldNames(...a),
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      hasPlatformAdminPosture: (...a) => this.hasPlatformAdminPosture(...a),
      isVerifiedPlatformOwnerSession: (...a) => this.isVerifiedPlatformOwnerSession(...a),
      get logger() { return readLogger(); },
      get metadata() { return readMetadata(); },
      get permissionEvaluator() { return readPermissionEvaluator(); },
      get ql() { return readQl(); },
      tenancyDisabledCache: this.tenancyDisabledCache,
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return computeTenantLayer0Only.call(host, loadPermissionSets, object, operation, context);
  }

  /**
   * [#12974] Is this session's account the VERIFIED declared platform owner —
   * the predicate the Layer 0 owner wall bypass keys on?
   *
   * Server-side facts only, fail-closed at every rung (each `false` below is
   * "still walled", never an error):
   *
   *  1. [#13147] NO declared administrator ⇒ `false` for everyone. The
   *     variable takes one address OR a comma-separated list (#11663 Choice
   *     2B), so this asks the ONE shared parser
   *     (`resolvePlatformAdminEmails()` from `@objectstack/core`, memoized on
   *     the raw string) rather than holding the operator's whole value as if it
   *     were a single address — which is what it used to do, and which meant a
   *     LIST let nobody across the wall. Unset, blank and refused all land here
   *     as an empty list, read live per call (cheap), before any I/O, so an
   *     undeclared owner costs nothing and bypasses nobody.
   *  2. No authenticated `userId` on the context ⇒ `false`. System contexts
   *     never reach this method (the middleware's `isSystem` skip and
   *     `getReadFilter`'s mirror both return earlier), and carry no `userId`
   *     anyway.
   *  3. Fast NEGATIVE on the context's server-resolved session email
   *     (`resolveAuthzContext`: the better-auth session record or the
   *     `sys_user` read — never a client-supplied header): an email that is on
   *     no declared list walls without touching the row store, which keeps the
   *     wall's hot path free of per-request I/O for every non-owner session.
   *     Only narrowing — a MATCH (or an absent email) still requires the row.
   *     The membership test is the parser's own
   *     ({@link isConfiguredPlatformAdminEmail}), never a hand-rolled
   *     lowercase compare.
   *  4. The authoritative answer is the `sys_user` ROW (system-context by-id
   *     read, memoized per request-context like `__rlsMembershipStaged` /
   *     `__preImage`): {@link isVerifiedPlatformOwnerRow} = the canonical
   *     declared-owner email match (`platform-owner-wall-bypass.ts`, shared
   *     with the platform-admin standing surface — it was extracted as the
   *     elevation gate's twin, and since the #11663 re-anchor retired that
   *     gate its opposite number is the per-request derivation at
   *     `resolve-authz-context.ts` §6b-config) AND commit c0714eb5d's verified-email
   *     allow-list (`isEmailVerifiedUserRow` — absent-means-unverified).
   *     Missing row / unreadable store ⇒ `false`.
   *
   * The `isSystem: true` read below cannot recurse: system operations
   * short-circuit the security middleware before any RLS computation.
   */
  private isVerifiedPlatformOwnerSession(context: any): Promise<boolean> {
    // [#25223 cut 7] The body moved to `security-plugin-rls-filter.ts` (see `RlsFilterHost`).
    const readQl = () => this.ql;
    const host: Pick<RlsFilterHost, 'ql'> = {
      get ql() { return readQl(); },
    };
    return isVerifiedPlatformOwnerSession.call(host, context);
  }

  /**
   * [ADR-0058 D4] Compile the WRITE `check` predicate for a post-image
   * validation. Which applicable policies take part is decided by
   * {@link writeCheckPolicies}: the ones that declare `check` when any does,
   * otherwise every applicable policy's `using` standing in as its check — the
   * published `RowLevelSecurityPolicySchema.check` default. The compiled
   * FilterCondition is matched against the post-image record by the caller
   * (fail closed).
   */
  private computeWriteCheckFilter(
    permissionSets: PermissionSet[],
    object: string,
    operation: string,
    context: any,
    preImageOpts?: RlsFilterOptions,
  ): Promise<Record<string, unknown> | null> {
    // [#25223 cut 7] The body moved to `security-plugin-rls-filter.ts` (see `RlsFilterHost`).
    const readMetadata = () => this.metadata;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const readRlsCompiler = () => this.rlsCompiler;
    const host: Pick<RlsFilterHost, 'collectRLSPolicies' | 'datetimeFieldNamesCache' | 'getObjectFieldNames' | 'getObjectSecurityMeta' | 'metadata' | 'numberComparandFieldsCache' | 'permissionEvaluator' | 'platformFloorYieldsToObjectWriteModel' | 'ql' | 'rlsCompiler' | 'stageRlsMembership'> = {
      collectRLSPolicies: (...a) => this.collectRLSPolicies(...a),
      datetimeFieldNamesCache: this.datetimeFieldNamesCache,
      getObjectFieldNames: (...a) => this.getObjectFieldNames(...a),
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      get metadata() { return readMetadata(); },
      numberComparandFieldsCache: this.numberComparandFieldsCache,
      get permissionEvaluator() { return readPermissionEvaluator(); },
      platformFloorYieldsToObjectWriteModel: (...a) => this.platformFloorYieldsToObjectWriteModel(...a),
      get ql() { return readQl(); },
      get rlsCompiler() { return readRlsCompiler(); },
      stageRlsMembership: (...a) => this.stageRlsMembership(...a),
    };
    return computeWriteCheckFilter.call(host, permissionSets, object, operation, context, preImageOpts);
  }

  /**
   * [ADR-0095 D1 / #2937] Compute the Layer 0 (tenant) filter that a WRITE
   * post-image must satisfy — the write-side twin of the read Layer 0 wall,
   * applied to both INSERT (Finding: forged `organization_id`) and UPDATE
   * (Finding 1: `organization_id` RE-POINTED to another tenant). Reuses
   * {@link computeLayeredRlsFilter} so the tenant decision is DERIVED FROM ONE
   * PLACE and can never drift from the read side: same isolation probe, same
   * "is this a tenant object?" field/posture test, same platform-admin posture
   * exemption, same fail-closed deny sentinel when the context has no active
   * organization. Only `layer0` is returned — business RLS (`layer1`) is NOT
   * applied to the write post-image by this method (that path is governed by
   * {@link computeWriteCheckFilter}).
   */
  /**
   * [ADR-0105 D11] Populate `context.rlsMembership` from the registered
   * membership resolver, once per request.
   *
   * The RLS compiler has merged this bag since ADR-0056, but nothing in
   * production ever filled it — a declared capability with no producer, the
   * ADR-0049 defect. This is the producer: apps and plugins register an
   * {@link IRlsMembershipResolver} under `rls-membership-resolver` and own the
   * keys they declare.
   *
   * Fail-closed by construction: a throwing or partial resolver leaves keys
   * unset, which makes the policies referencing them drop out — narrowing
   * access, never widening it. Reserved kernel keys can never be overwritten,
   * so an app cannot redefine the org wall's own vocabulary.
   *
   * Two call sites, one per compile site, and both are load-bearing: the
   * read side ({@link computeLayeredRlsFilter}, before Layer 1 compiles
   * `using`) and the write side ({@link computeWriteCheckFilter}, before
   * `check` compiles). A predicate must resolve the same variables whichever
   * clause it sits in; with the write-side call missing, a `check` reading a
   * resolver key resolved only when the request happened to read first
   * (commit 1d73d45c1).
   *
   * [#25234 ruling A] Handed the policies about to compile (and their
   * object), it also stages the DECLARED membership keys they read
   * (`ObjectSchema.membershipKeys`, see `object-membership-keys.ts`): per key,
   * lazily, memoized per request, each through the platform's own Layer 0
   * system read of the roster object, bounded at `MEMBERSHIP_KEY_MAX_VALUES`
   * with every miss failing closed. A key both the resolver and a declaration
   * claim resolves from neither. Called with the context alone, it stages the
   * resolver's keys only, as before.
   *
   * [ADR-0142 D3] When those policies read `current_user.queues`, it first
   * resolves that reserved key from the ownership-queue service
   * (`kernel-queue-membership.ts`), once per request.
   */
  private stageRlsMembership(
    context: any,
    policies?: readonly RowLevelSecurityPolicy[],
    object?: string,
  ): Promise<void> {
    // [#25223 cut 7] The body moved to `security-plugin-rls-filter.ts` (see `RlsFilterHost`).
    const readLogger = () => this.logger;
    const readMetadata = () => this.metadata;
    const readQl = () => this.ql;
    const readRlsCompiler = () => this.rlsCompiler;
    const readRlsMembershipResolver = () => this.rlsMembershipResolver;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: Pick<RlsFilterHost, 'datetimeFieldNamesCache' | 'getObjectFieldNames' | 'getObjectSecurityMeta' | 'logger' | 'metadata' | 'numberComparandFieldsCache' | 'ownershipQueueMembership' | 'ql' | 'rlsCompiler' | 'rlsMembershipResolver' | 'tenancyDisabledCache' | 'tenancyPosture'> = {
      datetimeFieldNamesCache: this.datetimeFieldNamesCache,
      getObjectFieldNames: (...a) => this.getObjectFieldNames(...a),
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      get logger() { return readLogger(); },
      get metadata() { return readMetadata(); },
      numberComparandFieldsCache: this.numberComparandFieldsCache,
      ownershipQueueMembership: () => this.ownershipQueueMembership(),
      get ql() { return readQl(); },
      get rlsCompiler() { return readRlsCompiler(); },
      get rlsMembershipResolver() { return readRlsMembershipResolver(); },
      tenancyDisabledCache: this.tenancyDisabledCache,
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return stageRlsMembership.call(host, context, policies, object);
  }

  private async computeWriteTenantCheckFilter(
    permissionSets: PermissionSet[],
    object: string,
    operation: string,
    context: any,
  ): Promise<Record<string, unknown> | null> {
    return (await this.computeWriteTenantWall(permissionSets, object, operation, context)).layer0;
  }

  /**
   * The caller's Layer 0 for a write — {@link computeWriteTenantCheckFilter}'s
   * filter — together with whether a platform operator's crossing is why it
   * is `null` (ADR-0095 D3). One computation answers both, so step 3.7 never
   * pays for the layered compile twice.
   */
  private async computeWriteTenantWall(
    permissionSets: PermissionSet[],
    object: string,
    operation: string,
    context: any,
  ): Promise<{ layer0: Record<string, unknown> | null; crossedByPlatformAdmin: boolean }> {
    const { layer0, crossedByPlatformAdmin } = await this.computeLayeredRlsFilter(
      permissionSets,
      object,
      operation,
      context,
    );
    return { layer0, crossedByPlatformAdmin };
  }

  /**
   * [ADR-0123 D2] Which principal the no-active-organization write wall
   * refuses, or `null` — the verdict the middleware's step 3.7 throws on.
   * {@link canWriteObject} asks this same method, so the two doors share one
   * spelling of the wall. It is handed no row, stored or written.
   */
  private organizationWallRefusal(
    permissionSets: PermissionSet[],
    object: string,
    operation: string,
    context: any,
    delegatorSets: PermissionSet[] | null,
    delegatorContext: any,
  ): Promise<'caller' | 'delegator' | null> {
    // [#25223 cut 6] The body moved to `security-plugin-write-tenant-wall.ts` (see `WriteTenantWallHost`).
    const readOrgScopingEnabled = () => this.orgScopingEnabled;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: Pick<WriteTenantWallHost, 'computeWriteTenantCheckFilter' | 'orgScopingEnabled' | 'tenancyPosture'> = {
      computeWriteTenantCheckFilter: (...a) => this.computeWriteTenantCheckFilter(...a),
      get orgScopingEnabled() { return readOrgScopingEnabled(); },
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return organizationWallRefusal.call(host, permissionSets, object, operation, context, delegatorSets, delegatorContext);
  }

  /**
   * [#25062] Step 3.7's Layer 0 tenant write wall, composed ONCE for one write:
   * the scope pre-test, the parts every row is held to, and the judgements that
   * read them. This is the ONE spelling of the wall's judgement of a row. The
   * middleware's payload half and its stored-image seam (step 3.7) call it, and
   * so does the write preview ({@link writeWallVerdict}, which the engine asks
   * through `registerWriteWallVerdict`). Nothing here logs or throws: each
   * judgement answers a {@link WriteWallRefusal}, which the middleware logs and
   * throws ({@link raiseWriteWallRefusal}) and the preview answers as that
   * row's verdict.
   *
   * `writeRows` are the payload's rows as sent. They decide only whether the
   * parts are computed when no walled posture is in force. `singlePayload` says
   * whether an UPDATE's payload is one row: an array update installs no seam.
   * `principals` is the context prologue's answer
   * ({@link resolveOperationPrincipals}), and `refusal` the context's
   * `positions` and `permissions`, which every refusal's details carry.
   */
  private composeWriteTenantWall(
    object: string,
    operation: 'insert' | 'update',
    context: any,
    writeRows: readonly Record<string, unknown>[],
    singlePayload: boolean,
    principals: { permissionSets: PermissionSet[]; delegatorSets: PermissionSet[] | null; delegatorContext: any },
    refusal: { positions: unknown; permissionSets: unknown },
  ): Promise<WriteTenantWall> {
    // [#25223 cut 5] The body moved to `security-plugin-write-tenant-wall.ts` (see `WriteTenantWallHost`).
    const readOrgScopingEnabled = () => this.orgScopingEnabled;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: Pick<WriteTenantWallHost, 'computeWriteTenantCheckFilter' | 'computeWriteTenantWall' | 'getObjectSecurityMeta' | 'orgScopingEnabled' | 'organizationWallRefusal' | 'tenancyPosture'> = {
      computeWriteTenantCheckFilter: (...a) => this.computeWriteTenantCheckFilter(...a),
      computeWriteTenantWall: (...a) => this.computeWriteTenantWall(...a),
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      get orgScopingEnabled() { return readOrgScopingEnabled(); },
      organizationWallRefusal: (...a) => this.organizationWallRefusal(...a),
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return composeWriteTenantWall.call(host, object, operation, context, writeRows, singlePayload, principals, refusal);
  }

  /** [#25062] Step 3.7's way to refuse: the refusal's warn line, then its error. */
  private raiseWriteWallRefusal(refusal: WriteWallRefusal): never {
    this.logger.warn?.(refusal.warning);
    throw refusal.error;
  }

  /**
   * [#25062] The Layer 0 tenant write wall's verdict on each row of a write
   * PREVIEW, for `ObjectQL.validate()` (the import dry run). Registered on the
   * engine as `registerWriteWallVerdict`, beside the write-gate probe.
   *
   * The probe answers a CALLER CLASS with one boolean for the whole set
   * ({@link canWriteObject}); the wall judges a VALUE a row carries, so a
   * caller the probe admits can still name an organization the write refuses,
   * or one the write stores as sent while the preview reported it dropped.
   * Two questions, two members. This one answers per row, from
   * {@link composeWriteTenantWall}, the method step 3.7 itself calls, over the
   * principals the middleware's own prologue resolves
   * ({@link resolveOperationPrincipals}). A row is refused with the write's own
   * `PermissionDeniedError` code and message: the scope pre-test, then the
   * payload half (the forge guard, and on an update the emptied
   * organization), then the stored-image half's no-active-organization arms
   * ([#24784], [#24821]) as far as a row the preview holds shows them. A
   * refusal of a value the row carries names `organization_id`; a refusal of
   * the caller's state names `_record`. An admitted row says whether the wall
   * judges its organization, the value `judgesOrganization` is set from on
   * the write, so the engine spares the column from its static-`readonly`
   * strip exactly where `insert()` / `update()` spare it.
   *
   * Each row is judged as its own write, as the preview answers every other
   * refusal, and the engine keeps the set's `valid` the conjunction. A bulk
   * write is refused whole by any one refused row, so the two agree on the
   * set.
   *
   * `null` is "the wall is not asked here", and the engine then runs today's
   * strip: a system context (the middleware's bypass), a context that names no
   * user (step 3.7's own guard), and a caller the context prologue refuses.
   * The write refuses that caller before its wall is reached, so there is no
   * wall verdict to hand over; the preview runs none of the write's caller
   * gates, and it says nothing about this one either.
   *
   * The rows are the preview's: after the defaults, before any hook. An
   * organization a `beforeInsert` / `beforeUpdate` hook writes is judged by
   * the write's stored-image half alone — the preview's named limit.
   */
  writeWallVerdict(
    object: string,
    operation: 'insert' | 'update',
    context: any,
    rows: readonly Record<string, unknown>[],
  ): Promise<WriteWallRowVerdict[] | null> {
    // [#25223 cut 6] The body moved to `security-plugin-write-tenant-wall.ts` (see `WriteTenantWallHost`).
    const host: Pick<WriteTenantWallHost, 'composeWriteTenantWall' | 'resolveOperationPrincipals'> = {
      composeWriteTenantWall: (...a) => this.composeWriteTenantWall(...a),
      resolveOperationPrincipals: (...a) => this.resolveOperationPrincipals(...a),
    };
    return writeWallVerdict.call(host, object, operation, context, rows);
  }

  /** [#46272] What the company a previewed create names is judged with (`company-naming-gate.ts`). */
  private companyNamingHost(): Parameters<typeof companyNamingVerdict>[0] {
    return {
      companyDepth: this.companyDepth,
      permissionEvaluator: this.permissionEvaluator,
      ql: this.ql,
      logger: this.logger,
      resolveKernelService: this.resolveKernelService,
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      resolveOperationPrincipals: (...a) => this.resolveOperationPrincipals(...a),
    };
  }

  /** [#44848] The field-write check's verdict on each row of a write preview (`security-plugin-field-write-verdict.ts`). */
  private fieldWriteVerdict(
    ctx: PluginContext,
    ql: any,
    object: string,
    operation: 'insert' | 'update',
    context: any,
    rows: readonly Record<string, unknown>[],
  ): ReturnType<typeof fieldWriteVerdict> {
    const host: ThisParameterType<typeof fieldWriteVerdict> = {
      computeForbiddenFieldWrites: (...a) => this.computeForbiddenFieldWrites(...a),
      computeQueryGuardFieldPerms: (...a) => this.computeQueryGuardFieldPerms(...a),
      extractSingleId: (...a) => this.extractSingleId(...a),
      getCallerPreImage: (...a) => this.getCallerPreImage(...a),
      resolveCallerPosture: (...a) => this.resolveCallerPosture(...a),
      resolveHopWithheldFields: (...a) => this.resolveHopWithheldFields(...a),
      resolveOperationPrincipals: (...a) => this.resolveOperationPrincipals(...a),
    };
    return fieldWriteVerdict.call(host, ctx, ql, object, operation, context, rows);
  }

  /**
   * Resolve a controlled_by_parent object's master-detail relation (the FK field
   * key + the master object name), or null. Cached.
   *
   * [ADR-0055 §1 · #23100, maintainer ruling B] The master is the object's ONE
   * `master_detail` field declared `required: true` that names a reference — and
   * nothing else. Zero such fields, or two or more, resolve `null`, which both
   * halves already treat as fail-closed: the read leg answers `RLS_DENY_FILTER`
   * and the write leg throws `MasterDetailRelationMissingError` (422
   * INVALID_METADATA). This used to be a three-tier fallback — a required
   * `master_detail`, else ANY `master_detail`, else a required `lookup`, the
   * first match by field order within a tier — and ADR-0055 §1 recorded only
   * the first tier. Ruling B retired the second and third (ADR-0049
   * enforce-or-remove; step-18 semantic migration
   * `cbp-master-relation-tiers-retired`) and refused two candidates rather than
   * picking one by declaration order. The same sentence is judged by
   * `ObjectSchema`'s parse (`refuseControlledByParentWithoutOneMaster`) and by
   * `os lint` (`cbpMasterCandidates` in
   * `packages/lint/src/validate-security-posture.ts`); this reader keeps its own
   * read of it because it reads the unparsed registry — the reference-spelling
   * tolerance below is why — and ⛔ it must not grow a fallback tier back: a
   * relation the parse refuses must not be one this gate derives access from.
   *
   * ⚠️ Amended by ruling A of #30905 (ADR-0055 §1 as amended): with no
   * required one, the object's ONLY `master_detail`, declared
   * `required: false`, resolves too — an OPTIONAL master
   * ({@link CbpRelation.optional}), picked by the spec's own resolver
   * (`controlledByParentMasterOf`, which the parse judges with). An omitted
   * `required` is not `false` on this unparsed read, so such an object still
   * resolves `null`, as before.
   *
   * A `controlled_by_parent` object that resolves no relation is REPORTED, once
   * per object per cache generation ({@link SecurityPlugin.reportCbpMasterUnresolved}),
   * so a stored or raw-registered object that relied on a retired tier is not
   * denied in silence.
   *
   * [#8688] Also carries {@link CbpRelation.omissionRefusedByValidation} — the
   * one bit the insert leg's conditional stand-down turns on. It is resolved
   * HERE, from the same field def the relation itself came from, so the two can
   * never describe different fields.
   */
  private resolveCbpRelation(object: string): CbpRelation | null {
    // [#25223 cut 2] The body moved to `security-plugin-cbp-relation.ts` (see `CbpRelationHost`).
    const readCbpRelCache = () => this.cbpRelCache;
    const readQl = () => this.ql;
    const host: Pick<CbpRelationHost, 'cbpRelCache' | 'ql' | 'reportCbpMasterUnresolved' | 'reportOwnerMayEditWithoutOwnerColumn' | 'reportRejectedReferenceAlias'> = {
      get cbpRelCache() { return readCbpRelCache(); },
      get ql() { return readQl(); },
      reportCbpMasterUnresolved: (...a) => this.reportCbpMasterUnresolved(...a),
      reportOwnerMayEditWithoutOwnerColumn: (...a) => this.reportOwnerMayEditWithoutOwnerColumn(...a),
      reportRejectedReferenceAlias: (...a) => this.reportRejectedReferenceAlias(...a),
    };
    return resolveCbpRelation.call(host, object);
  }

  /**
   * [ADR-0055 §3 amendment · ruling 6398566164] Report that a
   * `controlled_by_parent` object declares
   * `sharing.controlledByParent.ownerMayEdit: true` while its registered
   * schema carries no `owner_id` column — `ownership` is `org` or
   * `none`, or the object is platform-managed — so the opt-in names
   * nobody and the gate keeps the master-edit rule for every caller.
   *
   * The parse cannot refuse this half (the injected-column plan lives in a
   * module that imports `object.zod.ts`, the cycle that file's attached-block
   * refusal stops at too), so it is said here, once per object per cache
   * generation, on the same channel and at the same granularity as
   * {@link SecurityPlugin.reportCbpMasterUnresolved}: the only call site is
   * `resolveCbpRelation`'s resolution body, which runs on a `cbpRelCache` miss
   * alone and re-arms when metadata changes. `warn`, not `error`, by the
   * degradation-log-level question: nothing claimed persisted is lost, and the
   * answer is the narrow one — the default rule, not a fall-open.
   */
  private reportOwnerMayEditWithoutOwnerColumn(object: string): void {
    // The body lives in `security-plugin-cbp-relation.ts` (see `CbpRelationHost`).
    const readLogger = () => this.logger;
    const host: Pick<CbpRelationHost, 'logger'> = {
      get logger() { return readLogger(); },
    };
    reportOwnerMayEditWithoutOwnerColumn.call(host, object);
  }

  /**
   * [ADR-0055 §1 · #23100] Report that a `controlled_by_parent` object resolved NO
   * master relation, so every read of it is denied and every write refused — and
   * say why, naming the retired tier the object relied on when that is the cause.
   *
   * The parse refuses the same shape (`ObjectSchema`, with the same prescription),
   * so an object reaching here unresolved came through a door that does not
   * parse — a raw `registerObject`, or a stored row the boot registered anyway
   * under its `[metadata_spec_invalid]` diagnostic. The read leg's denial is an
   * EMPTY result, indistinguishable from "no rows" to its caller, which is why
   * the reason is stated once here rather than left to be inferred.
   *
   * `warn`, not `error`, by the degradation-log-level question (AGENTS.md):
   * nothing claimed persisted is lost — the object is visibly unusable, every
   * write is refused to its caller with 422 INVALID_METADATA, and the denial is
   * the fail-closed answer, not a fall-back. Same granularity and channel as
   * {@link SecurityPlugin.reportRejectedReferenceAlias}: the only call site is
   * `resolveCbpRelation`'s resolution body, which runs on a `cbpRelCache` miss
   * alone, so it fires once per object and re-arms when metadata changes.
   */
  private reportCbpMasterUnresolved(
    object: string,
    entries: ReadonlyArray<readonly [string, any]>,
    requiredMasters: readonly string[],
  ): void {
    // [#25223 cut 2] The body moved to `security-plugin-cbp-relation.ts` (see `CbpRelationHost`).
    const readLogger = () => this.logger;
    const host: Pick<CbpRelationHost, 'logger'> = {
      get logger() { return readLogger(); },
    };
    reportCbpMasterUnresolved.call(host, object, entries, requiredMasters);
  }

  /**
   * Report that a `controlled_by_parent` master relation resolved ONLY because
   * {@link SecurityPlugin.resolveCbpRelation} still accepts a spelling
   * `@objectstack/spec` rejects (#11567) — the loud half of the deliberate
   * tolerance documented at that reader.
   *
   * ## Granularity: once per object, per cache generation — and that is the
   * ## cache's lifecycle rather than a second one invented here
   *
   * The only call site is inside `resolveCbpRelation`'s resolution body, which
   * runs ONLY on a `cbpRelCache` miss: every later read of the same object is
   * served from the cache and reports nothing. Two consequences, both of them
   * the reason this is the right granularity:
   *
   *   • ⛔ NOT per read. This sits under the RLS path, which runs per request
   *     per object — a per-read report would be a noise defect of its own, and
   *     a noisy channel is a channel operators filter out, which would make
   *     the tolerance silent again by a longer route.
   *   • It RE-ARMS on a metadata change, because the metadata-change
   *     subscription `start()` installs (`subscribeMetadataChangeInvalidation`)
   *     clears `cbpRelCache` alongside the
   *     other metadata-derived caches. That is exactly when an author wants to
   *     hear it: they just edited the metadata (Studio / AI authoring), so the
   *     next resolution reports the verdict on what they changed instead of
   *     staying quiet because a process-lifetime "already warned" set had been
   *     ticked at boot. A hand-rolled set would have to reproduce this
   *     invalidation to stay correct, and would silently rot the day another
   *     cache-clearing door was added.
   *
   * ## Why this is not a duplicate of the registry's own diagnostic
   *
   * `SchemaRegistry.registerObject` already prints a functional-completeness
   * line for such a field — `field/relationship-without-reference`, "the
   * consumer silently skips each one, so it reads 0/null/never-resolves". For
   * THIS consumer that is measurably false: the relation resolves, and the
   * object is enforced normally. So the registry's line is not the report this
   * seam needs — it fires at registration rather than at resolution, and it
   * describes a behaviour that is not the one this reader has. Correcting the
   * record where the resolution actually happens is the point.
   *
   * Reported through `this.logger`, the plugin's own {@link SecurityReportSink}
   * — the same channel and the same `warn?.(…)` spelling as every other report
   * site here, so an un-injected host still hears it on the console-backed
   * default (#10556, maintainer ruling 2026-08-24). ⛔ No new channel: a
   * diagnostic surface invented for one message is a surface of its own.
   *
   * The text names the SPELLING as the defect and states that access is
   * unaffected, because both halves are load-bearing: an operator who reads
   * "rejected alias" and assumes something was denied would go looking for an
   * outage that did not happen.
   */
  private reportRejectedReferenceAlias(
    object: string,
    field: string,
    alias: string,
    master: string,
  ): void {
    // [#25223 cut 2] The body moved to `security-plugin-cbp-relation.ts` (see `CbpRelationHost`).
    const readLogger = () => this.logger;
    const host: Pick<CbpRelationHost, 'logger'> = {
      get logger() { return readLogger(); },
    };
    reportRejectedReferenceAlias.call(host, object, field, alias, master);
  }

  /**
   * ADR-0055 — master-detail "controlled by parent" READ derivation, answered
   * as the engine's `ReadableIds` leaf (ADR-0139 D6: `controlled_by_parent`
   * is the leaf's seventh consumer, in the end-state form).
   *
   * For an object whose `sharingModel` is `controlled_by_parent`, access is
   * derived from the master: the answer is `{ masterFK: { $in:
   * ReadableIds.of(master) } }` — "the ids of the master's records this
   * caller may read". The engine replaces the leaf at its executor boundary,
   * immediately before the driver call, with a scope it composes from THIS
   * service's own two halves of a read of the master, asked with the caller's
   * context exactly as it stands (`ObjectQL#composeReadableIdsAtBoundary`):
   *
   *   1. `canReadObject(master)` — the object-level read admission
   *      ({@link objectReadAdmission}); refused ⇒ `$in: []`, no detail is read;
   *   2. `getReadFilter(master)` — the master's row scope: its read RLS
   *      (tenant Layer 0 + policies), plugin-sharing's OWD / record-share
   *      visibility filter, and the master's OWN `controlled_by_parent`
   *      derivation, which is this method again and so another leaf — the
   *      chain composes recursively, one nested subquery per hop, inside the
   *      one statement the driver runs. The deny sentinel ⇒ `$in: []`.
   *
   * The driver compiles the composed leaf as `masterFK IN (SELECT id FROM
   * master WHERE scope AND tenant)` (ADR-0139 D3), so a detail read is one
   * statement whatever the master's cardinality: no master id list is
   * materialised, nothing is bound per master, and the dialect's variable
   * limit is never reached. Before this, the derivation pre-scanned the
   * master under a system context and bound every readable id into `$in` —
   * twice per request (find, then count), unbounded — so a child read answered
   * `DATABASE_ERROR` / 500 past ~32,800 masters (the dialect's bind limit), and
   * its CPU grew with the master table.
   *
   * [#33696 · ruling record 6893666857] One reader class reads without it:
   * a caller holding View All on the detail whose every master hop answers
   * unrestricted, over a REQUIRED master. For that caller the engine drops the
   * leaf instead of compiling it (`composeReadableIdsChain` step 5), and the
   * read also returns detail rows whose master is missing or empty. The drop
   * applies to reads only. While a write's middleware chain runs, every read
   * made on its behalf keeps the chain, so write paths answer exactly as
   * before: the predicate-write narrowing
   * ({@link readableRowsScopeForPredicateWrite}), the 2.8 gate's predicate
   * leg, the step-2.7 by-id read, and a hook's read. This method still writes
   * the leaf for every caller.
   *
   * [#5386] The master's scope is the SAME scope a direct find of the master
   * runs under, point for point: both halves above are the ones the engine
   * middleware chain ANDs into a direct read of the master, asked of the same
   * service, so the derived set cannot drift from the direct one. That
   * equality used to be re-established here by composing the halves by hand
   * (RLS, sharing, the master's own derivation) around a system-context scan;
   * it now follows from the engine asking this service's public doors.
   *
   * [ADR-0090 D10] A DELEGATED (on-behalf-of) caller is composed, not routed:
   * the engine asks both halves with the delegated context intact, and
   * `getReadFilter(master)` answers the ADR-0090 D10 intersection through
   * {@link computeDelegatedReadFilter} (ADR-0139 D5.1 as amended). The
   * middleware's delegator half writes the same leaf, so a delegated read
   * carries one subquery twice; the engine keeps it once in the statement.
   *
   * [ADR-0139 D1] The leaf is a READ scope and a write's predicate never
   * carries one: `null` for a write verb ({@link CBP_LEAF_READ_VERBS}). A
   * predicate write of a detail is narrowed to the rows the read door returns
   * for the caller's own predicate ({@link readableRowsScopeForPredicateWrite},
   * where this leaf composes) and judged per master by the 2.8 gate
   * ({@link assertControlledByParentWrite}, a verdict; the rows it judged are
   * the scope of a write it vouches for, ruling record 7073030861).
   *
   * [ADR-0139 D5.2 / D5.3] The two master shapes the engine composes no leaf
   * over — a master on another datasource, a master an object-scoped read
   * middleware narrows — are refused at boot (`ObjectQLPlugin`, on
   * `kernel:bootstrapped`), so no up-front routing to a bounded list is made
   * here: every `controlled_by_parent` object answers the leaf.
   *
   * A misconfigured object (not exactly one required master_detail to derive
   * from, ADR-0055 §1) answers the deny sentinel by reference (the engine
   * answers `$in: []` for it when it is a master's scope; a direct read of the
   * object matches no row). Returns null when the object is not
   * controlled_by_parent, or when the caller is the system.
   *
   * [ADR-0055 §1 and §2 as amended · #30905 ruling A] An OPTIONAL master
   * ({@link CbpRelation.optional}) answers one `$or` of two arms that never
   * share a row: the master arm above, unchanged, and a null-master arm for
   * the rows whose reference is empty — every such row for a holder of View
   * All on the detail (`permissionSets`; it opens nothing of the master arm),
   * else the caller's own (`owner_id` equal to the caller), else none (an
   * object without an `owner_id` column, {@link CbpRelation.ownerColumn}).
   * A queue row (ADR-0142, no owner) is therefore View All's alone. The `$or`
   * is this layer's answer, so every caller still ANDs it under the tenant
   * wall and beside the detail's own layers. A required master's leaf is
   * byte-identical to before. A cycle or a depth refusal still denies the
   * whole object, null-master rows too: the declared shape is the defect.
   *
   * [ADR-0055 amendment] The derivation COMPOSES ACROSS A CHAIN — a master
   * that is itself `controlled_by_parent` is scoped by ITS master, at every
   * level — and two guards bound the chain, both fail-CLOSED (`$in: []`, the
   * empty master set), never "no restriction", the direction that made the
   * unbounded form a security defect. Both are judged here over the REGISTRY
   * alone, before the leaf is written and before any store work
   * ({@link controlledByParentChainRefusal}), so the engine's own cycle and
   * depth refusals (`INTERNAL_ERROR` / 500, `READABLE_IDS_MAX_CHAIN_DEPTH`)
   * are never reached for a declared chain:
   *
   *   - **Cycle protection.** The walk carries the objects already on the
   *     chain and a chain that re-enters one (`A`'s master is `B`, `B`'s
   *     master is `A`, or an object mastered by itself) denies. Termination
   *     does not depend on the depth bound: the visited set is strictly
   *     growing over a finite schema registry.
   *   - **Depth bound** ({@link CBP_MAX_CHAIN_DEPTH}). A COST ceiling, not a
   *     semantic rule, and the engine's own cut — see the constant.
   */
  private computeControlledByParentFilter(
    object: string,
    /** The engine verb the answer is composed onto; a write verb answers `null` (ADR-0139 D1). */
    operation: string,
    context: any,
    /**
     * The permission sets resolved for `context`'s principal: read for View
     * All on the detail by an optional master's null-master arm, and by
     * nothing else (ADR-0055 §2 as amended).
     */
    permissionSets: PermissionSet[],
  ): Promise<Record<string, unknown> | null> {
    // [#25223 cut 4] The body moved to `security-plugin-cbp-read-filter.ts` (see `CbpReadFilterHost`).
    const readLogger = () => this.logger;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const host: Pick<CbpReadFilterHost, 'controlledByParentChainRefusal' | 'detailCompanyPart' | 'logger' | 'permissionEvaluator' | 'ql' | 'resolveCbpRelation'> = {
      controlledByParentChainRefusal: (...a) => this.controlledByParentChainRefusal(...a),
      detailCompanyPart: (...a) => this.detailCompanyPart(...a),
      get logger() { return readLogger(); },
      get permissionEvaluator() { return readPermissionEvaluator(); },
      get ql() { return readQl(); },
      resolveCbpRelation: (...a) => this.resolveCbpRelation(...a),
    };
    return computeControlledByParentFilter.call(host, object, operation, context, permissionSets);
  }

  /** [#48183] What a detail held to its own company asks of a row beside its master (`detail-company.ts`). */
  private detailCompanyPart(object: string, context: any, permissionSets: PermissionSet[]): Promise<Record<string, unknown> | null> {
    return detailCompanyPart.call(this.detailCompanyHost(), object, context, permissionSets);
  }

  /** [#48183] Is this person held to a company on the object, or on a master above it (`detail-company.ts`)? */
  private heldToADetailCompany(object: string, context: any, permissionSets: PermissionSet[]): Promise<boolean> {
    return heldToADetailCompany.call({
      declaresControlledByParent: (...a) => this.declaresControlledByParent(...a),
      resolveCbpRelation: (...a) => this.resolveCbpRelation(...a),
      detailCompanyPart: (...a) => this.detailCompanyPart(...a),
    }, object, context, permissionSets);
  }

  /** [#48183] Does that keep the row from this writer (`detail-company.ts`)? */
  private detailWithheldFromWriter(object: string, id: unknown, context: any, permissionSets: PermissionSet[]): Promise<boolean> {
    return detailWithheldFromWriter.call({
      declaresControlledByParent: (...a) => this.declaresControlledByParent(...a),
      resolveCbpRelation: (...a) => this.resolveCbpRelation(...a),
      detailCompanyPart: (...a) => this.detailCompanyPart(...a),
      readRowById: (...a) => this.readRowById(...a),
    }, object, id, context, permissionSets);
  }

  private detailCompanyHost(): Omit<DetailCompanyHost, 'readRowById'> {
    return {
      companyDepth: this.companyDepth,
      permissionEvaluator: this.permissionEvaluator,
      ql: this.ql,
      logger: this.logger,
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      resolveCbpRelation: (...a) => this.resolveCbpRelation(...a),
    };
  }

  /**
   * [ADR-0055 amendment] Walk the `controlled_by_parent` chain above `object`
   * through the registry — no store work, no security call — and name the
   * first guard it trips: a cycle, or the depth bound. `null` when the chain
   * is one the engine composes whole.
   *
   * The walk follows exactly the chain the engine's composition will follow:
   * each master that is itself `controlled_by_parent` contributes another leaf
   * to its own read scope, so the chain is the run of derived masters, and it
   * ends at the first master that governs its own rows, at a master the
   * registry does not hold, or at a derived master with no resolvable
   * relation (whose own derivation answers the deny sentinel, which the engine
   * answers `$in: []` — closed, and no refusal). `chain` is the objects on the
   * branch outermost first, the re-entered or over-depth master last — what
   * the refusal log prints.
   *
   * The depth cut is the engine's: a chain of {@link CBP_MAX_CHAIN_DEPTH}
   * derived objects composes (the read's object and up to seven derived
   * masters above it), and the next derived master is refused — here as the
   * empty master set, in the engine as its loud refusal of the same chain,
   * which this walk therefore pre-empts.
   */
  private controlledByParentChainRefusal(
    object: string,
    rel: CbpRelation,
  ): { kind: 'cycle' | 'depth'; chain: string[] } | null {
    // [#25223 cut 4] The body moved to `security-plugin-cbp-read-filter.ts` (see `CbpReadFilterHost`).
    const readQl = () => this.ql;
    const host: Pick<CbpReadFilterHost, 'ql' | 'resolveCbpRelation'> = {
      get ql() { return readQl(); },
      resolveCbpRelation: (...a) => this.resolveCbpRelation(...a),
    };
    return controlledByParentChainRefusal.call(host, object, rel);
  }

  /**
   * The CONTEXT prologue of the engine middleware: a context the operation may
   * not run under is refused here, before any gate, and every other context is
   * resolved to the permission sets every gate below composes with — the
   * principal's, and on a delegated context the delegator's too.
   *
   * Two callers, one prologue: the middleware itself, for every operation, and
   * {@link checkControlledByParentWrite}, which must refuse and resolve a
   * context exactly as the by-id update it answers for does.
   *
   * - [#21908] ADR-0096 D5 strict mode. No position, no explicit permission set
   *   and no user id, on a context that is not a system one: REFUSED, for every
   *   verb, before anything resolves and before the operation runs. This used
   *   to be the hand-off (`return next()`, ADR-0096 E1): no CRUD gate, no RLS,
   *   no FLS mask and no tenant Layer 0. The middleware's earlier gates still
   *   run first and keep their own refusals; the object-admission probes and
   *   the row scope read the same predicate ({@link isPrincipalLessContext}).
   * - Permission sets resolve from BOTH role names and explicit permission set
   *   names attached to the execution context. The resolution (incl. the
   *   implicit + post-resolution baseline fallback) is shared with the public
   *   getReadFilter service via resolvePermissionSetsForContext — keeping the
   *   find-path RLS and the analytics raw-SQL RLS provably in lock-step. A
   *   resolution failure fails CLOSED: it must DENY the request, never bypass
   *   the checks (that would let a degraded metadata service expose every
   *   tenant's data). System/bootstrap operations short-circuit before this is
   *   asked (`context.isSystem`), so reaching that branch means an
   *   authenticated user request whose RBAC/RLS could not be resolved — deny it
   *   and alert.
   * - [ADR-0090 D10 — agent intersection] When this principal acts ON BEHALF OF
   *   a user (an AI agent or a service), its effective permission is the
   *   INTERSECTION of its own grants and the delegator's grants — never the
   *   union (confused-deputy prevention). The delegator's effective permission
   *   sets resolve ONCE here; every gate AND-composes the two lists so the
   *   tighter of the two wins at each axis (CRUD, capabilities, FLS, depth,
   *   row-level using/check, VAMA). The whole thing is gated on the presence of
   *   the delegation LINK (not the `principalKind` label — a service acting for
   *   a user is the identical risk): on the ordinary non-delegated path
   *   `delegatorSets` stays null, every combine reduces to today's expression,
   *   no extra `ql` read happens, and behaviour is byte-identical. A dangling
   *   link (delegator deleted) fails CLOSED — see resolveDelegatorContext for
   *   why "empty sets" would be wrong (the additive baseline would resurrect
   *   access for a non-existent user).
   * - [#25063 · ADR-0090 D10] A delegated operation runs in the LIVE principal's
   *   active organization, and the delegator context inherits that organization
   *   (`resolveDelegatorContext` hands the delegator the organization the
   *   operation runs in). On a walled posture that is a precondition, never an
   *   assumption: when the delegator's own membership does not back the live
   *   organization, the operation is REFUSED here, for every verb. Left to run,
   *   the delegator's leg could not bound it: the inherited organization feeds
   *   the delegator's own wall, and a new row is placed in the live one, so an
   *   on-behalf-of write could land outside every organization the delegator
   *   belongs to. The test is `vetOrganizationClaim`, the one spelling of "a
   *   membership backs this organization", which answers the claim unchanged
   *   under `single`, asked through `delegatedOrganizationRefusal` [#25107]:
   *   the one ask every reader of a resolved delegator shares, so the probes,
   *   the field projections, the read scope and the explanation answer this
   *   refusal where it is made. A context with no active organization is not
   *   this rule's: its answers stay with ADR-0123 D2.
   */
  private resolveOperationPrincipals(
    operation: string,
    object: string,
    context: any,
  ): Promise<{ permissionSets: PermissionSet[]; delegatorSets: PermissionSet[] | null; delegatorContext: any }> {
    // [#25223 cut 6] The body moved to `security-plugin-operation-principals.ts` (see `OperationPrincipalsHost`).
    const readLogger = () => this.logger;
    const readQl = () => this.ql;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: Pick<OperationPrincipalsHost, 'logger' | 'ql' | 'refuseGuestWithoutOrganization' | 'resolvePermissionSetsForContext' | 'tenancyPosture'> = {
      get logger() { return readLogger(); },
      get ql() { return readQl(); },
      refuseGuestWithoutOrganization: (...a) => this.refuseGuestWithoutOrganization(...a),
      resolvePermissionSetsForContext: (...a) => this.resolvePermissionSetsForContext(...a),
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return resolveOperationPrincipals.call(host, operation, object, context);
  }

  /**
   * [ADR-0090 D10] The delegator an on-behalf-of context acts for, vetted
   * with the prologue's own refusals ({@link resolveOperationPrincipals}):
   * its context, or `null` for a context that acts for nobody. Read by the
   * organization wall an app-authored elevation meets
   * (`app-automation-organization-wall.ts`), which hands its own resolution as
   * `resolve`.
   */
  private resolveVettedDelegator(
    operation: string,
    object: string,
    context: any,
    resolve?: (context: any) => Promise<DelegatorResolution>,
  ): Promise<any | null> {
    // The body lives in `security-plugin-operation-principals.ts` (see `OperationPrincipalsHost`).
    const readLogger = () => this.logger;
    const readQl = () => this.ql;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: Pick<OperationPrincipalsHost, 'logger' | 'ql' | 'tenancyPosture'> = {
      get logger() { return readLogger(); },
      get ql() { return readQl(); },
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return resolveVettedDelegator.call(host, operation, object, context, resolve);
  }

  /**
   * [ADR-0138 D4] The located refusal: a GUEST that reaches a data operation
   * acting in no organization, on a deployment where the guest entry's
   * organization step refuses — a wall, several organizations, or none.
   *
   * Raised HERE, at the CRUD gate, because this is where the guest's
   * organization matters (D4 item 3: to resolve its grants and to scope its
   * data operation). The guest entry cannot raise it: the runtime face
   * assembles the guest envelope for every sessionless request before any
   * route is matched, so a refusal there would replace every anonymous 401 and
   * reach the flow door D4 leaves alone. The entry instead records nothing it
   * cannot use — no organization and no set (`resolveAuthzContext`) — and this
   * gate asks the SAME step (`resolveGuestOrganization`, one step, two askers)
   * for a guest that carries no organization. Before any set is resolved: where
   * D4 refuses, D3 is never reached (D3 item 7). And ahead of the prologue's
   * fail-closed `catch` on purpose: that net turns every throw of the set
   * resolution into a generic `PERMISSION_DENIED`, which is the disguise the
   * located refusal removes.
   *
   * A guest that carries an organization was derived one by the entry, and a
   * decision other than `refuse` (`derived`, or a composition with no
   * organization object) leaves the guest to the gate as it is — denied while
   * it holds no set (D3 item 2).
   */
  private refuseGuestWithoutOrganization(context: any, operation: string, object: string): Promise<void> {
    // [#25223 cut 6] The body moved to `security-plugin-operation-principals.ts` (see `OperationPrincipalsHost`).
    const readLogger = () => this.logger;
    const readQl = () => this.ql;
    const readTenancyPosture = () => this.tenancyPosture;
    const host: Pick<OperationPrincipalsHost, 'guestOrganizationRefusalWarned' | 'logger' | 'ql' | 'tenancyPosture'> = {
      guestOrganizationRefusalWarned: this.guestOrganizationRefusalWarned,
      get logger() { return readLogger(); },
      get ql() { return readQl(); },
      get tenancyPosture() { return readTenancyPosture(); },
    };
    return refuseGuestWithoutOrganization.call(host, context, operation, object);
  }

  /**
   * [ADR-0055] `ISecurityService.checkControlledByParentWrite` — what the
   * master-detail write check answers for a by-id UPDATE of `recordId` on
   * `object` by `context`, for a gate outside the write path (the
   * `sys_attachment` and `sys_comment` parent gates) that must judge a record as
   * its own update is judged.
   *
   * It is the write path's composition, run, never re-derived: the context is
   * refused or resolved by {@link resolveOperationPrincipals} (the middleware's
   * own prologue), and the check is {@link assertControlledByParentWrite}, run
   * for the principal's sets and then, on a delegated context, for the
   * delegator's — step 2.8's two calls, in step 2.8's order, so the first
   * refusal is the answer. Its outcome is read off what that check throws
   * ({@link controlledByParentWriteOutcomeOf}): a leg-tagged refusal is `deny`,
   * the three non-verdict errors are `unresolvable`, and anything else — a store
   * fault, a refusal of the context — rejects unchanged.
   *
   * Two places where it does not mirror step 2.8's GUARD, both deliberate:
   *
   * - `permissionSets.length > 0`. A principal whose sets resolve to none is
   *   judged over that empty list, as the contract declares (ADR-0056 D2): it
   *   holds no `update` grant on any master, so it answers `deny` on
   *   `object_permission`. On the write path the same principal never reaches
   *   step 2.8 because the object-level CRUD gate refuses it first.
   * - `!!context.userId`. A principal with positions or sets and no user id
   *   (the guest envelope) skips step 2.8 on the write path; here the check runs
   *   for it. Mirroring the guard would answer `allow` for a master nothing
   *   measured, which the contract's `allow` does not cover (it is a system
   *   context or every leg passing), and it would hand a REFUSING gate an
   *   abstention dressed as a pass. Not mirroring it cannot widen anything: the
   *   member's every non-`allow` outcome refuses, and the record's own update
   *   already refuses that principal at the object-level gate (guest bindings
   *   refuse `allowEdit`), so the parity of the overall answer holds.
   *
   * A system context answers `allow` (the write path's very first exit), and an
   * object that does not declare `controlled_by_parent` answers
   * `not_applicable` once the context has been admitted.
   */
  private checkControlledByParentWrite(
    object: string,
    recordId: string,
    context?: any,
  ): Promise<ControlledByParentWriteOutcome> {
    // [#25223 cut 3] The body moved to `security-plugin-cbp-write-gate.ts` (see `CbpWriteGateHost`).
    const host: Pick<CbpWriteGateHost, 'assertControlledByParentWrite' | 'declaresControlledByParent' | 'resolveOperationPrincipals'> = {
      assertControlledByParentWrite: (...a) => this.assertControlledByParentWrite(...a),
      declaresControlledByParent: (...a) => this.declaresControlledByParent(...a),
      resolveOperationPrincipals: (...a) => this.resolveOperationPrincipals(...a),
    };
    return checkControlledByParentWrite.call(host, object, recordId, context);
  }

  /**
   * ADR-0055 — master-detail "controlled by parent" WRITE enforcement.
   *
   * A by-id write (insert/update/delete) to a controlled_by_parent detail
   * requires EDIT access to its master: the caller must hold CRUD `update` on the
   * master object AND the master row must be reachable under BOTH halves of the
   * master's own record-level write gate —
   *
   *   1. the master's write RLS (`computeRlsFilter(master, 'update')`), and
   *   2. plugin-sharing's per-record edit gate (`resolveSharingCanEdit` →
   *      `canEdit`: ownership widened by write DEPTH, an `edit`-level
   *      `sys_record_share` grant, or the `modifyAllRecords` bypass).
   *
   * This is the write-side companion to the read derivation — the RLS read filter
   * never applies to a by-id write (the #1994 class), so without this a member
   * could mutate a detail under a master they cannot edit. Throws on denial;
   * no-op when the object is not controlled_by_parent.
   *
   * [#5386] Half 2 used to be missing, and half 1 is CONDITIONAL: a master with
   * no authored write RLS compiles to a null filter, which skipped the row check
   * entirely — so any holder of object-level `update` on the master could write
   * details under masters they could neither read nor edit. The sharing gate is
   * therefore asked UNCONDITIONALLY, not only when half 1 produced a filter.
   *
   * [commit 498f4e884] Half 1 composes the master's write RLS with the SAME ownership
   * authority the by-id write pre-image gate does — `resolveSharingWriteVerdict`
   * on the master row, and the platform ownership floor comes off on `allow`
   * (maintainer ruling 2026-08-15, direction 1). Before that, the floor stood
   * here and was dropped there, so the same principal was permitted to PATCH a
   * master by id and refused on its children: the #8679 divergence one leg over,
   * with the same resolution — one composition rather than two kept in agreement
   * by hand. It WIDENS who may write details: a principal whose sharing verdict
   * on the master is `allow` (ownership at write DEPTH, an `edit`-level
   * `sys_record_share`, `modifyAllRecords`) now reaches the master's children,
   * which is exactly the set that already reaches the master itself.
   *
   * [ADR-0055 amendment] The gate WALKS THE CHAIN. Its three legs used to run once, on the
   * immediate master, and every one of them passes vacuously when that master is
   * itself `controlled_by_parent`: it authors no write RLS, and the sharing leg
   * asks `canEdit`, which answers `abstain` for it — `effectiveSharingModel`
   * maps `controlled_by_parent` to `public`. ⛔ `abstain` is NOT `deny`, so
   * `canEdit` returned `true` for every master row and a detail two levels down
   * was writable org-wide. The legs now run on each hop until a master that
   * governs its own rows is reached, with the same cycle protection and depth
   * bound ({@link CBP_MAX_CHAIN_DEPTH}) the read derivation carries, and each
   * additional refusal is an authorization verdict in #7474's own envelope.
   * ⛔ Not a blanket refusal for chained declarations: the single-level case is
   * the loop's first iteration and its answer is byte-for-byte the old one.
   *
   * [#25012] EVERY write shape asks it. A write that addresses no single row —
   * the engine's predicate path, which `extractSingleId` cannot name a target
   * for — is judged per MASTER: the gate collects the masters of the detail
   * rows the caller's own predicate selects and the caller can read
   * ({@link controlledByParentPredicateWriteMasters}), and runs the same chain
   * walk on each ({@link assertControlledByParentChainEditable}). The first
   * refusal is the answer, in the by-id leg's own envelope, and nothing is
   * written. It is a VERDICT, never a scope: no master set is composed into the
   * write's predicate (ADR-0055 §2's master id set is the READ scope, and its
   * mechanism is decided on its own record), so a write that selects one such
   * row writes none of them. A write whose rows all sit under masters the caller
   * may edit lands exactly as before: the read scope, the platform ownership
   * floor and the detail's own write policy still decide which of them it
   * writes, and nothing here vouches the floor away.
   *
   * [#25044] …and on every shape it asks EVERY master the write involves, not
   * one of them. §3 reads a create's master from "the master id in the
   * incoming body"; on every other shape that id, when the body carries one,
   * is a master the write involves beside the one (on the predicate path, the
   * ones) its rows are stored under, so the same walk is asked of it too,
   * after the stored master's question, which is unchanged. The refusal is
   * the by-id leg's own envelope and nothing is written. An insert's master
   * already IS its body's and is asked once; a body naming a master already
   * asked is not asked again; and a predicate write that selects no row the
   * caller can read involves no master at all.
   *
   * [#25049] …a BATCH create's included. Its body is one record per row and
   * each row names its own master, so the same walk is asked of every master
   * the rows name — once per master, in row order — before anything is
   * written. The first refusal is the answer, in the by-id leg's own envelope,
   * and nothing is written. The empty-master branch then answers the batch
   * exactly as it did before, since it reads no master off an array: it
   * stands down where required-field validation judges each row that names
   * none, and refuses the batch whole otherwise.
   *
   * [#25049] And a write never EMPTIES the master reference. §1 derives a
   * detail's access from exactly one required master, so a row whose
   * reference an update sets to null has no master to derive it from, and no
   * principal's read can match it. That is the empty-master condition below,
   * met on an update's body, and it is answered the same way: handed to
   * required-field validation where validation judges the same field, and
   * refused `422` otherwise — after the stored masters' question, so a master
   * the caller may not edit is still the answer there.
   *
   * [ADR-0055 §3 as amended · #30905 ruling A] …unless the master is OPTIONAL
   * ({@link CbpRelation.optional}): a row may then name none, and is its
   * owner's. The gate judges such a row instead of refusing it:
   *
   *  - an insert that names no master is admitted (the detail's own `create`
   *    grant has been asked, and its creator becomes its owner);
   *  - a write of a stored row that names none — a by-id write, each row a
   *    predicate write selects, and a master on the chain walk whose own
   *    master is empty — is admitted for the row's OWNER (`owner_id` equal to
   *    the principal) and for a holder of Modify All on its object, and
   *    refused `403 PERMISSION_DENIED` for every other principal, on the
   *    `master_chain` leg; a row with no owner, and every row of an object
   *    with no `owner_id` column, is Modify All's alone. On an on-behalf-of
   *    write both passes ask it, each of its own principal;
   *  - a body that NAMES a master on such a row asks edit on that master, as
   *    re-pointing does; a body that EMPTIES an optional master asks edit on
   *    the master it leaves (the §3 walk), and the opt-in owner leg
   *    ({@link CbpRelation.ownerMayEdit}) never admits it.
   *
   * Step 2.7 hands the platform ownership floor of every by-id write of a
   * `controlled_by_parent` detail to this gate (`masterGateCoversThisWrite`),
   * null-master rows included, so the owner rule here is what refuses a
   * principal who only reads such a row. A required master's answers are
   * unchanged, byte for byte.
   *
   * [#7474] SIX conditions refuse a write here, and they are NOT one verdict.
   * Three are genuine authorization answers (no object-level `update` on the
   * master, the master row outside the caller's write RLS, no `edit`-level
   * share grant) and answer `403 PERMISSION_DENIED` with the sentence above.
   * Three are not answers about access at all, and used to borrow that same
   * sentence — telling a caller they lacked access to a record when the truth
   * was a broken declaration, a deleted row, or a null FK, with a remedy
   * ("ask whoever owns the parent record") that could not fix any of them:
   *
   *   - `controlled_by_parent` with no `master_detail` relation → `422
   *     INVALID_METADATA` ({@link MasterDetailRelationMissingError})
   *   - the target row does not exist → `404 RECORD_NOT_FOUND`
   *     ({@link DetailRecordNotFoundError})
   *   - the detail's master reference is empty, or an update's body empties
   *     it → `422 MISSING_REQUIRED_FIELD` ({@link MasterReferenceMissingError})
   *     — for a REQUIRED master; an optional master's empty reference is a
   *     verdict, the owner rule above
   *
   * [#8688] The last of those three has since NARROWED, by the maintainer
   * ruling of 2026-08-15: on an `insert` whose master FK is absent, this gate
   * STANDS DOWN when required-field validation provably covers the same
   * omission (`master_detail` + `required: true`, not `readonly`/`system` —
   * {@link CbpRelation.omissionRefusedByValidation}), so the caller gets the
   * platform's ordinary `400 VALIDATION_FAILED` with `fields[]` instead. It
   * keeps answering `422` for the three shapes validation does not cover, and
   * for the stored-row shape on any other by-id write. See the branch itself.
   * An update whose body empties the reference is the insert shape's twin and
   * is answered by the same rule (#25049).
   *
   * [#25095] The first of them has a sibling, answered before any master is
   * asked: a relation whose one master reference is `readonly` or `system`
   * ({@link CbpRelation.masterNotWritable}) refuses every write that sets it,
   * every insert and every update whose body carries the key, `422
   * INVALID_METADATA` ({@link MasterReferenceNotWritableError}), with the
   * parse's own refusal of the declaration.
   *
   * [#7505] A seventh outcome is not a leg of this gate at all: if the store
   * cannot be read, the engine's own error propagates (typically
   * `ERR_DATASOURCE_UNAVAILABLE` → `503`) and this gate answers nothing. It
   * used to answer the 404 above, because the existence probe flattened a
   * fault into "absent" — the one thing an outage must never be reported as.
   *
   * [ADR-0055 §3] Every `403` above is decided on the master the STORED
   * reference names, whatever the caller may read, and worded by what the
   * caller may read: a caller whose field-level security does not let them
   * read the detail's master reference ({@link getReadableFields}, failing
   * closed) gets the same `403 PERMISSION_DENIED`, for the same leg, with a
   * sentence that names no master, no master record and no leg. A caller who
   * can read the reference gets the specific sentence.
   */
  private assertControlledByParentWrite(
    permissionSets: PermissionSet[],
    object: string,
    operation: string,
    opCtx: any,
    context: any,
  ): Promise<void> {
    // [#25223 cut 3] The body moved to `security-plugin-cbp-write-gate.ts` (see `CbpWriteGateHost`).
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const host: Pick<CbpWriteGateHost, 'assertControlledByParentChainEditable' | 'controlledByParentPredicateWriteMasters' | 'declaresControlledByParent' | 'detailWithheldFromWriter' | 'extractSingleId' | 'getReadableFields' | 'permissionEvaluator' | 'readRowById' | 'resolveCbpRelation'> = {
      assertControlledByParentChainEditable: (...a) => this.assertControlledByParentChainEditable(...a),
      controlledByParentPredicateWriteMasters: (...a) => this.controlledByParentPredicateWriteMasters(...a),
      declaresControlledByParent: (...a) => this.declaresControlledByParent(...a),
      detailWithheldFromWriter: (...a) => this.detailWithheldFromWriter(...a),
      extractSingleId: (...a) => this.extractSingleId(...a),
      getReadableFields: (...a) => this.getReadableFields(...a),
      get permissionEvaluator() { return readPermissionEvaluator(); },
      readRowById: (...a) => this.readRowById(...a),
      resolveCbpRelation: (...a) => this.resolveCbpRelation(...a),
    };
    // [#44501] The gate judges a write: what the caller reads only as a pending approver admits none.
    return askedByAWrite(() => assertControlledByParentWrite.call(host, permissionSets, object, operation, opCtx, context));
  }

  /**
   * [ADR-0055 amendment / #25012] The chain walk of
   * {@link assertControlledByParentWrite}: the three master-edit legs
   * ({@link assertMasterRowEditable}) run on ONE master row, then on that
   * master's own master, hop by hop, until a master that governs its own rows
   * is reached — with the cycle guard and the depth bound
   * ({@link CBP_MAX_CHAIN_DEPTH}), each failing closed.
   *
   * ⚠️ Extraction, not a rewrite — the body is the walk the gate ran inline,
   * moved verbatim so that the gate can run it once per master: once for an
   * insert or a by-id write, once for each master a predicate write selects
   * rows under ({@link controlledByParentPredicateWriteMasters}), once more
   * for a master the write's body names that is not among those (#25044), and
   * once for each master a batch create's rows name (#25049).
   * There must stay exactly one walk, for the reason
   * {@link assertMasterRowEditable} gives for its legs.
   *
   * `masterEditDenied` / `denyMasterEdit` are the gate's own refusal builders,
   * passed in rather than rebuilt so every refusal, at every hop and for every
   * write shape, names the CALLER's object and operation (#7474's envelope)
   * and records its leg ({@link MASTER_EDIT_DENIAL_LEG}).
   *
   * [ADR-0055 §3 as amended · #30905 ruling A] A master that is itself
   * `controlled_by_parent` with an OPTIONAL master of its own, and names none,
   * ends the chain: the walk asks of it the owner rule a write of that row is
   * asked (its owner, or Modify All on its object), and refuses on the
   * `master_chain` leg otherwise. A required master left empty is refused on
   * that leg as before.
   */
  private assertControlledByParentChainEditable(
    permissionSets: PermissionSet[],
    object: string,
    rel: CbpRelation,
    masterId: unknown,
    context: any,
    opCtx: any,
    masterEditDenied: MasterGateDenial,
    denyMasterEdit: (leg: ControlledByParentWriteDenialLeg, reason: string, recordId?: unknown) => never,
  ): Promise<void> {
    // [#25223 cut 3] The body moved to `security-plugin-cbp-write-gate.ts` (see `CbpWriteGateHost`).
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const host: Pick<CbpWriteGateHost, 'assertMasterRowEditable' | 'declaresControlledByParent' | 'detailWithheldFromWriter' | 'permissionEvaluator' | 'readRowById' | 'resolveCbpRelation'> = {
      assertMasterRowEditable: (...a) => this.assertMasterRowEditable(...a),
      declaresControlledByParent: (...a) => this.declaresControlledByParent(...a),
      detailWithheldFromWriter: (...a) => this.detailWithheldFromWriter(...a),
      get permissionEvaluator() { return readPermissionEvaluator(); },
      readRowById: (...a) => this.readRowById(...a),
      resolveCbpRelation: (...a) => this.resolveCbpRelation(...a),
    };
    return assertControlledByParentChainEditable.call(host, permissionSets, object, rel, masterId, context, opCtx, masterEditDenied, denyMasterEdit);
  }

  /**
   * [#25012 / ADR-0055 §3] The masters a write that addresses no single row
   * would write details under — what {@link assertControlledByParentWrite}
   * judges on the engine's predicate path, one chain walk per master.
   *
   * WHICH ROWS. The detail rows the caller's own predicate selects AND the
   * caller can read, asked through the read door under the request's context —
   * the read question the write doors narrow a predicate write's matched set to
   * ({@link readableRowsScopeForPredicateWrite}), so every row that write can
   * reach is among them. They can be MORE than it writes: the write-class
   * scopes (the detail's own write policy, and the platform ownership floor
   * on a write this gate does not vouch for, or in the own sets of a caller
   * who acts for someone) still
   * leave some of them unwritten, and a row among them under a master the
   * caller may not edit refuses the write all the same. The caller named that
   * row and can read it, and its master too (the detail's read scope is the
   * readable-master set), so the refusal discloses nothing the read door does
   * not. A row the caller cannot read is never judged: it is not matched.
   *
   * Three outcomes:
   *
   *  - the distinct master ids of those rows — an empty list when the predicate
   *    selects no row the caller can read, and nothing is refused;
   *  - ABOVE {@link PREDICATE_WRITE_READABLE_ID_CAP} rows, the refusal the read
   *    narrowing answers for the same count ({@link predicateWriteReadableCapError}):
   *    masters of rows that were never enumerated cannot be judged;
   *  - the read door's own refusal, PROPAGATED as raised — a declared 4xx (the
   *    detail's read grant withheld, a predicate the read guard or the driver
   *    refuses) or a store fault. ⛔ Never read as "no rows": a write whose rows
   *    cannot be enumerated cannot have their masters judged, and admitting it
   *    would be the unjudged write this leg exists to close.
   *
   * Each row's master reference is then read as SYSTEM, as the by-id leg reads
   * its one target row's: only the reference's value is needed, and a field
   * rule hiding it from the caller must not hide the master from this gate. A
   * row whose reference is empty answers the by-id leg's stored-row refusal
   * ({@link MasterReferenceMissingError}, `422`) when the master is required.
   *
   * [ADR-0055 §3 as amended · #30905 ruling A] When the master is OPTIONAL
   * ({@link CbpRelation.optional}) such a row is not refused here: it is
   * returned among `nullMasterRows`, with its `owner_id` read beside the
   * reference where the object carries one, and the gate judges each by the
   * owner rule a by-id write of it meets. The answer is the
   * {@link CbpPredicateWriteSelection}: the distinct masters, and those rows.
   */
  private controlledByParentPredicateWriteMasters(
    object: string,
    operation: string,
    rel: CbpRelation,
    opCtx: any,
  ): Promise<CbpPredicateWriteSelection> {
    // [#25223 cut 3] The body moved to `security-plugin-cbp-write-gate.ts` (see `CbpWriteGateHost`).
    const readQl = () => this.ql;
    const host: Pick<CbpWriteGateHost, 'ql'> = {
      get ql() { return readQl(); },
    };
    return controlledByParentPredicateWriteMasters.call(host, object, operation, rel, opCtx);
  }

  /**
   * [#5386 / commit 498f4e884 / #8679] The three legs that decide whether ONE principal may
   * EDIT ONE master row — extracted verbatim from
   * {@link SecurityPlugin.assertControlledByParentWrite} so that the ADR-0055 amendment's
   * chain walk can run them on every hop instead of only the first.
   *
   * ⚠️ Extraction, not a rewrite: the parameter is the `CbpRelation` itself, so
   * the body still reads `rel.master` and the diff is a re-indentation. That is
   * deliberate — this is a permission composition, and the failure mode this
   * whole family produces is a SECOND copy of one that drifts from the first.
   * There must stay exactly one.
   *
   * `denyMasterEdit` is passed in rather than rebuilt so every refusal, at every
   * hop, keeps naming the CALLER's object and operation (#7474's envelope).
   */
  private assertMasterRowEditable(
    permissionSets: PermissionSet[],
    rel: CbpRelation,
    masterId: unknown,
    context: any,
    opCtx: any,
    denyMasterEdit: (leg: ControlledByParentWriteDenialLeg, reason: string, recordId?: unknown) => never,
  ): Promise<void> {
    // [#25223 cut 3] The body moved to `security-plugin-cbp-write-gate.ts` (see `CbpWriteGateHost`).
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const host: Pick<CbpWriteGateHost, 'checkAuthoredRowWrite' | 'collectRLSPolicies' | 'computeRlsFilter' | 'declaresControlledByParent' | 'delegatorOwnWriteFloorOptions' | 'getObjectSecurityMeta' | 'permissionEvaluator' | 'ql' | 'resolveSharingCanEdit' | 'resolveSharingWriteVerdict'> = {
      checkAuthoredRowWrite: (...a) => this.checkAuthoredRowWrite(...a),
      collectRLSPolicies: (...a) => this.collectRLSPolicies(...a),
      computeRlsFilter: (...a) => this.computeRlsFilter(...a),
      declaresControlledByParent: (...a) => this.declaresControlledByParent(...a),
      delegatorOwnWriteFloorOptions: (...a) => this.delegatorOwnWriteFloorOptions(...a),
      getObjectSecurityMeta: (...a) => this.getObjectSecurityMeta(...a),
      get permissionEvaluator() { return readPermissionEvaluator(); },
      get ql() { return readQl(); },
      resolveSharingCanEdit: (...a) => this.resolveSharingCanEdit(...a),
      resolveSharingWriteVerdict: (...a) => this.resolveSharingWriteVerdict(...a),
    };
    return assertMasterRowEditable.call(host, permissionSets, rel, masterId, context, opCtx, denyMasterEdit);
  }

  /**
   * The row-level security policies that apply to `objectName` for
   * `operation`: the one collection every reader composes from — the read
   * door's Layer 1, the by-id pre-image gate, the bulk write filter, the
   * post-image check, `checkAuthoredRowWrite` and explain.
   *
   * [#24164 ruling E′, item 2] When no held set carries a row policy for this
   * object and operation, the object's declared default row scope
   * (`ObjectSchema.defaultRowScope`) applies in its place:
   *  - "carries" is this collection's own emptiness, after the ADR-0105 D3
   *    admission, `enabled`, the `positions` domain and `'*'` matching, so a
   *    held `'*'` policy counts and a held policy for another operation does
   *    not (`object-default-row-scope.ts` states the reading);
   *  - an authored set policy is used as authored: the default is never added
   *    to a non-empty collection;
   *  - the default takes the path a held policy takes from the admission on,
   *    so its `using` / `check` compile, and fail closed, exactly as an
   *    authored policy's do;
   *  - a superuser-bypass principal never reaches this method (the bypass is
   *    decided by the caller, before the collection), and an object that
   *    declares no default collects exactly what it collected before;
   *  - [ruling 6278784335 on #24341, letter B] a delegated principal's own
   *    leg ({@link isDelegatedPrincipalLeg} on `principal`, the context the
   *    collection is for) never collects the default: its sets are a
   *    capability ceiling carrying no row policy (ADR-0090 D10), and its row
   *    bound is the delegator's leg, which collects the default as any
   *    principal's does.
   */
  private collectRLSPolicies(
    permissionSets: PermissionSet[],
    objectName: string,
    operation: string,
    heldPositions: string[] | undefined,
    principal: unknown,
  ): RowLevelSecurityPolicy[] {
    // [#25223 cut 1] The body moved to `security-plugin-object-inputs.ts` (see `ObjectInputsHost`).
    const readQl = () => this.ql;
    const readRlsCompiler = () => this.rlsCompiler;
    const host: Pick<ObjectInputsHost, 'admitCollectedPolicy' | 'ownershipFloorAlternates' | 'ql' | 'rlsCompiler'> = {
      admitCollectedPolicy: (...a) => this.admitCollectedPolicy(...a),
      ownershipFloorAlternates: this.ownershipFloorAlternates,
      get ql() { return readQl(); },
      get rlsCompiler() { return readRlsCompiler(); },
    };
    return collectRLSPolicies.call(host, permissionSets, objectName, operation, heldPositions, principal);
  }

  /**
   * [ADR-0105 D3] Whether one policy enters the collection under this
   * deployment's tenancy posture. When org isolation is NOT active, the tenant
   * policies the PLATFORM itself ships are stripped — there is no meaningful
   * active organization to compare against, so they would match zero rows (or
   * be dropped by the field-existence safety net) for no benefit.
   *
   * Provenance, not pattern-matching (finding F1): the former substring test
   * on `current_user.organization_id` also swallowed app-authored policies,
   * silently unenforcing a declared security property. An authored policy now
   * always reaches the compiler and fails closed there, where the operator can
   * see it.
   *
   * An object's default row scope passes the same test, so a default that
   * spells a shipped tenant policy is stripped exactly as that policy's set
   * copy is (the provenance key is `(object, name, using)`).
   */
  private admitCollectedPolicy(policy: RowLevelSecurityPolicy, objectName: string): boolean {
    // [#25223 cut 1] The body moved to `security-plugin-object-inputs.ts` (see `ObjectInputsHost`).
    const readOrgScopingEnabled = () => this.orgScopingEnabled;
    const host: Pick<ObjectInputsHost, 'orgScopingEnabled' | 'warnAuthoredTenantPolicyOnce'> = {
      get orgScopingEnabled() { return readOrgScopingEnabled(); },
      warnAuthoredTenantPolicyOnce: (...a) => this.warnAuthoredTenantPolicyOnce(...a),
    };
    return admitCollectedPolicy.call(host, policy, objectName);
  }

  /**
   * [ADR-0105 D3] Explain, once per policy, why an app-authored tenant-scoped
   * policy will match zero rows: it references the active organization but this
   * deployment has no org isolation, so `current_user.organization_id` resolves
   * to nothing and the policy fails closed at compile time. The policy is NOT
   * dropped — a declared security property stays declared (ADR-0049); this is
   * the operator-visible half of that contract.
   */
  private warnAuthoredTenantPolicyOnce(
    policy: RowLevelSecurityPolicy,
    objectName: string,
  ): void {
    // [#25223 cut 1] The body moved to `security-plugin-object-inputs.ts` (see `ObjectInputsHost`).
    const readLogger = () => this.logger;
    const host: Pick<ObjectInputsHost, 'logger' | 'warnedAuthoredTenantPolicies'> = {
      get logger() { return readLogger(); },
      warnedAuthoredTenantPolicies: this.warnedAuthoredTenantPolicies,
    };
    warnAuthoredTenantPolicyOnce.call(host, policy, objectName);
  }

  /**
   * [ADR-0066 D2/D3] Resolve and cache the object's security posture: whether it
   * is `private` (access.default), platform-global (tenancy disabled), and its
   * `requiredPermissions` capability contract. Prefers the live ObjectQL schema
   * (reflects registry-time augmentation) and falls back to the metadata service.
   *
   * [#3545] When NEITHER source resolves the object, the returned values are
   * defaults rather than declarations, and it is flagged `unresolved: true`. The
   * defaults are NOT safe to make an access decision from — each is the
   * permissive end of its axis — so callers that gate access must fail closed on
   * the flag instead of consuming the defaults. Only positive resolutions are
   * cached, so a transient boot miss is retried on the next call.
   */
  private async getObjectSecurityMeta(
    object: string,
  ): Promise<ObjectSecurityMeta> {
    const cached = this.objectSecurityMetaCache.get(object);
    if (cached) return cached;
    let obj: any = typeof this.ql?.getSchema === 'function' ? this.ql.getSchema(object) : null;
    if (!obj) {
      try { obj = await this.metadata?.get?.('object', object); } catch { obj = null; }
    }
    // [ADR-0066 D3] Per-field capability requirements: { fieldName -> capability[] }.
    const fieldRequiredPermissions: Record<string, string[]> = {};
    // [#8993] Per-field partial-masking rules: { fieldName -> FieldMaskingRule }.
    const fieldMaskingRules: Record<string, FieldMaskingRule> = {};
    const collectMaskingRule = (fname: string, fdef: any) => {
      const raw = fdef?.maskingRule;
      if (raw === undefined || raw === null) return;
      const parsed = FieldMaskingRuleSchema.safeParse(raw);
      if (parsed.success) {
        fieldMaskingRules[fname] = parsed.data;
      } else {
        // Fail CLOSED: a declared-but-unparseable masking rule degrades to a
        // FULL mask, never to the unmasked value. (The spec parse rejects such
        // declarations at authoring; this covers rows that arrived around it.)
        this.logger?.warn?.(
          `[security] field '${object}.${fname}' declares an invalid maskingRule — ` +
            `applying a full mask (fail-closed). Fix the declaration to a preset ` +
            `('phone' | 'id_card' | 'bank_account' | 'email' | 'name') or {keepHead, keepTail}.`,
          { object, field: fname },
        );
        fieldMaskingRules[fname] = { keepHead: 0, keepTail: 0 };
      }
    };
    const fields: any = (obj as any)?.fields;
    if (Array.isArray(fields)) {
      for (const f of fields) {
        if (f?.name && Array.isArray(f.requiredPermissions) && f.requiredPermissions.length > 0) {
          fieldRequiredPermissions[String(f.name)] = f.requiredPermissions.map(String);
        }
        if (f?.name) collectMaskingRule(String(f.name), f);
      }
    } else if (fields && typeof fields === 'object') {
      for (const [fname, fdef] of Object.entries(fields)) {
        const rp = (fdef as any)?.requiredPermissions;
        if (Array.isArray(rp) && rp.length > 0) fieldRequiredPermissions[fname] = rp.map(String);
        collectMaskingRule(fname, fdef);
      }
    }
    // What each computed field is computed from: { fieldName -> its reads }.
    // Read off the whole map: a stored home amount and a stored base quantity
    // are declared on the amount and the quantity they convert.
    const computedFieldInputs = readComputedFieldInputs(fields);
    const meta = {
      isPrivate: (obj as any)?.access?.default === 'private',
      // The object's own two clauses, and nothing else. This meta is the single
      // source every Layer 0 consumer reads (the read wall and the Layer 1
      // wildcard-`organization_id` drop via the 'tenancyDisabled' merge in
      // computeLayeredRlsFilter; the ADR-0123 D2 write refusal and the forge
      // guard via computeWriteTenantCheckFilter, which IS that same layer0; the
      // platform-admin `posturePermits` gate and the write-check bypass via
      // `meta.tenancyDisabled` directly).
      //
      // [ADR-0131 D7] The deployment's #12699 `platformGlobalObjects`
      // declaration used to fold in here as a third clause — a Layer 0
      // stand-down on an object that still carried its organization column, so
      // the driver went on scoping what the wall had stopped scoping. That
      // stand-down is retired, not kept beside its replacement: the
      // declaration is now the injected-columns plan's input, and the engine's
      // registry registers a declared object with no `organization_id` and
      // declaring `systemFields.tenant: false` — the second clause below, read
      // off the live schema like every other object's.
      tenancyDisabled:
        (obj as any)?.tenancy?.enabled === false ||
        (obj as any)?.systemFields?.tenant === false,
      // Identity-infrastructure tables managed by the auth library
      // (`managedBy: 'better-auth'`: sys_user, sys_account, sys_session,
      // sys_oauth_application, sys_sso_provider, …). Their rows are written by
      // better-auth's own adapter with no tenant context, so `organization_id`
      // is never stamped (and most such tables have no such column at all).
      // [ADR-0095 D1] `posturePermitsCrossTenant` uses this flag so a platform
      // admin's Layer 0 exemption lets `viewAllRecords` see all identity rows
      // env-wide. This does NOT relax member scoping (members never satisfy the
      // exemption; their `_self` carve-outs are their Layer 1 scoping, and Layer
      // 0 stays inert on a column-less table), so it can never leak to non-admins.
      isBetterAuthManaged: (obj as any)?.managedBy === 'better-auth',
      // [#7835] Federated object carrying the registry's INJECTED
      // `organization_id` — a column the platform provisions no storage for.
      tenantAnchorIsPhantom: hasPhantomTenantAnchor(obj),
      // [ADR-0015 §10] …and such an object stated nothing about its organization
      // scope unless it opted out of tenancy: under a wall Layer 0 DENIES it.
      externalOrganizationScopeUndeclared: externalOrganizationScopeIsUndeclared(obj),
      // [#8023] The author's DECLARED OWD, not the effective sharing bucket.
      owdOpensRowWrites: owdDeclaresOpenRowWrites(obj),
      unownedBusinessObject: isUnownedBusinessObject(obj),
      platformRulesRows: platformRulesRowsOf(object, obj),
      requiredPermissions: normalizeRequiredPermissions((obj as any)?.requiredPermissions),
      fieldRequiredPermissions,
      fieldMaskingRules,
      computedFieldInputs,
      computedHopTargets: computedHopTargetsOf(computedFieldInputs, fields),
      unresolved: !obj,
      // [#10401 / #10424] Explanation only, and only on the path that is already
      // refusing. All causes deny identically — see the field's TSDoc.
      ...(obj ? {} : { unresolvedCause: await this.resolveUnresolvedCause(object) }),
    };
    // [ADR-0015 §10] An external object registered after the boot that states
    // no organization scope is denied under a wall, and said so ONCE — here,
    // where its posture is computed once and cached — naming the rule, the
    // verdict and the three ways out. "Absence must be loud": a deny that only
    // ever reads as zero rows is the shape nobody diagnoses.
    if (obj && meta.externalOrganizationScopeUndeclared && postureEnforcesWall(this.tenancyPosture)) {
      this.logger?.warn?.(undeclaredExternalScopeDenialWarning(object, this.tenancyPosture, obj), { object });
    }
    if (obj) this.objectSecurityMetaCache.set(object, meta);
    return meta;
  }

  /**
   * [#10424] Which condition put this object on the unresolved path — the
   * EXPLANATION only. Order matters, and it is the honest order rather than the
   * cheap one.
   *
   * The outage probe runs FIRST and wins outright. When the metadata service
   * reports its own read as degraded, "a draft declaration exists but no
   * published one" is a claim we cannot support: the draft probe can still see
   * a draft row through ObjectQL while the metadata store is exactly the thing
   * that could not tell us whether a PUBLISHED one exists. Asserting
   * `'unpublished_draft'` there would state as fact the half of the sentence
   * the outage made unknowable — the same species of error as the defect this
   * fixes, pointed the other way.
   *
   * Every leg that cannot reach a positive verdict lands on `'unknown'`, whose
   * wording covers all cases.
   */
  private resolveUnresolvedCause(object: string): Promise<UnresolvedPostureCause> {
    // [#25223 cut 1] The body moved to `security-plugin-object-inputs.ts` (see `ObjectInputsHost`).
    const host: Pick<ObjectInputsHost, 'probeMetadataOutage' | 'probeUnpublishedDraft'> = {
      probeMetadataOutage: (...a) => this.probeMetadataOutage(...a),
      probeUnpublishedDraft: (...a) => this.probeUnpublishedDraft(...a),
    };
    return resolveUnresolvedCause.call(host, object);
  }

  /**
   * [#10424 / #5840] Best-effort: did the metadata read fail because the STORE
   * could not answer, rather than because nothing is declared?
   *
   * `IMetadataService.get` is ambiguous by construction — its own TSDoc says
   * `undefined` means "not found" *and* "every loader that could hold it
   * failed", and directs callers to `getDiagnosed` "wherever the difference
   * could change a decision". `MetadataManager` defines `get` as
   * `(await getDiagnosed(…)).data`, so the verdict is computed and discarded on
   * the way here. This asks for it.
   *
   * ## Why this is a SEPARATE probe and not the read itself
   *
   * The obvious shape — swap `metadata.get` for `metadata.getDiagnosed` and use
   * `.data` — was rejected deliberately. `obj` is what `unresolved` is computed
   * from, so it is the input to a #3545 fail-closed DENY: changing which member
   * produces it puts an externally observable accept/reject decision at the
   * mercy of every third-party `IMetadataService` whose optional `getDiagnosed`
   * disagrees with its own `get`, or throws where `get` would have succeeded.
   * An object that resolves today would then be refused. This card is an
   * explanation change and has to stay one, so the resolving read is untouched
   * byte for byte and the verdict is asked for separately, on the path that is
   * already refusing.
   *
   * The cost is one extra read, paid only on a request that is already denied —
   * the same bargain `probeUnpublishedDraft` documents, beside which this sits.
   *
   * ## The fail-safe direction, which is the whole point
   *
   * `getDiagnosed` is OPTIONAL (`getDiagnosed?`), and the contract is explicit
   * that "implementations that predate it simply cannot report the distinction,
   * and a consumer that probes for it must keep reading `get` when it is
   * absent". So a service without it returns `false` here and the caller
   * reports `'unknown'` — NOT `'metadata_unavailable'`. Publishing "I don't
   * know" as "the store is down" would manufacture an incident out of a missing
   * capability, and the operator would go read healthy dashboards looking for
   * an outage that the platform invented. Same for a `getDiagnosed` that throws
   * or answers with a non-boolean `degraded`: no verdict is not a verdict.
   * `'metadata_unavailable'` is asserted on a positive `degraded === true` and
   * on nothing else.
   *
   * Like the draft probe, this can never turn a resolved posture into a denial
   * nor a refusal into a grant — it is read after the deny decision is made.
   */
  private probeMetadataOutage(object: string): Promise<boolean> {
    // [#25223 cut 1] The body moved to `security-plugin-object-inputs.ts` (see `ObjectInputsHost`).
    const readMetadata = () => this.metadata;
    const host: Pick<ObjectInputsHost, 'metadata'> = {
      get metadata() { return readMetadata(); },
    };
    return probeMetadataOutage.call(host, object);
  }

  /**
   * [#10401] Best-effort: is this unresolvable object simply an UNPUBLISHED
   * draft?
   *
   * `sys_metadata` keys a pending edit as `state: 'draft'` and the published
   * value as `state: 'active'`; an object that exists only as a draft therefore
   * resolves from neither the live ObjectQL schema nor the metadata service (both
   * serve published values), which is precisely how it lands on the #3545
   * fail-closed branch wearing the same sentence as a genuinely missing
   * declaration.
   *
   * Four properties this probe deliberately has:
   *
   * - **It runs ONLY on the unresolved path**, i.e. on a request that is already
   *   being refused. `getObjectSecurityMeta` returns before reaching here on
   *   every posture that resolves, so no authorized request pays for it. On the
   *   refusal path it is one indexed `sys_metadata` lookup beside the
   *   `metadata.get` that path already performs.
   * - **It uses a SYSTEM context**, so the read short-circuits this very
   *   middleware at its `isSystem` guard rather than re-entering the posture
   *   resolution it is being called from.
   * - **It fails SAFE, in one direction only.** Any failure — no `sys_metadata`
   *   in this deployment (file-backed metadata, LiteKernel test kernels), an
   *   unprovisioned store, a driver error — answers `'unknown'` and the caller
   *   gets the wording that covers both conditions. It can never turn a resolved
   *   posture into a denial, and it can never turn a refusal into a grant: it is
   *   read after the deny decision is already made.
   * - **It is not org-scoped, and the wording is written so it does not need to
   *   be.** A draft row belonging to another organization would still make
   *   "a draft declaration exists but no published one" a true statement about
   *   this runtime, which is all the message claims.
   */
  private probeUnpublishedDraft(object: string): Promise<UnresolvedPostureCause> {
    // [#25223 cut 1] The body moved to `security-plugin-object-inputs.ts` (see `ObjectInputsHost`).
    const readQl = () => this.ql;
    const host: Pick<ObjectInputsHost, 'ql'> = {
      get ql() { return readQl(); },
    };
    return probeUnpublishedDraft.call(host, object);
  }

  /**
   * [ADR-0066 D3] Fold per-field `requiredPermissions` into a FieldPermission map.
   * A field whose declared capabilities are NOT all held by the caller is forced
   * non-readable + non-editable (AND-gate, strictest-wins over permission-set
   * field grants) so the existing FieldMasker masks it on read and denies it on
   * write. Returns the base map unchanged when no field declares requirements.
   */
  /**
   * [#8993] Which of the object's declared `maskingRule`s apply to THIS
   * caller — the partial masks the FieldMasker must serve. One rule decides
   * it, riding the SAME evaluation ADR-0066 D3 already performs: a field's
   * rule applies unless the field also declares `requiredPermissions` and the
   * caller holds ALL of them (on an on-behalf-of read, the delegator too —
   * the D10 intersection: the tighter principal wins). A field with a rule
   * and no `requiredPermissions` is masked for every non-system caller —
   * declare = enforce from the first read; the unmask gate is opt-in.
   *
   * Deliberately NOT consulted here: permission-set field grants. A set that
   * marks the field non-readable must keep DELETING it (a masking rule never
   * widens an explicit deny) — call sites exclude those fields against the
   * base evaluator map they already hold, where that map exists.
   */
  private computePartialMaskRules(
    secMeta: { fieldMaskingRules: Record<string, FieldMaskingRule>; fieldRequiredPermissions: Record<string, string[]> },
    permissionSets: PermissionSet[],
    delegatorSets: PermissionSet[] | null,
  ): Record<string, FieldMaskingRule> {
    // [#25223 cut 1] The body moved to `security-plugin-object-inputs.ts` (see `ObjectInputsHost`).
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const host: Pick<ObjectInputsHost, 'permissionEvaluator'> = {
      get permissionEvaluator() { return readPermissionEvaluator(); },
    };
    return computePartialMaskRules.call(host, secMeta, permissionSets, delegatorSets);
  }

  /**
   * [#8993 / #20935] The engine's ONE answer to "may this caller filter, sort,
   * group or aggregate by this field of `objectName`?" — a field map in which
   * every field the caller may NOT query on reads `readable: false`.
   *
   * The field map the read mask starts from (the evaluator's grants, the
   * ADR-0066 D3 `requiredPermissions` AND-gate, and on an on-behalf-of request
   * the ADR-0090 D10 intersection with the delegator's map: a field readable
   * only by the agent is not queryable on the delegator's behalf), with every
   * field whose masking rule applies to this caller
   * ({@link computePartialMaskRules}) folded in as non-queryable. A partially
   * masked field is SERVED — its key stays, its value is replaced — yet it is
   * as probe-able as a hidden one: an equality filter reconstructs the masked
   * span one probe at a time (row presence is the oracle), sorting orders by
   * the very characters the mask hides, and a group key or an aggregate hands
   * back the unmasked value outright. No explicit-deny exclusion applies here,
   * unlike the read path's {@link computeReadPartialMaskRules}: masked and
   * hidden fields answer a query probe identically (refuse).
   *
   * A computed field that reads a field this map withholds, directly or
   * through another computed field, is withheld as well
   * (`foldComputedFieldReads`): field-level security covers what a value is
   * computed from, so filtering or aggregating by it is refused as it is by
   * the field it reads.
   *
   * Three readers, one derivation, so they cannot drift apart: the predicate
   * guard (step 2.9), the aggregate-input guard (step 2.5b) and
   * {@link getQueryableFields}, the published answer a door that compiles its
   * own statement asks instead of re-deriving masking.
   */
  private computeQueryGuardFieldPerms(
    objectName: string,
    secMeta: Pick<ObjectSecurityMeta, 'computedFieldInputs' | 'fieldMaskingRules' | 'fieldRequiredPermissions'>,
    permissionSets: PermissionSet[],
    delegatorSets: PermissionSet[] | null,
    hopWithheld: Iterable<string> = [],
  ): Record<string, { readable: boolean; editable: boolean }> {
    // [#25223 cut 1] The body moved to `security-plugin-object-inputs.ts` (see `ObjectInputsHost`).
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const host: Pick<ObjectInputsHost, 'computePartialMaskRules' | 'foldFieldRequiredPermissions' | 'permissionEvaluator'> = {
      computePartialMaskRules: (...a) => this.computePartialMaskRules(...a),
      foldFieldRequiredPermissions: (...a) => this.foldFieldRequiredPermissions(...a),
      get permissionEvaluator() { return readPermissionEvaluator(); },
    };
    return computeQueryGuardFieldPerms.call(host, objectName, secMeta, permissionSets, delegatorSets, hopWithheld);
  }

  /**
   * [#21063] The step 2.5 field-level-security WRITE gate's verdict: the fields
   * a payload names that this caller may NOT write on `objectName`, sorted (an
   * empty list admits). The evaluator's field grants with the ADR-0066 D3
   * `requiredPermissions` AND-gate folded in from `secMeta` — the posture the
   * caller's gates read ({@link resolveCallerPosture}) — and on an on-behalf-of
   * request the ADR-0090 D10 intersection with the delegator's map.
   *
   * Two readers, one derivation: the engine middleware's step 2.5, which
   * throws on a non-empty answer, and {@link canWriteObject}'s field arm, which
   * denies on one. {@link getWritableFields} is their complement over the same
   * posture and the same fold ({@link resolveProjectionFieldMask}).
   *
   * A computed field the payload names is refused when this caller is not
   * served it whole (`computedFieldsNotServedWhole` over the query-guard map,
   * with the reference reads): field-level security covers what a value is
   * computed from, and the write projection and the record field access ask
   * the same predicate.
   *
   * [#25866 / ruling of record 6408558941] `row` is the row the entries that
   * carry a `when` (`FieldPermissionSchema.when`) are judged on: each incoming
   * row of an insert, the caller-read stored row of a by-id update (BEFORE the
   * write). A row that cannot be judged — a predicate update, a stored row the
   * caller cannot read, a reader that holds no row, a condition that does not
   * resolve for the request — applies the entry as its LOCK. The judge is the
   * write gate's own in-process one (`RLSCompiler.compileRowPredicate` +
   * `storedFormCheckJudge`), never a query rewrite; the row-blind readers of
   * the same map ({@link getWritableFields}, the query guard, the result
   * masker) read every conditioned entry as its lock, so none is wider than
   * this gate.
   */
  private computeForbiddenFieldWrites(
    objectName: string,
    data: Record<string, any> | Record<string, any>[],
    secMeta: Pick<ObjectSecurityMeta, 'computedFieldInputs' | 'computedHopTargets' | 'fieldMaskingRules' | 'fieldRequiredPermissions'>,
    permissionSets: PermissionSet[],
    delegatorSets: PermissionSet[] | null,
    row: FieldWriteRow,
  ): Promise<string[]> {
    // [#25223 cut 1] The body moved to `security-plugin-object-inputs.ts` (see `ObjectInputsHost`).
    const readDatetimeFieldNamesCache = () => this.datetimeFieldNamesCache;
    const readFieldMasker = () => this.fieldMasker;
    const readLogger = () => this.logger;
    const readMetadata = () => this.metadata;
    const readNumberComparandFieldsCache = () => this.numberComparandFieldsCache;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const readQl = () => this.ql;
    const readRlsCompiler = () => this.rlsCompiler;
    const host: Pick<ObjectInputsHost, 'computeQueryGuardFieldPerms' | 'datetimeFieldNamesCache' | 'fieldMasker' | 'foldFieldRequiredPermissions' | 'getObjectFieldNames' | 'logger' | 'metadata' | 'numberComparandFieldsCache' | 'permissionEvaluator' | 'ql' | 'resolveHopWithheldFields' | 'rlsCompiler' | 'writeCheckFieldOptions'> = {
      computeQueryGuardFieldPerms: (...a) => this.computeQueryGuardFieldPerms(...a),
      resolveHopWithheldFields: (...a) => this.resolveHopWithheldFields(...a),
      get datetimeFieldNamesCache() { return readDatetimeFieldNamesCache(); },
      get fieldMasker() { return readFieldMasker(); },
      foldFieldRequiredPermissions: (...a) => this.foldFieldRequiredPermissions(...a),
      getObjectFieldNames: (...a) => this.getObjectFieldNames(...a),
      get logger() { return readLogger(); },
      get metadata() { return readMetadata(); },
      get numberComparandFieldsCache() { return readNumberComparandFieldsCache(); },
      get permissionEvaluator() { return readPermissionEvaluator(); },
      get ql() { return readQl(); },
      get rlsCompiler() { return readRlsCompiler(); },
      writeCheckFieldOptions: (...a) => this.writeCheckFieldOptions(...a),
    };
    return computeForbiddenFieldWrites.call(host, objectName, data, secMeta, permissionSets, delegatorSets, row);
  }

  /**
   * [#8993 / #9127] The READ path's EFFECTIVE partial-mask set: the caller's
   * applicable rules ({@link computePartialMaskRules}) MINUS every field an
   * explicit permission-set grant marks non-readable.
   *
   * That subtraction is the second half of the enforcement semantics and it is
   * NOT expressible from the folded mask: `foldFieldRequiredPermissions` forces
   * `readable: false` on exactly the capability-gated fields a masking rule is
   * meant to cover, so the exclusion must consult the RAW evaluator maps
   * (`basePerms` / `delBasePerms`) — a rule never widens an explicit deny,
   * while a capability gate it does soften into a partial mask.
   *
   * It lives here, in one place, because THREE surfaces have to agree on it —
   * result masking (step 4), the readable-field projection
   * ({@link getReadableFields}) and the explain engine's `fls` layer (#9127).
   * The explain surface's own module contract promises it "matches enforcement
   * by construction"; a second, independent derivation of this composition is
   * precisely how that promise was broken once already, so explain calls THIS
   * method through its injected dep instead of re-deriving the shape.
   */
  private computeReadPartialMaskRules(
    secMeta: { fieldMaskingRules: Record<string, FieldMaskingRule>; fieldRequiredPermissions: Record<string, string[]> },
    permissionSets: PermissionSet[],
    delegatorSets: PermissionSet[] | null,
    basePerms: Record<string, { readable?: boolean; editable?: boolean }>,
    delBasePerms: Record<string, { readable?: boolean; editable?: boolean }> | null,
  ): Record<string, FieldMaskingRule> {
    // [#25223 cut 1] The body moved to `security-plugin-object-inputs.ts` (see `ObjectInputsHost`).
    const host: Pick<ObjectInputsHost, 'computePartialMaskRules'> = {
      computePartialMaskRules: (...a) => this.computePartialMaskRules(...a),
    };
    return computeReadPartialMaskRules.call(host, secMeta, permissionSets, delegatorSets, basePerms, delBasePerms);
  }

  /**
   * The computed fields of an object a caller may not read for what they
   * read THROUGH a reference: field-level security covers what a value is
   * computed from, on the referenced record too. A computed field reading
   * `record.ref.leaf` is withheld when `leaf` is a field the object `ref`
   * points at declares and the caller is not served WHOLE there — it may not
   * read that object by a grant ({@link canReadObject}, asked `byGrant`: the
   * value was computed from whatever row it names), may not read the field,
   * or is served it masked — judged by that object's own query
   * query-guard map (readable minus masked, that object's computed fields
   * folded in turn), or not determinable there (fail
   * closed). The referenced object's own computed fields reading through ITS
   * references are judged the same way — a stored field there holds a value
   * its writer computed — over every object the references reach, each
   * resolved once: a field withheld anywhere along a chain withholds every
   * computed field reading it, however long the chain and wherever it comes
   * back to (the withheld sets grow until none grows; the walk ends because
   * they only grow).
   *
   * Every reader of the field map takes this set beside the posture: the
   * result masker (step 4), the query guard (steps 2.5b and 2.9,
   * {@link getQueryableFields}), the read projection and the explain `fls`
   * layer.
   */
  private resolveHopWithheldFields(
    secMeta: Pick<ObjectSecurityMeta, 'computedFieldInputs' | 'computedHopTargets'>,
    context: any,
    options: { fallbackOnEmptySets: boolean },
  ): Promise<Set<string>> {
    if (!postureHasComputedHops(secMeta)) return Promise.resolve(new Set());
    return resolveHopWithheldFields.call(
      {
        // Each referenced object once, as this caller is served it: its own
        // query-guard map, asked again for every set of its computed fields
        // the walk finds withheld for what they read through a reference.
        readHopTarget: async (object: string, ctx: unknown): Promise<HopTarget | null> => {
          const [declared, admitted, mask] = await Promise.all([
            this.getObjectFieldNames(this.metadata, object, this.ql),
            this.canReadObject(object, ctx, { byGrant: true }),
            this.resolveProjectionFieldMask(object, ctx, { fallbackOnEmptySets: options.fallbackOnEmptySets }),
          ]);
          if (!declared) return null;
          if (mask.kind === 'answer') {
            const fields = mask.fields;
            return {
              declared, admitted: admitted === true, inputs: {}, hopTargets: {},
              servedWhole: () => (Array.isArray(fields) ? new Set(fields) : null),
            };
          }
          return {
            declared,
            admitted: admitted === true,
            inputs: mask.computedFieldInputs,
            hopTargets: mask.computedHopTargets,
            servedWhole: (hopWithheld) => {
              const queryGuard = mask.readQueryGuardPerms(hopWithheld);
              return new Set(mask.allFields.filter((f) => queryGuard[f]?.readable !== false));
            },
          };
        },
      },
      secMeta,
      context,
    );
  }

  /**
   * Step 4 of the engine middleware — the RESULT masker: mask the fields this
   * caller may not read in the records an operation returns (reads, and the
   * record a write echoes back), deleting a field the caller's field map
   * denies and serving a field whose masking rule applies masked
   * ({@link computeReadPartialMaskRules}). A computed field that reads a field
   * either withholds, directly or through another computed field, is deleted
   * too (`foldComputedFieldReads`).
   *
   * [#21062] ONE masker, two readers: the middleware's step 4, for the caller
   * it resolved, and the ADR-0056 public-form grant branch, for the caller the
   * grant stands in for. The grant passes before the gates and used to return
   * before this ran, so the record it echoed to an anonymous submitter carried
   * every masked field as stored. ⛔ Never a second derivation of masking for
   * either reader: both hand their resolved sets, posture and delegator here.
   */
  private maskOperationResult(
    opCtx: any,
    permissionSets: PermissionSet[],
    secMeta: ObjectSecurityMeta,
    delegatorSets: PermissionSet[] | null,
    hopWithheld: Iterable<string> = [],
  ): void {
    // [#25223 cut 1] The body moved to `security-plugin-object-inputs.ts` (see `ObjectInputsHost`).
    const readFieldMasker = () => this.fieldMasker;
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const host: Pick<ObjectInputsHost, 'computeReadPartialMaskRules' | 'fieldMasker' | 'foldFieldRequiredPermissions' | 'permissionEvaluator'> = {
      computeReadPartialMaskRules: (...a) => this.computeReadPartialMaskRules(...a),
      get fieldMasker() { return readFieldMasker(); },
      foldFieldRequiredPermissions: (...a) => this.foldFieldRequiredPermissions(...a),
      get permissionEvaluator() { return readPermissionEvaluator(); },
    };
    maskOperationResult.call(host, opCtx, permissionSets, secMeta, delegatorSets, hopWithheld);
  }

  private foldFieldRequiredPermissions(
    baseFieldPerms: Record<string, { readable: boolean; editable: boolean }>,
    fieldRequiredPermissions: Record<string, string[]>,
    permissionSets: PermissionSet[],
  ): Record<string, { readable: boolean; editable: boolean }> {
    // [#25223 cut 1] The body moved to `security-plugin-object-inputs.ts` (see `ObjectInputsHost`).
    const readPermissionEvaluator = () => this.permissionEvaluator;
    const host: Pick<ObjectInputsHost, 'permissionEvaluator'> = {
      get permissionEvaluator() { return readPermissionEvaluator(); },
    };
    return foldFieldRequiredPermissions.call(host, baseFieldPerms, fieldRequiredPermissions, permissionSets);
  }

  /**
   * Resolve the column-name set for an object (lowercased). Returns
   * `null` if the schema can't be loaded — caller should fail-closed.
   */
  private getObjectFieldNames(
    metadata: any,
    objectName: string,
    ql?: any,
  ): Promise<Set<string> | null> {
    // [#25223 cut 1] The body moved to `security-plugin-object-inputs.ts` (see `ObjectInputsHost`).
    const host: Pick<ObjectInputsHost, 'fieldNamesCache' | 'loadObjectFieldNames'> = {
      fieldNamesCache: this.fieldNamesCache,
      loadObjectFieldNames: (...a) => this.loadObjectFieldNames(...a),
    };
    return getObjectFieldNames.call(host, metadata, objectName, ql);
  }

  /**
   * [#20355] The object's declared columns as the write check's evaluator reads
   * them — each field's `type` and `multiple` — from the sources
   * {@link loadObjectFieldNames} reads, in its order: ObjectQL's live
   * SchemaRegistry first, then the metadata service.
   *
   * `undefined` when neither answers with a field map: the evaluator then
   * judges values only, exactly as it did before it could judge declarations —
   * a schema that cannot be loaded must not manufacture refusals (the field
   * guard's rule in `rls-compiler.ts`, `RlsFieldGuard`). A field without a string `type` is
   * left out, so it is never judged.
   *
   * [#20604] What the declaration says about each column is
   * {@link declaredComparisonColumns}, the one reading `security/explain`
   * hands the same matcher, so the two judges of one policy read one
   * declaration one way.
   */
  private writeCheckFieldOptions(object: string): Promise<MatchesFilterOptions | undefined> {
    // [#25223 cut 1] The body moved to `security-plugin-object-inputs.ts` (see `ObjectInputsHost`).
    const readMetadata = () => this.metadata;
    const readQl = () => this.ql;
    const host: Pick<ObjectInputsHost, 'metadata' | 'ql'> = {
      get metadata() { return readMetadata(); },
      get ql() { return readQl(); },
    };
    return writeCheckFieldOptions.call(host, object);
  }

  private loadObjectFieldNames(
    metadata: any,
    objectName: string,
    ql?: any,
  ): Promise<Set<string> | null> {
    // [#25223 cut 1] The body moved to `security-plugin-object-inputs.ts` (see `ObjectInputsHost`).
    const host: Pick<ObjectInputsHost, 'datetimeFieldNamesCache' | 'numberComparandFieldsCache' | 'tenancyDisabledCache'> = {
      datetimeFieldNamesCache: this.datetimeFieldNamesCache,
      numberComparandFieldsCache: this.numberComparandFieldsCache,
      tenancyDisabledCache: this.tenancyDisabledCache,
    };
    return loadObjectFieldNames.call(host, metadata, objectName, ql);
  }

  /**
   * Extract the left-hand field name from a simple RLS expression like
   * `field = current_user.x` or `field IN (current_user.y)`. Returns
   * `null` for unsupported shapes.
   *
   * ⚠️ [#17042] What a `null` MEANS here changed, and the change is the whole
   * point: this is no longer the field-existence net, it is the ADR-0095 delta
   * c carve-out's instrument. `null` still means "this policy is not the
   * leading-`organization_id` shape the carve-out is about", so the caller
   * keeps it — but the policy is now judged for column existence a second time
   * inside `RLSCompiler.compileFilter`, on the COMPILED tree, where position
   * and polarity have been normalised away. ⛔ Do not widen this regex to
   * recognise `!=` / `!` / `not in`: a shape match that must enumerate every
   * spelling of negation is the same "recognises only what it was told about"
   * defect the compiler-side pass exists to end, and widening it here would
   * ALSO turn the carve-out into a denial for the tenancy-disabled case it
   * deliberately skips.
   */
  private extractTargetField(using?: string): string | null {
    // [#25223 cut 1] The body moved to `security-plugin-object-inputs.ts` (see `ObjectInputsHost`).
    return extractTargetField(using);
  }
}
