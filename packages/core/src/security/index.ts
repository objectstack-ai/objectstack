// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Security Module
 * 
 * Provides security features for the ObjectStack microkernel:
 * - Plugin signature verification
 * - Permission and capability enforcement
 * 
 * @module @objectstack/core/security
 */

export {
  PluginSignatureVerifier,
  type PluginSignatureConfig,
  type SignatureVerificationResult,
} from './plugin-signature-verifier.js';

// Canonical Ed25519 artifact-signature contract (ADR-0025 F3), shared
// byte-for-byte with the cloud control plane's package-signing.
export {
  SIGNATURE_ALG,
  type KeyInput,
  type ParsedSignature,
  type PublisherVerifyResult,
  type PluginArtifactVerifyResult,
  generateEd25519KeyPair,
  signPayload,
  parseSignature,
  verifyPayload,
  counterSignPayload,
  verifyPublisherSignature,
  verifyPlatformSignature,
  verifyPluginArtifact,
} from './plugin-artifact-signature.js';

// Per-file artifact integrity verification (ADR-0025 §3.2) — pure and
// portable like the signature contract above; consumed by the
// `os plugin publish` preflight and by `os plugin install`, which
// re-verifies at unpack (ADR-0025 §3.5 M1). The cloud control plane stores
// the artifact blob opaquely.
export {
  verifyIntegrity,
  formatIntegrityViolation,
  type IntegrityFile,
  type IntegrityViolation,
  type IntegrityViolationKind,
  type VerifyIntegrityResult,
} from './plugin-artifact-integrity.js';

// [ADR-0025 §3.5 M1] Reading an `.osplugin` (gunzip bounded, then ustar) — one
// reader for `os plugin install` and the runtime's boot-time loader, which
// re-reads the artifact an install kept. The writer stays with `os plugin build`.
export {
  MAX_UNPACKED_ARTIFACT_BYTES,
  readTar,
  readTarGz,
  sha256Hex,
  type ArchiveFile,
} from './plugin-artifact-archive.js';

// [ADR-0025 §3.5 M1] The verdict the host that verified an installed plugin's
// artifact records against the plugin object, which `PluginLoader` reads: a
// plugin carrying a signature no host verified is refused.
export {
  recordPluginArtifactVerdict,
  pluginArtifactVerdict,
  type PluginArtifactVerdict,
} from './plugin-artifact-verdict.js';

// The outbound HTTP signature scheme (`X-Objectstack-Signature`) — one
// definition shared by the messaging outbox and the flow `http` node's inline
// arm, which cannot import each other; `@objectstack/service-messaging`
// re-exports both names unchanged. Its timestamped form and the receiver's
// verifier for both forms live beside it (`@objectstack/trigger-api`'s
// inbound hook verifies through `verifyHttpSignature`).
export {
  HTTP_SIGNATURE_HEADER,
  HTTP_SIGNATURE_TOLERANCE_SECONDS,
  signHttpBody,
  signHttpBodyAt,
  verifyHttpSignature,
  type HttpSignatureVerdict,
} from './http-signature.js';

// [#12699 / ADR-0131 D7] The ONE fail-closed reader of the mounted `org-scoping`
// service's per-deployment keys — shared by the engine's schema registry
// (`platformGlobalObjects`: no organization column on a declared object) and
// plugin-security (`suppressUnboundedOrgAdminGrant`).
export {
  readDeploymentOrgScopingEntitlement,
  type DeploymentOrgScopingEntitlementReading,
  type RefusedEntitlementKey,
} from './deployment-org-scoping-entitlement.js';

// [ADR-0131 D8] The ONE tenant read predicate — the Layer 0 verdict that
// plugin-security projects onto its `where` wall and the engine projects onto
// the driver's native scope (`DriverOptions.tenantId` / `tenantIds`).
export {
  computeTenantLayer0Verdict,
  isOutsideEveryOrganization,
  type TenantLayer0Input,
} from './tenant-layer0-verdict.js';

// [ADR-0093 D8.1, as amended] The membership rule a service door asks of a
// person: who acts on, continues or reads what an organization holds is a
// member of it. Read by the approvals doors, the paused-run doors, the run
// reads and the in-app inbox.
export {
  admitsOrganizationRecord,
  memberOrganizationsOf,
  memberOrganizationsWhere,
  servedOrganizations,
  servedOrganizationsWhere,
  servesOrganization,
  type ServedOrganizations,
} from './organization-membership.js';

// `PluginConfigValidator` / `createPluginConfigValidator` were RETIRED here on
// 2026-08-27 (#11982, ADR-0049 enforce-or-remove; recorded in ADR-0025 §3.7).
// The kernel never received a plugin's config to validate — factories close
// over it — so the class had zero live callers; plugins parse their own
// config at their own seam instead.

export {
  PluginPermissionEnforcer,
  SecurePluginContext,
  createPluginPermissionEnforcer,
  buildPermissionsFromGrants,
  type PluginPermissions,
  type PermissionCheckResult,
} from './plugin-permission-enforcer.js';

// Advanced security components (Phase 2)
export {
  PluginPermissionManager,
  type PermissionGrant,
  type PermissionCheckResult as PluginPermissionCheckResult,
} from './permission-manager.js';

export {
  PluginSandboxRuntime,
  type SandboxContext,
  type ResourceUsage,
} from './sandbox-runtime.js';

// `./security-scanner.js` was RETIRED in commit cc00df2f7 (ADR-0049 enforce-or-remove).
// `PluginSecurityScanner` and its two companion types (`ScanTarget`,
// `SecurityIssue`) shipped on this barrel and on `@objectstack/core`'s root
// barrel with zero constructors anywhere in this repo, in objectui at the
// pinned sha, or in any runtime, CLI or plugin-loader path -- the only one
// ever written stood in `packages/core/examples/phase2-integration.ts`, a
// demonstration. Four of its five scan methods could not return an issue at
// all, and the fifth read a vulnerability database whose
// only writer (`addVulnerability`) had zero callers -- so a `scan()` answered
// `status: 'passed'` for every plugin ever handed to it, including a malicious
// one. Plugin security scanning is NOT a platform capability; there is no
// replacement export. Repairing it -- a real vulnerability scanner -- is a
// feature with a design surface, and was refused rather than deferred.

