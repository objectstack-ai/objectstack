// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { SystemObjectName } from '@objectstack/spec/system';

/**
 * better-auth ↔ ObjectStack Schema Mapping
 *
 * better-auth uses camelCase field names internally (e.g. `emailVerified`, `userId`)
 * while ObjectStack's protocol layer uses snake_case (e.g. `email_verified`, `user_id`).
 *
 * These constants declare the `modelName` and `fields` mappings for each core auth
 * model, following better-auth's official schema customisation API
 * ({@link https://www.better-auth.com/docs/concepts/database}).
 *
 * The mappings serve two purposes:
 * 1. `modelName` — maps the default model name to the ObjectStack protocol name
 *    (e.g. `user` → `sys_user`).
 * 2. `fields`   — maps camelCase field names to their snake_case database column
 *    equivalents. Only fields whose names differ need to be listed; fields that
 *    are already identical (e.g. `email`, `name`, `token`) are omitted.
 *
 * These mappings are consumed by:
 * - The `betterAuth()` configuration in {@link AuthManager} so that
 *   `getAuthTables()` builds the correct schema.
 * - The ObjectQL adapter factory (via `createAdapterFactory`) which uses the
 *   schema to transform data and where-clauses automatically.
 */

// ---------------------------------------------------------------------------
// User model
// ---------------------------------------------------------------------------

/**
 * better-auth `user` model mapping.
 *
 * | camelCase (better-auth) | snake_case (ObjectStack) |
 * |:------------------------|:-------------------------|
 * | emailVerified           | email_verified           |
 * | createdAt               | created_at               |
 * | updatedAt               | updated_at               |
 */
