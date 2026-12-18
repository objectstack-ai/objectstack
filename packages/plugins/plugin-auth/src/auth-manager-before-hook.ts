// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25224 cut 13] The global before-hook of the better-auth instance
 * `AuthManager` builds — the one `hooks.before` middleware
 * `createAuthInstance` hands better-auth, which every endpoint's request
 * passes through before the endpoint runs — moved out of `auth-manager.ts`
 * whole.
 *
 * A MOVE, not a redesign. The function below is the body of the arrow
 * `createAuthInstance` passes to `createAuthMiddleware` for `hooks.before`, as
 * it stood, re-indented four levels and otherwise unedited: the same actor
 * resolver handed to the attribution scope, the same refresh skip for a minted
 * principal session, the same per-number OTP send guard, the same password
 * complexity and reuse checks, the cloud-managed refusal on the two doors that
 * change a membership or its role (added after the move), the same
 * remove-member, organization-delete and no-record revoke refusals, the same
 * held-caller refusal on the admin plugin's role-scalar actions, the same
 * no-record admin revoke refusal, the same held-caller refusal on rewriting or
 * deleting an identity provider, the same identity-provider registration gate,
 * the same cloud-as-IdP authorization gate, the same break-glass
 * last-local-credential refusal, the same audience posture and uniqueness
 * refusal on password sign-up, the same cloud-managed invite-member refusal,
 * the same account lockout gate (on every password door), and the same
 * first-user `disableSignUp` flip — in the same order.
 *
 * ## How the moved body reaches the class
 *
 * The shape #23050 set for `rest-server.ts` (its `data-action-routes.ts`
 * header carries the full reasoning), which the twelve `auth-manager-*.ts`
 * modules split out before this one follow, applied to a closure as
 * `auth-manager-after-hook.ts` applies it. `createAuthInstance` keeps its
 * place, its docblock and its signature, and `hooks.before` keeps its place in
 * the config literal: the arrow there is now one literal of exactly the
 * {@link BeforeHookHost} members the body reads, plus a `.call`. The `async`
 * moved from that arrow to the function below, and the arrow returns the
 * function's own promise, so the middleware awaits the same promise the body
 * settles, with no extra wrapper.
 *
 * The body's `this` was the manager, the arrow's lexical receiver; it is now
 * that host. Every member it reads but one is a method, and each goes as a
 * closure that calls it on the manager at call time, so a test double or spy
 * set on the manager is still the one the body reaches. `config` goes as a
 * GETTER, because the class reassigns it after construction
 * (`setRuntimeBaseUrl` and `applyConfigPatch`), so the body reads the
 * manager's current one. The
 * arrow builds the host each time better-auth runs the hook, as every method
 * stub in this series does, so nothing the body reads is captured early.
 *
 * The arrow read one local of `createAuthInstance`:
 * `setShouldSkipSessionRefresh`, which the method takes from
 * `better-auth/api` before it builds the literal. It is the function's second
 * parameter, under the same name, and the arrow passes it on each call. The
 * body reads one static, `AuthManager.OPERATOR_PROVISIONING_TICKET_FIELD`
 * (public), so this module imports the class by value, as
 * `auth-manager-membership-admission.ts` does; the one read is inside the
 * function, at call time.
 *
 * Nothing re-exports this module, so the published surface does not move.
 */

import { ACCEPT_INVITATION_ONE_STEP_PATH } from './invitation-mailbox-proof.js';
import { isCloudManaged } from '@objectstack/core';
import { refuseIdTokenLinkSocial } from './identity-link.js';
import { VENDOR_ROLE_SCALAR_ADMIN_PATHS } from './admin-impersonate-endpoint.js';
import { completeAdminUpdateUserBanExpiry } from './admin-update-user-ban-expiry.js';
import { setAuthActorResolver } from './auth-actor-attribution.js';
import { AuthManager } from './auth-manager.js';
import { passwordSignInDoorOf, recordLockoutRequest } from './auth-manager-sign-in-lockout.js';
import { CLOUD_MANAGED_REFUSAL_CODE, CLOUD_MANAGED_REFUSAL_MESSAGES } from './cloud-managed.js';
import {
  endMagicLinkIssuedBeforeCredentialChange,
  endPhoneCodeIssuedBeforeCredentialChange,
  endTwoFactorChallengeIssuedBeforeCredentialChange,
  endVerifyEmailLinkIssuedBeforeCredentialChange,
  noteSignInCredential,
  RESET_DOOR_SUBJECT,
} from './credential-change-ends-prior-access.js';
import {
  isLastLocalCredentialHolder,
  LAST_LOCAL_CREDENTIAL_CODE,
  LAST_LOCAL_CREDENTIAL_MESSAGE,
} from './last-local-credential.js';
import { answerRefusedAuthorization, gateAnswerRefuses, refusalDetailOf } from './oauth-authorize-refusal.js';
import { refuseRequestNamingDifferentAccounts } from './one-account-per-request.js';
import {
  SSO_ONLY_RESET_UNREADABLE_MESSAGE,
  judgeSsoOnlyLocalPassword,
  PHONE_RESET_PASSWORD_PATH,
  RESET_PASSWORD_PATH,
  resolveResetDoorUserId,
  SSO_ONLY_REFUSAL_CODE,
  SSO_ONLY_REFUSAL_MESSAGES,
  readUserSource,
} from './sso-only-local-password.js';
import { isPendingSsoSource, PENDING_SSO_MESSAGES } from './pending-sso-marker.js';
import { ORGANIZATION_DELETE_PATH } from './organization-delete.js';
import { carriesPrincipalSession } from './principal-session-mint.js';
import { SSO_PROVIDER_DELETE_PATH } from './sign-in-method-floor.js';
import { refuseSsoDiscoveryHostNotPublic, ssoDiscoveryCompanionContext } from './sso-discovery-companion-origins.js';
import { declareSsoDiscoveryReadsOf, judgeSsoDiscoveryUrl } from './sso-discovery-egress.js';
import { snapshotRoleChangeGrants, UPDATE_MEMBER_ROLE_PATH } from './role-change-granted-set.js';
import { refuseVisitorResendWithoutLiveTransport } from './visitor-verification-resend.js';
import { refuseBlankInvitationRoleAtTheDoor } from './invite-role-not-found-code.js';
import { refuseChangeEmailLinkForLockedAccount } from './change-email-link-lockout.js';
import { refuseSessionlessChangeEmailLinkForSecondFactor } from './change-email-link-second-factor.js';
import { DEVICE_TOKEN_PATH, stageDeviceGrantSignIn } from './sso-session-provider.js';

/**
 * Every client an `/oauth2/authorize` request names, for the ADR-0069 D5.1
 * environment-access gate: the query's `client_id` first, then the body's,
 * each a string or an array of them, de-duplicated in that order. An empty
 * value names nothing; any other present value is judged by its string form
 * rather than skipped, so the gate is never asked about fewer clients than
 * the request names.
 */
function authorizeRequestClientIds(ctx: any): string[] {
  const named = new Set<string>();
  const collect = (source: unknown): void => {
    if (typeof source !== 'object' || source === null || Array.isArray(source)) return;
    const value = (source as Record<string, unknown>).client_id;
    for (const one of Array.isArray(value) ? value : [value]) {
      if (one === undefined || one === null || one === '') continue;
      named.add(String(one));
    }
  };
  collect(ctx?.query);
  collect(ctx?.body);
  return [...named];
}

/**
 * The parameters the OAuth provider reads for this `/oauth2/authorize` pass,
 * picked the way `@better-auth/oauth-provider` 1.7.29 picks them
 * (`getAuthorizationRequestParameters`): the form body of a
 * `POST` that arrives at the endpoint itself (no `authorizeSettings`, so the
 * provider's own default `{ isAuthorize: true }`), and the query on every other
 * pass — a `GET`, and each pass the provider re-dispatches after a sign-in or
 * a consent, which carries `authorizeSettings` and whatever method and body
 * the dispatching request had.
 */
