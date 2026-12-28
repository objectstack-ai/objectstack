// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25224 cut 16] The better-auth plugin list `AuthManager` builds — the body
 * of its private `buildPluginList()` method, which `createAuthInstance` calls
 * once per build — moved out of `auth-manager.ts` whole.
 *
 * A MOVE, not a redesign. The function below is that method's body as it
 * stood, re-indented one level and otherwise unedited: the same reset of the
 * degraded-feature record and the JWT signing verdict, the same `enabled`
 * table (the env and config precedence it documents, the SCIM coherence
 * re-check), and the same plugins in the same order — `bearer`, the
 * `organization` factory, `twoFactor`, breached-password rejection, `admin`,
 * `phoneNumber`, `magicLink`, the generic OAuth providers, the OIDC provider
 * with its `jwt` plugin, `sso`, `scim`, device authorization and the custom
 * session — each with its own failure tier, as the method's docblock states.
 * (Since the move one plugin joined the list: the one-time token, ahead of
 * the custom session, for the mobile sign-in hand-off.)
 * The `organization` factory's body was moved out by cut 15; its arrow, which
 * hands that body its host, moves here with the rest.
 *
 * ## How the moved body reaches the class
 *
 * The shape #23050 set for `rest-server.ts` (its `data-action-routes.ts`
 * header carries the full reasoning), which the fifteen `auth-manager-*.ts`
 * modules split out before this one follow. `buildPluginList` keeps its place,
 * its docblock, its signature and its return type in the class; its body is
 * now one literal of exactly the {@link PluginListHost} members the body
 * reads, plus a `.call`. The `async` moved from the method to the function
 * below, and the method returns the function's own promise.
 *
 * The body's `this` was the manager; it is now that host. Every member it
 * reads but four is a method, and each goes as a closure that calls it on the
 * manager at call time, so a test double or spy set on the manager is still
 * the one the body reaches — including from the callbacks it hands
 * better-auth, which run long after this function returns. Of the four
 * fields, two go as GETTERS: `config`, because the class reassigns it after
 * construction (`setRuntimeBaseUrl` and `applyConfigPatch`), and
 * `degradedFeatures`, as every field this series carries goes. Two go as a
 * GET/SET pair, because the body writes them: `jwtSigningFailureReported`,
 * which it resets, and `orgRolesMap`, which the `organization` arrow's host
 * writes through. Each setter writes the manager's own field, so every reader
 * of those fields reads what the body wrote, at the same moment as before.
 * The method builds the host each time it is called, as every method stub in
 * this series does.
 *
 * The `organization` arrow builds its own host from `this`, which is now this
 * host: each of its closures calls this host's closure, which calls the
 * manager's method, and its getter and setter go through this host's pair to
 * the manager's field, so it reaches the same member at the same moment as
 * before. `readBooleanEnv` and `consentOrganizationOf` are the two top-level
 * declarations of `auth-manager.ts` the body reads that were not exported;
 * they are exported in place there, per ruling 6364006498 (A), and imported
 * here by value with the five that already were. `src/index.ts` names its
 * `auth-manager.ts` exports one by one, so those exports publish nothing.
 *
 * Nothing re-exports this module, so the published surface does not move.
 */

import { agentForwardIdentityViewPlugin } from './agent-forward-identity-view.js';
import { issuedAtMsAccessTokenClaim } from './mcp-token-revocation.js';
import type { AuthPluginConfig } from '@objectstack/spec/system';
import { MCP_OAUTH_SCOPES } from '@objectstack/spec/ai';
import { resolveUserAuthzGrants } from '@objectstack/core';
import { applyPlatformAdminImpersonation } from './admin-impersonate-endpoint.js';
import { requireSecondFactorAtCodeAndLinkDoors } from './second-factor-code-and-link-doors.js';
import { buildOrganizationPlugin, type OrganizationPluginHost } from './auth-manager-organization-plugin.js';
import { ACCEPT_INVITATION_ONE_STEP_PATH, buildInvitationProofDoorPlugin } from './invitation-mailbox-proof.js';
import {
  OAUTH_ORGANIZATION_CLAIM,
  assertScimAdminCoherence,
  consentOrganizationOf,
  readBooleanEnv,
  resolveDcrEnabled,
  resolveOidcProviderEnabled,
  resolveScimEnabled,
  resolveTwoFactorEnabled,
  type AuthManager,
} from './auth-manager.js';
import {
  buildAdminPluginSchema,
  buildDeviceAuthorizationPluginSchema,
  buildOauthProviderPluginSchema,
  buildPhoneNumberPluginSchema,
  buildTwoFactorPluginSchema,
} from './auth-schema-config.js';
import { isPlaceholderEmail } from './placeholder-email.js';
import { SSO_PROVIDER_SIGN_IN_FIELDS, ssoSamlOptions } from './sso-sign-in-options.js';
import { logAfterResponseSendFailure, sendAfterResponseOnPublicDoor } from './run-after-response.js';
import {
  ONE_TIME_TOKEN_EXPIRES_IN_MINUTES,
  oneTimeTokenStoreHasher,
  registeredAppSchemesOf,
} from './one-time-token-handoff.js';
import { userInfoLocaleClaim } from './oidc-userinfo-locale-claim.js';
import { refuseGrantForBannedUser } from './oauth-grant-ban-refusal.js';
import { refuseUserInfoForBannedUser } from './oauth-token-read-ban-refusal.js';
import { buildTurnstileSignUpPlugin, reportHalfConfiguredTurnstile, resolveTurnstileKeys } from './turnstile-sign-up.js';
import { readMountDoor, readRequestClientAddress } from './request-client-address.js';
import { insecureRedirectAllowanceForBoot } from './oauth-insecure-redirect-allowance.js';
import { toGenericOAuthConfig } from './oidc-provider-entries.js';

/**
 * The `AuthManager` members the function below reads — every one of them, and
 * no other. Each is typed AS the class member (an indexed access on the
 * class), so a change to a member's signature on the class is a change here
 * too, and naming a member the class does not have is a compile error.
 * `config` and `degradedFeatures` are read-only here: the host hands them out
 * through getters. `jwtSigningFailureReported` and `orgRolesMap` are written
 * through, so the host hands each out as a getter and a setter over the
 * manager's own field.
 */
export interface PluginListHost {
  addOptionalPlugin: AuthManager['addOptionalPlugin'];
  buildJwtPlugin: AuthManager['buildJwtPlugin'];
  computeAuthGate: AuthManager['computeAuthGate'];
  readonly config: AuthManager['config'];
  readonly degradedFeatures: AuthManager['degradedFeatures'];
  deliverPhoneOtp: AuthManager['deliverPhoneOtp'];
  emailLocaleArg: AuthManager['emailLocaleArg'];
  enforceSessionControls: AuthManager['enforceSessionControls'];
  getAppName: AuthManager['getAppName'];
  getAudience: AuthManager['getAudience'];
  getAuthContext: AuthManager['getAuthContext'];
  getConsolePageUrl: AuthManager['getConsolePageUrl'];
  getDataEngine: AuthManager['getDataEngine'];
  getEmailService: AuthManager['getEmailService'];
  getMcpResourceUrl: AuthManager['getMcpResourceUrl'];
  getApi: AuthManager['getApi'];
  isPlatformAdminUserId: AuthManager['isPlatformAdminUserId'];
  isSsoOnlyMode: AuthManager['isSsoOnlyMode'];
  jwtSigningFailureReported: AuthManager['jwtSigningFailureReported'];
  multiOrgPostureEffective: AuthManager['multiOrgPostureEffective'];
  orgRolesMap: AuthManager['orgRolesMap'];
  reconcileScimUserLifecycle: AuthManager['reconcileScimUserLifecycle'];
  resolveAuthSecret: AuthManager['resolveAuthSecret'];
  resolveMembershipRole: AuthManager['resolveMembershipRole'];
  resolveTwoFactorAccountLockout: AuthManager['resolveTwoFactorAccountLockout'];
  screenWatermarkFor: AuthManager['screenWatermarkFor'];
  assertPasswordNotReused: AuthManager['assertPasswordNotReused'];
  recordPasswordHistory: AuthManager['recordPasswordHistory'];
  stampPasswordChangedAt: AuthManager['stampPasswordChangedAt'];
  storedRecipientLocale: AuthManager['storedRecipientLocale'];
  validateAudienceAdmission: AuthManager['validateAudienceAdmission'];
}