export const AUTH_USER_CONFIG = {
  modelName: SystemObjectName.USER, // 'sys_user'
  fields: {
    emailVerified: 'email_verified',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
} as const;

// ---------------------------------------------------------------------------
// Session model
// ---------------------------------------------------------------------------

/**
 * better-auth `session` model mapping.
 *
 * | camelCase (better-auth) | snake_case (ObjectStack) |
 * |:------------------------|:-------------------------|
 * | userId                  | user_id                  |
 * | expiresAt               | expires_at               |
 * | createdAt               | created_at               |
 * | updatedAt               | updated_at               |
 * | ipAddress               | ip_address               |
 * | userAgent               | user_agent               |
 */
export const AUTH_SESSION_CONFIG = {
  modelName: SystemObjectName.SESSION, // 'sys_session'
  fields: {
    userId: 'user_id',
    expiresAt: 'expires_at',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    ipAddress: 'ip_address',
    userAgent: 'user_agent',
  },
  /**
   * `sys_session.sso_provider_recorded`: whether the session records how it
   * was signed in (`sso-session-provider.ts`, "The marker"). Declared here so
   * the value the session `create.before` hook sets reaches the row in the
   * same insert: better-auth's adapter writes only the fields its schema
   * declares. Never client input and never in a session answer. ⛔ No
   * `defaultValue`: the hook decides it, false for an SSO sign-in until its
   * provider is written.
   */
  additionalFields: {
    ssoProviderRecorded: {
      type: 'boolean',
      required: false,
      input: false,
      returned: false,
      fieldName: 'sso_provider_recorded',
    },
    /**
     * `sys_session.sso_provider_id`: the SSO provider the session was signed
     * in through. Declared so a session derived from another one (an
     * impersonation, a device's session) records its parent's provider in the
     * same insert (`sso-session-provider.ts`, "Sessions derived from a
     * session"); an SSO sign-in's own session has it written once the row
     * exists. Never client input and never in a session answer.
     */
    ssoProviderId: {
      type: 'string',
      required: false,
      input: false,
      returned: false,
      fieldName: 'sso_provider_id',
    },
  },
} as const;

// ---------------------------------------------------------------------------
// Account model
// ---------------------------------------------------------------------------

/**
 * better-auth `account` model mapping.
 *
 * | camelCase (better-auth)   | snake_case (ObjectStack)       |
 * |:--------------------------|:-------------------------------|
 * | userId                    | user_id                        |
 * | providerId                | provider_id                    |
 * | accountId                 | account_id                     |
 * | accessToken               | access_token                   |
 * | refreshToken              | refresh_token                  |
 * | idToken                   | id_token                       |
 * | accessTokenExpiresAt      | access_token_expires_at        |
 * | refreshTokenExpiresAt     | refresh_token_expires_at       |
 * | createdAt                 | created_at                     |
 * | updatedAt                 | updated_at                     |
 *
 * Account identity keys on **(providerId, accountId)** — `findAccountByKey` /
 * `findAccountOwnerByKey` filter on exactly that pair, and `sys_account`
 * declares it UNIQUE.
 *
 * ⚠️ 1.7.0–1.7.2 briefly keyed on `(issuer, accountId)` and carried a REQUIRED
 * `account.issuer`; 1.7.3 removed that model outright
 * (better-auth/better-auth#10909) and #17440 adopted the rollback rather than
 * owning a fork of it. So there is no `issuer` row in the table above and none
 * in the map below: an entry for a column better-auth no longer declares maps
 * nothing, and the column it named is gone from `sys_account`.
 *
 * ⚠️ THE FIELD NAME FLIP-FLOPPED ACROSS THE 1.7 PRE-RELEASES, so read it off
 * the installed version, never off memory. `1.7.0-rc.2` renamed `accountId` →
 * `providerAccountId`; **stable `1.7.0`/`1.7.1` renamed it BACK to
 * `accountId`** while keeping `issuer`. Measured on the installed 1.7.1:
 * `getAuthTables({}).account.fields` is
 * `issuer, accountId, providerId, userId, …` — no `providerAccountId` at all.
 * Carrying the rc.2 spelling into the stable line left `accountId` unmapped,
 * so the adapter asked for a column named `accountId` and every sign-up
 * answered 500 `Unknown field 'accountId' on object 'sys_account'` (#3002).
 * `better-auth-schema-parity.test.ts` is the gate that catches exactly this.
 *
 * `accountId` keeps the existing `account_id` column: same value throughout
 * the rename round-trip, so no data ever moved.
 */
export const AUTH_ACCOUNT_CONFIG = {
  modelName: SystemObjectName.ACCOUNT, // 'sys_account'
  fields: {
    userId: 'user_id',
    providerId: 'provider_id',
    accountId: 'account_id',
    accessToken: 'access_token',
    refreshToken: 'refresh_token',
    idToken: 'id_token',
    accessTokenExpiresAt: 'access_token_expires_at',
    refreshTokenExpiresAt: 'refresh_token_expires_at',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
} as const;

// ---------------------------------------------------------------------------
// Verification model
// ---------------------------------------------------------------------------

/**
 * better-auth `verification` model mapping.
 *
 * | camelCase (better-auth) | snake_case (ObjectStack) |
 * |:------------------------|:-------------------------|
 * | expiresAt               | expires_at               |
 * | createdAt               | created_at               |
 * | updatedAt               | updated_at               |
 */
export const AUTH_VERIFICATION_CONFIG = {
  modelName: SystemObjectName.VERIFICATION, // 'sys_verification'
  fields: {
    expiresAt: 'expires_at',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
} as const;

// ===========================================================================
// Plugin Table Mappings
// ===========================================================================
//
// better-auth plugins (organization, two-factor, etc.) introduce additional
// tables with their own camelCase field names.  The mappings below are passed
// to the plugin's `schema` option so that `createAdapterFactory` transforms
// them to snake_case automatically, just like the core models above.
// ===========================================================================

// ---------------------------------------------------------------------------
// Organization plugin – organization table
// ---------------------------------------------------------------------------

/**
 * better-auth Organization plugin `organization` model mapping.
 *
 * | camelCase (better-auth) | snake_case (ObjectStack) |
 * |:------------------------|:-------------------------|
 * | createdAt               | created_at               |
 * | updatedAt               | updated_at               |
 */
export const AUTH_ORGANIZATION_SCHEMA = {
  modelName: SystemObjectName.ORGANIZATION, // 'sys_organization'
  fields: {
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
} as const;

// ---------------------------------------------------------------------------
// Organization plugin – member table
// ---------------------------------------------------------------------------

/**
 * better-auth Organization plugin `member` model mapping.
 *
 * | camelCase (better-auth) | snake_case (ObjectStack) |
 * |:------------------------|:-------------------------|
 * | organizationId          | organization_id          |
 * | userId                  | user_id                  |
 * | createdAt               | created_at               |
 */
export const AUTH_MEMBER_SCHEMA = {
  modelName: SystemObjectName.MEMBER, // 'sys_member'
  fields: {
    organizationId: 'organization_id',
    userId: 'user_id',
    createdAt: 'created_at',
  },
} as const;

// ---------------------------------------------------------------------------
// Organization plugin – invitation table
// ---------------------------------------------------------------------------

/**
 * better-auth Organization plugin `invitation` model mapping.
 *
 * | camelCase (better-auth) | snake_case (ObjectStack) |
 * |:------------------------|:-------------------------|
 * | organizationId          | organization_id          |
 * | inviterId               | inviter_id               |
 * | expiresAt               | expires_at               |
 * | createdAt               | created_at               |
 * | teamId                  | team_id                  |
 */
export const AUTH_INVITATION_SCHEMA = {
  modelName: SystemObjectName.INVITATION, // 'sys_invitation'
  fields: {
    organizationId: 'organization_id',
    inviterId: 'inviter_id',
    expiresAt: 'expires_at',
    createdAt: 'created_at',
    teamId: 'team_id',
  },
  /**
   * [ADR-0105 D8] Placement intent rides the invitation better-auth already
   * creates, so acceptance can apply it right after the membership
   * (`additionalFields` is better-auth's own extension seam — no shadow
   * table to keep in sync).
   *
   * These ARE client-suppliable (input stays on) because a placement intent
   * is a REQUEST, not an authority: the `beforeCreateInvitation` hook runs
   * unconditionally and authorizes the unit, the positions, or both against the ISSUER's `adminScope`
   * (ADR-0090 D12) via the `invitation-placement` service, rejecting the whole
   * invitation when the unit is outside their subtree or a position
   * distributes a set they may not hand out. Marking them `input: false`
   * instead would not add safety — it would simply make the feature
   * unreachable, since the hook has no other channel to receive the request.
   */
  additionalFields: {
    businessUnitId: {
      type: 'string',
      required: false,
      fieldName: 'business_unit_id',
    },
    positions: {
      type: 'string[]',
      required: false,
      fieldName: 'positions',
    },
  },
} as const;

// ---------------------------------------------------------------------------
// Organization plugin – session additional fields
// ---------------------------------------------------------------------------

/**
 * Organization plugin adds `activeOrganizationId` (and optionally
 * `activeTeamId`) to the session model. These field mappings are
 * injected via the organization plugin's `schema.session.fields`.
 */
export const AUTH_ORG_SESSION_FIELDS = {
  activeOrganizationId: 'active_organization_id',
  activeTeamId: 'active_team_id',
} as const;

// ---------------------------------------------------------------------------
// Organization plugin – team table (optional, when teams enabled)
// ---------------------------------------------------------------------------

/**
 * better-auth Organization plugin `team` model mapping.
 *
 * | camelCase (better-auth) | snake_case (ObjectStack) |
 * |:------------------------|:-------------------------|
 * | organizationId          | organization_id          |
 * | memberCount             | member_count             |
 * | createdAt               | created_at               |
 * | updatedAt               | updated_at               |
 *
 * better-auth 1.7.0-rc.1 added `memberCount` — the durable seat counter the
 * plugin guard-increments to reserve capacity before inserting a membership
 * row. It is written on EVERY team insert (`memberCount: 0`), so leaving it
 * unmapped made the adapter emit a camelCase `memberCount` column that
 * `sys_team` never provisioned: `organization/create` auto-creates a default
 * team when `teams.enabled`, so org creation 500'd after the org row had
 * already committed. See #3624.
 */
export const AUTH_TEAM_SCHEMA = {
  modelName: SystemObjectName.TEAM, // 'sys_team'
  fields: {
    organizationId: 'organization_id',
    memberCount: 'member_count',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
} as const;

// ---------------------------------------------------------------------------
// Organization plugin – teamMember table (optional, when teams enabled)
// ---------------------------------------------------------------------------

/**
 * better-auth Organization plugin `teamMember` model mapping.
 *
 * | camelCase (better-auth) | snake_case (ObjectStack) |
 * |:------------------------|:-------------------------|
 * | teamId                  | team_id                  |
 * | userId                  | user_id                  |
 * | membershipKey           | membership_key           |
 * | createdAt               | created_at               |
 *
 * `membershipKey` landed with `team.memberCount` in 1.7.0-rc.1: a SHA-256
 * digest of [teamId, userId] the plugin writes on every membership insert and
 * whose UNIQUE constraint collapses concurrent adds. Same failure mode as
 * `memberCount` if left unmapped — a camelCase column no table provisions —
 * so add-team-member 500s. See #3624.
 */
export const AUTH_TEAM_MEMBER_SCHEMA = {
  modelName: SystemObjectName.TEAM_MEMBER, // 'sys_team_member'
  fields: {
    teamId: 'team_id',
    userId: 'user_id',
    membershipKey: 'membership_key',
    createdAt: 'created_at',
  },
} as const;

// ---------------------------------------------------------------------------
// Two-Factor plugin – twoFactor table
// ---------------------------------------------------------------------------

/**
 * better-auth Two-Factor plugin `twoFactor` model mapping.
 *
 * | camelCase (better-auth) | snake_case (ObjectStack)  |
 * |:------------------------|:--------------------------|
 * | backupCodes             | backup_codes              |
 * | userId                  | user_id                   |
 * | failedVerificationCount | failed_verification_count |
 * | lockedUntil             | locked_until              |
 *
 * 1.7 added the lockout pair `failedVerificationCount` / `lockedUntil`: the
 * verify endpoint guard-increments the counter on every wrong code and stamps
 * `lockedUntil` once it crosses `maxFailedAttempts`. Unmapped, those writes
 * addressed camelCase columns `sys_two_factor` never provisioned, so a wrong
 * 2FA code 500'd on the failure path instead of being counted. Found by
 * `better-auth-schema-parity.test.ts` while closing #3624.
 */
export const AUTH_TWO_FACTOR_SCHEMA = {
  modelName: SystemObjectName.TWO_FACTOR, // 'sys_two_factor'
  fields: {
    backupCodes: 'backup_codes',
    userId: 'user_id',
    failedVerificationCount: 'failed_verification_count',
    lockedUntil: 'locked_until',
  },
} as const;

/**
 * Two-Factor plugin adds a `twoFactorEnabled` field to the user model.
 */
export const AUTH_TWO_FACTOR_USER_FIELDS = {
  twoFactorEnabled: 'two_factor_enabled',
} as const;

// ---------------------------------------------------------------------------
// Admin plugin – user/session field additions
// ---------------------------------------------------------------------------

/**
 * Admin plugin adds platform-level admin fields to the `user` model.
 *
 * | camelCase (better-auth) | snake_case (ObjectStack) |
 * |:------------------------|:-------------------------|
 * | banReason               | ban_reason               |
 * | banExpires              | ban_expires              |
 *
 * `role` and `banned` already have matching snake_case names and are
 * therefore omitted from this mapping (better-auth's database hooks
 * read them by the auto-derived column names).
 */
export const AUTH_ADMIN_USER_FIELDS = {
  banReason: 'ban_reason',
  banExpires: 'ban_expires',
} as const;

/**
 * Admin plugin adds an `impersonatedBy` field to the session model
 * recording the operator user id when an admin impersonates someone.
 */
export const AUTH_ADMIN_SESSION_FIELDS = {
  impersonatedBy: 'impersonated_by',
} as const;

// ---------------------------------------------------------------------------
// Phone-number plugin – user field additions (#2766 V1.5)
// ---------------------------------------------------------------------------

/**
 * Phone-number plugin adds sign-in-identifier fields to the `user` model.
 *
 * | camelCase (better-auth) | snake_case (ObjectStack) |
 * |:------------------------|:-------------------------|
 * | phoneNumber             | phone_number             |
 * | phoneNumberVerified     | phone_number_verified    |
 */
export const AUTH_PHONE_NUMBER_USER_FIELDS = {
  phoneNumber: 'phone_number',
  phoneNumberVerified: 'phone_number_verified',
} as const;

// ---------------------------------------------------------------------------
// OAuth Provider plugin – oauthClient table
// ---------------------------------------------------------------------------

/**
 * `@better-auth/oauth-provider` plugin `oauthClient` model mapping.
 *
 * The model name (`oauthClient`) is mapped to the existing
 * `sys_oauth_application` table to preserve data continuity from the
 * deprecated `oidc-provider` plugin.
 *
 * | camelCase (better-auth)    | snake_case (ObjectStack)        |
 * |:---------------------------|:--------------------------------|
 * | clientId                   | client_id                       |
 * | clientSecret               | client_secret                   |
 * | clientDiscoveryId          | client_discovery_id             |
 * | clientCredentialsScopes    | client_credentials_scopes       |
 * | applicationType            | type                            |
 * | skipConsent                | skip_consent                    |
 * | enableEndSession           | enable_end_session              |
 * | subjectType                | subject_type                    |
 * | userId                     | user_id                         |
 * | createdAt                  | created_at                      |
 * | updatedAt                  | updated_at                      |
 * | redirectUris               | redirect_uris                   |
 * | postLogoutRedirectUris     | post_logout_redirect_uris       |
 * | tokenEndpointAuthMethod    | token_endpoint_auth_method      |
 * | grantTypes                 | grant_types                     |
 * | responseTypes              | response_types                  |
 * | requirePKCE                | require_pkce                    |
 * | softwareId                 | software_id                     |
 * | softwareVersion            | software_version                |
 * | softwareStatement          | software_statement              |
 * | referenceId                | reference_id                    |
 * | jwksUri                    | jwks_uri                        |
 * | backchannelLogoutUri       | backchannel_logout_uri          |
 * | backchannelLogoutSessionRequired | backchannel_logout_session_required |
 * | dpopBoundAccessTokens      | dpop_bound_access_tokens        |
 *
 * The last three rows arrived with the stable 1.7 line (#3002), and two of
 * them are new columns rather than renames:
 *
 *   - `applicationType` is the OIDC `application_type` and is the stable
 *     spelling of the field `1.7.0-rc.2` called `type` — it maps onto the
 *     EXISTING `type` column, so no data moves and the column keeps its
 *     meaning. Left unmapped it resolves to a column named `applicationType`,
 *     which `sys_oauth_application` does not have.
 *   - `clientDiscoveryId` and `clientCredentialsScopes` are genuinely new
 *     upstream fields; both are declared on `sys_oauth_application`.
 *
 * `oauth-provider-schema-parity.test.ts` is the gate: it resolves every model
 * field the way the adapter does (`field.fieldName ?? key`) and fails when the
 * resolved column is not declared. A camelCase name in its failure output
 * means the mapping is missing, not just the column.
 */
export const AUTH_OAUTH_CLIENT_SCHEMA = {
  modelName: SystemObjectName.OAUTH_APPLICATION, // 'sys_oauth_application'
  fields: {
    clientId: 'client_id',
    clientSecret: 'client_secret',
    clientDiscoveryId: 'client_discovery_id',
    clientCredentialsScopes: 'client_credentials_scopes',
    applicationType: 'type',
    skipConsent: 'skip_consent',
    enableEndSession: 'enable_end_session',
    subjectType: 'subject_type',
    userId: 'user_id',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    redirectUris: 'redirect_uris',
    postLogoutRedirectUris: 'post_logout_redirect_uris',
    tokenEndpointAuthMethod: 'token_endpoint_auth_method',
    grantTypes: 'grant_types',
    responseTypes: 'response_types',
    requirePKCE: 'require_pkce',
    softwareId: 'software_id',
    softwareVersion: 'software_version',
    softwareStatement: 'software_statement',
    referenceId: 'reference_id',
    jwksUri: 'jwks_uri',
    backchannelLogoutUri: 'backchannel_logout_uri',
    backchannelLogoutSessionRequired: 'backchannel_logout_session_required',
    dpopBoundAccessTokens: 'dpop_bound_access_tokens',
  },
} as const;

/**
 * @deprecated Use {@link AUTH_OAUTH_CLIENT_SCHEMA}. Retained as an alias for
 * historical imports; the new package renamed `oauthApplication` → `oauthClient`.
 */
export const AUTH_OAUTH_APPLICATION_SCHEMA = AUTH_OAUTH_CLIENT_SCHEMA;

// ---------------------------------------------------------------------------
// OAuth Provider plugin – oauthAccessToken table
// ---------------------------------------------------------------------------

/**
 * `@better-auth/oauth-provider` plugin `oauthAccessToken` model mapping.
 *
 * In the new package, access tokens and refresh tokens are stored in
 * **separate** models. `oauthAccessToken` no longer carries a refresh token;
 * see {@link AUTH_OAUTH_REFRESH_TOKEN_SCHEMA} for the companion model.
 *
 * | camelCase (better-auth) | snake_case (ObjectStack)     |
 * |:------------------------|:-----------------------------|
 * | clientId                | client_id                    |
 * | sessionId               | session_id                   |
 * | userId                  | user_id                      |
 * | referenceId             | reference_id                 |
 * | authorizationCodeId     | authorization_code_id        |
 * | requestedUserInfoClaims | requested_user_info_claims   |
 * | refreshId               | refresh_id                   |
 * | expiresAt               | expires_at                   |
 * | createdAt               | created_at                   |
 *
 * (`resources`, `revoked`, and `confirmation` are single-word columns —
 * camelCase equals snake_case, so they need no remap; the columns still
 * exist on `sys_oauth_access_token`.)
 */
export const AUTH_OAUTH_ACCESS_TOKEN_SCHEMA = {
  modelName: SystemObjectName.OAUTH_ACCESS_TOKEN, // 'sys_oauth_access_token'
  fields: {
    clientId: 'client_id',
    sessionId: 'session_id',
    userId: 'user_id',
    referenceId: 'reference_id',
    authorizationCodeId: 'authorization_code_id',
    requestedUserInfoClaims: 'requested_user_info_claims',
    refreshId: 'refresh_id',
    expiresAt: 'expires_at',
    createdAt: 'created_at',
  },
} as const;

// ---------------------------------------------------------------------------
// OAuth Provider plugin – oauthRefreshToken table
// ---------------------------------------------------------------------------

/**
 * `@better-auth/oauth-provider` plugin `oauthRefreshToken` model mapping.
 *
 * Refresh tokens are linked to a session (via `session_id`) and to the
 * issuing client. Each access token rotation produces a new refresh-token
 * row.
 *
 * | camelCase (better-auth)  | snake_case (ObjectStack)     |
 * |:-------------------------|:-----------------------------|
 * | clientId                 | client_id                    |
 * | sessionId                | session_id                   |
 * | userId                   | user_id                      |
 * | referenceId              | reference_id                 |
 * | authorizationCodeId      | authorization_code_id        |
 * | requestedUserInfoClaims  | requested_user_info_claims   |
 * | expiresAt                | expires_at                   |
 * | createdAt                | created_at                   |
 * | rotatedAt                | rotated_at                   |
 * | rotationReplayResponse   | rotation_replay_response     |
 * | rotationReplayExpiresAt  | rotation_replay_expires_at   |
 * | authTime                 | auth_time                    |
 *
 * (`resources`, `revoked`, and `confirmation` are single-word columns —
 * camelCase equals snake_case, so they need no remap.)
 */
export const AUTH_OAUTH_REFRESH_TOKEN_SCHEMA = {
  modelName: SystemObjectName.OAUTH_REFRESH_TOKEN, // 'sys_oauth_refresh_token'
  fields: {
    clientId: 'client_id',
    sessionId: 'session_id',
    userId: 'user_id',
    referenceId: 'reference_id',
    authorizationCodeId: 'authorization_code_id',
    requestedUserInfoClaims: 'requested_user_info_claims',
    expiresAt: 'expires_at',
    createdAt: 'created_at',
    rotatedAt: 'rotated_at',
    rotationReplayResponse: 'rotation_replay_response',
    rotationReplayExpiresAt: 'rotation_replay_expires_at',
    authTime: 'auth_time',
  },
} as const;

// ---------------------------------------------------------------------------
// OAuth Provider plugin – oauthConsent table
// ---------------------------------------------------------------------------

/**
 * `@better-auth/oauth-provider` plugin `oauthConsent` model mapping.
 *
 * The new package dropped the boolean `consentGiven` flag — the presence of
 * a row implies consent was given for the listed scopes. Its `referenceId`
 * column holds the organization the consent binds (the consenting session's
 * active organization, written through `postLogin.consentReferenceId` in
 * `auth-manager.ts`), never a client-supplied value.
 *
 * | camelCase (better-auth) | snake_case (ObjectStack)   |
 * |:------------------------|:---------------------------|
 * | clientId                | client_id                  |
 * | userId                  | user_id                    |
 * | referenceId             | reference_id               |
 * | requestedUserInfoClaims | requested_user_info_claims |
 * | createdAt               | created_at                 |
 * | updatedAt               | updated_at                 |
 *
 * (`resources` is a single-word column — no remap needed.)
 */
export const AUTH_OAUTH_CONSENT_SCHEMA = {
  modelName: SystemObjectName.OAUTH_CONSENT, // 'sys_oauth_consent'
  fields: {
    clientId: 'client_id',
    userId: 'user_id',
    referenceId: 'reference_id',
    requestedUserInfoClaims: 'requested_user_info_claims',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
} as const;

// ---------------------------------------------------------------------------
// OAuth Provider plugin – oauthResource / oauthClientResource /
// oauthClientAssertion tables (new in @better-auth/oauth-provider 1.7)
// ---------------------------------------------------------------------------

/**
 * `@better-auth/oauth-provider` plugin `oauthResource` model mapping.
 *
 * Registry of protected resources (RFC 8707 resource indicators) plus the
 * per-resource token policy. Used by the MCP OAuth track (`resource=<mcp
 * url>` audience binding) and any future resource-server registrations.
 *
 * | camelCase (better-auth)       | snake_case (ObjectStack)            |
 * |:------------------------------|:------------------------------------|
 * | accessTokenTtl                | access_token_ttl                    |
 * | refreshTokenTtl               | refresh_token_ttl                   |
 * | signingAlgorithm              | signing_algorithm                   |
 * | signingKeyId                  | signing_key_id                      |
 * | allowedScopes                 | allowed_scopes                      |
 * | customClaims                  | custom_claims                       |
 * | dpopBoundAccessTokensRequired | dpop_bound_access_tokens_required   |
 * | policyVersion                 | policy_version                      |
 * | createdAt                     | created_at                          |
 * | updatedAt                     | updated_at                          |
 *
 * (`identifier`, `name`, `disabled`, and `metadata` are single-word columns —
 * no remap needed.)
 */
export const AUTH_OAUTH_RESOURCE_SCHEMA = {
  modelName: SystemObjectName.OAUTH_RESOURCE, // 'sys_oauth_resource'
  fields: {
    accessTokenTtl: 'access_token_ttl',
    refreshTokenTtl: 'refresh_token_ttl',
    signingAlgorithm: 'signing_algorithm',
    signingKeyId: 'signing_key_id',
    allowedScopes: 'allowed_scopes',
    customClaims: 'custom_claims',
    dpopBoundAccessTokensRequired: 'dpop_bound_access_tokens_required',
    policyVersion: 'policy_version',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
} as const;

/**
 * `@better-auth/oauth-provider` plugin `oauthClientResource` model mapping.
 *
 * Join table granting a registered client access to a registered resource.
 *
 * | camelCase (better-auth) | snake_case (ObjectStack) |
 * |:------------------------|:-------------------------|
 * | clientId                | client_id                |
 * | resourceId              | resource_id              |
 * | createdAt               | created_at               |
 */
export const AUTH_OAUTH_CLIENT_RESOURCE_SCHEMA = {
  modelName: SystemObjectName.OAUTH_CLIENT_RESOURCE, // 'sys_oauth_client_resource'
  fields: {
    clientId: 'client_id',
    resourceId: 'resource_id',
    createdAt: 'created_at',
  },
} as const;

/**
 * `@better-auth/oauth-provider` plugin `oauthClientAssertion` model mapping.
 *
 * Consumed `private_key_jwt` / `client_secret_jwt` assertion JTIs (RFC 7523
 * replay prevention). The row id IS the consumed jti; `expiresAt` bounds
 * how long it must be remembered.
 *
 * | camelCase (better-auth) | snake_case (ObjectStack) |
 * |:------------------------|:-------------------------|
 * | expiresAt               | expires_at               |
 */
export const AUTH_OAUTH_CLIENT_ASSERTION_SCHEMA = {
  modelName: SystemObjectName.OAUTH_CLIENT_ASSERTION, // 'sys_oauth_client_assertion'
  fields: {
    expiresAt: 'expires_at',
  },
} as const;

// ---------------------------------------------------------------------------
// Device Authorization plugin – deviceCode table
// ---------------------------------------------------------------------------

/**
 * better-auth `device-authorization` plugin `deviceCode` model mapping.
 *
 * Implements RFC 8628 (OAuth 2.0 Device Authorization Grant). Stores
 * pending device-flow requests issued via `POST /device/code`, polled at
 * `POST /device/token`, and approved/denied via `POST /device/{approve,deny}`.
 *
 * | camelCase (better-auth) | snake_case (ObjectStack) |
 * |:------------------------|:-------------------------|
 * | deviceCode              | device_code              |
 * | userCode                | user_code                |
 * | userId                  | user_id                  |
 * | expiresAt               | expires_at               |
 * | lastPolledAt            | last_polled_at           |
 * | pollingInterval         | polling_interval         |
 * | clientId                | client_id                |
 */
export const AUTH_DEVICE_CODE_SCHEMA = {
  modelName: SystemObjectName.DEVICE_CODE, // 'sys_device_code'
  fields: {
    deviceCode: 'device_code',
    userCode: 'user_code',
    userId: 'user_id',
    expiresAt: 'expires_at',
    lastPolledAt: 'last_polled_at',
    pollingInterval: 'polling_interval',
    clientId: 'client_id',
  },
} as const;

/**
 * Builds the `schema` option for better-auth's `twoFactor()` plugin.
 *
 * @returns An object suitable for `twoFactor({ schema: … })`
 */
export function buildTwoFactorPluginSchema() {
  return {
    twoFactor: AUTH_TWO_FACTOR_SCHEMA,
    user: {
      fields: AUTH_TWO_FACTOR_USER_FIELDS,
    },
  };
}

/**
 * Builds the `schema` option for better-auth's `admin()` plugin.
 *
 * The admin plugin extends the user model with `role`/`banned`/`banReason`/
 * `banExpires` and the session model with `impersonatedBy`. Only the
 * snake_case-differing fields are mapped explicitly.
 */
export function buildAdminPluginSchema() {
  return {
    user: {
      fields: AUTH_ADMIN_USER_FIELDS,
    },
    session: {
      fields: AUTH_ADMIN_SESSION_FIELDS,
    },
  };
}

/**
 * Builds the `schema` option for better-auth's `phoneNumber()` plugin
 * (#2766 V1.5). The plugin extends the user model with `phoneNumber` /
 * `phoneNumberVerified`; both differ from their snake_case column names and
 * are mapped explicitly.
 */
export function buildPhoneNumberPluginSchema() {
  return {
    user: {
      fields: AUTH_PHONE_NUMBER_USER_FIELDS,
    },
  };
}

// ---------------------------------------------------------------------------
// Helper: build organization plugin schema option
// ---------------------------------------------------------------------------

/**
 * Builds the `schema` option for better-auth's `organization()` plugin.
 *
 * The organization plugin accepts a `schema` sub-option that allows
 * customising model names and field names for each table it manages.
 * This helper assembles the correct snake_case mappings from the
 * individual `AUTH_*_SCHEMA` constants above.
 *
 * @returns An object suitable for `organization({ schema: … })`
 */
export function buildOrganizationPluginSchema() {
  return {
    organization: AUTH_ORGANIZATION_SCHEMA,
    member: AUTH_MEMBER_SCHEMA,
    invitation: AUTH_INVITATION_SCHEMA,
    team: AUTH_TEAM_SCHEMA,
    teamMember: AUTH_TEAM_MEMBER_SCHEMA,
    session: {
      fields: AUTH_ORG_SESSION_FIELDS,
    },
  };
}

// ---------------------------------------------------------------------------
// JWT plugin – jwks table
// ---------------------------------------------------------------------------

/**
 * better-auth `jwt` plugin `jwks` model mapping.
 *
 * The JWT plugin maintains a small set of rotating asymmetric key pairs
 * used to sign and verify issued JWTs (id_tokens for OIDC, JWT access
 * tokens). It is required by the `@better-auth/oauth-provider` plugin.
 *
 * | camelCase (better-auth) | snake_case (ObjectStack) |
 * |:------------------------|:-------------------------|
 * | publicKey               | public_key               |
 * | privateKey              | private_key              |
 * | createdAt               | created_at               |
 * | expiresAt               | expires_at               |
 */
export const AUTH_JWKS_SCHEMA = {
  modelName: SystemObjectName.JWKS, // 'sys_jwks'
  fields: {
    publicKey: 'public_key',
    privateKey: 'private_key',
    createdAt: 'created_at',
    expiresAt: 'expires_at',
  },
} as const;

/**
 * Builds the `schema` option for better-auth's `jwt()` plugin.
 *
 * @returns An object suitable for `jwt({ schema: … })`
 */
export function buildJwtPluginSchema() {
  return {
    jwks: AUTH_JWKS_SCHEMA,
  };
}

// ---------------------------------------------------------------------------
// Helper: build OAuth provider plugin schema option
// ---------------------------------------------------------------------------

/**
 * Builds the `schema` option for `@better-auth/oauth-provider`'s
 * `oauthProvider()` plugin.
 *
 * The plugin manages four tables: `oauthClient` (registered client apps —
 * mapped to ObjectStack's `sys_oauth_application` table for backwards
 * compatibility), `oauthAccessToken` (issued access tokens),
 * `oauthRefreshToken` (issued refresh tokens, linked to a session), and
 * `oauthConsent` (recorded user consents).
 *
 * @returns An object suitable for `oauthProvider({ schema: … })`
 */
export function buildOauthProviderPluginSchema() {
  return {
    oauthClient: AUTH_OAUTH_CLIENT_SCHEMA,
    oauthAccessToken: AUTH_OAUTH_ACCESS_TOKEN_SCHEMA,
    oauthRefreshToken: AUTH_OAUTH_REFRESH_TOKEN_SCHEMA,
    oauthConsent: AUTH_OAUTH_CONSENT_SCHEMA,
    oauthResource: AUTH_OAUTH_RESOURCE_SCHEMA,
    oauthClientResource: AUTH_OAUTH_CLIENT_RESOURCE_SCHEMA,
    oauthClientAssertion: AUTH_OAUTH_CLIENT_ASSERTION_SCHEMA,
  };
}

/**
 * @deprecated Use {@link buildOauthProviderPluginSchema}. Retained as an
 * alias for callers that imported the previous name during the migration
 * from the deprecated `better-auth/plugins/oidc-provider` plugin.
 */
export const buildOidcProviderPluginSchema = buildOauthProviderPluginSchema;

// ---------------------------------------------------------------------------
// SSO plugin – ssoProvider table (@better-auth/sso)
// ---------------------------------------------------------------------------

// NOTE: there is intentionally no `ssoProvider` mapping constant here, and no
// `buildSsoPluginSchema()`. Each `sys_sso_provider` row is an external
// OIDC/SAML IdP this environment federates login to (the relying-party side —
// ADR-0135 D6's OPEN per-env SSO mechanism); protocol detail lives in JSON blobs
// (`oidc_config` / `saml_config`), so the model itself is thin. Unlike scim
// below, the absence of a mapping is a CHOICE, not a limitation of the
// dependency: `@better-auth/sso@1.7.1` DOES accept a schema option —
// `SSOOptions.schema.ssoProvider.{modelName,fields,additionalFields}` exists
// and the runtime honours it (measured 2026-08-19, #8224) — so a mapping COULD
// be handed to `sso({ schema })`. It deliberately is not (#10074, ruling A —
// do not rewire the seam): the bridge lives at the ADAPTER layer, where
// AUTH_MODEL_TO_PROTOCOL maps `ssoProvider` → `sys_sso_provider` and the
// adapter's mechanical camelCase → snake_case field resolution
// (objectql-adapter.ts) owns every column name — a rule total by
// construction, where a hand-maintained per-field list is covered only if
// someone remembers to update it. That layer is pinned by the dedicated
// sso/scim block in better-auth-schema-parity.test.ts.
//
// `domainVerified` (ADR-0135 D6): with `sso({ domainVerification: { enabled:
// true } })` — the shape `OS_SSO_DOMAIN_VERIFICATION` turns on — the plugin
// writes an eighth `ssoProvider` field, `domainVerified` (DNS
// domain-ownership proof), which the adapter rule resolves to
// `domain_verified`, declared on the `sys_sso_provider` platform object so
// the env can surface a verified/unverified badge. The one-time
// `domainVerificationToken` is NOT a provider column — it lives in the
// verification table and is returned only from request-domain-verification.
// (The parity block constructs bare `sso()`, whose 7 declared fields exclude
// `domainVerified`, so this eighth column rests on the platform-object
// declaration plus the mechanical rule.)
//
// A mapping constant here would be a SECOND declaration of adapter-owned
// column names that nothing reads and nothing enforces — it could drift from
// the live ones with every gate green, and the next reader could not tell
// which was authoritative (ADR-0049 enforce-or-remove); one was removed for
// exactly that reason, mirroring the scim sibling below. Do not re-add one
// unless it is actually handed to `sso({ schema })` — the one trigger #10074
// named that would justify that rewiring is sso needing `additionalFields`,
// which has no adapter-layer equivalent.
//
// That trigger has now fired, for `additionalFields` ONLY: the per-provider
// sign-in toggles `allowIdpInitiated` / `allowJit` and the OIDC userinfo
// opt-out `skipUserInfo` (`sso-sign-in-options.ts`) are handed to
// `sso({ schema: { ssoProvider: { additionalFields } } })`. No `modelName` and
// no `fields` map go with them, so the adapter rule above still owns every
// column name (`allow_idp_initiated`, `allow_jit`, `skip_user_info`), declared
// on the `sys_sso_provider` platform object.

// ---------------------------------------------------------------------------
// SCIM plugin – scim* tables (@better-auth/scim)
// ---------------------------------------------------------------------------

// NOTE: there is intentionally no scim mapping constant here, and no
// `buildScimPluginSchema()`. `@better-auth/scim` hardcodes its models and exposes
// NO `schema` option — still true of the installed stable `@better-auth/scim@1.7.12`
// (re-read 2026-10-21 for #25096: `SCIMOptions` declares no `schema` / `modelName` / `fields`
// member at all — its six members are still connections, authentication,
// managedConnections, identity, projection, compatibility; measured 2026-08-19 on
// the rc, re-measured 2026-08-27 on stable 1.7.1, again 2026-08-31 on 1.7.2 for
// #13940, again on 1.7.3 with the family lift, and on 1.7.12 with #25096), so
// there is nowhere to hand one. This is no longer true
// of `@better-auth/sso@1.7.1`, which now accepts one (#8224) — for scim, and for
// scim alone, the ADAPTER layer is the only available route.
//
// The `sys_scim_*` column names are therefore owned by that adapter layer
// alone: AUTH_MODEL_TO_PROTOCOL + the camelCase → snake_case field resolution in
// objectql-adapter.ts, pinned by the sso/scim block in
// better-auth-schema-parity.test.ts. A copy of those names here would be a
// SECOND declaration of one contract that nothing reads and nothing enforces —
// it could drift from the live one with every gate green, and the next reader
// could not tell which was authoritative (ADR-0049 enforce-or-remove). Do not
// re-add one unless the plugin grows a `schema` option AND it is passed there.
// See ADR-0134.

// ---------------------------------------------------------------------------
// Helper: build device-authorization plugin schema option
// ---------------------------------------------------------------------------

/**
 * Builds the `schema` option for better-auth's `deviceAuthorization()` plugin.
 *
 * The plugin manages a single `deviceCode` table tracking pending RFC 8628
 * device-flow requests. This helper returns the snake_case mappings that
 * point the plugin at ObjectStack's `sys_device_code` object.
 *
 * @returns An object suitable for `deviceAuthorization({ schema: … })`
 */
export function buildDeviceAuthorizationPluginSchema() {
  return {
    deviceCode: AUTH_DEVICE_CODE_SCHEMA,
  };
}
