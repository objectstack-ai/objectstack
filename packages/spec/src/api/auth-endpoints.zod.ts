// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';

/**
 * Authentication Endpoint Specification
 * 
 * Defines the canonical HTTP endpoints for the authentication service.
 * Based on better-auth v1.4.18 endpoint conventions.
 * 
 * NOTE: ObjectStack's auth implementation uses better-auth library which has
 * established endpoint conventions. This spec documents those conventions as
 * the canonical API contract.
 */

// ==========================================
// Endpoint Path Definitions
// ==========================================

/**
 * Authentication Endpoint Paths
 * 
 * These are the paths relative to the auth base route (e.g., /api/v1/auth).
 * Based on better-auth's endpoint structure.
 */
import { lazySchema } from '../shared/lazy-schema';
import { retiredKey } from '../shared/retired-key';
import { NON_BLANK_STRING } from '../shared/refinement-projection';
import { TenancyPostureSchema } from '../security/tenancy-posture';
import { AUDIENCE_POSTURES } from '../system/auth-config.zod';
import { SessionSchema, SessionUserSchema } from './auth.zod';
export const AuthEndpointPaths = {
  // Email/Password Authentication
  signInEmail: '/sign-in/email',
  signUpEmail: '/sign-up/email',
  signOut: '/sign-out',

  // Session Management
  getSession: '/get-session',

  // Password Management
  forgetPassword: '/forget-password',
  resetPassword: '/reset-password',

  // Email Verification
  sendVerificationEmail: '/send-verification-email',
  verifyEmail: '/verify-email',

  // OAuth (dynamic based on provider)
  // authorize: '/authorize/:provider'
  // callback: '/callback/:provider'

  // 2FA (when enabled)
  twoFactorEnable: '/two-factor/enable',
  twoFactorVerify: '/two-factor/verify',

  // Passkeys (when enabled)
  passkeyRegister: '/passkey/register',
  passkeyAuthenticate: '/passkey/authenticate',

  // Magic Links (when enabled)
  magicLinkSend: '/magic-link/send',
  magicLinkVerify: '/magic-link/verify',

  // Device Flow (CLI browser-based login)
  deviceRequest: '/device/request',
  deviceToken: '/device/token',
  deviceApprove: '/device/approve',

  // Mobile sign-in hand-off (when at least one app scheme is registered in
  // `AuthConfig.trustedAppSchemes`). `handoff` is ObjectStack's own route;
  // `verify` is better-auth's one-time-token plugin route as better-auth 1.7.12
  // names it. The plugin's third route, `GET /one-time-token/generate`, is
  // mounted but refuses every client request (`disableClientRequest`), so it is
  // deliberately not declared here: the hand-off is the only way to mint a token.
  // Request/response shapes: `OneTimeTokenHandoffQuerySchema`,
  // `OneTimeTokenVerifyRequestSchema`, `OneTimeTokenVerifyResponseSchema`.
  oneTimeTokenHandoff: '/one-time-token/handoff',
  oneTimeTokenVerify: '/one-time-token/verify',
} as const;

/**
 * HTTP Method + Path Specification
 * 
 * Defines the complete HTTP contract for each endpoint.
 */
export const AuthEndpointSchema = lazySchema(() => z.object({
  /** Sign in with email and password */
  signInEmail: z.object({
    method: z.literal('POST'),
    path: z.literal(AuthEndpointPaths.signInEmail),
    description: z.literal('Sign in with email and password'),
  }),
  
  /** Register new user with email and password */
  signUpEmail: z.object({
    method: z.literal('POST'),
    path: z.literal(AuthEndpointPaths.signUpEmail),
    description: z.literal('Register new user with email and password'),
  }),
  
  /** Sign out current user */
  signOut: z.object({
    method: z.literal('POST'),
    path: z.literal(AuthEndpointPaths.signOut),
    description: z.literal('Sign out current user'),
  }),
  
  /** Get current user session */
  getSession: z.object({
    method: z.literal('GET'),
    path: z.literal(AuthEndpointPaths.getSession),
    description: z.literal('Get current user session'),
  }),
  
  /** Request password reset email */
  forgetPassword: z.object({
    method: z.literal('POST'),
    path: z.literal(AuthEndpointPaths.forgetPassword),
    description: z.literal('Request password reset email'),
  }),
  
  /** Reset password with token */
  resetPassword: z.object({
    method: z.literal('POST'),
    path: z.literal(AuthEndpointPaths.resetPassword),
    description: z.literal('Reset password with token'),
  }),
  
  /** Send email verification */
  sendVerificationEmail: z.object({
    method: z.literal('POST'),
    path: z.literal(AuthEndpointPaths.sendVerificationEmail),
    description: z.literal('Send email verification link'),
  }),
  
  /** Verify email with token */
  verifyEmail: z.object({
    method: z.literal('GET'),
    path: z.literal(AuthEndpointPaths.verifyEmail),
    description: z.literal('Verify email with token'),
  }),
}));