/**
 * better-auth's `haveIBeenPwned` default door list, as the installed vendor
 * declares it. Handing the plugin an explicit list replaces that default, so
 * the list the platform hands it is this one plus the one-step invitation
 * acceptance; the card's test reads the installed vendor default and pins the
 * two equal, so a vendor that grows its list reds that test instead of
 * silently losing the addition.
 */
export const BREACH_CHECK_VENDOR_DEFAULT_PATHS: readonly string[] = [
  '/sign-up/email',
  '/change-password',
  '/reset-password',
  '/email-otp/reset-password',
  '/phone-number/reset-password',
  '/admin/create-user',
  '/admin/set-user-password',
];

/**
 * The body of `AuthManager.buildPluginList()`; the method's docblock and the
 * comments in it are its contract.
 */
export async function buildPluginList(this: PluginListHost): Promise<any[]> {
  this.degradedFeatures.clear();
  // Same lifecycle as degradedFeatures: an operator who fixes the cause and
  // triggers a rebuild gets a fresh verdict, and a fresh log line if it is
  // still broken. (The Ed25519 probe itself is NOT reset — it is a property
  // of the runtime, which a rebuild cannot change.)
  this.jwtSigningFailureReported = false;
  const pluginConfig: Partial<AuthPluginConfig> = this.config.plugins ?? {};
  const plugins: any[] = [];

  // Defaults — kept in sync with `AuthPluginConfigSchema` in
  // @objectstack/spec/system/auth-config.zod.ts. The frontend AuthProvider
  // (in @object-ui/app-shell) calls `/api/v1/auth/organization/list` on
  // every load; making the org plugin opt-out (default true) avoids
  // 404s and the noisy "Failed to load organizations" warning.
  //
  // `OS_OIDC_PROVIDER_ENABLED` lets operators flip the OIDC IdP on
  // without re-deploying with a code change (mirrors the
  // `OS_MULTI_ORG_ENABLED` / `OS_DISABLE_SIGNUP` pattern). When set, the
  // env var WINS over the config-file setting so platform operators can
  // override per-environment without touching the application bundle.
  // Use the shared `readBooleanEnv` parser (same as OS_AUTH_TWO_FACTOR /
  // OS_AUTH_PASSWORD_REJECT_BREACHED / OS_DISABLE_SIGNUP) so these accept the
  // platform-standard truthy set (`true`/`1`/`yes`/`on`, case-insensitive)
  // instead of only the literal string `'true'` — a repeated operator footgun
  // (`OS_SSO_ENABLED=1` silently parsed as disabled).
  //
  // Precedence for `scim` / `sso` / `ssoDomainVerification` (#13439,
  // maintainer ruling 2026-08-31): an EXPLICIT config value wins over the
  // env var; the env var decides only where the config leaves the key unset
  // (tri-state `z.boolean().optional()` in AuthPluginConfigSchema). This is
  // deliberately the OPPOSITE of the env-wins order the OIDC/2FA/HIBP keys
  // above keep: for these three, config is how the code constructing the
  // AuthPlugin states a value the deployment env must not silently outrank
  // (the cloud control plane's plan-derived `plugins.scim` is the known
  // writer), while the operator per-environment override survives for every
  // deployment that leaves the keys unset.
  const ssoFromEnv = readBooleanEnv('OS_SSO_ENABLED');
  // Opt-in DNS domain-verification for external SSO providers (ADR-0135 D6).
  // OFF by default → today's behavior exactly (register → login immediately).
  // ON → @better-auth/sso mounts /sso/{request-domain-verification,verify-domain}
  // AND enforces a HARD login gate: a provider whose domain is not DNS-verified
  // rejects logins ("Provider domain has not been verified"). The two are
  // coupled in @better-auth/sso (the endpoints only register when
  // `domainVerification.enabled`), so this single flag governs both. Requires
  // `OS_SSO_ENABLED` (the sso plugin must be loaded to honor it).
  const ssoDomainVerifyFromEnv = readBooleanEnv('OS_SSO_DOMAIN_VERIFICATION');
  // @better-auth/scim's `active:false` → ban runs through the admin plugin,
  // and org-scoped tokens need the organization plugin — so enabling SCIM
  // forces `admin` on (organization already defaults on). See ADR-0134.
  // An explicit `plugins.admin: false` beside effective SCIM is a
  // contradiction refused below (#13816) — never silently honoured.
  const scimEffective = resolveScimEnabled(pluginConfig);
  // Re-checked here (the constructor already refused a conflicted BOOT
  // config) because this is where the env var is actually read: an
  // OS_SCIM_ENABLED that appears between construction and the lazy
  // better-auth build would otherwise mount SCIM with its ADR-0134
  // deprovisioning path silently declined.
  assertScimAdminCoherence(pluginConfig);
  const hibpFromEnv = readBooleanEnv('OS_AUTH_PASSWORD_REJECT_BREACHED');
  const enabled = {
    organization: pluginConfig.organization ?? true,
    // [#30201] Shared decision point (env → config), see
    // resolveTwoFactorEnabled — the MFA gate and the require_mfa write guard
    // ask the same question, so a requirement is never enforced unenrollable.
    twoFactor: resolveTwoFactorEnabled(pluginConfig),
    passwordRejectBreached: hibpFromEnv ?? pluginConfig.passwordRejectBreached ?? false,
    passkeys: pluginConfig.passkeys ?? false,
    magicLink: pluginConfig.magicLink ?? false,
    // Shared decision point (env → config → follows OS_MCP_SERVER_ENABLED),
    // see resolveOidcProviderEnabled — keep auth-plugin.ts / features in sync.
    oidcProvider: resolveOidcProviderEnabled(pluginConfig),
    deviceAuthorization: pluginConfig.deviceAuthorization ?? false,
    admin: pluginConfig.admin ?? scimEffective,
    // #2766 V1.5 — phone+password sign-in. Opt-in; OTP flows stay off until
    // SMS infrastructure exists (tracked separately).
    phoneNumber: (pluginConfig as any).phoneNumber ?? false,
    sso: pluginConfig.sso ?? ssoFromEnv ?? false,
    ssoDomainVerification: pluginConfig.ssoDomainVerification ?? ssoDomainVerifyFromEnv ?? false,
    scim: scimEffective,
  };

  // bearer() — ALWAYS enabled.
  //
  // Enables token-based authentication for cross-origin and mobile clients
  // where third-party cookies are blocked (e.g. Safari ITP, Chrome CHIPS,
  // native apps). The plugin:
  //   • Accepts `Authorization: Bearer <token>` on incoming requests and
  //     transparently resolves the session as if a cookie had been sent.
  //   • Emits a `set-auth-token` response header on sign-in / session-refresh
  //     that the client can store (e.g. in `localStorage`) and replay on
  //     subsequent requests.
  //
  // This mirrors how Salesforce, Notion, Supabase and first-party mobile
  // SDKs handle auth. Cookie-based auth remains available for same-origin
  // browser deployments; bearer is additive, not a replacement.
  const { bearer } = await import('better-auth/plugins/bearer');
  plugins.push(bearer());

  // [ADR-0090 D10 rule 5, #28367] ALWAYS enabled, inert outside a forwarded
  // agent request: answers the identity mount's request-scoped view of the
  // delegating user from memory, so an agent's identity-route forward is
  // served with no session of record. See `agent-forward-identity-view.ts`.
  plugins.push(agentForwardIdentityViewPlugin() as any);

  // Opt-in Cloudflare Turnstile on email sign-up: mounted only when BOTH keys
  // are configured, through the same resolver `getPublicConfig()` advertises
  // `features.turnstileSiteKey` from. Not an optional plugin: a guard that
  // fails to build must fail the build, never leave sign-up open while the
  // Console renders a widget. See `turnstile-sign-up.ts`.
  reportHalfConfiguredTurnstile();
  const turnstileKeys = resolveTurnstileKeys();
  if (turnstileKeys) {
    plugins.push(await buildTurnstileSignUpPlugin(turnstileKeys));
  }

  if (enabled.organization) {
    // [#25224 cut 15] The body of this factory moved to
    // `auth-manager-organization-plugin.ts`; this arrow hands it the members
    // it reads (`OrganizationPluginHost`).
    await this.addOptionalPlugin(plugins, 'organization', () => {
      const readConfig = () => this.config;
      const readOrgRolesMap = () => this.orgRolesMap;
      const writeOrgRolesMap = (v: AuthManager['orgRolesMap']) => { this.orgRolesMap = v; };
      const host: OrganizationPluginHost = {
        get config() { return readConfig(); },
        emailLocaleArg: (...a) => this.emailLocaleArg(...a),
        getAppName: (...a) => this.getAppName(...a),
        getAudience: (...a) => this.getAudience(...a),
        getAuthContext: (...a) => this.getAuthContext(...a),
        getConsolePageUrl: (...a) => this.getConsolePageUrl(...a),
        getDataEngine: (...a) => this.getDataEngine(...a),
        getEmailService: (...a) => this.getEmailService(...a),
        multiOrgPostureEffective: (...a) => this.multiOrgPostureEffective(...a),
        get orgRolesMap() { return readOrgRolesMap(); },
        set orgRolesMap(v) { writeOrgRolesMap(v); },
        resolveMembershipRole: (...a) => this.resolveMembershipRole(...a),
        storedRecipientLocale: (...a) => this.storedRecipientLocale(...a),
      };
      return buildOrganizationPlugin.call(host);
    });
    // [#34257] The one-step acceptance door for the invitation mail's mailbox
    // proof (`invitation-mailbox-proof.ts`), beside the plugin it accepts through.
    plugins.push(await buildInvitationProofDoorPlugin({
      getApi: () => this.getApi(),
      validateAudienceAdmission: (...a) => this.validateAudienceAdmission(...(a as Parameters<AuthManager['validateAudienceAdmission']>)),
      isSsoOnlyMode: () => this.isSsoOnlyMode(),
      getDataEngine: () => this.getDataEngine(),
      counterStore: () => this.config.sharedCounterStore?.() ?? Promise.reject(new Error('no shared counter store')),
      stampPasswordChangedAt: (userId) => this.stampPasswordChangedAt(userId),
      assertPasswordNotReused: (userId, candidate, verify) => this.assertPasswordNotReused(userId, candidate, verify),
      recordPasswordHistory: (userId, oldHash) => this.recordPasswordHistory(userId, oldHash),
    }));
  }

  if (enabled.twoFactor) {
    const { twoFactor } = await import('better-auth/plugins/two-factor');
    // An account with an enrolled second factor is signed in by no one-time
    // code or sign-in link alone: the code and link doors ask for the second
    // factor, as password sign-in does. Throws (fails the build) when the
    // vendor plugin no longer exposes the password door's challenge to reuse.
    // See `second-factor-code-and-link-doors.ts`.
    plugins.push(requireSecondFactorAtCodeAndLinkDoors(twoFactor({
      schema: buildTwoFactorPluginSchema(),
      // ADR-0069 D2 (#3690) — the operator's lockout policy governs BOTH
      // stages of sign-in, not just the password one.
      accountLockout: this.resolveTwoFactorAccountLockout(),
    })));
  }

  // Breached-password rejection (ADR-0069 D1). Native, stateless: a
  // k-anonymity range check against Have I Been Pwned on better-auth's
  // password-mutating endpoints (sign-up / change / reset — the plugin's
  // defaults). The plaintext password is never sent; only the first 5 SHA-1
  // hex chars leave the process. Rejects with PASSWORD_COMPROMISED.
  if (enabled.passwordRejectBreached) {
    const { haveIBeenPwned } = await import('better-auth/plugins/haveibeenpwned');
    plugins.push(haveIBeenPwned({
      // The plugin's own default doors, plus the one-step invitation
      // acceptance, which sets a password too.
      paths: [...BREACH_CHECK_VENDOR_DEFAULT_PATHS, ACCEPT_INVITATION_ONE_STEP_PATH],
      customPasswordCompromisedMessage:
        'This password has appeared in a known data breach. Please choose a different one.',
    }));
  }

  if (enabled.admin) {
    await this.addOptionalPlugin(plugins, 'admin', async () => {
      const { admin } = await import('better-auth/plugins/admin');
      // The vendor admin plugin: what create-user and import-users drive,
      // impersonation, and better-auth's own /admin/* routes (set-role,
      // list-users, …). Ban/unban, unlock and set-password are ObjectStack
      // mounts served with or without it (`plugins.admin` in auth-config.zod.ts).
      // Schema mapping ensures the plugin's added user/session columns
      // match ObjectStack's snake_case conventions (ban_reason,
      // ban_expires, impersonated_by). `role` and `banned` are already
      // snake_case-compatible.
      const adminPlugin: any = admin({
        schema: buildAdminPluginSchema(),
      });

      // ADR-0068 D2 — re-authorize `/admin/impersonate-user` on ObjectStack's
      // platform-admin predicate, IN PLACE on this plugin's own endpoints
      // record. See `admin-impersonate-endpoint.ts` for the measurement that
      // picked this shape over a second plugin (which boots and serves, but
      // makes `checkEndpointConflicts` log an error on every start) and over
      // a raw Hono mount (forbidden: hand-rolled signed cookies, and it would
      // silently detach the #8243 rotation hook keyed on this path).
      //
      // Every OTHER better-auth-native `/admin/*` route still gates on the
      // legacy scalar and still refuses platform admins — that is the parent
      // card's remaining surface, deliberately untouched here. (A caller the
      // ADR-0069 policy holds is refused on those ahead of the vendor, by the
      // global before-hook — `VENDOR_ROLE_SCALAR_ADMIN_PATHS`.)
      //
      // ADR-0069 D3 — the same endpoint refuses a caller the policy holds,
      // asked of the session gate's own posture carrier (`computeAuthGate`,
      // the first entry of `resolveUserAuthGates`); see the endpoint module.
      const rewired = await applyPlatformAdminImpersonation(
        adminPlugin,
        (userId: string) => this.isPlatformAdminUserId(userId),
        (userId: string, organizationId: string | undefined) =>
          this.computeAuthGate(userId, organizationId, false),
      );
      if (!rewired) {
        // The vendor renamed or dropped the endpoint. Say so loudly: the
        // route then falls back to the vendor's own handler, which refuses
        // every platform admin — a broken button, not an open door.
        console.error(
          '[AuthManager] better-auth\'s admin plugin no longer exposes a ' +
          '`impersonateUser` endpoint at /admin/impersonate-user, so the ' +
          'ADR-0068 platform-admin authorization could NOT be applied. ' +
          'Impersonation will refuse every ObjectStack platform admin until ' +
          'admin-impersonate-endpoint.ts is updated for the new vendor shape.',
        );
      }
      return adminPlugin;
    });
  }

  if (enabled.phoneNumber) {
    await this.addOptionalPlugin(plugins, 'phoneNumber', async () => {
    const { phoneNumber } = await import('better-auth/plugins/phone-number');
    // #2766 V1.5 wired phone+password sign-in; #2780 opens the OTP surface
    // (`/phone-number/send-otp` + `/verify`, `/request-password-reset` +
    // `/reset-password`) whenever an SMS service is available — resolved
    // lazily per send so the plugin list stays stable while the capability
    // upgrades at kernel:ready. Without one, sendOTP still fails loudly
    // (400 SMS_SERVICE_REQUIRED) instead of silently logging. signUpOnVerification
    // stays deliberately NOT configured — phone-only accounts are created
    // by the admin create-user/import routes with a placeholder email
    // (see placeholder-email.ts), never by OTP self-signup.
    const otpCfg = this.config.phoneOtp ?? {};
    // The reset text, sent the way the emailed reset sends its mail
    // (`sendResetPassword`, `auth-manager-auth-instance.ts`): on the public
    // door after the response, its failure logged on the server.
    const sendPasswordResetText = sendAfterResponseOnPublicDoor(
      async ({ phoneNumber: phone, code }: { phoneNumber: string; code: string }) => {
        await this.deliverPhoneOtp(phone, code);
      },
      (error) => logAfterResponseSendFailure(this.config.logger, 'phone password-reset text', error),
    );
    return phoneNumber({
      schema: buildPhoneNumberPluginSchema(),
      // Wrong-code attempts before the stored OTP is invalidated. Explicit
      // (even though 3 is the better-auth default) — #2780 names it a
      // security requirement, so it must not drift with a dependency bump.
      allowedAttempts: otpCfg.allowedAttempts ?? 3,
      ...(otpCfg.expiresIn != null ? { expiresIn: otpCfg.expiresIn } : {}),
      ...(otpCfg.otpLength != null ? { otpLength: otpCfg.otpLength } : {}),
      // Reject garbage before an SMS is paid for (same shape rule as the
      // admin endpoints' normalizePhoneNumber).
      phoneNumberValidator: (phone: string) =>
        /^\+?[0-9]{6,15}$/.test(String(phone ?? '').replace(/[\s\-().]/g, '')),
      // Sign-in / verify OTP. Throws surface to the endpoint (better-auth
      // awaits this callback on /phone-number/send-otp), so the guard's
      // TOO_MANY_REQUESTS becomes an honest 429 to the client.
      sendOTP: async ({ phoneNumber: phone, code }) => {
        await this.deliverPhoneOtp(phone, code);
      },
      // Self-service password reset OTP (`/phone-number/request-password-
      // reset`). The request answers the same way for any number, answers
      // at once and does not wait on the SMS send, as the emailed reset
      // does: a call that carries a `Request` — the public door — resolves
      // immediately and the text is built and sent after the response
      // (`sendAfterResponseOnPublicDoor`); what the send does is logged on
      // the server and never reaches the caller, who is answered
      // `{ status: true }` either way. better-auth hands this callback the
      // endpoint context, not the `Request` the emailed reset is handed
      // (`sendPasswordResetOTP(data, ctx)`, better-auth 1.7.12
      // `plugins/phone-number/routes.mjs`), so the context's own `request`
      // is what decides: a server-side `auth.api.*` call carries none and
      // still awaits its send.
      sendPasswordResetOTP: (data, ctx) => sendPasswordResetText(data, ctx?.request),
    });
    });
  }

  if (enabled.magicLink) {
    await this.addOptionalPlugin(plugins, 'magicLink', async () => {
    const { magicLink } = await import('better-auth/plugins/magic-link');
    // magic-link reuses the `verification` table — no extra schema mapping needed.
    //
    // The link's lifetime, in seconds, and the ONE source for it: the mount
    // states it and the mail's `expiresInMinutes` is derived from it, so the
    // copy says what the link does. 300 s is the lifetime the link already
    // had through the vendor default (`opts.expiresIn || 300`, better-auth
    // 1.7.12 `plugins/magic-link/index.mjs`), now written down so a
    // dependency bump cannot move it under the mail. ⛔ Lengthening it
    // relaxes a sign-in credential's validity — a security-boundary change
    // for the maintainer, not a copy fix.
    const magicLinkExpiresInSec = 5 * 60;
    return magicLink({
      expiresIn: magicLinkExpiresInSec,
      // #14319 — this one is called with the endpoint CTX, not a Request
      // (measured; magic-link/index.mjs `sendMagicLink({...}, ctx)`).
      sendMagicLink: async ({ email: recipientEmail, url, token }, ctx?: unknown) => {
        // #2766 V1.5 — placeholder addresses are never real recipients.
        if (isPlaceholderEmail(recipientEmail)) {
          throw new Error(
            `Magic-link email refused: ${recipientEmail} is a placeholder address (PLACEHOLDER_EMAIL).`,
          );
        }
        const emailService = this.getEmailService();
        if (!emailService) {
          // #2766 — a magic link IS a session credential; only print it in
          // dev, never in production logs.
          const dev = (globalThis as any)?.process?.env?.NODE_ENV !== 'production';
          console.warn(
            `[AuthManager] Magic-link requested for ${recipientEmail} but no email service is wired.` +
            (dev ? ` URL: ${url}` : ' (link suppressed outside dev)'),
          );
          return;
        }
        // #15106 — the recipient's OWN stored language, the last auth mail
        // to reach the top rung of the #14788 option-D ladder. Same rung and
        // same helper as the other four sends; only the predicate differs,
        // because this callback is handed an address rather than a user row
        // — the #14641 invitation shape, and for the same reason it has two
        // branches:
        //
        //  1. the address HAS a `sys_user` row — the ordinary case, since a
        //     magic link is how an existing account signs in without a
        //     password → their own `locale`;
        //  2. NO row — magic link doubles as sign-up (measured in the
        //     installed 1.7.x: `/sign-in/magic-link` sends WITHOUT checking
        //     for an account, and `/magic-link/verify` creates one unless
        //     `disableSignUp`), so an unknown address is legitimate here and
        //     its language is genuinely unknown → the rungs below stand.
        //
        // ⚠️ Lowercased, unlike the invitation predicate, and the difference
        // is measured rather than stylistic: better-auth lowercases the
        // invitee address on the invite route, but `signInMagicLinkBodySchema`
        // applies no such transform, so what arrives here is whatever the
        // caller typed. `internalAdapter.findUserByEmail` — the lookup
        // `/magic-link/verify` resolves this very link with — matches on
        // `email.toLowerCase()`. Reading the column on the same spelling
        // keeps the row the mail is ABOUT identical to the row the link will
        // sign into; an address that resolves nothing lands on the rungs
        // below, which is the documented floor rather than a failure.
        //
        // ⛔ The request rung is NOT removed: ruling D inserts the column
        // ABOVE `Accept-Language`, it does not replace it. A magic link is
        // requested by its own recipient, so `ctx` here carries the
        // recipient's own header and stays a legitimate second rung for an
        // account that has stated no language.
        const storedLocale = await this.storedRecipientLocale({
          email: recipientEmail.toLowerCase(),
        });
        try {
          await emailService.sendTemplate({
            template: 'auth.magic_link',
            to: recipientEmail,
            ...this.emailLocaleArg(ctx, storedLocale),
            data: {
              magicLinkUrl: url,
              token,
              expiresInMinutes: Math.round(magicLinkExpiresInSec / 60),
              appName: this.getAppName(),
            },
            // [ADR-0131 D7, Q2 A] A sign-in link for a person: identity mail.
            identityMail: true,
          });
        } catch (err: any) {
          console.error(`[AuthManager] sendMagicLink failed: ${err?.message ?? err}`);
          throw err;
        }
      },
    });
    });
  }

  // OIDC / Generic OAuth2 providers (enterprise SSO via genericOAuth plugin)
  if (this.config.oidcProviders?.length) {
    const oidcProviders = this.config.oidcProviders;
    await this.addOptionalPlugin(plugins, 'genericOAuth', async () => {
    const { genericOAuth } = await import('better-auth/plugins/generic-oauth');
    return genericOAuth({
      // [ADR-0166 D2] The static fields plus the five forwarded vendor fields,
      // picked by name (`oidc-provider-entries.ts`).
      config: oidcProviders.map(toGenericOAuthConfig),
    });
    });
  }

  // OAuth/OIDC Provider — turn this server into an OpenID Connect Identity
  // Provider so external apps can SSO via ObjectStack. Adds the
  // `/oauth2/{authorize,token,userinfo,register,consent,endsession}` and
  // `/.well-known/openid-configuration` endpoints under the auth route.
  //
  // Migrated from the deprecated `better-auth/plugins/oidc-provider` to the
  // standalone `@better-auth/oauth-provider` package. The new plugin uses
  // `oauthClient`, `oauthAccessToken`, `oauthRefreshToken`, and `oauthConsent`
  // models — see `buildOauthProviderPluginSchema()` for the snake_case
  // mappings to ObjectStack's `sys_oauth_*` tables.
  if (enabled.oidcProvider) {
    // jwt + oauthProvider are one atomic unit: on failure neither lands.
    // This is the plugin that broke every fresh 15.1.0 project (modelName
    // TypeError from a 1.6/1.7 version mix) — see addOptionalPlugin.
    await this.addOptionalPlugin(plugins, 'oidcProvider', async () => {
    // The new @better-auth/oauth-provider package requires the `jwt`
    // plugin (used to sign id_tokens / JWT access tokens). Register it
    // automatically — it is otherwise an internal implementation detail
    // and forcing every consumer to opt in would be poor DX.
    const { jwt } = await import('better-auth/plugins');
    const jwtPlugin = await this.buildJwtPlugin(jwt);

    const { oauthProvider } = await import('@better-auth/oauth-provider');
    const dcr = resolveDcrEnabled(pluginConfig);
    return [jwtPlugin, oauthProvider({
      // Console SPA renders both pages (replaces the legacy Account SPA at
      // /_account). Override `uiBasePath` in AuthConfig if Console is
      // mounted elsewhere.
      loginPage: this.getConsolePageUrl('/login'),
      consentPage: this.getConsolePageUrl('/oauth/consent'),
      schema: buildOauthProviderPluginSchema(),
      // ⛔ No `silenceWarnings` here. It was added for the #3420 double
      // print of oauth-provider's "Please ensure /.well-known/… exists"
      // notice — a false positive, because registerOidcDiscoveryRoutes
      // mounts those documents at the issuer ROOT where RFC 8414 §3 requires
      // them. The pinned 1.7.2 emits no such notice: neither the option name
      // nor the `oauthAuthServerConfig` key nor the notice text occurs
      // anywhere in `@better-auth/oauth-provider` or `better-auth`, so the
      // option silenced nothing and was the same dead-option shape as the
      // `validAudiences` defect below. If a future bump reintroduces the
      // notice, re-add the silencer with a fresh reading — do NOT restore it
      // on the strength of this comment.
      // ── MCP OAuth track (#2698) ────────────────────────────────
      // Coarse tool-family scopes for the platform's own MCP endpoint,
      // advertised alongside the standard OIDC scopes. Names are
      // single-sourced in @objectstack/spec so AS / resource server /
      // tool layer cannot drift.
      scopes: ['openid', 'profile', 'email', 'offline_access', ...MCP_OAUTH_SCOPES],
      // MCP clients bind tokens to the resource via RFC 8707
      // (`resource=<mcp url>`). In @better-auth/oauth-provider 1.7.2 a
      // requested `resource` is resolved from the `oauthResource` table
      // (`sys_oauth_resource`) — a miss is refused at /oauth2/authorize with
      // `invalid_target: requested resource <id> is not configured` — and
      // `enforcePerClientResources` defaults to TRUE, so the client must
      // additionally be linked in `oauthClientResource`
      // (`sys_oauth_client_resource`). Both rows have to exist before the
      // first Connect, so both are declared here:
      //
      //   • `resources` seeds the sys_oauth_resource row from the plugin's
      //     own `init` (idempotent, `resourceSeedMode: "insertOnly"` by
      //     default, so an admin's later CRUD edits are never reverted);
      //   • `clientRegistrationDefaultResources` links every newly
      //     registered client to it inside the DCR transaction — a client
      //     that registers anonymously one second before the login cannot
      //     be linked by an admin in between.
      //
      // ⛔ `enforcePerClientResources` is deliberately NOT passed: the
      // per-client linkage check stays at its `true` default. The fix makes
      // the link happen; it does not switch the check off. A client with no
      // link row is still refused, and
      // auth-manager.mcp-oauth-resource.test.ts asserts exactly that.
      //
      // ⛔ Do not reintroduce `validAudiences`: 1.7.2 reads no such option
      // (0 occurrences in its dist), and audience validation now runs
      // through the resource table instead. A field that is passed and read
      // by nobody looks like configuration and enforces nothing — that is
      // how this defect survived a version bump.
      resources: [this.getMcpResourceUrl()],
      clientRegistrationDefaultResources: [this.getMcpResourceUrl()],
      // RFC 7591 Dynamic Client Registration. `allowUnauthenticated…` is
      // required: MCP clients register BEFORE any user is logged in (the
      // whole point of the self-serve flow). Registration is rate-limited
      // by the plugin, clients get only the scopes advertised above, and
      // every token still requires an interactive PKCE login + consent —
      // an anonymous registration mints no authority by itself.
      allowDynamicClientRegistration: dcr,
      allowUnauthenticatedClientRegistration: dcr,
      // ── Native MCP clients that omit `application_type` (#25118, ruling 6329352251, A1) ──
      // Local MCP clients (Claude Code, Cursor, VS Code, Codex CLI) register
      // over DCR with a loopback `http` or a custom-scheme redirect, as RFC
      // 8252 §7.3 and the MCP authorization spec have native clients do, and
      // send no `application_type`. The provider's default fills a missing
      // type with `web` (OIDC Registration §2), whose redirect rule refuses
      // both forms, so every such client was refused before its browser
      // opened.
      //
      // `'infer'` is the provider's own classifier; there is no second rule
      // here. A dynamic registration that omits the type becomes `native`
      // when ANY redirect uses a non-http(s) scheme or `http` on exactly
      // `localhost`, `127.0.0.1` or `[::1]`, and each redirect is then held to
      // the native rule; otherwise it stays `web`. A type the client sends is
      // never overridden. It acts on `/oauth2/register` only (the Setup
      // form's managed `create-client` door is unaffected) and only while
      // `dcr` is on: with DCR off the provider refuses every registration.
      //
      // The measured boundary, pinned on the real provider in
      // auth-manager.mcp-oauth-dcr-infer.test.ts:
      //   • a public client with a loopback or custom-scheme redirect → `native`;
      //   • `https://evil.example/cb` alone stays `web`; `http://evil.example/cb`,
      //     `http://localhost.evil.example`, and an explicit `web` with a
      //     loopback redirect stay refused;
      //   • NOT "public clients only": the classifier reads redirect URIs and
      //     never `token_endpoint_auth_method`, so a CONFIDENTIAL registration
      //     (`client_secret_basic`, or the method omitted, which the provider
      //     fills as `client_secret_basic`) with a loopback or custom-scheme
      //     redirect and no type also registers as `native` and is issued a
      //     `client_secret`. That body was already accepted with
      //     `application_type: 'native'` spelled out, so no registrable client
      //     shape is added; only the meaning of an omitted field changes
      //     (RFC 8252 §8.4 allows a per-instance secret provisioned by DCR);
      //   • PKCE stays required at /oauth2/authorize for every one of these
      //     clients: unconditionally for a public client, and for a
      //     confidential DCR client because `clientRegistrationRequirePKCE`
      //     keeps its `true` default. ⛔ Do not pass it as `false`.
      //
      // ⛔ No hook on `/oauth2/register` and no second classification rule
      // beside this one: ruling A1 declined both.
      clientRegistrationDefaultApplicationType: 'infer',
      // ── http loopback redirects outside production (#39366, ruling 7439454729) ──
      // A `web` client's `http://*.localhost` callback (a local cloud
      // environment's platform SSO) is accepted on a development boot only
      // (`NODE_ENV=development`); any other boot gets no callback and keeps
      // the provider's refusal.
      // The boundary lives in oauth-insecure-redirect-allowance.ts and is
      // pinned on the real provider by its test.
      allowInsecureRedirectUri: insecureRedirectAllowanceForBoot(),
      // ── The organization an OAuth consent binds (ruling 6232069920, A) ──
      // At consent the consenting session's active organization becomes the
      // consent's `reference_id`, and the installed provider carries that
      // value onto the authorization code, the refresh family it starts, and
      // every access token minted from either, where `customAccessTokenClaims`
      // emits it as `organization_id` (`verifyMcpAccessToken` reads it back).
      //
      // ⛔ The value is the SESSION's, never the client's: the hook reads the
      // session the provider hands it and nothing else. The authorize query,
      // the consent body and the client's metadata never reach it, so no
      // request parameter can choose the organization a token acts in.
      //
      // ⛔ No session organization ⇒ no reference and no claim. Never a
      // guessed or default one: the principal then resolves with global
      // grants only.
      //
      // Existing consents re-confirm once, by the provider's own lookup: it
      // finds a consent by (client, user, reference) whenever this hook
      // answers a reference, so a consent stored before this binding (its
      // `reference_id` is null) no longer satisfies an authorize made in an
      // organization, and the user sees the consent page again. Until then an
      // old refresh family keeps minting tokens with no claim, because a
      // refresh carries the family's own reference, never the session's.
      //
      // `postLogin` is declared as one object, so its two other members are
      // required beside the hook. `shouldRedirect` answers false: the
      // organization is the one the session already has, not a choice made
      // on an extra page. `page` is read only when `shouldRedirect` answers
      // true, which it never does here; it names the consent page so that it
      // could only ever point at a page that exists.
      postLogin: {
        page: this.getConsolePageUrl('/oauth/consent'),
        shouldRedirect: () => false,
        consentReferenceId: ({ session }) => consentOrganizationOf(session),
      },
      // `organization_id` is not in the provider's reserved access-token
      // claim set, which it strips at issuance. This is the claim the
      // `IAuthService.verifyMcpAccessToken` contract names.
      customAccessTokenClaims: ({ referenceId }) =>
        referenceId ? { [OAUTH_ORGANIZATION_CLAIM]: referenceId } : {},
      // ── The token's issue time in milliseconds (`mcp-token-revocation.ts`) ──
      // `iat` is whole seconds, and the MCP door refuses a token issued
      // before its subject's password last changed. This claim, written by
      // the server's own clock at the mint and signed with the token, places
      // a token minted in the same second as the change on the right side of
      // it. A claims contributor rather than `customAccessTokenClaims`: the
      // provider hands a contributor the grant type, so the clock is read at
      // a mint only, never at an opaque token's introspection.
      extensions: [{ claims: { accessToken: (input) => issuedAtMsAccessTokenClaim(input) } }],
      // ── A banned user is minted no token (`oauth-grant-ban-refusal.ts`) ──
      // The provider's one pre-write callback for every grant that acts for a
      // user, with that user's row in hand: while the ban holds, the grant is
      // answered as an invalid grant of its type and nothing is written. It
      // contributes no response field.
      customTokenResponseFields: async ({ grantType, user }) => {
        await refuseGrantForBannedUser({ grantType, user });
        return {};
      },
      // ── The standard `locale` claim at userinfo (OIDC Core §5.1) ──
      // `sys_user.locale` under the `profile` scope, so an environment that
      // signs in through this OP follows the user's language; the rule and
      // its failure posture live in `oidc-userinfo-locale-claim.ts`. Userinfo
      // only: the provider keeps profile claims out of the ID token, and the
      // platform RP reads userinfo.
      //
      // A banned user's token reads no claims while the ban holds
      // (`oauth-token-read-ban-refusal.ts`): userinfo answers it as an access
      // token that does not verify, from the user row the provider hands this
      // callback. Judged first, so a refused request reads no locale either.
      customUserInfoClaims: async ({ user, scopes }) => {
        await refuseUserInfoForBannedUser({ user });
        return userInfoLocaleClaim(
          {
            getEngine: () => this.getDataEngine(),
            warn: (message, meta) => this.config.logger?.warn?.(message, meta),
          },
          { user, scopes },
        );
      },
    })];
    });
  }

  // External SSO (OIDC / SAML) relying-party — lets this environment federate
  // login to a customer's own IdP (Okta / Entra / Google …). Per-env, runtime-
  // registered providers live in `sys_sso_provider` (ADR-0135 D6: the OPEN SSO
  // mechanism — cloud-free for self-host). Endpoints mount under
  // /api/v1/auth/sso/{register,providers,delete-provider,callback,…}.
  //
  // Toggle with `OS_SSO_ENABLED` (mirrors `OS_OIDC_PROVIDER_ENABLED`).
  if (enabled.sso) {
    // SSO discovery connects only to addresses that are public at connect
    // time: the adapter the vendor reads its providers through names their
    // origins for the request's scope (`sso-discovery-egress.ts`).
    const { ssoProviderReadsObserverPlugin } = await import('./sso-discovery-egress.js');
    plugins.push(ssoProviderReadsObserverPlugin() as any);
    await this.addOptionalPlugin(plugins, 'sso', async () => {
    const { sso } = await import('@better-auth/sso');
    // NOTE: the `ssoProvider` model is bridged to `sys_sso_provider` by the
    // better-auth adapter / a global model map, not per-plugin here (see the
    // `ssoProvider` NOTE in auth-schema-config.ts).
    //
    // That bridge dates from 1.6.20, where @better-auth/sso hardcoded the
    // model and read no `schema` option. Re-measured against the installed
    // 1.7.1 (`node_modules/@better-auth/sso/dist`) on 2026-08-19 — the pin
    // moved off 1.7.0-rc.2, so the previous stamp here had itself expired
    // (#8224): still no longer true — `SSOOptions.schema.ssoProvider` exists
    // (index-CZytzKv6.d.mts) and the runtime honours `modelName` plus a
    // per-field `fieldName` map (index.mjs, the plugin's `schema:` block). The
    // adapter-level bridge is kept as-is here because it is what the rest of
    // the auth stack is wired to; whether to move it onto the plugin option is
    // a separate change, not a silent one. Only the mapping surface below was
    // re-verified in depth — see register-sso-provider.ts for the
    // `oidcConfig.mapping` strict-object findings.
    //
    // `organizationProvisioning.defaultRole` (cloud ADR-0024 V1): a first-time
    // federated login is JIT-provisioned into the user's domain-matched org
    // with this role, so a member who arrives via an external IdP lands with
    // an explicit default role (belt-and-suspenders over SecurityPlugin's
    // `member_default` fallback, which already grants baseline access to any
    // authenticated user). Requires the `organization` plugin — on by default.
    // `domainVerification.enabled` (ADR-0135 D6, opt-in via OS_SSO_DOMAIN_VERIFICATION):
    // when on, @better-auth/sso mounts /sso/request-domain-verification +
    // /sso/verify-domain (DNS TXT proof-of-ownership of every domain the
    // provider lists) and signs nobody in through a provider until its domain
    // list is verified; editing the list clears it. An account a provider
    // reaches holds an email address only at a domain the provider has proven,
    // by plugin-auth's own rule at the `validateUserInfo` gate: a new account
    // (`sso-account-at-proven-domain.ts`), an implicit link to an existing
    // account, and a sign-in that would change a linked account's stored
    // address (`implicit-account-linking.ts`, rule 4), each asked through the
    // same decision (`AuthManager.isSsoDomainVerificationEnabled`).
    // Off by default to preserve the register→login flow.
    //
    // Per-provider sign-in options (ruling record 6718355623, `sso-sign-in-options.ts`):
    // `allowIdpInitiated` and `allowJit` are provider additional fields, both
    // OFF by default, so the vendor's own register / update-provider doors
    // write them. `saml` hands the vendor its one IdP-initiated option as a
    // getter that answers the ACS request's own provider.
    //
    // IdP group → permission set (the same ruling, item 3; `sso-group-projection.ts`):
    // every sign-in's group claim (`userInfo.groups`, filled by the provider's own
    // `mapping.extraFields.groups`) is matched against the provider's
    // `sys_idp_group_mapping` rows, the SCIM half's one model, and only ordinary
    // permission sets inside the organization boundary are granted. On EVERY
    // sign-in, so the grants follow the IdP's groups; a failure is logged and
    // never fails the sign-in.
    const { createSsoGroupProvisioner } = await import('./sso-group-projection.js');
    return sso({
      organizationProvisioning: { defaultRole: 'member' },
      ...(enabled.ssoDomainVerification ? { domainVerification: { enabled: true } } : {}),
      saml: ssoSamlOptions(),
      schema: { ssoProvider: { additionalFields: SSO_PROVIDER_SIGN_IN_FIELDS } },
      provisionUser: createSsoGroupProvisioner({
        getEngine: () => this.getDataEngine(),
        boundary: async () => (await this.config.organizationBoundary?.().catch(() => undefined)) ?? undefined,
        warn: (message) => this.config.logger?.warn?.(message),
        // The host logger carries `error` though the config type names only
        // `info`/`warn` (as `logAfterResponseSendFailure` reads it); with none,
        // the console's error stream, never a lower level.
        error: (message) => {
          const sink = this.config.logger as { error?: (msg: string) => void } | undefined;
          if (typeof sink?.error === 'function') sink.error(message);
          else console.error(message);
        },
      }),
      provisionUserOnEveryLogin: true,
    });
    });
  }

  // External SCIM 2.0 Service Provider (@better-auth/scim, MIT) — lets an
  // external IdP (Okta / Entra) auto-provision / deprovision THIS env's users
  // (the paid Identity lifecycle, cloud ADR-0071). The env is the SCIM Service
  // Provider; SCIM 2.0 endpoints mount under /api/v1/auth/scim/v2/{Users,…}.
  // `active:false` → ban + session revoke (needs the admin plugin, forced on
  // above). This plugin still accepts no `schema` option (`SCIMOptions`
  // declares no `schema` / `modelName` / `fields` member on the installed
  // 1.7.1), so its seven models are bridged to the `sys_scim_*` platform
  // objects via AUTH_MODEL_TO_PROTOCOL. Toggle with `OS_SCIM_ENABLED`.
  //
  // Connections are RUNTIME DATA, not boot config (#3653): the stable
  // constructor's three-way requirement (static `connections` | bearer
  // verifier | managed catalog) is satisfied with an application-owned
  // `verifyBearerToken` that resolves the connection from a
  // `sys_scim_connection_credential` row at request time. ObjectStack owns
  // the whole credential lifecycle — mint / store / verify — in
  // `scim-connection-service.ts`; only a keyed one-way digest is ever
  // persisted (pinned by `credential-at-rest-posture.test.ts`). The rc.1
  // `storeSCIMToken` / `/scim/generate-token` surface no longer exists on
  // stable, and the upstream `managedConnections` catalog is deliberately
  // NOT adopted (maintainer ruling 2026-08-25).
  if (enabled.scim) {
    await this.addOptionalPlugin(plugins, 'scim', async () => {
      const { scim } = await import('@better-auth/scim');
      const { verifyScimBearerToken, recordScimRequestConnection, ScimCredentialLastUseStamper, scimRequestScope } =
        await import('./scim-connection-service.js');
      const { createScimGroupProjection } = await import('./scim-group-projection.js');
      const { createScimSsoAdoptionResolver } = await import('./scim-sso-adoption.js');
      const { createScimManagerProjection } = await import('./scim-manager-projection.js');
      const { noteScimUserLifecycleReconciled } = await import('./scim-unchanged-write-cleanup.js');
      const projectScimManager = createScimManagerProjection({
        getDataEngine: () => this.getDataEngine() as never,
        logger: this.config.logger as never,
      });
      const secret = this.resolveAuthSecret();
      // [#32120] One stamper for this manager's SCIM plugin, so its
      // per-credential minute claims are shared by every request it verifies.
      // A failed stamp never fails the request; each distinct failure is said
      // once at `error`, naming the credential row and never the bearer.
      const lastUse = new ScimCredentialLastUseStamper({
        onNewFailure: (error, credentialId) => {
          // The host logger carries `error` though the config type names only
          // `info`/`warn`; with none, the console's error stream, never lower.
          const sink = this.config.logger as { error?: (msg: string) => void } | undefined;
          (typeof sink?.error === 'function' ? sink.error.bind(sink) : console.error)(
            `[AuthPlugin] SCIM credential use NOT recorded: the sys_scim_connection_credential.last_used_at stamp `
              + `failed for credential ${credentialId}. The SCIM request was served, and later ones will be too, but `
              + 'the credential\'s Last Used At stays older than its real last use, so an identity provider still on '
              + 'it can read as idle to an administrator deciding which credential to revoke. Fix: restore write '
              + 'access to sys_scim_connection_credential for the system context. Said once per distinct failure. '
              + `Cause: ${error instanceof Error ? error.message : String(error)}`,
          );
        },
      });
      return scim({
        connections: [],
        authentication: {
          verifyBearerToken: async (input) => {
            // ⛔ No `scimRequestScope.enterWith(...)` here. The SCIM request
            // scope that makes the adapter open a REAL engine transaction is
            // opened by `handleRequest` with `run(...)` around the whole
            // request (see `SCIM_PROTOCOL_PATH_PREFIX`). It used to be
            // stamped from this callback and never reached the writes: an
            // `enterWith` marks only the async resource it runs in and that
            // resource's descendants, and the vendor resumes the endpoint
            // handler from a continuation captured BEFORE this verifier ran
            // (measured on 1.7.2 — zero engine transactions across a SCIM
            // POST + PATCH; pinned by `scim-transaction-scope.test.ts`).
            const engine = this.config.dataEngine;
            if (!engine) return null; // no store to verify against — fail closed
            // The verified connection is WRITTEN INTO the scope
            // `handleRequest` opened — a field on the store both this frame
            // and the endpoint handler read — not entered as a new store, so
            // every provisioning write of the request is attributed to it
            // (`ScimRequestScope.connectionId` says why that reaches the
            // writes where an `enterWith` did not).
            return recordScimRequestConnection(
              await verifyScimBearerToken(engine as never, secret, input.token, lastUse),
            );
          },
        },
        // [#14360] The host half of `active`: stable @better-auth/scim
        // writes no `banned` itself any more (the 1.6.x coupling left the
        // package in 1.7.0) — it hands the aggregate lifecycle state to
        // this callback inside the SCIM transaction and only revokes
        // sessions. Routed to the platform's own ban write; the break-glass
        // last-administrator guard judges it at the engine. See
        // `reconcileScimUserLifecycle` for the contract and the measurement.
        //
        // [#32148] The other host half: a create whose email an account SSO
        // JIT made already holds LINKS that account, under the three ruled
        // conditions and never on the email alone; anything else creates and
        // collides, 409 as before. The connection's organization is the one
        // the request's verified credential names. See `scim-sso-adoption.ts`.
        identity: {
          resolveUser: createScimSsoAdoptionResolver({
            getEngine: () => this.getDataEngine() as never,
            readConnection: () => scimRequestScope.getStore(),
          }),
          // The Enterprise `manager` attribute onto `sys_user.manager_id`,
          // after the lifecycle reconcile and in the same transaction, through
          // the admin endpoint's own refusals. See `scim-manager-projection.ts`.
          //
          // The request's scope is marked as reconciled first: a Users PATCH
          // or PUT the vendor serves WITHOUT this callback (one that changed
          // nothing) has the deactivation clean-up re-run by the host when the
          // person is inactive (`scim-unchanged-write-cleanup.ts`).
          reconcileUser: async (state, context) => {
            noteScimUserLifecycleReconciled();
            await this.reconcileScimUserLifecycle(state, context);
            await projectScimManager(state, context);
          },
        },
        // [ADR-0134 D4, filled for permission sets] A pushed group grants the
        // permission sets its `sys_idp_group_mapping` rows name, inside the
        // SCIM transaction; an unmapped group grants nothing, and no mapping
        // can name an administrator set. See `scim-group-projection.ts`.
        projection: createScimGroupProjection({
          getEngine: () => this.getDataEngine(),
          boundary: async () => (await this.config.organizationBoundary?.().catch(() => undefined)) ?? undefined,
          warn: (message) => this.config.logger?.warn?.(message),
        }),
      });
    });
  }

  // Device Authorization Grant (RFC 8628) — for CLI / TV-style devices.
  // Exposes the standard `/device/{code,token,approve,deny}` endpoints
  // and persists pending requests in `sys_device_code`.
  //
  // The verification URI points at the account portal page that lets a
  // signed-in user approve or deny a pending CLI login. The page reads
  // the `user_code` query parameter that better-auth appends to
  // `verification_uri_complete`.
  if (enabled.deviceAuthorization) {
    await this.addOptionalPlugin(plugins, 'deviceAuthorization', async () => {
      const { deviceAuthorization } = await import('better-auth/plugins/device-authorization');
      return deviceAuthorization({
        verificationUri: this.getConsolePageUrl('/auth/device'),
        schema: buildDeviceAuthorizationPluginSchema(),
      });
    });
  }

  // One-time token — the mobile sign-in hand-off (maintainer ruling, option
  // B: better-auth's own plugin, no hand-written exchange endpoint). Mounted
  // only when the deployment registers at least one app scheme, because the
  // hand-off has nowhere to send a token otherwise. Generation is refused
  // over HTTP (`disableClientRequest`): the only minter is the ObjectStack
  // hand-off route, which binds each token to the shell's PKCE challenge
  // through `storeToken`'s custom hasher, so an intercepted callback cannot
  // be redeemed. Lifetime and the binding are argued in
  // `one-time-token-handoff.ts`.
  if (registeredAppSchemesOf(this.config).length > 0) {
    await this.addOptionalPlugin(plugins, 'oneTimeToken', async () => {
      const { oneTimeToken } = await import('better-auth/plugins/one-time-token');
      return oneTimeToken({
        expiresIn: ONE_TIME_TOKEN_EXPIRES_IN_MINUTES,
        disableClientRequest: true,
        storeToken: { type: 'custom-hasher', hash: oneTimeTokenStoreHasher },
      });
    });
  }

  // customSession() — augments the session payload with the canonical
  // `positions: string[]` array (ADR-0068 D1/D2, renamed ADR-0090 D3) and its
  // derived `isPlatformAdmin` alias.
  //
  // [#15136] `positions[]` is the SECURITY axis — the same set
  // `/auth/me/permissions` reports and every server-side evaluator resolves:
  // the active organization's membership mapped to canonical
  // `org_owner`/`org_admin`/`org_member`, the ADR-0057 D4 `sys_user_position`
  // assignments, the ADR-0090 D5 `everyone` anchor, and `platform_admin`. It
  // is not derived here; it is asked of `resolveUserAuthzGrants`, the ONE
  // authority, for the reason spelled out at the call site below.
  //
  // ⛔ The better-auth `user.role` scalar is NOT a source of it. It used to be
  // (split on commas and unioned in), which put auth-layer role names on an
  // array whose declared meaning — `EvalUserSchema`, "built-in identity names
  // + position names" — is the security axis, and left the real position names
  // off it entirely.
  //
  // IMPORTANT: `user.role` is NOT overwritten — consumers must gate on
  // `positions[]` / `isPlatformAdmin` (e.g. via objectui's
  // `useWorkspaceAdminStatus`), never on `user.role === 'admin'`. A consumer
  // that genuinely wants the better-auth role reads `user.role`, which stays
  // on the payload verbatim; the raw membership role stays on the organization
  // plugin's `member` payload.
  const dataEngine = this.config.dataEngine;
  if (dataEngine) {
    const { customSession } = await import('better-auth/plugins/custom-session');
    plugins.push(customSession(async ({ user, session }, ctx?: any) => {
      if (!user?.id) return { user, session };

      // ADR-0068 D1/D2 (renamed ADR-0090 D3) — emit ONE canonical
      // positions[] (identity names + position names), with NO singular
      // overwrite. isPlatformAdmin is a DERIVED alias of
      // `'platform_admin' in positions`, retained for back-compat clients.
      // [#10348] Asked through the ONE authority, exactly as `/sso/register`
      // and `/admin/impersonate-user` ask it — so the session payload can no
      // longer disagree with the gates about who a platform admin is.
      //
      // [#15136 — maintainer ruling 2026-09-05, option A] ONE name, ONE
      // meaning: `positions[]` is the SECURITY axis on every surface.
      //
      // This used to be a hand-rolled union — the better-auth `sys_user.role`
      // scalar split on commas, plus the active membership mapped to `org_*`,
      // plus `platform_admin`. It read NOTHING from `sys_user_position`, the
      // ADR-0057 D4 table that is the source of truth for custom positions, so
      // a user genuinely holding a business position got a payload without it
      // and every client-side gate narrowed by that position answered FALSE —
      // silently, because the root and the key were both bound and CEL raised
      // nothing. `EvalUserSchema` had declared the opposite all along
      // ("built-in identity names + position names", "evaluates identically
      // wherever it is written"); the Console binds this array straight through
      // as `current_user`, so the payload WAS the contract violation.
      //
      // The derivation is not repaired here — it is DELETED and asked of the
      // authority instead. `resolve-authz-context.ts` states that every entry
      // point must resolve authorization through it and never re-read the
      // `sys_*` grant tables itself; this callback was doing exactly what that
      // forbids, which is how it drifted out of agreement with
      // `/auth/me/permissions` (served from the same `grants.positions`) and
      // with every server-side evaluator (`ExecutionContext.positions`) in the
      // first place. The same move `isPlatformAdminUserId` made at #10348.
      //
      // Scoped to the session's ACTIVE organization, so a position held in one
      // organization does not answer while the caller operates in another —
      // the resolver's own rule, now applied to the payload too.
      //
      // `isPlatformAdmin` comes from the posture RUNG on the same envelope,
      // never from the array. ⛔ `positions.includes('platform_admin')` is the
      // form `resolve-authz-context.ts` explicitly forbids, because an
      // ADR-0057 D4 `sys_user_position` row MAY SPELL THAT VERY NAME and a
      // platform-RBAC assignment is not the ADR-0068 D2 capability grant.
      // Under ruling A that stopped being theoretical: moving `positions` to
      // the security axis moved the string `platform_admin` into a space a
      // tenant admin can WRITE (`sys_user_position` is `apiEnabled`), so an
      // array read here would have let a tenant mint platform standing and
      // pass the `/admin/*` mount gate. `grants.posture === 'PLATFORM_ADMIN'`
      // is byte-for-byte what `hasPlatformAdminStanding` returns, so the
      // payload, that predicate and `judgePlatformAdmin` cannot disagree.
      // ADR-0068 D2 defines the alias as `'platform_admin' in roles`; that
      // wording predates D4 rows being able to spell built-in names, and
      // core's later ⛔ is the specific rule.
      //
      // Fail CLOSED on an unreadable grant store, matching what both halves of
      // the old derivation already did (`isPlatformAdminUserId` returns false
      // on any lookup error; `activeOrgRoles` caught to `[]`). Warned rather
      // than swallowed — an empty `positions[]` hides UI, and this card is
      // about exactly that going unannounced.
      //
      // The seed email is the session's own, spelled as `resolveAuthzContext`
      // spells it for this session (`String(user.email)` when present), so an
      // in-process session read that `resolveAuthzContext` makes asks for
      // EXACTLY the resolution its own step 2 asks for — and core's
      // request-scoped memo serves that step this resolution instead of
      // issuing every grant read twice per request. It shapes nothing read
      // here: `grants.email` is the only output it reaches, and the
      // platform-admin config anchor compares the STORED `sys_user.email`,
      // never a seed (core §6b-config).
      let positions: string[] = [];
      let platformAdmin = false;
      try {
        const grants = await resolveUserAuthzGrants(dataEngine as any, user.id, {
          tenantId: (session as any)?.activeOrganizationId ?? undefined,
          seedEmail: user.email ? String(user.email) : undefined,
        });
        positions = grants.positions;
        platformAdmin = grants.posture === 'PLATFORM_ADMIN';
      } catch (err: any) {
        console.warn(
          '[auth] could not resolve authorization grants for the session payload; '
          + 'positions[] is empty and position-gated UI will be hidden:',
          err?.message ?? String(err),
        );
      }

      // ADR-0069 — authentication-policy gate posture (password expiry,
      // enforced MFA). Computed only when a gate feature is enabled (else
      // zero extra reads on the hot path); surfaced as `user.authGate` for
      // the transport seams to enforce. See computeAuthGate().
      // ADR-0069 D4 — session controls (idle / absolute). Best-effort;
      // revokes the session in place when exceeded (next request → 401).
      // [ADR-0069 TL;DR 6] Against the limits of the organization the session
      // is scoped to, never below the deployment's.
      // On a read through a door, the organization's IP list is judged again
      // with the address that door established: the better-auth-served door
      // (`handleRequest`, the request in `ctx.request`), or an objectstack
      // mount under the auth base path reading the session in process
      // (`gateAdmin` and every raw route that reads it itself), whose address
      // the mount middleware carries (`runAtMountDoor`). A programmatic read
      // with neither judges the limits only.
      await this.enforceSessionControls(
        (session as any)?.id,
        (session as any)?.createdAt,
        (session as any)?.activeOrganizationId ?? undefined,
        ctx?.request ? { address: await readRequestClientAddress() } : await readMountDoor(),
      );

      // An impersonation session carries the administrator who started it
      // (`impersonatedBy`, written by the admin plugin's impersonation and
      // stored as `sys_session.impersonated_by`); which postures hold the
      // session depends on it — see computeAuthGate().
      const impersonatedBy = (session as any)?.impersonatedBy;
      const authGate = await this.computeAuthGate(
        user.id,
        (session as any)?.activeOrganizationId,
        (user as any)?.twoFactorEnabled === true,
        { impersonation: typeof impersonatedBy === 'string' && impersonatedBy.trim() !== '' },
      );

      // The screen watermark's text, for the console that reads its session
      // over HTTP. An in-process read (every other request's) draws nothing,
      // so it asks nothing.
      const screenWatermark = ctx?.request ? await this.screenWatermarkFor(user, session as any) : undefined;

      return {
        user: { ...user, positions, isPlatformAdmin: platformAdmin, ...(authGate ? { authGate } : {}) },
        session: screenWatermark ? { ...session, screenWatermark } : session,
      };
    }));
  }

  return plugins;
}
