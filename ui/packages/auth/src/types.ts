/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type React from 'react';
import { getPersonInitials } from '@object-ui/types';
import type {
  AuthUser as SpecAuthUser,
  DelegableScope,
  DelegableAdminScope,
} from '@objectstack/spec/contracts';
import type { TenancyPosture } from '@objectstack/spec/security';
import type { AudiencePosture } from '@objectstack/spec/system';
import type { OrganizationEditionChoice, SignUpOfferText } from '@objectstack/spec/api';
import type { AuthInvitationStatus } from './invitation-status.js';
import type { SessionReadFailure } from './bootSession.js';

/**
 * Authentication types for @object-ui/auth
 */

/**
 * The spec's tenancy posture vocabulary, verbatim (framework ADR-0105 D1).
 *
 * - `single` — one organization, no wall.
 * - `isolated` — hard per-organization walls (the pre-ADR-0105 `multi`).
 *
 * The spec's type still lists the retired `group`, which the server refuses
 * at start, so no deployment serves it.
 *
 * Was a hand-written union here until objectstack#4115 batch 5; it agreed with
 * the spec member-for-member, which is exactly the state one spec release away
 * from drifting.
 */
export type { TenancyPosture };

/**
 * [framework ADR-0090 D12 / ADR-0105 D8] What the caller may delegate, as
 * returned by `GET /api/v1/security/my-delegable-scope`.
 *
 * A picker NARROWS with this; the server-side gate still decides. Empty lists
 * mean "no delegated authority" — render no placement rather than a permissive
 * form the server would refuse.
 *
 * The spec owns the wire contract, so this is its binding rather than a copy
 * (objectstack#4115). `DelegableAdminScope` comes along for the ride — the
 * local copy had spelled that element type out inline.
 */
export type { DelegableScope, DelegableAdminScope };

/**
 * Authenticated user information, as the BROWSER holds it.
 *
 * Derives from the spec's `AuthUser` (the `IAuthService` principal: `id`,
 * `email`, `name`, plus the `positions` / `tenantId` an authorization decision
 * needs) and adds the display-only fields better-auth returns to the client.
 * Extending rather than re-declaring means a new spec field lands here the day
 * the spec adds it, instead of silently going missing (objectstack#4115).
 *
 * The index signature is deliberate: better-auth projects an app's custom user
 * columns onto this object and no local type can enumerate them.
 */
export interface AuthUser extends SpecAuthUser {
  /** Profile image URL */
  image?: string;
  /** Primary role */
  role?: string;
  // The hand-copied `roles?: string[]` mirror key that used to sit here
  // RETIRED with objectui#5424 (maintainer ruling 2026-08-22), once its last
  // reader — `AuthGuard`'s `requiredRoles` check — moved to `positions`.
  // Framework ADR-0090 D3 renamed `roles` → `positions` with no deprecation
  // window, and the protocol-17 session face emits no `roles` key at all
  // (measured live in objectui#5389). With the declaration gone, any future
  // read of `user.roles` types as `unknown` via the index signature below and
  // dies at compile time. Do not re-declare it, and do not re-emit it as a
  // compatibility shadow of `positions` — both are what ADR-0090 D3 forbids.
  /** Email verification status */
  emailVerified?: boolean;
  /** Additional user metadata */
  [key: string]: unknown;
}

/**
 * Get user initials from their name or email: the name by the shared
 * letters-only rule (`getPersonInitials`, objectstack#36346), else the email's
 * first character. Returns up to 2 characters.
 */
export function getUserInitials(user: Pick<AuthUser, 'name' | 'email'> | null | undefined): string {
  if (!user) return '?';
  if (user.name) return getPersonInitials(user.name);
  return user.email?.[0]?.toUpperCase() ?? '?';
}

/**
 * The credential bundle the BROWSER holds after a successful sign-in.
 *
 * Not the spec's `AuthSession` and deliberately not named after it
 * (objectstack#4115): the spec models the SERVER's session record —
 * `{ id, userId, expiresAt: ISO string, token? }`, keyed by a session id the
 * client never sees — while this is the token set better-auth hands back:
 * `token` is REQUIRED, `expiresAt` is a JS `Date`, and `refreshToken` has no
 * spec counterpart at all. The two are mutually unassignable, so a re-export
 * would have been a silent contract swap rather than a burn-down.
 */
