// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';

/**
 * Better-Auth Configuration Protocol
 * 
 * Defines the configuration required to initialize the Better-Auth kernel.
 * Used in server-side configuration injection.
 */

import { lazySchema } from '../shared/lazy-schema';
import { retiredKey } from '../shared/retired-key';

export const AuthPluginConfigSchema = lazySchema(() => z.object({
  organization: z.boolean().default(true).describe('Enable Organization/Teams support (frontend AuthProvider expects this enabled)'),
  twoFactor: z.boolean().default(false).describe('Enable 2FA'),
  passkeys: z.boolean().default(false).describe('Enable Passkey support'),
  passwordRejectBreached: z.boolean().default(false).describe(
    "Reject passwords found in the Have I Been Pwned breach corpus (enables better-auth's haveibeenpwned plugin)",
  ),
  magicLink: z.boolean().default(false).describe('Enable Magic Link login'),
  /**
   * Enable better-auth's `oidc-provider` plugin so that ObjectStack itself
   * acts as an OpenID Connect Identity Provider for downstream applications.
   *
   * When enabled, the server exposes the standard OIDC endpoints under the
   * configured auth route (e.g. `/api/v1/auth/.well-known/openid-configuration`,
   * `/oauth2/authorize`, `/oauth2/token`, `/oauth2/userinfo`,
   * `/oauth2/register`, `/oauth2/consent`, `/oauth2/endsession`). Four
   * data-plane tables (`sys_oauth_application`, `sys_oauth_access_token`,
   * `sys_oauth_refresh_token`, `sys_oauth_consent`) back the registered
   * OAuth clients, issued tokens, and recorded user consents.
   *
   * Backed by `@better-auth/oauth-provider` (the standalone replacement for
   * the deprecated `better-auth/plugins/oidc-provider` plugin).
   */
  oidcProvider: z.boolean().default(false).describe(
    'Enable the OpenID Connect provider plugin (acts as an OIDC IdP)',
  ),
  /**
   * Allow OAuth 2.0 Dynamic Client Registration (RFC 7591) against the
   * embedded authorization server (`POST /oauth2/register`, unauthenticated).
   *
   * DCR is what lets a *generic* MCP client (claude.ai custom connectors,
   * Claude Desktop, Claude Code) connect self-serve to ANY deployment: since
   * every deployment is its own authorization server, clients cannot ship
   * pre-registered client IDs — they must be able to register themselves.
   *
   * Tri-state on purpose: when left UNSET it follows the MCP server surface
   * (`OS_MCP_SERVER_ENABLED`) — on when MCP is on, off otherwise. Set it (or
   * the `OS_OIDC_DCR_ENABLED` env var, which wins) to force either way.
   */
  dynamicClientRegistration: z.boolean().optional().describe(
    'Allow unauthenticated RFC 7591 Dynamic Client Registration (default: follows OS_MCP_SERVER_ENABLED)',
  ),
  /**
   * Enable better-auth's `device-authorization` plugin so that CLIs and
   * other input-constrained devices can sign in via the standard
   * RFC 8628 OAuth 2.0 Device Authorization Grant.
   *
   * Endpoints exposed under the auth route:
   *   - `POST /device/code`     — request device & user codes
   *   - `POST /device/token`    — poll for the issued session token
   *   - `GET  /device`          — verify a user code (status check)
   *   - `POST /device/approve`  — browser-side approve (signed-in user)
   *   - `POST /device/deny`     — browser-side deny (signed-in user)
   *
   * Persists pending requests in the `sys_device_code` table.
   */
  deviceAuthorization: z.boolean().default(false).describe(
    'Enable RFC 8628 Device Authorization Grant (CLI / TV-style login)',
  ),
  /**
   * Enable better-auth's `admin` plugin so platform admins can create users,
   * impersonate them for support sessions, and reach better-auth's own admin
   * routes (`set-role`, `list-users`, …).
   *
   * Endpoints under the auth route that need it:
   *   - `POST /admin/create-user` (answers `501 NOT_IMPLEMENTED` without it)
   *   - `POST /admin/impersonate-user` / `POST /admin/stop-impersonating`
   *   - `POST /admin/set-role`
   *   - `POST /admin/remove-user`
   *   - `GET /admin/list-users` / `POST /admin/list-user-sessions`
   *   - `POST /admin/revoke-user-session(s)`
   *
   * Served with the plugin off as well as on, as ObjectStack mounts rather
   * than the plugin's own routes: `POST /admin/ban-user` /
   * `POST /admin/unban-user`, `POST /admin/unlock-user` and
   * `POST /admin/set-user-password`.
   *
   * The plugin augments `sys_user` with `role`, `banned`, `ban_reason`,
   * `ban_expires` and `sys_session` with `impersonated_by`. These columns
   * are mapped to snake_case by `buildAdminPluginSchema()`.
   *
   * The ObjectStack mounts, `create-user`, `remove-user` and the rebuilt
   * `impersonate-user` run the ADR-0068 platform-admin gate; the vendor routes
   * left as better-auth ships them (`set-role`, `list-users`, …) keep
   * better-auth's own check of the legacy `user.role` scalar. The exception is
   * `stop-impersonating`, which is neither: better-auth admits it on the
   * impersonated session together with the signed `admin_session` cookie
   * that `impersonate-user` set.
   *
   * Tri-state on purpose (#13816, maintainer ruling 2026-09-01): when left
   * UNSET, effective SCIM decides — SCIM provisioning forces the admin
   * plugin on, because SCIM's `active:false` deprovisioning path runs
   * through the admin plugin's ban/unban (ADR-0134); without effective
   * SCIM, unset means off. An EXPLICIT `true` mounts the plugin
   * unconditionally. An EXPLICIT `false` declines the admin surface — and
   * because of the ADR-0134 coupling, `false` beside effective SCIM is a
   * contradiction plugin-auth REFUSES loudly at construction time (a
   * documented conflict instead of silently forcing admin on): accept the
   * admin plugin, or disable SCIM.
   */
  admin: z.boolean().optional().describe(
    'Enable the better-auth admin plugin: create-user, impersonation and the vendor admin routes (set-role, list-users, …). ' +
    'Ban/unban, unlock and set-password are served without it. ' +
    'Unset: forced on by effective SCIM (ADR-0134), otherwise off. An explicit false beside ' +
    'effective SCIM is a conflict refused at construction time.',
  ),
  /**
   * Enable better-auth's `phone-number` plugin so a phone number is a
   * first-class sign-in identifier (#2766 V1.5). The phone+password surface
   * (`POST /sign-in/phone-number`) always works; the OTP flows
   * (`/phone-number/send-otp` + `/verify` for sign-in/verification,
   * `/phone-number/request-password-reset` + `/reset-password` for
   * self-service reset) additionally require a configured SMS delivery
   * service (`@objectstack/service-sms`, #2780) and stay loudly NOT_SUPPORTED
   * without one. Employees without an email address are created with a
   * generated placeholder address (never a real recipient — see
   * placeholder-email.ts) and sign in with phone + password or phone OTP.
   *
   * The plugin augments `sys_user` with `phone_number` (unique) and
   * `phone_number_verified`, mapped to snake_case by
   * `buildPhoneNumberPluginSchema()`.
   */
  phoneNumber: z.boolean().default(false).describe(
    'Enable phone-number sign-in (phone + password; OTP sign-in/reset when an SMS service is configured)',
  ),
  /**
   * Enable the SCIM 2.0 Service Provider (`@better-auth/scim`) so an external
   * IdP (Okta, Entra, …) can auto-provision and deprovision this
   * environment's users.
   *
   * Tri-state on purpose (#13439): when left UNSET, the `OS_SCIM_ENABLED`
   * env var decides (absent ⇒ off), preserving the operator's ability to
   * toggle SCIM per environment without touching the application bundle. An
   * EXPLICIT value here wins over the env var — this is the declared way for
   * the code that constructs the auth plugin to state a value the deployment
   * env cannot silently outrank (maintainer ruling 2026-08-31; note this is
   * the opposite precedence from `dynamicClientRegistration`'s documented
   * env-wins behaviour, deliberately).
   *
   * Enabling SCIM (from either source) also forces the better-auth `admin`
   * plugin on when `admin` is left unset — SCIM's `active:false` →
   * ban/unban runs through it (ADR-0134). An explicit `admin: false` beside
   * effective SCIM is a contradiction refused at construction time (#13816
   * — see `admin`).
   */
  scim: z.boolean().optional().describe(
    'Enable the SCIM 2.0 provisioning surface. Unset: OS_SCIM_ENABLED decides (absent = off); ' +
    'an explicit value wins over the env var. Effective SCIM forces the admin plugin on when admin ' +
    'is unset; an explicit admin: false beside effective SCIM is refused at construction time.',
  ),
  /**
   * Enable enterprise SSO (`@better-auth/sso`): domain-routed sign-in against
   * operator-registered OIDC/SAML identity providers (`/sign-in/sso`,
   * `sys_sso_provider`).
   *
   * Tri-state on purpose (#13439): when left UNSET, the `OS_SSO_ENABLED` env
   * var decides (absent ⇒ off). An EXPLICIT value here wins over the env var
   * (maintainer ruling 2026-08-31 — see `scim` for the precedence rationale).
   */
  sso: z.boolean().optional().describe(
    'Enable enterprise SSO (domain-routed OIDC/SAML sign-in). Unset: OS_SSO_ENABLED decides ' +
    '(absent = off); an explicit value wins over the env var.',
  ),
  /**
   * Enable opt-in DNS domain-verification for external SSO providers
   * (ADR-0135 D6): mounts `/sso/{request-domain-verification,verify-domain}`
   * and enforces the hard "provider domain must be DNS-verified to log in"
   * gate. Only honored when the SSO plugin itself is enabled (see `sso`).
   *
   * Tri-state on purpose (#13439): when left UNSET, the
   * `OS_SSO_DOMAIN_VERIFICATION` env var decides (absent ⇒ off). An EXPLICIT
   * value here wins over the env var (maintainer ruling 2026-08-31).
   */
  ssoDomainVerification: z.boolean().optional().describe(
    'Enable DNS domain-verification for SSO providers (requires sso). Unset: OS_SSO_DOMAIN_VERIFICATION ' +
    'decides (absent = off); an explicit value wins over the env var.',
  ),
}));