/**
 * Endpoint Aliases
 * 
 * Common aliases for better developer experience.
 * These map to the canonical better-auth endpoints.
 */
export const AuthEndpointAliases = {
  login: AuthEndpointPaths.signInEmail,
  register: AuthEndpointPaths.signUpEmail,
  logout: AuthEndpointPaths.signOut,
  me: AuthEndpointPaths.getSession,
} as const;

/**
 * Full Endpoint URLs
 * 
 * Helper to construct full endpoint URLs given a base path.
 */
export function getAuthEndpointUrl(basePath: string, endpoint: keyof typeof AuthEndpointPaths): string {
  const cleanBase = basePath.replace(/\/$/, '');
  return `${cleanBase}${AuthEndpointPaths[endpoint]}`;
}

/**
 * Endpoint Mapping
 * 
 * Maps common/legacy endpoint names to canonical better-auth paths.
 * This allows clients to use simpler names while maintaining compatibility.
 */
export const EndpointMapping = {
  '/login': AuthEndpointPaths.signInEmail,
  '/register': AuthEndpointPaths.signUpEmail,
  '/logout': AuthEndpointPaths.signOut,
  '/me': AuthEndpointPaths.getSession,
  '/refresh': AuthEndpointPaths.getSession, // Session refresh handled by better-auth automatically
} as const;

// ==========================================
// Auth Configuration Discovery
// ==========================================

/**
 * Auth Provider Information (Public)
 *
 * Public-facing information about an OAuth/social provider.
 * Does NOT include sensitive configuration (clientSecret, etc.)
 */
export const AuthProviderInfoSchema = lazySchema(() => z.object({
  id: z.string().describe('Provider ID (e.g., google, github, microsoft, okta)'),
  name: z.string().describe('Display name (e.g., Google, GitHub)'),
  enabled: z.boolean().describe('Whether this provider is enabled'),
  /** Distinguishes built-in social providers from custom OIDC/OAuth2 entries */
  type: z.enum(['social', 'oidc']).default('social').describe('Provider type'),
  iconUrl: z.string().url().optional().describe(
    'Absolute URL of the image the sign-in button draws for this provider, as the host configured it ' +
    '(`OidcProviderConfig.iconUrl`). Absent when none is configured; the button then draws its default mark. ' +
    'The Console serves only https: or data: images here; any other scheme also falls back to the default mark.'
  ),
}));

/**
 * Organization Edition Choice (Public)
 *
 * One edition a host's organization-create door accepts besides its default,
 * served in `features.organizationEditions` so the create-organization form
 * can draw the choice from the host's own words (objectui ADR-0060: the renderer is
 * product-neutral, so no product copy lives in this repository or in objectui).
 *
 * Follows {@link AuthProviderInfoSchema}'s conventions: a machine value the
 * client hands back (`edition`, like a provider `id`) beside display text the
 * server has already resolved (`label`, `hint`, like a provider `name`), and
 * nothing secret.
 */
export const OrganizationEditionChoiceSchema = lazySchema(() => z.object({
  edition: z.string().regex(/^[a-z][a-z0-9_]*$/).describe(
    'The value the organization-create door takes in its edition query parameter for this choice (snake_case, e.g. developer); the client sends it back unchanged when the choice is picked',
  ),
  label: z.string().refine(NON_BLANK_STRING, { message: 'label must not be blank' }).describe(
    'Display name of the choice, already resolved by the host in the language the request asked for; the form shows it as given',
  ),
  hint: z.string().refine(NON_BLANK_STRING, { message: 'hint must not be blank' }).describe(
    'One line under the label saying what the choice means, already resolved by the host in the request language; the form shows it as given',
  ),
  memberLimit: z.number().int().positive().optional().describe(
    'Most members an organization of this edition may hold, when the edition caps them; the host\'s own figure, so a form that mentions the cap never spells a constant of its own. Absent means no cap is stated',
  ),
}));

/**
 * Sign-Up Offer (Public)
 *
 * What an account made on this deployment gets, as the host words it: served
 * in `features.signUpOffer` so the register page can say it under its title
 * (objectui ADR-0060: the renderer is product-neutral, so no product copy
 * lives in this repository or in objectui; the host owns its plan, limits and
 * duration).
 *
 * Follows {@link OrganizationEditionChoiceSchema}: display text the server
 * has already resolved in the request language, drawn as given, and nothing
 * secret.
 *
 * Sized for ONE line of small text under the register card's description
 * (maintainer ruling on objectstack#40020, option A): a title and at most
 * three short items, each at most {@link SIGN_UP_OFFER_TEXT_MAX_LENGTH}
 * characters, so the offer never pushes the form below the fold on a phone.
 * What happens after sign-up (an environment made for the account, where it
 * opens) is not an offer and belongs to the post-sign-up step.
 *
 * An offer that carries an `application` ({@link SignUpOfferApplicationSchema})
 * is drawn as a panel beside the form instead of as that one line.
 */
