// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/plugin-auth
 * 
 * Authentication & Identity Plugin for ObjectStack
 * Powered by better-auth for robust, secure authentication
 * Uses ObjectQL for data persistence (no third-party ORM required)
 */

export * from './auth-plugin.js';
// Whom a watermark names (objectstack#46319), for a host that marks a file with
// the name the screen watermark shows.
export { resolveWatermarkPerson } from './screen-watermark.js';
// plugin-auth's identity objects as a plugin of their own, for a kernel that
// mounts ObjectQL without AuthPlugin (an app's or a plugin's test kit).
// AuthPlugin registers the same manifest from the same builder.
export * from './identity-objects-plugin.js';
// [#25224] auth-manager.ts's published names, listed by name so that a
// module-level helper it exports for the modules split out of it is not
// published with them. A new export of auth-manager.ts is published only by
// adding it here.
export {
  DEFAULT_AUTH_BASE_PATH,
  readMcpServerEnabledEnv,
  resolveOidcProviderEnabled,
  resolveDcrEnabled,
  resolveScimEnabled,
  assertScimAdminCoherence,
  isOAuthEligibleBaseUrl,
  type InvitationPlacementServiceLike,
  readInvitationPlacementIntent,
  type AuthManagerOptions,
  type OrganizationDeleteGateRequest,
  type OrganizationDeleteGateRefusal,
  ipMatchesRange,
  normalizeAuthEmailLocale,
  authEmailLocaleFromRequest,
  AuthManager,
} from './auth-manager.js';
// The shape a host's `session.create.before` hook may return: better-auth's
// `{ data }` (required, as better-auth types it) plus an ordered
// `activeOrganizationCandidates` list. The session is scoped to the first
// candidate the organization's own access policy admits; none admitted is
// refused as a single choice is. The host lists only organizations the user is
// a member of. Only the type is published: the judgement and its helpers stay
// inside the framework.
export type { SessionCreateBeforeResult } from './session-organization-candidates.js';
// The IdP locale rule, for a host whose sign-in does not run through the OIDC
// seams (the cloud's sso-exchange hand-off): `AuthManager.applyIdpLocaleClaim`
// takes this claim. A user's language preference is written only while it is
// unset or still the value an IdP sign-in last wrote, so a local choice is
// kept; the call never throws. The pure steps of the rule stay unexported, so
// the rule keeps one owner.
export type { IdpLocaleClaim } from './idp-locale-claim.js';
// The mobile sign-in hand-off, for a host that forwards `/api/v1/auth/*` to a
// kernel's AuthManager it did not mount (a per-environment kernel with no HTTP
// server): that host answers `GET /one-time-token/handoff` with this, the same
// body AuthPlugin's own mount runs. Only the whole answer is published: the
// token must be minted inside the hand-off's challenge scope, so the seams it
// is built from stay unexported and no host can mint outside it.
export {
  answerOneTimeTokenHandoff,
  type OneTimeTokenHandoffManager,
  type OneTimeTokenHandoffServing,
  type HandoffAnswer,
} from './one-time-token-handoff.js';
// The OAuth consent page's account of the request it asks a person to approve,
// for the same kind of host: `POST /oauth-consent/request` is answered with
// `runOAuthConsentRequestRead(oauthConsentRequestDepsFor(authManager), request)`,
// the same two calls AuthPlugin's own mount makes, so the answer and every
// refusal stay the framework's. The page keeps Authorize disabled until this
// route answers 200, so a host that forwards the auth routes without it serves
// a consent page nobody can approve.
export {
  runOAuthConsentRequestRead,
  oauthConsentRequestDepsFor,
  type OAuthConsentRequestManager,
  type OAuthConsentRequestDeps,
  type OAuthConsentRequestResult,
  type OAuthConsentRequestData,
  type ConsentRequestClient,
} from './oauth-consent-request.js';
export * from './ensure-default-organization.js';
// [ADR-0131 D3 / D10 fate 3] The Default Organization's boot invariant, for the
// v18 organization-ownership ceremony (`os migrate organization-ownership
// --apply`), whose attribution needs the owner before its first write; see the
// module header for why no host composing a kernel calls it.
export { ensureDefaultOrganizationExists } from './default-organization-invariant.js';
// ADR-0093 D7 — the default-org bootstrap with its owner bind decided once;
// the walled `@objectstack/organizations` wiring calls the same gate.
export * from './default-org-bootstrap-once.js';
// #17440 — the read-only preflight that guards the retirement of
// `sys_account.issuer`, plus the re-point guard that answers the one case the
// retired column still discriminated. Exported because a host that upgrades
// outside this plugin's boot path (a migration job, the cloud control plane)
// has to run the probe on its own schedule.
export * from './account-identity-preflight.js';
export * from './set-initial-password.js';
// The operator's password reset on the server (`os user set-password`): a
// server outside development mode refuses a development seed credential and
// opens no session to change it in, so the CLI sets the new password against
// the project database through this one function.
export {
  setOperatorPassword,
  findAccountByEmail,
  operatorPasswordRefusal,
  OPERATOR_PASSWORD_MIN_LENGTH,
  OPERATOR_PASSWORD_MAX_LENGTH,
  type OperatorPasswordResetEngine,
  type OperatorPasswordResetOutcome,
  type OperatorPasswordResetRefusalReason,
} from './operator-password-reset.js';
// [ADR-0166 D8 rule 5] What that reset leaves of each link it removes; the
// command registers it, because its process mounts no auth plugin.
export { recordOperatorRemovals } from './directory-remembered-ids.js';
export * from './admin-user-endpoints.js';
export * from './admin-ban-endpoints.js';
export * from './platform-admin-gate.js';
// [#25083] The cloud-managed refusals, exported so a host that mounts its own
// twin of one of these doors (the cloud's per-environment `set-initial-password`,
// objectstack-ai/cloud#3169) answers with the same status, code and message.
export * from './cloud-managed.js';
// [#33181] Pending, SSO-only people on a managed environment: the add and
// import doors, the `idp_pending` marker and its refusals, and the host seam a
// hosting layer implements to hear about added, deactivated and reactivated
// people.
export * from './pending-sso-marker.js';
export * from './environment-user-host.js';
export * from './pending-sso-users.js';