export {
  API_KEY_PREFIX,
  hashApiKey,
  generateApiKey,
  extractApiKey,
  parseScopes,
  isExpired,
  resolveApiKeyPrincipal,
  resolveApiKeyAdmission,
  effectiveTenancyPosture,
  // [#23367, ruling A] The API-key lifecycle policy: its defaults, the source
  // binding every face passes, and the branded refusal a face relays.
  API_KEY_DEFAULT_EXPIRY_DAYS,
  API_KEY_MAX_EXPIRY_DAYS,
  API_KEY_INACTIVITY_DAYS,
  API_KEY_LEGACY_GRACE_DAYS,
  API_KEY_LAST_USED_STAMP_INTERVAL_MS,
  API_KEY_EXPIRED_CODE,
  API_KEY_INACTIVE_CODE,
  API_KEY_REVOKED_CODE,
  API_KEY_LIFECYCLE_REFUSAL_STATUS,
  apiKeyLifecyclePolicySourceOf,
  // [ADR-0151 D4] The one signing-expiry rule both mint doors apply.
  readRequestedApiKeyExpiry,
  signApiKeyExpiry,
  type ApiKeyExpiryRefusal,
  type ApiKeyExpiryCeilingRefusal,
  ApiKeyLifecycleRefusalError,
  isApiKeyLifecycleRefusalError,
  type ApiKeyLifecyclePolicySource,
  type ApiKeyLifecycleCode,
  type ApiKeyLifecycleRefusal,
  type GeneratedApiKey,
  type ApiKeyPrincipal,
  type ApiKeyAdmission,
  type ApiKeyRefusalReason,
  type TenancyPostureSource,
} from './api-key.js';

// [#31821] Where a credential use came from: the client facts the
// `credential_use` ledger row records, carried from the key-admission seam's
// (and plugin-auth's OAuth) stamp write to plugin-audit's stamp hook.
// [#31898] `credentialUseClientFor` is the one place a door's facts meet the
// client-address trust rule; every key-admitting door hands its facts through it.
export {
  credentialUseClientFor,
  credentialUseClientOf,
  currentCredentialUseClient,
  runWithCredentialUseClient,
  transportPeerAddressOf,
  userAgentOf,
  type ClientAddressAuthority,
  type CredentialUseClient,
  type CredentialUseClientAbsence,
  type CredentialUseClientInput,
  type CredentialUseDoorFacts,
} from './credential-use-client.js';

// The one "does this user's ban hold" predicate: the key-admission seam and
// plugin-auth's session-shaped refusals all ask it.
export { isUserBanInForce, USER_BAN_FIELDS, type UserBanFields } from './user-ban.js';

// The one "which account does this e-mail address name" for a recipient.
export { accountIdsByAddress, type AccountsByEmailRead } from './account-by-address.js';

// [ADR-0165 D4, D5] The in-process entrance of a background agent run: an AI
// service account's id in, that account's execution context out, or a branded
// refusal (not an account, suspended, retired, or held in more than one
// organization). The platform's own seam, for the host that runs background
// agent runs: no HTTP route, MCP tool or hook api reaches it.
export {
  resolveAgentAccountRunContext,
  AgentAccountRunRefusedError,
  isAgentAccountRunRefusedError,
  AGENT_ACCOUNT_RUN_REFUSAL_CODE,
  AGENT_ACCOUNT_RUN_REFUSAL_STATUS,
  type AgentAccountRunInput,
  type AgentAccountRunRefusalReason,
} from './agent-account-run-context.js';

// [ADR-0165 D6] The agent chain's shared rules: reading one off an envelope
// (no chain, a chain, or a malformed value every reader fails closed on),
// starting or continuing one for a run, and whether a decision ends one.
export {
  readAgentChain, continueAgentChain, decisionEndsAgentChain,
  type AgentChainReading, type AgentChainRun, type AgentChainDecision,
} from './agent-chain.js';

// [#16013] The ONE try/catch CLASSIFICATION every admission seam performs on
// the `tenancy` read that feeds `effectiveTenancyPosture` above -- branded
// "never registered" stays quiet, every other rejection is the ADR-0112 outage
// (#13906 decision 1 option A). The RESOLUTION deliberately stays at each seam:
// how the service is reached, and why a missing async accessor stays quiet
// there, are per-seam facts a shared owner would have to erase or flag.
export {
  classifyAdmissionTenancyPosture,
  type TenancyServiceResolver,
} from './admission-tenancy-posture.js';

// [ruling record 6227928430, letter A] The ONE request-to-ExecutionContext
// composition the platform's doors call: the session read, the posture
// classification above, `resolveAuthzContext`, the localization, the ADR-0069
// gate and the assembly below, with the anonymous entry and the gate decided
// once and every door's intentional difference a named parameter.
export {
  resolveRequestExecutionContext,
  type RequestExecutionContextInput,
  type RequestAuthService,
  type EstablishedRequestSession,
  type RequestAdmission,
} from './request-execution-context.js';

// The request's session-read carrier: the transport opens it per inbound
// request, and every reader of that request's session (the inbound rate
// limiter, the identity step above, REST's gate) reads through it, so one
// request reads its session once. Request-scoped; never a cache.
export {
  openRequestSessionRead,
  withRequestSessionRead,
  withoutRequestSessionRead,
  readRequestSession,
  type RequestSessionRead,
  type RequestSessionReadHandle,
} from './request-session-read.js';

// What a door asks before it hands out something that outlives the request:
// does the session that admitted the caller still hold in the store?
export {
  storedSessionReadInput,
  admittingSessionAsk,
  keepWhileSessionHolds,
  isAdmittingSessionEndedError,
  type AdmittingSessionAsk,
} from './admitting-session.js';