/**
 * Mutual TLS (mTLS) Configuration Schema
 * 
 * Enables client certificate authentication for zero-trust architectures.
 */
export const MutualTLSConfigSchema = lazySchema(() => z.object({
  /** Enable mutual TLS authentication */
  enabled: z.boolean()
    .default(false)
    .describe('Enable mutual TLS authentication'),

  /** Require client certificates for all connections */
  clientCertRequired: z.boolean()
    .default(false)
    .describe('Require client certificates for all connections'),

  /** PEM-encoded CA certificates or file paths for trust validation */
  trustedCAs: z.array(z.string())
    .describe('PEM-encoded CA certificates or file paths'),

  /** Certificate Revocation List URL */
  crlUrl: z.string()
    .optional()
    .describe('Certificate Revocation List (CRL) URL'),

  /** Online Certificate Status Protocol URL */
  ocspUrl: z.string()
    .optional()
    .describe('Online Certificate Status Protocol (OCSP) URL'),

  /** Certificate validation strictness level */
  certificateValidation: z.enum(['strict', 'relaxed', 'none'])
    .describe('Certificate validation strictness level'),

  /** Allowed Common Names on client certificates */
  allowedCNs: z.array(z.string())
    .optional()
    .describe('Allowed Common Names (CN) on client certificates'),

  /** Allowed Organizational Units on client certificates */
  allowedOUs: z.array(z.string())
    .optional()
    .describe('Allowed Organizational Units (OU) on client certificates'),

  /** Certificate pinning configuration */
  pinning: z.object({
    /** Enable certificate pinning */
    enabled: z.boolean().describe('Enable certificate pinning'),
    /** Array of pinned certificate hashes */
    pins: z.array(z.string()).describe('Pinned certificate hashes'),
  })
    .optional()
    .describe('Certificate pinning configuration'),
}));