const SIGN_UP_OFFER_TEXT_MAX_LENGTH = 40;
const SIGN_UP_OFFER_MAX_ITEMS = 3;
const SIGN_UP_OFFER_HEADING_MAX_LENGTH = 80;
const SIGN_UP_OFFER_TAGLINE_MAX_LENGTH = 160;
const SIGN_UP_OFFER_ICON_URL_MAX_LENGTH = 2048;

/**
 * The application a visitor came to the register page to get, when the host
 * knows of one (a link that names it, say). Display only, like the offer that
 * carries it: every word is already resolved by the host in the request
 * language, and nothing here installs or grants anything.
 *
 * `iconUrl` is loaded by the browser of a visitor who has not signed in, so it
 * is an `https:` URL only, which is also what the console's own image policy
 * admits from another host.
 */
export const SignUpOfferApplicationSchema = lazySchema(() => z.object({
  heading: z.string().max(SIGN_UP_OFFER_HEADING_MAX_LENGTH).refine(NON_BLANK_STRING, { message: 'heading must not be blank' }).describe(
    'The register page\'s title while this application is shown (at most 80 characters), e.g. a sentence naming the application, already resolved by the host in the request language and shown as given',
  ),
  tagline: z.string().max(SIGN_UP_OFFER_TAGLINE_MAX_LENGTH).refine(NON_BLANK_STRING, { message: 'tagline must not be blank' }).optional().describe(
    'One sentence saying what the application does (at most 160 characters), already resolved by the host in the request language; drawn under the heading where the page is wide enough for two columns. Absent means none is drawn',
  ),
  iconUrl: z.url({ protocol: /^https$/ }).max(SIGN_UP_OFFER_ICON_URL_MAX_LENGTH).optional().describe(
    'The application\'s own icon, an https URL the visitor\'s browser loads before sign-in; drawn above the heading as supplied. Absent, or when the image does not load, the page draws no icon',
  ),
}));

export const SignUpOfferTextSchema = lazySchema(() => z.object({
  title: z.string().max(SIGN_UP_OFFER_TEXT_MAX_LENGTH).refine(NON_BLANK_STRING, { message: 'title must not be blank' }).describe(
    'A few words naming what a new account gets (at most 40 characters), already resolved by the host in the request language; the register page shows it as given, first on its line',
  ),
  lines: z.array(
    z.string().max(SIGN_UP_OFFER_TEXT_MAX_LENGTH).refine(NON_BLANK_STRING, { message: 'each line must not be blank' }),
  ).min(1).max(SIGN_UP_OFFER_MAX_ITEMS).describe(
    'One to three short items (each at most 40 characters), each one thing the account gets, already resolved by the host in the request language; the register page shows them as given, in this order, on the same line as the title',
  ),
  application: SignUpOfferApplicationSchema.optional().describe(
    'The application this visitor came to get. When present, the register page draws its icon, heading and tagline with the lines above in a panel beside the form (above it on a phone) in place of its own title, its brand row and the offer\'s title. Absent means the one-line offer and the page\'s own layout',
  ),
}));

/**
 * Email/Password Configuration (Public)
 *
 * `minPasswordLength` / `maxPasswordLength` are the length range the server's
 * password doors enforce (better-auth `emailAndPassword.minPasswordLength` /
 * `maxPasswordLength`, which ADR-0069 maps the `auth.password_min_length` /
 * `password_max_length` settings onto). plugin-auth serves both from
 * `getPublicConfig()` (`public-password-length.ts`); they are optional because
 * a host that predates them serves neither, and a reader then falls back to
 * better-auth's own default minimum of 8.
 */
export const EmailPasswordConfigPublicSchema = lazySchema(() => z.object({
  enabled: z.boolean().describe('Whether email/password auth is enabled'),
  disableSignUp: z.boolean().optional().describe('Whether new user registration is disabled'),
  requireEmailVerification: z.boolean().optional().describe('Whether email verification is required'),
  minPasswordLength: z.number().int().positive().optional().describe(
    'The shortest password the server accepts, in characters: the length rule the sign-up, reset, set-password and change-password doors enforce '
    + '(the auth.password_min_length setting, otherwise the library default of 8). The console password forms state it before submit and refuse a shorter password; '
    + 'absent from a host that does not serve it, in which case a reader assumes 8',
  ),
  maxPasswordLength: z.number().int().positive().optional().describe(
    'The longest password the server accepts, in characters, enforced by the same doors as minPasswordLength '
    + '(the auth.password_max_length setting, otherwise the library default of 128). The console password forms refuse a longer password before submit; '
    + 'absent from a host that does not serve it, in which case a reader checks no maximum and the server still refuses',
  ),
}));