// The mark that carries which session admitted the caller to a write's hooks,
// and the question asked of the store by it.
export {
  admittedSessionOf,
  assertAdmittedSessionHolds,
  carryAdmittedSession,
  withoutAdmittedSession,
  type AdmittedSession,
} from './admitted-session.js';

// Who supplied the values a flow run works on, and how a door says it.
export {
  STARTED_BY_KEY,
  mergeValueSuppliers,
  readValueSuppliers,
  suppliedBy,
  valueSupplierOf,
  valueSuppliersOn,
  type ValueSupplier,
} from './value-suppliers.js';

// The ONE own-row delete door (`DELETE <route>` removes one row, only the
// caller's own): read as the caller, check the owner column, remove as the
// system attributed to the caller. Each object supplies its door descriptor.
export {
  ownRowDeleteCallerResolver,
  registerOwnRowDeleteRoute,
  removeOwnRow,
  type OwnRowDeleteCallerSources,
  type OwnRowDeleteDoor,
  type OwnRowDeleteEngine,
  type OwnRowDeleteRoutesDeps,
  type OwnRowDeleteWords,
} from './own-row-delete-routes.js';

// [commit 6a180e42d] The LOUD failure an unreachable permission store raises, and the
// brand predicate a fail-closed `catch` uses to re-raise it instead of
// degrading an outage into a capability denial. Ruled 2026-08-30.
export {
  AuthzStoreUnavailableError,
  isAuthzStoreUnavailableError,
  rethrowAuthzStoreUnavailable,
  AUTHZ_STORE_UNAVAILABLE_STATUS,
  AUTHZ_STORE_UNAVAILABLE_CODE,
  AUTHZ_STORE_UNAVAILABLE_MESSAGE,
} from './authz-store-unavailable.js';

// The ONE environment-membership judgment every door of a multi-environment
// host asks (the runtime dispatcher and the REST server), and the one switch
// that turns it on.
export {
  judgeEnvironmentMembership,
  resolveEnvironmentMembershipEnforcement,
  isMembershipJudgedEnvironment,
  ENVIRONMENT_MEMBER_OBJECT,
  ENVIRONMENT_MEMBERSHIP_REQUIRED_CODE,
  ENVIRONMENT_MEMBERSHIP_REQUIRED_STATUS,
} from './environment-membership.js';
export type {
  EnvironmentMembershipRefusal,
  EnvironmentMembershipEngine,
  EnvironmentMembershipInput,
} from './environment-membership.js';

// The evaluation context of a user who is not the caller, resolved through
// `resolveUserAuthzGrants` as enforcement resolves it.
export {
  contextOfUserGrants,
  resolveUserSecurityContext,
  resolveFoundUserSecurityContext,
  type ResolveUserSecurityContextOptions,
} from './user-security-context.js';

export {
  resolveAuthzContext,
  resolveUserAuthzGrants,
  // [ADR-0151 D1] Is a `sys_user` row an AI service account? The one reading
  // the resolver applies, for a gate that reads a holder's row itself.
  isAgentAccountRow,
  // [#10348] The ONE id-shaped platform-admin predicate (ADR-0068 D2). Every
  // surface that only knows a user id asks this instead of re-reading
  // `sys_*_permission_set` — the prohibition resolve-authz-context.ts states.
  hasPlatformAdminStanding,
  // [#20580] The session arm's membership check (#15409 ruling B), so the
  // permission explainer resolves the user it explains through the same one.
  vetOrganizationClaim,
  // [ADR-0049, ADR-0131 D3, ADR-0126 §4] The one deactivation read of the
  // security catalog — the `sys_metadata_activation` ledger, never a catalog
  // row's `active` column — shared with the explainer and the security plugin.
  readDisabledCatalogNames,
  // [ADR-0150 D4, D8 R4] The ledger switches off one holder: its answer is
  // keyed by `(packageId, name)` and asked through this one predicate.
  permissionSetAddressKey,
  permissionSetSwitchedOff,
  // ADR-0150 D3/D4 — the platform's holder of a name, and a ledger row or grant read per holder.
  ledgerRowSwitchesOff,
  platformPermissionSet,
  grantNamesPlatformPermissionSet,
  catalogEntryAddress,
  type DisabledCatalogItems,
  // [ADR-0150 D8 R3] The `everyone` anchor's accepted sets resolve through
  // their suggestion rows' stored scope, bound here by the security plugin.
  bindAudienceAnchorSetScopes,
  // [ADR-0131 D3/D4, ADR-0095 D3] A position, described as the resolver
  // enforces it for a holder: the sets its definition grants in force, and how
  // many people hold it in an organization — the position catalog's list reads
  // these, never a second copy of the rule.
  readPositionGrantsInForce,
  countPositionHolders,
  describePermissionSetReach,
  type PermissionSetExceptionHolder,
  // [ADR-0138 D4] The guest entry's organization step, shared with the CRUD
  // gate that raises D4's located refusal — one step, two askers.
  resolveGuestOrganization,
  resolveLocalizationContext,
  // [ADR-0131 D3/D5] The Default Organization as the resolver reads it — the
  // anchor of `single`-posture platform standing.
  readDefaultOrganizationId,
  type ResolvedAuthzContext,
  type ResolveAuthzInput,
  type UserAuthzGrants,
  type ResolveUserAuthzGrantsOptions,
  type ResolveLocalizationInput,
} from './resolve-authz-context.js';

// [ADR-0131 D3/D5] The ONE definition of the Default Organization (`slug =
// 'default'`, else the only organization), over a read each reader supplies:
// the boot invariant, the bootstrap, the tenancy service, the last-admin guard,
// the promotion and the ownership ceremony name the row the resolver names.
export {
  DEFAULT_ORGANIZATION_SLUG,
  findDefaultOrganization,
  type DefaultOrganizationRead,
  type DefaultOrganizationAnswer,
} from './default-organization.js';
// The boot-long memory of that answer, for the readers a boot asks many times.
export { armDefaultOrganizationBootMemo, readDefaultOrganizationOncePerBoot } from './default-organization-boot-memo.js';

