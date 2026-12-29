/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from './useAuth.js';
import {
  fillPasswordLengthRule,
  readPasswordLengthRule,
  servedPasswordLengthProblem,
  usePasswordLengthRule,
} from './password-length-rule.js';
import {
  AUTH_FIELD_LABEL_CLASS,
  AUTH_INPUT_CLASS,
  AUTH_PRIMARY_BUTTON_CLASS,
  AUTH_TOUCH_TARGET_CLASS,
  AuthErrorBanner,
  AuthFormHeader,
  AuthSpinner,
} from './authStyles.js';
import { refusalText } from './refusal-text.js';

/**
 * objectstack#40898 — where a password sign-in from `LoginForm` stands, told to
 * a host that acts on the session itself rather than on `onSuccess`:
 *
 * - `'checking'`: from the submit until the form knows whether an
 *   administrator's forced password change is pending for the account;
 * - `'changing-password'`: the form is asking for the new password;
 * - `null`: the form has let go (`onSuccess` fired, the sign-in was refused, a
 *   two-factor step took over, or the person signed out of the step).
 *
 * While it is not `null`, such a host keeps the form mounted and holds its
 * post-sign-in work: leaving the page would drop the password the step sends.
 */
export type LoginFormSignInStep = 'checking' | 'changing-password' | null;

/** The resolved strings the step draws; `LoginForm` supplies them from its labels. */
export interface ForcedPasswordChangeStrings {
  title: string;
  description: string;
  newPasswordLabel: string;
  confirmPasswordLabel: string;
  /** The checkbox, ticked to start with, that ends the account's other sessions with the change. */
  signOutOthersLabel: string;
  /** The served minimum under the new-password field, with a `{min}` hole. */
  ruleText: string;
  submitButton: string;
  submittingButton: string;
  mismatchError: string;
  sameAsTemporaryError: string;
  /** Before submit, against a served minimum: a `{min}` hole. */
  tooShortError: string;
  /** Before submit, against a served maximum: a `{max}` hole. */
  tooLongError: string;
  /** The server's own length refusal, which names no number. */
  serverTooShortError: string;
  serverTooLongError: string;
  wrongPasswordError: string;
  failedError: string;
  signOutText: string;
}

/** The English defaults: the full-screen remediation form's words for the same change. */
export const FORCED_PASSWORD_CHANGE_DEFAULTS: ForcedPasswordChangeStrings = {
  title: 'You must change your password',
  description:
    'An administrator set a temporary password for you. Choose a new password of your own to continue.',
  newPasswordLabel: 'New password',
  confirmPasswordLabel: 'Confirm new password',
  signOutOthersLabel: 'Sign out other devices',
  ruleText: 'Use at least {min} characters.',
  submitButton: 'Change password & continue',
  submittingButton: 'Updating…',
  mismatchError: 'New passwords do not match.',
  sameAsTemporaryError: 'Choose a new password that is different from your temporary password.',
  tooShortError: 'This password is too short. Use at least {min} characters.',
  tooLongError: 'This password is too long. Use at most {max} characters.',
  serverTooShortError:
    "This password is shorter than this system's minimum length. Choose a longer password, or ask your administrator what the minimum is.",
  serverTooLongError: 'This password is longer than this system allows. Choose a shorter password.',
  wrongPasswordError: 'The password you entered is incorrect. Check it and try again.',
  failedError: 'Could not change password.',
  signOutText: 'Sign out instead',
};

/** The posture a session read reports while an administrator's forced change is pending. */
function forcedChangePending(user: unknown): boolean {
  const gate = (user as { authGate?: { code?: unknown } } | null | undefined)?.authGate;
  return gate?.code === 'PASSWORD_RESET_REQUIRED';
}

/**
 * The hand-off from a password sign-in to the forced-change step.
 *
 * The sign-in answer does not carry the account's posture (`user.authGate` is
 * added by the session read alone), so a password sign-in reads the session
 * once (`refreshSession`) before the form lets go. A pending forced change
 * keeps the password just typed, in this hook's memory and nowhere else, for
 * the step to send as the current one; anything else lets go at once.
 *
 * The password is dropped when the change succeeds, when the person signs out
 * of the step, and with the component when the page is left. ⛔ It is never
 * written to storage, a URL or the DOM.
 */
