/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from './useAuth.js';
import type { AuthLinkComponentProps } from './types.js';
import { refusalText } from './refusal-text.js';
import {
  fillPasswordLengthRule,
  readPasswordLengthRule,
  servedPasswordLengthProblem,
  usePasswordLengthRule,
} from './password-length-rule.js';
import {
  AUTH_FIELD_LABEL_CLASS,
  AUTH_INPUT_CLASS,
  AUTH_LINK_CLASS,
  AUTH_PRIMARY_BUTTON_CLASS,
  AUTH_TOUCH_TARGET_CLASS,
  AuthErrorBanner,
  AuthFormHeader,
  AuthMailIcon,
  AuthSpinner,
} from './authStyles.js';

/** Translatable labels for the ForgotPasswordForm */
export interface ForgotPasswordFormLabels {
  emailLabel?: string;
  emailPlaceholder?: string;
  submitButton?: string;
  submittingButton?: string;
  successTitle?: string;
  successDescription?: string;
  backToSignInText?: string;
  rememberPasswordText?: string;
  signInText?: string;
  /** Phone reset (framework#2780) — phone field label (defaults to "Phone number"). */
  phoneLabel?: string;
  /** Phone reset — phone field placeholder (defaults to "+1 555 000 0000"). */
  phonePlaceholder?: string;
  /**
   * Phone reset — the header subtitle while the SMS code branch is shown, in
   * place of the `description` prop, which states the email link (defaults to
   * "Enter your phone number and we'll text you a verification code.").
   */
  phoneDescription?: string;
  /** Phone reset — code field label (defaults to "Verification code"). */
  otpCodeLabel?: string;
  /** Phone reset — code field placeholder (defaults to "6-digit code"). */
  otpCodePlaceholder?: string;
  /** Phone reset — "send code" button (defaults to "Get code"). */
  sendOtpButton?: string;
  /** Phone reset — resend countdown, `{seconds}` hole (defaults to "Resend in {seconds}s"). */
  resendOtpCountdownText?: string;
  /** Phone reset — new password field label (defaults to "New password"). */
  newPasswordLabel?: string;
  /** Phone reset — new password placeholder (defaults to "Enter a new password"). */
  newPasswordPlaceholder?: string;
  /**
   * Phone reset — under the new password field when the server serves a
   * minimum (`emailPassword.minPasswordLength`); `{min}` hole (defaults to
   * "Use at least {min} characters."). Unserved, nothing is shown.
   */
  newPasswordRuleHint?: string;
  /**
   * Phone reset — the refusal before any request for a password shorter than
   * the served minimum; `{min}` hole (defaults to "This password is too short.
   * Use at least {min} characters.").
   */
  newPasswordTooShortError?: string;
  /**
   * Phone reset — the refusal before any request for a password longer than
   * the served maximum (`emailPassword.maxPasswordLength`); `{max}` hole
   * (defaults to "This password is too long. Use at most {max} characters.").
   */
  newPasswordTooLongError?: string;
  /** Phone reset — submit button (defaults to "Reset Password"). */
  resetButton?: string;
  /** Link that switches to the phone (SMS code) branch (defaults to "Reset via SMS code"). */
  usePhoneResetText?: string;
  /** Link that switches back to the email branch (defaults to "Reset via email instead"). */
  useEmailResetText?: string;
  /** Phone reset — success screen title (defaults to "Password reset"). */
  phoneSuccessTitle?: string;
  /** Phone reset — success screen description. */
  phoneSuccessDescription?: string;
  /**
   * Success screen title when the server reports `features.emailDelivery: false`
   * (defaults to "A reset link can't be emailed here").
   */
  noDeliveryTitle?: string;
  /**
   * Success screen description when the server reports
   * `features.emailDelivery: false`. It describes the deployment, never the
   * address, so it carries no `{email}` hole.
   */
  noDeliveryDescription?: string;
  /**
   * The no-delivery screen's line for the administrator, who has no one to
   * ask: it introduces {@link noDeliveryAdminCommand}. Defaults to "Are you
   * the administrator? On the computer that runs the system, run:".
   */
  noDeliveryAdminHint?: string;
  /**
   * The command shown under {@link noDeliveryAdminHint}: the operator's
   * password reset, run where the database is. Its address placeholder is
   * localized, never the typed address. Defaults to
   * "objectstack user set-password <your email>".
   */
  noDeliveryAdminCommand?: string;
}