/**
 * `passkeys` / `magicLink` were withdrawn from the `/api/v1/auth/config` payload
 * in #7481 (maintainer ruling 2026-08-11) — see
 * `PUBLIC_AUTH_FEATURES_NOT_ADVERTISED` in `kernel/public-auth-features.ts` for
 * the standing record and the condition under which they come back.
 *
 * The two prescriptions differ because the two capabilities differ: nothing at
 * all is behind `passkeys`, while `magicLink`'s better-auth endpoints are live
 * and only their advertisement was withdrawn. A single shared string would have
 * told half the readers something false.
 */
const PASSKEYS_UNADVERTISED =
  '`features.passkeys` was removed from GET /api/v1/auth/config in @objectstack/spec 17 '
  + '(ADR-0049) — it was served from introduction and consumed by nothing: no login '
  + 'UI in any client reads it, and no better-auth passkey plugin is wired behind it, so a '
  + 'deployer who set `plugins.passkeys: true` flipped a switch that changed no behaviour '
  + 'anywhere. Delete the key. There is no replacement flag to read: passkey sign-in is not '
  + 'a capability this platform offers yet. It returns to this payload in the change that '
  + 'ships the login UI, classified in PUBLIC_AUTH_FEATURES again at that '
  + 'point — do not re-add it ahead of a consumer.';

const MAGIC_LINK_UNADVERTISED =
  '`features.magicLink` was removed from GET /api/v1/auth/config in @objectstack/spec 17 '
  + '(ADR-0049) — the ADVERTISEMENT was inert, not the capability: no client renders '
  + 'a magic-link sign-in affordance off this flag, so it only told a deployer that a UI '
  + 'existed when none did. Delete the key. The server side is unchanged and still yours to '
  + 'call: `AuthPluginConfig.plugins.magicLink` wires better-auth\'s magic-link plugin, and '
  + '`/api/v1/auth/magic-link/send` + `/magic-link/verify` answer exactly as before — drive '
  + 'them from your own UI, or wait for the console release that restores this flag along with '
  + 'the login UI that reads it.';

/**
 * Auth Features Configuration (Public)
 */
