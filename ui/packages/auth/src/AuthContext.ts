/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createContext } from 'react';
import type { AuthUser, AuthClientSession, PreviewModeOptions, AuthOrganization, AuthOrganizationMember, AuthInvitation, AuthInvitationPreview, AuthInvitationOneStepInput, AuthInvitationOneStepOutcome, AuthPublicConfig, SignInWithProviderOptions, SignOutOptions, DelegableScope, TwoFactorChallenge, SignInTwoFactorCodeKind, LinkedAccount, LinkSocialAccountOptions } from './types.js';
import type { SessionReadFailure } from './bootSession.js';

export interface AuthContextValue {
  /** Current authenticated user */
  user: AuthUser | null;
  /** Current session information */
  session: AuthClientSession | null;
  /** Whether the user is authenticated */
  isAuthenticated: boolean;
  /**
   * objectstack#30125 — `true` when this tab's last session was ended by
   * `signOut()` and no session has been established since; `false` on load
   * (unless that sign-out left through the identity provider's logout and
   * this load is the tab's return from it, objectstack#33183), while signed
   * in, and after a session that ended any other way (expired, revoked,
   * signed out in another tab). Lets a sign-in redirect tell "the
   * person left", where whoever signs in next is nobody in particular, from
   * "the session lapsed under the person", who comes back to the same page.
   */
  sessionEndedBySignOut: boolean;
  /**
   * objectstack#42893 — the page the last `signOut({ returnTo })` in this tab
   * asked for, on the load that comes back from the identity provider's logout
   * (or from the sign-in after it); `null` otherwise. The landing page that
   * follows it reads it once and calls `clearSignOutReturnTo`.
   */
  signOutReturnTo: string | null;
  /** Drop `signOutReturnTo`: the landing page has taken it over. */
  clearSignOutReturnTo: () => void;
  /**
   * Whether real authentication is enabled in this environment.
   * - `true`: real auth backend is in use; sign-in / sign-out are meaningful.
   * - `false`: auth is disabled (guest mode) or running in preview/demo mode.
   *   Sign-out has no real effect; UIs should hide or disable the action.
   */
  isAuthEnabled: boolean;
  /** Whether auth state is loading */
  isLoading: boolean;
  /**
   * objectstack#48244 — why it is not known whether the session this browser
   * holds is live: the page load's read got no answer. `offline` is set as soon
   * as the browser also reports that it has no network, while `isLoading` may
   * still be true; `notAnswering` once the read was given up. It is not a
   * sign-out: the session is kept, and `AuthGuard` keeps its `loadingFallback`.
   * `null` once the server has answered, and for a visitor with no session.
   */
  sessionReadFailure: SessionReadFailure | null;
  /**
   * Asks the server again now; `isLoading` is raised meanwhile. For the frame
   * that shows the failure: its Retry, and the browser's `online` event. No-op
   * without a `sessionReadFailure`.
   */
  retrySessionRead: () => void;
  /** Authentication error */
  error: Error | null;
  /** Whether the app is running in preview mode */
  isPreviewMode: boolean;
  /** Preview mode configuration (only set when isPreviewMode is true) */
  previewMode: PreviewModeOptions | null;
  /**
   * Sign in with email and password. `twoFactorRequired` is true when the
   * server accepted the password but the account has two-factor sign-in on
   * (objectstack#29105): no user is signed in yet, `twoFactorChallenge` is
   * set, and `verifySignInTwoFactor` finishes the sign-in.
   */
  signIn: (email: string, password: string) => Promise<{ twoFactorRequired: boolean }>;
  /**
   * objectstack#29105 — the pending two-factor sign-in, or `null`. Set by a
   * `signIn` or `signInWithPhonePassword` whose password the server accepted for an account with
   * two-factor sign-in on, or a `signInWithPhoneOtp` whose code it accepted for one; cleared when the code is verified, when
   * `cancelTwoFactorChallenge` runs, and when the server reports the pending
   * sign-in spent or expired.
   */
  twoFactorChallenge: TwoFactorChallenge | null;
  /**
   * Finish the pending two-factor sign-in with an authenticator code or a
   * backup code. Rejects with the server's `code` on a wrong code and keeps
   * the challenge; on a spent or expired challenge it also clears it, so the
   * user signs in with their password again.
   */
  verifySignInTwoFactor: (code: string, kind: SignInTwoFactorCodeKind) => Promise<void>;
  /** Abandon the pending two-factor sign-in and go back to the password step. */
  cancelTwoFactorChallenge: () => void;
  /** Sign up with name, email, and password.
   *  Returns `{ requiresVerification: true }` when the server accepted the
   *  account but is gating sign-in on email verification; callers should
   *  show a "check your inbox" UI instead of navigating to a protected page.
   *  `callbackURL` is where the email-verification link lands — see
   *  `SignUpData.callbackURL` for the shape the server accepts.
   *  `captchaToken` is the Turnstile widget's token, sent only when the
   *  server serves `features.turnstileSiteKey` (`SignUpData.captchaToken`).
   *  `invitationId` is the invitation the sign-up presents, from the link the
   *  invitee arrived on (`SignUpData.invitationId`). */
  signUp: (
    name: string,
    email: string,
    password: string,
    callbackURL?: string,
    captchaToken?: string,
    invitationId?: string,
  ) => Promise<{ requiresVerification: boolean }>;
  /**
   * Sign out the current user. `returnTo` names the page the person who signs
   * in next goes on to when the sign-out leaves through an identity provider
   * (`SignOutOptions`). Two signatures, so `onClick={signOut}` still
   * type-checks; an event handed over that way carries no `returnTo`.
   */
  signOut: {
    (): Promise<void>;
    (options: SignOutOptions): Promise<void>;
  };
  /**
   * objectui#4467 — re-resolve `user`/`session` from the server, in place.
   *
   * The same loader the provider runs on mount, exposed for the transitions
   * that change WHO the session is without going through `signIn`/`signOut`:
   * starting and stopping impersonation. Deliberately does NOT raise
   * `isLoading` — a refresh must not blank the console it is running under.
   *
   * Callers rarely need it: a session rotation observed on the wire refreshes
   * identity on its own (see `TokenStorage.subscribeRotation`). Call it when
   * you must AWAIT the new identity before deciding what to show — the
   * impersonation banner's exit does, so a stop that did not restore the
   * administrator can fail loudly instead of appearing to succeed.
   */
  refreshSession: () => Promise<void>;
  /** Update user profile */
  updateUser: (data: Partial<AuthUser>) => Promise<void>;
  /** Request password reset */
  forgotPassword: (email: string) => Promise<void>;
  /** Send (or resend) the email-verification link to the given address. */
  sendVerificationEmail: (email: string, callbackURL?: string) => Promise<void>;
  /** Reset password with token */
  resetPassword: (token: string, newPassword: string) => Promise<void>;
  /** framework#2780 — request a sign-in OTP SMS for the phone number. */
  sendPhoneOtp: (phoneNumber: string) => Promise<void>;
  /**
   * framework#2780 — sign in by verifying a phone OTP. `twoFactorRequired` is
   * true when the account has an enrolled second factor, as for `signIn`:
   * `twoFactorChallenge` is set and `verifySignInTwoFactor` finishes the sign-in.
   */
  signInWithPhoneOtp: (phoneNumber: string, code: string) => Promise<{ twoFactorRequired: boolean }>;
  /**
   * framework#2780 — sign in with phone number + password (no SMS required).
   * `twoFactorRequired` is true when the account has two-factor sign-in on,
   * as for `signIn` (objectstack#32107): `twoFactorChallenge` is set and
   * `verifySignInTwoFactor` finishes the sign-in.
   */
  signInWithPhonePassword: (phoneNumber: string, password: string) => Promise<{ twoFactorRequired: boolean }>;
  /** framework#2780 — request a password-reset OTP SMS for the phone number. */
  requestPhonePasswordReset: (phoneNumber: string) => Promise<void>;
  /** framework#2780 — reset the password with a phone OTP. */
  resetPasswordWithPhoneOtp: (phoneNumber: string, otp: string, newPassword: string) => Promise<void>;
  /**
   * Change the local (email/password) password. Requires the current
   * password. Use this when `hasLocalPassword()` returns true.
   */
  changePassword: (currentPassword: string, newPassword: string, options?: { revokeOtherSessions?: boolean }) => Promise<void>;
  /**
   * ADR-0069 — an authentication-policy gate the user must clear before
   * continuing (e.g. expired password, required MFA enrollment), or null. Set
   * by the API fetch interceptor; consumed by the remediation overlay.
   */
  remediationRequired: { code: string; message: string } | null;
  /** Clear (or set) the remediation gate — overlay calls this on success. */
  setRemediationRequired: (gate: { code: string; message: string } | null) => void;
  /** ADR-0069 — start TOTP enrollment; returns the otpauth URI + backup codes. */
  enrollTotp: (password: string) => Promise<{ totpURI: string; backupCodes: string[] }>;
  /** ADR-0069 — verify the first TOTP code to activate enrollment. */
  verifyTotp: (code: string) => Promise<void>;
  /**
   * Set an INITIAL local password for an SSO-onboarded user that has no
   * credential account yet. Refuses if a password already exists — call
   * `changePassword` in that case. Use after `hasLocalPassword()` returns
   * false.
   */
  setInitialPassword: (newPassword: string) => Promise<void>;
  /** Whether the current user has a local (credential) password set. */
  hasLocalPassword: () => Promise<boolean>;
  /**
   * ADR-0166 D5 — every way the signed-in person can sign in, the password
   * row included (`AuthClient.listLinkedAccounts`). Optional so a hand-built
   * context stays valid; a page without it cannot list.
   */
  listLinkedAccounts?: () => Promise<LinkedAccount[]>;
  /** ADR-0166 D5 — unlink one of the person's own rows (`AuthClient.unlinkAccount`). */
  unlinkAccount?: (accountId: string) => Promise<void>;
  /**
   * ADR-0166 D5 — start linking a provider and navigate to it
   * (`AuthClient.linkSocialAccount`); only on the person's own press.
   */
  linkSocialAccount?: (providerId: string, options?: LinkSocialAccountOptions) => Promise<void>;
  /** Fetch the public auth configuration (providers, features) */
  getAuthConfig: () => Promise<AuthPublicConfig>;
  /**
   * Re-read the public auth configuration after a change that can move it,
   * such as a saved settings namespace (objectstack#39255). Resolves once the
   * new answer is in; `getAuthConfig` then gets a new identity, so every effect
   * keyed on it (the console's `features` scope among them) reads the new
   * answer without a reload. Optional so a hand-built context stays valid.
   */
  refreshAuthConfig?: () => Promise<AuthPublicConfig>;
  /** Initiate sign-in with a third-party provider (Google, GitHub, OIDC, etc.) */
  signInWithProvider: (providerId: string, options?: SignInWithProviderOptions) => Promise<void>;