export interface ForgotPasswordFormProps {
  /** Callback on successful submission */
  onSuccess?: () => void;
  /** Callback on error */
  onError?: (error: Error) => void;
  /** Link to login page */
  loginUrl?: string;
  /** Custom title */
  title?: string;
  /** Custom description */
  description?: string;
  /** Custom icon shown above the title (defaults to a small key disc) */
  icon?: React.ReactNode;
  /** Custom link component for SPA navigation (e.g. React Router's Link) */
  linkComponent?: React.ComponentType<AuthLinkComponentProps>;
  /** Override default labels for i18n */
  labels?: ForgotPasswordFormLabels;
  /** Hide the icon disc above the form title. Defaults to false. */
  hideIcon?: boolean;
  /**
   * Map of refusal `code` → localized message, as `LoginForm`'s
   * `errorMessages` (objectstack#34171). A refusal with a known code shows the
   * mapped string instead of the raw English server message (a cloud-managed
   * runtime refuses the reset doors with 409 `RESOURCE_CONFLICT`); a refusal
   * whose code the map has no entry for, or that carries none, shows the
   * server message as before. `CODE:cause` keys are tried first.
   */
  errorMessages?: Record<string, string>;
}

const DefaultLink = ({ href, className, children }: AuthLinkComponentProps) => (
  <a href={href} className={className}>{children}</a>
);

const DefaultKeyIcon = () => (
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
    <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
  </svg>
);

/**
 * Forgot password form component.
 * Sends a password reset email to the user. Drop inside an `AuthShell`
 * for a polished split-screen experience.
 *
 * @example
 * ```tsx
 * <ForgotPasswordForm
 *   onSuccess={() => setShowSuccess(true)}
 *   loginUrl="/login"
 * />
 * ```
 */
