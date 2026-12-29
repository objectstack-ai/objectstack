/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React, { useEffect, useState } from 'react';
import { useAuth } from './useAuth.js';
import { SocialSignInButtons } from './SocialSignInButtons.js';
import { looksLikePhoneIdentifier, normalizePhoneIdentifier } from './phone-identifier.js';
import { TwoFactorChallengeForm } from './TwoFactorChallengeForm.js';
import {
  ForcedPasswordChangeStep,
  forcedPasswordChangeStrings,
  useForcedPasswordChangeHandOff,
  type LoginFormSignInStep,
} from './ForcedPasswordChangeStep.js';
import { refusalText } from './refusal-text.js';
import { isInAppPath } from './signOutRoundTrip.js';
import type { AuthLinkComponentProps } from './types.js';
import {
  AUTH_FIELD_LABEL_CLASS,
  AUTH_INPUT_CLASS,
  AUTH_LINK_CLASS,
  AUTH_PRIMARY_BUTTON_CLASS,
  AUTH_TOUCH_TARGET_CLASS,
  AuthErrorBanner,
  AuthFormHeader,
  AuthSpinner,
} from './authStyles.js';

/** Translatable labels for the LoginForm */
export interface LoginFormLabels {
  emailLabel?: string;
  emailPlaceholder?: string;
  /** Identifier label when phone+password is enabled (defaults to "Email or phone number"). */
  emailOrPhoneLabel?: string;
  /** Identifier placeholder when phone+password is enabled. */
  emailOrPhonePlaceholder?: string;
  passwordLabel?: string;
  passwordPlaceholder?: string;
  forgotPasswordText?: string;
  submitButton?: string;
  submittingButton?: string;
  noAccountText?: string;
  signUpText?: string;
  /**
   * Divider label between the social provider buttons and the email/password
   * form (defaults to "or continue with email"). Rendered only when the server
   * reports at least one social provider, and only while an email field is
   * shown: under SSO-only mode, the SSO email field (when the server also
   * advertises SSO) or the form "Use a password instead" reveals.
   */
  orText?: string;
  /**
   * Social provider button label (defaults to "Continue with {provider}");
   * `{provider}` is replaced with the provider's display name.
   */
  socialButton?: string;
  /** Label for the SSO sign-in button (defaults to "Sign in with SSO") */
  ssoButton?: string;
  /**
   * Shown, before any request, when "Sign in with SSO" is pressed without an
   * email address in the field: single sign-on routes by the email's domain
   * (defaults to "Enter your work email to sign in with SSO.").
   */
  ssoEmailRequiredText?: string;
  /** Shown when no SSO provider serves the address's domain (the server's 404), or when it refuses without a reason. */
  ssoNoProviderText?: string;
  /**
   * Break-glass link shown under the federated button when SSO-only
   * ("enforced") mode hides the password form (defaults to "Use a password
   * instead"). Reveals the email/password form for the env owner / local admin.
   */
  usePasswordText?: string;
  /** Link to collapse the revealed break-glass form back to SSO-only (defaults to "Back to single sign-on"). */
  backToSsoText?: string;
  /** Phone-OTP mode (framework#2780) — phone field label (defaults to "Phone number"). */
  phoneLabel?: string;
  /** Phone-OTP mode — phone field placeholder (defaults to "+1 555 000 0000"). */
  phonePlaceholder?: string;
  /** Phone-OTP mode — code field label (defaults to "Verification code"). */
  otpCodeLabel?: string;
  /** Phone-OTP mode — code field placeholder (defaults to "6-digit code"). */
  otpCodePlaceholder?: string;
  /** Phone-OTP mode — "send code" button (defaults to "Get code"). */
  sendOtpButton?: string;
  /** Phone-OTP mode — resend countdown, `{seconds}` hole (defaults to "Resend in {seconds}s"). */
  resendOtpCountdownText?: string;
  /** Link that switches to phone-OTP sign-in (defaults to "Sign in with verification code"). */
  usePhoneOtpText?: string;
  /** Link that switches back to password sign-in (defaults to "Sign in with password instead"). */
  usePasswordSignInText?: string;
  /** Description shown above the form in SSO-only mode (defaults to "Sign in with your organization's single sign-on"). */
  ssoOnlyDescription?: string;
  /**
   * Shown in place of the form when the server offers no way to sign in:
   * email+password sign-in is off and it advertises no SSO, no social or OIDC
   * provider and no phone sign-in (defaults to "No sign-in method is
   * available. Contact your administrator.").
   */
  noSignInMethodText?: string;
  /** Accessible name of the password field's reveal toggle while the password is hidden (defaults to "Show password"). */
  showPasswordText?: string;
  /** Accessible name of the password field's reveal toggle while the password is shown (defaults to "Hide password"). */
  hidePasswordText?: string;
  /** objectstack#29105 — Title of the two-factor step (defaults to "Two-factor authentication"). */
  twoFactorTitle?: string;
  /** objectstack#29105 — What the two-factor step asks for, authenticator mode. */
  twoFactorDescription?: string;
  /** objectstack#29105 — What the two-factor step asks for, backup-code mode. */
  twoFactorBackupDescription?: string;
  /** objectstack#29105 — Label of the authenticator code field (defaults to "Authentication code"). */
  twoFactorCodeLabel?: string;
  /** objectstack#29105 — Label of the backup code field (defaults to "Backup code"). */
  twoFactorBackupCodeLabel?: string;
  /** objectstack#29105 — The two-factor step's submit button (defaults to "Verify"). */
  twoFactorVerifyButton?: string;
  /** objectstack#29105 — The submit button while the code is checked (defaults to "Verifying…"). */
  twoFactorVerifyingButton?: string;
  /** objectstack#29105 — Link that switches the step to a backup code. */
  twoFactorUseBackupCodeText?: string;
  /** objectstack#29105 — Link that switches the step back to the authenticator code. */
  twoFactorUseAuthenticatorText?: string;
  /** objectstack#29105 — Link that abandons the two-factor step for the password step. */
  twoFactorBackText?: string;
  /**
   * objectstack#40898 — the step a password sign-in continues into when an
   * administrator's forced password change is pending (`ForcedPasswordChangeStep`;
   * each default is the full-screen remediation form's word for the same thing).
   * The rule and the two before-submit length sentences carry `{min}` / `{max}`.
   */
  forcedPasswordChangeTitle?: string;
  forcedPasswordChangeDescription?: string;
  forcedPasswordChangeNewPasswordLabel?: string;
  forcedPasswordChangeConfirmPasswordLabel?: string;
  forcedPasswordChangeSignOutOthersLabel?: string;
  forcedPasswordChangeRuleText?: string;
  forcedPasswordChangeSubmitButton?: string;
  forcedPasswordChangeSubmittingButton?: string;
  forcedPasswordChangeMismatchError?: string;
  forcedPasswordChangeSameAsTemporaryError?: string;
  forcedPasswordChangeTooShortError?: string;
  forcedPasswordChangeTooLongError?: string;
  forcedPasswordChangeServerTooShortError?: string;
  forcedPasswordChangeServerTooLongError?: string;
  forcedPasswordChangeWrongPasswordError?: string;
  forcedPasswordChangeFailedError?: string;
  forcedPasswordChangeSignOutText?: string;
}

