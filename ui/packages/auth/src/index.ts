/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * @object-ui/auth
 *
 * Authentication system for Object UI providing:
 * - AuthProvider context for React apps
 * - useAuth hook for accessing auth state and methods
 * - AuthGuard component for route protection
 * - LoginForm, RegisterForm, ForgotPasswordForm UI components
 * - UserMenu component for authenticated user display
 * - createAuthClient factory for auth backend integration
 * - createAuthenticatedFetch for DataSource token injection
 *
 * @packageDocumentation
 */

export { AuthProvider, type AuthProviderProps } from './AuthProvider.js';
export { useAuth } from './useAuth.js';
// Steps `signOut()` awaits while the session still exists (a push device's
// unregister): bounded, and never able to hold the sign-out back.
export { registerBeforeSignOut, BEFORE_SIGN_OUT_TIMEOUT_MS } from './beforeSignOut.js';
// objectui#5619 — replaces `useIsWorkspaceAdmin(): boolean`, which had no way
// to say "not resolved yet" and so answered "not an admin" about an
// administrator whose adminship lives only in the active member row. The old
// name is REMOVED rather than kept alongside: a caller that misses the third
// state is the whole defect, and a deleted export makes that a compile error
// instead of a silent access-denied screen.
export { useWorkspaceAdminStatus, type WorkspaceAdminStatus } from './useWorkspaceAdminStatus.js';
export { AuthGuard, type AuthGuardProps } from './AuthGuard.js';
export { AuthShell, type AuthShellProps, type AuthShellBrandPanel } from './AuthShell.js';
export { LoginForm, type LoginFormProps, type LoginFormLabels } from './LoginForm.js';
// Only the step signal is public. The forced-password-change step itself stays
// internal to `LoginForm` (as `TwoFactorChallengeForm` does): exporting it would
// let a host hold the typed sign-in password outside the form that drops it.
export { type LoginFormSignInStep } from './ForcedPasswordChangeStep.js';
export { RegisterForm, type RegisterFormProps, type RegisterFormLabels } from './RegisterForm.js';
// How a refusal's `code` and `details.cause` pick the host's sentence: one
// reading for the forms here and the console's own password pages.
export { refusalText, refusalSentence } from './refusal-text.js';
// The password length rule the server serves on its public auth config
// (objectstack#40443): every console password form states and checks it.
export {
  readPasswordLengthRule,
  passwordLengthProblem,
  servedPasswordLengthProblem,
  fillPasswordLengthRule,
  usePasswordLengthRule,
  DEFAULT_MIN_PASSWORD_LENGTH,
  type PasswordLengthRule,
} from './password-length-rule.js';
export {
  TurnstileWidget,
  type TurnstileWidgetProps,
  type TurnstileWidgetLabels,
  type TurnstileApi,
} from './TurnstileWidget.js';
export { ForgotPasswordForm, type ForgotPasswordFormProps, type ForgotPasswordFormLabels } from './ForgotPasswordForm.js';
export { SocialSignInButtons, type SocialSignInButtonsProps } from './SocialSignInButtons.js';
export { UserMenu, type UserMenuProps } from './UserMenu.js';
export { PreviewBanner, type PreviewBannerProps } from './PreviewBanner.js';
export { createAuthClient, TokenStorage } from './createAuthClient.js';
export { createAuthenticatedFetch, ActiveOrganizationStorage } from './createAuthenticatedFetch.js';
// objectui#10193 — "the browser changed hands in this page-load". The purge on a
// change of session user clears storage; state already derived from it in
// memory (the UI language, first of all) is re-derived by whoever owns it, and
// these two are how that owner finds out — including one that mounts after the
// purge fired.
export { getSessionOwnerChangeCount, subscribeSessionOwnerChange } from './ActiveOrganizationStorage.js';
// objectstack#41383 — the one list of better-auth organization calls whose
// success moves the session's active organization, its matcher and the
// emit-only report of the hint `AuthProvider` adopts from (the emitter stays
// package-internal). The action door (`@object-ui/app-shell`) raises the same
// hint for a declared action aimed at one of them; it never copies the list.
// objectstack#43980 — the same pair for the call that changes an organization's
// name, slug or logo.
export {
  ACTIVE_ORGANIZATION_MOVING_ENDPOINTS,
  changesOrganizationDetails,
  movesActiveOrganization,
  notifyActiveOrganizationMayHaveMoved,
  notifyOrganizationDetailsMayHaveChanged,
} from './organization-change-events.js';
export { getUserInitials, CREDENTIAL_PROVIDER_ID } from './types.js';
export { LINK_PROVIDER_PARAM, refusalReturnURL } from './linkedAccounts.js';
// The one rule for where a sign-in page may send the browser on: a path inside
// this app. The console's own pages read their `?redirect=` / `?next=` by it.
export { isInAppPath } from './signOutRoundTrip.js';

// Organization membership-role vocabulary — a CLOSED, framework-owned list of
// four (framework ADR-0108), re-exported from `@objectstack/spec`'s
// `BUILTIN_MEMBERSHIP_ROLES` so it cannot drift — plus the labels and
// narrowing helpers every org screen shares, which stay console-owned
// (see `org-roles.ts` for the boundary).
export {
  ORG_ROLE_OWNER,
  ORG_ROLE_ADMIN,
  ORG_ROLE_DELEGATED_ADMIN,
  ORG_ROLE_MEMBER,
  ORG_ROLE_LABELS,
  orgRoleGrade,
  invitableOrgRoles,
  assignableOrgRoles,
  type OrgRole,
} from './org-roles.js';

// Invitation lifecycle vocabulary — a CLOSED set of four, bound to better-auth's
// own `InvitationStatus` so it cannot drift. Only the union is exported, because
// a screen switching on `AuthInvitation.status` needs it by name
// (objectui#3879); the status list and the narrowing guard the wire boundary
// uses stay in `invitation-status.ts`.
export type { AuthInvitationStatus } from './invitation-status.js';

// Shared auth form primitives — exposed so consumers can build custom forms
// that match the look of LoginForm / RegisterForm / ForgotPasswordForm.
export {
  AUTH_LINK_CLASS,
  AUTH_PRIMARY_BUTTON_CLASS,
  AuthAlertIcon,
  AuthErrorBanner,
  AuthFormHeader,
  AuthSpinner,
} from './authStyles.js';

// Re-export types for convenience
export type {
  AuthUser,
  AuthClientSession,
  AuthState,
  AuthClient,
  AuthClientConfig,
  AuthLinkComponentProps,
  AuthProviderOptions,
  PreviewModeOptions,
  SignInCredentials,
  SignInResult,
  SignOutOptions,
  SignInTwoFactorCodeKind,
  TwoFactorChallenge,
  TwoFactorMethod,
  SignUpData,
  AuthOrganization,
  AuthOrganizationMember,
  AuthInvitation,
  AuthInvitationPreview,
  AuthInvitationOneStepInput,
  AuthInvitationOneStepOutcome,
  AuthSocialProvider,
  AuthPublicConfig,
  SignInWithProviderOptions,
  LinkedAccount,
  LinkSocialAccountOptions,
  TenancyPosture,
  DelegableScope,
} from './types.js';

export type { AuthContextValue } from './AuthContext.js';
export type { SessionReadFailure } from './bootSession.js';