export function ForgotPasswordForm({
  onSuccess,
  onError,
  loginUrl = '/login',
  title = 'Reset your password',
  description = "Enter your email address and we'll send you a link to reset your password",
  icon,
  hideIcon = false,
  linkComponent: LinkComp = DefaultLink,
  labels = {},
  errorMessages,
}: ForgotPasswordFormProps) {
  const {
    forgotPassword,
    isLoading,
    getAuthConfig,
    requestPhonePasswordReset,
    resetPasswordWithPhoneOtp,
  } = useAuth();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  // One reset request at a time. The ref is read and set synchronously in the
  // handler, so a second submit that fires before React re-renders (a fast
  // double or triple click) sees the first one still pending and is ignored;
  // `sending` is the same fact for the render (button and input disabled).
  // The provider's `isLoading` is the session read and never covers this call.
  const resetRequestPending = useRef(false);
  const [sending, setSending] = useState(false);
  // Phone (SMS OTP) reset branch (framework#2780). Only offered when the
  // server reports `features.phoneNumberOtp` — the phoneNumber plugin plus a
  // deliverable SMS service — so the link never leads to codes that can't
  // arrive.
  const [phoneOtpEnabled, setPhoneOtpEnabled] = useState(false);
  // Whether mail leaves this deployment (`features.emailDelivery`). Only an
  // explicit `false` swaps the success screen: an absent key (a server that
  // predates the flag) or a failed config fetch is unknown, and keeps the
  // "check your email" text rather than telling people on a mail-sending
  // deployment to go find an administrator.
  const [emailDeliveryOff, setEmailDeliveryOff] = useState(false);
  const [mode, setMode] = useState<'email' | 'phone'>('email');
  const [phone, setPhone] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [otpSending, setOtpSending] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [phoneResetDone, setPhoneResetDone] = useState(false);
  const [resetting, setResetting] = useState(false);
  // The served password length rule, stated under the new password field and
  // checked before the reset request. A server length refusal is read through
  // `errorMessages` (the host's no-number sentences): the rule moved since it
  // was read, so from then on the form states and checks no number.
  const { rule: servedRule } = usePasswordLengthRule();
  const [ruleStale, setRuleStale] = useState(false);
  const lengthRule = ruleStale ? readPasswordLengthRule(null) : servedRule;

  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => getAuthConfig())
      .then((config) => {
        if (cancelled) return;
        setPhoneOtpEnabled(config?.features?.phoneNumberOtp === true);
        setEmailDeliveryOff(config?.features?.emailDelivery === false);
      })
      .catch(() => {
        // Phone reset is an enhancement — a failed config fetch just hides it,
        // and leaves the email success text as it is (delivery unknown).
      });
    return () => {
      cancelled = true;
    };
  }, [getAuthConfig]);

  // Tick the resend cooldown down once per second while it's armed.
  useEffect(() => {
    if (otpCooldown <= 0) return;
    const timer = setTimeout(() => setOtpCooldown((s) => (s > 1 ? s - 1 : 0)), 1000);
    return () => clearTimeout(timer);
  }, [otpCooldown]);

  const l = {
    emailLabel: labels.emailLabel ?? 'Email',
    emailPlaceholder: labels.emailPlaceholder ?? 'name@example.com',
    submitButton: labels.submitButton ?? 'Send Reset Link',
    submittingButton: labels.submittingButton ?? 'Sending…',
    successTitle: labels.successTitle ?? 'Check your email',
    successDescription:
      labels.successDescription ??
      "We've sent a password reset link to {email}. Please check your inbox.",
    backToSignInText: labels.backToSignInText ?? 'Back to sign in',
    rememberPasswordText: labels.rememberPasswordText ?? 'Remember your password?',
    signInText: labels.signInText ?? 'Sign in',
    phoneLabel: labels.phoneLabel ?? 'Phone number',
    phonePlaceholder: labels.phonePlaceholder ?? '+1 555 000 0000',
    phoneDescription:
      labels.phoneDescription ?? "Enter your phone number and we'll text you a verification code.",
    otpCodeLabel: labels.otpCodeLabel ?? 'Verification code',
    otpCodePlaceholder: labels.otpCodePlaceholder ?? '6-digit code',
    sendOtpButton: labels.sendOtpButton ?? 'Get code',
    resendOtpCountdownText: labels.resendOtpCountdownText ?? 'Resend in {seconds}s',
    newPasswordLabel: labels.newPasswordLabel ?? 'New password',
    newPasswordPlaceholder: labels.newPasswordPlaceholder ?? 'Enter a new password',
    newPasswordRuleHint: fillPasswordLengthRule(
      labels.newPasswordRuleHint ?? 'Use at least {min} characters.',
      lengthRule,
    ),
    newPasswordTooShortError: fillPasswordLengthRule(
      labels.newPasswordTooShortError ?? 'This password is too short. Use at least {min} characters.',
      lengthRule,
    ),
    newPasswordTooLongError: fillPasswordLengthRule(
      labels.newPasswordTooLongError ?? 'This password is too long. Use at most {max} characters.',
      lengthRule,
    ),
    resetButton: labels.resetButton ?? 'Reset Password',
    usePhoneResetText: labels.usePhoneResetText ?? 'Reset via SMS code',
    useEmailResetText: labels.useEmailResetText ?? 'Reset via email instead',
    phoneSuccessTitle: labels.phoneSuccessTitle ?? 'Password reset',
    phoneSuccessDescription:
      labels.phoneSuccessDescription ??
      'Your password has been reset. You can now sign in with your new password.',
    noDeliveryTitle: labels.noDeliveryTitle ?? "A reset link can't be emailed here",
    noDeliveryDescription:
      labels.noDeliveryDescription ??
      "This deployment doesn't send email, so no password reset link can reach you. Ask an administrator: they can set a new password for you from Setup → Users & Organization → Users.",
    noDeliveryAdminHint:
      labels.noDeliveryAdminHint ?? 'Are you the administrator? On the computer that runs the system, run:',
    noDeliveryAdminCommand: labels.noDeliveryAdminCommand ?? 'objectstack user set-password <your email>',
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetRequestPending.current) return;
    resetRequestPending.current = true;
    setSending(true);
    setError(null);

    try {
      // Trim pasted/autofilled whitespace before the reset request (#3238).
      await forgotPassword(email.trim());
      setSubmitted(true);
      onSuccess?.();
    } catch (err) {
      const authError = err instanceof Error ? err : new Error(String(err));
      setError(refusalText(authError, errorMessages));
      onError?.(authError);
    } finally {
      resetRequestPending.current = false;
      setSending(false);
    }
  };

  /**
   * Request a reset OTP for the entered number (framework#2780). The server
   * always answers success (no account-existence oracle); a 429 from the
   * per-number cooldown surfaces its honest "retry in Ns" message.
   */
  const handleSendOtp = async () => {
    if (!phone.trim() || otpSending || otpCooldown > 0) return;
    setError(null);
    setOtpSending(true);
    try {
      await requestPhonePasswordReset(phone.trim());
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

  const handlePhoneReset = async (e: React.FormEvent) => {
    e.preventDefault();
    const lengthProblem = servedPasswordLengthProblem(newPassword, lengthRule);
    if (lengthProblem) {
      setError(lengthProblem === 'too_short' ? l.newPasswordTooShortError : l.newPasswordTooLongError);
      return;
    }
    setError(null);
    setResetting(true);
    try {
      await resetPasswordWithPhoneOtp(phone.trim(), otpCode.trim(), newPassword);
      setPhoneResetDone(true);
      onSuccess?.();
    } catch (err) {
      const authError = err instanceof Error ? err : new Error(String(err));
      const { code } = authError as Error & { code?: string };
      if (code === 'PASSWORD_TOO_SHORT' || code === 'PASSWORD_TOO_LONG') setRuleStale(true);
      setError(refusalText(authError, errorMessages));
      onError?.(authError);
    } finally {
      setResetting(false);
    }
  };

  const switchMode = (next: 'email' | 'phone') => {
    setMode(next);
    setError(null);
  };

  if (phoneResetDone) {
    return (
      <div className="mx-auto flex w-full flex-col justify-center space-y-7 sm:w-[400px]">
        <AuthFormHeader
          icon={
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600 ring-1 ring-emerald-500/15 dark:text-emerald-400">
              <AuthMailIcon />
            </span>
          }
          title={l.phoneSuccessTitle}
          description={l.phoneSuccessDescription}
        />
        {loginUrl && (
          <p className="text-center text-sm text-muted-foreground">
            <LinkComp href={loginUrl} className={`${AUTH_LINK_CLASS} inline-flex items-center ${AUTH_TOUCH_TARGET_CLASS}`}>
              <span><span className="rtl:inline-block rtl:-scale-x-100">←</span> {l.backToSignInText}</span>
            </LinkComp>
          </p>
        )}
      </div>
    );
  }

  if (submitted) {
    // No account-existence oracle: the reset request answers a known and an
    // unknown address alike, and which text shows here is decided by the
    // deployment's `features.emailDelivery` alone, never by that answer.
    // The no-delivery text names no address at all.
    const successMsg = emailDeliveryOff
      ? l.noDeliveryDescription
      : l.successDescription.includes('{email}')
        ? l.successDescription.replace('{email}', email)
        : `${l.successDescription} ${email}`;
    return (
      <div className="mx-auto flex w-full flex-col justify-center space-y-7 sm:w-[400px]">
        <AuthFormHeader
          icon={
            <span
              className={
                emailDeliveryOff
                  ? 'flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600 ring-1 ring-amber-500/15 dark:text-amber-400'
                  : 'flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600 ring-1 ring-emerald-500/15 dark:text-emerald-400'
              }
            >
              <AuthMailIcon />
            </span>
          }
          title={emailDeliveryOff ? l.noDeliveryTitle : l.successTitle}
          description={successMsg}
        />
        {emailDeliveryOff && (
          <div data-testid="forgot-password-admin-recovery" className="space-y-2 text-center text-sm text-muted-foreground">
            <p>{l.noDeliveryAdminHint}</p>
            <code className="block break-all rounded-md bg-muted px-3 py-2 font-mono text-xs text-foreground">
              {l.noDeliveryAdminCommand}
            </code>
          </div>
        )}
        {loginUrl && (
          <p className="text-center text-sm text-muted-foreground">
            <LinkComp href={loginUrl} className={`${AUTH_LINK_CLASS} inline-flex items-center ${AUTH_TOUCH_TARGET_CLASS}`}>
              <span><span className="rtl:inline-block rtl:-scale-x-100">←</span> {l.backToSignInText}</span>
            </LinkComp>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full flex-col justify-center space-y-7 sm:w-[400px]">
      <AuthFormHeader
        icon={hideIcon ? undefined : (icon ?? <DefaultKeyIcon />)}
        title={title}
        // [#40303] On a deployment that sends no mail the page never promises
        // a link: before submit it already says what the success face says.
        description={mode === 'phone' ? l.phoneDescription : emailDeliveryOff ? l.noDeliveryDescription : description}
      />

      {mode === 'phone' ? (
      /* Phone (SMS OTP) reset branch — framework#2780: request a code for
         the number, then set the new password with it. */
      <form onSubmit={handlePhoneReset} className="space-y-4">
        {error && <AuthErrorBanner message={error} />}

        <div className="space-y-2">
          <label htmlFor="forgot-phone" className={AUTH_FIELD_LABEL_CLASS}>
            {l.phoneLabel}
          </label>
          <input
            id="forgot-phone"
            type="tel"
            placeholder={l.phonePlaceholder}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            required
            autoComplete="tel"
            disabled={resetting}
            className={AUTH_INPUT_CLASS}
          />
        </div>

        <div className="space-y-2">
          <label htmlFor="forgot-otp" className={AUTH_FIELD_LABEL_CLASS}>
            {l.otpCodeLabel}
          </label>
          <div className="flex gap-2">
            <input
              id="forgot-otp"
              type="text"
              inputMode="numeric"
              placeholder={l.otpCodePlaceholder}
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value)}
              required
              autoComplete="one-time-code"
              disabled={resetting}
              className={AUTH_INPUT_CLASS}
            />
            <button
              type="button"
              onClick={handleSendOtp}
              disabled={otpSending || otpCooldown > 0 || !phone.trim() || resetting}
              className={`shrink-0 rounded-md border border-input bg-background px-3 py-2 text-sm font-medium transition-colors hover:bg-accent disabled:opacity-50 ${AUTH_TOUCH_TARGET_CLASS}`}
            >
              {otpSending && <AuthSpinner />}
              {otpCooldown > 0
                ? l.resendOtpCountdownText.replace('{seconds}', String(otpCooldown))
                : l.sendOtpButton}
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <label htmlFor="forgot-new-password" className={AUTH_FIELD_LABEL_CLASS}>
            {l.newPasswordLabel}
          </label>
          <input
            id="forgot-new-password"
            type="password"
            placeholder={l.newPasswordPlaceholder}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
            autoComplete="new-password"
            disabled={resetting}
            aria-describedby={lengthRule.served ? 'forgot-new-password-rule' : undefined}
            className={AUTH_INPUT_CLASS}
          />
          {lengthRule.served && (
            <p id="forgot-new-password-rule" className="text-xs text-muted-foreground">
              {l.newPasswordRuleHint}
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={resetting || !otpSent}
          className={AUTH_PRIMARY_BUTTON_CLASS}
        >
          {resetting && <AuthSpinner />}
          {resetting ? l.submittingButton : l.resetButton}
        </button>

        <button
          type="button"
          onClick={() => switchMode('email')}
          className={`w-full text-center text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-primary hover:underline ${AUTH_TOUCH_TARGET_CLASS}`}
        >
          {l.useEmailResetText}
        </button>
      </form>
      ) : (
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <AuthErrorBanner message={error} />}

        <div className="space-y-2">
          <label htmlFor="forgot-email" className={AUTH_FIELD_LABEL_CLASS}>
            {l.emailLabel}
          </label>
          <input
            id="forgot-email"
            type="email"
            placeholder={l.emailPlaceholder}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
            disabled={isLoading || sending}
            className={AUTH_INPUT_CLASS}
          />
        </div>

        <button type="submit" disabled={isLoading || sending} className={AUTH_PRIMARY_BUTTON_CLASS}>
          {(isLoading || sending) && <AuthSpinner />}
          {isLoading || sending ? l.submittingButton : l.submitButton}
        </button>

        {phoneOtpEnabled && (
          <button
            type="button"
            onClick={() => switchMode('phone')}
            className={`w-full text-center text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-primary hover:underline ${AUTH_TOUCH_TARGET_CLASS}`}
          >
            {l.usePhoneResetText}
          </button>
        )}
      </form>
      )}

      {loginUrl && (
        <p className="px-8 text-center text-sm text-muted-foreground">
          {l.rememberPasswordText}{' '}
          <LinkComp href={loginUrl} className={AUTH_LINK_CLASS}>
            {l.signInText}
          </LinkComp>
        </p>
      )}
    </div>
  );
}