// [ADR-0131 D5] The ONE anchor rule for platform standing: which
// `admin_full_access` grant anchors it, with the posture and the Default
// Organization as parameters. The resolver's §6b and plugin-auth's
// last-administrator guard (over the simulated Default Organization) ask it.
export {
  organizationAnchorsPlatformStanding,
  type PlatformStandingAnchorFacts,
} from './platform-standing-anchor.js';

// [ADR-0131 D8/D9] The ONE organization-reach rule: whose `sys_setting` rows a
// caller may draw on. `SettingsService` and the resolver's localization
// fallback ask it, each with its own posture source and failure policy.
export {
  resolveOrganizationReach,
  organizationReachAdmits,
  organizationReachRowOwner,
  organizationIdOf,
  UNOWNED_ORGANIZATION_REACH,
  type OrganizationReach,
  type OrganizationReachFacts,
} from './organization-reach.js';

// [ADR-0131 D9, ADR-0138 D4] The ONE "which organization does a caller with no
// organization of its own act in?" decision. Two askers: the engine's
// system-context insert (`@objectstack/objectql`, which re-exports these same
// bindings) and the guest entry's organization step above.
export {
  resolveSystemWriteOrganization,
  type SystemWriteOrganizationDecision,
  type SystemWriteRefusalReason,
} from './system-write-organization.js';

// [ADR-0131 D9 / D13] The tenancy-scope predicate, its fallback column and the
// federated-schema test: the engine's (`@objectstack/objectql` re-exports these
// same bindings) and the import runner's match lookup.
export { DEFAULT_TENANT_FIELD, isFederatedObject, resolveTenantFieldName } from './tenant-field.js';

// [ADR-0015 §10, ADR-0095 D1] The one reading of the organization scope an
// external object states, its Layer 0 projection, the provenance test of a
// federated object's `organization_id` it composes, and the three ways out.
// Askers: `@objectstack/plugin-security` (boot refusal, Layer 0 input and write
// wall; it re-exports these same bindings) and the sync-in pull in
// `@objectstack/service-automation`.
export {
  declaredForeignTenantField,
  EXTERNAL_SCOPE_REMEDY,
  externalOrganizationScopeIsUndeclared,
  externalOrganizationScopeOf,
  hasPhantomTenantAnchor,
  type ExternalOrganizationScope,
} from './external-organization-scope.js';

// [ADR-0138 D4] The located refusal an anonymous request meets where it needs
// an organization the deployment cannot resolve for it — a standard-catalog
// code (`NOT_IMPLEMENTED`), naming the missing site binding (D5).
export {
  GuestOrganizationUnresolvedError,
  isGuestOrganizationUnresolvedError,
  GUEST_ORGANIZATION_UNRESOLVED_CODE,
  GUEST_ORGANIZATION_UNRESOLVED_STATUS,
  GUEST_ORGANIZATION_UNRESOLVED_MESSAGE,
  type GuestOrganizationRefusalReason,
} from './guest-organization.js';

// [#18783] The EFFECTIVE object-permission map — ONE function behind both the
// `/auth/me/permissions` `objects` slot and `ISecurityService.getEffectiveObjectPermissions`
// (the map `current_user.can()` reads). The four folds moved here from
// plugin-hono-server, which re-exports them under the same names.
export {
  buildEffectiveObjectPermissions,
  // [Ruling of record 6755714726] The slot `/auth/me/permissions` serves, derived from that map.
  servedObjectPermissions,
  // [#28877] The map's disabled-package accessor over an engine registry.
  registryObjectPackageDisabled,
  // [#30370] The map's external-write-gate accessor over an engine.
  engineExternalWriteForbidden,
  foldWildcardSuperUser,
  clampManagedObjectWrites,
  seedSuperUserRestrictedObjects,
  annotateEffectiveApiOperations,
  type ManagedSchemaLike,
  type ApiExposureSchemaLike,
  // [Ruling of record 6408558941] The `fields` slot and the one reading of a
  // field-permission entry's vote under its row condition (`when`).
  buildEffectiveFieldPermissions,
  fieldPermissionVote,
  // [ADR-0066 ⑧] The one super-user predicate (the row bypass), and the field
  // merge's one "all fields" vote, `viewAllFields` (the field-axis split,
  // ruling of record 6912661484: View All / Modify All cast no field vote).
  holdsSuperuserBypass,
  viewAllFieldsReadVote,
  type FieldConditionVerdict,
  type FieldPermissionEntryLike,
  type EffectiveFieldPermissionsInputSet,
} from './effective-object-permissions.js';

// [#30237] The lifecycle-verb → row-level-security operation mapping
// (transfer/restore → update, purge → delete), read by plugin-security and
// plugin-sharing alike.
export { LIFECYCLE_VERB_RLS_OPERATION, rlsOperationForVerb } from './lifecycle-verb-rls-operation.js';

// Commit f586f1a89 (maintainer ruling 2026-08-08, Option A) — the SINGLE ExecutionContext
// assembly shared by every transport entry point, with the anonymous face as
// two NAMED entries (fail-closed default / explicit guest) instead of drift.
export {
  assembleExecutionContext,
  assembleExecutionContextOrGuest,
  ENTRY_EXECUTION_CONTEXT_FIELDS,
  userTextLocalesOf,
  type EntryExecutionContextField,
  type ExecutionContextEntryFields,
  type ExecutionContextAssemblyInput,
  type OAuthTokenProvenance,
  type EntryLocalization,
} from './assemble-execution-context.js';