function authorizeRequestProviderParameters(ctx: any): unknown {
  const settings = ctx?.authorizeSettings ?? { isAuthorize: true };
  const method = typeof ctx?.method === 'string' ? ctx.method.toUpperCase() : 'GET';
  return method === 'POST' && settings?.isAuthorize === true ? ctx?.body : ctx?.query;
}

/**
 * Whether one parameter source carries a `prompt`, every value of which names
 * `login` among its space-separated values, and no pushed or signed request
 * object (`request_uri`, `request`, whose parameters the provider reads in
 * place of these).
 */
function parametersAskForSignIn(source: unknown): boolean {
  if (typeof source !== 'object' || source === null || Array.isArray(source)) return false;
  const record = source as Record<string, unknown>;
  if (record.request_uri !== undefined || record.request !== undefined) return false;
  const value = record.prompt;
  if (value === undefined) return false;
  const prompts = Array.isArray(value) ? value : [value];
  return prompts.length > 0
    && prompts.every((one) => typeof one === 'string' && one.split(' ').includes('login'));
}

/**
 * Whether an `/oauth2/authorize` request asks the provider to sign the person
 * in again (OIDC Core 1.0 §3.1.2.1 `prompt=login`), so that this pass can only
 * end on the sign-in page and never hands out a code: the provider sends a
 * `prompt` carrying `login` to its login page whatever session the browser
 * holds, and drops `login` only on the pass that resumes after a sign-in newer
 * than the signed request — a pass the D5.1 gate judges like any other.
 *
 * Two conditions, both required:
 * - the source the provider reads on this pass
 *   ({@link authorizeRequestProviderParameters}) asks for sign-in
 *   ({@link parametersAskForSignIn});
 * - so does every other source (query, body) that names a client, a prompt or
 *   a request object — so a source the provider does not read can never
 *   decide the skip, even if the provider's choice of source changes.
 */
function authorizeRequestAsksForSignIn(ctx: any): boolean {
  if (!parametersAskForSignIn(authorizeRequestProviderParameters(ctx))) return false;
  for (const source of [ctx?.query, ctx?.body]) {
    if (typeof source !== 'object' || source === null || Array.isArray(source)) continue;
    const record = source as Record<string, unknown>;
    const names = record.client_id !== undefined || record.prompt !== undefined
      || record.request_uri !== undefined || record.request !== undefined;
    if (names && !parametersAskForSignIn(record)) return false;
  }
  return true;
}

/**
 * [#33203] The self-service reset doors a cloud-managed environment refuses:
 * the two that set the password and the two that send their link or code.
 */
const CLOUD_MANAGED_RESET_DOORS: ReadonlySet<string> = new Set([
  RESET_PASSWORD_PATH,
  PHONE_RESET_PASSWORD_PATH,
  '/request-password-reset',
  '/phone-number/request-password-reset',
]);

/**
 * Every organization-family door that writes or deletes an organization
 * membership row, which a cloud-managed environment refuses: the
 * organisation that hosts it manages membership and its tiers. Make Owner
 * (`sys_member.transfer_ownership`) sends the owner tier to
 * update-member-role, so it is refused there; create makes the caller the
 * new organization's owner, and delete ends every membership of the
 * organization. `/organization/add-member` (exactly a platform administrator,
 * adding a membership) is deliberately absent: it restores a membership the
 * environment lost. The census of the family, with each other route's reason,
 * is `cloud-managed.ts`'s header.
 */
const CLOUD_MANAGED_MEMBERSHIP_DOORS: ReadonlyMap<
  string,
  'removeMember' | 'updateMemberRole' | 'leaveOrganization' | 'acceptInvitation' | 'createOrganization' | 'deleteOrganization'
> = new Map([
  ['/organization/remove-member', 'removeMember'],
  [UPDATE_MEMBER_ROLE_PATH, 'updateMemberRole'],
  ['/organization/leave', 'leaveOrganization'],
  ['/organization/accept-invitation', 'acceptInvitation'],
  ['/organization/create', 'createOrganization'],
  [ORGANIZATION_DELETE_PATH, 'deleteOrganization'],
]);

/**
 * The `AuthManager` members the function below reads — every one of them, and
 * no other. Each is typed AS the class member (an indexed access on the
 * class), so a change to a member's signature on the class is a change here
 * too, and naming a member the class does not have is a compile error.
 * `config` is read-only here: the host hands it out through a getter.
 */
export interface BeforeHookHost {
  admitSignInAttempt: AuthManager['admitSignInAttempt'];
  assertActorNotHeld: AuthManager['assertActorNotHeld'];
  assertAdminRevokeUserSessionIdentifiesRecord: AuthManager['assertAdminRevokeUserSessionIdentifiesRecord'];
  assertOrganizationDeletable: AuthManager['assertOrganizationDeletable'];
  assertPasswordComplexity: AuthManager['assertPasswordComplexity'];
  assertPasswordNotReused: AuthManager['assertPasswordNotReused'];
  assertPhoneOtpSendAllowed: AuthManager['assertPhoneOtpSendAllowed'];
  assertRemoveMemberPermitted: AuthManager['assertRemoveMemberPermitted'];
  assertRevokeSessionIdentifiesRecord: AuthManager['assertRevokeSessionIdentifiesRecord'];
  assertSsoProviderDeletable: AuthManager['assertSsoProviderDeletable'];
  assertSsoProviderDomainFree: AuthManager['assertSsoProviderDomainFree'];
  assertSsoSignOutOfIdpSupported: AuthManager['assertSsoSignOutOfIdpSupported'];
  readonly config: AuthManager['config'];
  existingAddressSignUpAnswersSuccess: AuthManager['existingAddressSignUpAnswersSuccess'];
  getConsolePageUrl: AuthManager['getConsolePageUrl'];
  getDataEngine: AuthManager['getDataEngine'];
  hasExistingUserFor: AuthManager['hasExistingUserFor'];
  isAuthGateActive: AuthManager['isAuthGateActive'];
  isBootstrapCreation: AuthManager['isBootstrapCreation'];
  isEmailDeliveryLive: AuthManager['isEmailDeliveryLive'];
  isOperatorProvisioning: AuthManager['isOperatorProvisioning'];
  isPlatformAdminUserId: AuthManager['isPlatformAdminUserId'];
  isSsoOnlyMode: AuthManager['isSsoOnlyMode'];
  resolveActor: AuthManager['resolveActor'];
  resolvePasswordChangeUserId: AuthManager['resolvePasswordChangeUserId'];
  roleChangeGrantDeps: AuthManager['roleChangeGrantDeps'];
  ssoDiscoveryTrustedOrigins: AuthManager['ssoDiscoveryTrustedOrigins'];
  validateAudienceAdmission: AuthManager['validateAudienceAdmission'];
}

/**
 * The body of `createAuthInstance`'s `hooks.before` arrow; the comments there
 * and in it are its contract. `setShouldSkipSessionRefresh` is the
 * `better-auth/api` export of that name the arrow read from `createAuthInstance`.
 */
export async function globalBeforeHook(
  this: BeforeHookHost,
  ctx: any,
  setShouldSkipSessionRefresh: typeof import('better-auth/api').setShouldSkipSessionRefresh,
): Promise<
  | ReturnType<typeof ssoDiscoveryCompanionContext>
  | Awaited<ReturnType<typeof endVerifyEmailLinkIssuedBeforeCredentialChange>>
  | Response
  | void