export interface AuthClientSession {
  /** Access token */
  token: string;
  /** Token expiry timestamp */
  expiresAt?: Date;
  /** Refresh token */
  refreshToken?: string;
  /**
   * objectui#4467 — set by better-auth's admin plugin while this session is an
   * IMPERSONATION: the id of the administrator who started it. Present on
   * `GET /auth/get-session` for the whole life of the impersonated session, so
   * a console that reads it survives full SPA reboots (it is a property of the
   * session, not a memory of the click that created it).
   *
   * Its presence is what raises the impersonation banner — see
   * `@object-ui/app-shell`'s `ImpersonationBanner`. Absent on every ordinary
   * session, which is why the banner costs a normal session nothing.
   */
  impersonatedBy?: string;
  /**
   * objectui#12809 — set by better-auth's organization plugin on the
   * `GET /auth/get-session` answer: the id of the organization this session is
   * active in, or `null` when it holds none. `AuthProvider` names the active
   * organization from it and the `organization/list` answer, and asks for the
   * member row at the same time. Absent when the answer did not come from
   * `get-session` (a sign-in response) or the server has no organization
   * plugin; the provider then asks the server for the active organization, as
   * before.
   */
  activeOrganizationId?: string | null;
  /**
   * What the console draws over every signed-in page, set by the server on
   * the `GET /auth/get-session` answer while the organization has the screen
   * watermark on. Absent everywhere else, and always in the open edition. In
   * an impersonation session it names the administrator who started it.
   */
  screenWatermark?: { name?: string; account: string };
}

/** Authentication state */
export interface AuthState {
  /** Current authenticated user */
  user: AuthUser | null;
  /** Current session */
  session: AuthClientSession | null;
  /** Whether the user is authenticated */
  isAuthenticated: boolean;
  /** Whether auth state is loading */
  isLoading: boolean;
  /**
   * Set while the page load's session read got no answer. `isLoading` is
   * `false` once that read gives up, and then this says that
   * `isAuthenticated: false` is not a sign-out: the session may still be live.
   */
  sessionReadFailure?: SessionReadFailure | null;
  /** Authentication error */
  error: Error | null;
}

/** Sign in credentials */
export interface SignInCredentials {
  email: string;
  password: string;
}

/**
 * A second factor the server offers for a pending sign-in, as better-auth's
 * `twoFactor()` plugin names it in `twoFactorMethods`: `totp` is an
 * authenticator app the user enrolled, `otp` a code the server sends.
 */
export type TwoFactorMethod = 'totp' | 'otp';

/**
 * objectstack#29105 — a password sign-in the server accepted but did not
 * complete: the account has two-factor sign-in on, so no session exists yet.
 * The server holds the pending sign-in in a short-lived signed cookie; it is
 * finished by `verifySignInTwoFactor` with a code, or abandoned by signing in
 * again.
 */
export interface TwoFactorChallenge {
  /** The factors the server offers for this sign-in (may be empty: backup codes only). */
  methods: TwoFactorMethod[];
}

/** What a sign-in (`AuthClient.signIn`, `signInWithPhonePassword`, `signInWithPhoneOtp`) answers: a session, or a pending two-factor challenge. */
export type SignInResult =
  | { user: AuthUser; session: AuthClientSession; twoFactor?: undefined }
  | { twoFactor: TwoFactorChallenge; user?: undefined; session?: undefined };

/**
 * The code a user enters to finish a pending two-factor sign-in: one from
 * their authenticator app (`totp`), or one of the one-time backup codes they
 * saved at enrollment (`backup-code`).
 */
export type SignInTwoFactorCodeKind = 'totp' | 'backup-code';

/** Sign up data */
export interface SignUpData {
  name: string;
  email: string;
  password: string;
  /**
   * Where the email-verification link lands once the address is verified —
   * e.g. the invitation page the user registered from (objectui#10893).
   * Sent verbatim as better-auth's `/sign-up/email` `callbackURL`; omitted,
   * the server's default (`/`) applies.
   *
   * better-auth accepts only a root-relative path (`/_console/…`) or an
   * absolute URL on a trusted origin. Anything else — including a
   * document-relative `./…` — is refused with `INVALID_CALLBACK_URL` and the
   * WHOLE sign-up fails, so resolve an SPA route against its mount before
   * passing it here.
   */
  callbackURL?: string;
  /**
   * The Cloudflare Turnstile token the sign-up form's widget produced. Sent as
   * the `x-captcha-response` request header, never in the body; required by
   * the server exactly when its public config serves
   * `features.turnstileSiteKey`. Omitted, no header is sent.
   */
  captchaToken?: string;
  /**
   * The id of the invitation this sign-up presents — the last segment of the
   * `/accept-invitation/ID` link the invitee arrived from. Sent in the
   * `/sign-up/email` body as `invitationId`. Under the server's `invite_only`
   * audience posture a sign-up is admitted only by the invitation it
   * presents; an address alone is refused `SELF_REGISTRATION_CLOSED`.
   * Omitted, no field is sent.
   */
  invitationId?: string;
}

/** Auth client configuration */
export interface AuthClientConfig {
  /** Authentication server URL (e.g., "/api/v1/auth") */
  baseURL: string;
  /** Custom fetch function for requests */
  fetchFn?: typeof fetch;
}