// ADR-0095 D2/D3 — the monotonic posture ladder: derivation from capability
// grants + the rung→injection-rule mapping and its tested invariants.
export {
  POSTURE_LADDER,
  POSTURE_RANK,
  POSTURE_INJECTION_RULE,
  derivePosture,
  postureVisibleRows,
  type PostureEvidence,
  type LadderRow,
  type LadderPrincipal,
} from './posture-ladder.js';
export {
  isAuthGateAllowlisted,
  evaluateAuthGate,
  normalizeAuthGate,
  matchInboundHookRoute,
  // [#23287, ruling C′] The posture scope reader and the per-user posture
  // computation the API-key admission seam asks.
  authGateScope,
  userAuthGateSourceOf,
  accountScopeAuthGate,
  type AuthGate,
  type InboundHookRouteMatch,
  type UserAuthGateSource,
  INBOUND_HOOK_QUALIFIER_EXCLUSIONS,
} from './auth-gate.js';
// [ADR-0150 D5] The inbound hook's one refusal and its qualified address's admission.
export {
  INBOUND_HOOK_REFUSAL_STATUS,
  inboundHookRefusal,
  inboundHookJsonResponse,
  inboundHookRefusalResponse,
  admitInboundHookAddress,
  type InboundHookAddress,
} from './inbound-hook-answer.js';

// Managing API keys is a signed-in-session act on every data door: the one
// rule the runtime dispatcher's and RestServer's per-object gates ask.
export {
  apiKeyManagementCredentialRefusal,
  API_KEY_MANAGEMENT_READ_OPERATIONS,
  API_KEY_MANAGEMENT_SESSION_REQUIRED_MESSAGE,
  type ApiKeyManagementCredentialInput,
} from './api-key-management-credential.js';

// #2567 — the single anonymous-deny decision shared by every HTTP seam.
export {
  shouldDenyAnonymous,
  ANONYMOUS_DENY_BODY,
  ANONYMOUS_DENY_STATUS,
  ANONYMOUS_DENY_CODE,
  ANONYMOUS_DENY_MESSAGE,
  type AnonymousDenyInput,
} from './anonymous-deny.js';

// ADR-0091 D1/D2 — grant validity windows, the shared resolution-time predicate.
export {
  isGrantActive,
  isGrantExpired,
  isUnitMembershipActive,
  UNIT_MEMBERSHIP_DATE_COLUMNS,
  type GrantValidityWindow,
  type UnitMembershipDates,
} from './grant-validity.js';

// ADR-0131 D2–D4 — the ONE by-name read of the security catalog (positions,
// permission sets, capabilities) over the engine registry and the metadata
// service. It says a definition EXISTS under a name, never that it is in
// effect: the activation ledger is the authority for that
// (`readDisabledCatalogNames`, exported with the resolver below).
export {
  createSecurityCatalogReader,
  bindSecurityCatalogReader,
  securityCatalogReaderOf,
  type SecurityCatalogType,
  type SecurityCatalogSourceName,
  type SecurityCatalogRegistry,
  type SecurityCatalogMetadataService,
  type SecurityCatalogSources,
  type SecurityCatalogEntry,
  type SecurityCatalogReader,
  // ADR-0150 D3/D4/D7 — permission sets by (package, name), the resolver handed in.
  resolveCatalogReference,
  // ADR-0150 D8 — a stored reference read by its package column (R1, R3).
  storedPermissionSetScope,
  // ADR-0150 D2/D3 — an identity read from a set's name reads the platform's holder only.
  permissionSetHolderIsPlatform,
  holdsPlatformPermissionSet,
  type HeldPermissionSets,
  type SecurityCatalogPackageScopedRegistry,
  type SecurityCatalogReferenceScope,
  type SecurityCatalogResolution,
} from './security-catalog.js';
export {
  bindCatalogNameHolderReaders,
  catalogNameHolderReaderOf,
  positionHolderMoveRecorderOf,
  type CatalogNameHolderReader,
  type CatalogNameHolderReaders,
  type CatalogNameHolderSubject,
  type CatalogNameHolders,
  type MovedPositionHolders,
  type PositionHolderMoveRecorder,
} from './catalog-name-holders.js';

// ADR-0168 D3.2 — the ONE answer to "which sets does this position distribute":
// the app's declared sets with the customer's `position_extension` difference
// composed beside them (never a new definition object), each with its scope.
export {
  positionGrantedSets,
  positionGrantedSetsByName,
  readPositionAdjustment,
  declaredPositionSetNames,
  adjustablePositionOwner,
  POSITION_EXTENSION_TYPE,
  type PositionGrantedSet,
  type PositionGrantedSets,
  type PositionAddedSet,
  type PositionAdjustmentRead,
  type PositionAdjustmentSkip,
} from './position-granted-sets.js';

// ADR-0168 D3.3 — an app's permission set composed with the customer's
// `permission_extension` difference, at the catalog read (and nowhere else);
// an unreadable difference closes the set (D4.7).
export {
  adjustablePermissionSetOwner,
  isGuestDoorRequestedPermissionSet,
  describePermissionSetAdjustment,
  closedPermissionSet,
  composePermissionSetDefinition,
  createPermissionSetComposer,
  PERMISSION_EXTENSION_TYPE,
  type PermissionExtensionFinding,
  type PermissionSetAdjustment,
  type PermissionSetAdjustmentRegistry,
  type PermissionSetComposer,
} from './permission-set-adjustment.js';

// ADR-0168 D2, D4 — what an app upgrade does to the customer's access
// adjustments: ONE classification, read by the upgrade plan before the
// upgrade and by the access upgrade boot report after it.
export {
  ACCESS_ADJUSTMENT_CLASSES,
  ACKNOWLEDGED_ACCESS_ADJUSTMENT_CLASSES,
  OBJECT_EXTENSION_TYPE,
  accessAdjustmentsToAcknowledge,
  appAccessSideOf,
  classifyAccessAdjustments,
  classifyAccessUpgradeAdjustments,
  compareAccessAdjustmentFindings,
  isOwedAccessAdjustment,
  objectsOwnedByPair,
  readAccessAdjustmentRows,
  readAccessAdjustmentStanding,
  type AccessAdjustmentClass,
  type AccessAdjustmentFinding,
  type AccessAdjustmentRegistry,
  type AccessAdjustmentRow,
  type AccessAdjustmentRowType,
  type AccessAdjustmentSides,
  type AccessAdjustmentStanding,
  type AccessUpgradeSides,
  type AppAccessSide,
  type ObjectOwnedByPair,
  type UnchangedAdjustmentCell,
} from './access-adjustment-findings.js';
export { fieldsBesideApp, type FieldsBesideApp } from './access-adjustment-fields.js';