export type MutualTLSConfig = z.input<typeof MutualTLSConfigSchema>;
/** Post-parse shape of {@link MutualTLSConfig} — defaults applied, transforms run (ADR-0122). */
export type MutualTLSConfigParsed = z.infer<typeof MutualTLSConfigSchema>;

/**
 * Social / OAuth Provider Configuration
 *
 * Maps provider id → { clientId, clientSecret, ... }.
 * Keys must match Better-Auth built-in provider names (google, github, etc.).
 */
export const SocialProviderConfigSchema = lazySchema(() => z.record(
  z.string(),
  z.object({
    clientId: z.string().describe('OAuth Client ID'),
    clientSecret: z.string().describe('OAuth Client Secret'),
    enabled: z.boolean().default(true).describe('Enable this provider (default: true)'),
    scope: z.array(z.string()).optional().describe('Additional OAuth scopes'),
  }).catchall(z.unknown()),
).optional().describe(
  'Social/OAuth provider map forwarded to better-auth socialProviders. ' +
  'Keys are provider ids (google, github, apple, …).'
));

/**
 * OIDC / Generic OAuth2 Provider Configuration
 *
 * Used for enterprise SSO via better-auth's genericOAuth plugin.
 * Supports any OIDC-compliant provider (Okta, Azure AD, Keycloak, etc.)
 * by specifying a discovery URL.
 */
export const OidcProviderConfigSchema = lazySchema(() => z.object({
  providerId: z.string().describe('Unique identifier for this provider (e.g., okta, azure-ad)'),
  name: z.string().optional().describe('Display name shown in the UI (defaults to providerId)'),
  discoveryUrl: z.string().optional().describe(
    'OIDC discovery URL (.well-known/openid-configuration). ' +
    'When provided, authorizationUrl/tokenUrl/userInfoUrl are fetched automatically.'
  ),
  issuer: z.string().optional().describe('Expected issuer identifier for token validation'),
  authorizationUrl: z.string().optional().describe('OAuth2 authorization endpoint (optional if discoveryUrl is set)'),
  tokenUrl: z.string().optional().describe('OAuth2 token endpoint (optional if discoveryUrl is set)'),
  userInfoUrl: z.string().optional().describe('OAuth2 userinfo endpoint (optional if discoveryUrl is set)'),
  clientId: z.string().describe('OAuth2 client ID'),
  clientSecret: z.string().describe('OAuth2 client secret'),
  scopes: z.array(z.string()).optional().describe('Requested scopes (default: openid email profile)'),
  pkce: z.boolean().optional().describe('Enable PKCE (recommended for public clients)'),
  // Same value shape as `iconUrl` on the marketplace package schemas
  // (`marketplace/package.zod.ts`): an absolute image URL, never a Lucide icon
  // name — an identity provider's mark is a vendor logo no icon set carries.
  iconUrl: z.string().url().optional().describe(
    'Absolute URL of the image drawn on this provider\'s sign-in button (e.g. an https: or data: URL of an SVG or ' +
    'square raster; drawn at 16 px). Served unchanged in the public auth config; when absent the button draws ' +
    'its default mark. The Console serves only https: or data: images here: its content security policy blocks ' +
    'a plain http: URL on another origin, and the button then draws its default mark.'
  ),
  // ADR-0166 D2: the two DATA keys of the runtime provider fields. The three
  // functions (`getToken`, `getUserInfo`, `accountSubject`) are code and live
  // on plugin-auth's own entry type, never here: no settings store or
  // environment variable can carry them. Nothing parses this schema when the
  // server runs; plugin-auth's entry validation refuses a bad entry at start.
  authorizationUrlParams: z.record(z.string(), z.string()).optional().describe(
    'Extra query parameters added to this provider\'s authorization URL (e.g. a vendor\'s own app id parameter). ' +
    'A default, not a guarantee: a sign-in or link request that carries a parameter of the same name wins. ' +
    'Naming a parameter the sign-in flow sets itself (state, client_id, redirect_uri, response_type, ' +
    'code_challenge, code_challenge_method, nonce, scope) is refused when the server starts.'
  ),
  disableSignUp: z.boolean().optional().describe(
    'When true this provider never creates a person: an identity bound to no account whose address matches ' +
    'no person is sent back to the sign-in page with error=signup_disabled, under every audience posture and ' +
    'whatever invitation is pending. An identity whose address matches an existing person follows the implicit ' +
    'account-linking rules, which this key does not change; an identity already bound to an account signs that ' +
    'person in. A provider entry never meets the audience gate, so this is the only stop on it creating people.'
  ),
  // ADR-0166 D1. Read by plugin-auth, never forwarded to better-auth; the key
  // and every rule that enforces it landed together (ADR-0049).
  linkByIdentity: z.boolean().optional().describe(
    'Let a signed-in person link this provider\'s identity to their own account even when the identity carries ' +
    'another email address, or none (a placeholder). Only an explicit link from the person\'s own session binds; ' +
    'an implicit link through this provider is always refused, and it signs in only the person a binding names. ' +
    'Requires disableSignUp: true on the same entry (refused at start otherwise), and the provider is trusted ' +
    'automatically. Every other provider keeps the rule that a linked identity has the account\'s own address.'
  ),
}).describe('OIDC / Generic OAuth2 provider configuration for enterprise SSO'));