export interface LoginFormProps {
  /**
   * Callback on successful login. After a password sign-in it fires once the
   * form has read the session, and, when an administrator's forced password
   * change was pending, once the step has changed it (objectstack#40898).
   */
  onSuccess?: () => void;
  /**
   * objectstack#40898 — where a password sign-in from this form stands
   * (`LoginFormSignInStep`). A host that acts on the session rather than on
   * `onSuccess` keeps the form mounted and holds its post-sign-in work while
   * this last reported anything but `null`.
   */
  onSignInStepChange?: (step: LoginFormSignInStep) => void;
  /** Callback on login error */
  onError?: (error: Error) => void;
  /**
   * Link to registration page. The "Sign up" link renders only when this is
   * set: there is no default, so leaving it out (or passing `undefined`, as a
   * caller does when the server reports `emailPassword.disableSignUp`) renders
   * no link.
   */
  registerUrl?: string;
  /** Link to forgot password page */
  forgotPasswordUrl?: string;
  /** Custom title */
  title?: string;
  /**
   * Custom description. Not shown while the server's auth config is still
   * resolving, since it may describe a password form the server does not
   * offer; under SSO-only mode `labels.ssoOnlyDescription` replaces it.
   */
  description?: string;
  /** Custom icon shown above the title (defaults to a small lock disc) */
  icon?: React.ReactNode;
  /** Custom link component for SPA navigation (e.g. React Router's Link) */
  linkComponent?: React.ComponentType<AuthLinkComponentProps>;
  /** Override default labels for i18n */
  labels?: LoginFormLabels;
  /**
   * Map of better-auth error `code` → localized message. When a sign-in error
   * carries a known code (e.g. `INVALID_EMAIL_OR_PASSWORD`), the mapped string
   * is shown instead of the raw English server message. Unknown codes fall
   * back to the server message.
   *
   * A refusal whose body names a cause in `details.cause` is looked up first
   * under `CODE:cause` (e.g. `BANNED_USER:scim_deactivated`, the sign-in of an
   * account its identity provider deactivated), then under its code alone, so
   * one code can carry a sentence per cause while a refusal with no cause, or
   * a cause the map has no entry for, answers as before.
   */
  errorMessages?: Record<string, string>;
  /** Hide the icon disc above the form title. Defaults to false. */
  hideIcon?: boolean;
  /**
   * Render no header — no icon disc, no title, no description — because the
   * host draws its own above the form. Defaults to false, which renders the
   * header exactly as before. Under SSO-only ("enforced") mode the form still
   * says how to sign in: the SSO-only description, which the header would
   * otherwise carry, renders as one muted line above the federated buttons.
   */
  hideHeader?: boolean;
}

/**
 * The "Sign in with SSO" request's watchdog: the same window and sentence as
 * the provider buttons' sign-in watchdog (`signInWithProvider` in
 * `createAuthClient.ts`), so both doors recover a hung request alike.
 */
const SSO_SIGN_IN_TIMEOUT_MS = 20_000;
const SSO_SIGN_IN_TIMEOUT_TEXT = 'Sign-in timed out — the server did not respond. Please try again.';