// ADR-0168 D3.3 — the save side: an edited whole set compared with the app's
// own gives the row; who holds the set, for the audience floor and the
// confirmation's notes (the adjustment door, `@objectstack/runtime`).
export {
  derivePermissionSetAdjustment,
  describePermissionSetHolders,
  type PermissionExtensionCells,
  type PermissionSetAdjustmentDerivation,
  type PermissionSetAdjustmentRefusal,
  type PermissionSetHolderAddress,
} from './permission-set-adjustment-diff.js';
export { keepStoredCells } from './permission-set-adjustment-kept-cells.js';

// [ADR-0168, epic phase 2] The impact of a proposed access change, per person,
// worked out with the one position function and the composed catalog; and the
// provenance explain reads for an answer the organization's adjustment decides.
export {
  computeAccessImpact,
  proposedPositionGrantedSets,
  readExplainAdjustmentProvenance,
  objectCellAdjustment,
  deniedByAdjustment,
  fieldsClosedByUnreadableAdjustment,
  fieldAdjustment,
  objectDefaultVisibilityProvenance,
  ACCESS_IMPACT_HOLDER_CEILING,
  ACCESS_IMPACT_READ_PAGE_ROWS,
  type AccessImpactPlan,
  type AccessImpactInput,
  type ExplainAdjustmentProvenance,
} from './access-impact.js';

// ADR-0150 D8 — a grant whose package no longer serves its set confers nothing
// beside a grant of the same user, set and organization bound to the holder it
// reads: the authorization resolver and the boot report ask the one rule.
export { boundGrantPackages, staleGrantBesideBoundGrant } from './stale-grant-beside-bound.js';

// ADR-0131 D3/D4/D10 — the junction rows turned into the `permissionSets` each
// position definition carries. Applied by the upgrade ceremony (`os migrate`),
// never at boot.
export {
  convertPositionBindingRows,
  convertDeactivatedCatalogRows,
  type ActivatableCatalogRow,
  type CatalogLedgerRow,
  type CatalogDeactivationConversion,
  type CatalogRowForConversion,
  type PositionBindingRow,
  type PositionBindingConversionInput,
  type PositionBindingFate,
  type DanglingPositionBinding,
  type PositionBindingConversion,
} from './position-binding-conversion.js';

// ADR-0131 D3/D10 — a Setup-authored catalog row turned into the definition it
// carries, so the upgrade ceremony (`os migrate`) can save it through the
// metadata door. Pure; applied by the ceremony, never at boot.
export {
  permissionSetDefinitionFromRow,
  type PermissionSetRowForDefinition,
} from './permission-set-row-definition.js';
export {
  positionDefinitionFromRow,
  type PositionRowForDefinition,
} from './position-row-definition.js';
export {
  emailTemplateDefinitionFromRow,
  type EmailTemplateRowForDefinition,
} from './email-template-row-definition.js';

// [commit f8eb73601] The measured read surface of the administrator derivation — the
// single source `plugin-auth`'s break-glass standing-key lists correspond to.
export {
  ADMIN_STANDING_SURFACE,
  ADMIN_STANDING_NON_TABLE_INPUTS,
  ADMIN_STANDING_PLATFORM_ENUMERATION,
  adminStandingTables,
  adminStandingColumns,
  type AdminStandingTable,
  type AdminStandingNonTableInput,
  type AdminStandingPlatformEnumeration,
} from './admin-standing-surface.js';

// [#11663 L2] The DEPLOYMENT-CONFIG anchor for PLATFORM_ADMIN — parse,
// normalization and match predicate for `OS_PLATFORM_OWNER_EMAIL`, consumed by
// `resolve-authz-context.ts` §6b-config. Exported so the sibling legs
// (plugin-auth's break-glass guard, plugin-security's bootstrap, the audit
// surface) ask the SAME question instead of re-implementing the parse — which
// is the whole reason the config read has exactly one home.
//
// [#11663 L5] ⛔ `reportLegacyPlatformAdminGrant` and
// `resetLegacyPlatformAdminGrantReport` are NO LONGER exported — they are gone.
// They carried L4's time-boxed migration notice, and L5 is that window's exit.
export {
  PLATFORM_ADMIN_EMAIL_SEPARATOR,
  normalizePlatformAdminEmail,
  parsePlatformAdminEmails,
  resolvePlatformAdminEmails,
  resetPlatformAdminEmailMemo,
  matchesConfiguredPlatformAdmin,
  isConfiguredPlatformAdminEmail,
  setPlatformAdminConfigSink,
  type PlatformAdminEmailConfig,
  type PlatformAdminConfigSink,
} from './platform-admin.js';

// [#7678] ADR-0090 D5/D9 — the audience-binding suggestion `?status=` vocabulary,
// shared by the runtime dispatcher's `/security` domain and the live REST route.
export {
  AUDIENCE_BINDING_SUGGESTION_STATUSES,
  AUDIENCE_BINDING_SUGGESTION_STATUS_VALUES,
  isAudienceBindingSuggestionStatus,
  unknownAudienceBindingSuggestionStatusMessage,
  type AudienceBindingSuggestionStatus,
} from './audience-binding-suggestion-status.js';

// #7284 — the `__` operation-private-key convention, the CONSUMER half of the
// ExecutionContext lifecycle `assemble-execution-context.ts` opens. One owner
// for the rule three packages had hand-copied (#7141 / #7145 / #7204).
export {
  OPERATION_PRIVATE_KEY_PREFIX,
  withoutOperationPrivateKeys,
} from './operation-private-keys.js';