/** Social/OIDC provider exposed by the server's `/auth/config` endpoint */
export interface AuthSocialProvider {
  /** Provider id (e.g. 'google', 'github', 'microsoft') */
  id: string;
  /** Display name (e.g. 'Google') */
  name: string;
  /** Whether the provider is enabled on the server */
  enabled: boolean;
  /** 'social' uses better-auth built-in providers, 'oidc' uses generic oauth2 */
  type?: 'social' | 'oidc';
}

/** Public auth configuration returned by the server */
export interface AuthPublicConfig {
  emailPassword?: {
    enabled: boolean;
    disableSignUp?: boolean;
    requireEmailVerification?: boolean;
    /**
     * The shortest password the server accepts (the `auth.password_min_length`
     * setting, otherwise better-auth's default of 8). Absent from a server that
     * predates it; read it through `readPasswordLengthRule`, which falls back
     * to 8.
     */
    minPasswordLength?: number;
    /**
     * The longest password the server accepts (`auth.password_max_length`,
     * otherwise better-auth's default of 128). Absent from a server that
     * predates it; the forms then check no maximum and the server still refuses.
     */
    maxPasswordLength?: number;
  };
  socialProviders?: AuthSocialProvider[];
  features?: {
    twoFactor?: boolean;
    /**
     * RESERVED — declared so the `/auth/config` payload types cleanly, and
     * consumed by nothing in this repository. Enabling it server-side adds
     * **no** passkey entry point to the login page, because there is no passkey
     * sign-in or registration UI for it to gate. Contrast `sso`,
     * `phoneNumberOtp` and `deviceAuthorization` below, which each gate a real
     * surface.
     *
     * Building the flow is objectui#4179, filed unscheduled. This marking
     * follows the maintainer's 2026-08-03 ruling on objectui#2514: document the
     * flag as reserved now, build the UI when the login surface gets roadmap
     * time (at which point it renders driven by this flag).
     *
     * Pinned by `__tests__/reserved-auth-features.test.ts`. That pin fails the
     * moment a consumer appears, because the declaration, this doc comment and
     * `README.md`'s reserved section have to retire in one PR — see the pin's
     * docblock for the retirement checklist.
     */
    passkeys?: boolean;
    /**
     * RESERVED — declared so the `/auth/config` payload types cleanly, and
     * consumed by nothing in this repository. Enabling it server-side adds
     * **no** "email me a sign-in link" entry point to the login page: there is
     * neither a magic-link request step nor a route that consumes the emailed
     * token.
     *
     * Same ruling, same follow-up card and same pin as `passkeys` above
     * (objectui#2514 / objectui#4179 /
     * `__tests__/reserved-auth-features.test.ts`).
     */
    magicLink?: boolean;
    organization?: boolean;
    /**
     * Whether enterprise SSO (domain-routed `@better-auth/sso`) is wired on
     * the server. When falsy the `/sign-in/sso` route isn't mounted, so the
     * login UI hides the "Sign in with SSO" button instead of rendering one
     * that only fails at click time with "No SSO provider is configured".
     */
    sso?: boolean;
    /**
     * SSO-only ("enforced") login. When `true`, the team/console login is
     * locked to the configured IdP (cloud-as-IdP or an external OIDC/SAML
     * provider): the login UI hides the local email/password form and the
     * sign-up link, showing the federated button only — plus an understated
     * break-glass "use a password instead" link so the env owner / local admin
     * can still reach the password form during an IdP outage. The server keeps
     * `emailPassword.enabled` true (managed users simply hold no credential),
     * so this is purely a UI affordance over the same endpoints.
     */
    ssoEnforced?: boolean;
    /**
     * Direct sign-in (`AuthFeaturesConfigSchema.directSignIn` in
     * `@objectstack/spec`): `true` when a signed-out visitor to the sign-in
     * page goes straight to the identity provider, through the server's
     * `GET {authUrl}/sign-in/direct`, and comes back to the page they opened.
     * The server serves `true` only when it mounted that door at start-up and
     * can start that sign-in. Absent or
     * `false` ⇒ the sign-in page is shown as usual.
     */
    directSignIn?: boolean;
    /**
     * The local sign-in path behind direct sign-in, served while the server's
     * direct sign-in setting is on, whatever `directSignIn` reads (it can read
     * `false` when no provider can start, or when the setting was turned on
     * after start-up): `hidden` keeps the sign-in form at
     * `/login?local=1`, `off` means the sign-in form offers no local way in.
     */
    localSignIn?: 'hidden' | 'off';
    /**
     * Where an explicit sign-out returns when the identity provider ends its
     * own session, served on the same terms as `localSignIn`: `hold` returns
     * to the sign-in page, which holds with a button to sign in again;
     * `identity-provider` returns through the direct sign-in start door, so
     * the identity provider's own sign-in page is shown. Read only while
     * `directSignIn` is `true` (the door exists); absent means `hold`.
     */
    afterSignOut?: 'hold' | 'identity-provider';
    /**
     * The managed (cloud-hosted) mode: `true` when the cloud's control plane
     * runs this environment (`isCloudManaged()` server-side; declared as
     * `AuthFeaturesConfigSchema.cloudManaged` in `@objectstack/spec`). People
     * arrive from the hosting organisation through its identity provider, so
     * the server refuses the doors that add people here (invitation creation,
     * `admin/create-user`, `admin/import-users`) and the console does not offer
     * them: Setup → Users says where to invite instead and marks a user no
     * grant reaches beyond the baseline, the organization members page offers
     * no Invite member, the identity import wizard is not offered, and the
     * recovery-password reminder does not show (objectui#13330, the console
     * half of the objectstack-ai/objectstack#25083 ruling). Absent or `false`
     * ⇒ not managed, and none of those surfaces change.
     */
    cloudManaged?: boolean;
    /**
     * The host serves its own organization entries in the account menu
     * (`AuthFeaturesConfigSchema.hostOrganizationMenu` in `@objectstack/spec`,
     * objectstack#40089): the Account app's built-in My Organizations / Create
     * Organization rows and the menu's organization switcher yield, and the
     * rows the host contributes into `grp_account_menu_organization` are the
     * section. A host option, never package metadata. Absent or `false` ⇒ the
     * built-in entries follow `multiOrgEnabled` and `cloudManaged`.
     */
    hostOrganizationMenu?: boolean;
    /**
     * Developer Edition organizations can be created here
     * (`AuthFeaturesConfigSchema.developerEditionCreate` in `@objectstack/spec`):
     * `true` only where the host's organization-create door accepts
     * `?edition=developer`, the value `createOrganization`'s `edition`
     * sends. A create-organization form reads its choices from
     * `organizationEditions`, not from this boolean. Absent or `false` ⇒ no
     * developer choice is served.
     */
    developerEditionCreate?: boolean;
    /**
     * The editions the host's organization-create door accepts besides its
     * default (`AuthFeaturesConfigSchema.organizationEditions` in
     * `@objectstack/spec`): each with its `edition` query value, a `label` and
     * a `hint` the host already resolved in the request language, and its
     * `memberLimit` when one applies. The create-organization dialog draws
     * each as a choice that starts unchecked and sends the picked one's
     * `edition` through `createOrganization`. Absent or empty ⇒ the door
     * takes no edition and no choice is drawn.
     */
    organizationEditions?: readonly OrganizationEditionChoice[];
    /**
     * What an account created here gets (`AuthFeaturesConfigSchema.signUpOffer`
     * in `@objectstack/spec`): a `title` and one to three `lines` (each at
     * most 40 characters) the host already resolved in the request language.
     * The console register page draws it as given, as one line of small text
     * under its description, for an ordinary sign-up only
     * (not an invitation sign-up, not the deployment's first account). With
     * an `application` (`heading`, optional `tagline` and `iconUrl`) the page
     * draws it and the lines in a panel beside the form instead. Absent
     * ⇒ the register page says nothing of the kind.
     */
    signUpOffer?: SignUpOfferText;
    /**
     * When `false`, the server's `beforeCreateOrganization` hook blocks
     * creation of new organizations. The org plugin endpoints (list, update,
     * invite-accept) still work — only fresh creation is forbidden.
     */
    multiOrgEnabled?: boolean;
    /**
     * Phone-number sign-in enabled server-side (better-auth phoneNumber
     * plugin — phone + password, framework#2766).
     */
    phoneNumber?: boolean;
    /**
     * Phone-number OTP sign-in / self-service reset available — requires the
     * phoneNumber plugin plus a deliverable SMS service (framework#2780).
     * Gates the "sign in with verification code" mode and the phone branch
     * of the forgot-password form; falsy hides them so we never render an
     * entry point whose code can never arrive.
     */
    phoneNumberOtp?: boolean;
    /**
     * Whether mail leaves this deployment (`AuthFeaturesConfigSchema.emailDelivery`
     * in `@objectstack/spec`): `true` only when the wired email service reports
     * itself configured; `false` with no email service or the stock `log`
     * transport. The forgot-password form swaps its success screen to "a reset
     * link can't be emailed here, ask an administrator" on an explicit `false`
     * only. It describes the deployment, never an address. Absent (older
     * server) ⇒ the form keeps its "check your email" text.
     */
    emailDelivery?: boolean;
    /**
     * better-auth admin plugin mounted server-side (`auth.plugins.admin`;
     * SCIM forces it on). Gates the admin user-management surfaces — the
     * sys_user create/set-password actions and the identity import wizard
     * entry (framework#2766 / objectstack-ai/objectstack#2782).
     */
    admin?: boolean;
    /**
     * better-auth deviceAuthorization plugin mounted server-side
     * (`auth.plugins.deviceAuthorization`, opt-in / off by default). Gates the
     * RFC 8628 device-approval page: when falsy the `/device`, `/device/approve`
     * and `/device/deny` endpoints aren't wired, so the UI shows an
     * "not enabled" notice instead of a form that only fails on submit
     * (framework#2874 / objectui#2513).
     */
    deviceAuthorization?: boolean;
    /**
     * Which tenancy posture the deployment runs (framework ADR-0105 D1).
     * Non-boolean by design: `multiOrgEnabled` stays the capability gate
     * ("is an organization wall enforced at all?"), while this key only tells
     * the console whether to name the active organization and which actions
     * an organization wall withholds.
     * Absent (older server / config not yet fetched) ⇒ neither.
     */
    tenancyPosture?: TenancyPosture;
    /**
     * Which audience posture is in force — the deployment's declared answer
     * to "who may self-register here" (`invite_only`, the undeclared default;
     * `email_domain`; `open`). A value, not a flag: the spec lists it in
     * `PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS` beside `tenancyPosture`.
     *
     * It does NOT replace `emailPassword.disableSignUp`, and the server does
     * not force that flag from it: under `invite_only` the sign-up route still
     * admits a pending invitee (and a fresh deployment's first owner), so the
     * two keys together read "sign-up is open to invitees only". A surface
     * that offers a generic sign-up therefore reads both — the console's
     * login and register pages and `@object-ui/app-shell`'s exported default
     * ones do, through app-shell's `decideSignUpOffer` (objectui#11691,
     * objectui#11705). Absent (older server / config not yet fetched) ⇒
     * `disableSignUp` alone decides, as it did before the key existed.
     */
    audiencePosture?: AudiencePosture;
    /**
     * The PUBLIC Cloudflare Turnstile site key, served only while the server's
     * opt-in sign-up challenge is on (the spec lists it in
     * `PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS`). Present ⇒ the sign-up door refuses
     * a request without a token, so a sign-up form renders the widget
     * (`TurnstileWidget`) and sends its token. Absent ⇒ no challenge, and the
     * form is what it was before the key existed.
     */
    turnstileSiteKey?: string;
    /**
     * This deployment's public base URL, as the auth layer composes every link
     * it hands out: the configured base URL (`OS_AUTH_URL`, then
     * `BETTER_AUTH_URL`, then `OS_BASE_URL`) with any sub-path it carries, or
     * the loopback fallback when none is set, served as an address only
     * (scheme, host, path). The account app's Mobile App page encodes it in
     * the connect code, never the browser's own address. Absent from a server
     * that does not publish it.
     */
    publicBaseUrl?: string;
  };
}