export const OidcProvidersConfigSchema = lazySchema(() => z.array(OidcProviderConfigSchema).optional().describe(
  'List of OIDC/OAuth2 providers for enterprise SSO. ' +
  'Product or enterprise packages can pass this directly or contribute it through auth:configure.'
));

export type OidcProviderConfig = z.input<typeof OidcProviderConfigSchema>;
export type OidcProvidersConfig = z.input<typeof OidcProvidersConfigSchema>;


/**
 * The prescription `EmailAndPasswordConfig.revokeSessionsOnPasswordReset`'s
 * tombstone carries. plugin-auth's entry guard (`password-reset-ends-sessions.ts`)
 * answers a host configuration that never passed this schema with the same
 * text, so both doors say the same thing.
 */
export const REVOKE_SESSIONS_ON_PASSWORD_RESET_RETIRED =
  '`emailAndPassword.revokeSessionsOnPasswordReset` was removed in @objectstack/spec 18 '
  + '(ADR-0049 enforce-or-remove) — it could hold only one value: a completed password reset '
  + 'always ends every session the account holds, on every reset door, and no setting turns '
  + 'that off. Delete the key; nothing replaces it.';

export const EmailAndPasswordConfigSchema = lazySchema(() => z.object({
  enabled: z.boolean().default(true).describe('Enable email/password auth'),
  disableSignUp: z.boolean().optional().describe('Disable new user registration via email/password'),
  requireEmailVerification: z.boolean().optional().describe(
    'Require email verification before creating a session'
  ),
  minPasswordLength: z.number().optional().describe('Minimum password length (default 8)'),
  maxPasswordLength: z.number().optional().describe('Maximum password length (default 128)'),
  // `externalVocabulary` mirror (#14478 ruling B): this object's own describe
  // says its options are "forwarded to better-auth", and every live sibling
  // here is a better-auth option name verbatim, forwarded under that name by
  // plugin-auth's auth instance (`disableSignUp`, `requireEmailVerification`,
  // `minPasswordLength`, `maxPasswordLength`, `autoSignIn`). A key that is
  // forwarded by name cannot be renamed without breaking the forwarding.
  resetPasswordTokenExpiresIn: z.number().optional().describe(
    'Reset-password token TTL in seconds (default 3600)'
  ).meta({ externalVocabulary: 'better-auth `emailAndPassword.resetPasswordTokenExpiresIn`' }),
  autoSignIn: z.boolean().optional().describe('Auto sign-in after sign-up (default true)'),
  // RETIRED (#29909, ADR-0049 enforce-or-remove): a completed self-service
  // password reset always ends every session the account holds, on every reset
  // door, and no setting turns that off (maintainer ruling on #29909). After
  // plugin-auth made the behaviour unconditional the key could hold one value
  // only, so it is a tombstone: authoring it is a `tsc` error and a parse
  // error carrying the prescription. plugin-auth still sets better-auth's own
  // option of this name itself (`auth-manager-auth-instance.ts`), and refuses
  // this key at any value where a host configuration enters the manager
  // unparsed (`password-reset-ends-sessions.ts`). No ADR-0087 D2 conversion:
  // this is host plugin configuration, not a stack collection member or a
  // stored row. D3 record: `email-and-password-revoke-sessions-on-reset-retired`.
  revokeSessionsOnPasswordReset: retiredKey(REVOKE_SESSIONS_ON_PASSWORD_RESET_RETIRED),
}).optional().describe('Email and password authentication options forwarded to better-auth'));

/**
 * Email Verification Configuration
 */