// #25653 — the provenance mark a hook's `runAs: 'system'` and an action body's
// elevation carry, so the identity-assignment refusal tells them from platform
// `sudo()` writes. Set by objectql and runtime, read by plugin-security.
export {
  APP_AUTOMATION_ELEVATION,
  APP_AUTOMATION_ELEVATIONS,
  appAuthoredSystemContext,
  markAppAutomationElevation,
  appAutomationElevationOf,
  carryAppAutomationElevation,
  withoutAppAutomationElevation,
  type AppAutomationElevation,
  isActionBodyElevation,
} from './app-automation-elevation.js';

// #44280 — whose app-authored body a context runs, beside the mark above.
export {
  APP_AUTOMATION_OWNER,
  appAutomationOwnerOf,
  sameAppAutomationOwner,
  shippedByPackage,
  storedInEnvironment,
  withAppAutomationOwner,
  type AppAutomationOwner,
} from './app-automation-owner.js';

// #44082 — the record a flow run or an app's hook runs for, on its system
// context. Set by service-automation and objectql, read by objectql's
// owning-company stamp (ADR-0117).
export { TRIGGERING_RECORD, triggeringRecordOf, withTriggeringRecord, type TriggeringRecord } from './triggering-record.js';

// The mark a decided flow segment's data context carries naming the user the
// run began for (or none). Set by service-automation, read by plugin-security's
// organization wall.
export { RUN_CALLER, isRunCallerGuest, markRunCaller, runCallerGuest, runCallerOf, type RunCaller, type RunCallerGuest } from './run-caller.js';

// #28881 — the mark a flow run's system elevation carries so its record writes
// keep the write-time reference check. Set by service-automation, read by
// objectql.
export {
  FLOW_WRITE_REFERENCE_CHECK,
  markFlowWriteReferenceCheck,
  keepsFlowWriteReferenceCheck,
} from './flow-write-reference-check.js';

// The mark Create User and Add SSO users put on the new user's own permission
// set grant. Set by plugin-auth, read by plugin-security's end-and-reason rule.
export {
  ACCOUNT_CREATION_GRANT,
  markAccountCreationGrant,
  isAccountCreationGrantFor,
} from './account-creation-grant.js';

// The mark a service verb's own write carries for one reference to a record
// the same call authorized and created. Set by service-storage's
// file-attachments writer, read by objectql's write-time reference check.
export {
  VOUCHED_REFERENCES,
  vouchForReference,
  isVouchedReference,
  withoutVouchedReferences,
  type VouchedReference,
} from './vouched-reference.js';

// #48372: a door that writes many records asks once per person whether a new
// owner may read the object. Opened by the doors, read by objectql's check.
export { askingOwnersOnce, ownerReadScope } from './owner-read-answers.js';

// #30205 — a banned user's open work: the per-object counts, the optional bulk
// hand-over (both read and written as the caller), and the ban-in-force
// predicate objectql's write-time reference check refuses a new assignment by.
export {
  USER_ASSIGNED_WORK_FIELD_CAP,
  USER_WORK_TRANSFER_ROW_CAP,
  USER_WORK_FAILURE_SAMPLE,
  userAssignedWorkFields,
  countUserAssignedWork,
  transferUserAssignedWork,
  UserWorkTransferRefusal,
  type UserApprovalsProvider,
  type UserAssignedWorkField,
  type UserWorkEngine,
  type UserAssignedWorkCount,
  type UserAssignedWorkHoldReason,
  type UserAssignedWorkSummary,
  type UserWorkFailureDescriber,
  type UserWorkTransferFailure,
  type UserWorkTransferOutcome,
  type UserWorkTransferReport,
  assertAssignableUser,
} from './user-assigned-work.js';
export { PENDING_APPROVAL_OBJECT, type UserApprovalsSource } from './user-pending-approvals.js';

// #35402 — the Change Owner action's server half (rulings 7000556646 and
// 7000907189 on #35315): one record or a list of them handed to a person or an
// ownership queue, as the caller, on an object that offers the action.
export {
  CHANGE_OWNER_DISABLED,
  CHANGE_OWNER_NOTIFICATION_TEXT,
  CHANGE_OWNER_NOTIFICATION_TOPIC,
  CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR,
  changeOwnerOffReason,
  changeOwnerOffRefusal,
  changeRecordOwner,
  changeRecordsOwner,
  transferCascadeRelations,
  type ChangeOwnerCascadeCandidate,
  type ChangeOwnerCascadeOutcome,
  type ChangeOwnerCascadeRelation,
  type ChangeOwnerEngine,
  type ChangeOwnerMessaging,
  type ChangeOwnerReport,
  type ChangeOwnerResult,
  type ChangeOwnerTarget,
} from './change-record-owner.js';

// #44086 — moving records to another company (ADR-0117), as the caller: the
// write option that asks for it, the move, its preview and its report.
export {
  MOVE_OWNING_COMPANY,
  asksToMoveOwningCompany,
  carriesCompanyColumn,
  companyDetailsOf,
  companyObjectDefinition,
  moveRecordsToCompany,
  previewMoveToCompany,
  type CompanyCount,
  type CompanyDetail,
  type MoveCompanyDetailOutcome,
  type MoveCompanyDetailPreview,
  type MoveCompanyEngine,
  type MoveCompanyPreview,
  type MoveCompanyReport,
  type OwningCompanyTarget,
  type RecordCompany,
} from './move-record-company.js';

// [#44086, ADR-0117] What another kind or parent of a business unit does to the
// company of people and records, read before the save.
export {
  previewUnitCompanyChange,
  type UnitCompanyChange,
  type UnitCompanyEngine,
  type UnitCompanyGroup,
  type UnitCompanyPreview,
  type UnitCompanyRecords,
} from './unit-company-change.js';

// #44085 — which records a company cannot take because it holds their number
// already (ADR-0120, `unique: 'company'`): asked by the preview above and by
// `@objectstack/objectql`'s fill of old records.
export {
  CompanyDuplicates,
  companyUniqueKeysOf,
  type CompanyDuplicateFind,
  type CompanyPlacement,
} from './company-duplicates.js';