  // --- Organization / Workspace ---

  /** All organizations the user belongs to */
  organizations: AuthOrganization[];
  /** Currently active organization */
  activeOrganization: AuthOrganization | null;
  /** Current user's member row for the active organization (carries role). Null until loaded or when there is no active org. */
  activeMember: AuthOrganizationMember | null;
  /** Whether organizations are loading */
  isOrganizationsLoading: boolean;
  /**
   * objectui#5619 — whether `organizations` / `activeOrganization` /
   * `activeMember` MEAN what they say yet.
   *
   * Those three are `[]` / `null` / `null` both before the pipeline starts and
   * after it finds nothing, and `isOrganizationsLoading` is `false` on both
   * sides of the request — so no combination of the fields above can tell
   * "not asked yet" from "asked, and there is none". That ambiguity is what let
   * `useWorkspaceAdminStatus` answer "not an admin" about an administrator
   * whose adminship lives only in the member row.
   *
   * True once the pipeline has reached a terminal state: the org list came back
   * AND the active-member row either landed, failed, or was established not to
   * exist (no active organization). Also true immediately where there is no
   * pipeline to run at all — preview / auth-disabled mode, and outside an
   * AuthProvider — so a gate on this can never hang.
   */
  isMembershipResolved: boolean;
  /** Switch the active organization (workspace) */
  switchOrganization: (orgId: string) => Promise<void>;
  /**
   * Create a new organization. `timezone` is the creator's IANA zone and
   * `edition` names one of the host's `features.organizationEditions`; both
   * are sent as query parameters, never in the body. See
   * `AuthClient.createOrganization` (objectui#11908).
   */
  createOrganization: (data: {
    name: string;
    slug: string;
    logo?: string;
    timezone?: string;
    edition?: string;
  }) => Promise<AuthOrganization>;
  /**
   * Refresh the organizations list. Returns the freshly fetched list so
   * callers that need it right away (e.g. the first-run wizard's rename
   * step) don't read a stale `organizations` closure.
   */
  refreshOrganizations: () => Promise<AuthOrganization[] | undefined>;
  /** Update organization details (owner/admin) */
  updateOrganization: (orgId: string, data: Partial<Pick<AuthOrganization, 'name' | 'slug' | 'logo' | 'metadata'>>) => Promise<AuthOrganization>;
  /** Delete an organization (owner) */
  deleteOrganization: (orgId: string) => Promise<void>;
  /** Current user leaves the given organization */
  leaveOrganization: (orgId: string) => Promise<void>;