/**
 * Where the identity provider sends the browser back after "Sign in with SSO".
 *
 * A sign-in page that carries a safe `?redirect=` (the link a signed-out
 * person opened) gets the browser back on itself with that redirect, the
 * return the provider buttons and direct sign-in already use: the host page
 * then finishes sign-in its own way and lands the person on the link
 * (objectstack#36754). Only the redirect travels, never the rest of the query
 * (a previous attempt's `error`, for one).
 *
 * Without one, or with an unsafe one, it is the console root, which lands the
 * person where any sign-in does: the last-used app, the declared default, the
 * first app (objectstack#36732).
 *
 * "Safe" is `isInAppPath`, the console sign-in page's own post-login rule.
 * That page applies it again on the final hop.
 */
function ssoCallbackURL(): string {
  const { pathname, search } = window.location;
  const redirect = new URLSearchParams(search).get('redirect');
  if (isInAppPath(redirect)) {
    return `${pathname}?redirect=${encodeURIComponent(redirect)}`;
  }
  return pathname.replace(/\/login(?:\/.*)?$/, '') + '/';
}

const DefaultLink = ({ href, className, children }: AuthLinkComponentProps) => (
  <a href={href} className={className}>{children}</a>
);

const EyeIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="h-4 w-4"
    aria-hidden="true"
  >
    <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

const EyeOffIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="h-4 w-4"
    aria-hidden="true"
  >
    <path d="M10.73 5.08A10.4 10.4 0 0 1 12 5c7 0 10 7 10 7a13.2 13.2 0 0 1-1.67 2.68" />
    <path d="M6.61 6.61A13.5 13.5 0 0 0 2 12s3 7 10 7a9.7 9.7 0 0 0 5.39-1.61" />
    <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
    <path d="m2 2 20 20" />
  </svg>
);

const DefaultLockIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="h-6 w-6"
    aria-hidden="true"
  >
    <rect x="3" y="11" width="18" height="11" rx="2" />
    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
  </svg>
);

/**
 * Login form component with email/password authentication.
 * Uses Tailwind CSS utility classes for styling. Drop inside an `AuthShell`
 * for a polished split-screen experience.
 *
 * @example
 * ```tsx
 * <LoginForm
 *   onSuccess={() => navigate('/dashboard')}
 *   registerUrl="/register"
 *   forgotPasswordUrl="/forgot-password"
 * />
 * ```
 */