/** Options when initiating a third-party sign-in */
export interface SignInWithProviderOptions {
  /** URL the provider redirects to after a successful authentication */
  callbackURL?: string;
  /** URL the provider redirects to on error */
  errorCallbackURL?: string;
  /** Provider type — 'social' (default) or 'oidc' for generic oauth2 */
  type?: 'social' | 'oidc';
}

/**
 * One way the signed-in person can sign in: a row of the auth store's account
 * table, as `GET /list-accounts` answers it for the caller. The password is a
 * row too, under {@link CREDENTIAL_PROVIDER_ID}; it is not a linked identity
 * and is never unlinked (ADR-0166 D5).
 */
export interface LinkedAccount {
  /** The account ROW id, which `unlinkAccount` takes. */
  id: string;
  /** The sign-in provider's id: a social or OIDC provider, an SSO provider, or `credential`. */
  providerId: string;
  /** The person's id at that provider. Shown to nobody; with `providerId` it names the identity. */
  accountId: string;
  /** When the row was written, as the server sent it (an ISO time). */
  createdAt?: string;
}

/** The `providerId` of the password row in `GET /list-accounts`: not a linked identity. */
export const CREDENTIAL_PROVIDER_ID = 'credential';

/** Where the provider returns the browser after a link started by `linkSocialAccount`. */
export interface LinkSocialAccountOptions {
  /** Where the browser lands once the identity is linked. */
  callbackURL?: string;
  /** Where the browser lands, with `?error=CODE`, when the link is refused. */
  errorCallbackURL?: string;
}