export const EmailVerificationConfigSchema = lazySchema(() => z.object({
  sendOnSignUp: z.boolean().optional().describe(
    'Automatically send verification email after sign-up'
  ),
  sendOnSignIn: z.boolean().optional().describe(
    'Send verification email on sign-in when not yet verified'
  ),
  autoSignInAfterVerification: z.boolean().optional().describe(
    'Auto sign-in the user after email verification'
  ),
  // `externalVocabulary` mirror (#14478 ruling B) — forwarded to better-auth by
  // name, as this object's own describe states.
  expiresIn: z.number().optional().describe(
    'Verification token TTL in seconds (default 3600)'
  ).meta({ externalVocabulary: 'better-auth `emailVerification.expiresIn`' }),
}).optional().describe('Email verification options forwarded to better-auth'));

/**
 * Audience posture — the ONE declaration answering "who may become a user of
 * an app built on this system" (#11739 / epic #11723).
 *
 * Before this existed, the answer was an emergent property of
 * `emailAndPassword.disableSignUp` + `emailVerification` + `ssoOnlyMode` +
 * plugin-auth's `membershipPolicy` + an implicit fallback permission set —
 * five uncoordinated switches whose combined default was open
 * self-registration with no email verification. Nobody chose that combination
 * and no AI-authored app could declare otherwise. The vocabulary is CLOSED
 * (maintainer ruling 2026-08-24, epic #11723) and the undeclared default is
 * the safe end: `invite_only`.
 *
 * Follow the `MembershipPolicy` precedent (`@objectstack/plugin-auth`,
 * reconcile-membership.ts): a runtime value list, an `isX()` entry guard, and
 * a LOUD refusal of off-vocabulary values — never a silent coercion to a
 * permissive branch (its docblock records the fail-open typo that made the
 * precedent exist).
 */
export const AUDIENCE_POSTURES = ['invite_only', 'email_domain', 'open'] as const;

export type AudiencePosture = (typeof AUDIENCE_POSTURES)[number];

/** Type guard over {@link AUDIENCE_POSTURES}. */
export function isAudiencePosture(value: unknown): value is AudiencePosture {
  return (AUDIENCE_POSTURES as readonly string[]).includes(value as string);
}

/**
 * Whether a posture PERMITS self-registration (someone becoming a user by
 * their own act, with no per-user operator act). `invite_only` does not —
 * admission there comes only from an explicit operator-side act (a pending
 * invitation, admin create/import, SCIM provisioning, an operator-registered
 * identity provider). An enterprise SSO provider (`@better-auth/sso`, OIDC or
 * SAML) admits a person with no account and no invitation only when that
 * provider sets `allowJit`; it is off by default.
 */
export function audiencePermitsSelfRegistration(posture: AudiencePosture): boolean {
  return posture === 'email_domain' || posture === 'open';
}

/**
 * One declared email domain: bare lowercase-comparable hostname labels with at
 * least one dot (`acme.com`, `mail.acme.com`). No scheme, no `@`, no leading
 * dot, no wildcard — subdomains are NOT implied and need their own entries
 * (the matching rules are pinned on the enforcement side, plugin-auth's
 * `audience-posture.ts`).
 */
const AUDIENCE_EMAIL_DOMAIN_SHAPE = /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)+$/;

/**
 * The audience declaration. Every invariant here is mirrored — and enforced
 * against the LIVE config — by plugin-auth's entry validation
 * (`assertAudienceConfig`), because this schema guards the authoring surface
 * while the runtime receives plain objects; the two must refuse the same
 * shapes (ADR-0078: a declared-but-inert or domain-gated-but-unverified
 * configuration is refused at declaration, never silently accepted).
 */