export function LoginForm({
  onSuccess,
  onError,
  registerUrl,
  forgotPasswordUrl = '/forgot-password',
  title = 'Sign in to your account',
  description = 'Enter your email and password to continue',
  icon,
  hideIcon = false,
  hideHeader = false,
  linkComponent: LinkComp = DefaultLink,
  labels = {},
  errorMessages,
  onSignInStepChange,
}: LoginFormProps) {
  const {
    signIn,
    isLoading,
    getAuthConfig,
    sendPhoneOtp,
    signInWithPhoneOtp,
    signInWithPhonePassword,
    twoFactorChallenge,
  } = useAuth();
  const handOff = useForcedPasswordChangeHandOff({ onSuccess, onStepChange: onSignInStepChange });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // The password field's reveal toggle. Local and ephemeral on purpose: a
  // revealed password must not survive a remount or reach any URL or storage.
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Phone-OTP sign-in (framework#2780). Only offered when the server reports
  // `features.phoneNumberOtp` — i.e. the phoneNumber plugin is on AND a
  // deliverable SMS service is wired — so the mode never renders as a dead
  // entry point whose code can never arrive.
  const [phoneOtpEnabled, setPhoneOtpEnabled] = useState(false);
  // Phone + password sign-in (framework#2780). Offered when the server reports
  // `features.phoneNumber` — the phoneNumber plugin is on. Unlike OTP this needs
  // no SMS service, so it's gated on the coarser flag: the password-mode
  // identifier field then accepts an email OR a phone number.
  const [phonePasswordEnabled, setPhonePasswordEnabled] = useState(false);
  const [mode, setMode] = useState<'password' | 'phone-otp'>('password');
  const [phone, setPhone] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSending, setOtpSending] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  // Seconds until another code may be requested — mirrors the server's
  // per-number cooldown so the button doesn't invite guaranteed 429s.
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [hasSocialProviders, setHasSocialProviders] = useState(false);
  // Enterprise SSO is opt-in server-side (`@better-auth/sso`). Mirror the
  // social-provider pattern below: ask the server whether SSO is wired and
  // only render the "Sign in with SSO" button when it is. Defaults to hidden,
  // so a server that doesn't report `features.sso` (or a failed config fetch)
  // never shows a button whose `/sign-in/sso` route 404s at click time.
  const [ssoEnabled, setSsoEnabled] = useState(false);
  // SSO-only ("enforced") mode: the server locks the team login to the IdP.
  // Hide the local password form + sign-up; show the federated button(s) plus
  // an understated break-glass link. Only the server's own declaration,
  // `features.ssoEnforced`, turns it on: it keeps `emailPassword.enabled` true
  // for break-glass, so `enabled === false` means the password door is shut,
  // not that an IdP is in front of it. Defaults to false (a failed config
  // fetch never hides the form).
  const [ssoEnforced, setSsoEnforced] = useState(false);
  // The server turned email+password sign-in off (`emailPassword.enabled ===
  // false`) and refuses that form. Defaults to false: a failed config fetch
  // still shows the password form (break-glass beats lock-out).
  const [passwordSignInOff, setPasswordSignInOff] = useState(false);
  // Break-glass: reveal the password form for the env owner / local admin even
  // under enforced mode (e.g. during an IdP outage).
  const [showPasswordFallback, setShowPasswordFallback] = useState(false);
  // In-flight `/sign-in/sso` round-trip — the button needs its own pending
  // state because SSO routing is a raw fetch, not the shared `signIn` (whose
  // `isLoading` drives the password submit button).
  const [ssoSubmitting, setSsoSubmitting] = useState(false);
  // Config not resolved yet: render a spinner INSTEAD of the password-form
  // defaults. Painting the defaults first showed an SSO-only deployment a
  // password wall (no SSO button, no enforced collapse) whenever the config
  // fetch was slow/failed on first load — and platform-SSO JIT users have no
  // password at all (#2625). A FAILED fetch (after the client's retries)
  // still falls back to the password form: break-glass beats lock-out.
  const [configPending, setConfigPending] = useState(true);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => getAuthConfig())
      .then((config) => {
        if (cancelled) return;
        // Direct sign-in with the local sign-in path `off`: this page draws
        // no local way in at all (email or phone, password or code, sign-up
        // or the break-glass link), whichever state brought the visitor here.
        // The server's own doors are not changed by it.
        const localSignInOff = config?.features?.localSignIn === 'off';
        setSsoEnabled(config?.features?.sso === true);
        setPhoneOtpEnabled(config?.features?.phoneNumberOtp === true && !localSignInOff);
        setPhonePasswordEnabled(config?.features?.phoneNumber === true && !localSignInOff);
        setSsoEnforced(config?.features?.ssoEnforced === true);
        setPasswordSignInOff(config?.emailPassword?.enabled === false || localSignInOff);
        // Read here as well as from `SocialSignInButtons`' callback, so the
        // no-method state below is decided with the config, never painted
        // before the provider list lands.
        setHasSocialProviders((config?.socialProviders ?? []).some((p) => p.enabled));
      })
      .catch(() => {
        // SSO is an enhancement, not required — leave the buttons/form hidden
        // or shown at their safe defaults.
      })
      .finally(() => {
        if (!cancelled) setConfigPending(false);
      });
    return () => {
      cancelled = true;
    };
  }, [getAuthConfig]);

  // A phone way in the server advertises: phone+password, or phone OTP.
  const phoneSignInOffered = phonePasswordEnabled || phoneOtpEnabled;
  // Under enforced mode, and when the server has turned the password door off,
  // the password form is collapsed until the user opts into the break-glass
  // path; otherwise it's always shown. One exception: the password door shut
  // with no single sign-on offered but a phone way in. The form then holds the
  // way in (phone+password, phone OTP), so it is drawn on first paint; a
  // collapsed view there would be a single sign-on view with no single
  // sign-on in it.
  const passwordFormCollapsed =
    ssoEnforced || (passwordSignInOff && (ssoEnabled || !phoneSignInOffered));
  const passwordFormVisible = !passwordFormCollapsed || showPasswordFallback;
  // The break-glass link reveals the password form, so it is offered only
  // while that form holds a password door the server accepts: email+password
  // itself, or phone+password sign-in. The SSO button needs no link: the
  // SSO-only view draws it on first paint (`ssoEmailFormVisible` below).
  const breakGlassOffered = !passwordSignInOff || phonePasswordEnabled;
  // The form's mode as drawn: with no password door the server accepts, the
  // only way the form can hold is phone OTP, so it opens there and offers no
  // switch back to a password form the server refuses.
  const formMode = breakGlassOffered ? mode : 'phone-otp';
  // The identifier field names only what the server accepts: with email
  // sign-in refused, a phone number is the one identifier left.
  const phoneOnlyIdentifier = passwordSignInOff && phonePasswordEnabled;
  // Nothing the server advertises lets anyone in: say so, instead of SSO copy
  // with no SSO affordance and a password link the server refuses.
  const noSignInMethod =
    passwordSignInOff && !ssoEnabled && !hasSocialProviders && !phonePasswordEnabled && !phoneOtpEnabled;

  const l = {
    emailLabel: labels.emailLabel ?? 'Email',
    emailPlaceholder: labels.emailPlaceholder ?? 'name@example.com',
    emailOrPhoneLabel: labels.emailOrPhoneLabel ?? 'Email or phone number',
    emailOrPhonePlaceholder: labels.emailOrPhonePlaceholder ?? 'name@example.com or +1 555 000 0000',
    passwordLabel: labels.passwordLabel ?? 'Password',
    passwordPlaceholder: labels.passwordPlaceholder ?? 'Enter your password',
    forgotPasswordText: labels.forgotPasswordText ?? 'Forgot password?',
    submitButton: labels.submitButton ?? 'Sign In',
    submittingButton: labels.submittingButton ?? 'Signing in…',
    noAccountText: labels.noAccountText ?? "Don't have an account?",
    signUpText: labels.signUpText ?? 'Sign up',
    ssoButton: labels.ssoButton ?? 'Sign in with SSO',
    ssoEmailRequiredText: labels.ssoEmailRequiredText ?? 'Enter your work email to sign in with SSO.',
    usePasswordText: labels.usePasswordText ?? 'Use a password instead',
    backToSsoText: labels.backToSsoText ?? 'Back to single sign-on',
    ssoNoProviderText:
      labels.ssoNoProviderText ?? 'No SSO provider is configured for this email domain.',
    ssoOnlyDescription:
      labels.ssoOnlyDescription ?? "Sign in with your organization's single sign-on",
    noSignInMethodText:
      labels.noSignInMethodText ?? 'No sign-in method is available. Contact your administrator.',
    phoneLabel: labels.phoneLabel ?? 'Phone number',
    phonePlaceholder: labels.phonePlaceholder ?? '+1 555 000 0000',
    otpCodeLabel: labels.otpCodeLabel ?? 'Verification code',
    otpCodePlaceholder: labels.otpCodePlaceholder ?? '6-digit code',
    sendOtpButton: labels.sendOtpButton ?? 'Get code',
    resendOtpCountdownText: labels.resendOtpCountdownText ?? 'Resend in {seconds}s',
    usePhoneOtpText: labels.usePhoneOtpText ?? 'Sign in with verification code',
    usePasswordSignInText: labels.usePasswordSignInText ?? 'Sign in with password instead',
    showPasswordText: labels.showPasswordText ?? 'Show password',
    hidePasswordText: labels.hidePasswordText ?? 'Hide password',
    twoFactorTitle: labels.twoFactorTitle ?? 'Two-factor authentication',
    twoFactorDescription: labels.twoFactorDescription ?? 'Enter the 6-digit code from your authenticator app.',
    twoFactorBackupDescription: labels.twoFactorBackupDescription ?? 'Enter one of the backup codes you saved when you set up two-factor authentication.',
    twoFactorCodeLabel: labels.twoFactorCodeLabel ?? 'Authentication code',
    twoFactorBackupCodeLabel: labels.twoFactorBackupCodeLabel ?? 'Backup code',
    twoFactorVerifyButton: labels.twoFactorVerifyButton ?? 'Verify',
    twoFactorVerifyingButton: labels.twoFactorVerifyingButton ?? 'Verifying…',
    twoFactorUseBackupCodeText: labels.twoFactorUseBackupCodeText ?? 'Use a backup code instead',
    twoFactorUseAuthenticatorText: labels.twoFactorUseAuthenticatorText ?? 'Use your authenticator app instead',
    twoFactorBackText: labels.twoFactorBackText ?? 'Back to sign in',
  };

  // Tick the resend cooldown down once per second while it's armed.
  useEffect(() => {
    if (otpCooldown <= 0) return;
    const timer = setTimeout(() => setOtpCooldown((s) => (s > 1 ? s - 1 : 0)), 1000);
    return () => clearTimeout(timer);
  }, [otpCooldown]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    // Autofill and copy-paste routinely smuggle in leading/trailing whitespace
    // that the server rejects as "Invalid email" (#3238) — trim before use.
    const identifier = email.trim();
    try {
      if (formMode === 'phone-otp') {
        const { twoFactorRequired } = await signInWithPhoneOtp(phone.trim(), otpCode.trim());
        if (twoFactorRequired) {
          // Code accepted; the account has an enrolled second factor. The
          // provider holds the challenge and this form draws the same code
          // step the password paths reach. The SMS code is spent, and the
          // host hears `onSuccess` only once the second factor is verified.
          setOtpCode('');
          return;
        }
      } else {
        handOff.begin();
        // Unified identifier: a phone-shaped entry routes to phone+password.
        // Normalize identically to the backend (strip formatting, no country
        // code) or the phoneNumber lookup fails.
        const { twoFactorRequired } = phonePasswordEnabled && looksLikePhoneIdentifier(identifier)
          ? await signInWithPhonePassword(normalizePhoneIdentifier(identifier) ?? identifier, password)
          : await signIn(identifier, password);
        if (twoFactorRequired) {
          // Password accepted; the account has two-factor sign-in on. The
          // provider now holds the challenge and this form draws the code
          // step, whichever identifier signed in (objectstack#29105,
          // objectstack#32107). Nothing is signed in yet, so the host hears
          // `onSuccess` only once the code is verified.
          setPassword('');
          setPasswordVisible(false);
          handOff.abandon();
          return;
        }
        // Signed in with the password just typed: the form lets go once it
        // knows whether a forced change is pending (objectstack#40898).
        setPassword('');
        setPasswordVisible(false);
        await handOff.signedIn(password);
        return;
      }
      onSuccess?.();
    } catch (err) {
      const authError = err instanceof Error ? err : new Error(String(err));
      if (formMode !== 'phone-otp') handOff.abandon();
      setError(refusalText(authError, errorMessages));
      onError?.(authError);
    }
  };

  /**
   * Request a sign-in OTP for the entered number. A 429 (per-number cooldown
   * / hourly cap, framework#2780) surfaces the server's honest "retry in Ns"
   * message; any other failure surfaces as-is.
   */
  const handleSendOtp = async () => {
    if (!phone.trim() || otpSending || otpCooldown > 0) return;
    setError(null);
    setOtpSending(true);
    try {
      await sendPhoneOtp(phone.trim());
      setOtpSent(true);
      setOtpCooldown(60);
    } catch (err) {
      const authError = err instanceof Error ? err : new Error(String(err));
      setError(refusalText(authError, errorMessages));
      onError?.(authError);
    } finally {
      setOtpSending(false);
    }
  };

  const switchMode = (next: 'password' | 'phone-otp') => {
    setMode(next);
    setError(null);
  };

  /**
   * Federated SSO sign-in: routes the entered email to its configured IdP
   * (better-auth `@better-auth/sso`, by email domain) and redirects the
   * browser to the provider's authorization endpoint. Falls back to an inline
   * error when no provider matches the domain.
   */
  const handleSso = async () => {
    if (ssoSubmitting) return;
    setError(null);
    const identifier = email.trim();
    // SSO routes by email domain: an empty field or a phone-shaped identifier
    // can't map to an IdP, so say so here instead of sending a request the
    // server refuses with its own field-list message.
    if (!identifier || looksLikePhoneIdentifier(identifier)) {
      setError(l.ssoEmailRequiredText);
      return;
    }
    setSsoSubmitting(true);
    // A request that never answers is aborted after the same window the
    // provider buttons' sign-in watchdog uses, so the button and the email
    // field always come back with an error and a retry path.
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, SSO_SIGN_IN_TIMEOUT_MS);
    try {
      const res = await fetch('/api/v1/auth/sign-in/sso', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: identifier, callbackURL: ssoCallbackURL() }),
        credentials: 'include',
        signal: controller.signal,
      });
      const data = (await res.json().catch((e: unknown) => {
        if (timedOut) throw e;
        return {};
      })) as { url?: string; message?: string };
      if (res.ok && typeof data.url === 'string') {
        // Navigating to the IdP — keep the pending state through teardown.
        window.location.href = data.url;
        return;
      }
      // This route answers 404 for one reason, a domain no provider serves, and
      // its sentence for it is English for every reader (objectstack#44828).
      setError((res.status !== 404 && data.message) || l.ssoNoProviderText);
      setSsoSubmitting(false);
    } catch (err) {
      setError(timedOut ? SSO_SIGN_IN_TIMEOUT_TEXT : err instanceof Error ? err.message : String(err));
      setSsoSubmitting(false);
    } finally {
      clearTimeout(timer);
    }
  };

  // The collapsed view: enforced mode, or the password door shut, with the
  // break-glass form still closed.
  const ssoOnlyView = passwordFormCollapsed && !showPasswordFallback;
  // Its SSO copy is drawn only when single sign-on is what the server offers:
  // its own enforcement declaration, or the SSO button. Never while the
  // server answers `features.sso: false` with no enforcement.
  const ssoOnlyCopy = ssoOnlyView && !noSignInMethod && (ssoEnforced || ssoEnabled);
  // When the password form is collapsed (declared enforcement, or the password
  // door shut) and the server advertises SSO, the SSO button IS the way in, so
  // the SSO-only view draws it on first paint with the email field it routes,
  // and no password field. It used to live only inside the password form,
  // reachable solely through the break-glass link.
  const ssoEmailFormVisible = ssoOnlyView && ssoEnabled;

  // objectstack#29105 — a password sign-in waiting for its second factor,
  // whoever started it (this form, or another `signIn` caller on the page).
  // A password sign-in is in flight, or reading the session it opened.
  const busy = isLoading || handOff.checking;

  if (handOff.stepShowing) {
    return (
      <ForcedPasswordChangeStep
        temporaryPassword={handOff.stepPassword}
        strings={forcedPasswordChangeStrings(labels)}
        errorMessages={errorMessages}
        hideHeader={hideHeader}
        hideIcon={hideIcon}
        onChanged={() => void handOff.changed()}
        onSignOut={() => void handOff.signOutOfStep()}
      />
    );
  }

  if (twoFactorChallenge) {
    return (
      <TwoFactorChallengeForm
        challenge={twoFactorChallenge}
        hideHeader={hideHeader}
        hideIcon={hideIcon}
        errorMessages={errorMessages}
        onSuccess={onSuccess}
        onError={onError}
        onChallengeEnded={setError}
        strings={{
          title: l.twoFactorTitle,
          description: l.twoFactorDescription,
          backupDescription: l.twoFactorBackupDescription,
          codeLabel: l.twoFactorCodeLabel,
          backupCodeLabel: l.twoFactorBackupCodeLabel,
          verifyButton: l.twoFactorVerifyButton,
          verifyingButton: l.twoFactorVerifyingButton,
          useBackupCodeText: l.twoFactorUseBackupCodeText,
          useAuthenticatorText: l.twoFactorUseAuthenticatorText,
          backText: l.twoFactorBackText,
        }}
      />
    );
  }

  return (
    // `sm:max-w-[400px]`, not a fixed `sm:w-[400px]`: identical wherever the
    // host gives the form 400 px or more, and it no longer overflows a host
    // card that is narrower than that (objectui#12600).
    <div
      className={`mx-auto flex w-full flex-col justify-center sm:max-w-[400px] ${
        hideHeader ? 'space-y-4' : 'space-y-7'
      }`}
    >
      {hideHeader ? (
        ssoOnlyCopy ? (
          <p className="text-[13px] leading-relaxed text-muted-foreground">{l.ssoOnlyDescription}</p>
        ) : null
      ) : (
        <AuthFormHeader
          icon={hideIcon ? undefined : (icon ?? <DefaultLockIcon />)}
          title={title}
          // No description while the config resolves: `ssoEnforced` is not
          // known yet, and the password form's copy would greet an SSO-only
          // deployment (objectui#12682).
          description={
            configPending || noSignInMethod
              ? undefined
              : ssoOnlyView
                ? ssoOnlyCopy
                  ? l.ssoOnlyDescription
                  : undefined
                : passwordSignInOff
                  ? // The password-form copy names a door the server refuses.
                    undefined
                  : description
          }
        />
      )}

      <div className="space-y-5">
        {configPending ? (
          /* Auth config still resolving — hold the layout instead of painting
             the password-form defaults that may be wrong for this server. */
          <div className="flex justify-center py-10" role="status" aria-live="polite" data-testid="login-config-loading">
            <AuthSpinner />
          </div>
        ) : noSignInMethod ? (
          /* No door the server accepts: a plain statement, and nothing to
             click that the server would refuse. */
          <p
            role="status"
            data-testid="login-no-sign-in-method"
            className="py-6 text-center text-sm leading-relaxed text-muted-foreground"
          >
            {l.noSignInMethodText}
          </p>
        ) : (
        <>
        {/* Unset labels stay `undefined` here, so the component's own English
            defaults apply — one copy of each default, not two. The divider
            introduces the email form, so it is drawn only while that form is
            shown (objectui#12682). */}
        <SocialSignInButtons
          mode="sign-in"
          dividerText={labels.orText}
          hideDivider={!passwordFormVisible && !ssoEmailFormVisible}
          buttonText={labels.socialButton}
          onProvidersResolved={(hasProviders) => setHasSocialProviders(hasProviders)}
        />

        {passwordFormVisible ? (
        formMode === 'phone-otp' ? (
        /* Phone-OTP sign-in (framework#2780): request a code, then verify.
           Server-side the number is guarded by a per-number cooldown +
           hourly cap — the resend button mirrors it with a countdown. */
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* No divider here: SocialSignInButtons already renders its own
              "or continue with email" divider under the provider buttons —
              stacking a second "or" line read as a rendering glitch (#2625). */}
          {error && <AuthErrorBanner message={error} />}

          <div className="space-y-2">
            <label htmlFor="login-phone" className={AUTH_FIELD_LABEL_CLASS}>
              {l.phoneLabel}
            </label>
            <input
              id="login-phone"
              type="tel"
              placeholder={l.phonePlaceholder}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              required
              autoComplete="tel"
              disabled={busy}
              className={AUTH_INPUT_CLASS}
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="login-otp" className={AUTH_FIELD_LABEL_CLASS}>
              {l.otpCodeLabel}
            </label>
            <div className="flex gap-2">
              <input
                id="login-otp"
                type="text"
                inputMode="numeric"
                placeholder={l.otpCodePlaceholder}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                required
                autoComplete="one-time-code"
                disabled={busy}
                className={AUTH_INPUT_CLASS}
              />
              <button
                type="button"
                onClick={handleSendOtp}
                disabled={otpSending || otpCooldown > 0 || !phone.trim() || busy}
                className={`shrink-0 rounded-md border border-input bg-background px-3 py-2 text-sm font-medium transition-colors hover:bg-accent disabled:opacity-50 ${AUTH_TOUCH_TARGET_CLASS}`}
              >
                {otpSending && <AuthSpinner />}
                {otpCooldown > 0
                  ? l.resendOtpCountdownText.replace('{seconds}', String(otpCooldown))
                  : l.sendOtpButton}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={busy || !otpSent}
            className={AUTH_PRIMARY_BUTTON_CLASS}
          >
            {busy && <AuthSpinner />}
            {busy ? l.submittingButton : l.submitButton}
          </button>

          {breakGlassOffered && (
            <button
              type="button"
              onClick={() => switchMode('password')}
              className={`w-full text-center text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-primary hover:underline ${AUTH_TOUCH_TARGET_CLASS}`}
            >
              {l.usePasswordSignInText}
            </button>
          )}
        </form>
        ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* No divider here: SocialSignInButtons already renders its own
              "or continue with email" divider under the provider buttons —
              stacking a second "or" line read as a rendering glitch (#2625). */}
          {error && <AuthErrorBanner message={error} />}

          <div className="space-y-2">
            <label htmlFor="login-email" className={AUTH_FIELD_LABEL_CLASS}>
              {phoneOnlyIdentifier
                ? l.phoneLabel
                : phonePasswordEnabled
                  ? l.emailOrPhoneLabel
                  : l.emailLabel}
            </label>
            <input
              id="login-email"
              // `text` (not `email`) when a phone number is also accepted, so the
              // browser doesn't reject a phone-shaped value on native validation;
              // `tel` when it is the only identifier the server accepts.
              type={phoneOnlyIdentifier ? 'tel' : phonePasswordEnabled ? 'text' : 'email'}
              inputMode={phoneOnlyIdentifier ? 'tel' : phonePasswordEnabled ? 'text' : 'email'}
              placeholder={
                phoneOnlyIdentifier
                  ? l.phonePlaceholder
                  : phonePasswordEnabled
                    ? l.emailOrPhonePlaceholder
                    : l.emailPlaceholder
              }
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="username"
              disabled={busy}
              className={AUTH_INPUT_CLASS}
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="login-password" className={AUTH_FIELD_LABEL_CLASS}>
                {l.passwordLabel}
              </label>
              {forgotPasswordUrl && (
                <LinkComp
                  href={forgotPasswordUrl}
                  className={`inline-flex items-center text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-primary hover:underline ${AUTH_TOUCH_TARGET_CLASS}`}
                >
                  {l.forgotPasswordText}
                </LinkComp>
              )}
            </div>
            <div className="relative">
              <input
                id="login-password"
                type={passwordVisible ? 'text' : 'password'}
                placeholder={l.passwordPlaceholder}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
                disabled={busy}
                className={`${AUTH_INPUT_CLASS} pe-12 sm:pe-10`}
              />
              <button
                type="button"
                data-testid="login-password-toggle"
                onClick={() => setPasswordVisible((v) => !v)}
                // The NAME carries the state ("Show" / "Hide"), so no
                // `aria-pressed` on top of it — that would announce it twice.
                aria-label={passwordVisible ? l.hidePasswordText : l.showPasswordText}
                aria-controls="login-password"
                disabled={busy}
                className="absolute end-0 top-1/2 inline-flex size-11 -translate-y-1/2 sm:end-1.5 sm:size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:pointer-events-none disabled:opacity-50"
              >
                {passwordVisible ? <EyeOffIcon /> : <EyeIcon />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className={AUTH_PRIMARY_BUTTON_CLASS}
          >
            {busy && <AuthSpinner />}
            {busy ? l.submittingButton : l.submitButton}
          </button>

          {ssoEnabled && (
            <button
              type="button"
              onClick={handleSso}
              disabled={busy || ssoSubmitting}
              aria-busy={ssoSubmitting}
              className={`flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-input bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-accent disabled:opacity-50 ${AUTH_TOUCH_TARGET_CLASS}`}
            >
              {ssoSubmitting && <AuthSpinner />}
              {l.ssoButton}
            </button>
          )}

          {phoneOtpEnabled && (
            <button
              type="button"
              onClick={() => switchMode('phone-otp')}
              className={`w-full text-center text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-primary hover:underline ${AUTH_TOUCH_TARGET_CLASS}`}
            >
              {l.usePhoneOtpText}
            </button>
          )}

          {/* Break-glass form was opened from the collapsed view — let the
              user collapse back to it. The form is collapsed only where single
              sign-on is enforced or offered (a shut password door with a phone
              way in and no SSO draws the form on first paint), and the link
              that opens it is offered only with a password door, so there is
              always single sign-on to go back to. */}
          {passwordFormCollapsed && showPasswordFallback && (
            <button
              type="button"
              onClick={() => setShowPasswordFallback(false)}
              className={`w-full text-center text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-primary hover:underline ${AUTH_TOUCH_TARGET_CLASS}`}
            >
              {l.backToSsoText}
            </button>
          )}
        </form>
        )
        ) : (
          /* SSO-only ("enforced"): the federated button(s) above are the path.
             Surface any social-sign-in error and an understated break-glass
             link to the password form for the env owner / local admin. */
          <div className="space-y-4">
            {error && <AuthErrorBanner message={error} />}
            {ssoEmailFormVisible && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSso();
                }}
                className="space-y-4"
                data-testid="login-sso-email-form"
              >
                <div className="space-y-2">
                  <label htmlFor="login-sso-email" className={AUTH_FIELD_LABEL_CLASS}>
                    {l.emailLabel}
                  </label>
                  <input
                    id="login-sso-email"
                    type="email"
                    inputMode="email"
                    placeholder={l.emailPlaceholder}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoComplete="username"
                    disabled={ssoSubmitting}
                    className={AUTH_INPUT_CLASS}
                  />
                </div>
                <button
                  type="submit"
                  disabled={ssoSubmitting}
                  aria-busy={ssoSubmitting}
                  className={AUTH_PRIMARY_BUTTON_CLASS}
                >
                  {ssoSubmitting && <AuthSpinner />}
                  {l.ssoButton}
                </button>
              </form>
            )}
            {breakGlassOffered && (
              <button
                type="button"
                onClick={() => setShowPasswordFallback(true)}
                className={`w-full text-center text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-primary hover:underline ${AUTH_TOUCH_TARGET_CLASS}`}
              >
                {l.usePasswordText}
              </button>
            )}
          </div>
        )}
        </>
        )}
      </div>

      {/* Sign-up is an email+password door too: not offered while the server
          refuses that door, whether or not the form is collapsed. */}
      {registerUrl && !passwordFormCollapsed && !passwordSignInOff && (
        <p className="px-8 text-center text-[13px] text-muted-foreground">
          {l.noAccountText}{' '}
          <LinkComp href={registerUrl} className={AUTH_LINK_CLASS}>
            {l.signUpText}
          </LinkComp>
        </p>
      )}
    </div>
  );
}
