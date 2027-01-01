// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * resolveAuthzContext — the SINGLE source of truth for resolving an inbound
 * request's identity + authorization context (positions, permissions, RLS scoping).
 *
 * Every HTTP entry point (REST server, runtime dispatcher, MCP, any future
 * transport) MUST resolve authorization through this function — never by
 * re-reading `sys_member` / `sys_user_position` / `sys_*_permission_set` itself.
 *
 * Why this exists: authorization resolution used to be DUPLICATED across the
 * REST server (`@objectstack/rest`) and the runtime dispatcher
 * (`@objectstack/runtime`). On a security path, duplicated logic drifts and the
 * drift is silent: the REST copy had quietly omitted `sys_user_position` (so custom
 * roles granted via the ADR-0057 D4 platform-RBAC path didn't apply over REST),
 * `sys_position_permission_set`, `mapMembershipRole` normalization, the
 * platform-admin derivation, and the `ai_seat` synthesis. The API-key half was
 * already shared here (`resolveApiKeyPrincipal`); this completes the extraction
 * by bringing session + role/permission aggregation home too. There is now ONE
 * implementation; both entry points are thin adapters that supply `ql` /
 * `getSession` their own way and delegate here.
 *
 * Fail-closed: every read is defensive about a MISSING service — an unwired
 * `ql` yields a partial context (even `{ positions: [], permissions: [] }`) and
 * enforcement stays the SecurityPlugin's job, never this resolver's.
 *
 * ⚠️ [commit 6a180e42d] A FAILED read is not a missing service, and since the 2026-08-30
 * ruling the two no longer share an answer. When a permission-store read is
 * issued and THROWS, this resolver raises {@link AuthzStoreUnavailableError}
 * instead of reporting an empty grant set: an outage must not be answerable as
 * a capability denial. See `authz-store-unavailable.ts` for the full reasoning
 * and for why the failure is a throw rather than a field on the envelope.
 *
 * ⚠️ …with ONE positively-identified exception, ruled the same day: a read that
 * failed because the table was never PROVISIONED is quiet, because there
 * "zero capabilities" is the true answer rather than an invention. The full
 * boundary, the ruling's verbatim text and the risk signed off with it are in
 * `tryFind`'s `catch` — read that before changing anything on this path.
 */

import { AuthzStoreUnavailableError, isAuthzStoreUnavailableError } from './authz-store-unavailable.js';
// [commit 6a180e42d, ruled 2026-08-30] `isMissingTableError` is the one "was this READ
// failure just an unprovisioned table?" predicate. It was `@objectstack/metadata`'s
// until this resolver needed it; metadata depends on core, so the ruling relocated
// it to `@objectstack/types` — which core already depends on — rather than let a
// second copy of a security-relevant classifier exist. See `tryFind`'s catch.
//
// [#13667 / #11663 L5] `resolveTenancyPosture` is the REQUESTED tenancy posture. It
// is read at exactly one place below (§6) to key the grant anchor of platform standing
// ({@link grantAnchorsPlatformStanding}) to the same walled postures the BOOT-side detector already keys on — the same
// module, the same function, the same fail-stricter direction that detector reads.
// It asks the ENVIRONMENT, never the engine, so the gate adds no query.
import { isMissingTableError, resolveTenancyPosture } from '@objectstack/types';
import {
  mapMembershipRole,
  BUILTIN_IDENTITY_PLATFORM_ADMIN,
  BUILTIN_IDENTITY_ORG_EXTERNAL,
  ADMIN_FULL_ACCESS,
  ADMIN_FULL_ACCESS_CAPABILITIES,
  GUEST_POSITION,
  EVERYONE_POSITION,
  ORGANIZATION_ADMIN_GRANTS,
} from '@objectstack/spec';
import { SystemObjectName } from '@objectstack/spec/system';
import type { AuthzPosture, TenancyPosture } from '@objectstack/spec/security';
import { isSystemPermissionSetGrant, postureEnforcesWall } from '@objectstack/spec/security';
import { isValueDomainMember } from '@objectstack/spec/shared';
import type { AuthSessionApi, EffectivePermissionSetOrigin } from '@objectstack/spec/contracts';

import { ApiKeyLifecycleRefusalError, resolveApiKeyAdmission } from './api-key.js';
import type { ApiKeyLifecyclePolicySource, ApiKeyRefusalReason } from './api-key.js';
import type { CredentialUseClientInput } from './credential-use-client.js';
import { normalizeAuthGate, type AuthGate, type UserAuthGateSource } from './auth-gate.js';
import { isGrantActive, nextGrantValidityBoundary } from './grant-validity.js';
import { openUserGrantsCache } from './resolve-user-grants-cache.js';
import { openRequestGrantsMemo, withRequestGrantsMemo } from './request-grants-memo.js';
import { openGrantRowsHold } from './request-grant-rows.js';
import { isWeakKey, openTransactionOf } from './open-transaction.js';
import { matchesConfiguredPlatformAdmin, resolvePlatformAdminEmails } from './platform-admin.js';
import { findDefaultOrganization } from './default-organization.js';
import { organizationAnchorsPlatformStanding } from './platform-standing-anchor.js';
import {
  organizationReachAdmits,
  organizationReachRowOwner,
  resolveOrganizationReach,
  UNOWNED_ORGANIZATION_REACH,
  type OrganizationReach,
} from './organization-reach.js';
import { derivePosture } from './posture-ladder.js';
import { boundGrantPackages, staleGrantBesideBoundGrant } from './stale-grant-beside-bound.js';
import {
  permissionSetHolderIsPlatform,
  resolveCatalogReference,
  securityCatalogReaderOf,
  storedPermissionSetScope,
  type SecurityCatalogEntry,
  type SecurityCatalogReader,
  type SecurityCatalogReferenceScope,
} from './security-catalog.js';
// [ADR-0168 D3.2] A position's sets: the app's declaration with the customer's difference beside it.
import { positionGrantedSets } from './position-granted-sets.js';
import type { PermissionSetAddressParsed } from '@objectstack/spec/kernel';
import { resolveSystemWriteOrganization, type SystemWriteOrganizationDecision } from './system-write-organization.js';
import { isUnregisteredSetting, markLocaleUnset } from './workspace-locale.js';
import { METADATA_ACTIVATION_TABLE } from '../utils/metadata-activation-store.js';

/** The transport-agnostic authorization envelope produced from a request. */
export interface ResolvedAuthzContext {
  userId?: string;
  /**
   * The ACTIVE organization this request operates in.
   *
   * ⚠️ [#15409] For a session principal this is a VETTED value, never the
   * stored `activeOrganizationId` as read: a claim that is not in
   * {@link accessible_org_ids} is dropped and the context resolves with no
   * active organization at all. Absent here is the fail-closed state, not a
   * missing lookup — Layer 0 denies on it. [ADR-0093 D8.1, as amended] The
   * claim is vetted under EVERY tenancy posture, `single` included: a person's
   * data access requires a current membership in the organization, judged on
   * each request.
   */
  tenantId?: string;
  email?: string;
  accessToken?: string;
  positions: string[];
  permissions: string[];
  /**
   * [#25799] The names in {@link permissions} this principal holds through its OWN
   * permission-set grant rows (`sys_user_permission_set`, §6): each row applying in
   * this tenant, inside its validity window, naming a set the catalog holds that the
   * activation ledger has not switched off. A set a held position's definition also
   * names (§6a) is listed too; a set ONLY a definition names is not. It grants
   * nothing of its own: it is the resolver's own split of the two channels, read by
   * the explainer to tell an assignment row from a position definition.
   */
  directPermissions: string[];
  /**
   * [ADR-0150 D3] Each permission set this resolution granted, as the
   * `(packageId, name)` the catalog resolved it to
   * ({@link UserAuthzGrants.permissionSetAddresses}) — what the security
   * plugin's evaluator resolves exactly, so it never picks between two holders
   * of a name. Carried onto `ExecutionContext.permissionSetAddresses`.
   */
  permissionSetAddresses?: PermissionSetAddressParsed[];
  systemPermissions: string[];
  tabPermissions?: Record<string, 'visible' | 'hidden' | 'default_on' | 'default_off'>;
  /** Fellow-org user IDs for RLS scoping of identity tables (`id IN (...)`). */
  org_user_ids: string[];
  /**
   * [ADR-0105 D2] Every organization this principal currently holds a VALID
   * membership in — the caller's org access set, and the read reach of the
   * `group` tenancy posture (Layer 0 becomes `organization_id IN (...)`).
   * Resolved here, once, so no surface re-derives it; empty for an anonymous or
   * membership-less principal, which fails the group wall closed.
   *
   * [ADR-0093 D8.1, as amended] Empty for an authenticated person is also what
   * places them OUTSIDE every organization under any posture
   * (`isOutsideEveryOrganization`, `tenant-layer0-verdict.ts`): Layer 0 then
   * walls them out of every organization's tenant rows, `single` included.
   */
  accessible_org_ids: string[];
  /**
   * [ADR-0095 D2/D3] The monotonic posture rung this principal resolves to,
   * DERIVED once here from held capability grants (never a better-auth role):
   * `PLATFORM_ADMIN` (the anchoring `admin_full_access` grant, or — since #11663
   * L2 — a VERIFIED `sys_user.email` on the deployment's declared
   * administrator list) > `TENANT_ADMIN`
   * (`organization_admin`) > `MEMBER` (the authenticated floor), and
   * `EXTERNAL` for a holder of `org_external` ([ruling of record 6355206139],
   * see `posture-ladder.ts`). Present only for an authenticated principal;
   * anonymous requests carry no rung.
   */
  posture?: AuthzPosture;
  /**
   * [Ruling of record 6355206139, letter B] `'external'` when the principal
   * holds `org_external` — the organization's external population — and absent
   * otherwise (absent reads as `'internal'`, `ExecutionContext.audience`).
   * Carried beside {@link posture}, which is `EXTERNAL` for the same holders,
   * so the seams that key on the population (the OWD floor in
   * `plugin-sharing`) read it off the envelope instead of re-deriving it.
   */
  audience?: 'external';
  /**
   * [ADR-0151 D3] `'agent'` when {@link userId} is an AI service account
   * ({@link UserAuthzGrants.principalKind}). Only an API key admits one (an
   * account never holds a session). The shared assembler stamps it as the agent
   * principal of its own request, with no `onBehalfOf`.
   */
  principalKind?: 'agent';
  /**
   * [#23287, ruling C′ item 3] The credential that admitted {@link userId}:
   * `'api_key'` when an API key did (step 1 below), `'session'` when the
   * session / bearer read did (step 2). Absent for an anonymous request and for
   * a refused key.
   *
   * A transport that re-reads the session for the ADR-0069 gate does so only
   * for `'session'`: a key-admitted request is judged by the key's answer
   * ({@link authGate}), never by a cookie that rode along beside the key.
   */
  credential?: 'api_key' | 'session';
  /**
   * The administrator who started the impersonation session that admitted
   * {@link userId} — `session.impersonatedBy` off the same session read
   * (better-auth's admin plugin; `sys_session.impersonated_by`). Set only when
   * {@link credential} is `'session'`; absent for an API key and for every
   * session the user started themselves.
   *
   * ATTRIBUTION ONLY: carried onto `ExecutionContext.impersonatedBy` so the
   * audit writer can name the person at the keyboard. Nothing in this
   * resolver's grant aggregation reads it — {@link userId} stays the
   * impersonated user, whose grants the request resolves.
   */
  impersonatedBy?: string;
  /**
   * [ADR-0069 · #23287, ruling C′ item 3] The principal's authentication-policy
   * posture, decided once here for whichever credential admitted it:
   *
   *  - `'api_key'` — the key OWNER's `account`-scope posture
   *    (`resolveApiKeyAdmission`'s `held` arm, asked of
   *    {@link ResolveAuthzInput.userAuthGates}). A `credential`-scope posture
   *    holds password sign-in alone and never appears here for a key.
   *  - `'session'` — the session user's posture, as the session read reports
   *    it (`normalizeAuthGate`), every scope included: a session IS the
   *    password sign-in.
   *
   * Absent when no policy holds the principal. A door refuses a context that
   * carries it with `403` and its `code` / `message` (`evaluateAuthGate`).
   */
  authGate?: AuthGate;
}

/** What an in-process better-auth session read answers, as `AuthSessionApi` declares it. */
type SessionRead = Awaited<ReturnType<NonNullable<AuthSessionApi['getSession']>>>;

export interface ResolveAuthzInput {
  /** Data engine (ObjectQL) exposing `find(object, { where, limit, context })`. */
  ql: any;
  /** Inbound request headers (Web `Headers` or a plain record). */
  headers: any;
  /**
   * Resolve a better-auth session from `headers`, returning `{ user?, session? }`
   * (or undefined). Optional — when omitted or throwing, only the API-key path
   * runs and anonymous requests resolve to an empty context.
   */
  getSession?: (headers: any) => Promise<any> | any;
  /** Clock injection for API-key expiry (tests). */
  nowMs?: number;
  /**
   * [#8287] The deployment's EFFECTIVE tenancy posture, as resolved from the
   * kernel's `tenancy` service (`effectiveTenancyPosture`) — never from
   * `OS_TENANCY_POSTURE`, which reports what was requested rather than what is
   * enforced (ADR-0093 D4/D5).
   *
   * Supplied by the transport because this resolver is deliberately
   * kernel-agnostic. OMITTING it disables the posture-conditional org-less
   * API-key refusal (`organization_required`) — so an unwired caller is never
   * made WORSE there, only less strict.
   *
   * [ADR-0093 D8.1, as amended] The membership rule does NOT read it: an
   * organization claim — a session's or an API key's — needs a current
   * membership in that organization under every posture and with no posture
   * supplied ({@link vetOrganizationClaim}).
   */
  tenancyPosture?: TenancyPosture;
  /**
   * [ADR-0138 D3/D4] This face takes the EXPLICIT guest entry
   * (`assembleExecutionContextOrGuest`): a request that resolves no principal
   * is served as the guest, so the guest's grants are resolved for it — the
   * sets bound to the `guest` anchor position, in the organization D4 derives
   * ({@link resolveGuestAnchorGrants}).
   *
   * Only the face that serves the guest asks for them (D2's adoption rule: the
   * guest-entry doors, classes 4 and 5). A face that answers an anonymous
   * request 401 (the fail-closed default entry) omits it and pays no read for
   * a guest it never serves — and no set bound to `guest` can reach a door that
   * never adopted the guest entry.
   */
  guestEntry?: boolean;
  /**
   * [#23287, ruling C′ item 3] The auth service's per-user posture
   * computation, bound by `userAuthGateSourceOf(authService)`. The API-key
   * admission seam asks it for a key's owner and holds the key on an
   * `account`-scope posture ({@link ResolvedAuthzContext.authGate}).
   *
   * Supplied by the transport, like {@link tenancyPosture}, because this
   * resolver is kernel-agnostic.
   *
   * [#23455] REQUIRED, and `undefined` is a VALUE a caller passes on purpose.
   * While it was optional, a seam that never named its source compiled, and
   * every API key it admitted skipped its owner's posture: a held owner's key
   * was served at three seams after ruling C′ refused it everywhere else. The
   * key is now present in every call, so the compiler names a new seam that
   * forgets it. Pass `userAuthGateSourceOf(authService)` wherever the kernel's
   * `auth` service is reachable (it answers `undefined` itself for a service
   * with no posture computation). Pass a bare `undefined` only where no auth
   * service exists at all — a kernel composed without `plugin-auth` has no
   * policy to hold anyone with — ⛔ never to quiet the compiler at a seam that
   * could reach one.
   */
  userAuthGates: UserAuthGateSource | undefined;
  /**
   * [#23367, ruling A] The auth service's API-key lifecycle policy, bound by
   * `apiKeyLifecyclePolicySourceOf(authService)`. The key-admission seam reads
   * it for the inactivity window and for the landing that anchors keys with
   * no recorded use or no expiry; a key its own state refuses (revoked,
   * expired, inactive) raises {@link ApiKeyLifecycleRefusalError} out of this
   * resolver.
   *
   * REQUIRED beside {@link userAuthGates}, for the #23455 reason, and with the
   * same rule for `undefined`: pass the bound source wherever the kernel's
   * `auth` service is reachable (it answers `undefined` itself for a service
   * with no policy), and a bare `undefined` only where no auth service exists
   * at all — ⛔ never to quiet the compiler at a seam that could reach one.
   */
  apiKeyLifecycle: ApiKeyLifecyclePolicySource | undefined;
  /**
   * [#31821] Where the request came from, handed to the key-admission seam
   * for the `credential_use` row an admitted key's use stamp produces
   * (`credential-use-client.ts`). Never read for any verdict. Omitted: that
   * row records the address as `not_supplied`.
   */
  client?: CredentialUseClientInput;
}

/**
 * [#15256 — maintainer ruling 2026-09-04, decision 2A] Say a posture-conditional
 * API-key refusal OUT LOUD, on the SERVER side, where the refusal is decided.
 *
 * ## Why the operator needs this and the caller must not get it
 *
 * Both refusals surface by leaving `userId` unset, so every transport answers
 * the generic anonymous `401 UNAUTHENTICATED` — byte-identical to sending no
 * credential at all. That is deliberate on the wire: a holder of someone else's
 * key must learn nothing about it, so ⛔ the response body is NOT changed by
 * this log and no `reason`, key id, principal or organization ever reaches a
 * caller. It is also why the operator was left with nothing: a key they can see
 * is neither revoked nor expired, and a 401 that says only "unauthenticated".
 *
 * `ResolvedAuthzContext.authRefusal` was that exit and never got a consumer
 * (zero readers outside test assertions, #8287 through #14273); #14273's A1
 * ruling removed the field. This log line is the operator exit that field
 * never delivered, and the one place the refusal REASON is observable.
 *
 * ## What may appear here
 *
 * The `sys_api_key` ROW id, the owner, the organization, the reason. ⛔ Never
 * the raw key and ⛔ never its at-rest hash — see `api-key.ts`'s SECURITY
 * header; the row id is derived from neither.
 *
 * ## Volume
 *
 * Bounded by real credentials, not by traffic: an unknown or absent key
 * resolves to `outcome: 'none'` and is never a refusal, so a key scanner
 * produces no lines here (a revoked, expired or inactive key is a real one, and
 * has its own line, {@link warnApiKeyLifecycleRefusal}). One line per refused request, deliberately —
 * a rate limiter would hide exactly the burst (an automation still running on a
 * key whose membership ended) that the operator most needs to see.
 *
 * `console.warn` and not an injected logger: this resolver is deliberately
 * kernel-agnostic and takes no host wiring, and a refusal that is only loud on
 * hosts which happened to wire a sink is not loud.
 */
function warnApiKeyRefusal(details: {
  reason: ApiKeyRefusalReason;
  keyId?: string;
  userId?: string;
  organizationId?: string;
}): void {
  const { reason, keyId, userId, organizationId } = details;
  console.warn(
    `[security] API key refused (${reason}): `
    + `key=${keyId ?? '<unknown>'} principal=${userId ?? '<unknown>'} `
    + `organization=${organizationId ?? '<none>'}. `
    + 'The caller received the generic 401 UNAUTHENTICATED — this reason is server-side only.',
  );
}

/**
 * [#23367, ruling A] The operator's line for an API-key lifecycle refusal —
 * the sibling of {@link warnApiKeyRefusal}, for the faces whose door answers
 * the generic 401 instead of relaying the branded refusal: there, this line
 * is the one place the reason is observable. Same content rules: the row id,
 * the owner and the code; ⛔ never the raw key or its hash. One line per
 * refused request, bounded by keys that really existed.
 */
function warnApiKeyLifecycleRefusal(code: string, keyId?: string, userId?: string): void {
  console.warn(
    `[security] API key refused (${code}): key=${keyId ?? '<unknown>'} principal=${userId ?? '<unknown>'}. `
    + 'A face that relays the refusal answered 403 with this code; any other face answered its generic 401.',
  );
}

/**
 * [#15409 — maintainer ruling 2026-09-05, option B] Say a DROPPED session
 * organization claim out loud, on the SERVER side, where the drop is decided —
 * the session mirror of {@link warnApiKeyRefusal} (#15256 / 2A).
 *
 * ## Why the operator needs this and the caller must not get it
 *
 * The drop is deliberately INVISIBLE on the wire: the principal stays
 * authenticated, no status code moves, no response field is added and no reason
 * travels. What the user sees is a session with no active organization — Layer
 * 0's existing fail-closed branch (`!organizationId ⇒ RLS_DENY_FILTER` in
 * `plugin-security/src/tenant-layer.ts`) — which is indistinguishable from
 * never having selected one. That is right for the caller and useless for the
 * operator, who otherwise has no way to learn that an offboarded member's live
 * session was still naming the organization they left.
 *
 * ## What may appear here
 *
 * The `sys_session` ROW id, the owner, the claimed organization, the reason.
 * ⛔ NEVER `sys_session.token` — that column's own field comment records a
 * replay-proven impersonation (a leaked token is `Authorization: Bearer` for
 * that user), so it is the one value this line must never carry. The row `id`
 * is a separate column and is derived from neither the token nor its hash.
 *
 * ## Volume
 *
 * One line per request that drops a claim — bounded by real sessions whose
 * membership ended, not by traffic. An anonymous or bogus cookie never reaches
 * here (no `userId`, no claim), so a prober writes nothing. Deliberately not
 * rate-limited: the burst — every request of a removed member's still-live
 * session, for up to the session's remaining lifetime — is exactly what the
 * operator needs to see.
 *
 * `console.warn` and not an injected logger, for the same reason the API-key
 * line is: this resolver is kernel-agnostic and takes no host wiring.
 */
function warnSessionOrganizationClaimDropped(details: {
  reason: 'organization_membership_ended';
  sessionId?: string;
  userId?: string;
  organizationId?: string;
}): void {
  const { reason, sessionId, userId, organizationId } = details;
  console.warn(
    `[security] Session organization claim dropped (${reason}): `
    + `session=${sessionId ?? '<unknown>'} principal=${userId ?? '<unknown>'} `
    + `organization=${organizationId ?? '<none>'}. `
    + 'The session stays authenticated with NO active organization — the wire is unchanged.',
  );
}

async function tryFind(
  ql: any,
  object: string,
  where: any,
  limit = 100,
  /**
   * Resolve inside ONE organization. Threaded into the execution context, so
   * the read routes through `SqlDriver.applyTenantScope` — the governed
   * chokepoint — rather than being re-implemented here as a bare equality.
   * Omitted keeps the pre-existing installation-wide read, which is what the
   * user-keyed reads above want (they are already narrowed by `user_id`) and
   * what a `single`-posture deployment wants everywhere.
   */
  organizationId?: string,
  /**
   * The columns to read. Omitted reads every column — and computes every
   * formula field the object declares, a formula that reads through a lookup
   * paying its own read for the hop. Named, the engine computes only the
   * formulas named (none, for a list of stored columns).
   */
  fields?: readonly string[],
  /**
   * [#29281] The order to read in. Omitted asks for none — every read but the
   * completion reads ({@link readRowsByIdToCompletion}),
   * which page by id and so must say so rather than trust a driver's default.
   */
  orderBy?: ReadonlyArray<{ readonly field: string; readonly order: 'asc' | 'desc' }>,
): Promise<any[]> {
  if (!ql || typeof ql.find !== 'function') return [];
  try {
    const context = organizationId ? { isSystem: true, tenantId: organizationId } : { isSystem: true };
    let rows = await ql.find(object, {
      where,
      limit,
      context,
      ...(fields ? { fields: [...fields] } : {}),
      ...(orderBy ? { orderBy: orderBy.map((o) => ({ ...o })) } : {}),
    } as any);
    if (rows && (rows as any).value) rows = (rows as any).value;
    return Array.isArray(rows) ? rows : [];
  } catch (err) {
    // [commit 6a180e42d] THE loud failure. This `catch` used to `return []`, which made a
    // FAILED read and an EMPTY one the same answer — so an outage of the
    // permission store resolved as an authenticated principal holding zero
    // capabilities, and the door answered a `403` byte-identical to a genuine
    // capability denial. Ruled 2026-08-30: distinguish the two, and fail LOUD.
    //
    // ⚠️ The `!ql` guard ABOVE deliberately still returns `[]`: "no engine is
    // wired" is not a failed read, and an embedder that never configured a data
    // plane must keep resolving to an empty-but-valid envelope exactly as
    // before. Only a read that was ISSUED and THREW reaches here.
    //
    // ── The boundary, and the risk signed off with it ──────────────────────
    //
    // "The read failed" is NOT one fact, and the first implementation of this
    // ruling proved it by turning four CI suites red. A read also throws when
    // the table was never PROVISIONED — a real engine, wired and reachable,
    // whose `sys_*` tables were never created. That is a supported, deliberately
    // tested deployment shape; `packages/runtime`'s
    // `notifications.hono.integration.test.ts` names it `ABSENT_AUTHZ_TABLES`.
    // There, "zero capabilities" is the TRUE answer rather than a fabrication:
    // nothing is provisioned, so nothing was withheld. Only an UNREACHABLE
    // store — the ruling's own word 不可达 — leaves the answer UNKNOWN, and only
    // an unknown answer may not be reported as a capability denial.
    //
    // Maintainer ruling, 2026-08-30, 第 5 场总监席决裁批 #9, verbatim:
    //
    //   > 采选项 A —— 把 `isMissingTableError` 从 `@objectstack/metadata` 迁至
    //   > `@objectstack/types`(core 已依赖);metadata 保留 re-export 兼容;
    //   > `tryFind` 仅对未被判定为「表未 provision」的读失败抛
    //   > `AuthzStoreUnavailableError`(SERVICE_UNAVAILABLE / 503)。
    //
    // ⚠️⚠️ THE SIGNED-OFF RISK — beside the predicate, as the ruling requires.
    // Ruling, verbatim:
    //
    //   > 签字在案:基于 driver 错误码的表缺失判定获准在安全路径上门控响亮性;
    //   > 其假阳方向(误判「表缺失」⇒ 静默恢复安静 403)是本裁定接受的已知风险,
    //   > 须在谓词旁注释写明并以测试钉住两个方向(真 outage ⇒ 响;真未 provision
    //   > ⇒ 零能力为真答案,不响)。
    //
    // Plainly: this predicate now GATES loudness on a security path. Its
    // false-POSITIVE direction — calling a genuine outage "table not
    // provisioned" — silently restores the quiet 403 this card exists to
    // remove, with no thrown error, no log line, and no other failing test to
    // notice it. That direction is an ACCEPTED, RECORDED risk, not an
    // oversight. It is acceptable because the predicate keys on driver CODES,
    // SQLSTATEs and errnos first, excludes the known superstring traps up
    // front, and returns `false` for anything it does not POSITIVELY
    // recognise — an unrecognised outage stays loud by default.
    //
    // ⛔ Do NOT widen `isMissingTableError` to make a first boot quieter: every
    // widening moves outages into this quiet branch. ⛔ Do NOT add a second
    // predicate here to hedge the accepted risk — a hedge makes loudness
    // conditional on two classifiers agreeing, which is strictly more ways to
    // fall silent, and the maintainer signed off the single-classifier design.
    // Both directions are pinned by name in `authz-store-unavailable.test.ts`
    // ('THE OUTAGE DIRECTION' / 'THE UNPROVISIONED DIRECTION'); keep them.
    //
    // `object` is passed as `readObject` so commit 4cda78c9b's narrowing applies: a
    // phrase that names some OTHER relation is not evidence about the table
    // this read asked for, and stays loud.
    if (isMissingTableError(err, object)) return [];
    throw new AuthzStoreUnavailableError(object, err);
  }
}

/** What {@link tryFind} is asked, its engine aside: two equal shapes are one read. */
type FindShape = Parameters<typeof tryFind> extends [any, ...infer Shape] ? Shape : never;

const grantRowsKey = (shape: FindShape): string => JSON.stringify(shape.map((part) => part ?? null));

/**
 * {@link tryFind} for the rows a person's grants are resolved from: the same
 * read, issued once per inbound request until a write to one of those objects
 * (`request-grant-rows.ts`).
 */
async function findGrantRows(ql: any, ...shape: FindShape): Promise<any[]> {
  const hold = openGrantRowsHold(ql, openTransactionOf(ql));
  const key = hold && grantRowsKey(shape);
  const held = key === undefined ? undefined : hold!.get(key);
  if (held) return held;
  const rows = await tryFind(ql, ...shape);
  if (key !== undefined) hold!.put(key, rows);
  return rows;
}

/**
 * Resolve the authorization context for an inbound request. Anonymous requests
 * yield `{ positions: [], permissions: [], ... }` — and, on a face that takes
 * the guest entry ({@link ResolveAuthzInput.guestEntry}), the guest's grants
 * (ADR-0138 D3/D4, {@link resolveGuestAnchorGrants}).
 *
 * ⚠️ [commit 6a180e42d] This function used to document itself as "Always resolves — never
 * throws", and that total guarantee WAS the defect: the only way to always
 * resolve across a permission-store outage is to report a capability set the
 * resolver never actually read. It now throws exactly one error —
 * {@link AuthzStoreUnavailableError}, when a permission-store read was issued
 * and failed FOR A REASON THAT IS NOT AN UNPROVISIONED TABLE. Every other path
 * still resolves, including every MISSING-service path and every
 * never-provisioned one. A transport that fails closed on unexpected throws should re-raise this
 * one ({@link isAuthzStoreUnavailableError}) rather than degrade it to a
 * refusal — degrading it restores the disguise the ruling removed.
 *
 * The whole resolution — the `getSession` call included — runs inside one
 * request-scoped grants memo (`request-grants-memo.ts`): when the session read
 * itself resolved this principal's grants (plugin-auth's `customSession` hook
 * does, for the payload's `positions[]`) with the arguments step 2 below uses,
 * step 2 is served that resolution instead of issuing every grant read again.
 * The scope closes when this call settles; nothing outlives the request.
 */
export async function resolveAuthzContext(input: ResolveAuthzInput): Promise<ResolvedAuthzContext> {
  // The engine is handed to the scope only when it carries the write-epoch seam:
  // without it the memo can never serve, so its write observer is never
  // registered there — no footprint on such an engine at all.
  const memoEngine = readWriteEpoch(input.ql) === undefined ? undefined : input.ql;
  return withRequestGrantsMemo(memoEngine, () => resolveAuthzContextInScope(input));
}

/**
 * The anonymous entry: what a request that resolved no principal is served —
 * the guest's grants on a face that takes the guest entry
 * ({@link ResolveAuthzInput.guestEntry}), the empty envelope otherwise. ONE
 * helper for both ways to get here (no credential or an unknown key, and a
 * refused key), so the two answers cannot drift apart.
 */
async function anonymousEntry(ctx: ResolvedAuthzContext, input: ResolveAuthzInput): Promise<ResolvedAuthzContext> {
  if (input.guestEntry) {
    const guest = await resolveGuestAnchorGrants(input.ql, input.tenancyPosture);
    if (guest) {
      ctx.tenantId = guest.organizationId;
      ctx.permissions = guest.permissions;
      ctx.permissionSetAddresses = guest.permissionSetAddresses;
      ctx.systemPermissions = guest.systemPermissions;
      if (guest.tabPermissions) ctx.tabPermissions = guest.tabPermissions;
    }
  }
  return ctx;
}

async function resolveAuthzContextInScope(input: ResolveAuthzInput): Promise<ResolvedAuthzContext> {
  const { ql, headers } = input;
  const ctx: ResolvedAuthzContext = {
    positions: [],
    permissions: [],
    directPermissions: [],
    systemPermissions: [],
    org_user_ids: [],
    accessible_org_ids: [],
  };

  let userId: string | undefined;
  let tenantId: string | undefined;
  /**
   * [#15409] The `sys_session` ROW id, kept only so a dropped organization
   * claim can name the session it was dropped from. ⛔ Never
   * `sessionData.session.token` — see {@link warnSessionOrganizationClaimDropped}.
   */
  let sessionId: string | undefined;

  // 1. API key (explicit opt-in via header) takes precedence over session.
  const admission = await resolveApiKeyAdmission(
    ql,
    headers,
    input.nowMs,
    input.tenancyPosture,
    input.userAuthGates,
    input.apiKeyLifecycle,
    input.client,
  );
  // [#23367, ruling A] A key its own lifecycle refuses — revoked, expired,
  // inactive — is RAISED, branded, so a face that relays the brand answers its
  // `403`, code and located message, and a face that does not catches it as any
  // other identity fault and answers its generic 401. Either way it never
  // falls through to the session path (a cookie beside a dead key never
  // answers for it) and never resolves a principal.
  if (admission.outcome === 'lifecycle') {
    warnApiKeyLifecycleRefusal(admission.refusal.code, admission.refusal.keyId, admission.refusal.userId);
    throw new ApiKeyLifecycleRefusalError(admission.refusal);
  }
  // [#8287] A REFUSED key stops here and does NOT fall through to the session
  // path. Falling through would be more permissive than the behaviour this
  // replaced (an API key already outranks a session), and a refusal that
  // quietly becomes a session login is not a refusal.
  if (admission.outcome === 'refused') {
    // [#15256 / 2A] The decision point of every refusal the admission decides
    // (`organization_required`, `owner_banned`, `owner_absent`). One line, here,
    // where the admission verdict is read — ⛔ not a second copy inside
    // `api-key.ts`'s admission path, which would log the same refusal twice.
    warnApiKeyRefusal({
      reason: admission.reason,
      keyId: admission.keyId,
      userId: admission.userId,
      organizationId: admission.organizationId,
    });
    // The refused key answers as an unknown key does: the anonymous entry this
    // face serves (the guest's grants on a face that takes the guest entry,
    // nothing otherwise), so no composition tells a refused key from a key
    // that does not exist.
    return anonymousEntry(ctx, input);
  }
  // [#23287, ruling C′ item 3] A HELD key is a held principal, exactly like a
  // held session: it resolves as the owner, carrying the owner's account-scope
  // posture, and the door refuses it with that posture's `403`. ⛔ It does NOT
  // fall through to the session path (a cookie beside the key never answers
  // for it), and it is not a refusal into anonymity: the caller is told what to
  // remediate, as the session is.
  const keyPrincipal = admission.outcome === 'admitted' || admission.outcome === 'held'
    ? admission.principal
    : undefined;
  let credential: ResolvedAuthzContext['credential'];
  let impersonatedBy: string | undefined;
  let authGate: AuthGate | undefined = admission.outcome === 'held' ? admission.gate : undefined;
  if (keyPrincipal) {
    userId = keyPrincipal.userId;
    tenantId = keyPrincipal.tenantId;
    credential = 'api_key';
    for (const scope of keyPrincipal.scopes) {
      if (!ctx.permissions.includes(scope)) ctx.permissions.push(scope);
    }
  }

  // 2. Session / Bearer path — fall back when no API key resolved a user.
  if (!userId && typeof input.getSession === 'function') {
    try {
      // [#24196] Read as `AuthSessionApi.getSession` declares its answer, so
      // every field this arm reads is one the contract names for it.
      const sessionData: SessionRead | null = await input.getSession(headers);
      userId = sessionData?.user?.id ?? sessionData?.session?.userId;
      tenantId = tenantId ?? sessionData?.session?.activeOrganizationId;
      if (userId) {
        credential = 'session';
        // The impersonating administrator, off the same read that admitted the
        // session. Attribution only — the grants below stay `userId`'s.
        const by = sessionData?.session?.impersonatedBy;
        if (typeof by === 'string' && by.trim()) impersonatedBy = by.trim();
        // [ADR-0069 · #23287] The session's posture, off the same read that
        // admitted it — so a door asks one field for either credential.
        authGate = normalizeAuthGate(sessionData?.user) ?? undefined;
      }
      // [#15409] Identity of the session, for the dropped-claim log line below.
      // ⛔ The ROW id, never `session.token` — the token is the credential.
      const rawSessionId = sessionData?.session?.id;
      sessionId = typeof rawSessionId === 'string' && rawSessionId ? rawSessionId : undefined;
      ctx.accessToken = sessionData?.session?.token ?? ctx.accessToken;
      if (sessionData?.user?.email) ctx.email = String(sessionData.user.email);
    } catch {
      // no auth configured / bad session → anonymous
    }
  }

  if (!userId) {
    // [ADR-0138 D3/D4] The anonymous branch — until E1 it returned here before
    // any position or binding was resolved, so a set bound to the `guest`
    // anchor granted nothing: ADR-0090 D9's declared-not-enforced point. A face
    // that serves the guest now resolves the guest's grants, in the
    // organization D4 derives. A REFUSED API key gets this same entry (it
    // returned above through the same helper), never a session.
    return anonymousEntry(ctx, input);
  }
  ctx.userId = userId;
  if (tenantId) ctx.tenantId = tenantId;
  if (credential) ctx.credential = credential;
  if (impersonatedBy) ctx.impersonatedBy = impersonatedBy;
  if (authGate) ctx.authGate = authGate;
  if (!ql || typeof ql.find !== 'function') return ctx;

  // The principal is now known — delegate ALL position/permission/RLS
  // aggregation to the shared userId-driven resolver. Seed it with the API-key
  // scopes already collected (step 1) and any session-supplied email so the
  // resulting order + email fallback are byte-identical to the logic this
  // replaced. `resolveUserAuthzGrants` is the single place that reads
  // `sys_member` / `sys_user_position` / `sys_*_permission_set`, so a non-HTTP
  // surface that already knows the user id (a `runAs:'user'` automation run,
  // #3356) can build the SAME envelope without re-implementing any of it.
  let grants = await resolveUserAuthzGrants(ql, userId, {
    tenantId,
    nowMs: input.nowMs,
    seedPermissions: ctx.permissions,
    seedEmail: ctx.email,
  });
  // [#8287] An API key stamped with an organization is only as good as its
  // owner's CURRENT membership in that organization. Checked here, at VERIFY
  // time, rather than by revoking keys when a membership ends: membership can
  // end through better-auth's org endpoints, SCIM deprovisioning, a direct
  // `sys_member` delete, or an ADR-0091 validity window simply lapsing — a
  // revoke-on-removal hook has to catch EVERY one of those or it silently
  // misses, while a verify-time check cannot be bypassed by an unhooked path.
  //
  // It is also free: `resolveUserAuthzGrants` has just read `sys_member` for
  // this very user to build `accessible_org_ids`, so this is a set membership
  // test on data already in hand — zero additional queries.
  //
  // [ADR-0093 D8.1, as amended] Asked under EVERY tenancy posture, `single`
  // included: a person's data access requires a current membership in the
  // organization, judged on each request, and an API key is its owner's
  // credential (ADR-0090 D10, the 2026-09-16 note) — the principal it admits is
  // the owner, so the owner's membership rule is the key's rule.
  //
  // The result is NO PRINCIPAL, not a degrade to a user-only principal.
  // Degrading would hand back exactly the `200 + total 0` silent-empty this
  // card exists to kill — an ex-member's automation would keep answering
  // success while reading nothing.
  //
  // [#20604] The membership rule is {@link vetOrganizationClaim}, the one the
  // session arm below asks: no current membership backing the key's
  // organization. Only the CONSEQUENCE is this arm's own — the key is refused
  // (#15256 2A) where the session arm drops the claim.
  if (keyPrincipal?.tenantId) {
    if (vetOrganizationClaim(keyPrincipal.tenantId, grants.accessible_org_ids) === undefined) {
      // [#15256 / 2A] The `organization_membership_ended` decision point — AFTER
      // grants, because the membership set is what decides it. One line, here.
      warnApiKeyRefusal({
        reason: 'organization_membership_ended',
        keyId: keyPrincipal.keyId,
        userId: keyPrincipal.userId,
        organizationId: keyPrincipal.tenantId,
      });
      return {
        positions: [],
        permissions: [],
        directPermissions: [],
        systemPermissions: [],
        org_user_ids: [],
        accessible_org_ids: [],
      };
    }
  }

  // ── [#15409 — maintainer ruling 2026-09-05, option B] The SESSION arm ─────
  //
  // The block above asks "is this stamped organization still backed by a
  // membership?" and, until this card, asked it ONLY of an API key. A browser
  // session's `activeOrganizationId` reached `ctx.tenantId` unread: measured on
  // a live `isolated` boot with the real licence-gated `Organizations` plugin,
  // a session whose owner had been removed through better-auth's OWN
  // `/organization/remove-member` (driven by the org owner, 200, the
  // `sys_member` row really deleted) went on READING that organization's rows
  // and WRITING into it — the written row read back out of the sqlite file
  // carrying the left organization and the removed user as author, for up to
  // the session's remaining lifetime (7 days by default).
  //
  // The resolver already HELD the fact: `get-session` reported positions
  // `["user","org_member"]` while the membership was intact and `["user"]` on
  // the very next request — off the same `sys_member` read that builds
  // `accessible_org_ids`. Nothing was missing but this comparison.
  //
  // ⚠️ Why the claim is DROPPED and the principal is NOT refused (option B,
  // ruled; ⛔ not option A, which is the API-key arm's shape):
  //
  //   An API key IS its organization binding, so refusing the whole credential
  //   is right there (#15256, decision 1A). A session is a PERSON, who may hold
  //   legitimate memberships elsewhere. Refusing the principal would sign them
  //   out of every organization because one stored claim went stale; dropping
  //   the claim leaves them signed in, with no active organization, free to
  //   switch to one they are actually in.
  //
  // ⛔ No second refusal mechanism is added: with no active organization, Layer
  // 0 is ALREADY fail-closed — `!input.organizationId ⇒ RLS_DENY_FILTER` in
  // `plugin-security/src/tenant-layer.ts`'s `isolated` branch, and an empty
  // `accessible_org_ids` denies under `group`. This uses the branch that exists.
  // [ADR-0093 D8.1, as amended] Under `single` the same verdict holds for a
  // person left with NO membership at all — the one wall that posture has, the
  // organization's own (`isOutsideEveryOrganization`, `tenant-layer0-verdict.ts`).
  // A person who still holds a membership keeps the wall-less `single` reach.
  //
  // ⛔ And no session revocation: revoking on a membership change is an EVENT
  // trigger, covering exactly the removal paths someone remembered to wire — a
  // direct row delete, a seed replay, a bulk or control-plane operation fails
  // it OPEN, silently. This test runs on EVERY request, at the point the
  // decision is made, so it covers every removal path by construction. Session
  // revocation is filed separately, as the courtesy an admin expects when they
  // click "Remove member", never as the wall.
  //
  // Free, like its API-key sibling: `resolveUserAuthzGrants` has just read
  // `sys_member` for this user, so the test itself is a set membership check on
  // data in hand. The RE-resolution below is not free, but it is reached only
  // by a request that presented an unbacked claim — never on a healthy one.
  //
  // Re-resolved rather than hand-edited on purpose: "resolves with NO active
  // organization" is an existing, well-defined state (a session that has not
  // selected one), and the honest way to reach it is to ask the same resolver
  // for it. Editing `ctx.tenantId` alone would leave the envelope's other
  // tenant-scoped derivations computed under the claim that was just rejected —
  // `org_user_ids`, the fellow-org peer list Layer 1 scopes identity tables
  // with, would still enumerate the members of the organization the user left.
  //
  // Session-only by construction: an admitted API key sets `userId`, which
  // makes the session branch above unreachable, so a non-empty `tenantId` here
  // with no `keyPrincipal` can only have come from the session claim.
  //
  // [#20580] The check itself is {@link vetOrganizationClaim}, so the
  // permission explainer asks the same question about the user it explains.
  //
  // [ADR-0093 D8.1, as amended] Asked under EVERY tenancy posture, `single`
  // included: a person's data access requires a current membership in the
  // organization, judged on each request.
  if (
    !keyPrincipal
    && tenantId
    && vetOrganizationClaim(tenantId, grants.accessible_org_ids) === undefined
  ) {
    // [#15256 / 2A, mirrored] The one decision point where the drop is decided.
    warnSessionOrganizationClaimDropped({
      reason: 'organization_membership_ended',
      sessionId,
      userId,
      organizationId: tenantId,
    });
    tenantId = undefined;
    delete ctx.tenantId;
    grants = await resolveUserAuthzGrants(ql, userId, {
      tenantId,
      nowMs: input.nowMs,
      seedPermissions: ctx.permissions,
      seedEmail: ctx.email,
    });
  }

  ctx.positions = grants.positions;
  ctx.permissions = grants.permissions;
  if (grants.permissionSetAddresses) ctx.permissionSetAddresses = grants.permissionSetAddresses;
  ctx.directPermissions = grants.directPermissions;
  ctx.systemPermissions = grants.systemPermissions;
  ctx.org_user_ids = grants.org_user_ids;
  ctx.accessible_org_ids = grants.accessible_org_ids;
  if (grants.tabPermissions) ctx.tabPermissions = grants.tabPermissions;
  if (grants.posture) ctx.posture = grants.posture;
  if (grants.audience) ctx.audience = grants.audience;
  if (grants.principalKind) ctx.principalKind = grants.principalKind;
  if (grants.email && !ctx.email) ctx.email = grants.email;

  return ctx;
}

/**
 * [#15409 — maintainer ruling 2026-09-05, option B] The organization a
 * principal that CLAIMS `claimedOrganizationId` is resolved in: the claim
 * itself while a current membership backs it, `undefined` once it does not.
 *
 * This is the session arm of {@link resolveAuthzContext}, as one function. A
 * claim on an organization absent from `accessibleOrgIds` (the principal's
 * {@link UserAuthzGrants.accessible_org_ids}, which does not depend on the
 * organization the grants were resolved in) is dropped, and the principal
 * resolves with NO active organization.
 *
 * [ADR-0093 D8.1, as amended] Under EVERY tenancy posture, and with no posture
 * supplied: a person's data access requires a current membership in the
 * organization, judged on each request. The posture does not decide it, so the
 * third parameter is not read; it stays in the signature only so a caller that
 * still passes it keeps compiling.
 *
 * [#20580] A second reader asks it: the permission explainer, about the user
 * it explains in the caller's organization. That is how `security/explain`
 * resolves that user in the organization enforcement would resolve them in.
 * [#20604] The API-key arm of {@link resolveAuthzContext} asks it too, about
 * the organization a key is stamped with. The rule is the same; the
 * consequence is that arm's own: a key IS its organization binding, so an
 * unbacked key is refused (#15256 2A) where a session's claim is dropped.
 * ⛔ Nothing else spells this rule — a caller that needs it calls this.
 */
export function vetOrganizationClaim(
  claimedOrganizationId: string | undefined,
  accessibleOrgIds: readonly string[],
  /**
   * @deprecated Not read since ADR-0093 D8.1 was amended: the claim is vetted
   * under every tenancy posture. Kept so existing three-argument callers compile.
   */
  _tenancyPosture?: TenancyPosture | undefined,
): string | undefined {
  if (!claimedOrganizationId) return undefined;
  return accessibleOrgIds.includes(claimedOrganizationId) ? claimedOrganizationId : undefined;
}

/** The authorization grants a KNOWN user holds — a subset of {@link ResolvedAuthzContext}. */
export interface UserAuthzGrants {
  positions: string[];
  permissions: string[];
  /** [#25799] {@link ResolvedAuthzContext.directPermissions}: the names held through the user's own grant rows. */
  directPermissions: string[];
  /**
   * [ADR-0150 D3] The address of every permission set in `permissions` this
   * resolution granted through the catalog — its grant rows (§6b, R1's column
   * or the D3 answer), its positions' definitions (§6a, from the position's
   * package) and the `everyone` anchor's accepted sets (R3's column) — each as
   * the catalog resolved it: `packageId` is the holder that answered, `null`
   * for a set no package holds. One entry per `(packageId, name)`, so two
   * packages' sets of one name are both here while `permissions` lists the
   * name once. A name the resolution rule refused never appears. A name
   * `permissions` carries without an address (a caller's seed, the
   * configured-administrator derivation, `ai_seat`) has none, and the
   * evaluator resolves it by D3 with no caller.
   *
   * [ADR-0090 Addendum] Every entry this resolver writes carries `posts`: the
   * (position, unit) pairs the set is held through
   * ({@link PermissionSetAddressSchema}).
   */
  permissionSetAddresses?: PermissionSetAddressParsed[];
  systemPermissions: string[];
  /** Fellow-org user IDs for RLS scoping of identity tables (`id IN (...)`). */
  org_user_ids: string[];
  /** [ADR-0105 D2] Organizations this user holds a currently-valid membership in. */
  accessible_org_ids: string[];
  tabPermissions?: Record<string, 'visible' | 'hidden' | 'default_on' | 'default_off'>;
  posture?: AuthzPosture;
  /** [Ruling of record 6355206139] `'external'` for a holder of `org_external`. */
  audience?: 'external';
  /** The user's unique email (`sys_user`), for `current_user.email` owner RLS. */
  email?: string;
  /**
   * [ADR-0151 D3] `'agent'` when the user row is an AI service account
   * (`sys_user.principal_kind`), absent for a person. Read from the row every
   * resolution reads, so every envelope built from these grants (a request, an
   * automation run, an approval, a mention) can stamp the account as the agent
   * principal it is, with no `onBehalfOf`: it acts for nobody.
   *
   * An account's grants are already narrowed here: it does not hold the
   * `everyone` anchor, it carries no system permission, and no grant confers
   * platform or organization administrator standing on it. The ceiling over the
   * sets it does hold is clamped where they are evaluated
   * (`@objectstack/plugin-security`).
   */
  principalKind?: 'agent';
  /**
   * [ADR-0090 D6] Where each name in `permissions` came from, keyed by name —
   * present only when the caller asked for it
   * ({@link ResolveUserAuthzGrantsOptions.withPermissionOrigins}). Recorded at
   * the derivation sites themselves, so it cannot disagree with them: `direct`
   * where an applying grant row of the user's own names an active set (the
   * `directPermissions` channel), `position` / `default` where a held
   * position's definition in force names it (`default` for the `everyone`
   * audience anchor, whose bindings are the default ones), and `derived` where
   * the configured platform administrators (§6b-config) or the `ai_access` flag
   * (§7) confer the name. Every name in `permissions` the resolution derived has
   * at least one origin, each listed once, in the order the envelope lists its
   * channels — `direct`, then `position` (in held-position order), `default`,
   * `derived`; a `seedPermissions` name the caller supplied has none.
   */
  permissionOrigins?: Record<string, EffectivePermissionSetOrigin[]>;
}

export interface ResolveUserAuthzGrantsOptions {
  /**
   * Active org/tenant id — the organization whose grants apply. A position or
   * permission-set row applies only while its organization is this tenant
   * ({@link grantAppliesInTenant}). Omitted ⇒ NO active organization, so no
   * stored grant row applies (the platform-standing anchor aside, §6b). There
   * is no "every organization" reading of an omitted tenant.
   */
  tenantId?: string;
  /** Clock injection for grant validity windows (tests). */
  nowMs?: number;
  /**
   * Permission names the CALLER already resolved (e.g. API-key scopes) to seed
   * `permissions` BEFORE permission-set names are appended, so a mixed
   * API-key+session principal keeps every scope and the ordering is preserved.
   * Copied, never mutated.
   */
  seedPermissions?: string[];
  /** A caller-supplied email (e.g. from the session) that wins over the `sys_user` read. */
  seedEmail?: string;
  /**
   * ⭐ Force a FRESH resolution even when the #11971 grants cache is enabled
   * — the ruled bypass list of #11633 (leg B, maintainer acceptance
   * 2026-08-25). Two call sites carry it, for two ruled reasons:
   *
   *  - `plugin-security/src/explain-engine.ts` (`buildContextForUser`): the
   *    permission explainer is the tool an administrator uses to VERIFY that
   *    a revocation took effect. An explainer answering from cache would
   *    explain a state that no longer exists, and would do it at exactly the
   *    moment someone is checking.
   *  - `service-automation/src/plugin.ts` (`runAs:'user'` runs): automation
   *    runs are not request-shaped and can be long-lived; they must not pin
   *    an envelope.
   *
   * Bypassing reads NOTHING from the cache and writes NOTHING into it — a
   * bypassed resolution must not repopulate an entry the next cached caller
   * would then trust.
   *
   * It says nothing about ROWS: inside one inbound request this resolution runs
   * in full, on rows the request read already where no write moved them
   * (`request-grant-rows.ts`). Neither ruled reason is about those: they come
   * from no other request, they end with this one, and a run that outlives it
   * reads its own.
   */
  bypassGrantsCache?: boolean;
  /**
   * [ADR-0090 D6] Record where each permission-set name came from, in
   * {@link UserAuthzGrants.permissionOrigins}. For a surface that DESCRIBES a
   * user's access (`ISecurityService.describeEffectiveAccess`), never for
   * enforcement: the envelope is otherwise byte-identical to a resolution
   * without it. It implies {@link bypassGrantsCache}, for the explainer's ruled
   * reason: a description is what an administrator reads to verify a change
   * took effect, and an origin map is recorded only by a resolution that ran.
   */
  withPermissionOrigins?: boolean;
}

/**
 * The ONE organization rule for a stored grant row — `sys_user_position` (§4)
 * and `sys_user_permission_set` (§6) both ask it, so neither can disagree: a
 * row applies only when its organization is the ACTIVE tenant. With no active
 * tenant, no row applies.
 *
 * `organizationId` is the row's organization as {@link grantOrganizationOf}
 * normalizes it. A row with none (`null`) applies NOWHERE: the 18.0 ownership
 * ceremony (ADR-0131 D10) attributes every organization-less row before an
 * upgraded database boots, and makes the column NOT NULL, so an
 * organization-less grant is invalid state rather than a "global" one. The
 * reading that let such a row apply in every resolution retired with it. The
 * grant that stands for the whole deployment is the Default Organization's
 * `admin_full_access` anchor, which §6 reads through
 * {@link grantAnchorsPlatformStanding}, not through this rule.
 *
 * The spelling both sites carried before, `org && tenantId && org !== tenantId`
 * as the SKIP condition, read "no tenant" as "every organization": it was false
 * for every row once `tenantId` was undefined, so a resolution with no active
 * organization kept every organization-scoped grant the user held anywhere.
 * That is the resolution the session arm of {@link resolveAuthzContext} falls
 * back to when it drops a claim its membership no longer backs, so a member
 * removed from an organization kept the capabilities that organization had
 * granted — with no organization boundary left on them at all.
 *
 * ⛔ There is no "every organization" mode: no option selects one and nothing
 * falls back to one. A caller that has an organization passes it; a caller
 * that has none gets no stored grant at all.
 *
 * ⚠️ Not applied to §3's `sys_member` role projection, which reads the user's
 * OWN current memberships rather than a grant row. With no active organization
 * that projection still names every membership's role; what a role name can
 * CONFER arrives through §6a's per-organization position rows and §6's
 * organization-scoped grants, and both answer to this rule.
 */
function grantAppliesInTenant(organizationId: string | null, tenantId: string | undefined): boolean {
  return organizationId !== null && organizationId === tenantId;
}

/**
 * The columns of a `sys_user_permission_set` grant row this resolver decides
 * on, and the only ones its grant read asks for: the set it names
 * ({@link grantSetNameOf}) and the package that holds it ([ADR-0150 D8] R1's
 * `permission_set_package`, {@link storedPermissionSetScope}), its organization ({@link grantOrganizationOf}) and
 * its validity window (`isGrantActive`, `nextGrantValidityBoundary`). The read
 * runs in every request's prelude, and a read naming no columns computes every
 * formula field the object declares — its record title included, which may
 * read through a lookup at the cost of a read and a round trip — for values
 * nothing here reads. A helper below that learns to read another column of a
 * grant row adds it here; the read returns nothing it does not name.
 */
const GRANT_ROW_COLUMNS = ['permission_set', 'permission_set_package', 'organization_id', 'valid_from', 'valid_until'] as const;

/**
 * [#30454] The columns of a principal's own `sys_member` row this resolver
 * decides on, and the only ones its membership reads ask for: the
 * organization (`accessible_org_ids`, §3b), the role ({@link heldPositionNames})
 * and the ADR-0091 validity window (`isGrantActive`,
 * `nextGrantValidityBoundary`). The reads run in every request's prelude, and a
 * read naming no columns computes every formula field the object declares —
 * the membership's record title reads the person one hop through `user_id`, a
 * `sys_user` read and a round trip — for values nothing here reads. The two
 * bounds are named although `sys_member` declares neither today: a read names
 * an undeclared column to no effect, and so the moment the object declares
 * them they are read, as §3's comment promises. A helper below that learns to
 * read another column of a membership row adds it here.
 */
const MEMBER_ROW_COLUMNS = ['organization_id', 'role', 'valid_from', 'valid_until'] as const;

/**
 * [#30454] {@link MEMBER_ROW_COLUMNS} plus the member (`user_id`), for
 * {@link countPositionHolders}, which reads the organization's memberships
 * and groups them by person.
 */
const MEMBER_HOLDER_ROW_COLUMNS = ['user_id', ...MEMBER_ROW_COLUMNS] as const;

/**
 * [#43392] The columns of a `sys_user_position` row this resolver decides on,
 * and the only ones its read of a principal's own assignments asks for: the
 * position ({@link heldPositionUnits}), the organization
 * ({@link grantOrganizationOf}), the ADR-0091 validity window
 * (`isGrantActive`, `nextGrantValidityBoundary`) and the business unit the
 * assignment is anchored to ({@link anchorUnitOf}). The read runs in every
 * request's prelude, and a read naming no columns also computes the
 * assignment's record title, which reads the person through `user_id`: a
 * `sys_user` read and a round trip for a value nothing here reads. A helper
 * below that learns to read another column of the row adds it here.
 */
const POSITION_ROW_COLUMNS = ['position', 'organization_id', 'valid_from', 'valid_until', 'business_unit_id'] as const;

/**
 * [#42697] {@link POSITION_ROW_COLUMNS} plus the person (`user_id`), for the
 * readers that group an organization's assignments by person
 * ({@link countPositionHolders}, {@link describePermissionSetReach}).
 */
const POSITION_HOLDER_ROW_COLUMNS = ['user_id', ...POSITION_ROW_COLUMNS] as const;

/**
 * [#29281] The bound of the first leg's `sys_member` read for the active
 * organization — the read the fellow-org peer list (`org_user_ids`, §5) is
 * built from — and the signal that the list is not complete yet. A read that
 * comes back UNDER it is the organization's whole membership. A read that
 * comes back AT it is a first page, not a membership (the reading
 * {@link countPositionHolders} gives its own reads), and
 * {@link readOrganizationMembersToCompletion} reads the rest.
 *
 * It used to be the list: a read at the bound was taken as the membership, so
 * in an organization of more than 1,000 members the members past the 1,000th
 * `sys_member.id` were missing from `org_user_ids` with no signal, and every
 * ordinary member's `sys_user` reads — a people picker's search, a read by id,
 * a lookup label — lost them (the ids are random, so which members vanished was
 * arbitrary and moved as members joined). Unchanged as a bound, so an
 * organization under it issues the one read it always did; that read asks for
 * the completion pages' columns ({@link ORG_MEMBER_PAGE_COLUMNS}), the one
 * value §5 keeps, so it computes no formula field (#30454).
 */
const ORG_MEMBERS_FIRST_READ_ROWS = 1000;

/**
 * [#29281] The completion read's page and the columns it asks for: the cursor
 * (`id`) and the one value §5 keeps (`user_id`) — a read naming no columns
 * computes the object's formula fields for every row. 10,000 is the bound
 * {@link countPositionHolders} already reads this object at. Measured on
 * driver-sql over better-sqlite3 in process, median of three: 20,000 members
 * took 3 reads / 44 ms at this page against 21 reads / 219 ms at the first
 * read's 1,000 rows with every column; 40,000 took 5 reads / 100 ms.
 */
const ORG_MEMBERS_PAGE_ROWS = 10000;
const ORG_MEMBER_PAGE_COLUMNS = ['id', 'user_id'] as const;
const ORG_MEMBER_PAGE_ORDER = [{ field: 'id', order: 'asc' }] as const;

/**
 * [#29281] The organizations, per engine, whose membership this process has
 * already said outgrew {@link ORG_MEMBERS_FIRST_READ_ROWS} — so
 * {@link warnOrganizationMembersOutgrewFirstRead} speaks once per organization,
 * not once per request. Keyed weakly by the engine, so it holds nothing past
 * the engine's life.
 */
const membersOutgrewFirstReadSaid = new WeakMap<object, Set<string>>();

/**
 * [#29281] Say, once per organization and engine, that the active
 * organization's membership outgrew the first read and was read to completion.
 *
 * `warn`, not `error`: nothing was lost — the list is complete, and every
 * member is visible exactly as they would be under the bound. What the operator
 * is told is the COST: every request in this organization reads its whole
 * membership before it runs, and every `sys_user` read in it binds one
 * parameter per member, so a SQL backend refuses that read outright once the
 * membership passes the backend's bound-parameter limit (measured on
 * better-sqlite3: 32,000 members served, 40,000 refused `too many SQL
 * variables`). That refusal is the read's own loud failure, handed to the
 * caller; this line is what lets an operator connect it to the organization's
 * size.
 *
 * `console.warn` and not an injected logger, for the reason the API-key line
 * gives: this resolver is kernel-agnostic and takes no host wiring.
 */
function warnOrganizationMembersOutgrewFirstRead(ql: unknown, organizationId: string, members: number, reads: number): void {
  if (ql === null || typeof ql !== 'object') return;
  let said = membersOutgrewFirstReadSaid.get(ql);
  if (!said) membersOutgrewFirstReadSaid.set(ql, (said = new Set<string>()));
  if (said.has(organizationId)) return;
  said.add(organizationId);
  console.warn(
    `[security] Organization ${organizationId} has ${members} members, more than the `
    + `${ORG_MEMBERS_FIRST_READ_ROWS} its first membership read returns: the fellow-org peer list `
    + `(org_user_ids) that scopes sys_user reads was read to completion in ${reads} more read(s). `
    + 'The list is complete, and every request in this organization pays that read; each sys_user read '
    + 'in it binds one parameter per member, so a SQL backend refuses it once the membership passes the '
    + "backend's bound-parameter limit. Said once per organization.",
  );
}

/**
 * [#29281] Every `sys_member` row of `organizationId`, read in pages of
 * {@link ORG_MEMBERS_PAGE_ROWS} ordered by `id`, each page resuming after the
 * last id the one before it returned (a keyset, so no row is skipped or read
 * twice as a page boundary moves). Called only when the first leg's read came
 * back at {@link ORG_MEMBERS_FIRST_READ_ROWS}; it starts over from the first
 * id rather than after that read's last row, because that read asked for no
 * order and its 1,000 rows need not be the 1,000 lowest ids.
 *
 * Loud, never short: a page that fails throws `tryFind`'s
 * {@link AuthzStoreUnavailableError}, and a page that repeats a row an earlier
 * page returned — a driver that did not honour the cursor — throws the same
 * error rather than loop or answer a list it cannot vouch for. The id is
 * required where it is used: every row of a FULL page carries one, because the
 * next page must not repeat it and the last one is the cursor; a short page is
 * the membership's tail, and nothing is read after it.
 */
async function readOrganizationMembersToCompletion(ql: any, organizationId: string): Promise<any[]> {
  const { rows: members, reads } = await readRowsByIdToCompletion(
    ql, 'sys_member', { organization_id: organizationId }, ORG_MEMBERS_PAGE_ROWS, ORG_MEMBER_PAGE_COLUMNS,
    `organization ${organizationId} membership`,
  );
  // A membership of exactly the bound filled the first read without outgrowing
  // it: its list was already complete, and there is nothing to say.
  if (members.length > ORG_MEMBERS_FIRST_READ_ROWS) {
    warnOrganizationMembersOutgrewFirstRead(ql, organizationId, members.length, reads);
  }
  return members;
}

/**
 * The keyset walk {@link readOrganizationMembersToCompletion} and
 * {@link completePrincipalRows} share: every row of `object` matching `where`, in
 * pages of `pageRows` ordered by `id`, or a thrown
 * {@link AuthzStoreUnavailableError} — never a list cut short. `subject` names
 * what was being read, for the error.
 */
async function readRowsByIdToCompletion(
  ql: any,
  object: string,
  where: Record<string, unknown>,
  pageRows: number,
  columns: readonly string[] | undefined,
  subject: string,
): Promise<{ rows: any[]; reads: number }> {
  const rows: any[] = [];
  const seen = new Set<unknown>();
  let after: unknown;
  let reads = 0;
  for (;;) {
    const page = await findGrantRows(
      ql, object, after === undefined ? where : { ...where, id: { $gt: after } }, pageRows, undefined, columns, ORG_MEMBER_PAGE_ORDER,
    );
    reads += 1;
    const full = page.length >= pageRows;
    for (const row of page) {
      const id = row?.id;
      const hasId = id !== undefined && id !== null && id !== '';
      if ((hasId && seen.has(id)) || (!hasId && full)) {
        throw new AuthzStoreUnavailableError(object, new Error(
          `The ${subject} read by id cannot continue past page ${reads}: `
          + `${hasId ? `it returned the row ${String(id)} again, so the driver did not honour the cursor` : 'a row of a full page carries no id to resume after'}. `
          + 'It cannot be read to completion.',
        ));
      }
      if (hasId) seen.add(id);
      rows.push(row);
    }
    if (!full) break;
    after = page[page.length - 1].id;
  }
  return { rows, reads };
}

/** One page of {@link completePrincipalRows}'s read. */
const PRINCIPAL_ROWS_PAGE_ROWS = 1000;

/** The first wave's bounds on a principal's own rows; see {@link completePrincipalRows}. */
const PRINCIPAL_FIRST_READ_ROWS = { sys_member: 200, sys_user_position: 200, sys_user_permission_set: 100 } as const;

/**
 * Every row of `object` held by `userId` — the memberships, position
 * assignments or permission-set grants §3 to §6 resolve from — given the
 * `first` read of them, bounded by {@link PRINCIPAL_FIRST_READ_ROWS}.
 *
 * Every row a principal holds counts, and a list that cannot be read to its end
 * is refused. A principal under the bound issues that one read. A read that came
 * back AT it is a first page, and is read again to completion.
 */
async function completePrincipalRows(
  ql: any,
  object: keyof typeof PRINCIPAL_FIRST_READ_ROWS,
  userId: string,
  first: any[],
  columns: readonly string[],
): Promise<any[]> {
  if (first.length < PRINCIPAL_FIRST_READ_ROWS[object]) return first;
  const { rows } = await readRowsByIdToCompletion(
    ql, object, { user_id: userId }, PRINCIPAL_ROWS_PAGE_ROWS, ['id', ...columns], `principal's ${object} rows`,
  );
  return rows;
}

/** The first-wave reads of `userId`'s own rows, one per object, in the order {@link resolveUserAuthzGrants} issues them. */
const principalReads = (userId: string) => ({
  sys_user: ['sys_user', { id: userId }, 1],
  sys_member: ['sys_member', { user_id: userId }, PRINCIPAL_FIRST_READ_ROWS.sys_member, undefined, MEMBER_ROW_COLUMNS],
  sys_user_position: ['sys_user_position', { user_id: userId }, PRINCIPAL_FIRST_READ_ROWS.sys_user_position, undefined, POSITION_ROW_COLUMNS],
  sys_user_permission_set: ['sys_user_permission_set', { user_id: userId }, PRINCIPAL_FIRST_READ_ROWS.sys_user_permission_set, undefined, GRANT_ROW_COLUMNS],
} as const satisfies Record<string, FindShape>);

/** How many people one read of {@link readPrincipalRowsTogether} names, and the most rows it takes back. */
const PRINCIPALS_PER_READ = 100;
const PRINCIPALS_READ_ROWS = 1000;

/**
 * Read the rows of many people in one read per object, for a caller about to
 * ask {@link resolveUserAuthzGrants} about each of them in one inbound request:
 * each resolution then finds its person's rows held (`request-grant-rows.ts`)
 * and runs on them exactly as on its own reads.
 *
 * It answers nothing, and it is only ever a saving: outside a request, or where
 * nothing may be held, it reads nothing, and a person whose rows it did not get
 * to the end of (a read that came back full, a person at the bound of their own
 * first read) is left to their own resolution, which reads to completion or
 * refuses. A read that fails throws, as that resolution's would.
 */
export async function readPrincipalRowsTogether(ql: any, userIds: readonly string[]): Promise<void> {
  const transaction = openTransactionOf(ql);
  const asked = openGrantRowsHold(ql, transaction);
  if (!asked) return;
  const missing = [...new Set(userIds)].filter((userId) =>
    Object.values(principalReads(userId)).some((shape) => !asked.get(grantRowsKey(shape))));
  if (missing.length < 2) return;
  for (let at = 0; at < missing.length; at += PRINCIPALS_PER_READ) {
    const people = missing.slice(at, at + PRINCIPALS_PER_READ);
    const hold = openGrantRowsHold(ql, transaction);
    if (!hold) return;
    const among = { $in: people };
    await Promise.all((Object.keys(principalReads('')) as Array<keyof ReturnType<typeof principalReads>>).map(async (object) => {
      const personColumn = object === 'sys_user' ? 'id' : 'user_id';
      const columns = principalReads('')[object][4];
      const rows = await tryFind(
        ql, object, { [personColumn]: among }, PRINCIPALS_READ_ROWS, undefined, columns ? [...new Set([personColumn, ...columns])] : undefined,
      );
      if (rows.length >= PRINCIPALS_READ_ROWS) return;
      const byPerson = new Map<string, any[]>(people.map((userId) => [userId, []]));
      for (const row of rows) byPerson.get(String(row?.[personColumn]))?.push(row);
      for (const [userId, own] of byPerson) {
        const shape = principalReads(userId)[object];
        if (object === 'sys_user' || own.length < shape[2]) hold.put(grantRowsKey(shape), own);
      }
    }));
  }
}

/**
 * The `sys_user` row of `userId`, or `undefined` when there is none: the read
 * {@link resolveUserAuthzGrants} makes of the account, issued once per inbound
 * request with it (`request-grant-rows.ts`). A read that fails throws
 * {@link AuthzStoreUnavailableError}.
 */
export async function readAccountRow(ql: any, userId: string): Promise<any | undefined> {
  return (await findGrantRows(ql, ...principalReads(userId).sys_user))[0];
}

/**
 * [ADR-0131 D4] The permission set a stored `sys_user_permission_set` grant
 * names: its `permission_set`, or `undefined` for a grant that names none —
 * `NULL` or blank, which is a grant written before the column existed that the
 * v18 ceremony's verified rewrite (`os migrate organization-ownership
 * --apply`, ADR-0131 D10) has not named yet, or one it could not name.
 *
 * A grant that names nothing confers nothing through this resolver. The same
 * rule the `plugin-security` and `plugin-auth` grant readers apply, each
 * package holding its own internal copy (`grantSetNameOf`): this package cannot
 * import them, and they import this one.
 */
function grantSetNameOf(row: unknown): string | undefined {
  if (!row || typeof row !== 'object') return undefined;
  const value = (row as Record<string, unknown>).permission_set;
  if (typeof value !== 'string') return undefined;
  const name = value.trim();
  return name === '' ? undefined : name;
}

/**
 * The organization a stored grant row belongs to, or `null` for one that names
 * none — `NULL`, absent or blank. `null` confers nothing: neither
 * {@link grantAppliesInTenant} nor {@link grantAnchorsPlatformStanding} ever
 * answers yes for it.
 */
function grantOrganizationOf(row: unknown): string | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as Record<string, unknown>;
  const value = r.organization_id ?? r.organizationId;
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

/**
 * [ADR-0131 D5] Does a stored grant ANCHOR platform-admin standing — what §6b
 * asks of every `admin_full_access` grant. The rule is core security's one
 * definition ({@link organizationAnchorsPlatformStanding}), which the
 * last-administrator guard asks too; this file supplies the grant's
 * organization as {@link grantOrganizationOf} normalizes it, the REQUESTED
 * posture and the Default Organization ({@link readDefaultOrganizationId}).
 * ⛔ The normalizer is this reader's own by design: it reads any non-blank
 * value as an id, where the guard's reads only a string or a number.
 */
function grantAnchorsPlatformStanding(
  grant: unknown,
  anchor: { walled: boolean; defaultOrganizationId: string | undefined },
): boolean {
  return organizationAnchorsPlatformStanding(grantOrganizationOf(grant), anchor);
}

/**
 * [ADR-0131 D3/D5] The deployment's Default Organization, as this resolver
 * reads it: the one definition ({@link findDefaultOrganization}: `slug =
 * 'default'`, else the only organization) over this file's own read
 * ({@link tryFind}), so a store that cannot be reached fails loud
 * (`AuthzStoreUnavailableError`) and one never provisioned holds none.
 * `undefined` when none can be named. plugin-auth's boot invariant creates the
 * organization by the same definition, and plugin-security's promotion
 * resolves the owner of the grant it writes by it, so the row it writes is the
 * row this resolver reads as the anchor.
 *
 * A composition that registers no organization object holds none, and is not
 * read: the engine refuses an unregistered name as "object not found".
 *
 * Exported for the readers that read an engine under this policy. A reader
 * with another read policy hands its own read to `findDefaultOrganization`.
 */
export async function readDefaultOrganizationId(ql: any): Promise<string | undefined> {
  if (!registryHoldsObject(ql, SystemObjectName.ORGANIZATION)) return undefined;
  const found = await findDefaultOrganization((where, limit) => tryFind(ql, SystemObjectName.ORGANIZATION, where, limit));
  return found.id;
}

/**
 * [#24523] The objects the Default Organization's answer is read from: the
 * two {@link readDefaultOrganizationId} reads ask `sys_organization` alone.
 */
const DEFAULT_ORGANIZATION_WATCHED_OBJECTS: ReadonlySet<string> = new Set([SystemObjectName.ORGANIZATION]);

/**
 * [#24523] The residual bound on a memoised Default Organization answer —
 * ⛔ never the in-process rule, which is the write seam. It covers only what no
 * seam can see: a peer replica's `sys_organization` write on a deployment with
 * no `authz.invalidated` bridge attached — the shipped default, where this
 * bound is the only cover for a peer's write (a peer's delete-and-recreate is
 * #21868's exact failure) — a write that started before this engine's observer
 * registered, and a watched write inside an engine transaction that has not
 * committed when its statement completes. The same residual bound the
 * localization success cache defaults to; the price is two reads per engine
 * per interval.
 */
const DEFAULT_ORGANIZATION_MEMO_TTL_MS = 30_000;

/** `null`: an engine whose wiring threw — never memoised behind. */
const defaultOrganizationWriteStates = new WeakMap<object, WatchedWriteState | null>();

interface DefaultOrganizationMemoEntry {
  /** The answer — `undefined` included: no organization, or several and none `default`, is a real answer. */
  value: string | undefined;
  /** The engine-side state this answer was read under. */
  writes: WatchedWriteState;
  /** That state's generation, read BEFORE the reads were issued. */
  gen: number;
  expiresAt: number;
}

const defaultOrganizationMemo = new WeakMap<object, DefaultOrganizationMemoEntry>();

/**
 * [#42463] The Default Organization read in flight on an engine, with the
 * invalidation stamps it was issued under. A caller that misses the memo while
 * a read stamped with the state it would itself stamp is still on the wire
 * shares that read instead of issuing its own: the stamps are the memo hit's
 * own predicate, so a joiner receives exactly what a hit one moment later
 * would have served. A `sys_organization` write that settles after the read
 * was issued moves the generation, so a caller arriving after it reads anew.
 */
interface DefaultOrganizationFlight {
  promise: Promise<string | undefined>;
  writes: WatchedWriteState;
  gen: number;
}

const defaultOrganizationFlights = new WeakMap<object, DefaultOrganizationFlight>();

/**
 * [#24523] {@link readDefaultOrganizationId}, memoised per engine across
 * requests. Before, every authenticated request of a principal holding an
 * organization-owned `admin_full_access` grant under `single` paid one
 * `sys_organization` read — two when the one organization is not slugged
 * `default` — because the request memo de-duplicates only within a request and
 * the grants cache is off by default (#11633 Fork 4).
 *
 * Only how often the answer is read moves; ⛔ the reads, their filters and
 * limits, and the predicate fed by the answer
 * ({@link grantAnchorsPlatformStanding}) are untouched.
 *
 * What retires the answer, in-process, synchronously: any write to
 * `sys_organization` through the engine — insert, update (a slug moved
 * included), delete — observed after it settles by the leg-5 write seam
 * ({@link watchedWriteState}), so a Default Organization deleted and
 * recreated is read anew on the next request (#21868 is the failure designed
 * against). Across replicas: only with the `authz.invalidated` bridge
 * attached — the grants cache on (`OS_AUTHZ_GRANTS_CACHE_TTL_MS` above 0) and
 * a cross-process cluster driver — does a peer's write arrive, as a `remote`
 * epoch bump; that and every other non-`write` bump (`metadata`, plugin-security's
 * local declaration bump, and `manual`) retire the answer wholesale. Then the
 * residual {@link DEFAULT_ORGANIZATION_MEMO_TTL_MS}, on the shipped default the
 * only cover for a peer's write.
 *
 * A stale answer can fail either way, and no design at this cost avoids the
 * granting one: a stale id withholds standing from the new Default
 * Organization's grant, and keeps granting it to the old organization's grant
 * while that row survives. So every window it can be stale in is one the
 * residual bound caps.
 *
 * ⛔ An outage is not an answer: a read that throws (`AuthzStoreUnavailableError`
 * from {@link tryFind}) memoises nothing and propagates, so the next request
 * reads again — the reason `probeInstallOrganizations` gives for its own memo.
 * A table never provisioned reads as zero organizations, the true answer
 * there; the write that later creates an organization retires it.
 *
 * A miss shares the read already in flight under the same stamps (#42463,
 * {@link DefaultOrganizationFlight}), so concurrent requests after the bound
 * lapses pay one read between them.
 *
 * Declines to memoise and to share — every call reads, exactly as before — when:
 *  - the engine lacks the write epoch or `registerMiddleware` (a `ql` whose
 *    writes this memo cannot see; every recording double), or its wiring threw;
 *  - the registry does not hold `sys_organization`: "not registered" is a
 *    verdict the boot can still contradict, and registering the object writes
 *    no row the seam would see.
 *
 * Exported for the audit plugin, which asks it for every activity row that
 * names no organization of its own. Inside a `sys_organization` write's own
 * hooks the answer can still be the one from before that write (the middleware
 * bumps after the write settles). A caller there may use it only to confirm an
 * organization it already holds, and only when the write in hand did not delete
 * that organization: the audit plugin drops the answer it holds in an
 * `afterDelete` hook first.
 */
export async function memoisedDefaultOrganizationId(ql: any): Promise<string | undefined> {
  if (!ql || typeof ql !== 'object' || !registryHoldsObject(ql, SystemObjectName.ORGANIZATION)) {
    return readDefaultOrganizationId(ql);
  }
  const writes = watchedWriteState(ql, defaultOrganizationWriteStates, DEFAULT_ORGANIZATION_WATCHED_OBJECTS);
  if (!writes) return readDefaultOrganizationId(ql);
  // ⭐ Read BEFORE the reads, stored with the answer: a write that lands while
  // they are in flight moves the generation past it, so that entry is dead on
  // arrival — the safe direction.
  const gen = writes.gen;
  const transaction = openTransactionOf(ql);
  const holder = memoHolderOf(ql, transaction, writes);
  const hit = defaultOrganizationMemo.get(holder);
  if (hit && hit.writes === writes && hit.gen === gen && hit.expiresAt > Date.now()) return hit.value;
  // [#42463] A miss while the same read is on the wire under the same stamps
  // joins it: a burst of requests after the memo lapsed pays one read, not one
  // per request. An outage rejects every joiner and memoises nothing.
  const inFlight = defaultOrganizationFlights.get(ql);
  if (transaction === undefined && inFlight && inFlight.writes === writes && inFlight.gen === gen) return inFlight.promise;
  const promise = readDefaultOrganizationId(ql).then((value) => {
    defaultOrganizationMemo.set(holder, { value, writes, gen, expiresAt: Date.now() + DEFAULT_ORGANIZATION_MEMO_TTL_MS });
    return value;
  });
  if (transaction !== undefined) return promise;
  const flight: DefaultOrganizationFlight = { promise, writes, gen };
  defaultOrganizationFlights.set(ql, flight);
  try {
    return await flight.promise;
  } finally {
    if (defaultOrganizationFlights.get(ql) === flight) defaultOrganizationFlights.delete(ql);
  }
}

/** The activation ledger's catalog types the resolver honours (ADR-0126 §3 regime C, as ADR-0131 D6 amends it). */
const LEDGER_CATALOG_TYPES = ['position', 'permission'] as const;

/** Whether the engine's registry says the activation ledger is absent from this composition. */
function ledgerUnregistered(ql: any): boolean {
  const getObject = ql?.registry?.getObject;
  if (typeof getObject !== 'function') return false;
  try {
    return !getObject.call(ql.registry, METADATA_ACTIVATION_TABLE);
  } catch {
    return false; // a registry that cannot answer is not an answer: read, and let the read decide
  }
}

/**
 * [ADR-0150 D3] The key one permission-set holder is judged under: its
 * `(packageId, name)` address, `null` standing for a set no package holds.
 * Two packages' sets of one name are two keys.
 */
export function permissionSetAddressKey(packageId: string | null | undefined, name: string): string {
  return `${packageId ?? ''}\u0000${name}`;
}

/**
 * The `_packageId` a definition rehydrated from `sys_metadata` carries: the
 * environment's own row, not a package (the security catalog reads it the same
 * way when it picks a reference's caller).
 */
const OVERLAY_PROVENANCE_SENTINEL = 'sys_metadata';

/**
 * [ADR-0150 D3] The address of the set a catalog entry is: the package that
 * holds it, or `null` for one no package holds (an environment-authored set).
 * Exported so every reader that keys a resolved set by its holder spells the
 * holder one way.
 */
export function catalogEntryAddress(entry: { name: string; packageId?: string }): PermissionSetAddressParsed {
  const owner = entry.packageId;
  return { packageId: owner && owner !== OVERLAY_PROVENANCE_SENTINEL ? owner : null, name: entry.name };
}

/** What the activation ledger switches off ({@link readDisabledCatalogNames}). */
export interface DisabledCatalogItems {
  /** Positions switched off, by name: positions are one environment-wide slot (ADR-0150 D7). */
  positions: Set<string>;
  /**
   * [ADR-0150 D4, D8 R4] Permission-set holders switched off, by
   * {@link permissionSetAddressKey}: a row disables the one holder its
   * `package_id` names, never another package's set of the same name. Ask it
   * with {@link permissionSetSwitchedOff}.
   */
  permissionSets: Set<string>;
  /**
   * Permission sets switched off, by name: a name is here when a row
   * switches off any holder of it. The answer before ADR-0150, kept for
   * callers that read it; with two holders of a name it cannot say which, so
   * every reader in this repository asks {@link permissionSetSwitchedOff}.
   */
  permissions: Set<string>;
}

/** Whether the ledger answer `disabled` switches off the set held at `(packageId, name)`. */
export function permissionSetSwitchedOff(
  disabled: Pick<DisabledCatalogItems, 'permissionSets'>,
  packageId: string | null | undefined,
  name: string,
): boolean {
  return disabled.permissionSets.has(permissionSetAddressKey(packageId, name));
}

/** [ADR-0150 D8 R4] Each ambiguous ledger row is said once per process, not once per request. */
const ambiguousLedgerRowsSaid = new Set<string>();

/** [ADR-0150 D8] Each grant withheld beside a bound one is said once per process, not once per request. */
const staleGrantsBesideBoundSaid = new Set<string>();

/**
 * [ADR-0150 D8] Say, once per process, that the stored grant `grant` confers
 * nothing: its package no longer serves its set, and another grant of the
 * same user, set and organization is bound to the holder `body` it reads.
 */
function sayStaleGrantBesideBound(userId: string, grant: unknown, body: CatalogSetBody): void {
  const column = String((grant as Record<string, unknown>).permission_set_package ?? '').trim();
  const organizationId = grantOrganizationOf(grant);
  const said = `${userId}\u0000${column}\u0000${body.name}\u0000${organizationId ?? ''}`;
  if (staleGrantsBesideBoundSaid.has(said)) return;
  staleGrantsBesideBoundSaid.add(said);
  console.warn(
    `[security] a sys_user_permission_set grant of user "${userId}" in organization "${organizationId ?? ''}" names permission set `
    + `"${body.name}" of package "${column}", which no longer serves it; the set now reads package "${body.packageId}"'s, and `
    + 'another grant of the same user, set and organization is bound to that package. This grant confers nothing: the bound '
    + 'grant, with its validity window, grants the set. Remove this grant; the boot report lists every such grant.',
  );
}

/**
 * [ADR-0150 D8 R4] The holders one switched-off `permission` row of the
 * ledger disables, read the way every other stored reference to a set is: the
 * row's `package_id` names its holder (the exact arm); a null one — or a stale
 * one, whose package no longer serves the name — is read by the D3 rule with
 * no caller, and keeps disabling the holder that rule answers (the catalog
 * says the stale column once). A row the rule refuses (two holders, none
 * named) disables every holder of the name and is said once: a switch-off
 * that cannot be placed is never read as no switch-off.
 */
async function ledgerRowHolders(
  catalog: SecurityCatalogReader | undefined,
  name: string,
  packageColumn: unknown,
): Promise<Array<string | null>> {
  const scope = storedPermissionSetScope(packageColumn);
  const named = scope?.packageId ?? null;
  if (!catalog) return [named];
  const answer = await resolveCatalogReference(catalog, 'permission', name, scope);
  if (answer.status === 'resolved') return [catalogEntryAddress(answer.entry).packageId];
  if (answer.status === 'not-found') return [named];
  // [#31698] A stale column the catalog refuses because the holder the rule
  // answers is outside its package's namespace (it confers nothing there)
  // still switches that holder off: a switch-off is never read as none.
  if (answer.reason === 'not-held-by-qualifier' && answer.holders && answer.holders.length > 0) {
    return answer.holders.map((holder) => (holder.kind === 'package' ? holder.packageId : null));
  }
  const holders = (await catalog.list('permission'))
    .filter((entry) => entry.name === name)
    .map((entry) => catalogEntryAddress(entry).packageId);
  const said = `${named ?? ''}\u0000${name}`;
  if (!ambiguousLedgerRowsSaid.has(said)) {
    ambiguousLedgerRowsSaid.add(said);
    console.warn(
      `[security] the activation ledger switches off permission set "${name}"${named ? ` of package "${named}", which no longer serves it,` : ' with no package named'}, `
      + `and that name has more than one holder (${answer.candidates.join(', ')}); every holder of the name is switched off. `
      + 'Name the package on the ledger row to switch off one holder only.',
    );
  }
  return holders.length > 0 ? holders : [named];
}

/**
 * [ADR-0150 D4, D8 R4] Does the activation-ledger row `row` — one
 * `permission` row as stored, `active` false or not — switch off the set held
 * at `(packageId, name)`? The reading {@link readDisabledCatalogNames} gives
 * every row: its `package_id` names the holder; a null or stale one disables
 * the holder the name resolves to with no caller; one the rule refuses
 * disables every holder of the name. For a reader that judges ledger rows of
 * its own (a write it simulates), so it switches off exactly what the
 * resolver does.
 */
export async function ledgerRowSwitchesOff(
  engine: unknown,
  row: { metadata_type?: unknown; name?: unknown; package_id?: unknown; active?: unknown } | undefined,
  packageId: string | null,
  name: string,
): Promise<boolean> {
  if (!row || row.metadata_type !== 'permission' || row.name !== name) return false;
  if (!(row.active === false || row.active === 0)) return false;
  const holders = await ledgerRowHolders(securityCatalogReaderOf(engine), name, row.package_id);
  return holders.includes(packageId);
}

/**
 * [ADR-0150 D2/D3] The PLATFORM's set of the name `name`
 * (`permissionSetHolderIsPlatform`) on `engine`'s catalog, or `undefined` when
 * the platform holds none, or no catalog is bound. The name with no caller
 * answers first — the read every environment phase 1 keeps to one holder gives
 * — and only when that is not the platform's holder (another package's set of
 * the name beside it, which the caller-less read refuses) is the one platform
 * holder taken from the catalog's per-holder list. Two platform holders are no
 * answer: nothing is picked.
 */
export async function platformPermissionSet(engine: unknown, name: string): Promise<SecurityCatalogEntry | undefined> {
  const catalog = securityCatalogReaderOf(engine);
  if (!catalog) return undefined;
  const answer = await resolveCatalogReference(catalog, 'permission', name);
  if (answer.status === 'resolved' && permissionSetHolderIsPlatform(engine, answer.entry.packageId)) return answer.entry;
  const platform = (await catalog.list('permission'))
    .filter((entry) => entry.name === name && permissionSetHolderIsPlatform(engine, entry.packageId));
  return platform.length === 1 ? platform[0] : undefined;
}

/**
 * [ADR-0150 D3, D8 R1] Does a stored grant naming `name` with package column
 * `packageColumn` resolve — as the resolver reads it — to the PLATFORM's set?
 * The reading every population an identity is derived from (the break-glass
 * administrators, the Default Organization's owner, an organization's
 * administrators) asks of each grant row it reads by name: another package's
 * set of that name is not the platform's, and a name the rule refuses (two
 * holders, no column) holds nothing. No catalog bound: nothing resolves, so
 * nothing is the platform's.
 */
export async function grantNamesPlatformPermissionSet(engine: unknown, name: string, packageColumn: unknown): Promise<boolean> {
  const catalog = securityCatalogReaderOf(engine);
  if (!catalog || typeof name !== 'string' || name === '') return false;
  const answer = await resolveCatalogReference(catalog, 'permission', name, storedPermissionSetScope(packageColumn));
  return answer.status === 'resolved' && permissionSetHolderIsPlatform(engine, answer.entry.packageId);
}

/**
 * [ADR-0049, ADR-0131 D3, ADR-0126 §4] Which of `positions` and `sets` are
 * switched OFF for this deployment: the `sys_metadata_activation` rows of type
 * `position` / `permission` whose `active` is false. ADR-0131 moves the
 * active/inactive switch off the catalog row "into the environment-authored
 * definition's lifecycle, since there is no row", and regime C's "disable is
 * one `active` bit of deployment-level state in the tenant-less activation
 * ledger". So the catalog ROW's `active` column is not read here at all.
 *
 * [ADR-0150 D4, D8 R4] A permission set is switched off per HOLDER: the row's
 * `package_id` names which package's set ({@link ledgerRowHolders}), so
 * switching off one package's `sales_rep` leaves another package's
 * `sales_rep` granting. The answer is keyed by {@link permissionSetAddressKey};
 * ask it with {@link permissionSetSwitchedOff}.
 *
 * The ledger is deployment-level (no tenant column): a disabled set is
 * disabled in every organization. Absence of a row means ACTIVE, and a driver
 * `0` reads as false — the store's own reading
 * (`ObjectStoreMetadataActivationStore`, `utils/metadata-activation-store.ts`).
 * One read, keyed by type and name, so it is bounded by the names asked.
 *
 * A read that fails throws (`tryFind`'s `AuthzStoreUnavailableError`); a ledger
 * table that was never provisioned reads as no row, as any authz table does.
 * A composition that does not register the ledger object at all (no
 * `PlatformObjectsPlugin`, its one registrant) holds no row either, and its
 * engine answers "object not found" rather than a missing table — so the
 * registry is asked first, as `ObjectQLPlugin`'s own ledger hydration does,
 * and the read is not issued. An engine with no registry to ask is read.
 *
 * Exported so every other reader of "is this switched off" — the permission
 * explainer's dropped-grant report among them —
 * asks this one read instead of a second copy, and explain and enforce cannot
 * disagree about deactivation.
 */
export async function readDisabledCatalogNames(
  ql: any,
  positions: readonly string[],
  sets: readonly string[],
): Promise<DisabledCatalogItems> {
  const disabled: DisabledCatalogItems = {
    positions: new Set<string>(),
    permissionSets: new Set<string>(),
    permissions: new Set<string>(),
  };
  const names = [...new Set([...positions, ...sets])];
  if (names.length === 0) return disabled;
  if (ledgerUnregistered(ql)) return disabled;
  const where = { metadata_type: { $in: [...LEDGER_CATALOG_TYPES] }, name: { $in: names } };
  // One row per (type, name) is the common case, and the first read's bound.
  // The ledger keys a row by (type, package, name) (R4), so a name two
  // packages hold may carry a row per holder: a read that comes back full is
  // read again, wider, until it is not — a row it cut off would leave a set
  // granting that its row switches off.
  const rows = await readLedgerRowsWidening(ql, where, names.length * LEDGER_CATALOG_TYPES.length);
  return disabledCatalogItemsOf(ql, rows);
}

/**
 * Read `where` off the activation ledger with first bound `limit`, read again
 * four times wider while the answer comes back full: a row a bounded read cut
 * off would leave a set granting that its row switches off.
 */
async function readLedgerRowsWidening(ql: any, where: Record<string, unknown>, limit: number): Promise<any[]> {
  let rows = await findGrantRows(ql, METADATA_ACTIVATION_TABLE, where, limit);
  while (rows.length >= limit) {
    limit *= 4;
    rows = await findGrantRows(ql, METADATA_ACTIVATION_TABLE, where, limit);
  }
  return rows;
}

/**
 * The ledger's answer judged off `rows` — ledger rows of the catalog types as
 * stored. With `names`, a row whose name is not one of them is not read, so
 * the answer is the one a read keyed by those names gives
 * ({@link readDisabledCatalogNames}), whatever else `rows` holds; without, the
 * rows are that keyed read's own.
 */
async function disabledCatalogItemsOf(ql: any, rows: readonly any[], names?: readonly string[]): Promise<DisabledCatalogItems> {
  const disabled: DisabledCatalogItems = {
    positions: new Set<string>(),
    permissionSets: new Set<string>(),
    permissions: new Set<string>(),
  };
  const asked = names ? new Set(names) : undefined;
  const named = rows.filter((row) => typeof row?.name === 'string' && (!asked || asked.has(row.name)));
  const catalog = named.length > 0 ? securityCatalogReaderOf(ql) : undefined;
  for (const row of named) {
    if (!(row.active === false || row.active === 0)) continue;
    if (row.metadata_type === 'position') disabled.positions.add(row.name);
    else if (row.metadata_type === 'permission') {
      disabled.permissions.add(row.name);
      for (const holder of await ledgerRowHolders(catalog, row.name, row.package_id)) {
        disabled.permissionSets.add(permissionSetAddressKey(holder, row.name));
      }
    }
  }
  return disabled;
}

/**
 * [#39981] The first bound of {@link readCatalogLedgerRows}. Over it, the read
 * is taken again wider ({@link readLedgerRowsWidening}), never cut.
 */
const CATALOG_LEDGER_FIRST_READ_ROWS = 500;

/**
 * [#39981] EVERY catalog-type row of the activation ledger — positions and
 * permission sets, switched off or not — in one read keyed by no name, so the
 * read can be issued before the names it will be asked about are known: in
 * `resolveUserAuthzGrants`'s first wave, beside the grant reads, instead of a
 * round of its own after them. The rows are judged by
 * {@link disabledCatalogItemsOf} exactly as {@link readDisabledCatalogNames}
 * judges the rows its name-keyed read returns. The ledger holds one row per
 * catalog item a deployment ever switched, so the read is bounded by the
 * catalog, not by the request.
 *
 * `active` is judged in process, never in the `where`: a driver that stores the
 * column as `0` is read by the same `=== false || === 0` test as before. An
 * unregistered ledger reads as no row, unread ({@link ledgerUnregistered}).
 */
async function readCatalogLedgerRows(ql: any): Promise<any[]> {
  if (ledgerUnregistered(ql)) return [];
  return readLedgerRowsWidening(
    ql,
    { metadata_type: { $in: [...LEDGER_CATALOG_TYPES] } },
    CATALOG_LEDGER_FIRST_READ_ROWS,
  );
}

/** What §6b derives from one held set: its catalog body, read from the definition. */
interface CatalogSetBody {
  name: string;
  /** [ADR-0150 D3] The holder the catalog resolved the set to; `null` when no package holds it. */
  packageId: string | null;
  systemPermissions: unknown;
  tabPermissions: unknown;
}

/**
 * [ADR-0131 D3/D4] The body of the permission set `name` names, read from its
 * catalog definition — or `undefined` when the catalog holds no set of that
 * name (or no catalog is bound), which confers nothing.
 *
 * [ADR-0150 D7] `position` is the position whose `permissionSets` names it:
 * the set then resolves from the package that declared the position (D3), and
 * a name that rule refuses confers nothing. Omitted, the name is a stored
 * grant's, resolved as a caller with no package.
 */
async function catalogSetBody(
  catalog: SecurityCatalogReader | undefined,
  name: string,
  position?: SecurityCatalogEntry,
  stored?: SecurityCatalogReferenceScope,
): Promise<CatalogSetBody | undefined> {
  if (!catalog) return undefined;
  const entry = await catalog.resolve('permission', name, position ? { position } : stored);
  if (!entry) return undefined;
  return {
    name: entry.name,
    packageId: catalogEntryAddress(entry).packageId,
    systemPermissions: entry.definition.systemPermissions,
    tabPermissions: entry.definition.tabPermissions,
  };
}

/**
 * [ADR-0150 D3] The package of the PLATFORM's `admin_full_access` — the set
 * the deployment-config anchor confers (§6b-config) — or `null` when the
 * environment's own item, or no holder, answers ({@link platformPermissionSet}).
 */
async function platformAdminSetPackage(ql: unknown): Promise<string | null> {
  const entry = await platformPermissionSet(ql, ADMIN_FULL_ACCESS);
  return entry ? catalogEntryAddress(entry).packageId : null;
}

/**
 * [ADR-0150 D8 R3] The stored scope of each set an audience anchor carries
 * because a deployment ACCEPTED it (`sys_audience_binding_suggestion`), by
 * anchor and set name — bound by the security plugin each time it derives the
 * `everyone` anchor again ({@link bindAudienceAnchorSetScopes}), keyed on the
 * engine and its registry as the catalog reader is. A cache rebuilt from those
 * rows alone: nothing here is persisted, and the anchor's definition still
 * lists only names.
 */
const audienceAnchorSetScopes = new WeakMap<object, Map<string, ReadonlyMap<string, readonly SecurityCatalogReferenceScope[]>>>();

/**
 * [ADR-0150 D8 R3] Bind, for `anchor` on `engine`, the stored scope each
 * accepted set resolves through: the suggestion row's `permission_set_package`
 * (the exact holder) and its `package_id` (the D3 caller of a null or stale
 * column) — `storedPermissionSetScope`. A set the anchor names with no entry
 * here (a baseline set, a name the host declared) resolves with no caller, as
 * ADR-0150 D3 reads an anchor's bindings. Each call REPLACES the anchor's map:
 * the caller derives it whole from the rows it read. A name may carry several
 * scopes — two packages' accepted sets of one name — and each grants its own.
 */
export function bindAudienceAnchorSetScopes(
  engine: unknown,
  anchor: string,
  scopes: ReadonlyMap<string, readonly SecurityCatalogReferenceScope[]>,
): boolean {
  if (!engine || typeof engine !== 'object') return false;
  const targets: object[] = [engine];
  const registry = (engine as { registry?: unknown }).registry;
  if (registry && typeof registry === 'object') targets.push(registry);
  for (const target of targets) {
    const byAnchor = audienceAnchorSetScopes.get(target) ?? new Map();
    byAnchor.set(anchor, new Map(scopes));
    audienceAnchorSetScopes.set(target, byAnchor);
  }
  return true;
}

/** The stored scopes {@link bindAudienceAnchorSetScopes} bound for `name` on `anchor`, if any. */
function audienceAnchorSetScopesOf(ql: unknown, anchor: string, name: string): readonly SecurityCatalogReferenceScope[] | undefined {
  if (!ql || typeof ql !== 'object') return undefined;
  const own = audienceAnchorSetScopes.get(ql);
  const registry = (ql as { registry?: unknown }).registry;
  const byAnchor = own ?? (registry && typeof registry === 'object' ? audienceAnchorSetScopes.get(registry) : undefined);
  const scopes = byAnchor?.get(anchor)?.get(name);
  return scopes && scopes.length > 0 ? scopes : undefined;
}

/**
 * [ADR-0150 D7, D8 R3] The bodies a position's binding of `name` grants: the
 * set resolved from the position's package (D7) — or, for an audience anchor's
 * ACCEPTED set, one body per stored scope its suggestion rows carry
 * ({@link bindAudienceAnchorSetScopes}). A name a scope's rule refuses grants
 * nothing through that scope.
 */
async function positionSetBodies(
  ql: unknown,
  catalog: SecurityCatalogReader | undefined,
  name: string,
  positionName: string,
  scope: SecurityCatalogReferenceScope | undefined,
): Promise<CatalogSetBody[]> {
  const scopes = audienceAnchorSetScopesOf(ql, positionName, name);
  if (!scopes) {
    // [ADR-0168 D3.2] The scope {@link positionGrantedSets} answered for this
    // set: the app's own sets from the position's package (ADR-0150 D7), an
    // added set from the package written on it, or the environment's.
    const body = await catalogSetBody(catalog, name, undefined, scope);
    return body ? [body] : [];
  }
  const bodies: CatalogSetBody[] = [];
  for (const scope of scopes) {
    const body = await catalogSetBody(catalog, name, undefined, scope);
    if (body && !bodies.some((b) => b.packageId === body.packageId)) bodies.push(body);
  }
  return bodies;
}

/** What {@link positionBoundSetNames} reads: each position's set names, and the scope each is read in. */
interface PositionBindings {
  /**
   * [ADR-0168 D3.2] The sets each position distributes, in order — the app's
   * declared sets less the customer's `removeSets`, then `addSets`
   * ({@link positionGrantedSets}).
   */
  named: Map<string, string[]>;
  /** The catalog entry of each position read (its definition is the app's own object). */
  entries: Map<string, SecurityCatalogEntry>;
  /**
   * [ADR-0150 D7, ADR-0168 D3.2] The scope each set of each position resolves
   * in ({@link catalogSetBody}'s `stored` scope), by position then set name.
   */
  scopes: Map<string, Map<string, SecurityCatalogReferenceScope>>;
}

/** The scope {@link positionBoundSetNames} answered for `setName` on `positionName`. */
function positionSetScope(bindings: Pick<PositionBindings, 'scopes'>, positionName: string, setName: string): SecurityCatalogReferenceScope | undefined {
  return bindings.scopes.get(positionName)?.get(setName);
}

/**
 * [ADR-0131 D3/D4] The sets each of `positions` names in its catalog
 * definition, in declared order — THE position-bound read: every position's
 * bindings, the `guest` anchor's included, are read here and nowhere else
 * (ADR-0138 D3 item 1: "the one binding reader every position uses"). In
 * process: no row is read. A name the catalog holds no position for names
 * nothing, and with no catalog bound every position names nothing.
 */
async function positionBoundSetNames(
  catalog: SecurityCatalogReader | undefined,
  positions: readonly string[],
): Promise<PositionBindings> {
  const named = new Map<string, string[]>();
  const entries = new Map<string, SecurityCatalogEntry>();
  const scopes = new Map<string, Map<string, SecurityCatalogReferenceScope>>();
  if (!catalog) return { named, entries, scopes };
  for (const positionName of positions) {
    const entry = await catalog.resolve('position', positionName);
    if (!entry) {
      named.set(positionName, []);
      continue;
    }
    entries.set(positionName, entry);
    // [ADR-0168 D3.2] THE one function: the app's sets with the customer's
    // difference beside them; an unreadable difference distributes nothing (D4.7).
    const granted = await positionGrantedSets(catalog, entry);
    named.set(positionName, granted.sets.map((set) => set.name));
    scopes.set(positionName, new Map(granted.sets.map((set) => [set.name, set.scope])));
  }
  return { named, entries, scopes };
}

/**
 * [ADR-0090 Addendum] The business unit a `sys_user_position` row is anchored
 * to, or `null` for an assignment that names none.
 */
function anchorUnitOf(row: any): string | null {
  const unit = row?.business_unit_id ?? row?.businessUnitId;
  return unit === undefined || unit === null || String(unit) === '' ? null : String(unit);
}

/** [ADR-0090 Addendum] One post a set is held through ({@link PermissionSetAddressSchema}). */
type HeldPost = NonNullable<PermissionSetAddressParsed['posts']>[number];

/** The post of a set granted directly, and of one no assignment brings. */
const DIRECT_POST: HeldPost = Object.freeze({ position: null, unit: null });

/**
 * The canonical list of the posts a set is held through: each once, by position
 * and then by unit, `null` after the names and ids. One order, so two
 * resolutions of the same facts carry equal addresses.
 */
function canonicalPosts(posts: Iterable<HeldPost>): HeldPost[] {
  const each = new Map([...posts].map(({ position, unit }) => [JSON.stringify([position, unit]), { position, unit }]));
  const order = (a: string | null, b: string | null): number =>
    a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1;
  return [...each.values()].sort((a, b) => order(a.position, b.position) || order(a.unit, b.unit));
}

/**
 * [ADR-0095 D3, ADR-0057 D4, ADR-0090 Addendum] The positions ONE principal's
 * own rows give it in organization `tenantId`, each with the units it is held
 * at, in the order §3 and §4 of {@link resolveUserAuthzGrants} project them:
 *
 *  - each membership role of an active `sys_member` row (with no active
 *    organization, every membership's), mapped to its canonical built-in name
 *    (`owner` → `org_owner`, …), held without a unit;
 *  - each active `sys_user_position` row that applies in `tenantId`
 *    ({@link grantAppliesInTenant}: with no active organization, none does),
 *    held at the unit the assignment is anchored to ({@link anchorUnitOf}).
 *
 * `members` and `userPositionRows` are that principal's rows. A row outside its
 * ADR-0091 validity window gives nothing: neither the position nor its unit.
 * The built-ins the resolver adds on top (`everyone`, the derived
 * `platform_admin`) are not here: neither is held through a row.
 */
function heldPositionUnits(
  members: readonly any[],
  userPositionRows: readonly any[],
  tenantId: string | undefined,
  nowMs: number,
): Map<string, Set<string | null>> {
  const held = new Map<string, Set<string | null>>();
  const holdAt = (position: string, unit: string | null): void => {
    const units = held.get(position);
    if (units) units.add(unit);
    else held.set(position, new Set([unit]));
  };
  for (const m of members) {
    if (!isGrantActive(m, nowMs)) continue;
    if (tenantId && (m?.organization_id ?? m?.organizationId) !== tenantId) continue;
    if (!m.role || typeof m.role !== 'string') continue;
    for (const raw of m.role.split(',').map((s: string) => s.trim()).filter(Boolean)) {
      holdAt(mapMembershipRole(raw), null);
    }
  }
  for (const ur of userPositionRows) {
    if (!grantAppliesInTenant(grantOrganizationOf(ur), tenantId)) continue;
    if (!isGrantActive(ur, nowMs)) continue;
    const r = ur?.position;
    if (typeof r === 'string' && r) holdAt(r, anchorUnitOf(ur));
  }
  return held;
}

/** The position names of {@link heldPositionUnits}, in its order. */
function heldPositionNames(
  members: readonly any[],
  userPositionRows: readonly any[],
  tenantId: string | undefined,
  nowMs: number,
): string[] {
  return [...heldPositionUnits(members, userPositionRows, tenantId, nowMs).keys()];
}

/**
 * [ADR-0151 D1] Is this `sys_user` row an AI service account? Its
 * `principal_kind` column reads `agent` — the row shape, or the camel-cased
 * one a driver may hand back, as `@objectstack/plugin-auth` reads it at the
 * sign-in refusals. Every other value, and an absent row, is a person: every
 * row written before the column existed.
 */
export function isAgentAccountRow(row: unknown): boolean {
  if (!row || typeof row !== 'object') return false;
  const r = row as { principal_kind?: unknown; principalKind?: unknown };
  return (r.principal_kind ?? r.principalKind) === 'agent';
}

/**
 * [ruling of record 6355206139, E1] Does a principal holding `held` belong to
 * the organization's EXTERNAL population — does it hold `org_external`, the
 * projection of `sys_member.role = external`? Its holder is not given the
 * `everyone` audience anchor (§5b), so the deployment's default sets bound
 * there never reach it; what reaches it is what its own identity position
 * names and its explicit grants.
 *
 * Read off the projected names, never the raw role: the role is read once, by
 * {@link heldPositionNames}, and `org_external` is a reserved identity name no
 * `sys_user_position` row can spell. With no active organization every
 * membership projects, so one external membership withholds the anchor — the
 * fail-closed reading, since that population's reach is then not decided by
 * any one organization.
 */
function holdsExternalIdentity(held: readonly string[]): boolean {
  return held.includes(BUILTIN_IDENTITY_ORG_EXTERNAL);
}

/**
 * [ADR-0131 D3/D4, ADR-0049] The sets each of `positions` names through its
 * definition, for the positions IN FORCE: a position the activation ledger
 * switched off grants nothing. `namedByPosition` is
 * {@link positionBoundSetNames}' answer and `disabled` the ledger's
 * ({@link readDisabledCatalogNames}). A switched-off position is absent from
 * the answer. §6a asks this; so does {@link readPositionGrantsInForce}.
 *
 * What a set confers once named (its catalog body, §6b) is not decided here: a
 * name the catalog holds no set for is still listed, and confers nothing. Nor
 * is whether a named set is switched off: [ADR-0150 D4] the ledger switches off
 * one holder, and which holder a name is, is the catalog's answer, read after
 * this ({@link permissionSetSwitchedOff}).
 */
function setsInForceByPosition(
  positions: readonly string[],
  namedByPosition: ReadonlyMap<string, readonly string[]>,
  disabled: { positions: ReadonlySet<string> },
): Map<string, string[]> {
  const inForce = new Map<string, string[]>();
  for (const positionName of positions) {
    if (disabled.positions.has(positionName)) continue;
    // [ADR-0150 D4] A set is switched off per holder, so whether a named set
    // is in force is known only once it resolves (§6b, after its body).
    inForce.set(positionName, [...(namedByPosition.get(positionName) ?? [])]);
  }
  return inForce;
}

/**
 * [ADR-0131 D3/D4, ADR-0049] What each of `positions` grants through its
 * DEFINITION, as the resolver enforces it for a holder — §6a and §6b's reading,
 * one position at a time, for a surface that describes positions rather than a
 * principal (the position catalog's list):
 *
 *  - `inForce` — each position the activation ledger has not switched off,
 *    with the sets its definition names that are neither switched off nor
 *    missing from the catalog (a name the catalog holds no set for confers
 *    nothing, {@link catalogSetBody}), in declared order;
 *  - `disabledPositions` — the positions switched off, which grant nothing.
 *
 * The definition is the whole answer (ADR-0131 D3/D4): a set that merely
 * shares a held position's NAME is granted by nothing, since the security
 * plugin's position-name fold retired (#24757). A read that fails throws
 * (`AuthzStoreUnavailableError`), exactly as the resolver's does.
 */
export async function readPositionGrantsInForce(
  ql: any,
  positions: readonly string[],
): Promise<{
  inForce: Map<string, string[]>;
  /** [ADR-0150 D3] The address each in-force set of each position resolved to, in the order of `inForce`. */
  addresses: Map<string, PermissionSetAddressParsed[]>;
  disabledPositions: Set<string>;
}> {
  const names = [...new Set(positions.filter((n) => typeof n === 'string' && n !== ''))];
  const catalog = securityCatalogReaderOf(ql);
  const bindings = await positionBoundSetNames(catalog, names);
  const namedByPosition = bindings.named;
  const disabled = await readDisabledCatalogNames(ql, names, [...namedByPosition.values()].flat());
  const inForce = setsInForceByPosition(names, namedByPosition, disabled);
  const addresses = new Map<string, PermissionSetAddressParsed[]>();
  for (const [positionName, setNames] of inForce) {
    const held: string[] = [];
    const heldAddresses: PermissionSetAddressParsed[] = [];
    for (const setName of setNames) {
      if (held.includes(setName)) continue;
      // [ADR-0150 D7] Resolved from the position's package; [D4] switched off per holder.
      for (const body of await positionSetBodies(ql, catalog, setName, positionName, positionSetScope(bindings, positionName, setName))) {
        if (permissionSetSwitchedOff(disabled, body.packageId, body.name)) continue;
        if (!held.includes(setName)) held.push(setName);
        heldAddresses.push({ packageId: body.packageId, name: body.name });
      }
    }
    inForce.set(positionName, held);
    addresses.set(positionName, heldAddresses);
  }
  return { inForce, addresses, disabledPositions: disabled.positions };
}

/**
 * [ADR-0095 D3, ADR-0057 D4] How many people hold each of `positions` in
 * organization `tenantId` — the principals whose own rows give them the name by
 * {@link heldPositionNames}, the rule {@link resolveUserAuthzGrants} projects a
 * caller's positions by, counted over the organization's `sys_member` and
 * `sys_user_position` rows. `everyone` is held by every active member but an
 * external one ({@link holdsExternalIdentity}). Holding
 * is the assignment: a position the activation ledger switched off keeps its
 * holders (ADR-0049) and grants them nothing ({@link readPositionGrantsInForce}).
 *
 * A position is ABSENT from the answer when no count is a fact about it: the
 * derived `platform_admin` (held through a grant's standing, not a row) and
 * `guest` (the anonymous principal), and every position when `tenantId` is
 * absent (with no active organization no assignment row applies) or a read came
 * back at its limit (`limit` rows; a truncated read is not a count). A read
 * that fails throws (`AuthzStoreUnavailableError`).
 */
export async function countPositionHolders(
  ql: any,
  tenantId: string | undefined,
  positions: readonly string[],
  opts: { nowMs?: number; limit?: number } = {},
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (!tenantId) return counts;
  const limit = opts.limit ?? 10000;
  const nowMs = opts.nowMs ?? Date.now();
  const [members, userPositionRows] = await Promise.all([
    tryFind(ql, 'sys_member', { organization_id: tenantId }, limit, undefined, MEMBER_HOLDER_ROW_COLUMNS),
    tryFind(ql, 'sys_user_position', { organization_id: tenantId }, limit, undefined, POSITION_HOLDER_ROW_COLUMNS),
  ]);
  if (members.length >= limit || userPositionRows.length >= limit) return counts;
  const userOf = (row: any): string | undefined => {
    const id = row?.user_id ?? row?.userId;
    return typeof id === 'string' && id !== '' ? id : undefined;
  };
  const membersByUser = new Map<string, any[]>();
  const positionRowsByUser = new Map<string, any[]>();
  for (const m of members) {
    const id = userOf(m);
    if (id) membersByUser.set(id, [...(membersByUser.get(id) ?? []), m]);
  }
  for (const ur of userPositionRows) {
    const id = userOf(ur);
    if (id) positionRowsByUser.set(id, [...(positionRowsByUser.get(id) ?? []), ur]);
  }
  const holders = new Map<string, Set<string>>();
  const wanted = new Set(positions);
  for (const userId of new Set([...membersByUser.keys(), ...positionRowsByUser.keys()])) {
    const memberRows = membersByUser.get(userId) ?? [];
    const held = heldPositionNames(memberRows, positionRowsByUser.get(userId) ?? [], tenantId, nowMs);
    // §5b: every authenticated member holds the `everyone` audience anchor —
    // an external one excepted (ruling of record 6355206139, E1).
    if (memberRows.some((m) => isGrantActive(m, nowMs)) && !holdsExternalIdentity(held)) held.push(EVERYONE_POSITION);
    for (const name of held) {
      if (!wanted.has(name)) continue;
      if (!holders.has(name)) holders.set(name, new Set());
      holders.get(name)!.add(userId);
    }
  }
  for (const name of wanted) {
    if (name === BUILTIN_IDENTITY_PLATFORM_ADMIN || name === GUEST_POSITION) continue;
    counts.set(name, holders.get(name)?.size ?? 0);
  }
  return counts;
}

/**
 * [objectstack#41280] Who each permission set reaches in organization
 * `tenantId`, for a surface that lists permission sets (Setup's permission-set
 * list and its usage tab) — read with the resolver's own rules, never a second
 * copy of them:
 *
 *  - `positionsBySet` — for each set, the positions whose DEFINITION grants it
 *    in force ({@link readPositionGrantsInForce}: a switched-off position, a
 *    switched-off set and a name the catalog holds no set for grant nothing),
 *    in catalog order. Every position the catalog lists is read.
 *  - `holders` — the distinct people a set reaches: the holders of those
 *    positions, by {@link heldPositionNames} with the `everyone` anchor as
 *    {@link countPositionHolders} projects it, plus every person with a direct
 *    `sys_user_permission_set` grant of the set that applies in the
 *    organization ({@link grantAppliesInTenant}) inside its validity window
 *    (`isGrantActive`), resolved as §6b resolves it: through the catalog at
 *    the grant's stored column ({@link catalogSetBody}; no body, no grant), a
 *    stale column beside a bound grant dropped, and switched off asked at the
 *    holder it resolved to ({@link permissionSetSwitchedOff}). A person reached
 *    both ways is counted once.
 *  - `directHolders` — the people a personal exception reaches: a direct grant
 *    an administrator gave by hand, never one the platform maintains
 *    (`isSystemPermissionSetGrant`, objectstack#41281).
 *
 * With `exceptionPeople`, also:
 *
 *  - `exceptionPeople` — per person `directHolders` counts who is an active
 *    member of the organization, neither an AI service account nor a platform
 *    administrator ({@link PermissionSetExceptionHolder}): the positions they
 *    hold (the `everyone` anchor as above) and the addresses of the sets their
 *    personal exceptions confer. Read for the whole population in a fixed
 *    number of reads — never one resolution per person — for the access
 *    overview's per-object exception count (objectstack#41282).
 *
 * Every count is `null` when no count is a fact: no active organization, or a
 * read that came back at its limit (a truncated read is not a count). A set is
 * named by its NAME: two packages holding one name share a row here. A read
 * that fails throws, as the resolver's does.
 */
export async function describePermissionSetReach(
  ql: any,
  tenantId: string | undefined,
  opts: { nowMs?: number; limit?: number; exceptionPeople?: boolean } = {},
): Promise<{
  positionsBySet: Map<string, string[]>;
  holders: Map<string, number> | null;
  directHolders: Map<string, number> | null;
  exceptionPeople?: Map<string, PermissionSetExceptionHolder> | null;
}> {
  const catalog = securityCatalogReaderOf(ql);
  const positions = (catalog ? await catalog.list('position') : [])
    .map((entry) => entry?.name)
    .filter((name): name is string => typeof name === 'string' && name !== '');
  const { inForce } = await readPositionGrantsInForce(ql, positions);
  const positionsBySet = new Map<string, string[]>();
  for (const [position, sets] of inForce) {
    for (const set of sets) {
      const list = positionsBySet.get(set) ?? [];
      if (!list.includes(position)) list.push(position);
      positionsBySet.set(set, list);
    }
  }
  const unknown = opts.exceptionPeople ? { exceptionPeople: null } : {};
  if (!tenantId) return { positionsBySet, holders: null, directHolders: null, ...unknown };
  const limit = opts.limit ?? 10000;
  const nowMs = opts.nowMs ?? Date.now();
  const [members, userPositionRows, grantRows] = await Promise.all([
    tryFind(ql, 'sys_member', { organization_id: tenantId }, limit, undefined, MEMBER_HOLDER_ROW_COLUMNS),
    tryFind(ql, 'sys_user_position', { organization_id: tenantId }, limit, undefined, POSITION_HOLDER_ROW_COLUMNS),
    tryFind(ql, 'sys_user_permission_set', { organization_id: tenantId }, limit, undefined, ['user_id', 'granted_by', 'reason', ...GRANT_ROW_COLUMNS]),
  ]);
  if (members.length >= limit || userPositionRows.length >= limit || grantRows.length >= limit) {
    return { positionsBySet, holders: null, directHolders: null, ...unknown };
  }
  const userOf = (row: any): string | undefined => {
    const id = row?.user_id ?? row?.userId;
    return typeof id === 'string' && id !== '' ? id : undefined;
  };
  const group = (rows: readonly any[]): Map<string, any[]> => {
    const out = new Map<string, any[]>();
    for (const row of rows) {
      const id = userOf(row);
      if (id) out.set(id, [...(out.get(id) ?? []), row]);
    }
    return out;
  };
  const membersByUser = group(members);
  const positionRowsByUser = group(userPositionRows);
  const directGrants = grantRows.filter(
    (row) => grantAppliesInTenant(grantOrganizationOf(row), tenantId) && isGrantActive(row, nowMs) && grantSetNameOf(row) !== undefined,
  );
  const disabled = await readDisabledCatalogNames(ql, [], [...new Set(directGrants.map((row) => grantSetNameOf(row)!))]);
  // §6b as the resolver reads a stored grant: the set resolves through the
  // catalog at its stored column (`storedPermissionSetScope`); a grant no body
  // answers confers nothing; a stale column beside a grant bound to the resolved
  // holder confers nothing (`staleGrantBesideBoundGrant`, over every row of the
  // user, its window open or not); switched off is asked at the RESOLVED holder.
  const bodies = new Map<string, Promise<CatalogSetBody | undefined>>();
  const bodyOf = (name: string, column: unknown): Promise<CatalogSetBody | undefined> => {
    const key = `${name}\u0000${typeof column === 'string' ? column : ''}`;
    let body = bodies.get(key);
    if (!body) bodies.set(key, (body = catalogSetBody(catalog, name, undefined, storedPermissionSetScope(column))));
    return body;
  };
  const boundByUser = new Map([...group(grantRows)].map(([userId, rows]) => [userId, boundGrantPackages(rows)]));
  const grantsByUser = new Map<string, string[]>();
  // [objectstack#41281] The sets each person holds by a grant an administrator
  // gave by hand: the personal exceptions. A grant the platform maintains
  // (`isSystemPermissionSetGrant`) still reaches its holder, and is never one.
  const exceptionsByUser = new Map<string, string[]>();
  const exceptionAddressesByUser = new Map<string, PermissionSetAddressParsed[]>();
  for (const row of directGrants) {
    const userId = userOf(row);
    if (!userId) continue;
    const body = await bodyOf(grantSetNameOf(row)!, (row as Record<string, unknown>).permission_set_package);
    if (!body) continue;
    if (staleGrantBesideBoundGrant(row, body.packageId, boundByUser.get(userId) ?? new Map())) continue;
    if (permissionSetSwitchedOff(disabled, body.packageId, body.name)) continue;
    grantsByUser.set(userId, [...(grantsByUser.get(userId) ?? []), body.name]);
    if (!isSystemPermissionSetGrant(row)) {
      exceptionsByUser.set(userId, [...(exceptionsByUser.get(userId) ?? []), body.name]);
      const addresses = exceptionAddressesByUser.get(userId) ?? [];
      if (!addresses.some((a) => a.packageId === body.packageId && a.name === body.name)) addresses.push({ packageId: body.packageId, name: body.name });
      exceptionAddressesByUser.set(userId, addresses);
    }
  }
  const reached = new Map<string, Set<string>>();
  const direct = new Map<string, Set<string>>();
  const heldByUser = new Map<string, string[]>();
  const add = (into: Map<string, Set<string>>, set: string, userId: string) => {
    if (!into.has(set)) into.set(set, new Set());
    into.get(set)!.add(userId);
  };
  for (const userId of new Set([...membersByUser.keys(), ...positionRowsByUser.keys(), ...grantsByUser.keys()])) {
    const memberRows = membersByUser.get(userId) ?? [];
    const held = heldPositionNames(memberRows, positionRowsByUser.get(userId) ?? [], tenantId, nowMs);
    // §5b, as countPositionHolders reads it: every active member but an external one holds `everyone`.
    if (memberRows.some((m) => isGrantActive(m, nowMs)) && !holdsExternalIdentity(held)) held.push(EVERYONE_POSITION);
    heldByUser.set(userId, held);
    for (const position of held) {
      for (const set of inForce.get(position) ?? []) add(reached, set, userId);
    }
    for (const set of grantsByUser.get(userId) ?? []) add(reached, set, userId);
    for (const set of exceptionsByUser.get(userId) ?? []) add(direct, set, userId);
  }
  const counts = (from: Map<string, Set<string>>) => new Map([...from].map(([set, users]) => [set, users.size]));
  if (!opts.exceptionPeople) return { positionsBySet, holders: counts(reached), directHolders: counts(direct) };
  // The people `directHolders` counts, as members: an active membership here.
  const candidates = [...exceptionsByUser.keys()]
    .filter((userId) => (membersByUser.get(userId) ?? []).some((m) => isGrantActive(m, nowMs)))
    .sort();
  const administrators = await readPlatformAdministratorsAmong(ql, candidates, { catalog, nowMs, limit });
  if (!administrators) return { positionsBySet, holders: counts(reached), directHolders: counts(direct), exceptionPeople: null };
  const exceptionPeople = new Map<string, PermissionSetExceptionHolder>();
  for (const userId of candidates) {
    if (administrators.agents.has(userId) || administrators.platformAdmins.has(userId)) continue;
    exceptionPeople.set(userId, {
      positions: heldByUser.get(userId) ?? [],
      sets: exceptionAddressesByUser.get(userId) ?? [],
    });
  }
  return { positionsBySet, holders: counts(reached), directHolders: counts(direct), exceptionPeople };
}

/**
 * One person in {@link describePermissionSetReach}'s `exceptionPeople`: the
 * positions they hold in the organization, and the addresses (`packageId`,
 * `name`) of the sets their personal exceptions confer, each once.
 */
export interface PermissionSetExceptionHolder {
  positions: string[];
  sets: PermissionSetAddressParsed[];
}

/**
 * Among `userIds`, the AI service accounts ([ADR-0151 D1]
 * {@link isAgentAccountRow}) and the platform administrators — read for the
 * whole list in two reads, by the two routes the resolver derives standing
 * from: [ADR-0068 D2] an anchoring `admin_full_access` grant (any
 * organization's row the anchor reads, inside its window, resolved through the
 * catalog at its stored column to the PLATFORM's set, not switched off, a
 * stale column beside a bound grant dropped), and [#11663] the configured
 * administrator address on the person's own stored, verified row. An agent is
 * never an administrator. `undefined` when a read came back at its limit.
 */
async function readPlatformAdministratorsAmong(
  ql: any,
  userIds: readonly string[],
  opts: { catalog: SecurityCatalogReader | undefined; nowMs: number; limit: number },
): Promise<{ agents: Set<string>; platformAdmins: Set<string> } | undefined> {
  const agents = new Set<string>();
  const platformAdmins = new Set<string>();
  if (userIds.length === 0) return { agents, platformAdmins };
  const ids = [...userIds];
  const [userRows, adminGrantRows] = await Promise.all([
    tryFind(ql, 'sys_user', { id: { $in: ids } }, opts.limit),
    tryFind(
      ql,
      'sys_user_permission_set',
      { user_id: { $in: ids }, permission_set: ADMIN_FULL_ACCESS },
      opts.limit,
      undefined,
      ['user_id', ...GRANT_ROW_COLUMNS],
    ),
  ]);
  if (userRows.length >= opts.limit || adminGrantRows.length >= opts.limit) return undefined;
  const config = resolvePlatformAdminEmails();
  for (const row of userRows) {
    const id = typeof row?.id === 'string' ? row.id : undefined;
    if (!id) continue;
    if (isAgentAccountRow(row)) agents.add(id);
    else if (matchesConfiguredPlatformAdmin(row, config)) platformAdmins.add(id);
  }
  const active = adminGrantRows.filter((row) => isGrantActive(row, opts.nowMs));
  if (active.length === 0) return { agents, platformAdmins };
  const walled = postureEnforcesWall(resolveTenancyPosture());
  const defaultOrganizationId = !walled && active.some((r) => grantOrganizationOf(r) !== null)
    ? await memoisedDefaultOrganizationId(ql)
    : undefined;
  const disabled = await readDisabledCatalogNames(ql, [], [ADMIN_FULL_ACCESS]);
  const rowsByUser = new Map<string, any[]>();
  for (const row of adminGrantRows) {
    const id = row?.user_id ?? row?.userId;
    if (typeof id === 'string' && id !== '') rowsByUser.set(id, [...(rowsByUser.get(id) ?? []), row]);
  }
  for (const row of active) {
    const userId = row?.user_id ?? row?.userId;
    if (typeof userId !== 'string' || agents.has(userId) || platformAdmins.has(userId)) continue;
    if (!grantAnchorsPlatformStanding(row, { walled, defaultOrganizationId })) continue;
    const body = await catalogSetBody(opts.catalog, ADMIN_FULL_ACCESS, undefined, storedPermissionSetScope((row as Record<string, unknown>).permission_set_package));
    if (!body || !permissionSetHolderIsPlatform(ql, body.packageId)) continue;
    if (staleGrantBesideBoundGrant(row, body.packageId, boundGrantPackages(rowsByUser.get(userId) ?? []))) continue;
    if (permissionSetSwitchedOff(disabled, body.packageId, body.name)) continue;
    platformAdmins.add(userId);
  }
  return { agents, platformAdmins };
}

type TabVisibility = 'visible' | 'hidden' | 'default_on' | 'default_off';

/**
 * Fold held set bodies into a grant envelope: each set's name onto
 * `permissions`, its system permissions onto `systemPermissions`, and its tab
 * permissions merged by highest rank — the derivation every held set
 * takes, the user's (§6b) and the guest's ({@link resolveGuestAnchorGrants})
 * alike — and [ADR-0150 D3] each set's `(packageId, name)` onto
 * `permissionSetAddresses`, with the posts it is held through. Bodies arrive already filtered: a switched-off set
 * is never handed in.
 *
 * The tab rank is `hidden` < `default_off` < `visible` < `default_on`
 * (the maintainer's ruling on #39408 item 2, option D): a set that marks an
 * app `default_on` declares it its holders' first-landing app, and a baseline
 * set that merely shows the app (`visible`) must not erase that declaration.
 * `/auth/me/permissions` and `/me/apps` (plugin-hono-server) merge with the
 * same table.
 */
function foldCatalogSetBodies(
  target: {
    permissions: string[];
    permissionSetAddresses?: PermissionSetAddressParsed[];
    systemPermissions: string[];
    tabPermissions?: Record<string, TabVisibility>;
  },
  /** `posts`: what the principal holds the set through, onto its address ({@link canonicalPosts}). */
  bodies: ReadonlyArray<CatalogSetBody & { posts: Iterable<HeldPost> }>,
): void {
  const tabRank: Record<string, number> = { hidden: 0, default_off: 1, visible: 2, default_on: 3 };
  const mergedTabs: Record<string, TabVisibility> = {};
  const addresses = (target.permissionSetAddresses ??= []);
  for (const ps of bodies) {
    if (ps.name && !target.permissions.includes(ps.name)) target.permissions.push(ps.name);
    // [ADR-0150 D3] Every held holder keeps its own address: two packages'
    // sets of one name are two entries here and one name above.
    if (ps.name && !addresses.some((a) => a.packageId === ps.packageId && a.name === ps.name)) {
      addresses.push({ packageId: ps.packageId, name: ps.name, posts: canonicalPosts(ps.posts) });
    }
    const sysPerms = ps.systemPermissions;
    if (Array.isArray(sysPerms)) {
      for (const p of sysPerms) {
        if (typeof p === 'string' && !target.systemPermissions.includes(p)) target.systemPermissions.push(p);
      }
    }
    const tabs = ps.tabPermissions;
    if (tabs && typeof tabs === 'object' && !Array.isArray(tabs)) {
      for (const [app, val] of Object.entries(tabs as Record<string, unknown>)) {
        if (typeof val !== 'string' || !(val in tabRank)) continue;
        const cur = mergedTabs[app];
        if (!cur || tabRank[val] > tabRank[cur]) {
          mergedTabs[app] = val as TabVisibility;
        }
      }
    }
  }
  if (Object.keys(mergedTabs).length > 0) target.tabPermissions = mergedTabs;
}

/**
 * Whether the engine's registry holds `object`. A registry that cannot answer
 * is not an answer — `true`, so the read is issued and decides (the
 * activation-ledger guard's reading, {@link ledgerUnregistered}).
 */
function registryHoldsObject(ql: any, object: string): boolean {
  const getObject = ql?.registry?.getObject;
  if (typeof getObject !== 'function') return true;
  try {
    return !!getObject.call(ql.registry, object);
  } catch {
    return true;
  }
}

/**
 * [ADR-0138 D4] The guest entry's organization step: the organization an
 * anonymous request acts in, decided by `resolveSystemWriteOrganization` —
 * ADR-0131 D9's predicate, the one a system-context write asks (D4 item 2,
 * "never a second spelling of it"). Derived when the deployment holds exactly
 * one organization under `single`; refused under a wall, at several
 * organizations, and at none; and `no-organization-object` in a composition
 * that registers no organization object at all.
 *
 * Server-side only: nothing the client sends is read (D4 item 1).
 *
 * Its facts, supplied here as the engine supplies its own:
 *
 *  - the posture: the face's EFFECTIVE posture, the value the Layer 0 wall is
 *    handed. No posture is no wall (`single`), the reading
 *    {@link vetOrganizationClaim} gives an omitted posture.
 *  - the probe: at most two organization ids, read as the system — through
 *    {@link tryFind}, so an unprovisioned table is zero organizations and any
 *    other failed read is the loud `AuthzStoreUnavailableError`, never an
 *    invented count.
 *  - whether the organization object is registered, asked of the registry
 *    BEFORE the probe, as the engine's own probe asks it: an unregistered name
 *    is refused by the engine as "object not found", which is not a missing
 *    table, so it is never read. An engine with no `find` at all wires no
 *    data plane, so it registers none.
 *
 * Two askers, one step: the guest entry ({@link resolveGuestAnchorGrants}),
 * and the CRUD gate that raises D4's located refusal for a guest that reaches
 * a data operation with no organization (`@objectstack/plugin-security`,
 * `GuestOrganizationUnresolvedError`).
 */
export async function resolveGuestOrganization(
  ql: any,
  tenancyPosture: TenancyPosture | undefined,
): Promise<SystemWriteOrganizationDecision> {
  // No engine wired is no data plane at all — no organization can exist — and
  // is not a failed read (`tryFind`'s own reading of it).
  const organizationObjectRegistered = !!ql && typeof ql.find === 'function'
    && registryHoldsObject(ql, SystemObjectName.ORGANIZATION);
  return resolveSystemWriteOrganization({
    posture: tenancyPosture ?? 'single',
    probeOrganizations: async () => {
      if (!organizationObjectRegistered) return [];
      const rows = await tryFind(ql, SystemObjectName.ORGANIZATION, {}, 2);
      return rows
        .map((row) => row?.id ?? row?._id)
        .filter((id: unknown) => id !== undefined && id !== null && String(id) !== '')
        .map((id: unknown) => String(id));
    },
    organizationObjectRegistered,
  });
}

/** What the guest entry adds to the anonymous envelope ({@link resolveGuestAnchorGrants}). */
interface GuestAnchorGrants {
  /** The organization D4 derived — the guest's `tenantId`. */
  organizationId: string;
  permissions: string[];
  /** [ADR-0150 D3] Each bound set's address, as the catalog resolved it. */
  permissionSetAddresses: PermissionSetAddressParsed[];
  systemPermissions: string[];
  tabPermissions?: Record<string, TabVisibility>;
}

/**
 * [ADR-0138 D3] The guest's grants: the permission sets bound to the `guest`
 * anchor position, in the organization D4 derives — or `undefined` when the
 * guest holds nothing.
 *
 *  1. **The binding is the position's own definition** (ADR-0131 D3/D4), read
 *     by {@link positionBoundSetNames}, the reader every position's bindings
 *     go through. No guest-specific storage, no second reader (D3 item 1).
 *  2. **Nothing bound, nothing read.** The definition is read first, in
 *     process, only to learn whether anything is bound: with nothing bound the
 *     guest holds no set (D3 item 2, the ADR-0056 D2 deny baseline) and no row
 *     is read — the common anonymous request pays no query here.
 *  3. **The organization comes first** (D3 item 7). No set is granted without
 *     D4's organization: a `refuse` decision, or a composition with no
 *     organization object, leaves the guest holding nothing and acting in no
 *     organization. The REFUSAL is not raised here — this envelope is
 *     assembled for every sessionless request the face serves, and D4 is asked
 *     only where the organization matters (D4 item 3) — but by the CRUD gate
 *     a guest data operation reaches.
 *  4. **Deactivation is the activation ledger's** ({@link readDisabledCatalogNames}),
 *     as for every held position and set: a switched-off `guest` position
 *     grants nothing, and a switched-off set is dropped.
 *  5. **The bodies fold as every held set's do** ({@link foldCatalogSetBodies}).
 *     A set bound to `guest` passed the strictest anchor tier where it was
 *     bound (D3 item 4); its names reach `permissions`, where the security
 *     plugin's set resolution treats them as any requested set.
 *
 * ⛔ Nothing else reaches the guest (D3 item 3). The `everyone` anchor and the
 * platform-admin derivations live in {@link resolveUserAuthzGrants}, which a
 * request with no user never reaches; the authenticated baseline is applied by
 * the security plugin's set resolution to a caller with a user id only; and a
 * held position's name requests no set for anyone, the guest included, since
 * the position-name fold retired (#24757).
 */
async function resolveGuestAnchorGrants(
  ql: any,
  tenancyPosture: TenancyPosture | undefined,
): Promise<GuestAnchorGrants | undefined> {
  if (!ql || typeof ql.find !== 'function') return undefined;
  const catalog = securityCatalogReaderOf(ql);
  const guestBindings = await positionBoundSetNames(catalog, [GUEST_POSITION]);
  const bound = guestBindings.named.get(GUEST_POSITION) ?? [];
  if (bound.length === 0) return undefined;

  const organization = await resolveGuestOrganization(ql, tenancyPosture);
  if (organization.kind !== 'derived') return undefined;

  const grants: GuestAnchorGrants = {
    organizationId: organization.organizationId,
    permissions: [],
    permissionSetAddresses: [],
    systemPermissions: [],
  };
  const disabled = await readDisabledCatalogNames(ql, [GUEST_POSITION], bound);
  if (disabled.positions.has(GUEST_POSITION)) return grants;
  const bodies: Array<CatalogSetBody & { posts: readonly HeldPost[] }> = [];
  for (const name of bound) {
    for (const body of await positionSetBodies(ql, catalog, name, GUEST_POSITION, positionSetScope(guestBindings, GUEST_POSITION, name))) {
      // [ADR-0150 D4] Switched off per holder: the one this name resolved to.
      if (permissionSetSwitchedOff(disabled, body.packageId, body.name)) continue;
      if (!bodies.some((b) => b.name === body.name && b.packageId === body.packageId)) bodies.push({ ...body, posts: [{ position: GUEST_POSITION, unit: null }] });
    }
  }
  foldCatalogSetBodies(grants, bodies);
  return grants;
}

/**
 * resolveUserAuthzGrants — the userId-driven core of {@link resolveAuthzContext}.
 *
 * Given a KNOWN user id, aggregate the authorization grants that user holds:
 * org-admin positions (`sys_member`), platform-RBAC positions
 * (`sys_user_position`), user- and position-bound permission sets (the
 * `sys_user_permission_set` grants, and the sets each held position's catalog
 * definition names — ADR-0131 D3/D4), the derived `platform_admin` built-in +
 * posture rung,
 * fellow-org peers for identity-table RLS, and the env-side `ai_seat`.
 *
 * Factored out of `resolveAuthzContext` so a surface that already knows WHO the
 * principal is — with no HTTP request to resolve it from — can build the SAME
 * envelope through the ONE resolver, instead of re-reading `sys_member` /
 * `sys_user_position` / `sys_*_permission_set` itself. The motivating consumer
 * is a `runAs:'user'` automation run resolving the triggering user's grants
 * (#3356): the record-change hook session carries only a `userId`, so the
 * automation engine calls this to run the flow's data ops exactly as that user
 * — not the bare member/everyone fallback the missing grants used to leave it.
 *
 * Fail-closed like its parent: a missing engine yields an empty-but-valid
 * envelope.
 *
 * ⚠️ [commit 6a180e42d] "and it never throws" was removed from this sentence deliberately.
 * A permission-store read that is issued and FAILS now raises
 * {@link AuthzStoreUnavailableError} rather than contributing an empty grant
 * set, so a `runAs:'user'` automation cannot silently run with the authority of
 * a user whose grants were never read.
 */
export async function resolveUserAuthzGrants(
  ql: any,
  userId: string,
  opts: ResolveUserAuthzGrantsOptions = {},
): Promise<UserAuthzGrants> {
  // [#11971 / #11633 leg B] The cross-request grants cache. OFF by default
  // (`OS_AUTHZ_GRANTS_CACHE_TTL_MS=0`, Fork 4) — `openUserGrantsCache` returns
  // `undefined` then, with zero side effects, so the shipped default resolves
  // byte-identically to the uncached implementation below. When enabled, a hit
  // serves a clone of an envelope this engine resolved earlier, retired by any
  // watched-object write, any non-`write` epoch bump, the earliest upcoming
  // ADR-0091 validity boundary, or the TTL — whichever comes first. The
  // attempt snapshots its generation and clock HERE, before any read is
  // issued, so a write landing mid-resolution kills the entry on arrival.
  //
  // Consulted first, the request-scoped memo (`request-grants-memo.ts`): inside
  // one `resolveAuthzContext` call, a resolution with these exact arguments that
  // already completed — with no write started, landed or in flight on this
  // engine since it opened, and no validity boundary since its clock — is
  // served instead of re-read. The epoch and the engine's write counters are
  // read HERE, before any read of this resolution is issued. Outside that
  // scope (every direct caller of this function) it is `undefined` and nothing
  // changes.
  // [ADR-0090 D6] An origin map is recorded only by a resolution that runs, so
  // asking for one is a fresh resolution (see `withPermissionOrigins`).
  const cacheOpts = opts.withPermissionOrigins ? { ...opts, bypassGrantsCache: true } : opts;
  const requestMemo = openRequestGrantsMemo(ql, userId, cacheOpts, readWriteEpoch(ql));
  if (requestMemo?.hit) return requestMemo.hit;

  const grantsCache = openUserGrantsCache(ql, userId, cacheOpts);
  if (grantsCache?.hit) return grantsCache.hit;

  // [ADR-0090 D6] The origin record, when asked for: each origin once per name.
  // Ordered by channel when the envelope is returned (see `permissionOrigins`).
  const origins = opts.withPermissionOrigins ? new Map<string, EffectivePermissionSetOrigin[]>() : undefined;
  const recordOrigin = (name: string, origin: EffectivePermissionSetOrigin): void => {
    if (!origins) return;
    const list = origins.get(name) ?? [];
    const same = (o: EffectivePermissionSetOrigin): boolean =>
      o.kind === origin.kind
      && (o.kind !== 'position' || (origin.kind === 'position' && o.position === origin.position))
      && (o.kind !== 'derived' || (origin.kind === 'derived' && o.source === origin.source));
    if (!list.some(same)) list.push(origin);
    origins.set(name, list);
  };

  const { tenantId } = opts;
  const grants: UserAuthzGrants = {
    positions: [],
    permissions: Array.isArray(opts.seedPermissions) ? [...opts.seedPermissions] : [],
    directPermissions: [],
    permissionSetAddresses: [],
    systemPermissions: [],
    org_user_ids: [userId],
    accessible_org_ids: [],
  };
  if (opts.seedEmail) grants.email = opts.seedEmail;
  if (!ql || typeof ql.find !== 'function') return grants;

  // sys_user is needed for both the `current_user.email` fallback (API-key auth,
  // where the session didn't supply an email) and the ai_seat synthesis below.
  // Read the row at most once per resolution — the two reads were a duplicate
  // query on the API-key path.
  let userRowLoaded = false;
  let userRow: any;
  const getUserRow = async (): Promise<any> => {
    if (!userRowLoaded) {
      userRowLoaded = true;
      userRow = await readAccountRow(ql, userId);
    }
    return userRow;
  };

  // ── [#10825] Leg 1: every read that depends only on (userId, tenantId) is
  // issued CONCURRENTLY — sys_user, both sys_member reads, sys_user_position
  // and sys_user_permission_set used to run as five sequential round trips
  // (legs 6–9 + 13 of an authenticated request; cloud#1539 measured that LEGS,
  // not queries, are the latency multiplier). Same queries, same filters, same
  // limits, same tenancy scoping — only the waiting overlaps, so the rows each
  // downstream block sees are byte-identical to the sequential version
  // (equivalence pinned in resolve-authz-context.batch-equivalence.test.ts).
  // `getUserRow` stays memoized; issuing it here is not a new read on any
  // path that reads it at all — the email fallback below and §7's ai_seat
  // synthesis consume the same memo.
  //
  // [#11663 L2] §6b's config branch compares the caller's STORED email against
  // the declared administrator list off this same row, so it joins the SAME
  // wave rather than opening a sixth sequential leg after it. The config branch
  // still answers "not a platform admin" before looking at the row when no
  // administrator is declared (pin P2).
  //
  // [ADR-0151 D3] The row is now read on EVERY resolution: its
  // `principal_kind` says whether the user is an AI service account, and every
  // caller of this function (a request, an automation run, an approval, a
  // mention, the explainer) must get the account's narrowed grants, not a
  // person's. A fully seeded caller (an email AND `ai_seat`) was the only one
  // that skipped it, and since key scopes are refused (`keys.ts`) no caller
  // seeds `ai_seat`, so the read was already taken on every live path. The
  // batch-equivalence goldens that seeded both now record the read.
  //
  // [#39981] The activation ledger's catalog rows join this wave too
  // ({@link readCatalogLedgerRows}): every position / permission row, keyed by
  // no name, judged in §6a for exactly the names the ledger used to be asked
  // about in a round of its own after this one. A failed ledger read is held
  // here and raised in §6a: a switched-off permission set grants nothing,
  // whoever holds it.
  const platformAdminConfig = resolvePlatformAdminEmails();
  const own = principalReads(userId);
  const [, firstMembers, firstUserPositionRows, orgMembersLeg, firstUpsRows, ledgerLeg] = await Promise.all([
    getUserRow(),
    findGrantRows(ql, ...own.sys_member),
    findGrantRows(ql, ...own.sys_user_position),
    tenantId ? findGrantRows(ql, 'sys_member', { organization_id: tenantId }, ORG_MEMBERS_FIRST_READ_ROWS, undefined, ORG_MEMBER_PAGE_COLUMNS) : Promise.resolve([] as any[]),
    findGrantRows(ql, ...own.sys_user_permission_set),
    readCatalogLedgerRows(ql).then(
      (rows): { ok: true; rows: any[] } => ({ ok: true, rows }),
      (error: unknown): { ok: false; error: unknown } => ({ ok: false, error }),
    ),
  ]);
  const [members, userPositionRows, upsRowsAll] = await Promise.all([
    completePrincipalRows(ql, 'sys_member', userId, firstMembers, MEMBER_ROW_COLUMNS),
    completePrincipalRows(ql, 'sys_user_position', userId, firstUserPositionRows, POSITION_ROW_COLUMNS),
    completePrincipalRows(ql, 'sys_user_permission_set', userId, firstUpsRows, GRANT_ROW_COLUMNS),
  ]);

  // [ADR-0151 D3] An AI service account is the agent principal of its own
  // requests: it holds explicit grants only, under the agent ceiling.
  const agentAccount = isAgentAccountRow(userRow);
  if (agentAccount) grants.principalKind = 'agent';

  // Resolve the caller's unique email for `current_user.email` RLS owner
  // policies when the caller didn't supply it (e.g. API-key auth).
  if (!grants.email) {
    const u = await getUserRow();
    if (u?.email) grants.email = String(u.email);
  }

  // Single clock for every validity-window check in this resolution
  // (ADR-0091 D2 — a grant row outside [valid_from, valid_until) does not
  // resolve, fail-closed, with no background job involved).
  const nowMs = opts.nowMs ?? Date.now();

  // 3. Memberships via sys_member (better-auth). ONE read serves two purposes,
  //    so the two facts can never disagree about what the user belongs to:
  //
  //    (a) [ADR-0095 D3] Org-administration roles for the ACTIVE organization,
  //        normalized to the canonical built-in names (owner→org_owner,
  //        admin→org_admin, …). This is the ONE PROVISIONING boundary where a
  //        better-auth role is read: it is projected into `positions` here, and
  //        separately drives the `organization_admin` capability grant
  //        (auto-org-admin-grant.ts). No enforcement code path reads the raw
  //        role — posture/adjudication run off the resulting capability grants,
  //        so the #2836 dual-track cannot recur.
  //
  //    (b) [ADR-0105 D2] `accessible_org_ids` — EVERY organization the user
  //        currently belongs to, regardless of which one is active. This is the
  //        `group` posture's read reach (Layer 0 becomes `organization_id IN
  //        (...)`), so it must span the whole membership set, not the active
  //        org. Rows outside their ADR-0091 validity window do not resolve; the
  //        columns are absent on `sys_member` today, and `isGrantActive` treats
  //        an absent bound as unbounded, so this is a no-op until they exist and
  //        correct the moment they do.
  // (read in Leg 1 above)
  const accessibleOrgIds = new Set<string>();
  for (const m of members) {
    if (!isGrantActive(m, nowMs)) continue;
    const org = m.organization_id ?? m.organizationId;
    if (typeof org === 'string' && org) accessibleOrgIds.add(org);
  }
  grants.accessible_org_ids = Array.from(accessibleOrgIds);

  // Positions come from the ACTIVE org's membership only: a role held in one
  // organization must not grant its capabilities while the caller operates in
  // another. With no active org, every membership contributes — exactly the
  // pre-D2 behavior of the org-less read.
  //
  // [ADR-0091 D2] Rows outside their validity window are dropped BEFORE the
  // role derivation — the same discipline §6 gives `sys_user_permission_set`,
  // so a lapsed membership can no more yield `org_owner` than an expired
  // `admin_full_access` can yield `platform_admin`. Maintainer ruling
  // 2026-08-22 (live session, item 2): a lapsed membership is NO MEMBERSHIP,
  // not merely no org access — so this half now answers the same question as
  // `accessible_org_ids` above, off the same rows, and (a)'s "correct the
  // moment they do" promise covers BOTH derivations rather than one. Fail
  // closed (D2). `sys_member` declares neither bound today and `isGrantActive`
  // reads an absent bound as unbounded, so no shipped row changes answer.
  //
  // 4. [ADR-0057 D4] Platform-owned RBAC role assignments (sys_user_position) — the
  //    source of truth for custom roles, decoupled from sys_member.role. A row
  //    applies only in its own organization, so with no active org none does
  //    ({@link grantAppliesInTenant}).
  // (both read in Leg 1 above; the rule is {@link heldPositionUnits}, whose
  // names the position catalog's holder count asks too). Each
  // position goes with its units, as posts, onto the addresses of the sets it
  // brings (§6b).
  const unitsByPosition = heldPositionUnits(members, userPositionRows, tenantId, nowMs);
  for (const r of unitsByPosition.keys()) {
    if (!grants.positions.includes(r)) grants.positions.push(r);
  }

  // 5. Fellow-org user IDs so RLS can scope identity tables to collaborators.
  //    [#29281] EVERY member of the active organization: Leg 1's read is the
  //    membership only when it came back under its bound; at the bound it is a
  //    first page and the membership is read to completion here. Under the
  //    bound nothing more is read.
  //
  //    The completion's rows are UNIONED with Leg 1's, never put in their
  //    place: a completion that comes back with fewer members than Leg 1
  //    already held (a snapshot older than Leg 1's on another connection) would
  //    otherwise shorten the list below what the first read alone answered.
  //    The union cannot add a non-member — both reads are filtered to the
  //    active organization — so the list is never shorter than Leg 1's.
  if (tenantId) {
    const orgMembers = orgMembersLeg.length >= ORG_MEMBERS_FIRST_READ_ROWS
      ? [...orgMembersLeg, ...await readOrganizationMembersToCompletion(ql, tenantId)]
      : orgMembersLeg; // (read in Leg 1 above)
    const ids = new Set<string>(
      orgMembers
        .map((m) => m.user_id ?? m.userId)
        .filter((v): v is string => typeof v === 'string' && v.length > 0),
    );
    ids.add(userId);
    grants.org_user_ids = Array.from(ids);
  }

  // 6. Permission sets — user-scoped grants, each applying only in its own
  //    organization; with no active org, none does ({@link grantAppliesInTenant}),
  //    the platform-standing anchor below aside.
  //    Rows outside their validity window are dropped BEFORE any derivation, so
  //    an expired admin_full_access grant cannot yield platform_admin either.
  //
  //    [ADR-0131 D3/D4] A grant names its set BY NAME (`permission_set`), and
  //    the set is the catalog's definition of that name ({@link catalogSetBody})
  //    — the environment registry the security plugin binds to this engine
  //    ({@link securityCatalogReaderOf}). No row decides whether a set exists or
  //    what it grants. The grant's `permission_set_id` is not read: a grant
  //    that names nothing, or a name the catalog does not hold, confers nothing.
  //
  //    [ADR-0049] Whether a set is switched off is the activation ledger's
  //    answer ({@link readDisabledCatalogNames}), read in §6a with the
  //    positions' — never a catalog row's `active` column.
  // (read in Leg 1 above)
  const upsRows = upsRowsAll.filter((r) => isGrantActive(r, nowMs));
  // [ADR-0131 D5 / #11663 L5] The platform-standing ANCHOR of a stored grant — one
  // derivation site, with the posture as its parameter ({@link grantAnchorsPlatformStanding}):
  //
  //  - WALLED: no grant anchors standing. The walled half of the legacy anchor is
  //    retired, so on a walled rig platform standing is config-derived
  //    (`OS_PLATFORM_OWNER_EMAIL`, §6b-config) and nothing else.
  //  - `single` — the DEFAULT, what a deployment that configured no tenancy at all
  //    resolves to: the `admin_full_access` grant `bootstrapPlatformAdmin` mints for
  //    the first human user, which D5 has OWNED BY THE DEFAULT ORGANIZATION (#11979;
  //    maintainer ruling A on #18707 keeps the zero-config promotion and moves only the
  //    row's owner). The organization-less row an earlier release's promotion wrote is
  //    not read: D10's ceremony attributes it to that same organization before an
  //    upgraded database boots.
  //
  // The REQUESTED posture is the input, not the effective one — the same source and the
  // same fail-stricter direction the boot side reads: a deployment that ASKED for a wall
  // stays walled here even while running degraded (`OS_ALLOW_DEGRADED_TENANCY=1`).
  // `resolveTenancyPosture()` asks the ENVIRONMENT, so the posture costs no query; the
  // Default Organization is read only for a principal that holds an organization-owned
  // `admin_full_access` grant under `single`, so a principal holding none issues exactly
  // the reads it issued before (the batch-equivalence goldens are unchanged).
  const walled = postureEnforcesWall(resolveTenancyPosture());
  const anchorReadsDefaultOrganization =
    !walled && upsRows.some((r) => grantSetNameOf(r) === ADMIN_FULL_ACCESS && grantOrganizationOf(r) !== null);
  const catalog = securityCatalogReaderOf(ql);

  // 5b. [ADR-0090 D5] Audience anchor: every AUTHENTICATED member implicitly
  //     holds the built-in `everyone` position, so sets bound to it resolve
  //     below exactly like any other position-bound grant — ADDITIVE, with no
  //     "only when the user has nothing else" cliff.
  //
  //     [ruling of record 6355206139, E1] …except the EXTERNAL population: a
  //     principal holding `org_external` (§3's projection of
  //     `sys_member.role = external`) does not hold the anchor, so neither the
  //     platform baseline nor an app's `isDefault` set nor an accepted package
  //     default bound to it reaches the holder. Its baseline is what its own
  //     identity position names (§6a); everything else is an explicit grant.
  //
  //     [ADR-0151 D3] …and an AI service account: its grants are the explicit
  //     ones an administrator assigned it, so a newly registered account can do
  //     nothing until it is granted something.
  //
  //     The baseline is held without a unit, whether or not the user also holds
  //     an `everyone` assignment row that names one.
  if (!agentAccount && !holdsExternalIdentity(grants.positions)) {
    if (!grants.positions.includes('everyone')) grants.positions.push('everyone');
    unitsByPosition.set('everyone', new Set([...(unitsByPosition.get('everyone') ?? []), null]));
  }

  // [#10757 leg 4] The Default Organization read (§6) and the activation-ledger
  // read (§6a) are ONE wave. They used to be two serial round trips, because the
  // ledger was asked about the names of the grants that APPLY, and whether an
  // organization-owned `admin_full_access` grant applies is the Default
  // Organization's answer. The ledger is now asked about every name that MAY
  // apply: the grants that apply in this tenant (exactly as before), plus such an
  // `admin_full_access` grant while its anchoring is still open. That adds at
  // most the one name `admin_full_access`, and only when the anchor then answers
  // "not the Default Organization". Asking the ledger about a name changes no
  // verdict: every reader of `disabled` below asks it only about a name it
  // grants, and a held name of either type was already in the question. So
  // every envelope is unchanged, and so is every read's predicate: the ledger's
  // and the organization's filters, `grantAppliesInTenant` and
  // `grantAnchorsPlatformStanding` are called exactly as the envelope-building
  // pass below calls them. Pinned in
  // `resolve-authz-context.request-rounds.test.ts`.
  //
  // [#39981] The ledger's rows are read in Leg 1 now, keyed by no name; what
  // this wave keeps of §6a is the in-process judging of those rows for the
  // names above. The Default Organization read is the one read left here.
  const mayApply = (r: unknown): boolean =>
    grantAppliesInTenant(grantOrganizationOf(r), tenantId)
    || (anchorReadsDefaultOrganization && grantSetNameOf(r) === ADMIN_FULL_ACCESS && grantOrganizationOf(r) !== null);
  const ledgerSetNames: string[] = [];
  for (const grant of upsRows) {
    const name = grantSetNameOf(grant);
    if (name && mayApply(grant) && !ledgerSetNames.includes(name)) ledgerSetNames.push(name);
  }

  // 6a. Position-bound permission sets: a position carries its permission sets
  //     in its definition (`PositionSchema.permissionSets`, ADR-0131 D3/D4),
  //     read from the catalog by the position's NAME. No junction row is read.
  //     A held name the catalog has no position for distributes nothing.
  //
  //     [ADR-0049] A DEACTIVATED position grants nothing — the `deactivate_position`
  //     dialog's promise ("users keep their assignment but the position stops
  //     granting permissions"), enforced at the ONE place it is enforceable.
  //     Downstream in plugin-security the position→set linkage is already
  //     collapsed into a flat `permissions` list, so a set held via a
  //     deactivated position is indistinguishable there from one granted
  //     directly and filtering there would over-revoke.
  //
  //     The name is dropped from `positions` too, not merely from the junction
  //     read, so no reader downstream sees a switched-off position as held. (A
  //     held name no longer requests a same-named set one layer down: the
  //     security plugin's position-name fold retired, #24757.)
  //     Only a name the activation ledger switched off is dropped
  //     ({@link readDisabledCatalogNames}); a name with no ledger row is in
  //     effect, a membership-derived role (`org_owner`) included.
  //
  //     A switched-off permission set grants nothing, whoever holds it. The
  //     rows are Leg 1's, so judging them costs no read and no leg.
  const readPositionLedger = async (): Promise<{
    namedByPosition: Map<string, string[]>;
    positionBindings: PositionBindings;
    disabled: DisabledCatalogItems;
  }> => {
    // The definitions first (in-process), so the ledger's answer covers every
    // position and every set this resolution may grant. The rows were read in
    // Leg 1; only the names asked about are judged ({@link disabledCatalogItemsOf}).
    const positionBindings = await positionBoundSetNames(catalog, grants.positions);
    const namedByPosition = positionBindings.named;
    if (!ledgerLeg.ok) throw ledgerLeg.error;
    const disabled = await disabledCatalogItemsOf(ql, ledgerLeg.rows, [
      ...grants.positions,
      ...ledgerSetNames,
      ...[...namedByPosition.values()].flat(),
    ]);
    return { namedByPosition, positionBindings, disabled };
  };
  const [defaultOrganizationId, { namedByPosition, positionBindings, disabled }] = await Promise.all([
    anchorReadsDefaultOrganization ? memoisedDefaultOrganizationId(ql) : Promise.resolve(undefined),
    readPositionLedger(),
  ]);
  const platformAnchor = { walled, defaultOrganizationId };
  // [ADR-0150 D3] Read by NAME here, before the grant's set is resolved: this
  // only picks the rows the loop below resolves. A row anchors standing only
  // once its set resolves to the platform's holder (`permissionSetHolderIsPlatform`).
  const anchorsPlatformStanding = (grant: unknown): boolean =>
    grantSetNameOf(grant) === ADMIN_FULL_ACCESS && grantAnchorsPlatformStanding(grant, platformAnchor);
  // An anchoring grant applies in whichever organization the principal acts in, and with
  // none active: platform standing is the deployment's, never one tenant's.
  const applyingGrants = upsRows.filter(
    (r) => grantAppliesInTenant(grantOrganizationOf(r), tenantId) || anchorsPlatformStanding(r),
  );
  // Position-bound sets (§6a), in the order the held positions name them —
  // each with the position that names it, since [ADR-0150 D7] a set resolves
  // from the package that declared its position.
  const boundSets: Array<{ setName: string; positionName: string }> = [];
  let hasPlatformAdminGrant = false;
  if (disabled.positions.size > 0) {
    grants.positions = grants.positions.filter((n) => !disabled.positions.has(n));
  }
  for (const [positionName, setNames] of setsInForceByPosition(grants.positions, namedByPosition, disabled)) {
    for (const setName of setNames) {
      if (!boundSets.some((b) => b.setName === setName && b.positionName === positionName)) {
        boundSets.push({ setName, positionName });
      }
      // [ADR-0090 D5] The `everyone` anchor's bindings are the default ones.
      recordOrigin(setName, positionName === 'everyone'
        ? { kind: 'default' }
        : { kind: 'position', position: positionName });
    }
  }

  // 6b. Resolve permission-set details (names → grants.permissions; system_permissions;
  //     tab_permissions merged by highest visibility).
  //
  //     The user grants' sets (§6) come first, in grant order; the
  //     position-bound sets (§6a) follow, in the order the positions name them.
  //     Each body is its catalog definition; whether it is switched off is the
  //     activation ledger's answer (§6a).
  const psRowsAll: Array<CatalogSetBody & { active: boolean; posts: HeldPost[] }> = [];
  // [ADR-0150 D3] One body per HOLDER, keyed by `(packageId, name)`: two
  // packages' sets of one name are two grants, and neither displaces the other.
  // [ADR-0090 Addendum] Reached twice, a holder is one grant held through both
  // posts: its record depth is read in each.
  const takenHolders = new Map<string, (typeof psRowsAll)[number]>();
  const take = (body: CatalogSetBody, active: boolean, posts: readonly HeldPost[]): void => {
    const key = permissionSetAddressKey(body.packageId, body.name);
    const taken = takenHolders.get(key);
    if (taken) {
      taken.posts.push(...posts);
      return;
    }
    const row = { ...body, active, posts: [...posts] };
    takenHolders.set(key, row);
    psRowsAll.push(row);
  };
  // [ADR-0150 D8] The holders the user's stored grants are bound to — every
  // row, its validity window open or not (`staleGrantBesideBoundGrant`).
  const boundHolders = boundGrantPackages(upsRowsAll);
  for (const grant of applyingGrants) {
    const name = grantSetNameOf(grant);
    if (!name) continue;
    // [ADR-0150 D8 R1] A grant whose `permission_set_package` names its
    // holder reads that package's set and no other; a null column resolves
    // with no caller (D3), so two holders confer nothing and nothing is
    // picked (`storedPermissionSetScope`). A stale column reads inside its
    // package's namespace only (the catalog's stored-column arm, #31698).
    const body = await catalogSetBody(catalog, name, undefined, storedPermissionSetScope((grant as Record<string, unknown>).permission_set_package));
    if (!body) continue;
    // [ADR-0150 D8] A stale column read onto a holder another grant of this
    // user, set and organization is bound to confers nothing: that bound
    // grant, and its validity window, grant the holder's set.
    if (staleGrantBesideBoundGrant(grant, body.packageId, boundHolders)) {
      sayStaleGrantBesideBound(userId, grant, body);
      continue;
    }
    // [ADR-0150 D3] Platform standing is the PLATFORM's `admin_full_access`:
    // another package's set of that name is granted as any set is, where its
    // grant applies, and never anchors standing — nor carries its grant across
    // the tenant wall the anchor crosses.
    const anchors = anchorsPlatformStanding(grant) && permissionSetHolderIsPlatform(ql, body.packageId);
    if (!anchors && !grantAppliesInTenant(grantOrganizationOf(grant), tenantId)) continue;
    // [ADR-0150 D4] Switched off per holder: the one this grant resolved to.
    const active = !permissionSetSwitchedOff(disabled, body.packageId, body.name);
    take(body, active, [DIRECT_POST]);
    // [#25799] The direct channel, as the explainer reads it: a name this
    // resolution confers through the user's own grant row.
    if (active && !grants.directPermissions.includes(name)) grants.directPermissions.push(name);
    if (active) recordOrigin(name, { kind: 'direct' });
    // platform_admin (ADR-0068 D2) is DERIVED from the anchoring admin_full_access
    // USER grant — the single source of truth (no trusted stored boolean). The
    // set is the catalog's one `admin_full_access` (ADR-0131 D4); a grant the
    // anchor does not read (any other organization's, and every grant under a
    // wall) confers the set, never platform standing.
    //
    // [ADR-0049] A DEACTIVATED set confers no standing either: a deactivated
    // `admin_full_access` must not keep conferring PLATFORM_ADMIN.
    //
    // [#11663 L5] The posture gates the ANCHOR, not the grant: the set's own name
    // and capabilities are pushed below exactly as for any other held set, on
    // every posture. What a walled rig stops deriving from the grant is
    // PLATFORM_ADMIN STANDING — the rung, the built-in `platform_admin` position
    // and everything downstream of them.
    //
    // [ADR-0151 D3] An AI service account is never an administrator: no grant
    // confers platform standing on it.
    if (anchors && active && !agentAccount) {
      hasPlatformAdminGrant = true;
    }
  }
  for (const { setName: name, positionName } of boundSets) {
    // Asked per naming position, never once per name: a reference one
    // position's package cannot resolve (ADR-0150 D3) must not withhold the
    // set another position names in a scope that resolves it — and a name a
    // grant row already took may name another holder here, which is granted
    // too (`take` keys by holder).
    const posts = [...(unitsByPosition.get(positionName) ?? [null])].map((unit) => ({ position: positionName, unit }));
    for (const body of await positionSetBodies(ql, catalog, name, positionName, positionSetScope(positionBindings, positionName, name))) {
      take(body, !permissionSetSwitchedOff(disabled, body.packageId, body.name), posts);
    }
  }
  if (psRowsAll.length > 0) {
    // [ADR-0049] A DEACTIVATED permission set grants nothing — the
    // `deactivate_permission_set` dialog's promise ("existing assignments stay
    // in place but stop granting access"). Dropped BEFORE any derivation, the
    // same discipline the validity window gets at §6.
    foldCatalogSetBodies(grants, psRowsAll.filter((r) => r.active));
  }

  // 6b-config. [#11663 L2] The DEPLOYMENT-CONFIG anchor for PLATFORM_ADMIN —
  //     the second route to the same `hasPlatformAdminGrant`, inside the same
  //     derivation site. Ruled bundle 1A/2B/3A/6A/7A (design comment
  //     5394453215; maintainer acceptance 2026-08-25). Read `platform-admin.ts`
  //     before changing anything here; the reasoning for every branch is there.
  //
  //     ⚠️ The comparison reads `userRow.email` — the caller's OWN STORED row —
  //     and never `grants.email`. `grants.email` is seeded from `opts.seedEmail`
  //     (a caller/session-supplied string that deliberately WINS over the stored
  //     read for RLS purposes), so deriving superuser standing from it would add
  //     a new escalation channel inside the change meant to close one. This is
  //     the single most important mechanical pin of this leg and it is pinned by
  //     test: "a session payload carrying a configured address over a sys_user
  //     row that does not resolves NON-admin".
  //
  //     ADDITIVE, never subtractive: nothing above is revoked here (design §5
  //     step 3). A deployment that has declared no administrators resolves
  //     exactly as it did — `platformAdminConfig.emails` is empty and the branch
  //     short-circuits before it looks at any row. Under `single` the grant anchor
  //     read above (§6) then remains the only anchor; under a WALLED posture [#11663 L5]
  //     that read is retired, so an undeclared walled rig has NO platform
  //     administrator — which is the fail-closed answer the boot-side backstop in
  //     `plugin-security` announces at startup.
  const configConfersPlatformAdmin =
    !agentAccount
    && platformAdminConfig.emails.length > 0
    && matchesConfiguredPlatformAdmin(await getUserRow(), platformAdminConfig);
  if (configConfersPlatformAdmin) {
    // [Choice 6A] The capability CONTENT comes from the one declaration in
    // `@objectstack/spec` — the same object plugin-security spreads into its
    // `admin_full_access` permission-set entry — so the derived envelope and
    // the declared set cannot drift. The NAME is pushed for the same reason
    // §6b pushes `ps.name`: downstream `resolvePermissionSets` resolves object
    // grants from the name, and a config-derived admin must carry the identical
    // envelope a grant-derived one carries.
    hasPlatformAdminGrant = true;
    if (!grants.permissions.includes(ADMIN_FULL_ACCESS)) grants.permissions.push(ADMIN_FULL_ACCESS);
    // [ADR-0150 D3] Its address, as a grant row's would be: the set the name
    // resolves to with no caller — the identical envelope again.
    //
    // [ADR-0150 D3] The PLATFORM's set (`permissionSetHolderIsPlatform`): the
    // name with no caller while that answers the platform's holder — every
    // environment phase 1 keeps to one holder — else the one platform holder
    // the catalog lists beside another package's set of the name.
    const addresses = (grants.permissionSetAddresses ??= []);
    if (!addresses.some((a) => a.name === ADMIN_FULL_ACCESS && permissionSetHolderIsPlatform(ql, a.packageId))) {
      addresses.push({ packageId: await platformAdminSetPackage(ql), name: ADMIN_FULL_ACCESS, posts: [DIRECT_POST] });
    }
    recordOrigin(ADMIN_FULL_ACCESS, { kind: 'derived', source: 'platform_admin_config' });
    for (const p of ADMIN_FULL_ACCESS_CAPABILITIES.systemPermissions ?? []) {
      if (!grants.systemPermissions.includes(p)) grants.systemPermissions.push(p);
    }
  }
  // [#11663 L5] ⛔ There is no `else if (hasPlatformAdminGrant)` arm any more. It
  // carried ONE thing — the once-per-process deprecation pointer L4 started firing
  // — and the migration window that pointer announced has now closed: on a walled
  // rig the row it pointed away from no longer confers anything to migrate off, and
  // on a `single` rig it never pointed anywhere (the notice was posture-keyed by
  // #13667). Its two symbols, `reportLegacyPlatformAdminGrant` and
  // `resetLegacyPlatformAdminGrantReport`, are removed from `@objectstack/core`.
  // ⛔ Do not reintroduce a notice here: a walled holder is told by the BOOT-side
  // fail-closed line (`plugin-security/src/bootstrap-platform-admin.ts`), which is
  // where an operator can act on it, not inside the per-request authorization path.

  // [ADR-0151 D3] An AI service account carries no system permission, from
  // any set it holds: an action gated by one is closed to it until a decision
  // widens the agent ceiling. The sets themselves stay on `permissions` and are
  // clamped where they are evaluated — except the administrative ones. Standing
  // is still read by NAME in places (the approvals override arms and the
  // `admin_rescue` slate, the access explainer's tenant-admin read), and the
  // clamp clears bits, not names, so an account never carries
  // `admin_full_access` or an organization-administrator set at all: an
  // administrative grant is a person's to hold.
  if (agentAccount) {
    grants.systemPermissions = [];
    grants.permissions = grants.permissions.filter(
      (n) => n !== ADMIN_FULL_ACCESS && !ORGANIZATION_ADMIN_GRANTS.includes(n),
    );
    grants.permissionSetAddresses = (grants.permissionSetAddresses ?? []).filter(
      (a) => grants.permissions.includes(a.name),
    );
  }

  // 6c. Project the derived platform_admin built-in role (leads the list).
  if (hasPlatformAdminGrant && !grants.positions.includes(BUILTIN_IDENTITY_PLATFORM_ADMIN)) {
    grants.positions.unshift(BUILTIN_IDENTITY_PLATFORM_ADMIN);
  }

  // 6d. [ADR-0095 D2/D3] Resolve the posture rung ONCE, from held CAPABILITY
  //     grants — never from a better-auth role. `PLATFORM_ADMIN` from the
  //     anchoring `admin_full_access` grant (the same `viewAllRecords`/
  //     `modifyAllRecords` evidence the superuser bypass trusts); `TENANT_ADMIN`
  //     from the `organization_admin` grant (auto-provisioned from the better-
  //     auth owner/admin role at §3 above — a provisioning source, not an
  //     enforcement input, closing the #2836 dual-track class). Enforcement
  //     behavior is unchanged: the per-object Layer 0 exemption + per-side
  //     superuser bypass still gate access; posture is the carried, explainable
  //     tier.
  //
  //     [Ruling of record 6355206139, letter B] `EXTERNAL` for a holder of
  //     `org_external` (§3's projection of `sys_member.role = external`, the
  //     same fact that withheld the `everyone` anchor at §5b), and the
  //     population stamped as `audience: 'external'` beside it.
  const external = holdsExternalIdentity(grants.positions);
  grants.posture = derivePosture({
    isPlatformAdmin: hasPlatformAdminGrant,
    // [ADR-0105 D4] Either org-admin capability set resolves the rung — the
    // wall-less variant differs only by withholding the superuser bits.
    // [ADR-0151 D3] Never for an AI service account, whatever it holds.
    // [ADR-0150 D3] …the PLATFORM's set of that name, in force: another
    // package's set that shares the name grants its own body and no rung.
    isTenantAdmin: !agentAccount && psRowsAll.some((r) =>
      r.active && ORGANIZATION_ADMIN_GRANTS.includes(r.name) && permissionSetHolderIsPlatform(ql, r.packageId)),
    isExternal: external,
  });
  if (external) grants.audience = 'external';

  // 7. [cloud ADR-0024 §7] Env-side AI seat: synthesize the `ai_seat` capability from the
  //    boolean sys_user.ai_access (sqlite returns 1/0; memory returns boolean).
  //    An origin record reads the flag even when another channel already named
  //    `ai_seat`, so a name reached both ways carries both origins; the row is
  //    the memoised one, and the envelope is unchanged.
  if (!grants.permissions.includes('ai_seat') || origins) {
    const aiAccess = ((await getUserRow()) as { ai_access?: unknown } | undefined)?.ai_access;
    if (aiAccess === true || aiAccess === 1 || aiAccess === '1') {
      if (!grants.permissions.includes('ai_seat')) grants.permissions.push('ai_seat');
      recordOrigin('ai_seat', { kind: 'derived', source: 'ai_access' });
    }
  }

  // [ADR-0090 D6] Only names the envelope holds keep an origin: a bound name
  // the catalog holds no set for, or a switched-off set, confers nothing.
  if (origins) {
    const channelRank: Record<EffectivePermissionSetOrigin['kind'], number> = { direct: 0, position: 1, default: 2, derived: 3 };
    const permissionOrigins: Record<string, EffectivePermissionSetOrigin[]> = {};
    for (const name of grants.permissions) {
      const list = origins.get(name);
      // A stable sort: positions keep the held-position order they were reached in.
      if (list) permissionOrigins[name] = [...list].sort((a, b) => channelRank[a.kind] - channelRank[b.kind]);
    }
    grants.permissionOrigins = permissionOrigins;
  }

  // [#11971] Store the fresh envelope (miss path only; the argument list is
  // not evaluated when the cache is off/bypassed/declined). The boundary scan
  // covers exactly the rows `isGrantActive` was applied to — own memberships,
  // position assignments, user-bound set grants — INCLUDING currently-inactive
  // rows, because a future `valid_from` is a flip the timer must catch too.
  // Peer rows (`orgMembersLeg`) feed `org_user_ids` with no validity check, so
  // they contribute no boundary. The request-scoped memo stores the same
  // envelope under the same boundary, stamped with the clock the verdicts above
  // were taken at; the scan runs only when at least one of the two is open.
  if (grantsCache || requestMemo) {
    const nextBoundaryMs = nextGrantValidityBoundary([...members, ...userPositionRows, ...upsRowsAll], nowMs);
    grantsCache?.commit(grants, nextBoundaryMs);
    requestMemo?.commit(grants, nowMs, nextBoundaryMs);
  }

  return grants;
}

/**
 * hasPlatformAdminStanding — the ID-SHAPED platform-admin question, asked in
 * exactly one place.
 *
 * ADR-0068 D2 defined PLATFORM standing as one thing: an UNSCOPED
 * (`organization_id = null`) `sys_user_permission_set` grant on the
 * `admin_full_access` set, held **now** — under `single` since ADR-0131 D5 the
 * grant owned by the Default Organization, beside that legacy row (§6,
 * {@link grantAnchorsPlatformStanding}). Since #11663 L2 there is a SECOND
 * anchor beside it — a `sys_user` row whose VERIFIED email is on the
 * deployment's declared administrator list (`OS_PLATFORM_OWNER_EMAIL`) — and
 * this predicate answers for both, for free, because it is a projection rather
 * than a copy (see below). A surface that only knows a user id —
 * a session-payload derivation, a platform-operator route gate, an
 * impersonation oracle — asks here, so it never has to re-read the grant tables
 * itself, which is the prohibition this module's header states.
 *
 * It is a PROJECTION of {@link resolveUserAuthzGrants}, never a second
 * derivation: the answer is the `PLATFORM_ADMIN` rung of the posture ladder,
 * and that rung is derived from the anchoring-grant evidence and nothing else.
 * Everything that governs those grants therefore applies here by construction
 * and cannot drift from it — the ADR-0091 validity window (§6), the ADR-0049
 * `active` flag on the catalogue row (§6b), the system-identity read, and the
 * resolution of the grant's `admin_full_access` by the name it carries, on the
 * organization-less catalogue row ([ADR-0131] D4), rather than by scanning a
 * page of the catalogue. Each of those was missing from a hand-written copy of this
 * predicate; none of them can be missing from a projection.
 *
 * ⛔ Read the RUNG — never `positions.includes(BUILTIN_IDENTITY_PLATFORM_ADMIN)`.
 * The positions list is wider on purpose: an ADR-0057 D4 `sys_user_position`
 * row may spell that very name, and a platform-RBAC assignment is not the D2
 * capability grant. The two readings genuinely differ, so the narrow one is the
 * one that gets a name here.
 *
 * ⛔ The options are deliberately NOT {@link ResolveUserAuthzGrantsOptions}.
 * That type carries caller-supplied seeds (`seedEmail`, `seedPermissions`) for
 * transports that already resolved part of a principal; an authorization
 * predicate that accepted them would let a caller supply part of its own
 * verdict. Clock injection is the only thing a caller may pass, so this
 * function's answer is a function of `(ql, userId)` and the stored rows alone.
 *
 * ⚠️ This is the PER-USER predicate. The POPULATION question ("which user is
 * the platform admin?" — `ensure-default-organization.ts`) is a different kind
 * and is deliberately not expressible through it; do not widen this to serve
 * it.
 *
 * Fail-CLOSED: an empty id, a missing engine, or any unreadable lookup answers
 * `false`. This backs security gates, and an unverifiable actor never passes.
 */
export async function hasPlatformAdminStanding(
  ql: any,
  userId: string,
  opts: { nowMs?: number } = {},
): Promise<boolean> {
  if (!ql || typeof userId !== 'string' || userId.length === 0) return false;
  try {
    const grants = await resolveUserAuthzGrants(ql, userId, { nowMs: opts.nowMs });
    return grants.posture === 'PLATFORM_ADMIN';
  } catch {
    return false;
  }
}

// ── Localization (ADR-0053 Phase 2) ─────────────────────────────────────────

// Time-zone membership is `@objectstack/spec/shared`'s ONE definition — the
// `Intl.DateTimeFormat` probe, NOT `Intl.supportedValuesOf('timeZone')` (which
// omits `UTC`, `Asia/Kolkata` and `Europe/Kyiv`; that module's header carries
// the measurement). This file used to re-state the probe as a module-private
// `isValidTimeZone`; the copy is gone and the acceptance it defined is pinned
// in `resolve-authz-context.time-zone-domain.pin.test.ts`.
function coerceTimeZone(value: unknown): string | undefined {
  const s = typeof value === 'string' ? value.trim() : value != null ? String(value).trim() : '';
  return s && isValueDomainMember('iana_time_zone', s) ? s : undefined;
}
function coerceLocale(value: unknown): string | undefined {
  const s = typeof value === 'string' ? value.trim() : value != null ? String(value).trim() : '';
  return s || undefined;
}
function coerceCurrency(value: unknown): string | undefined {
  const s = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return /^[A-Z]{3}$/.test(s) ? s : undefined;
}

export interface ResolveLocalizationInput {
  ql: any;
  /**
   * Settings service occupant. Two methods are consumed, in this order:
   *
   *  - `getMany(namespace, keys, { tenantId, userId })` — PREFERRED since
   *    #10826, and what this resolver calls for all three localization keys in
   *    ONE grouped read.
   *  - `get(namespace, key, { tenantId, userId })` — the per-key fallback,
   *    taken only when the occupant does not expose `getMany` (three parallel
   *    reads; see the feature-detect below).
   *
   * `getMany` is OPTIONAL for an occupant: the branch is feature-detected, so
   * a service that predates it still resolves — at three reads instead of one.
   * Typed `any` deliberately (the occupant's shape varies by host); the
   * declaration above is the contract this resolver actually relies on, and it
   * is prose precisely because nothing type-checks it — `getService` is a cast
   * and `rest-server.ts` widens the provider's return to a bare promise.
   */
  settings?: any;
  /**
   * The caller's ORGANIZATION id — the tenant rung the settings service stores
   * and reads `localization` under (ADR-0131 D8), and the organization the
   * direct `sys_setting` fallback may draw on. Never an environment id: an
   * environment is not a settings scope, so one passed here matches no
   * organization's row and every non-UTC organization silently resolves `UTC`.
   * The key used to be spelled `tenantId`, which said none of this and let
   * exactly that mistake type-check; it was renamed, with no alias, so the old
   * spelling is now an excess-property error at every object-literal call.
   */
  organizationId?: string;
  userId?: string;
}

type LocalizationResult = {
  timezone: string;
  locale: string;
  currency?: string;
  /**
   * Present only when the direct `sys_setting` read could not be answered
   * because the store failed: the read itself THREW (a backend fault), on a
   * fresh read and on a memoized one alike (#27257), or the `sys_organization`
   * probe that decides whose rows it may read threw
   * `AuthzStoreUnavailableError`, so it never ran (#27733). Every value above
   * is then the built-in default, not a stored answer. Absent, a missing
   * `currency` means the read succeeded and the organization has no default,
   * which is permanent until someone sets one; present, it means nothing was
   * learned, and a caller that would refuse work for want of a default retries
   * instead. A settings-service refusal never sets it (#11877), and it does
   * not lengthen the failure memo; a probe fault writes no memo at all.
   */
  readFailed?: true;
};

/**
 * Process-local TTL cache for the FAILED-READ outcome of
 * {@link resolveLocalizationContext} only (#10221; narrowed after a patch
 * round — see below).
 *
 * `resolveAuthzContext`'s #2409 de-dup already collapsed the THREE per-key
 * reads a request used to issue into one batched `sys_setting` query; what it
 * did not address is the SAME query repeating on EVERY request. On a fresh
 * environment (`sys_setting` not yet migrated / never written) that one query
 * fails every time, and `packages/drivers/driver-sql`'s
 * `backendStatementFault` — deliberately generic; see its doc — logs a
 * `[sql-driver] DATABASE_ERROR` line for EVERY failed read, so the identical
 * "no such table: sys_setting" warning repeats once per request and buries
 * real errors in between.
 *
 * `tryFind`-style catches already guaranteed the FUNCTIONAL fallback (catch →
 * `[]` → built-in `UTC` / `en-US` defaults) — this cache only stops the
 * FAILING query (and therefore the log line) from re-running every request.
 *
 * ## Why only the failure, not every result (patch round, CI red)
 *
 * The first version of this cache memoized every outcome — including a
 * SUCCESSFUL read — for 30s, mirroring `packages/plugins/plugin-audit/src/audit-writers.ts`
 * (`resolveWriteLocale`)'s existing TTL cache of this same read. That is safe
 * for audit-writer's use: audit trail enrichment is explicitly best-effort,
 * so a stale locale in a log line for up to 30s costs nothing observable.
 * It is NOT safe for `@objectstack/rest`'s use of this same function: analytics
 * date-bucketing reads the org timezone on every query, and
 * `packages/qa/dogfood/test/analytics-timezone.dogfood.test.ts` (the golden
 * regression for #1982/#2018) writes a NEW org timezone via the real settings
 * route and asserts the VERY NEXT analytics read buckets under it — a 30s-old
 * cached value broke that test (CI: `expected undefined to be 3`, the bucket
 * stayed on the previous timezone). Analytics bucketing is declared, tested
 * behavior, not best-effort enrichment — it cannot tolerate the same
 * staleness plugin-audit's cache is allowed to.
 *
 * So this cache is narrowed to memoize ONLY the case the underlying read
 * itself THREW (a backend fault — e.g. "no such table" — not a legitimate
 * empty/no-rows-yet result, which is a normal, cheap, un-failing read and
 * stays uncached so a fresh write is visible on the next request same as
 * before). That fully addresses #10221 — the log spam only exists on an env
 * where the read is actively failing — while never caching a value a caller
 * could observe going stale.
 *
 * [#11877] "the underlying read itself THREW" means the DIRECT `sys_setting`
 * read, and only it. The write condition used to be a single `failed` flag
 * that five SETTINGS-SERVICE legs also set (a thrown `getMany`, each of the
 * three older per-key `get`s, and the whole-block "service unavailable"
 * handler). Those legs are reachable inside the settings engine's BIND
 * WINDOW — `SettingsService.getMany` refuses all-or-nothing for a namespace
 * whose manifest is not yet registered — so a caller that deliberately
 * re-reads AFTER the bind (the #11580 repair re-resolves at
 * `kernel:bootstrapped`) was answered from the in-window memo for up to 30s,
 * silently keeping the very value the re-read existed to replace. And a
 * settings refusal standing alongside a SUCCESSFUL direct read memoized that
 * successful value — exactly the staleness the paragraph above forbids.
 *
 * Narrowing to the backend leg costs nothing #10221 bought: those refusals
 * throw out of an in-memory registry check BEFORE any query and before any
 * log line, so memoizing them suppressed neither — while #10221's own
 * environment (table not migrated yet) still memoizes, because the direct
 * read throws there whether or not a settings refusal stands in front of it.
 *
 * Keyed on the `ql` instance (one entry-set per environment engine, so two
 * environments/tenants sharing a process never see each other's cached
 * outcome) and then `organizationId|userId` beneath it, matching the audit writer's
 * key shape. A `ql` that isn't cacheable (missing/non-object) skips the cache
 * entirely — there is no query to dedupe in that case.
 */
const LOCALIZATION_FAILURE_CACHE_TTL_MS = 30_000;

/**
 * ── Leg C of #11633: the SUCCESS side of this same cache (#11966) ───────────
 *
 * The docblock above records why a successful read was NOT cached: a 30s TTL
 * is far longer than the gap between a settings write and the next request, so
 * `analytics-timezone.dogfood.test.ts` went red. That verdict was on **TTL-only
 * caching** and it still stands, unamended. What changed is that this process
 * now has invalidation seams it did not have then, so a successful answer can
 * be bounded by a WRITE rather than by a clock:
 *
 *  1. **Primary — the settings change seam.** `SettingsService.subscribe(ns,
 *     handler)` dispatches SYNCHRONOUSLY and in-process from the write path,
 *     and it does so AFTER the row is persisted (`settings-service.ts` calls
 *     `emitChange` below its `await this.upsertRow(...)`). One subscription per
 *     settings occupant advances a generation counter; an entry resolved at an
 *     older generation is dead on arrival.
 *     ⚠️ There is **no module called a "settings change bus"** — #11633's term
 *     for this seam maps to nothing in the tree. `subscribe()` is the seam.
 *  2. **Backstop — writes to the objects this resolver reads, at the engine
 *     middleware seam** ({@link LOCALIZATION_CACHE_WATCHED_OBJECTS}). Needed
 *     because this resolver's own fallback reads `sys_setting` DIRECTLY, so a
 *     seeder — or any other direct engine write — emits no settings event at
 *     all. The bump lands AFTER the write settles, so a resolution in flight
 *     across a write stamps the pre-write generation and is dead on arrival.
 *     [#10757 leg 5] Until then this backstop was the engine write epoch,
 *     which advances on a write to ANY object; on an idle stock boot two
 *     outbox pollers write about every 30 s, and a local reading measured
 *     the cache missing on 6 of 22 warm requests. Only a write to an object
 *     the answer is read from can change it, so only such a write retires it
 *     — the leg-B (`resolve-user-grants-cache.ts`) seam, with this
 *     resolver's own watched set.
 *  3. **Everything that seam cannot see — the epoch's non-`write` reasons,
 *     wholesale.** `'remote'` (a peer node's `authz.invalidated` hint, which
 *     carries no object: `authz-invalidation-bridge.ts` calls
 *     `epoch.bump('remote')`, so cross-node convergence narrows for free),
 *     `'metadata'` and `'manual'`. Read STRUCTURALLY, never by import:
 *     `@objectstack/objectql` depends on this package, so the edge cannot be
 *     reversed, and the substrate declared `WriteEpochLike` separately for
 *     exactly this consumer.
 *  4. **TTL** — the residual bound, covering only what none of the seams can
 *     see: a peer node's write, on a deployment with no `authz.invalidated`
 *     bridge attached.
 *
 * ⭐ **A success is cached ONLY when the engine exposes the write epoch AND the
 * middleware seam.** That is the load-bearing rule of this change. It is a rule
 * about the CACHE, not about the caller: a `ql` without them is a `ql` whose
 * writes this cache cannot see, and leg C's ruled requirement is that
 * invalidation be synchronous and in-process — "a TTL alone does not satisfy
 * it". So instead of degrading to the TTL-only shape that was already reverted
 * once here, the cache declines. A test double without both takes that path
 * and keeps its exact query multiset; a real engine caches.
 *
 * ⛔ **Invalidation retires SUCCESS entries only.** Dropping failure entries on
 * a write would hand #10221 straight back: on the environment that memo exists
 * for, `sys_setting` is missing, so a write to ANY object would retire the memo
 * and the failing query — with the driver's log line behind it — would resume
 * repeating once per request. No write can create a missing table, so there is
 * nothing there for a write to correct; the failure memo stays purely
 * TTL-bound and behaviourally identical to what #10221/#11877 shipped.
 */
const LOCALIZATION_CACHE_TTL_ENV = 'OS_LOCALIZATION_CACHE_TTL_MS';
const LOCALIZATION_SUCCESS_CACHE_DEFAULT_TTL_MS = 30_000;

/**
 * Staleness bound for the success cache, in ms. `0` disables it — a real path
 * that restores the pre-#11966 query multiset exactly, not a degenerate TTL.
 *
 * Deployment config, never a settings row (#11633 §5): `sys_setting` is the
 * table this cache caches, so a knob living there would be served BY the cache
 * it governs.
 *
 * ⚠️ A malformed value resolves to `0` (off), which is the OPPOSITE arm from
 * `readAuthzGrantsCacheTtlMs`'s, and deliberately so. There, `0` is also the
 * default, so malformed-means-off changes nothing. Here the default is ON, so
 * the two candidate readings are "off" and "30s" — and folding `3OOO` (letter
 * O) into the default would hand the operator a LONGER staleness window than
 * the one they were trying to set. Off is the only arm whose failure mode is a
 * missed optimisation rather than an unasked-for window.
 */
function localizationSuccessCacheTtlMs(
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {},
): number {
  const raw = env[LOCALIZATION_CACHE_TTL_ENV];
  if (raw === undefined || raw.trim() === '') return LOCALIZATION_SUCCESS_CACHE_DEFAULT_TTL_MS;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}

/**
 * [#10757 leg 5] The objects whose rows the localization answer is read from —
 * derived by reading the resolver, never guessed:
 *
 *  - `sys_setting` — the tenant and user rungs `SettingsService.getMany`
 *    loads (`loadRows`), and the direct `$in` fallback below;
 *  - `sys_platform_setting` — the global rung `getMany` loads ([ADR-0131] D7);
 *  - `sys_organization` — the Default Organization, which decides whose rows
 *    both of them read for a caller that names no organization (#44419).
 *
 * The rest of the answer is not a row: the manifest defaults and the
 * `OS_LOCALIZATION_*` env overrides are process state, and the tenancy posture
 * `getMany` asks for the caller's organization reach is deployment config. A
 * settings write through the service is seen first by its own change seam;
 * this set is the backstop for a write that reaches these tables without it.
 */
const LOCALIZATION_CACHE_WATCHED_OBJECTS: ReadonlySet<string> = new Set(['sys_setting', 'sys_platform_setting', SystemObjectName.ORGANIZATION]);

/** The engine operations that read; every other operation on a watched object retires the bucket. */
const ENGINE_READ_OPERATIONS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

/**
 * Per-engine invalidation state for one cross-request answer read from a
 * watched set of objects: the localization success cache, and the Default
 * Organization memo ({@link memoisedDefaultOrganizationId}).
 */
interface WatchedWriteState {
  /** Advanced after each watched write settles, and on every non-`write` epoch bump. Compared, never interpreted. */
  gen: number;
  /**
   * The open transactions with a watched write, from its start: what such a one
   * reads may roll back ({@link memoHolderOf}). A unit the write opens for
   * itself is not open yet then; it ends before `gen` moves, which retires what
   * it stored.
   */
  readonly writers: WeakSet<object>;
}

/**
 * `null` records an engine whose wiring THREW partway — poisoned, never cached
 * behind, so a half-attached seam can never stand behind an entry.
 */
const localizationWriteStates = new WeakMap<object, WatchedWriteState | null>();

/** The localization cache's engine-side state ({@link watchedWriteState}, {@link LOCALIZATION_CACHE_WATCHED_OBJECTS}). */
function localizationWriteState(ql: object): WatchedWriteState | undefined {
  return watchedWriteState(ql, localizationWriteStates, LOCALIZATION_CACHE_WATCHED_OBJECTS);
}

/**
 * Fetch — and on first sight of an engine, wire — the engine-side
 * invalidation state one cross-request answer keeps in `states`: a middleware
 * that bumps the generation after every write to `watched` settles (on a throw
 * too: a partial write is a write), and an epoch subscription that bumps it on
 * every non-`write` reason. Returns `undefined` for a `ql` without both seams,
 * and for one whose wiring threw.
 *
 * Registered without an `object` filter on purpose: an object-keyed
 * registration is what `hasObjectMiddleware` counts, and the analytics
 * native-SQL strategy declines an object that has one — this observer must not
 * change which strategy serves a watched object.
 *
 * ⚠️ What it cannot see, stated exactly: the engine snapshots its middleware
 * list when a write starts, so a write that STARTED before this registration
 * never passes it. Registration happens in the first call that names the
 * engine, before that call reads its generation, so every write that starts
 * after any entry's reading is observed; a pre-registration write still in
 * flight was invisible to the epoch reading this replaced as well (it had
 * already bumped). The TTL bounds it.
 *
 * The localization cache calls this only with a non-zero TTL in hand: with
 * that cache OFF it leaves no footprint on the engine, so `0` stays a real path.
 */
function watchedWriteState(
  ql: object,
  states: WeakMap<object, WatchedWriteState | null>,
  watched: ReadonlySet<string>,
): WatchedWriteState | undefined {
  const existing = states.get(ql);
  if (existing !== undefined) return existing ?? undefined;
  const register = (ql as { registerMiddleware?: unknown }).registerMiddleware;
  const epoch = (ql as { writeEpoch?: { subscribe?: unknown } }).writeEpoch;
  if (readWriteEpoch(ql) === undefined || typeof register !== 'function' || typeof epoch?.subscribe !== 'function') {
    // Not memoized: probing is cheap and a double's shape is static anyway.
    return undefined;
  }
  const state: WatchedWriteState = { gen: 0, writers: new WeakSet() };
  const wrote = (): void => {
    const transaction = openTransactionOf(ql);
    if (isWeakKey(transaction)) state.writers.add(transaction);
  };
  const moved = (): void => {
    state.gen += 1;
    wrote();
  };
  // What the transaction open now wrote before this was wired is not known.
  moved();
  try {
    (register as (
      fn: (ctx: { object?: unknown; operation?: unknown }, next: () => Promise<void>) => Promise<void>,
    ) => void).call(ql, async (ctx, next) => {
      const operation = ctx?.operation;
      if (
        typeof ctx?.object !== 'string'
        || !watched.has(ctx.object)
        || (typeof operation === 'string' && ENGINE_READ_OPERATIONS.has(operation))
      ) {
        return next();
      }
      // Before the write too: what it triggers inside the transaction reads its row.
      wrote();
      try {
        await next();
      } finally {
        moved();
      }
    });
    // A local `write` bump is the middleware's to judge, with object precision;
    // every other reason carries no object, and its only correct reading is
    // "retire everything". Never disposed, like the settings subscription: one
    // integer per engine, and the engine outlives this module's interest in it.
    (epoch.subscribe as (listener: (epoch: number, reason: string) => void) => unknown).call(
      epoch,
      (_epoch, reason) => {
        if (reason !== 'write') moved();
      },
    );
  } catch {
    states.set(ql, null);
    return undefined;
  }
  states.set(ql, state);
  return state;
}

/**
 * The engine's current write epoch, or `undefined` when this `ql` carries no
 * such seam. Mirrors `isWriteEpochLike` from `@objectstack/objectql` rather
 * than importing it — see point 2 of the docblock above for why the import is
 * not available in this direction.
 *
 * ⚠️ The whole surface is checked, not just `current`. A bare
 * `{ current: number }` on some unrelated double would otherwise read as a live
 * invalidation seam and license caching against a counter that nothing ever
 * bumps — precisely the state this guard exists to keep unreachable.
 *
 * Exported for the request's session-read carrier (`request-session-read.ts`),
 * which reads the same seam and must not grow a second check of it.
 */
export function readWriteEpoch(ql: unknown): number | undefined {
  if (!ql || typeof ql !== 'object') return undefined;
  const epoch = (ql as { writeEpoch?: unknown }).writeEpoch;
  if (!epoch || typeof epoch !== 'object') return undefined;
  const seam = epoch as { current?: unknown; bump?: unknown; subscribe?: unknown };
  if (
    typeof seam.current !== 'number' ||
    typeof seam.bump !== 'function' ||
    typeof seam.subscribe !== 'function'
  ) {
    return undefined;
  }
  return seam.current;
}

/** Per-settings-occupant invalidation state for the localization bucket. */
interface LocalizationSettingsState {
  /** Advanced by the occupant's change seam. Compared, never interpreted. */
  gen: number;
}

const localizationSettingsStates = new WeakMap<object, LocalizationSettingsState>();

/**
 * The state every call that passes NO settings occupant shares. A distinct
 * object rather than `undefined` so entry validity stays one identity
 * comparison: an answer resolved through a settings service must not be served
 * to a call made without one, or through a different one.
 */
const localizationNoSettingsState: LocalizationSettingsState = { gen: 0 };

/**
 * Fetch — and, on first sight of an occupant, subscribe to — the invalidation
 * state for one settings service.
 *
 * #11633 §2.3: the change event is `{ namespace, key, scope, action, at }` with
 * **no tenant discriminator**, so a handler cannot know whose entry to drop and
 * the whole `localization` bucket has to go. A generation counter IS that drop,
 * in O(1), without walking a Map from inside a change handler.
 *
 * The subscription is deliberately never disposed: it holds one integer per
 * occupant, the occupant outlives this module's interest in it, and a disposer
 * would need a shutdown hook a pure resolver does not have. `subscribe` is
 * feature-detected — an occupant without the seam still gets the epoch backstop
 * and the TTL, it just loses the precise trigger.
 */
function localizationSettingsState(settings: unknown): LocalizationSettingsState {
  if (!settings || typeof settings !== 'object') return localizationNoSettingsState;
  const existing = localizationSettingsStates.get(settings as object);
  if (existing) return existing;
  const state: LocalizationSettingsState = { gen: 0 };
  localizationSettingsStates.set(settings as object, state);
  const subscribe = (settings as { subscribe?: unknown }).subscribe;
  if (typeof subscribe === 'function') {
    try {
      (subscribe as (ns: string, handler: () => void) => unknown).call(
        settings,
        'localization',
        () => {
          state.gen += 1;
        },
      );
    } catch {
      // An occupant whose seam refuses leaves the epoch backstop and the TTL.
    }
  }
  return state;
}

/**
 * One entry per `ql` → `organizationId|userId`. ONE table, two lifecycles — the two
 * docblocks above are why they must not collapse into a single rule:
 *
 *   `failure` — #10221/#11877. TTL only; no invalidation ever retires it.
 *   `success` — #11966 / #11633 leg C. Retired by the settings seam, by a
 *               watched-object write or a non-`write` epoch bump
 *               ({@link localizationWriteState}), or by the TTL — whichever
 *               comes first.
 */
interface LocalizationCacheEntry {
  value: LocalizationResult;
  expiresAt: number;
  kind: 'failure' | 'success';
  /** `success` only: the engine-side invalidation state this value was read under. */
  writes?: WatchedWriteState;
  /** `success` only: that state's generation at read time. */
  writesGen?: number;
  /** `success` only: the settings occupant this value was read through. */
  settings?: LocalizationSettingsState;
  /** `success` only: that occupant's generation at read time. */
  settingsGen?: number;
}

const localizationCache = new WeakMap<object, Map<string, LocalizationCacheEntry>>();

/**
 * The invalidation half of "is this entry still the answer?" — the caller
 * checks `expiresAt` separately, because the TTL applies to both kinds and
 * these rules apply to one.
 */
function localizationEntryIsLive(
  entry: LocalizationCacheEntry,
  writes: WatchedWriteState | undefined,
  settings: LocalizationSettingsState,
): boolean {
  if (entry.kind === 'failure') return true;
  return writes !== undefined
    && entry.writes === writes
    && entry.writesGen === writes.gen
    && entry.settings === settings
    && entry.settingsGen === settings.gen;
}

function putLocalizationEntry(ql: object, key: string, entry: LocalizationCacheEntry): void {
  const bucket = localizationCache.get(ql) ?? new Map<string, LocalizationCacheEntry>();
  bucket.set(key, entry);
  localizationCache.set(ql, bucket);
}

/**
 * Resolve workspace localization defaults (reference `timezone` / `locale` /
 * `currency`). Canonical path is the `localization` SettingsManifest (cascade:
 * platform default → global → tenant); falls back to direct tenant-scoped
 * `sys_setting` rows of the caller's organization only (ADR-0131 D8 — see
 * {@link localizationFallbackReach}), then the built-ins `UTC` / `en-US`.
 * Never throws. An answer whose `en-US` nobody chose is marked so for the
 * assembly of a request's context (`workspace-locale.ts`, #47175); this
 * function's own answer stays the placeholder.
 *
 * The DIRECT `sys_setting` read failing outright (backend fault — table
 * missing, connection refused, etc.) is memoized for
 * {@link LOCALIZATION_FAILURE_CACHE_TTL_MS} per `(ql, organizationId, userId)`, or
 * for the transaction it failed in, so
 * the failing query — and the driver's log line for it — does not repeat
 * every request (#10221). A settings-service refusal is not a backend fault
 * and never populates that memo (#11877). Such an answer carries
 * `readFailed: true`, fresh and memoized alike, so a caller can tell "the read
 * failed" from "the read found no default" (#27257). So does an answer whose
 * `sys_organization` probe failed and so read no row (#27733); that one is
 * cached in neither memo, since it holds no value to keep.
 *
 * A SUCCESSFUL read is cached too, since #11966 (leg C of #11633) — but only
 * when the engine carries the write-epoch and middleware seams, and only until
 * the first of: a `localization` settings change, a write to a table the
 * answer is read from (#10757 leg 5 — {@link LOCALIZATION_CACHE_WATCHED_OBJECTS}),
 * a non-`write` epoch bump, or `OS_LOCALIZATION_CACHE_TTL_MS`. Both invalidations are synchronous and
 * in-process, which is what lets the success cache exist at all: the
 * dogfood analytics-bucketing test writes a new org timezone and reads it back
 * on the very next request, and it is kept unweakened as this leg's acceptance
 * criterion. See the leg-C docblock above for the full contract, including why
 * a `ql` with no seam declines to cache rather than falling back to the TTL.
 */
export async function resolveLocalizationContext(input: ResolveLocalizationInput): Promise<LocalizationResult> {
  const { ql, settings, organizationId, userId } = input;
  const cacheKey = `${organizationId ?? ''}|${userId ?? ''}`;
  const cacheable = Boolean(ql) && typeof ql === 'object';

  // ⭐ Both invalidation readings are taken BEFORE the resolve, and it is these
  // pre-read values that get stored with the answer. A write landing WHILE this
  // read is in flight therefore moves a generation past what the entry
  // records, so the entry is already dead when it is written — the safe
  // direction. Reading them afterwards would stamp a pre-write value with a
  // post-write generation and make that staleness permanent: the
  // clear-then-repopulate-from-a-stale-read failure #11633 §7 pin 2 names.
  const ttlMs = localizationSuccessCacheTtlMs();
  const writes = cacheable && ttlMs > 0 ? localizationWriteState(ql) : undefined;
  const writesGen = writes?.gen;
  const settingsState = localizationSettingsState(settings);
  const transaction = openTransactionOf(ql);
  const holder = memoHolderOf(ql, transaction, writes);

  if (cacheable) {
    for (const memo of new Set([holder, failureHolderOf(ql, transaction)])) {
      const hit = localizationCache.get(memo)?.get(cacheKey);
      if (hit && hit.expiresAt > Date.now() && localizationEntryIsLive(hit, writes, settingsState)) {
        return hit.value;
      }
    }
  }

  // [#42463] A miss while the same resolution is on the wire under the same
  // stamps joins it, so a burst of requests after the success entry lapsed
  // pays one settings read between them. Only where a success could be
  // cached: with the TTL at `0`, or on a `ql` without the write seams, every
  // call still resolves on its own (the byte-identical uncached path). A caller
  // inside a transaction does too ({@link openTransactionOf}).
  if (!cacheable || writes === undefined || ttlMs <= 0 || transaction !== undefined) {
    return resolveAndStoreLocalization(input, holder, transaction, cacheKey, ttlMs, writes, writesGen, settingsState);
  }
  const flights = localizationFlights.get(ql) ?? new Map<string, LocalizationFlight>();
  localizationFlights.set(ql, flights);
  const settingsGen = settingsState.gen;
  const inFlight = flights.get(cacheKey);
  if (
    inFlight
    && inFlight.writes === writes
    && inFlight.writesGen === writesGen
    && inFlight.settings === settingsState
    && inFlight.settingsGen === settingsGen
  ) {
    return inFlight.promise;
  }
  const flight: LocalizationFlight = {
    promise: resolveAndStoreLocalization(input, ql, undefined, cacheKey, ttlMs, writes, writesGen, settingsState),
    writes,
    writesGen,
    settings: settingsState,
    settingsGen,
  };
  flights.set(cacheKey, flight);
  try {
    return await flight.promise;
  } finally {
    if (flights.get(cacheKey) === flight) flights.delete(cacheKey);
  }
}

/**
 * [#42463] The localization resolution in flight per `ql` → `organizationId|userId`,
 * with the invalidation stamps it was started under — the stamps a success
 * entry it stores would carry, read BEFORE the resolve. A caller joins it only
 * when it would stamp the same values itself, so it receives what a cache hit
 * one moment later would serve; a `localization` settings change, a watched
 * write or a non-`write` epoch bump between the two moves a stamp, and that
 * caller resolves anew.
 */
interface LocalizationFlight {
  promise: Promise<LocalizationResult>;
  writes: WatchedWriteState;
  writesGen: number | undefined;
  settings: LocalizationSettingsState;
  settingsGen: number;
}

const localizationFlights = new WeakMap<object, Map<string, LocalizationFlight>>();

/**
 * The miss path of {@link resolveLocalizationContext}: resolve, then record the
 * answer under `holder` ({@link memoHolderOf}). `transaction` is the one open
 * when the caller asked.
 */
async function resolveAndStoreLocalization(
  input: ResolveLocalizationInput,
  holder: any,
  transaction: unknown,
  cacheKey: string,
  ttlMs: number,
  writes: WatchedWriteState | undefined,
  writesGen: number | undefined,
  settingsState: LocalizationSettingsState,
): Promise<LocalizationResult> {
  const cacheable = input.ql !== null && typeof input.ql === 'object';
  const { value: read, backendFailed, probeFailed, settingsFailed } = await resolveLocalizationContextUncached(input);
  // [#27257] The kind travels ON the answer, and the memo stores that same
  // answer, so a hit inside the failure TTL still says the read failed.
  const value: LocalizationResult = backendFailed || probeFailed ? { ...read, readFailed: true } : read;
  if (!cacheable) return value;

  if (probeFailed) {
    // [#27733] No read ran, so there is no value to memoise: the next request
    // asks again. Only the entry this answer superseded is dropped (no LIVE
    // one was found above), so no earlier answer outlives it either.
    localizationCache.get(holder)?.delete(cacheKey);
    return value;
  }

  if (backendFailed) {
    putLocalizationEntry(failureHolderOf(input.ql, transaction), cacheKey, {
      value,
      expiresAt: Date.now() + LOCALIZATION_FAILURE_CACHE_TTL_MS,
      kind: 'failure',
    });
    return value;
  }

  if (writes !== undefined && ttlMs > 0) {
    // A settings read that failed left the built-in answer, or the fallback's.
    // Inside a transaction the fault may be the transaction's own.
    putLocalizationEntry(settingsFailed ? failureHolderOf(input.ql, transaction) : holder, cacheKey, {
      value,
      expiresAt: Date.now() + ttlMs,
      kind: 'success',
      writes,
      writesGen,
      settings: settingsState,
      settingsGen: settingsState.gen,
    });
  } else {
    // Nothing to store — but the entry this read just superseded must not be
    // left behind either. (Reaching here means no LIVE entry was found above,
    // so this only ever drops a dead one.)
    localizationCache.get(holder)?.delete(cacheKey);
  }
  return value;
}

/**
 * [#44419] What an answer is remembered under. A transaction that wrote a row
 * the answer comes from reads its own copy, which a rollback takes back with no
 * event, so its answers are kept under its handle and end with it; it takes
 * none of `ql`'s either, which another caller read without that write. Every
 * other transaction shares the memo with a caller outside: a system write runs
 * in a transaction of its own, and would otherwise read the settings once each.
 * Where the database gives a transaction a snapshot (MySQL's default, SQLite),
 * one opened before a write committed can still put the older answer there, for
 * the memo's lifetime, as it could before. A handle that cannot be a key
 * remembers nothing.
 *
 * A read that FAILED inside a transaction, the settings service's or the direct
 * one, is kept under the transaction whether it wrote or not
 * ({@link failureHolderOf}): the database may refuse every read of that
 * transaction, and answers the next caller.
 */
function memoHolderOf(ql: object, transaction: unknown, writes: WatchedWriteState | undefined): object {
  if (transaction === undefined) return ql;
  if (!isWeakKey(transaction)) return {};
  return writes === undefined || writes.writers.has(transaction) ? transaction : ql;
}

/** What a failed read is remembered under: the open transaction, else `ql`. See {@link memoHolderOf}. */
function failureHolderOf(ql: object, transaction: unknown): object {
  if (transaction === undefined) return ql;
  return isWeakKey(transaction) ? transaction : {};
}

/**
 * [ADR-0131 D8/D9] Which `sys_setting` tenant rows the direct localization
 * fallback in {@link resolveLocalizationContextUncached} may draw on — the
 * reach `SettingsService` reads the same rows with, so the fallback can never
 * answer what the service it stands in for would refuse. The rule is core
 * security's one definition ({@link resolveOrganizationReach}); this fallback
 * supplies its own facts:
 *
 *  - the wall: the REQUESTED posture ({@link resolveTenancyPosture}), as the
 *    platform-standing anchor in this file reads it — a deployment that asked
 *    for a wall stays walled here even while running degraded, and the
 *    posture costs no query;
 *  - the organization a caller that names none acts in: D9's predicate
 *    ({@link resolveGuestOrganization}) under that same posture.
 *
 * A failed derivation reads nothing (`unowned`): no organization's row is read
 * on a guess, and the built-in defaults answer. When it failed because the
 * store did (`AuthzStoreUnavailableError` from the `sys_organization` probe),
 * `probeFailed` says so, and the answer carries `readFailed` (#27733); any
 * other throw (an unreadable posture) is not transient and says nothing more.
 * This fallback is reached only
 * when the settings service is absent or has just failed, so it takes no
 * inputs that service would supply.
 *
 * ⛔ Kept by design, not drift: the requested posture where the service reads
 * the one in force, and a failed derivation degraded where the service
 * propagates it — both make this fallback the stricter reader.
 */
async function localizationFallbackReach(
  ql: any,
  organizationId: string | undefined,
): Promise<{ reach: OrganizationReach; probeFailed: boolean }> {
  try {
    const reach = await resolveOrganizationReach({
      callerOrganizationId: organizationId,
      wallStands: () => postureEnforcesWall(resolveTenancyPosture()),
      deriveOrganization: () => resolveGuestOrganization(ql, resolveTenancyPosture()),
    });
    return { reach, probeFailed: false };
  } catch (err) {
    // The organization could not be derived: no organization's row is read on
    // a guess. Not the direct read's own backend fault, so it does not
    // populate the failure memo (#10221); a store fault is still a read that
    // learned nothing (#27733).
    return { reach: UNOWNED_ORGANIZATION_REACH, probeFailed: isAuthzStoreUnavailableError(err) };
  }
}

async function resolveLocalizationContextUncached(
  input: ResolveLocalizationInput,
): Promise<{ value: LocalizationResult; backendFailed: boolean; probeFailed: boolean; settingsFailed: boolean }> {
  const { ql, settings, organizationId, userId } = input;
  // ONLY the direct `sys_setting` read below sets this. The settings-service
  // legs deliberately do not — see the cache doc above (#11877).
  let backendFailed = false;
  // A settings read threw. It decides only what the answer is remembered under
  // inside a transaction ({@link failureHolderOf}).
  let settingsFailed = false;
  // [#47175] The settings read failed for another reason than a setting nobody
  // registered: a language somebody set may exist, so none is called unset.
  let localeUnreadable = false;
  const refused = (err: unknown): undefined => {
    settingsFailed = true;
    localeUnreadable ||= !isUnregisteredSetting(err);
    return undefined;
  };
  try {
    if (settings && typeof settings.get === 'function') {
      // The settings service's own scope still spells the organization
      // `tenantId`; that rename is its own surface, not this input's.
      const sctx = { tenantId: organizationId, userId } as any;
      // [#10826] ONE grouped namespace read instead of three: `getMany`
      // resolves all three keys over at most two `loadRows` calls (queries
      // 16–18 of 24 on the measured rig collapse to one). Same per-key
      // answers by the service's own equivalence contract. Feature-detected:
      // an older service without `getMany` keeps the three parallel `get`s
      // (still 1 leg — this is a query-count fix, per the card's calibration).
      // A thrown `getMany` lands in the same place a thrown `get` did — the
      // direct `$in` fallback below, which reads the exact same three keys.
      // Neither populates the failure memo: a settings refusal is not the
      // backend fault that memo is for (#11877; see the cache doc above).
      //
      // [#11222 item 4] ONE non-equivalence, inherent to batching and recorded
      // here because it is this CALLER's degradation, not the service's:
      // `getMany` validates every requested key up front and throws for the
      // WHOLE call, so a host that registered a PARTIAL `localization`
      // manifest (missing any of the three keys) loses all three at once,
      // where the per-key path would still have resolved the declared ones.
      // The `$in` fallback below then answers from tenant-scoped rows only —
      // it has no `global` scope layer and no `OS_LOCALIZATION_*` env
      // override. Degradation, never a wrong answer, and unreachable against
      // the in-repo `localizationSettingsManifest`, which declares all three.
      // The all-or-nothing rule itself is `SettingsService.getMany`'s own
      // contract and is documented there, not here.
      let tzRes: any; let localeRes: any; let currencyRes: any;
      if (typeof settings.getMany === 'function') {
        try {
          const many = await settings.getMany('localization', ['timezone', 'locale', 'currency'], sctx);
          tzRes = many.timezone;
          localeRes = many.locale;
          currencyRes = many.currency;
        } catch (err) {
          // Settings refusal → fall through to the direct `$in` read below.
          // Not a backend fault, so it does not populate the memo (#11877).
          refused(err);
        }
      } else {
        // Same rule as the batched arm above: a refused key falls through to
        // the direct `$in` read and does not populate the memo (#11877).
        [tzRes, localeRes, currencyRes] = await Promise.all([
          settings.get('localization', 'timezone', sctx).catch(refused),
          settings.get('localization', 'locale', sctx).catch(refused),
          settings.get('localization', 'currency', sctx).catch(refused),
        ]);
      }
      const tz = coerceTimeZone(tzRes?.value);
      const locale = coerceLocale(localeRes?.value);
      const currency = coerceCurrency(currencyRes?.value);
      if (tz || locale || currency) {
        const value: LocalizationResult = { timezone: tz ?? 'UTC', locale: locale ?? 'en-US', currency };
        if (!localeUnreadable && (!locale || localeRes?.source === 'default')) markLocaleUnset(value, ql);
        return { value, backendFailed: false, probeFailed: false, settingsFailed };
      }
    }
  } catch (err) {
    // Settings service unavailable → direct read. Still not a backend fault,
    // so it does not populate the memo either (#11877).
    refused(err);
  }
  // [ADR-0131 D8] The organization this read may draw on — the reach the
  // settings service itself reads with (#25226): never another organization's
  // row, and a row with no organization only where no organization can exist.
  const { reach, probeFailed } = await localizationFallbackReach(ql, organizationId);
  // One read for all three keys instead of a query per key (`$in` on `key`).
  // Inlined (rather than the shared `tryFind`) so a genuine backend fault —
  // as opposed to a legitimate empty result — is visible to the caller above,
  // which is the signal the failure-only cache keys off. `ql` is already
  // typed `any` (its shape varies by caller — REST's engine, a test double,
  // …), so the options literal below needs no `as any` of its own (#4918
  // query-options-erasure guard: that cast is a distinct, counted erasure
  // site, not implied by an already-`any` receiver).
  let rows: any[] = [];
  const organization_id = organizationReachRowOwner(reach);
  if (organization_id !== undefined && ql && typeof ql.find === 'function') {
    try {
      let result = await ql.find('sys_setting', {
        where: {
          namespace: 'localization',
          key: { $in: ['timezone', 'locale', 'currency'] },
          scope: 'tenant',
          organization_id,
        },
        limit: 10,
        context: { isSystem: true },
      });
      if (result && (result as any).value) result = (result as any).value;
      // The organization is compared HERE too, not trusted to the filter —
      // the settings service's own rule (`preferredRow`).
      rows = (Array.isArray(result) ? result : []).filter((r) => organizationReachAdmits(reach, r?.organization_id));
    } catch {
      // THE backend fault the failure memo exists for (#10221).
      backendFailed = true;
    }
  }
  const valueOf = (k: string) => rows.find((r) => r.key === k)?.value;
  const locale = coerceLocale(valueOf('locale'));
  const value: LocalizationResult = {
    timezone: coerceTimeZone(valueOf('timezone')) ?? 'UTC',
    locale: locale ?? 'en-US',
    currency: coerceCurrency(valueOf('currency')),
  };
  if (!locale && !localeUnreadable && !backendFailed && !probeFailed) markLocaleUnset(value, ql);
  return {
    value,
    backendFailed,
    probeFailed,
    settingsFailed,
  };
}