export const AuthFeaturesConfigSchema = lazySchema(() => z.object({
  twoFactor: z.boolean().default(false).describe('Two-factor authentication enabled'),
  passkeys: retiredKey(PASSKEYS_UNADVERTISED),
  magicLink: retiredKey(MAGIC_LINK_UNADVERTISED),
  organization: z.boolean().default(false).describe('Multi-tenant organization support enabled'),
  // Served by plugin-auth (`getPublicConfig()`, refined by `isSsoUsable()` in
  // the `/config` route) and by the hono adapter's `/auth/config` route, which
  // applies the same refinement; read by the console LoginForm (#29344).
  sso: z.boolean().optional().describe(
    'Enterprise SSO sign-in usable: the domain-routed SSO plugin is wired AND at least one SSO provider is configured, so the login UI offers its "Sign in with SSO" entry; '
    + 'false when SSO is off, or on with no provider yet. The served value is that usable answer (isSsoUsable), not the coarse wired flag: '
    + 'GET /auth/config refines it before answering, and falls open to the wired flag when providers cannot be counted. '
    + 'Unlike ssoEnforced, which takes the password form away, this only says whether the SSO entry exists; absent means not usable',
  ),
  ssoEnforced: z.boolean().optional().describe(
    'SSO-only login enforced: the UI hides the local password form + self-registration (a break-glass "use a password" link remains)',
  ),
  // Served by plugin-auth (`getPublicConfig()`, refined in the `/config`
  // route to "this server mounted the door AND `isDirectSignInUsable()`");
  // read by the console sign-in page.
  directSignIn: z.boolean().optional().describe(
    'Direct sign-in on and able to start: a signed-out visitor to the sign-in page is sent straight to the identity provider through GET /auth/sign-in/direct and returns to the page they opened. '
    + 'The served value is refined twice before answering: true only when this server mounted the start door at start-up and one provider resolves; absent or false means the sign-in page is shown as usual',
  ),
  localSignIn: z.enum(['hidden', 'off']).optional().describe(
    'The local sign-in path behind direct sign-in, served while the direct sign-in setting is on, whatever directSignIn reads (it can read false when no provider can start, or when the setting was turned on after start-up and the door is not mounted): '
    + 'hidden keeps the sign-in form at /login?local=1, off means the sign-in form offers no local way in. '
    + 'It changes no server door: password sign-in answers the same either way',
  ),
  afterSignOut: z.enum(['hold', 'identity-provider']).optional().describe(
    'Where an explicit sign-out returns when the identity provider ends its own session, served on the same terms as localSignIn: '
    + 'hold sends the browser back to the sign-in page, which holds with a button to sign in again; '
    + 'identity-provider sends it back through GET /auth/sign-in/direct, so the identity provider shows its own sign-in page. '
    + 'The sign-in page reads identity-provider only while directSignIn reads true; absent means hold',
  ),
  phoneNumber: z.boolean().optional().describe(
    'Phone-number sign-in enabled (phone + password, V1.5)',
  ),
  phoneNumberOtp: z.boolean().optional().describe(
    'Phone-number OTP sign-in and self-service password reset available — requires the phoneNumber plugin plus a deliverable SMS service',
  ),
  emailDelivery: z.boolean().optional().describe(
    'Email leaves this deployment: the wired email service reports itself configured with a real transport, so password-reset, verification and invitation mail is delivered. '
    + 'False with no email service and with the stock log transport, which writes mail to the server console instead of sending it; the forgot-password page can then say a reset link cannot be emailed here and to ask an administrator. '
    + 'A statement about the deployment, never about an address: the password-reset request answers known and unknown addresses alike either way. Absent means not live',
  ),
  cloudManaged: z.boolean().optional().describe(
    'Managed (cloud-hosted, SSO-only) mode: people arrive through the identity provider, so the UI hides inviting, creating users and setting their passwords; absent means not managed',
  ),
  // Served by plugin-auth from the host option
  // `AuthManagerOptions.hostOrganizationMenu` (objectstack#40089).
  hostOrganizationMenu: z.boolean().optional().describe(
    'The host serves its own organization entries in the account menu: the built-in My Organizations and Create Organization rows of the Account app\'s grp_account_menu_organization and the menu\'s organization switcher yield, and the rows the host contributes into that group are the section. '
    + 'Set by the host (AuthManagerOptions.hostOrganizationMenu), never by package metadata: a package that contributes a row into the group adds it beside the built-in rows. '
    + 'An instruction to the console only: it changes no server behaviour. Absent or false means the built-in entries follow multiOrgEnabled and cloudManaged as before',
  ),
  // Derived from `organizationEditions` below (plugin-auth serves it true
  // exactly when that list holds a `developer` choice); it gates no server
  // behaviour here, it only advertises the host's door.
  developerEditionCreate: z.boolean().optional().describe(
    'Developer Edition organizations can be created here: true exactly when organizationEditions holds a choice whose edition is developer, i.e. the host\'s organization-create door accepts ?edition=developer. '
    + 'The same fact as a boolean, so an action, param or field group can gate on it with requiresFeature; the choice\'s words and cap live in organizationEditions. '
    + 'An advertisement of the host\'s door, not a switch: it changes no server behaviour. Absent or false means no developer choice is offered',
  ),
  // Served by plugin-auth from the host option
  // `AuthManagerOptions.organizationEditions`, only when the host sets it.
  organizationEditions: z.array(OrganizationEditionChoiceSchema)
    .refine(
      (choices) => new Set(choices.map((choice) => choice.edition)).size === choices.length,
      { message: 'each edition value may appear only once in organizationEditions' },
    )
    .optional()
    .describe(
      'Editions the host\'s organization-create door accepts besides its default, each with the edition query value, a label and a hint the host resolved in the request language, and its member cap when one applies. '
      + 'Each edition value appears once, so a picked choice names one door value. '
      + 'The create-organization form draws each as a choice that starts unchecked (the renderer\'s rule: no choice is ever picked for the user) and, when one is picked, sends its edition value to the create door. '
      + 'Served only when the host declares choices; absent means the door takes no edition and the form offers none',
    ),
  // Served by plugin-auth from the host option
  // `AuthManagerOptions.signUpOffer`, only when the host sets it.
  signUpOffer: SignUpOfferTextSchema.optional().describe(
    'What an account created here gets, as a title and one to three short items the host already resolved in the request language. '
    + 'The register page draws it as given, as one line of small text under its description, for an ordinary sign-up only: not for a sign-up from an invitation, which joins an organization that exists, and not for the deployment\'s first account, once the page\'s owner probe has answered that the deployment has no owner yet (before that answer, or when the probe fails, the offer may still show). '
    + 'With an application it is drawn as a panel beside the form instead, for the same sign-ups. '
    + 'Display text only: it changes no server behaviour. Served only when the host sets it; absent means the register page says nothing of the kind',
  ),
  turnstileSiteKey: z.string().optional().describe(
    'Public Cloudflare Turnstile site key, present only while the opt-in sign-up challenge is on: the sign-up form renders the widget and sends its token in the x-captcha-response header; absent means no challenge',
  ),
  // The keys below are served by plugin-auth `getPublicConfig()` (auth-manager.ts,
  // the `features` literal) and classified in PUBLIC_AUTH_FEATURES (flags) or
  // PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS (values); the registry-to-schema pin in
  // auth-endpoints.test.ts keeps the three key sets equal (#29473).
  multiOrgEnabled: z.boolean().optional().describe(
    'Multi-organization capability: true when the effective tenancy posture enforces an organization wall (group or isolated), the same answer the create-organization door gives; '
    + 'false on a single posture, and on a degraded deployment that asked for isolation but has none. The console offers creating, switching and leaving organizations only when it is on; '
    + 'the flag is default-on, so absent reads as on',
  ),
  tenancyPosture: TenancyPostureSchema.optional().describe(
    'Which tenancy posture is in force (single, group or isolated): the effective posture, from the same derivation as multiOrgEnabled. A value, not a gate: multiOrgEnabled stays the capability flag, '
    + 'while this tells the console how to render organization context (under group the organization switcher picks the write target and reads span every organization the member belongs to)',
  ),
  audiencePosture: z.enum(AUDIENCE_POSTURES).optional().describe(
    'Who may self-register into this environment (invite_only, email_domain or open): the posture the sign-up path enforces, reported as invite_only when the configured value is off-vocabulary. '
    + 'A value, not a gate: emailPassword.disableSignUp stays the boolean that hides the sign-up form, while this lets the login page say that registration is by invitation instead of offering a form the server refuses',
  ),
  degradedTenancy: z.boolean().optional().describe(
    'Degraded tenancy: true when multi-organization isolation was requested but is not active (the deployment booted only because OS_ALLOW_DEGRADED_TENANCY=1), so no engine enforces organization boundaries; '
    + 'the console can raise an operator warning off it. A status signal, not a capability gate; absent means not degraded',
  ),
  oidcProvider: z.boolean().optional().describe(
    'Embedded OIDC authorization server wired, from the same decision that mounts it, so OAuth applications can be registered and managed; on by default alongside the MCP surface. '
    + 'It says nothing about sign-in providers, which socialProviders lists; the flag is default-on, so absent reads as on',
  ),
  deviceAuthorization: z.boolean().optional().describe(
    'Device authorization (browser-approved CLI login) wired, so the device-code endpoints answer; when false the console device-approval page says device authorization is not enabled instead of calling them. '
    + 'Absent means not wired',
  ),
  admin: z.boolean().optional().describe(
    'Admin plugin wired (forced on whenever SCIM is enabled), so creating and impersonating users is available; the console shows those actions only when it is true. '
    + 'Banning, unbanning, unlocking and setting a password answer without it, and whether the console offers those actions does not depend on it. Absent means not wired',
  ),
  termsUrl: z.string().optional().describe(
    'Terms-of-service link shown beneath the login and register cards: the trimmed OS_TERMS_URL value; absent when OS_TERMS_URL is unset, empty or blank (whitespace-only), so no link is shown unless the operator configures one',
  ),
  privacyUrl: z.string().optional().describe(
    'Privacy-policy link shown beneath the login and register cards: the trimmed OS_PRIVACY_URL value; absent when OS_PRIVACY_URL is unset, empty or blank (whitespace-only), so no link is shown unless the operator configures one',
  ),
  publicBaseUrl: z.string().optional().describe(
    'This deployment\'s public base URL, the one the auth layer builds every link it hands out on: the configured baseUrl '
    + '(OS_BASE_URL, unless one of its older names OS_AUTH_URL or BETTER_AUTH_URL is set, which is read first) with any sub-path it carries, https:// prepended to a bare host, '
    + 'and the loopback fallback when none is set. Served as an address only: scheme, host and path, with no trailing slash, '
    + 'credentials, query or fragment. The console encodes it in the mobile-app connect code, and refuses to when it names a '
    + 'loopback or private address or a public host on plain http. Absent when the configured value is not an absolute URL',
  ),
}));

