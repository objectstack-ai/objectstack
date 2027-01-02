// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { Auth, BetterAuthOptions } from 'better-auth';
import type { JSONWebKeySet } from 'jose';
import type { SCIMIdentityState, SCIMTransactionContext } from '@better-auth/scim';
// better-auth value imports (betterAuth + plugins) are deferred via dynamic
// import() in getOrCreateAuth() / buildPluginList() so that disabled plugins
// never get loaded into the process. See Stage 2F (RSS investigation).
import type {
  AuthConfig,
  EmailAndPasswordConfig,
  AuthPluginConfig,
} from '@objectstack/spec/system';
import {
  SystemObjectName,
  audiencePermitsSelfRegistration,
  platformLocaleTagOf,
  preferredLocaleFromHeader,
} from '@objectstack/spec/system';
import {
  assertAudienceConfig,
  isHumanUserRow,
  resolveAudience,
  resolveEmailVerificationRequirement,
  type ResolvedAudience,
  type VerificationDeclarant,
} from './audience-posture.js';
import {
  type LinkingAuthContext,
} from './implicit-account-linking.js';
import { providerDisplayName, SOCIAL_PROVIDER_NAMES } from './provider-display-name.js';
import { IdpLocaleSync, type IdpLocaleClaim } from './idp-locale-claim.js';
import type { IDataEngine, PublicOriginService } from '@objectstack/core';
import {
  API_KEY_DEFAULT_EXPIRY_DAYS,
  API_KEY_INACTIVITY_DAYS,
  API_KEY_MAX_EXPIRY_DAYS,
  accountScopeAuthGate,
  // [#25083] Is this process a cloud-managed (hosted) environment? The ONE
  // accessor every managed-mode judgement here asks, and nothing else.
  isCloudManaged,
  resolveUserAuthzGrants,
  // [#31821] The client facts of an admitted MCP call, for its credential_use row.
  credentialUseClientOf,
  type CredentialUseClient,
} from '@objectstack/core';
import type { AuthGate } from '@objectstack/core';
import type { EgressGuard } from '@objectstack/core/egress';
import {
  effectiveSessionLimits,
  isMfaRequirementLevel,
  judgeSessionScopingAddress,
  readOrganizationAccessPolicy,
  type DeploymentAccessFloor,
  type MfaRequirementLevel,
  type OrganizationAccessPolicy,
} from './organization-access-policy.js';
// ADR-0069 D5 — the one reading of an address and of a range lives in an
// import-free module, so the client-address rule's trusted-network form
// (`./client-address.ts`) matches a range exactly as the allow-list gate does.
import { ipMatchesRange, ipv4ToInt, parseIpv6Literal, unreadableIpRangeEntries } from './ip-range.js';
export { ipMatchesRange, parseIpRange, unreadableIpRangeEntries, type IpRange } from './ip-range.js';

/**
 * [ADR-0069 TL;DR 6] Where `AuthManager` reads each organization's own access
 * policy, supplied by `AuthPlugin` from the settings service
 * ({@link AuthManager.setOrganizationAccessPolicySource}).
 */
export interface OrganizationAccessPolicySource {
  /** The organization's resolved `access_policy` values, `key → value`. */
  read(organizationId: string): Promise<Record<string, unknown> | undefined>;
  /** Does any organization set an `access_policy.mfa_required` level other than `off`? */
  anyOrganizationRequiresMfa(): Promise<boolean>;
  /**
   * Does the user hold a delegated administrator's permission set (one with an
   * `adminScope`, ADR-0090 D12) in the organization? `grants` are the position
   * and permission-set names the user's grants resolve there. Absent: no delegated
   * administrator is recognised.
   */
  isDelegatedAdministrator?(
    userId: string,
    organizationId: string | undefined,
    grants: {
      positions: readonly string[];
      permissions: readonly string[];
      /** [ADR-0150 D3] Which package's set each of {@link permissions} is. */
      permissionSetAddresses?: readonly { packageId: string | null; name: string }[];
    },
  ): Promise<boolean>;
}

/** How long one organization's access policy is kept before it is read again. */
export const ORG_ACCESS_POLICY_TTL_MS = 30_000;
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type {
  ApiKeyLifecyclePolicy,
  IEmailService,
  II18nService,
  ISmsService,
  PrincipalSession,
  PrincipalSessionMintOptions,
  ScreenWatermarkIdentity,
} from '@objectstack/spec/contracts';
import {
  resolveTenancyPosture,
  isMcpServerEnabled,
} from '@objectstack/types';
import { postureEnforcesWall, type TenancyPosture } from '@objectstack/spec/security';
import { MCP_OAUTH_SCOPES } from '@objectstack/spec/ai';
import type { RegisteredErrorCode, StandardErrorCode } from '@objectstack/spec/api';
import { AuthFeaturesConfigSchema, type OrganizationEditionChoice } from '@objectstack/spec/api';
import { createObjectQLAdapterFactory, withSystemReadContext } from './objectql-adapter.js';
import {
  SESSION_READ_CACHE_TTL_ENV,
  createSessionReadCache,
  resolveSessionReadCacheTtlMs,
  inCacheableSessionRead,
  type CachedSessionControlsRow,
  type SessionReadCache,
  type SessionReadEviction,
} from './session-read-cache.js';
import { cacheableSessionReadApi } from './session-read-api.js';
import { isPresentedInvitationPending } from './presented-invitation.js';
import { type ExternalDirectoryDoorDeps } from './external-directory-door.js';
import { roleChangeGrantDepsFor, type RoleChangeGrantDeps } from './role-change-granted-set.js';
import { isExternalMembershipRole } from './external-membership.js';
import { permissionSetInEffect } from './catalog-set-in-effect.js';
import { recoverInternalFieldsForSystemRead } from './internal-field-readback.js';
import {
  type AuthEventAuditSurface,
} from './auth-session-audit.js';
import {
  type BetterAuthRouteOwnership,
} from './better-auth-route-ownership.js';
import {
  mintPrincipalSession,
  type PrincipalSessionAuthContext,
} from './principal-session-mint.js';
import { isPlaceholderEmail } from './placeholder-email.js';
import { resolveScreenWatermark, type ScreenWatermarkSource } from './screen-watermark.js';
import { readTrustProxy, resolveClientAddress, type ClientAddressTrust } from './client-address.js';
import {
  type MembershipPolicy,
  type ReconcileOutcome,
} from './reconcile-membership.js';
import type { TenancyService } from './tenancy-service.js';
import { OtpSendGuard, assertOtpCooldownSeconds } from './otp-send-guard.js';
import { assertPasswordResetEndsSessions } from './password-reset-ends-sessions.js';
import { warnRetiredProvidersArray } from './retired-providers-notice.js';
import { createDirectoryDoor, type DirectoryDoor } from './directory-door.js';
import type { EnvironmentUserHostAccessor } from './environment-user-host.js';
import { assertIdentityLinkConfig, linkByIdentityProviderIds, type IdentityLinkConfig } from './identity-link.js';
import { assertNoHostSessionCache } from './host-session-cache-retired.js';
import type { CounterStore } from './rate-limit-storage.js';
import { SSO_PROVIDER_DELETE_PATH, type SsoProviderDeleteRefusal } from './sign-in-method-floor.js';
import {
  SSO_PROVIDER_REGISTER_PATH,
  SSO_PROVIDER_UPDATE_PATH,
  findSsoDomainClaim,
  providerDomains,
  settleSsoProviderDelete as settleDeletedSsoProvider,
  ssoDomainClaimedRefusal,
  ssoDomainTooLong,
  stageSsoProviderDeleteImpact,
} from './sso-provider-lifecycle.js';
import { unlinkedSignInWays } from './unlinked-sign-in.js';
import { ssoDomainEntryNotBare } from './sso-account-at-proven-domain.js';
import {
  applyUserBan,
  applyUserUnban,
  isDirectoryDeactivationBan,
  readStoredBanCause,
  SCIM_DEACTIVATED_BAN_CAUSE,
} from './user-ban-write.js';
// [#25224 cut 1] The actor and organization guards; the methods of the same
// names below hand each body the members it reads (`ActorGuardHost`).
import {
  assertActorNotHeld,
  assertAdminRevokeUserSessionIdentifiesRecord,
  assertOrganizationDeletable,
  assertRemoveMemberPermitted,
  assertRevokeSessionIdentifiesRecord,
  isPlatformAdminUserId,
  resolveActor,
  resolveMembershipRole,
  type ActorGuardHost,
} from './auth-manager-actor-guards.js';
// [#25224 cut 2] The sign-in lockout path; the methods of the same names
// below hand each body the members it reads (`SignInLockoutHost`).
import {
  admitSignInAttempt,
  auditRefusedSignIn,
  clearSignInLockout,
  findSignInAccount,
  resolveSignInAccountId,
  resolveTwoFactorAccountLockout,
  settleSignInAttempt,
  stampLastLogin,
  type PasswordSignInDoor,
  type SignInLockoutHost,
  type SignInOutcome,
  type SignInSettlement,
} from './auth-manager-sign-in-lockout.js';
// [#25224 cut 3] The password, auth-gate and session policy; the methods of
// the same names below hand each body the members it reads
// (`PasswordSessionPolicyHost`).
import {
  assertPasswordComplexity,
  assertPasswordNotReused,
  enforceConcurrentCap,
  enforceSessionControls,
  parseHashes,
  recordPasswordHistory,
  refreshMustChangeCacheIfStale,
  refreshOrgMfaCacheIfStale,
  resolveMfaGracePeriodDays,
  resolvePasswordChangeUserId,
  resolveUserAuthGates,
  stampPasswordChangedAt,
  unlockUser,
  type PasswordSessionPolicyHost,
} from './auth-manager-password-session-policy.js';
// [#25224 cut 4] The better-auth database hooks and the identity-source stamp
// they run; the methods of the same names below hand each body the members it
// reads (`DatabaseHooksHost`).
import {
  composeDatabaseHooks,
  stampIdentitySource,
  type DatabaseHooksHost,
} from './auth-manager-database-hooks.js';
// [#25224 cut 5] The email and SMS delivery; the methods of the same names
// below hand each body the members it reads (`EmailSmsDeliveryHost`).
import {
  assertPhoneOtpSendAllowed,
  deliverPhoneOtp,
  getOtpSendGuard,
  renderPhoneSmsBody,
  sendChangeEmailNotice,
  sendPasswordChangeReminder,
  sendPasswordResetNotice,
  sendPhoneInviteSms,
  storedRecipientLocale,
  type EmailSmsDeliveryHost,
} from './auth-manager-email-sms-delivery.js';
// [#25224 cut 6] The plugin assembly helpers; the methods of the same names
// below hand each body the members it reads (`PluginAssemblyHost`).
import {
  addOptionalPlugin,
  buildJwtPlugin,
  reportJwtSigningFailure,
  type PluginAssemblyHost,
} from './auth-manager-plugin-assembly.js';
// [#25224 cut 7] The database and the secret handed to better-auth; the
// methods of the same names below hand each body the members it reads
// (`DatabaseSecretHost`).
import {
  createDatabaseConfig,
  generateSecret,
  resolveAuthSecret,
  type DatabaseSecretHost,
} from './auth-manager-database-secret.js';
// [#25224 cut 8] The audience gate, the membership reconciler's assembly and
// the self-registration grant's landing; the methods of the same names below
// hand each body the members it reads (`MembershipAdmissionHost`).
import {
  landSelfRegistrationGrant,
  reportUngrantedSelfRegistrant,
  settleMembership,
  validateAudienceAdmission,
  type MembershipAdmissionHost,
} from './auth-manager-membership-admission.js';
// [#25224 cut 9] The MCP access-token verifier and its forced keyring re-read;
// the methods of the same names below hand each body the members it reads
// (`McpAccessTokenHost`).
import {
  rereadKeyringForUnknownKey,
  verifyMcpAccessToken,
  verifyMcpAccessTokenClaims,
  type McpAccessTokenHost,
} from './auth-manager-mcp-access-token.js';
// [#30918] The coarse last-use stamp a verified MCP call writes on its consent.
import { McpClientLastUseStamper, mcpClientLastUseStoreFor, issuedAtOf } from './mcp-client-last-use.js';
import { runAfterResponse } from './run-after-response.js';
import { markDirectoryProvisionedUsers } from './scim-identity-source.js';
import { endCalendarFeedsAtDirectoryDeactivation } from './calendar-feed-revocation.js';
import {
  revokeDirectoryDeactivatedApiKeys,
  scimDeactivationKeyRevocationIncompleteMessage,
} from './scim-deactivation-key-revocation.js';
import {
  directoryDeactivatedOwnerSuspensionIncompleteMessage,
  isOwnedAccountSuspensionComplete,
  suspendAccountsOfDirectoryDeactivatedOwner,
} from './service-account-owner-leaves.js';
import {
  directoryRegistrationsIncompleteMessage,
  directoryRevokedCredentialsMessage,
  endRegistrationsOfARemovedAccount,
} from './removed-account-registrations.js';
import {
  removeDirectoryDeactivatedLocalPassword,
  scimDeactivationPasswordRemovalIncompleteMessage,
  scimReactivationPasswordRemovalIncompleteMessage,
} from './scim-deactivation-password-removal.js';
// [objectstack-ai/cloud#3606, ruling A] `/oauth2/revoke` for an MCP access
// token: the answer `handleRequest` gives after the provider's, through
// `answerOAuthTokenRevocation` below.
import { answerMcpTokenRevocation, type OAuthGrantStore } from './mcp-token-revocation.js';
// [#25224 cut 10] The request routing — the seam every better-auth request
// passes through, route ownership and the endpoint path both key on; the
// methods of the same names below hand each body the members it reads
// (`RequestRoutingHost`).
import {
  betterAuthEndpointPath,
  handleRequest,
  ownsRoute,
  type RequestRoutingHost,
} from './auth-manager-request-routing.js';
// [#25224 cut 11] The WebContainer password hasher; the method of the same
// name below calls it, and hands it nothing, because it reads no member of
// this class.
import { resolvePasswordHasher } from './auth-manager-password-hasher.js';
// [#25224 cut 14] The body of `createAuthInstance`; the method of the same
// name below hands it the members it reads (`AuthInstanceHost`). The global
// after-hook (cut 12) and before-hook (cut 13) are now imported there, by the
// two arrows that moved with it.
import { createAuthInstance, type AuthInstanceHost } from './auth-manager-auth-instance.js';
import { readSamlAcsLanding, runSsoCallbackScope, type SamlLandingContext, type SsoCallbackRequest } from './sso-oidc-refusal-cause.js';
import { createEngineSsoProviderConfigReader, emailClaimOfStoredOidcConfig, type SsoProviderConfigEngine } from './register-sso-provider.js';
import { readSsoProviderSignInOptions, runWithSamlProviderScope } from './sso-sign-in-options.js';
import { readSamlAssertionPreview } from './sso-saml-standard-claims.js';
import { samlAccountKeyAttributeOf, samlAccountKeyReadingOf } from './sso-saml-account-key.js';
import {
  judgeSignOutOfIdpCapability,
  parkOidcEndSessionEndpoint,
  recordOidcSignOutSession,
  runSsoSignOut,
  samlSingleLogoutProviderId,
  SIGN_OUT_ENDPOINT_PATH,
  SIGN_OUT_OF_IDP_BODY_KEY,
  type SignOutAuthContext,
  type SsoSignOutDeps,
} from './sso-sign-out-of-idp.js';
import { trustingBodyNamedOrigins } from './sso-discovery-companion-origins.js';
import { readStoredSamlConfig, runSsoSamlRefusalCauseScope } from './sso-saml-refusal-cause.js';
import { readThirdPartyLoginProvider, runThirdPartyInitiatedLogin, type ThirdPartyLoginContext } from './sso-third-party-initiated-login.js';
import {
  chooseDirectSignInProvider,
  readSsoProviderIds,
  resolveDirectSignIn,
  runDirectSignIn,
  type DirectSignInOptions,
  type DirectSignInProvider,
  type DirectSignInProviderMiss,
  type ResolvedDirectSignIn,
} from './direct-sign-in.js';
// [#25224 cut 16] The body of `buildPluginList`; the method of the same name
// below hands it the members it reads (`PluginListHost`). The organization
// plugin's factory (cut 15) is now imported there, by the arrow that moved
// with it.
import { buildPluginList, type PluginListHost } from './auth-manager-plugin-list.js';
import { resolveTurnstileKeys } from './turnstile-sign-up.js';
import { publicBaseUrlOf } from './public-base-url.js';
import { authCanonicalOrigin } from './auth-public-origin.js';
import { publicPasswordLength } from './public-password-length.js';
import { assertTrustedAppSchemes, registeredAppSchemesOf } from './one-time-token-handoff.js';
import { assertOidcProviderEntries, type OidcProviderEntry } from './oidc-provider-entries.js';
// [#41662] Entries a plugin adds after the manager is built; the methods
// `addOidcProvider` and `getContributedOidcProviders` below hand their bodies
// the members they read, and `applyConfigPatch` keeps the contributions.
import {
  addOidcProvider,
  effectiveOidcProviders,
  newOidcContributionState,
  servedOidcContributions,
  settleOidcContributions,
  type OidcContributionState,
  type OidcProviderContribution,
} from './auth-manager-oidc-contributions.js';
import type { MintScimConnectionCredentialInput, MintedScimConnectionCredential } from './scim-connection-service.js';
import type { OrganizationBoundaryJudge } from './scim-group-projection.js';
import type { OidcAuthorizeGateAnswer, OidcAuthorizeGateRefusal } from './oauth-authorize-refusal.js';
import { SignUpOfferResolver, type SignUpOfferOption } from './sign-up-offer.js';
import { endOpenedAsAtDirectoryDeactivation } from './user-session-sweep-ends-opened-as.js';
import { runInVendorEndpointScope } from './vendor-endpoint-scope.js';

/**
 * Detect WebContainer (StackBlitz) environment.
 *
 * WebContainer reports itself as Node.js but runs inside a browser. Several
 * Node APIs are polyfilled with significant behavioural differences — most
 * notably `node:async_hooks.AsyncLocalStorage`, whose `run()` does NOT
 * propagate the store across `await` boundaries the way Node's native
 * implementation does.
 */
export function isWebContainerRuntime(): boolean {
  if (typeof globalThis === 'undefined') return false;
  const proc = (globalThis as any).process;
  return (
    Boolean(proc?.versions?.webcontainer) ||
    Boolean(proc?.env?.SHELL?.includes?.('jsh')) ||
    Boolean(proc?.env?.STACKBLITZ)
  );
}

/**
 * Synchronous AsyncLocalStorage polyfill compatible with better-auth's
 * `requestStateAsyncStorage` slot.
 *
 * Behaviour:
 * - `run(store, fn)` sets the current store synchronously before invoking
 *   `fn` and restores the previous store after `fn` (and any promise it
 *   returns) settles.
 * - `getStore()` returns the current store.
 *
 * Why a polyfill is needed in WebContainer:
 * - WebContainer's `node:async_hooks` does not propagate ALS context through
 *   `await`, so better-auth's `runWithRequestState(map, () => handler(req))`
 *   wrap loses the store as soon as the call chain awaits anything (e.g.
 *   the inner `customSession` → `getSession()` call). All endpoints that
 *   read request-state via `defineRequestState()` then throw
 *   "No request state found".
 *
 * Single-flight caveat:
 * - This polyfill is process-global, not async-context-local. In a real
 *   server it could leak state across concurrent requests. That risk is
 *   acceptable here because:
 *   1) It is only installed when WebContainer is detected (dev / preview
 *      sandboxes that handle one request at a time).
 *   2) Each request still wraps the entire handler in `runWithRequestState`
 *      with a fresh WeakMap, so the in-flight request always sees its own
 *      store as long as nothing else mutates the slot mid-flight.
 */
class WebContainerRequestStateAsyncLocalStorage<T> {
  private current: T | undefined = undefined;

  run<R>(store: T, fn: () => R): R {
    const prev = this.current;
    this.current = store;
    try {
      const result = fn() as unknown;
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        return (result as Promise<unknown>).finally(() => {
          this.current = prev;
        }) as unknown as R;
      }
      this.current = prev;
      return result as R;
    } catch (err) {
      this.current = prev;
      throw err;
    }
  }

  getStore(): T | undefined {
    return this.current;
  }
}

/**
 * Pre-populate better-auth's global `requestStateAsyncStorage` slot with the
 * synchronous polyfill when running inside WebContainer.
 *
 * Better-auth caches its AsyncLocalStorage instance on
 * `globalThis[Symbol.for('better-auth:global')].context.requestStateAsyncStorage`
 * the first time `ensureAsyncStorage()` runs (see
 * `@better-auth/core/dist/context/request-state.mjs`). By seeding that slot
 * BEFORE any better-auth code touches it, every call to
 * `runWithRequestState` / `getCurrentRequestState` — including the
 * `@better-auth/core` copy that `plugin-auth` imports directly and the copy
 * bundled with `better-auth` itself — share the same working polyfill.
 *
 * Outside WebContainer this is a no-op so production deployments keep
 * Node's native AsyncLocalStorage.
 */
function installWebContainerRequestStatePolyfill(): void {
  if (!isWebContainerRuntime()) return;
  const sym = Symbol.for('better-auth:global');
  const g = globalThis as any;
  if (!g[sym]) {
    g[sym] = { version: '0.0.0-polyfill', epoch: 0, context: {} };
  }
  if (!g[sym].context) g[sym].context = {};
  if (!g[sym].context.requestStateAsyncStorage) {
    g[sym].context.requestStateAsyncStorage = new WebContainerRequestStateAsyncLocalStorage();
    console.warn(
      '[AuthManager] WebContainer detected: installed synchronous request-state polyfill ' +
        '(node:async_hooks AsyncLocalStorage does not propagate context across await in WebContainer).',
    );
  }
}

/**
 * [#7724] Carries better-auth's own error `Response` out through the engine
 * transaction that must roll back because of it.
 *
 * better-auth's HTTP entrypoint CATCHES every fault and RETURNS a `Response` —
 * it does not throw. A `try`/`catch`-shaped unit of work therefore sees a clean
 * return on the exact path it exists to undo, commits, and the partial writes
 * land anyway. So the failure signal has to be re-raised from the response
 * status, and the response itself has to survive the throw that rolls the
 * transaction back — that is the whole job of this class. It never escapes
 * `runSubjectErasureAtomically`, which unwraps it back into the response the
 * client was always going to get.
 */
class SubjectErasureRollback extends Error {
  constructor(readonly response: Response) {
    super(`subject-erasure unit of work rolled back (HTTP ${response.status})`);
    this.name = 'SubjectErasureRollback';
  }
}

export function readBooleanEnv(name: string, legacyName?: string): boolean | undefined {
  const env = (globalThis as any)?.process?.env as Record<string, string | undefined> | undefined;
  const raw = env?.[name] ?? (legacyName ? env?.[legacyName] : undefined);
  if (raw == null) return undefined;
  const normalized = String(raw).trim().toLowerCase();
  return !['0', 'false', 'off', 'no'].includes(normalized);
}

export function readDisableSignUpEnv(): boolean | undefined {
  const signupEnabled = readBooleanEnv('OS_AUTH_SIGNUP_ENABLED');
  if (signupEnabled != null) return !signupEnabled;
  return readBooleanEnv('OS_DISABLE_SIGNUP');
}

/**
 * SSO-only ("enforced") login mode from the deployment env. Self-host ops set
 * `OS_AUTH_SSO_ONLY=true` to lock the team to the configured IdP (parity with
 * the `OS_DISABLE_SIGNUP` self-host knob). The cloud runtime drives the same
 * behaviour per-env via the `ssoOnlyMode` config field instead.
 */
function readSsoOnlyEnv(): boolean | undefined {
  return readBooleanEnv('OS_AUTH_SSO_ONLY');
}

/**
 * [#16384] The auth plugin's shipped `basePath` default — the ONE place this
 * literal is written. Before this card it existed independently at four
 * sites: this file's own `configuredBasePath()` fallback below, plus three in
 * `auth-plugin.ts` (the constructor default and two later re-derivations of
 * "what if the caller cleared `basePath`?"). A future edit to one could drift
 * from the other three silently — `configuredBasePath()`'s own fallback is
 * unfalsifiable by construction on the live path (`AuthPlugin` always supplies
 * `basePath`, per its constructor default below), so no runtime test could
 * have caught that drift. Every one of the four readers now evaluates BYTE
 * IDENTICALLY to before this constant existed — see `configuredBasePath()`'s
 * docblock for the normalisation chain this does NOT touch.
 */
export const DEFAULT_AUTH_BASE_PATH = '/api/v1/auth';

/**
 * Whether this runtime serves the HTTP MCP surface (`/api/v1/mcp`).
 * Delegates to the platform-wide decision point (`isMcpServerEnabled` in
 * `@objectstack/types`): default ON, explicit `false` opts out — so the
 * OAuth/DCR follow-defaults below track the surface they exist to serve.
 */
export function readMcpServerEnabledEnv(): boolean {
  return isMcpServerEnabled();
}

/**
 * SINGLE decision point for "is the embedded OAuth/OIDC authorization server
 * on?" — shared by `buildPluginList()`, the `/auth/config` features block and
 * the discovery-route mounting in `auth-plugin.ts`, so the wired plugin, the
 * advertised feature flag and the `.well-known` documents can never disagree.
 *
 * Resolution order: `OS_OIDC_PROVIDER_ENABLED` env (operator override, wins)
 * → config file → **on when the MCP server surface is enabled** (#2698: the
 * MCP endpoint's human-client track is OAuth 2.1 and every deployment is its
 * own authorization server, so enabling MCP without an AS would strand every
 * OAuth-capable client on admin-minted API keys).
 */
export function resolveOidcProviderEnabled(pluginConfig?: Partial<AuthPluginConfig>): boolean {
  return readBooleanEnv('OS_OIDC_PROVIDER_ENABLED') ?? pluginConfig?.oidcProvider ?? readMcpServerEnabledEnv();
}

/**
 * Whether RFC 7591 Dynamic Client Registration is allowed on the embedded
 * authorization server. `OS_OIDC_DCR_ENABLED` env wins, then the config
 * field, then it FOLLOWS the MCP surface: DCR is what lets a generic MCP
 * client self-register against any deployment (no central client registry
 * exists), so it defaults on exactly when MCP is on.
 */
export function resolveDcrEnabled(pluginConfig?: Partial<AuthPluginConfig>): boolean {
  return (
    readBooleanEnv('OS_OIDC_DCR_ENABLED') ??
    pluginConfig?.dynamicClientRegistration ??
    readMcpServerEnabledEnv()
  );
}

/**
 * SINGLE decision point for "is the SCIM provisioning surface effective?" —
 * shared by `buildPluginList()`, the `/auth/config` features block and
 * {@link assertScimAdminCoherence}, so the wired plugin, the advertised
 * feature flag and the conflict refusal can never disagree.
 *
 * Resolution order (#13439, maintainer ruling 2026-08-31): an EXPLICIT
 * `plugins.scim` wins over `OS_SCIM_ENABLED`; the env var decides only where
 * the config leaves the key unset (absent everywhere ⇒ off).
 */
export function resolveScimEnabled(pluginConfig?: Partial<AuthPluginConfig>): boolean {
  return pluginConfig?.scim ?? readBooleanEnv('OS_SCIM_ENABLED') ?? false;
}

/**
 * [#30201] SINGLE decision point for "can a user enroll a second factor
 * here?" — whether better-auth's `twoFactor` plugin is wired, whose
 * `/two-factor/*` endpoints are the only enrollment path. Shared by
 * `buildPluginList()` (what is wired), the `/auth/config` features block (what
 * is advertised), the per-user MFA gate (ADR-0069 D3 holds a user only while
 * they can enroll) and the `sys_organization.require_mfa` write guard
 * (`organization-mfa-enrollment-guard.ts`), so the four can never disagree.
 *
 * Resolution order: `OS_AUTH_TWO_FACTOR` env (operator override, wins) →
 * config (`plugins.twoFactor`, which the `auth.mfa_required` setting turns on
 * together with the requirement) → off.
 */
export function resolveTwoFactorEnabled(pluginConfig?: Partial<AuthPluginConfig>): boolean {
  return readBooleanEnv('OS_AUTH_TWO_FACTOR') ?? pluginConfig?.twoFactor ?? false;
}

/**
 * Entry validation (#13816, maintainer ruling 2026-09-01) — REFUSES the one
 * incoherent corner of the `admin` tri-state at the point the config enters
 * the manager (constructor, `applyConfigPatch`, and `buildPluginList()` for
 * env vars read after boot), loudly, with the remedy in the message.
 *
 * SCIM's `active:false` deprovisioning path runs through the better-auth
 * `admin` plugin (ban/unban — ADR-0134), so a SCIM-enabled deployment cannot
 * have the admin plugin declined: effective SCIM with an explicit
 * `plugins.admin: false` is a contradiction. Previously the resolution
 * honoured the explicit `false` and mounted SCIM anyway — deprovisioning
 * broke silently. Absent `admin` is untouched: effective SCIM still forces
 * the admin plugin on (`admin: pluginConfig.admin ?? scimEffective`).
 * Whether SCIM's admin dependency can instead be narrowed to the actions it
 * actually needs is #14150's measurement (Shape 1); this refusal is the
 * honest floor pending that reading.
 */
export function assertScimAdminCoherence(pluginConfig?: Partial<AuthPluginConfig>): void {
  if (pluginConfig?.admin === false && resolveScimEnabled(pluginConfig)) {
    throw new Error(
      '[auth] conflicting auth plugin configuration: SCIM provisioning is effective ' +
      '(plugins.scim, or OS_SCIM_ENABLED where the config leaves it unset) while plugins.admin ' +
      "is explicitly false. SCIM's active:false deprovisioning path runs through the better-auth " +
      'admin plugin (ban/unban — ADR-0134), so a SCIM-enabled deployment cannot decline the admin ' +
      'surface. Either accept the admin plugin (remove plugins.admin: false, or set it true), or ' +
      'disable SCIM (plugins.scim: false — which also declines the admin plugin it would force on). ' +
      'Refused loudly at construction instead of silently mounting SCIM without its deprovisioning ' +
      'path.',
    );
  }
}


/**
 * Is this host LITERAL a loopback, RFC 1918 private, RFC 4193 unique-local or
 * link-local address? The ruled allow-list, and nothing wider:
 *
 *   IPv4  127.0.0.0/8 (loopback) · 10.0.0.0/8 · 172.16.0.0/12 · 192.168.0.0/16
 *         169.254.0.0/16 (link-local)
 *   IPv6  ::1 (loopback) · fc00::/7 (unique-local) · fe80::/10 (link-local)
 *
 * Boundaries that decide the verdict, each pinned in
 * `auth-manager.mcp-oauth.test.ts`: `172.15.x` and `172.32.x` sit OUTSIDE
 * RFC 1918 and are refused; `fec0::/10` site-local was deprecated by RFC 3879
 * and is NOT inside `fc00::/7`, so it is refused too; an IPv4-mapped IPv6
 * form (`::ffff:10.0.0.5`, which WHATWG URL canonicalises to `::ffff:a00:5`)
 * is refused rather than unwrapped — the conservative side of a rule whose
 * failure mode is opening plaintext OAuth to the public internet. The whole
 * of `127.0.0.0/8` is loopback (RFC 1122 §3.2.1.3), not the single literal
 * `127.0.0.1`, and `http://127.0.0.2` pins that.
 *
 * The IPv4 half is spelled with this file's own ADR-0069 D5 helpers
 * ({@link ipMatchesRange}, `ipv4ToInt`) rather than a second dotted-quad
 * regex: one parser for IPv4 literals in this file, and the ranges read as
 * the CIDR blocks the ruling names.
 */
const PLAIN_HTTP_ELIGIBLE_IPV4_CIDRS = [
  '127.0.0.0/8', // loopback (RFC 1122)
  '10.0.0.0/8', // RFC 1918
  '172.16.0.0/12', // RFC 1918
  '192.168.0.0/16', // RFC 1918
  '169.254.0.0/16', // RFC 3927 link-local
] as const;

function isPrivateOrLoopbackHostLiteral(host: string): boolean {
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;

  if (ipv4ToInt(bare) !== null) {
    return PLAIN_HTTP_ELIGIBLE_IPV4_CIDRS.some((cidr) => ipMatchesRange(bare, cidr));
  }

  const v6 = parseIpv6Literal(bare);
  if (v6) {
    if (v6.every((g, i) => (i === 7 ? g === 1 : g === 0))) return true; // ::1
    const first = v6[0]!;
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10
    return false;
  }

  return false;
}

/**
 * OAuth 2.1 §1.5 transport rule for the MCP OAuth track, applied at
 * DEPLOYMENT level with the semantics of Keycloak's `sslRequired=external`:
 * TLS is required on a PUBLIC host, and plain HTTP is accepted when the
 * deployment's own canonical origin is a loopback or private / link-local
 * address. A plain-HTTP PUBLIC deployment keeps the API-key track only — the
 * OAuth surface (protected-resource metadata, bearer acceptance) stays dark,
 * fail-closed, and is logged once at mount time.
 *
 * ## Why private hosts are eligible (maintainer ruling 2026-09-21)
 *
 * A deployment that already serves its login form and session cookies over
 * plain HTTP gains nothing from OAuth refusing plain HTTP: the refusal only
 * removes MCP from that deployment. Intranet installs and a developer's
 * `os dev` bound to a LAN address are the same case, so there is no separate
 * development-mode branch and ⛔ no configuration key or environment variable
 * — a switch would be reachable on a public host, which is exactly the
 * deployment this rule must keep refusing.
 *
 * ## The reading pinned for a non-IP hostname
 *
 * This judges the HOST LITERAL of the deployment's own canonical origin. An
 * intranet hostname (`crm.corp`, `host.docker.internal`) is not an IP
 * literal, so over plain HTTP it stays REFUSED, and the remedy is to
 * configure the base URL on the private address the deployment already binds
 * (`http://192.168.1.10:3000`). The two alternatives were both rejected, on
 * the record:
 *
 * - **Resolving the hostname in DNS** would make a pure, synchronous
 *   predicate depend on a network round trip on every `isMcpOAuthEnabled()`
 *   call, and a name whose answer can change (or be rebound) turns the
 *   transport verdict into something no test can pin.
 * - **Judging the REQUESTER's peer address**, which is what Keycloak's
 *   `sslRequired=external` does, cannot decide what this deployment
 *   ADVERTISES at mount time, and it carries a false-safe we would be
 *   adopting knowingly: a plain-HTTP reverse proxy on a public address
 *   forwards every request from a private peer, so every requester looks
 *   internal and plaintext OAuth is served to the public internet. The same
 *   false-safe reaches this rule from the other side — a private canonical
 *   origin that a public plain-HTTP proxy fronts is eligible here — and it is
 *   documented rather than keyed, exactly as Keycloak documents its own.
 */
export function isOAuthEligibleBaseUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:') return true;
    if (u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.localhost')) return true;
    return isPrivateOrLoopbackHostLiteral(host);
  } catch {
    return false;
  }
}

/**
 * Extended options for AuthManager
 */
/**
 * [ADR-0105 D8] The slice of `@objectstack/plugin-security`'s
 * `invitation-placement` service plugin-auth depends on. Structural, so
 * plugin-auth gains no dependency on plugin-security.
 */
export interface InvitationPlacementServiceLike {
  /**
   * Refuses with the gate's `PermissionDeniedError` (`code: 'PERMISSION_DENIED'`)
   * when the issuer may not place this invitation, and with `VALIDATION_FAILED`
   * and its `fields` when a position names nothing in the security catalog. Any
   * other throw is a failure to reach a verdict, such as a store that could not
   * answer.
   */
  assertIssuable(args: {
    intent: { businessUnitId: string | null; positions: string[] };
    /** The ISSUER's user id — the service resolves their grants itself. */
    actorUserId?: string | null;
    organizationId?: string | null;
  }): Promise<void>;
  apply(args: {
    intent: { businessUnitId: string | null; positions: string[] };
    userId: string;
    organizationId?: string | null;
    grantedBy?: string | null;
  }): Promise<{ created: number; skipped: number }>;
}

/**
 * [ADR-0105 D8] Normalize placement intent off an invitation draft/row.
 * Accepts better-auth's camelCase draft shape and the snake_case persisted
 * row, and a `positions` value that survived a JSON round-trip as a string.
 * Returns `null` when no unit and no position is named — an invitation WITHOUT
 * placement is the ordinary case, not an error. Either one alone is an intent.
 */
export function readInvitationPlacementIntent(
  row: unknown,
): { businessUnitId: string | null; positions: string[] } | null {
  const r = (row ?? {}) as Record<string, unknown>;
  const buRaw = r.businessUnitId ?? r.business_unit_id;
  const businessUnitId = typeof buRaw === 'string' && buRaw !== '' ? buRaw : null;

  let posRaw: unknown = r.positions;
  if (typeof posRaw === 'string') {
    try {
      posRaw = JSON.parse(posRaw);
    } catch {
      posRaw = [posRaw];
    }
  }
  const positions = Array.isArray(posRaw)
    ? posRaw.filter((p): p is string => typeof p === 'string' && p !== '')
    : [];

  if (!businessUnitId && positions.length === 0) return null;
  return { businessUnitId, positions };
}

/**
 * [#32637] The plugin's own auth route table, as `AuthManager.handleRequest`
 * answers through it: every route `AuthPlugin`'s mount serves, registered by
 * the one function that fills the self-hosted mount (`auth-plugin.ts`).
 */
export interface AuthRouteSurface {
  /**
   * Answer one request under `basePath`, with what the transport knows about
   * it. An exception is a rejection, never a fabricated answer.
   */
  fetch(request: Request, transport?: { remoteAddress?: string }): Promise<Response>;
  /** Does the table itself serve `method` on `pathname` (a `HEAD` as its `GET`)? */
  owns(method: string, pathname: string): boolean;
}

/**
 * What {@link AuthManagerOptions.organizationDeleteGate} is asked with: one
 * organization delete the platform has already admitted.
 */
export interface OrganizationDeleteGateRequest {
  /** The organization being deleted: the `organizationId` better-auth parsed from the request body. */
  organizationId: string;
  /** The signed-in caller, a member of that organization whose role holds `organization: ['delete']`. */
  session: {
    userId: string;
    /** The session's active organization, when it has one. */
    activeOrganizationId?: string;
    /** The administrator an impersonation session names, when the session is one. */
    impersonatedBy?: string;
  };
  /** The request's `Accept-Language` header, for a refusal's `userMessage` in the request's language. */
  acceptLanguage?: string;
}

/**
 * A refusal {@link AuthManagerOptions.organizationDeleteGate} answers with.
 * The platform answers `status` and `body` unchanged and deletes nothing.
 */
export interface OrganizationDeleteGateRefusal {
  /** A client-error status, `400`–`499` (e.g. `409` for a delete refused while something remains). */
  status: number;
  /**
   * The response body. `code` and `message` are required (ADR-0112),
   * `userMessage` is the end-user text in the request's language; any other
   * field the host adds (`steps`, …) is answered as it is.
   */
  body: {
    code: string;
    message: string;
    userMessage?: string;
    readonly [field: string]: unknown;
  };
}

export interface AuthManagerOptions extends Partial<AuthConfig> {
  /**
   * Better-Auth instance (for advanced use cases)
   * If not provided, one will be created from config
   */
  authInstance?: Auth<any>;

  /**
   * ObjectQL Data Engine instance
   * Required for database operations using ObjectQL instead of third-party ORMs
   */
  dataEngine?: IDataEngine;

  /**
   * The kernel's public-origin resolver (`publicOriginService`,
   * `@objectstack/core`), as an accessor `AuthPlugin` hands over
   * (`setPublicOrigin`) and the manager calls only when it builds a link or
   * the better-auth instance. When it answers an origin, every Console page
   * link and better-auth's `baseURL` are built under it; absent (a manager
   * built outside a kernel), the `baseUrl` option alone, as before. See
   * `auth-public-origin.ts`.
   */
  publicOrigin?: () => PublicOriginService;

  /**
   * Optional callback invoked AFTER an organization is created via better-auth's
   * `createOrganization` (the org-plugin `afterCreateOrganization` hook). Lets a
   * host stack run org-creation side effects that core `databaseHooks` can't —
   * better-auth's org-plugin models (`organization`/`member`) do NOT fire those.
   * The cloud control plane uses it to provision an org's born-with production
   * environment. Failure-isolated: org creation is never rolled back.
   */
  onOrganizationCreated?: (data: {
    organizationId: string;
    userId?: string;
    name?: string;
    slug?: string;
  }) => void | Promise<void>;

  /**
   * The editions this host's organization-create door accepts besides its
   * default, as choices a client may offer when creating an organization.
   * `getPublicConfig()` calls it per request with that request's
   * `accept-language` header and serves the answer as
   * `features.organizationEditions`, labels and hints exactly as returned, so
   * the host resolves its own copy in the request language (objectui is a
   * product-neutral renderer and carries no product words). Unset, or
   * answering an empty list, serves no choices.
   *
   * `features.developerEditionCreate` is derived from the answer: `true`
   * exactly when it holds a choice whose `edition` is `developer`.
   *
   * An advertisement only: nothing in this package reads it to change
   * behaviour, and no door here takes an edition. Set it only on a host that
   * serves that door itself (the cloud control plane does, beside its
   * {@link onOrganizationCreated} provisioning); setting it anywhere else
   * offers a choice the server ignores. The answer is checked against the
   * public contract (`features.organizationEditions`: well-formed entries,
   * each `edition` used once) before it is served. An answer that fails it,
   * an option that throws, or one that answers a promise (the option is
   * synchronous) serves no choices (and a false `developerEditionCreate`) and
   * is reported once at `error` naming this option and the first issue (a
   * throw by its error class, its message in the log meta; at most 32
   * distinct failures per process): the rest of the public config, which the
   * login page and the sign-in checks read, is never failed by it.
   */
  organizationEditions?: (request: { acceptLanguage?: string }) => readonly OrganizationEditionChoice[];

  /**
   * What an account created on this deployment gets, for the register page
   * to say under its title. `getPublicConfig()` calls it per request with
   * that request's `accept-language` header and serves the answer as
   * `features.signUpOffer`, title and lines exactly as returned, so the host
   * resolves its own copy in the request language (objectui is a
   * product-neutral renderer and carries no product words). Unset, or
   * answering `undefined`, serves no offer and the register page is
   * unchanged.
   *
   * Display text only: nothing in this package reads it to change behaviour.
   * The answer is checked against the public contract
   * (`features.signUpOffer`: a non-blank title and one to three non-blank
   * lines, each at most 40 characters, and optionally the `application` the
   * visitor came to get) before it is served. An answer that fails it, an option that
   * throws, or one that answers a promise (the option is synchronous) serves
   * no offer and is reported once at `error` naming this option and the
   * first issue (a throw by its error class, its message in the log meta; at
   * most 32 distinct failures per process): the rest of the public config,
   * which the login page and the sign-in checks read, is never failed by it.
   * See `./sign-up-offer.ts`.
   */
  signUpOffer?: SignUpOfferOption;

  /**
   * [objectstack#40089] This host serves its own organization entries in the
   * account menu. Served as `features.hostOrganizationMenu` (always, as a
   * boolean: `true` exactly when this is `true`). While it is on, the console
   * draws neither the Account app's built-in My Organizations / Create
   * Organization rows nor the menu's organization switcher; the rows the host
   * contributes into `grp_account_menu_organization` through
   * `manifest.navigationContributions` are the section.
   *
   * A host option on purpose, never package metadata: any package may
   * contribute a row into that group, and doing so only adds it. Set it only
   * on a host that contributes its own organization entry (the cloud control
   * plane: multi-organization, not cloud-managed, so `features.cloudManaged`
   * cannot say this for it). An instruction to the console only: no door
   * here changes.
   */
  hostOrganizationMenu?: boolean;

  /**
   * [ADR-0105 D8] Optional callback invoked AFTER an invitation is accepted
   * via better-auth (`organizationHooks.afterAcceptInvitation`) — the seam a
   * host uses to apply an invitation's PLACEMENT INTENT (business-unit
   * membership + position assignments, carried as extension fields on
   * `sys_invitation` per the ADR-0092 whitelist) the moment the better-auth
   * membership lands. Same rationale as {@link onOrganizationCreated}: the
   * org-plugin models don't fire core `databaseHooks`, so this is the only
   * server-side seam for accept-time side effects.
   *
   * `invitation` / `member` are the full better-auth rows, so a host reads
   * its own extension columns without a second query. Failure-isolated: the
   * acceptance is never rolled back on a side-effect miss — a host that
   * needs placement to be effectively atomic should make the callback
   * idempotent and reconcile on retry.
   */
  /**
   * [ADR-0105 D8] Lazy accessor for the `invitation-placement` service
   * (registered by `@objectstack/plugin-security`). Wired by `AuthPlugin`;
   * lazy because plugin-security starts after plugin-auth.
   *
   * It carries the authority for scoped invitations: issuance authorizes the
   * requested placement against the ISSUER's `adminScope`, acceptance applies
   * it. Absent (an embedding without plugin-security) ⇒ an invitation that
   * requests placement is REFUSED — there is no gate to check it against, and
   * an unchecked placement would hand `organization_admin` the RBAC-write
   * authority it is deliberately denied elsewhere.
   */
  invitationPlacement?: () => Promise<InvitationPlacementServiceLike | undefined>;

  /**
   * [ADR-0090 D12] Lazy accessor for the `security` service's
   * `organizationBoundaryFailure` member (plugin-security). Wired by
   * `AuthPlugin`; lazy because plugin-security starts after plugin-auth. The
   * identity-provider group mapping door judges a mapped set by it at save, and
   * the SCIM group projection re-judges at grant time. Absent (an embedding
   * without plugin-security) ⇒ no set can be shown inside the boundary: a
   * mapping save is refused and nothing is granted.
   */
  organizationBoundary?: () => Promise<OrganizationBoundaryJudge | undefined>;

  onInvitationAccepted?: (data: {
    invitationId?: string;
    organizationId?: string;
    userId?: string;
    memberId?: string;
    role?: string;
    email?: string;
    invitation?: Record<string, unknown>;
    member?: Record<string, unknown>;
  }) => void | Promise<void>;

  /**
   * D5.1 — OIDC OP authorization gate (cloud-as-IdP app-assignment).
   * When set, it is called for an AUTHENTICATED subject on
   * `/oauth2/authorize` before an authorization code is issued, with the
   * subject + a `clientId` the request names. Return `false` to DENY (no code).
   * It can be called once for each distinct client the request names (the
   * query's and the body's `client_id`); if any one call answers `false`,
   * the request is refused and no further client is asked about.
   * The cloud control plane uses it to require org-membership: a cloud user
   * may only obtain a code for an env client (`project_<envId>`) of an org
   * they belong to. Unset (open editions / self-host, where the OP is not a
   * multi-tenant issuer) = allow. Host is expected to fail CLOSED on error.
   *
   * In place of `false` the gate may answer an {@link OidcAuthorizeGateRefusal}
   * (`{ allowed: false, reason, message }`) to say why: the refusal then
   * carries the reason and the host's sentence to the caller
   * (`oauth-authorize-refusal.ts`). A boolean is answered as it always was.
   */
  oidcAuthorizeGate?: (params: { userId: string; clientId: string }) => OidcAuthorizeGateAnswer | Promise<OidcAuthorizeGateAnswer>;

  /**
   * The host's own check on `POST /organization/delete`: answer a
   * {@link OrganizationDeleteGateRefusal} to refuse the delete, or nothing
   * (`undefined` / `null`) to let it go ahead. The cloud control plane uses it
   * to refuse while a subscription will charge again or environments remain.
   *
   * It is called once per delete, from the delete admission in better-auth's
   * `hooks.before` (`assertOrganizationDeletable`), so it runs:
   *
   *  - only for a request the auth mount admitted: the IP allow-list and the
   *    one-account refusal answer first, and a request they refuse never
   *    reaches it;
   *  - only for a delete the platform itself would let through: a caller who
   *    is signed in and a member whose role holds `organization: ['delete']`,
   *    an organization that exists, and none of the platform's own refusals
   *    (`403 PERMISSION_DENIED` on the Default Organization's last
   *    administrator, `409 DELETE_RESTRICTED` while records remain, `503` on a
   *    read that failed);
   *  - before better-auth's first write, so a refusal deletes nothing.
   *
   * It receives the `organizationId` better-auth parsed from the body, so a
   * host needs no body reader of its own.
   *
   * A refusal is answered unchanged: its `status` (`400`–`499`) and its
   * `body`. Fail-closed on anything else: a check that throws, or answers
   * something that is neither nothing nor such a refusal, is answered
   * `503 SERVICE_UNAVAILABLE` and nothing is deleted; the throw rides the
   * error's `cause`.
   *
   * Read per call, so a value set by an `auth:configure` handler or
   * `updateConfig` is the one asked. Unset = no host check. Asked only where
   * the delete admission runs: a manager with no data engine (an in-memory
   * composition) runs no admission, so the check is not asked there either.
   */
  organizationDeleteGate?: (
    request: OrganizationDeleteGateRequest,
  ) => OrganizationDeleteGateRefusal | null | undefined | void | Promise<OrganizationDeleteGateRefusal | null | undefined | void>;

  /**
   * Base path for auth routes
   * Forwarded to better-auth's basePath option so it can match incoming
   * request URLs without manual path rewriting.
   * @default '/api/v1/auth'
   */
  basePath?: string;

  /**
   * OIDC / Generic OAuth2 providers for enterprise SSO.
   * Each entry is passed to better-auth's genericOAuth plugin: its static
   * fields and the runtime provider fields of ADR-0166 D2
   * ({@link OidcProviderEntry}, `oidc-provider-entries.ts`), judged at start
   * by {@link assertOidcProviderEntries}.
   */
  oidcProviders?: OidcProviderEntry[];

  /**
   * Direct sign-in (`direct-sign-in.ts`): with it set, a person who opens the
   * deployment signed out goes straight to the identity provider and comes
   * back to the page they opened. Absent ⇒ off. The environment wins field by
   * field: `OS_AUTH_DIRECT_SIGN_IN_ENABLED`, `OS_AUTH_DIRECT_SIGN_IN_PROVIDER`,
   * `OS_AUTH_DIRECT_SIGN_IN_LOCAL_PATH` (`hidden` | `off`).
   */
  directSignIn?: DirectSignInOptions;

  /**
   * `additionalOrgRoles` was REMOVED in ADR-0108 (#3723). The organization-role
   * vocabulary is closed: `owner` / `admin` / `delegated_admin` / `member`.
   *
   * It registered app-declared `position` / `permission` names with
   * better-auth so invitations could name them. Because every value stored in
   * `sys_member.role` is projected into `current_user.positions`, that made the
   * membership role a capability channel with none of ADR-0090 D12's controls.
   *
   * FROM → TO:
   *   `new AuthPlugin({ additionalOrgRoles: ['sales_rep'] })`
   *   → declare `sales_rep` as a `position`, then either assign it
   *     (`sys_user_position`, governed by `DelegatedAdminGate`) or invite with
   *     placement: `POST /organization/invite-member`
   *     `{ role: 'member', businessUnitId, positions: ['sales_rep'] }`
   *     (ADR-0105 D8 — authorized against the issuer's `adminScope`).
   */

  /**
   * Optional outbound email service used by better-auth callbacks
   * (`sendResetPassword`, `sendVerificationEmail`, `sendInvitationEmail`,
   * `sendMagicLink`). When omitted, those callbacks degrade to logging
   * the action URL — keeping flows usable in pilots / local dev — but
   * production deployments SHOULD wire one via `setEmailService()`.
   *
   * Resolved lazily through {@link AuthManager.getEmailService}; safe
   * to set after construction. AuthPlugin wires this from the kernel
   * service registry on `kernel:ready`.
   */
  emailService?: IEmailService;

  /**
   * Optional outbound SMS service used by the phoneNumber plugin's OTP
   * callbacks (`sendOTP`, `sendPasswordResetOTP`) and the import SMS-invite
   * path (#2780). When omitted, `/phone-number/send-otp` fails loudly with
   * 400 `SMS_SERVICE_REQUIRED` instead of silently logging.
   *
   * Resolved lazily through {@link AuthManager.getSmsService}; safe to set
   * after construction. AuthPlugin wires this from the kernel service
   * registry (`sms`, see `@objectstack/service-sms`) on `kernel:ready`.
   */
  smsService?: ISmsService;

  /**
   * #2780 — knobs for the phone-number OTP surface. All optional; the
   * defaults are deliberately conservative because every OTP send costs
   * real money (SMS pumping abuse — see otp-send-guard.ts).
   */
  phoneOtp?: {
    /**
     * Per-number cooldown between sends, seconds. Default 60. `0` disables.
     * Enforced at the declared length up to 24 hours (`MAX_COOLDOWN_SECONDS`);
     * a longer value is REJECTED at construction, never truncated (#4808).
     */
    cooldownSeconds?: number;
    /** Per-number rolling-hour send cap. Default 5. `0` disables. */
    maxPerHour?: number;
    /** Wrong-code attempts before the OTP is invalidated (better-auth `allowedAttempts`). Default 3. */
    allowedAttempts?: number;
    /** OTP validity window, seconds (better-auth `expiresIn`). Default 300. */
    expiresIn?: number;
    /** OTP length (better-auth `otpLength`). Default 6. */
    otpLength?: number;
  };

  /**
   * The deployment's product name: the `{{appName}}` placeholder of the
   * built-in auth email templates, and the issuer and label prefix of the
   * otpauth URI a TOTP enrollment hands to the user's authenticator app.
   * Defaults to `'ObjectStack'` when omitted.
   */
  appName?: string;

  /**
   * ADR-0093 D9 — default active-org on session create. When enabled
   * (default), a `session.create.before` hook stamps `activeOrganizationId`
   * from the caller's `sys_member` row (owner-preferred, else the oldest)
   * whenever the draft lacks one and the host named no
   * `activeOrganizationCandidates`. A host-supplied `session.create.before`
   * (see {@link databaseHooks}) chains FIRST and keeps precedence: an
   * organization it set, or a candidate list it returned, is its choice and
   * the default stays out. Set `false` to restore the raw better-auth
   * behaviour (sessions start org-less unless the host chooses; a host's
   * candidate list is honoured either way).
   * @default true
   */
  autoActiveOrganization?: boolean;

  /**
   * Pass-through to better-auth's `databaseHooks` option. better-auth fires
   * these around its own adapter writes, including paths that never reach an
   * HTTP route of ours (e.g. `genericOAuth` JIT-creating a user during SSO
   * login).
   *
   * **Use this seam — not an ObjectQL middleware on `sys_user` — to react to
   * user creation.** The reason is ADR-0093 D2: an invariant over the user
   * lifecycle gets exactly ONE owner, composed into `user.create.after`
   * (`reconcile-membership.ts`), because that is the single seam every
   * creation path already flows through (self-signup, admin create-user,
   * import, SSO JIT). Re-deriving the invariant per creation path — or in a
   * parallel data-layer middleware — is precisely the shape D2 eliminated.
   * The platform's own use is a `user.create.after` hook that provisions a
   * personal/default organization so SSO-arriving users don't land on the
   * empty "create organization" screen.
   *
   * **Corrected mechanism (#4802).** This comment used to justify the rule by
   * asserting that better-auth's adapter "goes through `dataEngine` directly,
   * bypassing the `ql.registerMiddleware` chain". That is **not** true, and
   * the claim was copied widely enough (framework + cloud) to keep producing
   * wrong architectural conclusions, so it is refuted here rather than quietly
   * deleted. Verified hop by hop:
   *
   * - `objectql/src/plugin.ts` registers ONE instance under both names —
   *   `registerService('objectql', this.ql)` and `registerService('data',
   *   this.ql)`; nothing else in the repo registers `data`.
   * - `auth-plugin.ts` takes `ctx.getService<IDataEngine>('data')` and hands
   *   that same instance to {@link createObjectQLAdapterFactory}.
   * - `objectql-adapter.ts` writes with plain `dataEngine.insert(objectName,
   *   …)` — there is no bypass/skip-middleware option to pass.
   * - `ObjectQL.insert()` (`objectql/src/engine.ts`) wraps its body in
   *   `executeWithMiddleware()`, whose only filter is the object name.
   *
   * So `ql.registerMiddleware(fn, { object: 'sys_user' })` **does** fire for
   * better-auth's writes, and so do the engine's `beforeInsert`/`afterInsert`
   * lifecycle hooks (the SCIM identity-source stamp in `auth-plugin.ts` relies
   * on exactly that). What remains true is narrower and worth knowing: adapter
   * writes carry `context.isSystem: true` (`withSystemContext`, pinned by
   * `objectql-adapter.test.ts`), and every authorization middleware —
   * security, sharing, the ADR-0092 identity write guard — early-returns on
   * `isSystem` by design. A middleware that gates on `isSystem` therefore sees
   * nothing; one that does not, runs.
   *
   * **Session creation's organization, with fallbacks (#35829).** A host's
   * `session.create.before` chooses the new session's organization and wins
   * over the framework's default (see {@link autoActiveOrganization}); the
   * framework then refuses the sign-in when that organization's own allowed
   * IP ranges do not admit the request (`SESSION_SCOPING_REFUSAL`). To accept
   * a fallback instead, the hook returns an ordered
   * `activeOrganizationCandidates` list beside `data` (the package export
   * `SessionCreateBeforeResult`): the session is scoped to the first of
   * `data.activeOrganizationId`, then the list, that the scoping admits, and
   * none admitted is refused as before. No list keeps the single choice.
   * `data` stays required (a list-only hook returns `data: session`), and the
   * host lists only organizations the user is a member of: membership is not
   * judged here.
   */
  databaseHooks?: BetterAuthOptions['databaseHooks'];

  /**
   * ADR-0093 D1/D2 — deployment membership policy for the reconciler composed
   * into `user.create.after`. `'auto'` (default) binds every new member-less
   * user to the single-org default org; `'invite-only'` never auto-binds
   * (membership comes only from invite / add-member / SSO JIT / host hooks).
   * @default 'auto'
   */
  membershipPolicy?: MembershipPolicy;

  /**
   * ADR-0093 D3/D4 — accessor for the `tenancy` service, consulted by the
   * membership reconciler to resolve the target org (single → default org;
   * multi → none). A lazy accessor because the service is registered on the
   * kernel after the AuthManager is constructed; the reconciler calls it at
   * hook-fire time (well after boot). Omitted → the reconciler no-ops
   * (no target org), preserving pre-ADR-0093 behavior.
   */
  getTenancy?: () => TenancyService | undefined;

  /**
   * [#8144] Accessor for the `audit` service — the compliance ledger's ingress
   * for events that are not CRUD. Consulted by the session lifecycle hooks to
   * record `login` / `logout` in `sys_audit_log`.
   *
   * Lazy for the same reason `getTenancy` is: the service is registered on the
   * kernel after the AuthManager is constructed, and every call happens at
   * request time. Omitted, or resolving to `undefined` (the audit plugin is not
   * installed — it is an OPTIONAL pair in the CLI) → no auth rows are written,
   * which is exactly today's behaviour.
   */
  getAuditSink?: () => AuthEventAuditSurface | undefined;

  /**
   * Accessor for the runtime's `i18n` service, read by the organization
   * invitation mail to name the invitee's membership role by its option LABEL
   * in the mail's locale (`成员`, not `member`) — the label the console shows
   * for the same option, read through the same service, so a tenant's authored
   * translation reaches the mail too.
   *
   * Lazy for the same reason `getTenancy` is: the service is registered on the
   * kernel after the AuthManager is constructed, and every call happens at
   * send time. Omitted, or resolving to `undefined` (no i18n service) → the mail
   * names the option's authored label (`Member`), never the stored value.
   */
  getI18n?: () => II18nService | undefined;

  /**
   * Optional structured logger (the kernel `ctx.logger`) for best-effort
   * bookkeeping surfaces such as the ADR-0093 membership reconciler. Omitted →
   * those surfaces run silently (they already fail closed to no-op).
   *
   * The whole field stays OPTIONAL — omitting it is still a supported posture.
   * What is no longer representable is supplying a logger that cannot carry a
   * durability report: `warn` is non-optional because this value is FORWARDED
   * verbatim into `ReconcileMembershipDeps.logger` (reconcile-membership.ts),
   * whose sink guarantees that channel under #9754. Measured before tightening:
   * the only non-test construction site in this repo is `auth-plugin.ts`, which
   * passes `ctx.logger` — the kernel `Logger`, whose `warn` is already
   * required — so the in-tree cost is zero. An external embedder handing
   * `AuthManager` a reduced `{ info }` sink is the one caller this asks to
   * change, and that is the point: it was the caller silently discarding the
   * reconciler's reports (#10556).
   */
  logger?: { info?: (msg: string, meta?: any) => void; warn: (msg: string, meta?: any) => void };

  /**
   * ADR-0069 D2 — account lockout (anti-brute-force). After this many
   * consecutive failed sign-ins the account is locked for
   * {@link lockoutDurationMinutes}. `0` (default) disables lockout.
   * Enforced per-identity in the `/sign-in/email` before/after hooks
   * (survives IP rotation, unlike the per-IP {@link rateLimit}).
   */
  lockoutThreshold?: number;

  /** Minutes an account stays locked once the threshold is crossed. Default 15. */
  lockoutDurationMinutes?: number;

  /**
   * ADR-0069 D2 — how a password sign-in for a LOCKED account is refused.
   *
   * - `'uniform'` (default): exactly as a wrong password is — `401
   *   INVALID_EMAIL_OR_PASSWORD`, the same body, and the same work before the
   *   answer. Only an existing account can be locked, so any other answer tells
   *   the caller the account exists.
   * - `'explicit'`: `403 ACCOUNT_LOCKED`, which tells the person why they cannot
   *   sign in — and tells anyone who submits that address that the account
   *   exists. For deployments that accept that, e.g. behind their own
   *   identity-proofing front door.
   *
   * Either way the account's `login_failed` row records the reason
   * `ACCOUNT_LOCKED`, and the lock holds against the correct password. A
   * sign-in reached outside better-auth's endpoint pipeline (no request state
   * open) cannot be answered uniformly; it is refused `403 ACCOUNT_LOCKED`
   * and logged as a degradation.
   */
  lockoutRefusal?: 'uniform' | 'explicit';

  /**
   * ADR-0069 D1 — password complexity. When `passwordRequireComplexity` is on,
   * a new password must contain at least `passwordMinClasses` (1-4) of the
   * character classes upper / lower / digit / symbol. Enforced by a validator
   * in the `/sign-up/email`, `/reset-password`, `/change-password` before hook
   * (better-auth only enforces min/max length natively).
   */
  passwordRequireComplexity?: boolean;

  /** Minimum distinct character classes required (1-4). Default 3. */
  passwordMinClasses?: number;

  /**
   * ADR-0069 D1 — password history depth. When > 0, a password change/reset is
   * rejected if the new password matches the current or any of the last
   * `passwordHistoryCount` hashes (`sys_account.previous_password_hashes`).
   * Reuses better-auth's native hash/verify — no bespoke crypto.
   */
  passwordHistoryCount?: number;

  /**
   * ADR-0069 D1 — password expiry (days). When > 0, an authenticated user whose
   * `sys_user.password_changed_at` is older than this is gated out of protected
   * resources (`PASSWORD_EXPIRED`) until they change their password. Computed in
   * `customSession` (→ `user.authGate`) and enforced at the transport seam. 0 =
   * off. A null `password_changed_at` never expires (existing users on upgrade).
   */
  passwordExpiryDays?: number;

  /**
   * ADR-0069 D3 — enforced MFA, as one of three levels (ruling of record on
   * objectstack-ai/cloud#3668, 「可以，按三档做（推荐）」): `off`;
   * `administrators`, which holds ADR-0090 D12's tenant-level,
   * organization-level and delegated administrators; `everyone`. A user the
   * level holds who has no TOTP enrolled (`sys_user.two_factor_enabled`) is
   * gated out of protected resources (`MFA_REQUIRED`) once their grace window
   * elapses, until they enroll. Shares the `customSession` → `user.authGate`
   * seam with password expiry. This is the deployment's level — the default
   * and the floor of every organization's (`organization-access-policy.ts`).
   * Bound from the `auth.mfa_required` setting.
   * @default 'off'
   */
  mfaRequirement?: MfaRequirementLevel;

  /** Days a user may defer MFA enrollment before the hard block. Default 7. */
  mfaGracePeriodDays?: number;

  /**
   * [#23367, ruling A] The API-key lifecycle policy (`resolveApiKeyLifecyclePolicy`):
   * the life of a key signed with no `expires_at` (default 90 days), the
   * ceiling on a signed key's life (default 365), and the inactivity window
   * after which an unused key is refused (default 90; 0 = off). Bound from the
   * `auth` settings keys `api_key_*` by `bindAuthSettings`.
   */
  apiKeyDefaultExpiryDays?: number;
  apiKeyMaxExpiryDays?: number;
  apiKeyInactivityDays?: number;

  /**
   * [#23367] When this deployment started enforcing the API-key lifecycle
   * policy (ISO 8601) — the anchor of the inactivity clock for keys with no
   * recorded use, and of the one-year grace for keys signed with no expiry.
   * Recorded ONCE, by `AuthPlugin#recordApiKeyPolicyStart` on the first boot
   * that runs the policy, as an internal record (`SettingsService.recordOnce`,
   * namespace `internal:auth`), not on the `auth` setting's global rung, so
   * it survives restarts and every node reads the same instant (#40808). The
   * `auth` setting `api_key_policy_started_at` serves the recorded date as
   * its declared default; an operator's saved date wins over it, and a date
   * the deployment declares itself is the anchor, with nothing recorded.
   * ⛔ Never the process start.
   */
  apiKeyPolicyStartedAt?: string;

  /**
   * ADR-0069 D4 — session controls. Enforced in `customSession` (idle/absolute)
   * and the sign-in hook (concurrent). 0 = off for each. A revoked session is
   * expired in place (`sys_session.expires_at` past + `revoked_at`/`revoke_reason`)
   * so better-auth returns no session on the next request (→ 401 → re-login).
   */
  sessionIdleTimeoutMinutes?: number;
  sessionAbsoluteMaxHours?: number;
  maxConcurrentSessions?: number;

  /**
   * ADR-0069 D5 — network gating. When non-empty, auth requests (sign-in,
   * session) are judged at the auth-route middleware against these CIDR / exact
   * ranges, and refused with `403 IP_NOT_ALLOWED` unless the client address is
   * inside one.
   *
   * The address judged is the one the server ESTABLISHED, by the platform's
   * client-address trust rule ({@link resolveClientAddress}, shared with the
   * runtime's inbound rate limiter): forwarded headers only when
   * {@link trustProxy} is declared, the transport's peer address otherwise.
   * Behind a reverse proxy, declare `server.trustProxy` (its trusted-network
   * form names the proxies), or the allow-list judges the proxy's own address.
   *
   * A request whose address cannot be established (no peer address, no trusted
   * forwarded header) is REFUSED with the same `403 IP_NOT_ALLOWED`, and the
   * first such refusal logs a warning naming this setting and `server.trustProxy`.
   * Unset or empty: no restriction, and nothing is judged.
   */
  allowedIpRanges?: string[];

  /**
   * The deployment's `server.trustProxy`: believe a forwarded header — in
   * the trusted-network form `{ networks, header }`, only from a peer inside
   * `networks` (`./client-address.ts`, {@link readTrustProxy}, which refuses
   * `true` and a malformed form at construction) — when establishing a
   * request's client address for the ADR-0069
   * D5 allow-list ({@link allowedIpRanges}) and the D7 login audit
   * (`last_login_ip`) — and for what the vendored auth library records and
   * keys on by client address (session `ip_address`, the sign-in audit
   * fingerprint, its own per-address {@link rateLimit}), which is handed that
   * same address (`client-address-vendor.ts`). The same authored value the
   * runtime's inbound rate limiter reads; `objectstack serve` passes it to
   * both. A host that composes `AuthPlugin` itself passes the value it gives
   * the dispatcher.
   * @default false
   */
  trustProxy?: ClientAddressTrust;

  /**
   * ADR-0069 D2 — better-auth-native per-IP rate limiting, passed through to
   * better-auth's core `rateLimit`. The settings bind tightens `customRules`
   * for the auth endpoints (`/sign-in/email`, `/sign-up/email`,
   * `/reset-password`). Multi-node deployments need a shared `storage`.
   */
  rateLimit?: BetterAuthOptions['rateLimit'];

  /**
   * ADR-0069 D2 (#4772) — better-auth `rateLimit.customStorage`: the store the
   * per-IP counters are consumed from, and NOTHING else: no session ever
   * moves into it. `AuthPlugin` supplies a lazily-cache-resolving
   * implementation (`rate-limit-storage.ts`) so the counters reach the kernel
   * `cache` service regardless of plugin start order.
   *
   * The retired `secondaryStorage` option is refused at boot
   * (`host-session-cache-retired.ts`): sessions live in the database only.
   *
   * Kept as its own option rather than inside {@link rateLimit} so a settings
   * patch that replaces `rateLimit` wholesale (`bindAuthSettings`) can never
   * drop the store.
   */
  rateLimitStorage?: NonNullable<BetterAuthOptions['rateLimit']>['customStorage'];

  /**
   * ADR-0069 D2 (#4790) — the store ObjectStack's OWN cross-node counters
   * count in, resolved LAZILY (called per count, not at construction). Today
   * that is the #2780 per-number OTP send budget; {@link rateLimitStorage}
   * covers better-auth's own per-IP counters, which never pass through here.
   *
   * `AuthPlugin` supplies `createLazyCounterStore(...)` over the kernel `cache`
   * service (`rate-limit-storage.ts`) — the same resolution the rate-limit
   * counters use, so plugin start order decides nothing and a deployment
   * WITHOUT a cache still counts, per process, and is told so. Absent → the
   * budget is per-process silently, which is the pre-#4790 behaviour and is
   * why this option exists.
   *
   * A counter store only: sessions live in the database, and the retired
   * `secondaryStorage` option is refused at boot (`host-session-cache-retired.ts`).
   */
  sharedCounterStore?: () => Promise<CounterStore>;

  /**
   * The outbound-request guard SSO discovery sends its reads through
   * (`sso-discovery-egress.ts`): the connection resolves the identity
   * provider's host and connects only to an address that is public at that
   * moment. Absent → `createSsoDiscoveryEgressGuard()`, whose policy refuses
   * every address that is not public. A suite that fakes the identity provider
   * by stubbing the global fetch hands a stand-in here
   * (`sso-discovery-egress.testkit.ts`); the rule itself is pinned with the
   * real guard.
   */
  ssoDiscoveryEgress?: EgressGuard;
}

/**
 * Authentication Manager
 *
 * Wraps better-auth and provides authentication services for ObjectStack.
 * Supports multiple authentication methods:
 * - Email/password
 * - OAuth providers (Google, GitHub, etc.)
 * - Magic links
 * - Two-factor authentication
 * - Passkeys
 * - Organization/teams
 */

/**
 * ADR-0069 D5 — refuse a declared allow-list ({@link AuthManagerOptions.allowedIpRanges})
 * that is not a list, or that holds an entry naming no range: loudly, at
 * construction, naming every such entry. An entry is never dropped: the
 * deployment would boot with a gate that admits nobody the entry was written
 * for, and say nothing.
 */
/**
 * [ADR-0069 D3, ruling 「可以，按三档做（推荐）」] Refuse the retired
 * `mfaRequired` option and an `mfaRequirement` that is not one of the three
 * levels, at construction and on every `applyConfigPatch`. The option became a
 * level; a host still passing the boolean would otherwise run unheld, silently.
 */
export function assertMfaRequirementOptions(config: object): void {
  if (Object.prototype.hasOwnProperty.call(config, 'mfaRequired') && (config as { mfaRequired?: unknown }).mfaRequired !== undefined) {
    const was = (config as { mfaRequired?: unknown }).mfaRequired;
    throw new Error(
      `[auth] the mfaRequired option was retired (got ${JSON.stringify(was)}): multi-factor authentication is ` +
        "required by level now. Pass mfaRequirement: 'everyone' for what mfaRequired: true meant, " +
        "'administrators' for administrators only, or 'off'.",
    );
  }
  const level = (config as { mfaRequirement?: unknown }).mfaRequirement;
  if (level !== undefined && !isMfaRequirementLevel(level)) {
    throw new Error(
      `[auth] invalid mfaRequirement ${JSON.stringify(level)}: it is one of 'off', 'administrators' or 'everyone'.`,
    );
  }
}

export function assertAllowedIpRanges(configured: unknown): void {
  if (configured === undefined || configured === null) return;
  if (!Array.isArray(configured)) {
    throw new Error(
      '[auth] allowedIpRanges must be an array of IP addresses or CIDR ranges, e.g. ["203.0.113.0/24", "2001:db8::/32"].',
    );
  }
  const unreadable = unreadableIpRangeEntries(configured);
  if (unreadable.length === 0) return;
  const named = unreadable.map((entry) => JSON.stringify(entry) ?? String(entry)).join(', ');
  throw new Error(
    `[auth] invalid allowedIpRanges: ${named} ${unreadable.length === 1 ? 'is' : 'are'} not an IP address or a CIDR ` +
      'range. Each entry is an address, or an address, "/" and a prefix length in decimal digits: 0 to 32 for IPv4, ' +
      '0 to 128 for IPv6 (e.g. "192.0.2.7", "203.0.113.0/24", "2001:db8::/32").',
  );
}


/**
 * [#14522] The better-auth endpoint path prefix every SCIM 2.0 protocol
 * endpoint lives under (`/scim/v2/Users`, `/scim/v2/Groups/:groupId`, …) —
 * the same predicate `@better-auth/scim` uses for its own after-hook matcher
 * (`context.path?.startsWith("/scim/v2")`). A request under it runs inside
 * `scimRequestScope`; see `handleRequest`.
 */
const SCIM_PROTOCOL_PATH_PREFIX = '/scim/v2';

export function isScimProtocolPath(endpointPath: string | undefined): boolean {
  return (
    endpointPath === SCIM_PROTOCOL_PATH_PREFIX ||
    endpointPath?.startsWith(`${SCIM_PROTOCOL_PATH_PREFIX}/`) === true
  );
}

/**
 * #8195 — the locales the built-in auth email templates actually ship a row for.
 *
 * Spelled out rather than imported: `plugin-auth` does not depend on
 * `@objectstack/plugin-email` (it reaches the mail service through the service
 * registry).
 *
 * These are NOT the `localization.locale` setting's options. Since #30286 that
 * setting offers the deployment's own locale list (the i18n service's
 * `getLocales()`), which may hold a language with no row here (`vi-VN`). The
 * two ends agree by pass-through, not by construction:
 * {@link normalizeAuthEmailLocale} maps a value onto a row spelling where one
 * of these four means it and hands any other value on unchanged, and the
 * email service then resolves it against the template bundle's own tags and
 * falls back to the `en-US` row when no tag matches. A language with no row
 * therefore gets English mail, not a failed send.
 */
const AUTH_EMAIL_TEMPLATE_LOCALES = ['en-US', 'zh-CN', 'ja-JP', 'es-ES'] as const;

/**
 * #8195 — map a deployment-default locale onto the locale an auth email row is
 * actually keyed by.
 *
 * ⚠️ This exists because the two ends genuinely disagree, and the disagreement
 * is measured, not theoretical:
 *
 *  - `II18nService.getDefaultLocale()` — the ruled source — carries the message
 *    **catalog** language, whose English spelling is the bare `en`
 *    (`FileI18nAdapter`: `options.defaultLocale ?? 'en'`).
 *  - `sys_email_template` rows are keyed by the regional tag `en-US`, and
 *    `SendTemplateInput.locale` is documented as matched **exactly**, with "no
 *    language-only prefix matching" stated in the contract.
 *
 * So handing `en` straight through would miss every row and lean on the
 * ladder's en-US fallback for the single most common deployment — landing an
 * `en-US` body while the render filters were told `en`, which is the row-locale
 * vs. filter-locale split (#7801) reopened one notch narrower.
 *
 * The mapping is therefore deliberately narrow:
 *
 *  1. a tag we ship a row for is returned canonically (case-insensitively);
 *  2. a **bare language subtag** is promoted to the regional row we ship for it
 *     (`en` ⇒ `en-US`, `zh` ⇒ `zh-CN`, …);
 *  3. anything else is passed through **unchanged** — `en-GB` or `fr-FR` may
 *     well be a tenant's own overlay row, and swallowing it here would
 *     re-create exactly the bug this card closes for the fifth locale onward.
 */
export function normalizeAuthEmailLocale(raw: string | undefined): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  const lower = value.toLowerCase();
  const exact = AUTH_EMAIL_TEMPLATE_LOCALES.find((l) => l.toLowerCase() === lower);
  if (exact) return exact;
  // Bare language subtag only — a regional tag we do not ship is a real
  // request for that region, not a misspelling of one we do.
  if (!/^[a-z]{2,3}$/.test(lower)) return value;
  const byLanguage = AUTH_EMAIL_TEMPLATE_LOCALES.find(
    (l) => l.slice(0, l.indexOf('-')).toLowerCase() === lower,
  );
  return byLanguage ?? value;
}

/**
 * #14319 — the auth email locale the REQUEST asked for, or `undefined`.
 *
 * Maintainer ruling 2026-09-02 (in session). Quoted verbatim and untranslated,
 * as rulings are:
 *
 * > 注册 / 登录 / 重置密码等由请求触发的 auth 邮件，语言优先取请求的
 * > `Accept-Language`（命中 `AUTH_EMAIL_TEMPLATE_LOCALES` 才生效），其次才是
 * > 部署默认（`localization.locale` → `i18n.defaultLocale`）。
 *
 * The motivating case is the one no deployment default can answer: at cloud
 * self-service signup there is no workspace yet, so nothing on the server
 * represents this person's language — only the request does.
 *
 * The header is parsed by the platform's ONE parser,
 * {@link preferredLocaleFromHeader}, which REST already uses for metadata
 * translation and the runtime dispatcher for `ExecutionContext.requestLocale`.
 * A second parser here would let the mail a user receives disagree with the
 * screen that triggered it — the very class of defect this card is about.
 *
 * The tag is read through the platform locale table ({@link platformLocaleTagOf}),
 * because the Console states the table's own tag, `zh-Hans`, while the row is
 * keyed `zh-CN`: both mean the same table language, as `zh-SG` does. `zh-Hant`
 * means another one, so it never takes the Simplified mail.
 *
 * A hit is REQUIRED, not merely preferred: only a locale this platform ships an
 * auth row for takes effect, so `fr-FR` falls through to the deployment default
 * instead of naming a row that does not exist. That is deliberately narrower
 * than {@link normalizeAuthEmailLocale}, which passes an unshipped regional tag
 * through because a tenant may overlay `en-GB` rows and the deployment default
 * may legitimately ask for them. The asymmetry is the ruling's own: a
 * per-request header is a weaker claim than a deployment's declaration.
 *
 * ⚠️ The source is read defensively because better-auth is NOT consistent about
 * what it hands these callbacks — measured against the installed 1.7.x, not
 * assumed: `sendResetPassword`, `sendVerificationEmail` and
 * `sendInvitationEmail` are called with `ctx.request` (a Web `Request`), while
 * `sendMagicLink` is called with the endpoint `ctx` itself, and the
 * change-email notice fires from the global `after` hook, which also holds a
 * `ctx`. One reader covering all three shapes beats three call sites each
 * guessing at one.
 */
export function authEmailLocaleFromRequest(source: unknown): string | undefined {
  const header = acceptLanguageHeader(source);
  if (!header) return undefined;
  const asked = platformLocaleTagOf(preferredLocaleFromHeader(header));
  if (asked === undefined) return undefined;
  return AUTH_EMAIL_TEMPLATE_LOCALES.find((row) => platformLocaleTagOf(row) === asked);
}

/**
 * The `accept-language` value off a Web `Request`, a better-auth endpoint
 * context, or anything carrying either. Never throws: a vendor changing the
 * shape it hands a callback must degrade to the deployment default, never fail
 * the send.
 */
export function acceptLanguageHeader(source: unknown): string | undefined {
  if (!source || typeof source !== 'object') return undefined;
  const nested = (source as { request?: unknown }).request;
  const bags = [
    (source as { headers?: unknown }).headers,
    nested && typeof nested === 'object' ? (nested as { headers?: unknown }).headers : undefined,
  ];
  for (const bag of bags) {
    if (!bag || typeof bag !== 'object') continue;
    try {
      const getter = (bag as { get?: unknown }).get;
      if (typeof getter === 'function') {
        const value = (bag as Headers).get('accept-language');
        if (typeof value === 'string' && value) return value;
        continue;
      }
      const record = bag as Record<string, unknown>;
      const value = record['accept-language'] ?? record['Accept-Language'];
      if (typeof value === 'string' && value) return value;
    } catch {
      // A header bag that throws on read is not a reason to fail the send.
    }
  }
  return undefined;
}

/**
 * [#32074] How many distinct `AuthManagerOptions.organizationEditions` failures
 * one process reports before it stops logging new ones. Each key is already
 * bounded text, so this is the backstop against a host whose error class names
 * vary without limit: the memo and the error log stay finite whatever an
 * anonymous `/auth/config` caller sends.
 */
const MAX_REPORTED_ORGANIZATION_EDITION_FAILURES = 32;

/** Whether a host answer is a promise-like value (a `then` method), which a synchronous option must not answer. */
function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function')
    && value !== null
    && typeof (value as { then?: unknown }).then === 'function'
  );
}

/** [#24243] The standard ADR-0112 code the slug guard's read fault answers with — the status's own name. */
const SLUG_GUARD_READ_FAULT_CODE: StandardErrorCode = 'SERVICE_UNAVAILABLE';

/**
 * [#21941] The organization slug guard's answer when one of its own reads
 * cannot answer: `503 SERVICE_UNAVAILABLE`, the existing ADR-0112 code for a
 * store that is temporarily down.
 *
 * Not the guard's `403 FORBIDDEN`: a read that could not answer is not a
 * verdict about the slug change, so it must not wear the refusal's words — and
 * never "allowed", which is what swallowing the fault used to answer. The
 * driver's own failure rides `cause`, so its diagnostic is not lost.
 */
export async function slugGuardReadFaultApiError(object: string, cause: unknown): Promise<Error> {
  const { APIError } = await import('better-auth/api');
  const err = new APIError('SERVICE_UNAVAILABLE', {
    message:
      `The organization slug guard could not read \`${object}\`, so whether this organization has an ` +
      `active environment was never determined, and the slug was not changed. ` +
      `This is a server-side outage, not a refusal of the new slug: retry once the data store is reachable.`,
    code: SLUG_GUARD_READ_FAULT_CODE,
  });
  (err as { cause?: unknown }).cause = cause;
  return err;
}

// [#24243, ADR-0112] The organization plugin's hook refusals, one code each, so
// a client (the console's organization and Invite User dialogs among them)
// branches on the code and never on the prose. A registered code is typed
// `RegisteredErrorCode` and a standard one `StandardErrorCode`, so a removed or
// misspelled ledger row fails `tsc` here instead of shipping a code
// `ApiErrorSchema` rejects.

/** `beforeCreateOrganization`: the reserved `__global__` id or slug (ADR-0120 D3), a value the request may not carry. */
export const ORGANIZATION_RESERVED_IDENTIFIER_CODE: StandardErrorCode = 'VALIDATION_ERROR';
/** `beforeCreateOrganization`: the effective tenancy posture enforces no organization wall, so no caller may create one. */
export const ORGANIZATION_CREATION_DISABLED_CODE: RegisteredErrorCode = 'ORGANIZATION_CREATION_DISABLED';
/** `beforeCreateInvitation`: placement intent, and no delegated-administration runtime to authorize it. */
export const INVITE_PLACEMENT_UNSUPPORTED_CODE: RegisteredErrorCode = 'INVITE_PLACEMENT_UNSUPPORTED';
/** `beforeCreateInvitation`: the delegated-administration gate's own verdict that the placement is outside the issuer's scope. */
export const INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE_CODE: RegisteredErrorCode = 'INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE';
/** `beforeCreateInvitation`: the placement check failed before the gate reached a verdict — the status's own name. */
const INVITE_PLACEMENT_READ_FAULT_CODE: StandardErrorCode = 'SERVICE_UNAVAILABLE';
/** `beforeUpdateOrganization`: a change to a new slug while the organization has an active environment. */
export const ORGANIZATION_SLUG_LOCKED_CODE: RegisteredErrorCode = 'ORGANIZATION_SLUG_LOCKED_BY_ACTIVE_ENVIRONMENTS';

/**
 * [#24243] Is this throw out of `assertIssuable` the delegated-administration
 * gate's own refusal? The service's contract is that the gate refuses with its
 * `PermissionDeniedError` (`invitation-placement.ts`), whose ADR-0112 code is
 * `PERMISSION_DENIED`, or, when the reason describes the issuer's own scope (a
 * unit outside the subtree, a set off the allowlist), its
 * `DelegationScopeViolationError`, code `DELEGATION_SCOPE_VIOLATION` (#26189).
 * Both are the gate's verdict. Read by code, structurally, because plugin-auth
 * has no runtime dependency on plugin-security (see
 * {@link InvitationPlacementServiceLike}).
 */
export function isInvitationPlacementGateRefusal(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  return code === 'PERMISSION_DENIED' || code === 'DELEGATION_SCOPE_VIOLATION';
}

/**
 * [#24243] The invitation placement check's answer when it failed BEFORE the
 * gate reached a verdict: `503 SERVICE_UNAVAILABLE`, as the role cap's read
 * fault answers ({@link invitationRoleCapReadFaultApiError}). `assertIssuable`
 * resolves the issuer's grants from the store before it runs the gate, and a
 * store that cannot answer throws there (`AuthzStoreUnavailableError`).
 *
 * Not `403 INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE`: that code is the gate's own
 * verdict, and a check that failed reached none, so it must not wear the
 * refusal's code. Still fail-closed: the throw ends the endpoint, so no
 * invitation row is written. The thrown failure rides `cause`, and its message
 * is not relayed, so a driver's text does not reach the caller.
 */
export async function invitationPlacementReadFaultApiError(cause: unknown): Promise<Error> {
  const { APIError } = await import('better-auth/api');
  const err = new APIError('SERVICE_UNAVAILABLE', {
    message:
      'The invitation placement check failed before it reached a verdict, so whether the issuer may ' +
      'place this invitation was never determined, and no invitation was created. This is a ' +
      'server-side outage, not a refusal of the placement: retry once the data store is reachable.',
    code: INVITE_PLACEMENT_READ_FAULT_CODE,
  });
  (err as { cause?: unknown }).cause = cause;
  return err;
}

/**
 * [#24166, ruling 6232069920 A] The access-token claim that carries the
 * organization an OAuth consent bound. Minted by `customAccessTokenClaims` on
 * the embedded authorization server and read back by
 * {@link AuthManager.verifyMcpAccessToken} — one spelling for both ends.
 */
export const OAUTH_ORGANIZATION_CLAIM = 'organization_id';

/**
 * [#24166] The organization an OAuth consent binds: the consenting session's
 * active organization, or `undefined` when it has none.
 *
 * Reads the session the installed provider hands `postLogin.consentReferenceId`
 * — the session of record, by better-auth's field name — and nothing else, so
 * neither the authorize request nor the client can choose the value. An empty
 * or non-string value is no organization: the consent then binds none and the
 * token carries no claim, which is the ruled outcome for a user with no
 * organization, never a guessed or default one.
 */
export function consentOrganizationOf(session: Record<string, unknown> | null | undefined): string | undefined {
  const organizationId = session?.activeOrganizationId;
  return typeof organizationId === 'string' && organizationId ? organizationId : undefined;
}

export class AuthManager {
  private auth: Auth<any> | null = null;
  /**
   * [#17176] The build currently in flight, so `getOrCreateAuth()` is
   * single-flight.
   *
   * `this.auth` alone cannot serialise the build: it is assigned only AFTER
   * `createAuthInstance()` resolves, and that function awaits a dynamic
   * `import('better-auth')`, `buildPluginList()`, `resolvePasswordHasher()`
   * and finally better-auth's own `$context`. Every caller that arrives inside
   * that window still reads `this.auth === null` and starts its own build, so
   * N overlapping callers construct N better-auth instances — measured, three
   * concurrent `getAuthInstance()` calls returned three distinct instances.
   *
   * The boot has such callers: `auth-plugin.ts` fires
   * `registerOidcDiscoveryRoutes()` with `void` from its route-mounting
   * `kernel:ready` hook (that hook returns while the call is still pending)
   * and a later `kernel:ready` hook reads the instantiated social providers
   * off the instance for the account-issuer backfill.
   *
   * Duplicate instances are not merely wasteful. Each one runs every
   * better-auth plugin's `init`, and `@better-auth/oauth-provider` seeds the
   * RFC 8707 `sys_oauth_resource` row from there. Its seed is already
   * check-then-insert (`findOne` by `identifier`, then `create` only on a
   * miss) with the UNIQUE refusal caught as its documented
   * concurrent-process fallback — so on a warm database every instance finds
   * the row and inserts nothing, but on a FRESH one all N miss together and
   * all N insert, and the unique index refuses N - 1 of them. That refusal is
   * the `Insert operation failed {object: sys_oauth_resource}` line on the
   * first boot of a fresh project.
   *
   * ⛔ The cure is not a quieter log and not an upsert: it is not doing the
   * work twice. Holding the in-flight promise makes the seed run once per
   * process on every driver, because there is only ever one plugin `init` to
   * run it.
   */
  private authBuild: Promise<Auth<any>> | null = null;
  private config: AuthManagerOptions;
  /**
   * [#20389] Whether the DEPLOYMENT declared email verification off — the
   * constructor config, or a later `applyConfigPatch()` whose
   * `requireEmailVerification` came from the deployment (host code, or an
   * `OS_AUTH_REQUIRE_EMAIL_VERIFICATION` env override) rather than from a value
   * stored in the settings console. Under posture `open` an explicit `false`
   * is honoured only while this is true: the console can agree with the
   * deployment's opt-out, never make one (`assertAudienceConfig`).
   */
  private deploymentDeclaredVerificationOff: boolean;
  /**
   * [#41662] The deployment's own `oidcProviders` list apart from the entries
   * plugins added through {@link addOidcProvider}; `config.oidcProviders` is
   * what is served of the two (`auth-manager-oidc-contributions.ts`).
   */
  private readonly oidcContributions: OidcContributionState;
  /**
   * [#3653] The auth secret, resolved ONCE per manager. `generateSecret()`'s
   * dev fallback is `'dev-secret-' + Date.now()` — a fresh value per call — so
   * every consumer that needs the same key material (better-auth's own
   * `secret` and the SCIM credential digests, which are keyed HMACs over it)
   * must read this memo rather than re-resolving.
   */
  private resolvedAuthSecret?: string;
  /**
   * [#8289] The org-role ac map handed to the `organization` plugin as `roles`
   * (`undefined` → the plugin runs on better-auth's `defaultRoles`). Stashed at
   * plugin-build time because `assertRemoveMemberPermitted` has to ask the
   * vendor's own `hasPermission` the same question the route will, and the
   * global before-hook runs BEFORE the org plugin shims `ctx.context.orgOptions`
   * into scope — so the map is not reachable from `ctx` at that point.
   */
  private orgRolesMap: Record<string, any> | undefined;
  /**
   * [#24948] The last-administrator guard's question about an organization
   * delete (`LastAdminGuardHandle.judgeOrganizationDelete`), handed over by
   * `AuthPlugin` once the guard is registered. Absent on a composition without
   * the guard, where the Default Organization has no such protection to move.
   */
  private organizationDeleteStandingJudge?: (organizationId: string) => Promise<void>;

  /** [#24948] See {@link organizationDeleteStandingJudge}. */
  setOrganizationDeleteStandingJudge(judge: (organizationId: string) => Promise<void>): void {
    this.organizationDeleteStandingJudge = judge;
  }

  /**
   * [#30300] The sign-in method floor's question about an identity-provider
   * delete (`sign-in-method-floor.ts` `ssoProviderDeleteRefusal`), handed over
   * by `AuthPlugin`, which holds what the floor reads beyond this manager (the
   * host's sign-in handoff, the boot's provider credentials). Absent on a
   * manager no plugin composed, where nothing judges the delete.
   */
  private ssoProviderDeleteFloor?: (providerId: string, locale?: string) => Promise<SsoProviderDeleteRefusal | undefined>;

  /** @internal [#30300] See {@link ssoProviderDeleteFloor}; called by `AuthPlugin`. */
  setSsoProviderDeleteFloor(
    judge: (providerId: string, locale?: string) => Promise<SsoProviderDeleteRefusal | undefined>,
  ): void {
    this.ssoProviderDeleteFloor = judge;
  }
  // ADR-0069 — cached "does any org require MFA" flag (per-org tightening).
  // Refreshed lazily with a TTL so isAuthGateActive() stays synchronous + cheap.
  private _orgMfaCache: { value: boolean; at: number } = { value: false, at: 0 };
  private _orgMfaRefreshing = false;
  // [ADR-0069 TL;DR 6] Where each organization's own access policy is read
  // (`access_policy` settings, scope `tenant`), set by `AuthPlugin` once the
  // settings service is bound; unset, every organization reads as setting
  // nothing and the deployment's values alone hold.
  private orgAccessPolicySource: OrganizationAccessPolicySource | undefined;
  /** The screen watermark's switch, when the composition offers one ({@link setScreenWatermarkSource}). */
  private screenWatermarkSource: ScreenWatermarkSource | undefined;
  // Per-organization policy, read through `orgAccessPolicySource`, kept for
  // ORG_ACCESS_POLICY_TTL_MS and dropped whenever the namespace changes.
  private readonly _orgAccessPolicyCache = new Map<string, { policy: OrganizationAccessPolicy; at: number }>();
  // [#42463] The policy read on the wire per organization: a request that
  // misses the cache while one is in flight shares it, so a burst of requests
  // after the entry lapsed pays one read. Dropped with the cache on a
  // namespace change, so a request after the change reads anew.
  private readonly _orgAccessPolicyReads = new Map<string, Promise<OrganizationAccessPolicy>>();
  private _orgAccessPolicyReadFailureNoted = false;
  // #2766 V1 — cached "does any user have must_change_password set" flag, so
  // the admin-issued temp-password gate activates without making
  // isAuthGateActive() (and thus every request's extra session read) hot in
  // deployments that never use the feature. Same lazy-TTL pattern as
  // _orgMfaCache; primed synchronously by noteMustChangePasswordIssued() on
  // the node that issues a flag (other nodes catch up within the TTL).
  private _mustChangeCache: { value: boolean; at: number } = { value: false, at: 0 };
  private _mustChangeRefreshing = false;
  // [#30201] Set the first time the MFA gate meets a requirement it does not
  // enforce because no one can enroll (see `noteMfaRequirementWithoutEnrollment`),
  // so the warning is said once per manager, not once per request.
  private _mfaWithoutEnrollmentNoted = false;
  // Optional auth features whose better-auth plugin failed to initialize and
  // was skipped so core auth stays up (feature key → error message). Rebuilt
  // by every buildPluginList() run; see addOptionalPlugin().
  private degradedFeatures = new Map<string, string>();

  // #3585 — "can this host do Ed25519?", asked of WebCrypto once per manager.
  // Memoized because the answer is a fixed property of the runtime, not of a
  // registry that is still filling: nothing can register Ed25519 support later
  // in the boot, so caching the verdict cannot go stale (contrast the
  // startup-registry-verdict rule in AGENTS.md, which is about the opposite
  // case).
  private ed25519ProbeResult?: Promise<boolean>;
  // Emitted at most once per instance build: a host that cannot sign says so on
  // the first /get-session failure, not on every request.
  private jwtSigningFailureReported = false;

  /**
   * Result of the dev-only admin seed (set by `AuthPlugin.maybeSeedDevAdmin`
   * when it provisions the well-known admin, or re-armed on a later boot while
   * that account still carries the default password). The `serve` command
   * reads this after boot to surface the credentials in the startup banner.
   * Undefined when no seed ran (production, opt-out, or [#14157] a database
   * that already carries a login).
   */
  public devSeedResult?: { email: string; password: string };

  constructor(config: AuthManagerOptions) {
    this.config = config;

    // #4808 — reject an unenforceable OTP cooldown HERE, at boot
    // (`AuthPlugin.init()` constructs this manager), rather than at the first
    // send: the guard itself is built lazily, so without this the operator
    // would learn about a bad throttle from a 500 on `/phone-number/send-otp`.
    // Values within the bound are enforced at their declared length — the
    // history retention follows the cooldown; see otp-send-guard.ts.
    assertOtpCooldownSeconds(config.phoneOtp?.cooldownSeconds);

    // [#11739] Audience posture — ENTRY validation, at boot, for the same
    // reason as the OTP guard above: an unusable audience declaration must
    // refuse the boot loudly, not surface as a 403 on the first sign-up.
    // Off-vocabulary postures, inert declarations (ADR-0078) and the
    // email_domain-with-verification-off contradiction are all refused here;
    // `applyConfigPatch` runs the same assertion on the merged result so no
    // entry path can smuggle an invalid declaration past boot. [#20389] The
    // constructor config IS the deployment's declaration, so under `open` its
    // explicit `requireEmailVerification: false` is honoured.
    this.deploymentDeclaredVerificationOff = config.emailAndPassword?.requireEmailVerification === false;
    this.oidcContributions = newOidcContributionState(config.oidcProviders);
    assertAudienceConfig(config.audience, config.emailAndPassword, { verificationDeclaredBy: 'deployment' });

    // [#13816] SCIM ⇄ admin coherence — same boot-loudly rationale as the two
    // asserts above: effective SCIM with an explicit `plugins.admin: false`
    // is a contradiction (ADR-0134 routes SCIM deprovisioning through the
    // admin plugin), refused here rather than mounting SCIM whose
    // active:false path is silently broken. `applyConfigPatch` re-runs it on
    // the merged result, and `buildPluginList()` re-checks for env vars that
    // appear after boot.
    assertScimAdminCoherence(config.plugins);

    // Direct sign-in: an off-vocabulary local sign-in path refuses the boot
    // loudly (`resolveDirectSignIn` throws) instead of quietly opening or
    // closing the sign-in page.
    this.directSignInSetting();

    // A completed password reset ends the account's other sessions, always;
    // the retired `emailAndPassword.revokeSessionsOnPasswordReset` is refused
    // here at any value, at boot, rather than silently ignored
    // (`password-reset-ends-sessions.ts`). `applyConfigPatch` re-runs it on the
    // merged result.
    assertPasswordResetEndsSessions(config.emailAndPassword);

    // The mobile sign-in hand-off's registered app schemes — same
    // boot-loudly rationale: an entry that is not a reverse-domain app scheme
    // is refused here, never dropped (`one-time-token-handoff.ts`).
    // `applyConfigPatch` re-runs it on the merged result.
    assertTrustedAppSchemes(config.trustedAppSchemes);

    // ADR-0069 D5 — the deployment's own allow-list, same boot-loudly
    // rationale: an entry that names no range is refused here, never dropped
    // (`assertAllowedIpRanges`). `applyConfigPatch` deliberately does NOT re-run
    // it: there a refusal keeps the standing list in force instead of the one
    // the settings binding applies, and the standing list can admit addresses
    // the stored one does not. A stored or env-pinned entry that names no range
    // matches no address at the gate instead (`ipMatchesRange`), and the
    // binding names it.
    assertAllowedIpRanges(config.allowedIpRanges);
    // ADR-0069 D5 — the deployment's `server.trustProxy`, same rationale: the
    // bare `true` and a malformed trusted-network form are refused here, never
    // read as "trust nobody" (`readTrustProxy`).
    readTrustProxy(config.trustProxy);
    // [ADR-0069 D3] The retired boolean MFA option is refused, never dropped:
    // dropped, a host that still passes it would run with no requirement and
    // nothing would say so (`assertMfaRequirementOptions`).
    assertMfaRequirementOptions(config);
    // Sessions live in the database: the retired host session store
    // (`secondaryStorage`) is refused here, never dropped
    // (`host-session-cache-retired.ts`). `applyConfigPatch` runs it on the patch.
    assertNoHostSessionCache(config);
    // [ADR-0166 D2, D6 T8] The `oidcProviders` entries, same boot-loudly
    // rationale: a function field that is not a function, a reserved
    // authorization parameter and a `storeTokens` with no `getToken` are
    // refused here, never dropped (`oidc-provider-entries.ts`). An
    // `auth:configure` handler's entry is judged too: the hook fires before
    // this manager is built. `applyConfigPatch` re-runs it on the merged result.
    assertOidcProviderEntries(config.oidcProviders);
    // ADR-0166 D1 rules 3 and 6: a host's `accountLinking.allowDifferentEmails`
    // (plugin-auth holds that switch), a `linkByIdentity` entry without
    // `disableSignUp: true`, and `linkByIdentity` on the platform identity
    // provider are refused here, never dropped (`identity-link.ts`).
    // `applyConfigPatch` re-runs it on the merged result.
    assertIdentityLinkConfig(config as IdentityLinkConfig);

    // The retired `providers` array is named, not refused: nothing read it,
    // so the deployment runs exactly as it did (`retired-providers-notice.ts`).
    warnRetiredProvidersArray(config, config.logger);

    // WebContainer (StackBlitz) compatibility — install a synchronous
    // AsyncLocalStorage polyfill for better-auth's request-state global
    // BEFORE better-auth ever instantiates its own. See the helper for the
    // full rationale.
    installWebContainerRequestStatePolyfill();

    // [ADR-0131 D3] The self-registration grant settles on the first
    // membership: watch `sys_member` inserts on the engine from boot, so a
    // claim persisted before a restart settles whichever writer binds it.
    this.observeFirstMemberships(config.dataEngine);

    // Use provided auth instance
    if (config.authInstance) {
      this.auth = config.authInstance;
    }
    // Don't create auth instance automatically to avoid database initialization errors
    // It will be created lazily when needed
  }

  /**
   * Get or create the better-auth instance (lazy, and single-flight).
   *
   * Concurrent callers share ONE build — see {@link AuthManager.authBuild} for
   * why an `if (!this.auth)` guard cannot serialise an async initializer and
   * what the duplicate builds cost at boot. A rejected build is not cached:
   * the slot is cleared so the next caller retries, which is the pre-existing
   * behaviour of the un-serialised form.
   */
  private async getOrCreateAuth(): Promise<Auth<any>> {
    if (this.auth) return this.auth;
    if (this.authBuild) return this.authBuild;
    // `build` is only read from callbacks that run after this statement
    // completes, so comparing against it inside them is safe. The comparison
    // is what makes `applyConfigPatch()`'s invalidation stick: a build the
    // patch disowned must not install itself over the new configuration.
    const build: Promise<Auth<any>> = this.createAuthInstance().then(
      (auth) => {
        if (this.authBuild === build) {
          this.auth = auth;
          this.authBuild = null;
        }
        return auth;
      },
      (e) => {
        if (this.authBuild === build) this.authBuild = null;
        throw e;
      },
    );
    this.authBuild = build;
    return build;
  }

  /**
   * Create a better-auth instance from configuration
   */
  private createAuthInstance(): Promise<Auth<any>> {
    // [#25224 cut 14] The body moved to `auth-manager-auth-instance.ts` (see `AuthInstanceHost`).
    const readConfig = () => this.config;
    const readIdpLocale = () => this.idpLocale;
    const host: AuthInstanceHost = {
      admitSignInAttempt: (...a) => this.admitSignInAttempt(...a),
      assertActorNotHeld: (...a) => this.assertActorNotHeld(...a),
      assertAdminRevokeUserSessionIdentifiesRecord: (...a) => this.assertAdminRevokeUserSessionIdentifiesRecord(...a),
      assertOrganizationDeletable: (...a) => this.assertOrganizationDeletable(...a),
      assertPasswordComplexity: (...a) => this.assertPasswordComplexity(...a),
      assertPasswordNotReused: (...a) => this.assertPasswordNotReused(...a),
      assertPhoneOtpSendAllowed: (...a) => this.assertPhoneOtpSendAllowed(...a),
      assertRemoveMemberPermitted: (...a) => this.assertRemoveMemberPermitted(...a),
      assertRevokeSessionIdentifiesRecord: (...a) => this.assertRevokeSessionIdentifiesRecord(...a),
      assertSsoProviderDeletable: (...a) => this.assertSsoProviderDeletable(...a),
      assertSsoProviderDomainFree: (...a) => this.assertSsoProviderDomainFree(...a),
      assertSsoSignOutOfIdpSupported: (...a) => this.assertSsoSignOutOfIdpSupported(...a),
      auditRefusedSignIn: (...a) => this.auditRefusedSignIn(...a),
      buildPluginList: (...a) => this.buildPluginList(...a),
      clearSignInLockout: (...a) => this.clearSignInLockout(...a),
      composeDatabaseHooks: (...a) => this.composeDatabaseHooks(...a),
      get config() { return readConfig(); },
      configuredBasePath: (...a) => this.configuredBasePath(...a),
      createDatabaseConfig: (...a) => this.createDatabaseConfig(...a),
      emailLocaleArg: (...a) => this.emailLocaleArg(...a),
      enforceConcurrentCap: (...a) => this.enforceConcurrentCap(...a),
      existingAddressSignUpAnswersSuccess: (...a) => this.existingAddressSignUpAnswersSuccess(...a),
      externalDirectoryDoorDeps: (...a) => this.externalDirectoryDoorDeps(...a),
      getAppName: (...a) => this.getAppName(...a),
      getAudience: (...a) => this.getAudience(...a),
      getCanonicalOrigin: (...a) => this.getCanonicalOrigin(...a),
      getConsolePageUrl: (...a) => this.getConsolePageUrl(...a),
      getDataEngine: (...a) => this.getDataEngine(...a),
      getEmailService: (...a) => this.getEmailService(...a),
      getAuthContext: (...a) => this.getAuthContext(...a),
      betterAuthEndpointPath: (...a) => this.betterAuthEndpointPath(...a),
      hasExistingUserFor: (...a) => this.hasExistingUserFor(...a),
      get idpLocale() { return readIdpLocale(); },
      implicitLinkRequiresLocalEmailVerified: (...a) => this.implicitLinkRequiresLocalEmailVerified(...a),
      isAuthGateActive: (...a) => this.isAuthGateActive(...a),
      isBootstrapCreation: (...a) => this.isBootstrapCreation(...a),
      isEmailDeliveryLive: (...a) => this.isEmailDeliveryLive(...a),
      isOperatorProvisioning: (...a) => this.isOperatorProvisioning(...a),
      isPlatformAdminUserId: (...a) => this.isPlatformAdminUserId(...a),
      isSsoDomainVerificationEnabled: (...a) => this.isSsoDomainVerificationEnabled(...a),
      isSsoOnlyMode: (...a) => this.isSsoOnlyMode(...a),
      linkingContext: (...a) => this.linkingContext(...a),
      logDurabilityDegradation: (...a) => this.logDurabilityDegradation(...a),
      recordPasswordHistory: (...a) => this.recordPasswordHistory(...a),
      resolveActor: (...a) => this.resolveActor(...a),
      resolveAuthSecret: (...a) => this.resolveAuthSecret(...a),
      resolvePasswordChangeUserId: (...a) => this.resolvePasswordChangeUserId(...a),
      resolvePasswordHasher: (...a) => this.resolvePasswordHasher(...a),
      roleChangeGrantDeps: (...a) => this.roleChangeGrantDeps(...a),
      sendChangeEmailNotice: (...a) => this.sendChangeEmailNotice(...a),
      sendPasswordChangeReminder: (...a) => this.sendPasswordChangeReminder(...a),
      sendPasswordResetNotice: (...a) => this.sendPasswordResetNotice(...a),
      sendExistingAccountSignUpNotice: (...a) => this.sendExistingAccountSignUpNotice(...a),
      settleSignInAttempt: (...a) => this.settleSignInAttempt(...a),
      settleSsoProviderDelete: (...a) => this.settleSsoProviderDelete(...a),
      settleSsoSignOutOfIdp: (...a) => this.settleSsoSignOutOfIdp(...a),
      signUpForcedOff: (...a) => this.signUpForcedOff(...a),
      ssoDiscoveryTrustedOrigins: (...a) => this.ssoDiscoveryTrustedOrigins(...a),
      stampLastLogin: (...a) => this.stampLastLogin(...a),
      stampPasswordChangedAt: (...a) => this.stampPasswordChangedAt(...a),
      storedRecipientLocale: (...a) => this.storedRecipientLocale(...a),
      validateAudienceAdmission: (...a) => this.validateAudienceAdmission(...a),
    };
    return createAuthInstance.call(host);
  }

  /**
   * Detect WebContainer (StackBlitz) and swap in a pure-JS scrypt hasher.
   *
   * better-auth defaults to `@better-auth/utils/password.node`, which calls
   * `node:crypto.scrypt`. WebContainer polyfills that API incompletely and
   * signup throws `TypeError: y.run is not a function`.
   *
   * We can't dynamic-import `@better-auth/utils/password` because that
   * package's `exports` map gates the pure-JS build behind a non-`"node"`
   * condition — Node-the-runtime (which WebContainer reports itself as)
   * always resolves to `password.node.mjs`. So we reimplement the same hash
   * here using `@noble/hashes/scrypt` directly, with byte-identical params
   * (N=16384, r=16, p=1, dkLen=64) and the same `{saltHex}:{keyHex}` storage
   * format. Hashes produced by either implementation verify against the
   * other — no migration needed.
   *
   * Returns `undefined` outside WebContainer so production deployments keep
   * the native (fast) hasher and never load `@noble/hashes`.
   */
  private resolvePasswordHasher(): Promise<
    { hash: (password: string) => Promise<string>; verify: (args: { hash: string; password: string }) => Promise<boolean> } | undefined
  > {
    // [#25224 cut 11] The body moved to `auth-manager-password-hasher.ts`; it reads no member of this class.
    return resolvePasswordHasher();
  }

  /**
   * Construct one OPTIONAL better-auth plugin, isolating failures.
   *
   * The 15.1.0 incident: `@better-auth/oauth-provider` threw during
   * construction (`Cannot set properties of undefined (setting 'modelName')`)
   * and, because the better-auth instance is (re)built lazily per request,
   * EVERY auth endpoint — sign-up, sign-in, get-session — returned 500. One
   * optional federation feature must never take down core email/password +
   * session auth, so a throwing optional plugin is skipped with a loud
   * console.error and recorded in `degradedFeatures` (surfaced via
   * getDegradedAuthFeatures(); the OIDC discovery mount checks it).
   *
   * `build` may return one plugin or an array that must land atomically
   * (e.g. jwt + oauthProvider): on failure NOTHING from the unit is pushed.
   */
  private addOptionalPlugin(
    plugins: any[],
    feature: string,
    build: () => Promise<any | any[]>,
  ): Promise<void> {
    // [#25224 cut 6] The body moved to `auth-manager-plugin-assembly.ts` (see `PluginAssemblyHost`).
    const readDegradedFeatures = () => this.degradedFeatures;
    const host: Pick<PluginAssemblyHost, 'degradedFeatures'> = {
      get degradedFeatures() { return readDegradedFeatures(); },
    };
    return addOptionalPlugin.call(host, plugins, feature, build);
  }

  /**
   * Optional auth features that are not working on this instance. Empty when
   * the instance is healthy (or not built yet). Reset by every plugin-list
   * build.
   *
   * Most keys match the `AuthPluginConfig` flag names (`oidcProvider`, `sso`,
   * `scim`, …) and mean "the better-auth plugin threw during initialization
   * and was skipped" (see addOptionalPlugin). One key is finer-grained:
   * `jwtSigning` is recorded at REQUEST time when the jwt plugin constructed
   * fine but could not actually sign (#3585) — the plugin's endpoints are
   * mounted, they just cannot mint a token.
   */
  /**
   * The app schemes the mobile sign-in hand-off may redirect a token to,
   * normalised — the same reading the plugin list mounts the one-time-token
   * plugin from, so the route and the plugin cannot disagree.
   */
  getRegisteredAppSchemes(): string[] {
    return registeredAppSchemesOf(this.config);
  }

  getDegradedAuthFeatures(): Array<{ feature: string; error: string }> {
    return Array.from(this.degradedFeatures, ([feature, error]) => ({ feature, error }));
  }

  /**
   * Construct better-auth's `jwt` plugin with an algorithm this host can
   * actually use, and with the `/get-session` header hook made non-fatal.
   *
   * Two independent defects are closed here; see `jwt-key-algorithm.ts` for
   * the full analysis of better-auth's key selection.
   *
   * 1. **Algorithm choice.** better-auth defaults to EdDSA/Ed25519, which
   *    `crypto.subtle.generateKey` rejects on hosts without it (WebContainer).
   *    We probe the capability once and pin `keyPairConfig` explicitly.
   * 2. **Existing EdDSA keys.** `resolveSigningKey` falls back to *any* stored
   *    key when none matches the configured algorithm, so a deployment that
   *    already minted an EdDSA key would still die in `importJWK` after the
   *    fallback. On a host without Ed25519 the `adapter.getJwks` keyring seam
   *    hides unusable keys, so they are not offered at all and a fresh ES256
   *    key is minted instead. Rows are hidden, never deleted — moving back to
   *    a host with Ed25519 restores them.
   *
   * The same seam carries the signing-key read cache on every host (#24061,
   * `signing-key-read-cache.ts`): the keyring is held across requests only
   * until a `sys_jwks` write passes the engine or its TTL lapses.
   *
   * Belt-and-braces, on every host: a signing failure degrades the
   * `set-auth-jwt` header instead of 500ing `/get-session`, and the header is
   * signed only for an HTTP `/get-session` — an in-process `auth.api.getSession`
   * read discards it, so it no longer pays the key read and the signature
   * (#24061; see `protectGetSessionJwtHook`).
   */
  private buildJwtPlugin(jwt: (options: any) => any): Promise<any> {
    // [#25224 cut 6] The body moved to `auth-manager-plugin-assembly.ts` (see `PluginAssemblyHost`).
    const readConfig = () => this.config;
    const readEd25519ProbeResult = () => this.ed25519ProbeResult;
    const writeEd25519ProbeResult = (v: AuthManager['ed25519ProbeResult']) => { this.ed25519ProbeResult = v; };
    const host: Pick<PluginAssemblyHost, 'config' | 'ed25519ProbeResult' | 'reportJwtSigningFailure'> = {
      get config() { return readConfig(); },
      get ed25519ProbeResult() { return readEd25519ProbeResult(); },
      set ed25519ProbeResult(v) { writeEd25519ProbeResult(v); },
      reportJwtSigningFailure: (...a) => this.reportJwtSigningFailure(...a),
    };
    return buildJwtPlugin.call(host, jwt);
  }

  /**
   * Record + announce a `/get-session` JWT signing failure exactly once.
   *
   * Functional degradation (AGENTS.md degradation-log-levels): nothing that
   * claimed to persist was lost, the session itself is valid and returned
   * normally — only the optional `set-auth-jwt` enrichment header is missing.
   * It is logged at `error` rather than `warn` for the same reason
   * addOptionalPlugin does: an auth feature the deployment asked for is not
   * delivering, and the operator has to act.
   */
  private reportJwtSigningFailure(error: unknown, alg: string): void {
    // [#25224 cut 6] The body moved to `auth-manager-plugin-assembly.ts` (see `PluginAssemblyHost`).
    const readDegradedFeatures = () => this.degradedFeatures;
    const readJwtSigningFailureReported = () => this.jwtSigningFailureReported;
    const writeJwtSigningFailureReported = (v: AuthManager['jwtSigningFailureReported']) => { this.jwtSigningFailureReported = v; };
    const host: Pick<PluginAssemblyHost, 'degradedFeatures' | 'jwtSigningFailureReported'> = {
      get degradedFeatures() { return readDegradedFeatures(); },
      get jwtSigningFailureReported() { return readJwtSigningFailureReported(); },
      set jwtSigningFailureReported(v) { writeJwtSigningFailureReported(v); },
    };
    return reportJwtSigningFailure.call(host, error, alg);
  }

  /**
   * Build the list of better-auth plugins based on AuthPluginConfig flags.
   *
   * Each plugin that introduces its own database tables is configured with
   * a `schema` option containing the appropriate snake_case field mappings,
   * so that `createAdapterFactory` transforms them automatically.
   *
   * Failure semantics — two tiers, chosen per plugin below:
   *
   *   CORE (construction failure fails the whole instance — better a hard
   *   500 than silently weakened auth):
   *     • bearer        — token auth for every non-cookie API client.
   *     • twoFactor     — skipping it would let accounts WITH 2FA enrolled
   *                       sign in on password alone (fail-open).
   *     • haveIBeenPwned— operator explicitly opted into breached-password
   *                       rejection; dropping it silently relaxes policy.
   *     • customSession — carries positions[]/isPlatformAdmin and the
   *                       ADR-0069 authGate (password expiry, enforced MFA);
   *                       without it authorization and policy gates vanish.
   *
   *   OPTIONAL (skipped on failure via addOptionalPlugin — feature 404s,
   *   core auth stays up): organization, admin, phoneNumber, magicLink,
   *   genericOAuth, jwt+oauthProvider, sso, scim, deviceAuthorization.
   */
  private buildPluginList(): Promise<any[]> {
    // [#25224 cut 16] The body moved to `auth-manager-plugin-list.ts` (see `PluginListHost`).
    const readConfig = () => this.config;
    const readDegradedFeatures = () => this.degradedFeatures;
    const readJwtSigningFailureReported = () => this.jwtSigningFailureReported;
    const writeJwtSigningFailureReported = (v: AuthManager['jwtSigningFailureReported']) => { this.jwtSigningFailureReported = v; };
    const readOrgRolesMap = () => this.orgRolesMap;
    const writeOrgRolesMap = (v: AuthManager['orgRolesMap']) => { this.orgRolesMap = v; };
    const host: PluginListHost = {
      addOptionalPlugin: (...a) => this.addOptionalPlugin(...a),
      buildJwtPlugin: (...a) => this.buildJwtPlugin(...a),
      computeAuthGate: (...a) => this.computeAuthGate(...a),
      get config() { return readConfig(); },
      get degradedFeatures() { return readDegradedFeatures(); },
      deliverPhoneOtp: (...a) => this.deliverPhoneOtp(...a),
      emailLocaleArg: (...a) => this.emailLocaleArg(...a),
      enforceSessionControls: (...a) => this.enforceSessionControls(...a),
      getAppName: (...a) => this.getAppName(...a),
      getAudience: (...a) => this.getAudience(...a),
      getAuthContext: (...a) => this.getAuthContext(...a),
      getConsolePageUrl: (...a) => this.getConsolePageUrl(...a),
      getDataEngine: (...a) => this.getDataEngine(...a),
      getEmailService: (...a) => this.getEmailService(...a),
      getMcpResourceUrl: (...a) => this.getMcpResourceUrl(...a),
      getApi: (...a) => this.getApi(...a),
      isPlatformAdminUserId: (...a) => this.isPlatformAdminUserId(...a),
      isSsoOnlyMode: (...a) => this.isSsoOnlyMode(...a),
      get jwtSigningFailureReported() { return readJwtSigningFailureReported(); },
      set jwtSigningFailureReported(v) { writeJwtSigningFailureReported(v); },
      multiOrgPostureEffective: (...a) => this.multiOrgPostureEffective(...a),
      get orgRolesMap() { return readOrgRolesMap(); },
      set orgRolesMap(v) { writeOrgRolesMap(v); },
      reconcileScimUserLifecycle: (...a) => this.reconcileScimUserLifecycle(...a),
      resolveAuthSecret: (...a) => this.resolveAuthSecret(...a),
      resolveMembershipRole: (...a) => this.resolveMembershipRole(...a),
      resolveTwoFactorAccountLockout: (...a) => this.resolveTwoFactorAccountLockout(...a),
      screenWatermarkFor: (...a) => this.screenWatermarkFor(...a),
      assertPasswordNotReused: (...a) => this.assertPasswordNotReused(...a),
      recordPasswordHistory: (...a) => this.recordPasswordHistory(...a),
      stampPasswordChangedAt: (...a) => this.stampPasswordChangedAt(...a),
      storedRecipientLocale: (...a) => this.storedRecipientLocale(...a),
      validateAudienceAdmission: (...a) => this.validateAudienceAdmission(...a),
    };
    return buildPluginList.call(host);
  }

  /**
   * Create database configuration using ObjectQL adapter
   *
   * better-auth resolves the `database` option as follows:
   * - `undefined`            → in-memory adapter
   * - `typeof fn === "function"` → treated as `DBAdapterInstance`, called with `(options)`
   * - otherwise              → forwarded to Kysely adapter factory (pool/dialect)
   *
   * A raw `CustomAdapter` object would fall into the third branch and fail
   * silently.  We therefore wrap the ObjectQL adapter in a factory function
   * so it is correctly recognised as a `DBAdapterInstance`.
   */
  private createDatabaseConfig(): Promise<any> {
    // [#25224 cut 7] The body moved to `auth-manager-database-secret.ts` (see `DatabaseSecretHost`).
    const readConfig = () => this.config;
    const host: Pick<DatabaseSecretHost, 'config' | 'stageUserCreatedInRequest' | 'getSessionReadCache'> = {
      get config() { return readConfig(); },
      stageUserCreatedInRequest: (...a) => this.stageUserCreatedInRequest(...a),
      getSessionReadCache: () => this.getSessionReadCache(),
    };
    return createDatabaseConfig.call(host);
  }

  /**
   * Generate a secure secret if not provided
   */
  /** The auth secret, resolved once — see {@link resolvedAuthSecret}. */
  private resolveAuthSecret(): string {
    // [#25224 cut 7] The body moved to `auth-manager-database-secret.ts` (see `DatabaseSecretHost`).
    const readConfig = () => this.config;
    const readResolvedAuthSecret = () => this.resolvedAuthSecret;
    const writeResolvedAuthSecret = (v: AuthManager['resolvedAuthSecret']) => { this.resolvedAuthSecret = v; };
    const host: Pick<DatabaseSecretHost, 'config' | 'generateSecret' | 'resolvedAuthSecret'> = {
      get config() { return readConfig(); },
      generateSecret: (...a) => this.generateSecret(...a),
      get resolvedAuthSecret() { return readResolvedAuthSecret(); },
      set resolvedAuthSecret(v) { writeResolvedAuthSecret(v); },
    };
    return resolveAuthSecret.call(host);
  }

  private generateSecret(): string {
    // [#25224 cut 7] The body moved to `auth-manager-database-secret.ts`; it reads no member of this class.
    return generateSecret();
  }

  /**
   * Update the base URL at runtime.
   *
   * This **must** be called before the first request triggers lazy
   * initialisation of the better-auth instance — typically from a
   * `kernel:ready` hook where the actual server port is known.
   *
   * If the auth instance has already been created this is a no-op and
   * a warning is emitted.
   */
  setRuntimeBaseUrl(url: string): void {
    // [#17176] A build already IN FLIGHT counts as created: it has read (or is
    // about to read) the standing config, and it is now the one instance every
    // later caller receives. Reporting only on `this.auth` would let this
    // silently no-op instead of saying so.
    if (this.auth || this.authBuild) {
      console.warn(
        '[AuthManager] setRuntimeBaseUrl() called after the auth instance was already created — ignoring. ' +
        'Ensure this method is called before the first request.',
      );
      return;
    }
    this.config = { ...this.config, baseUrl: url };
  }

  /**
   * [#40836] Hand the manager the kernel's public-origin resolver: from now on
   * every Console page link and better-auth's `baseURL` are built under its
   * answer, the `baseUrl` option serving only when it answers none
   * (`auth-public-origin.ts`). `AuthPlugin` calls it in `init()`, before it
   * binds the private route table, so both route tables read one origin; the
   * accessor is called at request time, never in `init()`.
   */
  setPublicOrigin(origins: () => PublicOriginService): void {
    this.config = { ...this.config, publicOrigin: origins };
  }

  /**
   * Merge runtime configuration into the manager.
   *
   * Settings-backed auth policy can change after the manager is constructed.
   * better-auth itself is created lazily, so changing config before the first
   * request is enough. If an instance already exists, reset it so the next
   * request rebuilds with the new policy.
   *
   * An `allowedIpRanges` entry that names no range ({@link parseIpRange}) is
   * applied as given, not refused as the constructor refuses it: a refusal here
   * would keep the standing list in force, and that list can admit addresses
   * the new one does not. The entry matches no address at the gate
   * ({@link isClientIpAllowed}), so the list admits only what its other
   * entries admit, and none at all when it has none. This method logs nothing
   * for it: the settings binding, which applies the stored list through here,
   * names such an entry at `error`, and a host that patches the list itself is
   * the one that has to say so.
   */
  applyConfigPatch(
    patch: Partial<AuthManagerOptions>,
    options: {
      /**
       * [#20389] Who declared the patch's `emailAndPassword.requireEmailVerification`.
       * Defaults to `deployment` (host code); the settings binding passes
       * `console` for a value an administrator stored, and `deployment` for an
       * `OS_AUTH_REQUIRE_EMAIL_VERIFICATION` env override.
       */
      requireEmailVerificationFrom?: VerificationDeclarant;
    } = {},
  ): void {
    assertMfaRequirementOptions(patch);
    assertNoHostSessionCache(patch);
    const next: AuthManagerOptions = {
      ...this.config,
      ...patch,
      ...(patch.emailAndPassword
        ? {
          emailAndPassword: {
            ...(this.config.emailAndPassword ?? {}),
            ...patch.emailAndPassword,
          },
        }
        : {}),
      ...(patch.plugins
        ? {
          plugins: {
            ...(this.config.plugins ?? {}),
            ...patch.plugins,
          },
        }
        : {}),
    };

    if ('socialProviders' in patch) {
      next.socialProviders = patch.socialProviders;
    }

    // [#11739] The audience declaration replaces WHOLE (never a deep merge —
    // a posture switch changes which sibling keys are even legal, so merging
    // stale domains under a new posture would manufacture the inert shapes
    // the entry validation refuses). Validate the MERGED result before it
    // becomes current: a patch that would leave the audience configuration
    // unusable — off-vocabulary posture, inert keys, verification
    // contradiction — is refused loudly here and the standing config keeps
    // ruling (the settings-boundary posture of #5152: reject, never coerce).
    if ('audience' in patch) {
      next.audience = patch.audience;
    }
    // [#20389] A patch that sets `requireEmailVerification` from the
    // deployment re-declares the deployment's opt-out; one from the console
    // leaves it as it stood (the console can agree with it, never make it).
    const deploymentDeclaredVerificationOff =
      patch.emailAndPassword !== undefined &&
      'requireEmailVerification' in patch.emailAndPassword &&
      (options.requireEmailVerificationFrom ?? 'deployment') === 'deployment'
        ? patch.emailAndPassword.requireEmailVerification === false
        : this.deploymentDeclaredVerificationOff;
    if ('audience' in patch || 'emailAndPassword' in patch) {
      assertAudienceConfig(next.audience, next.emailAndPassword, {
        verificationDeclaredBy: deploymentDeclaredVerificationOff ? 'deployment' : 'console',
      });
    }
    // [#13816] Same entry validation the constructor runs, on the MERGED
    // plugins block: a patch must not be able to smuggle the
    // scim-with-admin-declined contradiction past boot. Refused loudly here
    // and the standing config keeps ruling.
    if ('plugins' in patch) {
      assertScimAdminCoherence(next.plugins);
    }
    // Same entry validation the constructor runs, on the MERGED block: a patch
    // cannot write the retired `revokeSessionsOnPasswordReset`, at any value.
    // Refused loudly and the standing config keeps ruling.
    if ('emailAndPassword' in patch) {
      assertPasswordResetEndsSessions(next.emailAndPassword);
    }
    if ('trustedAppSchemes' in patch) {
      assertTrustedAppSchemes(next.trustedAppSchemes);
    }
    // [ADR-0166 D2] Same entry validation the constructor runs, on the merged
    // list: a patch cannot bring in an entry the boot would refuse. [#41662]
    // The patch replaces the deployment's own list; the entries plugins added
    // are served after it, unless an entry of the patch holds their id.
    if ('oidcProviders' in patch) {
      next.oidcProviders = effectiveOidcProviders(patch.oidcProviders, this.oidcContributions.contributed).entries;
      assertOidcProviderEntries(next.oidcProviders);
    }
    // ADR-0166 D1: same entry validation the constructor runs, on the MERGED
    // result, so a patch can neither set `allowDifferentEmails` nor bring a
    // `linkByIdentity` entry that would create people. Refused loudly and the
    // standing config keeps ruling.
    if ('oidcProviders' in patch || 'socialProviders' in patch || 'account' in patch) {
      assertIdentityLinkConfig(next as IdentityLinkConfig);
    }

    this.config = next;
    this.deploymentDeclaredVerificationOff = deploymentDeclaredVerificationOff;
    if ('oidcProviders' in patch) {
      settleOidcContributions(this.oidcContributions, patch.oidcProviders, (m) => this.config.logger?.warn?.(m));
    }
    // [#17176] An in-flight build is discarded alongside a materialised one:
    // it was composed from the pre-patch config, so adopting it would serve
    // the superseded configuration to every later caller. `getOrCreateAuth()`
    // checks its own identity before installing, so the disowned build resolves
    // to its callers and installs nothing.
    if ((this.auth || this.authBuild) && !patch.authInstance) {
      this.auth = null;
      this.authBuild = null;
    }
  }

  /**
   * [#41662] Add one `oidcProviders` entry from a plugin, after `AuthPlugin`
   * has built this manager: the seam for a plugin that declares
   * `dependencies: ['com.objectstack.auth']` and so runs its `init` after
   * `auth:configure` has fired. Call it from that `init`, on the `auth`
   * service.
   *
   * The entry is judged by the checks the boot runs on the list
   * (`assertOidcProviderEntries`, `assertIdentityLinkConfig`) and refused
   * with their error; an entry with no `providerId`, or one whose id another
   * plugin already added, is refused too. A refused add changes nothing.
   * Otherwise the entry is served after the deployment's own entries, a built
   * auth instance is dropped so the next request is served with it, and a
   * later `applyConfigPatch({ oidcProviders })` keeps it: that patch replaces
   * the deployment's own list only.
   *
   * **An id clash is the operator's.** When the deployment's own list holds an
   * entry with this `providerId`, that entry is served and this one is not:
   * the add answers `served: false` and the manager reports it once at `warn`.
   * The entry is kept, and served if a later patch drops the deployment's own.
   */
  addOidcProvider(entry: OidcProviderEntry): OidcProviderContribution {
    return addOidcProvider.call(
      { oidcContributions: this.oidcContributions, applyConfigPatch: (patch) => this.applyConfigPatch(patch) },
      entry,
    );
  }

  /**
   * [#41662] The entries plugins added through {@link addOidcProvider} that
   * are served now, in the order they were added: those whose id the
   * deployment's own `oidcProviders` does not hold. The sign-in method floor
   * counts each one that holds a client ID and secret.
   */
  getContributedOidcProviders(): readonly OidcProviderEntry[] {
    return servedOidcContributions(this.oidcContributions);
  }

  /**
   * [#11739] The deployment's audience posture **as it stands right now** —
   * the `getMembershipPolicy()` pattern: the ONE source every consumer reads
   * (the validateUserInfo admission gate, the better-auth wiring's forced
   * email verification, and `getPublicConfig()`'s `features.audiencePosture`),
   * so a config patch reaches all of them without a restart and no captured
   * constructor option can go stale against the live setting. Undeclared ⇒
   * `invite_only` (epic #11723 ruling — no legacy/undeclared limbo).
   */
  getAudience(): ResolvedAudience {
    return resolveAudience(this.config.audience);
  }

  /**
   * ADR-0093 D1 — the deployment's membership policy **as it stands right now**.
   *
   * The ONE source EVERY membership-writing path reads (#5152):
   *   - sign-up: the reconciler composed into `user.create.after` (below);
   *   - backfill: `AuthPlugin`'s ADR-0093 D6 pass over pre-existing member-less
   *     users, which used to read the plugin's CONSTRUCTOR options instead;
   *   - `POST /admin/create-user`: the endpoint-side belt-and-suspenders bind
   *     in `admin-user-endpoints.ts`, reached through
   *     `AdminUserEndpointDeps.getMembershipPolicy`.
   *
   * That list was written as "both membership paths" while the admin endpoint
   * handed the reconciler a literal `'auto'` — a third writer, outside the
   * accounting, binding under `invite-only` where the other two correctly did
   * not. Enumerate every writer here: a path that is not in this list is a
   * path that can disagree with the deployment's policy.
   *
   * That split mattered because `this.config` is what {@link applyConfigPatch}
   * targets: once `auth.membership_policy` became a platform setting, the
   * constructor options stopped being current the moment an admin saved the
   * form. Sign-up would honour the new policy while the backfill kept running
   * the old one — and the backfill binds in BULK. Read the policy through here,
   * never off a captured option, so a settings change reaches both without a
   * restart.
   */
  getMembershipPolicy(): MembershipPolicy {
    return this.config.membershipPolicy ?? 'auto';
  }

  /**
   * [ADR-0093 D2] Run the membership reconciler for one user — the ONE place
   * this manager assembles its inputs.
   *
   * Two seams call it, and the whole point is that they cannot disagree:
   *
   *  - `user.create.after`, the creation seam every path flows through (email
   *    signup, admin create-user, bulk import, SSO JIT);
   *  - `session.create.before`, which settles the membership before resolving
   *    the session's active organization so a user's FIRST session is not
   *    minted tenant-less (#8247 rule 2 / #8245) — and ONLY for a session
   *    minted in the request that created the user (ADR-0093 D7: membership is
   *    decided at creation; see {@link isCreatedInThisRequest}).
   *
   * Assembling the deps at each call site instead would let the two drift on
   * the axis that matters most: the POLICY. `getMembershipPolicy()` reads a
   * live platform setting (#5152) — a captured constructor option would keep
   * one seam auto-binding after an admin switched the deployment to
   * `invite-only`, which is the exact defect that made the accessor exist. The
   * target-org resolution is shared for the same reason: "which organization"
   * must never be answered two ways.
   *
   * Never throws — `reconcileMembership` already guarantees that, and the guard
   * stands anyway because both callers are hooks where a bookkeeping failure
   * must not fail user creation or sign-in. The OUTCOME is returned (rather
   * than swallowed) so the session seam can tell "a membership now exists" from
   * "policy says there will never be one" and skip a pointless re-read;
   * `undefined` means the reconciler could not be consulted at all.
   */
  private settleMembership(userId: unknown, ctx?: unknown): Promise<ReconcileOutcome | undefined> {
    // [#25224 cut 8] The body moved to `auth-manager-membership-admission.ts` (see `MembershipAdmissionHost`).
    const readConfig = () => this.config;
    const host: Pick<MembershipAdmissionHost, 'config' | 'getMembershipPolicy' | 'hasInvitationAdmissionInRequest' | 'isInvitationAdmissionInRequest'> = {
      get config() { return readConfig(); },
      getMembershipPolicy: (...a) => this.getMembershipPolicy(...a),
      hasInvitationAdmissionInRequest: (...a) => this.hasInvitationAdmissionInRequest(...a),
      isInvitationAdmissionInRequest: (...a) => this.isInvitationAdmissionInRequest(...a),
    };
    return settleMembership.call(host, userId, ctx);
  }

  /**
   * An external sign-in's `locale` claim → `sys_user.locale`, staged by the
   * `validateUserInfo` seam and settled on the session the sign-in mints.
   * The rule and its record: `idp-locale-claim.ts`.
   */
  private readonly idpLocale = new IdpLocaleSync({
    getEngine: () => this.getDataEngine() as never,
    getSupportedLocales: () => {
      try {
        const locales = this.config.getI18n?.()?.getLocales?.();
        return Array.isArray(locales) ? locales : undefined;
      } catch {
        return undefined;
      }
    },
    resolveAuth: () => this.linkingContext(),
    warn: (message, meta) => this.config.logger?.warn?.(message, meta),
  });

  /**
   * Apply an IdP's `locale` claim to a user, for a sign-in that does not run
   * through the OIDC seams (a host's own session hand-off): the user's
   * language preference (`sys_user.locale`) is written only while it is unset
   * or still holds the value an IdP sign-in last wrote, so a language the user
   * chose in the environment is kept. The same call the OIDC JIT path makes,
   * with the same `idp-locale:` record; the claim is closed against the i18n
   * service's locales, and an unsupported one clears only an IdP-written
   * value. Never throws: a failure is reported at `warn` and the user keeps
   * the preference they had. The rule and its record: `idp-locale-claim.ts`.
   */
  public applyIdpLocaleClaim(userId: string, claim: IdpLocaleClaim): Promise<void> {
    return this.idpLocale.apply(userId, claim);
  }

  /**
   * [ADR-0093 D7] The users created in each in-flight better-auth request,
   * keyed by that request's endpoint context — the object better-auth hands
   * every database hook of one endpoint call and that `objectql-adapter`'s
   * `onRecordCreated` reads from the same call. Values are user ids.
   *
   * Why the session seam needs it: `user.create.after` is deferred past the
   * creation's transaction, so the session a sign-up mints is created BEFORE
   * the reconciler has bound anyone. The session seam therefore settles the
   * membership itself — but only for the user this same request created. Any
   * other member-less user signing in is not mid-creation, and membership is
   * decided at creation, never re-decided at sign-in.
   *
   * The id is captured from the adapter's own `create` result, so recognising
   * the user needs no read of the store (a read that, on a driver writing
   * through another connection, could miss the row).
   *
   * A `WeakMap` because the scope IS the request: the entry dies with the
   * endpoint context, so nothing staged here can outlive the call that staged
   * it and be read by a later sign-in.
   */
  private usersCreatedInRequest = new WeakMap<object, Set<string>>();

  /** Record that the current request created the user `userId`. */
  private stageUserCreatedInRequest(ctx: unknown, userId: unknown): void {
    if (!ctx || typeof ctx !== 'object' || typeof userId !== 'string' || !userId) return;
    let staged = this.usersCreatedInRequest.get(ctx);
    if (!staged) {
      staged = new Set();
      this.usersCreatedInRequest.set(ctx, staged);
    }
    staged.add(userId);
  }

  /** Is `userId` a user the current request created? In-memory only. */
  private isCreatedInThisRequest(ctx: unknown, userId: string): boolean {
    if (!ctx || typeof ctx !== 'object') return false;
    return this.usersCreatedInRequest.get(ctx)?.has(userId) === true;
  }

  // ── [#11739] Audience posture — admission gate + self-registration grant ──

  /**
   * Self-registration grants staged between the admission gate (which runs
   * just before the user row is inserted and is the last point that may
   * REFUSE) and `user.create.after` (the first point the created user id
   * exists). Keyed by lowercased email — better-auth lowercases the address
   * on `createUser`, and an in-flight duplicate email cannot create twice
   * (unique). Entries are pruned by age so an admission whose creation never
   * completed cannot leak.
   */
  private pendingSelfRegistrationGrants = new Map<
    string,
    { setName: string; stagedAtMs: number }
  >();

  private static readonly SELF_REG_GRANT_STAGE_TTL_MS = 10 * 60 * 1000;

  /**
   * [#12751] Owner-verified stamps staged by the admission gate for the
   * composed `user.create.before` hook — same shape and lifetime discipline
   * as {@link pendingSelfRegistrationGrants} (keyed by lowercased email;
   * better-auth lowercases the address on `createUser`, and an in-flight
   * duplicate cannot create twice). One entry only ever exists for the
   * declared platform owner's address on a walled deployment; TTL pruning
   * keeps an admission whose creation never completed from leaking into an
   * unrelated later creation of the same address.
   */
  private pendingOwnerVerifiedStamps = new Map<string, { stagedAtMs: number }>();

  private static readonly OWNER_STAMP_STAGE_TTL_MS = 10 * 60 * 1000;


  /**
   * [#14157] Addresses the deployment's OWN boot command is provisioning right
   * now — see {@link stageOperatorProvisioning} for why this exists and why it
   * is not the bootstrap probe.
   *
   * [#14373] Keyed by email, but admission also requires the per-stage
   * `ticket` below — see {@link stageOperatorProvisioning} for why the
   * address alone stopped being enough.
   */
  private pendingOperatorProvisioning = new Map<string, { stagedAtMs: number; ticket: string }>();

  /**
   * Deliberately short. The window this covers is a single in-process
   * `signUpEmail` call that the caller also clears in a `finally`; the TTL is
   * only the floor under a caller killed between the two.
   */
  private static readonly OPERATOR_PROVISIONING_STAGE_TTL_MS = 60 * 1000;

  /**
   * [#14373] Body field the ticket's random value rides on for the single
   * in-process `signUpEmail` call it admits. `signUpEmailBodySchema` in
   * better-auth is `z.object({...}).and(z.record(z.string(), z.any()))`, so
   * an unrecognized key survives validation on `ctx.body` untouched — this
   * rides that catch-all rather than a declared `additionalFields` column,
   * so it never becomes a `sys_user` field. The name is deliberately
   * internal-looking; nothing public ever sends this key, so its presence in
   * a request is itself the credential this seam demands (see
   * {@link isOperatorProvisioning}).
   */
  static readonly OPERATOR_PROVISIONING_TICKET_FIELD = '__osOperatorProvisioningTicket';

  /**
   * Page size of the bootstrap population probe ({@link isBootstrapCreation}).
   * Matches the bound the dev-admin seed reads with, so the two ask the same
   * question of the same window.
   */
  private static readonly BOOTSTRAP_USER_PROBE_LIMIT = 50;

  /**
   * Page size of the pending-invitation probe ({@link hasPendingInvitationFor}).
   * Unlike the bootstrap probe's limit this is NOT a bound on the answer — the
   * probe's read is narrowed to one address and its page chain is exhausted —
   * so the value only trades round trips against page size.
   */
  /**
   * [#15587] Page bound for the sign-up uniqueness probe
   * ({@link hasExistingUserFor}). One matching row IS the answer, so this only
   * has to be large enough that a store which folds case or accents cannot
   * push the real row off the page behind near-misses.
   */
  private static readonly EXISTING_USER_PROBE_LIMIT = 50;

  private static readonly PENDING_INVITATION_PROBE_PAGE = 50;

  /**
   * Termination guarantee for that page chain, not a ceiling on the answer:
   * reaching it would mean 10k pending invitations addressed to a single
   * person, and it is reported at error level rather than answered silently.
   */
  private static readonly PENDING_INVITATION_PROBE_MAX_PAGES = 200;

  /**
   * `error` when the host logger carries it, else the guaranteed `warn` channel (#9754).
   *
   * ⛔ Call through the PROPERTY — never through an extracted reference.
   * `(logger?.error ?? logger?.warn)?.(…)` evaluates to the *function* and then
   * invokes it, so the call runs with `this === undefined`. A plain-closure
   * logger survives that; `@objectstack/core`'s class-based `ObjectLogger` does
   * not — its `error` reaches for `this.writeErrorLike` (and `warn`/`info` for
   * `this.write`) and throws `Cannot read properties of undefined`. Measured on
   * a real composed EE boot: every audience refusal routed through here became
   * `HTTP 500 null`, because the throw escaped the caller's `catch` when that
   * handler called this helper a second time — so the operator lost the very
   * verdict this method exists to report.
   *
   * The branch below keeps BOTH halves of the contract: the `error`→`warn`
   * fallback (#9754) and the receiver.
   */
  private audienceLogError(message: string, meta?: Record<string, unknown>): void {
    const logger = this.config.logger as
      | { error?: (m: string, meta?: any) => void; warn?: (m: string, meta?: any) => void; info?: (m: string, meta?: any) => void }
      | undefined;
    if (logger?.error) logger.error(message, meta);
    else logger?.warn?.(message, meta);
  }

  /**
   * The effective local-verification requirement for an implicit account
   * link — `true` unless the operator explicitly set
   * `account.accountLinking.requireLocalEmailVerified: false`. See
   * `implicit-account-linking.ts` for the rules and the operator override.
   */
  private implicitLinkRequiresLocalEmailVerified(): boolean {
    return (this.config as any)?.account?.accountLinking?.requireLocalEmailVerified !== false;
  }

  /**
   * better-auth's auth context read off the auth instance — the store for the
   * implicit-linking hooks when a call carries no endpoint context (a
   * server-side `auth.api.*` call or an internal-adapter write).
   */
  private async linkingContext(): Promise<LinkingAuthContext | undefined> {
    try {
      const auth: any = await this.getOrCreateAuth();
      const context = await auth?.$context;
      return context?.adapter && context?.internalAdapter ? (context as LinkingAuthContext) : undefined;
    } catch {
      return undefined;
    }
  }

  /** OAuth providerIds that are OPERATOR-REGISTERED identity authorities (enterprise `oidcProviders`, incl. the cloud platform IdP). */
  private enterpriseOAuthProviderIds(): ReadonlySet<string> {
    const ids = new Set<string>();
    for (const p of this.config.oidcProviders ?? []) {
      const id = (p as { providerId?: unknown } | undefined)?.providerId;
      if (typeof id === 'string' && id) ids.add(id);
    }
    return ids;
  }

  /**
   * The better-auth `user.validateUserInfo` gate — [#11739]'s ONE enforcement
   * point. Semantics (creation classes, invitation carve-out, pinned domain
   * matching, fail postures) live in `audience-posture.ts`; this method owns
   * only the I/O the pure decision needs: the zero-user bootstrap probe, the
   * pending-invitation lookup, and the declared permission set's completeness
   * check. Answers `undefined` to admit, `{ error, errorDescription }` to
   * refuse (the vendor surfaces it as a 403 whose `code` is ours; browser
   * OAuth flows redirect to the error URL carrying the same code).
   *
   * [#11767] The vendor's second argument — the endpoint context — is
   * deliberately UNREAD for the population probes below: both take their own
   * ctx-independent data path, because sourcing THEIR I/O from the request
   * context is exactly what made the bootstrap bypass inert (see {@link
   * isBootstrapCreation}). [#14373] carves one narrow exception: the operator
   * ticket's random value (see `stageOperatorProvisioning`), which travels
   * only as a `ctx.body` field and has no other channel to reach this gate —
   * `data.user` here is `internalAdapter.createUser`'s own input, not the raw
   * request body, so it never carries an undeclared key. That is a plain read
   * of an already-parsed value, not a re-derived I/O probe, so it does not
   * reopen what #11767 closed. The invitation a sign-up presents is the second
   * such read, for the same reason (`presented-invitation.ts`): the id is a
   * `ctx.body` field, and the row it names is read on the same ctx-independent
   * data path as the other probes ({@link hasPresentedPendingInvitation}).
   */
  private validateAudienceAdmission(
    data: {
      user?: Record<string, unknown>;
      source?: { action?: string; method?: string; oauth?: { providerId?: string }; sso?: { providerId?: string } };
    },
    ctx?: unknown,
  ): Promise<{ error: string; errorDescription?: string } | undefined> {
    // [#25224 cut 8] The body moved to `auth-manager-membership-admission.ts` (see `MembershipAdmissionHost`).
    const readConfig = () => this.config;
    const host: Pick<MembershipAdmissionHost, 'audienceLogError' | 'config' | 'enterpriseOAuthProviderIds' | 'getAudience' | 'hasPendingInvitationFor' | 'hasPresentedPendingInvitation' | 'isBootstrapCreation' | 'isOperatorProvisioning' | 'selfRegistrationSetResolvable' | 'stageInvitationAdmission' | 'stageOwnerVerifiedStamp' | 'stageSelfRegistrationGrant'> = {
      audienceLogError: (...a) => this.audienceLogError(...a),
      get config() { return readConfig(); },
      enterpriseOAuthProviderIds: (...a) => this.enterpriseOAuthProviderIds(...a),
      getAudience: (...a) => this.getAudience(...a),
      hasPendingInvitationFor: (...a) => this.hasPendingInvitationFor(...a),
      hasPresentedPendingInvitation: (...a) => this.hasPresentedPendingInvitation(...a),
      isBootstrapCreation: (...a) => this.isBootstrapCreation(...a),
      isOperatorProvisioning: (...a) => this.isOperatorProvisioning(...a),
      selfRegistrationSetResolvable: (...a) => this.selfRegistrationSetResolvable(...a),
      stageInvitationAdmission: (...a) => this.stageInvitationAdmission(...a),
      stageOwnerVerifiedStamp: (...a) => this.stageOwnerVerifiedStamp(...a),
      stageSelfRegistrationGrant: (...a) => this.stageSelfRegistrationGrant(...a),
    };
    return validateAudienceAdmission.call(host, data, ctx);
  }

  /**
   * Zero HUMAN users exist — the first-run owner wizard / seeded admin
   * creating the very first account (a fresh install must never lock its
   * operator out). {@link isHumanUserRow} owns the population predicate and
   * says why it is humans rather than rows. An unanswerable probe reads as
   * NOT bootstrap (gate stays on) — fail closed is deliberate here, which is
   * exactly why the probe must be ANSWERABLE at every seam that asks.
   *
   * ## Why this reads the data engine and not `ctx.context.adapter`
   *
   * The first spelling of this probe was `adapter.findOne({ model: 'user',
   * where: [] })`, copied from the `disableSignUp` bypass below. On the real
   * ObjectQL engine that call does not answer — it THROWS. `where: []` lowers
   * to an empty filter, and `requireFindOnePredicate` (#4419) refuses a
   * `findOne` that selects no particular record rather than hand back an
   * arbitrary row. The `catch` turned that refusal into `false`, so EVERY
   * bootstrap creation read as "not bootstrap" and the `invite_only` default
   * refused the operator's own first account — with the in-memory harness
   * green throughout, because a fake engine has no such guard.
   *
   * So the probe is expressed the way it can actually be answered: a bounded
   * `find` through `withSystemReadContext`, the same ctx-independent data
   * path {@link hasPendingInvitationFor} uses one frame away. `find` carries
   * no #4419 predicate requirement — asking for a PAGE is a well-posed
   * question in a way that asking for an unspecified single row is not.
   */
  private async isBootstrapCreation(): Promise<boolean> {
    const engine = this.config.dataEngine;
    if (!engine || typeof (engine as any).find !== 'function') return false;
    try {
      const reader = withSystemReadContext(engine) as any;
      const rows: any[] = await reader.find(SystemObjectName.USER, {
        limit: AuthManager.BOOTSTRAP_USER_PROBE_LIMIT,
      });
      if (rows.some(isHumanUserRow)) return false;
      // A page that came back FULL of non-human rows cannot prove there is no
      // human on the next page — fail closed rather than guess.
      return rows.length < AuthManager.BOOTSTRAP_USER_PROBE_LIMIT;
    } catch {
      return false;
    }
  }

  /**
   * A pending, unexpired `sys_invitation` row exists for this email.
   *
   * ## Why the address goes into the QUERY rather than into a memory scan
   *
   * The first spelling read `{ status: 'pending' }` with `limit: 200` and
   * matched the address in JS. That is a CEILING, not a bound: past 200
   * concurrently-pending invitations in one environment, an invitee outside
   * the first page was not found, so under the `invite_only` default their
   * registration was refused with `SELF_REGISTRATION_CLOSED` — the invitation
   * lane silently failing for the TAIL of a large rollout, with no signal to
   * the administrator or the invitee. A 500-employee onboarding reaches it.
   *
   * The scan existed to make the match case-insensitive, on the stated belief
   * that invitation addresses are stored as the inviter typed them while
   * better-auth lowercases the registrant's. Measured on the then-installed
   * better-auth 1.7.1, that belief is wrong on BOTH halves — the vendor
   * normalizes each side before this gate ever sees it:
   *
   *  - `organization/invite-member` lowercases `ctx.body.email` and carries
   *    that value into `createInvitation` (and into the resend path), so the
   *    stored `sys_invitation.email` is already the normalized form;
   *  - `internalAdapter.createUser` lowercases `user.email` *before* it calls
   *    `validateUserInfo`, so the address this gate is asked about is already
   *    normalized too.
   *
   * The vendor's own reads agree: `findPendingInvitation`,
   * `listUserInvitations` and `findMemberByEmail` all query with
   * `email.toLowerCase()`. A mixed-case row would therefore be unredeemable
   * by `accept-invitation` and invisible in the invitee's own inbox — the old
   * tolerance admitted a registrant to an invitation they could never accept.
   *
   * So the address is pushed into the query (`sys_invitation.email` carries a
   * declared index) and the page chain is EXHAUSTED. That removes the ceiling
   * without putting a read of the environment's whole pending population on
   * the self-serve sign-up path: a page here is "pending invitations
   * addressed to this one person", which the vendor bounds by refusing a
   * second pending invitation per organization.
   *
   * The JS comparison is KEPT and is not dead. `=` folds case on some
   * collations (MySQL's default) and folds accents with it, so every returned
   * row is re-checked against the normalized target: a case-only difference
   * still matches — identical to the old behaviour on such a store — while an
   * accent-only difference does not, so a folding collation cannot WIDEN what
   * counts as an invitation. Expiry stays in JS for the reason it was there:
   * a row with no readable `expires_at` keeps reading as live, which an
   * `expires_at: { $gt: … }` predicate would silently narrow away.
   *
   * Unanswerable ⇒ no carve-out (fail CLOSED): the `catch` returns false, so
   * the declared posture applies rather than an unverified admission.
   */
  private async hasPendingInvitationFor(email: string): Promise<boolean> {
    const engine = this.config.dataEngine;
    if (!engine || typeof (engine as any).find !== 'function') return false;
    const target = email.trim().toLowerCase();
    if (!target) return false;
    try {
      const reader = withSystemReadContext(engine) as any;
      const nowMs = Date.now();
      const page = AuthManager.PENDING_INVITATION_PROBE_PAGE;
      const seenIds = new Set<unknown>();
      for (let pageIndex = 0; pageIndex < AuthManager.PENDING_INVITATION_PROBE_MAX_PAGES; pageIndex++) {
        const offset = pageIndex * page;
        const rows: any[] = await reader.find('sys_invitation', {
          where: { status: 'pending', email: target },
          limit: page,
          // Omitted on the first page so the ordinary single-page read sends
          // exactly the option shape every driver already answers.
          ...(offset > 0 ? { offset } : {}),
        });
        const idsBefore = seenIds.size;
        for (const row of rows) {
          if (row?.id != null) seenIds.add(row.id);
          const rowEmail = typeof row?.email === 'string' ? row.email.trim().toLowerCase() : '';
          if (rowEmail !== target) continue;
          const expires = row?.expires_at ?? row?.expiresAt;
          if (expires != null) {
            const expMs = new Date(expires as any).getTime();
            if (Number.isFinite(expMs) && expMs <= nowMs) continue;
          }
          return true;
        }
        // Exhausted: a short page is the end of the chain. The second arm is
        // the termination guarantee against a driver that accepts `offset`
        // and ignores it — a page that carried no row id this loop had not
        // already read cannot carry a new answer either, and looping forever
        // on the sign-up path would be worse than the ceiling being removed.
        if (rows.length < page) return false;
        if (seenIds.size === idsBefore && rows.some((r) => r?.id != null)) return false;
      }
      // Unreachable on any real population (that is 10k pending invitations
      // addressed to ONE person). Loud rather than silent: the defect this
      // method closes was a boundary nobody could see from either side.
      this.audienceLogError(
        '[audience] pending-invitation probe hit its page ceiling — the carve-out is being refused '
          + 'without having read every pending invitation for this address.',
        { pages: AuthManager.PENDING_INVITATION_PROBE_MAX_PAGES, pageSize: page },
      );
      return false;
    } catch {
      return false;
    }
  }

  /**
   * The invitation a sign-up PRESENTS admits it: the `sys_invitation` row the
   * presented id names is pending, unexpired and addressed to `email`. The
   * rule, and why every other answer is `false` (fail closed, like
   * {@link hasPendingInvitationFor}), live in `presented-invitation.ts`.
   */
  private hasPresentedPendingInvitation(invitationId: string | undefined, email: string): Promise<boolean> {
    return isPresentedInvitationPending(this.config.dataEngine, invitationId, email);
  }

  /**
   * [#15587] Does a `sys_user` row already carry this address? Asked on the
   * `/sign-up/email` before-hook so the uniqueness refusal is raised as an
   * explicit 422 instead of being converted into a synthetic 200 by
   * better-auth's anti-enumeration shield — see the call site for the
   * mechanism and for why the question is asked AFTER the audience gate.
   *
   * ## Fail-open here is not fail-open overall
   *
   * An unanswerable probe returns `false` and the request FALLS THROUGH to the
   * vendor, which runs its own `findUserByEmail` and decides. This pre-check
   * only ever NARROWS an answer the vendor was going to give: it can turn a
   * synthetic 200 into the honest 422, and it can never admit a creation the
   * vendor would have refused. That is the opposite of
   * {@link hasPendingInvitationFor}, whose `false` must fail CLOSED because it
   * grants a carve-out — the two neighbours differ on purpose.
   *
   * ## Matching, and why the JS re-check narrows
   *
   * The address is pushed into the query (`sys_user.email` carries a declared
   * index) with a bounded page, and every returned row is re-checked in JS
   * against the normalized target. `=` folds case on some collations (MySQL's
   * default) and folds ACCENTS with it, so the store alone could report a row
   * for an address that is merely accent-adjacent — a refusal nothing
   * justifies. Case-only differences still match, which is correct: the
   * vendor lowercases `user.email` on `createUser`, so a case variant IS the
   * same account. The re-check therefore only ever removes false positives —
   * the safe direction for a rule whose output is a refusal.
   *
   * A page that comes back FULL is not evidence of anything beyond it, but it
   * does not need to be: one matching row is the whole answer, and no row in
   * a full page matching means the store answered a different question than
   * we asked (a driver ignoring the predicate), which falls through to the
   * vendor exactly like an unanswerable probe.
   */
  private async hasExistingUserFor(email: string): Promise<boolean> {
    const engine = this.config.dataEngine;
    if (!engine || typeof (engine as any).find !== 'function') return false;
    const target = email.trim().toLowerCase();
    if (!target) return false;
    try {
      const reader = withSystemReadContext(engine) as any;
      const rows: any[] = await reader.find(SystemObjectName.USER, {
        where: { email: target },
        limit: AuthManager.EXISTING_USER_PROBE_LIMIT,
      });
      return rows.some(
        (row) => typeof row?.email === 'string' && row.email.trim().toLowerCase() === target,
      );
    } catch (error) {
      // The fall-through DIRECTION stays (see above): the vendor runs its own
      // `findUserByEmail` and still decides. What must not stay is the
      // SILENCE. A total engine outage is loud by itself — the vendor's read
      // goes through the same engine and the request answers 500 — but a
      // failure specific to THIS query shape, or a transient one, is answered
      // by the duplicate shield with a synthetic 200, which is #15587 exactly:
      // the defect re-opens with no other signal anywhere. Measured by driving
      // a throw scoped to this probe's own signature: the pre-fix response came
      // back, and nothing named the probe. So the refusal that did not happen
      // says so here, at the same level and through the same facility the
      // sibling probe uses at its page ceiling.
      this.audienceLogError(
        '[audience] the sign-up existing-user probe could not be answered, so the uniqueness '
          + 'refusal was NOT raised for this request — falling through to better-auth, whose '
          + 'duplicate shield answers a synthetic 200 when email verification is forced on. '
          + 'A sign-up for an already-registered address may report success and write nothing.',
        { error: error instanceof Error ? error.message : String(error) },
      );
      return false;
    }
  }

  /**
   * [#25060, ruling 1B on #25040] May a sign-up for an address that already has
   * an account answer like a successful sign-up, instead of the explicit
   * refusal? Asked by the `/sign-up/email` before-hook only once the audience
   * gate admitted the caller and {@link hasExistingUserFor} found the row. All
   * three must hold, and each one that fails keeps today's refusal:
   *
   * 1. **The posture permits self-registration** (`open`, `email_domain`).
   *    `invite_only` is unchanged by the ruling, and so is every other path a
   *    posture admits there.
   * 2. **The vendor's anti-enumeration shield is on** — read off the options
   *    the vendor itself reads for it (`requireEmailVerification` on, or
   *    `autoSignIn` off). Only there is a new sign-up's answer free of a
   *    session, so only there can an existing address get the same shape; and
   *    only there does the vendor call `onExistingUserSignUp`, the mail half.
   *    Under `open` with verification declared off a new sign-up is signed in
   *    at once, and mirroring that would mean a session for someone else's
   *    account. (Where the shield is off the vendor would refuse identically
   *    anyway; the refusal stays ours so it never rests on that.)
   * 3. **Mail is actually delivered** ({@link existingAddressSignUpMailable}).
   *    The ruling's precondition: the success answer is honest only because a
   *    mail follows it, and a success with no mail is the black hole the
   *    refusal replaced.
   *
   * A pure read: nothing is cached, so a posture or transport change between
   * two requests is honoured on the next one.
   */
  private existingAddressSignUpAnswersSuccess(
    vendorEmailAndPassword: { requireEmailVerification?: boolean; autoSignIn?: boolean } | undefined,
  ): boolean {
    const shieldOn =
      vendorEmailAndPassword?.requireEmailVerification === true || vendorEmailAndPassword?.autoSignIn === false;
    return shieldOn && this.existingAddressSignUpMailable();
  }

  /**
   * [#25060] The posture and transport half of
   * {@link existingAddressSignUpAnswersSuccess}, which the mail send asks again
   * on its own: the vendor's hook also fires on the one path that never reached
   * that decision (an unanswerable {@link hasExistingUserFor} falls through to
   * the vendor), and there it must not mail under `invite_only` either.
   */
  private existingAddressSignUpMailable(): boolean {
    return audiencePermitsSelfRegistration(this.getAudience().posture) && this.isEmailDeliveryLive();
  }

  /**
   * [#25060] Is mail sent through the wired email service actually delivered?
   * The one reader of `IEmailService.isConfigured()` — the deliverability fact
   * the contract gives the package that owns the transport (plugin-email
   * answers `false` for its `log` transport in every environment, and follows a
   * transport swapped from the mail settings at runtime). Read at call time,
   * never cached at boot. [#27843] invite-member's `outcome` asks it too
   * (`invitation-delivery-outcome.ts`), so an invite answers `link_only` on
   * exactly the deployments where sign-up would not mail either. [#30107]
   * `getPublicConfig()`'s `features.emailDelivery` serves the same answer, so
   * the forgot-password page stops saying a reset link was sent where none is.
   * [#40439] Public because the user-import door asks it as well: `auth-plugin.ts`
   * wires `IdentityImportDeps.emailServiceAvailable` here, so an import on a
   * deployment that does not deliver mail hands out one-time passwords.
   *
   * ⛔ An implementation WITHOUT the member is NOT live: the contract says an
   * absent member is unknown, and the flow asking — a success answer that only
   * a mail makes honest — must fail to its refusal on unknown. Hence not
   * {@link hasEmailTransport} / {@link isEmailServiceAvailable}, which answer
   * "a service object is wired" — true on every default boot, whose transport
   * logs instead of sending. A throwing member is unknown too.
   */
  public isEmailDeliveryLive(): boolean {
    const email = this.getEmailService();
    if (!email || typeof email.isConfigured !== 'function') return false;
    try {
      return email.isConfigured() === true;
    } catch {
      return false;
    }
  }

  /**
   * [#25060, ruling 1B on #25040] Tell the holder of an address that someone
   * tried to sign up with it — the mail that makes the success answer
   * {@link existingAddressSignUpAnswersSuccess} allowed honest. Wired as the
   * vendor's `emailAndPassword.onExistingUserSignUp`, which hands over the
   * existing row.
   *
   * - **Template:** `auth.existing_account_sign_up`, declared beside every
   *   other auth mail in plugin-email's built-in templates (four locales), so a
   *   deployment overrides it the same way.
   * - **Locale:** the recipient's stored `sys_user.locale`, then the deployment
   *   default — ⛔ no request rung: the requester is not the recipient, and an
   *   anonymous caller's browser language must not choose the language of a
   *   mail to someone else (the invitation sends' ladder).
   * - **Links:** the Console's sign-in and forgot-password pages. No token is
   *   minted: a reset link here would be a credential sent because a stranger
   *   asked.
   *
   * ⛔ Never throws. The answer is already decided and the vendor would only
   * log a throw; a send that fails is reported here at error level, once per
   * request, because the caller was told success on the promise of this mail.
   * That residual is the same one a failed verification send leaves for a new
   * address.
   */
  private async sendExistingAccountSignUpNotice(user: { id: string; email: string; name?: string | null }): Promise<void> {
    if (!this.existingAddressSignUpMailable()) return;
    // A placeholder address (a phone-only account) has no mailbox to tell.
    if (!user?.email || isPlaceholderEmail(user.email)) return;
    const email = this.getEmailService();
    if (!email) return;
    try {
      const storedLocale = user.id ? await this.storedRecipientLocale({ id: user.id }) : undefined;
      const result = await email.sendTemplate({
        template: 'auth.existing_account_sign_up',
        to: { address: user.email, ...(user.name ? { name: user.name } : {}) },
        ...this.emailLocaleArg(undefined, storedLocale),
        data: {
          user: { name: user.name || user.email, email: user.email, ...(user.id ? { id: user.id } : {}) },
          signInUrl: this.getConsolePageUrl('/login'),
          resetPasswordUrl: this.getConsolePageUrl('/forgot-password'),
          appName: this.getAppName(),
        },
        relatedObject: 'sys_user',
        ...(user.id ? { relatedId: user.id } : {}),
        // [ADR-0131 D7, Q2 A] A notice to the account holder: identity mail.
        identityMail: true,
      });
      if (result?.status === 'failed') throw new Error(result.error ?? 'delivery failed');
    } catch (error) {
      this.audienceLogError(
        '[auth] a sign-up for an address that already has an account was answered as a success, but '
          + 'the mail telling that account\'s holder could NOT be sent — they will not learn of the attempt, '
          + 'and the person signing up gets no mail pointing them to sign-in or password reset. Check the '
          + 'mail transport (Setup › Mail, "Send test email").',
        { userId: user.id, error: error instanceof Error ? error.message : String(error) },
      );
    }
  }

  /**
   * [ADR-0131 D3/D4] The declared set would GRANT: the security catalog holds
   * it and the activation ledger does not switch it off — the resolver's own
   * reading ({@link permissionSetInEffect}). The grant names the set by name
   * ({@link settleSelfRegistrationGrant}), so no `sys_permission_set` row is
   * read. A read that fails answers `false`: the admission refuses.
   */
  private async selfRegistrationSetResolvable(setName: string): Promise<boolean> {
    const engine = this.config.dataEngine;
    if (!engine || typeof (engine as any).find !== 'function') return false;
    try {
      const reader = withSystemReadContext(engine) as any;
      return await permissionSetInEffect(engine, (object, query) => reader.find(object, query), setName);
    } catch {
      return false;
    }
  }

  /** [#12751] Stage the owner-verified stamp for the address being created. */
  private stageOwnerVerifiedStamp(email: string): void {
    this.prunePendingOwnerVerifiedStamps();
    this.pendingOwnerVerifiedStamps.set(email.trim().toLowerCase(), { stagedAtMs: Date.now() });
  }

  /**
   * [#12751] Consume the staged stamp for this address — one shot: the entry
   * is deleted on read, so exactly one creation can be born verified per
   * admission, and nothing survives for any later write to inherit.
   */
  private takeOwnerVerifiedStamp(email: string): boolean {
    this.prunePendingOwnerVerifiedStamps();
    const key = email.trim().toLowerCase();
    if (!this.pendingOwnerVerifiedStamps.has(key)) return false;
    this.pendingOwnerVerifiedStamps.delete(key);
    return true;
  }

  private prunePendingOwnerVerifiedStamps(): void {
    const cutoff = Date.now() - AuthManager.OWNER_STAMP_STAGE_TTL_MS;
    for (const [key, value] of this.pendingOwnerVerifiedStamps) {
      if (value.stagedAtMs < cutoff) this.pendingOwnerVerifiedStamps.delete(key);
    }
  }

  /**
   * The addresses the admission gate admitted in each in-flight better-auth
   * request by their invitation alone (`isAdmittedByInvitationAlone`), keyed by
   * that request's endpoint context — the object better-auth hands the
   * admission gate and every database hook of the same endpoint call, as
   * {@link usersCreatedInRequest} is. `settleMembership`
   * (`auth-manager-membership-admission.ts`) states the rule it serves.
   *
   * Request-scoped on purpose: the admission belongs to the creation it
   * admitted, so nothing staged here can be read by another creation of the
   * same address (an administrator's, a boot command's) in a later request,
   * and both settle seams of THIS creation read the same entry. A `WeakMap`,
   * so the entry dies with the endpoint context.
   */
  private invitationAdmissionsInRequest = new WeakMap<object, Set<string>>();

  /** Record that the current request's admission gate admitted `email` by its invitation alone. */
  private stageInvitationAdmission(ctx: unknown, email: string): void {
    if (!ctx || typeof ctx !== 'object') return;
    let staged = this.invitationAdmissionsInRequest.get(ctx);
    if (!staged) {
      staged = new Set();
      this.invitationAdmissionsInRequest.set(ctx, staged);
    }
    staged.add(email.trim().toLowerCase());
  }

  /** Did this request admit any address by its invitation alone? In-memory only. */
  private hasInvitationAdmissionInRequest(ctx: unknown): boolean {
    if (!ctx || typeof ctx !== 'object') return false;
    return (this.invitationAdmissionsInRequest.get(ctx)?.size ?? 0) > 0;
  }

  /** Did this request admit `email` by its invitation alone? In-memory only. */
  private isInvitationAdmissionInRequest(ctx: unknown, email: string): boolean {
    if (!ctx || typeof ctx !== 'object') return false;
    return this.invitationAdmissionsInRequest.get(ctx)?.has(email.trim().toLowerCase()) === true;
  }

  /**
   * [#14157] Declare that the deployment's own boot command is provisioning
   * this address right now, so its creation is judged as the **operator**
   * class it actually is rather than as a self-registration.
   *
   * ## Why this exists instead of widening the bootstrap probe
   *
   * The dev-admin seed provisions through the real `signUpEmail` pipeline (it
   * must: that is what produces a hashed credential and runs the sign-up
   * hooks), and until now its admission rode on
   * {@link isBootstrapCreation} — "zero HUMAN users". That is a **public
   * self-registration carve-out**: it is what lets an unknown visitor's first
   * sign-up through under `invite_only`. Its population predicate therefore
   * has to keep counting humans, because the population it is protecting
   * against is humans.
   *
   * The seed's precondition is a different question — "does a LOGIN exist?"
   * (`dev-admin-seed-gate.ts`) — and #14157 is what happens when the two are
   * conflated: an app that seeds people in `defineStack({ data })` makes the
   * database non-zero-user before the seed runs, and the dev admin is never
   * minted. Fixing only the seed's own gate does not help, because the
   * admission still refuses: **measured**, with 13 seeded people and zero
   * accounts, `api.signUpEmail` comes back `SELF_REGISTRATION_CLOSED` under
   * the default `invite_only` posture.
   *
   * So the seed says what it *is* instead of inferring admission from a
   * population it does not own. That is the same claim
   * `walled-owner-operator-stamp.ts` already makes about this account —
   * "provisioned by the deployment's own boot command with operator-known
   * credentials" — and it moves no public door: nothing outside this process
   * can stage a ticket, the only caller is hard-gated to
   * `NODE_ENV==='development'`, the ticket names ONE address, the caller
   * clears it in a `finally`, and anything that outlives that is pruned by
   * {@link OPERATOR_PROVISIONING_STAGE_TTL_MS}.
   *
   * ## [#14373] Why the address alone stopped being the whole ticket
   *
   * The address is **not a secret**: `admin@objectos.ai` is the documented
   * default and the boot banner prints it (with the password) once the seed
   * completes. "The address is the operator's own" is true but does not
   * narrow the attacker set the way it would for an unguessable value — a
   * stranger's OWN concurrent `POST /sign-up/email` for that same address,
   * arriving while this ticket is staged, would satisfy an email-only peek at
   * BOTH admission seams and get admitted as `operator` class: past the
   * `disableSignUp` bypass, and (since the stamp only cares about the
   * creation class) potentially email-verified at creation too — a stranger
   * would not merely read as the operator, their row would BECOME the
   * account at that address, since a unique-email constraint lets only one of
   * the two concurrent `signUpEmail` calls actually land. Milliseconds and
   * `NODE_ENV==='development'` are true today, but both are properties of the
   * *caller*, not of what the ticket asserts.
   *
   * So the ticket now also carries a random, unguessable `ticket` string,
   * returned here and threaded by the caller into the SAME `signUpEmail`
   * call's body under {@link OPERATOR_PROVISIONING_TICKET_FIELD} — see
   * `AuthPlugin.maybeSeedDevAdmin`. {@link isOperatorProvisioning} requires an
   * exact match on both email AND this ticket, so admission now asks "did
   * THIS process's own boot command make THIS exact call" rather than "does
   * the address match" — a stranger's request, however precisely it times
   * the window, carries no value that was ever transmitted anywhere for them
   * to replay. Not a stronger *guess* — a different question.
   */
  stageOperatorProvisioning(email: string): string {
    this.prunePendingOperatorProvisioning();
    const ticket = this.generateOperatorProvisioningTicket();
    this.pendingOperatorProvisioning.set(email.trim().toLowerCase(), { stagedAtMs: Date.now(), ticket });
    return ticket;
  }

  /** [#14157] Drop the ticket staged by {@link stageOperatorProvisioning}. */
  clearOperatorProvisioning(email: string): void {
    this.pendingOperatorProvisioning.delete(email.trim().toLowerCase());
  }

  /**
   * [#14373] 128 bits from WebCrypto, hex-encoded — same `getRandomValues`
   * baseline `resolvePasswordHasher`'s WebContainer salt uses, so this stays
   * portable to hosts without `node:crypto`. Never persisted, never logged,
   * never sent anywhere but the one in-process `signUpEmail` body call that
   * consumes it.
   */
  private generateOperatorProvisioningTicket(): string {
    const bytes = (globalThis as any).crypto.getRandomValues(new Uint8Array(16));
    let hex = '';
    for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
    return hex;
  }

  /**
   * [#14157] Is this address being provisioned by the deployment's own boot
   * command? A PEEK, not a consume: both admission seams (the `disableSignUp`
   * bypass and `validateAudienceAdmission`) ask about the same single
   * creation, so a one-shot read here would admit at the first seam and refuse
   * at the second. The ticket's lifetime is bounded by its owner's `finally`
   * and by the TTL instead.
   *
   * [#14373] `ticket` is REQUIRED to match the value {@link
   * stageOperatorProvisioning} returned — see that method's doc for why the
   * address alone is no longer sufficient. A missing, wrong-typed, or
   * mismatched ticket reads as "not provisioning", the same as no ticket at
   * all; there is no email-only fallback path.
   */
  isOperatorProvisioning(email: unknown, ticket?: unknown): boolean {
    if (typeof email !== 'string' || email.trim() === '') return false;
    this.prunePendingOperatorProvisioning();
    const entry = this.pendingOperatorProvisioning.get(email.trim().toLowerCase());
    if (!entry) return false;
    return typeof ticket === 'string' && ticket === entry.ticket;
  }

  private prunePendingOperatorProvisioning(): void {
    const cutoff = Date.now() - AuthManager.OPERATOR_PROVISIONING_STAGE_TTL_MS;
    for (const [key, value] of this.pendingOperatorProvisioning) {
      if (value.stagedAtMs < cutoff) this.pendingOperatorProvisioning.delete(key);
    }
  }

  /**
   * [#14157] The bootstrap window, as a PUBLIC read — "can a first-run owner
   * still be created here?".
   *
   * `GET /auth/bootstrap-status` answers the console's first-run routing
   * question, and it used to answer it by counting `sys_user` rows, which
   * makes it the one call site that disagrees with the three
   * {@link isHumanUserRow} consumers: on a database still carrying the legacy
   * `usr_system` service row it reports an owner while the audience gate and
   * plugin-security's first-user detection both say the first human is still
   * ahead — i.e. the console withholds the setup flow that the platform is
   * standing ready to admit and promote. Reading THIS method keeps the console
   * from ever offering a first-run creation the admission gate would refuse,
   * and from ever hiding one it would allow.
   *
   * Never throws; an unanswerable probe reads as "no window" — the same
   * fail-closed direction the admission gate takes, and the same answer the
   * route's own catch produced.
   */
  async hasBootstrapWindow(): Promise<boolean> {
    return this.isBootstrapCreation();
  }

  private stageSelfRegistrationGrant(email: string, setName: string): void {
    this.prunePendingSelfRegistrationGrants();
    this.pendingSelfRegistrationGrants.set(email.trim().toLowerCase(), {
      setName,
      stagedAtMs: Date.now(),
    });
  }

  private prunePendingSelfRegistrationGrants(): void {
    const cutoff = Date.now() - AuthManager.SELF_REG_GRANT_STAGE_TTL_MS;
    for (const [key, value] of this.pendingSelfRegistrationGrants) {
      if (value.stagedAtMs < cutoff) this.pendingSelfRegistrationGrants.delete(key);
    }
  }

  /**
   * [ADR-0131 D3/D9 — the self-registration grant settles on the first
   * membership] The `user.create.after` half of an admitted self-registration.
   * The grant is an organization row (D3), so it is written WITH a membership,
   * owned by that membership's organization, under every posture:
   *
   *  - the registrant already holds one (`single`, where the reconciler bound
   *    the Default Organization a moment earlier in the same hook, or a host
   *    hook that provisioned a personal organization first) → the grant lands
   *    now, owned by it;
   *  - it holds none (a wall: the registrant joins or creates an organization
   *    later, possibly days and restarts later) → the grant is PERSISTED as a
   *    pending claim ({@link persistSelfRegistrationGrantClaim}) and lands when
   *    the first `sys_member` row for the user is written
   *    ({@link settleDeferredSelfRegistrationGrant}). Nothing is written to
   *    `sys_user_permission_set` without an organization.
   *
   * A failure here is reported at the DURABILITY level (`error` when the sink
   * carries it): the system keeps looking normal from the outside while a
   * grant the configuration claims has not landed — the declared≠enforced
   * state #11739 exists to close. The consequence and the fix ride the first
   * line.
   */
  private async settleSelfRegistrationGrant(user: any): Promise<void> {
    let staged: { setName: string; stagedAtMs: number } | undefined;
    try {
      const email = typeof user?.email === 'string' ? user.email.trim().toLowerCase() : '';
      const userId = typeof user?.id === 'string' ? user.id : '';
      if (!email || !userId) return;
      this.prunePendingSelfRegistrationGrants();
      staged = this.pendingSelfRegistrationGrants.get(email);
      if (!staged) return;
      this.pendingSelfRegistrationGrants.delete(email);
      const engine = this.config.dataEngine;
      if (!engine) {
        this.reportUngrantedSelfRegistrant(userId, staged.setName, 'no data engine is available');
        return;
      }
      const sys = withSystemReadContext(engine) as any;
      // A user created moments ago holds at most the one membership its own
      // creation bound, so the first row found is THE first membership.
      const memberships: any[] = await sys.find('sys_member', { where: { user_id: userId }, limit: 1 });
      const organizationId = memberships[0]?.organization_id;
      if (typeof organizationId === 'string' && organizationId) {
        await this.landSelfRegistrationGrant(engine, userId, staged.setName, organizationId);
        return;
      }
      await this.persistSelfRegistrationGrantClaim(engine, userId, staged.setName);
    } catch (error) {
      this.reportUngrantedSelfRegistrant(
        typeof user?.id === 'string' ? user.id : '(unknown)',
        staged?.setName ?? '(unknown)',
        (error as Error)?.message ?? String(error),
      );
    }
  }

  /**
   * Write the self-registration grant, owned by `organizationId` — the
   * organization of the membership it travels with. Idempotent: a grant the
   * user already holds naming this set settles the question.
   *
   * [ADR-0131 D3/D4] The grant names the declared set BY NAME — the name
   * admission asked the security catalog and the activation ledger about — so
   * no `sys_permission_set` row is read to write it, and none needs to exist.
   * Already held? Asked by the same name, in any organization: the grant is
   * the self-registrant's one declared set, so a second membership (or a
   * replayed claim) writes no second grant.
   */
  private landSelfRegistrationGrant(
    engine: unknown,
    userId: string,
    setName: string,
    organizationId: string,
  ): Promise<void> {
    // [#25224 cut 8] The body moved to `auth-manager-membership-admission.ts` (see `MembershipAdmissionHost`).
    const readConfig = () => this.config;
    const host: Pick<MembershipAdmissionHost, 'config'> = {
      get config() { return readConfig(); },
    };
    return landSelfRegistrationGrant.call(host, engine, userId, setName, organizationId);
  }

  /**
   * The `identifier` prefix of a pending self-registration grant claim — a
   * `sys_verification` row whose identifier is this prefix plus the user id
   * and whose `value` is the declared set's name.
   *
   * Why `sys_verification`, and not a new object or a column: it is the auth
   * layer's existing store of one-shot claims keyed on an identifier with an
   * expiry (reset tokens, OTPs, magic links), it survives a restart, and it is
   * deployment-level — no organization column (ADR-0131 D1, fate 1), so a
   * claim held before any organization exists is not an organization-less
   * tenant row. Nothing the user row or account records tells a self-registrant
   * apart from an invited, operator-created or bootstrap user (admission
   * decides that from the request, not from stored state), so the claim is the
   * one persisted fact that does.
   */
  private static readonly SELF_REG_GRANT_CLAIM_PREFIX = 'self-registration-grant:';

  /**
   * How long a pending claim waits for the first membership. better-auth's
   * own verification cleanup deletes expired rows, and an expired claim is
   * never honoured, so a registrant who first joins an organization after
   * this window holds only the deployment's baseline.
   */
  private static readonly SELF_REG_GRANT_CLAIM_TTL_MS = 365 * 24 * 60 * 60 * 1000;

  /**
   * Persist the pending grant for a registrant who belongs to no organization
   * yet. Refused (reported, nothing written) when the engine offers no
   * middleware seam: the claim could never settle there, and a claim nothing
   * will consume is the declared≠enforced state this path closes.
   */
  private async persistSelfRegistrationGrantClaim(engine: unknown, userId: string, setName: string): Promise<void> {
    if (!AuthManager.firstMembershipObservedEngines.has(engine as object)) {
      this.reportUngrantedSelfRegistrant(
        userId,
        setName,
        'the user belongs to no organization yet and the data engine offers no middleware seam on which the ' +
          'first membership could settle the grant',
      );
      return;
    }
    const sys = withSystemReadContext(engine as never) as any;
    await sys.insert(
      'sys_verification',
      {
        id: `ver_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`,
        identifier: `${AuthManager.SELF_REG_GRANT_CLAIM_PREFIX}${userId}`,
        value: setName,
        expires_at: new Date(Date.now() + AuthManager.SELF_REG_GRANT_CLAIM_TTL_MS),
      },
      { context: { isSystem: true } },
    );
    this.config.logger?.info?.(
      '[audience] the self-registrant belongs to no organization yet — the declared permission set is granted ' +
        'with their first membership',
      { userId, permissionSet: setName },
    );
  }

  /** The engines whose `sys_member` inserts {@link observeFirstMemberships} watches. */
  private static readonly firstMembershipObservedEngines = new WeakSet<object>();

  /**
   * Register, once per engine, the middleware that settles a pending
   * self-registration grant when a `sys_member` row is written. A data-layer
   * seam rather than one hook per membership path, because the first
   * membership arrives through several writers — better-auth's organization
   * create (the creator as owner) and invitation acceptance, its server-side
   * add-member, the membership reconciler, the Default Organization bootstrap
   * and host hooks — and every one of them inserts through this engine.
   */
  private observeFirstMemberships(engine: unknown): void {
    if (!engine || typeof engine !== 'object') return;
    const register = (engine as { registerMiddleware?: unknown }).registerMiddleware;
    if (typeof register !== 'function') return;
    if (AuthManager.firstMembershipObservedEngines.has(engine)) return;
    try {
      (register as (fn: (opCtx: any, next: () => Promise<void>) => Promise<void>) => void).call(
        engine,
        async (opCtx: any, next: () => Promise<void>) => {
          await next();
          if (opCtx?.object !== 'sys_member') return;
          if (opCtx?.operation !== 'insert' && opCtx?.operation !== 'create') return;
          const written = opCtx?.result ?? opCtx?.data;
          for (const row of Array.isArray(written) ? written : [written]) {
            const userId = row?.user_id;
            const organizationId = row?.organization_id;
            if (typeof userId !== 'string' || !userId) continue;
            if (typeof organizationId !== 'string' || !organizationId) continue;
            await this.settleDeferredSelfRegistrationGrant(engine, userId, organizationId);
          }
        },
      );
      AuthManager.firstMembershipObservedEngines.add(engine);
    } catch {
      // An engine that refuses the registration has no seam: a registrant with
      // no organization is then reported ungranted at sign-up, never parked.
    }
  }

  /**
   * Land a pending self-registration grant on the user's first membership,
   * owned by that membership's organization. The claim is CONSUMED before the
   * grant is written — read, deleted by id, then acted on — so it is honoured
   * once; a later membership finds no claim and writes no second grant.
   */
  private async settleDeferredSelfRegistrationGrant(
    engine: unknown,
    userId: string,
    organizationId: string,
  ): Promise<void> {
    let setName: string | undefined;
    try {
      const sys = withSystemReadContext(engine as never) as any;
      const claims: any[] = await sys.find('sys_verification', {
        where: {
          identifier: `${AuthManager.SELF_REG_GRANT_CLAIM_PREFIX}${userId}`,
          expires_at: { $gt: new Date() },
        },
        limit: 1,
      });
      const claim = claims[0];
      if (!claim?.id) return;
      // `value` is `internal: true`: the engine's read path strips it, so it is
      // recovered through the privileged accessor (`internal-field-readback.ts`).
      await recoverInternalFieldsForSystemRead(engine as never, 'sys_verification', claim, ['value']);
      await sys.delete('sys_verification', { where: { id: claim.id }, context: { isSystem: true } });
      setName = typeof claim.value === 'string' && claim.value ? claim.value : undefined;
      if (!setName) {
        this.reportUngrantedSelfRegistrant(userId, '(unreadable)', 'the pending grant claim carries no set name');
        return;
      }
      await this.landSelfRegistrationGrant(engine, userId, setName, organizationId);
    } catch (error) {
      this.reportUngrantedSelfRegistrant(userId, setName ?? '(unknown)', (error as Error)?.message ?? String(error));
    }
  }

  private reportUngrantedSelfRegistrant(userId: string, setName: string, cause: string): void {
    // [#25224 cut 8] The body moved to `auth-manager-membership-admission.ts` (see `MembershipAdmissionHost`).
    const host: Pick<MembershipAdmissionHost, 'audienceLogError'> = {
      audienceLogError: (...a) => this.audienceLogError(...a),
    };
    return reportUngrantedSelfRegistrant.call(host, userId, setName, cause);
  }

  /**
   * Inject (or replace) the outbound email service used by better-auth
   * callbacks. Safe to call after construction but BEFORE the first
   * request hits the auth handler — callbacks read this via
   * {@link getEmailService} when invoked.
   *
   * AuthPlugin calls this on `kernel:ready` once `ctx.getService('email')`
   * resolves. For tests / serverless, callers may invoke directly.
   */
  setEmailService(email: IEmailService | undefined): void {
    this.config.emailService = email;
  }

  /** @internal Used by callback closures. */
  private getEmailService(): IEmailService | undefined {
    return this.config.emailService;
  }

  /**
   * [commit bf8d129b5] Whether an outbound email transport is wired RIGHT NOW.
   *
   * The one public read of the fact every verification link depends on: with
   * no transport the `sendVerificationEmail` callback has nowhere to send, so
   * an address can only ever become verified through a federated sign-in. The
   * boot check in `walled-owner-verification-path.ts` asks this rather than
   * re-deriving it from config, because the transport can arrive two ways —
   * host-supplied at construction, or injected on `kernel:ready` once the
   * kernel `email` service resolves — and only this object sees both.
   */
  public hasEmailTransport(): boolean {
    return !!this.config.emailService;
  }

  /**
   * #8019 — mail the address a change-email request would move the account
   * AWAY from. Maintainer ruling 2026-08-12: 「notify the OLD address — do not
   * gate on it」.
   *
   * ⛔ **This method must never throw, and must never be awaited for its
   * effect on the flow.** It is the "do not gate" half of the ruling, and the
   * enforcement lives right here: every failure — no transport wired, template
   * not seeded, SMTP down, a `status: 'failed'` delivery — is swallowed. The
   * sibling auth callbacks above do the opposite ON PURPOSE (a verification
   * mail that cannot be sent must surface, or the user is stuck on a verify
   * screen forever); this one is a notification about a change that proceeds
   * either way, so letting it raise would convert the notice into exactly the
   * blocking step the ruling refuses.
   *
   * ⛔ No undo/rollback link is passed, and the template declares no hole for
   * one: a one-click revert is a separate flow and a separate decision.
   *
   * The locale is named through the #14319 ladder: the caller's own
   * `Accept-Language` first ({@link authEmailLocaleFromRequest}), then the
   * deployment default (#8195, {@link setDefaultEmailLocale}). The request rung
   * is legitimate here precisely because the recipient IS the caller — this
   * notice goes to the account's CURRENT address, i.e. to the person who just
   * asked to change it. With neither rung answering, the argument is omitted
   * entirely and `EmailService`'s ladder resolves its documented `en-US`
   * default exactly as before.
   *
   * Commit 35e94c96b layered the per-recipient stored preference on TOP of both rungs:
   * `sys_user.locale` (#13881, ruling 2026-09-01) when the account holds one,
   * then this request's `Accept-Language`, then the deployment default. The
   * request rung did not lose its argument — it is still what answers for an
   * account with no stored column — it lost the tie, per the #14788 option-D
   * ruling of 2026-09-03. (#14641 then gave the invitation sends the SAME top
   * rung, on the address / phone number rather than a user id — an invitee who
   * ALREADY holds a row gets their own language, and only a genuinely new
   * invitee still takes the deployment default.)
   */
  private sendChangeEmailNotice(
    from: { email: string; name?: string; id?: string },
    newEmail: string,
    requestSource?: unknown,
  ): Promise<void> {
    // [#25224 cut 5] The body moved to `auth-manager-email-sms-delivery.ts` (see `EmailSmsDeliveryHost`).
    const readConfig = () => this.config;
    const host: Pick<EmailSmsDeliveryHost, 'config' | 'emailLocaleArg' | 'getAppName' | 'getEmailService' | 'storedRecipientLocale'> = {
      get config() { return readConfig(); },
      emailLocaleArg: (...a) => this.emailLocaleArg(...a),
      getAppName: (...a) => this.getAppName(...a),
      getEmailService: (...a) => this.getEmailService(...a),
      storedRecipientLocale: (...a) => this.storedRecipientLocale(...a),
    };
    return sendChangeEmailNotice.call(host, from, newEmail, requestSource);
  }

  /**
   * Mail the account whose password just changed what the change left active:
   * its API keys, its linked sign-in accounts, the apps it authorized, the
   * OAuth applications it registered and the SCIM credentials it minted
   * (`password-reset-ends-added-access.ts`). A password change, unlike a
   * reset, ends none of them, so the account's owner is reminded of each. Sent
   * only when there is something to list, to the account's own address, in
   * its own stored language first (the ladder `sendChangeEmailNotice`
   * follows).
   *
   * ⛔ Never throws: like the change-email notice, a reminder that cannot be
   * sent — no transport, no template, a failed delivery — is logged at warn
   * and never fails the change.
   */
  private sendPasswordChangeReminder(
    to: { email: string; name?: string; id?: string },
    kept: {
      apiKeys: readonly string[];
      signInAccounts: readonly string[];
      authorizedApps: readonly string[];
      ownedApps: readonly string[];
      scimCredentials: readonly string[];
    },
    requestSource?: unknown,
  ): Promise<void> {
    const readConfig = () => this.config;
    const host: Pick<EmailSmsDeliveryHost, 'config' | 'emailLocaleArg' | 'getAppName' | 'getEmailService' | 'storedRecipientLocale'> = {
      get config() { return readConfig(); },
      emailLocaleArg: (...a) => this.emailLocaleArg(...a),
      getAppName: (...a) => this.getAppName(...a),
      getEmailService: (...a) => this.getEmailService(...a),
      storedRecipientLocale: (...a) => this.storedRecipientLocale(...a),
    };
    return sendPasswordChangeReminder.call(host, to, kept, requestSource);
  }

  /**
   * Mail the account a completed self-service reset just ended for what the
   * reset ended — counts of its API keys, linked sign-in accounts and
   * authorized apps, and each OAuth application it disabled and each SCIM
   * credential it revoked by name, and how many calendar links it deleted — and what it kept: the single sign-on
   * providers the account registered and its second factor, so the owner can
   * check them (`password-reset-ends-added-access.ts`). Sent after every
   * completed self-service reset, to the account's own address, in its own
   * stored language first (the ladder `sendChangeEmailNotice` follows).
   *
   * ⛔ Never throws: like the change reminder, a notice that cannot be sent —
   * no transport, no template, a failed delivery — is logged at warn and
   * never fails the reset.
   */
  private sendPasswordResetNotice(
    to: { email: string; name?: string; id?: string },
    ended: {
      apiKeys: number;
      signInAccounts: number;
      authorizedApps: number;
      ownedApps: readonly string[];
      scimCredentials: readonly string[];
      calendarLinks?: number;
    },
    kept: { ssoProviders: readonly string[]; twoFactor: boolean },
    requestSource?: unknown,
  ): Promise<void> {
    const readConfig = () => this.config;
    const host: Pick<EmailSmsDeliveryHost, 'config' | 'emailLocaleArg' | 'getAppName' | 'getEmailService' | 'storedRecipientLocale'> = {
      get config() { return readConfig(); },
      emailLocaleArg: (...a) => this.emailLocaleArg(...a),
      getAppName: (...a) => this.getAppName(...a),
      getEmailService: (...a) => this.getEmailService(...a),
      storedRecipientLocale: (...a) => this.storedRecipientLocale(...a),
    };
    return sendPasswordResetNotice.call(host, to, ended, kept, requestSource);
  }

  /**
   * Inject (or replace) the outbound SMS service used by the phone-number
   * OTP callbacks and the SMS invite path (#2780). Mirrors
   * {@link setEmailService}: resolved lazily per send, so it is safe to set
   * after construction — AuthPlugin wires it on `kernel:ready` once
   * `ctx.getService('sms')` (service-sms) resolves.
   */
  setSmsService(sms: ISmsService | undefined): void {
    this.config.smsService = sms;
  }

  /** @internal Used by callback closures. */
  private getSmsService(): ISmsService | undefined {
    return this.config.smsService;
  }

  /** Lazy per-number OTP send guard (#2780) — see otp-send-guard.ts. */
  private _otpSendGuard?: OtpSendGuard;
  private getOtpSendGuard(): OtpSendGuard {
    // [#25224 cut 5] The body moved to `auth-manager-email-sms-delivery.ts` (see `EmailSmsDeliveryHost`).
    const readOtpSendGuard = () => this._otpSendGuard;
    const writeOtpSendGuard = (v: AuthManager['_otpSendGuard']) => { this._otpSendGuard = v; };
    const readConfig = () => this.config;
    const host: Pick<EmailSmsDeliveryHost, '_otpSendGuard' | 'config'> = {
      get _otpSendGuard() { return readOtpSendGuard(); },
      set _otpSendGuard(v) { writeOtpSendGuard(v); },
      get config() { return readConfig(); },
    };
    return getOtpSendGuard.call(host);
  }

  /**
   * #2780 — admission check for the OTP send endpoints, called from the
   * `hooks.before` middleware (see the `/phone-number/*` branch there for
   * why it cannot live in the `sendOTP` callback). Consumes one unit of the
   * per-number budget and throws TOO_MANY_REQUESTS when the cooldown /
   * hourly cap is exhausted. No-op while OTP is undeliverable — the send
   * callback then fails loudly with 400 SMS_SERVICE_REQUIRED instead.
   */
  assertPhoneOtpSendAllowed(phone: string): Promise<void> {
    // [#25224 cut 5] The body moved to `auth-manager-email-sms-delivery.ts` (see `EmailSmsDeliveryHost`).
    const host: Pick<EmailSmsDeliveryHost, 'getOtpSendGuard' | 'isPhoneOtpDeliverable'> = {
      getOtpSendGuard: (...a) => this.getOtpSendGuard(...a),
      isPhoneOtpDeliverable: (...a) => this.isPhoneOtpDeliverable(...a),
    };
    return assertPhoneOtpSendAllowed.call(host, phone);
  }

  /**
   * #2780 — deliver a phone OTP through the SMS service.
   *
   * Security posture (all named requirements of #2780):
   *  - No deliverable SMS service ⇒ throw a 400 `SMS_SERVICE_REQUIRED`
   *    `APIError` (loud, and a status the caller can branch on).
   *  - The per-number cooldown + hourly cap live in the `hooks.before`
   *    admission check, NOT here: better-auth stores the fresh code before
   *    invoking this callback, so a rejection at this point would still
   *    rotate (invalidate) the previously delivered code — letting a
   *    blocked resend or an endpoint-spamming attacker void a user's valid
   *    OTP. See the `/phone-number/*` branch in `hooks.before`.
   *  - The code is embedded in the message body ONLY — it must never reach
   *    a log line or an error message (the SmsService logs masked numbers
   *    and statuses, never bodies).
   */
  private deliverPhoneOtp(phone: string, code: string): Promise<void> {
    // [#25224 cut 5] The body moved to `auth-manager-email-sms-delivery.ts` (see `EmailSmsDeliveryHost`).
    const readConfig = () => this.config;
    const host: Pick<EmailSmsDeliveryHost, 'config' | 'getAppName' | 'getSmsService' | 'isPhoneOtpDeliverable' | 'renderPhoneSmsBody' | 'storedRecipientLocale'> = {
      get config() { return readConfig(); },
      getAppName: (...a) => this.getAppName(...a),
      getSmsService: (...a) => this.getSmsService(...a),
      isPhoneOtpDeliverable: (...a) => this.isPhoneOtpDeliverable(...a),
      renderPhoneSmsBody: (...a) => this.renderPhoneSmsBody(...a),
      storedRecipientLocale: (...a) => this.storedRecipientLocale(...a),
    };
    return deliverPhoneOtp.call(host, phone, code);
  }

  /**
   * #2780 — send the SMS variant of an import invitation: the account
   * exists (placeholder email, phone identity) and the user should sign in
   * with a verification code, then set a password. Carries NO credential —
   * the OTP is requested by the user themself at the sign-in page.
   *
   * Throws when no SMS service is wired (callers gate on
   * {@link isSmsServiceAvailable} first).
   */
  sendPhoneInviteSms(phone: string): Promise<void> {
    // [#25224 cut 5] The body moved to `auth-manager-email-sms-delivery.ts` (see `EmailSmsDeliveryHost`).
    const host: Pick<EmailSmsDeliveryHost, 'getAppName' | 'getCanonicalOrigin' | 'getConsolePageUrl' | 'getSmsService' | 'renderPhoneSmsBody' | 'storedRecipientLocale'> = {
      getAppName: (...a) => this.getAppName(...a),
      getCanonicalOrigin: (...a) => this.getCanonicalOrigin(...a),
      getConsolePageUrl: (...a) => this.getConsolePageUrl(...a),
      getSmsService: (...a) => this.getSmsService(...a),
      renderPhoneSmsBody: (...a) => this.renderPhoneSmsBody(...a),
      storedRecipientLocale: (...a) => this.storedRecipientLocale(...a),
    };
    return sendPhoneInviteSms.call(host, phone);
  }

  /**
   * #2815 — the deployment-default locale for auth SMS bodies, sourced from
   * the live `localization.locale` setting. AuthPlugin pushes it on
   * `kernel:ready` and on every settings change (same pattern as
   * {@link setAppName}). Unset ⇒ the built-in English text.
   *
   * Commit 35e94c96b — this is now the SECOND rung, not the whole answer. The OTP send
   * reads the recipient's own `sys_user.locale` first (#13881, ruling
   * 2026-09-01, the same column the messaging channels resolve per recipient)
   * and falls here when the account holds none. #14641 gave the SMS INVITE
   * path the same rung, matched on `phone_number` — though the one in-repo
   * caller (identity import) creates a row that never carries a `locale`, so
   * that flow still lands HERE in practice. This rung answers when the
   * number resolves no row, or the row names no language.
   */
  setDefaultSmsLocale(locale: string | undefined): void {
    this.smsLocale = locale?.trim() || undefined;
  }
  private smsLocale?: string;

  /**
   * #8195 — the deployment-default locale named on every auth **email**, so the
   * localized `sys_email_template` rows can be selected at all.
   *
   * This is the SECOND rung of a two-rung ladder, not the whole of it. The
   * request's own `Accept-Language` outranks it — see
   * {@link authEmailLocaleFromRequest}, which carries the operative ruling.
   * What lands here is the deployment's declaration, used when the request
   * asked for nothing this platform ships a row for, or when there is no
   * request at all (invitations, scheduled and admin-initiated mail).
   *
   * The deployment's declaration has two producers of its own (#14591): the
   * workspace's `localization.locale` (ADR-0053) whenever the operator has
   * explicitly set one, and `II18nService.getDefaultLocale()` — the app
   * artifact's build-time `i18n.defaultLocale` — standing underneath it. Email
   * read only the build-time half before, so a workspace that switched to
   * Chinese in Setup received Chinese auth SMS and English auth mail. That
   * precedence is resolved in `AuthPlugin`; this setter stays a plain sink for
   * whichever of the two won, and the request rung is applied above it at send
   * time.
   *
   * AuthPlugin pushes the value on `kernel:ready`, exactly as it pushes
   * {@link setDefaultSmsLocale}. Unset ⇒ nothing is named and `EmailService`'s
   * ladder resolves its documented `en-US` default.
   *
   * ⚠️ Ruling history, because this rung used to be the ONLY one. The
   * 2026-08-13 ruling made the deployment default the whole answer and
   * REJECTED `Accept-Language` outright, reasoning that auth mail is
   * frequently sent outside the triggering request — invitations,
   * admin-initiated resets — so a per-device header was the wrong authority
   * for it. **That ruling was superseded on 2026-09-02** (#14319): cloud
   * self-service signup has no workspace yet, so no deployment default can
   * represent that user at all, and English mail to a Chinese signup was the
   * measured result. The 2026-08-13 reasoning did not simply lose — it is why
   * the request rung applies only where the requester IS the recipient, and
   * why the invitation send below still reads this rung.
   *
   * Per-user locale EXISTS since #13881 (maintainer ruling 2026-09-01):
   * `sys_user.locale`, resolved per recipient by service-messaging for
   * notification mail (`recipient-locale.ts`). Commit 35e94c96b layered it on top of
   * this ladder for the sends that hold a recipient row — reset, verification
   * and the change-email notice — so the order is stored → request → this
   * rung, per the #14788 option-D ruling of 2026-09-03. Nothing here changed:
   * this is still what answers when neither rung above names a locale, which
   * is every send to an account that never set one. #14641 then reached the
   * invitation send too — but only through the STORED rung, matched on the
   * invitee's address: an invitation to an address with no `sys_user` row (the
   * common case) still reads exactly this rung, and the inviter's
   * `Accept-Language` remains rejected on that send.
   */
  setDefaultEmailLocale(locale: string | undefined): void {
    this.emailLocale = normalizeAuthEmailLocale(locale);
  }
  private emailLocale?: string;

  /**
   * Commit 35e94c96b — the ladder's TOP rung: the recipient's own `sys_user.locale`,
   * read best-effort off the identity row.
   *
   * Returns `undefined` for every shape that cannot name a language — no data
   * engine, no matching row, an unset column, or a value
   * {@link normalizeRecipientLocale} refuses. ⛔ It must never throw and must
   * never be the reason a send fails: a language is a courtesy, delivery is
   * not, and every caller below layers the remaining rungs underneath. That is
   * the same posture `service-messaging`'s email channel takes on the
   * notification path (`email-channel.ts` retries address-only and warns), and
   * the ruling's item 3 — no path may dead-letter because of the locale read.
   *
   * The read is one row on an indexed predicate, projected to the single
   * column, under a system context — the recipient's own language must resolve
   * regardless of who triggered the send, which is exactly the
   * admin-initiated case commit 35e94c96b fixed, and the INVITER-triggered case
   * #14641 added. Three predicates, one per caller shape: `sys_user.id` (the
   * sends that hold a user row), the unique `phone_number` (the SMS sends,
   * which are handed a number and nothing else), and the unique `email` (the
   * two sends handed an address for an account that may not exist yet — the
   * invitation since #14641 and the magic link since #15106). All three are
   * `unique: true` in the better-auth `user` table this object is backed by
   * (`@better-auth/core` `db/get-tables.mjs`).
   */
  private storedRecipientLocale(where: Record<string, unknown>): Promise<string | undefined> {
    // [#25224 cut 5] The body moved to `auth-manager-email-sms-delivery.ts` (see `EmailSmsDeliveryHost`).
    const host: Pick<EmailSmsDeliveryHost, 'getDataEngine'> = {
      getDataEngine: (...a) => this.getDataEngine(...a),
    };
    return storedRecipientLocale.call(host, where);
  }

  /**
   * The `locale` fragment spread into every auth `sendTemplate` call.
   *
   * Spread-when-set rather than always-passed: an explicit `locale: undefined`
   * and an absent key travel the same path today, but only the absent key is
   * what the ladder's "no locale means the DOCUMENTED default" contract is
   * written against.
   *
   * Commit 35e94c96b — three rungs now, in the order ruled for #14788 on 2026-09-03
   * (option D): the recipient's own **stored** `sys_user.locale` → the
   * **request**'s `Accept-Language` (#14319) → the **deployment** default
   * (#8195). The recorded reasoning is that a value the user chose is stronger
   * evidence of intent than the `Accept-Language` the browser just sent — and
   * the case that forces the order is the send where the requester is NOT the
   * recipient (an admin-initiated password reset), where the request rung
   * carries the *admin's* browser language onto the *user's* mail.
   *
   * `storedLocale` arrives already through {@link normalizeRecipientLocale}
   * (see {@link storedRecipientLocale}); {@link normalizeAuthEmailLocale} then
   * maps it onto the row spelling, exactly as the deployment rung is mapped.
   * Deliberately NOT the narrower `authEmailLocaleFromRequest` treatment, which
   * requires a hit in `AUTH_EMAIL_TEMPLATE_LOCALES`: that narrowing exists
   * because "a per-request header is a weaker claim than a deployment's
   * declaration", and a column the user set for themselves is not the weak
   * claim — a tenant overlaying `en-GB` rows must be able to ask for them.
   *
   * A caller with no recipient row in hand passes nothing and gets exactly the
   * two-rung #14319 behaviour.
   */
  private emailLocaleArg(requestSource?: unknown, storedLocale?: string): { locale?: string } {
    const locale =
      normalizeAuthEmailLocale(storedLocale) ??
      authEmailLocaleFromRequest(requestSource) ??
      this.emailLocale;
    return locale ? { locale } : {};
  }

  /**
   * #2815 — resolve an auth SMS body: the tenant's
   * `sys_notification_template` row for `(topic, 'sms', locale chain)` when
   * one exists, else the built-in bilingual text. Template lookups are
   * best-effort — an outage must never block an OTP send.
   *
   * Commit 35e94c96b — `storedLocale` is the recipient's own `sys_user.locale` when the
   * caller could resolve one ({@link storedRecipientLocale}); the deployment
   * default stands underneath it. There is NO request rung on this surface:
   * the ruled ladder's middle rung is the request's `Accept-Language`, and an
   * SMS body is chosen at delivery time from a phone number — the send-OTP
   * route hands the callback `{ phoneNumber, code }` and nothing else
   * (measured against the installed better-auth 1.7.x, not assumed). So the
   * ruled chain collapses here to stored → deployment, with the built-in `en`
   * row as {@link phoneSmsLocaleChain}'s terminal floor exactly as before.
   *
   * A caller that passes nothing — or one whose recipient resolves no row —
   * gets exactly the deployment default, as before commit 35e94c96b. #14641 made the
   * SMS invite path a passer rather than an abstainer; it is no longer the
   * standing example of a caller that names nothing.
   *
   * The template row is read in the organization this deployment-level act
   * resolves to — `tenancy.defaultOrgId()`, the same answer the membership
   * reconciler binds a new user to (ADR-0093 D3): the Default Organization
   * when no wall is requested, `null` under a requested wall, where no row is
   * read and the built-in text is sent (`phone-sms-texts.ts`, "Which
   * organization's row"). No tenancy service, or a failed resolution, is
   * `null` too: the built-in text, never a blocked send.
   */
  private renderPhoneSmsBody(
    topic: string,
    data: Record<string, unknown>,
    storedLocale?: string,
  ): Promise<string> {
    // [#25224 cut 5] The body moved to `auth-manager-email-sms-delivery.ts` (see `EmailSmsDeliveryHost`).
    const readConfig = () => this.config;
    const readSmsLocale = () => this.smsLocale;
    const host: Pick<EmailSmsDeliveryHost, 'config' | 'getDataEngine' | 'smsLocale'> = {
      get config() { return readConfig(); },
      getDataEngine: (...a) => this.getDataEngine(...a),
      get smsLocale() { return readSmsLocale(); },
    };
    return renderPhoneSmsBody.call(host, topic, data, storedLocale);
  }

  /**
   * Override the brand name surfaced in built-in auth emails (`{{appName}}`),
   * sourced from the live `branding.workspace_name` setting.
   *
   * AuthPlugin calls this on `kernel:ready` (and again whenever the setting
   * changes) once the `settings` service resolves. Passing `undefined` clears
   * the override so resolution falls back to the configured `appName`. The
   * value only reflects an *explicitly set* setting — when the operator has
   * not customised it, AuthPlugin passes `undefined` so a deployment's
   * configured `appName` (e.g. `OS_APP_NAME`) keeps precedence.
   *
   * The TOTP issuer reads the same value, but when the better-auth instance
   * is BUILT (see `createAuthInstance`), not per enrollment: an override set
   * after the build reaches it at the next rebuild.
   */
  setAppName(name: string | undefined): void {
    this.appNameOverride = name?.trim() || undefined;
  }
  private appNameOverride?: string;

  /**
   * @internal The deployment's product name: `{{appName}}` in built-in
   * templates, and the TOTP issuer handed to better-auth as its `appName`.
   */
  private getAppName(): string {
    return this.appNameOverride ?? this.config.appName ?? 'ObjectStack';
  }

  /**
   * Get the underlying better-auth instance
   * Useful for advanced use cases
   */
  getAuthInstance(): Promise<Auth<any>> {
    return this.getOrCreateAuth();
  }

  /**
   * Handle an authentication request: the plugin's WHOLE auth surface.
   *
   * [#32637] A request under `basePath` is answered by the route table
   * `AuthPlugin` bound to this manager ({@link bindRouteSurface}) — the same
   * registration that fills the self-hosted mount, so the routes the platform
   * mounts itself (`/config`, the `/admin/*` doors, …), their mount-layer
   * checks, and better-auth behind them through that table's catch-all. A host
   * that forwards its auth path here serves exactly what the self-hosted mount
   * serves and nothing else. With no bound table (a manager constructed on its
   * own), or for a path outside `basePath`, the request goes straight to
   * better-auth ({@link handleVendorRequest}), as it always did.
   *
   * An exception on the table reaches the caller as a rejection: the host
   * turns it into its own public error body.
   *
   * @param request - Web standard Request object
   * @param transport - What the transport knows about the request that a Fetch
   *   `Request` does not carry: `remoteAddress` is its peer address
   *   (`IHttpRequest.remoteAddress`). Omitted, the request's client address is
   *   established from trusted forwarded headers alone, and is undetermined
   *   when `trustProxy` is not declared. Either way the vendored library is
   *   handed that address and no other (`client-address-vendor.ts`), and the
   *   table's mount-layer checks judge by that same address.
   * @returns Web standard Response object
   */
  handleRequest(request: Request, transport?: { remoteAddress?: string }): Promise<Response> {
    const surface = this.routeSurface;
    if (surface && this.betterAuthEndpointPath(request) !== undefined) return surface.fetch(request, transport);
    return this.handleVendorRequest(request, transport);
  }

  /**
   * [#32637] Bind the plugin's own route table: from now on
   * {@link handleRequest} answers through it and {@link ownsRoute} counts its
   * routes. `AuthPlugin` binds it in `init()`, right after constructing this
   * manager, so the table is complete before the first request.
   *
   * @internal The plugin's wiring, not an extension point.
   */
  bindRouteSurface(surface: AuthRouteSurface | undefined): void {
    this.routeSurface = surface;
  }

  /** [#32637] The table {@link bindRouteSurface} bound, if any. */
  private routeSurface?: AuthRouteSurface;

  /**
   * better-auth's universal handler ALONE — the vendor entry.
   *
   * Every in-process re-dispatch into the vendor goes here, never through
   * {@link handleRequest}: a bridge mounted on the route table that re-dispatched
   * through `handleRequest` would be answered by that table again — the
   * table's catch-all would call itself, and a gate-then-delegate mount on the
   * vendor's own path (`/admin/remove-user`) would call its own route — and
   * the mount-layer checks would run a second time on one request.
   *
   * better-auth catches internal errors (database / adapter / ORM) and
   * returns a 500 Response instead of throwing.  We therefore inspect the
   * response status and log server errors so they are not silently swallowed.
   *
   * @param request - Web standard Request object
   * @param transport - As {@link handleRequest}'s.
   * @returns Web standard Response object
   */
  handleVendorRequest(request: Request, transport?: { remoteAddress?: string }): Promise<Response> {
    // [#25224 cut 10] The body moved to `auth-manager-request-routing.ts` (see `RequestRoutingHost`).
    const host: Pick<RequestRoutingHost, 'config' | 'betterAuthEndpointPath' | 'getOrCreateAuth' | 'resolveClientAddress' | 'runSubjectErasureAtomically' | 'answerOAuthTokenRevocation' | 'runSsoCallback' | 'runSsoLogout' | 'runSsoDiscoveryEgress' | 'resolveAuthSecret' | 'rerunScimCleanupAfterUnchangedWrite'> = {
      config: this.config,
      betterAuthEndpointPath: (...a) => this.betterAuthEndpointPath(...a),
      getOrCreateAuth: (...a) => this.getOrCreateAuth(...a),
      resolveClientAddress: (...a) => this.resolveClientAddress(...a),
      runSubjectErasureAtomically: (...a) => this.runSubjectErasureAtomically(...a),
      answerOAuthTokenRevocation: (...a) => this.answerOAuthTokenRevocation(...a),
      runSsoCallback: (...a) => this.runSsoCallback(...a),
      runSsoLogout: (...a) => this.runSsoLogout(...a),
      runSsoDiscoveryEgress: (...a) => this.runSsoDiscoveryEgress(...a),
      resolveAuthSecret: (...a) => this.resolveAuthSecret(...a),
      rerunScimCleanupAfterUnchangedWrite: (...a) => this.rerunScimCleanupAfterUnchangedWrite(...a),
    };
    return handleRequest.call(host, request, transport);
  }

  /**
   * The guard SSO discovery sends its reads through: the host's
   * ({@link AuthManagerOptions.ssoDiscoveryEgress}), else one built once per
   * manager, whose refusals go to this manager's logger.
   */
  private ssoDiscoveryEgressGuard(): Promise<EgressGuard> {
    if (!this.ssoDiscoveryEgressGuardPromise) {
      const configured = this.config.ssoDiscoveryEgress;
      this.ssoDiscoveryEgressGuardPromise = configured
        ? Promise.resolve(configured)
        : import('./sso-discovery-egress.js').then(({ createSsoDiscoveryEgressGuard }) =>
          createSsoDiscoveryEgressGuard(this.config.logger ? { logger: this.config.logger } : {}),
        );
      // A guard that cannot be built is asked again on the next read, not cached.
      this.ssoDiscoveryEgressGuardPromise.catch(() => {
        this.ssoDiscoveryEgressGuardPromise = undefined;
      });
    }
    return this.ssoDiscoveryEgressGuardPromise;
  }

  private ssoDiscoveryEgressGuardPromise?: Promise<EgressGuard>;

  /**
   * Run a vendor endpoint that reads an identity provider (`/sso/register`,
   * `/sign-in/sso`, `/sso/callback/*`) inside the SSO discovery scope
   * (`sso-discovery-egress.ts`). The scope judges only reads at origins the
   * request's provider configuration names: the global before-hook names a
   * registration's, and the auth context's observed adapter
   * (`ssoProviderReadsObserverPlugin`, mounted with `sso`) names a stored
   * provider's as the vendor reads its row. Every other read the request
   * makes is sent as it was. A context whose adapter is not observed (a view
   * that does not hand its reads on through the observed one) is answered
   * `503 SERVICE_UNAVAILABLE` before the endpoint runs, so nothing is read or
   * sent: its provider reads could not be judged. Reached only when the built
   * instance mounts the vendor's `sso` plugin (`mountsSsoEndpoints`, judged in
   * `handleRequest`): a kernel without SSO answers the vendor's own 404.
   */
  private async runSsoDiscoveryEgress(run: () => Promise<Response>): Promise<Response> {
    const [{ runInSsoDiscoveryEgressScope, observesSsoProviderReads }, guard, auth] = await Promise.all([
      import('./sso-discovery-egress.js'),
      this.ssoDiscoveryEgressGuard(),
      this.getOrCreateAuth(),
    ]);
    const context = (await auth.$context) as { adapter?: unknown } | undefined;
    if (!observesSsoProviderReads(context?.adapter)) {
      this.audienceLogError(
        '[AuthManager] SSO request refused: the auth context\'s adapter does not hand its provider reads on through the SSO discovery observer, so the reads they name could not be judged.',
      );
      return new Response(
        JSON.stringify({
          success: false,
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: 'SSO is unavailable: this server cannot judge its reads of an identity provider. Nothing was read or sent.',
          },
        }),
        { status: 503, headers: { 'content-type': 'application/json' } },
      );
    }
    return (await runInSsoDiscoveryEgressScope(guard, run)).value;
  }

  /**
   * Run one enterprise SSO callback inside the refusal scope
   * (`sso-oidc-refusal-cause.ts`): an OIDC callback (`/sso/callback/:providerId`)
   * whose refusal names its cause on the redirect's `error_description` and in
   * one `warn` line on this manager's logger, and a SAML ACS
   * (`/sso/saml2/sp/acs/:providerId`) whose refusal lands on the sign-in's error
   * URL, read from the relay state before better-auth consumes it, or for an
   * IdP-initiated response (no relay state) on the platform error page. An
   * OIDC callback of the third-party-initiated shape (`iss`, no code) passes
   * the entry of `sso-third-party-initiated-login.ts` first. `transport` is the
   * one {@link handleRequest} was handed for the callback: the entry's
   * re-dispatched start is handed it too (#24877).
   */
  private runSsoCallback(
    callback: SsoCallbackRequest,
    run: () => Promise<Response>,
    transport?: { remoteAddress?: string },
  ): Promise<Response> {
    // A SAML ACS request runs with its provider's IdP-initiated toggle in
    // scope: the vendor's one plugin-wide option answers it per provider
    // (`sso-sign-in-options.ts`, ruling record 6718355623). Its single-logout
    // switch too (ruling record 6866334319): on, the vendor records the
    // session's NameID and SessionIndex for the sign-out
    // (`sso-sign-out-of-idp.ts`).
    const scoped =
      callback.protocol === 'saml'
        ? async (): Promise<Response> => {
            const engine = this.config.dataEngine;
            const options = await readSsoProviderSignInOptions(
              engine ? (withSystemReadContext(engine) as never) : undefined,
              callback.providerId,
            );
            // [#32086] The vendor's opaque `Invalid SAML response` names its
            // cause, read against the provider's stored configuration
            // (`sso-saml-refusal-cause.ts`).
            const readSamlConfig = async () => {
              const auth: any = await this.getOrCreateAuth();
              return readStoredSamlConfig(await auth.$context, callback.providerId);
            };
            // An unmapped member reads the standard claim the assertion
            // carries, before the NameID (`sso-saml-standard-claims.ts`): the
            // attribute names, read before the vendor consumes the body.
            const preview = await readSamlAssertionPreview(callback.request);
            // A provider keyed on a stable attribute (named, or Entra's object
            // id) finds and makes its account by that value, not the NameID
            // (`sso-saml-account-key.ts`): the provider's key attribute, and
            // the NameID and value the posted assertion carries.
            const accountKeyAttribute = preview
              ? samlAccountKeyAttributeOf(
                  await createEngineSsoProviderConfigReader(() => this.config.dataEngine as SsoProviderConfigEngine | undefined)(
                    callback.providerId,
                  ).catch(() => null),
                )
              : null;
            return runWithSamlProviderScope({
              allowIdpInitiated: options.allowIdpInitiated,
              singleLogout: options.signOutOfIdp,
              providerId: callback.providerId,
              assertionAttributeNames: preview?.attributeNames ?? [],
              accountKey: samlAccountKeyReadingOf(preview, accountKeyAttribute),
            }, () =>
              runSsoSamlRefusalCauseScope(callback, this.config.logger, readSamlConfig, run),
            );
          }
        : run;
    const callbackScope = (): Promise<Response> =>
      runSsoCallbackScope(
        callback,
        this.config.logger,
        async (saml) => {
          const auth: any = await this.getOrCreateAuth();
          const context = (await auth.$context) as SamlLandingContext;
          return readSamlAcsLanding(context, saml.providerId, saml.request);
        },
        scoped,
        // Read only when the vendor refused the sign-in for a missing email: the
        // claim the provider's email mapping names, for the refusal's log line.
        async (providerId) => {
          const stored = await createEngineSsoProviderConfigReader(
            () => this.config.dataEngine as SsoProviderConfigEngine | undefined,
          )(providerId);
          return stored ? emailClaimOfStoredOidcConfig(stored.oidcConfig) : undefined;
        },
      );
    if (callback.protocol !== 'oidc') return callbackScope();
    // [#32086] An IdP app tile's third-party-initiated request (`iss`, no code)
    // starts the vendor's own sign-in when the four checks of ruling 6764924025
    // hold; anything else reaches the vendor callback unchanged
    // (`sso-third-party-initiated-login.ts`).
    const engine = this.config.dataEngine;
    // An OIDC sign-in at a provider whose "sign out of the company sign-in
    // too" switch is on records the session's provider for its sign-out
    // (`sso-sign-out-of-idp.ts`, ruling record 6866334319).
    const recorded = async (answer: Response): Promise<Response> => {
      await recordOidcSignOutSession(this.ssoSignOutDeps(transport), callback.providerId, answer);
      return answer;
    };
    return runThirdPartyInitiatedLogin(
      callback,
      {
        readProvider: () =>
          readThirdPartyLoginProvider(engine ? (withSystemReadContext(engine) as never) : undefined, callback.providerId),
        context: async () => {
          const auth: any = await this.getOrCreateAuth();
          return (await auth.$context) as ThirdPartyLoginContext;
        },
        startUrl: new URL(`${this.getBasePath()}/sign-in/sso`, callback.request.url).href,
        // The vendor's own start, so never back through the route table.
        dispatch: (request) => this.handleVendorRequest(request, transport),
        logger: this.config.logger,
      },
      callbackScope,
    ).then(recorded);
  }

  /**
   * What `sso-sign-out-of-idp.ts` reads: better-auth's context, the provider
   * switch (system read), the session of a set of cookies, and the vendor
   * entry for an in-process re-dispatch (never back through the route table).
   */
  private ssoSignOutDeps(transport?: { remoteAddress?: string }): SsoSignOutDeps {
    const engine = this.config.dataEngine;
    return {
      context: async () => {
        const auth: any = await this.getOrCreateAuth();
        return (await auth.$context) as SignOutAuthContext;
      },
      reader: () => (engine ? (withSystemReadContext(engine) as never) : undefined),
      getSession: async (headers) => {
        const auth: any = await this.getOrCreateAuth();
        const found = await auth.api.getSession({ headers, query: { disableRefresh: true } }).catch(() => null);
        return found?.session?.id && found?.user?.id ? found : null;
      },
      dispatch: (request) => this.handleVendorRequest(request, transport),
      warn: (message) => this.config.logger?.warn?.(message),
    };
  }

  /**
   * A sign-out, or one of the vendor's SAML single-logout endpoints, with the
   * provider's "sign out of the company sign-in too" switch in scope (ruling
   * record 6866334319, `sso-sign-out-of-idp.ts`):
   *
   * - `POST /sign-out` of a session that started at a provider whose switch is
   *   on also ends the identity provider's session (SAML single logout, or
   *   an OIDC RP-initiated logout URL in the answer); any other sign-out is
   *   `run`, unchanged.
   * - `/sso/saml2/sp/slo/:providerId`, `/sso/saml2/logout/:providerId` and
   *   the SP metadata run with the vendor's `enableSingleLogout` answering the
   *   provider's switch, so they are closed for a provider with it off.
   */
  private async runSsoLogout(
    endpointPath: string | undefined,
    request: Request,
    run: () => Promise<Response>,
    transport?: { remoteAddress?: string },
  ): Promise<Response> {
    if (endpointPath === SIGN_OUT_ENDPOINT_PATH) return runSsoSignOut(this.ssoSignOutDeps(transport), request, run);
    const providerId = samlSingleLogoutProviderId(endpointPath, request);
    if (providerId === undefined) return run();
    const engine = this.config.dataEngine;
    const options = await readSsoProviderSignInOptions(
      engine ? (withSystemReadContext(engine) as never) : undefined,
      providerId,
    );
    return runWithSamlProviderScope({ singleLogout: options.signOutOfIdp }, run);
  }

  /**
   * Saving "sign out of the company sign-in too" ON through `/sso/register`
   * or `/sso/update-provider` is refused `400 VALIDATION_FAILED` on
   * `signOutOfIdp`, before the vendor writes, when the provider cannot honour
   * it: a SAML provider with no logout address, an OIDC provider whose
   * discovery document names no `end_session_endpoint`
   * (`judgeSignOutOfIdpCapability`, ruling record 6866334319). An OIDC
   * endpoint it read is kept for the after-hook, which stores it once the
   * vendor's write landed.
   *
   * Its verdict on the OIDC logout endpoint is a validation of the provider
   * the body names, so that verdict alone trusts the origins that body names
   * (`ssoDiscoveryTrustedOrigins`) beside the configured ones, on both doors.
   * The discovery read it makes keeps the configured trust, and the request's
   * own origin check never sees them (`sso-discovery-companion-origins.ts`).
   *
   * That read connects only to addresses that are public at connect time: it
   * runs in its own SSO discovery scope, which names the origins the body's
   * and the stored provider configuration read, and sends a read at one of
   * them the configured trust does not list through the outbound-request
   * guard (`sso-discovery-egress.ts`). On a registration, a refusal of the
   * discovery host the body names is answered on the member that names it,
   * as the before-hook's earlier judgement of that host answers.
   */
  private async assertSsoSignOutOfIdpSupported(ctx: any): Promise<void> {
    const path = ctx?.path;
    if (path !== '/sso/register' && path !== '/sso/update-provider') return;
    if (ctx?.body?.[SIGN_OUT_OF_IDP_BODY_KEY] !== true) return;
    const providerId = typeof ctx?.body?.providerId === 'string' ? ctx.body.providerId : '';
    if (!providerId) return;
    const context = ctx.context as SignOutAuthContext & { isTrustedOrigin: (url: string) => boolean };
    let stored: Record<string, unknown> | undefined;
    if (path === '/sso/update-provider') {
      stored = (await context.adapter
        .findOne({ model: 'ssoProvider', where: [{ field: 'providerId', value: providerId }] })
        .catch(() => null)) ?? undefined;
      // No row: the vendor answers its own 404.
      if (!stored) return;
    }
    const issuer =
      (typeof ctx.body.issuer === 'string' && ctx.body.issuer)
      || (typeof stored?.issuer === 'string' && stored.issuer)
      || undefined;
    const isTrustedLogoutOrigin = trustingBodyNamedOrigins(
      (url) => context.isTrustedOrigin(url),
      await this.ssoDiscoveryTrustedOrigins(ctx.body),
    );
    const [{ runInSsoDiscoveryEgressScope, registerDiscoveryRefusalFor, oidcConfigReadUrls }, { computeDiscoveryUrl }, guard] =
      await Promise.all([
        import('./sso-discovery-egress.js'),
        import('@better-auth/sso'),
        this.ssoDiscoveryEgressGuard(),
      ]);
    const { value: verdict, refused } = await runInSsoDiscoveryEgressScope(
      guard,
      () =>
        judgeSignOutOfIdpCapability({
          providerId,
          issuer,
          stored: stored ? { samlConfig: stored.samlConfig, oidcConfig: stored.oidcConfig } : undefined,
          body: { samlConfig: ctx.body.samlConfig, oidcConfig: ctx.body.oidcConfig },
          isTrustedOrigin: (url) => context.isTrustedOrigin(url),
          isTrustedLogoutOrigin,
        }),
      {
        reads: [
          ...oidcConfigReadUrls(issuer, ctx.body.oidcConfig, computeDiscoveryUrl),
          ...oidcConfigReadUrls(issuer, stored?.oidcConfig, computeDiscoveryUrl),
        ],
        isConfiguredTrusted: (url) => context.isTrustedOrigin(url) === true,
      },
    );
    const hostRefusal =
      refused && !refused.unresolved && path === '/sso/register'
        ? await registerDiscoveryRefusalFor(ctx.body, refused)
        : undefined;
    if (hostRefusal) {
      const { APIError } = await import('better-auth/api');
      throw new APIError(hostRefusal.status, {
        code: hostRefusal.code,
        message: hostRefusal.message,
        field: hostRefusal.field,
      });
    }
    if (!verdict.ok) {
      const { APIError } = await import('better-auth/api');
      throw new APIError(verdict.refusal.status, {
        code: verdict.refusal.code,
        message: verdict.refusal.message,
        field: verdict.refusal.field,
      });
    }
    if (verdict.endSessionEndpoint && ctx.request instanceof Request) {
      this.pendingEndSessionEndpoints.set(ctx.request, verdict.endSessionEndpoint);
    }
  }

  /** OIDC `end_session_endpoint`s read by a save of the switch, by request, until its after-hook stores them. */
  private readonly pendingEndSessionEndpoints = new WeakMap<Request, string>();

  /**
   * After a `/sso/register` or `/sso/update-provider` that saved the switch
   * ON for an OIDC provider landed: store the `end_session_endpoint` its
   * before-hook read in the provider's `oidc_config`. A failure is logged at
   * `error` (the switch is stored on, and its sign-out would not reach the
   * identity provider) with the remedy: save the sign-in options again.
   */
  private async settleSsoSignOutOfIdp(ctx: any): Promise<void> {
    const path = ctx?.path;
    if (path !== '/sso/register' && path !== '/sso/update-provider') return;
    if (ctx?.body?.[SIGN_OUT_OF_IDP_BODY_KEY] !== true) return;
    const returned = ctx?.context?.returned;
    // A refusal (the vendor's or a before-hook's) is an APIError here: nothing landed.
    if (!returned || returned instanceof Error) return;
    const request = ctx.request instanceof Request ? ctx.request : undefined;
    const endpoint = request ? this.pendingEndSessionEndpoints.get(request) : undefined;
    if (!endpoint) return;
    this.pendingEndSessionEndpoints.delete(request!);
    const providerId = typeof ctx?.body?.providerId === 'string' ? ctx.body.providerId : '';
    try {
      await parkOidcEndSessionEndpoint(ctx.context as SignOutAuthContext, providerId, endpoint);
    } catch (error) {
      const message =
        `[sso] OIDC provider "${providerId}" was saved with "sign out of the company sign-in too" on, but its end_session_endpoint `
        + `could not be stored, so signing out will not sign out of the identity provider until it is: save its sign-in options again. ${
          error instanceof Error ? error.message : String(error)
        }`;
      const sink = this.config.logger as { error?: (msg: string) => void } | undefined;
      if (typeof sink?.error === 'function') sink.error(message);
      else console.error(message);
    }
  }

  /**
   * [#16025] The `basePath` string this manager hands better-auth: the
   * configured value VERBATIM, or the shipped default when nothing is
   * configured. Unchanged from before this card — only the reading of it moved
   * here, so `getBasePath()` and this cannot drift apart by accident.
   *
   * [#16384] The fallback is `DEFAULT_AUTH_BASE_PATH`, not a re-typed literal
   * — see that constant's docblock above.
   *
   * ## ⛔ Never normalise here
   *
   * better-auth stamps the OAuth access-token `iss` from `ctx.context.baseURL`,
   * which is `baseURL` + THIS string (`@better-auth/oauth-provider` 1.7.2:
   * `iss: jwtPluginOptions?.jwt?.issuer ?? ctx.context.baseURL`, and this
   * manager sets no `jwt.issuer`), while `verifyMcpAccessToken` hands
   * `jose.jwtVerify` `issuer: getAuthIssuer()` — the configured value with a
   * leading slash ADDED and a trailing one KEPT. `jose` compares `iss` by exact
   * string, so the two agree only while this string is the configured one.
   * Measured on bare better-auth 1.7.2 + `@better-auth/oauth-provider` 1.7.2
   * (memory adapter, this manager's own plugin wiring), a real
   * `client_credentials` token, configured `basePath: '/api/v1/auth/'`:
   *
   *     handed '/api/v1/auth/'   ctx.baseURL …/auth/   iss …/auth/   verifier …/auth/   ->  OK
   *     handed '/api/v1/auth'    ctx.baseURL …/auth    iss …/auth    verifier …/auth/   ->  REJECTED
   *                                    ERR_JWT_CLAIM_VALIDATION_FAILED: unexpected "iss" claim value
   *
   * ⇒ normalising this string rejects every MCP access token the deployment
   * mints, for as long as a trailing slash is configured — fail-closed, and
   * permanent. A draft of this card did exactly that. `getBasePath()` is the
   * NORMALISED view an HTTP adapter mounts on and is deliberately NOT this;
   * making the two one value moves a published OAuth identifier, which is
   * #16399's decision, not this card's.
   */
  private configuredBasePath(): string {
    return this.config.basePath || DEFAULT_AUTH_BASE_PATH;
  }

  /**
   * [#16399] The configured base path with a leading slash GUARANTEED and
   * everything else left alone. This is the one place in this file that adds a
   * leading slash; every other base-path reader is derived from it.
   *
   * ## ⛔ This mirrors better-auth's rule — it is not a normalisation of ours
   *
   * better-auth resolves the string it is handed exactly this way before
   * composing `ctx.context.baseURL`, the value `@better-auth/oauth-provider`
   * 1.7.2 stamps as the access-token `iss`. So `getAuthIssuer()` is
   * `getCanonicalOrigin()` + this, and the pair cannot drift. Measured on a
   * real `betterAuth()` built by `createAuthInstance`, reading
   * `(await auth.$context).baseURL`:
   *
   *     handed 'api/v1/auth'      ctx.baseURL  http://localhost:3000/api/v1/auth
   *     handed '/api/v1/auth'     ctx.baseURL  http://localhost:3000/api/v1/auth
   *     handed '/api/v1/auth/'    ctx.baseURL  http://localhost:3000/api/v1/auth/
   *     handed 'api/v1/auth/'     ctx.baseURL  http://localhost:3000/api/v1/auth/
   *     handed '/api/v1/auth///'  ctx.baseURL  http://localhost:3000/api/v1/auth///
   *
   * ⇒ a trailing slash SURVIVES into the issuer, so stripping one here would
   * make this manager's own verifier reject every token its AS mints — the
   * fail-closed break `configuredBasePath()` above records. ⛔ Never strip
   * anything in this method. Stripping belongs one layer down in
   * `getBasePath()`, which is a MOUNT path, not a published identifier.
   */
  private rootedBasePath(): string {
    const configured = this.configuredBasePath();
    return configured.startsWith('/') ? configured : `/${configured}`;
  }

  /**
   * [#16025] The path prefix better-auth's routes are reachable under, in the
   * single NORMALISED spelling an HTTP adapter can mount: a leading slash added
   * when absent, trailing slashes stripped.
   *
   * ## Why this is public
   *
   * An HTTP adapter that mounts this service has to know where its routes live,
   * and it had no member that answers THAT question. `config` is private. The
   * value was not unreachable, though, and an earlier draft of this docblock
   * said it was: `getAuthIssuer()` is public and its URL PATH is the configured
   * base path (`http://localhost:3000/api/v1/auth`) — `auth-plugin.ts:3176`
   * already reads a path that way, off `getMcpResourceUrl()`. What an adapter
   * would have been doing is parsing a path back out of an OAuth issuer
   * identifier, which is a different contract that happens to contain the
   * answer. A dedicated accessor is the cleaner design; being the ONLY exposure
   * was never the reason for it.
   *
   * `@objectstack/hono`'s `createHonoApp` mounted the auth surface under its OWN
   * `prefix` option instead, whose default (`/api`) does not compose with this
   * one (`/api/v1/auth`), so on the documented embed better-auth was never
   * reached at all — measured, on a real boot:
   *
   *     POST /api/auth/sign-in/email  (valid shape, wrong password)  ->  200 {}
   *     POST /api/v1/auth/delete-user                                ->  401 {"message":"Unauthorized","code":"UNAUTHORIZED"}
   *
   * ## ⛔ What this method is NOT — stated because the first spelling claimed it
   *
   * **It is NOT the string handed to better-auth.** `createAuthInstance` passes
   * `configuredBasePath()`, the configured value verbatim, and the two differ
   * exactly when the configured spelling carries a trailing slash or lacks a
   * leading one. That difference is deliberate and load-bearing — see
   * `configuredBasePath()` for the token rejection normalising there causes.
   * What the two DO share is the wire paths they serve: better-call strips a
   * trailing slash when routing and better-auth adds a missing leading one, so
   * a mount at `/api/v1/auth/*` reaches a better-auth configured with
   * `/api/v1/auth/` — measured on the same probe, which drove its whole OAuth
   * exchange through that mount.
   *
   * **It is NOT the single definition of the base path — but there IS one, one
   * layer down [#16399].** FOUR readers of `this.config.basePath` existed in
   * this file; #16025 left THREE, each with its own normaliser. There is now
   * exactly ONE read of `this.config.basePath` in this file
   * (`configuredBasePath()`) and one chain above it:
   *
   *     configuredBasePath()   the configured value VERBATIM — what better-auth is handed
   *       └─ rootedBasePath()  + a leading slash when absent (better-auth's own rule)
   *            ├─ getAuthIssuer()      = origin + this          (published `iss`)
   *            └─ getBasePath()        = this, trailing slashes stripped   (mount path)
   *                 └─ getMcpResourceUrl()  = origin + this minus `/auth` + `/mcp`
   *
   * ⇒ a fourth normaliser cannot be added without deleting a link of that
   * chain. The two remaining values still DIFFER, and deliberately so: an
   * issuer must mirror what better-auth stamps (trailing slash and all), while
   * a mount path and the MCP resource URL must be canonical.
   *
   * ## ⛔ No value moves — what this card actually changed here
   *
   * Every one of the three readers answers exactly what it answered on the
   * merge base, for every configured spelling. `betterAuthEndpointPath` already
   * applied this normalisation; better-auth already received the raw configured
   * string. What is new is that the normalisation has a name and is PUBLIC, so
   * an adapter can mount on it. A configured `'/'` still normalises to `''`,
   * unchanged from before.
   *
   * ## What the collapsed readers actually disagreed about
   *
   * As STRINGS, and not as behaviour — measured, not inferred. A configured
   * `'api/v1/auth'` reaches better-auth without its leading slash while the
   * ownership walk tests `'/api/v1/auth'`; but better-auth/better-call tolerate
   * the missing slash, so `handleRequest` answers `200` and `ownsRoute` answers
   * `true` on the SAME request. The divergence is LATENT — and ⛔ it is NOT
   * repaired here, only given one name per side: the mount and the ownership
   * walk read `getBasePath()`, better-auth still receives the configured
   * spelling. Repairing it means changing what better-auth is configured with,
   * which is the very move measured above to reject live tokens.
   */
  getBasePath(): string {
    return this.rootedBasePath().replace(/\/+$/, '');
  }

  /**
   * Does this auth service ROUTE this request — is it one {@link handleRequest}
   * answers with an answer of its own, whatever that answer is?
   *
   * [#32637] True for a route the bound route table serves itself, judged by
   * method AND path (`POST /admin/sso/register` is the table's, a `GET` on that
   * path is not), so a host that yields a `404` it is told nobody owns keeps an
   * objectstack route's own `404` (a withdraw naming no consent) as the answer.
   * Otherwise, whether better-auth's own router serves it
   * ({@link ownsVendorRoute}).
   */
  ownsRoute(request: Request): Promise<boolean> {
    const surface = this.routeSurface;
    if (surface) {
      let pathname: string | undefined;
      try {
        pathname = new URL(request.url).pathname;
      } catch {
        pathname = undefined;
      }
      if (pathname !== undefined && surface.owns(request.method, pathname)) return Promise.resolve(true);
    }
    return this.ownsVendorRoute(request);
  }

  /**
   * [#15417] Does better-auth ROUTE this request — i.e. is the path one its own
   * router owns, whatever it then answers?
   *
   * The auth catch-all yields the request to the rest of the Hono chain when
   * better-auth answers 404 (#4088), and it needs this to tell the two very
   * different 404s apart: "I do not serve this path" (yieldable — that is how
   * `plugin-hono-server`'s `/auth/me/*` routes stay reachable in either
   * registration order) from "I serve it and the answer is 404" (NOT yieldable
   * — a disabled capability's refusal is an answer, and handing it to a
   * downstream wildcard is how it becomes `200 {}`). The mechanism, the
   * measurement and the matching rules live in
   * `better-auth-route-ownership.ts`.
   *
   * Keyed on the live instance and rebuilt whenever that instance is replaced,
   * so a re-created auth (config change, test re-boot) never answers from a
   * stale table. Returns `false` — the yielding, pre-#15417 answer — for any
   * request it cannot decide, so a failure to enumerate can never take the
   * #4088 surface down with it.
   */
  ownsVendorRoute(request: Request): Promise<boolean> {
    // [#25224 cut 10] The body moved to `auth-manager-request-routing.ts` (see `RequestRoutingHost`).
    const readRouteOwnership = () => this.routeOwnership;
    const writeRouteOwnership = (v: AuthManager['routeOwnership']) => { this.routeOwnership = v; };
    const readRouteOwnershipFor = () => this.routeOwnershipFor;
    const writeRouteOwnershipFor = (v: AuthManager['routeOwnershipFor']) => { this.routeOwnershipFor = v; };
    const host: Pick<RequestRoutingHost, 'betterAuthEndpointPath' | 'getOrCreateAuth' | 'routeOwnership' | 'routeOwnershipFor'> = {
      betterAuthEndpointPath: (...a) => this.betterAuthEndpointPath(...a),
      getOrCreateAuth: (...a) => this.getOrCreateAuth(...a),
      get routeOwnership() { return readRouteOwnership(); },
      set routeOwnership(v) { writeRouteOwnership(v); },
      get routeOwnershipFor() { return readRouteOwnershipFor(); },
      set routeOwnershipFor(v) { writeRouteOwnershipFor(v); },
    };
    return ownsRoute.call(host, request);
  }

  /** Memoized `auth.api` ownership table, and the instance it was built from. */
  private routeOwnership?: BetterAuthRouteOwnership;
  private routeOwnershipFor?: unknown;

  /**
   * The better-auth endpoint path (`/admin/remove-user`) this request addresses,
   * or `undefined` when it is not under the configured `basePath`.
   *
   * The same spelling better-auth's own `ctx.path` uses, so the sets keyed by it
   * — `SESSION_ERASURE_PATHS`, the break-glass guard's path tests — are all
   * talking about one thing.
   */
  private betterAuthEndpointPath(request: Request): string | undefined {
    // [#25224 cut 10] The body moved to `auth-manager-request-routing.ts` (see `RequestRoutingHost`).
    const host: Pick<RequestRoutingHost, 'getBasePath'> = {
      getBasePath: (...a) => this.getBasePath(...a),
    };
    return betterAuthEndpointPath.call(host, request);
  }

  /**
   * [#7724] Run a subject-erasure request as ONE unit of work: every write it
   * makes commits together, or none of them do.
   *
   * Placed at the REQUEST seam rather than inside better-auth's route, because
   * re-implementing `/admin/remove-user` here would duplicate its permission
   * check, its self-removal check and its not-found check — and a duplicated
   * security check is where the two copies drift apart. This wrapper reads no
   * bodies and makes no authorization decision; better-auth's handler runs
   * exactly as before, and the only thing added is the transaction it runs in.
   *
   * The engine's `transaction()` (ADR-0034) publishes its handle into the
   * ambient store, so every adapter write on the way down joins it without the
   * adapter knowing — which is why this needs no change in `objectql-adapter.ts`.
   *
   * Two declared limits, both inherited rather than introduced:
   * - a datasource whose driver has no `beginTransaction` runs the callback
   *   with no transaction and no rollback (ADR-0119 D1). The engine warns once
   *   per driver. Failing CLOSED instead (`{ require: true }`) was considered
   *   and rejected: it would make user removal impossible on those datasources,
   *   which is the very defect this card is fixing.
   * - side effects outside the datasource (a sent email, secondary-storage
   *   session state) are not transactional and are not undone by a rollback.
   *   `/admin/remove-user` sends nothing, so no path here relies on it.
   *
   * [#24948] `/organization/delete` runs here too, on the same terms and for
   * the same reason: the vendor's member, invitation and organization deletes
   * are separate adapter calls, and the teams and grants removed by
   * `beforeDeleteOrganization` must roll back with them.
   */
  private async runSubjectErasureAtomically(
    run: () => Promise<Response>,
  ): Promise<Response> {
    const engine = this.config.dataEngine as
      | (IDataEngine & {
          transaction?: <T>(callback: (trxCtx: any, info: any) => Promise<T>) => Promise<T>;
        })
      | undefined;
    // `transaction` is an ObjectQL capability, not an `IDataEngine` member — an
    // engine without it (a test double, a foreign engine) keeps the previous
    // behaviour rather than being refused.
    if (typeof engine?.transaction !== 'function') return run();

    try {
      return await engine.transaction(async () => {
        const response = await run();
        // better-auth RETURNS its faults; see `SubjectErasureRollback`. Any 4xx/5xx
        // means the erasure did not complete, so whatever part of it already
        // landed must not survive. 2xx commits; so does the 302 that
        // `/delete-user/callback` answers with on success.
        if (response.status >= 400) throw new SubjectErasureRollback(response);
        return response;
      });
    } catch (err) {
      // The rollback has happened by the time this runs — hand the client the
      // response better-auth composed, now with no partial writes behind it.
      if (err instanceof SubjectErasureRollback) return err.response;
      throw err;
    }
  }

  /**
   * Get the better-auth API for programmatic access
   * Use this for server-side operations (e.g., creating users, checking sessions)
   */
  async getApi(): Promise<Auth<any>['api']> {
    const auth = await this.getOrCreateAuth();
    // [#42430] With the session read cache on, the in-process `getSession` —
    // every door's "who is calling" read — runs as a cacheable read; every
    // other endpoint, and a `getSession` asking `disableCookieCache: true`,
    // reads the table. With it off, the vendor's api object, unchanged.
    if (!this.getSessionReadCache()) return auth.api;
    return cacheableSessionReadApi(auth.api);
  }

  /** [#42430] The memo behind {@link getSessionReadCache}: one cache per data engine. */
  private sessionReadCacheSlot: { engine: unknown; cache: SessionReadCache | undefined } | undefined;

  /**
   * [#42430] This manager's session read cache (`session-read-cache.ts`), or
   * `undefined` for the uncached path: `OS_AUTH_SESSION_READ_CACHE_TTL_MS=0`,
   * no data engine, or an engine with no observable write seam. Built once
   * per data engine, before the first read, and its TTL logged once.
   */
  private getSessionReadCache(): SessionReadCache | undefined {
    const engine = this.config.dataEngine;
    if (this.sessionReadCacheSlot && this.sessionReadCacheSlot.engine === engine) return this.sessionReadCacheSlot.cache;
    const ttlMs = resolveSessionReadCacheTtlMs();
    const cache = engine ? createSessionReadCache({ engine, ttlMs }) : undefined;
    this.sessionReadCacheSlot = { engine, cache };
    // The startup line states the bound in force. An engine with no write
    // seam (a test double) caches nothing and says nothing.
    const line = cache
      ? `[auth] session read cache ON: a session and its user are held in process for up to ${cache.ttlMs} ms `
        + `(${SESSION_READ_CACHE_TTL_ENV}); writes through this engine evict at once, a write made outside this `
        + 'process is seen up to that long late unless the host calls evictSessionReads().'
      : engine && ttlMs === 0
        ? `[auth] session read cache OFF (${SESSION_READ_CACHE_TTL_ENV}=0): every request reads sys_session and sys_user.`
        : undefined;
    if (line) {
      if (this.config.logger?.info) this.config.logger.info(line);
      else console.info(line);
    }
    return cache;
  }

  /**
   * [#42430] The `sys_session` row this request's own session read already
   * holds, for `enforceSessionControls` to judge instead of reading it a third
   * time — inside a cacheable read only, and only while the entry is served;
   * `undefined` (read the table) everywhere else and with the cache off.
   */
  private cachedSessionControlsRow(sessionId: string | undefined): CachedSessionControlsRow | undefined {
    if (!inCacheableSessionRead()) return undefined;
    return this.sessionReadCacheSlot?.cache?.sessionControlsRow(sessionId);
  }

  /**
   * [#42430] Evict held session reads after a write to `sys_session` or
   * `sys_user` that this process's engine did not carry — another instance,
   * a control plane, a script writing the store directly. By session token,
   * token hash (SHA-256 hex), session id, user id, or everything (the
   * default). A no-op when the cache is off.
   */
  public evictSessionReads(what?: SessionReadEviction): void {
    this.sessionReadCacheSlot?.cache?.evict(what);
  }

  /**
   * [#14360] `identity.reconcileUser` — the host half of SCIM `active`.
   *
   * `@better-auth/scim` 1.7.0 removed its own `banned` write (1.6.30 mapped
   * `active` onto the admin plugin's ban and refused a deactivation without
   * that plugin; on the installed 1.7.2 the substring `ban` occurs zero times
   * in the package) and replaced it with this optional callback: the vendor
   * computes the user's AGGREGATE lifecycle state — `active` is true while
   * any participating SCIM source says so — inside the request's
   * transaction, calls the host, and then revokes the user's sessions when
   * the state is inactive (`dist/index.mjs`, the identity facade's
   * `reconcileUser`). Without a host implementation an IdP's `active: false`
   * revoked sessions and wrote nothing: `sys_user.banned` stayed false and a
   * local-password user signed straight back in, while ADR-0134, the
   * generated docs and the #13816 refusal all asserted the ban.
   *
   * This method restores declared = enforced by routing the state to the
   * platform's OWN ban write (`user-ban-write.ts`):
   *
   *  - `active: false` on a row that is not banned ⇒ `applyUserBan` with
   *    the cause `scim_deactivated` (`SCIM_DEACTIVATED_BAN_CAUSE`, #42235), no
   *    reason and no expiry; the cause is an ObjectStack column, written
   *    through the engine inside the same transaction. The vendor's
   *    `session.create` hook (`BANNED_USER`) then refuses sign-in — the same
   *    enforcement the admin ban has, because it is the same write. On a row
   *    that is ALREADY banned with an expiry (an administrator's timed ban),
   *    the deactivation makes that ban permanent — `banExpires` is cleared,
   *    `banned` and the administrator's reason are left untouched — because
   *    the vendor's session hook auto-lifts an expired ban and would admit a
   *    principal the IdP still holds deactivated, and this callback is not
   *    re-invoked until the IdP mutates that user again.
   *  - `active: true` on a row banned WITH that cause (or, written before the
   *    cause existed, the English `SCIM_DEACTIVATION_BAN_REASON`:
   *    `isDirectoryDeactivationBan`) ⇒ the user's local
   *    password is removed, then `applyUserUnban` (the password paragraph
   *    below). A ban carrying any other reason was placed by an administrator and is
   *    not the IdP's to lift: an attribute sync (every SCIM PUT carries
   *    `active: true`) must not silently re-admit a user banned for cause.
   *    Known collision, documented rather than reserved: an administrator
   *    who types the reason `Deactivated via SCIM` on the admin mount
   *    produces a ban this rule reads as the IdP's, so an `active: true`
   *    lifts it, and removes the user's local password with it. Reserving the
   *    string on the admin mount would change that
   *    surface, which is not this hook's to do.
   *  - Anything else is a no-op. The callback is contractually idempotent
   *    ("Implementations must be idempotent") and the vendor invokes it on
   *    EVERY user mutation, so a PATCH that changes only `displayName`
   *    touches no ban column.
   *
   * A consequence worth stating: on 1.7.2 a SCIM `DELETE /Users/{id}` no
   * longer deletes the better-auth user (the vendor tombstones the source);
   * it leaves the user with no active source, so this callback disables the
   * account — by the SAME branch as `active: false`, including over an
   * administrator's timed ban, whose `banExpires` a DELETE therefore clears
   * too: a deprovision cannot be outlived by an expiry the administrator set.
   * For the same reason a DELETE is judged by the `beforeUpdate` guard below
   * and never by any `beforeDelete` — deleting the last administrator through
   * SCIM is refused exactly as deactivating them is. Re-provisioning through
   * the tombstone re-links the same user, the state turns active, and the
   * SCIM ban is lifted by the second bullet.
   *
   * The break-glass last-administrator guard (ADR-0135 D5.2, #5892) is an
   * ENGINE `beforeUpdate` hook on `sys_user`, so it judges this write exactly
   * as it judges the admin mount's: deactivating the last administrator
   * throws its 403 `PERMISSION_DENIED`, the adapter rethrows it as an
   * `APIError`, the vendor re-throws `APIError`s unchanged out of this
   * callback (`runSCIMApplicationCallback`, measured on 1.7.2 — any other
   * throw becomes a SCIM 500 "SCIM identity reconciliation failed" carrying
   * the original as `cause`), and the IdP receives a SCIM error with
   * `status: "403"` and the guard's own explanation. The ban's columns are
   * ONE write, refused before its cause is written, and the cause write
   * after it shares the transaction, so it never half-lands: the account
   * stays enabled and nothing is skipped silently.
   *
   * What ALSO rolls back: the vendor runs this callback inside
   * `runWithTransaction`, which on this adapter is a real engine transaction
   * while `scimRequestScope` is set — and `handleRequest` opens that scope
   * around every SCIM protocol request (#14522; it was once stamped inside
   * `verifyBearerToken` with `enterWith` and never reached the writes). So
   * the vendor's own `scimUser.active = false` write, made before this
   * callback, is rolled back with the refusal, and the SCIM resource keeps
   * reading `active: true` for the account that stayed enabled — pinned by
   * the #14360 suite's face (c).
   *
   * Deliberately NOT applied here: the last-LOCAL-credential guard the admin
   * mount re-runs (`isLastLocalCredentialHolder`). That guard protects the
   * password escape hatch from an administrator's click; on this path the
   * identity provider is the authority for the user it deprovisions, and
   * keeping a departed user's password alive because it happened to be the
   * last one is the wrong direction for a deprovisioning contract. 1.6.x
   * never applied it on the SCIM path either — the vendor wrote the column
   * straight through the adapter.
   *
   * Every ban read and write goes through `context.database` — the adapter the
   * vendor bound to its transaction — never through an `internalAdapter`
   * resolved outside it, so the ban commits or rolls back with the SCIM
   * mutation it belongs to.
   *
   * An inactive state also revokes every API key the user owns, stamped
   * `scim_deactivated`, which no one restores from a user context
   * (`scim-deactivation-key-revocation.ts`, the ruling of record 6787890900 on
   * #32004, item "Directory deactivation"): the ban is the directory's to
   * lift, and a key does not ride it, so a re-activation re-arms no key. It
   * runs on every inactive call, a DELETE's and an already-banned user's
   * included, after the ban write and before the mark, and is idempotent: a key
   * that already carries a reason no one restores is not written again. A
   * revocation that does not finish never fails the deprovision (the ban
   * already landed); it is reported once at `error`. The `active: true` branch
   * and an administrator's ban leave keys alone.
   *
   * An inactive state also deletes every calendar link the user owns, in every
   * organization (`calendar-feed-revocation.ts`), on the same terms: a
   * re-activation restores none, and a deletion that does not finish never fails
   * the deprovision and is reported once at `error`.
   *
   * An inactive state also suspends every AI service account the user is
   * accountable for, with the reason that the directory deactivated its owner
   * (`service-account-owner-leaves.ts`, the owner-left writer with its own
   * reason; the maintainer's choice that this card covers those accounts). A
   * re-activation lifts the user's ban only, so the accounts stay suspended
   * until an administrator resumes them, and resume refuses while the owner is
   * still deactivated. It runs on every inactive call after the key
   * revocation, an account already suspended keeps its own reason, and a
   * suspension that does not finish never fails the deprovision; it is
   * reported once at `error`. An administrator's ban suspends them too, with a
   * reason of its own (`admin-ban-endpoints.ts`).
   *
   * An inactive state also ends what a password reset ends of the user's
   * registrations (`removed-account-registrations.ts`): every OAuth application
   * the user registered is disabled and every SCIM credential the user minted
   * is revoked, each revoke recorded against the connection's service
   * principal; the single sign-on providers the user registered are kept, and a
   * re-activation restores none of these. It runs on every inactive call after
   * the suspension and never fails the deprovision. A revoked credential pauses
   * provisioning through its connection, which looks like nothing from here, so
   * it is reported in one `error` line naming the credentials and the remedy;
   * an arm that does not finish is reported once at `error` too, and the next
   * inactive write retries it.
   *
   * An inactive state also removes the user's local password: every
   * `sys_account` row of the user with `provider_id = 'credential'`
   * (`scim-deactivation-password-removal.ts`, the same ruling's later step). It
   * runs on every inactive call after the suspension and the ending of the
   * user's registrations, and before the mark; it is idempotent: nothing to
   * remove means no write. A refused last-administrator ban throws before it,
   * so that refusal removes nothing. A removal that does not finish never
   * fails the deprovision (the ban already landed); it is reported once at
   * `error`.
   *
   * A re-activation by the directory restores access through SSO only: the
   * `active: true` call that lifts the directory's own ban runs the same
   * removal first, so the re-activation restores no local password from before
   * it, one set while the directory held the user deactivated included. There
   * the removal fails closed, the mirror of the inactive branch: the ban is the
   * state that keeps a password from signing in, so it is lifted only once the
   * removal is complete. A removal that does not finish is reported once at
   * `error` and fails the SCIM request; the vendor rolls the request back, the
   * user stays deactivated, and the directory's retry runs it again. The
   * removal comes before the unban in code order too, so even a driver without
   * a real transaction never reaches the unban first. An `active: true` over an
   * administrator's ban, any active call for a user who is not banned, and an
   * administrator's ban and unban leave the password alone.
   *
   * [ADR-0135 D4] This callback also writes the directory-managed mark
   * (`sys_user.source = 'idp_provisioned'`, `scim-identity-source.ts`) on every
   * call — fail-closed and first on an active state, best-effort and after the
   * deprovision write on an inactive one (the body says why): the vendor
   * invokes it for every SCIM create, re-link and reprovision, and it is the
   * one host seam all of them share. `source` is not
   * a vendor field, so the adapter would drop it; the mark is written through
   * the data engine instead, which joins the same transaction as its ambient
   * one. A user holding a local password keeps `env_native` (D4's rule).
   */
  private async reconcileScimUserLifecycle(
    state: SCIMIdentityState,
    context: SCIMTransactionContext,
  ): Promise<void> {
    const db = context.database;
    const user = await db.findOne<{ banned?: unknown; banReason?: unknown; banExpires?: unknown }>({
      model: 'user',
      where: [{ field: 'id', value: state.userId }],
    });
    if (!user) {
      // The vendor holds a `scimSubject` for this user inside the same
      // transaction, so a missing row is an invariant break, not a state to
      // reconcile. Thrown, not logged: the vendor turns it into a SCIM 500
      // and rolls the mutation back — a deactivation that cannot find its
      // account must not report success.
      throw new Error(
        `[auth] SCIM identity reconciliation: better-auth user '${state.userId}' has no sys_user row`,
      );
    }
    // [ADR-0135 D4] The directory-managed mark, on the one seam every SCIM
    // create, re-link and reprovision passes through (`scim-identity-source.ts`
    // says why it is this callback). The engine joins the vendor's transaction,
    // so the mark commits with the SCIM write or not at all.
    //
    // Its failure posture depends on the state, and the ORDER is the contract:
    //  - active: the mark is written before any ban column and fails closed —
    //    a mark that cannot be written fails the SCIM request, the vendor rolls
    //    the create back, and the IdP retries; no SCIM user is created
    //    unmarked. Only a re-activation that lifts the directory's ban writes
    //    before it: the local-password removal, which fails closed too.
    //  - inactive (a deactivation, a DELETE, a create with `active: false`, a
    //    connection decommission that leaves the user no active source):
    //    the deprovision write goes FIRST and the mark after it is best-effort,
    //    so a refused mark can never leave a deprovisioned account enabled. A
    //    refusal is logged and swallowed; the boot backfill and the next active
    //    write re-run the mark. (A failure that aborts the driver transaction
    //    itself fails the deprovision write too — that is the database, not
    //    the mark.)
    const engine = this.getDataEngine();
    if (!engine) {
      throw new Error(
        `[auth] SCIM identity reconciliation: no data engine to write the identity-source mark for user '${state.userId}'`,
      );
    }
    const writer = {
      updateUser: (id: string, data: Record<string, unknown>) =>
        db.update({ model: 'user', where: [{ field: 'id', value: id }], update: data }),
    };
    const banned = user.banned === true;
    if (!state.active) {
      if (banned) {
        // Already disabled — by an earlier SCIM pass or by an administrator.
        // An administrator's TIMED ban is made permanent: the vendor's session
        // hook auto-lifts an expired ban, and nothing re-invokes this callback
        // until the IdP mutates the user again — so left alone, the expiry
        // would re-admit a principal the IdP still holds deactivated. The
        // reason stays the administrator's; only the expiry goes.
        if (user.banExpires !== null && user.banExpires !== undefined) {
          await writer.updateUser(state.userId, { banExpires: null, updatedAt: new Date() });
        }
      } else {
        await applyUserBan(writer, state.userId, {
          banReason: null,
          banExpires: null,
          banCause: SCIM_DEACTIVATED_BAN_CAUSE,
        }, engine as never);
      }
      // The directory's deactivation revokes the user's keys; a later
      // re-activation lifts the ban and re-arms none of them. After the ban, so
      // a revocation that cannot land never leaves the account enabled.
      await endOpenedAsAtDirectoryDeactivation(engine as never, state.userId, this.config.logger as never);
      const revocation = await revokeDirectoryDeactivatedApiKeys(engine as never, state.userId);
      if (!revocation.complete) this.logScimKeyRevocationIncomplete(state.userId, revocation);
      // ...and deletes the user's calendar links, a standing read as a key is; a
      // re-activation restores none of them.
      await endCalendarFeedsAtDirectoryDeactivation(engine as never, state.userId, this.config.logger as never);
      // ...and suspends the AI service accounts the user is accountable for; a
      // re-activation resumes none of them.
      const suspension = await suspendAccountsOfDirectoryDeactivatedOwner(engine as never, state.userId);
      if (!isOwnedAccountSuspensionComplete(suspension)) this.logScimAccountSuspensionIncomplete(state.userId, suspension);
      // ...and ends what a password reset ends of the user's registrations: the
      // OAuth applications they registered disabled, the SCIM credentials they
      // minted revoked. A re-activation restores none of them.
      await this.endScimDeactivatedRegistrations(engine, state.userId);
      // ...and removes the user's local password, so a re-activation restores
      // access through SSO only. Before the mark, which then reads the user as
      // holding no local password (ADR-0135 D4).
      const removal = await removeDirectoryDeactivatedLocalPassword(engine as never, state.userId);
      if (!removal.complete) {
        this.logScimPasswordRemovalIncomplete(scimDeactivationPasswordRemovalIncompleteMessage(state.userId, removal), removal);
      }
      try {
        await markDirectoryProvisionedUsers(engine as never, [state.userId]);
      } catch (e) {
        this.logScimMarkDegradation(state.userId, e);
      }
      return;
    }
    // An administrator's ban is not the IdP's to lift.
    const liftsDirectoryBan = banned && isDirectoryDeactivationBan({
      banReason: user.banReason,
      ban_cause: await readStoredBanCause(engine as never, state.userId),
    });
    if (liftsDirectoryBan) {
      // A re-activation by the directory restores access through SSO only: the
      // local password goes first, before the mark (which then reads the user
      // as holding none, ADR-0135 D4) and before the unban. Fail-closed: the
      // ban is lifted only once the removal is complete, so a removal that
      // does not finish fails the request and the vendor rolls it back.
      const removal = await removeDirectoryDeactivatedLocalPassword(engine as never, state.userId);
      if (!removal.complete) {
        const message = scimReactivationPasswordRemovalIncompleteMessage(state.userId, removal);
        this.logScimPasswordRemovalIncomplete(message, removal);
        throw new Error(message);
      }
    }
    await markDirectoryProvisionedUsers(engine as never, [state.userId]);
    if (!liftsDirectoryBan) return;
    await applyUserUnban(writer, state.userId);
  }

  /**
   * Re-run the deactivation clean-up for a SCIM Users PATCH or PUT the vendor
   * served without the lifecycle callback (one that changed nothing), when the
   * person behind it is inactive (`scim-unchanged-write-cleanup.ts`, called from
   * the SCIM request arm of `handleRequest`, inside the request's scope). The
   * answer the identity provider already has is never changed. Never throws.
   */
  private async rerunScimCleanupAfterUnchangedWrite(target: { scimUserId: string; connectionId: string }): Promise<void> {
    const { rerunCleanupAfterUnchangedScimWrite } = await import('./scim-unchanged-write-cleanup.js');
    await rerunCleanupAfterUnchangedScimWrite(
      {
        getContext: async () => {
          const context = await this.getAuthContext();
          return {
            adapter: context.adapter,
            // In the endpoint scope the vendor's own deactivation runs it in; no path, as this is no door of its own.
            deleteUserSessions: (userId: string) => runInVendorEndpointScope(
              context, undefined, () => context.internalAdapter.deleteUserSessions(userId),
            ),
          };
        },
        reconcile: (state, context) => this.reconcileScimUserLifecycle(state, context),
        logger: this.config.logger as never,
      },
      target,
    );
  }

  /**
   * The one notice for a SCIM deprovision whose API key revocation did not
   * finish (`scim-deactivation-key-revocation.ts`). Logged at `error`: the
   * account is disabled, so nothing looks wrong, but a key left unrevoked works
   * again if the directory re-activates the user.
   */
  private logScimKeyRevocationIncomplete(
    userId: string,
    outcome: Parameters<typeof scimDeactivationKeyRevocationIncompleteMessage>[1],
  ): void {
    const message = scimDeactivationKeyRevocationIncompleteMessage(userId, outcome);
    const meta = { object: 'sys_api_key', revoked: outcome.apiKeys, failed: outcome.failed };
    const sink = this.config.logger as { error?: (msg: string, meta?: unknown) => void } | undefined;
    if (typeof sink?.error === 'function') sink.error(message, meta);
    else console.error(message, meta);
  }

  /**
   * The one notice for a SCIM deprovision whose suspension of the user's AI
   * service accounts did not finish (`service-account-owner-leaves.ts`).
   * Logged at `error`: the user is disabled, so nothing looks wrong, but an
   * account left unsuspended keeps running with nobody accountable for it.
   */
  private logScimAccountSuspensionIncomplete(
    userId: string,
    outcome: Parameters<typeof directoryDeactivatedOwnerSuspensionIncompleteMessage>[1],
  ): void {
    const message = directoryDeactivatedOwnerSuspensionIncompleteMessage(userId, outcome);
    const meta = {
      object: 'sys_user',
      suspended: outcome.suspended.length,
      failed: outcome.failed.map((f) => f.accountId),
      ...(outcome.readError !== undefined ? { error: outcome.readError } : {}),
    };
    const sink = this.config.logger as { error?: (msg: string, meta?: unknown) => void } | undefined;
    if (typeof sink?.error === 'function') sink.error(message, meta);
    else console.error(message, meta);
  }

  /**
   * The one notice for a SCIM write whose removal of the user's local password
   * did not finish (`scim-deactivation-password-removal.ts`), with the message
   * for its branch. Logged at `error`. On a deprovision the account is
   * disabled and the request succeeds, so nothing looks wrong while the user
   * still holds a local password; on a re-activation the request fails and the
   * user stays deactivated, and this line names the cause.
   */
  private logScimPasswordRemovalIncomplete(
    message: string,
    outcome: Parameters<typeof scimDeactivationPasswordRemovalIncompleteMessage>[1],
  ): void {
    const meta = { object: 'sys_account', removed: outcome.removed, failed: outcome.failed };
    const sink = this.config.logger as { error?: (msg: string, meta?: unknown) => void } | undefined;
    if (typeof sink?.error === 'function') sink.error(message, meta);
    else console.error(message, meta);
  }

  /**
   * The directory's half of the rule that an account disabled by any door
   * keeps nothing running in its name (`removed-account-registrations.ts`):
   * disable the OAuth applications `userId` registered and revoke the SCIM
   * credentials they minted, each revoke recorded against the connection that
   * deactivated them. Never throws. A revoked credential pauses provisioning
   * through its connection while everything looks healthy, so it is logged at
   * `error`, once, naming the credentials and the remedy; an arm that did not
   * finish is logged at `error` once too (the user is disabled, so nothing
   * looks wrong, but what was not ended keeps working).
   */
  private async endScimDeactivatedRegistrations(engine: unknown, userId: string): Promise<void> {
    const { scimRequestConnectionId, scimServicePrincipal } = await import('./scim-connection-service.js');
    const connectionId = scimRequestConnectionId();
    const sink = this.config.logger as
      | { error?: (msg: string, meta?: unknown) => void; warn?: (msg: string, meta?: unknown) => void }
      | undefined;
    const outcome = await endRegistrationsOfARemovedAccount(
      engine as never,
      userId,
      connectionId !== undefined
        ? {
            actorId: scimServicePrincipal(connectionId),
            servicePrincipal: true,
            act: 'a directory deactivation',
            warn: (message) => (typeof sink?.warn === 'function' ? sink.warn(message) : console.warn(message)),
          }
        : undefined,
    );
    const error = (message: string, meta: unknown): void => {
      if (typeof sink?.error === 'function') sink.error(message, meta);
      else console.error(message, meta);
    };
    if (outcome.scimCredentials.length > 0) {
      error(directoryRevokedCredentialsMessage(userId, outcome.scimCredentials), {
        object: 'sys_scim_connection_credential',
        revoked: outcome.scimCredentials,
      });
    }
    if (outcome.error !== undefined) {
      error(directoryRegistrationsIncompleteMessage(userId, outcome), {
        object: 'sys_oauth_application',
        disabled: outcome.ownedApps.length,
        revoked: outcome.scimCredentials.length,
        error: outcome.error,
      });
    }
  }

  /**
   * [ADR-0135 D4] The one notice for a directory-managed mark that could not
   * be written on a SCIM deprovision, where the deprovision write has already
   * landed and the mark is best-effort (`reconcileScimUserLifecycle`). Logged at
   * `error`: the account is disabled, so nothing looks wrong, but the row keeps
   * its previous `source` until the mark lands.
   */
  private logScimMarkDegradation(userId: string, error: unknown): void {
    const message =
      `[auth] the SCIM identity-source mark was NOT written for user '${userId}' on a deprovision — the account `
      + 'was disabled and the SCIM request succeeds, so nothing looks wrong, but the user keeps their previous '
      + '`source`, and a directory-provisioned user still reading `env_native` is offered the password / '
      + 'identity-edit actions that hide for a managed identity (ADR-0135 D4). Remedy: make the sys_user update '
      + 'land (write permission on `source`, driver connectivity); the boot backfill and the next active SCIM '
      + 'write for this user re-run the mark.';
    const sink = this.config.logger as { error?: (msg: string, meta?: unknown) => void } | undefined;
    const meta = { object: 'sys_user', field: 'source', error: error instanceof Error ? error.message : String(error) };
    if (typeof sink?.error === 'function') sink.error(message, meta);
    else console.error(message, meta);
  }

  /**
   * Get the underlying better-auth context for low-level operations such as
   * `internalAdapter.createAccount` / `password.hash`.
   *
   * Used by routes that need to write to better-auth's tables outside the
   * normal endpoint surface — currently only `set-initial-password`, which
   * provisions a credential account for SSO-onboarded users so they can
   * sign in with email/password going forward.
   */
  async getAuthContext(): Promise<any> {
    const auth = await this.getOrCreateAuth();
    return (auth as any).$context;
  }

  // ---------------------------------------------------------------------------
  // MCP OAuth 2.1 resource-server support (#2698)
  //
  // The embedded @better-auth/oauth-provider plugin is the AUTHORIZATION
  // server; the runtime dispatcher's `/api/v1/mcp` endpoint is the RESOURCE
  // server. These helpers are the resource-server half: canonical issuer /
  // resource URLs (also used to build the RFC 9728 protected-resource
  // metadata) and local verification of the JWT access tokens the provider
  // mints (signed by the jwt plugin, validated against our own JWKS —
  // in-process, no self-HTTP hop, no client credentials needed).
  // ---------------------------------------------------------------------------

  /**
   * [#24186] The one forced keyring re-read a token signed by an unknown key
   * earns: when the last one started, and its answer while it is in flight.
   *
   * There is no held key set here. `verifyMcpAccessToken` reads the keyring
   * through the signer's own reader on every call, so it is held only under
   * both halves of the cross-request caching rule (`signing-key-read-cache.ts`).
   */
  private unknownKeyReread?: { readonly startedAtMs: number; pending?: Promise<JSONWebKeySet | undefined> };

  /**
   * Canonical origin of this deployment: the kernel's public origin when the
   * resolver answers one, else the config `baseUrl` (auto-detected in dev),
   * with a bare host (`cloud.objectos.ai`) given `https://` so invitation and
   * OAuth URLs open from a mail client. Read at every call, never held: the
   * rule and the fallback live in `auth-public-origin.ts`.
   */
  private getCanonicalOrigin(): string {
    return authCanonicalOrigin(this.config.publicOrigin, this.config.baseUrl);
  }

  /**
   * Absolute URL of a page served by the Console SPA. The Console is mounted
   * under `uiBasePath` (default `/_console`) — it owns `/login`, `/register`,
   * `/oauth/consent`, `/auth/device`, `/accept-invitation/:id`, … — so EVERY
   * link we hand to a user (email, SMS, OAuth redirect, device flow) must be
   * `${origin}${uiBasePath}${path}`. This is the single source of truth for
   * that composition: build page links through here, never by hand, so a bare
   * host (missing scheme) or a missing `/_console` prefix can't creep back in
   * one link at a time. Set `uiBasePath` in AuthConfig if Console is mounted
   * elsewhere.
   */
  private getConsolePageUrl(path: string): string {
    const uiBase = (this.config.uiBasePath ?? '/_console').replace(/\/$/, '');
    const rel = path.startsWith('/') ? path : `/${path}`;
    return `${this.getCanonicalOrigin()}${uiBase}${rel}`;
  }

  /**
   * The public reader of {@link getConsolePageUrl}: the absolute URL of a
   * Console page, `${origin}${uiBasePath}${path}`. It returns exactly what the
   * private composer computes and composes nothing of its own, so a caller
   * outside this class (the identity import's invitation, which hands it to
   * better-auth as the reset request's `redirectTo`) gets the same link every
   * email and SMS this class sends, and no second link builder exists.
   */
  getConsoleUrl(path: string): string {
    return this.getConsolePageUrl(path);
  }

  /**
   * The OAuth issuer identifier: better-auth's `baseURL` INCLUDING `basePath`
   * (e.g. `https://acme.example.com/api/v1/auth`) — this is the `iss` claim
   * the jwt plugin stamps on access tokens and what the AS metadata reports.
   *
   * ⛔ [#16399] This value is NOT canonicalised, and must not be: it has to
   * equal what better-auth composes from the string `createAuthInstance` hands
   * it, byte for byte, because `verifyMcpAccessToken` gives jose this string as
   * `issuer` and jose compares `iss` by exact string. `rootedBasePath()` is
   * that composition — see its docblock for the measured table, and
   * `auth-manager-base-path.test.ts` for the pin against a real `betterAuth()`.
   * Stripping a configured trailing slash here rejects every MCP access token
   * the deployment mints.
   */
  getAuthIssuer(): string {
    return `${this.getCanonicalOrigin()}${this.rootedBasePath()}`;
  }

  /**
   * The MCP resource identifier (RFC 8707 `resource` / token `aud`):
   * `<origin><apiPrefix>/mcp`. Derived from the auth basePath so the two can
   * never disagree about the API prefix.
   *
   * ## [#16399] Derived from the NORMALISED base path, unlike `getAuthIssuer()`
   *
   * This one is a location on this host — `auth-plugin.ts` reads a path back
   * out of it with `new URL(...).pathname` to mount the RFC 9728 §3.1
   * path-inserted well-known route — so it takes `getBasePath()`, not the
   * configured spelling. Before that it read `this.config.basePath` directly
   * and added no leading slash, so a `basePath` written without one produced a
   * value that is not a URL at all:
   *
   *     basePath 'api/v1/auth'  ->  http://localhost:3000api/v1/mcp
   *
   * `new URL()` THROWS on that (`3000api` is not a port), and
   * `@better-auth/oauth-provider` 1.7.2 refuses it outright — measured, at
   * plugin init: `skipping resource seed for http://localhost:3000api/v1/mcp —
   * resource identifier … must be an absolute URI (RFC 8707 §2)`. So the
   * `sys_oauth_resource` row is never seeded, `enforcePerClientResources`
   * stays at its `true` default, and every MCP client is refused for want of a
   * link row. That input class could never mint or match a token, which is why
   * repairing it re-selects nothing.
   */
  getMcpResourceUrl(): string {
    const apiPrefix = this.getBasePath().replace(/\/auth$/, '');
    return `${this.getCanonicalOrigin()}${apiPrefix}/mcp`;
  }

  /**
   * Whether the OAuth track for MCP is live on this deployment: the embedded
   * AS must be enabled AND the canonical origin must satisfy the OAuth 2.1
   * transport rule (TLS on a public host; plain HTTP accepted on a loopback
   * or private / link-local address — {@link isOAuthEligibleBaseUrl}). When
   * this is false the MCP endpoint is API-key-only and no OAuth metadata is
   * advertised.
   */
  isMcpOAuthEnabled(): boolean {
    return (
      resolveOidcProviderEnabled(this.config.plugins) &&
      isOAuthEligibleBaseUrl(this.getCanonicalOrigin())
    );
  }

  /**
   * Absolute URL of the RFC 9728 protected-resource metadata document —
   * advertised in `WWW-Authenticate` on 401s from `/api/v1/mcp` so clients
   * can bootstrap the flow. `null` when the OAuth track is off (API keys
   * remain; nothing is advertised, fail-closed).
   */
  getMcpResourceMetadataUrl(): string | null {
    if (!this.isMcpOAuthEnabled()) return null;
    return `${this.getCanonicalOrigin()}/.well-known/oauth-protected-resource`;
  }

  /**
   * RFC 9728 protected-resource metadata for the MCP endpoint. Served at
   * `/.well-known/oauth-protected-resource` (and its path-inserted variant)
   * by the auth plugin's discovery routes.
   */
  getMcpProtectedResourceMetadata(): Record<string, unknown> {
    return {
      resource: this.getMcpResourceUrl(),
      authorization_servers: [this.getAuthIssuer()],
      // offline_access lets clients hold refresh tokens for long-lived
      // connections; the tool-family scopes bound what the tools expose.
      scopes_supported: [...MCP_OAUTH_SCOPES, 'offline_access'],
      bearer_methods_supported: ['header'],
      resource_name: `${this.getAppName()} MCP`,
    };
  }

  /**
   * Verify an OAuth 2.1 Bearer ACCESS TOKEN minted by THIS deployment's
   * authorization server and resolve the principal it is bound to.
   *
   * Verification is local and fail-closed (`null` on ANY doubt): JWS
   * signature against our own JWKS, `iss` must be this deployment's issuer,
   * `aud` must be the MCP resource URL (tokens minted for other audiences —
   * userinfo, plain OIDC SSO — do NOT unlock MCP), `exp`/`nbf` enforced by
   * jose.
   *
   * [#24186] The key set is read on every call through the signer's own
   * keyring reader — better-auth's `getJwks`, the document `/jwks` serves —
   * and is never held here. So a `sys_jwks` write that passes this process's
   * engine reaches the very next verification, and the reader's TTL bounds a
   * write it cannot see, such as one on another node. A token signed by a key
   * the set does not carry is retried ONCE against a forced fresh read before
   * it is refused. That read is shared while it is in flight and runs at most
   * once per `UNKNOWN_SIGNING_KEY_REREAD_FLOOR_MS`, so tokens naming keys that
   * do not exist cost at most one keyring read per interval. Only the public
   * projection `/jwks` publishes is ever handed to jose.
   *
   * A `client_credentials` (M2M) token is REFUSED here — the MCP surface is
   * principal-bound by design; headless callers use API keys. The
   * discriminator is the `sub`/`client_id` PAIR, read as RFC 9068 defines it
   * for a JWT access token: §2.2 makes `client_id` REQUIRED, and §2.2.3.1
   * fixes what `sub` means beside it — the resource OWNER for a grant that
   * had one, and "an identifier the authorization server uses to indicate the
   * client application" for a grant that did not. So a token whose `sub`
   * equals its own `client_id` (or its `azp` spelling) states, in the
   * authorization server's own words, that NO human delegated it, and a token
   * carrying neither client claim is refused as well: the check cannot run on
   * it, and a check that cannot run must not silently pass (Route & surface
   * ownership §3).
   *
   * ⛔ Not `sid`, and ⛔ not a `sys_user` lookup. `sid` does separate today's
   * two token shapes, but it is an OIDC session-management convenience the
   * installed provider ALREADY gates per-client on ID tokens
   * (`enableEndSession || backchannelLogoutUri`) — a bump that gates it on
   * access tokens too would 401 every human on this surface, which is the
   * failure this method must not have. A `sys_user` read would make a
   * deliberately LOCAL, I/O-free verifier depend on the data engine and turn
   * a transient store error into a 401 for a legitimate human, and a row's
   * existence is not humanity anyway (`isHumanUserRow` exists because
   * `usr_system` is a row and not a person). A banned user's token is
   * refused by the door that resolves the principal, which reads the ban
   * where it already reads the principal's grants and answers a store fault
   * as the 503 it is (`@objectstack/runtime` `oauth-subject-ban.ts`); the
   * token endpoint mints a banned user no token (`oauth-grant-ban-refusal.ts`).
   *
   * Revocation (objectstack-ai/cloud#3606, ruling A): a JWT access token is
   * not stored, but the consent it was minted under is, and that consent is
   * read on EVERY call — by (`azp`, `sub`, the `organization_id` claim), one
   * indexed read through better-auth's own storage adapter
   * (`mcp-token-revocation.ts` `mcpConsentAdmits`). A token is refused when
   * its consent is gone, when the consent was created after the token was
   * issued (revoked, then granted again), when it carries no `azp` to key the
   * read, when it was issued before its subject's password last changed (the
   * credential clock, `credential-change-ends-prior-access.ts`), and when the
   * read fails (fail closed). So revocation takes effect
   * on the next request: `/oauth2/revoke` deletes the consent and the
   * client's refresh family for that user (`answerOAuthTokenRevocation`), and
   * the Console's withdraw (`authorized-clients-withdraw.ts`) revokes the same
   * grant the same way. A server-only
   * `skip_consent` client has no consent row and is admitted without one.
   * The same read refuses a token whose client is disabled, or whose client
   * row is gone (objectstack-ai/cloud#3820, card 2): disabling a client
   * refuses its outstanding tokens on their next call, as the provider
   * already refuses it new ones, and enabling it again serves them again.
   *
   * The caller (runtime dispatcher) maps the returned principal through
   * `resolveAuthzContext` — the single shared authorization resolver — so
   * OAuth is a second *provenance* for the principal, never a second authz
   * model.
   *
   * [#24166] `organizationId` is the organization the user's consent bound,
   * read from the token's `organization_id` claim, which this deployment's
   * authorization server mints from the consent's reference and from nothing
   * else (`postLogin.consentReferenceId` / `customAccessTokenClaims` in the
   * provider options). It is absent when the token carries no such claim: a
   * consent made with no active organization, or a refresh family started
   * before consents bound one. It is a record, not an authorization — the
   * caller vets it on every request by the rule that vets a session's active
   * organization (`vetOrganizationClaim`, `@objectstack/core`), as the
   * `IAuthService` contract states.
   *
   * [#30918 · #31211] Verifying is not admitting: this method records NO use.
   * The door that resolves the principal can still refuse the call (a banned
   * subject, an authorization store it could not read), and a refused call is
   * not a use. It remembers the principal object it returns, and the door
   * hands that object back to {@link recordMcpAccessTokenUse} once it has
   * admitted the call.
   */
  verifyMcpAccessToken(
    token: string,
  ): Promise<{ userId: string; scopes: string[]; clientId?: string; organizationId?: string } | null> {
    // [#25224 cut 9] The body moved to `auth-manager-mcp-access-token.ts` (see `McpAccessTokenHost`).
    const host: Pick<McpAccessTokenHost, 'getApi' | 'getAuthIssuer' | 'getMcpResourceUrl' | 'isMcpOAuthEnabled' | 'rereadKeyringForUnknownKey' | 'getAuthContext'> = {
      getApi: (...a) => this.getApi(...a),
      getAuthIssuer: (...a) => this.getAuthIssuer(...a),
      getMcpResourceUrl: (...a) => this.getMcpResourceUrl(...a),
      isMcpOAuthEnabled: (...a) => this.isMcpOAuthEnabled(...a),
      rereadKeyringForUnknownKey: (...a) => this.rereadKeyringForUnknownKey(...a),
      getAuthContext: (...a) => this.getAuthContext(...a),
    };
    // [#31211] Remember the object this verifier answered, with the `iat` of
    // the token it verified, so only that object can later be recorded as
    // used. The token has just verified, so its payload is the one the
    // signature covers: its `iat` is what the verifier admitted the consent
    // against (#30879, `mcpConsentAdmits`).
    return verifyMcpAccessToken.call(host, token).then((principal) => {
      if (principal) this.verifiedMcpPrincipals.set(principal, { issuedAt: issuedAtOf(token) });
      return principal;
    });
  }

  /**
   * [#31211] The principal objects {@link verifyMcpAccessToken} answered and
   * nobody has recorded yet, each with its token's `iat`. Weak, so a principal
   * whose call was refused (never recorded) is dropped with the request.
   */
  private readonly verifiedMcpPrincipals = new WeakMap<object, { issuedAt?: number }>();

  /**
   * [#31211] `IAuthService.recordMcpAccessTokenUse`: the MCP door admitted a
   * call made with a token {@link verifyMcpAccessToken} verified, so the
   * consent that token was minted under gets its coarse last-use stamp
   * (`mcp-client-last-use.ts`, #30918), after the response and never awaited
   * here: at most one write per consent per hour in each process, from the
   * verified token and the server's clock, and only on the consent that
   * admitted it.
   *
   * Only an object this manager's verifier returned is recorded, and only
   * once; a hand-built principal, a copy, or the same object again records
   * nothing. Never throws: the stamp's failure is never the call's failure.
   *
   * [#31821] `transport` is the admitted request's headers and peer address.
   * The address is established from them here, under this deployment's trust
   * rule ({@link resolveClientAddress}), while the request is still the one
   * being answered, and travels with the use to the stamp, so the
   * `credential_use` row names where the call came from. Omitted: the row
   * records the address as `not_supplied`.
   */
  recordMcpAccessTokenUse(
    principal: { userId: string; scopes: string[]; clientId?: string; organizationId?: string },
    transport?: { headers?: Record<string, string | string[] | undefined>; remoteAddress?: string },
  ): void {
    try {
      const verified = principal !== null && typeof principal === 'object' ? this.verifiedMcpPrincipals.get(principal) : undefined;
      if (!verified) return;
      this.verifiedMcpPrincipals.delete(principal);
      const client = transport && typeof transport === 'object'
        ? credentialUseClientOf({ transport: 'http', address: this.resolveClientAddress(transport) }, transport.headers)
        : undefined;
      this.scheduleMcpClientLastUse(principal, verified.issuedAt, client);
    } catch {
      // Bookkeeping only: an admitted call is never refused for it.
    }
  }

  /** [#30918] The per-manager stamper, built on first use. */
  private mcpClientLastUse?: McpClientLastUseStamper;

  /**
   * [#30918] Settle the last-use stamp of the consent `principal`'s token was
   * minted under, after the response (`run-after-response.ts`). At most one
   * write per consent per hour in each process, from the verified principal
   * and the server's clock alone; each distinct failure is reported once per
   * process at `error`
   * (`error` when the host logger carries it, else `warn`, called through the
   * property — see {@link audienceLogError}; `console.error` when the manager
   * was given no logger, so the report is never silent).
   */
  private scheduleMcpClientLastUse(
    principal: { userId: string; clientId?: string; organizationId?: string },
    issuedAt: number | undefined,
    client: CredentialUseClient | undefined,
  ): void {
    if (!principal.clientId) return;
    const stamper = (this.mcpClientLastUse ??= new McpClientLastUseStamper(
      mcpClientLastUseStoreFor(() => this.getDataEngine()),
      {
        onNewFailure: (error) => {
          const message =
            '[AuthManager] The last-use time of authorized AI assistants could not be recorded: '
            + 'the authorized-clients reads keep answering the last stamp that landed as if it were current. '
            + 'Check that schema sync has added sys_oauth_consent.last_used_at and that the data engine is reachable; '
            + 'each consent is retried once an hour, and each distinct failure is reported once per process.';
          const meta = { error: error instanceof Error ? error.message : String(error) };
          if (this.config.logger) this.audienceLogError(message, meta);
          else console.error(message, meta);
        },
        // [#31796] A `skip_consent` client has no consent row to stamp, so its
        // use reaches the compliance ledger here instead, under the same
        // throttle (`mcp-client-last-use.ts`, module note). No audit plugin ⇒
        // no row, as for every other auth event.
        onConsentlessUse: async (use) => {
          const sink = this.config.getAuditSink?.();
          if (!sink || typeof sink.recordCredentialUse !== 'function') return;
          await sink.recordCredentialUse({
            kind: 'oauth_access_token',
            objectName: 'sys_oauth_application',
            credentialId: use.applicationId,
            userId: use.userId,
            clientId: use.clientId,
            ...(use.organizationId ? { organizationId: use.organizationId } : {}),
            usedAt: use.hour.toISOString(),
            ...(use.client ? { client: use.client } : {}),
          });
        },
      },
    ));
    runAfterResponse(
      () => stamper.record({ ...principal, ...(issuedAt !== undefined ? { issuedAt } : {}), ...(client ? { client } : {}) }),
      () => {
        // `record` never rejects; its own failure report is above.
      },
    );
  }

  /**
   * [objectstack-ai/cloud#3606, ruling A] The `/oauth2/revoke` answer, given
   * the request (unread) and the provider's response to it — the provider has
   * already authenticated the client. An MCP access token revoked by the
   * client it was issued to loses its consent and the client's refresh family
   * for that user, and is answered 200; another client's token, and an
   * unknown or invalid token, are answered 200 and change nothing (RFC 7009
   * §2.1, §2.2). `mcp-token-revocation.ts` carries each branch.
   */
  private answerOAuthTokenRevocation(request: Request, vendorResponse: Response): Promise<Response> {
    const host: Pick<McpAccessTokenHost, 'getApi' | 'getAuthIssuer' | 'getMcpResourceUrl' | 'isMcpOAuthEnabled' | 'rereadKeyringForUnknownKey'> = {
      getApi: (...a) => this.getApi(...a),
      getAuthIssuer: (...a) => this.getAuthIssuer(...a),
      getMcpResourceUrl: (...a) => this.getMcpResourceUrl(...a),
      isMcpOAuthEnabled: (...a) => this.isMcpOAuthEnabled(...a),
      rereadKeyringForUnknownKey: (...a) => this.rereadKeyringForUnknownKey(...a),
    };
    return answerMcpTokenRevocation(
      {
        verifyClaims: async (token) => {
          const principal = (await verifyMcpAccessTokenClaims.call(host, token))?.principal;
          if (!principal?.clientId) return null;
          return {
            clientId: principal.clientId,
            userId: principal.userId,
            ...(principal.organizationId ? { organizationId: principal.organizationId } : {}),
          };
        },
        getStore: async () => ((await this.getAuthContext()) as { adapter?: OAuthGrantStore } | undefined)?.adapter,
      },
      request,
      vendorResponse,
    );
  }

  /**
   * [#24186] The forced fresh keyring read a token signed by an unknown key
   * earns, bounded twice:
   *
   *  - **single-flight** — a read already in flight is joined, never repeated;
   *  - **a floor** — no new one starts sooner than
   *    `UNKNOWN_SIGNING_KEY_REREAD_FLOOR_MS` after the last one STARTED, so a
   *    stream of tokens naming keys that do not exist costs at most one
   *    keyring read per interval. Inside the floor the answer is `undefined`
   *    and the token is refused, as it would have been without the retry.
   *
   * The read retires the keyring the signer's reader holds for this engine
   * first, so it goes to the table rather than to the set that just failed.
   * A failed read still spends the interval: a keyring that cannot be read is
   * not read again on every token.
   */
  private rereadKeyringForUnknownKey(api: unknown): Promise<JSONWebKeySet | undefined> {
    // [#25224 cut 9] The body moved to `auth-manager-mcp-access-token.ts` (see `McpAccessTokenHost`).
    const readConfig = () => this.config;
    const readUnknownKeyReread = () => this.unknownKeyReread;
    const writeUnknownKeyReread = (v: AuthManager['unknownKeyReread']) => { this.unknownKeyReread = v; };
    const host: Pick<McpAccessTokenHost, 'config' | 'unknownKeyReread'> = {
      get config() { return readConfig(); },
      get unknownKeyReread() { return readUnknownKeyReread(); },
      set unknownKeyReread(v) { writeUnknownKeyReread(v); },
    };
    return rereadKeyringForUnknownKey.call(host, api);
  }

  // ---------------------------------------------------------------------------
  // Device Flow (CLI browser-based login)
  //
  // The device authorization flow (RFC 8628) is now handled entirely by
  // better-auth's `device-authorization` plugin. Endpoints are exposed at
  // `${basePath}/device/{code,token,approve,deny}` and persisted in
  // `sys_device_code`. Enable via `plugins.deviceAuthorization: true` in
  // AuthPluginConfig.
  // ---------------------------------------------------------------------------

  /**
   * SSO-only ("enforced") login mode: the login UI hides the local password
   * form + self-registration so the team signs in via the IdP only.
   * `OS_AUTH_SSO_ONLY` (when set) wins over the `ssoOnlyMode` config knob —
   * parity with the `disableSignUp` env override — so a deployment can force
   * it regardless of the per-env/config value. Break-glass is preserved: this
   * NEVER disables `emailAndPassword.enabled`; it only forces `disableSignUp`
   * and signals the UI to hide the password form. Generic over the IdP.
   */
  private resolveSsoOnly(): boolean {
    return readSsoOnlyEnv() ?? (this.config.ssoOnlyMode ?? false);
  }

  /**
   * Is SSO-only mode on ({@link resolveSsoOnly}, read live)? The doors that
   * give a user a local password ask it: under it an IdP-provisioned user is
   * given none, except a platform administrator setting their own
   * (`sso-only-local-password.ts`).
   */
  public isSsoOnlyMode(): boolean {
    return this.resolveSsoOnly();
  }

  /**
   * Is local self-registration forced off, whatever `disableSignUp` says?
   * Under SSO-only ({@link resolveSsoOnly}), and [#25083] on a cloud-managed
   * environment, whose people the hosting organisation invites in the cloud.
   * Read by the wiring and by `getPublicConfig()` alike, so the advertised
   * flag cannot disagree with the wired one. Neither case disables
   * `emailAndPassword.enabled`: a password held before still signs in. Under
   * SSO-only that keeps ADR-0135 D5.2's break-glass; a cloud-managed
   * environment keeps none, and its password doors refuse everyone
   * (`cloud-managed.ts`, #33203).
   */
  private signUpForcedOff(): boolean {
    return this.resolveSsoOnly() || isCloudManaged();
  }

  /**
   * Whether self-registration runs off for a given declared
   * `emailAndPassword.disableSignUp`: forced off ({@link signUpForcedOff}),
   * else the deployment env (`readDisableSignUpEnv`), else the declaration,
   * else on. The one formula `getPublicConfig()` answers with, and the one the
   * auth plugin states as `auth.signup_enabled`'s declared default (the value
   * the switch shows while nothing is stored), so the two cannot disagree.
   */
  public resolveDisableSignUp(declared: boolean | undefined): boolean {
    return this.signUpForcedOff() ? true : (readDisableSignUpEnv() ?? declared ?? false);
  }

  /**
   * The tenancy posture ACTUALLY IN FORCE on this deployment — the one fact
   * both `organization/create`'s gate and `/auth/config`'s
   * `features.multiOrgEnabled` are derived from, so the two can never disagree.
   *
   * The `tenancy` service is authoritative because it is the only thing that
   * knows whether a requested wall is actually STANDING: it probes the
   * enterprise `org-scoping` runtime and resolves an unenforceable request down
   * to `single` + `degraded` (ADR-0093 D5 / ADR-0105 D1). Only a lean embedding
   * that never registered the service falls back to `resolveTenancyPosture()`,
   * the operator's REQUEST read from env.
   *
   * ⛔ Never `resolveMultiOrgEnabled()`. ADR-0105 D1 DEMOTED that boolean to a
   * back-compat INPUT of `resolveTenancyPosture()`, so it reads `false` on a
   * deployment configured with only the authoritative `OS_TENANCY_POSTURE` —
   * the exact inversion of the declared contract. It shipped twice: cloud#1020
   * (the EE licence gate) and #5233, where a fully walled
   * `OS_TENANCY_POSTURE=isolated` deployment 403'd `organization/create`, so
   * every org-less user's guided "create your workspace" path dead-ended while
   * `/auth/config` advertised the capability as present.
   *
   * [#5261] EFFECTIVE, not requested — this is a deliberate, BREAKING capability
   * contraction over what #5233 shipped. The gate used to judge
   * `postureEnforcesWall(resolveTenancyPosture())`, the operator's request, which
   * came apart from `/auth/config` on exactly one deployment shape: ADR-0093 D5
   * degradation (a wall was asked for, the `@objectstack/organizations`
   * runtime is absent, so nothing isolates anything). There the console hid the
   * "Create organization" action while the API happily minted organizations whose
   * boundary NO engine enforces — a declared-but-unenforced security property,
   * ADR-0049's canonical failure, at the deployment layer. Reading the effective
   * posture retires that shape: a deployment without an organization wall cannot
   * mint an organization, whether it never asked for a wall or asked and did not
   * get one.
   *
   * Consequence, accepted knowingly: a deployment running WITHOUT the enterprise
   * runtime can no longer create organizations at all, no matter which env knobs
   * it sets. `serve.ts` already refuses to boot that shape unless the operator
   * passes `OS_ALLOW_DEGRADED_TENANCY=1`; from here on, the org-create route is
   * refused there too rather than half-working.
   *
   * Read live on every call — never cached. The posture is process-level config
   * and the service's own probe is lazy, so freezing either at plugin-build time
   * would make the gate unable to see a provider that registers later in the
   * same boot (the recorded-verdict defect AGENTS.md's startup-registry rule
   * names).
   */
  private multiOrgPostureEffective(): boolean {
    return postureEnforcesWall(this.effectiveTenancyPosture());
  }

  /**
   * The effective posture itself. Single derivation, two readers — the gate
   * above and `getPublicConfig()`'s `features.multiOrgEnabled` /
   * `features.tenancyPosture` — because #5233 was only hard to see thanks to
   * those two sites answering from different facts.
   */
  private effectiveTenancyPosture(): TenancyPosture {
    return this.config.getTenancy?.()?.posture ?? resolveTenancyPosture();
  }

  /**
   * Each distinct `organizationEditions` failure already reported, so a host
   * answer that keeps failing is said once per process, not once per request.
   * Every key is bounded text: a schema issue's path and zod message (neither
   * carries the input value), or a constant naming the throw's error class.
   * The host's own error message, which may quote the caller's
   * `accept-language`, never becomes a key; it travels in the log meta only.
   * The set also stops growing at {@link MAX_REPORTED_ORGANIZATION_EDITION_FAILURES}.
   */
  private readonly reportedOrganizationEditionFailures = new Set<string>();

  /**
   * The host's `signUpOffer` option, resolved per request and checked against
   * the public contract, its failures reported once (`./sign-up-offer.ts`).
   * Read through getters, so the config assigned later in the constructor is
   * the one it sees.
   */
  private readonly signUpOfferResolver = new SignUpOfferResolver(
    () => this.config.signUpOffer,
    (message, meta) => {
      if (this.config.logger) this.audienceLogError(message, meta);
      else console.error(message, meta);
    },
  );

  /**
   * The organization-create choices the host declares for this request, checked
   * against the public contract (`features.organizationEditions`, unique
   * `edition` values included). `undefined` when the host declares none, so the
   * key is left out of `features`.
   *
   * Fail-soft by ruling: `getPublicConfig()` also feeds the login page, the
   * `kernel:ready` sign-up reads and the sign-in-method floor, so a host answer
   * that throws, answers a promise, or fails the schema (one blank translated
   * hint) must not take those down. It serves no choices instead (the key
   * absent, the derived `developerEditionCreate` false) and reports the
   * failure once, at `error`, naming the host option and the first issue.
   */
  private resolveOrganizationEditions(request: unknown): OrganizationEditionChoice[] | undefined {
    const host = this.config.organizationEditions;
    if (!host) return undefined;
    try {
      const answer: unknown = host({ acceptLanguage: acceptLanguageHeader(request) });
      if (isThenable(answer)) {
        // The option is synchronous by type. A promise is refused, and its
        // rejection is handled here so it cannot surface as an unhandled one.
        void Promise.resolve(answer).catch(() => undefined);
        this.reportOrganizationEditionFailure(
          'the option answered a promise; it must answer the list synchronously',
        );
        return undefined;
      }
      const checked = AuthFeaturesConfigSchema.shape.organizationEditions.safeParse(answer);
      if (checked.success) return checked.data && checked.data.length > 0 ? checked.data : undefined;
      const first = checked.error.issues[0];
      this.reportOrganizationEditionFailure(
        first ? `${first.path.join('.') || '(list)'}: ${first.message}` : 'invalid',
      );
    } catch (error) {
      const errorClass = error instanceof Error ? error.name : typeof error;
      this.reportOrganizationEditionFailure(`the option threw (${errorClass})`, {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return undefined;
  }

  /**
   * Reports one `organizationEditions` failure at `error`, once per distinct
   * `reason` and at most {@link MAX_REPORTED_ORGANIZATION_EDITION_FAILURES}
   * times per process. Never throws: a host logger that throws is swallowed
   * here, so it cannot escape `getPublicConfig()` either.
   */
  private reportOrganizationEditionFailure(reason: string, detail?: { error: string }): void {
    try {
      if (this.reportedOrganizationEditionFailures.has(reason)) return;
      if (this.reportedOrganizationEditionFailures.size >= MAX_REPORTED_ORGANIZATION_EDITION_FAILURES) return;
      this.reportedOrganizationEditionFailures.add(reason);
      const message =
        '[AuthManager] AuthManagerOptions.organizationEditions answered a list that is not a valid '
        + 'features.organizationEditions value, so /auth/config serves no organization-create choices '
        + '(and developerEditionCreate is false) until the host option is fixed: each entry needs a '
        + 'snake_case edition used once, a non-blank label and hint, and an optional positive whole '
        + 'memberLimit, answered synchronously. Each distinct failure is reported once per process.';
      const meta = { option: 'AuthManagerOptions.organizationEditions', firstIssue: reason, ...detail };
      if (this.config.logger) this.audienceLogError(message, meta);
      else console.error(message, meta);
    } catch {
      // A logger fault must not fail the public config; the choices are
      // already withheld, which is the fail-soft answer.
    }
  }

  /**
   * The public `/auth/config` payload. `request` (a Web `Request`, or anything
   * {@link acceptLanguageHeader} reads) carries the language the host resolves
   * its organization-create copy in; without it the host answers in its
   * default language.
   */
  getPublicConfig(request?: unknown) {
    // Extract social providers info (without sensitive data)
    const socialProviders = [];
    if (this.config.socialProviders) {
      for (const [id, providerConfig] of Object.entries(this.config.socialProviders)) {
        if (providerConfig.enabled !== false) {
          socialProviders.push({
            id,
            // The provider's friendly name (`provider-display-name.ts`).
            name: SOCIAL_PROVIDER_NAMES[id] || id.charAt(0).toUpperCase() + id.slice(1),
            enabled: true,
            type: 'social' as const,
          });
        }
      }
    }

    // Append OIDC providers
    if (this.config.oidcProviders?.length) {
      for (const p of this.config.oidcProviders) {
        socialProviders.push({
          id: p.providerId,
          name: p.name ?? (p.providerId.charAt(0).toUpperCase() + p.providerId.slice(1)),
          enabled: true,
          type: 'oidc' as const,
          // The host's own button image (`OidcProviderConfig.iconUrl`), served
          // as configured; absent ⇒ the button draws its default mark.
          ...(p.iconUrl ? { iconUrl: p.iconUrl } : {}),
        });
      }
    }

    // Extract email/password config (safe fields only). Deployment env can
    // lock registration policy; otherwise we fall back to configured/settings
    // `emailAndPassword.disableSignUp` (default `false`).
    const emailPasswordConfig: Partial<EmailAndPasswordConfig> = this.config.emailAndPassword ?? {};
    // SSO-only ("enforced") hides the local password form + self-registration.
    // `enabled` stays true (break-glass), but signup is forced off and the UI
    // suppresses the password form via `features.ssoEnforced` below. A
    // cloud-managed environment forces signup off too (`signUpForcedOff`).
    const ssoOnly = this.resolveSsoOnly();
    const directSignIn = this.directSignInSetting();
    // [#11739] The audience posture, resolved once for this response: the
    // forced-verification mirror below and `features.audiencePosture` must
    // answer from the same read the enforcement path uses (getAudience —
    // the getMembershipPolicy pattern). Note `disableSignUp` is deliberately
    // NOT forced by the posture: under invite_only the sign-up route still
    // admits a pending invitee, so hiding the form entirely would dead-end
    // invited users — the posture rides its own key instead.
    const audience = this.getAudience();
    const emailPassword = {
      enabled: emailPasswordConfig.enabled !== false, // Default to true
      disableSignUp: this.resolveDisableSignUp(emailPasswordConfig.disableSignUp),
      // Mirrors the wiring in createAuthInstance() through the SAME resolver:
      // a self-registration-permitting posture forces verification ON, except
      // an `open` deployment's explicit opt-out (#20389) — the advertised flag
      // must not disagree with the wired one.
      requireEmailVerification: resolveEmailVerificationRequirement(
        audience.posture,
        emailPasswordConfig.requireEmailVerification,
      ),
      // The length range the password doors enforce, read the way better-auth
      // resolves it, so the console forms state and check the real rule
      // (`public-password-length.ts`).
      ...publicPasswordLength(emailPasswordConfig),
    };

    // Extract enabled features
    const pluginConfig: Partial<AuthPluginConfig> = this.config.plugins ?? {};
    // Multi-org capability (UI org-switcher, "create org" action, etc.).
    // ADR-0093 D4 / ADR-0105 D1 — the `tenancy` service is the single source of
    // truth. Prefer it; fall back to the resolved POSTURE only when it isn't
    // wired (e.g. a lean embedding). `multiOrgEnabled` reflects ACTUAL
    // capability — any posture that enforces an organization wall (`group` or
    // `isolated`) — so a degraded deployment (requested but no isolation
    // resolves to `single`) reports `false` and the org-management UI hides
    // instead of rendering broken.
    //
    // [#5233] That fallback used to read `resolveMultiOrgEnabled()`, the
    // boolean ADR-0105 D1 demoted, which reports `false` on a deployment that
    // sets only the authoritative `OS_TENANCY_POSTURE` — the same stale
    // contract that broke the org-create gate, one site over. It reads the
    // posture now, so an unwired-tenancy embedding advertises the capability
    // its gate actually allows.
    //
    // [#5261] `effectiveTenancyPosture()` is now literally the SAME call the
    // `organization/create` gate makes, so this flag cannot advertise a
    // capability the route refuses (or hide one it allows) on any deployment
    // shape — including ADR-0093 D5 degradation, where the two used to split.
    const tenancy = this.config.getTenancy?.();
    const tenancyPosture = this.effectiveTenancyPosture();
    const multiOrgEnabled = postureEnforcesWall(tenancyPosture);
    const degradedTenancy = tenancy?.degraded ?? false;

    // Legal links shown beneath the login / register cards: the operator's
    // own `OS_TERMS_URL` / `OS_PRIVACY_URL`, trimmed. Unset, empty or blank
    // serves no link (objectstack#40303, ruling record 7625098430: no link
    // unless the operator sets one), so a self-hosted, branded deployment
    // never points its users at ObjectStack's own legal pages; the console
    // draws nothing for an absent URL.
    const resolveLegalUrl = (raw: unknown): string | undefined => {
      if (typeof raw !== 'string') return undefined;
      const trimmed = raw.trim();
      return trimmed === '' ? undefined : trimmed;
    };
    const termsUrl = resolveLegalUrl((globalThis as any)?.process?.env?.OS_TERMS_URL);
    const privacyUrl = resolveLegalUrl((globalThis as any)?.process?.env?.OS_PRIVACY_URL);
    const publicBaseUrl = publicBaseUrlOf(this.getCanonicalOrigin());

    const turnstileKeys = resolveTurnstileKeys();
    const organizationEditions = this.resolveOrganizationEditions(request);
    const signUpOffer = this.signUpOfferResolver.resolve(acceptLanguageHeader(request));

    // [#7481, maintainer ruling 2026-08-11] `passkeys` / `magicLink` are
    // deliberately NOT advertised here — see PUBLIC_AUTH_FEATURES_NOT_ADVERTISED
    // in @objectstack/spec/kernel. Both were served from introduction with no
    // login UI at any consumer, so a deployer could flip a flag that did nothing
    // anywhere (declared = enforced). They come back with the UI (objectui#4179).
    // `magicLink`'s server endpoints are unaffected: `plugins.magicLink` still
    // wires better-auth's magic-link plugin in buildPluginList().
    const features = {
      twoFactor: resolveTwoFactorEnabled(pluginConfig),
      organization: pluginConfig.organization ?? true,
      multiOrgEnabled,
      // ADR-0105 D1 — WHICH posture is in force. `multiOrgEnabled` stays the
      // capability gate; this tells the console how to render org context: under
      // `group` the org switcher picks the WRITE target while reads span every
      // organization the member belongs to ("all my organizations" views).
      tenancyPosture,
      // [#11739] WHICH audience posture is in force (invite_only |
      // email_domain | open) — a value, not a flag (registered in
      // PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS beside tenancyPosture). Lets the
      // login surface render honest messaging instead of a sign-up form the
      // server will refuse. An off-vocabulary config value reports the safe
      // coercion (invite_only) here while the enforcement path refuses with
      // AUTH_CONFIG_ERROR — display never fails open.
      audiencePosture: audience.posture,
      // ADR-0093 D5 — brand the degraded state everywhere an operator looks.
      // True iff multi-org was requested but tenant isolation is inactive
      // (booted only because OS_ALLOW_DEGRADED_TENANCY=1). The console can
      // surface a warning banner off this flag.
      degradedTenancy,
      // Shared decision point with `buildPluginList()` — the /auth/config
      // response MUST match what's actually wired, otherwise the frontend
      // renders UI for endpoints that 404.
      oidcProvider: resolveOidcProviderEnabled(pluginConfig),
      // Coarse "is the @better-auth/sso plugin wired" flag. The `/auth/config`
      // route refines this to "usable" (≥1 provider configured) via
      // `isSsoUsable()` so the login UI can hide the "Sign in with SSO" button
      // both when SSO is off AND when it's on but no IdP exists yet.
      sso: this.isSsoWired(),
      // SSO-only ("enforced"): tell the login UI to hide the local password
      // form + self-registration. A break-glass "use a password" link remains
      // for the env owner / local admin. Driven by `ssoOnlyMode` / `OS_AUTH_SSO_ONLY`.
      ssoEnforced: ssoOnly,
      // Direct sign-in (`direct-sign-in.ts`): the sign-in page navigates
      // straight to the identity provider. The coarse "setting on" here; the
      // `/auth/config` route refines it to "able to start" with
      // `isDirectSignInUsable()`, as it refines `sso`.
      directSignIn: directSignIn.enabled,
      deviceAuthorization: pluginConfig.deviceAuthorization ?? false,
      // Mirrors `enabled.admin` in buildPluginList() (SCIM forces the admin
      // plugin on, ADR-0134) — previously `?? false`, which advertised the
      // admin surface as absent in SCIM-enabled deployments where it was
      // actually mounted, hiding the admin sys_user actions (#2766 V1).
      // Shares resolveScimEnabled with the mount path (#13816) so the
      // advertised flag can never disagree with the wired plugin list; the
      // explicit-false-with-SCIM corner is unreachable here — construction
      // refuses it (assertScimAdminCoherence).
      admin: pluginConfig.admin ?? resolveScimEnabled(pluginConfig),
      // #2766 V1.5 — mirrors `enabled.phoneNumber` in buildPluginList().
      phoneNumber: (pluginConfig as any).phoneNumber ?? false,
      // #2780 — OTP sign-in / self-service reset is only advertised when the
      // SMS path can actually deliver (plugin on + deliverable SMS service),
      // so the login UI never shows a dead "sign in with code" option.
      phoneNumberOtp: ((pluginConfig as any).phoneNumber ?? false) && this.isPhoneOtpDeliverable(),
      // [#30107] Does mail leave this deployment? The one deliverability rule
      // (`isEmailDeliveryLive()`: the wired service's own `isConfigured()`),
      // read per request — so no email service and the stock `log` transport
      // both answer false, and a transport configured later answers true
      // without a restart. ⛔ Not `isEmailServiceAvailable()`: that is true on
      // every default boot. The reset request answers known and unknown
      // addresses alike either way; this describes the deployment, not one.
      emailDelivery: this.isEmailDeliveryLive(),
      // The managed (cloud-hosted, SSO-only) mode, from the one accessor every
      // judgement site reads (ruling 6341690661 on #25083, Q2 D / Q3 A). A
      // hide-when-on flag: the console hides the doors that add people.
      cloudManaged: isCloudManaged(),
      // Derived from the host's organization-create choices below, served as a
      // boolean like every flag (the drift guard holds the served key set
      // stable), so `false` when the host declares no developer choice. It
      // only advertises the host's own create door; nothing here acts on it.
      developerEditionCreate: organizationEditions?.some((choice) => choice.edition === 'developer') ?? false,
      // [objectstack#40089] The host's own option, served as a boolean on
      // every deployment: the Account app's built-in organization rows name
      // it in their `visible`, and a predicate naming an absent key withholds
      // the row.
      hostOrganizationMenu: this.config.hostOrganizationMenu === true,
      // The local sign-in path behind direct sign-in (`hidden` | `off`), a
      // value served only while direct sign-in is on (registered in
      // PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS).
      ...(directSignIn.enabled ? { localSignIn: directSignIn.localSignIn } : {}),
      // Where the console's explicit sign-out returns (`hold` | `identity-provider`),
      // served on the same terms as `localSignIn` (registered in
      // PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS).
      ...(directSignIn.enabled ? { afterSignOut: directSignIn.afterSignOut } : {}),
      ...(termsUrl ? { termsUrl } : {}),
      ...(privacyUrl ? { privacyUrl } : {}),
      // The public base URL every emailed / OAuth link is built on
      // (`getCanonicalOrigin`), reduced to its address, so the console's
      // mobile-app connect code never reads `window.location` for it
      // (registered in PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS).
      ...(publicBaseUrl ? { publicBaseUrl } : {}),
      // The PUBLIC Turnstile site key, served only when the sign-up challenge
      // is wired (both keys set; the resolver `buildPluginList()` mounts the
      // plugin from). The secret is never part of this payload.
      ...(turnstileKeys ? { turnstileSiteKey: turnstileKeys.siteKey } : {}),
      // The host's organization-create choices, its labels and hints as given,
      // served only when it declares some (registered in
      // PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS); absent, the door takes no edition.
      ...(organizationEditions ? { organizationEditions } : {}),
      // What an account created here gets, the host's title and lines as
      // given, served only when it sets one (registered in
      // PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS); absent, the register page is
      // unchanged.
      ...(signUpOffer ? { signUpOffer } : {}),
    };

    // Dev-only login hint (15.1 third-party eval): the empty-DB auto-seeded
    // admin was invisible — nothing on the login page said the account
    // exists, so new users signed up into an empty non-admin workspace.
    // `devSeedResult` is set at boot by the auth plugin ONLY under
    // NODE_ENV==='development' (seeding boot, or later boots while the
    // account still verifies against the default password), so this field
    // can never appear in production. The env re-check is defense in depth.
    const devSeedAdmin =
      (globalThis as any)?.process?.env?.NODE_ENV === 'development' && this.devSeedResult
        ? { email: this.devSeedResult.email, password: this.devSeedResult.password }
        : undefined;

    return {
      emailPassword,
      socialProviders,
      features,
      ...(devSeedAdmin ? { devSeedAdmin } : {}),
    };
  }

  /**
   * Coarse "is the domain-routed `@better-auth/sso` plugin wired" flag.
   * Resolved with the EXACT logic that decides whether the plugin is mounted
   * in `buildPlugins()` (`pluginConfig.sso ?? ssoFromEnv ?? false`) so the
   * advertised capability can never disagree with the actual `/sign-in/sso`
   * route. An explicit `plugins.sso` wins over `OS_SSO_ENABLED`; the env var
   * decides only when the config leaves it unset (#13439, maintainer ruling
   * 2026-08-31).
   * Public so `AuthPlugin` can gate the Setup-nav "SSO Providers" entry on it
   * (captures both self-host `OS_SSO_ENABLED` and the cloud per-env
   * `planAllowsSso` config, since that arrives via `plugins.sso`).
   */
  public isSsoWired(): boolean {
    // Same parser as `buildPluginList` (`readBooleanEnv`) so the advertised
    // capability can never disagree with the actually-mounted route.
    const ssoFromEnv = readBooleanEnv('OS_SSO_ENABLED');
    return this.config.plugins?.sso ?? ssoFromEnv ?? false;
  }

  /**
   * Whether opt-in DNS domain-verification (ADR-0135 D6) is wired — i.e. the
   * `/sso/request-domain-verification` + `/sso/verify-domain` endpoints are
   * mounted, a provider signs nobody in until its listed domains are verified,
   * and an account a provider reaches holds an email address only at a domain
   * it has proven: a provider creates an account only for such an address
   * (`sso-account-at-proven-domain.ts`), links to an existing account only
   * with one, and changes a linked account's stored address only to one
   * (`implicit-account-linking.ts`, rule 4). All three ask this method.
   * Resolved with the EXACT logic `buildPluginList` uses for the `sso()`
   * `domainVerification.enabled` option, so the bridge can return a clear
   * "not enabled for this environment" instead of a bare 404 when off.
   * Implies `isSsoWired()` (the sso plugin must be loaded to honor it).
   */
  public isSsoDomainVerificationEnabled(): boolean {
    if (!this.isSsoWired()) return false;
    const fromEnv = readBooleanEnv('OS_SSO_DOMAIN_VERIFICATION');
    return this.config.plugins?.ssoDomainVerification ?? fromEnv ?? false;
  }

  /**
   * Whether enterprise SSO is actually *usable*, not merely wired: the plugin
   * is on AND at least one `sys_sso_provider` row exists. Per-email domain→IdP
   * matching still happens at `/sign-in/sso`; this answers the coarser "is
   * there any point showing the SSO button at all", so a freshly-enabled but
   * unconfigured SSO setup doesn't advertise a button that errors for everyone.
   *
   * Fails OPEN to the wired flag when providers can't be counted (no data
   * engine, query error) — a config-introspection hiccup must never make the
   * login page hide a button that genuinely works.
   */
  public async isSsoUsable(): Promise<boolean> {
    if (!this.isSsoWired()) return false;
    const engine = this.getDataEngine();
    if (!engine) return true; // wired but can't verify — fall open
    try {
      const count = await withSystemReadContext(engine).count('sys_sso_provider');
      return typeof count === 'number' ? count > 0 : true;
    } catch {
      return true; // provider introspection failed — keep the wired behaviour
    }
  }

  /**
   * The direct sign-in setting in force (`direct-sign-in.ts`), read live: the
   * environment wins over the `directSignIn` option field by field, so a
   * deployment can turn it on or off whatever the host passed.
   */
  public directSignInSetting(): ResolvedDirectSignIn {
    const env = ((globalThis as any)?.process?.env ?? {}) as Record<string, string | undefined>;
    return resolveDirectSignIn(this.config.directSignIn, env);
  }

  /**
   * The identity provider a signed-out visit goes to: the named one, or the
   * one candidate across `oidcProviders` and the `sys_sso_provider` rows
   * (read with system context, only while the SSO plugin is wired).
   */
  public async chooseDirectSignInProvider(): Promise<DirectSignInProvider | { miss: DirectSignInProviderMiss }> {
    const setting = this.directSignInSetting();
    const provider = setting.enabled ? setting.provider : undefined;
    const engine = this.getDataEngine();
    const ssoProviderIds = this.isSsoWired() && engine
      ? await readSsoProviderIds(withSystemReadContext(engine) as never, provider)
      : [];
    return chooseDirectSignInProvider({
      ...(provider !== undefined ? { provider } : {}),
      oauthProviderIds: [...this.enterpriseOAuthProviderIds()],
      ssoProviderIds,
    });
  }

  /**
   * Is direct sign-in on AND able to start: the setting is on and it resolves
   * to one provider. `/auth/config` serves this as `features.directSignIn`, so
   * the sign-in page navigates only to a door that starts a sign-in.
   */
  public async isDirectSignInUsable(): Promise<boolean> {
    if (!this.directSignInSetting().enabled) return false;
    try {
      return !('miss' in (await this.chooseDirectSignInProvider()));
    } catch {
      return false;
    }
  }

  /**
   * Answer `GET {basePath}/sign-in/direct` (`direct-sign-in.ts`
   * `runDirectSignIn`): `302` to the identity provider through the vendor's
   * own start, returning to a same-origin path only. It mints nothing.
   */
  public startDirectSignIn(request: Request, transport?: { remoteAddress?: string }): Promise<Response> {
    const origin = this.getCanonicalOrigin();
    return runDirectSignIn(request, {
      setting: () => this.directSignInSetting(),
      chooseProvider: () => this.chooseDirectSignInProvider(),
      origin: () => origin,
      consolePageUrl: (path) => this.getConsolePageUrl(path),
      startUrl: (kind) =>
        new URL(`${this.getBasePath()}${kind === 'oauth' ? '/sign-in/social' : '/sign-in/sso'}`, request.url).href,
      // The vendor's own start, so never back through the route table.
      dispatch: (vendorRequest) => this.handleVendorRequest(vendorRequest, transport),
      ...(this.config.logger ? { logger: this.config.logger as never } : {}),
    });
  }

  /**
   * The origins an external-SSO register or update body names, trusted for
   * that provider's discovery fetch and validation only (ADR-0135 D6: a
   * customer IdP registers at runtime without the operator pre-listing it in
   * boot config). `body` is the vendor endpoint's parsed `/sso/register` or
   * `/sso/update-provider` body; the answer is the PUBLIC-ROUTABLE origins of its `issuer` and every explicit
   * `oidcConfig` endpoint. Private / internal / loopback hosts are never
   * trusted this way (better-auth's `isPublicRoutableHost`, the same predicate
   * its own sub-endpoint check uses). A name that looks public is judged by
   * its name here; the host a registration's discovery reads is resolved, and
   * each address judged, before the register door hands this list on
   * (`refuseSsoDiscoveryHostNotPublic`), and every read is judged again when
   * it connects (`sso-discovery-egress.ts`). Best-effort: anything unreadable
   * yields `[]`.
   *
   * ⛔ Never an accepted `Origin`: the request's own origin check reads the
   * deployment's configured trusted origins alone. This list reaches two
   * server-side checks of that provider only: the vendor's register endpoint
   * (the global before-hook hands it to that endpoint's context, after the
   * origin check has run) and the sign-out capability check's verdict on the
   * provider's logout endpoint, on register and update
   * (`assertSsoSignOutOfIdpSupported`); see
   * `sso-discovery-companion-origins.ts`.
   */
  private async ssoDiscoveryTrustedOrigins(body: unknown): Promise<string[]> {
    try {
      if (!body || typeof body !== 'object') return [];
      const oidc = (body as any).oidcConfig ?? {};
      const candidates = [
        (body as any).issuer,
        oidc.discoveryEndpoint,
        oidc.authorizationEndpoint,
        oidc.tokenEndpoint,
        oidc.jwksEndpoint,
        oidc.userInfoEndpoint,
      ].filter((v): v is string => typeof v === 'string' && v.length > 0);
      if (!candidates.length) return [];
      const { isPublicRoutableHost } = await import('@better-auth/core/utils/host');
      const out: string[] = [];
      for (const c of candidates) {
        try {
          const u = new URL(c);
          if (isPublicRoutableHost(u.hostname) && !out.includes(u.origin)) out.push(u.origin);
        } catch { /* skip malformed URL */ }
      }
      return out;
    } catch {
      return [];
    }
  }

  /**
   * Resolve the acting user (+ their active org) for a before-hook gate,
   * hook-order-independent. Tries the standard cookie session first, then falls
   * back to explicit token resolution (bearer or the session cookie's token
   * part) — the bearer plugin may convert `Authorization: Bearer` to a session
   * AFTER this global before-hook runs. Returns `null` when no valid session
   * can be resolved (→ caller lets `sessionMiddleware` issue the 401).
   *
   * [#25059] By default a session read that FAILED answers `null` too, the
   * same value as no session. `failedReadThrows` tells the two apart for a
   * caller whose fall-through would let writes run uncounted: when no actor
   * was resolved and the explicit token read itself threw, that throw
   * propagates. A request with no credential, a credential the store does not
   * hold, an expired session, a credential that does not parse or one
   * carrying a control character still answers `null`.
   */
  /**
   * [Ruling 6355206139 E2] The reads `narrowDirectoryForExternalCaller` makes,
   * bound to this manager's engine under the system read context. With no
   * engine every caller reads as no member, so nothing is narrowed — the
   * mock-mode status quo.
   */
  private externalDirectoryDoorDeps(): ExternalDirectoryDoorDeps {
    const engine = this.config.dataEngine;
    const sys = engine ? (withSystemReadContext(engine) as any) : undefined;
    const first = async (object: string, where: Record<string, unknown>) => {
      if (!sys) return undefined;
      const rows: any[] = await sys.find(object, { where, limit: 1 });
      return Array.isArray(rows) ? rows[0] : undefined;
    };
    return {
      resolveActor: (ctx) => this.resolveActor(ctx),
      readMemberRole: async (userId, organizationId) =>
        (await first('sys_member', { user_id: userId, organization_id: organizationId }))?.role,
      readUserEmail: async (userId) => (await first('sys_user', { id: userId }))?.email,
      resolveOrganizationSlug: async (slug) => (await first('sys_organization', { slug }))?.id,
      readUserTeamIds: async (userId) => {
        if (!sys) return [];
        const rows: any[] = await sys.find('sys_team_member', { where: { user_id: userId }, fields: ['team_id'], limit: 1000 });
        return (Array.isArray(rows) ? rows : [])
          .map((r) => r?.team_id)
          .filter((id): id is string => typeof id === 'string' && id.length > 0);
      },
      isExternalRole: isExternalMembershipRole,
    };
  }

  /**
   * [#27862] The reads the role-change hooks make to name the set a role change
   * granted, bound to this manager's engine under the system read context. With
   * no engine there is nothing to read, so no answer names a set.
   */
  private roleChangeGrantDeps(): RoleChangeGrantDeps | undefined {
    const engine = this.config.dataEngine;
    return engine ? roleChangeGrantDepsFor(engine, withSystemReadContext(engine) as any) : undefined;
  }

  private resolveActor(
    ctx: any,
    options?: { failedReadThrows?: boolean },
  ): Promise<{ userId: string; activeOrgId?: string; impersonatedBy?: string } | null> {
    // [#25224 cut 1] The body moved to `auth-manager-actor-guards.ts`; it reads no member of this class.
    return resolveActor(ctx, options);
  }

  /**
   * ADR-0068 D2, asked on its own: is `userId` a PLATFORM admin?
   *
   * ⭐ [#10348] This is NOT a judge. It is this manager's engine binding over
   * `hasPlatformAdminStanding` — the one place in the tree that turns a user id
   * into that boolean, in `core/security/resolve-authz-context.ts`, whose header
   * states that every entry point must resolve authorization through it and
   * never re-read `sys_*_permission_set` itself. This file used to do exactly
   * what that forbids, twice: here, and again inside the `customSession`
   * callback. Both copies are gone; both callers land here, and this method
   * performs no derivation of its own. Adding one back is the regression.
   *
   * The three call sites are `/sso/register`'s ADR-0135 D6 before-hook, the
   * `/admin/impersonate-user` oracle (both the caller and the protected-target
   * question), and the `customSession` payload — which is why the payload can
   * no longer report a different answer from the gates.
   *
   * [#10949] What the copies had drifted away from, and what the authority
   * applies: the ADR-0091 validity window on the grant, the ADR-0049 `active`
   * flag on the catalogue row, and a lookup of `admin_full_access` BY ID rather
   * than by name over a page of the catalogue. The first two mean an expired or
   * deactivated grant no longer authorizes anything; the third means an
   * environment with more permission sets than that page held can no longer
   * demote every platform admin at once.
   *
   * Deliberately does NOT admit organization owners/admins — the authority
   * derives the `PLATFORM_ADMIN` rung from the UNSCOPED capability grant alone,
   * so an org owner/admin (and a TENANT_ADMIN-posture principal) is refused.
   * [#10009] That boundary was established when `/sso/register` stopped asking
   * the org question; it is pinned, at both gates, in
   * `platform-admin-standing.consolidation.test.ts`.
   *
   * ⛔ The legacy `user.role === 'admin'` scalar is NOT consulted. ⛔ Nor is any
   * caller-supplied seed: the predicate takes `(engine, userId)` and reads the
   * stored rows, so nothing about a request can supply part of its own verdict.
   *
   * The authority reads with system identity, so the lookups are not themselves
   * RLS-scoped to the acting — possibly non-privileged — user. Fails CLOSED
   * (returns false) on an empty id, a missing engine, or any lookup error: this
   * backs security gates, and an unverifiable actor must never pass.
   */
  private isPlatformAdminUserId(userId: string): Promise<boolean> {
    // [#25224 cut 1] The body moved to `auth-manager-actor-guards.ts` (see `ActorGuardHost`).
    const host: Pick<ActorGuardHost, 'getDataEngine'> = {
      getDataEngine: (...a) => this.getDataEngine(...a),
    };
    return isPlatformAdminUserId.call(host, userId);
  }

  /**
   * ADR-0069 D3 at a vendor-served platform-admin door (SSO-provider
   * registration, update and delete; the `admin` plugin's role-scalar
   * actions): refuse
   * `actor` when the authentication policy holds them, with the refusal the
   * session gate gives, and return otherwise.
   *
   * These doors are better-auth endpoints whose session `customSession` never
   * decorates, so the posture is ASKED, never read off the request: the session
   * gate's own carrier ({@link computeAuthGate} — the first entry of
   * {@link resolveUserAuthGates}, the ONE per-user posture computation) for the
   * organization the actor's session operates in, judged by `judgeHeldSession`
   * (`platform-admin-gate.ts`), which is `judgePlatformAdmin`'s held refusal.
   * No second computation and no second decision. It fails OPEN exactly where
   * that computation does (an unreadable posture holds no one).
   *
   * Thrown as a better-auth `APIError` carrying the judge's ADR-0112 body, so
   * the vendor endpoint answers `403` with the posture's own code and message.
   */
  private assertActorNotHeld(actor: { userId: string; activeOrgId?: string }): Promise<void> {
    // [#25224 cut 1] The body moved to `auth-manager-actor-guards.ts` (see `ActorGuardHost`).
    const host: Pick<ActorGuardHost, 'computeAuthGate'> = {
      computeAuthGate: (...a) => this.computeAuthGate(...a),
    };
    return assertActorNotHeld.call(host, actor);
  }

  /**
   * [#8289] Answer `/organization/remove-member`'s PERMISSION denial with the
   * `403 YOU_ARE_NOT_ALLOWED_TO_*` envelope its siblings use, ahead of the
   * vendor handler that would answer it with the sole-owner invariant's `400`.
   *
   * `remove-member-permission-guard.ts` carries the full reading of the vendor
   * defect and of the two properties that make pre-empting it safe. The shape
   * here follows from them:
   *
   *  - **Silent on the sole-owner path.** A caller removing THEMSELVES while
   *    carrying the creator role is the one reading under which the vendor's
   *    message is true, so the guard returns and lets the vendor answer.
   *  - **FAIL-OPEN on anything unresolvable.** Unlike the `/sso/register` gate,
   *    this is not a security boundary — better-auth still enforces the whole
   *    policy after us, and refuses everything it refused before. The guard only
   *    RESTATES a refusal the vendor is already going to make, so a lookup that
   *    cannot be completed must fall back to today's behaviour (the vendor's own
   *    answer), never to an invented refusal. Failing closed here would turn an
   *    engine hiccup into a 403 on a legitimate owner's removal.
   *  - **The permission half is the vendor's own `hasPermission`**, called with
   *    the same roles map we hand the org plugin, so this never becomes a second
   *    spelling of the authorization question.
   */
  /**
   * [#24948] `/organization/delete` admission: refuse 409 `DELETE_RESTRICTED`,
   * naming every table and its row count, while the organization still owns
   * records (`organization-delete.ts` carries the contract and the exclusion
   * set).
   *
   * Only for a caller the vendor itself admits — a member whose role holds
   * `organization: ['delete']`, asked of the vendor's own `hasPermission`, as
   * {@link assertRemoveMemberPermitted} does — so a caller it refuses gets its
   * refusal, and no count. What the vendor itself answers falls through to it:
   * no session, no organization id, no membership, no permission, no
   * organization row. A READ this decides on that fails does not fall
   * through [#25059], the session read included (`resolveActor` with
   * `failedReadThrows`): the vendor's own reads could then succeed and its writes
   * run with nothing counted, so it refuses here with 503
   * `SERVICE_UNAVAILABLE` ({@link organizationDeleteReadFaultBody}), and so
   * does a failure deciding whether the target is the Default Organization.
   * The COUNT does not fall through either: it is the guard, and a guard that
   * could not be evaluated must not pass, so its failure propagates. The
   * Default Organization is asked the last-administrator guard's question
   * first (a 403), then its own record count (the same 409), both here, before
   * the first write.
   *
   * Last, a delete all of that admits is asked the host's own check
   * ({@link AuthManagerOptions.organizationDeleteGate}, read per call), with
   * the parsed organization id and the caller: its refusal is answered
   * unchanged, and a check that throws or answers anything else refuses with
   * 503 (`organizationDeleteGateAnswer` in `auth-manager-actor-guards.ts`).
   */
  private assertOrganizationDeletable(ctx: any): Promise<void> {
    // [#25224 cut 1] The body moved to `auth-manager-actor-guards.ts` (see `ActorGuardHost`).
    const readOrgRolesMap = () => this.orgRolesMap;
    const readOrganizationDeleteStandingJudge = () => this.organizationDeleteStandingJudge;
    const readOrganizationDeleteGate = () => this.config.organizationDeleteGate;
    const host: Pick<ActorGuardHost, 'getAudience' | 'getDataEngine' | 'orgRolesMap' | 'organizationDeleteGate' | 'organizationDeleteStandingJudge' | 'resolveActor'> = {
      getAudience: (...a) => this.getAudience(...a),
      getDataEngine: (...a) => this.getDataEngine(...a),
      get orgRolesMap() { return readOrgRolesMap(); },
      get organizationDeleteGate() { return readOrganizationDeleteGate(); },
      get organizationDeleteStandingJudge() { return readOrganizationDeleteStandingJudge(); },
      resolveActor: (...a) => this.resolveActor(...a),
    };
    return assertOrganizationDeletable.call(host, ctx);
  }

  /**
   * [#30300] `/sso/delete-provider` admission: refuse the delete that would
   * remove the last way to sign in, before the vendor deletes anything
   * ({@link ssoProviderDeleteFloor} decides; `409 DELETE_RESTRICTED`, or `503
   * SERVICE_UNAVAILABLE` when the provider list cannot be read). Asked only of
   * an authenticated caller with a `providerId`: what the vendor itself answers
   * (no session, a malformed body) falls through to it. The refusal states a
   * deployment-wide fact `/auth/config` already publishes (email and password
   * off, what else signs anyone in), so it is not held back for a caller the
   * vendor would refuse as not the provider's owner.
   *
   * [#32085] A delete the floor admits is then counted before the vendor's
   * first write (`sso-provider-lifecycle.ts` `stageSsoProviderDeleteImpact`):
   * the users it unlinks and, of those,
   * users with no other sign-in method linked; the group mappings and
   * projected grants it leaves behind. {@link settleSsoProviderDelete} removes those and
   * names the counts in the answer. A count that cannot be read refuses the
   * delete `503 SERVICE_UNAVAILABLE`, because an unlink cannot be taken back.
   */
  private async assertSsoProviderDeletable(ctx: any): Promise<void> {
    const providerId = typeof ctx?.body?.providerId === 'string' ? ctx.body.providerId : '';
    if (!providerId) return;
    const actor = await this.resolveActor(ctx);
    if (!actor?.userId) return;
    const { APIError } = await import('better-auth/api');
    const judge = this.ssoProviderDeleteFloor;
    if (judge) {
      const header = acceptLanguageHeader(ctx);
      const refusal = await judge(providerId, header ? preferredLocaleFromHeader(header) : undefined);
      if (refusal) {
        throw new APIError(refusal.status, {
          code: refusal.code,
          message: refusal.message,
          lastSignInMethod: refusal.lastSignInMethod,
        });
      }
    }
    const unreadable = await stageSsoProviderDeleteImpact(ctx, this.getDataEngine(), providerId, unlinkedSignInWays(this));
    if (unreadable) throw new APIError(unreadable.status, { code: unreadable.code, message: unreadable.message });
  }

  /**
   * [#32085] The after-hook half of {@link assertSsoProviderDeletable}: once
   * the vendor answered a delete `success`, remove the provider's group
   * mappings and the grants they projected, and name what the delete removed
   * in the answer (`sso-provider-lifecycle.ts` `settleSsoProviderDelete`).
   * Every other path, and a refused delete, is left untouched.
   */
  private async settleSsoProviderDelete(ctx: any): Promise<void> {
    if (ctx?.path !== SSO_PROVIDER_DELETE_PATH) return;
    await settleDeletedSsoProvider(ctx, this.getDataEngine(), unlinkedSignInWays(this), (message) => {
      const sink = this.config.logger as { error?: (msg: string) => void } | undefined;
      if (typeof sink?.error === 'function') sink.error(message);
      else console.error(message);
    });
  }

  /**
   * [#32085] One email domain, one provider: refuse `/sso/register`, and a
   * domain edit on `/sso/update-provider`, onto a domain another provider
   * already serves (`409 RESOURCE_CONFLICT`, `field: 'domain'`), before the
   * vendor writes. Sign-in routes an address to a provider by its domain, so
   * the second provider would not be reached by address
   * (`sso-provider-lifecycle.ts` `findSsoDomainClaim`): the same entry, or a
   * subdomain and its parent where the subdomain's provider does not hold it
   * as its whole domain, each entry compared as one ASCII spelling.
   *
   * Asked only of an authenticated caller whose body carries a domain: what
   * the vendor itself answers (no session, a malformed body) falls through to
   * it, and nothing of the domain is parsed for a caller without a session.
   * A value longer than a provider row holds, or with an entry longer than a
   * host name, is refused `400 VALIDATION_FAILED` on `domain` before it is
   * parsed (`ssoDomainTooLong`); [#32960] then so is a value holding an entry
   * that is not written as a bare host name (`ssoDomainEntryNotBare`), which
   * would be stored and prove nothing at sign-in.
   *
   * The holding provider is named to a platform administrator, who may read
   * every provider; any other caller (an organization administrator on
   * `/sso/update-provider`) is told only that a domain its request names, or
   * a subdomain of it, is served, which `/sign-in/sso` already answers anyone
   * for a name they supply: never the row, nor the subdomain another
   * provider lists. A provider-table read that fails
   * refuses `503`: a guard that could not be evaluated does not pass.
   */
  private async assertSsoProviderDomainFree(ctx: any): Promise<void> {
    const path = ctx?.path;
    if (path !== SSO_PROVIDER_REGISTER_PATH && path !== SSO_PROVIDER_UPDATE_PATH) return;
    const requested: unknown = ctx?.body?.domain;
    if (typeof requested !== 'string' || !requested.trim()) return;
    const engine = this.getDataEngine();
    if (!engine) return;
    const actor = await this.resolveActor(ctx);
    if (!actor?.userId) return;
    const { APIError } = await import('better-auth/api');
    // Lengths before any parse: the value is request-controlled.
    const tooLong = ssoDomainTooLong(requested);
    if (tooLong) {
      throw new APIError(tooLong.status, { code: tooLong.code, message: tooLong.message, field: tooLong.field, fields: tooLong.fields });
    }
    // [#32960] Then the shape: every entry a bare host name, as the rules that
    // judge an address against the list read it (`sso-account-at-proven-domain.ts`).
    const notBare = ssoDomainEntryNotBare(requested);
    if (notBare) {
      throw new APIError(notBare.status, { code: notBare.code, message: notBare.message, field: notBare.field, fields: notBare.fields });
    }
    const domains = providerDomains(requested);
    if (domains.length === 0) return;
    const providerId = typeof ctx?.body?.providerId === 'string' ? ctx.body.providerId : '';
    let claim;
    try {
      claim = await findSsoDomainClaim(engine, requested, path === SSO_PROVIDER_UPDATE_PATH ? providerId : undefined);
    } catch {
      throw new APIError('SERVICE_UNAVAILABLE', {
        code: 'SERVICE_UNAVAILABLE',
        message: `The SSO providers could not be read to check that no other provider serves '${domains.join(', ')}'; nothing was saved. Try again.`,
      });
    }
    if (!claim) return;
    const nameHolder = path === SSO_PROVIDER_REGISTER_PATH || (await this.isPlatformAdminUserId(actor.userId));
    const refusal = ssoDomainClaimedRefusal(claim, nameHolder);
    throw new APIError(refusal.status, {
      code: refusal.code,
      message: refusal.message,
      field: refusal.field,
      ...(refusal.heldBy ? { heldBy: refusal.heldBy } : {}),
    });
  }

  private assertRemoveMemberPermitted(ctx: any): Promise<void> {
    // [#25224 cut 1] The body moved to `auth-manager-actor-guards.ts` (see `ActorGuardHost`).
    const readOrgRolesMap = () => this.orgRolesMap;
    const host: Pick<ActorGuardHost, 'getDataEngine' | 'orgRolesMap' | 'resolveActor'> = {
      getDataEngine: (...a) => this.getDataEngine(...a),
      get orgRolesMap() { return readOrgRolesMap(); },
      resolveActor: (...a) => this.resolveActor(...a),
    };
    return assertRemoveMemberPermitted.call(host, ctx);
  }

  /**
   * [#9714] `/revoke-session` admission gate — refuse (404, standard
   * `RESOURCE_NOT_FOUND`) when the supplied token identifies no session
   * belonging to the caller, instead of letting the vendor's unconditional
   * success line answer `{ status: true }` over a skipped delete.
   *
   * The predicate is the vendor's own (`findSession(token)?.session.userId ===
   * <caller>`), asked through the same `internalAdapter.findSession` the
   * handler calls — never a second spelling of it. Everything the guard cannot
   * decide falls through to the vendor: unauthenticated callers (its session
   * middleware answers 401), a non-string token (its zod body schema answers
   * 400), an adapter read failure (never convert "could not look" into "does
   * not exist"). Zero-match and foreign-token answers are byte-identical — no
   * existence oracle. Full reading: `revoke-session-match-guard.ts`.
   */
  private assertRevokeSessionIdentifiesRecord(ctx: any): Promise<void> {
    // [#25224 cut 1] The body moved to `auth-manager-actor-guards.ts` (see `ActorGuardHost`).
    const host: Pick<ActorGuardHost, 'resolveActor'> = {
      resolveActor: (...a) => this.resolveActor(...a),
    };
    return assertRevokeSessionIdentifiesRecord.call(host, ctx);
  }

  /**
   * [#10069] `/admin/revoke-user-session` admission gate — refuse (404,
   * standard `RESOURCE_NOT_FOUND`) when the supplied token identifies no
   * session at all, instead of letting the vendor's unconditional success
   * line answer `{ success: true }` over a delete that dispatched nothing.
   *
   * NOT the #9714 predicate: this route has no ownership dimension — the
   * caller is an admin acting on arbitrary users, so the question is only
   * "does any session carry this token". And it is asked strictly AFTER the
   * vendor's own permission question ({@link adminMayRevokeUserSessions},
   * the vendor's `hasPermission` with the LIVE mounted-plugin options), so
   * every caller the vendor would refuse falls through to the vendor's own
   * 401/403 and never learns whether the token exists. Everything else the
   * guard cannot decide falls through too: a non-string token (the vendor's
   * zod body schema answers 400), an adapter read failure (never convert
   * "could not look" into "does not exist"). Full reading:
   * `admin-revoke-user-session-match-guard.ts`.
   */
  private assertAdminRevokeUserSessionIdentifiesRecord(ctx: any): Promise<void> {
    // [#25224 cut 1] The body moved to `auth-manager-actor-guards.ts` (see `ActorGuardHost`).
    // It asks `resolveActor` for a caller signed in by bearer alone.
    const host: Pick<ActorGuardHost, 'resolveActor'> = {
      resolveActor: (...a) => this.resolveActor(...a),
    };
    return assertAdminRevokeUserSessionIdentifiesRecord.call(host, ctx);
  }

  /**
   * [#3697] The issuer's own better-auth membership role in `orgId` — the
   * input to the invitation role cap.
   *
   * `beforeCreateInvitation` receives `inviter` as the *session user*, not the
   * member row (better-auth's `crud-invites.mjs` passes `session.user`), so
   * the role has to be read back. Read through `withSystemReadContext`: an
   * org-scoped RLS read performed as a non-privileged delegate could return
   * nothing and silently grade them as unresolved.
   *
   * Returns `null` when the role is not established — missing keys, no
   * engine, or a read that answered with no usable membership row. That
   * grades BELOW a plain member, so the cap refuses anything above a `member`
   * invitation with `INVITE_ISSUER_UNVERIFIED`: this backs a security gate,
   * and an issuer it cannot check confers nothing — "no engine to read" is
   * "cannot check", never "the cap does not apply".
   *
   * [#23945] A read that THROWS is not one of those answers: it throws
   * `503 SERVICE_UNAVAILABLE` ({@link invitationRoleCapReadFaultApiError}), so
   * an outage is never reported as a verdict about the issuer. Still no
   * invitation is created.
   *
   * Multiple membership rows (legacy duplicates) are joined so the highest
   * grade among them wins — the cap must judge the authority they actually
   * hold, not whichever row came back first.
   */
  private resolveMembershipRole(
    userId: unknown,
    orgId: unknown,
  ): Promise<string | null> {
    // [#25224 cut 1] The body moved to `auth-manager-actor-guards.ts` (see `ActorGuardHost`).
    const host: Pick<ActorGuardHost, 'getDataEngine'> = {
      getDataEngine: (...a) => this.getDataEngine(...a),
    };
    return resolveMembershipRole.call(host, userId, orgId);
  }

  /**
   * Compose the framework's identity-source stamp (`account.create.after`)
   * and the default active-org stamp (`session.create.before`) with any
   * host-supplied `databaseHooks`, preserving ALL. The cloud passes
   * `user.create.after` (personal-org provisioning) + `session.create.before`
   * (active-org) — its session hook chains FIRST and this default only fills
   * the field when still unset, so the host keeps precedence. If a host ever
   * adds its own `account.create.after` we chain it after the stamp rather
   * than silently dropping one.
   */
  private composeDatabaseHooks(
    host?: BetterAuthOptions['databaseHooks'],
  ): BetterAuthOptions['databaseHooks'] {
    // [#25224 cut 4] The body moved to `auth-manager-database-hooks.ts` (see `DatabaseHooksHost`).
    const readConfig = () => this.config;
    const readIdpLocale = () => this.idpLocale;
    const hookHost: Pick<DatabaseHooksHost, 'audienceLogError' | 'config' | 'idpLocale' | 'enforceConcurrentCap' | 'isAdminPluginMounted' | 'isCreatedInThisRequest' | 'judgeSessionScoping' | 'judgeSessionSwitch' | 'linkingContext' | 'resolveUserAuthGates' | 'settleMembership' | 'settleSelfRegistrationGrant' | 'stampIdentitySource' | 'takeOwnerVerifiedStamp'> = {
      audienceLogError: (...a) => this.audienceLogError(...a),
      get config() { return readConfig(); },
      get idpLocale() { return readIdpLocale(); },
      isCreatedInThisRequest: (...a) => this.isCreatedInThisRequest(...a),
      isAdminPluginMounted: () => this.isAdminPluginMounted(),
      enforceConcurrentCap: (...a) => this.enforceConcurrentCap(...a),
      judgeSessionScoping: (...a) => this.judgeSessionScoping(...a),
      judgeSessionSwitch: (...a) => this.judgeSessionSwitch(...a),
      linkingContext: (...a) => this.linkingContext(...a),
      resolveUserAuthGates: (...a) => this.resolveUserAuthGates(...a),
      settleMembership: (...a) => this.settleMembership(...a),
      settleSelfRegistrationGrant: (...a) => this.settleSelfRegistrationGrant(...a),
      stampIdentitySource: (...a) => this.stampIdentitySource(...a),
      takeOwnerVerifiedStamp: (...a) => this.takeOwnerVerifiedStamp(...a),
    };
    return composeDatabaseHooks.call(hookHost, host);
  }

  /**
   * [#12981] One durability-degradation line for an identity write this manager
   * asked for and did NOT get.
   *
   * ## Why every call site below needs this and not a comment
   *
   * The eight seams that call this were a bare `catch` carrying only a
   * "best-effort" comment. That rationale is sound about CONTROL FLOW — a
   * counter write must never turn a valid sign-in into a 500 — and it is the
   * durability class exactly as
   * AGENTS.md → "Degradation log levels" defines it: the write was refused, the
   * request answered 200, and NOTHING downstream looks wrong. The lockout
   * counter simply stops counting; the password-history ring simply stops
   * growing. "Best-effort" is a statement about whether to THROW. It was being
   * read as a statement about whether to REPORT, and those are different
   * decisions.
   *
   * ## The level is `warn`, and that is deliberately NOT this batch's call
   *
   * AGENTS.md rules a lost write is an `error`. `AuthManagerOptions.logger`
   * (this file, ~line 671) declares `{ info?; warn }` and NO `error`, and it is
   * re-exported from the package `index.ts`, so adding `error?` is a
   * published-shape change. #12981's ruling routes that LEVEL question to
   * the published-sink ruling (commit e238c79f0) and tells this batch to fix the
   * SILENCE only — the same split batches 1 and 2 landed for `plugin-security`'s
   * two exported sinks. `warn` is the guaranteed channel here and the lowest
   * level a reader still reads as a failure, so nothing is lost but loudness.
   *
   * ⛔ Call `warn` through the PROPERTY, never through an extracted reference —
   * `@objectstack/core`'s `ObjectLogger` is class-based and its `warn` reaches
   * for `this.write`, so a detached call throws. The hazard and its measured
   * cost are written up on {@link audienceLogError}; this helper is the same
   * discipline for the durability channel.
   */
  private logDurabilityDegradation(
    message: string,
    error: unknown,
    meta?: Record<string, unknown>,
  ): void {
    this.config.logger?.warn(message, {
      ...meta,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  /**
   * Maintain `sys_user.source` (cloud ADR-0024 D4 provenance) as accounts are linked.
   * Drives the managed-vs-native user-mgmt gating: a managed (`idp-provisioned`)
   * user holds no local credential, so the password / identity-edit actions
   * hide for them — preventing a managed user from self-minting a local
   * password that would bypass enforced SSO.
   *
   * Two cases, both break-glass safe and idempotent (only writes on a real
   * change, so trackHistory stays quiet):
   *
   *  • A **federated** account (any non-`credential` provider — the cloud-as-IdP
   *    `objectstack-cloud` provider OR a customer's own OIDC/SAML IdP) is
   *    linked AND the user holds NO local credential → mark `idp-provisioned`.
   *    A user who already has a `credential` account (an env-native user who
   *    linked SSO) is left `env-native` — they keep a usable password.
   *
   *  • A **credential** account is created (local signup, or the break-glass
   *    owner's password set via set-initial-password — which can land AFTER the
   *    first SSO link) → ensure `env-native`. This flips a previously-stamped
   *    owner back, so the break-glass admin never loses self-service password
   *    management.
   *
   * Best-effort: any failure leaves the prior value (the gate fails open — a
   * managed user might transiently show a password action that simply errors —
   * never a hard login failure).
   */
  private stampIdentitySource(account: any, _ctx?: unknown): Promise<void> {
    // [#25224 cut 4] The body moved to `auth-manager-database-hooks.ts` (see `DatabaseHooksHost`).
    const host: Pick<DatabaseHooksHost, 'getDataEngine' | 'logDurabilityDegradation'> = {
      getDataEngine: (...a) => this.getDataEngine(...a),
      logDurabilityDegradation: (...a) => this.logDurabilityDegradation(...a),
    };
    return stampIdentitySource.call(host, account, _ctx);
  }

  /**
   * ADR-0069 D1 — reject a password that doesn't meet the configured character-
   * class complexity. No-op when `passwordRequireComplexity` is off. Counts the
   * four classes (upper / lower / digit / symbol) present and throws
   * `PASSWORD_POLICY_VIOLATION` when fewer than `passwordMinClasses` are used.
   */
  private assertPasswordComplexity(password: string): Promise<void> {
    // [#25224 cut 3] The body moved to `auth-manager-password-session-policy.ts` (see `PasswordSessionPolicyHost`).
    const readConfig = () => this.config;
    const host: Pick<PasswordSessionPolicyHost, 'config'> = {
      get config() { return readConfig(); },
    };
    return assertPasswordComplexity.call(host, password);
  }

  /**
   * #2766 V1 — public seam for the admin user-management routes, which accept
   * admin-supplied passwords outside the better-auth endpoint hooks that
   * normally run assertPasswordComplexity.
   */
  public async checkPasswordComplexity(password: string): Promise<void> {
    return this.assertPasswordComplexity(password);
  }

  /**
   * ADR-0069 — is any authentication-policy gate enabled? Cheap, synchronous;
   * lets the transport seams skip session lookups entirely when off (the
   * default), keeping the gate zero-overhead until an admin opts in.
   */
  public isAuthGateActive(): boolean {
    // Per-org MFA (no global flag) can still activate the gate — keep the cheap
    // sync check honest by consulting a lazily-refreshed cache. Same for
    // admin-issued must-change-password flags (#2766 V1).
    this.refreshOrgMfaCacheIfStale();
    this.refreshMustChangeCacheIfStale();
    return (
      Math.floor(Number(this.config.passwordExpiryDays) || 0) > 0 ||
      (this.config.mfaRequirement ?? 'off') !== 'off' ||
      this._orgMfaCache.value ||
      this._mustChangeCache.value
    );
  }

  /**
   * #2766 V1.5 — is the phoneNumber plugin wired? Mirrors `enabled.phoneNumber`
   * in buildPluginList() / `features.phoneNumber` in getPublicConfig().
   */
  public isPhoneNumberEnabled(): boolean {
    return ((this.config.plugins ?? {}) as any).phoneNumber === true;
  }

  /** Is the emailed sign-in link mounted? The answer `buildPluginList()` mounts it by. */
  public isMagicLinkEnabled(): boolean {
    return this.config.plugins?.magicLink === true;
  }

  /**
   * @internal Package-internal: read by the MFA gate and by the organization
   * MFA enrollment guard `AuthPlugin` registers; not a supported entry point.
   *
   * [#30201] Can a user enroll a second factor on this deployment right now —
   * is the twoFactor plugin wired? {@link resolveTwoFactorEnabled} over the
   * live config, the one answer `buildPluginList()` and `features.twoFactor`
   * give too. Read per call, so a settings pass that turns the plugin on is
   * seen at once.
   */
  public isTwoFactorEnabled(): boolean {
    return resolveTwoFactorEnabled(this.config.plugins);
  }

  /**
   * @internal Package-internal: read by the organization MFA enrollment guard
   * `AuthPlugin` registers; not a supported entry point.
   *
   * [#30411] The MFA grace period in force, in whole days — the
   * `auth.mfa_grace_period_days` setting as the settings pass applied it,
   * {@link resolveMfaGracePeriodDays} over the live config, the same answer
   * the MFA gate's clock reads. Read per call, so a settings change is seen at
   * once.
   */
  public getMfaGracePeriodDays(): number {
    return resolveMfaGracePeriodDays(this.config);
  }

  /**
   * [#30201] Called by the MFA gate when a user is under an MFA requirement
   * (the deployment's `mfaRequirement` or their organization's `access_policy.mfa_required`) that it
   * does not enforce, because the twoFactor plugin is off and the user has no
   * way to enroll. A functional degradation (AGENTS.md, degradation log
   * levels): the requirement is visibly not in force, nothing stored is lost.
   * Said once per manager, with the remedy.
   */
  private noteMfaRequirementWithoutEnrollment(): void {
    if (this._mfaWithoutEnrollmentNoted) return;
    this._mfaWithoutEnrollmentNoted = true;
    this.config.logger?.warn(
      '[auth] multi-factor authentication is required (the auth.mfa_required setting, or an organization\'s ' +
        'access_policy.mfa_required) but is NOT enforced: the two-factor feature is off, so nobody can enroll an authenticator ' +
        'app, and holding them would lock every affected member out, the owner included. Remedy: set ' +
        'OS_AUTH_TWO_FACTOR=true; or, unless OS_AUTH_TWO_FACTOR is set to false (it overrides the settings), turn ' +
        'on the auth.mfa_required setting, which turns two-factor on with the requirement; or set the organization\'s ' +
        'access_policy.mfa_required back to off.',
    );
  }

  /**
   * #2766 V2 — is an email transport wired? The identity import endpoint
   * rejects the invite password policy up front when it isn't, instead of
   * creating N accounts whose invitation emails all silently fail.
   */
  public isEmailServiceAvailable(): boolean {
    return !!this.getEmailService();
  }

  /**
   * #2780 — is an SMS service wired? Gate for the import SMS-invite variant
   * (mirrors {@link isEmailServiceAvailable} for the invite policy).
   */
  public isSmsServiceAvailable(): boolean {
    return !!this.getSmsService();
  }

  /**
   * #2780 — can a phone OTP actually reach a handset? True when an SMS
   * service is wired AND it is either backed by a real provider or we are
   * outside production (the dev LogSmsTransport prints the message, so local
   * OTP flows stay testable end-to-end). In production an unconfigured
   * log-only service keeps OTP OFF — advertising it would strand every user
   * at a code that never arrives.
   */
  public isPhoneOtpDeliverable(): boolean {
    const sms = this.getSmsService();
    if (!sms) return false;
    if (typeof sms.isConfigured !== 'function' || sms.isConfigured()) return true;
    return (globalThis as any)?.process?.env?.NODE_ENV !== 'production';
  }

  /**
   * #2766 V1 — flip the "someone must change their password" cache on this
   * node the moment an admin issues a flag, so the gate is enforced on the
   * flagged user's very next request instead of after the cache TTL. Called by
   * the admin create-user / set-user-password routes.
   */
  public noteMustChangePasswordIssued(): void {
    this._mustChangeCache = { value: true, at: Date.now() };
  }

  /**
   * #2766 V1 — refresh the "any user has must_change_password" cache in the
   * background when stale (60s TTL). Mirrors refreshOrgMfaCacheIfStale: the
   * flag clears itself once no flagged users remain, returning the gate to
   * zero overhead.
   */
  private refreshMustChangeCacheIfStale(): void {
    // [#25224 cut 3] The body moved to `auth-manager-password-session-policy.ts` (see `PasswordSessionPolicyHost`).
    const readMustChangeCache = () => this._mustChangeCache;
    const writeMustChangeCache = (v: AuthManager['_mustChangeCache']) => { this._mustChangeCache = v; };
    const readMustChangeRefreshing = () => this._mustChangeRefreshing;
    const writeMustChangeRefreshing = (v: AuthManager['_mustChangeRefreshing']) => { this._mustChangeRefreshing = v; };
    const host: Pick<PasswordSessionPolicyHost, '_mustChangeCache' | '_mustChangeRefreshing' | 'getDataEngine'> = {
      get _mustChangeCache() { return readMustChangeCache(); },
      set _mustChangeCache(v) { writeMustChangeCache(v); },
      get _mustChangeRefreshing() { return readMustChangeRefreshing(); },
      set _mustChangeRefreshing(v) { writeMustChangeRefreshing(v); },
      getDataEngine: (...a) => this.getDataEngine(...a),
    };
    return refreshMustChangeCacheIfStale.call(host);
  }

  /**
   * ADR-0069 — refresh the "any org requires MFA" cache in the background when
   * stale (60s TTL). Fire-and-forget: a brand-new per-org requirement activates
   * the gate on the next request, never blocking this one. No-op when global MFA
   * is already on (the gate is active regardless).
   */
  private refreshOrgMfaCacheIfStale(): void {
    // [#25224 cut 3] The body moved to `auth-manager-password-session-policy.ts` (see `PasswordSessionPolicyHost`).
    const readOrgMfaCache = () => this._orgMfaCache;
    const writeOrgMfaCache = (v: AuthManager['_orgMfaCache']) => { this._orgMfaCache = v; };
    const readOrgMfaRefreshing = () => this._orgMfaRefreshing;
    const writeOrgMfaRefreshing = (v: AuthManager['_orgMfaRefreshing']) => { this._orgMfaRefreshing = v; };
    const readConfig = () => this.config;
    const host: Pick<PasswordSessionPolicyHost, '_orgMfaCache' | '_orgMfaRefreshing' | 'anyOrganizationRequiresMfa' | 'config'> = {
      get _orgMfaCache() { return readOrgMfaCache(); },
      set _orgMfaCache(v) { writeOrgMfaCache(v); },
      get _orgMfaRefreshing() { return readOrgMfaRefreshing(); },
      set _orgMfaRefreshing(v) { writeOrgMfaRefreshing(v); },
      anyOrganizationRequiresMfa: (...a) => this.anyOrganizationRequiresMfa(...a),
      get config() { return readConfig(); },
    };
    return refreshOrgMfaCacheIfStale.call(host);
  }

  /**
   * ADR-0069 — the auth-policy gate posture for a SESSION: the first, most
   * urgent posture {@link resolveUserAuthGates} reports for its user in its
   * active organization that holds this session, else undefined.
   *
   * What a posture holds is its declared scope (`AUTH_GATE_SCOPES`, #23287,
   * ruling C′ item 1): `account` holds every credential of the user,
   * `credential` holds the password sign-in alone. Which postures hold a
   * session therefore depends on what the session is:
   *
   *  - a session the user signed in to themselves is held by every scope: it
   *    IS the password sign-in a `credential` posture holds;
   *  - an IMPERSONATION session (`options.impersonation`, read off
   *    `session.impersonatedBy`) is not the user's password sign-in. It is
   *    minted from the administrator's own session, which passed its own
   *    posture check at the impersonation door. So only an `account`-scope
   *    posture holds it: the first one the list reports, wherever it sits
   *    (`accountScopeAuthGate`, the reading the API-key admission seam gives
   *    a key, the other credential that is not the password sign-in). A target
   *    held by both the forced reset and enforced MFA answers `MFA_REQUIRED`
   *    on it, never nothing (#24762, ruling 6288774214 items 1 and 2).
   *
   * The other callers ask for a user's own session (`options` omitted), so
   * their answer is the list's first entry, as it always was.
   */
  private async computeAuthGate(
    userId: string,
    activeOrgId: string | undefined,
    _twoFactorEnabledHint: boolean,
    options: { impersonation?: boolean } = {},
  ): Promise<AuthGate | undefined> {
    const gates = await this.resolveUserAuthGates(userId, { organizationId: activeOrgId });
    if (options.impersonation === true) return accountScopeAuthGate(gates) ?? undefined;
    return gates[0];
  }

  /**
   * [ADR-0069 · #23287, ruling C′ item 3] Every authentication-policy posture
   * `userId` holds right now, most urgent first; `[]` when no policy holds
   * them. The ONE per-user posture computation (`IAuthService.resolveUserAuthGates`):
   *
   *  - the session gate takes its first entry, and on an impersonation session
   *    its first `account`-scope entry ({@link computeAuthGate}, onto
   *    `user.authGate` in `customSession`);
   *  - the API-key admission seam (`resolveApiKeyAdmission`, `@objectstack/core`)
   *    asks it for a key's owner and holds the key on an `account`-scope entry
   *    (`AUTH_GATE_SCOPES`);
   *  - keyed by user id, so a caller outside both seams can ask it too.
   *
   * `organizationId` is the organization the credential operates in: an
   * organization may require MFA above the global floor.
   *
   * Order, most urgent first: the administrator's forced reset, then natural
   * password expiry, then enforced MFA. The user's own session shows the
   * first; a key, and an impersonation session, are held only by an
   * `account`-scope entry, wherever it sits in the list — a user whose
   * password expired AND who owes MFA enrolment holds their keys on the MFA
   * entry even though their session shows the expiry.
   *
   * No-op (no read) when no gate feature is enabled. Fails OPEN on any lookup
   * error, answering `[]` — a transient hiccup must never lock a compliant user
   * out, through either credential.
   */
  /**
   * [#23367, ruling A] The API-key lifecycle policy in force
   * (`IAuthService.resolveApiKeyLifecyclePolicy`), every number defaulted to
   * the ruling's: 90-day default expiry, one-year ceiling, 90-day inactivity.
   * Read by the signing door (`POST /keys`) and the key-admission seam
   * (`resolveApiKeyAdmission`) alike, so the two can never disagree.
   */
  public resolveApiKeyLifecyclePolicy(): ApiKeyLifecyclePolicy {
    const days = (value: unknown, fallback: number, min: number): number => {
      const n = Math.floor(Number(value));
      return Number.isFinite(n) && n >= min ? n : fallback;
    };
    const startedAt = typeof this.config.apiKeyPolicyStartedAt === 'string'
      && !Number.isNaN(Date.parse(this.config.apiKeyPolicyStartedAt))
      ? this.config.apiKeyPolicyStartedAt
      : undefined;
    const maxExpiryDays = days(this.config.apiKeyMaxExpiryDays, API_KEY_MAX_EXPIRY_DAYS, 1);
    return {
      // The ceiling rules the default too: a default longer than the ceiling
      // would mint the very key the ceiling refuses to sign.
      defaultExpiryDays: Math.min(maxExpiryDays, days(this.config.apiKeyDefaultExpiryDays, API_KEY_DEFAULT_EXPIRY_DAYS, 1)),
      maxExpiryDays,
      inactivityDays: days(this.config.apiKeyInactivityDays, API_KEY_INACTIVITY_DAYS, 0),
      ...(startedAt ? { startedAt } : {}),
    };
  }

  /**
   * [#23772] `IAuthService.mintPrincipalSession`: a short-lived session for
   * the requesting user's own principal, in-process only (no route reaches
   * it). Human principals only, refused before anything is minted; at most
   * `PRINCIPAL_SESSION_MAX_TTL_SECONDS`; never renewed by a read on either
   * lane (the `session.update.before` guard in `composeDatabaseHooks`); ended
   * by the returned `revoke`. `principal-session-mint.ts` owns all of it.
   */
  public async mintPrincipalSession(
    context: ExecutionContext,
    options?: PrincipalSessionMintOptions,
  ): Promise<PrincipalSession> {
    return mintPrincipalSession(
      {
        authContext: async () => (await this.getAuthContext()) as PrincipalSessionAuthContext,
        resolveUserAuthGates: (userId, opts) => this.resolveUserAuthGates(userId, opts),
      },
      context,
      options,
    );
  }

  public resolveUserAuthGates(
    userId: string,
    options: { organizationId?: string } = {},
  ): Promise<AuthGate[]> {
    // [#25224 cut 3] The body moved to `auth-manager-password-session-policy.ts` (see `PasswordSessionPolicyHost`).
    const readMustChangeCache = () => this._mustChangeCache;
    const readOrgMfaCache = () => this._orgMfaCache;
    const readConfig = () => this.config;
    const host: Pick<PasswordSessionPolicyHost, '_mustChangeCache' | '_orgMfaCache' | 'config' | 'getDataEngine' | 'getOrganizationAccessPolicy' | 'isOrganizationAdministrator' | 'isTwoFactorEnabled' | 'noteMfaRequirementWithoutEnrollment' | 'refreshMustChangeCacheIfStale' | 'refreshOrgMfaCacheIfStale'> = {
      get _mustChangeCache() { return readMustChangeCache(); },
      get _orgMfaCache() { return readOrgMfaCache(); },
      get config() { return readConfig(); },
      getDataEngine: (...a) => this.getDataEngine(...a),
      getOrganizationAccessPolicy: (...a) => this.getOrganizationAccessPolicy(...a),
      isOrganizationAdministrator: (...a) => this.isOrganizationAdministrator(...a),
      isTwoFactorEnabled: (...a) => this.isTwoFactorEnabled(...a),
      noteMfaRequirementWithoutEnrollment: (...a) => this.noteMfaRequirementWithoutEnrollment(...a),
      refreshMustChangeCacheIfStale: (...a) => this.refreshMustChangeCacheIfStale(...a),
      refreshOrgMfaCacheIfStale: (...a) => this.refreshOrgMfaCacheIfStale(...a),
    };
    return resolveUserAuthGates.call(host, userId, options);
  }

  /**
   * ADR-0069 D1 — stamp `sys_user.password_changed_at = now` after a password is
   * set (sign-up / change / reset). Best-effort; never throws. Written as a Date
   * (never epoch-ms) per ADR-0074.
   */
  private stampPasswordChangedAt(userId: string): Promise<void> {
    // [#25224 cut 3] The body moved to `auth-manager-password-session-policy.ts` (see `PasswordSessionPolicyHost`).
    const host: Pick<PasswordSessionPolicyHost, 'getDataEngine' | 'logDurabilityDegradation'> = {
      getDataEngine: (...a) => this.getDataEngine(...a),
      logDurabilityDegradation: (...a) => this.logDurabilityDegradation(...a),
    };
    return stampPasswordChangedAt.call(host, userId);
  }

  /**
   * ADR-0069 D1 — parse the bounded `previous_password_hashes` JSON column into
   * a string[] of hashes, tolerating null / malformed values.
   */
  private parseHashes(raw: unknown): string[] {
    // [#25224 cut 3] The body moved to `auth-manager-password-session-policy.ts`; it reads no member of this class.
    return parseHashes(raw);
  }

  /**
   * ADR-0069 D1 — resolve the user whose password is being changed. For
   * `/change-password` the caller is authenticated (session); for
   * `/reset-password` the user is carried by the reset token's verification
   * value (the same lookup better-auth's own handler uses).
   *
   * [#8049] `/change-password` goes through {@link resolveActor}, the shared
   * hook-order-independent resolver — NOT a bare `getSessionFromCtx`. That call
   * reads the session COOKIE, and better-auth orders `options.hooks.before`
   * (this hook) ahead of every plugin before-hook, including `bearer()`'s —
   * which is precisely what converts `Authorization: Bearer` into that cookie.
   * So on the bearer lane the cookie does not exist yet and the bare call
   * resolves null, while better-auth's own password write (running after the
   * conversion) succeeds: a 200 with nothing stamped.
   *
   * This is one resolution site on purpose. THREE behaviours hang off the id it
   * returns — the `password_changed_at` / `must_change_password` stamp, ADR-0069
   * D1's password-reuse REJECTION, and the history append — so a lane this
   * cannot see is not merely a lane that stays flagged: it is a lane where a
   * declared security control silently does not run. Resolving the principal
   * correctly here fixes all three at once; a second stamp site would fix the
   * visible one and leave the control transport-dependent.
   */
  private resolvePasswordChangeUserId(ctx: any): Promise<string | undefined> {
    // [#25224 cut 3] The body moved to `auth-manager-password-session-policy.ts` (see `PasswordSessionPolicyHost`).
    const host: Pick<PasswordSessionPolicyHost, 'resolveActor'> = {
      resolveActor: (...a) => this.resolveActor(...a),
    };
    return resolvePasswordChangeUserId.call(host, ctx);
  }

  /**
   * ADR-0069 D1 — throw `PASSWORD_REUSE` when `candidate` matches the user's
   * current password or any hash in the bounded history. Reuses better-auth's
   * native `password.verify` (passed in) rather than re-hashing. Returns the
   * current hash (for the after-hook to append) when the candidate is fresh, or
   * undefined when the feature is off / nothing to compare.
   *
   * While an administrator's forced change (`sys_user.must_change_password`)
   * is outstanding, a candidate matching the CURRENT password is refused with
   * `PASSWORD_REUSE` whatever `passwordHistoryCount` is, the default 0
   * included: completing the change clears the flag, and it must not clear
   * while the user keeps the password the administrator issued.
   * `currentPassword` is the caller's claim of the current password on
   * `/change-password` (`''` when the body carries none). The claim gate sits
   * above BOTH reuse refusals, not only the forced change's: the history
   * ring's `PASSWORD_REUSE` is also given only once the claim verifies against
   * the current hash, so a wrong current password gets the endpoint's own
   * `INVALID_PASSWORD` whatever the new password is. Omitted on a door that
   * carries no claim (`/reset-password`, whose token is the authority). A
   * failed read of the forced-change flag fails open (treated as not set) and
   * is reported through `logDurabilityDegradation`.
   */
  private assertPasswordNotReused(
    userId: string,
    candidate: string,
    verify?: (data: { password: string; hash: string }) => Promise<boolean>,
    currentPassword?: string,
  ): Promise<string | undefined> {
    // [#25224 cut 3] The body moved to `auth-manager-password-session-policy.ts` (see `PasswordSessionPolicyHost`).
    const readConfig = () => this.config;
    const host: Pick<PasswordSessionPolicyHost, 'config' | 'getDataEngine' | 'logDurabilityDegradation' | 'parseHashes'> = {
      get config() { return readConfig(); },
      getDataEngine: (...a) => this.getDataEngine(...a),
      logDurabilityDegradation: (...a) => this.logDurabilityDegradation(...a),
      parseHashes: (...a) => this.parseHashes(...a),
    };
    return assertPasswordNotReused.call(host, userId, candidate, verify, currentPassword);
  }

  /**
   * ADR-0069 D1 — append `oldHash` to the bounded password-history ring after a
   * successful change/reset. Best-effort; never throws.
   */
  private recordPasswordHistory(userId: string, oldHash: string): Promise<void> {
    // [#25224 cut 3] The body moved to `auth-manager-password-session-policy.ts` (see `PasswordSessionPolicyHost`).
    const readConfig = () => this.config;
    const host: Pick<PasswordSessionPolicyHost, 'config' | 'getDataEngine' | 'logDurabilityDegradation' | 'parseHashes'> = {
      get config() { return readConfig(); },
      getDataEngine: (...a) => this.getDataEngine(...a),
      logDurabilityDegradation: (...a) => this.logDurabilityDegradation(...a),
      parseHashes: (...a) => this.parseHashes(...a),
    };
    return recordPasswordHistory.call(host, userId, oldHash);
  }

  /**
   * ADR-0069 D2 — the lock gate of one `/sign-in/email` attempt, run BEFORE
   * better-auth checks the password. No-op when lockout is disabled
   * (`lockoutThreshold <= 0`), no data engine is wired, or the identifier
   * names no account. Fails OPEN on a read or write error (an infra hiccup
   * must never block every login), and reports the attempt it could not count.
   *
   * It stamps the attempt as a failure first — `failed_login_count` up by one
   * in a compare-and-set write, and `locked_until = now +
   * lockoutDurationMinutes` in that same write when the count reaches the
   * threshold — so attempts that arrive together are each counted against the
   * one lock and cannot all reach the credential check before it lands. The
   * stamp is settled once the check answers ({@link settleSignInAttempt}).
   *
   * While the account's lock holds, the attempt is refused whatever the
   * password: with the answer a wrong password gets (`401
   * INVALID_EMAIL_OR_PASSWORD`, made by better-auth's own credential check,
   * `sign-in-lockout-refusal.ts`), or with `403 ACCOUNT_LOCKED` when the
   * deployment opted in (`lockoutRefusal: 'explicit'`). A call with no
   * request state open (outside better-auth's endpoint pipeline, which opens
   * one for every call) cannot hand the verdict to that check, so it is
   * refused here with `403 ACCOUNT_LOCKED` and reported. Given the endpoint
   * context `ctx`, a locked refusal writes the account's `login_failed` row
   * with the reason `ACCOUNT_LOCKED` (`auth-session-audit.ts`).
   *
   * The lock and the counter are those of the account the credential check
   * resolves the identifier to ({@link findSignInAccount}), so they hold for
   * every spelling of the address that signs in to that account.
   */
  private admitSignInAttempt(email: string, ctx?: unknown, door?: PasswordSignInDoor): Promise<void> {
    // [#25224 cut 2] The body moved to `auth-manager-sign-in-lockout.ts` (see `SignInLockoutHost`).
    const readConfig = () => this.config;
    const host: Pick<SignInLockoutHost, 'config' | 'findSignInAccount' | 'getDataEngine' | 'logDurabilityDegradation'> = {
      get config() { return readConfig(); },
      findSignInAccount: (...a) => this.findSignInAccount(...a),
      getDataEngine: (...a) => this.getDataEngine(...a),
      logDurabilityDegradation: (...a) => this.logDurabilityDegradation(...a),
    };
    return admitSignInAttempt.call(host, email, ctx, door);
  }

  /**
   * ADR-0069 D2 — settle the stamp {@link admitSignInAttempt} made for this
   * request's `/sign-in/email`, once the credential check has answered:
   *
   * - `'succeeded'` clears `failed_login_count` and `locked_until` (writing
   *   only when there is something to clear, to avoid a no-op history row on
   *   every login);
   * - `'refused-after-credential'` — the password passed and a policy refused
   *   the sign-in — hands the attempt's stamp back: it neither counts nor
   *   clears;
   * - `'refused'` keeps the stamp: the failure is already counted, and any
   *   lock already stamped.
   *
   * A locked refusal is neither counted again nor cleared. No-op when lockout
   * is disabled. Never throws — a counter write must not turn a valid login
   * into an error.
   *
   * Resolves to what the account events need: whether the gate refused the
   * attempt as locked (its `login_failed` row is then already written), the
   * account the gate resolved, and — on a refusal — the lock this attempt
   * stamped, when its stamp wrote `locked_until`. That is the lockout
   * transition the `account_locked` row records, so a lock that was never
   * written is never reported as one.
   */
  private settleSignInAttempt(email: string, outcome: SignInOutcome, door?: PasswordSignInDoor): Promise<SignInSettlement> {
    // [#25224 cut 2] The body moved to `auth-manager-sign-in-lockout.ts` (see `SignInLockoutHost`).
    const readConfig = () => this.config;
    const host: Pick<SignInLockoutHost, 'config' | 'findSignInAccount' | 'getDataEngine' | 'logDurabilityDegradation'> = {
      get config() { return readConfig(); },
      findSignInAccount: (...a) => this.findSignInAccount(...a),
      getDataEngine: (...a) => this.getDataEngine(...a),
      logDurabilityDegradation: (...a) => this.logDurabilityDegradation(...a),
    };
    return settleSignInAttempt.call(host, email, outcome, door);
  }

  /**
   * ADR-0069 D2 — a completed password reset clears the account's sign-in
   * lockout: `failed_login_count` and `locked_until`, so the new password
   * signs in at once. Wired to better-auth's `onPasswordReset`, which every
   * reset door runs after the new password is written (the emailed link and
   * the phone OTP reset). The second factor's own lock is NOT cleared: a reset
   * proves the mailbox or the phone, not the second factor (the admin
   * {@link unlockUser} clears both). Never throws — the reset has already
   * succeeded.
   */
  private clearSignInLockout(userId: string): Promise<void> {
    // [#25224 cut 2] The body moved to `auth-manager-sign-in-lockout.ts` (see `SignInLockoutHost`).
    const host: Pick<SignInLockoutHost, 'getDataEngine' | 'logDurabilityDegradation'> = {
      getDataEngine: (...a) => this.getDataEngine(...a),
      logDurabilityDegradation: (...a) => this.logDurabilityDegradation(...a),
    };
    return clearSignInLockout.call(host, userId);
  }

  /**
   * Write the account events for a refused `/sign-in/email`: one
   * `login_failed` row for the account the sign-in named, carrying the
   * refusal's machine code, and — when this attempt stamped the ADR-0069 D2
   * lockout (`settlement.lockStamped`, from {@link settleSignInAttempt}) —
   * one `account_locked` row. Independent of the lockout configuration: a
   * refused sign-in is recorded whether or not a threshold is set.
   *
   * ⛔ The submitted identifier is used only to FIND the account and is never
   * recorded; an identifier that resolves to no account writes nothing
   * (`auth-session-audit.ts`, account events). The password is never read.
   * Never throws — the refusal is already decided and the sink swallows.
   */
  private auditRefusedSignIn(
    ctx: any,
    email: string,
    settlement: SignInSettlement,
    door?: PasswordSignInDoor,
  ): Promise<void> {
    // [#25224 cut 2] The body moved to `auth-manager-sign-in-lockout.ts` (see `SignInLockoutHost`).
    const readConfig = () => this.config;
    const host: Pick<SignInLockoutHost, 'config' | 'resolveSignInAccountId'> = {
      get config() { return readConfig(); },
      resolveSignInAccountId: (...a) => this.resolveSignInAccountId(...a),
    };
    return auditRefusedSignIn.call(host, ctx, email, settlement, door);
  }

  /**
   * The id of the account a password sign-in for `email` is checked against,
   * or `undefined` — {@link findSignInAccount}'s answer, so the `login_failed`
   * row names the account the credential check actually judged and the lock
   * gate and counter hold.
   */
  private resolveSignInAccountId(email: string, door?: PasswordSignInDoor): Promise<string | undefined> {
    // [#25224 cut 2] The body moved to `auth-manager-sign-in-lockout.ts` (see `SignInLockoutHost`).
    const host: Pick<SignInLockoutHost, 'findSignInAccount' | 'getDataEngine' | 'logDurabilityDegradation'> = {
      findSignInAccount: (...a) => this.findSignInAccount(...a),
      getDataEngine: (...a) => this.getDataEngine(...a),
      logDurabilityDegradation: (...a) => this.logDurabilityDegradation(...a),
    };
    return resolveSignInAccountId.call(host, email, door);
  }

  /**
   * [#30924] The id of the account a sign-in refused by the ADR-0069 D5 IP
   * allow-list names, for its `login_failed` row only
   * (`ip-allow-list-refusal-audit.ts`), or `undefined` — the password
   * sign-in's own account question ({@link findSignInAccount}). The gate
   * refuses before better-auth resolves any account, so this is the only way
   * that row can name one. It decides nothing: the refusal is already
   * answered. Throws what the engine throws; the caller writes the row with no
   * subject then.
   */
  public async resolveRefusedSignInAccountId(email: string): Promise<string | undefined> {
    const engine = this.getDataEngine();
    if (!engine) return undefined;
    return (await this.findSignInAccount(engine, email, []))?.id;
  }

  /**
   * ADR-0069 D2 — the ONE answer to "which account does this password sign-in
   * name", read by the lock gate ({@link admitSignInAttempt}), the counter
   * ({@link settleSignInAttempt}) and the account events
   * ({@link resolveSignInAccountId}): the `sys_user` row with `fields`
   * (plus `id`), or `undefined` when the identifier names no account.
   *
   * It asks exactly what better-auth's `/sign-in/email` credential check asks
   * (1.7.12, re-read 2026-10-21 for #25096:
   * `internalAdapter.findUserByEmail(email.toLowerCase())`, an
   * equality match of the `email` column against the lower-cased address,
   * which is also the spelling `internalAdapter.createUser` stores), so the
   * gate, the counter, the ledger and the credential check name one account
   * for every identifier the credential check resolves to it.
   *
   * The lockout state lives on that row (`failed_login_count` /
   * `locked_until`) and every write to it is by the row's `id`, so one account
   * holds one counter. ⛔ Never resolve the account any other way on this
   * path: the lockout holds exactly as far as it names the account the
   * credential check names.
   *
   * Throws what the engine throws; each caller keeps its own failure posture
   * (the gate fails open, the counter and the ledger report the lost write).
   */
  private findSignInAccount(
    engine: IDataEngine,
    email: string,
    fields: readonly string[],
  ): Promise<({ id: string } & Record<string, unknown>) | undefined> {
    // [#25224 cut 2] The body moved to `auth-manager-sign-in-lockout.ts`; it reads no member of this class.
    return findSignInAccount(engine, email, fields);
  }

  /**
   * ADR-0069 D2 (#3690) — project the operator's lockout settings onto
   * better-auth's own `twoFactor({ accountLockout })` contract, so the second
   * factor obeys the same policy as the password stage above.
   *
   * Deliberately reuses `lockoutThreshold` / `lockoutDurationMinutes` rather
   * than introducing a parallel `two_factor_lockout_*` pair: an admin who
   * tightens sign-in to 3 attempts reasonably reads that as "the login flow is
   * tightened", and before this the second factor silently stayed at
   * better-auth's 10 — the stricter door was the looser one, with nothing in
   * the UI saying so. Following better-auth's own field shape (rather than
   * inventing ObjectStack settings on top of it) also means a future upstream
   * addition here shows up as a new option, not a conflict.
   *
   * `undefined` when the threshold is 0/absent — better-auth's defaults (on,
   * 10 attempts, 15 minutes) then stand. That is NOT mapped to
   * `enabled: false`: `0` is the password stage's "off", and a deployment may
   * leave THAT stage unlocked because other controls cover it (per-IP rate
   * limiting, a captcha, an IdP in front). The second factor is the last door
   * before a session is issued, so it is not turned off by a setting that
   * never mentioned it. Both stages remain explicitly configurable; only the
   * "unset" case differs, and it differs toward locking.
   *
   * Note the plugin ALSO caps attempts per challenge at a hardcoded 5
   * (`beginAttempt(5)` in its totp / backup-code verifiers), which no option
   * reaches. A threshold above 5 therefore still forces a fresh challenge
   * every 5 guesses; the account budget is what accumulates across them.
   */
  private resolveTwoFactorAccountLockout():
  { enabled: boolean; maxFailedAttempts: number; durationSeconds: number } | undefined {
    // [#25224 cut 2] The body moved to `auth-manager-sign-in-lockout.ts` (see `SignInLockoutHost`).
    const readConfig = () => this.config;
    const host: Pick<SignInLockoutHost, 'config'> = {
      get config() { return readConfig(); },
    };
    return resolveTwoFactorAccountLockout.call(host);
  }

  /**
   * ADR-0069 D7 — stamp `last_login_at` (+ `last_login_ip` when known) on a
   * successful sign-in. Best-effort and always fire-and-forget safe: a login
   * audit write must never turn a valid login into an error, and it runs
   * unconditionally (unlike lockout accounting, which is gated on a threshold).
   *
   * [#8144] The write is ATTRIBUTED to the user who just signed in. Before this
   * it went out as a bare `{ isSystem: true }`, so the audit writer recorded it
   * with `user_id: null` — and since nothing else wrote a `login` row, that
   * unattributed `update sys_user` row was the *only* trace a sign-in left
   * behind (#7675's reproduction). `attributedUserId` is the platform's one
   * channel for "the human CREDITED for a write the system authorized" (#4586,
   * `auth-actor-attribution.ts`); it travels as provenance, no security
   * middleware reads it, and it never becomes the subject the write authorizes
   * as — `isSystem: true` stays exactly where it is.
   *
   * Passed EXPLICITLY rather than through `authSystemWriteContext()`: the
   * ambient actor scope is filled by better-auth's global before-hook from the
   * request's session, and on `/sign-in/email` there is no session yet when
   * that hook runs. The one path that knows who this is, is this one.
   *
   * Attributed rather than EXCLUDED (the ruling allowed either). Suppressing it
   * would mean adding `last_login_at`/`last_login_ip` to the CRUD writer's
   * repo-wide `NOISE_FIELDS`, which deletes the `last_login_ip` change trail —
   * a login from a new address is exactly the kind of thing a compliance ledger
   * is read for — for every object and every deployment. The defect the ruling
   * named is the missing actor, and this is that actor.
   */
  private stampLastLogin(userId: string, ip: string | undefined): Promise<void> {
    // [#25224 cut 2] The body moved to `auth-manager-sign-in-lockout.ts` (see `SignInLockoutHost`).
    const host: Pick<SignInLockoutHost, 'getDataEngine' | 'logDurabilityDegradation'> = {
      getDataEngine: (...a) => this.getDataEngine(...a),
      logDurabilityDegradation: (...a) => this.logDurabilityDegradation(...a),
    };
    return stampLastLogin.call(host, userId, ip);
  }

  /**
   * ADR-0069 D2 — clear a user's lockout state (admin "Unlock" action).
   * Resets `failed_login_count` and `locked_until`. Returns false when no data
   * engine is wired or the user does not exist.
   *
   * [#3690] Clears BOTH stages. Sign-in can lock at the password check
   * (`sys_user`) or at the second factor (`sys_two_factor`), and the two keep
   * independent counters — so unlocking only the first left a 2FA-locked user
   * with no admin escape hatch at all, waiting out the duration. That was
   * survivable while the second factor sat on better-auth's 10-attempt default;
   * with the threshold now operator-configurable (3 is a reasonable choice),
   * it is a lock admins will hit routinely.
   */
  public unlockUser(userId: string): Promise<boolean> {
    // [#25224 cut 3] The body moved to `auth-manager-password-session-policy.ts` (see `PasswordSessionPolicyHost`).
    const host: Pick<PasswordSessionPolicyHost, 'getDataEngine' | 'logDurabilityDegradation'> = {
      getDataEngine: (...a) => this.getDataEngine(...a),
      logDurabilityDegradation: (...a) => this.logDurabilityDegradation(...a),
    };
    return unlockUser.call(host, userId);
  }

  /**
   * ADR-0069 D4 — idle / absolute session enforcement, run per request from
   * `customSession`. Revokes (expires in place + stamps
   * revoked_at/revoke_reason) when a limit is exceeded so better-auth returns
   * no session on the NEXT request; otherwise touches `last_activity_at`
   * (throttled to once a minute). [#25343] The touch runs on every deployment,
   * limits or not; with both off, a per-process 60-second memo per session
   * skips the `sys_session` read too. Best-effort — never throws.
   */
  private enforceSessionControls(
    sessionId: string | undefined,
    createdAtHint: unknown,
    organizationId?: string,
    door?: { address: string | undefined },
  ): Promise<void> {
    // [#25224 cut 3] The body moved to `auth-manager-password-session-policy.ts` (see `PasswordSessionPolicyHost`).
    const readConfig = () => this.config;
    const host: Pick<PasswordSessionPolicyHost, 'config' | 'getDataEngine' | 'getOrganizationAccessPolicy' | 'judgeSessionScoping' | 'logDurabilityDegradation' | 'cachedSessionControlsRow'> = {
      get config() { return readConfig(); },
      getDataEngine: (...a) => this.getDataEngine(...a),
      getOrganizationAccessPolicy: (...a) => this.getOrganizationAccessPolicy(...a),
      judgeSessionScoping: (...a) => this.judgeSessionScoping(...a),
      logDurabilityDegradation: (...a) => this.logDurabilityDegradation(...a),
      cachedSessionControlsRow: (...a) => this.cachedSessionControlsRow(...a),
    };
    return enforceSessionControls.call(host, sessionId, createdAtHint, organizationId, door);
  }

  /**
   * ADR-0069 D4 — concurrent-session cap, run from the sign-in after-hook.
   * Keeps the newest `maxConcurrentSessions` live sessions for the user and
   * revokes the rest (oldest first). No-op when off. Best-effort.
   */
  private enforceConcurrentCap(userId: string, organizationId?: string, keepSessionId?: string): Promise<void> {
    // [#25224 cut 3] The body moved to `auth-manager-password-session-policy.ts` (see `PasswordSessionPolicyHost`).
    const readConfig = () => this.config;
    const host: Pick<PasswordSessionPolicyHost, 'config' | 'getDataEngine' | 'getOrganizationAccessPolicy' | 'logDurabilityDegradation'> = {
      get config() { return readConfig(); },
      getDataEngine: (...a) => this.getDataEngine(...a),
      getOrganizationAccessPolicy: (...a) => this.getOrganizationAccessPolicy(...a),
      logDurabilityDegradation: (...a) => this.logDurabilityDegradation(...a),
    };
    return enforceConcurrentCap.call(host, userId, organizationId, keepSessionId);
  }

  /**
   * @internal Package-internal: asked by the session update hook when a
   * session switches its active organization; not a supported entry point.
   *
   * [ADR-0069 TL;DR 6, D4] May session `sessionId` enter `organizationId`
   * under that organization's idle and absolute limits (the shorter of the
   * deployment's and the organization's)? Judged from the session row as it
   * stands, BEFORE the switch: the switch request runs no heartbeat, so
   * `last_activity_at` is the session's last request in whatever organization
   * it was scoped to — idle is the session's own inactivity, and activity in
   * another organization is activity. A session past either limit is ended in
   * place (the D4 revocation: `expires_at` into the past, `revoked_at`,
   * `revoke_reason`), and the answer is `'ended'`; the hook then refuses the
   * switch. `'admitted'` otherwise, and on a lookup that fails (the next request
   * in the organization judges the same limits again, `enforceSessionControls`).
   */
  public async judgeSessionSwitch(sessionId: string, organizationId: string): Promise<'admitted' | 'ended'> {
    const limits = effectiveSessionLimits(this.config, await this.getOrganizationAccessPolicy(organizationId));
    if (limits.idleMinutes <= 0 && limits.absoluteHours <= 0) return 'admitted';
    const engine = this.getDataEngine();
    if (!engine) return 'admitted';
    const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };
    let row: any;
    try {
      row = await engine.findOne('sys_session', {
        where: { id: sessionId },
        fields: ['id', 'created_at', 'last_activity_at', 'revoked_at'],
        context: SYSTEM_CTX,
      });
    } catch {
      return 'admitted';
    }
    if (!row?.id || row.revoked_at) return 'admitted';
    const now = Date.now();
    let reason: string | undefined;
    if (limits.absoluteHours > 0 && row.created_at
      && now - new Date(row.created_at).getTime() > limits.absoluteHours * 3_600_000) reason = 'absolute_max';
    const last = row.last_activity_at ?? row.created_at;
    if (!reason && limits.idleMinutes > 0 && last
      && now - new Date(last).getTime() > limits.idleMinutes * 60_000) reason = 'idle_timeout';
    if (!reason) return 'admitted';
    await engine.update(
      'sys_session',
      { id: sessionId, expires_at: new Date(now - 1000), revoked_at: new Date(now), revoke_reason: reason },
      { context: SYSTEM_CTX },
    ).catch((e: unknown) => this.logDurabilityDegradation(
      'AuthManager: a session that switched into an organization past that organization\'s session limit was NOT '
        + 'revoked — the revocation write was refused. The switch itself is refused, so the session does not enter '
        + 'the organization, but it stays live where it was. Remedy: make the sys_session update land; the limits '
        + 'are judged again on the next switch and on every request in that organization.',
      e,
      { object: 'sys_session', sessionId, reason, organizationId },
    ));
    return 'ended';
  }

  /**
   * @internal Package-internal: set by `AuthPlugin` once the settings service
   * is bound; not a supported entry point.
   *
   * [ADR-0069 TL;DR 6] Where each organization's own access policy is read.
   * Setting a source drops every cached policy.
   */
  public setOrganizationAccessPolicySource(source: OrganizationAccessPolicySource | undefined): void {
    this.orgAccessPolicySource = source;
    this.clearOrganizationAccessPolicyCache();
  }

  /**
   * @internal Package-internal: set by `AuthPlugin`; not a supported entry point.
   *
   * Where the screen watermark's switch is asked. The source is read per
   * question, so a service registered later in the boot is found.
   */
  public setScreenWatermarkSource(source: ScreenWatermarkSource | undefined): void {
    this.screenWatermarkSource = source;
  }

  /**
   * @internal Package-internal: read by the session payload; not a supported
   * entry point.
   *
   * What the console draws over this session's pages, or `undefined` for no
   * mark (`screen-watermark.ts`).
   */
  public async screenWatermarkFor(
    user: { id: string; name?: unknown; email?: unknown },
    session: { activeOrganizationId?: unknown; impersonatedBy?: unknown } | undefined,
  ): Promise<ScreenWatermarkIdentity | undefined> {
    return resolveScreenWatermark({ source: this.screenWatermarkSource, engine: this.config.dataEngine, user, session });
  }

  /**
   * @internal Package-internal: called by `AuthPlugin` when the
   * `access_policy` settings namespace changes.
   *
   * Drops every cached organization policy and the "any organization requires
   * MFA" flag, so the next request reads what was saved.
   */
  public clearOrganizationAccessPolicyCache(): void {
    this._orgAccessPolicyCache.clear();
    this._orgAccessPolicyReads.clear();
    this._orgMfaCache = { value: this._orgMfaCache.value, at: 0 };
  }

  /**
   * @internal Package-internal: read by the policy bodies and by the
   * `access_policy` save checks; not a supported entry point.
   *
   * The deployment's access-policy values — the floor every organization's
   * policy is held to (`organization-access-policy.ts`) — as the settings
   * pass applied them. Read per call.
   */
  public getDeploymentAccessFloor(): DeploymentAccessFloor {
    return {
      allowedIpRanges: this.config.allowedIpRanges ?? [],
      sessionIdleTimeoutMinutes: this.config.sessionIdleTimeoutMinutes ?? 0,
      sessionAbsoluteMaxHours: this.config.sessionAbsoluteMaxHours ?? 0,
      maxConcurrentSessions: this.config.maxConcurrentSessions ?? 0,
      mfaRequirement: this.config.mfaRequirement ?? 'off',
    };
  }

  /**
   * @internal Package-internal: read by the policy bodies and the session
   * scoping hook; not a supported entry point.
   *
   * [ADR-0069 TL;DR 6] One organization's own access policy
   * ({@link OrganizationAccessPolicy}), read through the source `AuthPlugin`
   * set and kept for {@link ORG_ACCESS_POLICY_TTL_MS}; a miss while that
   * organization's read is already in flight shares it (#42463). No
   * organization, or no source, reads as an organization that sets nothing. A read that fails
   * keeps the last policy read for that organization, or nothing beyond the
   * deployment's when there is none, and says so once: the deployment's
   * policy, the floor, is still enforced either way.
   */
  public async getOrganizationAccessPolicy(organizationId: string | null | undefined): Promise<OrganizationAccessPolicy> {
    const source = this.orgAccessPolicySource;
    if (!organizationId || !source) return readOrganizationAccessPolicy(undefined);
    const cached = this._orgAccessPolicyCache.get(organizationId);
    if (cached && Date.now() - cached.at < ORG_ACCESS_POLICY_TTL_MS) return cached.policy;
    const inFlight = this._orgAccessPolicyReads.get(organizationId);
    if (inFlight) return inFlight;
    // `stillCurrent` is asked only after the read settles, by when `read` is set.
    const read: Promise<OrganizationAccessPolicy> = this.fetchOrganizationAccessPolicy(
      source,
      organizationId,
      cached,
      () => this._orgAccessPolicyReads.get(organizationId) === read,
    );
    this._orgAccessPolicyReads.set(organizationId, read);
    try {
      return await read;
    } finally {
      if (this._orgAccessPolicyReads.get(organizationId) === read) this._orgAccessPolicyReads.delete(organizationId);
    }
  }

  /**
   * The miss path of {@link getOrganizationAccessPolicy}: one read through the
   * source. The answer is kept only while this read is still the one on the
   * wire for the organization: a namespace change that lands mid-read drops
   * it, and a pre-change answer is not written back over the change.
   */
  private async fetchOrganizationAccessPolicy(
    source: OrganizationAccessPolicySource,
    organizationId: string,
    cached: { policy: OrganizationAccessPolicy; at: number } | undefined,
    stillCurrent: () => boolean,
  ): Promise<OrganizationAccessPolicy> {
    try {
      const policy = readOrganizationAccessPolicy(await source.read(organizationId));
      if (stillCurrent()) this._orgAccessPolicyCache.set(organizationId, { policy, at: Date.now() });
      return policy;
    } catch (err) {
      if (!this._orgAccessPolicyReadFailureNoted) {
        this._orgAccessPolicyReadFailureNoted = true;
        this.config.logger?.warn(
          '[auth] an organization\'s access policy (the access_policy settings) could not be read, so its own '
            + 'IP ranges, session limits and multi-factor level are not applied while the read fails; the '
            + 'deployment\'s values (the auth settings) are still enforced. Remedy: check the settings store; the '
            + `read is retried on the next request. (${String((err as Error)?.message ?? err)})`,
        );
      }
      return cached?.policy ?? readOrganizationAccessPolicy(undefined);
    }
  }

  /**
   * @internal Package-internal: asked by the session hooks
   * (`auth-manager-database-hooks.ts`); not a supported entry point.
   *
   * [ADR-0069 TL;DR 6, D5] May a session of `userId` be scoped to
   * `organizationId` from `address` (the address the server established for
   * the request, `undefined` when it established none)? The organization's own
   * allowed IP ranges decide, and a tenant-level administrator is never held by
   * them (break-glass): {@link judgeSessionScopingAddress}.
   */
  public async judgeSessionScoping(
    userId: string,
    organizationId: string,
    address: string | undefined,
  ): Promise<'admitted' | 'refused'> {
    return judgeSessionScopingAddress({
      address,
      organization: await this.getOrganizationAccessPolicy(organizationId),
      isPlatformAdmin: () => this.isPlatformAdminUserId(userId),
    });
  }

  /**
   * @internal Package-internal: asked by the `access_policy.allowed_ip_ranges`
   * save check; not a supported entry point.
   *
   * Is `userId` a tenant-level administrator (ADR-0090 D12 kind 1) — the one
   * an organization's IP list never holds? The same predicate the session
   * scoping asks (`judgeSessionScoping`).
   */
  public isTenantLevelAdministrator(userId: string): Promise<boolean> {
    return this.isPlatformAdminUserId(userId);
  }

  /**
   * @internal Package-internal: read by the "any organization requires MFA"
   * cache refresh; not a supported entry point.
   */
  public async anyOrganizationRequiresMfa(): Promise<boolean> {
    const source = this.orgAccessPolicySource;
    if (!source) return false;
    return source.anyOrganizationRequiresMfa();
  }

  /**
   * `IAuthService.isOrganizationAdministrator` — the one reading of "is this
   * user an administrator in this organization". The MFA gate's
   * `administrators` level asks this very method (`resolveUserAuthGates`), so
   * a caller outside plugin-auth, through the `auth` service, gets the gate's
   * own answer. Read-only and in-process: no route reaches it.
   *
   * Is `userId` an administrator in `organizationId`, as ADR-0090 D12 (as
   * amended 2026-10-17) names the three kinds — through the predicates that
   * already decide each, never a new concept:
   *
   *  1. tenant-level — the `PLATFORM_ADMIN` posture rung;
   *  2. organization-level — the `TENANT_ADMIN` rung, which the
   *     `organization_admin` grant resolves, conferred by an owner or admin
   *     membership of that organization;
   *  3. delegated — a permission set carrying an `adminScope`, decided by the
   *     security plugin's own resolution of the user's sets
   *     ({@link OrganizationAccessPolicySource.isDelegatedAdministrator}).
   *
   * The two rungs are `resolveUserAuthzGrants`' (`@objectstack/core`), the
   * session payload's own reading. A delegated check that fails counts as an
   * administrator: the requirement holds rather than lapses on an unreadable
   * grant. Kind 3 is judged only where the organization access-policy source
   * is bound with its delegated check (the settings service's `access_policy`
   * namespace and the `security` service); without it, only the two rungs
   * answer. With no data engine the answer is `false`; a grant store that
   * cannot be read throws (`resolveUserAuthzGrants`).
   */
  public async isOrganizationAdministrator(userId: string, organizationId: string | undefined): Promise<boolean> {
    const engine = this.getDataEngine();
    if (!engine) return false;
    const grants = await resolveUserAuthzGrants(engine as any, userId, {
      ...(organizationId ? { tenantId: organizationId } : {}),
    });
    if (grants.posture === 'PLATFORM_ADMIN' || grants.posture === 'TENANT_ADMIN') return true;
    const delegated = this.orgAccessPolicySource?.isDelegatedAdministrator;
    if (!delegated) return false;
    try {
      return await delegated(userId, organizationId, {
        positions: grants.positions,
        permissions: grants.permissions,
        ...(grants.permissionSetAddresses ? { permissionSetAddresses: grants.permissionSetAddresses } : {}),
      });
    } catch {
      return true;
    }
  }

  /**
   * ADR-0069 D5 — is `ip` within the configured allow-list? True (allow) when no
   * ranges are configured: nothing is judged then. With ranges configured, true
   * only for an address inside one of them, and FALSE for an undetermined
   * address (`undefined` / empty): an allow-list is a gate, and a gate that
   * opens for "unknown" is open to anyone who can make themselves unknown.
   * Supports IPv4 and IPv6 CIDR + exact IPv4/IPv6 ({@link ipMatchesRange}).
   *
   * `ip` must be the address the server established
   * ({@link resolveClientAddress}), never a header read by the caller.
   */
  public isClientIpAllowed(ip: string | undefined): boolean {
    const ranges = this.config.allowedIpRanges;
    if (!ranges || ranges.length === 0) return true;
    if (!ip) return false; // undetermined → refused
    return ranges.some((r) => ipMatchesRange(ip, r));
  }

  /**
   * The client address this deployment establishes for a request: the
   * platform's client-address trust rule (`./client-address.ts`, shared with the
   * runtime's inbound rate limiter) applied with this deployment's
   * {@link AuthManagerOptions.trustProxy}. Forwarded headers count only when
   * `trustProxy` is declared; otherwise the transport's `remoteAddress`;
   * `undefined` when neither is available. The ADR-0069 D5 allow-list judges
   * this address and the D7 login audit stamps it.
   */
  public resolveClientAddress(transport: {
    headers?: Record<string, string | string[] | undefined>;
    remoteAddress?: string;
  }): string | undefined {
    return resolveClientAddress({
      ...(transport.headers ? { headers: transport.headers } : {}),
      ...(transport.remoteAddress ? { remoteAddress: transport.remoteAddress } : {}),
      trustProxy: readTrustProxy(this.config.trustProxy),
    });
  }

  /**
   * Whether this deployment declared `server.trustProxy`'s trusted-network
   * form ({@link AuthManagerOptions.trustProxy}), so a forwarded header can count.
   */
  public trustsForwardedHeaders(): boolean {
    return readTrustProxy(this.config.trustProxy) !== false;
  }

  /**
   * [#30958] Is the SCIM 2.0 service provider mounted on this deployment? The
   * same decision `buildPluginList` mounts `@better-auth/scim` on
   * ({@link resolveScimEnabled}), so the credential door's "SCIM is off"
   * refusal can never disagree with the `/scim/v2` routes actually served.
   */
  public isScimWired(): boolean {
    return resolveScimEnabled(this.config.plugins);
  }

  /**
   * Is better-auth's admin plugin mounted on the built instance? Asked of the
   * instance itself (its `banUser` endpoint, the seam `admin/create-user` and
   * `admin/ban-user` have always tested), never of the configuration, so a
   * plugin that failed to mount reads as absent. Where it is absent the
   * platform enforces a ban itself (`user-session-admission.ts`) and writes
   * one through the data engine (`user-ban-write.ts`).
   */
  public async isAdminPluginMounted(): Promise<boolean> {
    const api = (await this.getApi()) as { banUser?: unknown } | undefined;
    return typeof api?.banUser === 'function';
  }

  /** The providers that only sign in people they are already linked to (ADR-0166 D1, `identity-link.ts`). */
  public bindOnlyProviderIds(): ReadonlySet<string> {
    return linkByIdentityProviderIds(this.config);
  }

  private directoryDoorInstance?: DirectoryDoor;
  private environmentUserHost?: EnvironmentUserHostAccessor;

  /** The plugin's `environmentUserHost`: the directory door refuses where a hosting organisation manages the people. */
  public setEnvironmentUserHost(host: EnvironmentUserHostAccessor | undefined): void {
    this.environmentUserHost = host;
  }

  /**
   * [ADR-0166 D8] The one door a directory sync writes identities through, for
   * code in this process only: it is on no HTTP route. See `directory-door.ts`.
   */
  public directoryDoor(): DirectoryDoor {
    this.directoryDoorInstance ??= createDirectoryDoor({
      getDataEngine: () => this.getDataEngine(),
      getAuthContext: () => this.getAuthContext(),
      config: () => this.config,
      audience: () => resolveAudience(this.config.audience),
      isScimWired: () => this.isScimWired(),
      isSsoEnabled: () => this.isSsoWired(),
      isSsoDomainVerificationEnabled: () => this.isSsoDomainVerificationEnabled(),
      host: () => this.environmentUserHost?.(),
      getAuditSink: () => this.config.getAuditSink?.() as never,
      ...(this.config.logger ? { logger: this.config.logger as never } : {}),
    });
    return this.directoryDoorInstance;
  }

  /**
   * [#30958] Mint a SCIM connection bearer with this deployment's auth secret,
   * the key the mounted SCIM plugin's verifier digests with
   * (`buildPluginList`), so the bearer is one that plugin accepts. The secret
   * never leaves the manager. The only caller is the platform-admin
   * `/admin/scim/mint-credential` mount (`scim-connection-admin.ts`), which
   * hands the engine to write through.
   */
  public async mintScimConnectionCredential(
    engine: IDataEngine,
    input: MintScimConnectionCredentialInput,
  ): Promise<MintedScimConnectionCredential> {
    const { mintScimConnectionCredential } = await import('./scim-connection-service.js');
    return mintScimConnectionCredential(engine as never, this.resolveAuthSecret(), input);
  }

  /** The `security` service's organization-boundary predicate ({@link AuthManagerOptions.organizationBoundary}), or `undefined`. */
  public async organizationBoundaryJudge(): Promise<OrganizationBoundaryJudge | undefined> {
    return (await this.config.organizationBoundary?.().catch(() => undefined)) ?? undefined;
  }

  /**
   * Re-run the SCIM group projection for every user of one provisioning
   * domain (the vendor's server-only `reconcileSCIMProjection`), so a saved or
   * deleted `sys_idp_group_mapping` row reaches the members a group already
   * has. The only caller is the platform-admin group-mapping door
   * (`idp-group-mapping-admin.ts`).
   */
  public async reconcileScimProjectionDomain(provisioningDomainId: string): Promise<{ reconciledUsers: number }> {
    const auth = await this.getOrCreateAuth();
    const reconcile = (auth as { api?: { reconcileSCIMProjection?: (input: unknown) => Promise<unknown> } }).api
      ?.reconcileSCIMProjection;
    if (typeof reconcile !== 'function') throw new Error('[auth] SCIM projection reconcile is not mounted (SCIM is off)');
    const result = (await reconcile({ body: { provisioningDomainId } })) as { reconciledUsers?: unknown };
    return { reconciledUsers: Number(result?.reconciledUsers ?? 0) };
  }

  /**
   * Returns the data engine wired into this auth manager. Used by route
   * handlers (e.g. bootstrap-status) that need to query identity tables
   * directly without going through better-auth.
   */
  public getDataEngine(): IDataEngine | undefined {
    return this.config.dataEngine;
  }

  /** The name a person reads for sign-in provider `providerId` (`provider-display-name.ts`). */
  public getProviderDisplayName(providerId: string): string {
    return providerDisplayName(providerId, this.config.oidcProviders);
  }
}