/** Options for signing out. */
export interface SignOutOptions {
  /**
   * The page the person who signs in next goes on to, when the sign-out leaves
   * the app through the identity provider's logout (objectstack#42893): an
   * in-app path as the router spells it, without the SPA basename
   * (`/accept-invitation/ID`), the same shape as the sign-in page's
   * `?redirect=`. It is kept in this tab for at most ten minutes and is never
   * sent to the provider. Anything but an in-app path is dropped. A sign-out
   * that stays in the page does not use it: the caller routes from there.
   */
  returnTo?: string;
}

/** Auth client interface - abstracts the underlying auth library */
export interface AuthClient {
  /**
   * Sign in with email/password. For an account with two-factor sign-in on,
   * the answer is a `twoFactor` challenge instead of a session
   * (objectstack#29105): finish it with `verifySignInTwoFactor`.
   */
  signIn: (credentials: SignInCredentials) => Promise<SignInResult>;
  /**
   * objectstack#29105 — finish a pending two-factor sign-in with an
   * authenticator code or a backup code; answers the session it installs.
   */
  verifySignInTwoFactor: (
    code: string,
    kind: SignInTwoFactorCodeKind,
  ) => Promise<{ user: AuthUser; session: AuthClientSession }>;
  /** Sign up with email/password. `session` is null when email verification is required. */
  signUp: (data: SignUpData) => Promise<{ user: AuthUser; session: AuthClientSession | null; requiresVerification: boolean }>;
  /** Sign out. `options.returnTo`: see {@link SignOutOptions}. */
  signOut: (options?: SignOutOptions) => Promise<void>;
  /** Get current session */
  getSession: () => Promise<{ user: AuthUser; session: AuthClientSession } | null>;
  /** Reset password request */
  forgotPassword: (email: string) => Promise<void>;
  /** Send (or resend) the email-verification link to the given address. */
  sendVerificationEmail: (email: string, callbackURL?: string) => Promise<void>;
  /** Reset password with token */
  resetPassword: (token: string, newPassword: string) => Promise<void>;
  /** framework#2780 — request a sign-in/verification OTP SMS for the phone number. */
  sendPhoneOtp: (phoneNumber: string) => Promise<void>;
  /**
   * framework#2780 — verify a phone OTP; signs in the number's user. For an
   * account with an enrolled second factor, the answer is a `twoFactor`
   * challenge instead of a session, as `signIn` answers: finish it with
   * `verifySignInTwoFactor`.
   */
  signInWithPhoneOtp: (phoneNumber: string, code: string) => Promise<SignInResult>;
  /**
   * framework#2780 — sign in with phone number + password (no SMS; gated by
   * `features.phoneNumber`). For an account with two-factor sign-in on, the
   * answer is a `twoFactor` challenge instead of a session, as `signIn`
   * answers (objectstack#32107): finish it with `verifySignInTwoFactor`.
   */
  signInWithPhonePassword: (phoneNumber: string, password: string) => Promise<SignInResult>;
  /** framework#2780 — request a password-reset OTP SMS for the phone number. */
  requestPhonePasswordReset: (phoneNumber: string) => Promise<void>;
  /** framework#2780 — reset the password using a phone OTP. */
  resetPasswordWithPhoneOtp: (phoneNumber: string, otp: string, newPassword: string) => Promise<void>;
  /** Change password (requires current password). For users who already have a local password. */
  changePassword: (currentPassword: string, newPassword: string, options?: { revokeOtherSessions?: boolean }) => Promise<void>;
  /** ADR-0069 — start TOTP enrollment; returns the otpauth URI + backup codes. */
  enrollTotp: (password: string) => Promise<{ totpURI: string; backupCodes: string[] }>;
  /** ADR-0069 — verify the first TOTP code to activate enrollment. */
  verifyTotp: (code: string) => Promise<void>;
  /** Set an INITIAL local password for SSO-onboarded users with no credential account. */
  setInitialPassword: (newPassword: string) => Promise<void>;
  /** Whether the current user has a local credential password configured. */
  hasLocalPassword: () => Promise<boolean>;
  /**
   * ADR-0166 D5 — every way the signed-in person can sign in, their password
   * row included (`GET /list-accounts`). Rejects with the server's code.
   * Optional, as are `unlinkAccount` and `linkSocialAccount`: a client
   * without them gets no Linked Accounts page, which then says it could not
   * read the rows. `createAuthClient` supplies all three.
   */
  listLinkedAccounts?: () => Promise<LinkedAccount[]>;
  /**
   * ADR-0166 D5 — unlink one of the person's own rows by its row id
   * (`POST /unlink-account`). The server refuses the last way in
   * (`FAILED_TO_UNLINK_LAST_ACCOUNT`) and a session that is not fresh
   * (`SESSION_NOT_FRESH`); the rejection carries that `code`.
   */
  unlinkAccount?: (accountId: string) => Promise<void>;
  /**
   * ADR-0166 D5 — start linking a sign-in provider to the signed-in person
   * (`POST /link-social`), then navigate the browser to the provider. Call it
   * only from the person's own press (D6 T2).
   */
  linkSocialAccount?: (providerId: string, options?: LinkSocialAccountOptions) => Promise<void>;
  /**
   * Update the signed-in user's profile. Resolves with nothing: the server
   * answers a `{ status: true }` receipt, not the user, so re-read the session
   * (`getSession`) for the stored fields. A refusal rejects (objectstack#36987).
   */
  updateUser: (data: Partial<AuthUser>) => Promise<void>;