/**
 * Get Auth Config Response
 *
 * Returns the public authentication configuration that the frontend
 * can use to render appropriate login UI (social provider buttons, etc.)
 *
 * `devSeedAdmin` is deliberately NOT declared here. plugin-auth adds it at the
 * top level only under NODE_ENV=development, while the auto-seeded admin still
 * signs in with its default password, and it carries that email and password.
 * A published response contract would advertise a credential-bearing field that
 * no production deployment serves; its one reader, the console LoginPage, reads
 * the raw response and never parses it through this schema.
 */
export const GetAuthConfigResponseSchema = lazySchema(() => z.object({
  emailPassword: EmailPasswordConfigPublicSchema.describe('Email/password authentication config'),
  socialProviders: z.array(AuthProviderInfoSchema).describe('Available social/OAuth providers'),
  features: AuthFeaturesConfigSchema.describe('Enabled authentication features'),
}));

// ==========================================
// Type Exports
// ==========================================

export type AuthEndpoint = z.input<typeof AuthEndpointSchema>;
export type AuthEndpointPath = typeof AuthEndpointPaths[keyof typeof AuthEndpointPaths];
export type AuthEndpointAlias = keyof typeof AuthEndpointAliases;
export type EndpointMappingKey = keyof typeof EndpointMapping;
export type AuthProviderInfo = z.input<typeof AuthProviderInfoSchema>;
/** Post-parse shape of {@link AuthProviderInfo} — defaults applied, transforms run (ADR-0122). */
export type AuthProviderInfoParsed = z.infer<typeof AuthProviderInfoSchema>;
export type OrganizationEditionChoice = z.input<typeof OrganizationEditionChoiceSchema>;
/** Post-parse shape of {@link OrganizationEditionChoice} — defaults applied, transforms run (ADR-0122). */
export type OrganizationEditionChoiceParsed = z.infer<typeof OrganizationEditionChoiceSchema>;
export type SignUpOfferText = z.input<typeof SignUpOfferTextSchema>;
export type SignUpOfferApplication = z.input<typeof SignUpOfferApplicationSchema>;
/** Post-parse shape of {@link SignUpOfferText} — defaults applied, transforms run (ADR-0122). */
export type SignUpOfferTextParsed = z.infer<typeof SignUpOfferTextSchema>;
export type EmailPasswordConfigPublic = z.input<typeof EmailPasswordConfigPublicSchema>;
export type AuthFeaturesConfig = z.input<typeof AuthFeaturesConfigSchema>;
/** Post-parse shape of {@link AuthFeaturesConfig} — defaults applied, transforms run (ADR-0122). */
export type AuthFeaturesConfigParsed = z.infer<typeof AuthFeaturesConfigSchema>;
export type GetAuthConfigResponse = z.input<typeof GetAuthConfigResponseSchema>;
/** Post-parse shape of {@link GetAuthConfigResponse} — defaults applied, transforms run (ADR-0122). */
export type GetAuthConfigResponseParsed = z.infer<typeof GetAuthConfigResponseSchema>;