export function useForcedPasswordChangeHandOff({
  onSuccess,
  onStepChange,
}: {
  onSuccess?: () => void;
  onStepChange?: (step: LoginFormSignInStep) => void;
}) {
  const { user, refreshSession, signOut, setRemediationRequired } = useAuth();
  const [phase, setPhase] = useState<'idle' | 'reading' | 'deciding' | 'step' | 'finishing'>('idle');
  const [heldPassword, setHeldPassword] = useState<string | null>(null);
  // The host's callbacks, read when called: their identity is no promise.
  const callbacks = useRef({ onSuccess, onStepChange });
  callbacks.current = { onSuccess, onStepChange };

  const letGo = useCallback(() => {
    setHeldPassword(null);
    setPhase('idle');
    callbacks.current.onStepChange?.(null);
  }, []);

  /** Before a password sign-in is sent: the host holds from here on. */
  const begin = useCallback(() => {
    callbacks.current.onStepChange?.('checking');
  }, []);

  /** The sign-in was refused, or a two-factor step took it over. */
  const abandon = letGo;

  /** The password signed in: read the posture, keeping the password meanwhile. */
  const signedIn = useCallback(
    async (password: string) => {
      setHeldPassword(password);
      setPhase('reading');
      try {
        await refreshSession();
      } finally {
        // Decided on the next render, which carries the user the read set.
        setPhase('deciding');
      }
    },
    [refreshSession],
  );

  useEffect(() => {
    if (phase !== 'deciding') return;
    if (forcedChangePending(user)) {
      setPhase('step');
      callbacks.current.onStepChange?.('changing-password');
      return;
    }
    letGo();
    callbacks.current.onSuccess?.();
  }, [phase, user, letGo]);

  /** The step changed the password: the posture is gone, so is the password. */
  const changed = useCallback(async () => {
    // The step stays drawn, busy, until the form lets go.
    setPhase('finishing');
    setHeldPassword(null);
    try {
      await refreshSession();
    } finally {
      // A refused request of this page may have raised the full-screen form
      // meanwhile; the change just made clears what it would ask for.
      setRemediationRequired(null);
      letGo();
      callbacks.current.onSuccess?.();
    }
  }, [refreshSession, setRemediationRequired, letGo]);

  /**
   * The person left the step: the session ends with the password. The host is
   * released only once the session is gone, so it never takes the held
   * session for a finished sign-in.
   */
  const signOutOfStep = useCallback(async () => {
    setHeldPassword(null);
    try {
      await signOut();
    } finally {
      letGo();
    }
  }, [letGo, signOut]);

  return {
    /** The sign-in is between its answer and the form letting go. */
    checking: phase === 'reading' || phase === 'deciding',
    /** The step shows in place of the form. */
    stepShowing: phase === 'step' || phase === 'finishing',
    /** The password the step sends; empty once it is dropped. */
    stepPassword: heldPassword ?? '',
    begin,
    abandon,
    signedIn,
    changed,
    signOutOfStep,
  };
}

export interface ForcedPasswordChangeStepProps {
  /** The password this page just signed in with, sent as the current one. */
  temporaryPassword: string;
  strings: ForcedPasswordChangeStrings;
  /**
   * `LoginForm.errorMessages`. Only a policy refusal of the new password
   * (`PASSWORD_POLICY_VIOLATION`) is worded from it: the map's other sentences
   * are about the sign-in, which is over here.
   */
  errorMessages?: Record<string, string>;
  /** Draw no icon/title block: the host draws its own header (see `LoginForm.hideHeader`). */
  hideHeader?: boolean;
  hideIcon?: boolean;
  /** The server accepted the change. */
  onChanged: () => void;
  /** "Sign out instead". */
  onSignOut: () => void;
}

const KeyIcon = () => (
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
    <circle cx="7.5" cy="15.5" r="5.5" />
    <path d="m21 2-9.6 9.6" />
    <path d="m15.5 7.5 3 3L22 7l-3-3" />
  </svg>
);

const SECONDARY_BUTTON_CLASS = `w-full text-center text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-primary hover:underline disabled:opacity-50 ${AUTH_TOUCH_TARGET_CLASS}`;

/**
 * objectstack#40898 — the sign-in page continues into an administrator's
 * forced password change: right after a password sign-in whose session reads
 * `PASSWORD_RESET_REQUIRED`, `LoginForm` draws this step in place of its form,
 * and the person types the new password only. The password they signed in
 * with is sent as the current one, to the same change-password door the
 * full-screen remediation form uses; the server checks it as it always does.
 *
 * Its checks and refusals read as that form's do (`RemediationOverlay` in
 * `@object-ui/app-shell`): the new passwords must match, keep the served
 * length rule and differ from the temporary password; a wrong current
 * password and a length refusal have their own sentences, and after a length
 * refusal the form names no number. Everyone who reaches the posture another
 * way (a later visit, another sign-in method, a two-factor sign-in) meets that
 * full-screen form unchanged.
 */