  /** Fetch the public auth configuration from the server (providers, features) */
  getConfig: () => Promise<AuthPublicConfig>;
  /**
   * Drop the cached public auth configuration and fetch it again
   * (objectstack#39255). `getConfig()` caches the answer for the signed-in
   * stretch; call this after a change that can move what the server serves,
   * such as a saved settings namespace. Optional: a client without it keeps
   * the cached answer.
   */
  refreshConfig?: () => Promise<AuthPublicConfig>;
  /**
   * [framework ADR-0090 D12 / ADR-0105 D8] What the CALLER may delegate —
   * `GET /api/v1/security/my-delegable-scope`. Used to narrow the
   * scoped-invitation placement pickers to the units and positions the issuer
   * can actually hand out. `null` when the deployment doesn't expose it (no
   * delegated-administration runtime ⇒ 501, or the request failed) — consumers
   * then hide placement rather than offering something that would be refused.
   */
  describeDelegableScope: () => Promise<DelegableScope | null>;
  /** Initiate sign-in with a third-party provider (Google, GitHub, OIDC, etc.) */
  signInWithProvider: (providerId: string, options?: SignInWithProviderOptions) => Promise<void>;

  // --- Organization / Workspace methods ---

  /** List organizations the current user belongs to */
  listOrganizations: () => Promise<AuthOrganization[]>;
  /**
   * Create a new organization.
   *
   * `timezone` (objectui#11908) is the creator's IANA zone, for example the
   * browser's `Intl.DateTimeFormat().resolvedOptions().timeZone`. It travels
   * as the `timezone` QUERY parameter of `POST /organization/create`, never in
   * the body, which stays `{ name, slug, logo }`. Omitted or empty, nothing is
   * sent and the server keeps its default zone; the server judges the value.
   *
   * `edition` is the `edition` value of one of the host's
   * `features.organizationEditions` choices (for example `developer`). It
   * travels as the `edition` QUERY parameter the same way, and only a host
   * that serves that choice accepts it. Omitted, nothing is sent.
   */
  createOrganization: (data: {
    name: string;
    slug: string;
    logo?: string;
    timezone?: string;
    edition?: string;
  }) => Promise<AuthOrganization>;
  /** Set the active organization for the current session */
  setActiveOrganization: (orgId: string) => Promise<AuthOrganization | null>;
  /** Get the full active organization object */
  getActiveOrganization: () => Promise<AuthOrganization | null>;
  /** Get the current user's member row for the active organization (role, etc.) */
  getActiveMember: () => Promise<AuthOrganizationMember | null>;
  /** Get members of an organization */
  getMembers: (orgId: string) => Promise<AuthOrganizationMember[]>;
  /** Invite a member to an organization */
  inviteMember: (data: {
    organizationId: string;
    email: string;
    role: string;
    /**
     * [framework ADR-0105 D8] Placement intent — the business unit the invitee
     * lands in and the positions they are assigned on acceptance. Authorized
     * SERVER-side against the ISSUER's `adminScope`: an out-of-scope pair
     * rejects the whole invitation, so this is a request, never an authority.
     */
    businessUnitId?: string;
    positions?: string[];
  }) => Promise<AuthInvitation>;
  /** Remove a member from an organization */
  removeMember: (data: { organizationId: string; memberIdOrEmail: string }) => Promise<void>;
  /** Update a member's role */
  updateMemberRole: (data: { organizationId: string; memberId: string; role: string }) => Promise<void>;
  /** Update organization details */
  updateOrganization: (orgId: string, data: Partial<Pick<AuthOrganization, 'name' | 'slug' | 'logo' | 'metadata'>>) => Promise<AuthOrganization>;
  /** Delete an organization */
  deleteOrganization: (orgId: string) => Promise<void>;
  /** Current user leaves the given organization */
  leaveOrganization: (orgId: string) => Promise<void>;