export const AudienceConfigSchema = lazySchema(() => z.object({
  /**
   * Who may become a user of this system's apps:
   *
   * - `invite_only` (default): self-registration is CLOSED. A user comes into
   *   existence only through an operator-side act — a pending invitation
   *   (which admits the invitee's own sign-up), admin create-user / bulk
   *   import, SCIM provisioning, or an operator-registered identity provider.
   *   An enterprise SSO provider (`@better-auth/sso`, OIDC or SAML) admits a
   *   person with no account and no invitation only when that provider sets
   *   `allowJit` (`sys_sso_provider.allow_jit`, off by default); a configured
   *   `oidcProviders` entry admits as before.
   * - `email_domain`: self-registration is open ONLY to addresses whose domain
   *   is on {@link allowedEmailDomains}. Email verification is forced on, with
   *   no opt-out.
   * - `open`: anyone may self-register. Email verification is forced on
   *   unless the DEPLOYMENT declares `emailAndPassword.requireEmailVerification:
   *   false` (its stack config, or `OS_AUTH_REQUIRE_EMAIL_VERIFICATION=false`)
   *   — honoured with a boot warning; a value stored only through the settings
   *   console cannot turn it off.
   */
  posture: z.enum(AUDIENCE_POSTURES).default('invite_only').describe(
    'Who may self-register: invite_only (default — operator acts only), ' +
    'email_domain (allowlisted email domains), or open (anyone). ' +
    'email_domain forces email verification on; open forces it on unless the deployment explicitly ' +
    'sets emailAndPassword.requireEmailVerification to false.',
  ),
  /**
   * Required (non-empty) when `posture: 'email_domain'`; refused under any
   * other posture (a domain list that gates nothing is the ADR-0078
   * "declared but inert" defect). Matching is case-insensitive and EXACT per
   * entry — `mail.acme.com` is not admitted by `acme.com`.
   */
  allowedEmailDomains: z.array(
    z.string().regex(
      AUDIENCE_EMAIL_DOMAIN_SHAPE,
      'a domain entry is a bare hostname with at least one dot (e.g. "acme.com") — no scheme, no "@", no wildcard',
    ),
  ).optional().describe(
    'Email domains admitted to self-register under posture email_domain (exact, case-insensitive match; ' +
    'subdomains need their own entries). Required non-empty for email_domain; refused under other postures.',
  ),
  /**
   * The permission set a SELF-REGISTRANT receives, by `sys_permission_set`
   * name. Required whenever the posture permits self-registration — the
   * implicit `member_default` fallback is exactly the undeclared grant this
   * card retires (declaring `member_default` explicitly is fine). Refused for
   * `invite_only` (inert there: invited/provisioned users receive grants from
   * their invitation placement or operator assignment, not from this key).
   * The enforcement side refuses admission when the named set cannot be
   * resolved (dangling declaration ⇒ nobody is admitted ungranted), and
   * refuses `admin_full_access` at entry (a self-registrant must never
   * receive the platform-admin set).
   */
  selfRegistrationPermissionSet: z.string().min(1).optional().describe(
    'Name of the permission set granted to each self-registrant. Required when posture is email_domain or open; ' +
    'refused for invite_only. admin_full_access is refused.',
  ),
}).superRefine((value, ctx) => {
  const posture = value.posture ?? 'invite_only';
  const permitsSelfRegistration = audiencePermitsSelfRegistration(posture);
  if (posture === 'email_domain') {
    if (!value.allowedEmailDomains || value.allowedEmailDomains.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['allowedEmailDomains'],
        message:
          "posture 'email_domain' requires a non-empty allowedEmailDomains list — " +
          'an email-domain gate with no domains admits nobody and reads as misconfiguration, not policy. ' +
          "Declare the domains, or use posture 'invite_only'.",
      });
    }
  } else if (value.allowedEmailDomains !== undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['allowedEmailDomains'],
      message:
        `allowedEmailDomains is only read under posture 'email_domain' — under '${posture}' it would be ` +
        'declared but inert (ADR-0078), and an operator reading it would believe a wall exists that does not. ' +
        'Remove it, or set posture to email_domain.',
    });
  }
  if (value.allowedEmailDomains) {
    const seen = new Set<string>();
    for (let i = 0; i < value.allowedEmailDomains.length; i++) {
      const lowered = value.allowedEmailDomains[i].toLowerCase();
      if (seen.has(lowered)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['allowedEmailDomains', i],
          message: `duplicate domain entry '${value.allowedEmailDomains[i]}' (matching is case-insensitive)`,
        });
      }
      seen.add(lowered);
    }
  }
  if (permitsSelfRegistration) {
    if (!value.selfRegistrationPermissionSet) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['selfRegistrationPermissionSet'],
        message:
          `posture '${posture}' permits self-registration, so the permission set a self-registrant receives ` +
          'must be DECLARED (selfRegistrationPermissionSet) — the implicit member_default fallback is retired ' +
          '(declaring member_default explicitly is allowed).',
      });
    } else if (value.selfRegistrationPermissionSet === 'admin_full_access') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['selfRegistrationPermissionSet'],
        message:
          "selfRegistrationPermissionSet must not be 'admin_full_access' — an unscoped platform-admin grant " +
          'to every self-registrant is never a declarable audience.',
      });
    }
  } else if (value.selfRegistrationPermissionSet !== undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['selfRegistrationPermissionSet'],
      message:
        "selfRegistrationPermissionSet is only read under a posture that permits self-registration — under " +
        "'invite_only' it is declared but inert (ADR-0078). Remove it, or open the posture deliberately.",
    });
  }
}));

export type AudienceConfig = z.input<typeof AudienceConfigSchema>;
/** Post-parse shape of {@link AudienceConfig} — defaults applied, transforms run (ADR-0122). */
export type AudienceConfigParsed = z.infer<typeof AudienceConfigSchema>;

/**
 * Advanced / Low-level Better-Auth Options
 */
export const AdvancedAuthConfigSchema = lazySchema(() => z.object({
  crossSubDomainCookies: z.object({
    enabled: z.boolean().describe('Enable cross-subdomain cookies'),
    additionalCookies: z.array(z.string()).optional().describe('Extra cookies shared across subdomains'),
    domain: z.string().optional().describe(
      'Cookie domain override — defaults to root domain derived from baseUrl'
    ),
  }).optional().describe(
    'Share auth cookies across subdomains (critical for *.example.com multi-tenant)'
  ),
  useSecureCookies: z.boolean().optional().describe('Force Secure flag on cookies'),
  disableCSRFCheck: z.boolean().optional().describe(
    '⚠ Disable CSRF check — security risk, use with caution'
  ),
  cookiePrefix: z.string().optional().describe('Prefix for auth cookie names'),
}).optional().describe('Advanced / low-level Better-Auth options'));