// ==========================================
// Device Flow (CLI Browser-Based Login)
// ==========================================

/**
 * Response from POST /api/v1/auth/device/request
 * The CLI displays verificationUrl and polls deviceToken with the code.
 */
export const DeviceRequestResponseSchema = lazySchema(() => z.object({
  code: z.string().describe('Short-lived device code used for polling'),
  verificationUrl: z.string().url().describe('URL the user should open in a browser'),
  expiresAt: z.string().datetime().describe('ISO timestamp when the code expires'),
  // Renamed from `interval` (#15677, #14478 ruling B): the unit lived only in
  // the describe prose. Verified NOT an RFC 8628 mirror before renaming —
  // this schema already renames every RFC field it carries (`code` is not
  // `device_code`, `verificationUrl` is not `verification_uri`, `expiresAt` is
  // not `expires_in`, and carries an ISO-8601 string where the RFC has a
  // relative lifetime), so it mirrors no standard as a set and cannot claim
  // the standard fixes this one name.
  intervalSeconds: z.number().default(2).describe('Recommended polling interval in seconds'),

  /** Tombstone for the rename above (#15677, ruling B on #14478). */
  interval: retiredKey(
    '`DeviceRequestResponse.interval` was renamed to `intervalSeconds` in @objectstack/spec 17 — '
    + 'the polling cadence is a duration and its unit lived only in the '
    + 'describe prose. Rename the key to `intervalSeconds`; the value (seconds) is unchanged. '
    + 'This response is not an RFC 8628 device-authorization payload — it renames every RFC '
    + 'field it carries — so the standard does not fix the bare spelling here.',
  ),
}));

/**
 * Response from GET /api/v1/auth/device/token?code=…
 * Returns pending until the user approves, then returns the token.
 */
export const DeviceTokenResponseSchema = lazySchema(() => z.discriminatedUnion('status', [
  z.object({
    status: z.literal('pending'),
  }),
  z.object({
    status: z.literal('approved'),
    token: z.string().describe('Bearer token to store in credentials file'),
    user: z.object({
      id: z.string(),
      email: z.string(),
      name: z.string().optional(),
    }),
  }),
  z.object({
    status: z.literal('expired'),
  }),
]));

export type DeviceRequestResponse = z.input<typeof DeviceRequestResponseSchema>;
/** Post-parse shape of {@link DeviceRequestResponse} — defaults applied, transforms run (ADR-0122). */
export type DeviceRequestResponseParsed = z.infer<typeof DeviceRequestResponseSchema>;
export type DeviceTokenResponse = z.input<typeof DeviceTokenResponseSchema>;

// ==========================================
// Mobile Sign-In Hand-Off (One-Time Token)
// ==========================================