> {
  // ── #4586: hand the attribution scope its actor resolver ─────
  // FIRST, and unconditionally: this global before-hook is the one
  // seam every better-auth endpoint passes through (`matcher: () =>
  // true`, plugin routes included), and it is the only layer where
  // the session actor exists at all. Registering here is O(1) — the
  // resolver is STORED, not run; the session lookup happens only if
  // a write later asks who to credit, and at most once per request.
  //
  // What travels is `attributedUserId`, which no security middleware
  // reads. The adapter's writes stay `isSystem` (see
  // `withSystemContext`): better-auth already authorized them under
  // its own ACL, and re-authorizing as the human would open the
  // second adjudication track ADR-0095 D3 closed.
  //
  // An impersonation session also names the administrator at the
  // keyboard: it travels beside the user as the attribution-only
  // `impersonatedBy`, read off that same session, never off the body.
  setAuthActorResolver(async () => {
    const actor = await this.resolveActor(ctx);
    return actor ? { userId: actor.userId, impersonatedBy: actor.impersonatedBy } : null;
  });

  // ── #23813: a minted principal session is never refreshed ───────
  // Also FIRST: the switch must be set before anything in this
  // request reads the session (the actor resolver above may, later).
  // A renewal of a minted session writes the row and re-sets its
  // cookie, so `bearer()` answers `set-auth-token` on every request
  // and the console re-resolves identity forever. Request-scoped
  // (better-auth's own state), so it reaches the nested session reads
  // of every endpoint on both lanes and in-process — see
  // `principal-session-mint.ts` (3b).
  if (carriesPrincipalSession(ctx)) await setShouldSkipSessionRefresh(true);

  // ── SSO discovery connects only to addresses public at connect time ──
  // Ahead of every branch below that may answer early: a vendor endpoint
  // that reads an identity provider (`/sso/register`, `/sign-in/sso`,
  // `/sso/callback/*`) runs in the SSO discovery scope the request routing
  // opened, which judges only reads at origins the request's provider
  // configuration names (`sso-discovery-egress.ts`). Here the scope takes the
  // deployment's configured trust from this request's context and, on a
  // registration, the origins its body has the server read; a stored
  // provider's are named as the vendor reads its row. This reads nothing.
  // Naming an origin trusts nothing: a read of it is sent through the
  // outbound-request guard, unless the deployment's configured trusted
  // origins list it. Outside that scope this does nothing.
  await declareSsoDiscoveryReadsOf(ctx);

  // ── An auth request is judged and executed as one account ────────
  // AHEAD OF EVERY GATE BELOW, and of the endpoint: a request whose
  // session cookie and bearer token name two different signed-in
  // accounts is refused here (401 CREDENTIALS_NAME_DIFFERENT_ACCOUNTS),
  // so every gate that follows, every after-effect and the endpoint
  // itself see one account or none. One credential, one account, or a
  // credential that names nobody passes untouched. The two steps above
  // read nothing, so they keep their place. `one-account-per-request.ts`
  // states the rule and how each credential is read.
  await refuseRequestNamingDifferentAccounts(ctx);

  // ── ADR-0166 D1 rule 5: no id-token form of `/link-social` ──────────
  // The vendor's id-token link reads `allowDifferentEmails`, which plugin-auth
  // pins on, and never asks the `validateUserInfo` gate that puts the address
  // check back. So a `/link-social` carrying `idToken` is refused here, 400,
  // for every provider, before the vendor's handler runs; the redirect form
  // is untouched (`identity-link.ts`). Reads nothing.
  await refuseIdTokenLinkSocial(ctx);

  // ── ADR-0069 D2: what this request is, for the lock at session creation ──
  // Its path, and the session of record it presents, read from the store
  // before the endpoint runs (and before it can replace that row), so the
  // lock's refusal at session creation tells a sign-in from a new session for
  // an account the caller is already signed in as by the session of record,
  // never by the request's own view of it, and judges the same request where
  // the endpoint context does not reach the database hooks. Lockout on only,
  // and not on an endpoint that never opens a session (`/get-session`, which
  // every authenticated request pays: objectstack#40640); see
  // `auth-manager-sign-in-lockout.ts`.
  await recordLockoutRequest.call(this, ctx);
  // ADR-0069 D2: a change-email link no longer opens a session (better-auth
  // 1.7.29), so a locked account's link is refused here instead of at
  // session creation (`change-email-link-lockout.ts`).
  await refuseChangeEmailLinkForLockedAccount.call(this, ctx);
  // The same link opened with no session no longer meets the second-factor
  // challenge; an enrolled account is asked to sign in first.
  await refuseSessionlessChangeEmailLinkForSecondFactor.call(this, ctx);

  // ── A credential change ends access issued before it ──────────
  // An email-change link, a verification link that signs its holder in and
  // a magic link minted before the account's last credential change answer
  // what a link never issued answers, and a second-factor challenge opened
  // before it, and a sign-in code texted before it, are ended. `credential-change-ends-prior-access.ts` states the
  // rule and its one predicate.
  const endedVerifyLink = await endVerifyEmailLinkIssuedBeforeCredentialChange(ctx);
  if (endedVerifyLink) return endedVerifyLink;
  const endedMagicLink = await endMagicLinkIssuedBeforeCredentialChange(ctx);
  if (endedMagicLink) return endedMagicLink;
  await endTwoFactorChallengeIssuedBeforeCredentialChange(ctx);
  await endPhoneCodeIssuedBeforeCredentialChange(ctx);

  // ── [#33203] Cloud-managed: no reset door sets a local password ──
  // A hosted environment sets no local password for anyone, a platform
  // administrator included (ruling 10 of cloud#4465, `cloud-managed.ts`).
  // Both reset doors create the credential account when the user holds
  // none (better-auth's `resetCredentialPassword`), so each is refused
  // here, ahead of the vendor's handler, with the two doors that send
  // their link or code: nobody is sent a link the reset door would
  // refuse. Every request on these paths is refused alike, whatever it
  // carries, before any record is read, so the answer says nothing about
  // any account. Asked ahead of the per-number send guard (it spends
  // nothing) and of the SSO-only reset judge below, which this answers
  // for on a managed environment.
  if (CLOUD_MANAGED_RESET_DOORS.has(ctx?.path ?? '') && isCloudManaged()) {
    const { APIError } = await import('better-auth/api');
    const door = ctx.path === RESET_PASSWORD_PATH || ctx.path === PHONE_RESET_PASSWORD_PATH
      ? 'resetPassword'
      : 'requestPasswordReset';
    throw new APIError('CONFLICT', {
      message: CLOUD_MANAGED_REFUSAL_MESSAGES[door],
      code: CLOUD_MANAGED_REFUSAL_CODE,
    });
  }

  // ── #2780: per-number OTP send guard (admission control) ─────
  // MUST run BEFORE the phone-number endpoints: better-auth's
  // send-otp handler stores a fresh code and only THEN invokes
  // `sendOTP` — a guard that throws inside the callback would
  // still rotate (invalidate) the previously delivered code, so a
  // blocked resend (or an attacker spamming the endpoint) could
  // keep voiding the user's valid OTP. Rejecting here leaves the
  // stored code untouched. Applies uniformly to registered and
  // unregistered numbers (no account-existence oracle).
  if (
    ctx?.path === '/phone-number/send-otp' ||
    ctx?.path === '/phone-number/request-password-reset'
  ) {
    const phone = typeof ctx?.body?.phoneNumber === 'string' ? ctx.body.phoneNumber : '';
    await this.assertPhoneOtpSendAllowed(phone);
  }

  // ── SSO-only: the reset doors give an IdP-provisioned user no ──
  // local password. Both doors create the credential account when the
  // user holds none (better-auth's `resetCredentialPassword`), so under
  // SSO-only mode the user the presented token or code would reset is
  // judged here, ahead of the vendor's handler, by the rule every door
  // shares (`sso-only-local-password.ts`); a platform administrator
  // resetting their own keeps break-glass. Judged only for a credential
  // the door itself would accept, read without spending it, so any other
  // request is answered exactly as before; a reset record that cannot be
  // read fails closed (503). Ahead of the complexity check,
  // so the refusal names the real reason.
  //
  // ── A pending person gets no local password either ──
  // A row still reading `idp_pending` (added through `admin/add-sso-user`,
  // `pending-sso-marker.ts`) signs in only through the hosting organisation's
  // identity provider: both reset doors refuse it in EVERY mode, with no
  // exception, judged by the same non-spending read of the presented token or
  // code. A record or source that cannot be read leaves the request to the
  // arm below exactly as before, since no row carried the marker before it.
  const resetDoor = ctx?.path === RESET_PASSWORD_PATH || ctx?.path === PHONE_RESET_PASSWORD_PATH;
  const resetSubject = resetDoor
    ? await resolveResetDoorUserId(ctx, this.config.phoneOtp?.allowedAttempts ?? 3)
    : undefined;
  // The account a reset door sets the password of, for the after-hook, which
  // ends its sessions again once the password is written
  // (`credential-change-ends-prior-access.ts`).
  if (resetSubject?.ok && resetSubject.userId && ctx?.context) ctx.context[RESET_DOOR_SUBJECT] = resetSubject.userId;
  if (resetSubject?.ok && resetSubject.userId) {
    const source = await readUserSource(this.getDataEngine(), resetSubject.userId);
    if (source.ok && isPendingSsoSource(source.value)) {
      const { APIError } = await import('better-auth/api');
      throw new APIError('CONFLICT', {
        message: PENDING_SSO_MESSAGES.resetPassword,
        code: 'RESOURCE_CONFLICT',
      });
    }
  }
  if (resetDoor && resetSubject && this.isSsoOnlyMode()) {
    const subject = resetSubject;
    // A reset record that cannot be read fails closed, as a source that
    // cannot be read does.
    let verdict: 'allow' | 'refuse' | 'unreadable' = subject.ok ? 'allow' : 'unreadable';
    if (subject.ok && subject.userId) {
      const userId = subject.userId;
      verdict = await judgeSsoOnlyLocalPassword({
        ssoOnly: true,
        engine: this.getDataEngine(),
        userId,
        selfPlatformAdmin: () => this.isPlatformAdminUserId(userId),
      });
    }
    if (verdict !== 'allow') {
      const { APIError } = await import('better-auth/api');
      if (verdict === 'refuse') {
        throw new APIError('CONFLICT', {
          message: SSO_ONLY_REFUSAL_MESSAGES.resetPassword,
          code: SSO_ONLY_REFUSAL_CODE,
        });
      }
      throw new APIError('SERVICE_UNAVAILABLE', {
        message: SSO_ONLY_RESET_UNREADABLE_MESSAGE,
        code: 'SERVICE_UNAVAILABLE',
      });
    }
  }

  // ── ADR-0069 D1: password complexity (validator) ────────────
  // better-auth enforces only min/max length; class-mix is custom.
  // Runs on the password-mutating endpoints; reads the candidate from
  // the path-appropriate body field (sign-up: `password`; reset /
  // change: `newPassword`).
  if (
    ctx?.path === '/sign-up/email' ||
    ctx?.path === '/reset-password' ||
    ctx?.path === '/change-password' ||
    ctx?.path === ACCEPT_INVITATION_ONE_STEP_PATH
  ) {
    const candidate =
      (typeof ctx?.body?.password === 'string' && ctx.body.password) ||
      (typeof ctx?.body?.newPassword === 'string' && ctx.body.newPassword) ||
      '';
    if (candidate) await this.assertPasswordComplexity(candidate);

    // ── ADR-0069 D1: password history (reject reuse) ────────────
    // change/reset only (sign-up has no prior history). Reuses
    // better-auth's native password.verify — no bespoke crypto. Stashes
    // the old hash so the after-hook appends it to the bounded ring on
    // success. While an administrator's forced change is outstanding the
    // current password is refused here whatever the history depth. The
    // change door hands over its current-password claim, and the claim gate
    // sits above the history ring as well as the forced change: no
    // `PASSWORD_REUSE` of either kind is given until that claim is confirmed
    // (see the method's docblock).
    if (
      candidate &&
      (ctx?.path === '/reset-password' || ctx?.path === '/change-password')
    ) {
      const userId = await this.resolvePasswordChangeUserId(ctx).catch(() => undefined);
      if (userId) {
        // Stash for the after-hook (password_changed_at stamp), regardless
        // of whether history is enabled.
        ctx.context.__osPwChangeUserId = userId;
        const pw = ctx?.context?.password;
        const verify = typeof pw?.verify === 'function' ? pw.verify.bind(pw) : undefined;
        const currentPassword = ctx?.path === '/change-password'
          ? (typeof ctx?.body?.currentPassword === 'string' ? ctx.body.currentPassword : '')
          : undefined;
        const oldHash = await this.assertPasswordNotReused(userId, candidate, verify, currentPassword);
        if (oldHash !== undefined) ctx.context.__osPwHistory = { userId, oldHash };
      }
    }
    // fall through to the path's own handling below
  }

  // ── Cloud-managed: membership and its tiers are the hosting organisation's ──
  // On a cloud-managed environment the organisation that hosts it manages
  // who is a member and at which tier, so every door that writes or deletes
  // an organization membership row (`CLOUD_MANAGED_MEMBERSHIP_DOORS`:
  // remove-member, update-member-role with Make Owner, leave,
  // accept-invitation, create, delete) refuses every request with the
  // invite-member envelope (`cloud-managed.ts`), ahead of the vendor's
  // handler: nothing is written. AHEAD of the remove-member permission arm,
  // the organization-delete records arm and the role-change grant read below,
  // so a refused request runs none of them. As with invite-member, the fact
  // is public (`features.cloudManaged` on `/auth/config`), so answering it
  // ahead of the session check tells an anonymous caller nothing new.
  // add-member is not among these doors. This line is the only one: the
  // invitation refusal has a second line in `beforeCreateInvitation`, but no
  // in-process caller reaches these vendor operations (each is reached
  // through its route alone, so through this hook), so one line is enough
  // today. A future in-process caller of one of them needs its own refusal.
  const membershipDoor = CLOUD_MANAGED_MEMBERSHIP_DOORS.get(ctx?.path ?? '');
  if (membershipDoor && isCloudManaged()) {
    const { APIError } = await import('better-auth/api');
    throw new APIError('CONFLICT', {
      message: CLOUD_MANAGED_REFUSAL_MESSAGES[membershipDoor],
      code: CLOUD_MANAGED_REFUSAL_CODE,
    });
  }

  // ── #8289: remove-member answers its PERMISSION denial itself ──
  // better-auth's `removeMember` orders "only an owner may remove an
  // owner" AHEAD of its real permission check and reports it with the
  // sole-owner invariant's code and a 400, so a caller who merely lacks
  // permission is told they "cannot leave the organization as the only
  // owner" — every clause false, and a 400 where every sibling denial is
  // a 403. Answer the permission class here instead; the sole-owner
  // invariant and every 200 path stay the vendor's, untouched.
  // `remove-member-permission-guard.ts` carries the full reading,
  // including why this MUST be a before-hook (an after-hook cannot
  // change the status) and why the guard's refusal set is exactly the
  // vendor's.
  if (ctx?.path === '/organization/remove-member') {
    await this.assertRemoveMemberPermitted(ctx);
    // fall through — the vendor still re-decides everything it owns
  }

  // ── #24948: organization delete refuses while records remain ──
  // Before the vendor's handler, so a refused delete writes nothing:
  // the vendor clears the caller's active organization and deletes the
  // members before its own `beforeDeleteOrganization` hook runs.
  // `organization-delete.ts` carries the contract.
  if (ctx?.path === ORGANIZATION_DELETE_PATH) {
    await this.assertOrganizationDeletable(ctx);
    // fall through — the vendor still authorizes and deletes
  }

  // ── #9714: a revoke that identifies NO record must not report ──
  // success. better-auth 1.7.1's `revoke-session` handler skips the
  // delete when the token matches zero rows (or another user's row)
  // and still answers `200 { status: true }` — its success line is
  // unconditional. Refuse those requests HERE, with the vendor's own
  // admission predicate asked through the vendor's own adapter call,
  // so the handler only ever runs on requests whose success answer is
  // true. Before-hook on purpose: an after-hook cannot change the
  // status. `revoke-session-match-guard.ts` carries the full reading,
  // including the 404-over-`{status:false}` decision and the
  // no-existence-oracle property.
  if (ctx?.path === '/revoke-session') {
    await this.assertRevokeSessionIdentifiesRecord(ctx);
    // fall through — the vendor still performs the revoke itself
  }

  // ── ADR-0069 D3: the admin plugin's role-scalar actions refuse a ──
  // caller the authentication policy holds. better-auth serves these
  // itself and authorizes them on a session plus the legacy `role`
  // scalar, so no ObjectStack judge runs and nothing on the path read
  // the posture: measured on a real boot, a held caller carrying that
  // scalar was admitted to every one of them, writes included. The
  // refusal is the session gate's, asked of the session gate's own
  // posture carrier (`assertActorNotHeld`), and it runs FIRST — before
  // the vendor's authorization and before the record guard below — the
  // order the session gate applies. No resolvable session falls through
  // to the vendor's own 401. `VENDOR_ROLE_SCALAR_ADMIN_PATHS`
  // (`admin-impersonate-endpoint.ts`) classifies every other path the
  // plugin registers. With no gate feature active the posture holds no
  // one, so the session read is skipped, as the transport seams skip it
  // (`isAuthGateActive`, the same caches the computation reads).
  if (VENDOR_ROLE_SCALAR_ADMIN_PATHS.has(ctx?.path) && this.isAuthGateActive()) {
    const actor = await this.resolveActor(ctx);
    if (actor?.userId) await this.assertActorNotHeld(actor);
    // fall through — the vendor still authorizes everything it owns
  }

  // ── a ban the administrator's user update writes carries its expiry ──
  // The same rule the `/admin/ban-user` mount holds (`applyUserBan`): a ban
  // that names no expiry is in force until it is lifted.
  // `admin-update-user-ban-expiry.ts` carries the contract.
  completeAdminUpdateUserBanExpiry(ctx);

  // ── #10069: the ADMIN revoke that identifies NO record must not ──
  // report success either. better-auth 1.7.1's `admin/revoke-user-
  // session` handler calls `deleteSession(ctx.body.sessionToken)`
  // blindly and answers `200 { success: true }` unconditionally —
  // measured on this pipeline: zero-match AND already-revoked tokens
  // both answered success. NOT the #9714 predicate: no ownership
  // dimension here (the caller is an admin acting on arbitrary
  // users) — the question is only "does any session carry this
  // token", and it is asked AFTER the vendor's own permission
  // question so non-admins keep the vendor's 401/403 and gain no
  // existence oracle. Before-hook on purpose: an after-hook cannot
  // change the status. `admin-revoke-user-session-match-guard.ts`
  // carries the full reading.
  if (ctx?.path === '/admin/revoke-user-session') {
    await this.assertAdminRevokeUserSessionIdentifiesRecord(ctx);
    // fall through — the vendor still performs the revoke itself
  }

  // ── ADR-0069 D3: nor may a held caller rewrite or delete one ──────
  // `@better-auth/sso` lets a provider's OWNER (who, past the
  // registration gate below, is a platform admin) update its issuer,
  // endpoints and secrets or delete it, on a session alone. Measured on
  // a real boot: a held platform admin who owned a provider rewrote its
  // issuer to another host (200, landed) and deleted another (200, row
  // gone) — login routing, rewritten by a caller the policy holds. The
  // same refusal as registration, asked the same way; the vendor still
  // decides who may manage the provider.
  if (
    (ctx?.path === '/sso/update-provider' || ctx?.path === '/sso/delete-provider') &&
    this.isAuthGateActive()
  ) {
    const actor = await this.resolveActor(ctx);
    if (actor?.userId) await this.assertActorNotHeld(actor);
    // fall through — the vendor's own provider-access check still runs
  }

  // ── [#32085] nor move a provider onto a domain another one serves ──
  // A domain edit through `/sso/update-provider` is the second door to
  // the state the register check below refuses (two providers on one
  // domain, the second not reached by address). Asked after the
  // held-caller refusal, before the vendor writes.
  if (ctx?.path === '/sso/update-provider') {
    await this.assertSsoProviderDomainFree(ctx);
    // Ruling record 6866334319: "sign out of the company sign-in too" is
    // saved on only for a provider that can honour it.
    await this.assertSsoSignOutOfIdpSupported(ctx);
    // fall through — the vendor's own provider-access check still runs
  }

  // ── [#30300] nor delete the last way to sign in ───────────────────
  // With email and password off and one identity provider as the only
  // other way in, Setup's "Delete SSO Provider" answered 200 and nobody
  // could sign in again (measured on a real boot). Asked after the
  // held-caller refusal above and before the vendor's first write; the
  // sign-in method floor decides (`sign-in-method-floor.ts`). [#32085] A
  // delete it admits is then counted (users unlinked, those with no
  // other sign-in method linked, mappings and projected grants left
  // behind) for the after-hook, which removes those and names the
  // counts in the answer.
  if (ctx?.path === SSO_PROVIDER_DELETE_PATH) {
    await this.assertSsoProviderDeletable(ctx);
    // fall through — the vendor's own provider-access check still runs
  }

  // A device's session inherits how the session that approved its code was
  // signed in: read off the code's row before the vendor consumes it, for the
  // session the door mints (`sso-session-provider.ts`, "Sessions derived from
  // a session"). Refuses nothing.
  if (ctx?.path === DEVICE_TOKEN_PATH) await stageDeviceGrantSignIn(ctx, this.getDataEngine());

  // ── ADR-0135 D6 + ADR-0068 D4: registering an identity provider is ──
  // a PLATFORM-OPERATOR action.
  //
  // `@better-auth/sso`'s POST /sso/register only checks org-admin when
  // `body.organizationId` is present (index.mjs: `if (ctx.body
  // .organizationId) { … hasOrgAdminRole … }`). A GLOBAL (org-less)
  // provider therefore passes with nothing but a valid session — so any
  // authenticated member can register an env-wide external IdP, a JIT-
  // provisioning / login-routing vector. So ObjectStack decides the
  // authorization here, regardless of whether `organizationId` is
  // supplied.
  //
  // [#10009] The admit set is PLATFORM ADMIN ONLY — the same posture
  // #9653 landed on the `/admin/sso/*` bridges. It previously ALSO
  // admitted an owner/admin of the caller's active org, and that gap
  // made the bridge tightening honest labelling rather than a boundary:
  // one principal, refused 403 at `/admin/sso/register` and admitted
  // here, for the same underlying registration. Maintainer ruling
  // 2026-08-20 closed the wider door (ADR-0068 D4 — platform-operator
  // actions gate on the platform admin, sole operator). An org-scoped
  // self-serve channel for org-scoped providers is a deliberate FUTURE
  // ruling if multi-org IdP self-serve becomes a product goal — it is
  // not the vendor default, inherited by omission.
  //
  // Unauthenticated requests fall through to better-auth's
  // `sessionMiddleware` (→ 401). Fail-CLOSED: an unverifiable actor is
  // denied. (D5.1's `/oauth2/authorize` gate is a different surface —
  // the OP issuing codes, not the env's RP config.)
  //
  // ADR-0069 D3: a caller the authentication policy holds is refused
  // FIRST, with the session gate's refusal (`assertActorNotHeld`) —
  // identity, then posture, then the platform-admin question, the order
  // `judgePlatformAdmin` applies on the `/admin/sso/*` bridges. Measured
  // on a real boot before this: a held platform admin's registration
  // answered `200` and the provider row landed, in every held state.
  if (ctx?.path === '/sso/register') {
    const actor = await this.resolveActor(ctx);
    // The origins the body names reach the vendor's register endpoint only
    // for an actor these gates admitted, and only after the host its
    // discovery reads was resolved (below).
    let bodyOrigins: string[] = [];
    if (actor?.userId) {
      await this.assertActorNotHeld(actor);
      const ok = await this.isPlatformAdminUserId(actor.userId);
      if (!ok) {
        const { APIError } = await import('better-auth/api');
        throw new APIError('FORBIDDEN', {
          message: 'Only a platform admin can register an SSO provider.',
          code: 'SSO_REGISTER_FORBIDDEN',
        });
      }
      // [#32085] One email domain, one provider: a domain another
      // provider already serves is refused 409, naming that provider.
      await this.assertSsoProviderDomainFree(ctx);
      // SSO discovery connects only to addresses that are public at connect
      // time: the host this registration's discovery reads is judged before
      // the vendor's endpoint runs, by the rule its read is judged by when it
      // connects, unless the deployment's configured trusted origins (read
      // here, before any body-named origin joins them) list it
      // (`refuseSsoDiscoveryHostNotPublic`). Asked before the sign-out
      // switch below, whose check reads the same discovery document: a host
      // that is not public is refused on the member that names it, whatever
      // the switch says, and nothing is read from it. A host that answers
      // otherwise when its read connects is refused there, nothing sent.
      const notPublic = await refuseSsoDiscoveryHostNotPublic({
        body: ctx?.body,
        isConfiguredTrusted: (url) =>
          typeof ctx?.context?.isTrustedOrigin === 'function' && ctx.context.isTrustedOrigin(url) === true,
        judge: judgeSsoDiscoveryUrl,
      });
      if (notPublic) {
        const { APIError } = await import('better-auth/api');
        throw new APIError(notPublic.status, {
          code: notPublic.code,
          message: notPublic.message,
          field: notPublic.field,
        });
      }
      // Ruling record 6866334319: the sign-out switch, as on update-provider.
      await this.assertSsoSignOutOfIdpSupported(ctx);
      bodyOrigins = await this.ssoDiscoveryTrustedOrigins(ctx?.body);
    }
    // The origins the body names (its issuer and any explicit `oidcConfig`
    // endpoint) and a known IdP's companion origins (Microsoft Entra ID's
    // userinfo on graph.microsoft.com), trusted for this endpoint's discovery
    // fetch and validation only: the router's origin check has already run
    // against the configured trusted origins alone, and never sees them
    // (`sso-discovery-companion-origins.ts`).
    return ssoDiscoveryCompanionContext(ctx, bodyOrigins);
  }

  // ── D5.1: cloud-as-IdP authorization gate ───────────────────
  // On the OIDC OP's /oauth2/authorize, when a host gate is set
  // (cloud control plane), an AUTHENTICATED subject must be
  // authorized for the requesting client (env) before a code is
  // issued — this enforces org-membership (app-assignment). Unset
  // (open editions / self-host) → no gate. Unauthenticated → fall
  // through so the OP redirects to login; the gate runs on the
  // return pass (or immediately for a bearer/cookie session).
  //
  // [#8102] The acting subject is resolved through the shared,
  // hook-order-independent {@link resolveActor} — NOT a second inline
  // copy of it. This branch used to carry its own token lookup, line
  // for line the same logic, and the two diverged the moment one was
  // fixed: #8101 taught `resolveActor` to strip the signature from a
  // bearer credential (`session.token` stores the UNSIGNED value while
  // `bearer()` hands clients the SIGNED form in `set-auth-token`), and
  // the copy here kept looking the signed credential up verbatim. It
  // resolved nothing — and because the unresolved case is deliberately
  // fail-open, an AUTHENTICATED caller on the documented API lane was
  // read as unauthenticated and this env-access check never evaluated
  // at all. Two resolution sites are what let them diverge, so the fix
  // is to delete one, not to correct it in place.
  //
  // The gate judges EVERY client the request names — the query's and the
  // body's `client_id`, each a string or an array, de-duplicated
  // ({@link authorizeRequestClientIds}) — and refuses if any one of them
  // is refused. A request that names no client anywhere is not judged here.
  //
  // A request with `prompt=login` is not judged either
  // ({@link authorizeRequestAsksForSignIn}): the provider answers it with its
  // sign-in page and no code, so judging the session it is about to replace
  // would refuse the very person who came to switch to the right account
  // (an environment restarts its sign-in this way after a wrong-account
  // refusal). The pass that hands out the code, after that sign-in, carries
  // no `prompt=login` and is judged.
  if (ctx?.path === '/oauth2/authorize' && this.config.oidcAuthorizeGate) {
    const clientIds = authorizeRequestAsksForSignIn(ctx) ? [] : authorizeRequestClientIds(ctx);
    if (clientIds.length > 0) {
      const actor = await this.resolveActor(ctx);
      // Unauthenticated → fall through, per the contract above. Only an
      // AUTHENTICATED subject is gated here. `resolveActor` also returns
      // `activeOrgId`; this gate deliberately does not consume it — the
      // D5.1 host contract is `(userId, clientId)` and the control plane
      // derives org membership / app assignment from the user itself.
      if (actor?.userId) {
        // The first refusing answer, kept: a boolean `false`, or the host's
        // refusal object with its reason and sentence.
        let refusal: { answer: unknown } | undefined;
        for (const clientId of clientIds) {
          const answer: unknown = await this.config.oidcAuthorizeGate({ userId: actor.userId, clientId });
          if (gateAnswerRefuses(answer)) {
            refusal = { answer };
            break;
          }
        }
        if (refusal) {
          // The refusal, delivered by who is asking (`oauth-authorize-refusal.ts`):
          // the `403` envelope for a fetch or an API client; for a browser
          // navigating here, `access_denied` back to the client's REGISTERED
          // `redirect_uri`, or a readable page when there is none. A boolean
          // refusal is answered as it always was; a refusal object adds the
          // host's validated reason and sentence (`refusalDetailOf`).
          return answerRefusedAuthorization(ctx, {
            userId: actor.userId,
            consoleUrl: this.getConsolePageUrl('/'),
            detail: refusalDetailOf(refusal.answer),
          });
        }
      }
    }
    return;
  }

  // ── Break-glass: never remove the LAST local-password login ──────
  // Under enforced SSO the managed team holds no local credential; the
  // env owner / a local admin keeps one as the break-glass escape hatch
  // so an IdP outage can never lock the org out. Refuse to delete or
  // ban the last user holding a `credential` account. Generic over the
  // IdP. Managed (credential-less) users are unaffected. Fail-open on
  // lookup hiccups (a transient query error must not block legit ops).
  if (
    ctx?.path === '/delete-user' ||
    ctx?.path === '/admin/remove-user' ||
    ctx?.path === '/admin/ban-user'
  ) {
    // ⚠️ `/admin/ban-user` no longer reaches this hook — #9652 mounts an
    // ObjectStack raw route on that path ahead of the catch-all (the
    // ADR-0068 gate better-auth cannot express), so the request never
    // enters better-auth's router. The path stays listed here because
    // the mount is conditional on the admin plugin, and because the
    // guard itself now lives in ONE module both call sites share —
    // `last-local-credential.ts`, whose header records this trap.
    //
    // ⚠️ `/admin/remove-user` IS ALSO SHADED NOW (commit 6dd3e6968) — and it DOES
    // still reach this hook, which is the opposite of the line above
    // and is the point. Its mount only runs `gateAdmin` and then
    // RE-DISPATCHES the request through `handleRequest`, so it re-enters
    // better-auth's router and this hook fires exactly as before —
    // just AFTER authorization instead of before it. That is the whole
    // fix: an authenticated non-admin is now refused by the mount and
    // never reaches the lookup below, while an admitted platform admin
    // reaches the identical lookup and the identical `CONFLICT`.
    // ⛔ Do not "reconcile" the two notes by deleting this path from
    // the list — that would silently drop the guard on the one route
    // that still depends on this hook to run it.
    // ── [#10776] AUTHENTICATE FIRST ────────────────────────────
    // A `hooks.before` runs AHEAD of the endpoint's own
    // `use: [adminMiddleware]`, and that middleware is the only layer
    // establishing identity on this lane. So this guard used to read an
    // unauthenticated request's body, ask the database a question about
    // the named user, and answer it — a per-record answer to a caller
    // nobody had authenticated, where every sibling `/admin/` route
    // answers 401. Resolving the actor first makes the guard's decision
    // (and its distinctive refusal) reachable only once the caller has
    // an identity; an anonymous caller falls through to the vendor's own
    // `sessionMiddleware`/`adminMiddleware` and hears the ordinary 401.
    //
    // Maintainer ruling 2026-08-22 (decision-inbox digest, accepted
    // verbatim 「接受所有」): option A, authentication before the guard.
    //
    // ⚠️ This changes WHEN the guard decides, never WHAT it decides:
    // an authenticated caller reaches exactly the same lookup and the
    // same `CONFLICT`. `break-glass-guard-authentication-order.test.ts`
    // pins both halves — the disclosure closing AND the invariant
    // surviving — because closing the first by deleting the guard would
    // satisfy a disclosure-only suite.
    //
    // Same shape as the `/oauth2/authorize` gate above: unauthenticated
    // → fall through, never a refusal invented here.
    const breakGlassActor = await this.resolveActor(ctx);

    let isLastLocalCredential = false;
    if (breakGlassActor?.userId) {
      try {
        // `/delete-user` names no target in the vendor's own contract:
        // the subject IS the authenticated caller. That must hold
        // UNCONDITIONALLY — a body-supplied `userId` on this
        // self-service route is never the target, present or not.
        // (A prior `if (!targetId && …)` form let a body value win
        // whenever one was supplied, turning the guard's refusal into
        // a per-record oracle over the break-glass holder for any
        // authenticated caller, not just the caller acting on
        // themselves. `/admin/remove-user` and `/admin/ban-user`
        // legitimately name a target in their own contract, so only
        // this route's resolution is keyed on the actor instead of
        // the body.)
        const targetId: string | undefined =
          ctx.path === '/delete-user'
            ? breakGlassActor.userId
            : (ctx?.body?.userId ?? ctx?.body?.user_id);
        if (targetId) {
          isLastLocalCredential = await isLastLocalCredentialHolder(
            ctx.context.adapter,
            targetId,
          );
        }
      } catch {
        // Fail-open — never block a legitimate op on a lookup error.
      }
    }
    if (isLastLocalCredential) {
      const { APIError } = await import('better-auth/api');
      throw new APIError('CONFLICT', {
        message: LAST_LOCAL_CREDENTIAL_MESSAGE,
        code: LAST_LOCAL_CREDENTIAL_CODE,
      });
    }
    // fall through to better-auth's own handler
  }

  // ── [#11739] Audience posture on the PASSWORD sign-up route ──
  // The DECISION is validateAudienceAdmission — the same single owner
  // the user.validateUserInfo gate calls for every creation path.
  // This route alone needs the refusal raised HERE, before the
  // handler: better-auth's sign-up route wraps createUser in an
  // anti-enumeration shield (dist/api/routes/sign-up.mjs:163,235 —
  // `shouldReturnGenericDuplicateResponse`, on whenever
  // requireEmailVerification is on) that converts ANY 403 from the
  // creation seam into a synthetic 200 "success". Correct for
  // account-existence oracles; wrong for an audience refusal, which
  // is deterministic per (posture, domain, invitation) and reveals
  // nothing about any account — swallowed, it would turn the domain
  // gate's refusal into a silent black hole (fake success, no
  // verification mail ever). Measured: with posture `open`/
  // `email_domain` (verification forced on) the validateUserInfo
  // refusal came back 200 `{token:null,user:{synthetic}}`. The
  // validateUserInfo gate stays wired for this route too — the
  // decision is idempotent, so the second ask cannot disagree.
  if (ctx?.path === '/sign-up/email') {
    const refusal = await this.validateAudienceAdmission(
      {
        user: {
          ...(typeof ctx?.body?.email === 'string'
            ? { email: ctx.body.email.toLowerCase() }
            : {}),
        },
        source: { action: 'create-user', method: 'email-password' },
      },
      ctx,
    );
    if (refusal) {
      const { APIError } = await import('better-auth/api');
      throw new APIError('FORBIDDEN', {
        code: refusal.error,
        message: refusal.errorDescription ?? refusal.error,
      });
    }

    // ── [#15587] The UNIQUENESS refusal, raised here for the same
    // reason the audience refusal above is — and STRICTLY after it.
    //
    // Same shield, its other arm. `shouldReturnGenericDuplicateResponse`
    // (the then-installed better-auth 1.7.12 sign-up.mjs:155) is on whenever
    // `requireEmailVerification` is on OR `autoSignIn === false`, and it
    // guards TWO sites: the 403 catch at :227 (what the audience block
    // above steps around) and the duplicate pre-check at :192–204. On
    // the second, the vendor finds the
    // existing row, logs it, and returns `buildGenericDuplicateResponse()`
    // — a 200 carrying a freshly `generateId()`-ed user that is never
    // written — INSTEAD of throwing USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL.
    //
    // We turn that shield on ourselves: a posture that permits
    // self-registration forces `requireEmailVerification` on by default
    // (see `createAuthInstance` — always under `email_domain`, and under
    // `open` unless the deployment declared it off, #20389), so
    // `email_domain` and `open` sign-ups for an address that already
    // exists answered 200 while `invite_only` answered 422 on the same
    // population. Measured on a real ObjectQL
    // engine with the posture held CONSTANT and only the verification flag
    // moved, so the divergence is the flag's, not the posture's: zero
    // inserts reach the engine, no `sys_account` appears, and the next
    // sign-in is 401 with nothing anywhere explaining it. The silent
    // success shape, on the recovery path a locked-out deployment walks.
    //
    // ORDER IS LOAD-BEARING: this runs only for a caller the posture
    // ALREADY ADMITTED. Asking it first would hand an uninvited stranger
    // an account-existence oracle under the `invite_only` DEFAULT (422 for
    // a real address vs 403 for an unknown one) — inventing on the closed
    // posture exactly what the vendor's shield exists to prevent. After
    // the gate, `invite_only` is untouched: a stranger still gets
    // SELF_REGISTRATION_CLOSED and learns nothing.
    //
    // [#25060, ruling 1B on #25040] ONE exception, decided here and
    // nowhere else ({@link existingAddressSignUpAnswersSuccess}): under
    // `open` and `email_domain`, where the vendor's shield is on and a
    // mail transport is live, the request FALLS THROUGH. The vendor then
    // finds the row, answers its generic success — the same shape a new
    // sign-up gets there, and no row, credential or session is written —
    // and its `onExistingUserSignUp` hook mails the address's holder
    // ({@link sendExistingAccountSignUpNotice}). Every other case keeps
    // the explicit refusal: `invite_only`, a shield that is off (a new
    // sign-up's answer there carries a session, which an existing
    // address cannot mirror without one for someone else's account), and
    // a transport that is not live (a success with no mail is the black
    // hole this refusal replaced). The refusal is the platform's at this
    // one seam, so it never depends on the vendor also refusing; where
    // the vendor would have answered, its code and message are the
    // vendor's OWN constant, so the two lanes are byte-identical by
    // construction rather than by copying.
    const signUpAddress = typeof ctx?.body?.email === 'string' ? ctx.body.email : '';
    if (signUpAddress && (await this.hasExistingUserFor(signUpAddress))) {
      if (!this.existingAddressSignUpAnswersSuccess(ctx?.context?.options?.emailAndPassword)) {
        const { APIError, BASE_ERROR_CODES } = await import('@better-auth/core/error');
        throw APIError.from(
          'UNPROCESSABLE_ENTITY',
          BASE_ERROR_CODES.USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL,
        );
      }
      // The answer will carry a user id that no row holds: tell the
      // after-hook, so it stamps nothing on that id (it would report a
      // lost write for a user that was never created).
      if (ctx?.context) ctx.context.__osExistingAddressSignUp = true;
    }
    // fall through — the vendor still decides everything it owns
  }

  // ── [#25083] cloud-managed: invite-member issues nothing ────
  // `beforeCreateInvitation` refuses a NEW invitation, but
  // better-auth answers `resend: true` for an invitee who is
  // already pending BEFORE it consults that hook: it extends the
  // row's `expiresAt` and sends the invitation e-mail again
  // (`organization/routes/crud-invites.mjs`, better-auth 1.7.12).
  // The console reaches exactly that branch through
  // `sys_invitation`'s `resend_invitation` action. On a
  // cloud-managed environment no invitation leaves this door in
  // either shape, so the route refuses ahead of the vendor's
  // handler; the hook keeps its own arm as the second line. The
  // fact is public (`features.cloudManaged` on `/auth/config`), so
  // answering it ahead of the session check tells an anonymous
  // caller nothing new.
  if (ctx?.path === '/organization/invite-member' && isCloudManaged()) {
    const { APIError } = await import('better-auth/api');
    throw new APIError('CONFLICT', {
      message: CLOUD_MANAGED_REFUSAL_MESSAGES.invitation,
      code: CLOUD_MANAGED_REFUSAL_CODE,
    });
  }

  // ── #29158: a blank invitation role, refused on the raw body ──
  // better-auth 1.7.29 normalizes the role list before
  // `beforeCreateInvitation` sees it, so the blank-entry refusal is asked
  // here, ahead of that normalization (`invite-role-not-found-code.ts`).
  await refuseBlankInvitationRoleAtTheDoor(ctx);

  // ── #27862: read the member's org-admin grants before a role change ──
  // The after hook compares them with what the change left held and names
  // the set it granted (see `role-change-granted-set.ts`). A read only: it
  // gates nothing, and a read that fails stashes nothing.
  if (ctx?.path === UPDATE_MEMBER_ROLE_PATH) {
    const roleChangeDeps = this.roleChangeGrantDeps();
    if (roleChangeDeps) await snapshotRoleChangeGrants(ctx, roleChangeDeps);
  }

  // ── The verification-email resend of a visitor who is not signed in ──
  // While no email transport is live, every such resend is refused here,
  // before the endpoint runs, with one coded answer whatever the address
  // (400 `EMAIL_SERVICE_REQUIRED`). While one is live the resend answers
  // the same whatever the send does: its send runs after the response
  // (`sendAfterResponseOnSignUpAndVisitorResend`). A signed-in caller's
  // resend passes through untouched. `visitor-verification-resend.ts`
  // states the rule and how a visitor is told apart.
  await refuseVisitorResendWithoutLiveTransport(ctx, {
    isEmailDeliveryLive: () => this.isEmailDeliveryLive(),
    resolveActor: (c) => this.resolveActor(c),
  });

  // ── ADR-0069 D2: account lockout (gate) ─────────────────────
  // On every password door (`/sign-in/email`, `/sign-in/phone-number`),
  // BEFORE better-auth checks the password: the attempt is stamped as a
  // failure (settled by the after-hook once the check answers), and a
  // locked identity is refused — a lock must hold even against the
  // correct password. The refusal is the one a wrong password gets at that
  // door, made by better-auth's own credential check
  // (`sign-in-lockout-refusal.ts`), unless the deployment opted into `403
  // ACCOUNT_LOCKED`. It is a refused sign-in, so it writes its
  // `login_failed` row (`auth-session-audit.ts`, account events).
  const passwordDoor = passwordSignInDoorOf(ctx);
  if (passwordDoor) {
    if (passwordDoor.identifier) await this.admitSignInAttempt(passwordDoor.identifier, ctx, passwordDoor.door);
    // A sign-in during which the account's password changes is refused: the
    // first of its two readings (`credential-change-ends-prior-access.ts`).
    // Each door's account is the one the vendor's own lookup at that door
    // names, read through the vendor's adapter, so the reading needs no data
    // engine.
    const { door, identifier } = passwordDoor;
    await noteSignInCredential(ctx, async () => {
      if (!identifier) return undefined;
      const id: unknown =
        door === 'phone'
          ? (await ctx.context.adapter.findOne({ model: 'user', where: [{ field: 'phoneNumber', value: identifier }] }))?.id
          : (await ctx.context.internalAdapter.findUserByEmail(identifier.toLowerCase()))?.user?.id;
      return typeof id === 'string' && id.length > 0 ? id : undefined;
    });
    return;
  }

  if (ctx?.path !== '/sign-up/email') return;
  const ep = ctx?.context?.options?.emailAndPassword;
  if (!ep?.disableSignUp) return;
  // [#11767] Same population question, same owner. This site used to
  // ask `ctx.context.adapter.findOne({ model: 'user', where: [] })`,
  // which the real ObjectQL engine REFUSES (#4419 —
  // `requireFindOnePredicate`) rather than answers; the surrounding
  // `catch` read that refusal as "users exist" and the declared
  // bypass never fired on a real deployment. `isBootstrapCreation`
  // owns the answerable form — see its doc.
  // [#14157] …and the deployment's own boot command provisioning its
  // admin is the OTHER way through this door. It is not a
  // self-registration and must not depend on a self-registration
  // carve-out: an app that seeds people makes the bootstrap probe
  // answer "populated" before the seed ever runs. Cheap synchronous
  // check first, so the ticket path costs no I/O.
  // [#14373] The email alone no longer admits — see
  // `stageOperatorProvisioning`'s doc. `ctx.body` is the vendor's own
  // zod-validated body, which keeps any key outside the declared
  // schema (`signUpEmailBodySchema.and(z.record(...))`), so the
  // in-process seed call's ticket field survives here untouched.
  const signUpEmail = typeof ctx?.body?.email === 'string' ? ctx.body.email : undefined;
  const provisioningTicket = ctx?.body?.[AuthManager.OPERATOR_PROVISIONING_TICKET_FIELD];
  if (
    this.isOperatorProvisioning(signUpEmail, provisioningTicket) ||
    (await this.isBootstrapCreation())
  ) {
    ctx.context.__osDisableSignUpOrig = ep.disableSignUp;
    ep.disableSignUp = false;
  }
}