/**
 * One registered native-app URI scheme for the mobile sign-in hand-off
 * (`GET /api/v1/auth/one-time-token/handoff`, see `OneTimeTokenHandoffQuerySchema`).
 *
 * Strict, never normalised: a lowercase RFC 3986 scheme written bare (no `:` or
 * `://` suffix) made of two or more non-empty labels joined by single dots, the
 * first starting with a letter (so `com..app`, `.com.app` and `com.example.` are
 * refused). The dot is RFC 8252 section 7.1's
 * rule that a private-use scheme be a reverse domain name the app's owner
 * controls (`com.example.app`), which is also what keeps two apps on one device
 * from claiming the same scheme and intercepting the token. The rule refuses, by
 * construction, every scheme the hand-off must never redirect to (`http`,
 * `https`, `ws`, `wss`, `javascript`, `data`, `file`, `blob`, `about`,
 * `vbscript`): none contains a dot.
 */
export const TrustedAppSchemeSchema = lazySchema(() => z.string().regex(/^[a-z][a-z0-9+-]*(\.[a-z0-9+-]+)+$/, {
  message:
    'An app scheme is a lowercase reverse-domain URI scheme written bare, e.g. "com.example.app": '
    + 'no ":" or "://" suffix, no uppercase, and two or more non-empty labels joined by single dots, '
    + 'the first starting with a letter (RFC 8252 section 7.1). '
    + 'http, https and other web schemes are never app schemes.',
}).describe(
  'A registered native-app URI scheme: lowercase, reverse-domain (two or more non-empty labels joined by single dots, the first starting with a letter), written bare (e.g. com.example.app)',
));

/**
 * The prescription the `AuthConfig.providers` tombstone carries (ADR-0049).
 * plugin-auth takes its configuration unparsed, so it never refuses the key: it
 * starts, and writes this same text to the server log
 * (`retired-providers-notice.ts`).
 */
export const AUTH_PROVIDERS_RETIRED =
  '`AuthConfig.providers` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — '
  + 'nothing read it, so a provider listed there did not appear on the sign-in page. Delete the key. '
  + 'To offer a provider at sign-in, write it in `socialProviders`, a record keyed by the provider id: '
  + '`socialProviders: { google: { clientId, clientSecret } }`.';

/**
 * A tombstone whose type carries `Mark`, the sentence `tsc` and the editor show
 * an author who writes the key. The mark every `retiredKey()` carries sends its
 * reader to `os validate`, which does not read the options of a plugin instance,
 * so the mark on `providers` below names the replacement. It is written inline
 * there, as `retired-key.ts` asks: a named type would be printed by its name and
 * lose the sentence.
 */
type RetiredAs<Mark> = z.ZodOptional<z.ZodType<Mark, Mark>>;