// Direct sign-in: the `directSignIn` option's shape, for a host that sets it.
export type { DirectSignInOptions, DirectSignInLocalPath, DirectSignInAfterSignOut } from './direct-sign-in.js';
// [ADR-0166 D2] An `oidcProviders` entry as plugin-auth takes it: the spec
// entry plus the three vendor functions and the `storeTokens` opt-in. Only the
// type is published; the validation, mapping and token stop stay internal.
export type { OidcProviderEntry } from './oidc-provider-entries.js';
// [#41662] What `AuthManager.addOidcProvider` answers: whether a plugin's entry is served.
export type { OidcProviderContribution } from './auth-manager-oidc-contributions.js';
export * from './last-local-credential.js';
export * from './placeholder-email.js';
export * from './admin-import-users.js';
export * from './identity-write-guard.js';
// [cloud ADR-0024 D5.2 / #5892 / #5941] The break-glass guard — one invariant
// on both writes that can take the last administrator away (`banned = true`
// and deleting the `sys_user` row). Exported for the same reason its ADR-0092
// neighbour above is: a host that stands up its own ObjectQL engine (the cloud
// control plane, an embedding that skips this plugin's `kernel:ready` wiring)
// has to be able to register the invariant itself rather than ship an
// environment that can ban or delete its last administrator.
export * from './last-admin-guard.js';
export * from './membership-ended-session.js';
export * from './membership-ended-access-revocation.js';
// [#8317] `sys_member.role` canonicalisation — the write-path hooks and the
// one-off convergent pass. Exported for the same reason the two guards above
// are, plus one of its own: a host that upgrades outside this plugin's boot
// path still has to converge its stored rows, because every non-canonical one
// is an authorization inversion (an owner to ObjectStack, a plain member to
// better-auth's raw `split(',')`).
export * from './member-role-canonical.js';
export * from './sys-user-writable-fields.js';
export * from './otp-send-guard.js';
// ADR-0069 D2 / #4772 — the cross-node rate-limit counter store (kernel cache,
// resolved lazily). Sessions live in the database only: the host session store
// option and its cache adapter are retired, and a host that still passes the
// option is refused at boot (`host-session-cache-retired.ts`).
export * from './rate-limit-storage.js';
export * from './register-sso-provider.js';
export type { UnlinkedSignInWays } from './unlinked-sign-in.js';
// The closed list of causes an enterprise OIDC callback names when it refuses
// the IdP's ID token (`error_description` on the redirect, and the log line),
// and the one it names when the accepted claims carry no email address.
export {
  SSO_OIDC_EMAIL_CLAIM_MISSING,
  SSO_OIDC_REFUSAL_CAUSES,
  SSO_OIDC_UNCLASSIFIED_REFUSAL,
  type SsoOidcRefusalCause,
} from './sso-oidc-refusal-cause.js';
// [#32086] The SAML counterpart: the closed list of causes a refused SAML
// response names in place of the vendor's opaque `Invalid SAML response`.
export {
  SSO_SAML_REFUSAL_CAUSES,
  SSO_SAML_UNCLASSIFIED_REFUSAL,
  type SsoSamlRefusalCause,
} from './sso-saml-refusal-cause.js';
export * from './send-verification-email.js';
export * from './objectql-adapter.js';
// [#7732] ADR-0069 D4's revoke-audit trail. Exported alongside the adapter it
// plugs into, so a host reading `sys_session` knows the one rule that governs
// those rows: a `revoked_at` row is a TOMBSTONE — an ended session kept as the
// audit record of its ending — never a live session.
export * from './session-tombstone.js';
// [#4586] The better-auth actor seam. Exported because a host that writes an
// identity table on better-auth's behalf (a control-plane provisioning hook,
// an SSO JIT path) must construct the SAME two-part context —
// `isSystem` for authorization, `attributedUserId` for attribution — rather
// than inventing a second way to say "the system did this, for that person".
export * from './auth-actor-attribution.js';
// [#8144] The `login`/`logout` ledger seam. Exported because a host that
// composes its own `databaseHooks.session.*` (the cloud does) needs the same
// mapping — and because `AuthEventAuditSurface` is the shape anything
// registering the `audit` service must satisfy.
export * from './auth-session-audit.js';
export * from './auth-schema-config.js';
// ADR-0093 — membership reconciler + tenancy service (public host API: hosts
// compose the reconciler into their own hooks; embeddings query tenancy mode).
export * from './reconcile-membership.js';
// [#7725] The other half of that invariant: what happens when better-auth tries
// to create a membership the reconciler already created. Exported alongside the
// reconciler because a host composing its own membership writes needs the same
// "the unique pair IS the membership, and acceptance never demotes" rule.
export * from './adopt-membership.js';
export * from './tenancy-service.js';
// [ADR-0108 / #3723] `./org-roles.js` is gone: there is no app-declared
// organization-role vocabulary to collect, normalize or materialize. The four
// framework roles live in `@objectstack/spec`
// (`BUILTIN_MEMBERSHIP_ROLE_OPTIONS`), which the platform objects read
// directly. An app's own business roles are POSITIONS.
export type { AuthConfig, AuthPluginConfig } from '@objectstack/spec/system';
// The Account → Security → Authorized AI Assistants page and the UI bundle that
// carries it (#39905). AuthPlugin registers the bundle itself on `kernel:ready`;
// both are published so a reader of the shipped pages (the CLI's `pages.*`
// i18n parity test) addresses the page from its carrier, as it does the
// Connect page from `@objectstack/mcp`, instead of a copy.
export { AUTHORIZED_ASSISTANTS_PAGE, AUTHORIZED_ASSISTANTS_UI_BUNDLE } from './authorized-assistants-ui.js';
// [ADR-0166 D8] The door a directory sync writes identities through, for a
// vendor's package in this process: `authManager.directoryDoor()`, or the
// `auth` service's. Only its types are published; nothing else builds one.
export type {
  BoundDirectoryPerson,
  DirectoryActor,
  DirectoryDoor,
  DirectoryGoneKind,
  DirectoryRefusal,
  DirectoryRefused,
} from './directory-door.js';
export type { BanEnded } from './admin-ban-endpoints.js';
export type { CreatingSource } from './directory-creating-sources.js';