export function ForcedPasswordChangeStep({
  temporaryPassword,
  strings,
  errorMessages,
  hideHeader = false,
  hideIcon = false,
  onChanged,
  onSignOut,
}: ForcedPasswordChangeStepProps) {
  const { changePassword } = useAuth();
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [signOutOthers, setSignOutOthers] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { rule: servedRule } = usePasswordLengthRule();
  // A server length refusal means the rule read is stale: from then on the
  // step states and checks no number, as when none is served.
  const [ruleStale, setRuleStale] = useState(false);
  const rule = ruleStale ? readPasswordLengthRule(null) : servedRule;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (next !== confirm) {
      setError(strings.mismatchError);
      return;
    }
    const lengthProblem = servedPasswordLengthProblem(next, rule);
    if (lengthProblem) {
      setError(
        fillPasswordLengthRule(lengthProblem === 'too_short' ? strings.tooShortError : strings.tooLongError, rule),
      );
      return;
    }
    // The server refuses the issued password as the new one (`PASSWORD_REUSE`).
    if (next === temporaryPassword) {
      setError(strings.sameAsTemporaryError);
      return;
    }
    setBusy(true);
    try {
      await changePassword(temporaryPassword, next, { revokeOtherSessions: signOutOthers });
      onChanged();
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      if (code === 'PASSWORD_TOO_SHORT' || code === 'PASSWORD_TOO_LONG') setRuleStale(true);
      setError(
        code === 'INVALID_PASSWORD'
          ? strings.wrongPasswordError
          : code === 'PASSWORD_TOO_SHORT'
            ? strings.serverTooShortError
            : code === 'PASSWORD_TOO_LONG'
              ? strings.serverTooLongError
              : err instanceof Error && err.message
                ? refusalText(err, code === 'PASSWORD_POLICY_VIOLATION' ? errorMessages : undefined)
                : strings.failedError,
      );
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="forced-password-change"
      className={`mx-auto flex w-full flex-col justify-center sm:max-w-[400px] ${
        hideHeader ? 'space-y-4' : 'space-y-7'
      }`}
    >
      {hideHeader ? (
        <p className="text-[13px] leading-relaxed text-muted-foreground">{strings.description}</p>
      ) : (
        <AuthFormHeader
          icon={hideIcon ? undefined : <KeyIcon />}
          title={strings.title}
          description={strings.description}
        />
      )}

      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <AuthErrorBanner message={error} />}
        <div className="space-y-2">
          <label htmlFor="forced-change-new" className={AUTH_FIELD_LABEL_CLASS}>
            {strings.newPasswordLabel}
          </label>
          <input
            id="forced-change-new"
            name="new-password"
            type="password"
            autoComplete="new-password"
            autoFocus
            required
            disabled={busy}
            value={next}
            onChange={(e) => setNext(e.target.value)}
            aria-describedby={rule.served ? 'forced-change-rule' : undefined}
            className={AUTH_INPUT_CLASS}
          />
          {rule.served ? (
            <p id="forced-change-rule" className="text-xs text-muted-foreground">
              {fillPasswordLengthRule(strings.ruleText, rule)}
            </p>
          ) : null}
        </div>
        <div className="space-y-2">
          <label htmlFor="forced-change-confirm" className={AUTH_FIELD_LABEL_CLASS}>
            {strings.confirmPasswordLabel}
          </label>
          <input
            id="forced-change-confirm"
            name="confirm-password"
            type="password"
            autoComplete="new-password"
            required
            disabled={busy}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className={AUTH_INPUT_CLASS}
          />
        </div>
        <label className={`flex items-center gap-2 text-sm text-foreground ${AUTH_TOUCH_TARGET_CLASS}`}>
          <input
            type="checkbox"
            name="sign-out-others"
            checked={signOutOthers}
            onChange={(e) => setSignOutOthers(e.target.checked)}
            disabled={busy}
            className="size-4 shrink-0 rounded accent-primary"
          />
          {strings.signOutOthersLabel}
        </label>
        <button type="submit" disabled={busy || !next || !confirm} className={AUTH_PRIMARY_BUTTON_CLASS}>
          {busy && <AuthSpinner />}
          {busy ? strings.submittingButton : strings.submitButton}
        </button>
      </form>

      <button
        type="button"
        data-testid="forced-password-change-sign-out"
        onClick={onSignOut}
        disabled={busy}
        className={SECONDARY_BUTTON_CLASS}
      >
        {strings.signOutText}
      </button>
    </div>
  );
}

/**
 * The step's strings from `LoginForm`'s labels: member `forcedPasswordChangeX`
 * is string `x`, and an unset member keeps its English default.
 */
export function forcedPasswordChangeStrings(labels: object): ForcedPasswordChangeStrings {
  const passed = labels as Record<string, unknown>;
  const resolved = { ...FORCED_PASSWORD_CHANGE_DEFAULTS };
  for (const key of Object.keys(resolved) as Array<keyof ForcedPasswordChangeStrings>) {
    const value = passed[`forcedPasswordChange${key[0].toUpperCase()}${key.slice(1)}`];
    if (typeof value === 'string') resolved[key] = value;
  }
  return resolved;
}