export const AuthConfigSchema = lazySchema(() => z.object({
  secret: z.string().optional().describe('Encryption secret'),
  baseUrl: z.string().optional().describe('Base URL for auth routes'),
  /**
   * Basename under which the auth UI SPA (Console) is mounted, used to
   * construct absolute redirect URLs for OAuth/OIDC, device-authorization
   * verification, and password-reset emails.
   *
   * Defaults to `/_console` (the standard Console mount point shipped by
   * `@objectstack/console`). Override only if you host Console on a custom
   * path. Trailing slashes are stripped.
   */
  uiBasePath: z.string().default('/_console').describe(
    'Basename where the auth UI (Console) is mounted (default `/_console`)',
  ),
  databaseUrl: z.string().optional().describe('Database connection string'),
  // RETIRED (ADR-0049 enforce-or-remove): an array of `{ id, clientId,
  // clientSecret, scope? }` that no code read; `socialProviders` below is the
  // record the auth plugin forwards to better-auth. A tombstone and not a bare
  // deletion, because this object's `catchall` would take the key in silence.
  // Its entry schema (`AuthProviderConfigSchema`) had no other use and left
  // with it. No ADR-0087 D2 conversion: this is host plugin configuration, not
  // a stack collection member or a stored row. D3 record:
  // `auth-config-providers-array-retired`.
  providers: retiredKey(AUTH_PROVIDERS_RETIRED) as unknown as RetiredAs<{
    '[REMOVED] `providers` was not read by anything. Use `socialProviders`, a record keyed by the provider id.': never;
  }>,
  plugins: AuthPluginConfigSchema.optional(),
  session: z.object({
    // `externalVocabulary` mirror (#14478 ruling B): better-auth's own
    // `session.expiresIn` / `session.updateAge` pair, forwarded by name — the
    // defaults above are that library's defaults (7 days / 1 day).
    expiresIn: z.number().default(60 * 60 * 24 * 7).describe('Session duration in seconds')
      .meta({ externalVocabulary: 'better-auth `session.expiresIn`' }),
    updateAge: z.number().default(60 * 60 * 24).describe('Session update frequency in seconds')
      .meta({ externalVocabulary: 'better-auth `session.updateAge`' }),
  }).optional(),
  trustedOrigins: z.array(z.string()).optional().describe(
    'Trusted origins for CSRF protection. Supports wildcards (e.g. "https://*.example.com"). ' +
    'The baseUrl origin is always trusted implicitly.'
  ),
  /**
   * Native-app URI schemes the mobile sign-in hand-off may redirect a
   * one-time token to (`GET /api/v1/auth/one-time-token/handoff`). Each entry
   * is a {@link TrustedAppSchemeSchema}; an entry that is not is refused, never
   * dropped or rewritten.
   *
   * Absent or empty: no app scheme is registered and the hand-off is not
   * offered. A hand-off whose `redirect_uri` scheme is not on this list
   * (compared case-insensitively) is refused with `400 VALIDATION_ERROR` and
   * NO redirect, so an unregistered scheme never receives a token.
   *
   * Separate from `trustedOrigins` on purpose: an origin listed there is
   * trusted for every redirect better-auth makes, while a scheme listed here
   * is trusted only as the hand-off's destination.
   */
  trustedAppSchemes: z.array(TrustedAppSchemeSchema).optional().describe(
    'Native-app URI schemes the mobile sign-in hand-off may redirect a one-time token to (e.g. ["com.example.app"]). '
    + 'A hand-off to any other scheme is refused with 400 VALIDATION_ERROR and no redirect; absent or empty means the hand-off is not offered',
  ),
  socialProviders: SocialProviderConfigSchema,
  oidcProviders: OidcProvidersConfigSchema,
  emailAndPassword: EmailAndPasswordConfigSchema,
  emailVerification: EmailVerificationConfigSchema,
  /**
   * Audience posture (#11739) — who may become a user of this system's
   * apps. Undeclared ⇒ `invite_only` (the safe default; maintainer ruling
   * 2026-08-24 on epic #11723 — no legacy/undeclared limbo).
   *
   * Cross-field invariant, enforced by plugin-auth at config entry (this
   * schema cannot see `emailAndPassword` from inside the sub-object, and the
   * runtime receives plain objects): a posture that permits self-registration
   * (`email_domain` / `open`) FORCES `emailAndPassword.requireEmailVerification`
   * on by default.
   *
   * - `email_domain`: an explicit `requireEmailVerification: false` is refused
   *   loudly at boot (an unverified allowlisted-domain signup is colleague
   *   impersonation; it makes the domain gate decorative).
   * - `open`: an explicit `false` declared by the deployment (this config, or
   *   `OS_AUTH_REQUIRE_EMAIL_VERIFICATION=false`) is honoured, with one boot
   *   warning, and `getPublicConfig()` advertises the value actually wired —
   *   for a deployment with no mail transport, such as a pre-production one.
   *   A `false` stored only through the settings console is still refused.
   */
  audience: AudienceConfigSchema.optional().describe(
    'Audience posture: who may self-register ' +
    '(invite_only — the default — | email_domain | open). See AudienceConfigSchema.',
  ),
  advanced: AdvancedAuthConfigSchema,
  /**
   * SSO-only ("enforced") login mode. When `true`, the login UI hides the
   * local email/password form and self-registration so the team signs in via
   * the configured IdP only (cloud-as-IdP, or an external OIDC/SAML provider).
   * The server also refuses to give an IdP-provisioned user
   * (`sys_user.source = 'idp_provisioned'`) a local password at every door
   * that sets one: their own initial password, an administrator's
   * set-password, and the emailed and texted password resets answer
   * `409 RESOURCE_CONFLICT`. One exception keeps break-glass: a platform
   * administrator may set their own local password. Environment-native users
   * are unaffected, and a local password a user already holds keeps working
   * (sign-in and change-password). The break-glass password endpoint stays
   * enabled. Generic over the IdP; orthogonal to which providers are wired.
   * Self-host can also set this via `OS_AUTH_SSO_ONLY=true`.
   */
  ssoOnlyMode: z.boolean().optional().describe(
    'SSO-only login: hide the local password form + self-registration, and refuse to give an IdP-provisioned user a local password (a platform administrator may still set their own; the break-glass password endpoint stays enabled)',
  ),
  mutualTls: MutualTLSConfigSchema.optional().describe('Mutual TLS (mTLS) configuration'),
}).catchall(z.unknown()));

export type AuthPluginConfig = z.input<typeof AuthPluginConfigSchema>;
/** Post-parse shape of {@link AuthPluginConfig} — defaults applied, transforms run (ADR-0122). */
export type AuthPluginConfigParsed = z.infer<typeof AuthPluginConfigSchema>;
export type SocialProviderConfig = z.input<typeof SocialProviderConfigSchema>;
/** Post-parse shape of {@link SocialProviderConfig} — defaults applied, transforms run (ADR-0122). */
export type SocialProviderConfigParsed = z.infer<typeof SocialProviderConfigSchema>;
export type EmailAndPasswordConfig = z.input<typeof EmailAndPasswordConfigSchema>;
/** Post-parse shape of {@link EmailAndPasswordConfig} — defaults applied, transforms run (ADR-0122). */
export type EmailAndPasswordConfigParsed = z.infer<typeof EmailAndPasswordConfigSchema>;
export type EmailVerificationConfig = z.input<typeof EmailVerificationConfigSchema>;
export type AdvancedAuthConfig = z.input<typeof AdvancedAuthConfigSchema>;
export type TrustedAppScheme = z.input<typeof TrustedAppSchemeSchema>;
export type AuthConfig = z.input<typeof AuthConfigSchema>;
/** Post-parse shape of {@link AuthConfig} — defaults applied, transforms run (ADR-0122). */
export type AuthConfigParsed = z.infer<typeof AuthConfigSchema>;