  // --- Invitation methods ---

  /** List pending invitations for an organization (owner/admin) */
  listInvitations: (orgId: string) => Promise<AuthInvitation[]>;
  /** Cancel an invitation (owner/admin) */
  cancelInvitation: (invitationId: string) => Promise<void>;
  /** Get an invitation by id (used by accept-invitation landing page) */
  getInvitation: (invitationId: string) => Promise<AuthInvitation>;
  /**
   * The signed-out preview of an invitation (organization, inviter, masked
   * address). Needs no session. Resolves `null` for the server's one
   * not-found answer (unknown, expired, used or withdrawn id) — read it as
   * "this invitation is no longer valid"; rejects on any other failure,
   * including a 404 that does not carry that answer's body (a server without
   * the route).
   */
  getInvitationPreview: (invitationId: string) => Promise<AuthInvitationPreview | null>;
  /** Accept an invitation as the current user */
  acceptInvitation: (invitationId: string) => Promise<void>;
  /**
   * The one-step invitation acceptance (objectstack
   * `POST /organization/accept-invitation-one-step`). With the mailbox
   * proof the invitation mail's link carries, it needs no session: it creates
   * the account (or sets the password of an unverified one), verifies the
   * address, accepts and signs in, answering `accepted`, or `sign_in` when the
   * address has an account the person signs in to as today. Without a proof it
   * accepts for the signed-in session when its address is the invited one and
   * verified, else answers `verify_email`. Rejects with the server's `code` and
   * `status` otherwise (`INVALID_TOKEN` for any proof that does not admit).
   */
  acceptInvitationOneStep: (input: AuthInvitationOneStepInput) => Promise<AuthInvitationOneStepOutcome>;
  /** Reject an invitation as the current user */
  rejectInvitation: (invitationId: string) => Promise<void>;
  /** List invitations addressed to the current user */
  listUserInvitations: () => Promise<AuthInvitation[]>;
}