/**
 * Query of `GET /api/v1/auth/one-time-token/handoff` — the step that hands a
 * sign-in completed in the system browser back to a native app.
 *
 * Some identity providers refuse embedded WebViews, so the mobile shell opens
 * the sign-in in the system authentication session (`ASWebAuthenticationSession`
 * on iOS, Custom Tabs on Android), and this route is the one URL it opens there.
 * For a session signed in within the last five minutes (the system browser's
 * cookie), the server mints a single-use token bound to the shell's PKCE challenge
 * (RFC 7636) and redirects to the app's registered scheme; the WebView then redeems
 * the token at `POST /one-time-token/verify` together with the matching verifier,
 * so a callback intercepted by another app on the device cannot be redeemed without
 * the verifier only the shell holds. A browser with no such session is sent to sign
 * in first, and comes back here afterwards.
 *
 * The parameter set is CLOSED: an unknown or repeated parameter is refused.
 *
 * Answers, every `400` decided before any session is read:
 * - `302` with a token: `Location` is `redirect_uri` with a `token` query parameter
 *   appended (the single-use token, valid for one minute), sent with
 *   `Cache-Control: no-store`.
 * - `302` to sign in: a page navigation with no session, or with one older than
 *   five minutes, when this process answers the Console's sign-in page with
 *   `200 text/html`, unless it reports `Sec-Fetch-Site: same-origin`. `Location` is
 *   that page, root-relative so the browser stays on this origin, with `redirect`
 *   naming this same request and `handoff_refused_at` carrying the server's time of
 *   the refusal in epoch milliseconds. The page's route is not part of this contract:
 *   an app opens this route and never names it.
 * - `400 VALIDATION_ERROR`, with NO redirect: a navigation another site started
 *   (`Sec-Fetch-Site: cross-site`), an unknown or repeated parameter, a
 *   `redirect_uri` whose scheme is not registered in
 *   `AuthConfig.trustedAppSchemes` (compared case-insensitively), a malformed
 *   `code_challenge`, or a `code_challenge_method` other than `S256`.
 * - `401 UNAUTHENTICATED`: no session, or one older than five minutes, on any request
 *   that does not get that redirect. That is a request that is not a page navigation
 *   (an app's anonymous probe gets this, and reads it as "this server registered
 *   me"); a page navigation reporting `Sec-Fetch-Site: same-origin`, which is the
 *   sign-in page forwarding a session this route refuses; and any request when this
 *   process does not answer that page with `200 text/html`, so a Console served by
 *   something in front of this process keeps the `401` too.
 *
 * The parameter names are the OAuth 2.0 / RFC 7636 wire names, kept verbatim.
 */
export const OneTimeTokenHandoffQuerySchema = lazySchema(() => z.object({
  redirect_uri: z.string().min(1).describe(
    'Where to send the token: an absolute URI whose scheme is registered in AuthConfig.trustedAppSchemes '
    + '(e.g. com.example.app://auth/callback); any other scheme is refused with 400 and no redirect',
  ),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/).describe(
    'RFC 7636 S256 code challenge: the unpadded base64url SHA-256 of the verifier the app keeps (43 characters)',
  ),
  code_challenge_method: z.literal('S256').optional().describe(
    'RFC 7636 challenge method; only S256 is accepted (plain is refused), and absent means S256',
  ),
}).strict());

/**
 * Body of `POST /api/v1/auth/one-time-token/verify` — better-auth's
 * one-time-token verify route, body unchanged so its stock client works.
 *
 * The interception binding rides inside `token`: the app sends the token it
 * received on its scheme, a dot, and the RFC 7636 code verifier whose S256
 * challenge it sent to the hand-off. The token itself never contains a dot
 * (better-auth's alphabet is `a-z A-Z 0-9 - _`), so the server splits on the
 * FIRST dot. A missing or wrong verifier finds no stored token and consumes
 * nothing.
 */
export const OneTimeTokenVerifyRequestSchema = lazySchema(() => z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9._~-]{43,128}$/).describe(
    'The hand-off token, a dot, then the RFC 7636 code verifier (43-128 characters) whose S256 challenge was sent to the hand-off',
  ),
}));

/**
 * Response of `POST /api/v1/auth/one-time-token/verify`: better-auth's body,
 * not wrapped in the ObjectStack envelope — the redeemed session and its user —
 * sent with the session cookie (`Set-Cookie`), so the WebView is signed in.
 *
 * Refused with better-auth's `400` ("Invalid token") when the token is unknown,
 * already used, expired (one minute after the hand-off) or paired with the
 * wrong verifier; every refusal looks the same on purpose.
 */
export const OneTimeTokenVerifyResponseSchema = lazySchema(() => z.object({
  session: SessionSchema.describe('The session the token was minted from'),
  user: SessionUserSchema.describe('The signed-in user'),
}));

export type OneTimeTokenHandoffQuery = z.input<typeof OneTimeTokenHandoffQuerySchema>;
export type OneTimeTokenVerifyRequest = z.input<typeof OneTimeTokenVerifyRequestSchema>;
export type OneTimeTokenVerifyResponse = z.input<typeof OneTimeTokenVerifyResponseSchema>;
/** Post-parse shape of {@link OneTimeTokenVerifyResponse} — defaults applied, transforms run (ADR-0122). */
export type OneTimeTokenVerifyResponseParsed = z.infer<typeof OneTimeTokenVerifyResponseSchema>;