// Ruling of record 6355206139 — the EXTERNAL rung's OWD seam: plugin-security
// stamps whether a held grant's RLS speaks, plugin-sharing floors the OWD.
export {
  EXTERNAL_READ_GRANT_KEY,
  EXTERNAL_WRITE_GRANT_KEY,
  isExternalAudienceContext,
  externalGrantSpeaks,
  owdForAudience,
} from './external-owd-floor.js';

// [ADR-0090 D11] An external member and a record without a person owner: which
// objects the rule covers, and whether a row rule is still missing.
export { isUnownedBusinessObject, externalNeedsRowRule } from './external-unowned-rows.js';

// The caller-scoped "which of these parent records can the caller read?" probe
// every parent-derived read gate asks (comments, activity, ledger, attachments,
// mail). One owner for the body two packages had hand-copied.
export {
  resolveReadableParentIds,
  type ReadableParentIdsEngine,
} from './readable-parent-ids.js';

// [ADR-0117 D6] The records a `company` depth reaches, as a filter and for one row.
export {
  COMPANY_REACH_FIELD,
  NO_COMPANY_REACHED,
  companyReachAdmits,
  companyReachColumns,
  companyReachFilter,
  reachesNoCompany,
  recordsNameACompany,
  recordsNameAnOrganization,
  unitedCompanyReach,
} from './company-reach.js';
export {
  OWN_COMPANY_DEFAULT_WITHHELD_KEY, ownCompanyDefaultWithheld, withOwnCompanyDefaultWithheld, withOwnCompanyDefaultWithheldFromTransfer,
} from './own-company-default.js';

// [#11968] Authorization caching SUBSTRATE, TTL-bounded and invalidated over a
// best-effort cross-node channel — the channel contract and the boot-time
// posture statement (#11633 §3, Fork 2 → B, ruled 2026-08-25). No cache lives
// here and nothing consumes these yet; leg B (#11967) is the first consumer.
// Read the channel module before using either: the TTL is the correctness
// contract, and a missed message is EXPECTED.
export {
  AUTHZ_INVALIDATED_CHANNEL,
  type AuthzInvalidationReason,
  type AuthzInvalidatedPayload,
} from './authz-invalidation-channel.js';
export {
  AUTHZ_GRANTS_CACHE_TTL_ENV,
  resolveAuthzCachePosture,
  readAuthzGrantsCacheTtlMs,
  reportAuthzCachePosture,
  type AuthzInvalidationBusState,
  type AuthzCachePosture,
  type AuthzCachePostureInput,
  type AuthzCachePostureStatement,
  type AuthzGrantsCacheTtlReading,
  type AuthzPostureSink,
} from './authz-cache-posture.js';

// The bounds a caller's message passes before the mail service sends it, shared
// by the HTTP send door (rest) and the script-body door (runtime).
export {
  boundCallerMail,
  mailAddressOf,
  isPlainMailObject,
  SENDER_HEADER_NAMES,
  type CallerMailIdentity,
  type CallerMailSenderSource,
  type CallerMailBoundsResult,
} from './caller-mail-bounds.js';

// The flow start rules a by-name start of a published flow
// (`flowStartRefusal`, runtime) and a dry run of an unpublished definition
// (`IAutomationService.dryRun`, service-automation) both ask — one spelling.
export {
  missingCapabilities,
  requiredPermissionsRefusal,
  AI_ACCOUNT_ELEVATED_START_REFUSAL,
  isAiServiceAccount,
  aiAccountElevatedStartRefusal,
  requiredPermissionsStartRefusal,
  type FlowStartPermissionRefusal,
} from './flow-start-rules.js';

// [ADR-0139 D4, D5] The registry-only half of the parent-record read gates:
// the door rule, the parents a read names, the enumeration and D5's two
// classes — asked by plugin-audit's gates and by the sharing layer's
// primary-record arm.
export {
  PARENT_OBJECT_NAME_RE,
  doorServedParentObjects,
  namedParentObjects,
  enumerateParentObjects,
  parentProbeClassOf,
  planParentReads,
  type ParentReadPlanEngine,
  type ParentReadPlanSubject,
  type ParentProbeClass,
  type ParentReadPlan,
} from './parent-record-read-plan.js';

// [ADR-0139 D7] Which objects a task or a note derives read access through:
// the cycle, depth and D5-class judgement made where the arm is built.
export {
  PRIMARY_RECORD_READ_OBJECTS,
  PRIMARY_RECORD_READ_MAX_CHAIN_DEPTH,
  derivesReadFromPrimaryRecord,
  judgePrimaryRecordParents,
  withheldPrimaryRecordParents,
  type PrimaryRecordParentWithheld,
  type PrimaryRecordParentRefusal,
  type PrimaryRecordParentJudgement,
} from './primary-record-read-parents.js';

// The request's grant rows: the transport opens `withRequestGrantRows` per
// inbound request, and every resolution of a person's grants inside it runs on
// rows read once, until a write to a grant object. Request-scoped; never a cache.
export { openTransactionOf } from './open-transaction.js';
export { currentInboundRequest, withRequestGrantRows, type InboundRequest } from './request-grant-rows.js';
export { readAccountRow, readPrincipalRowsTogether } from './resolve-authz-context.js';

// Whether the read being asked decides a write: the scope the master-detail
// write gate asks in, and where a read granted for reading alone answers
// nothing. Here because its readers (`@objectstack/plugin-security` and
// `@objectstack/plugin-sharing`) cannot import each other.
export { askedByAWrite, isAskedByAWrite } from './asked-by-a-write.js';

// Which title names a record to one reader, in a text written for that reader.
// Here because its callers (`@objectstack/plugin-approvals` and
// `@objectstack/plugin-audit`) cannot import each other.
export { recordTitleAsServed } from './record-title-as-served.js';