/**
 * Preview mode configuration options.
 * When preview mode is active, the auth provider auto-logs in a simulated user
 * and bypasses login/registration screens.
 */
export interface PreviewModeOptions {
  /** Auto-login as simulated user, skipping login/registration pages */
  autoLogin?: boolean;
  /** Permission role for the simulated preview user */
  simulatedRole?: 'admin' | 'user' | 'viewer';
  /** Display name for the simulated preview user */
  simulatedUserName?: string;
  /** Restrict the preview session to read-only operations */
  readOnly?: boolean;
  /** Preview session duration in seconds (0 = no expiration) */
  expiresInSeconds?: number;
  /** Banner message displayed in the UI during preview mode */
  bannerMessage?: string;
}

/** Props for custom link components used in auth forms (e.g. React Router's Link) */
export interface AuthLinkComponentProps {
  /** Target URL */
  href: string;
  /** CSS class names */
  className?: string;
  /** Link content */
  children: React.ReactNode;
}

/** Organization (workspace/tenant) */
export interface AuthOrganization {
  /** Unique organization identifier */
  id: string;
  /** Organization display name */
  name: string;
  /** URL-friendly slug */
  slug: string;
  /** Organization logo URL */
  logo?: string | null;
  /** Custom metadata */
  metadata?: Record<string, unknown>;
  /** Creation timestamp */
  createdAt?: string;
}

/** Organization invitation */
export interface AuthInvitation {
  /** Invitation record ID */
  id: string;
  /** Organization ID */
  organizationId: string;
  /** Invited email address */
  email: string;
  /** Role to be granted upon acceptance */
  role: string;
  /**
   * Lifecycle status, as the CLOSED set better-auth stores.
   *
   * Was an open `string` with the four members living in this comment, which
   * left every consumer to be liberal about the fifth value that comment could
   * not forbid (objectui#3879). The union is `AuthInvitationStatus` now, and
   * `createAuthClient` narrows the wire value onto it at the boundary — so a
   * screen reading this field can switch on it exhaustively.
   */
  status: AuthInvitationStatus;
  /** Expiration timestamp */
  expiresAt?: string;
  /** ID of the inviting user */
  inviterId?: string;
  /** Organization snapshot (populated by getInvitation) */
  organizationName?: string;
  /** Organization slug snapshot */
  organizationSlug?: string;
}

/**
 * What a signed-out visitor may learn about an invitation from the id its link
 * carries: the server's `GET {authUrl}/organization/invitation-preview?id=ID`
 * (objectstack `plugin-auth` `invitation-preview.ts`). Exactly these three keys.
 */
export interface AuthInvitationPreview {
  /** The inviting organization's display name. */
  organizationName: string;
  /** The inviter's name; `null` when that account is gone or carries no name. */
  inviterName: string | null;
  /**
   * The invited address, MASKED by the server (`a***@acme.com`). A hint for
   * the visitor to recognise, never a value to prefill: it is not an address.
   */
  email: string;
}

/** The body of the one-step invitation acceptance. */
export interface AuthInvitationOneStepInput {
  invitationId: string;
  /** The mailbox proof from the invitation mail's link; absent for a signed-in session. */
  proof?: string;
  name?: string;
  password?: string;
}

/** What the one-step invitation acceptance answers. */
export type AuthInvitationOneStepOutcome =
  | { outcome: 'accepted'; organizationId: string }
  | { outcome: 'sign_in' }
  | { outcome: 'verify_email' };

/** Organization member */
export interface AuthOrganizationMember {
  /** Member record ID */
  id: string;
  /** Organization ID */
  organizationId: string;
  /** User ID */
  userId: string;
  /** Role within the organization */
  role: string;
  /** User info (populated on list) */
  user?: {
    id: string;
    name: string;
    email: string;
    image?: string;
  };
  /** Creation timestamp */
  createdAt?: string;
}

/**
 * Configuration for the React `<AuthProvider>` component.
 *
 * Not named `AuthProviderConfig`: `@objectstack/spec` 19.0 and earlier used that
 * name for an OAuth provider registration, a different object (objectstack#4115).
 */
export interface AuthProviderOptions {
  /** Authentication server URL */
  authUrl: string;
  /** Auth client instance (if already created) */
  client?: AuthClient;
  /** Callback when auth state changes */
  onAuthStateChange?: (state: AuthState) => void;
  /** Path to redirect to when not authenticated */
  redirectTo?: string;
}