  // --- Members ---

  /** List members of an organization */
  getMembers: (orgId: string) => Promise<AuthOrganizationMember[]>;
  /**
   * Invite a user by email. `businessUnitId` / `positions` carry [framework
   * ADR-0105 D8] placement intent, authorized server-side against the ISSUER's
   * adminScope — an out-of-scope pair rejects the whole invitation.
   */
  inviteMember: (data: {
    organizationId: string;
    email: string;
    role: string;
    businessUnitId?: string;
    positions?: string[];
  }) => Promise<AuthInvitation>;
  /**
   * [framework ADR-0090 D12 / ADR-0105 D8] What the caller may delegate:
   * business units they may place into and positions they may assign. `null`
   * when the deployment has no delegated-administration runtime.
   */
  describeDelegableScope: () => Promise<DelegableScope | null>;
  /** Remove a member by id */
  removeMember: (data: { organizationId: string; memberIdOrEmail: string }) => Promise<void>;
  /** Update a member's role */
  updateMemberRole: (data: { organizationId: string; memberId: string; role: string }) => Promise<void>;

  // --- Invitations ---

  /** List pending invitations for an organization */
  listInvitations: (orgId: string) => Promise<AuthInvitation[]>;
  /** Cancel an invitation */
  cancelInvitation: (invitationId: string) => Promise<void>;
  /** Get invitation details by id */
  getInvitation: (invitationId: string) => Promise<AuthInvitation>;
  /**
   * The signed-out invitation preview: `null` when the server does not know
   * the id (or it is no longer pending); rejects on any other failure.
   */
  getInvitationPreview: (invitationId: string) => Promise<AuthInvitationPreview | null>;
  /** Accept an invitation as the current user */
  acceptInvitation: (invitationId: string) => Promise<void>;
  /** The one-step invitation acceptance (see `AuthClient.acceptInvitationOneStep`). */
  acceptInvitationOneStep: (input: AuthInvitationOneStepInput) => Promise<AuthInvitationOneStepOutcome>;
  /** Reject an invitation as the current user */
  rejectInvitation: (invitationId: string) => Promise<void>;
  /** List invitations addressed to the current user */
  listUserInvitations: () => Promise<AuthInvitation[]>;
}

export const AuthCtx = createContext<AuthContextValue | null>(null);
AuthCtx.displayName = 'AuthContext';
